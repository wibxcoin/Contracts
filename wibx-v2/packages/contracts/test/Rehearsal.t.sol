// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ISafe, BENEFICIARY} from "../script/Deploy.s.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {RehearsalSafe} from "../script/RehearsalSafe.s.sol";
import {GrantMinter} from "../script/GrantMinter.s.sol";
import {SafeExec} from "../script/SafeExec.s.sol";
import {DeployTestBase, DeployHarness} from "./Deploy.t.sol";

/// RehearsalSafe with its config dir repointed under ./cache/deploy-test/.
contract RehearsalSafeHarness is RehearsalSafe {
    constructor(string memory cfg) {
        configDir = cfg;
    }
}

/// GrantMinter reading the deployments JSON a DeployHarness wrote under ./cache/deploy-test/.
contract GrantMinterHarness is GrantMinter {
    constructor(string memory deployments) {
        deploymentsDir = deployments;
    }
}

/// A Safe whose getTransactionHash reverts: GrantMinter must surface the revert, never sign its bytes as a hash.
contract HashRevertingSafe {
    error HashFailed();

    function nonce() external pure returns (uint256) {
        return 0;
    }

    function getTransactionHash(address, uint256, bytes calldata, uint8, uint256, uint256, uint256, address, address, uint256)
        external
        pure
        returns (bytes32)
    {
        revert HashFailed();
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
    /// RehearsalSafe → Deploy (unchanged pre/postflight) → GrantMinter, all on one real Safe.
    function test_offlineRehearsal_safeDeployGrant() public {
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
        assertEq(vm.parseJsonKeys(j, "$").length, 7);
        assertEq(vm.parseJsonAddress(j, ".vaultSafe"), vaultSafe);
        assertEq(vm.parseJsonAddress(j, ".beneficiary"), BENEFICIARY);
        assertEq(ReserveVault(vault).owner(), vaultSafe);
        assertEq(vm.parseJsonAddressArray(j, ".owners"), _owners3());
        assertEq(vm.parseJsonAddress(j, ".safe"), safe);
        assertEq(vm.parseJsonString(j, ".snapshotBlock"), "26438039");
        assertEq(vm.parseJsonUint(j, ".threshold"), 2);
        new GrantMinterHarness(string.concat(d, "out/")).run(ownerKey[0], ownerKey[1]);
        assertTrue(wbx.hasRole(wbx.MINTER_ROLE(), address(migrator)));
        assertEq(ISafe(safe).nonce(), 1);
    }

    /// The tracer passes (owner1, owner2); this passes them swapped, so both sides of the sort run.
    function test_grantMinter_reverseKeyOrder_grants() public {
        (address safe, WBX wbx, Migrator migrator, string memory out) = _deployed("rehearsal-reverseKeys");
        new GrantMinterHarness(out).run(ownerKey[1], ownerKey[0]);
        assertTrue(wbx.hasRole(wbx.MINTER_ROLE(), address(migrator)));
        assertEq(ISafe(safe).nonce(), 1);
    }

    function test_grantMinter_strangerKey_reverts() public {
        (address safe, WBX wbx, Migrator migrator, string memory out) = _deployed("rehearsal-strangerKey");
        (, uint256 strangerKey) = makeAddrAndKey("stranger");
        GrantMinterHarness g = new GrantMinterHarness(out);
        vm.expectRevert(
            abi.encodeWithSelector(SafeExec.ExecFailed.selector, abi.encodeWithSignature("Error(string)", "GS026"))
        );
        g.run(ownerKey[0], strangerKey);
        assertFalse(wbx.hasRole(wbx.MINTER_ROLE(), address(migrator)));
        assertEq(ISafe(safe).nonce(), 0);
    }

    function test_grantMinter_hashFailure_bubbles() public {
        (,,, string memory out) = _deployed("rehearsal-hashFailure");
        string memory f = string.concat(out, "31337.json");
        vm.writeJson(string.concat('"', vm.toString(address(new HashRevertingSafe())), '"'), f, ".safe");
        GrantMinterHarness g = new GrantMinterHarness(out);
        vm.expectRevert(HashRevertingSafe.HashFailed.selector);
        g.run(ownerKey[0], ownerKey[1]);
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

    /// A chain-1 copy of the deployments JSON, so without the guard the grant would go through.
    function test_grantMinter_wrongChain_reverts() public {
        (, WBX wbx, Migrator migrator, string memory out) = _deployed("rehearsal-wrongChainGrant");
        vm.copyFile(string.concat(out, "31337.json"), string.concat(out, "1.json"));
        GrantMinterHarness g = new GrantMinterHarness(out);
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(SafeExec.NotRehearsalChain.selector, 1));
        g.run(ownerKey[0], ownerKey[1]);
        assertFalse(wbx.hasRole(wbx.MINTER_ROLE(), address(migrator)));
    }

    /// 2-of-3 Safe from the DeployTestBase helpers, deployed through the Deploy harness (not RehearsalSafe).
    function _deployed(string memory label)
        internal
        returns (address safe, WBX wbx, Migrator migrator, string memory out)
    {
        safe = _newSafe(_owners3(), 2);
        (wbx, migrator,) = _setupRun(label, safe, _owners3(), 2).run();
        out = string.concat(_dir(label), "out/");
    }
}
