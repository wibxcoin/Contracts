// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console} from "forge-std/Script.sol";

/// Offline and read-only: recomputes a Safe 1.4.1 SafeTx EIP-712 hash for signers to compare with the Ledger and
/// the Safe UI. Never signs, never sends, reads no RPC, file or environment. Operation 0 only: every delegatecall is
/// refused (WR-06 closed in v1.7). Every tx is described in full before any hash: `to`, `value` and the decoded call
/// (a WBX.multicall: one line per inner call). Only the closed catalog of SAFE-SIGNING/GOVERNANCE decodes; anything
/// else (a forbidden or unknown function, no selector, a call to the Safe itself) reverts, so no hash is printed.
/// Names come from the selector, whatever the `to`: the signer compares the printed `to` in full with
/// `deployments/1.json` (`.wbx`, or `.reserveVault` for the vault catalog). The vault's withdraw and lockBeneficiary
/// print the expected beneficiary in full: compare it with the approved address table. destroyBlackFunds hashes
/// only through the 8-argument run, whose last argument is `deployments/1.json` `.reserveVault`:
/// destroyBlackFunds(vault) is refused (GOVERNANCE "Cofre de reserva"), and without the vault the tool cannot tell,
/// so it refuses every one.
contract SafeTxHash is Script {
    error OperationRefused(uint8 operation);
    error CallToSafeRefused(address safe);
    error ValueRefused(uint256 value);
    error CallMalformed();
    error CallForbidden(uint256 index, bytes4 selector);
    error CallUnknownSelector(uint256 index, bytes4 selector);
    error MulticallNested(uint256 index);
    error RoleRefused(uint256 index, bytes32 role);
    error ReserveVaultRequired(uint256 index);

    bytes4 internal constant MULTICALL = 0xac9650d8; // multicall(bytes[])

    // keccak256("EIP712Domain(uint256 chainId,address verifyingContract)")
    bytes32 internal constant DOMAIN_TYPEHASH = 0x47e79534a245952e8b16893a336b85a3d9ea9fa8c573f3d803afb92a79469218;
    // keccak256("SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)")
    bytes32 internal constant SAFE_TX_TYPEHASH = 0xbb8310d486368db6bd6f849402fdd73ad53d316b5a4b2644ad6efe0f941286d8;

    /// Every catalog call but destroyBlackFunds (ReserveVaultRequired): that one needs the 8-argument run.
    function run(
        uint256 chainId,
        address safe,
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 nonce
    ) external pure returns (bytes32) {
        return run(chainId, safe, to, value, data, operation, nonce, address(0));
    }

    /// `reserveVault` = `deployments/1.json` `.reserveVault`, copied in full: destroyBlackFunds(reserveVault) is
    /// CallForbidden, direct or batched.
    function run(
        uint256 chainId,
        address safe,
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 nonce,
        address reserveVault
    ) public pure returns (bytes32 safeTxHash) {
        if (to == safe) revert CallToSafeRefused(safe); // owners, threshold, modules, guard: never in the catalog
        // refuse before any hash is printed
        string[] memory lines = printedLines(to, value, data, operation, reserveVault);
        bytes32 domain;
        bytes32 message;
        (domain, message, safeTxHash) = hashes(chainId, safe, to, value, data, operation, nonce);
        console.log("Safe:", safe);
        for (uint256 i; i < lines.length; ++i) {
            console.log(lines[i]);
        }
        // Full 32 bytes each: compare every shown value in full, never a prefix.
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

    /// What `run` prints before the hashes: `to` and `value`, then the decoded call (a direct call) or one
    /// `call <i> <function>(<args>)` line per inner call (a WBX.multicall). `value` is 0 in the whole catalog and
    /// every listed function is non-payable (WBX.multicall too): a non-zero value is a tx to another contract or one
    /// that reverts, so it is refused.
    function printedLines(address to, uint256 value, bytes calldata data, uint8 operation)
        external
        pure
        returns (string[] memory)
    {
        return printedLines(to, value, data, operation, address(0));
    }

    function printedLines(address to, uint256 value, bytes calldata data, uint8 operation, address reserveVault)
        public
        pure
        returns (string[] memory lines)
    {
        if (value != 0) revert ValueRefused(value);
        string[] memory inner = innerCalls(data, operation, reserveVault);
        lines = new string[](inner.length + 1);
        lines[0] = string.concat(
            _isMulticall(data) ? "multicall to " : "call to ", vm.toString(to), " value ", vm.toString(value)
        );
        for (uint256 i; i < inner.length; ++i) {
            lines[i + 1] = inner[i];
        }
    }

    /// Refuses every operation but 0. A direct call yields `<function>(<args>)`; a WBX.multicall yields
    /// `call <i> <function>(<args>)` per item (address in EIP-55, uint in decimal, role by name). A direct call
    /// is index 0 in the errors. Under 4 bytes (a plain ETH transfer, the fallback) is CallMalformed: no catalog flow
    /// sends one.
    function innerCalls(bytes calldata data, uint8 operation) external pure returns (string[] memory) {
        return innerCalls(data, operation, address(0));
    }

    function innerCalls(bytes calldata data, uint8 operation, address reserveVault)
        public
        pure
        returns (string[] memory lines)
    {
        if (operation != 0) revert OperationRefused(operation);
        if (!_isMulticall(data)) {
            lines = new string[](1);
            lines[0] = _inner(0, data, false, reserveVault);
            return lines;
        }
        bytes[] memory calls = abi.decode(data[4:], (bytes[]));
        // Canonical only: what is printed is exactly what is hashed and executed (Certora I-01).
        // Empty is a no-op that burns a nonce.
        if (calls.length == 0 || keccak256(abi.encodeWithSelector(MULTICALL, calls)) != keccak256(data)) {
            revert CallMalformed();
        }
        lines = new string[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            // 68 = base of the offsets; +32 skips the item length word.
            uint256 start = 100 + uint256(bytes32(data[68 + 32 * i:100 + 32 * i]));
            lines[i] = string.concat(
                "call ", vm.toString(i), " ", _inner(i, data[start:start + calls[i].length], true, reserveVault)
            );
        }
    }

    function _isMulticall(bytes calldata data) internal pure returns (bool) {
        return data.length >= 4 && bytes4(data[:4]) == MULTICALL;
    }

    function _inner(uint256 i, bytes calldata c, bool batched, address vault)
        internal
        pure
        returns (string memory line)
    {
        if (c.length < 4) revert CallMalformed();
        bytes4 s = bytes4(c[:4]);
        if (s == MULTICALL) revert MulticallNested(i);
        // GOVERNANCE "Proibido, sempre" and the SAFE-SIGNING vault catalog: renounce the admin, change its delay,
        // renounce the vault (always reverts).
        if (s == 0x36568abe || s == 0x649a5ec7 || s == 0x715018a6) revert CallForbidden(i, s);
        (string memory name, bytes memory kinds) = _known(s, batched);
        if (bytes(name).length == 0) revert CallUnknownSelector(i, s);
        if (c.length != 4 + 32 * kinds.length) revert CallMalformed(); // every listed function is all-static
        // Admin to the zero address is the first half of renouncing it (GOVERNANCE "Proibido, sempre").
        if (s == 0x634e93da && bytes32(c[4:36]) == 0) revert CallForbidden(i, s);
        // GOVERNANCE "Cofre de reserva": destroyBlackFunds(vault) would burn the 1.2B reserve.
        if (s == 0xf3bdc228) {
            if (vault == address(0)) revert ReserveVaultRequired(i);
            if (bytes32(c[4:36]) == bytes32(uint256(uint160(vault)))) revert CallForbidden(i, s);
        }
        line = string.concat(name, "(");
        for (uint256 k; k < kinds.length; ++k) {
            bytes32 w = bytes32(c[4 + 32 * k:36 + 32 * k]);
            string memory v;
            if (kinds[k] == "a") {
                if (uint256(w) >> 160 != 0) revert CallMalformed();
                v = vm.toString(address(uint160(uint256(w))));
            } else if (kinds[k] == "u") {
                v = vm.toString(uint256(w));
            } else {
                v = _role(i, w);
            }
            line = string.concat(line, k == 0 ? "" : ", ", v);
        }
        line = string.concat(line, ")");
    }

    /// The two roles a Safe grants or revokes (CheckLive: no other role id may have a member). DEFAULT_ADMIN_ROLE is
    /// refused too: GOVERNANCE "Proibido, sempre" (WBX reverts it; the admin moves only by begin/accept).
    function _role(uint256 i, bytes32 w) internal pure returns (string memory) {
        if (w == keccak256("BLOCKLISTER_ROLE")) return "BLOCKLISTER_ROLE";
        if (w == keccak256("DESTROYER_ROLE")) return "DESTROYER_ROLE";
        revert RoleRefused(i, w);
    }

    /// The SAFE-SIGNING catalog; kinds: a = address, u = uint256, r = role. WBX (treasury Safe, direct or inside
    /// WBX.multicall): transfer, blockAccount, unblockAccount, destroyBlackFunds, grantRole, revokeRole and the
    /// admin transfer. ReserveVault (vault Safe, direct only: WBX.multicall runs items on WBX): withdraw and
    /// lockBeneficiary (both carry the expected beneficiary, printed in full in EIP-55), setBeneficiary and the
    /// Ownable2Step transfer. Everything else is unknown, including approve,
    /// transferFrom, mint, permit, rollbackDefaultAdminDelay, views and multicall itself.
    function _known(bytes4 s, bool batched) internal pure returns (string memory, bytes memory) {
        if (s == 0xa9059cbb) return ("transfer", "au");
        if (s == 0x7c0a893d) return ("blockAccount", "a");
        if (s == 0x4d78fdc6) return ("unblockAccount", "a");
        if (s == 0xf3bdc228) return ("destroyBlackFunds", "a");
        if (s == 0x2f2ff15d) return ("grantRole", "ra");
        if (s == 0xd547741f) return ("revokeRole", "ra");
        if (s == 0x634e93da) return ("beginDefaultAdminTransfer", "a");
        if (s == 0xcefc1429) return ("acceptDefaultAdminTransfer", "");
        if (s == 0xd602b9fd) return ("cancelDefaultAdminTransfer", "");
        if (batched) return ("", "");
        if (s == 0x00f714ce) return ("withdraw", "ua");
        if (s == 0x1c31f710) return ("setBeneficiary", "a");
        if (s == 0xc0e27b6b) return ("lockBeneficiary", "a");
        if (s == 0xf2fde38b) return ("transferOwnership", "a");
        if (s == 0x79ba5097) return ("acceptOwnership", "");
        return ("", "");
    }

    /// Safe 1.4.1 encodeTransactionData field order. safeTxGas, baseGas, gasPrice, gasToken and refundReceiver are
    /// 0 by project policy (SafeExec.s.sol), so a UI tx with any non-zero gas field mismatches and is refused.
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
