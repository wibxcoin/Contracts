// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ReserveVault} from "./ReserveVault.sol";
import {AccessControlDefaultAdminRules} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";

/// @notice Admin rotation: the 2-step DEFAULT_ADMIN_ROLE transfer moves only the admin role. The old Safe keeps
/// BLOCKLISTER_ROLE and DESTROYER_ROLE until revoked, so the new admin must grant them to itself and revoke them
/// from the old Safe in the same batch as acceptDefaultAdminTransfer (runbook LNCH-03).
contract WBX is ERC20, ERC20Permit, ERC20Capped, AccessControlDefaultAdminRules {
    uint256 public constant MIGRATION_SUPPLY = 12_000_000_000 * 10 ** 18;
    uint256 public constant RESERVE_SUPPLY = 1_200_000_000 * 10 ** 18;
    uint256 public constant MAX_SUPPLY = MIGRATION_SUPPLY + RESERVE_SUPPLY;
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant BLOCKLISTER_ROLE = keccak256("BLOCKLISTER_ROLE");
    bytes32 public constant DESTROYER_ROLE = keccak256("DESTROYER_ROLE");

    mapping(address account => bool) public isBlocked;

    event Blocked(address indexed account);
    event Unblocked(address indexed account);
    event BlackFundsDestroyed(address indexed account, uint256 amount);

    error AccountBlocked(address account);
    error AlreadyBlocked(address account);
    error NotBlocked(address account);
    error ZeroAddressBlock();
    error SafeHasNoCode(address safe);
    error SafeInitiallyBlocked(address safe);
    error TreeTotalExceedsMigrationSupply(uint256 treeTotal, uint256 migrationSupply);
    error ReserveHasNoCode(address vault);
    error ReserveWrongToken(address vault, address token);
    error ReserveInitiallyBlocked(address vault);
    error ZeroTreeTotal();

    constructor(address safe, address reserveVault, uint256 treeTotal, address[] memory initiallyBlocked)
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
        _grantRole(BLOCKLISTER_ROLE, safe);
        _grantRole(DESTROYER_ROLE, safe);
        _mint(reserveVault, RESERVE_SUPPLY);
        uint256 treasury = MIGRATION_SUPPLY - treeTotal;
        if (treasury != 0) _mint(safe, treasury);
        // forge-lint: disable-next-item(require-revert-in-loop)
        for (uint256 i = 0; i < initiallyBlocked.length; ++i) {
            if (initiallyBlocked[i] == safe) revert SafeInitiallyBlocked(safe);
            if (initiallyBlocked[i] == reserveVault) revert ReserveInitiallyBlocked(reserveVault);
            _block(initiallyBlocked[i]);
        }
    }

    function mint(address to, uint256 amount) external onlyRole(MINTER_ROLE) {
        _mint(to, amount);
    }

    function blockAccount(address account) external onlyRole(BLOCKLISTER_ROLE) {
        _block(account);
    }

    /// @notice Allowances granted before the block work again after unblock; holders can zero them while the spender is blocked.
    /// Unexpired permits signed before the block also become valid again: a reverted permit leaves the nonce unused.
    function unblockAccount(address account) external onlyRole(BLOCKLISTER_ROLE) {
        if (!isBlocked[account]) revert NotBlocked(account);
        isBlocked[account] = false;
        emit Unblocked(account);
    }

    /// @notice Destroy frees cap headroom (the cap is on current supply); governance rule LNCH-03 controls who may mint into it.
    function destroyBlackFunds(address account) external onlyRole(DESTROYER_ROLE) {
        if (!isBlocked[account]) revert NotBlocked(account);
        uint256 amount = balanceOf(account);
        // Skips this contract's blocklist override; ERC20Capped/ERC20 logic still runs.
        super._update(account, address(0), amount);
        emit BlackFundsDestroyed(account, amount);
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

    function _approve(address owner, address spender, uint256 value, bool emitEvent) internal override {
        if (isBlocked[owner]) revert AccountBlocked(owner);
        if (value != 0 && isBlocked[spender]) revert AccountBlocked(spender);
        super._approve(owner, spender, value, emitEvent);
    }
}
