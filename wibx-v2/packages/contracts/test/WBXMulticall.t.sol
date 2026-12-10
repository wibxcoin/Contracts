// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm} from "forge-std/Test.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {WBX} from "../src/WBX.sol";
import {WBXVaultFixture} from "./Fixture.t.sol";

/// Named TEST-12 suite: coverage cannot force these cases because `dependencies/` is excluded from it.
contract WBXMulticallTest is WBXVaultFixture {
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    uint256 internal constant TREE_TOTAL = 1_000 ether;

    WBX internal wbx;
    address internal safe;
    address internal migrator;
    address internal alice;
    uint256 internal alicePk;
    address internal bob;
    address internal carol;
    address internal dave;

    function setUp() public {
        safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        migrator = makeAddr("migrator");
        (alice, alicePk) = makeAddrAndKey("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        dave = makeAddr("dave");
        address[] memory blocked = new address[](1);
        blocked[0] = HACKER;
        wbx = new WBX(safe, _vaultFor(address(this)), migrator, TREE_TOTAL, blocked);
        vm.startPrank(safe);
        wbx.transfer(alice, 100 ether);
        wbx.transfer(dave, 100 ether);
        vm.stopPrank();
    }

    /// Signs a permit with deadline = block.timestamp, same shape as WBXTest._signPermit.
    function _signPermit(uint256 pk, address owner, address spender, uint256 value)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 permitTypehash =
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
        bytes32 sh = keccak256(abi.encode(permitTypehash, owner, spender, value, wbx.nonces(owner), block.timestamp));
        (v, r, s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", wbx.DOMAIN_SEPARATOR(), sh)));
    }

    function _permitCall(address spender, uint256 value) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, spender, value);
        return abi.encodeCall(wbx.permit, (alice, spender, value, block.timestamp, v, r, s));
    }

    function _one(bytes memory call) internal pure returns (bytes[] memory c) {
        c = new bytes[](1);
        c[0] = call;
    }

    function test_multicall_holderBatch_transferTransferFromPermit() public {
        vm.prank(dave);
        wbx.approve(alice, 5 ether);
        bytes[] memory c = new bytes[](3);
        c[0] = abi.encodeCall(wbx.transfer, (bob, 3 ether));
        c[1] = abi.encodeCall(wbx.transferFrom, (dave, carol, 5 ether));
        c[2] = _permitCall(carol, 7 ether);
        vm.prank(alice);
        wbx.multicall(c);
        assertEq(wbx.balanceOf(bob), 3 ether);
        assertEq(wbx.balanceOf(carol), 5 ether);
        assertEq(wbx.allowance(dave, alice), 0);
        assertEq(wbx.allowance(alice, carol), 7 ether);
        assertEq(wbx.nonces(alice), 1);
    }

    function test_multicall_blockedCaller_reverts() public {
        bytes[] memory c = _one(abi.encodeCall(wbx.transfer, (bob, 0)));
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, HACKER));
        vm.prank(HACKER);
        wbx.multicall(c);
    }

    function test_multicall_blockedRecipient_revertsWholeBatch() public {
        bytes[] memory c = new bytes[](2);
        c[0] = abi.encodeCall(wbx.transfer, (bob, 1));
        c[1] = abi.encodeCall(wbx.transfer, (HACKER, 1));
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, HACKER));
        vm.prank(alice);
        wbx.multicall(c);
        assertEq(wbx.balanceOf(bob), 0);
    }

    function test_multicall_transferFrom_spendsCallerAllowance() public {
        vm.prank(alice);
        wbx.approve(carol, 10);
        vm.prank(carol);
        wbx.multicall(_one(abi.encodeCall(wbx.transferFrom, (alice, bob, 4))));
        assertEq(wbx.balanceOf(bob), 4);
        assertEq(wbx.allowance(alice, carol), 6);
        assertEq(wbx.allowance(alice, address(wbx)), 0);
    }

    function test_multicall_permitThenTransferFrom_works() public {
        bytes[] memory c = new bytes[](2);
        c[0] = _permitCall(carol, 9 ether);
        c[1] = abi.encodeCall(wbx.transferFrom, (alice, bob, 9 ether));
        vm.prank(carol);
        wbx.multicall(c);
        assertEq(wbx.balanceOf(bob), 9 ether);
        assertEq(wbx.allowance(alice, carol), 0);
    }

    /// The signer recovered from the replayed permit is unpredictable, so only the selector is pinned.
    function test_multicall_permitFrontRun_revertsBatch() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, carol, 9 ether);
        bytes[] memory c = new bytes[](2);
        c[0] = abi.encodeCall(wbx.permit, (alice, carol, 9 ether, block.timestamp, v, r, s));
        c[1] = abi.encodeCall(wbx.transferFrom, (alice, bob, 9 ether));
        vm.prank(makeAddr("frontRunner"));
        wbx.permit(alice, carol, 9 ether, block.timestamp, v, r, s);
        vm.expectPartialRevert(ERC20Permit.ERC2612InvalidSigner.selector);
        vm.prank(carol);
        wbx.multicall(c);
        assertEq(wbx.balanceOf(bob), 0);
    }

    // --- blocked owner: only a zero allowance gets through a batch ---

    /// alice grants carol `allowance_` (100 ether balance already set up), then the Safe blocks her.
    function _blockedAliceWithAllowance(uint256 allowance_) internal {
        vm.prank(alice);
        wbx.approve(carol, allowance_);
        vm.prank(safe);
        wbx.blockAccount(alice);
    }

    function _assertAliceUntouched(uint256 allowance_) internal view {
        assertEq(wbx.balanceOf(alice), 100 ether);
        assertEq(wbx.balanceOf(bob), 0);
        assertEq(wbx.allowance(alice, carol), allowance_);
        assertEq(wbx.nonces(alice), 0);
    }

    function test_multicall_blockedOwner_approveZero_works() public {
        _blockedAliceWithAllowance(5);
        vm.prank(alice);
        wbx.multicall(_one(abi.encodeCall(wbx.approve, (carol, 0))));
        assertEq(wbx.allowance(alice, carol), 0);
    }

    function test_multicall_blockedOwner_positiveApprove_revertsBatch() public {
        _blockedAliceWithAllowance(5);
        bytes[] memory c = new bytes[](2);
        c[0] = abi.encodeCall(wbx.approve, (carol, 0));
        c[1] = abi.encodeCall(wbx.approve, (carol, 1));
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(alice);
        wbx.multicall(c);
        _assertAliceUntouched(5);
    }

    function test_multicall_blockedOwner_transfer_revertsBatch() public {
        _blockedAliceWithAllowance(5);
        bytes[] memory c = new bytes[](2);
        c[0] = abi.encodeCall(wbx.approve, (carol, 0));
        c[1] = abi.encodeCall(wbx.transfer, (bob, 1));
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(alice);
        wbx.multicall(c);
        _assertAliceUntouched(5);
    }

    function test_multicall_blockedOwner_transferFrom_revertsBatch() public {
        _blockedAliceWithAllowance(5);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(carol);
        wbx.multicall(_one(abi.encodeCall(wbx.transferFrom, (alice, bob, 5))));
        _assertAliceUntouched(5);
    }

    function test_multicall_blockedOwner_transferFromPartial_revertsBatch() public {
        _blockedAliceWithAllowance(5);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(carol);
        wbx.multicall(_one(abi.encodeCall(wbx.transferFrom, (alice, bob, 2))));
        _assertAliceUntouched(5);
    }

    function test_multicall_blockedOwner_transferFromMax_revertsBatch() public {
        _blockedAliceWithAllowance(type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(carol);
        wbx.multicall(_one(abi.encodeCall(wbx.transferFrom, (alice, bob, 1))));
        _assertAliceUntouched(type(uint256).max);
    }

    function test_multicall_blockedOwner_positivePermit_revertsBatch() public {
        _blockedAliceWithAllowance(5);
        bytes[] memory c = _one(_permitCall(carol, 7));
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(makeAddr("relayer"));
        wbx.multicall(c);
        _assertAliceUntouched(5);
    }

    function test_multicall_mintByNonMigrator_reverts() public {
        address stranger = makeAddr("stranger");
        vm.expectRevert(abi.encodeWithSelector(WBX.NotMigrator.selector, safe));
        vm.prank(safe);
        wbx.multicall(_one(abi.encodeCall(wbx.mint, (safe, 1))));
        vm.expectRevert(abi.encodeWithSelector(WBX.NotMigrator.selector, stranger));
        vm.prank(stranger);
        wbx.multicall(_one(abi.encodeCall(wbx.mint, (stranger, 1))));
        vm.prank(migrator);
        wbx.multicall(_one(abi.encodeCall(wbx.mint, (bob, 1))));
        assertEq(wbx.balanceOf(bob), 1);
    }

    function test_multicall_withValue_reverts() public {
        vm.deal(address(this), 1);
        bytes[] memory c = _one(abi.encodeCall(wbx.transfer, (bob, 0)));
        (bool ok, bytes memory ret) = address(wbx).call{value: 1}(abi.encodeCall(wbx.multicall, (c)));
        assertFalse(ok);
        assertEq(ret.length, 0);
    }

    function test_multicall_emptyBatch_noop() public {
        vm.recordLogs();
        bytes[] memory results = wbx.multicall(new bytes[](0));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(results.length, 0);
        assertEq(logs.length, 0);
    }
}
