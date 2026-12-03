// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {Vm, VmSafe} from "forge-std/Vm.sol";
import {WBX} from "../src/WBX.sol";
import {WBXVaultFixture} from "./Fixture.t.sol";
import {Migrator} from "../src/Migrator.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {MigratorMock} from "./mocks/MigratorMock.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {
    Deploy,
    ISafe,
    ISafeProxyFactory,
    SAFE_SINGLETON,
    SAFE_L2_SINGLETON,
    SAFE_PROXY_FACTORY,
    SAFE_GUARD_SLOT,
    BENEFICIARY
} from "../script/Deploy.s.sol";

/// Deploy with its paths repointed under ./cache/deploy-test/ so tests never touch committed files.
contract DeployHarness is Deploy {
    // The base _pendingNonce needs a fork: by default the pending nonce is the confirmed one, unless a test injects one.
    bool internal pendingSet;
    uint256 internal pendingValue;

    constructor(string memory cfg, string memory snap, string memory out) {
        configDir = cfg;
        snapshotDir = snap;
        outDir = out;
    }

    function exposed_load() external view returns (Config memory c, Inputs memory i) {
        c = _config();
        i = _inputs(c.snapshotBlock);
    }

    function exposed_postflight(
        Config memory c,
        Inputs memory i,
        address deployer,
        WBX wbx,
        Migrator migrator,
        ReserveVault vault,
        Vm.Log[] memory logs
    ) external view {
        _postflight(c, i, deployer, wbx, migrator, vault, logs);
    }

    function exposed_predicted(address deployer, uint256 deployerNonce) external pure returns (address, address) {
        return _predicted(deployer, deployerNonce);
    }

    function setPending(uint256 pending) external {
        pendingSet = true;
        pendingValue = pending;
    }

    function _pendingNonce(address a) internal view override returns (uint256) {
        return pendingSet ? pendingValue : vm.getNonce(a);
    }

    function exposed_basePendingNonce(address a) external returns (uint256) {
        return super._pendingNonce(a);
    }

    function exposed_quantity(bytes memory q) external pure returns (uint256) {
        return _quantity(q);
    }

    function exposed_preflightDeployer(address deployer) external {
        _preflightDeployer(deployer);
    }
}

