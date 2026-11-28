// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {SafeExec} from "./SafeExec.s.sol";
import {WBX} from "../src/WBX.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

/// Rehearsal only: grants MINTER_ROLE to the Migrator through the Safe's execTransaction, signed by two owners.
/// The keys are public anvil dev keys passed as CLI arguments; never pass a real key.
///
/// Mainnet equivalent (Phase 8 runbook, LNCH-01/02): a Safe{Wallet} UI transaction to the WBX address calling
/// `grantRole(MINTER_ROLE, migrator)` with value 0 and operation 0 (CALL, never DELEGATECALL), safeTxGas 0,
/// baseGas 0, gasPrice 0, gasToken 0x0, refundReceiver 0x0. Each signer recomputes the safeTxHash
/// (`getTransactionHash` with the Safe's current nonce) before signing.
contract GrantMinter is SafeExec {
    // Storage, so GrantMinterHarness (test/) can repoint it.
    string internal deploymentsDir = "./deployments/";

    function run(uint256 ownerKeyA, uint256 ownerKeyB) external {
        if (block.chainid != REHEARSAL_CHAIN_ID) revert NotRehearsalChain(block.chainid); // before any read or key use
        address sender = msg.sender; // the CLI sender; read before broadcasting
        string memory j = vm.readFile(string.concat(deploymentsDir, vm.toString(block.chainid), ".json"));
        address safe = vm.parseJsonAddress(j, ".safe");
        WBX wbx = WBX(vm.parseJsonAddress(j, ".wbx"));
        address migrator = vm.parseJsonAddress(j, ".migrator");
        bytes memory data = abi.encodeCall(IAccessControl.grantRole, (wbx.MINTER_ROLE(), migrator));
        vm.startBroadcast(sender);
        _exec(safe, address(wbx), data, ownerKeyA, ownerKeyB);
        vm.stopBroadcast();
    }
}
