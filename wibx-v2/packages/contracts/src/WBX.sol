// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ReserveVault} from "./ReserveVault.sol";
import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {Multicall} from "@openzeppelin/contracts/utils/Multicall.sol";

/// @notice Admin rotation: the 2-step DEFAULT_ADMIN_ROLE transfer moves only the admin role. The old Safe keeps
/// BLOCKLISTER_ROLE and DESTROYER_ROLE until revoked, so the new admin must grant them to itself and revoke them
/// from the old Safe in the same batch as acceptDefaultAdminTransfer (runbook LNCH-03).
/// Batching: there is no trusted forwarder. `multicall` is non-payable and runs each item as a delegatecall to this
/// token with msg.sender preserved, so the blocklist and the MIGRATOR mint gate apply to every inner call. A permit
/// inside a batch can be front-run, which reverts the whole batch: drop the permit when the allowance already covers it.
contract WBX is ERC20, ERC20Permit, ERC20Capped, AccessControlDefaultAdminRules, Multicall {
    uint256 public constant MIGRATION_SUPPLY = 12_000_000_000 * 10 ** 18;
    uint256 public constant RESERVE_SUPPLY = 1_200_000_000 * 10 ** 18;
    /// @notice The ERC20Capped cap, a backstop. The real ceiling is the supply equation: only MIGRATOR mints, up to
    /// each leaf's cap, so totalSupply == RESERVE_SUPPLY + treasury + Σclaimed − destroyed.
    uint256 public constant MAX_SUPPLY = MIGRATION_SUPPLY + RESERVE_SUPPLY;
    bytes32 public constant BLOCKLISTER_ROLE = keccak256("BLOCKLISTER_ROLE");
    bytes32 public constant DESTROYER_ROLE = keccak256("DESTROYER_ROLE");
    /// @notice The only address that may mint: the Migrator, fixed at construction. No role or setter changes it.
    // slither-disable-next-line naming-convention
    address public immutable MIGRATOR;
    /// @notice The reserve vault, fixed at construction. `destroyBlackFunds` never burns its balance.
    // slither-disable-next-line naming-convention
    address public immutable RESERVE_VAULT;

    mapping(address account => bool) public isBlocked;

    event Blocked(address indexed account);
    event Unblocked(address indexed account);
    event BlackFundsDestroyed(address indexed account, uint256 amount);

    error AccountBlocked(address account);
    error AlreadyBlocked(address account);
    error NotBlocked(address account);
    error CannotDestroyReserve(address vault);
    error ZeroAddressBlock();
    error SafeHasNoCode(address safe);
    error SafeInitiallyBlocked(address safe);
    error TreeTotalExceedsMigrationSupply(uint256 treeTotal, uint256 migrationSupply);
    error ReserveHasNoCode(address vault);
    error ReserveWrongToken(address vault, address token);
    error ReserveInitiallyBlocked(address vault);
    error ZeroTreeTotal();
    error NotMigrator(address caller);
    error MigratorZero();
    error MigratorIsSafe();
    error MigratorIsReserve();
    error MigratorHasCode(address migrator);
    error MigratorInitiallyBlocked(address migrator);

    constructor(
        address safe,
        // Not zero: it has code and a matching TOKEN() (checked below), which address(0) cannot.
        // forge-lint: disable-next-line(missing-zero-check)
        address reserveVault,
        address migrator,
        uint256 treeTotal,
        address[] memory initiallyBlocked
    )
        ERC20("WiBX Utility Token", "WBX")
        ERC20Permit("WiBX Utility Token")
        ERC20Capped(MAX_SUPPLY)
        AccessControlDefaultAdminRules(2 days, safe) // safe == 0 → AccessControlInvalidDefaultAdmin(0)
    {
        if (safe.code.length == 0) revert SafeHasNoCode(safe);
        if (treeTotal == 0) revert ZeroTreeTotal(); // whole cap to treasury would leave the Migrator no headroom
        if (treeTotal > MIGRATION_SUPPLY) revert TreeTotalExceedsMigrationSupply(treeTotal, MIGRATION_SUPPLY);
        if (reserveVault.code.length == 0) revert ReserveHasNoCode(reserveVault);
        address token = address(ReserveVault(reserveVault).TOKEN());
        if (token != address(this)) revert ReserveWrongToken(reserveVault, token);
        if (migrator == address(0)) revert MigratorZero(); // inline: a helper trips missing-zero-check
        if (migrator == safe) revert MigratorIsSafe(); // before the code check: the Safe and the vault have code
        if (migrator == reserveVault) revert MigratorIsReserve();
        if (migrator.code.length != 0) revert MigratorHasCode(migrator);
        RESERVE_VAULT = reserveVault;
        MIGRATOR = migrator;
        _grantRole(BLOCKLISTER_ROLE, safe);
        _grantRole(DESTROYER_ROLE, safe);
        _mint(reserveVault, RESERVE_SUPPLY);
        uint256 treasury = MIGRATION_SUPPLY - treeTotal;
        if (treasury != 0) _mint(safe, treasury);
        _blockInitial(initiallyBlocked, safe, reserveVault, migrator); // after the mints: a blocked vault would revert them
    }

    function mint(address to, uint256 amount) external {
        if (_msgSender() != MIGRATOR) revert NotMigrator(_msgSender());
        _mint(to, amount);
    }

    function blockAccount(address account) external onlyRole(BLOCKLISTER_ROLE) {
        _block(account);
    }

    /// @notice Allowances granted before the block work again after unblock; holders can zero them while the spender is blocked,
    /// and a blocked owner can zero them too.
    /// Unexpired permits signed before the block also become valid again: a reverted permit leaves the nonce unused,
    /// unless the owner consumed that nonce meanwhile (for example with a zero-value permit).
    function unblockAccount(address account) external onlyRole(BLOCKLISTER_ROLE) {
        if (!isBlocked[account]) revert NotBlocked(account);
        isBlocked[account] = false;
        emit Unblocked(account);
    }

    /// @notice Destroy frees cap headroom (the cap is on current supply). Only MIGRATOR mints, and only up to each leaf's cap,
    /// so freed headroom is never re-minted: totalSupply == RESERVE_SUPPLY + treasury + Σclaimed − destroyed
    /// ≤ MAX_SUPPLY − destroyed. ERC20Capped stays as a backstop.
    /// The reserve vault is never destroyed, blocked or not: blocking and unblocking it stay the brake.
    function destroyBlackFunds(address account) external onlyRole(DESTROYER_ROLE) {
        if (account == RESERVE_VAULT) revert CannotDestroyReserve(account);
        if (!isBlocked[account]) revert NotBlocked(account);
        uint256 amount = balanceOf(account);
        // Skips this contract's blocklist override; ERC20Capped/ERC20 logic still runs.
        super._update(account, address(0), amount);
        emit BlackFundsDestroyed(account, amount);
    }

    // forge-lint: disable-next-item(require-revert-in-loop)
    function _blockInitial(address[] memory list, address safe, address reserveVault, address migrator) private {
        for (uint256 i = 0; i < list.length; ++i) {
            if (list[i] == safe) revert SafeInitiallyBlocked(safe);
            if (list[i] == reserveVault) revert ReserveInitiallyBlocked(reserveVault);
            if (list[i] == migrator) revert MigratorInitiallyBlocked(migrator);
            _block(list[i]);
        }
    }

    // forge-lint: disable-next-item(require-revert-in-loop)
    function _block(address account) private {
        if (account == address(0)) revert ZeroAddressBlock();
        if (isBlocked[account]) revert AlreadyBlocked(account);
        isBlocked[account] = true;
        emit Blocked(account);
    }

    function _update(address from, address to, uint256 value) internal override(ERC20, ERC20Capped) {
        if (isBlocked[from]) revert AccountBlocked(from);
        if (isBlocked[to]) revert AccountBlocked(to);
        if (isBlocked[_msgSender()]) revert AccountBlocked(_msgSender());
        super._update(from, to, value);
    }

    /// @dev A blocked owner can only write a zero allowance: `approve(x, 0)`, or a zero-value `permit`, which also
    /// consumes the nonce. Any positive value reverts, and spending from a blocked owner still reverts in `_update`.
    /// Residual: `approve(x, 0)` does not cancel a permit signed before the block, because a permit writes the value
    /// it signed; only a zero-value permit with the same nonce cancels it.
    function _approve(address owner, address spender, uint256 value, bool emitEvent) internal override {
        if (value != 0 && isBlocked[owner]) revert AccountBlocked(owner);
        if (value != 0 && isBlocked[spender]) revert AccountBlocked(spender);
        super._approve(owner, spender, value, emitEvent);
    }
}
