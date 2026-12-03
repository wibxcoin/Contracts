// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";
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
    }

    struct Inputs {
        bytes32 root;
        uint256 treeTotal;
        uint256 treasury;
        uint256 metaBlock;
        address[] blocked;
    }

    // Names differ from the WBX constructor errors: a match proves the script refused before broadcasting.
    error DeployerIsSafe(address deployer);
    error DeployerNonceMismatch(uint256 expected, uint256 actual);
    error DeployerNoncePending(uint256 confirmed, uint256 pending);
    error DeployerIs7702Delegated(address deployer);
    error SafeWithoutCode(address safe);
    error SafeIs7702Delegated(address safe);
    error SafeNotCanonicalProxy(address safe, bytes32 codehash);
    error SafeUnknownSingleton(address safe, address singleton);
    error SafeHasModules(address safe);
    error SafeHasGuard(address safe, address guard);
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
    error VaultSafeIsTreasurySafe(address safe);
    error VaultSafeSameOwners(address vaultSafe);
    error BeneficiaryNotPinned(address expected, address actual);
    error BeneficiaryExcluded(address beneficiary);
    // Postflight: the deployed state, judged after the broadcast and before the JSON is written.
    error UnexpectedRoleRevoke(bytes32 role, address account);
    error UnexpectedRoleGrant(bytes32 role, address account);
    error RoleGrantCount(uint256 count);
    error MigratorWrongToken(address token);
    error MigratorWrongRoot(bytes32 expected, bytes32 actual);
    error WbxWrongMigrator(address expected, address actual);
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
    // Mercado Bitcoin incident wallet, pinned independently of excluded.json (the artifact being checked).
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;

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
        _checkVaultSafe(c, deployer);
        (address wbxAt, address migratorAt) = _predicted(deployer, c.deployerNonce);
        vm.recordLogs(); // only the three deploys (vault, WBX, Migrator) are recorded
        vm.startBroadcast(deployer);
        vault = new ReserveVault(IERC20(wbxAt), c.vaultSafe, c.beneficiary);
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

    /// The vault's whole state, shared with CheckLive. Its balance is compared with the RESERVE_SUPPLY constant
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

    /// The pending-pool nonce, from the fork's RPC. DeployHarness (test/) overrides it: the base needs a fork.
    function _pendingNonce(address a) internal virtual returns (uint256) {
        return _quantity(vm.rpc("eth_getTransactionCount", string.concat('["', vm.toString(a), '","pending"]')));
    }

    /// vm.rpc returns a JSON-RPC quantity as minimal big-endian bytes (0x01, 0x0100...).
    function _quantity(bytes memory q) internal pure returns (uint256) {
        return uint256(bytes32(q)) >> (256 - 8 * q.length);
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

    /// The vault Safe: the same canonical-Safe checks, exactly 3 owners and threshold 2 read from the chain (the config
    /// names no owners), a Safe other than the treasury's, and an owner set that is not the treasury's. Shared with
    /// CheckLive. Only an identical set is refused: a partial overlap is a go-live decision for the RUNBOOK.
    function _checkVaultSafe(Config memory c, address deployer) internal view {
        if (c.vaultSafe == c.safe) revert VaultSafeIsTreasurySafe(c.safe);
        _checkSafeShape(c.vaultSafe, deployer);
        address[] memory owners = ISafe(c.vaultSafe).getOwners();
        if (owners.length != VAULT_OWNERS) revert OwnerCountMismatch(VAULT_OWNERS, owners.length);
        _checkOwnersAndThreshold(c.vaultSafe, owners, VAULT_THRESHOLD, deployer);
        if (_sameSet(owners, ISafe(c.safe).getOwners())) revert VaultSafeSameOwners(c.vaultSafe);
    }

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

    /// Zero and cap first, so the treasury subtraction cannot underflow.
    function _preflightInputs(Config memory c, Inputs memory i) internal pure {
        if (i.metaBlock != c.snapshotBlock) revert SnapshotBlockMismatch(c.snapshotBlock, i.metaBlock);
        if (i.treeTotal == 0) revert TreeTotalZero();
        if (i.treeTotal > MIGRATION_SUPPLY) revert TreeTotalAboveCap(i.treeTotal, MIGRATION_SUPPLY);
        if (i.treasury != MIGRATION_SUPPLY - i.treeTotal) {
            revert TreasuryMismatch(MIGRATION_SUPPLY - i.treeTotal, i.treasury);
        }
        // A truncated excluded.json would deploy with the hacker unblocked. _checkBlocked then covers it.
        if (i.blocked.length == 0) revert NoBlockedAccounts();
        if (!_contains(i.blocked, HACKER)) revert HackerNotExcluded();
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

    /// Equal sets in any order (Safe owners are unique).
    function _sameSet(address[] memory a, address[] memory b) internal pure returns (bool) {
        if (a.length != b.length) return false;
        for (uint256 k = 0; k < a.length; ++k) {
            if (!_contains(b, a[k])) return false;
        }
        return true;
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
    }

    function _inputs(uint256 snapshotBlock) internal view returns (Inputs memory i) {
        string memory m = vm.readFile(string.concat(snapshotDir, "out/", vm.toString(snapshotBlock), "/meta.json"));
        i.root = vm.parseJsonBytes32(m, ".root");
        i.treeTotal = vm.parseJsonUint(m, ".treeTotal"); // decimal strings parse exactly
        i.treasury = vm.parseJsonUint(m, ".treasury");
        i.metaBlock = vm.parseJsonUint(m, ".block");
        i.blocked = _excluded(vm.readFile(string.concat(snapshotDir, "excluded.json")));
    }

    /// excluded.json is a top-level array of {address, evidence, reason}; `$[*].address` does not parse.
    function _excluded(string memory j) internal view returns (address[] memory a) {
        uint256 n;
        while (vm.keyExistsJson(j, string.concat("$[", vm.toString(n), "]"))) ++n;
        a = new address[](n);
        for (uint256 k = 0; k < n; ++k) {
            a[k] = vm.parseJsonAddress(j, string.concat("$[", vm.toString(k), "].address"));
        }
    }

    /// deployBlock "0" marks the file unfinalized: only the wrappers set it, from the receipts. Consumers must
    /// reject a "0" file. A finalized file is never replaced, so a later dry run cannot clobber it.
    function _write(
        Config memory c,
        Inputs memory i,
        address deployer,
        WBX wbx,
        Migrator migrator,
        ReserveVault vault
    ) internal {
        string memory path = string.concat(outDir, vm.toString(block.chainid), ".json");
        if (vm.exists(path)) {
            if (!_eq(vm.parseJsonString(vm.readFile(path), ".deployBlock"), "0")) {
                revert DeploymentAlreadyFinalized(path);
            }
        }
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
        vm.createDir(outDir, true);
        vm.writeJson(json, path);
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
