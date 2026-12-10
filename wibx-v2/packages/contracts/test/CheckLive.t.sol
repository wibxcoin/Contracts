// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm, VmSafe} from "forge-std/Vm.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {
    IAccessControlDefaultAdminRules
} from "@openzeppelin/contracts/access/extensions/IAccessControlDefaultAdminRules.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {CheckLive} from "../script/CheckLive.s.sol";
import {
    Deploy,
    ISafe,
    SAFE_GUARD_SLOT,
    SAFE_FALLBACK_HANDLER,
    SAFE_FALLBACK_HANDLER_SLOT,
    BENEFICIARY
} from "../script/Deploy.s.sol";
import {DeployTestBase} from "./Deploy.t.sol";
import {OldWBXMock} from "./mocks/OldWBXMock.sol";
import {MigratorMock} from "./mocks/MigratorMock.sol";

/// CheckLive with its paths repointed under ./cache/deploy-test/; the base _logs (live eth_getLogs).
contract CheckLiveDirs is CheckLive {
    constructor(string memory cfg, string memory snap, string memory out) {
        configDir = cfg;
        snapshotDir = snap;
        outDir = out;
    }

    // The base _blockHashOf needs a fork: by default the chain answers with the block the pinned meta.json names,
    // unless a test injects the raw response.
    string internal blockRaw;

    function setBlock(string memory raw) external {
        blockRaw = raw;
    }

    function _blockHashOf(uint256 n) internal view override returns (string memory) {
        if (bytes(blockRaw).length != 0) return blockRaw;
        string memory m = vm.readFile(string.concat(snapshotDir, "out/", vm.toString(n), "/meta.json"));
        return string.concat(
            '{"hash":"', vm.toString(vm.parseJsonBytes32(m, ".blockHash")), '","number":"', _hexQuantity(n), '"}'
        );
    }
}

/// CheckLiveDirs fed injected logs, filtered by emitter and topic0 like eth_getLogs. A struct array with dynamic
/// members cannot be copied to storage, so the logs are kept ABI-encoded.
contract CheckLiveHarness is CheckLiveDirs {
    bytes internal feed;

    constructor(string memory cfg, string memory snap, string memory out) CheckLiveDirs(cfg, snap, out) {}

    function setLogs(Vm.EthGetLogs[] memory logs) external {
        feed = abi.encode(logs);
    }

    function _logs(address emitter, bytes32 topic0, uint256)
        internal
        view
        override
        returns (Vm.EthGetLogs[] memory out)
    {
        Vm.EthGetLogs[] memory all = abi.decode(feed, (VmSafe.EthGetLogs[]));
        uint256 n;
        for (uint256 k = 0; k < all.length; ++k) {
            if (all[k].emitter == emitter && all[k].topics[0] == topic0) ++n;
        }
        out = new Vm.EthGetLogs[](n);
        n = 0;
        for (uint256 k = 0; k < all.length; ++k) {
            if (all[k].emitter == emitter && all[k].topics[0] == topic0) out[n++] = all[k];
        }
    }
}