/// Shared fixtures: real Safe 1.4.1 runtimes etched at their canonical addresses. No test functions here.
abstract contract DeployTestBase is WBXVaultFixture {
    uint256 internal constant N = 26438039;
    bytes32 internal constant ROOT = 0x7f0e703b7b4f582547eccf4d2af6b85976b554d2f12eead5d5ac4e0d6a1b8e93;
    uint256 internal constant TREE_TOTAL = 11337558251016270818593192271;
    uint256 internal constant TREASURY = 662441748983729181406807729;
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    address internal constant SINK = 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744;
    address internal constant OLD = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;
    uint256 internal constant MAX = 12_000_000_000e18; // MIGRATION_SUPPLY: the snapshot's 12B
    uint256 internal constant RESERVE = 1_200_000_000e18;
    bytes32 internal constant SINGLETON_CODEHASH = 0x1fe2df852ba3299d6534ef416eefa406e56ced995bca886ab7a553e6d0c5e1c4;
    bytes32 internal constant FACTORY_CODEHASH = 0x50c3cdc4074750a7a974204a716c999edd37482f907608d960b2b025ee0b3317;

    address[3] internal owner;
    uint256[3] internal ownerKey;
    // The vault Safe's own signers: a set disjoint from the treasury Safe's.
    address[3] internal vaultOwner;
    uint256[3] internal vaultOwnerKey;
    uint256 internal salt;
    // The config's vaultSafe and beneficiary; zero = a default 2-of-3 vault Safe made on first use / the pinned literal.
    address internal cfgVaultSafe;
    address internal cfgBeneficiary;

    function setUp() public virtual {
        vm.etch(SAFE_SINGLETON, vm.parseBytes(vm.readFile("./test/fixtures/safe-1.4.1.hex")));
        vm.etch(SAFE_PROXY_FACTORY, vm.parseBytes(vm.readFile("./test/fixtures/safe-proxy-factory-1.4.1.hex")));
        assertEq(keccak256(SAFE_SINGLETON.code), SINGLETON_CODEHASH);
        assertEq(keccak256(SAFE_PROXY_FACTORY.code), FACTORY_CODEHASH);
        (owner[0], ownerKey[0]) = makeAddrAndKey("owner1");
        (owner[1], ownerKey[1]) = makeAddrAndKey("owner2");
        (owner[2], ownerKey[2]) = makeAddrAndKey("owner3");
        (vaultOwner[0], vaultOwnerKey[0]) = makeAddrAndKey("vaultOwner1");
        (vaultOwner[1], vaultOwnerKey[1]) = makeAddrAndKey("vaultOwner2");
        (vaultOwner[2], vaultOwnerKey[2]) = makeAddrAndKey("vaultOwner3");
    }

    function _vaultOwners3() internal view returns (address[] memory o) {
        o = new address[](3);
        o[0] = vaultOwner[0];
        o[1] = vaultOwner[1];
        o[2] = vaultOwner[2];
    }

    function _dir(string memory label) internal returns (string memory d) {
        // HYG-01: forge test and forge coverage run in parallel under Nx; each gets its own tree.
        d = string.concat(
            "./cache/deploy-test/", vm.isContext(VmSafe.ForgeContext.Coverage) ? "coverage/" : "test/", label, "/"
        );
        vm.createDir(d, true);
    }

    function _owners3() internal view returns (address[] memory o) {
        o = new address[](3);
        o[0] = owner[0];
        o[1] = owner[1];
        o[2] = owner[2];
    }

    function _newSafe(address[] memory owners, uint256 threshold) internal returns (address) {
        return _newSafeAt(SAFE_SINGLETON, owners, threshold);
    }

    function _newSafeAt(address singleton, address[] memory owners, uint256 threshold) internal returns (address) {
        bytes memory init = abi.encodeCall(
            ISafe.setup, (owners, threshold, address(0), "", address(0), address(0), 0, payable(address(0)))
        );
        return ISafeProxyFactory(SAFE_PROXY_FACTORY).createProxyWithNonce(singleton, init, ++salt);
    }

    function _writeConfig(
        string memory dir,
        address safe,
        address[] memory owners,
        uint256 threshold,
        uint256 snapshotBlock
    ) internal {
        vm.createDir(dir, true);
        if (cfgVaultSafe == address(0)) cfgVaultSafe = _newSafe(_vaultOwners3(), 2); // before the nonce is read
        string memory o = dir; // unique object key per config
        // Write the config last before run(): a test's call bumps its caller's nonce like a transaction does,
        // so run() sees getNonce + 1. A forge script entry call does not bump it.
        vm.serializeAddress(o, "beneficiary", cfgBeneficiary == address(0) ? BENEFICIARY : cfgBeneficiary);
        vm.serializeUint(o, "deployerNonce", vm.getNonce(address(this)) + 1);
        vm.serializeAddress(o, "owners", owners);
        vm.serializeAddress(o, "safe", safe);
        vm.serializeString(o, "snapshotBlock", vm.toString(snapshotBlock));
        vm.serializeUint(o, "threshold", threshold);
        string memory json = vm.serializeAddress(o, "vaultSafe", cfgVaultSafe);
        vm.writeJson(json, string.concat(dir, vm.toString(block.chainid), ".json"));
    }

    /// 2-of-n Safe call (test helper; 06-03 has the script version). Signatures sorted by ascending signer.
    function _execAsSafe(address safe, address to, bytes memory data, uint256 keyA, uint256 keyB) internal {
        uint256 n = ISafe(safe).nonce();
        (bool okHash, bytes memory hr) = safe.staticcall(
            abi.encodeCall(ISafe.getTransactionHash, (to, 0, data, 0, 0, 0, 0, address(0), address(0), n))
        );
        require(okHash, "getTransactionHash");
        bytes32 h = abi.decode(hr, (bytes32));
        bytes memory a = _sig(keyA, h);
        bytes memory b = _sig(keyB, h);
        bytes memory sigs = vm.addr(keyA) < vm.addr(keyB) ? bytes.concat(a, b) : bytes.concat(b, a);
        (bool ok, bytes memory ret) = safe.call(
            abi.encodeCall(ISafe.execTransaction, (to, 0, data, 0, 0, 0, 0, address(0), payable(address(0)), sigs))
        );
        require(ok && abi.decode(ret, (bool)), "execTransaction");
    }

    function _sig(uint256 key, bytes32 h) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, h);
        return abi.encodePacked(r, s, v);
    }

    /// Writes the config under ./cache/deploy-test/<label>/ and returns a harness on the real snapshot.
    function _setupRun(string memory label, address safe, address[] memory owners, uint256 threshold)
        internal
        returns (DeployHarness)
    {
        string memory d = _dir(label);
        DeployHarness h = _harness(d, "../snapshot/");
        _writeConfig(string.concat(d, "cfg/"), safe, owners, threshold, N);
        return h;
    }

    function _expectRunReverts(
        string memory label,
        address safe,
        address[] memory owners,
        uint256 threshold,
        bytes memory err
    ) internal {
        DeployHarness h = _setupRun(label, safe, owners, threshold);
        vm.expectRevert(err);
        h.run();
    }

    /// Snapshot fixture: <dir>out/<blockN>/meta.json and <dir>excluded.json, written at test time.
    function _writeSnapshot(string memory dir, uint256 blockN, string memory metaJson, string memory excludedJson)
        internal
    {
        string memory m = string.concat(dir, "out/", vm.toString(blockN), "/");
        vm.createDir(m, true);
        vm.writeFile(string.concat(m, "meta.json"), metaJson);
        vm.writeFile(string.concat(dir, "excluded.json"), excludedJson);
    }

    /// meta.json with the real key names and decimal-string values.
    function _meta(uint256 blockN, bytes32 root, uint256 treeTotal, uint256 treasury)
        internal
        pure
        returns (string memory)
    {
        return string.concat(
            '{"block":"',
            vm.toString(blockN),
            '","root":"',
            vm.toString(root),
            '","treasury":"',
            vm.toString(treasury),
            '","treeTotal":"',
            vm.toString(treeTotal),
            '"}'
        );
    }

    function _excludedOne(address a) internal pure returns (string memory) {
        return string.concat('[{"address":"', vm.toString(a), '","evidence":"test","reason":"test"}]');
    }

    /// 2-of-3 Safe + config at `cfgBlock` + a fixture snapshot under <label>/snap/.
    function _snapshotRun(string memory label, uint256 cfgBlock, string memory metaJson, string memory excludedJson)
        internal
        returns (DeployHarness h, address safe, string memory d)
    {
        d = _dir(label);
        safe = _newSafe(_owners3(), 2);
        h = _harness(d, string.concat(d, "snap/"));
        _writeSnapshot(string.concat(d, "snap/"), cfgBlock, metaJson, excludedJson);
        _writeConfig(string.concat(d, "cfg/"), safe, _owners3(), 2, cfgBlock);
    }

    /// Config in <dir>cfg/, output in <dir>out/, snapshot artifacts from `snap`.
    function _harness(string memory dir, string memory snap) internal returns (DeployHarness) {
        return new DeployHarness(string.concat(dir, "cfg/"), snap, string.concat(dir, "out/"));
    }
}

