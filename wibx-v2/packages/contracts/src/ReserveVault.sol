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
    /// @notice The Migrator this vault is bound to; it can never be the beneficiary.
    // slither-disable-next-line naming-convention
    address public immutable MIGRATOR;
    /// @dev The old token (same literal as `Migrator.OLD`): the Migrator does not exist yet when the vault is built.
    address private constant OLD_TOKEN = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;
    address public beneficiary;
    bool public beneficiaryLocked;

    event Withdrawn(address indexed to, uint256 amount);
    event BeneficiaryUpdated(address indexed previous, address indexed current);
    event BeneficiaryLocked(address indexed beneficiary);

    error ZeroToken();
    error ZeroMigrator();
    error ZeroAmount();
    error InvalidBeneficiary(address beneficiary);
    error BeneficiaryUnchanged();
    error BeneficiaryIsLocked();
    error AlreadyLocked();
    error BeneficiaryMismatch(address expected, address actual);
    error RenounceOwnershipDisabled();

    constructor(IERC20 token_, address owner_, address beneficiary_, address migrator_) Ownable(owner_) {
        if (address(token_) == address(0)) revert ZeroToken();
        if (migrator_ == address(0)) revert ZeroMigrator();
        TOKEN = token_;
        MIGRATOR = migrator_;
        _setBeneficiary(beneficiary_);
    }

    /// @notice Pays `amount` to the stored beneficiary, and only if it is `expectedBeneficiary`: the signed call
    /// stays bound to the destination the signer reviewed, even if the beneficiary changes before it executes.
    function withdraw(uint256 amount, address expectedBeneficiary) external onlyOwner {
        _requireBeneficiary(expectedBeneficiary);
        if (amount == 0) revert ZeroAmount();
        TOKEN.safeTransfer(beneficiary, amount);
        emit Withdrawn(beneficiary, amount);
    }

    function setBeneficiary(address newBeneficiary) external onlyOwner {
        if (beneficiaryLocked) revert BeneficiaryIsLocked();
        _setBeneficiary(newBeneficiary);
    }

    /// @notice Locks the beneficiary, and only if it is `expectedBeneficiary` (the one the signer reviewed).
    function lockBeneficiary(address expectedBeneficiary) external onlyOwner {
        _requireBeneficiary(expectedBeneficiary);
        if (beneficiaryLocked) revert AlreadyLocked();
        beneficiaryLocked = true;
        emit BeneficiaryLocked(beneficiary);
    }

    function renounceOwnership() public pure override {
        revert RenounceOwnershipDisabled();
    }

    function _requireBeneficiary(address expected) private view {
        address actual = beneficiary;
        if (expected != actual) revert BeneficiaryMismatch(expected, actual);
    }

    function _setBeneficiary(address newBeneficiary) private {
        if (
            newBeneficiary == address(0) || newBeneficiary == address(this) || newBeneficiary == address(TOKEN)
                || newBeneficiary == MIGRATOR || newBeneficiary == OLD_TOKEN
        ) {
            revert InvalidBeneficiary(newBeneficiary);
        }
        address previous = beneficiary;
        if (newBeneficiary == previous) revert BeneficiaryUnchanged();
        beneficiary = newBeneficiary;
        emit BeneficiaryUpdated(previous, newBeneficiary);
    }
}
