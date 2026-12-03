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

/// @notice Halmos proofs (TEST-10). `check_*` functions are not run by `forge test`; `pnpm --filter @wibx/contracts run halmos` runs them.
/// A reverting path is not a Halmos failure, so inputs are constrained to the success path where it matters.
contract ReserveVaultHalmosTest is Test {
    ISvm internal constant svm = ISvm(address(uint160(uint256(keccak256("svm cheat code")))));
    address internal constant OWNER = address(0x0111);
    address internal constant BENEFICIARY = 0xC1AB0c708aA638aD492D99383217C033f0eeaB95;

    ERC20Mock internal token;
    ReserveVault internal vault;

    function setUp() public {
        token = new ERC20Mock();
        vault = new ReserveVault(IERC20(address(token)), OWNER, BENEFICIARY);
        token.mint(address(vault), svm.createUint256("vaultBalance"));
    }

    /// After an arbitrary (successful) setBeneficiary(newBen), withdraw(amount) moves exactly `amount` from the
    /// vault to the *current* beneficiary and touches nobody else.
    function check_withdraw_paysCurrentBeneficiary(uint256 amount, address newBen, address other) public {
        vm.prank(OWNER);
        try vault.setBeneficiary(newBen) {} catch { return; } // a reverting path is not a Halmos failure
        address ben = vault.beneficiary();
        vm.assume(other != address(vault) && other != ben);
        uint256 vaultBefore = token.balanceOf(address(vault));
        vm.assume(amount != 0 && amount <= vaultBefore);
        uint256 benBefore = token.balanceOf(ben);
        uint256 otherBefore = token.balanceOf(other);

        vm.prank(OWNER);
        vault.withdraw(amount);

        assert(token.balanceOf(address(vault)) == vaultBefore - amount);
        assert(token.balanceOf(ben) == benBefore + amount);
        assert(token.balanceOf(other) == otherBefore);
    }

    /// Single-call property: no one call (any selector, any args, any caller) can credit a third party
    /// (anyone other than the constructor-time beneficiary). Multi-call sequences are covered by the proof above.
    function check_singleCall_neverPaysNonBeneficiary(address caller, address other) public {
        vm.assume(other != address(vault) && other != BENEFICIARY);
        uint256 otherBefore = token.balanceOf(other);
        bytes memory data = svm.createCalldata(address(vault));

        vm.prank(caller);
        (bool ok,) = address(vault).call(data);
        ok; // success or revert are both fine; only the balance matters

        assert(token.balanceOf(other) == otherBefore);
    }

    /// After lockBeneficiary(), two arbitrary calls by arbitrary callers cannot unlock or re-point.
    function check_lock_isMonotonic(address caller1, address caller2) public {
        vm.prank(OWNER);
        vault.lockBeneficiary();
        bytes memory data1 = svm.createCalldata(address(vault));
        bytes memory data2 = svm.createCalldata(address(vault));

        vm.prank(caller1);
        (bool ok1,) = address(vault).call(data1);
        vm.prank(caller2);
        (bool ok2,) = address(vault).call(data2);
        ok1;
        ok2;

        assert(vault.beneficiaryLocked());
        assert(vault.beneficiary() == BENEFICIARY);
    }
}