contract CheckLiveTest is DeployTestBase {
    bytes32 internal constant GRANTED = keccak256("RoleGranted(bytes32,address,address)");
    bytes32 internal constant MIGRATED = keccak256("Migrated(address,uint256,uint256)");
    bytes32 internal constant BLOCKED = keccak256("Blocked(address)");
    // WBX has no such role (only MIGRATOR mints), but the Safe can grant any id: CheckLive refuses it like any other.
    bytes32 internal constant LEGACY_MINTER_ROLE = keccak256("MINTER_ROLE");
    address internal constant MB_COLD_1 = 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00;

    /// A finalized test deployment and the RoleGranted, Blocked and Migrated logs fed to its harness so far.
    struct Live {
        CheckLiveHarness h;
        address safe;
        WBX wbx;
        Migrator migrator;
        ReserveVault vault;
        address vaultSafe;
        string dir;
        string out;
        Vm.EthGetLogs[] logs;
    }

    /// 2-of-3 Safe, DeployHarness run (config <dir>cfg/, output <dir>out/), deployBlock set to "1", harness fed
    /// the three constructor grants and the two constructor blocks (sink and hacker).
    function _live(string memory label) internal returns (Live memory l) {
        string memory name = string.concat("checklive-", label);
        l.dir = _dirOf(name);
        l.out = string.concat(l.dir, "out/31337.json");
        l.safe = _newSafe(_owners3(), 2);
        (l.wbx, l.migrator, l.vault) = _setupRun(name, l.safe, _owners3(), 2).run();
        l.vaultSafe = cfgVaultSafe;
        vm.writeJson('"1"', l.out, ".deployBlock");
        l.h = new CheckLiveHarness(string.concat(l.dir, "cfg/"), "../snapshot/", string.concat(l.dir, "out/"));
        l.logs = new Vm.EthGetLogs[](5);
        l.logs[0] = _grantLog(l.wbx, l.wbx.DEFAULT_ADMIN_ROLE(), l.safe);
        l.logs[1] = _grantLog(l.wbx, l.wbx.BLOCKLISTER_ROLE(), l.safe);
        l.logs[2] = _grantLog(l.wbx, l.wbx.DESTROYER_ROLE(), l.safe);
        l.logs[3] = _blockedLog(l.wbx, SINK);
        l.logs[4] = _blockedLog(l.wbx, HACKER);
        l.h.setLogs(l.logs);
    }

    /// A RoleGranted log as eth_getLogs returns it: emitter wbx, topics [ROLE_GRANTED, role, account, sender].
    function _grantLog(WBX wbx, bytes32 role, address account) internal view returns (Vm.EthGetLogs memory) {
        bytes32[] memory t = new bytes32[](4);
        t[0] = GRANTED;
        t[1] = role;
        t[2] = bytes32(uint256(uint160(account)));
        t[3] = bytes32(uint256(uint160(address(this))));
        return VmSafe.EthGetLogs(address(wbx), t, "", bytes32(0), 0, bytes32(0), 0, 0, false);
    }

    /// A Blocked log as eth_getLogs returns it: emitter wbx, topics [BLOCKED, account].
    function _blockedLog(WBX wbx, address account) internal pure returns (Vm.EthGetLogs memory) {
        bytes32[] memory t = new bytes32[](2);
        t[0] = BLOCKED;
        t[1] = bytes32(uint256(uint160(account)));
        return VmSafe.EthGetLogs(address(wbx), t, "", bytes32(0), 0, bytes32(0), 0, 0, false);
    }

    /// A 2-of-3 Safe call; its logs are appended to the harness's feed.
    function _safeCall(Live memory l, address to, bytes memory data) internal {
        vm.recordLogs();
        _execAsSafe(l.safe, to, data, ownerKey[0], ownerKey[1]);
        _feed(l, vm.getRecordedLogs());
    }

    /// Appends the RoleGranted, Blocked and Migrated logs of `r` to the harness's feed, as eth_getLogs returns them.
    function _feed(Live memory l, Vm.Log[] memory r) internal {
        for (uint256 k = 0; k < r.length; ++k) {
            bytes32 t0 = r[k].topics[0];
            if (t0 != GRANTED && t0 != MIGRATED && t0 != BLOCKED) continue;
            Vm.EthGetLogs[] memory g = new Vm.EthGetLogs[](l.logs.length + 1);
            for (uint256 n = 0; n < l.logs.length; ++n) {
                g[n] = l.logs[n];
            }
            g[l.logs.length] = VmSafe.EthGetLogs(
                r[k].emitter, r[k].topics, r[k].data, bytes32(0), uint64(block.number), bytes32(0), 0, 0, false
            );
            l.logs = g;
        }
        l.h.setLogs(l.logs);
    }

    /// A real claim of `amount` by MB Cold 1 (its snapshot leaf), with OldWBXMock etched at OLD. Its Migrated log
    /// reaches the feed only when `logged`.
    function _claim(Live memory l, uint256 amount, bool logged) internal {
        string memory j = vm.readFile(string.concat("../snapshot/out/", vm.toString(N), "/proofs/8c.json"));
        string memory key = string.concat(".", vm.toString(MB_COLD_1));
        uint256 cap = vm.parseJsonUint(j, string.concat(key, ".cap"));
        bytes32[] memory proof = vm.parseJsonBytes32Array(j, string.concat(key, ".proof"));
        vm.etch(OLD, address(new OldWBXMock()).code);
        OldWBXMock(OLD).mint(MB_COLD_1, amount);
        vm.startPrank(MB_COLD_1);
        OldWBXMock(OLD).approve(address(l.migrator), amount);
        vm.recordLogs();
        l.migrator.claim(cap, amount, proof);
        vm.stopPrank();
        Vm.Log[] memory r = vm.getRecordedLogs();
        if (logged) _feed(l, r);
    }

    function _grant(Live memory l, bytes32 role, address account) internal {
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.grantRole, (role, account)));
    }

    // --- Role membership ---

    function test_check_passes() public {
        Live memory l = _live("passes");
        l.h.check();
    }

    /// Only the Safe's three roles: the old minter id, granted to the Migrator by the Safe, is an extra member.
    function test_check_unknownRoleGranted_reverts() public {
        Live memory l = _live("unknownRoleGranted");
        bytes32 r = LEGACY_MINTER_ROLE;
        _grant(l, r, address(l.migrator));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedRoleMember.selector, r, address(l.migrator)));
        l.h.check();
    }

    // --- Entry point (IN-01) ---

    /// Without --sig "check()", forge runs run(): it must refuse, never simulate a deploy and write a file.
    function test_run_refused() public {
        Live memory l = _live("runRefused");
        vm.expectRevert(CheckLive.UseCheckSig.selector);
        l.h.run();
    }

    // --- Deployment file ---

    function test_check_unfinalized_reverts() public {
        Live memory l = _live("unfinalized");
        vm.writeJson('"0"', l.out, ".deployBlock");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentNotFinalized.selector, l.out));
        l.h.check();
    }

    /// The base _logs is the live eth_getLogs: without a fork it reverts, so a test cannot stub it away.
    function test_check_offlineLogs_reverts() public {
        Live memory l = _live("offlineLogs");
        CheckLiveDirs live =
            new CheckLiveDirs(string.concat(l.dir, "cfg/"), "../snapshot/", string.concat(l.dir, "out/"));
        vm.expectRevert(bytes("vm.eth_getLogs: no active fork URL found"));
        live.check();
    }

    /// The chain in use has block N under another hash: the go-live aborts, whatever the pinned artifact says.
    function test_check_blockHashMismatch_reverts() public {
        Live memory l = _live("blockHashMismatch");
        string memory other = vm.toString(keccak256("other"));
        l.h.setBlock(string.concat('{"hash":"', other, '","number":"0x1936997"}'));
        bytes32 pinned = vm.parseJsonBytes32(vm.readFile(_metaPath("../snapshot/", N)), ".blockHash");
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockHashMismatch.selector, N, pinned, other));
        l.h.check();
    }

    function test_check_blockUnknown_reverts() public {
        Live memory l = _live("blockUnknown");
        l.h.setBlock("null");
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockInvalid.selector, "null"));
        l.h.check();
    }

    function test_check_deploymentSafeMismatch_reverts() public {
        Live memory l = _live("deploymentSafeMismatch");
        address other = makeAddr("otherSafe");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".safe");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentSafeMismatch.selector, l.safe, other));
        l.h.check();
    }

    function test_check_deploymentRootMismatch_reverts() public {
        Live memory l = _live("deploymentRootMismatch");
        bytes32 other = keccak256("other root");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".root");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentRootMismatch.selector, ROOT, other));
        l.h.check();
    }

    // --- Addresses and wiring (DEP-11): the JSON against _predicted, then both sides of the link ---

    function test_check_wbxAddressMismatch_reverts() public {
        Live memory l = _live("wbxAddressMismatch");
        address elsewhere = makeAddr("elsewhere");
        vm.writeJson(string.concat('"', vm.toString(elsewhere), '"'), l.out, ".wbx");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentAddressMismatch.selector, address(l.wbx), elsewhere));
        l.h.check();
    }

    function test_check_migratorAddressMismatch_reverts() public {
        Live memory l = _live("migratorAddressMismatch");
        address elsewhere = makeAddr("elsewhere");
        vm.writeJson(string.concat('"', vm.toString(elsewhere), '"'), l.out, ".migrator");
        vm.expectRevert(
            abi.encodeWithSelector(CheckLive.DeploymentAddressMismatch.selector, address(l.migrator), elsewhere)
        );
        l.h.check();
    }

    /// Reverse side, at the predicted address: another real Migrator's runtime carries another token as its immutable.
    function test_check_migratorWrongToken_reverts() public {
        Live memory l = _live("migratorWrongToken");
        address[] memory blocked = new address[](1);
        blocked[0] = HACKER;
        WBX other = _newWbx(l.safe, TREE_TOTAL, blocked);
        vm.etch(address(l.migrator), address(new Migrator(other, ROOT)).code);
        vm.expectRevert(abi.encodeWithSelector(Deploy.MigratorWrongToken.selector, address(other)));
        l.h.check();
    }

    /// WR-01: deployer, vault, WBX and Migrator all repointed at another account's trio, made at its own nonces
    /// n..n+2. The prediction holds and every getter answers right, but the Migrator is a lookalike (no burn).
    function test_check_forgedDeployer_reverts() public {
        Live memory l = _live("forgedDeployer");
        address fake = makeAddr("fakeDeployer");
        uint256 n = vm.parseJsonUint(vm.readFile(string.concat(l.dir, "cfg/31337.json")), ".deployerNonce");
        vm.setNonce(fake, uint64(n));
        address[] memory blocked = new address[](2);
        blocked[0] = SINK;
        blocked[1] = HACKER;
        vm.startPrank(fake);
        vm.recordLogs();
        ReserveVault vault = new ReserveVault(
            IERC20(vm.computeCreateAddress(fake, n + 1)), l.vaultSafe, BENEFICIARY, vm.computeCreateAddress(fake, n + 2)
        );
        WBX wbx = new WBX(l.safe, address(vault), vm.computeCreateAddress(fake, n + 2), TREE_TOTAL, blocked);
        MigratorMock m = new MigratorMock(wbx, ROOT);
        vm.stopPrank();
        l.logs = new Vm.EthGetLogs[](0);
        _feed(l, vm.getRecordedLogs());
        _json(l, ".deployer", fake);
        _json(l, ".reserveVault", address(vault));
        _json(l, ".wbx", address(wbx));
        _json(l, ".migrator", address(m));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentCodeMismatch.selector, address(m)));
        l.h.check();
    }

    /// Same length, one byte off outside the immutables: refused.
    function test_check_wbxCodeTampered_reverts() public {
        Live memory l = _live("wbxCodeTampered");
        bytes memory code = address(l.wbx).code;
        code[0] ^= 0x01;
        vm.etch(address(l.wbx), code);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentCodeMismatch.selector, address(l.wbx)));
        l.h.check();
    }

    function _json(Live memory l, string memory key, address a) internal {
        vm.writeJson(string.concat('"', vm.toString(a), '"'), l.out, key);
    }

    /// Direct side: another WBX's runtime at the predicted address keeps the storage (roles, balances) and swaps
    /// the MIGRATOR immutable.
    function test_check_wbxWrongMigrator_reverts() public {
        Live memory l = _live("wbxWrongMigrator");
        address[] memory blocked = new address[](1);
        blocked[0] = HACKER;
        WBX wbxPrime = _newWbx(l.safe, TREE_TOTAL, blocked);
        address actual = wbxPrime.MIGRATOR();
        address expected = address(l.migrator);
        vm.etch(address(l.wbx), address(wbxPrime).code);
        vm.expectRevert(abi.encodeWithSelector(Deploy.WbxWrongMigrator.selector, expected, actual));
        l.h.check();
    }

    /// _checkCode masks the PUSH32 operands of the immutables, so a WBX that differs only in RESERVE_VAULT passes it:
    /// only the getter read in _checkVault catches it.
    function test_check_wbxWrongReserveVault_reverts() public {
        Live memory l = _live("wbxWrongReserveVault");
        address otherReserve = makeAddr("otherReserve");
        bytes memory code = address(l.wbx).code;
        bytes32 from = bytes32(uint256(uint160(address(l.vault))));
        bytes32 to = bytes32(uint256(uint160(otherReserve)));
        uint256 swaps;
        for (uint256 k = 0; k + 32 <= code.length; ++k) {
            bytes32 word;
            for (uint256 b = 0; b < 32; ++b) {
                word |= bytes32(code[k + b]) >> (8 * b);
            }
            if (word != from) continue;
            for (uint256 b = 0; b < 32; ++b) {
                code[k + b] = to[b];
            }
            ++swaps;
            k += 31;
        }
        assertGt(swaps, 0, "no RESERVE_VAULT operand found");
        vm.etch(address(l.wbx), code);
        vm.expectRevert(abi.encodeWithSelector(Deploy.WbxWrongReserveVault.selector, address(l.vault), otherReserve));
        l.h.check();
    }

    /// _checkCode masks the PUSH32 operands of the immutables, so a vault that differs only in MIGRATOR passes it:
    /// only the getter read in _checkVault catches it.
    function test_check_vaultWrongMigrator_reverts() public {
        Live memory l = _live("vaultWrongMigrator");
        address other = makeAddr("otherMigrator");
        bytes memory code = address(l.vault).code;
        assertGt(_patchWord(code, address(l.migrator), other), 0, "no MIGRATOR operand found");
        vm.etch(address(l.vault), code);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongMigrator.selector, address(l.migrator), other));
        l.h.check();
    }

    // --- Balances and blocklist ---

    function test_check_deployerHasBalance_reverts() public {
        Live memory l = _live("deployerHasBalance");
        _safeCall(l, address(l.wbx), abi.encodeCall(IERC20.transfer, (address(this), 1)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeployerHasBalance.selector, 1));
        l.h.check();
    }

    function test_check_safeBalanceMoved_reverts() public {
        Live memory l = _live("safeBalanceMoved");
        uint256 t = MAX - TREE_TOTAL;
        _safeCall(l, address(l.wbx), abi.encodeCall(IERC20.transfer, (makeAddr("stranger"), 1)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeBalanceMismatch.selector, t, t - 1));
        l.h.check();
    }

    function test_check_excludedUnblocked_reverts() public {
        Live memory l = _live("excludedUnblocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.unblockAccount, (SINK)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.ExcludedNotBlocked.selector, SINK));
        l.h.check();
    }

    /// Swaps only the pin of the config `_live` wrote: the deployerNonce and the rest stay as the deploy read them.
    function _repin(Live memory l, bytes32 h) internal {
        vm.writeJson(string.concat('"', vm.toString(h), '"'), string.concat(l.dir, "cfg/31337.json"), ".manifestHash");
    }

    /// CheckLive reads the repo's meta.json, so it re-runs the deploy's input pins: a post-deploy commit that drops
    /// the hacker from the list (and is re-pinned), plus an unblockAccount, fails on the pinned HACKER.
    function test_check_hackerDroppedFromExcluded_reverts() public {
        Live memory l = _live("hackerDropped");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.unblockAccount, (HACKER)));
        string memory snap = string.concat(l.dir, "snap/");
        string memory meta = _meta(N, ROOT, TREE_TOTAL, TREASURY, _excludedOne(SINK));
        _writeSnapshot(snap, N, meta);
        _repin(l, keccak256(bytes(meta)));
        CheckLiveHarness h = new CheckLiveHarness(string.concat(l.dir, "cfg/"), snap, string.concat(l.dir, "out/"));
        h.setLogs(l.logs);
        vm.expectRevert(Deploy.HackerNotExcluded.selector);
        h.check();
    }

    /// A meta.json touched after the deploy (here one byte, same values) no longer matches the config's pin.
    function test_check_manifestChanged_reverts() public {
        Live memory l = _live("manifestChanged");
        string memory snap = string.concat(l.dir, "snap/");
        bytes memory real = vm.readFileBinary(_metaPath("../snapshot/", N));
        _writeSnapshot(snap, N, string.concat(string(real), " "));
        CheckLiveHarness h = new CheckLiveHarness(string.concat(l.dir, "cfg/"), snap, string.concat(l.dir, "out/"));
        h.setLogs(l.logs);
        vm.expectRevert(
            abi.encodeWithSelector(
                Deploy.ManifestHashMismatch.selector, keccak256(real), keccak256(bytes(string.concat(string(real), " ")))
            )
        );
        h.check();
    }

    /// A blocked Migrator means claims are stopped (WBX._update checks the minting sender).
    function test_check_migratorBlocked_reverts() public {
        Live memory l = _live("migratorBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (address(l.migrator))));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.LiveAccountBlocked.selector, address(l.migrator)));
        l.h.check();
    }

    /// An account outside the pinned artifact stays blocked: the exact-set rule refuses it, whatever else is fine.
    function test_check_extraBlocked_reverts() public {
        Live memory l = _live("extraBlocked");
        address extra = makeAddr("extra");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (extra)));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedBlockedAccount.selector, extra));
        l.h.check();
    }

    /// An excluded account missing from the logs means the log set is incomplete: fail closed, whatever else is fine.
    function test_check_blockedLogMissing_reverts() public {
        Live memory l = _live("blockedLogMissing");
        Vm.EthGetLogs[] memory g = new Vm.EthGetLogs[](4);
        for (uint256 k = 0; k < 3; ++k) {
            g[k] = l.logs[k];
        }
        g[3] = l.logs[4]; // the sink's Blocked log is dropped
        l.h.setLogs(g);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteBlockedLogs.selector, 1));
        l.h.check();
    }

    function test_check_blockedLogsEmpty_reverts() public {
        Live memory l = _live("blockedLogsEmpty");
        Vm.EthGetLogs[] memory g = new Vm.EthGetLogs[](3);
        for (uint256 k = 0; k < 3; ++k) {
            g[k] = l.logs[k];
        }
        l.h.setLogs(g);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteBlockedLogs.selector, 0));
        l.h.check();
    }

    /// Blocked and later unblocked is not blocked: the exact set is about who is blocked now.
    function test_check_extraBlockedThenUnblocked_passes() public {
        Live memory l = _live("extraBlockedThenUnblocked");
        address extra = makeAddr("extra");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (extra)));
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.unblockAccount, (extra)));
        l.h.check();
    }

    function test_check_safeBlocked_reverts() public {
        Live memory l = _live("safeBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (l.safe)));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.LiveAccountBlocked.selector, l.safe));
        l.h.check();
    }

    // --- Vault (DEP-08): the state, the Safe and the deployment keys ---

    /// A call by the vault Safe, signed by two of its owners.
    function _vaultCall(Live memory l, bytes memory data) internal {
        _execAsSafe(l.vaultSafe, address(l.vault), data, vaultOwnerKey[0], vaultOwnerKey[1]);
    }

    function test_check_vaultWrongOwner_reverts() public {
        Live memory l = _live("vaultWrongOwner");
        address alice = makeAddr("alice");
        _vaultCall(l, abi.encodeCall(Ownable2Step.transferOwnership, (alice)));
        vm.prank(alice);
        l.vault.acceptOwnership();
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongOwner.selector, l.vaultSafe, alice));
        l.h.check();
    }

    function test_check_vaultPendingOwner_reverts() public {
        Live memory l = _live("vaultPendingOwner");
        address alice = makeAddr("alice");
        _vaultCall(l, abi.encodeCall(Ownable2Step.transferOwnership, (alice)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultPendingOwner.selector, alice));
        l.h.check();
    }

    function test_check_vaultLocked_reverts() public {
        Live memory l = _live("vaultLocked");
        _vaultCall(l, abi.encodeCall(ReserveVault.lockBeneficiary, (BENEFICIARY)));
        vm.expectRevert(Deploy.VaultBeneficiaryLocked.selector);
        l.h.check();
    }

    function test_check_vaultWrongBeneficiary_reverts() public {
        Live memory l = _live("vaultWrongBeneficiary");
        address alice = makeAddr("alice");
        _vaultCall(l, abi.encodeCall(ReserveVault.setBeneficiary, (alice)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongBeneficiary.selector, BENEFICIARY, alice));
        l.h.check();
    }

    /// The first withdraw ends the go-live state, but not the supply: the formula uses the constant, so the refusal
    /// is VaultBalanceMismatch, never SupplyMismatch.
    function test_check_vaultWithdrawn_reverts() public {
        Live memory l = _live("vaultWithdrawn");
        _vaultCall(l, abi.encodeCall(ReserveVault.withdraw, (1000e18, BENEFICIARY)));
        assertEq(l.wbx.totalSupply(), TREASURY + RESERVE);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBalanceMismatch.selector, RESERVE, RESERVE - 1000e18));
        l.h.check();
    }

    function test_check_vaultBlocked_reverts() public {
        Live memory l = _live("vaultBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (address(l.vault))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBlocked.selector, address(l.vault)));
        l.h.check();
    }

    function test_check_beneficiaryBlocked_reverts() public {
        Live memory l = _live("beneficiaryBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (BENEFICIARY)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.BeneficiaryBlocked.selector, BENEFICIARY));
        l.h.check();
    }

    function test_check_vaultWrongToken_reverts() public {
        Live memory l = _live("vaultWrongToken");
        address other = makeAddr("otherToken");
        address v = address(new ReserveVault(IERC20(other), l.vaultSafe, BENEFICIARY, address(l.migrator)));
        vm.writeJson(string.concat('"', vm.toString(v), '"'), l.out, ".reserveVault");
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongToken.selector, other));
        l.h.check();
    }

    function test_check_vaultSafeModuleAdded_reverts() public {
        Live memory l = _live("vaultSafeModule");
        _execAsSafe(l.vaultSafe, l.vaultSafe, abi.encodeCall(ISafe.enableModule, (makeAddr("module"))), vaultOwnerKey[0], vaultOwnerKey[1]);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeHasModules.selector, l.vaultSafe));
        l.h.check();
    }

    /// Rewrites only `.vaultOwners` of the go-live config the harness reads.
    function _pinLive(Live memory l, address[] memory o) internal {
        string memory arr = "[";
        for (uint256 k = 0; k < o.length; ++k) {
            arr = string.concat(arr, k == 0 ? "" : ",", '"', vm.toString(o[k]), '"');
        }
        vm.writeJson(string.concat(arr, "]"), string.concat(l.dir, "cfg/31337.json"), ".vaultOwners");
    }

    function test_check_vaultOwnersDiffer_reverts() public {
        Live memory l = _live("vaultOwnersDiffer");
        address[] memory p = _vaultOwners3();
        p[2] = makeAddr("pinnedStranger");
        _pinLive(l, p);
        vm.expectRevert(abi.encodeWithSelector(Deploy.OwnerNotExpected.selector, vaultOwner[2]));
        l.h.check();
    }

    function test_check_vaultOwnersEmpty_reverts() public {
        Live memory l = _live("vaultOwnersEmpty");
        _pinLive(l, new address[](0));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultOwnersNotPinned.selector, 0));
        l.h.check();
    }

    function test_check_vaultOwnersDuplicate_reverts() public {
        Live memory l = _live("vaultOwnersDuplicate");
        address[] memory p = _vaultOwners3();
        p[1] = p[0];
        _pinLive(l, p);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultOwnersDuplicate.selector, vaultOwner[0]));
        l.h.check();
    }

    /// An owner swapped on the vault Safe after the deploy: the pinned list no longer matches the chain.
    function test_check_vaultSafeOwnerSwapped_reverts() public {
        Live memory l = _live("vaultOwnerSwapped");
        address stranger = makeAddr("swappedIn");
        address[] memory o = ISafe(l.vaultSafe).getOwners();
        _execAsSafe(
            l.vaultSafe,
            l.vaultSafe,
            abi.encodeWithSignature("swapOwner(address,address,address)", o[o.length - 2], o[o.length - 1], stranger),
            vaultOwnerKey[0],
            vaultOwnerKey[1]
        );
        assertEq(ISafe(l.vaultSafe).getOwners()[o.length - 1], stranger);
        vm.expectRevert(abi.encodeWithSelector(Deploy.OwnerNotExpected.selector, stranger));
        l.h.check();
    }

    /// Swaps `oldOwner` for `newOwner` on the vault Safe (signed by the two keys) and re-pins the list to the chain's.
    function _swapVaultOwner(Live memory l, address oldOwner, address newOwner, uint256 keyA, uint256 keyB) internal {
        address[] memory o = ISafe(l.vaultSafe).getOwners();
        address prev = address(0x1);
        for (uint256 k = 0; k < o.length; ++k) {
            if (o[k] == oldOwner) break;
            prev = o[k];
        }
        _execAsSafe(
            l.vaultSafe,
            l.vaultSafe,
            abi.encodeWithSignature("swapOwner(address,address,address)", prev, oldOwner, newOwner),
            keyA,
            keyB
        );
        _pinLive(l, ISafe(l.vaultSafe).getOwners());
    }

    /// One treasury owner on the vault Safe after the deploy, pinned list updated: allowed.
    function test_check_vaultSafeOverlapOne_passes() public {
        Live memory l = _live("vaultOverlapOne");
        _swapVaultOwner(l, vaultOwner[2], owner[0], vaultOwnerKey[0], vaultOwnerKey[1]);
        l.h.check();
    }

    /// A second treasury owner swapped in after the deploy, pinned list updated: both quorums are one pair of keys.
    function test_check_vaultSafeOverlapTwo_reverts() public {
        Live memory l = _live("vaultOverlapTwo");
        _swapVaultOwner(l, vaultOwner[2], owner[0], vaultOwnerKey[0], vaultOwnerKey[1]);
        _swapVaultOwner(l, vaultOwner[1], owner[1], vaultOwnerKey[0], ownerKey[0]);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultSafeSameOwners.selector, l.vaultSafe));
        l.h.check();
    }

    function test_check_deploymentVaultSafeMismatch_reverts() public {
        Live memory l = _live("deploymentVaultSafeMismatch");
        address other = makeAddr("otherVaultSafe");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".vaultSafe");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentVaultSafeMismatch.selector, l.vaultSafe, other));
        l.h.check();
    }

    function test_check_deploymentBeneficiaryMismatch_reverts() public {
        Live memory l = _live("deploymentBeneficiaryMismatch");
        address other = makeAddr("otherBeneficiary");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".beneficiary");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentBeneficiaryMismatch.selector, BENEFICIARY, other));
        l.h.check();
    }

    // --- Role membership edges ---

    function test_check_extraMinter_reverts() public {
        Live memory l = _live("extraMinter");
        address stranger = makeAddr("stranger");
        bytes32 r = LEGACY_MINTER_ROLE;
        _grant(l, r, stranger);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedRoleMember.selector, r, stranger));
        l.h.check();
    }

    function test_check_deployerRole_reverts() public {
        Live memory l = _live("deployerRole");
        bytes32 r = l.wbx.BLOCKLISTER_ROLE();
        _grant(l, r, address(this));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedRoleMember.selector, r, address(this)));
        l.h.check();
    }

    /// Characterization: a revoked member is still in the logs, and hasRole rules it out.
    function test_check_revokedExtra_passes() public {
        Live memory l = _live("revokedExtra");
        address stranger = makeAddr("stranger");
        bytes32 r = LEGACY_MINTER_ROLE;
        _grant(l, r, stranger);
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.revokeRole, (r, stranger)));
        assertEq(l.logs.length, 6);
        l.h.check();
    }

    // --- Supply (WR-01): totalSupply = Safe balance + Σ Migrated amounts ---

    function test_check_afterClaim_passes() public {
        Live memory l = _live("afterClaim");
        _claim(l, 1000e18, true);
        l.h.check();
    }

    /// Any claimant can send WBX to the vault: an excess balance is not a withdraw and must not fail the exit check.
    function test_check_vaultDonation_passes() public {
        Live memory l = _live("vaultDonation");
        _claim(l, 1000e18, true);
        vm.prank(MB_COLD_1);
        l.wbx.transfer(address(l.vault), 1);
        assertEq(l.wbx.balanceOf(address(l.vault)), RESERVE + 1);
        l.h.check();
    }

    /// Missing Migrated logs fail closed: the claim shows as unexplained supply.
    function test_check_unloggedClaim_reverts() public {
        Live memory l = _live("unloggedClaim");
        _claim(l, 1000e18, false);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SupplyMismatch.selector, TREASURY + RESERVE + 1000e18, TREASURY + RESERVE));
        l.h.check();
    }

    // --- Log completeness (CR-01): the logs must hold every expected grant ---

    /// Pruned receipts or a provider error swallowed into `[]` cannot hide an extra member.
    function test_check_emptyLogs_reverts() public {
        Live memory l = _live("emptyLogs");
        _grant(l, LEGACY_MINTER_ROLE, makeAddr("stranger"));
        l.h.setLogs(new Vm.EthGetLogs[](0));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteRoleLogs.selector, 0));
        l.h.check();
    }

    function test_check_emptyLogsSafeRole_reverts() public {
        Live memory l = _live("emptyLogsSafeRole");
        _grant(l, l.wbx.BLOCKLISTER_ROLE(), makeAddr("stranger"));
        l.h.setLogs(new Vm.EthGetLogs[](0));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteRoleLogs.selector, 0));
        l.h.check();
    }

    /// A truncated log set (an index that lost one constructor grant) misses the rogue grant too: fail closed.
    function test_check_laggingLogs_reverts() public {
        Live memory l = _live("laggingLogs");
        Vm.EthGetLogs[] memory truncated = new Vm.EthGetLogs[](2);
        truncated[0] = l.logs[0];
        truncated[1] = l.logs[1];
        _grant(l, LEGACY_MINTER_ROLE, makeAddr("stranger"));
        l.h.setLogs(truncated);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteRoleLogs.selector, 2));
        l.h.check();
    }

    function test_check_safeRenouncedRole_reverts() public {
        Live memory l = _live("safeRenouncedRole");
        bytes32 r = l.wbx.DESTROYER_ROLE();
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.renounceRole, (r, l.safe)));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.MissingRoleMember.selector, r, l.safe));
        l.h.check();
    }

    // --- Safe re-checks (modules, guard) and admin ---

    function test_check_moduleAdded_reverts() public {
        Live memory l = _live("moduleAdded");
        _safeCall(l, l.safe, abi.encodeCall(ISafe.enableModule, (makeAddr("module"))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeHasModules.selector, l.safe));
        l.h.check();
    }

    function test_check_guardSet_reverts() public {
        Live memory l = _live("guardSet");
        address guard = makeAddr("guard");
        vm.store(l.safe, SAFE_GUARD_SLOT, bytes32(uint256(uint160(guard))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeHasGuard.selector, l.safe, guard));
        l.h.check();
    }

    function test_check_safeFallbackHandlerNotAllowed_reverts() public {
        Live memory l = _live("safeHandler");
        vm.store(l.safe, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(address(l.wbx)))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeFallbackHandlerNotAllowed.selector, l.safe, address(l.wbx)));
        l.h.check();
    }

    function test_check_vaultSafeFallbackHandlerNotAllowed_reverts() public {
        Live memory l = _live("vaultSafeHandler");
        vm.store(l.vaultSafe, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(address(l.vault)))));
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.SafeFallbackHandlerNotAllowed.selector, l.vaultSafe, address(l.vault))
        );
        l.h.check();
    }

    function test_check_safeFallbackHandlerCodehash_reverts() public {
        Live memory l = _live("safeHandlerCode");
        vm.store(l.safe, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(SAFE_FALLBACK_HANDLER))));
        vm.etch(SAFE_FALLBACK_HANDLER, hex"6000");
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeFallbackHandlerCodehash.selector, l.safe, keccak256(hex"6000")));
        l.h.check();
    }

    function test_check_vaultSafeFallbackHandlerCodehash_reverts() public {
        Live memory l = _live("vaultSafeHandlerCode");
        vm.store(l.vaultSafe, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(SAFE_FALLBACK_HANDLER))));
        vm.etch(SAFE_FALLBACK_HANDLER, hex"6000");
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.SafeFallbackHandlerCodehash.selector, l.vaultSafe, keccak256(hex"6000"))
        );
        l.h.check();
    }

    function test_check_fallbackHandlerCanonical_passes() public {
        Live memory l = _live("handlerCanonical");
        vm.store(l.safe, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(SAFE_FALLBACK_HANDLER))));
        vm.store(l.vaultSafe, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(SAFE_FALLBACK_HANDLER))));
        l.h.check();
    }

    function test_check_pendingAdmin_reverts() public {
        Live memory l = _live("pendingAdmin");
        address stranger = makeAddr("stranger");
        _safeCall(
            l, address(l.wbx), abi.encodeCall(IAccessControlDefaultAdminRules.beginDefaultAdminTransfer, (stranger))
        );
        vm.expectRevert(abi.encodeWithSelector(Deploy.PendingAdminTransfer.selector, stranger));
        l.h.check();
    }
}
