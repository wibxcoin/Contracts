// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {DeployTestBase} from "./Deploy.t.sol";
import {ISafe} from "../script/Deploy.s.sol";
import {SafeTxHash} from "../script/SafeTxHash.s.sol";
import {WBX} from "../src/WBX.sol";

/// GOV-07 rehearsal on a mainnet fork with real Safe 1.4.1 runtimes: the admin rotation is ONE operation-0 Safe tx
/// from the new Safe to WBX.multicall, accept first (the self-delegatecall keeps the new Safe as the sender).
contract AdminRotationForkTest is DeployTestBase {
    uint256 internal constant RECENT = 26440430; // same block as Migrator.fork.t.sol / rehearse.sh
    string internal constant DEFAULT_RPC = "https://mainnet.gateway.tenderly.co";

    address internal oldSafe;
    address internal newSafe;
    WBX internal wbx;

    function setUp() public override {
        // MAINNET_RPC_URL, else ARCHIVE_RPC_URL, else the public gateway; an empty variable counts as unset.
        string memory url = vm.envOr("MAINNET_RPC_URL", string(""));
        if (bytes(url).length == 0) url = vm.envOr("ARCHIVE_RPC_URL", string(""));
        vm.createSelectFork(bytes(url).length == 0 ? DEFAULT_RPC : url, RECENT);
        super.setUp(); // after the fork: the etched Safe 1.4.1 runtimes match mainnet's
        oldSafe = _newSafe(_owners3(), 2);
        newSafe = _newSafe(_vaultOwners3(), 2); // disjoint signer set
        wbx = _newWbx(oldSafe, TREE_TOTAL, new address[](0));
        _execAsSafe(
            oldSafe, address(wbx), abi.encodeCall(wbx.beginDefaultAdminTransfer, (newSafe)), ownerKey[0], ownerKey[1]
        );
    }

    function test_fork_rotation_oneOperationZeroMulticall() public {
        (, uint48 schedule) = wbx.pendingDefaultAdmin();
        vm.warp(uint256(schedule) + 1); // accept needs schedule < block.timestamp
        bytes memory data = _rotation();
        uint256 n = ISafe(newSafe).nonce();
        // The signing tool decodes this exact op-0 tx into 5 lines and hashes what the Safe executes.
        SafeTxHash tool = new SafeTxHash();
        // Step 1, the direct call from the old Safe (setUp): the tool names the new admin.
        string[] memory begin =
            tool.printedLines(address(wbx), 0, abi.encodeCall(wbx.beginDefaultAdminTransfer, (newSafe)), 0);
        assertEq(begin.length, 2);
        assertEq(begin[0], string.concat("call to ", vm.toString(address(wbx)), " value 0"));
        assertEq(begin[1], string.concat("beginDefaultAdminTransfer(", vm.toString(newSafe), ")"));
        assertEq(tool.printedLines(address(wbx), 0, data, 0), _rotationLines());
        assertEq(
            tool.run(1, newSafe, address(wbx), 0, data, 0, n),
            ISafe(newSafe).getTransactionHash(address(wbx), 0, data, 0, 0, 0, 0, address(0), address(0), n)
        );
        _execAsSafe(newSafe, address(wbx), data, vaultOwnerKey[0], vaultOwnerKey[1]);
        assertEq(wbx.defaultAdmin(), newSafe);
        (address pending, uint48 pendingAt) = wbx.pendingDefaultAdmin();
        assertEq(pending, address(0));
        assertEq(pendingAt, 0);
        _assertRoles(newSafe, true);
        _assertRoles(oldSafe, false);
        assertEq(ISafe(newSafe).nonce(), n + 1);
    }

    /// Before the 2-day delay the accept reverts, so the whole batch does: nothing moves, not even the nonce.
    function test_fork_rotation_beforeDelay_revertsAtomically() public {
        bytes memory data = _rotation();
        uint256 n = ISafe(newSafe).nonce();
        bytes32 h = ISafe(newSafe).getTransactionHash(address(wbx), 0, data, 0, 0, 0, 0, address(0), address(0), n);
        bytes memory a = _sig(vaultOwnerKey[0], h);
        bytes memory b = _sig(vaultOwnerKey[1], h);
        bytes memory sigs = vaultOwner[0] < vaultOwner[1] ? bytes.concat(a, b) : bytes.concat(b, a);
        vm.expectRevert(bytes("GS013"));
        ISafe(newSafe).execTransaction(address(wbx), 0, data, 0, 0, 0, 0, address(0), payable(address(0)), sigs);
        assertEq(ISafe(newSafe).nonce(), n);
        assertEq(wbx.defaultAdmin(), oldSafe);
        _assertRoles(oldSafe, true);
        _assertRoles(newSafe, false);
    }

    function _rotation() internal view returns (bytes memory) {
        bytes32 bl = wbx.BLOCKLISTER_ROLE();
        bytes32 de = wbx.DESTROYER_ROLE();
        bytes[] memory c = new bytes[](5);
        c[0] = abi.encodeCall(wbx.acceptDefaultAdminTransfer, ());
        c[1] = abi.encodeCall(wbx.grantRole, (bl, newSafe));
        c[2] = abi.encodeCall(wbx.grantRole, (de, newSafe));
        c[3] = abi.encodeCall(wbx.revokeRole, (bl, oldSafe));
        c[4] = abi.encodeCall(wbx.revokeRole, (de, oldSafe));
        return abi.encodeCall(wbx.multicall, (c));
    }

    /// What the signer of the new Safe reads for _rotation(), with the real Safe addresses.
    function _rotationLines() internal view returns (string[] memory want) {
        string memory ns = vm.toString(newSafe);
        string memory os = vm.toString(oldSafe);
        want = new string[](6);
        want[0] = string.concat("multicall to ", vm.toString(address(wbx)), " value 0");
        want[1] = "call 0 acceptDefaultAdminTransfer()";
        want[2] = string.concat("call 1 grantRole(BLOCKLISTER_ROLE, ", ns, ")");
        want[3] = string.concat("call 2 grantRole(DESTROYER_ROLE, ", ns, ")");
        want[4] = string.concat("call 3 revokeRole(BLOCKLISTER_ROLE, ", os, ")");
        want[5] = string.concat("call 4 revokeRole(DESTROYER_ROLE, ", os, ")");
    }

    function _assertRoles(address safe, bool held) internal view {
        assertEq(wbx.hasRole(wbx.DEFAULT_ADMIN_ROLE(), safe), held);
        assertEq(wbx.hasRole(wbx.BLOCKLISTER_ROLE(), safe), held);
        assertEq(wbx.hasRole(wbx.DESTROYER_ROLE(), safe), held);
    }
}
