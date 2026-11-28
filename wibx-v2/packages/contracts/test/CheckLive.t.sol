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
import {Deploy, ISafe, SAFE_GUARD_SLOT, BENEFICIARY} from "../script/Deploy.s.sol";
import {DeployTestBase} from "./Deploy.t.sol";
import {OldWBXMock} from "./mocks/OldWBXMock.sol";

/// CheckLive with its paths repointed under ./cache/deploy-test/; the base _logs (live eth_getLogs).
contract CheckLiveDirs is CheckLive {
    constructor(string memory cfg, string memory snap, string memory out) {
        configDir = cfg;
        snapshotDir = snap;
        outDir = out;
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
    address internal constant MB_COLD_1 = 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00;

    /// A finalized test deployment and the RoleGranted and Migrated logs fed to its harness so far.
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
    /// the three constructor grants.
    function _live(string memory label) internal returns (Live memory l) {
        string memory name = string.concat("checklive-", label);
        l.dir = _dir(name);
        l.out = string.concat(l.dir, "out/31337.json");
        if (vm.exists(l.out)) vm.removeFile(l.out); // a finalized file from an earlier run refuses the deploy
        l.safe = _newSafe(_owners3(), 2);
        (l.wbx, l.migrator, l.vault) = _setupRun(name, l.safe, _owners3(), 2).run();
        l.vaultSafe = cfgVaultSafe;
        vm.writeJson('"1"', l.out, ".deployBlock");
        l.h = new CheckLiveHarness(string.concat(l.dir, "cfg/"), "../snapshot/", string.concat(l.dir, "out/"));
        l.logs = new Vm.EthGetLogs[](3);
        l.logs[0] = _grantLog(l.wbx, l.wbx.DEFAULT_ADMIN_ROLE(), l.safe);
        l.logs[1] = _grantLog(l.wbx, l.wbx.BLOCKLISTER_ROLE(), l.safe);
        l.logs[2] = _grantLog(l.wbx, l.wbx.DESTROYER_ROLE(), l.safe);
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

    /// A 2-of-3 Safe call; its logs are appended to the harness's feed.
    function _safeCall(Live memory l, address to, bytes memory data) internal {
        vm.recordLogs();
        _execAsSafe(l.safe, to, data, ownerKey[0], ownerKey[1]);
        _feed(l, vm.getRecordedLogs());
    }

    /// Appends the RoleGranted and Migrated logs of `r` to the harness's feed, as eth_getLogs returns them.
    function _feed(Live memory l, Vm.Log[] memory r) internal {
        for (uint256 k = 0; k < r.length; ++k) {
            if (r[k].topics[0] != GRANTED && r[k].topics[0] != MIGRATED) continue;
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

    /// A MINTER granted to an outsider, used once and revoked: it leaves no member behind, only supply.
    function _rogueMint(Live memory l) internal {
        address rogue = makeAddr("rogue");
        bytes32 r = l.wbx.MINTER_ROLE();
        _grant(l, r, rogue);
        vm.prank(rogue);
        l.wbx.mint(rogue, 1);
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.revokeRole, (r, rogue)));
    }

    function _grant(Live memory l, bytes32 role, address account) internal {
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.grantRole, (role, account)));
    }

    function _grantMinter(Live memory l) internal {
        _grant(l, l.wbx.MINTER_ROLE(), address(l.migrator));
    }

    // --- Role membership ---

    function test_check_preGrant_passes() public {
        Live memory l = _live("preGrant");
        l.h.check(false);
    }

    function test_check_postGrant_passes() public {
        Live memory l = _live("postGrant");
        _grantMinter(l);
        assertEq(l.logs.length, 4);
        l.h.check(true);
    }

    function test_check_postGrantBeforeGrant_reverts() public {
        Live memory l = _live("postGrantBeforeGrant");
        bytes32 r = l.wbx.MINTER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(CheckLive.MissingRoleMember.selector, r, address(l.migrator)));
        l.h.check(true);
    }

    function test_check_preGrantAfterGrant_reverts() public {
        Live memory l = _live("preGrantAfterGrant");
        _grantMinter(l);
        bytes32 r = l.wbx.MINTER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedRoleMember.selector, r, address(l.migrator)));
        l.h.check(false);
    }

    // --- Entry point (IN-01) ---

    /// Without --sig "check(bool)", forge runs run(): it must refuse, never simulate a deploy and write a file.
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
        l.h.check(false);
    }

    /// The base _logs is the live eth_getLogs: without a fork it reverts, so a test cannot stub it away.
    function test_check_offlineLogs_reverts() public {
        Live memory l = _live("offlineLogs");
        CheckLiveDirs live =
            new CheckLiveDirs(string.concat(l.dir, "cfg/"), "../snapshot/", string.concat(l.dir, "out/"));
        vm.expectRevert(bytes("vm.eth_getLogs: no active fork URL found"));
        live.check(false);
    }

    function test_check_deploymentSafeMismatch_reverts() public {
        Live memory l = _live("deploymentSafeMismatch");
        address other = makeAddr("otherSafe");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".safe");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentSafeMismatch.selector, l.safe, other));
        l.h.check(false);
    }

    function test_check_deploymentRootMismatch_reverts() public {
        Live memory l = _live("deploymentRootMismatch");
        bytes32 other = keccak256("other root");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".root");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentRootMismatch.selector, ROOT, other));
        l.h.check(false);
    }

    // --- Balances and blocklist ---

    function test_check_deployerHasBalance_reverts() public {
        Live memory l = _live("deployerHasBalance");
        _safeCall(l, address(l.wbx), abi.encodeCall(IERC20.transfer, (address(this), 1)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeployerHasBalance.selector, 1));
        l.h.check(false);
    }

    function test_check_safeBalanceMoved_reverts() public {
        Live memory l = _live("safeBalanceMoved");
        uint256 t = MAX - TREE_TOTAL;
        _safeCall(l, address(l.wbx), abi.encodeCall(IERC20.transfer, (makeAddr("stranger"), 1)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeBalanceMismatch.selector, t, t - 1));
        l.h.check(false);
    }

    function test_check_excludedUnblocked_reverts() public {
        Live memory l = _live("excludedUnblocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.unblockAccount, (SINK)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.ExcludedNotBlocked.selector, SINK));
        l.h.check(false);
    }

    /// WR-02: CheckLive reads the repo's excluded.json, so it re-runs the deploy's input pins: a post-deploy commit
    /// that drops the hacker, plus an unblockAccount, fails on the pinned HACKER.
    function test_check_hackerDroppedFromExcluded_reverts() public {
        Live memory l = _live("hackerDropped");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.unblockAccount, (HACKER)));
        string memory snap = string.concat(l.dir, "snap/");
        _writeSnapshot(snap, N, _meta(N, ROOT, TREE_TOTAL, TREASURY), _excludedOne(SINK));
        CheckLiveHarness h = new CheckLiveHarness(string.concat(l.dir, "cfg/"), snap, string.concat(l.dir, "out/"));
        h.setLogs(l.logs);
        vm.expectRevert(Deploy.HackerNotExcluded.selector);
        h.check(false);
    }

    /// A blocked Migrator means claims are stopped (WBX._update checks the minting sender).
    function test_check_migratorBlocked_reverts() public {
        Live memory l = _live("migratorBlocked");
        _grantMinter(l);
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (address(l.migrator))));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.LiveAccountBlocked.selector, address(l.migrator)));
        l.h.check(true);
    }

    function test_check_safeBlocked_reverts() public {
        Live memory l = _live("safeBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (l.safe)));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.LiveAccountBlocked.selector, l.safe));
        l.h.check(false);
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
        l.h.check(false);
    }

    function test_check_vaultPendingOwner_reverts() public {
        Live memory l = _live("vaultPendingOwner");
        address alice = makeAddr("alice");
        _vaultCall(l, abi.encodeCall(Ownable2Step.transferOwnership, (alice)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultPendingOwner.selector, alice));
        l.h.check(false);
    }

    function test_check_vaultLocked_reverts() public {
        Live memory l = _live("vaultLocked");
        _vaultCall(l, abi.encodeCall(ReserveVault.lockBeneficiary, ()));
        vm.expectRevert(Deploy.VaultBeneficiaryLocked.selector);
        l.h.check(false);
    }

    function test_check_vaultWrongBeneficiary_reverts() public {
        Live memory l = _live("vaultWrongBeneficiary");
        address alice = makeAddr("alice");
        _vaultCall(l, abi.encodeCall(ReserveVault.setBeneficiary, (alice)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongBeneficiary.selector, BENEFICIARY, alice));
        l.h.check(false);
    }

    /// The first withdraw ends the go-live state, but not the supply: the formula uses the constant, so the refusal
    /// is VaultBalanceMismatch, never SupplyMismatch.
    function test_check_vaultWithdrawn_reverts() public {
        Live memory l = _live("vaultWithdrawn");
        _vaultCall(l, abi.encodeCall(ReserveVault.withdraw, (1000e18)));
        assertEq(l.wbx.totalSupply(), TREASURY + RESERVE);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBalanceMismatch.selector, RESERVE, RESERVE - 1000e18));
        l.h.check(false);
    }

    function test_check_vaultBlocked_reverts() public {
        Live memory l = _live("vaultBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (address(l.vault))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBlocked.selector, address(l.vault)));
        l.h.check(false);
    }

    function test_check_beneficiaryBlocked_reverts() public {
        Live memory l = _live("beneficiaryBlocked");
        _safeCall(l, address(l.wbx), abi.encodeCall(WBX.blockAccount, (BENEFICIARY)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.BeneficiaryBlocked.selector, BENEFICIARY));
        l.h.check(false);
    }

    function test_check_vaultWrongToken_reverts() public {
        Live memory l = _live("vaultWrongToken");
        address other = makeAddr("otherToken");
        address v = address(new ReserveVault(IERC20(other), l.vaultSafe, BENEFICIARY));
        vm.writeJson(string.concat('"', vm.toString(v), '"'), l.out, ".reserveVault");
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongToken.selector, other));
        l.h.check(false);
    }

    function test_check_vaultSafeModuleAdded_reverts() public {
        Live memory l = _live("vaultSafeModule");
        _execAsSafe(l.vaultSafe, l.vaultSafe, abi.encodeCall(ISafe.enableModule, (makeAddr("module"))), vaultOwnerKey[0], vaultOwnerKey[1]);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeHasModules.selector, l.vaultSafe));
        l.h.check(false);
    }

    function test_check_deploymentVaultSafeMismatch_reverts() public {
        Live memory l = _live("deploymentVaultSafeMismatch");
        address other = makeAddr("otherVaultSafe");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".vaultSafe");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentVaultSafeMismatch.selector, l.vaultSafe, other));
        l.h.check(false);
    }

    function test_check_deploymentBeneficiaryMismatch_reverts() public {
        Live memory l = _live("deploymentBeneficiaryMismatch");
        address other = makeAddr("otherBeneficiary");
        vm.writeJson(string.concat('"', vm.toString(other), '"'), l.out, ".beneficiary");
        vm.expectRevert(abi.encodeWithSelector(CheckLive.DeploymentBeneficiaryMismatch.selector, BENEFICIARY, other));
        l.h.check(false);
    }

    // --- Role membership edges ---

    function test_check_extraMinter_reverts() public {
        Live memory l = _live("extraMinter");
        _grantMinter(l);
        address stranger = makeAddr("stranger");
        bytes32 r = l.wbx.MINTER_ROLE();
        _grant(l, r, stranger);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedRoleMember.selector, r, stranger));
        l.h.check(true);
    }

    function test_check_deployerRole_reverts() public {
        Live memory l = _live("deployerRole");
        bytes32 r = l.wbx.BLOCKLISTER_ROLE();
        _grant(l, r, address(this));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.UnexpectedRoleMember.selector, r, address(this)));
        l.h.check(false);
    }

    /// Characterization: a revoked member is still in the logs, and hasRole rules it out.
    function test_check_revokedExtra_passes() public {
        Live memory l = _live("revokedExtra");
        address stranger = makeAddr("stranger");
        bytes32 r = l.wbx.MINTER_ROLE();
        _grant(l, r, stranger);
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.revokeRole, (r, stranger)));
        _grantMinter(l);
        assertEq(l.logs.length, 5);
        l.h.check(true);
    }

    // --- Supply (WR-01): totalSupply = Safe balance + Σ Migrated amounts ---

    function test_check_postGrantClaim_passes() public {
        Live memory l = _live("postGrantClaim");
        _grantMinter(l);
        _claim(l, 1000e18, true);
        l.h.check(true);
    }

    /// Any claimant can send WBX to the vault: an excess balance is not a withdraw and must not fail the exit check.
    function test_check_vaultDonation_passes() public {
        Live memory l = _live("vaultDonation");
        _grantMinter(l);
        _claim(l, 1000e18, true);
        vm.prank(MB_COLD_1);
        l.wbx.transfer(address(l.vault), 1);
        assertEq(l.wbx.balanceOf(address(l.vault)), RESERVE + 1);
        l.h.check(true);
    }

    /// A revoked minter leaves no member, but its mint eats the cap headroom later claims need.
    function test_check_preGrantRogueMint_reverts() public {
        Live memory l = _live("preGrantRogueMint");
        _rogueMint(l);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SupplyMismatch.selector, TREASURY + RESERVE + 1, TREASURY + RESERVE));
        l.h.check(false);
    }

    function test_check_postGrantRogueMint_reverts() public {
        Live memory l = _live("postGrantRogueMint");
        _rogueMint(l);
        _grantMinter(l);
        _claim(l, 1000e18, true);
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.SupplyMismatch.selector, TREASURY + RESERVE + 1000e18 + 1, TREASURY + RESERVE + 1000e18)
        );
        l.h.check(true);
    }

    /// Missing Migrated logs fail closed: the claim shows as unexplained supply.
    function test_check_unloggedClaim_reverts() public {
        Live memory l = _live("unloggedClaim");
        _grantMinter(l);
        _claim(l, 1000e18, false);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SupplyMismatch.selector, TREASURY + RESERVE + 1000e18, TREASURY + RESERVE));
        l.h.check(true);
    }

    // --- Log completeness (CR-01): the logs must hold every expected grant ---

    /// Pruned receipts or a provider error swallowed into `[]` cannot hide an extra member.
    function test_check_emptyLogs_reverts() public {
        Live memory l = _live("emptyLogs");
        _grantMinter(l);
        _grant(l, l.wbx.MINTER_ROLE(), makeAddr("stranger"));
        l.h.setLogs(new Vm.EthGetLogs[](0));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteRoleLogs.selector, 0));
        l.h.check(true);
    }

    function test_check_preGrantEmptyLogs_reverts() public {
        Live memory l = _live("preGrantEmptyLogs");
        _grant(l, l.wbx.BLOCKLISTER_ROLE(), makeAddr("stranger"));
        l.h.setLogs(new Vm.EthGetLogs[](0));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteRoleLogs.selector, 0));
        l.h.check(false);
    }

    /// A log index behind the state node: it stops before the grant block, so the MINTER grant and the rogue
    /// grant after it are both missing.
    function test_check_laggingLogs_reverts() public {
        Live memory l = _live("laggingLogs");
        Vm.EthGetLogs[] memory constructorOnly = l.logs;
        _grantMinter(l);
        _grant(l, l.wbx.MINTER_ROLE(), makeAddr("stranger"));
        l.h.setLogs(constructorOnly);
        vm.expectRevert(abi.encodeWithSelector(CheckLive.IncompleteRoleLogs.selector, 3));
        l.h.check(true);
    }

    function test_check_safeRenouncedRole_reverts() public {
        Live memory l = _live("safeRenouncedRole");
        bytes32 r = l.wbx.DESTROYER_ROLE();
        _safeCall(l, address(l.wbx), abi.encodeCall(IAccessControl.renounceRole, (r, l.safe)));
        vm.expectRevert(abi.encodeWithSelector(CheckLive.MissingRoleMember.selector, r, l.safe));
        l.h.check(false);
    }

    // --- Safe re-checks (modules, guard) and admin ---

    function test_check_moduleAdded_reverts() public {
        Live memory l = _live("moduleAdded");
        _safeCall(l, l.safe, abi.encodeCall(ISafe.enableModule, (makeAddr("module"))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeHasModules.selector, l.safe));
        l.h.check(false);
    }

    function test_check_guardSet_reverts() public {
        Live memory l = _live("guardSet");
        address guard = makeAddr("guard");
        vm.store(l.safe, SAFE_GUARD_SLOT, bytes32(uint256(uint160(guard))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeHasGuard.selector, l.safe, guard));
        l.h.check(false);
    }

    function test_check_pendingAdmin_reverts() public {
        Live memory l = _live("pendingAdmin");
        address stranger = makeAddr("stranger");
        _safeCall(
            l, address(l.wbx), abi.encodeCall(IAccessControlDefaultAdminRules.beginDefaultAdminTransfer, (stranger))
        );
        vm.expectRevert(abi.encodeWithSelector(Deploy.PendingAdminTransfer.selector, stranger));
        l.h.check(false);
    }
}
