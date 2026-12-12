// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {IOldWBX} from "./interfaces/IOldWBX.sol";
import {WBX as WBXToken} from "./WBX.sol";

/// @notice One-way 1:1 swap of legacy WBX for WBX v2. No admin, no deadline, no sweep. Claims open at deploy:
/// only this contract mints WBX (the token stores its address as MIGRATOR). The Safe's brake is
/// blockAccount(migrator), reversible with unblockAccount.
contract Migrator {
    using MerkleProof for bytes32[];

    IOldWBX public constant OLD = IOldWBX(0xbB97e381F1d1e94ffa2A5844F6875e6146981009);
    // slither-disable-next-line naming-convention
    WBXToken public immutable WBX;
    // slither-disable-next-line naming-convention
    bytes32 public immutable MERKLE_ROOT;

    mapping(address account => uint256) public claimed;

    event Migrated(address indexed account, uint256 amount, uint256 totalClaimed);

    error InvalidProof();
    error ZeroAmount();
    error ExceedsCap(uint256 cap, uint256 claimed, uint256 amount);
    error ZeroRoot();
    error InvalidToken();
    error WrongMigrator(address expected, address actual);

    constructor(WBXToken token, bytes32 root) {
        if (address(token).code.length == 0) revert InvalidToken(); // also covers address(0)
        if (root == bytes32(0)) revert ZeroRoot();
        address m = token.MIGRATOR();
        if (m != address(this)) revert WrongMigrator(address(this), m); // mirrors WBX's ReserveWrongToken
        WBX = token;
        MERKLE_ROOT = root;
    }

    /// @notice Burns `amount` legacy WBX from the caller (needs `OLD.approve(this, amount)`) and mints the same
    /// amount to the caller. Leaf = (msg.sender, cap); claims accumulate up to cap.
    function claim(uint256 cap, uint256 amount, bytes32[] calldata proof) external {
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender, cap))));
        if (!proof.verifyCalldata(MERKLE_ROOT, leaf)) revert InvalidProof();
        if (amount == 0) revert ZeroAmount();
        uint256 before = claimed[msg.sender];
        if (amount > cap - before) revert ExceedsCap(cap, before, amount); // before <= cap always: no underflow, no overflow
        uint256 total = before + amount;
        claimed[msg.sender] = total;
        emit Migrated(msg.sender, amount, total); // an effect: reverted with the tx if a call below fails
        OLD.burnFrom(msg.sender, amount); // reverts with empty data on low allowance or balance
        WBX.mint(msg.sender, amount); // reverts: AccountBlocked, ERC20ExceededCap
    }
}