contract DeployTest is DeployTestBase {
    function test_run() public {
        string memory d = _dir("run");
        if (vm.exists(string.concat(d, "out/31337.json"))) vm.removeFile(string.concat(d, "out/31337.json"));
        address[] memory owners = _owners3();
        address safe = _newSafe(owners, 2);
        DeployHarness h = _harness(d, "../snapshot/");
        _writeConfig(string.concat(d, "cfg/"), safe, owners, 2, N);
        uint256 pinned = vm.getNonce(address(this)) + 1; // the config's pin
        address vault = vm.computeCreateAddress(address(this), pinned);

        (WBX wbx, Migrator migrator, ReserveVault deployed) = h.run();

        // DEP-09: the call into the harness spends pinned - 1 -> pinned, the three CREATEs pinned..pinned + 2.
        assertEq(vm.getNonce(address(this)), pinned + 3);
        assertGt(address(wbx).code.length, 0);
        assertEq(address(migrator), vm.computeCreateAddress(address(this), pinned + 2));
        assertEq(wbx.MIGRATOR(), address(migrator));
        assertEq(address(deployed), vault);
        // WR-01: the vault wiring run() performs; swapped owner/beneficiary would pass the WBX constructor checks.
        assertEq(ReserveVault(vault).owner(), cfgVaultSafe);
        assertEq(ReserveVault(vault).beneficiary(), BENEFICIARY);
        assertEq(address(ReserveVault(vault).TOKEN()), address(wbx));
        assertEq(wbx.balanceOf(vault), RESERVE);
        assertEq(address(migrator.WBX()), address(wbx));
        assertEq(migrator.MERKLE_ROOT(), ROOT);
        assertEq(address(migrator.OLD()), OLD);
        assertEq(wbx.balanceOf(safe), TREASURY);
        assertTrue(wbx.isBlocked(HACKER));
        assertTrue(wbx.isBlocked(SINK));

        string memory json = vm.readFile(string.concat(d, "out/31337.json"));
        assertEq(vm.parseJsonKeys(json, "$").length, 13);
        assertEq(vm.parseJsonAddress(json, ".beneficiary"), BENEFICIARY);
        assertEq(vm.parseJsonAddress(json, ".reserveVault"), vault);
        assertEq(vm.parseJsonAddress(json, ".vaultSafe"), cfgVaultSafe);
        assertEq(vm.parseJsonUint(json, ".chainId"), 31337);
        assertEq(vm.parseJsonString(json, ".deployBlock"), "0");
        assertEq(vm.parseJsonAddress(json, ".deployer"), address(this));
        assertEq(vm.parseJsonAddress(json, ".migrator"), address(migrator));
        assertEq(vm.parseJsonAddress(json, ".oldToken"), OLD);
        assertEq(vm.parseJsonBytes32(json, ".root"), ROOT);
        assertEq(vm.parseJsonAddress(json, ".safe"), safe);
        assertEq(vm.parseJsonString(json, ".snapshotBlock"), vm.toString(N));
        assertEq(vm.parseJsonString(json, ".treeTotal"), vm.toString(TREE_TOTAL));
        assertEq(vm.parseJsonAddress(json, ".wbx"), address(wbx));
    }

    /// WR-05: a re-simulation may replace an unfinalized deployments file, never a finalized one.
    function test_write_neverOverwritesFinalized() public {
        string memory d = _dir("finalized");
        string memory out = string.concat(d, "out/31337.json");
        vm.createDir(string.concat(d, "out/"), true);
        address safe = _newSafe(_owners3(), 2);
        DeployHarness h = _setupRun("finalized", safe, _owners3(), 2);
        vm.writeFile(out, '{"deployBlock":"0"}');
        (WBX wbx,,) = h.run();
        assertEq(vm.parseJsonAddress(vm.readFile(out), ".wbx"), address(wbx));

        vm.writeFile(out, '{"deployBlock":"123"}');
        _writeConfig(string.concat(d, "cfg/"), safe, _owners3(), 2, N); // re-pin the nonce the first run moved
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyFinalized.selector, out));
        h.run();
        assertEq(vm.readFile(out), '{"deployBlock":"123"}');
    }

    // --- Deployer preflight (DEP-10): nothing else may spend n..n+2 ---

    function test_preflight_pendingNonce_reverts() public {
        DeployHarness h = _harness(_dir("pendingNonce"), "../snapshot/");
        address eoa = makeAddr("deployerEoa");
        vm.setNonce(eoa, 7);
        h.setPending(8);
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeployerNoncePending.selector, 7, 8));
        h.exposed_preflightDeployer(eoa);
    }

    /// The prefix decides, not code.length: the test contract (ordinary code) is the deployer of every h.run().
    function test_preflight_deployer7702_reverts() public {
        DeployHarness h = _harness(_dir("deployer7702"), "../snapshot/");
        h.exposed_preflightDeployer(address(this));
        address eoa = makeAddr("delegatedDeployer");
        vm.etch(eoa, abi.encodePacked(hex"ef0100", makeAddr("delegate")));
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeployerIs7702Delegated.selector, eoa));
        h.exposed_preflightDeployer(eoa);
    }

    /// The base _pendingNonce is the live RPC: without a fork it reverts, so a test cannot stub it away.
    function test_pendingNonce_offline_reverts() public {
        DeployHarness h = _harness(_dir("pendingOffline"), "../snapshot/");
        vm.expectRevert(bytes("vm.rpc: no active fork URL found"));
        h.exposed_basePendingNonce(address(this));
    }

    function test_quantity_decodes() public {
        DeployHarness h = _harness(_dir("quantity"), "../snapshot/");
        assertEq(h.exposed_quantity(hex"00"), 0);
        assertEq(h.exposed_quantity(hex"01"), 1);
        assertEq(h.exposed_quantity(hex"0100"), 256);
    }

    // --- Safe preflight ---

    function test_preflight_deployerIsSafe_reverts() public {
        _expectRunReverts(
            "deployerIsSafe",
            address(this),
            _owners3(),
            2,
            abi.encodeWithSelector(Deploy.DeployerIsSafe.selector, address(this))
        );
    }

    function test_preflight_safeWithoutCode_reverts() public {
        address s = makeAddr("noCode");
        _expectRunReverts(
            "safeWithoutCode", s, _owners3(), 2, abi.encodeWithSelector(Deploy.SafeWithoutCode.selector, s)
        );
    }

    function test_preflight_safe7702_reverts() public {
        address s = makeAddr("eoa7702");
        vm.etch(s, abi.encodePacked(hex"ef0100", SAFE_SINGLETON));
        assertEq(s.code.length, 23);
        _expectRunReverts("safe7702", s, _owners3(), 2, abi.encodeWithSelector(Deploy.SafeIs7702Delegated.selector, s));
    }

    function test_preflight_notCanonicalProxy_reverts() public {
        address s = makeAddr("bareSingleton");
        vm.etch(s, SAFE_SINGLETON.code);
        ISafe(s).setup(_owners3(), 2, address(0), "", address(0), address(0), 0, payable(address(0)));
        _expectRunReverts(
            "notCanonicalProxy",
            s,
            _owners3(),
            2,
            abi.encodeWithSelector(Deploy.SafeNotCanonicalProxy.selector, s, SINGLETON_CODEHASH)
        );
    }

    function test_preflight_unknownSingleton_reverts() public {
        address x = makeAddr("otherSingleton");
        vm.etch(x, SAFE_SINGLETON.code);
        address s = _newSafeAt(x, _owners3(), 2);
        _expectRunReverts(
            "unknownSingleton", s, _owners3(), 2, abi.encodeWithSelector(Deploy.SafeUnknownSingleton.selector, s, x)
        );
    }

    function test_preflight_l2Singleton_passes() public {
        vm.etch(SAFE_L2_SINGLETON, SAFE_SINGLETON.code); // the L2 runtime differs only in events
        address s = _newSafeAt(SAFE_L2_SINGLETON, _owners3(), 2);
        (WBX wbx,,) = _setupRun("l2Singleton", s, _owners3(), 2).run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_preflight_safeHasModules_reverts() public {
        address s = _newSafe(_owners3(), 2);
        _execAsSafe(s, s, abi.encodeCall(ISafe.enableModule, (makeAddr("module"))), ownerKey[0], ownerKey[1]);
        _expectRunReverts("safeHasModules", s, _owners3(), 2, abi.encodeWithSelector(Deploy.SafeHasModules.selector, s));
    }

    function test_preflight_safeHasGuard_reverts() public {
        address s = _newSafe(_owners3(), 2);
        address guard = makeAddr("guard");
        vm.store(s, SAFE_GUARD_SLOT, bytes32(uint256(uint160(guard))));
        _expectRunReverts(
            "safeHasGuard", s, _owners3(), 2, abi.encodeWithSelector(Deploy.SafeHasGuard.selector, s, guard)
        );
    }

    function test_preflight_ownerMissing_reverts() public {
        address s = _newSafe(_owners3(), 2);
        address[] memory cfg = new address[](2);
        cfg[0] = owner[0];
        cfg[1] = owner[1];
        _expectRunReverts("ownerMissing", s, cfg, 2, abi.encodeWithSelector(Deploy.OwnerCountMismatch.selector, 2, 3));
    }

    function test_preflight_ownerExtra_reverts() public {
        address s = _newSafe(_owners3(), 2);
        address[] memory cfg = new address[](4);
        cfg[0] = owner[0];
        cfg[1] = owner[1];
        cfg[2] = owner[2];
        cfg[3] = makeAddr("extraOwner");
        _expectRunReverts("ownerExtra", s, cfg, 2, abi.encodeWithSelector(Deploy.OwnerCountMismatch.selector, 4, 3));
    }

    function test_preflight_ownerDifferent_reverts() public {
        address s = _newSafe(_owners3(), 2);
        address[] memory cfg = _owners3();
        cfg[2] = makeAddr("stranger");
        _expectRunReverts(
            "ownerDifferent", s, cfg, 2, abi.encodeWithSelector(Deploy.OwnerNotExpected.selector, owner[2])
        );
    }

    function test_preflight_ownersReordered_passes() public {
        address s = _newSafe(_owners3(), 2);
        address[] memory cfg = new address[](3);
        cfg[0] = owner[2];
        cfg[1] = owner[1];
        cfg[2] = owner[0];
        (WBX wbx,,) = _setupRun("ownersReordered", s, cfg, 2).run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_preflight_deployerIsOwner_reverts() public {
        address[] memory o = _owners3();
        o[2] = address(this);
        address s = _newSafe(o, 2);
        _expectRunReverts(
            "deployerIsOwner", s, o, 2, abi.encodeWithSelector(Deploy.DeployerIsOwner.selector, address(this))
        );
    }

    function test_preflight_thresholdMismatch_reverts() public {
        address s = _newSafe(_owners3(), 2);
        _expectRunReverts(
            "thresholdMismatch", s, _owners3(), 3, abi.encodeWithSelector(Deploy.ThresholdMismatch.selector, 3, 2)
        );
    }

    /// WR-04: the pinned deployer nonce is on-chain state, so a second broadcast refuses even with no local files.
    function test_preflight_secondBroadcast_reverts() public {
        DeployHarness h = _setupRun("secondBroadcast", _newSafe(_owners3(), 2), _owners3(), 2);
        uint256 pinned = vm.getNonce(address(this)) + 1;
        h.run();
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.DeployerNonceMismatch.selector, pinned, vm.getNonce(address(this)) + 1)
        );
        h.run();
    }

    function test_preflight_thresholdOne_reverts() public {
        address s = _newSafe(_owners3(), 1);
        _expectRunReverts("thresholdOne", s, _owners3(), 1, abi.encodeWithSelector(Deploy.ThresholdTooLow.selector, 1));
    }

    // --- Snapshot-artifact preflight ---

    function test_preflight_snapshotBlockMismatch_reverts() public {
        (DeployHarness h,,) =
            _snapshotRun("snapshotBlockMismatch", N + 1, _meta(N, ROOT, TREE_TOTAL, TREASURY), _excludedOne(HACKER));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockMismatch.selector, N + 1, N));
        h.run();
    }

    function test_preflight_treeTotalZero_reverts() public {
        (DeployHarness h,,) = _snapshotRun("treeTotalZero", N, _meta(N, ROOT, 0, MAX), _excludedOne(HACKER));
        vm.expectRevert(abi.encodeWithSelector(Deploy.TreeTotalZero.selector));
        h.run();
    }

    function test_preflight_treeTotalAboveCap_reverts() public {
        (DeployHarness h,,) = _snapshotRun("treeTotalAboveCap", N, _meta(N, ROOT, MAX + 1, 0), _excludedOne(HACKER));
        vm.expectRevert(abi.encodeWithSelector(Deploy.TreeTotalAboveCap.selector, MAX + 1, MAX));
        h.run();
    }

    function test_preflight_treasuryMismatch_reverts() public {
        (DeployHarness h,, string memory d) =
            _snapshotRun("treasuryMismatch", N, _meta(N, ROOT, TREE_TOTAL, MAX - TREE_TOTAL + 1), _excludedOne(HACKER));
        string memory out = string.concat(d, "out/31337.json");
        if (vm.exists(out)) vm.removeFile(out);
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.TreasuryMismatch.selector, MAX - TREE_TOTAL, MAX - TREE_TOTAL + 1)
        );
        h.run();
        assertFalse(vm.exists(out));
    }

    function test_preflight_noBlockedAccounts_reverts() public {
        (DeployHarness h,,) = _snapshotRun("noBlockedAccounts", N, _meta(N, ROOT, TREE_TOTAL, TREASURY), "[]");
        vm.expectRevert(abi.encodeWithSelector(Deploy.NoBlockedAccounts.selector));
        h.run();
    }

    /// WR-01: the hacker is pinned in the script, so a truncated excluded.json that keeps only SINK refuses.
    function test_preflight_hackerNotExcluded_reverts() public {
        (DeployHarness h,,) =
            _snapshotRun("hackerNotExcluded", N, _meta(N, ROOT, TREE_TOTAL, TREASURY), _excludedOne(SINK));
        vm.expectRevert(abi.encodeWithSelector(Deploy.HackerNotExcluded.selector));
        h.run();
    }

    function test_run_treeTotalMaxMinusOne_fixtureDriven() public {
        bytes32 root = keccak256("fixture-root");
        address fresh = makeAddr("freshBlocked");
        string memory excluded = string.concat(
            '[{"address":"',
            vm.toString(fresh),
            '","evidence":"test","reason":"test"},{"address":"',
            vm.toString(HACKER),
            '","evidence":"test","reason":"test"}]'
        );
        (DeployHarness h, address safe,) = _snapshotRun("treeTotalMaxMinusOne", N, _meta(N, root, MAX - 1, 1), excluded);
        (WBX wbx, Migrator migrator,) = h.run();
        assertEq(wbx.balanceOf(safe), 1);
        assertEq(migrator.MERKLE_ROOT(), root);
        assertTrue(wbx.isBlocked(fresh));
        assertTrue(wbx.isBlocked(HACKER));
    }

    // --- Postflight ---

    bytes32 internal constant GRANTED = keccak256("RoleGranted(bytes32,address,address)");
    bytes32 internal constant REVOKED = keccak256("RoleRevoked(bytes32,address,address)");

    /// A test-made deploy (one struct, so coverage builds stay under the stack limit).
    struct Fresh {
        DeployHarness h;
        Deploy.Config c;
        Deploy.Inputs i;
        WBX wbx;
        Migrator migrator;
        ReserveVault vault;
    }

    /// 2-of-3 Safe + config + real snapshot; vault, WBX and Migrator deployed here under recordLogs.
    function _fresh(string memory label) internal returns (Fresh memory f, Vm.Log[] memory logs) {
        f.h = _setupRun(label, _newSafe(_owners3(), 2), _owners3(), 2);
        (f.c, f.i) = f.h.exposed_load();
        (, address migratorAt) = f.h.exposed_predicted(address(this), f.c.deployerNonce);
        vm.setNonceUnsafe(address(this), uint64(f.c.deployerNonce)); // the real deploy's nonces: vault n, WBX n+1, Migrator n+2
        vm.recordLogs();
        f.vault = ReserveVault(_vaultFor(address(this), f.c.vaultSafe));
        f.wbx = new WBX(f.c.safe, address(f.vault), migratorAt, f.i.treeTotal, f.i.blocked);
        f.migrator = new Migrator(f.wbx, f.i.root);
        logs = vm.getRecordedLogs();
    }

    function _post(Fresh memory f, Vm.Log[] memory logs) internal view {
        f.h.exposed_postflight(f.c, f.i, address(this), f.wbx, f.migrator, f.vault, logs);
    }

    function _roleLog(bytes32 t0, bytes32 role, address account, address emitter)
        internal
        pure
        returns (Vm.Log memory l)
    {
        bytes32[] memory t = new bytes32[](4);
        t[0] = t0;
        t[1] = role;
        t[2] = bytes32(uint256(uint160(account)));
        l = VmSafe.Log(t, "", emitter); // struct construction needs the declaring interface
    }

    function _append(Vm.Log[] memory logs, Vm.Log memory l) internal pure returns (Vm.Log[] memory out) {
        out = new Vm.Log[](logs.length + 1);
        for (uint256 k = 0; k < logs.length; ++k) {
            out[k] = logs[k];
        }
        out[logs.length] = l;
    }

    function _firstGrant(Vm.Log[] memory logs) internal pure returns (uint256 k) {
        while (logs[k].topics.length == 0 || logs[k].topics[0] != GRANTED) ++k;
    }

    function _dropFirstGrant(Vm.Log[] memory logs) internal pure returns (Vm.Log[] memory out) {
        uint256 skip = _firstGrant(logs);
        out = new Vm.Log[](logs.length - 1);
        uint256 n;
        for (uint256 k = 0; k < logs.length; ++k) {
            if (k != skip) out[n++] = logs[k];
        }
    }

    function test_postflight_realLogs_pass() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_realLogs");
        _post(f, logs);
    }

    function test_postflight_extraGrant_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_extraGrant");
        bytes32 r = f.wbx.BLOCKLISTER_ROLE();
        logs = _append(logs, _roleLog(GRANTED, r, address(this), address(f.wbx)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.UnexpectedRoleGrant.selector, r, address(this)));
        _post(f, logs);
    }

    function test_postflight_unknownRoleGrant_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_unknownRoleGrant");
        bytes32 r = keccak256("MINTER_ROLE");
        logs = _append(logs, _roleLog(GRANTED, r, f.c.safe, address(f.wbx)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.UnexpectedRoleGrant.selector, r, f.c.safe));
        _post(f, logs);
    }

    function test_postflight_revoke_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_revoke");
        bytes32 r = f.wbx.DESTROYER_ROLE();
        logs = _append(logs, _roleLog(REVOKED, r, f.c.safe, address(f.wbx)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.UnexpectedRoleRevoke.selector, r, f.c.safe));
        _post(f, logs);
    }

    function test_postflight_missingGrant_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_missingGrant");
        logs = _dropFirstGrant(logs);
        vm.expectRevert(abi.encodeWithSelector(Deploy.RoleGrantCount.selector, 2));
        _post(f, logs);
    }

    function test_postflight_duplicateGrant_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_duplicateGrant");
        logs = _append(logs, logs[_firstGrant(logs)]);
        vm.expectRevert(abi.encodeWithSelector(Deploy.RoleGrantCount.selector, 4));
        _post(f, logs);
    }

    function test_postflight_alienEmitter_ignored() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_alienEmitter");
        bytes32 r = keccak256("MINTER_ROLE");
        logs = _append(logs, _roleLog(GRANTED, r, address(this), makeAddr("alien")));
        _post(f, logs);
    }

    // Wiring

    function test_postflight_migratorWrongToken_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_migratorWrongToken");
        WBX other = _newWbx(f.c.safe, f.i.treeTotal, f.i.blocked);
        f.migrator = new Migrator(other, f.i.root);
        vm.expectRevert(abi.encodeWithSelector(Deploy.MigratorWrongToken.selector, address(other)));
        _post(f, logs);
    }

    function test_postflight_migratorWrongRoot_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_migratorWrongRoot");
        bytes32 other = keccak256("other root");
        f.migrator = Migrator(address(new MigratorMock(f.wbx, other)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.MigratorWrongRoot.selector, ROOT, other));
        _post(f, logs);
    }

    /// The direct side: unreachable with real contracts once the reverse side holds, so the mock reaches it.
    function test_postflight_wbxWrongMigrator_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_wbxWrongMigrator");
        f.migrator = Migrator(address(new MigratorMock(f.wbx, ROOT)));
        address actual = f.wbx.MIGRATOR();
        vm.expectRevert(abi.encodeWithSelector(Deploy.WbxWrongMigrator.selector, address(f.migrator), actual));
        _post(f, logs);
    }

    /// DEP-09: anything else the deployer sends between the CREATEs and the write moves the nonce off n + 3.
    function test_postflight_finalNonce_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_finalNonce");
        vm.setNonceUnsafe(address(this), uint64(f.c.deployerNonce + 4));
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.FinalNonceMismatch.selector, f.c.deployerNonce + 3, f.c.deployerNonce + 4)
        );
        _post(f, logs);
    }

    // Admin

    function test_postflight_adminTransferred_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_adminTransferred");
        address alice = makeAddr("alice");
        vm.prank(f.c.safe);
        f.wbx.beginDefaultAdminTransfer(alice);
        vm.warp(block.timestamp + 2 days + 1);
        vm.prank(alice);
        f.wbx.acceptDefaultAdminTransfer();
        vm.expectRevert(abi.encodeWithSelector(Deploy.WrongDefaultAdmin.selector, alice));
        _post(f, logs);
    }

    function test_postflight_adminDelayChanged_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_adminDelayChanged");
        vm.prank(f.c.safe);
        f.wbx.changeDefaultAdminDelay(1 days);
        vm.warp(block.timestamp + 1 days + 1); // a decrease waits current - new
        vm.expectRevert(abi.encodeWithSelector(Deploy.WrongAdminDelay.selector, uint48(1 days)));
        _post(f, logs);
    }

    function test_postflight_pendingAdmin_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_pendingAdmin");
        address alice = makeAddr("alice");
        vm.prank(f.c.safe);
        f.wbx.beginDefaultAdminTransfer(alice);
        vm.expectRevert(abi.encodeWithSelector(Deploy.PendingAdminTransfer.selector, alice));
        _post(f, logs);
    }

    // Role state (role getters bound before vm.prank: the getter call would consume it)

    function test_postflight_safeRenouncedRole_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_safeRenouncedRole");
        bytes32 r = f.wbx.DESTROYER_ROLE();
        vm.prank(f.c.safe);
        f.wbx.renounceRole(r, f.c.safe);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeMissingRole.selector, r));
        _post(f, logs);
    }

    function test_postflight_deployerHasRole_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_deployerHasRole");
        bytes32 r = f.wbx.BLOCKLISTER_ROLE();
        vm.prank(f.c.safe);
        f.wbx.grantRole(r, address(this));
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeployerHasRole.selector, r));
        _post(f, logs);
    }

    // Balances and blocklist (expected values from the loaded Inputs, full uint256)

    function test_postflight_deployerHasBalance_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_deployerHasBalance");
        vm.prank(f.c.safe);
        assertTrue(f.wbx.transfer(address(this), 1));
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeployerHasBalance.selector, 1));
        _post(f, logs);
    }

    function test_postflight_safeBalanceMismatch_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_safeBalanceMismatch");
        uint256 t = MAX - f.i.treeTotal;
        assertEq(t, 662441748983729181406807729);
        vm.prank(f.c.safe);
        assertTrue(f.wbx.transfer(makeAddr("alice"), 1));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeBalanceMismatch.selector, t, t - 1));
        _post(f, logs);
    }

    function test_postflight_supplyMismatch_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_supplyMismatch");
        uint256 t = MAX - f.i.treeTotal;
        address alice = makeAddr("alice");
        vm.prank(address(f.migrator));
        f.wbx.mint(alice, 1);
        vm.expectRevert(abi.encodeWithSelector(Deploy.SupplyMismatch.selector, t + RESERVE + 1, t + RESERVE));
        _post(f, logs);
    }

    function test_postflight_excludedUnblocked_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_excludedUnblocked");
        assertEq(f.i.blocked[0], SINK);
        vm.prank(f.c.safe);
        f.wbx.unblockAccount(SINK);
        vm.expectRevert(abi.encodeWithSelector(Deploy.ExcludedNotBlocked.selector, SINK));
        _post(f, logs);
    }

    // Vault state (every expected value comes from the loaded Config or the pinned literal)

    function test_postflight_vaultWrongOwner_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultWrongOwner");
        address alice = makeAddr("alice");
        vm.startPrank(f.c.vaultSafe);
        f.vault.transferOwnership(alice);
        vm.stopPrank();
        vm.prank(alice);
        f.vault.acceptOwnership();
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongOwner.selector, f.c.vaultSafe, alice));
        _post(f, logs);
    }

    function test_postflight_vaultPendingOwner_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultPendingOwner");
        address alice = makeAddr("alice");
        vm.prank(f.c.vaultSafe);
        f.vault.transferOwnership(alice);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultPendingOwner.selector, alice));
        _post(f, logs);
    }

    function test_postflight_vaultLocked_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultLocked");
        vm.prank(f.c.vaultSafe);
        f.vault.lockBeneficiary();
        vm.expectRevert(Deploy.VaultBeneficiaryLocked.selector);
        _post(f, logs);
    }

    function test_postflight_vaultWrongToken_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultWrongToken");
        address other = makeAddr("otherToken");
        f.vault = new ReserveVault(IERC20(other), f.c.vaultSafe, BENEFICIARY);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongToken.selector, other));
        _post(f, logs);
    }

    function test_postflight_vaultWrongBeneficiary_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultWrongBeneficiary");
        address alice = makeAddr("alice");
        vm.prank(f.c.vaultSafe);
        f.vault.setBeneficiary(alice);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongBeneficiary.selector, BENEFICIARY, alice));
        _post(f, logs);
    }

    function test_postflight_vaultBlocked_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultBlocked");
        vm.prank(f.c.safe);
        f.wbx.blockAccount(address(f.vault));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBlocked.selector, address(f.vault)));
        _post(f, logs);
    }

    function test_postflight_beneficiaryBlocked_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_beneficiaryBlocked");
        vm.prank(f.c.safe);
        f.wbx.blockAccount(BENEFICIARY);
        vm.expectRevert(abi.encodeWithSelector(Deploy.BeneficiaryBlocked.selector, BENEFICIARY));
        _post(f, logs);
    }

    function test_postflight_vaultBalanceMismatch_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultBalance");
        vm.prank(f.c.vaultSafe);
        f.vault.withdraw(1);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBalanceMismatch.selector, RESERVE, RESERVE - 1));
        _post(f, logs);
    }

    // --- Vault Safe and beneficiary preflight (DEP-06): one refusal, one test ---

    function _runWithVault(string memory label, address vs, bytes memory err) internal {
        cfgVaultSafe = vs;
        _expectRunReverts(label, _newSafe(_owners3(), 2), _owners3(), 2, err);
    }

    function test_preflight_vaultSafeIsTreasurySafe_reverts() public {
        address s = _newSafe(_owners3(), 2);
        cfgVaultSafe = s;
        _expectRunReverts(
            "vaultIsTreasury", s, _owners3(), 2, abi.encodeWithSelector(Deploy.VaultSafeIsTreasurySafe.selector, s)
        );
    }

    function test_preflight_vaultSafeWithoutCode_reverts() public {
        _runWithVault("vaultNoCode", address(0xdead), abi.encodeWithSelector(Deploy.SafeWithoutCode.selector, address(0xdead)));
    }

    function test_preflight_vaultSafeIsDeployer_reverts() public {
        _runWithVault("vaultDeployer", address(this), abi.encodeWithSelector(Deploy.DeployerIsSafe.selector, address(this)));
    }

    function test_preflight_vaultSafe7702_reverts() public {
        address s = makeAddr("vault7702");
        vm.etch(s, abi.encodePacked(hex"ef0100", SAFE_SINGLETON));
        _runWithVault("vault7702", s, abi.encodeWithSelector(Deploy.SafeIs7702Delegated.selector, s));
    }

    function test_preflight_vaultSafeNotCanonical_reverts() public {
        address s = makeAddr("vaultBare");
        vm.etch(s, SAFE_SINGLETON.code);
        ISafe(s).setup(_vaultOwners3(), 2, address(0), "", address(0), address(0), 0, payable(address(0)));
        _runWithVault(
            "vaultBare", s, abi.encodeWithSelector(Deploy.SafeNotCanonicalProxy.selector, s, SINGLETON_CODEHASH)
        );
    }

    function test_preflight_vaultSafeHasModules_reverts() public {
        address s = _newSafe(_vaultOwners3(), 2);
        _execAsSafe(s, s, abi.encodeCall(ISafe.enableModule, (makeAddr("module"))), vaultOwnerKey[0], vaultOwnerKey[1]);
        _runWithVault("vaultModules", s, abi.encodeWithSelector(Deploy.SafeHasModules.selector, s));
    }

    function test_preflight_vaultSafeTwoOwners_reverts() public {
        address[] memory two = new address[](2);
        two[0] = vaultOwner[0];
        two[1] = vaultOwner[1];
        _runWithVault(
            "vaultTwoOwners", _newSafe(two, 2), abi.encodeWithSelector(Deploy.OwnerCountMismatch.selector, 3, 2)
        );
    }

    function test_preflight_vaultSafeFourOwners_reverts() public {
        address[] memory four = new address[](4);
        four[0] = vaultOwner[0];
        four[1] = vaultOwner[1];
        four[2] = vaultOwner[2];
        four[3] = makeAddr("fourth");
        _runWithVault(
            "vaultFourOwners", _newSafe(four, 2), abi.encodeWithSelector(Deploy.OwnerCountMismatch.selector, 3, 4)
        );
    }

    function test_preflight_vaultSafeThresholdThree_reverts() public {
        _runWithVault(
            "vaultThreshold3",
            _newSafe(_vaultOwners3(), 3),
            abi.encodeWithSelector(Deploy.ThresholdMismatch.selector, 2, 3)
        );
    }

    function test_preflight_vaultSafeThresholdOne_reverts() public {
        _runWithVault(
            "vaultThreshold1",
            _newSafe(_vaultOwners3(), 1),
            abi.encodeWithSelector(Deploy.ThresholdMismatch.selector, 2, 1)
        );
    }

    function test_preflight_vaultSafeDeployerIsOwner_reverts() public {
        address[] memory o = _vaultOwners3();
        o[2] = address(this);
        _runWithVault("vaultDeployerOwner", _newSafe(o, 2), abi.encodeWithSelector(Deploy.DeployerIsOwner.selector, address(this)));
    }

    /// The same three owners as the treasury Safe, in the opposite order and a different Safe address.
    function test_preflight_vaultSafeSameOwners_reverts() public {
        address[] memory reversed = new address[](3);
        reversed[0] = owner[2];
        reversed[1] = owner[1];
        reversed[2] = owner[0];
        address vs = _newSafe(reversed, 2);
        _runWithVault("vaultSameOwners", vs, abi.encodeWithSelector(Deploy.VaultSafeSameOwners.selector, vs));
    }

    /// Characterization: only an identical set is refused; two shared owners (a RUNBOOK decision) or a treasury Safe
    /// with a different owner count pass.
    function test_preflight_vaultSafePartialOverlap_passes() public {
        address[] memory o = _vaultOwners3();
        o[0] = owner[0];
        o[1] = owner[1];
        cfgVaultSafe = _newSafe(o, 2);
        (WBX wbx,,) = _setupRun("vaultOverlap", _newSafe(_owners3(), 2), _owners3(), 2).run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_preflight_vaultSafeVsFourTreasuryOwners_passes() public {
        address[] memory four = new address[](4);
        four[0] = owner[0];
        four[1] = owner[1];
        four[2] = owner[2];
        four[3] = makeAddr("fourthTreasury");
        (WBX wbx,,) = _setupRun("treasuryFour", _newSafe(four, 2), four, 2).run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_preflight_beneficiaryNotPinned_reverts() public {
        address other = makeAddr("otherBeneficiary");
        cfgBeneficiary = other;
        _expectRunReverts(
            "beneficiaryNotPinned",
            _newSafe(_owners3(), 2),
            _owners3(),
            2,
            abi.encodeWithSelector(Deploy.BeneficiaryNotPinned.selector, BENEFICIARY, other)
        );
    }

    function test_preflight_beneficiaryExcluded_reverts() public {
        string memory excluded = string.concat(
            '[{"address":"',
            vm.toString(HACKER),
            '","evidence":"test","reason":"test"},{"address":"',
            vm.toString(BENEFICIARY),
            '","evidence":"test","reason":"test"}]'
        );
        (DeployHarness h,,) =
            _snapshotRun("beneficiaryExcluded", N, _meta(N, ROOT, TREE_TOTAL, TREASURY), excluded);
        vm.expectRevert(abi.encodeWithSelector(Deploy.BeneficiaryExcluded.selector, BENEFICIARY));
        h.run();
    }

    // Mainnet placeholder: the committed 1.json (safe = 0x0) fails closed until Phase 8 fills it.

    function test_mainnetPlaceholderAborts() public {
        vm.chainId(1);
        string memory d = _dir("mainnetPlaceholder");
        string memory out = string.concat(d, "out/1.json");
        if (vm.exists(out)) vm.removeFile(out);
        DeployHarness h = new DeployHarness("./script/config/", "../snapshot/", string.concat(d, "out/"));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeWithoutCode.selector, address(0)));
        h.run();
        assertFalse(vm.exists(out));
    }
}
