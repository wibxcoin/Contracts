// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script} from "forge-std/Script.sol";
import {Vm, VmSafe} from "forge-std/Vm.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Safe 1.4.1 surface used by the deploy and rehearsal scripts.
interface ISafe {
    function setup(
        address[] calldata owners,
        uint256 threshold,
        address to,
        bytes calldata data,
        address fallbackHandler,
        address paymentToken,
        uint256 payment,
        address payable paymentReceiver
    ) external;
    function getOwners() external view returns (address[] memory);
    function getThreshold() external view returns (uint256);
    function nonce() external view returns (uint256);
    function getModulesPaginated(address start, uint256 pageSize)
        external
        view
        returns (address[] memory array, address next);
    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 nonce
    ) external view returns (bytes32);
    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes calldata signatures
    ) external payable returns (bool);
    function enableModule(address module) external;
    function VERSION() external view returns (string memory);
}

interface ISafeProxyFactory {
    function createProxyWithNonce(address singleton, bytes calldata initializer, uint256 saltNonce)
        external
        returns (address proxy);
}

// Canonical Safe 1.4.1 mainnet deployments (safe-deployments v1.4.1).
address constant SAFE_SINGLETON = 0x41675C099F32341bf84BFc5382aF534df5C7461a;
address constant SAFE_L2_SINGLETON = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
address constant SAFE_PROXY_FACTORY = 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67;
address constant SAFE_FALLBACK_HANDLER = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
// Runtime of a SafeProxy made by that factory (the singleton lives in slot 0, not in the code).
bytes32 constant SAFE_PROXY_CODEHASH = 0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c;
// keccak256("guard_manager.guard.address")
bytes32 constant SAFE_GUARD_SLOT = 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8;
// Where a Safe keeps its fallback handler.
bytes32 constant SAFE_FALLBACK_HANDLER_SLOT = keccak256("fallback_manager.handler.address");
// Runtime of the canonical 1.4.1 fallback handler.
bytes32 constant SAFE_FALLBACK_HANDLER_CODEHASH = 0x7c6007a5d711cea8dfd5d91f5940ec29c7f200fe511eb1fc1397b367af3c42f9;
address constant SAFE_SENTINEL = address(0x1);
// The vault beneficiary, pinned independently of script/config/<chainId>.json: the preflight compares the config to it.
address constant BENEFICIARY = 0xC1AB0c708aA638aD492D99383217C033f0eeaB95;

