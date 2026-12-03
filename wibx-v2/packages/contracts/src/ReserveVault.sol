// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @notice Immutable reserve vault: only the owner can withdraw, always to `beneficiary`.
/// @dev ETH forced in and tokens other than TOKEN are stuck by design: there is no receive,
/// fallback or rescue.
contract ReserveVault is Ownable2Step {
    using SafeERC20 for IERC20;

    // False positive: forge lint requires SCREAMING_SNAKE immutables, and TOKEN() is the ABI getter WBX reads.
    // slither-disable-next-line naming-convention
    IERC20 public immutable TOKEN;
    address public beneficiary;
    bool public beneficiaryLocked;

    event Withdrawn(address indexed to, uint256 amount);
    event BeneficiaryUpdated(address indexed previous, address indexed current);
    event BeneficiaryLocked(address indexed beneficiary);

    error ZeroToken();
    error ZeroAmount();
    error InvalidBeneficiary(address beneficiary);
    error BeneficiaryUnchanged();
    error BeneficiaryIsLocked();
    error AlreadyLocked();
    error RenounceOwnershipDisabled();

    constructor(IERC20 token_, address owner_, address beneficiary_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroToken();
        TOKEN = token_;
        _setBeneficiary(beneficiary_);
    }

    function withdraw(uint256 amount) external onlyOwner {
        if (amount == 0) revert ZeroAmount();
        TOKEN.safeTransfer(beneficiary, amount);
        emit Withdrawn(beneficiary, amount);
    }

    function setBeneficiary(address newBeneficiary) external onlyOwner {
        if (beneficiaryLocked) revert BeneficiaryIsLocked();
        _setBeneficiary(newBeneficiary);
    }

    function lockBeneficiary() external onlyOwner {
        if (beneficiaryLocked) revert AlreadyLocked();
        beneficiaryLocked = true;
        emit BeneficiaryLocked(beneficiary);
    }

    function renounceOwnership() public pure override {
        revert RenounceOwnershipDisabled();
    }

    function _setBeneficiary(address newBeneficiary) private {
        if (newBeneficiary == address(0) || newBeneficiary == address(this) || newBeneficiary == address(TOKEN)) {
            revert InvalidBeneficiary(newBeneficiary);
        }
        address previous = beneficiary;
        if (newBeneficiary == previous) revert BeneficiaryUnchanged();
        beneficiary = newBeneficiary;
        emit BeneficiaryUpdated(previous, newBeneficiary);
    }
}
