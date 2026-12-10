// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {ERC20Mock} from "./mocks/ERC20Mock.sol";

/// @dev Slice of a16z/halmos-cheatcodes `SVM` (no extra dependency). Address = keccak256("svm cheat code").
interface ISvm {
    function createUint256(string memory name) external pure returns (uint256);
    function createCalldata(address target) external pure returns (bytes memory);
}

/// @notice Halmos runs the `check_*` functions and `forge test` runs their concrete `test_canary_*` twins over the
/// same `_prove*` bodies, so no valid input can leave a proof without passing through its `assert`s.
contract ReserveVaultHalmosTest is Test {
    ISvm internal constant svm = ISvm(address(uint160(uint256(keccak256("svm cheat code")))));
    address internal constant OWNER = address(0x0111);
    address internal constant MIGRATOR = address(0x0222);
    address internal constant BENEFICIARY = 0xC1AB0c708aA638aD492D99383217C033f0eeaB95;
    address internal constant OLD_TOKEN = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;

    ERC20Mock internal token;
    ReserveVault internal vault;

    /// No `svm` here: `forge test` has no code at the cheatcode address, so funding is done per entry point.
    function setUp() public {
        token = new ERC20Mock();
        vault = new ReserveVault(IERC20(address(token)), OWNER, BENEFICIARY, MIGRATOR);
    }

    function _fundSymbolic() internal {
        token.mint(address(vault), svm.createUint256("vaultBalance"));
    }

    function _fundConcrete(uint256 amount) internal {
        token.mint(address(vault), amount);
    }

    /// After a valid setBeneficiary(newBen), withdraw(amount, newBen) moves exactly `amount` from the vault to
    /// `newBen` and touches nobody else. Returns true only if every assert ran.
    function _proveWithdrawPaysExpected(uint256 amount, address newBen, address other) internal returns (bool reached) {
        vm.assume(
            newBen != address(0) && newBen != address(vault) && newBen != address(token) && newBen != vault.MIGRATOR()
                && newBen != OLD_TOKEN && newBen != vault.beneficiary()
        );
        vm.assume(other != address(vault) && other != newBen);
        uint256 vaultBefore = token.balanceOf(address(vault));
        vm.assume(amount != 0 && amount <= vaultBefore);

        vm.prank(OWNER);
        try vault.setBeneficiary(newBen) {} catch { assert(false); } // a valid input that reverts is a loud failure

        uint256 benBefore = token.balanceOf(newBen);
        uint256 otherBefore = token.balanceOf(other);
        vm.prank(OWNER);
        vault.withdraw(amount, newBen);

        assert(token.balanceOf(address(vault)) == vaultBefore - amount);
        assert(token.balanceOf(newBen) == benBefore + amount);
        assert(token.balanceOf(other) == otherBefore);
        return true;
    }

    function check_withdraw_paysExpectedBeneficiary(uint256 amount, address newBen, address other) public {
        _fundSymbolic();
        _proveWithdrawPaysExpected(amount, newBen, other);
    }

    function test_canary_withdraw_paysExpectedBeneficiary() public {
        _fundConcrete(1_000e18);
        address newBen = makeAddr("newBen");
        bool reached = _proveWithdrawPaysExpected(1e18, newBen, makeAddr("other"));
        assertTrue(reached);
        assertEq(token.balanceOf(newBen), 1e18);
        assertEq(token.balanceOf(address(vault)), 999e18);
    }

    /// A withdraw signed for the wrong beneficiary reverts with exactly BeneficiaryMismatch(expected, actual) and
    /// moves nothing. The reason is compared by bytes: a revert for another reason is not a proof.
    function _proveWithdrawWrongExpected(address expected, uint256 amount) internal returns (bool reached) {
        address actual = vault.beneficiary();
        vm.assume(expected != actual);
        uint256 vaultBefore = token.balanceOf(address(vault));
        uint256 expectedBefore = token.balanceOf(expected);

        vm.prank(OWNER);
        (bool ok, bytes memory ret) = address(vault).call(abi.encodeCall(vault.withdraw, (amount, expected)));

        assert(!ok);
        assert(keccak256(ret) == keccak256(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, expected, actual)));
        assert(token.balanceOf(address(vault)) == vaultBefore);
        assert(token.balanceOf(expected) == expectedBefore);
        return true;
    }

    function check_withdraw_wrongExpected_neverPays(address expected, uint256 amount) public {
        _fundSymbolic();
        _proveWithdrawWrongExpected(expected, amount);
    }

    function test_canary_withdraw_wrongExpected_neverPays() public {
        _fundConcrete(1_000e18);
        assertTrue(_proveWithdrawWrongExpected(makeAddr("wrong"), 1e18));
    }

    /// A lock signed for the wrong beneficiary reverts with exactly BeneficiaryMismatch(expected, actual) and
    /// leaves the vault unlocked.
    function _proveLockWrongExpected(address expected) internal returns (bool reached) {
        address actual = vault.beneficiary();
        vm.assume(expected != actual);

        vm.prank(OWNER);
        (bool ok, bytes memory ret) = address(vault).call(abi.encodeCall(vault.lockBeneficiary, (expected)));

        assert(!ok);
        assert(keccak256(ret) == keccak256(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, expected, actual)));
        assert(!vault.beneficiaryLocked());
        assert(vault.beneficiary() == actual);
        return true;
    }

    function check_lockBeneficiary_wrongExpected_neverLocks(address expected) public {
        _fundSymbolic();
        _proveLockWrongExpected(expected);
    }

    function test_canary_lockBeneficiary_wrongExpected_neverLocks() public {
        _fundConcrete(1_000e18);
        assertTrue(_proveLockWrongExpected(makeAddr("wrong")));
    }

    /// Single-call property: no one call (any selector, any args, any caller) can credit a third party
    /// (anyone other than the constructor-time beneficiary). Multi-call sequences are covered by the proofs above.
    function _proveSingleCall(address caller, address other, bytes memory data) internal returns (bool reached) {
        vm.assume(other != address(vault) && other != BENEFICIARY);
        uint256 otherBefore = token.balanceOf(other);

        vm.prank(caller);
        (bool ok,) = address(vault).call(data);
        ok; // success or revert are both fine; only the balance matters

        assert(token.balanceOf(other) == otherBefore);
        return true;
    }

    function check_singleCall_neverPaysNonBeneficiary(address caller, address other) public {
        _fundSymbolic();
        _proveSingleCall(caller, other, svm.createCalldata(address(vault)));
    }

    function test_canary_singleCall_neverPaysNonBeneficiary() public {
        _fundConcrete(1_000e18);
        bool reached = _proveSingleCall(OWNER, makeAddr("other"), abi.encodeCall(vault.withdraw, (1e18, BENEFICIARY)));
        assertTrue(reached);
        assertEq(token.balanceOf(BENEFICIARY), 1e18, "the call must really have paid");
    }

    /// After lockBeneficiary(), two arbitrary calls by arbitrary callers cannot unlock or re-point.
    function _proveLockMonotonic(address caller1, bytes memory data1, address caller2, bytes memory data2)
        internal
        returns (bool reached)
    {
        vm.prank(OWNER);
        try vault.lockBeneficiary(BENEFICIARY) {} catch { assert(false); }

        vm.prank(caller1);
        (bool ok1,) = address(vault).call(data1);
        vm.prank(caller2);
        (bool ok2,) = address(vault).call(data2);
        ok1;
        ok2;

        assert(vault.beneficiaryLocked());
        assert(vault.beneficiary() == BENEFICIARY);
        return true;
    }

    function check_lock_isMonotonic(address caller1, address caller2) public {
        _fundSymbolic();
        bytes memory data1 = svm.createCalldata(address(vault));
        bytes memory data2 = svm.createCalldata(address(vault));
        _proveLockMonotonic(caller1, data1, caller2, data2);
    }

    function test_canary_lock_isMonotonic() public {
        _fundConcrete(1_000e18);
        bytes memory repoint = abi.encodeCall(vault.setBeneficiary, (makeAddr("repoint")));
        bytes memory relock = abi.encodeCall(vault.lockBeneficiary, (BENEFICIARY));
        assertTrue(_proveLockMonotonic(OWNER, repoint, OWNER, relock));
    }

    /// Zero, the vault, the token, the Migrator and the old token are refused with exactly InvalidBeneficiary.
    function _proveSetBeneficiaryRefusesForbidden(uint8 which) internal returns (bool reached) {
        uint8 pick = which % 5;
        address candidate;
        if (pick == 0) candidate = address(0);
        else if (pick == 1) candidate = address(vault);
        else if (pick == 2) candidate = address(token);
        else if (pick == 3) candidate = vault.MIGRATOR();
        else candidate = OLD_TOKEN;
        address before = vault.beneficiary();

        vm.prank(OWNER);
        (bool ok, bytes memory ret) = address(vault).call(abi.encodeCall(vault.setBeneficiary, (candidate)));

        assert(!ok);
        assert(keccak256(ret) == keccak256(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, candidate)));
        assert(vault.beneficiary() == before);
        return true;
    }

    function check_setBeneficiary_refusesForbidden(uint8 which) public {
        _fundSymbolic();
        _proveSetBeneficiaryRefusesForbidden(which);
    }

    function test_canary_setBeneficiary_refusesForbidden() public {
        _fundConcrete(1_000e18);
        for (uint8 i = 0; i < 5; ++i) {
            assertTrue(_proveSetBeneficiaryRefusesForbidden(i));
        }
    }
}
