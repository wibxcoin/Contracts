// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {SafeExec} from "./SafeExec.s.sol";
import {ISafe} from "./Deploy.s.sol";

/// Rehearsal only: drives the deployed ReserveVault through its vault Safe (2-of-3, public anvil dev keys as CLI
/// arguments; never pass a real key). In order: withdraw to the beneficiary of deployments/<chainId>.json (never read
/// from the vault), setBeneficiary, lockBeneficiary with the new one, a setBeneficiary after the lock that must fail,
/// a withdraw signed with the old expected beneficiary that must fail, then the two-step ownership change (propose by
/// the Safe, accept by the new owner). rehearse.sh asserts the resulting state; this script holds no assertion of its
/// own beyond the negative proofs.
contract VaultRehearsal is SafeExec {
    uint256 internal constant WITHDRAW = 1_000e18;
    // Public anvil dev accounts #7 (new beneficiary), #8 (rejected after the lock) and #9 (new owner).
    address internal constant NEW_BENEFICIARY = 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955;
    address internal constant LATE_BENEFICIARY = 0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f;
    address internal constant NEW_OWNER = 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720;

    // Storage, so VaultRehearsalHarness (test/) can repoint it.
    string internal deploymentsDir = "./deployments/";

    function run(uint256 keyA, uint256 keyB) external {
        if (block.chainid != REHEARSAL_CHAIN_ID) revert NotRehearsalChain(block.chainid); // before any read or key use
        address sender = msg.sender; // the CLI sender; read before broadcasting
        string memory j = vm.readFile(string.concat(deploymentsDir, vm.toString(block.chainid), ".json"));
        address safe = vm.parseJsonAddress(j, ".vaultSafe");
        ReserveVault vault = ReserveVault(vm.parseJsonAddress(j, ".reserveVault"));
        address original = vm.parseJsonAddress(j, ".beneficiary"); // the approved beneficiary, not the vault's getter

        vm.startBroadcast(sender);
        _exec(safe, address(vault), abi.encodeCall(ReserveVault.withdraw, (WITHDRAW, original)), keyA, keyB);
        _exec(safe, address(vault), abi.encodeCall(ReserveVault.setBeneficiary, (NEW_BENEFICIARY)), keyA, keyB);
        _exec(safe, address(vault), abi.encodeCall(ReserveVault.lockBeneficiary, (NEW_BENEFICIARY)), keyA, keyB);
        vm.stopBroadcast();

        // Not broadcast: both calls only run in the script's own EVM and must revert. The Safe hides the inner reason
        // behind GS013 (safeTxGas 0), so the vault's own refusal is proved by a direct call from the Safe.
        bytes memory late = abi.encodeCall(ReserveVault.setBeneficiary, (LATE_BENEFICIARY));
        bytes memory sigs = _signatures(safe, address(vault), late, keyA, keyB);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "GS013"));
        ISafe(safe).execTransaction(address(vault), 0, late, 0, 0, 0, 0, address(0), payable(address(0)), sigs);
        vm.prank(safe);
        vm.expectRevert(ReserveVault.BeneficiaryIsLocked.selector);
        vault.setBeneficiary(LATE_BENEFICIARY);

        // Same for a withdraw still signed for the old beneficiary: the Safe reports GS013, the vault the mismatch.
        bytes memory stale = abi.encodeCall(ReserveVault.withdraw, (1, original));
        sigs = _signatures(safe, address(vault), stale, keyA, keyB);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "GS013"));
        ISafe(safe).execTransaction(address(vault), 0, stale, 0, 0, 0, 0, address(0), payable(address(0)), sigs);
        vm.prank(safe);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, original, NEW_BENEFICIARY));
        vault.withdraw(1, original);

        vm.startBroadcast(sender);
        _exec(safe, address(vault), abi.encodeCall(Ownable2Step.transferOwnership, (NEW_OWNER)), keyA, keyB);
        vm.stopBroadcast();
        vm.broadcast(NEW_OWNER); // an unlocked anvil dev account: the new owner accepts by itself
        vault.acceptOwnership();
    }
}
