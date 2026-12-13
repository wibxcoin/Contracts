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
    SAFE_FALLBACK_HANDLER,
    SAFE_FALLBACK_HANDLER_SLOT,
    SAFE_FALLBACK_HANDLER_CODEHASH,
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

    // The meta bytes the run reads, when a test injects them; empty = the file on disk.
    bytes internal metaRaw;

    function setMeta(string memory raw) external {
        metaRaw = bytes(raw);
    }

    function _readMeta(string memory path) internal view override returns (bytes memory) {
        return metaRaw.length != 0 ? metaRaw : super._readMeta(path);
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

    function exposed_parseQuantity(string memory raw) external pure returns (uint256) {
        return _parseQuantity(raw);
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

    function exposed_baseBlockHashOf(uint256 n) external returns (string memory) {
        return super._blockHashOf(n);
    }

    function exposed_parseBlockHash(string memory raw, uint256 n, bytes32 want) external view {
        _parseBlockHash(raw, n, want);
    }

    function exposed_hexQuantity(uint256 n) external pure returns (string memory) {
        return _hexQuantity(n);
    }

    function exposed_sharedOwners(address[] memory a, address[] memory b) external pure returns (uint256) {
        return _sharedOwners(a, b);
    }

    function exposed_preflightDeployer(address deployer) external {
        _preflightDeployer(deployer);
    }

    // forge test is never a script context, so a test forces the context; unforced, the base runs.
    bool internal forced;
    bool internal forcedDry;
    bool internal forcedBcast;

    function forceContext(bool dry, bool bcast) external {
        forced = true;
        forcedDry = dry;
        forcedBcast = bcast;
    }

    function _isDryRun() internal view override returns (bool) {
        return forced ? forcedDry : super._isDryRun();
    }

    function _isBroadcast() internal view override returns (bool) {
        return forced ? forcedBcast : super._isBroadcast();
    }

    function exposed_modeOf(bool dry, bool bcast) external pure returns (Deploy.WriteMode) {
        return _modeOf(dry, bcast);
    }

    function exposed_writePath(Deploy.WriteMode m, string memory dir, uint256 chainId, uint256 deployerNonce)
        external
        pure
        returns (string memory, string memory)
    {
        return _writePath(m, dir, chainId, deployerNonce);
    }
}

/// An external caller, so the revert of a denied read lands in the called frame (the same shape as FsWriteProbe).
contract FsReadProbe is Test {
    function read(string memory path) external view returns (string memory) {
        return vm.readFile(path);
    }
}

/// Shared fixtures: real Safe 1.4.1 runtimes etched at their canonical addresses. No test functions here.
abstract contract DeployTestBase is WBXVaultFixture {
    uint256 internal constant N = 26438039;
    bytes32 internal constant ROOT = 0x0d30a495fb00e463dc9ba859a9274d4026b6ce3885b33d49b12349bff4172eee;
    uint256 internal constant TREE_TOTAL = 11337206943673142463363410609;
    uint256 internal constant TREASURY = 662793056326857536636589391;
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
    // The config's pinned vaultOwners; used only when cfgVaultOwnersSet (so "pinned empty" differs from "not pinned").
    address[] internal cfgVaultOwners;
    bool internal cfgVaultOwnersSet;
    // The config's manifestHash: the hash of the meta.json under cfgSnap (default ../snapshot/) unless a test pins one.
    bytes32 internal cfgManifestHash;
    bool internal cfgManifestSet;
    bool internal cfgManifestOmit; // writes a config without the key
    string internal cfgSnap;

    function setUp() public virtual {
        vm.etch(SAFE_SINGLETON, vm.parseBytes(vm.readFile("./test/fixtures/safe-1.4.1.hex")));
        vm.etch(SAFE_PROXY_FACTORY, vm.parseBytes(vm.readFile("./test/fixtures/safe-proxy-factory-1.4.1.hex")));
        vm.etch(SAFE_FALLBACK_HANDLER, vm.parseBytes(vm.readFile("./test/fixtures/safe-fallback-handler-1.4.1.hex")));
        assertEq(keccak256(SAFE_SINGLETON.code), SINGLETON_CODEHASH);
        assertEq(keccak256(SAFE_PROXY_FACTORY.code), FACTORY_CODEHASH);
        assertEq(SAFE_FALLBACK_HANDLER.codehash, SAFE_FALLBACK_HANDLER_CODEHASH);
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

    function _pinVaultOwners(address[] memory o) internal {
        cfgVaultOwners = o;
        cfgVaultOwnersSet = true;
    }

    function _pinManifest(bytes32 h) internal {
        cfgManifestHash = h;
        cfgManifestSet = true;
    }

    /// What `_writeConfig` pins: a test's own pin, else the hash of the bytes of the meta.json the run will read.
    function _manifestPin(uint256 snapshotBlock) internal view returns (bytes32) {
        if (cfgManifestSet) return cfgManifestHash;
        string memory p = _metaPath(bytes(cfgSnap).length == 0 ? "../snapshot/" : cfgSnap, snapshotBlock);
        return vm.exists(p) ? keccak256(vm.readFileBinary(p)) : bytes32(0);
    }

    function _metaPath(string memory snap, uint256 blockN) internal pure returns (string memory) {
        return string.concat(snap, "out/", vm.toString(blockN), "/meta.json");
    }

    /// The path only: the same string `_dir` returns, with nothing removed or created.
    function _dirOf(string memory label) internal view returns (string memory) {
        // HYG-01: forge test and forge coverage run in parallel under Nx; each gets its own tree.
        return string.concat(
            "./cache/deploy-test/", vm.isContext(VmSafe.ForgeContext.Coverage) ? "coverage/" : "test/", label, "/"
        );
    }

    /// An empty directory: nothing from an earlier run or an earlier call may feed this test. A test that needs the
    /// path again after writing into it asks `_dirOf`.
    function _dir(string memory label) internal returns (string memory d) {
        d = _dirOf(label);
        if (vm.exists(d)) vm.removeDir(d, true);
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
        return _newSafeFull(singleton, owners, threshold, address(0));
    }

    /// A Safe made by the real setup with `handler` as its fallback handler.
    function _newSafeWithHandler(address[] memory owners, uint256 threshold, address handler)
        internal
        returns (address)
    {
        return _newSafeFull(SAFE_SINGLETON, owners, threshold, handler);
    }

    function _newSafeFull(address singleton, address[] memory owners, uint256 threshold, address handler)
        private
        returns (address)
    {
        bytes memory init = abi.encodeCall(
            ISafe.setup, (owners, threshold, address(0), "", handler, address(0), 0, payable(address(0)))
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
        if (!cfgManifestOmit) vm.serializeBytes32(o, "manifestHash", _manifestPin(snapshotBlock));
        vm.serializeAddress(o, "owners", owners);
        vm.serializeAddress(o, "safe", safe);
        vm.serializeString(o, "snapshotBlock", vm.toString(snapshotBlock));
        vm.serializeUint(o, "threshold", threshold);
        vm.serializeAddress(o, "vaultOwners", cfgVaultOwnersSet ? cfgVaultOwners : _vaultOwners3());
        string memory json = vm.serializeAddress(o, "vaultSafe", cfgVaultSafe);
        vm.writeJson(json, string.concat(dir, vm.toString(vm.getChainId()), ".json"));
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

    /// Snapshot fixture: <dir>out/<blockN>/meta.json, written at test time. The blocklist lives only in the meta.
    function _writeSnapshot(string memory dir, uint256 blockN, string memory metaJson) internal {
        vm.createDir(string.concat(dir, "out/", vm.toString(blockN), "/"), true);
        vm.writeFile(_metaPath(dir, blockN), metaJson);
    }

    /// meta.json with the real key names, decimal-string values and the blocklist in `excluded`.
    function _meta(uint256 blockN, bytes32 root, uint256 treeTotal, uint256 treasury, address[] memory excluded)
        internal
        pure
        returns (string memory)
    {
        string memory list;
        for (uint256 k = 0; k < excluded.length; ++k) {
            list = string.concat(list, k == 0 ? "" : ",", '"', vm.toString(excluded[k]), '"');
        }
        return string.concat(
            '{"block":"',
            vm.toString(blockN),
            '","blockHash":"',
            vm.toString(keccak256(abi.encode("blockHash", blockN))),
            '","excluded":[',
            list,
            '],"root":"',
            vm.toString(root),
            '","treasury":"',
            vm.toString(treasury),
            '","treeTotal":"',
            vm.toString(treeTotal),
            '"}'
        );
    }

    /// The two incident addresses the script pins, as the artifact lists them.
    function _incident() internal pure returns (address[] memory a) {
        a = new address[](2);
        a[0] = SINK;
        a[1] = HACKER;
    }

    function _excludedOne(address a) internal pure returns (address[] memory l) {
        l = new address[](1);
        l[0] = a;
    }

    /// 2-of-3 Safe + config at `cfgBlock` + a fixture snapshot under <label>/snap/, pinned by its own meta.
    function _snapshotRun(string memory label, uint256 cfgBlock, string memory metaJson)
        internal
        returns (DeployHarness h, address safe, string memory d)
    {
        d = _dir(label);
        safe = _newSafe(_owners3(), 2);
        h = _harness(d, string.concat(d, "snap/"));
        cfgSnap = string.concat(d, "snap/");
        _writeSnapshot(cfgSnap, cfgBlock, metaJson);
        _writeConfig(string.concat(d, "cfg/"), safe, _owners3(), 2, cfgBlock);
    }

    /// Config in <dir>cfg/, output in <dir>out/, snapshot artifacts from `snap`.
    function _harness(string memory dir, string memory snap) internal returns (DeployHarness) {
        return new DeployHarness(string.concat(dir, "cfg/"), snap, string.concat(dir, "out/"));
    }

    /// Swaps the PUSH32 operand of an immutable (`from` to `to`) in place; `_checkCode` masks those operands.
    function _patchWord(bytes memory code, address from, address to) internal pure returns (uint256 n) {
        bytes32 f = bytes32(uint256(uint160(from)));
        bytes32 t = bytes32(uint256(uint160(to)));
        for (uint256 k = 0; k + 32 <= code.length; ++k) {
            bytes32 word;
            for (uint256 b = 0; b < 32; ++b) {
                word |= bytes32(code[k + b]) >> (8 * b);
            }
            if (word != f) continue;
            for (uint256 b = 0; b < 32; ++b) {
                code[k + b] = t[b];
            }
            ++n;
            k += 31;
        }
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
        assertEq(wbx.RESERVE_VAULT(), vault);
        assertEq(address(deployed), vault);
        // WR-01: the vault wiring run() performs; swapped owner/beneficiary would pass the WBX constructor checks.
        assertEq(ReserveVault(vault).owner(), cfgVaultSafe);
        assertEq(ReserveVault(vault).beneficiary(), BENEFICIARY);
        assertEq(address(ReserveVault(vault).TOKEN()), address(wbx));
        assertEq(ReserveVault(vault).MIGRATOR(), address(migrator));
        assertEq(wbx.balanceOf(vault), RESERVE);
        assertEq(address(migrator.WBX()), address(wbx));
        assertEq(migrator.MERKLE_ROOT(), ROOT);
        assertEq(address(migrator.OLD()), OLD);
        address old = address(migrator.OLD()); // read before the prank: an external call would consume it
        vm.prank(cfgVaultSafe);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, old));
        ReserveVault(vault).setBeneficiary(old);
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
        string memory d = _dirOf("finalized");
        string memory out = string.concat(d, "out/31337.json");
        address safe = _newSafe(_owners3(), 2);
        DeployHarness h = _setupRun("finalized", safe, _owners3(), 2);
        vm.createDir(string.concat(d, "out/"), true);
        vm.writeFile(out, '{"deployBlock":"0"}');
        (WBX wbx,,) = h.run();
        assertEq(vm.parseJsonAddress(vm.readFile(out), ".wbx"), address(wbx));

        vm.writeFile(out, '{"deployBlock":"123"}');
        _writeConfig(string.concat(d, "cfg/"), safe, _owners3(), 2, N); // re-pin the nonce the first run moved
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyFinalized.selector, out));
        h.run();
        assertEq(vm.readFile(out), '{"deployBlock":"123"}');
    }

    // --- Where the record goes: simulation and broadcast never share a path with the final file ---

    /// A harness in the forced context on a fresh dir. The config is written last: forceContext is a call and
    /// bumps the test's nonce like a transaction, so run() sees getNonce + 1.
    function _writeSetup(string memory label, bool dry, bool bcast)
        internal
        returns (DeployHarness h, string memory d, address safe, uint256 pinned)
    {
        d = _dir(label);
        if (vm.exists(string.concat(d, "out"))) vm.removeDir(string.concat(d, "out"), true);
        safe = _newSafe(_owners3(), 2);
        h = _harness(d, "../snapshot/");
        h.forceContext(dry, bcast);
        _writeConfig(string.concat(d, "cfg/"), safe, _owners3(), 2, N);
        pinned = vm.getNonce(address(this)) + 1;
    }

    function test_write_broadcastWritesDraft() public {
        (DeployHarness h, string memory d,, uint256 pinned) = _writeSetup("wBroadcast", false, true);
        (WBX wbx,,) = h.run();
        string memory draft = string.concat(d, "out/drafts/31337-", vm.toString(pinned), ".json");
        assertTrue(vm.exists(draft), "draft missing");
        assertFalse(vm.exists(string.concat(d, "out/31337.json")), "final written");
        string memory json = vm.readFile(draft);
        assertEq(vm.parseJsonKeys(json, "$").length, 13);
        assertEq(vm.parseJsonString(json, ".deployBlock"), "0");
        assertEq(vm.parseJsonAddress(json, ".wbx"), address(wbx));
    }

    function test_write_dryRunWritesOnlySimulation() public {
        (DeployHarness h, string memory d,,) = _writeSetup("wDryRun", true, false);
        (WBX wbx,,) = h.run();
        string memory sim = string.concat(d, "out/dry-run/31337.json");
        assertTrue(vm.exists(sim), "simulation missing");
        assertFalse(vm.exists(string.concat(d, "out/31337.json")), "final written");
        assertFalse(vm.exists(string.concat(d, "out/drafts")), "draft dir created");
        string memory json = vm.readFile(sim);
        assertEq(vm.parseJsonKeys(json, "$").length, 13);
        assertEq(vm.parseJsonAddress(json, ".wbx"), address(wbx));
    }

    /// An interrupted broadcast leaves a draft; a later simulation (even over a finalized file) touches neither.
    function test_write_dryRunAfterDraft_leavesDraftAndFinal() public {
        (DeployHarness h, string memory d, address safe, uint256 pinned) = _writeSetup("wAfterDraft", false, true);
        string memory draft = string.concat(d, "out/drafts/31337-", vm.toString(pinned), ".json");
        string memory fin = string.concat(d, "out/31337.json");
        uint256 snap = vm.snapshotState();
        h.run();
        assertTrue(vm.exists(draft), "draft missing");
        bytes32 draftHash = keccak256(bytes(vm.readFile(draft)));
        assertTrue(vm.revertToState(snap)); // the chain rewinds, the files stay

        vm.writeFile(fin, '{"deployBlock":"123"}');
        h.forceContext(true, false);
        _writeConfig(string.concat(d, "cfg/"), safe, _owners3(), 2, N); // re-pin: the call above bumped the nonce
        h.run();

        assertEq(keccak256(bytes(vm.readFile(draft))), draftHash, "draft changed");
        assertEq(vm.readFile(fin), '{"deployBlock":"123"}', "final changed");
        assertTrue(vm.exists(string.concat(d, "out/dry-run/31337.json")), "simulation missing");
    }

    function test_writeMode_fromContext() public {
        DeployHarness h = _harness(_dir("wMode"), "../snapshot/");
        assertEq(uint8(h.exposed_modeOf(false, false)), uint8(Deploy.WriteMode.Other));
        assertEq(uint8(h.exposed_modeOf(true, false)), uint8(Deploy.WriteMode.DryRun));
        assertEq(uint8(h.exposed_modeOf(false, true)), uint8(Deploy.WriteMode.Broadcast));
        assertEq(uint8(h.exposed_modeOf(true, true)), uint8(Deploy.WriteMode.DryRun));
    }

    function test_writePath_perMode() public {
        DeployHarness h = _harness(_dir("wPath"), "../snapshot/");
        (string memory sub, string memory path) = h.exposed_writePath(Deploy.WriteMode.DryRun, "d/", 1, 7);
        assertEq(sub, "d/dry-run/");
        assertEq(path, "d/dry-run/1.json");
        (sub, path) = h.exposed_writePath(Deploy.WriteMode.Broadcast, "d/", 1, 7);
        assertEq(sub, "d/drafts/");
        assertEq(path, "d/drafts/1-7.json");
        (sub, path) = h.exposed_writePath(Deploy.WriteMode.Other, "d/", 1, 7);
        assertEq(sub, "d/");
        assertEq(path, "d/1.json");
    }

    /// A broadcast never replaces a finalized file, and no draft is left behind when it refuses.
    function test_write_broadcastRefusesFinalized() public {
        (DeployHarness h, string memory d,,) = _writeSetup("wRefuse", false, true);
        string memory fin = string.concat(d, "out/31337.json");
        vm.createDir(string.concat(d, "out/"), true);
        vm.writeFile(fin, '{"deployBlock":"123"}');
        vm.expectRevert(abi.encodeWithSelector(Deploy.DeploymentAlreadyFinalized.selector, fin));
        h.run();
        assertFalse(vm.exists(string.concat(d, "out/drafts")), "draft written");
        assertEq(vm.readFile(fin), '{"deployBlock":"123"}');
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
        vm.expectRevert(bytes("vm.rpcJson: no active fork URL found"));
        h.exposed_basePendingNonce(address(this));
    }

    // --- Snapshot block (hash of block N on the RPC in use against the pinned meta.json) ---

    string internal constant N_HEX = "0x1936997";

    function _blockObj(string memory hash) internal pure returns (string memory) {
        return string.concat('{"hash":"', hash, '","number":"', N_HEX, '"}');
    }

    /// A run whose RPC answers `raw` for block N. The injection comes before the config: a call from the test bumps
    /// its nonce, and the config pins the nonce the run will see.
    function _runWithBlock(string memory label, string memory raw) internal returns (DeployHarness h) {
        string memory d = _dir(label);
        address[] memory owners = _owners3();
        address safe = _newSafe(owners, 2);
        h = _harness(d, "../snapshot/");
        h.setBlock(raw);
        _writeConfig(string.concat(d, "cfg/"), safe, owners, 2, N);
    }

    function test_preflight_blockHashMismatch_reverts() public {
        string memory other = vm.toString(keccak256("other"));
        DeployHarness h = _runWithBlock("blockHashMismatch", _blockObj(other));
        bytes32 pinned = vm.parseJsonBytes32(vm.readFile(_metaPath("../snapshot/", N)), ".blockHash");
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockHashMismatch.selector, N, pinned, other));
        h.run();
    }

    function test_preflight_blockUnknown_reverts() public {
        DeployHarness h = _runWithBlock("blockUnknown", "null");
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockInvalid.selector, "null"));
        h.run();
    }

    /// The base _blockHashOf is the live RPC: without a fork it reverts, so a test cannot stub it away.
    function test_blockHashOf_offline_reverts() public {
        DeployHarness h = _harness(_dir("blockOffline"), "../snapshot/");
        vm.expectRevert(bytes("vm.rpcJson: no active fork URL found"));
        h.exposed_baseBlockHashOf(N);
    }

    function test_hexQuantity_canonical() public {
        DeployHarness h = _harness(_dir("hexQuantity"), "../snapshot/");
        assertEq(h.exposed_hexQuantity(0), "0x0");
        assertEq(h.exposed_hexQuantity(1), "0x1");
        assertEq(h.exposed_hexQuantity(15), "0xf");
        assertEq(h.exposed_hexQuantity(16), "0x10");
        assertEq(h.exposed_hexQuantity(255), "0xff");
        assertEq(h.exposed_hexQuantity(N), N_HEX);
    }

    /// The minimal hex of a quantity is what the quantity parser reads back, so the two cannot drift apart.
    function testFuzz_hexQuantity_roundTrip(uint64 n) public {
        vm.assume(n < type(uint64).max);
        DeployHarness h = _harness(_dirOf("hexRoundTrip"), "../snapshot/");
        assertEq(h.exposed_parseQuantity(string.concat('"', h.exposed_hexQuantity(n), '"')), n);
    }

    function _blockRaw(string memory hash, string memory number) internal pure returns (string memory) {
        return string.concat('{"hash":"', hash, '","number":', number, "}");
    }

    function test_parseBlockHash_acceptsCanonical() public {
        DeployHarness h = _harness(_dir("blockOk"), "../snapshot/");
        bytes32 want = keccak256("want");
        string memory hash = vm.toString(want);
        h.exposed_parseBlockHash(_blockRaw(hash, string.concat('"', N_HEX, '"')), N, want);
        // Extra fields, before and after: only `.hash` and `.number` are read.
        h.exposed_parseBlockHash(
            string.concat(
                '{"parentHash":"', hash, '","hash":"', hash, '","number":"', N_HEX, '","timestamp":"0x5f5e100"}'
            ),
            N,
            want
        );
    }

    function _expectInvalid(DeployHarness h, string memory raw, uint256 n, bytes32 want) internal {
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockInvalid.selector, raw));
        h.exposed_parseBlockHash(raw, n, want);
    }

    function test_parseBlockHash_rejectsMalformed() public {
        DeployHarness h = _harness(_dir("blockMalformed"), "../snapshot/");
        bytes32 want = keccak256("want");
        string memory hash = vm.toString(want);
        string[10] memory bad = [
            "",
            "null",
            "[]",
            "{}",
            string.concat('{"number":"', N_HEX, '"}'),
            string.concat('{"hash":"', hash, '"}'),
            _blockRaw(hash, '"0x01936997"'),
            _blockRaw(hash, '"0X1936997"'),
            _blockRaw(hash, '"0x1936998"'),
            string.concat(" ", _blockRaw(hash, string.concat('"', N_HEX, '"')))
        ];
        for (uint256 k = 0; k < bad.length; ++k) {
            _expectInvalid(h, bad[k], N, want);
        }
        // Uppercase digits: the block is 26438047, whose canonical quantity is 0x193699f.
        _expectInvalid(h, _blockRaw(hash, '"0x193699F"'), 26438047, want);
        assertEq(h.exposed_hexQuantity(26438047), "0x193699f");
    }

    /// `.number` as a JSON number is not the quantity string: the cheatcode reads it as the text of the digits, which
    /// is never the hex quantity, so the parser's own error fires.
    function test_parseBlockHash_rejectsNumericNumber() public {
        DeployHarness h = _harness(_dir("blockNumeric"), "../snapshot/");
        bytes32 want = keccak256("want");
        _expectInvalid(h, _blockRaw(vm.toString(want), vm.toString(N)), N, want);
    }

    /// Cuts `s` to `len` bytes.
    function _chop(string memory s, uint256 len) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        bytes memory out = new bytes(len);
        for (uint256 k = 0; k < len; ++k) {
            out[k] = b[k];
        }
        return string(out);
    }

    function test_parseBlockHash_rejectsOtherHash() public {
        DeployHarness h = _harness(_dir("blockOtherHash"), "../snapshot/");
        bytes32 want = keccak256("want");
        string memory lower = vm.toString(want);
        string[3] memory bad = [
            vm.toString(keccak256("other")),
            // Same digits, upper case: the hash is compared as the lowercase text the RPC returns.
            string.concat("0x", vm.toUppercase(vm.replace(lower, "0x", ""))),
            // One digit short.
            _chop(lower, bytes(lower).length - 1)
        ];
        assertFalse(keccak256(bytes(bad[1])) == keccak256(bytes(lower)), "no letters to uppercase");
        for (uint256 k = 0; k < bad.length; ++k) {
            vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockHashMismatch.selector, N, want, bad[k]));
            h.exposed_parseBlockHash(_blockRaw(bad[k], string.concat('"', N_HEX, '"')), N, want);
        }
    }

    function test_parseQuantity_acceptsCanonical() public {
        DeployHarness h = _harness(_dir("quantityOk"), "../snapshot/");
        assertEq(h.exposed_parseQuantity('"0x0"'), 0);
        assertEq(h.exposed_parseQuantity('"0x1"'), 1);
        assertEq(h.exposed_parseQuantity('"0x2"'), 2);
        assertEq(h.exposed_parseQuantity('"0x10"'), 16);
        assertEq(h.exposed_parseQuantity('"0xff"'), 255);
        assertEq(h.exposed_parseQuantity('"0xfffffffffffffffe"'), type(uint64).max - 1);
    }

    function test_parseQuantity_rejectsLeadingZero() public {
        DeployHarness h = _harness(_dir("quantityZero"), "../snapshot/");
        string[3] memory bad = ['"0x00"', '"0x01"', '"0x0a"'];
        for (uint256 k = 0; k < bad.length; ++k) {
            vm.expectRevert(abi.encodeWithSelector(Deploy.PendingNonceInvalid.selector, bad[k]));
            h.exposed_parseQuantity(bad[k]);
        }
    }

    /// Every refusal is PendingNonceInvalid carrying the exact text received.
    function _rejectsAll(string memory label, string[] memory bad) internal {
        DeployHarness h = _harness(_dir(label), "../snapshot/");
        for (uint256 k = 0; k < bad.length; ++k) {
            vm.expectRevert(abi.encodeWithSelector(Deploy.PendingNonceInvalid.selector, bad[k]));
            h.exposed_parseQuantity(bad[k]);
        }
    }

    function test_parseQuantity_rejectsShort() public {
        string[] memory bad = new string[](8);
        bad[0] = "null";
        bad[1] = '""';
        bad[2] = '"0x"';
        bad[3] = "0";
        bad[4] = "5";
        bad[5] = "true";
        bad[6] = "{}";
        bad[7] = "[]";
        _rejectsAll("quantityShort", bad);
    }

    function test_parseQuantity_rejectsLong() public {
        string[] memory bad = new string[](1);
        bad[0] = '"0x12345678901234567"';
        _rejectsAll("quantityLong", bad);
    }

    function test_parseQuantity_rejectsQuotes() public {
        string[] memory bad = new string[](2);
        bad[0] = "0x123";
        bad[1] = '"0x1x';
        _rejectsAll("quantityQuotes", bad);
    }

    function test_parseQuantity_rejectsPrefix() public {
        string[] memory bad = new string[](2);
        bad[0] = '"1x1"';
        bad[1] = '"0X1"';
        _rejectsAll("quantityPrefix", bad);
    }

    function test_parseQuantity_rejectsDigit() public {
        string[] memory bad = new string[](3);
        bad[0] = '"0xA"';
        bad[1] = '"0xg"';
        bad[2] = '"0x1 "';
        _rejectsAll("quantityDigit", bad);
    }

    function test_parseQuantity_rejectsOutOfRange() public {
        string[] memory bad = new string[](1);
        bad[0] = '"0xffffffffffffffff"';
        _rejectsAll("quantityRange", bad);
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

    function test_preflight_safeFallbackHandlerCanonical_passes() public {
        address s = _newSafeWithHandler(_owners3(), 2, SAFE_FALLBACK_HANDLER);
        DeployHarness h = _setupRun("handlerCanonical", s, _owners3(), 2);
        (WBX wbx,,) = h.run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_preflight_safeFallbackHandlerEoa_reverts() public {
        address eoa = makeAddr("handlerEoa");
        address s = _newSafeWithHandler(_owners3(), 2, eoa);
        _expectRunReverts(
            "handlerEoa", s, _owners3(), 2, abi.encodeWithSelector(Deploy.SafeFallbackHandlerNotAllowed.selector, s, eoa)
        );
    }

    function test_preflight_safeFallbackHandlerContract_reverts() public {
        address s = _newSafeWithHandler(_owners3(), 2, SAFE_PROXY_FACTORY);
        _expectRunReverts(
            "handlerContract",
            s,
            _owners3(),
            2,
            abi.encodeWithSelector(Deploy.SafeFallbackHandlerNotAllowed.selector, s, SAFE_PROXY_FACTORY)
        );
    }

    /// The dangerous handler is an address that has no code yet: the vault or WBX the run is about to create.
    function _predictedHandlerReverts(string memory label, uint256 offset) internal {
        address s = _newSafe(_owners3(), 2);
        DeployHarness h = _setupRun(label, s, _owners3(), 2);
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1 + offset);
        assertEq(predicted.code.length, 0);
        vm.store(s, SAFE_FALLBACK_HANDLER_SLOT, bytes32(uint256(uint160(predicted))));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeFallbackHandlerNotAllowed.selector, s, predicted));
        h.run();
    }

    function test_preflight_safeFallbackHandlerPredictedVault_reverts() public {
        _predictedHandlerReverts("handlerPredictedVault", 0);
    }

    function test_preflight_safeFallbackHandlerPredictedWbx_reverts() public {
        _predictedHandlerReverts("handlerPredictedWbx", 1);
    }

    function test_preflight_safeFallbackHandlerWrongCode_reverts() public {
        address s = _newSafeWithHandler(_owners3(), 2, SAFE_FALLBACK_HANDLER);
        vm.etch(SAFE_FALLBACK_HANDLER, hex"6000");
        _expectRunReverts(
            "handlerWrongCode",
            s,
            _owners3(),
            2,
            abi.encodeWithSelector(Deploy.SafeFallbackHandlerCodehash.selector, s, keccak256(hex"6000"))
        );
    }

    function test_preflight_safeFallbackHandlerNoCode_reverts() public {
        address s = _newSafeWithHandler(_owners3(), 2, SAFE_FALLBACK_HANDLER);
        vm.etch(SAFE_FALLBACK_HANDLER, "");
        _expectRunReverts(
            "handlerNoCode",
            s,
            _owners3(),
            2,
            abi.encodeWithSelector(Deploy.SafeFallbackHandlerCodehash.selector, s, SAFE_FALLBACK_HANDLER.codehash)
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

    function _realMeta(address[] memory excluded) internal pure returns (string memory) {
        return _meta(N, ROOT, TREE_TOTAL, TREASURY, excluded);
    }

    function test_preflight_snapshotBlockMismatch_reverts() public {
        (DeployHarness h,,) = _snapshotRun("snapshotBlockMismatch", N + 1, _realMeta(_incident()));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SnapshotBlockMismatch.selector, N + 1, N));
        h.run();
    }

    function test_preflight_treeTotalZero_reverts() public {
        (DeployHarness h,,) = _snapshotRun("treeTotalZero", N, _meta(N, ROOT, 0, MAX, _incident()));
        vm.expectRevert(abi.encodeWithSelector(Deploy.TreeTotalZero.selector));
        h.run();
    }

    function test_preflight_treeTotalAboveCap_reverts() public {
        (DeployHarness h,,) = _snapshotRun("treeTotalAboveCap", N, _meta(N, ROOT, MAX + 1, 0, _incident()));
        vm.expectRevert(abi.encodeWithSelector(Deploy.TreeTotalAboveCap.selector, MAX + 1, MAX));
        h.run();
    }

    function test_preflight_treasuryMismatch_reverts() public {
        (DeployHarness h,, string memory d) =
            _snapshotRun("treasuryMismatch", N, _meta(N, ROOT, TREE_TOTAL, MAX - TREE_TOTAL + 1, _incident()));
        string memory out = string.concat(d, "out/31337.json");
        if (vm.exists(out)) vm.removeFile(out);
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.TreasuryMismatch.selector, MAX - TREE_TOTAL, MAX - TREE_TOTAL + 1)
        );
        h.run();
        assertFalse(vm.exists(out));
    }

    function test_preflight_noBlockedAccounts_reverts() public {
        (DeployHarness h,,) = _snapshotRun("noBlockedAccounts", N, _realMeta(new address[](0)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.NoBlockedAccounts.selector));
        h.run();
    }

    /// The hacker is pinned in the script, so a list that keeps only SINK refuses (the meta is pinned, so the pin passes).
    function test_preflight_hackerNotExcluded_reverts() public {
        (DeployHarness h,,) = _snapshotRun("hackerNotExcluded", N, _realMeta(_excludedOne(SINK)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.HackerNotExcluded.selector));
        h.run();
    }

    function test_run_treeTotalMaxMinusOne_fixtureDriven() public {
        bytes32 root = keccak256("fixture-root");
        address fresh = makeAddr("freshBlocked");
        address[] memory excluded = new address[](3);
        excluded[0] = fresh;
        excluded[1] = SINK;
        excluded[2] = HACKER;
        (DeployHarness h, address safe,) = _snapshotRun("treeTotalMaxMinusOne", N, _meta(N, root, MAX - 1, 1, excluded));
        (WBX wbx, Migrator migrator,) = h.run();
        assertEq(wbx.balanceOf(safe), 1);
        assertEq(migrator.MERKLE_ROOT(), root);
        assertTrue(wbx.isBlocked(fresh));
        assertTrue(wbx.isBlocked(HACKER));
    }

    // --- Manifest pin: the meta.json bytes are the only input of the deploy ---

    /// The reviewed exclusion list is an input of the generator only: forge may not read it, so the deploy cannot.
    function test_fsPermissions_reviewedExcludedListNotReadable() public {
        FsReadProbe probe = new FsReadProbe();
        // Control: the artifact dir is readable, so a refusal below is the permission and not a broken probe.
        assertGt(bytes(probe.read(_metaPath("../snapshot/", N))).length, 0);
        string[3] memory generatorOnly = ["excluded.json", "unredeemable.json", "contract-verdicts.json"];
        for (uint256 k = 0; k < generatorOnly.length; ++k) {
            string memory path = string.concat("../snapshot/", generatorOnly[k]);
            vm.expectRevert(
                bytes(
                    string.concat("vm.readFile: the path ", path, " is not allowed to be accessed for read operations")
                )
            );
            probe.read(path);
        }
    }

    function test_inputs_excludedFromMetaOnly() public {
        string memory meta = _realMeta(_incident());
        (DeployHarness h,, string memory d) = _snapshotRun("excludedFromMeta", N, meta);
        // A stray list beside the meta must not be read.
        vm.writeFile(
            string.concat(d, "snap/excluded.json"),
            string.concat('[{"address":"', vm.toString(makeAddr("stray")), '","evidence":"x","reason":"x"}]')
        );
        (, Deploy.Inputs memory i) = h.exposed_load();
        assertEq(i.blocked.length, 2);
        assertEq(i.blocked[0], SINK);
        assertEq(i.blocked[1], HACKER);
        assertEq(i.metaHash, keccak256(bytes(meta)));
    }

    /// A test's directory starts empty: a file left by an earlier run (or an earlier call) cannot feed this one.
    function test_dir_startsEmpty() public {
        string memory d = _dir("startsEmpty");
        vm.writeFile(string.concat(d, "excluded.json"), "stale");
        vm.createDir(string.concat(d, "sub/"), true);
        vm.writeFile(string.concat(d, "sub/leftover"), "stale");
        assertEq(_dir("startsEmpty"), d);
        assertFalse(vm.exists(string.concat(d, "excluded.json")));
        assertFalse(vm.exists(string.concat(d, "sub/")));
        assertTrue(vm.exists(d));
    }

    /// The pin and the parsed values come from one read: the injected bytes are hashed AND parsed, the file on disk
    /// (a different root, a different list) is never parsed.
    function test_inputs_parsedFromTheHashedBytes() public {
        string memory onDisk = _realMeta(_incident());
        (DeployHarness h,,) = _snapshotRun("parsedFromHashed", N, onDisk);
        bytes32 otherRoot = keccak256("another root");
        string memory injected = _meta(N, otherRoot, TREE_TOTAL, TREASURY, _excludedOne(makeAddr("only")));
        h.setMeta(injected);
        (, Deploy.Inputs memory i) = h.exposed_load();
        assertEq(i.metaHash, keccak256(bytes(injected)));
        assertEq(i.root, otherRoot);
        assertEq(i.blocked.length, 1);
        assertEq(i.blocked[0], makeAddr("only"));
    }

    function test_preflight_manifestByteChanged_reverts() public {
        string memory meta = _realMeta(_incident());
        (DeployHarness h,, string memory d) = _snapshotRun("manifestByteChanged", N, meta);
        string memory changed = string.concat(meta, " "); // same parsed values, one byte more
        vm.writeFile(_metaPath(string.concat(d, "snap/"), N), changed);
        vm.expectRevert(
            abi.encodeWithSelector(
                Deploy.ManifestHashMismatch.selector, keccak256(bytes(meta)), keccak256(bytes(changed))
            )
        );
        h.run();
    }

    function test_preflight_manifestUnpinned_reverts() public {
        string memory meta = _realMeta(_incident());
        _pinManifest(bytes32(0));
        (DeployHarness h,,) = _snapshotRun("manifestUnpinned", N, meta);
        vm.expectRevert(
            abi.encodeWithSelector(Deploy.ManifestHashMismatch.selector, bytes32(0), keccak256(bytes(meta)))
        );
        h.run();
    }

    /// The meta is pinned as written, then the file is replaced by `changed`: the pin names the cause, not the rule.
    function _expectManifestChange(string memory label, string memory changed) internal {
        string memory meta = _realMeta(_incident());
        (DeployHarness h,, string memory d) = _snapshotRun(label, N, meta);
        vm.writeFile(_metaPath(string.concat(d, "snap/"), N), changed);
        vm.expectRevert(
            abi.encodeWithSelector(
                Deploy.ManifestHashMismatch.selector, keccak256(bytes(meta)), keccak256(bytes(changed))
            )
        );
        h.run();
    }

    function test_preflight_manifestRootChanged_reverts() public {
        _expectManifestChange(
            "manifestRootChanged", _meta(N, keccak256("other-root"), TREE_TOTAL, TREASURY, _incident())
        );
    }

    /// The total moved alone, so the treasury rule would also fire: the pin comes first.
    function test_preflight_manifestTreeTotalChanged_reverts() public {
        _expectManifestChange("manifestTreeTotalChanged", _meta(N, ROOT, TREE_TOTAL - 1, TREASURY, _incident()));
    }

    function test_preflight_manifestBlockHashChanged_reverts() public {
        string memory was = vm.toString(keccak256(abi.encode("blockHash", N)));
        string memory now_ = vm.toString(keccak256("other-block-hash"));
        _expectManifestChange("manifestBlockHashChanged", vm.replace(_realMeta(_incident()), was, now_));
    }

    /// The sink left the list alone, so SinkNotExcluded would also fire: the pin comes first.
    function test_preflight_manifestExcludedChanged_reverts() public {
        _expectManifestChange("manifestExcludedChanged", _realMeta(_excludedOne(HACKER)));
    }

    /// The sink is pinned in the script like the hacker: a list that keeps only the hacker refuses.
    function test_preflight_sinkNotExcluded_reverts() public {
        (DeployHarness h,,) = _snapshotRun("sinkNotExcluded", N, _realMeta(_excludedOne(HACKER)));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SinkNotExcluded.selector));
        h.run();
    }

    function test_config_manifestKeyMissing_reverts() public {
        cfgManifestOmit = true;
        DeployHarness h = _setupRun("manifestKeyMissing", _newSafe(_owners3(), 2), _owners3(), 2);
        // The parse cheatcode reverts: the key is required.
        vm.expectRevert(bytes('vm.parseJsonBytes32: path ".manifestHash" must return exactly one JSON value'));
        h.run();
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
        assertEq(t, 662793056326857536636589391);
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
        f.vault.lockBeneficiary(BENEFICIARY);
        vm.expectRevert(Deploy.VaultBeneficiaryLocked.selector);
        _post(f, logs);
    }

    function test_postflight_vaultWrongToken_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultWrongToken");
        address other = makeAddr("otherToken");
        f.vault = new ReserveVault(IERC20(other), f.c.vaultSafe, BENEFICIARY, address(f.migrator));
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongToken.selector, other));
        _post(f, logs);
    }

    function test_postflight_wbxWrongReserveVault_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_wbxWrongReserveVault");
        ReserveVault other = new ReserveVault(IERC20(address(f.wbx)), f.c.vaultSafe, BENEFICIARY, address(f.migrator));
        address actual = f.wbx.RESERVE_VAULT();
        f.vault = other;
        vm.expectRevert(abi.encodeWithSelector(Deploy.WbxWrongReserveVault.selector, address(other), actual));
        _post(f, logs);
    }

    function test_postflight_vaultWrongMigrator_reverts() public {
        (Fresh memory f, Vm.Log[] memory logs) = _fresh("pf_vaultWrongMigrator");
        address other = makeAddr("otherMigrator");
        bytes memory code = address(f.vault).code;
        assertGt(_patchWord(code, address(f.migrator), other), 0, "no MIGRATOR operand found");
        vm.etch(address(f.vault), code);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultWrongMigrator.selector, address(f.migrator), other));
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
        f.vault.withdraw(1, BENEFICIARY);
        vm.expectRevert(abi.encodeWithSelector(Deploy.VaultBalanceMismatch.selector, RESERVE, RESERVE - 1));
        _post(f, logs);
    }

    // --- Vault Safe and beneficiary preflight (DEP-06): one refusal, one test ---

    function _runWithVault(string memory label, address vs, bytes memory err) internal {
        cfgVaultSafe = vs;
        _expectRunReverts(label, _newSafe(_owners3(), 2), _owners3(), 2, err);
    }

    function test_preflight_vaultSafeFallbackHandlerCanonical_passes() public {
        cfgVaultSafe = _newSafeWithHandler(_vaultOwners3(), 2, SAFE_FALLBACK_HANDLER);
        DeployHarness h = _setupRun("vaultHandlerCanonical", _newSafe(_owners3(), 2), _owners3(), 2);
        (WBX wbx,,) = h.run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_preflight_vaultSafeFallbackHandlerEoa_reverts() public {
        address eoa = makeAddr("vaultHandlerEoa");
        address vs = _newSafeWithHandler(_vaultOwners3(), 2, eoa);
        _runWithVault(
            "vaultHandlerEoa", vs, abi.encodeWithSelector(Deploy.SafeFallbackHandlerNotAllowed.selector, vs, eoa)
        );
    }

    function test_preflight_vaultSafeFallbackHandlerWrongCode_reverts() public {
        address vs = _newSafeWithHandler(_vaultOwners3(), 2, SAFE_FALLBACK_HANDLER);
        vm.etch(SAFE_FALLBACK_HANDLER, hex"6000");
        _runWithVault(
            "vaultHandlerWrongCode",
            vs,
            abi.encodeWithSelector(Deploy.SafeFallbackHandlerCodehash.selector, vs, keccak256(hex"6000"))
        );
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
        _pinVaultOwners(o);
        _runWithVault("vaultDeployerOwner", _newSafe(o, 2), abi.encodeWithSelector(Deploy.DeployerIsOwner.selector, address(this)));
    }

    /// The same three owners as the treasury Safe, in the opposite order and a different Safe address.
    function test_preflight_vaultSafeSameOwners_reverts() public {
        address[] memory reversed = new address[](3);
        reversed[0] = owner[2];
        reversed[1] = owner[1];
        reversed[2] = owner[0];
        address vs = _newSafe(reversed, 2);
        _pinVaultOwners(reversed);
        _runWithVault("vaultSameOwners", vs, abi.encodeWithSelector(Deploy.VaultSafeSameOwners.selector, vs));
    }

    /// Two owners shared with the treasury Safe close both threshold-2 quorums on their own: refused.
    function test_preflight_vaultSafeOverlapTwo_reverts() public {
        address[] memory o = _vaultOwners3();
        o[0] = owner[0];
        o[1] = owner[1];
        address vs = _newSafe(o, 2);
        _pinVaultOwners(o);
        _runWithVault("vaultOverlapTwo", vs, abi.encodeWithSelector(Deploy.VaultSafeSameOwners.selector, vs));
    }

    /// One shared owner is allowed (recorded in the RUNBOOK): it cannot reach a quorum alone on either Safe.
    function test_preflight_vaultSafeOverlapOne_passes() public {
        address[] memory o = _vaultOwners3();
        o[0] = owner[0];
        cfgVaultSafe = _newSafe(o, 2);
        _pinVaultOwners(o);
        (WBX wbx,,) = _setupRun("vaultOverlapOne", _newSafe(_owners3(), 2), _owners3(), 2).run();
        assertGt(address(wbx).code.length, 0);
    }

    function test_sharedOwners_counts() public {
        DeployHarness h = _harness(_dir("sharedOwners"), "../snapshot/");
        address[] memory a = _owners3();
        address[] memory v = _vaultOwners3();
        assertEq(h.exposed_sharedOwners(a, v), 0);
        assertEq(h.exposed_sharedOwners(a, new address[](0)), 0);
        assertEq(h.exposed_sharedOwners(new address[](0), v), 0);
        v[2] = owner[2];
        assertEq(h.exposed_sharedOwners(a, v), 1);
        v[1] = owner[0];
        assertEq(h.exposed_sharedOwners(a, v), 2);
        v[0] = owner[1];
        assertEq(h.exposed_sharedOwners(a, v), 3);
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

    /// A treasury Safe of four owners does not dilute the rule: two of them on the vault Safe are still refused.
    function test_preflight_vaultSafeOverlapFourTreasury_reverts() public {
        address[] memory four = new address[](4);
        four[0] = owner[0];
        four[1] = owner[1];
        four[2] = owner[2];
        four[3] = makeAddr("fourthTreasuryOverlap");
        address[] memory o = _vaultOwners3();
        o[0] = owner[0];
        o[1] = four[3];
        address vs = _newSafe(o, 2);
        cfgVaultSafe = vs;
        _pinVaultOwners(o);
        _expectRunReverts(
            "treasuryFourOverlap", _newSafe(four, 2), four, 2, abi.encodeWithSelector(Deploy.VaultSafeSameOwners.selector, vs)
        );
    }

    /// The pinned list is validated before the overlap rule: an empty list never reaches the count.
    function test_preflight_vaultOwnersNotPinnedBeforeOverlap_reverts() public {
        _pinVaultOwners(new address[](0));
        _runWithVault(
            "notPinnedBeforeOverlap",
            _newSafe(_owners3(), 2),
            abi.encodeWithSelector(Deploy.VaultOwnersNotPinned.selector, 0)
        );
    }

    // --- Pinned vault owners: the config list, not the vault Safe's own list, is what the chain is judged against ---

    function _pinnedWith(address a, address b, address c) internal returns (address[] memory p) {
        p = new address[](3);
        p[0] = a;
        p[1] = b;
        p[2] = c;
        _pinVaultOwners(p);
    }

    function _runPinned(string memory label, bytes memory err) internal {
        cfgVaultSafe = _newSafe(_vaultOwners3(), 2);
        _expectRunReverts(label, _newSafe(_owners3(), 2), _owners3(), 2, err);
    }

    function test_preflight_vaultOwnersDifferFromChain_reverts() public {
        address stranger = makeAddr("pinnedStranger");
        _pinnedWith(vaultOwner[0], vaultOwner[1], stranger);
        _runPinned("vaultOwnersDiffer", abi.encodeWithSelector(Deploy.OwnerNotExpected.selector, vaultOwner[2]));
    }

    function test_preflight_vaultOwnersEmpty_reverts() public {
        _pinVaultOwners(new address[](0));
        _runPinned("vaultOwnersEmpty", abi.encodeWithSelector(Deploy.VaultOwnersNotPinned.selector, 0));
    }

    function test_preflight_vaultOwnersTwo_reverts() public {
        address[] memory two = new address[](2);
        two[0] = vaultOwner[0];
        two[1] = vaultOwner[1];
        _pinVaultOwners(two);
        _runPinned("vaultOwnersTwo", abi.encodeWithSelector(Deploy.VaultOwnersNotPinned.selector, 2));
    }

    function test_preflight_vaultOwnersFour_reverts() public {
        address[] memory four = new address[](4);
        four[0] = vaultOwner[0];
        four[1] = vaultOwner[1];
        four[2] = vaultOwner[2];
        four[3] = makeAddr("pinnedFourth");
        _pinVaultOwners(four);
        _runPinned("vaultOwnersFour", abi.encodeWithSelector(Deploy.VaultOwnersNotPinned.selector, 4));
    }

    function test_preflight_vaultOwnersDuplicate_reverts() public {
        _pinnedWith(vaultOwner[0], vaultOwner[0], vaultOwner[1]);
        _runPinned("vaultOwnersDuplicate", abi.encodeWithSelector(Deploy.VaultOwnersDuplicate.selector, vaultOwner[0]));
    }

    function test_preflight_vaultOwnersReordered_passes() public {
        _pinnedWith(vaultOwner[2], vaultOwner[0], vaultOwner[1]);
        cfgVaultSafe = _newSafe(_vaultOwners3(), 2);
        (WBX wbx,,) = _setupRun("vaultOwnersReordered", _newSafe(_owners3(), 2), _owners3(), 2).run();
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
        address[] memory excluded = _incident();
        address[] memory withBeneficiary = new address[](3);
        withBeneficiary[0] = excluded[0];
        withBeneficiary[1] = excluded[1];
        withBeneficiary[2] = BENEFICIARY;
        (DeployHarness h,,) = _snapshotRun("beneficiaryExcluded", N, _realMeta(withBeneficiary));
        vm.expectRevert(abi.encodeWithSelector(Deploy.BeneficiaryExcluded.selector, BENEFICIARY));
        h.run();
    }

    // The committed 1.json fails closed on a chain where its Safe has no code: the placeholder (safe = 0x0) before
    // Step 7 of the runbook, and the real treasury Safe after it (this test runs without a mainnet fork).

    function test_mainnetPlaceholderAborts() public {
        vm.chainId(1);
        string memory d = _dir("mainnetPlaceholder");
        string memory out = string.concat(d, "out/1.json");
        if (vm.exists(out)) vm.removeFile(out);
        address safe = vm.parseJsonAddress(vm.readFile("./script/config/1.json"), ".safe");
        DeployHarness h = new DeployHarness("./script/config/", "../snapshot/", string.concat(d, "out/"));
        vm.expectRevert(abi.encodeWithSelector(Deploy.SafeWithoutCode.selector, safe));
        h.run();
        assertFalse(vm.exists(out));
    }
}
