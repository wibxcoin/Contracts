// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {BENEFICIARY} from "../script/Deploy.s.sol";
import {SafeExec} from "../script/SafeExec.s.sol";
import {VaultRehearsal} from "../script/VaultRehearsal.s.sol";
import {DeployTestBase} from "./Deploy.t.sol";

/// VaultRehearsal reading the deployments JSON a DeployHarness wrote under ./cache/deploy-test/.
contract VaultRehearsalHarness is VaultRehearsal {
    constructor(string memory deployments) {
        deploymentsDir = deployments;
    }
}

/// A Safe whose getTransactionHash reverts: SafeExec must surface the revert, never sign its bytes as a hash.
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

/// The vault rehearsal offline, on etched Safes: the vault Safe (2-of-3, its own owners) drives the vault.
contract VaultRehearsalTest is DeployTestBase {
    address internal constant NEW_BENEFICIARY = 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955;
    address internal constant NEW_OWNER = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720;

    function _deployed(string memory label)
        internal
        returns (WBX wbx, ReserveVault vault, address vaultSafe, string memory out)
    {
        (wbx,, vault) = _setupRun(label, _newSafe(_owners3(), 2), _owners3(), 2).run();
        vaultSafe = cfgVaultSafe;
        out = string.concat(_dir(label), "out/");
    }

    function test_run_drivesTheVaultThroughItsSafe() public {
        (WBX wbx, ReserveVault vault, address vaultSafe, string memory out) = _deployed("vaultRehearsal");
        new VaultRehearsalHarness(out).run(vaultOwnerKey[0], vaultOwnerKey[1]);
        assertEq(wbx.balanceOf(BENEFICIARY), 1000e18); // the withdraw went to the original beneficiary
        assertEq(wbx.balanceOf(address(vault)), RESERVE - 1000e18);
        assertEq(vault.beneficiary(), NEW_BENEFICIARY);
        assertTrue(vault.beneficiaryLocked());
        assertEq(vault.owner(), NEW_OWNER);
        assertEq(vault.pendingOwner(), address(0));
        assertEq(wbx.totalSupply(), TREASURY + RESERVE); // a withdraw moves no supply
        assertEq(ISafeNonce(vaultSafe).nonce(), 4); // withdraw, set, lock, transferOwnership; the proofs are not sent
    }

    /// The tracer passes (owner1, owner2); swapped keys run the other side of the signature sort.
    function test_run_reverseKeyOrder() public {
        (, ReserveVault vault,, string memory out) = _deployed("vaultRehearsalReverse");
        new VaultRehearsalHarness(out).run(vaultOwnerKey[1], vaultOwnerKey[0]);
        assertEq(vault.owner(), NEW_OWNER);
    }

    function test_run_strangerKey_reverts() public {
        (, ReserveVault vault, address vaultSafe, string memory out) = _deployed("vaultRehearsalStranger");
        (, uint256 strangerKey) = makeAddrAndKey("stranger");
        VaultRehearsalHarness h = new VaultRehearsalHarness(out);
        vm.expectRevert(
            abi.encodeWithSelector(SafeExec.ExecFailed.selector, abi.encodeWithSignature("Error(string)", "GS026"))
        );
        h.run(vaultOwnerKey[0], strangerKey);
        assertEq(vault.owner(), vaultSafe); // the failed run sent nothing: the vault Safe still owns the vault
    }

    function test_run_hashFailure_bubbles() public {
        (,,, string memory out) = _deployed("vaultRehearsalHashFailure");
        string memory f = string.concat(out, "31337.json");
        vm.writeJson(string.concat('"', vm.toString(address(new HashRevertingSafe())), '"'), f, ".vaultSafe");
        VaultRehearsalHarness h = new VaultRehearsalHarness(out);
        vm.expectRevert(HashRevertingSafe.HashFailed.selector);
        h.run(vaultOwnerKey[0], vaultOwnerKey[1]);
    }

    function test_run_wrongChain_reverts() public {
        (,,, string memory out) = _deployed("vaultRehearsalWrongChain");
        vm.copyFile(string.concat(out, "31337.json"), string.concat(out, "1.json"));
        VaultRehearsalHarness h = new VaultRehearsalHarness(out);
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(SafeExec.NotRehearsalChain.selector, 1));
        h.run(vaultOwnerKey[0], vaultOwnerKey[1]);
    }
}

interface ISafeNonce {
    function nonce() external view returns (uint256);
}