/// Deploys ReserveVault, WBX then Migrator from script/config/<chainId>.json and the committed snapshot artifacts.
/// The signer is the forge CLI sender only (--ledger --sender on mainnet).
contract Deploy is Script {
    struct Config {
        uint256 deployerNonce;
        address safe;
        address[] owners;
        uint256 threshold;
        uint256 snapshotBlock;
        address vaultSafe;
        address beneficiary;
        address[] vaultOwners;
        bytes32 manifestHash;
    }

    struct Inputs {
        bytes32 root;
        uint256 treeTotal;
        uint256 treasury;
        uint256 metaBlock;
        address[] blocked;
        bytes32 metaHash;
        bytes32 blockHash;
    }

    // Names differ from the WBX constructor errors: a match proves the script refused before broadcasting.
    error DeployerIsSafe(address deployer);
    error DeployerNonceMismatch(uint256 expected, uint256 actual);
    error DeployerNoncePending(uint256 confirmed, uint256 pending);
    error PendingNonceInvalid(string raw);
    error SnapshotBlockInvalid(string raw);
    error SnapshotBlockHashMismatch(uint256 blockN, bytes32 expected, string actual);
    error DeployerIs7702Delegated(address deployer);
    error SafeWithoutCode(address safe);
    error SafeIs7702Delegated(address safe);
    error SafeNotCanonicalProxy(address safe, bytes32 codehash);
    error SafeUnknownSingleton(address safe, address singleton);
    error SafeHasModules(address safe);
    error SafeHasGuard(address safe, address guard);
    error SafeFallbackHandlerNotAllowed(address safe, address handler);
    error SafeFallbackHandlerCodehash(address safe, bytes32 codehash);
    error OwnerCountMismatch(uint256 expected, uint256 actual);
    error OwnerNotExpected(address owner);
    error DeployerIsOwner(address deployer);
    error ThresholdMismatch(uint256 expected, uint256 actual);
    error ThresholdTooLow(uint256 threshold);
    error SnapshotBlockMismatch(uint256 expected, uint256 actual);
    error TreeTotalZero();
    error TreeTotalAboveCap(uint256 treeTotal, uint256 cap);
    error TreasuryMismatch(uint256 expected, uint256 actual);
    error NoBlockedAccounts();
    error HackerNotExcluded();
    error ManifestHashMismatch(bytes32 pinned, bytes32 actual);
    error SinkNotExcluded();
    error VaultSafeIsTreasurySafe(address safe);
    error VaultSafeSameOwners(address vaultSafe);
    error VaultOwnersNotPinned(uint256 count);
    error VaultOwnersDuplicate(address owner);
    error BeneficiaryNotPinned(address expected, address actual);
    error BeneficiaryExcluded(address beneficiary);
    // Postflight: the deployed state, judged after the broadcast and before the JSON is written.
    error UnexpectedRoleRevoke(bytes32 role, address account);
    error UnexpectedRoleGrant(bytes32 role, address account);
    error RoleGrantCount(uint256 count);
    error MigratorWrongToken(address token);
    error MigratorWrongRoot(bytes32 expected, bytes32 actual);
    error WbxWrongMigrator(address expected, address actual);
    error WbxWrongReserveVault(address expected, address actual);
    error VaultWrongMigrator(address expected, address actual);
    error FinalNonceMismatch(uint256 expected, uint256 actual);
    error WrongDefaultAdmin(address admin);
    error WrongAdminDelay(uint48 delay);
    error PendingAdminTransfer(address newAdmin);
    error SafeMissingRole(bytes32 role);
    error DeployerHasRole(bytes32 role);
    error DeployerHasBalance(uint256 balance);
    error SafeBalanceMismatch(uint256 expected, uint256 actual);
    error SupplyMismatch(uint256 totalSupply, uint256 safeBalance);
    error ExcludedNotBlocked(address account);
    error DeploymentAlreadyFinalized(string path);
    error VaultWrongOwner(address expected, address actual);
    error VaultPendingOwner(address pending);
    error VaultBeneficiaryLocked();
    error VaultWrongToken(address token);
    error VaultWrongBeneficiary(address expected, address actual);
    error VaultBlocked(address vault);
    error BeneficiaryBlocked(address beneficiary);
    error VaultBalanceMismatch(uint256 expected, uint256 actual);

    uint256 internal constant MIGRATION_SUPPLY = 12_000_000_000 * 10 ** 18;
    uint256 internal constant RESERVE_SUPPLY = 1_200_000_000 * 10 ** 18;
    uint256 internal constant VAULT_OWNERS = 3;
    uint256 internal constant VAULT_THRESHOLD = 2;
    bytes32 internal constant ROLE_GRANTED = keccak256("RoleGranted(bytes32,address,address)");
    bytes32 internal constant ROLE_REVOKED = keccak256("RoleRevoked(bytes32,address,address)");
    uint48 internal constant ADMIN_DELAY = 2 days; // repeats WBX's constructor value; WrongAdminDelay compares
    // Mercado Bitcoin incident wallet, pinned independently of meta.json (the artifact being checked).
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    // The hacker's sink: excluded at N, blocked from the constructor; pinned here like HACKER.
    address internal constant SINK = 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744;

    // Storage, so DeployHarness (test/) can repoint them.
    string internal configDir = "./script/config/";
    string internal snapshotDir = "../snapshot/";
    string internal outDir = "./deployments/";

    function run() external virtual returns (WBX wbx, Migrator migrator, ReserveVault vault) {
        address deployer = msg.sender; // the CLI sender; read before broadcasting
        Config memory c = _config();
        Inputs memory i = _inputs(c.snapshotBlock);
        _preflightSafe(c, deployer); // every check runs before anything is broadcast
        _preflightDeployer(deployer);
        _preflightInputs(c, i);
        _preflightBlockHash(i);
        _checkVaultSafe(c, deployer);
        (address wbxAt, address migratorAt) = _predicted(deployer, c.deployerNonce);
        vm.recordLogs(); // only the three deploys (vault, WBX, Migrator) are recorded
        vm.startBroadcast(deployer);
        vault = new ReserveVault(IERC20(wbxAt), c.vaultSafe, c.beneficiary, migratorAt);
        wbx = new WBX(c.safe, address(vault), migratorAt, i.treeTotal, i.blocked);
        migrator = new Migrator(wbx, i.root);
        vm.stopBroadcast();
        _postflight(c, i, deployer, wbx, migrator, vault, vm.getRecordedLogs()); // a failure reverts before _write
        _write(c, i, deployer, wbx, migrator, vault);
    }

    /// The one place the deploy's CREATE addresses are predicted (DEP-09): vault at n, WBX at n+1, Migrator at n+2.
    function _predicted(address deployer, uint256 deployerNonce)
        internal
        pure
        returns (address wbxAt, address migratorAt)
    {
        wbxAt = vm.computeCreateAddress(deployer, deployerNonce + 1);
        migratorAt = vm.computeCreateAddress(deployer, deployerNonce + 2);
    }

    function _postflight(
        Config memory c,
        Inputs memory i,
        address deployer,
        WBX wbx,
        Migrator migrator,
        ReserveVault vault,
        Vm.Log[] memory logs
    ) internal view {
        _checkWiring(i, wbx, migrator);
        _checkRoleEvents(c.safe, wbx, logs);
        _checkAdmin(c.safe, wbx);
        _checkRoles(c.safe, deployer, wbx);
        _checkBalances(c.safe, i.treeTotal, deployer, wbx);
        _checkBlocked(i.blocked, wbx);
        _checkVault(c.vaultSafe, wbx, vault, true);
        // DEP-09: exactly the three CREATEs. Last, so a test that expects another refusal never reaches it.
        uint256 n = vm.getNonce(deployer);
        if (n != c.deployerNonce + 3) revert FinalNonceMismatch(c.deployerNonce + 3, n);
    }

    /// The vault's whole state, shared with CheckLive. The getters are the proof for the immutables (TOKEN, MIGRATOR):
    /// `_checkCode` masks their PUSH32 operands. Its balance is compared with the RESERVE_SUPPLY constant
    /// here and only here, and no supply formula reads it. `exact` (the deploy, where nobody holds WBX yet) wants
    /// equality; CheckLive passes false: after go-live any holder can donate to the vault, so only a shortfall
    /// (the first withdraw) is refused.
    function _checkVault(address vaultSafe, WBX wbx, ReserveVault vault, bool exact) internal view {
        address owner = vault.owner();
        if (owner != vaultSafe) revert VaultWrongOwner(vaultSafe, owner);
        address pending = vault.pendingOwner();
        if (pending != address(0)) revert VaultPendingOwner(pending);
        if (vault.beneficiaryLocked()) revert VaultBeneficiaryLocked();
        address token = address(vault.TOKEN());
        if (token != address(wbx)) revert VaultWrongToken(token);
        address wbxVault = wbx.RESERVE_VAULT();
        if (wbxVault != address(vault)) revert WbxWrongReserveVault(address(vault), wbxVault);
        address migrator = wbx.MIGRATOR();
        address vaultMigrator = vault.MIGRATOR();
        if (vaultMigrator != migrator) revert VaultWrongMigrator(migrator, vaultMigrator);
        address beneficiary = vault.beneficiary();
        if (beneficiary != BENEFICIARY) revert VaultWrongBeneficiary(BENEFICIARY, beneficiary);
        if (wbx.isBlocked(address(vault))) revert VaultBlocked(address(vault));
        if (wbx.isBlocked(beneficiary)) revert BeneficiaryBlocked(beneficiary);
        uint256 balance = wbx.balanceOf(address(vault));
        if (exact ? balance != RESERVE_SUPPLY : balance < RESERVE_SUPPLY) {
            revert VaultBalanceMismatch(RESERVE_SUPPLY, balance);
        }
    }

    /// Comparing with the script's own supply literals also cross-checks them against the token.
    function _checkBalances(address safe, uint256 treeTotal, address deployer, WBX wbx) internal view {
        uint256 deployerBalance = wbx.balanceOf(deployer);
        if (deployerBalance != 0) revert DeployerHasBalance(deployerBalance);
        uint256 safeBalance = wbx.balanceOf(safe);
        if (safeBalance != MIGRATION_SUPPLY - treeTotal) {
            revert SafeBalanceMismatch(MIGRATION_SUPPLY - treeTotal, safeBalance);
        }
        uint256 supply = wbx.totalSupply();
        if (supply != safeBalance + RESERVE_SUPPLY) revert SupplyMismatch(supply, safeBalance + RESERVE_SUPPLY);
    }

    function _checkBlocked(address[] memory blocked, WBX wbx) internal view {
        for (uint256 k = 0; k < blocked.length; ++k) {
            if (!wbx.isBlocked(blocked[k])) revert ExcludedNotBlocked(blocked[k]);
        }
    }

    /// Both sides of the WBX<->Migrator link: reverse, root, then direct. With real contracts the direct side
    /// cannot fail once the reverse holds (the Migrator's constructor checks the back-pointer); it is kept so a
    /// signer's CheckLive never relies on that.
    function _checkWiring(Inputs memory i, WBX wbx, Migrator migrator) internal view {
        address token = address(migrator.WBX());
        // Also rules out the legacy token: the fresh CREATE cannot land on OLD, which has code (EIP-684).
        if (token != address(wbx)) revert MigratorWrongToken(token);
        bytes32 root = migrator.MERKLE_ROOT();
        if (root != i.root) revert MigratorWrongRoot(i.root, root);
        address m = wbx.MIGRATOR();
        if (m != address(migrator)) revert WbxWrongMigrator(address(migrator), m);
    }

    function _checkAdmin(address safe, WBX wbx) internal view {
        address admin = wbx.defaultAdmin();
        if (admin != safe) revert WrongDefaultAdmin(admin);
        uint48 delay = wbx.defaultAdminDelay();
        if (delay != ADMIN_DELAY) revert WrongAdminDelay(delay);
        (address pending,) = wbx.pendingDefaultAdmin();
        if (pending != address(0)) revert PendingAdminTransfer(pending);
    }

    /// No role mints: the mint belongs to MIGRATOR, fixed in the WBX constructor. The Safe holds the three roles.
    function _checkRoles(address safe, address deployer, WBX wbx) internal view {
        bytes32[3] memory roles = [wbx.DEFAULT_ADMIN_ROLE(), wbx.BLOCKLISTER_ROLE(), wbx.DESTROYER_ROLE()];
        for (uint256 k = 0; k < 3; ++k) {
            if (!wbx.hasRole(roles[k], safe)) revert SafeMissingRole(roles[k]);
            if (wbx.hasRole(roles[k], deployer)) revert DeployerHasRole(roles[k]);
        }
    }

    /// What the token emitted decides: exactly the three Safe grants, no revoke. Other emitters are ignored.
    function _checkRoleEvents(address safe, WBX wbx, Vm.Log[] memory logs) internal view {
        uint256 grants;
        for (uint256 k = 0; k < logs.length; ++k) {
            if (logs[k].emitter != address(wbx)) continue;
            bytes32 t0 = logs[k].topics[0];
            if (t0 == ROLE_REVOKED) {
                revert UnexpectedRoleRevoke(logs[k].topics[1], address(uint160(uint256(logs[k].topics[2]))));
            }
            if (t0 != ROLE_GRANTED) continue;
            bytes32 role = logs[k].topics[1];
            address account = address(uint160(uint256(logs[k].topics[2])));
            if (account != safe) revert UnexpectedRoleGrant(role, account);
            if (!_isSafeRole(wbx, role)) revert UnexpectedRoleGrant(role, account);
            ++grants;
        }
        if (grants != 3) revert RoleGrantCount(grants);
    }

    function _isSafeRole(WBX wbx, bytes32 role) internal view returns (bool) {
        return role == wbx.DEFAULT_ADMIN_ROLE() || role == wbx.BLOCKLISTER_ROLE() || role == wbx.DESTROYER_ROLE();
    }

    /// An active delegation lets anyone CREATE through the deployer and burn nonce n+2, and so does a pending tx:
    /// either leaves the WBX without its Migrator forever. Both are refused before anything is broadcast.
    function _preflightDeployer(address deployer) internal {
        uint256 confirmed = vm.getNonce(deployer);
        uint256 pending = _pendingNonce(deployer);
        if (pending != confirmed) revert DeployerNoncePending(confirmed, pending);
        // EIP-3541: deployed code cannot start with 0xEF, so the prefix alone marks a 7702 designator. Never
        // code.length: the deployer of the tests is a contract.
        if (bytes3(deployer.code) == bytes3(hex"ef0100")) revert DeployerIs7702Delegated(deployer);
    }

    /// The pending-pool nonce, from the fork's RPC, read as the raw JSON text (vm.rpcJson) so the type and any leading
    /// zeros stay visible to _parseQuantity. DeployHarness (test/) overrides it: the base needs a fork.
    function _pendingNonce(address a) internal virtual returns (uint256) {
        return _parseQuantity(vm.rpcJson("eth_getTransactionCount", string.concat('["', vm.toString(a), '","pending"]')));
    }

    /// The raw JSON `result` of a pending-nonce read: `"0x` + 1 to 16 lowercase hex digits + `"`, no leading zero
    /// except exactly `"0x0"`, below 2^64 - 1. Anything else reverts PendingNonceInvalid(raw).
    function _parseQuantity(string memory raw) internal pure returns (uint256 n) {
        bytes memory b = bytes(raw);
        if (b.length < 5) revert PendingNonceInvalid(raw);
        if (b.length > 20) revert PendingNonceInvalid(raw);
        if (b[0] != '"') revert PendingNonceInvalid(raw);
        if (b[1] != "0") revert PendingNonceInvalid(raw);
        if (b[2] != "x") revert PendingNonceInvalid(raw);
        if (b[b.length - 1] != '"') revert PendingNonceInvalid(raw);
        if (b[3] == "0") {
            if (b.length != 5) revert PendingNonceInvalid(raw);
        }
        for (uint256 k = 3; k < b.length - 1; ++k) {
            uint8 c = uint8(b[k]);
            uint256 d;
            if (c >= 0x30 && c <= 0x39) d = c - 0x30;
            else if (c >= 0x61 && c <= 0x66) d = c - 0x57;
            else revert PendingNonceInvalid(raw);
            n = n * 16 + d;
        }
        if (n >= type(uint64).max) revert PendingNonceInvalid(raw);
    }

    /// Block `n` as the RPC in use returns it, the raw JSON text of `eth_getBlockByNumber` (vm.rpcJson), so the type
    /// of every field stays visible to _parseBlockHash. DeployHarness (test/) overrides it: the base needs a fork.
    function _blockHashOf(uint256 n) internal virtual returns (string memory) {
        return vm.rpcJson("eth_getBlockByNumber", string.concat('["', _hexQuantity(n), '",false]'));
    }

    /// The minimal lowercase hex quantity the JSON-RPC spec asks for: `0x` + digits, no leading zero, `0x0` for zero.
    function _hexQuantity(uint256 n) internal pure returns (string memory) {
        if (n == 0) return "0x0";
        uint256 len;
        for (uint256 t = n; t != 0; t >>= 4) {
            ++len;
        }
        bytes memory out = new bytes(len + 2);
        out[0] = "0";
        out[1] = "x";
        bytes16 digits = "0123456789abcdef";
        for (uint256 k = len + 1; k >= 2; --k) {
            out[k] = digits[n & 15];
            n >>= 4;
        }
        return string(out);
    }

    /// The raw JSON `result` of eth_getBlockByNumber(n): an object whose `.number` is exactly _hexQuantity(n) and whose
    /// `.hash` is exactly the lowercase text of `want`. Anything else reverts: SnapshotBlockInvalid(raw) for a
    /// response that is not that block (`null` for an unknown block, an array, a missing or non-canonical `.number`),
    /// SnapshotBlockHashMismatch for a block with another hash. Strings are compared as text: no case folding.
    function _parseBlockHash(string memory raw, uint256 n, bytes32 want) internal view {
        bytes memory b = bytes(raw);
        if (b.length == 0) revert SnapshotBlockInvalid(raw);
        if (b[0] != "{") revert SnapshotBlockInvalid(raw);
        if (!vm.keyExistsJson(raw, ".hash")) revert SnapshotBlockInvalid(raw);
        if (!vm.keyExistsJson(raw, ".number")) revert SnapshotBlockInvalid(raw);
        if (!_eq(vm.parseJsonString(raw, ".number"), _hexQuantity(n))) revert SnapshotBlockInvalid(raw);
        string memory got = vm.parseJsonString(raw, ".hash");
        if (!_eq(got, vm.toString(want))) revert SnapshotBlockHashMismatch(n, want, got);
    }

    /// The artifact's block must be the chain's block: the pin of meta.json fixes the bytes, this fixes the block.
    function _preflightBlockHash(Inputs memory i) internal {
        _parseBlockHash(_blockHashOf(i.metaBlock), i.metaBlock, i.blockHash);
    }

    function _preflightSafe(Config memory c, address deployer) internal view {
        _checkSafe(c, deployer);
        // On-chain double-broadcast guard: any earlier deploy from this sender moved its nonce off the pin.
        uint256 nonce = vm.getNonce(deployer);
        if (nonce != c.deployerNonce) revert DeployerNonceMismatch(c.deployerNonce, nonce);
    }

    /// Safe identity checks shared with CheckLive: everything but the deployer-nonce pin, which only holds
    /// before the deploy. One `if` per condition, so each failing side is its own covered branch.
    function _checkSafe(Config memory c, address deployer) internal view {
        _checkSafeShape(c.safe, deployer);
        _checkOwnersAndThreshold(c.safe, c.owners, c.threshold, deployer);
    }

    /// The vault Safe: the same canonical-Safe checks, a Safe other than the treasury's, and its owners compared with
    /// the pinned `vaultOwners` of the config (taken from the vault signer acceptance table, never from the Safe
    /// itself): exactly 3, no repeats, same set in any order, threshold 2. Shared with CheckLive. Two or more owners
    /// shared with the treasury Safe (the threshold of both) are refused: they would sign on both Safes alone. One
    /// shared owner is allowed and recorded in the RUNBOOK.
    function _checkVaultSafe(Config memory c, address deployer) internal view {
        if (c.vaultSafe == c.safe) revert VaultSafeIsTreasurySafe(c.safe);
        _checkSafeShape(c.vaultSafe, deployer);
        if (c.vaultOwners.length != VAULT_OWNERS) revert VaultOwnersNotPinned(c.vaultOwners.length);
        _requireUnique(c.vaultOwners);
        _checkOwnersAndThreshold(c.vaultSafe, c.vaultOwners, VAULT_THRESHOLD, deployer);
        if (_sharedOwners(c.owners, c.vaultOwners) >= VAULT_THRESHOLD) revert VaultSafeSameOwners(c.vaultSafe);
    }

    /// Canonical proxy, no modules, no guard, and a fallback handler that is zero or the canonical one with its pinned
    /// runtime: a handler runs with the Safe as msg.sender, so any other address (even one with no code yet) is refused.
    function _checkSafeShape(address safe, address deployer) internal view {
        if (safe == deployer) revert DeployerIsSafe(deployer);
        bytes memory code = safe.code;
        if (code.length == 0) revert SafeWithoutCode(safe);
        // EIP-3541: deployed code cannot start with 0xEF, so the prefix alone marks a 7702 designator.
        if (bytes3(code) == bytes3(hex"ef0100")) revert SafeIs7702Delegated(safe);
        if (safe.codehash != SAFE_PROXY_CODEHASH) revert SafeNotCanonicalProxy(safe, safe.codehash);
        address singleton = address(uint160(uint256(vm.load(safe, bytes32(0)))));
        if (singleton != SAFE_SINGLETON) {
            if (singleton != SAFE_L2_SINGLETON) revert SafeUnknownSingleton(safe, singleton);
        }
        (address[] memory modules,) = ISafe(safe).getModulesPaginated(SAFE_SENTINEL, 1);
        if (modules.length != 0) revert SafeHasModules(safe);
        address guard = address(uint160(uint256(vm.load(safe, SAFE_GUARD_SLOT))));
        if (guard != address(0)) revert SafeHasGuard(safe, guard);
        address handler = address(uint160(uint256(vm.load(safe, SAFE_FALLBACK_HANDLER_SLOT))));
        if (handler != address(0)) {
            if (handler != SAFE_FALLBACK_HANDLER) revert SafeFallbackHandlerNotAllowed(safe, handler);
            if (handler.codehash != SAFE_FALLBACK_HANDLER_CODEHASH) {
                revert SafeFallbackHandlerCodehash(safe, handler.codehash);
            }
        }
    }

    function _checkOwnersAndThreshold(address safe, address[] memory expected, uint256 expectedThreshold, address deployer)
        internal
        view
    {
        _preflightOwners(safe, expected, deployer);
        uint256 threshold = ISafe(safe).getThreshold();
        if (threshold != expectedThreshold) revert ThresholdMismatch(expectedThreshold, threshold);
        if (threshold < 2) revert ThresholdTooLow(threshold);
    }

    /// The manifest pin first: the hash of the meta.json bytes covers every value in it, so a changed byte, root,
    /// total or list stops here with the cause. The rules after it name the cause for a re-pinned artifact.
    /// Zero and cap come before the treasury subtraction, so it cannot underflow.
    function _preflightInputs(Config memory c, Inputs memory i) internal pure {
        if (i.metaHash != c.manifestHash) revert ManifestHashMismatch(c.manifestHash, i.metaHash);
        if (i.metaBlock != c.snapshotBlock) revert SnapshotBlockMismatch(c.snapshotBlock, i.metaBlock);
        if (i.treeTotal == 0) revert TreeTotalZero();
        if (i.treeTotal > MIGRATION_SUPPLY) revert TreeTotalAboveCap(i.treeTotal, MIGRATION_SUPPLY);
        if (i.treasury != MIGRATION_SUPPLY - i.treeTotal) {
            revert TreasuryMismatch(MIGRATION_SUPPLY - i.treeTotal, i.treasury);
        }
        // A truncated list would deploy with the hacker unblocked. _checkBlocked then covers it.
        if (i.blocked.length == 0) revert NoBlockedAccounts();
        if (!_contains(i.blocked, HACKER)) revert HackerNotExcluded();
        if (!_contains(i.blocked, SINK)) revert SinkNotExcluded();
        // The literal is the pin; the config only makes it visible. Excluded means blocked at deploy: no withdraw lands.
        if (c.beneficiary != BENEFICIARY) revert BeneficiaryNotPinned(BENEFICIARY, c.beneficiary);
        if (_contains(i.blocked, c.beneficiary)) revert BeneficiaryExcluded(c.beneficiary);
    }

    /// Same length and every (unique) Safe owner in the expected list means equal sets, in any order.
    function _preflightOwners(address safe, address[] memory expected, address deployer) internal view {
        address[] memory owners = ISafe(safe).getOwners();
        if (owners.length != expected.length) revert OwnerCountMismatch(expected.length, owners.length);
        for (uint256 k = 0; k < owners.length; ++k) {
            if (!_contains(expected, owners[k])) revert OwnerNotExpected(owners[k]);
            if (owners[k] == deployer) revert DeployerIsOwner(deployer);
        }
    }

    function _requireUnique(address[] memory list) internal pure {
        for (uint256 k = 0; k < list.length; ++k) {
            for (uint256 m = k + 1; m < list.length; ++m) {
                if (list[k] == list[m]) revert VaultOwnersDuplicate(list[k]);
            }
        }
    }

    /// How many of `b` are in `a`; Safe owners are unique, so the count is exact.
    function _sharedOwners(address[] memory a, address[] memory b) internal pure returns (uint256 n) {
        for (uint256 k = 0; k < b.length; ++k) {
            if (_contains(a, b[k])) ++n;
        }
    }

    function _contains(address[] memory list, address a) internal pure returns (bool) {
        for (uint256 k = 0; k < list.length; ++k) {
            if (list[k] == a) return true;
        }
        return false;
    }

    function _config() internal view returns (Config memory c) {
        string memory j = vm.readFile(string.concat(configDir, vm.toString(block.chainid), ".json"));
        c.deployerNonce = vm.parseJsonUint(j, ".deployerNonce");
        c.safe = vm.parseJsonAddress(j, ".safe");
        c.owners = vm.parseJsonAddressArray(j, ".owners");
        c.threshold = vm.parseJsonUint(j, ".threshold");
        c.snapshotBlock = vm.parseJsonUint(j, ".snapshotBlock");
        c.vaultSafe = vm.parseJsonAddress(j, ".vaultSafe");
        c.beneficiary = vm.parseJsonAddress(j, ".beneficiary");
        // Not validated here: the preflight and CheckLive judge it, so a placeholder config still reads.
        c.vaultOwners = vm.parseJsonAddressArray(j, ".vaultOwners");
        c.manifestHash = vm.parseJsonBytes32(j, ".manifestHash"); // required: a config without the pin does not load
    }

    /// The one read of meta.json: the harness overrides it to prove the parse goes through the bytes the pin hashes.
    function _readMeta(string memory path) internal view virtual returns (bytes memory) {
        return vm.readFileBinary(path);
    }

    /// meta.json is the only source of the deploy's inputs, the blocklist included. The config pins the keccak256 of its
    /// bytes (the file is `text eol=lf` in git), so a changed value, a reformat or a changed list fails the pin first.
    /// The reviewed exclusion list is only an input of the generator and is never read here.
    function _inputs(uint256 snapshotBlock) internal view returns (Inputs memory i) {
        string memory path = string.concat(snapshotDir, "out/", vm.toString(snapshotBlock), "/meta.json");
        bytes memory raw = _readMeta(path);
        i.metaHash = keccak256(raw);
        string memory m = string(raw); // parse exactly the bytes the pin hashed
        i.root = vm.parseJsonBytes32(m, ".root");
        i.treeTotal = vm.parseJsonUint(m, ".treeTotal"); // decimal strings parse exactly
        i.treasury = vm.parseJsonUint(m, ".treasury");
        i.metaBlock = vm.parseJsonUint(m, ".block");
        i.blockHash = vm.parseJsonBytes32(m, ".blockHash");
        // An empty list is spelled out: it never depends on how the cheatcode decodes `[]`.
        i.blocked = vm.keyExistsJson(m, ".excluded[0]") ? vm.parseJsonAddressArray(m, ".excluded") : new address[](0);
    }

    /// Where `_write` puts the record. `Other` (not a script: `forge test`) writes the final path directly.
    enum WriteMode {
        Other,
        DryRun,
        Broadcast
    }

    /// One expression, no branch: the harness overrides it, so the base is covered by the unforced tests.
    function _isDryRun() internal view virtual returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptDryRun);
    }

    function _isBroadcast() internal view virtual returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast);
    }

    function _modeOf(bool dry, bool bcast) internal pure returns (WriteMode) {
        if (dry) return WriteMode.DryRun;
        if (bcast) return WriteMode.Broadcast;
        return WriteMode.Other;
    }

    /// `sub` is the directory to create, `path` the file. A broadcast's draft is named by the deployer nonce the
    /// config pins, which is the nonce of the run's first CREATE, so each broadcast has a draft of its own.
    function _writePath(WriteMode m, string memory dir, uint256 chainId, uint256 deployerNonce)
        internal
        pure
        returns (string memory sub, string memory path)
    {
        string memory chain = vm.toString(chainId);
        if (m == WriteMode.DryRun) {
            sub = string.concat(dir, "dry-run/");
            path = string.concat(sub, chain, ".json");
        } else if (m == WriteMode.Broadcast) {
            sub = string.concat(dir, "drafts/");
            path = string.concat(sub, chain, "-", vm.toString(deployerNonce), ".json");
        } else {
            sub = dir;
            path = string.concat(dir, chain, ".json");
        }
    }

    /// Three modes. A simulation (`forge script` without --broadcast) writes only `dry-run/<chain>.json` and never
    /// reads the final file. A broadcast writes a draft `drafts/<chain>-<nonce>.json` and refuses when the final
    /// file is already finalized. The final `<chain>.json` is written directly only outside a script (`forge test`);
    /// on a real chain it is made from the draft by the wrapper's finalize step. deployBlock "0" marks a record
    /// unfinalized: only the wrappers set the real block, from the receipts.
    function _write(
        Config memory c,
        Inputs memory i,
        address deployer,
        WBX wbx,
        Migrator migrator,
        ReserveVault vault
    ) internal {
        WriteMode m = _modeOf(_isDryRun(), _isBroadcast());
        string memory finalPath = string.concat(outDir, vm.toString(block.chainid), ".json");
        if (m != WriteMode.DryRun && vm.exists(finalPath)) {
            if (!_eq(vm.parseJsonString(vm.readFile(finalPath), ".deployBlock"), "0")) {
                revert DeploymentAlreadyFinalized(finalPath);
            }
        }
        (string memory sub, string memory path) = _writePath(m, outDir, block.chainid, c.deployerNonce);
        string memory o = "deployment";
        vm.serializeAddress(o, "beneficiary", c.beneficiary);
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeString(o, "deployBlock", "0");
        vm.serializeAddress(o, "deployer", deployer);
        vm.serializeAddress(o, "migrator", address(migrator));
        vm.serializeAddress(o, "oldToken", address(migrator.OLD()));
        vm.serializeAddress(o, "reserveVault", address(vault));
        vm.serializeBytes32(o, "root", i.root);
        vm.serializeAddress(o, "safe", c.safe);
        vm.serializeString(o, "snapshotBlock", vm.toString(c.snapshotBlock));
        vm.serializeString(o, "treeTotal", vm.toString(i.treeTotal));
        vm.serializeAddress(o, "vaultSafe", c.vaultSafe);
        string memory json = vm.serializeAddress(o, "wbx", address(wbx));
        vm.createDir(sub, true);
        vm.writeJson(json, path);
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
