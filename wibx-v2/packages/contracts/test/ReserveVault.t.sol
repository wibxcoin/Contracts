// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {ERC20Mock} from "./mocks/ERC20Mock.sol";

contract ReserveVaultTest is Test {
    address internal constant BENEFICIARY = 0xC1AB0c708aA638aD492D99383217C033f0eeaB95;
    uint256 internal constant RESERVE = 1_200_000_000 ether;
    address internal constant OLD = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;
    address internal owner = makeAddr("owner");
    address internal other = makeAddr("other");
    address internal migrator;
    ERC20Mock internal token;
    ReserveVault internal vault;

    event Withdrawn(address indexed to, uint256 amount);
    event BeneficiaryUpdated(address indexed previous, address indexed current);
    event BeneficiaryLocked(address indexed beneficiary);

    function setUp() public {
        migrator = makeAddr("migrator");
        token = new ERC20Mock();
        vault = new ReserveVault(IERC20(address(token)), owner, BENEFICIARY, migrator);
        token.mint(address(vault), RESERVE);
    }

    function test_constructor_emitsAndSets() public {
        uint64 nonce = vm.getNonce(address(this));
        address predicted = vm.computeCreateAddress(address(this), nonce);
        vm.expectEmit(true, true, false, false, predicted);
        emit BeneficiaryUpdated(address(0), BENEFICIARY);
        ReserveVault v = new ReserveVault(IERC20(address(token)), owner, BENEFICIARY, migrator);
        assertEq(address(v), predicted);
        assertEq(address(v.TOKEN()), address(token));
        assertEq(v.MIGRATOR(), migrator);
        assertEq(v.owner(), owner);
        assertEq(v.beneficiary(), BENEFICIARY);
        assertFalse(v.beneficiaryLocked());
    }

    function test_withdraw_paysBeneficiary() public {
        vm.expectEmit(address(vault));
        emit Withdrawn(BENEFICIARY, 5 ether);
        vm.prank(owner);
        vault.withdraw(5 ether, BENEFICIARY);
        assertEq(token.balanceOf(BENEFICIARY), 5 ether);
        assertEq(token.balanceOf(address(vault)), RESERVE - 5 ether);
    }

    function testFuzz_withdraw_onlyOwner(address caller) public {
        vm.assume(caller != owner);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        vault.withdraw(1, BENEFICIARY);
    }

    function test_constructor_revertsZeroToken() public {
        vm.expectRevert(ReserveVault.ZeroToken.selector);
        new ReserveVault(IERC20(address(0)), owner, BENEFICIARY, migrator);
    }

    function test_constructor_revertsZeroMigrator() public {
        vm.expectRevert(ReserveVault.ZeroMigrator.selector);
        new ReserveVault(IERC20(address(token)), owner, BENEFICIARY, address(0));
    }

    function test_constructor_revertsMigratorBeneficiary() public {
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, migrator));
        new ReserveVault(IERC20(address(token)), owner, migrator, migrator);
    }

    function test_constructor_revertsZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new ReserveVault(IERC20(address(token)), address(0), BENEFICIARY, migrator);
    }

    function test_constructor_revertsZeroBeneficiary() public {
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, address(0)));
        new ReserveVault(IERC20(address(token)), owner, address(0), migrator);
    }

    function test_constructor_revertsTokenBeneficiary() public {
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, address(token)));
        new ReserveVault(IERC20(address(token)), owner, address(token), migrator);
    }

    function test_constructor_revertsSelfBeneficiary() public {
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, predicted));
        new ReserveVault(IERC20(address(token)), owner, predicted, migrator);
    }

    function test_withdraw_revertsZero() public {
        vm.prank(owner);
        vm.expectRevert(ReserveVault.ZeroAmount.selector);
        vault.withdraw(0, BENEFICIARY);
    }

    function test_withdraw_revertsInsufficientBalance() public {
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, address(vault), RESERVE, RESERVE + 1)
        );
        vault.withdraw(RESERVE + 1, BENEFICIARY);
    }

    function test_withdraw_fullBalance_thenOneWeiReverts() public {
        vm.startPrank(owner);
        vault.withdraw(RESERVE, BENEFICIARY);
        assertEq(token.balanceOf(address(vault)), 0);
        assertEq(token.balanceOf(BENEFICIARY), RESERVE);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, address(vault), 0, 1));
        vault.withdraw(1, BENEFICIARY);
        vm.stopPrank();
    }

    function testFuzz_withdraw_anyAmount(uint256 amount) public {
        amount = bound(amount, 1, RESERVE);
        vm.expectEmit(address(vault));
        emit Withdrawn(BENEFICIARY, amount);
        vm.prank(owner);
        vault.withdraw(amount, BENEFICIARY);
        assertEq(token.balanceOf(BENEFICIARY), amount);
        assertEq(token.balanceOf(address(vault)), RESERVE - amount);
    }

    function test_setBeneficiary_updates() public {
        vm.expectEmit(address(vault));
        emit BeneficiaryUpdated(BENEFICIARY, other);
        vm.prank(owner);
        vault.setBeneficiary(other);
        assertEq(vault.beneficiary(), other);
        vm.expectEmit(address(vault));
        emit Withdrawn(other, 1 ether);
        vm.prank(owner);
        vault.withdraw(1 ether, other);
        assertEq(token.balanceOf(other), 1 ether);
    }

    function test_setBeneficiary_rejectsInvalid() public {
        address[3] memory bad = [address(0), address(vault), address(token)];
        for (uint256 i = 0; i < bad.length; ++i) {
            vm.prank(owner);
            vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, bad[i]));
            vault.setBeneficiary(bad[i]);
        }
    }

    function test_setBeneficiary_rejectsOldToken() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, OLD));
        vault.setBeneficiary(OLD);
        assertEq(vault.beneficiary(), BENEFICIARY);
    }

    function test_setBeneficiary_rejectsMigrator() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, migrator));
        vault.setBeneficiary(migrator);
        assertEq(vault.beneficiary(), BENEFICIARY);
    }

    function test_constructor_revertsOldTokenBeneficiary() public {
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, OLD));
        new ReserveVault(IERC20(address(token)), owner, OLD, migrator);
    }

    function test_migratorGetter_lowLevel_returnsConstructorArg() public view {
        (bool ok, bytes memory ret) = address(vault).staticcall(abi.encodeWithSignature("MIGRATOR()"));
        assertTrue(ok, "MIGRATOR getter");
        assertEq(abi.decode(ret, (address)), migrator);
    }

    function test_setBeneficiary_revertsUnchanged() public {
        vm.prank(owner);
        vm.expectRevert(ReserveVault.BeneficiaryUnchanged.selector);
        vault.setBeneficiary(BENEFICIARY);
    }

    function testFuzz_setBeneficiary_onlyOwner(address caller) public {
        vm.assume(caller != owner);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        vault.setBeneficiary(other);
    }

    function test_lock_blocksSetBeneficiaryAndSecondLock() public {
        vm.expectEmit(address(vault));
        emit BeneficiaryLocked(BENEFICIARY);
        vm.startPrank(owner);
        vault.lockBeneficiary(BENEFICIARY);
        assertTrue(vault.beneficiaryLocked());
        vm.expectRevert(ReserveVault.BeneficiaryIsLocked.selector);
        vault.setBeneficiary(other);
        vm.expectRevert(ReserveVault.BeneficiaryIsLocked.selector);
        vault.setBeneficiary(address(0)); // locked is checked before validation
        vm.expectRevert(ReserveVault.AlreadyLocked.selector);
        vault.lockBeneficiary(BENEFICIARY);
        vault.withdraw(1 ether, BENEFICIARY); // lock never freezes withdrawals
        vm.stopPrank();
        assertEq(token.balanceOf(BENEFICIARY), 1 ether);
    }

    function testFuzz_lock_onlyOwner(address caller) public {
        vm.assume(caller != owner);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        vault.lockBeneficiary(BENEFICIARY);
        assertFalse(vault.beneficiaryLocked());
    }

    function test_ownership_twoStep() public {
        vm.prank(owner);
        vault.transferOwnership(other);
        assertEq(vault.owner(), owner);
        assertEq(vault.pendingOwner(), other);
        vm.prank(other);
        vault.acceptOwnership();
        assertEq(vault.owner(), other);
        assertEq(vault.pendingOwner(), address(0));
    }

    function test_ownership_cancel() public {
        vm.startPrank(owner);
        vault.transferOwnership(other);
        vault.transferOwnership(address(0));
        vm.stopPrank();
        vm.prank(other);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, other));
        vault.acceptOwnership();
    }

    function test_ownership_pendingOwnerCannotActUntilAccept() public {
        vm.prank(owner);
        vault.transferOwnership(other);
        bytes memory unauthorized = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, other);
        vm.startPrank(other);
        vm.expectRevert(unauthorized);
        vault.withdraw(1, BENEFICIARY);
        vm.expectRevert(unauthorized);
        vault.setBeneficiary(makeAddr("x"));
        vm.expectRevert(unauthorized);
        vault.lockBeneficiary(BENEFICIARY);
        vm.stopPrank();
        vm.prank(owner);
        vault.withdraw(1 ether, BENEFICIARY);
        assertEq(token.balanceOf(BENEFICIARY), 1 ether);
        vm.prank(other);
        vault.acceptOwnership();
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        vault.withdraw(1, BENEFICIARY);
        vm.prank(other);
        vault.withdraw(1, BENEFICIARY);
        assertEq(token.balanceOf(BENEFICIARY), 1 ether + 1);
    }

    function test_renounceOwnership_alwaysReverts() public {
        vm.prank(owner);
        vm.expectRevert(ReserveVault.RenounceOwnershipDisabled.selector);
        vault.renounceOwnership();
        vm.expectRevert(ReserveVault.RenounceOwnershipDisabled.selector);
        vault.renounceOwnership();
        assertEq(vault.owner(), owner);
    }

    // --- Calls pinned to the beneficiary the signer reviewed (low level: independent of the vault ABI) ---

    function test_withdraw_expectedBeneficiary_pays() public {
        vm.prank(owner);
        (bool ok,) = address(vault).call(abi.encodeWithSignature("withdraw(uint256,address)", 5 ether, BENEFICIARY));
        assertTrue(ok);
        assertEq(token.balanceOf(BENEFICIARY), 5 ether);
        assertEq(token.balanceOf(address(vault)), RESERVE - 5 ether);
    }

    function test_withdraw_oldSignature_reverts() public {
        vm.prank(owner);
        (bool ok,) = address(vault).call(abi.encodeWithSignature("withdraw(uint256)", 5 ether));
        assertFalse(ok);
        assertEq(token.balanceOf(address(vault)), RESERVE);
        assertEq(token.balanceOf(BENEFICIARY), 0);
    }

    function test_lockBeneficiary_oldSignature_reverts() public {
        vm.prank(owner);
        (bool ok,) = address(vault).call(abi.encodeWithSignature("lockBeneficiary()"));
        assertFalse(ok);
        assertFalse(vault.beneficiaryLocked());
    }

    function test_withdraw_wrongExpected_revertsMismatch() public {
        address wrong = makeAddr("wrong");
        vm.prank(owner);
        (bool ok, bytes memory ret) =
            address(vault).call(abi.encodeWithSignature("withdraw(uint256,address)", 5 ether, wrong));
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSignature("BeneficiaryMismatch(address,address)", wrong, BENEFICIARY));
        assertEq(token.balanceOf(address(vault)), RESERVE);
        assertEq(token.balanceOf(BENEFICIARY), 0);
        assertEq(token.balanceOf(wrong), 0);
    }

    function test_lockBeneficiary_wrongExpected_revertsMismatch() public {
        address wrong = makeAddr("wrong");
        vm.prank(owner);
        (bool ok, bytes memory ret) = address(vault).call(abi.encodeWithSignature("lockBeneficiary(address)", wrong));
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSignature("BeneficiaryMismatch(address,address)", wrong, BENEFICIARY));
        assertFalse(vault.beneficiaryLocked());
    }

    // --- The expected beneficiary: checked right after onlyOwner, before every other check and effect ---

    function test_withdraw_wrongExpected_reverts_stateIntact() public {
        address wrong = makeAddr("wrong");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, wrong, BENEFICIARY));
        vault.withdraw(5 ether, wrong);
        assertEq(token.balanceOf(address(vault)), RESERVE);
        assertEq(token.balanceOf(BENEFICIARY), 0);
        assertEq(token.balanceOf(wrong), 0);
    }

    function test_withdraw_zeroAndWrongExpected_revertsMismatch() public {
        address wrong = makeAddr("wrong");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, wrong, BENEFICIARY));
        vault.withdraw(0, wrong);
    }

    function test_lock_wrongExpected_reverts_notLocked() public {
        address wrong = makeAddr("wrong");
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, wrong, BENEFICIARY));
        vault.lockBeneficiary(wrong);
        assertFalse(vault.beneficiaryLocked());
    }

    function test_lock_afterLockWrongExpected_revertsMismatch() public {
        address wrong = makeAddr("wrong");
        vm.startPrank(owner);
        vault.lockBeneficiary(BENEFICIARY);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, wrong, BENEFICIARY));
        vault.lockBeneficiary(wrong);
        vm.stopPrank();
    }

    function test_withdraw_afterBeneficiaryChange_oldExpectedReverts() public {
        address newBen = makeAddr("newBen");
        vm.startPrank(owner);
        vault.setBeneficiary(newBen);
        vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, BENEFICIARY, newBen));
        vault.withdraw(1, BENEFICIARY);
        vault.withdraw(1, newBen);
        vm.stopPrank();
        assertEq(token.balanceOf(newBen), 1);
        assertEq(token.balanceOf(BENEFICIARY), 0);
    }

    function test_withdraw_beneficiaryRestored_oldExpectedPaysAgain() public {
        address newBen = makeAddr("newBen");
        vm.startPrank(owner);
        vault.setBeneficiary(newBen);
        vault.setBeneficiary(BENEFICIARY);
        vault.withdraw(1, BENEFICIARY);
        vm.stopPrank();
        assertEq(token.balanceOf(BENEFICIARY), 1);
        assertEq(token.balanceOf(newBen), 0);
    }

    function testFuzz_withdraw_onlyExpectedPays(address expected, uint256 amount) public {
        amount = bound(amount, 1, RESERVE);
        vm.prank(owner);
        if (expected != BENEFICIARY) {
            vm.expectRevert(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, expected, BENEFICIARY));
            vault.withdraw(amount, expected);
            assertEq(token.balanceOf(address(vault)), RESERVE);
            assertEq(token.balanceOf(BENEFICIARY), 0);
        } else {
            vault.withdraw(amount, expected);
            assertEq(token.balanceOf(BENEFICIARY), amount);
            assertEq(token.balanceOf(address(vault)), RESERVE - amount);
        }
    }

    function testFuzz_withdraw_nonOwnerWrongExpected_unauthorized(address caller, address expected) public {
        vm.assume(caller != owner);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        vault.withdraw(1, expected);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        vault.lockBeneficiary(expected);
    }

    function test_noReceiveOrFallback() public {
        (bool ok,) = address(vault).call{value: 1}("");
        assertFalse(ok);
        (ok,) = address(vault).call("");
        assertFalse(ok);
        (ok,) = address(vault).call(hex"deadbeef");
        assertFalse(ok);
        assertEq(address(vault).balance, 0);
    }
}
