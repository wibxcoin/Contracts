// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

/// @notice Legacy WBX (solc 0.5.0, OZ 2.x ERC20Burnable). burnFrom returns NOTHING: declaring
/// `returns (bool)` would make every call revert while decoding the empty returndata.
interface IOldWBX {
    function burnFrom(address from, uint256 value) external;
}
