// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {BENEFICIARY, ISafe} from "../script/Deploy.s.sol";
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
        out = string.concat(_dirOf(label), "out/");
    }

    /// Two-owner signature over a Safe tx at `nonce`, sorted by ascending signer; signing does not execute.
    function _vaultSigs(address safe, address to, bytes memory data, uint256 safeTxGas, uint256 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 h = ISafe(safe).getTransactionHash(to, 0, data, 0, safeTxGas, 0, 0, address(0), address(0), nonce);
        bytes memory a = _sig(vaultOwnerKey[0], h);
        bytes memory b = _sig(vaultOwnerKey[1], h);
        return vm.addr(vaultOwnerKey[0]) < vm.addr(vaultOwnerKey[1]) ? bytes.concat(a, b) : bytes.concat(b, a);
    }

    /// Runs the signed Safe tx and returns the Safe's bool, without requiring success.
    function _execVault(address safe, address to, bytes memory data, uint256 safeTxGas, bytes memory sigs)
        internal
        returns (bool)
    {
        return ISafe(safe).execTransaction(to, 0, data, 0, safeTxGas, 0, 0, address(0), payable(address(0)), sigs);
    }

    /// With safeTxGas and gasPrice at 0 the Safe hides the inner reason behind GS013 and reverts the whole tx, so the nonce is kept.
    function test_safe_withdrawStaleExpected_execReverts_nonceKept() public {
        (WBX wbx, ReserveVault vault, address vaultSafe,) = _deployed("safeStale");
        address other = makeAddr("other");
        bytes memory data = abi.encodeCall(ReserveVault.withdraw, (1e18, BENEFICIARY));
        uint256 n = ISafe(vaultSafe).nonce();
        bytes memory sigs = _vaultSigs(vaultSafe, address(vault), data, 0, n);
        uint256 vaultBal = wbx.balanceOf(address(vault));
        uint256 benBal = wbx.balanceOf(BENEFICIARY);

        vm.prank(vaultSafe);
        vault.setBeneficiary(other);

        vm.expectRevert(abi.encodeWithSignature("Error(string)", "GS013"));
        _execVault(vaultSafe, address(vault), data, 0, sigs);

        assertEq(ISafe(vaultSafe).nonce(), n);
        assertEq(wbx.balanceOf(address(vault)), vaultBal);
        assertEq(wbx.balanceOf(BENEFICIARY), benBal);
        assertEq(wbx.balanceOf(other), 0);
    }

    /// A signed withdraw for the expected beneficiary pays exactly that beneficiary and consumes one nonce.
    function test_safe_signedWithdraw_paysExpected() public {
        (WBX wbx, ReserveVault vault, address vaultSafe,) = _deployed("safePays");
        bytes memory data = abi.encodeCall(ReserveVault.withdraw, (1e18, BENEFICIARY));
        uint256 n = ISafe(vaultSafe).nonce();
        uint256 benBal = wbx.balanceOf(BENEFICIARY);
        assertTrue(_execVault(vaultSafe, address(vault), data, 0, _vaultSigs(vaultSafe, address(vault), data, 0, n)));
        assertEq(wbx.balanceOf(BENEFICIARY), benBal + 1e18);
        assertEq(ISafe(vaultSafe).nonce(), n + 1);
    }

    /// Swapping and restoring the beneficiary by vm.prank(vaultSafe) models a state change that does not consume the signed nonce.
    function test_safe_oldSignatureValidAgain_whenBeneficiaryReturns() public {
        (WBX wbx, ReserveVault vault, address vaultSafe,) = _deployed("safeReturns");
        address other = makeAddr("other");
        bytes memory data = abi.encodeCall(ReserveVault.withdraw, (1e18, BENEFICIARY));
        uint256 n = ISafe(vaultSafe).nonce();
        bytes memory sigs = _vaultSigs(vaultSafe, address(vault), data, 0, n);
        uint256 benBal = wbx.balanceOf(BENEFICIARY);

        vm.prank(vaultSafe);
        vault.setBeneficiary(other);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "GS013"));
        _execVault(vaultSafe, address(vault), data, 0, sigs);

        vm.prank(vaultSafe);
        vault.setBeneficiary(BENEFICIARY);
        assertTrue(_execVault(vaultSafe, address(vault), data, 0, sigs));
        assertEq(wbx.balanceOf(BENEFICIARY), benBal + 1e18);
        assertEq(wbx.balanceOf(other), 0);
        assertEq(ISafe(vaultSafe).nonce(), n + 1);
    }

    /// A change made through the Safe itself consumes the signed nonce, so the old signature dies with GS026.
    function test_safe_beneficiaryChangedBySafe_oldSignatureDead() public {
        (WBX wbx, ReserveVault vault, address vaultSafe,) = _deployed("safeDead");
        address other = makeAddr("other");
        bytes memory data = abi.encodeCall(ReserveVault.withdraw, (1e18, BENEFICIARY));
        uint256 n = ISafe(vaultSafe).nonce();
        bytes memory sigs = _vaultSigs(vaultSafe, address(vault), data, 0, n);

        _execAsSafe(
            vaultSafe,
            address(vault),
            abi.encodeCall(ReserveVault.setBeneficiary, (other)),
            vaultOwnerKey[0],
            vaultOwnerKey[1]
        );
        assertEq(ISafe(vaultSafe).nonce(), n + 1);

        vm.expectRevert(abi.encodeWithSignature("Error(string)", "GS026"));
        _execVault(vaultSafe, address(vault), data, 0, sigs);
        assertEq(wbx.balanceOf(other), 0);
    }

    /// A signed lock for a stale expected beneficiary reverts (GS013) and leaves the vault unlocked and the nonce unspent.
    function test_safe_lockStaleExpected_execReverts() public {
        (, ReserveVault vault, address vaultSafe,) = _deployed("safeLock");
        address other = makeAddr("other");
        bytes memory data = abi.encodeCall(ReserveVault.lockBeneficiary, (BENEFICIARY));
        uint256 n = ISafe(vaultSafe).nonce();
        bytes memory sigs = _vaultSigs(vaultSafe, address(vault), data, 0, n);

        vm.prank(vaultSafe);
        vault.setBeneficiary(other);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "GS013"));
        _execVault(vaultSafe, address(vault), data, 0, sigs);

        assertFalse(vault.beneficiaryLocked());
        assertEq(ISafe(vaultSafe).nonce(), n);
    }

    /// Limit of the property: with safeTxGas != 0 the Safe returns false and still burns the nonce, so tooling must keep safeTxGas at 0.
    function test_safe_nonzeroSafeTxGas_burnsNonce() public {
        (WBX wbx, ReserveVault vault, address vaultSafe,) = _deployed("safeGas");
        address other = makeAddr("other");
        bytes memory data = abi.encodeCall(ReserveVault.withdraw, (1e18, BENEFICIARY));
        uint256 n = ISafe(vaultSafe).nonce();
        bytes memory sigs = _vaultSigs(vaultSafe, address(vault), data, 100_000, n);
        uint256 vaultBal = wbx.balanceOf(address(vault));
        uint256 benBal = wbx.balanceOf(BENEFICIARY);

        vm.prank(vaultSafe);
        vault.setBeneficiary(other);

        assertFalse(_execVault(vaultSafe, address(vault), data, 100_000, sigs));
        assertEq(ISafe(vaultSafe).nonce(), n + 1);
        assertEq(wbx.balanceOf(address(vault)), vaultBal);
        assertEq(wbx.balanceOf(BENEFICIARY), benBal);
        assertEq(wbx.balanceOf(other), 0);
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
