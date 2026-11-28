// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script} from "forge-std/Script.sol";
import {ISafe} from "./Deploy.s.sol";

/// Rehearsal only: a Safe's execTransaction signed by two owners whose keys are public anvil dev keys passed as CLI
/// arguments; never pass a real key. Shared by GrantMinter (treasury Safe) and VaultRehearsal (vault Safe).
abstract contract SafeExec is Script {
    error NotRehearsalChain(uint256 chainId);
    error ExecFailed(bytes reason);

    uint256 internal constant REHEARSAL_CHAIN_ID = 31337;

    /// Sent through the caller's open broadcast. safeTxGas 0 and gasPrice 0: the Safe reverts when the inner call
    /// fails, so `ok` is the whole outcome.
    function _exec(address safe, address to, bytes memory data, uint256 keyA, uint256 keyB) internal {
        bytes memory sigs = _signatures(safe, to, data, keyA, keyB);
        (bool ok, bytes memory ret) = safe.call(
            abi.encodeCall(ISafe.execTransaction, (to, 0, data, 0, 0, 0, 0, address(0), payable(address(0)), sigs))
        );
        if (!ok) revert ExecFailed(ret);
    }

    /// Two 65-byte {r}{s}{v} signatures over the Safe tx hash, sorted by ascending signer address.
    function _signatures(address safe, address to, bytes memory data, uint256 keyA, uint256 keyB)
        internal
        view
        returns (bytes memory)
    {
        uint256 nonce = ISafe(safe).nonce();
        // A high-level call: a failing hash lookup reverts here instead of being signed as a hash.
        bytes32 h = ISafe(safe).getTransactionHash(to, 0, data, 0, 0, 0, 0, address(0), address(0), nonce);
        bytes memory a = _sign(keyA, h);
        bytes memory b = _sign(keyB, h);
        return vm.addr(keyA) < vm.addr(keyB) ? bytes.concat(a, b) : bytes.concat(b, a);
    }

    function _sign(uint256 key, bytes32 h) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, h); // v 27/28: the Safe's plain ECDSA branch
        return abi.encodePacked(r, s, v);
    }
}
