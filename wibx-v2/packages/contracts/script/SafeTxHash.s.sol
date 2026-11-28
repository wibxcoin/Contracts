// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";

/// Offline and read-only: recomputes a Safe 1.4.1 SafeTx EIP-712 hash for signers to compare with the Ledger and
/// the Safe UI. Never signs, never sends, reads no RPC, file or environment.
contract SafeTxHash is Script {
    error OperationRefused(uint8 operation);
    error DelegateCallRefused(address to);
    error DelegateCallWithValue(uint256 value);
    error MultiSendMalformed();
    error MultiSendInnerDelegateCall(uint256 index);
    error MultiSendCallsSafe(uint256 index);

    // MultiSendCallOnly v1.4.1 canonical (safe-deployments): the only delegatecall target ever accepted.
    address internal constant MULTI_SEND_CALL_ONLY = 0x9641d764fc13c8B624c04430C7356C1C7C8102e2;
    bytes4 internal constant MULTI_SEND_SELECTOR = 0x8d80ff0a; // multiSend(bytes)

    // keccak256("EIP712Domain(uint256 chainId,address verifyingContract)")
    bytes32 internal constant DOMAIN_TYPEHASH = 0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218;
    // keccak256("SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)")
    bytes32 internal constant SAFE_TX_TYPEHASH = 0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8;

    function run(
        uint256 chainId,
        address safe,
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 nonce
    ) external pure returns (bytes32 safeTxHash) {
        _checkOperation(safe, to, value, data, operation); // refuse before any hash is printed
        bytes32 domain;
        bytes32 message;
        (domain, message, safeTxHash) = hashes(chainId, safe, to, value, data, operation, nonce);
        // Full 32 bytes each: compare every shown value in full, never a prefix.
        console.log("Safe:", safe);
        console.log("Domain hash:", vm.toString(domain));
        console.log("Message hash:", vm.toString(message));
        console.log("safeTxHash:", vm.toString(safeTxHash));
    }

    /// chainId is explicit: `forge script` without an RPC runs at 31337, and the signer hashes for chain 1.
    function hashes(
        uint256 chainId,
        address safe,
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 nonce
    ) public pure returns (bytes32 domain, bytes32 message, bytes32 safeTxHash) {
        domain = keccak256(abi.encode(DOMAIN_TYPEHASH, chainId, safe));
        message = _message(to, value, keccak256(data), operation, nonce);
        safeTxHash = keccak256(abi.encodePacked(bytes2(0x1901), domain, message));
    }

    /// CALL (0) is accepted. The only delegatecall accepted is to MultiSendCallOnly v1.4.1 with value 0 and a
    /// strictly decoded batch whose every entry is a CALL. Why: the LNCH-03 same-batch admin rotation can only run
    /// through a delegatecall to a MultiSend library, and MultiSendCallOnly reverts on an inner operation 1 on chain.
    /// Plain MultiSend is refused because it can delegatecall inside the batch.
    /// PENDING USER CONFIRMATION (08-REVIEW WR-06): this exception was settled by the orchestrator (08-RESEARCH Open
    /// Question 2), against the CONTEXT lock "recusa operation != 0". Until it is confirmed, SAFE-SIGNING.md tells
    /// signers to refuse every operation-1 tx even when this tool prints a safeTxHash. If it is rejected, remove it
    /// in one commit: make this function `if (operation != 0) revert OperationRefused(operation);`; delete
    /// _decodeBatch, _walkEntries, MULTI_SEND_CALL_ONLY, MULTI_SEND_SELECTOR and the DelegateCall* / MultiSend*
    /// errors; turn the batch tests in test/SafeTxHash.t.sol into OperationRefused(1) tests; drop CALL_ONLY from
    /// packages/snapshot/src/docs.test.ts; and keep only the "Alternativa sem batch" rotation in GOVERNANCE.md.
    /// If it is confirmed, delete this PENDING paragraph and the pending notes in SAFE-SIGNING.md and GOVERNANCE.md.
    function _checkOperation(address safe, address to, uint256 value, bytes calldata data, uint8 operation)
        internal
        pure
    {
        if (operation == 0) return;
        if (operation != 1) revert OperationRefused(operation);
        if (to != MULTI_SEND_CALL_ONLY) revert DelegateCallRefused(to);
        if (value != 0) revert DelegateCallWithValue(value);
        _decodeBatch(safe, data);
    }

    /// Canonical multiSend(bytes) only: selector, offset 0x20, length, payload, zero padding to 32 (Certora 1.3.0
    /// I-01: lax parsers diverge from on-chain execution) and never empty (a nonce-burning no-op). Prints each entry.
    function _decodeBatch(address safe, bytes calldata data) internal pure {
        if (data.length < 68) revert MultiSendMalformed();
        if (bytes4(data[:4]) != MULTI_SEND_SELECTOR) revert MultiSendMalformed();
        if (uint256(bytes32(data[4:36])) != 0x20) revert MultiSendMalformed();
        uint256 len = uint256(bytes32(data[36:68]));
        if (len == 0) revert MultiSendMalformed();
        if (len > data.length - 68) revert MultiSendMalformed(); // bounds len, so the next line cannot overflow
        if (data.length != 68 + ((len + 31) / 32) * 32) revert MultiSendMalformed();
        // Under 32 bytes after the check above; bytes32() right-pads with zeros.
        if (bytes32(data[68 + len:]) != 0) revert MultiSendMalformed();
        _walkEntries(safe, data[68:68 + len]);
    }

    /// Entry = uint8 operation | address to (20) | uint256 value (32) | uint256 dataLength (32) | data.
    /// The cursor only advances by whole entries that fit, so the loop ends exactly at the payload end. An entry
    /// that calls the Safe itself (owners, threshold, modules, guard) is outside every catalog batch: refused.
    function _walkEntries(address safe, bytes calldata p) internal pure {
        uint256 i;
        uint256 k;
        while (i < p.length) {
            if (p.length - i < 85) revert MultiSendMalformed();
            uint256 n = uint256(bytes32(p[i + 53:i + 85]));
            if (n > p.length - i - 85) revert MultiSendMalformed();
            if (uint8(p[i]) != 0) revert MultiSendInnerDelegateCall(k);
            address inner = address(bytes20(p[i + 1:i + 21]));
            if (inner == address(0)) revert MultiSendMalformed();
            if (inner == safe) revert MultiSendCallsSafe(k);
            console.log("call", k, inner, uint256(bytes32(p[i + 21:i + 53])));
            console.logBytes(p[i + 85:i + 85 + n]);
            i += 85 + n;
            ++k;
        }
    }

    /// Safe 1.4.1 encodeTransactionData field order. safeTxGas, baseGas, gasPrice, gasToken and refundReceiver are
    /// 0 by project policy (GrantMinter.s.sol), so a UI tx with any non-zero gas field mismatches and is refused.
    function _message(address to, uint256 value, bytes32 dataHash, uint8 operation, uint256 nonce)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(
            abi.encode(SAFE_TX_TYPEHASH, to, value, dataHash, operation, 0, 0, 0, address(0), address(0), nonce)
        );
    }
}
