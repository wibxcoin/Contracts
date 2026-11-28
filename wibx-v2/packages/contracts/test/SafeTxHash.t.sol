// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {DeployTestBase} from "./Deploy.t.sol";
import {ISafe, SAFE_SINGLETON} from "../script/Deploy.s.sol";
import {SafeTxHash} from "../script/SafeTxHash.s.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IAccessControlDefaultAdminRules} from
    "@openzeppelin/contracts/access/extensions/IAccessControlDefaultAdminRules.sol";

/// The offline hasher against a pinned mainnet vector and the real Safe 1.4.1 runtime (etched by DeployTestBase).
contract SafeTxHashTest is DeployTestBase {
    // Mainnet vector (08-RESEARCH Pattern 1): grantRole(MINTER_ROLE, 0xC8cd…570c) on the rehearsal WBX, nonce 0.
    address internal constant WBX_R = 0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D;
    bytes internal constant VECTOR_DATA =
        hex"2f2ff15d9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c";
    bytes32 internal constant VECTOR_DOMAIN = 0xc4864056e21022913a49884ba9fb4035364d5c2ab8b40f0305583ae419c72f86;
    bytes32 internal constant VECTOR_MESSAGE = 0xabd735af9fd6654485f9c612923233c75fc81ffafa74240d0ca5e22664c82639;
    bytes32 internal constant VECTOR_SAFE_TX_HASH = 0x33548db481355195175cf849ebfca1815d419441dacd487d95e46fc59e4c8e7a;

    // Safe v1.4.1 canonical libraries: CallOnly is the single allowed delegatecall, MultiSend is always refused.
    address internal constant CALL_ONLY = 0x9641d764fc13c8B624c04430C7356C1C7C8102e2;
    address internal constant MULTI_SEND = 0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526;
    bytes4 internal constant MULTI_SEND_SELECTOR = 0x8d80ff0a;
    uint256 internal constant NONE = type(uint256).max; // _payload: no entry overridden

    SafeTxHash internal tool;

    function setUp() public override {
        super.setUp();
        tool = new SafeTxHash();
    }

    function test_mainnetVector_pinned() public {
        vm.chainId(1);
        (bytes32 domain, bytes32 message, bytes32 h) = tool.hashes(1, SAFE_SINGLETON, WBX_R, 0, VECTOR_DATA, 0, 0);
        assertEq(domain, VECTOR_DOMAIN);
        assertEq(message, VECTOR_MESSAGE);
        assertEq(h, VECTOR_SAFE_TX_HASH);
        assertEq(_safeHash(SAFE_SINGLETON, WBX_R, 0, VECTOR_DATA, 0, 0), VECTOR_SAFE_TX_HASH);
        assertEq(tool.run(1, SAFE_SINGLETON, WBX_R, 0, VECTOR_DATA, 0, 0), VECTOR_SAFE_TX_HASH);
    }

    function testFuzz_matchesSafeSingleton(
        address to,
        uint256 value,
        bytes calldata data,
        uint256 nonce,
        bool mainnet,
        bool delegate
    ) public {
        _assertMatches(SAFE_SINGLETON, to, value, data, nonce, mainnet, delegate);
    }

    /// A proxy is a different verifyingContract, so its domain differs from the singleton's.
    function testFuzz_matchesSafeProxy(
        address to,
        uint256 value,
        bytes calldata data,
        uint256 nonce,
        bool mainnet,
        bool delegate
    ) public {
        _assertMatches(_newSafe(_owners3(), 2), to, value, data, nonce, mainnet, delegate);
    }

    function test_run_operationTwo_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.OperationRefused.selector, uint8(2)));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, VECTOR_DATA, 2, 0);
    }

    // --- Delegatecall policy: only a strictly decoded MultiSendCallOnly v1.4.1 batch ---

    /// The LNCH-03 admin rotation batch. Also writes its calldata for the CLI check.
    function test_batch_rotation_passes() public {
        bytes memory data = _batch(_payload(_rotation(), NONE, 0, WBX_R));
        vm.writeFile(string.concat(_dir("safetxhash"), "rotation.hex"), vm.toString(data));
        vm.chainId(1);
        bytes32 h = tool.run(1, SAFE_SINGLETON, CALL_ONLY, 0, data, 1, 0);
        assertEq(h, _safeHash(SAFE_SINGLETON, CALL_ONLY, 0, data, 1, 0));
    }

    /// Plain MultiSend can delegatecall inside the batch: refused even with a valid all-CALL batch.
    function test_refuses_delegateCallToMultiSend() public {
        bytes memory data = _batch(_payload(_rotation(), NONE, 0, WBX_R));
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.DelegateCallRefused.selector, MULTI_SEND));
        tool.run(1, SAFE_SINGLETON, MULTI_SEND, 0, data, 1, 0);
    }

    function test_refuses_delegateCallToOther() public {
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.DelegateCallRefused.selector, WBX_R));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, VECTOR_DATA, 1, 0);
    }

    function test_refuses_batchWithValue() public {
        bytes memory data = _batch(_payload(_rotation(), NONE, 0, WBX_R));
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.DelegateCallWithValue.selector, 1));
        tool.run(1, SAFE_SINGLETON, CALL_ONLY, 1, data, 1, 0);
    }

    function test_refuses_innerDelegateCall() public {
        bytes memory data = _batch(_payload(_rotation(), 2, 1, WBX_R));
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.MultiSendInnerDelegateCall.selector, 2));
        tool.run(1, SAFE_SINGLETON, CALL_ONLY, 0, data, 1, 0);
    }

    /// IN-06: a CALL from the Safe to itself (enableModule, setGuard, addOwnerWithThreshold…) is never a batch entry.
    function test_refuses_innerCallToSafe() public {
        bytes memory data = _batch(_payload(_rotation(), 1, 0, SAFE_SINGLETON));
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.MultiSendCallsSafe.selector, 1));
        tool.run(1, SAFE_SINGLETON, CALL_ONLY, 0, data, 1, 0);
    }

    // --- Non-canonical encodings (Certora 1.3.0 I-01): each derived from the valid batch by one change ---

    /// IN-06: an empty batch is a nonce-burning no-op delegatecall.
    function test_malformed_emptyBatch() public {
        _assertMalformed(_batch(""));
    }

    function test_malformed_tooShort() public {
        _assertMalformed(_prefix(_valid(), 67));
    }

    function test_malformed_wrongSelector() public {
        bytes memory d = _valid();
        d[0] = 0x00;
        _assertMalformed(d);
    }

    function test_malformed_offsetNot0x20() public {
        bytes memory d = _valid();
        d[35] = 0x40;
        _assertMalformed(d);
    }

    function test_malformed_lengthPastEnd() public {
        bytes memory d = _valid();
        _setWord(d, 36, d.length - 67);
        _assertMalformed(d);
    }

    function test_malformed_trailingByte() public {
        _assertMalformed(bytes.concat(_valid(), hex"00"));
    }

    function test_malformed_nonZeroPadding() public {
        bytes memory p = _payload(_rotation(), NONE, 0, WBX_R);
        bytes memory d = _batch(p);
        assertGt(d.length - 68, p.length); // the valid batch has padding bytes
        d[d.length - 1] = 0x01;
        _assertMalformed(d);
    }

    /// 84 bytes of a sixth entry: one byte short of the 85-byte header.
    function test_malformed_truncatedHeader() public {
        bytes memory p = _payload(_rotation(), NONE, 0, WBX_R);
        _assertMalformed(_batch(bytes.concat(p, abi.encodePacked(uint8(0), WBX_R, uint256(0), bytes31(0)))));
    }

    /// The last entry declares one byte more than the payload holds.
    function test_malformed_entryPastEnd() public {
        bytes[] memory c = _rotation();
        bytes memory p = _payload(c, NONE, 0, WBX_R);
        uint256 pos = p.length - c[4].length - 1; // low byte of the last entry's dataLength word
        p[pos] = bytes1(uint8(p[pos]) + 1);
        _assertMalformed(_batch(p));
    }

    function test_malformed_innerToZero() public {
        _assertMalformed(_batch(_payload(_rotation(), 4, 0, address(0))));
    }

    function _assertMalformed(bytes memory data) internal {
        vm.expectRevert(SafeTxHash.MultiSendMalformed.selector);
        tool.run(1, SAFE_SINGLETON, CALL_ONLY, 0, data, 1, 0);
    }

    /// acceptDefaultAdminTransfer; grant BLOCKLISTER/DESTROYER to the new Safe; revoke both from the old Safe.
    function _rotation() internal returns (bytes[] memory c) {
        address newSafe = makeAddr("newSafe");
        address oldSafe = makeAddr("oldSafe");
        bytes32 blocklister = keccak256("BLOCKLISTER_ROLE");
        bytes32 destroyer = keccak256("DESTROYER_ROLE");
        c = new bytes[](5);
        c[0] = abi.encodeCall(IAccessControlDefaultAdminRules.acceptDefaultAdminTransfer, ());
        c[1] = abi.encodeCall(IAccessControl.grantRole, (blocklister, newSafe));
        c[2] = abi.encodeCall(IAccessControl.grantRole, (destroyer, newSafe));
        c[3] = abi.encodeCall(IAccessControl.revokeRole, (blocklister, oldSafe));
        c[4] = abi.encodeCall(IAccessControl.revokeRole, (destroyer, oldSafe));
    }

    /// Packed MultiSend entries (op, to, value 0, dataLength, data); entry `special` gets op/to instead.
    function _payload(bytes[] memory c, uint256 special, uint8 op, address to) internal pure returns (bytes memory p) {
        for (uint256 i; i < c.length; ++i) {
            (uint8 o, address t) = i == special ? (op, to) : (uint8(0), WBX_R);
            p = bytes.concat(p, abi.encodePacked(o, t, uint256(0), c[i].length, c[i]));
        }
    }

    /// Canonical multiSend(bytes) calldata: selector, offset 0x20, length, payload, zero padding.
    function _batch(bytes memory payload) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(MULTI_SEND_SELECTOR, payload);
    }

    function _valid() internal returns (bytes memory) {
        return _batch(_payload(_rotation(), NONE, 0, WBX_R));
    }

    function _prefix(bytes memory b, uint256 n) internal pure returns (bytes memory r) {
        r = new bytes(n);
        for (uint256 i; i < n; ++i) {
            r[i] = b[i];
        }
    }

    function _setWord(bytes memory b, uint256 pos, uint256 w) internal pure {
        bytes32 x = bytes32(w);
        for (uint256 j; j < 32; ++j) {
            b[pos + j] = x[j];
        }
    }

    function _assertMatches(
        address safe,
        address to,
        uint256 value,
        bytes calldata data,
        uint256 nonce,
        bool mainnet,
        bool delegate
    ) internal {
        uint256 chainId = mainnet ? 1 : 31337;
        vm.chainId(chainId);
        uint8 op = delegate ? 1 : 0; // the real Safe ABI-decodes operation into an enum: only 0/1 are valid
        (bytes32 domain,, bytes32 h) = tool.hashes(chainId, safe, to, value, data, op, nonce);
        assertEq(h, _safeHash(safe, to, value, data, op, nonce));
        (bool ok, bytes memory r) = safe.staticcall(abi.encodeWithSignature("domainSeparator()"));
        assertTrue(ok);
        assertEq(domain, abi.decode(r, (bytes32)));
    }

    function _safeHash(address safe, address to, uint256 value, bytes memory data, uint8 op, uint256 nonce)
        internal
        view
        returns (bytes32)
    {
        return ISafe(safe).getTransactionHash(to, value, data, op, 0, 0, 0, address(0), address(0), nonce);
    }
}
