// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ISafe, BENEFICIARY} from "../script/Deploy.s.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RehearsalSafe} from "../script/RehearsalSafe.s.sol";
import {DeployTestBase, DeployHarness} from "./Deploy.t.sol";

/// RehearsalSafe with its config dir repointed under ./cache/deploy-test/.
contract RehearsalSafeHarness is RehearsalSafe {
    constructor(string memory cfg) {
        configDir = cfg;
    }
}

/// Wraps a cheatcode file write in a call, so a permission refusal is an ordinary revert.
contract FsWriteProbe is Test {
    function write(string memory path) external {
        vm.writeFile(path, "{}");
    }
}

/// Offline rehearsal on the etched canonical Safe 1.4.1 singleton and factory.
contract RehearsalTest is DeployTestBase {
    /// RehearsalSafe → Deploy (unchanged pre/postflight): claims open at deploy, with no treasury Safe tx at all.
    function test_offlineRehearsal_safeDeploy_claimsOpen() public {
        string memory d = _dir("rehearsal-chain");
        string memory cfg = string.concat(d, "cfg/");
        vm.createDir(cfg, true); // RehearsalSafe writes into an existing dir (script/config/ is committed)
        DeployHarness h = _harness(d, "../snapshot/");
        (address safe, address vaultSafe) = new RehearsalSafeHarness(cfg).run(_owners3(), _vaultOwners3(), N);
        string memory j = vm.readFile(string.concat(cfg, "31337.json"));
        // The sender's nonce after its Safe-creation broadcast: the next one, Deploy, sends from there.
        uint256 deployerNonce = vm.parseJsonUint(j, ".deployerNonce");
        assertEq(deployerNonce, vm.getNonce(address(this)));

        // Undo the bump the test's own call to run() makes (a forge script entry call makes none).
        vm.setNonceUnsafe(address(this), uint64(deployerNonce - 1));
        (WBX wbx, Migrator migrator, ReserveVault vault) = h.run();

        assertGt(safe.code.length, 0);
        assertEq(ISafe(safe).VERSION(), "1.4.1");
        assertEq(ISafe(safe).getThreshold(), 2);
        assertEq(ISafe(safe).getOwners(), _owners3());
        assertEq(ISafe(vaultSafe).getThreshold(), 2);
        assertEq(ISafe(vaultSafe).getOwners(), _vaultOwners3());
        assertTrue(vaultSafe != safe);
        assertEq(vm.parseJsonKeys(j, "$").length, 9);
        assertEq(
            vm.parseJsonBytes32(j, ".manifestHash"), keccak256(vm.readFileBinary("../snapshot/out/26438039/meta.json"))
        );
        assertEq(vm.parseJsonAddress(j, ".vaultSafe"), vaultSafe);
        assertEq(vm.parseJsonAddress(j, ".beneficiary"), BENEFICIARY);
        assertEq(ReserveVault(vault).owner(), vaultSafe);
        assertEq(vm.parseJsonAddressArray(j, ".owners"), _owners3());
        assertEq(vm.parseJsonAddressArray(j, ".vaultOwners"), _vaultOwners3());
        assertEq(vm.parseJsonAddress(j, ".safe"), safe);
        assertEq(vm.parseJsonString(j, ".snapshotBlock"), "26438039");
        assertEq(vm.parseJsonUint(j, ".threshold"), 2);
        assertEq(wbx.MIGRATOR(), address(migrator));
        assertEq(wbx.RESERVE_VAULT(), address(vault));
        assertEq(ISafe(safe).nonce(), 0);
    }

    /// The keys and their order are what the forge cheatcode writes to disk: the hand-written 31337.json must match.
    function test_rehearsalSafe_writesKeysInOrder() public {
        string memory cfg = string.concat(_dir("rehearsal-keys"), "cfg/");
        vm.createDir(cfg, true);
        new RehearsalSafeHarness(cfg).run(_owners3(), _vaultOwners3(), N);
        string[] memory keys = vm.parseJsonKeys(vm.readFile(string.concat(cfg, "31337.json")), "$");
        string[9] memory want = [
            "beneficiary",
            "deployerNonce",
            "manifestHash",
            "owners",
            "safe",
            "snapshotBlock",
            "threshold",
            "vaultOwners",
            "vaultSafe"
        ];
        assertEq(keys.length, want.length);
        for (uint256 i; i < want.length; ++i) {
            assertEq(keys[i], want[i]);
        }
    }

    /// The committed configs pin the exact bytes of the reviewed meta.json of their snapshot block.
    function test_committedConfigs_pinTheMetaHash() public view {
        string[2] memory files = ["./script/config/1.json", "./script/config/31337.json"];
        for (uint256 i; i < files.length; ++i) {
            string memory j = vm.readFile(files[i]);
            assertTrue(vm.keyExistsJson(j, ".manifestHash"), files[i]);
            string memory meta =
                string.concat("../snapshot/out/", vm.parseJsonString(j, ".snapshotBlock"), "/meta.json");
            assertEq(vm.parseJsonBytes32(j, ".manifestHash"), keccak256(vm.readFileBinary(meta)), files[i]);
        }
    }

    /// IN-06: only RehearsalSafe's 31337.json is writable in script/config, so nothing can rewrite 1.json.
    function test_fsPermissions_configDirReadOnly() public {
        FsWriteProbe probe = new FsWriteProbe();
        vm.expectRevert();
        probe.write("./script/config/probe.json");
    }

    // --- Chain guard: only the 31337 rehearsal chain, before any side effect ---

    function test_rehearsalSafe_wrongChain_reverts() public {
        string memory cfg = string.concat(_dir("rehearsal-wrongChainSafe"), "cfg/");
        string memory f = string.concat(cfg, "1.json");
        if (vm.exists(f)) vm.removeFile(f);
        RehearsalSafeHarness r = new RehearsalSafeHarness(cfg);
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(RehearsalSafe.NotRehearsalChain.selector, 1));
        r.run(_owners3(), _vaultOwners3(), N);
        assertFalse(vm.exists(f));
    }
}
