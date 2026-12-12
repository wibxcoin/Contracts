// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {DeployTestBase} from "./Deploy.t.sol";
import {ISafe, SAFE_SINGLETON} from "../script/Deploy.s.sol";
import {SafeTxHash} from "../script/SafeTxHash.s.sol";
import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Multicall} from "@openzeppelin/contracts/utils/Multicall.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {
    IAccessControlDefaultAdminRules
} from "@openzeppelin/contracts/access/extensions/IAccessControlDefaultAdminRules.sol";

/// The offline hasher (operation 0 only + WBX.multicall decoder) against a pinned mainnet vector and the real
/// Safe 1.4.1 runtime (etched by DeployTestBase).
contract SafeTxHashTest is DeployTestBase {
    // Mainnet vector (08-RESEARCH Pattern 1): grantRole(MINTER_ROLE, 0xC8cd…570c) on the rehearsal WBX, nonce 0.
    address internal constant WBX_R = 0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D;
    bytes internal constant VECTOR_DATA =
        hex"2f2ff15d9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c";
    bytes32 internal constant VECTOR_DOMAIN = 0xc4864056e21022913a49884ba9fb4035364d5c2ab8b40f0305583ae419c72f86;
    bytes32 internal constant VECTOR_MESSAGE = 0xabd735af9fd6654485f9c612923233c75fc81ffafa74240d0ca5e22664c82639;
    bytes32 internal constant VECTOR_SAFE_TX_HASH = 0x33548db481355195175cf849ebfca1815d419441dacd487d95e46fc59e4c8e7a;
    bytes32 internal constant BL = keccak256("BLOCKLISTER_ROLE");
    bytes32 internal constant DE = keccak256("DESTROYER_ROLE");
    bytes4 internal constant MULTICALL = 0xac9650d8; // multicall(bytes[])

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
        // WBX v2 has no MINTER_ROLE (the Migrator is immutable): run refuses the vector's grant before a hash.
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.RoleRefused.selector, 0, keccak256("MINTER_ROLE")));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, VECTOR_DATA, 0, 0);
    }

    /// Only BLOCKLISTER_ROLE and DESTROYER_ROLE print, by name; DEFAULT_ADMIN_ROLE (GOVERNANCE "Proibido, sempre"),
    /// MINTER_ROLE and any other id revert, granted or revoked, direct or batched.
    function testFuzz_roles_onlyBlocklisterAndDestroyer(bytes32 role) public {
        vm.assume(role != BL && role != DE);
        bytes32[3] memory roles = [bytes32(0), keccak256("MINTER_ROLE"), role];
        address a = makeAddr("a");
        for (uint256 i; i < roles.length; ++i) {
            bytes[2] memory x = [
                abi.encodeCall(IAccessControl.grantRole, (roles[i], a)),
                abi.encodeCall(IAccessControl.revokeRole, (roles[i], a))
            ];
            for (uint256 k; k < x.length; ++k) {
                vm.expectRevert(abi.encodeWithSelector(SafeTxHash.RoleRefused.selector, 0, roles[i]));
                tool.innerCalls(x[k], 0);
                bytes[] memory c = new bytes[](2);
                c[0] = _transfer();
                c[1] = x[k];
                vm.expectRevert(abi.encodeWithSelector(SafeTxHash.RoleRefused.selector, 1, roles[i]));
                tool.innerCalls(_multicall(c), 0);
            }
        }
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

    /// Every delegatecall is refused, whatever the target (WR-06 closed by removal): no hash is ever printed.
    function testFuzz_run_refusesEveryNonZeroOperation(uint8 op, address to) public {
        vm.assume(op != 0 && to != SAFE_SINGLETON);
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.OperationRefused.selector, op));
        tool.run(1, SAFE_SINGLETON, to, 0, VECTOR_DATA, op, 0);
    }

    // --- Direct calls (CR-01): decoded or refused, never hashed silently ---

    /// The first rotation step names the new admin: the signer reads the address, not a hash of it.
    function test_run_direct_beginDefaultAdminTransfer_printsNewAdmin() public {
        address newSafe = makeAddr("newSafe");
        bytes memory data = abi.encodeCall(IAccessControlDefaultAdminRules.beginDefaultAdminTransfer, (newSafe));
        string[] memory want = new string[](2);
        want[0] = string.concat("call to ", vm.toString(WBX_R), " value 0");
        want[1] = string.concat("beginDefaultAdminTransfer(", vm.toString(newSafe), ")");
        assertEq(tool.printedLines(WBX_R, 0, data, 0), want);
        vm.chainId(1);
        assertEq(tool.run(1, SAFE_SINGLETON, WBX_R, 0, data, 0, 0), _safeHash(SAFE_SINGLETON, WBX_R, 0, data, 0, 0));
    }

    /// Every catalog function as a direct call: the WBX ones and the vault Safe's ReserveVault ones.
    function test_direct_allKnownSelectors_printed() public {
        address a = makeAddr("a");
        string memory sa = vm.toString(a);
        bytes[] memory c = new bytes[](14);
        string[] memory want = new string[](14);
        (c[0], want[0]) = (abi.encodeCall(IERC20.transfer, (a, 7)), string.concat("transfer(", sa, ", 7)"));
        (c[1], want[1]) = (abi.encodeCall(WBX.blockAccount, (a)), string.concat("blockAccount(", sa, ")"));
        (c[2], want[2]) = (abi.encodeCall(WBX.unblockAccount, (a)), string.concat("unblockAccount(", sa, ")"));
        (c[3], want[3]) = (abi.encodeCall(WBX.destroyBlackFunds, (a)), string.concat("destroyBlackFunds(", sa, ")"));
        (c[4], want[4]) =
        (abi.encodeCall(IAccessControl.grantRole, (BL, a)), string.concat("grantRole(BLOCKLISTER_ROLE, ", sa, ")"));
        (c[5], want[5]) =
        (abi.encodeCall(IAccessControl.revokeRole, (DE, a)), string.concat("revokeRole(DESTROYER_ROLE, ", sa, ")"));
        (c[6], want[6]) =
        (
            abi.encodeCall(IAccessControlDefaultAdminRules.beginDefaultAdminTransfer, (a)),
            string.concat("beginDefaultAdminTransfer(", sa, ")")
        );
        (c[7], want[7]) =
        (abi.encodeCall(IAccessControlDefaultAdminRules.acceptDefaultAdminTransfer, ()), "acceptDefaultAdminTransfer()");
        (c[8], want[8]) =
        (abi.encodeCall(IAccessControlDefaultAdminRules.cancelDefaultAdminTransfer, ()), "cancelDefaultAdminTransfer()");
        (c[9], want[9]) =
        (
            abi.encodeCall(ReserveVault.withdraw, (1000 ether, a)),
            string.concat("withdraw(1000000000000000000000, ", sa, ")")
        );
        (c[10], want[10]) =
        (abi.encodeCall(ReserveVault.setBeneficiary, (a)), string.concat("setBeneficiary(", sa, ")"));
        (c[11], want[11]) =
        (abi.encodeCall(ReserveVault.lockBeneficiary, (a)), string.concat("lockBeneficiary(", sa, ")"));
        (c[12], want[12]) =
        (
            abi.encodeCall(Ownable.transferOwnership, (address(0))),
            "transferOwnership(0x0000000000000000000000000000000000000000)"
        );
        (c[13], want[13]) = (abi.encodeCall(Ownable2Step.acceptOwnership, ()), "acceptOwnership()");
        for (uint256 i; i < c.length; ++i) {
            string[] memory got = tool.innerCalls(c[i], 0, makeAddr("vault"));
            assertEq(got.length, 1);
            assertEq(got[0], want[i]);
        }
    }

    /// GOVERNANCE "Proibido, sempre" and the vault's renounceOwnership: refused by name, direct or batched.
    function test_forbiddenSelectors_revert() public {
        bytes[] memory x = new bytes[](4);
        x[0] = abi.encodeCall(IAccessControl.renounceRole, (DE, makeAddr("a")));
        x[1] = abi.encodeCall(IAccessControlDefaultAdminRules.changeDefaultAdminDelay, (0));
        x[2] = abi.encodeCall(Ownable.renounceOwnership, ());
        x[3] = abi.encodeCall(IAccessControlDefaultAdminRules.beginDefaultAdminTransfer, (address(0)));
        for (uint256 i; i < x.length; ++i) {
            vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallForbidden.selector, 0, bytes4(x[i])));
            tool.run(1, SAFE_SINGLETON, WBX_R, 0, x[i], 0, 0);
            bytes[] memory c = new bytes[](2);
            c[0] = _transfer();
            c[1] = x[i];
            vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallForbidden.selector, 1, bytes4(x[i])));
            tool.innerCalls(_multicall(c), 0);
        }
    }

    /// Anything outside the catalog and the forbidden list, with any argument word, is refused before a hash.
    function testFuzz_run_direct_unknownSelector_reverts(bytes4 s, bytes32 arg) public {
        bytes memory data = bytes.concat(s, arg);
        vm.assume(s != MULTICALL && !_inCatalog(s, false) && !_forbidden(s));
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallUnknownSelector.selector, 0, s));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, data, 0, 0);
    }

    /// No selector: a plain ETH transfer or a fallback call. No catalog flow sends one.
    function test_run_shortData_reverts() public {
        bytes[2] memory short = [bytes(""), bytes(hex"ac9650")];
        for (uint256 i; i < short.length; ++i) {
            vm.expectRevert(SafeTxHash.CallMalformed.selector);
            tool.run(1, SAFE_SINGLETON, WBX_R, 0, short[i], 0, 0);
        }
    }

    /// A call to the Safe itself (owners, threshold, modules, guard) is never in the catalog.
    function test_run_toSafe_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallToSafeRefused.selector, SAFE_SINGLETON));
        tool.run(1, SAFE_SINGLETON, SAFE_SINGLETON, 0, _transfer(), 0, 0);
    }

    function test_direct_dirtyAddress_reverts() public {
        bytes memory d = abi.encodeCall(WBX.blockAccount, (makeAddr("a")));
        d[4 + 11] = 0x01;
        _assertMalformed(d);
        _assertMalformed(bytes.concat(abi.encodeCall(WBX.blockAccount, (makeAddr("a"))), hex"00"));
    }

    /// value != 0 on a non-payable function: another contract behind a WBX-looking batch (1000 ETH to 0x…dEaD in the
    /// review), or a tx that reverts. Refused for a multicall and a direct call alike.
    function testFuzz_run_nonZeroValue_reverts(uint256 value) public {
        vm.assume(value != 0);
        bytes[2] memory data = [_multicall(_one(_transfer())), _transfer()];
        for (uint256 i; i < data.length; ++i) {
            vm.expectRevert(abi.encodeWithSelector(SafeTxHash.ValueRefused.selector, value));
            tool.run(1, SAFE_SINGLETON, address(0xdEaD), value, data[i], 0, 0);
        }
    }

    // --- WBX.multicall decoder ---

    /// The outer `to` comes first: the decoder names WBX functions for any `to`, so the signer checks it in full.
    function test_run_printsOuterTo() public {
        bytes memory data = _multicall(_rotation());
        string[] memory lines = tool.printedLines(WBX_R, 0, data, 0);
        string[] memory inner = tool.innerCalls(data, 0);
        assertEq(lines.length, inner.length + 1);
        assertEq(lines[0], string.concat("multicall to ", vm.toString(WBX_R), " value 0"));
        for (uint256 i; i < inner.length; ++i) {
            assertEq(lines[i + 1], inner[i]);
        }
    }

    /// The admin rotation batch: one line per inner call, full-width values, and the hash the Safe computes.
    function test_multicall_rotation_printsEveryCall() public {
        bytes memory data = _multicall(_rotation());
        string memory newSafe = vm.toString(makeAddr("newSafe"));
        string memory oldSafe = vm.toString(makeAddr("oldSafe"));
        string[] memory want = new string[](5);
        want[0] = "call 0 acceptDefaultAdminTransfer()";
        want[1] = string.concat("call 1 grantRole(BLOCKLISTER_ROLE, ", newSafe, ")");
        want[2] = string.concat("call 2 grantRole(DESTROYER_ROLE, ", newSafe, ")");
        want[3] = string.concat("call 3 revokeRole(BLOCKLISTER_ROLE, ", oldSafe, ")");
        want[4] = string.concat("call 4 revokeRole(DESTROYER_ROLE, ", oldSafe, ")");
        assertEq(tool.innerCalls(data, 0), want);
        vm.chainId(1);
        assertEq(tool.run(1, SAFE_SINGLETON, WBX_R, 0, data, 0, 0), _safeHash(SAFE_SINGLETON, WBX_R, 0, data, 0, 0));
    }

    /// Outside the closed list, even behind a valid first item: mint, permit, approve, transferFrom, the delay
    /// rollback, and the ReserveVault functions (WBX.multicall runs every item on WBX).
    function test_multicall_refusedSelectors_revert() public {
        address a = makeAddr("a");
        bytes[] memory x = new bytes[](7);
        x[0] = abi.encodeCall(WBX.mint, (a, 1));
        x[1] = abi.encodeCall(IERC20Permit.permit, (a, a, 1, 1, 27, bytes32(0), bytes32(0)));
        x[2] = abi.encodeCall(IERC20.approve, (a, 1));
        x[3] = abi.encodeCall(IERC20.transferFrom, (a, a, 1));
        x[4] = abi.encodeCall(IAccessControlDefaultAdminRules.rollbackDefaultAdminDelay, ());
        x[5] = abi.encodeCall(ReserveVault.withdraw, (1, a));
        x[6] = abi.encodeCall(Ownable2Step.acceptOwnership, ());
        for (uint256 i; i < x.length; ++i) {
            bytes[] memory c = new bytes[](2);
            c[0] = abi.encodeCall(IERC20.transfer, (a, 1));
            c[1] = x[i];
            vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallUnknownSelector.selector, 1, bytes4(x[i])));
            tool.innerCalls(_multicall(c), 0);
            if (i < 5) {
                vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallUnknownSelector.selector, 0, bytes4(x[i])));
                tool.innerCalls(x[i], 0);
            }
        }
    }

    /// The one-argument withdraw and the no-argument lock carry no beneficiary: refused by selector, direct or batched.
    function test_oldVaultSignatures_refused() public {
        bytes[2] memory old =
            [bytes.concat(bytes4(0x2e1a7d4d), abi.encode(uint256(1))), abi.encodePacked(bytes4(0x65c85fd5))];
        for (uint256 i; i < old.length; ++i) {
            bytes4 s = bytes4(old[i]);
            vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallUnknownSelector.selector, 0, s));
            tool.innerCalls(old[i], 0, makeAddr("vault"));
            bytes[] memory c = new bytes[](2);
            c[0] = abi.encodeCall(IERC20.transfer, (makeAddr("a"), 1));
            c[1] = old[i];
            vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallUnknownSelector.selector, 1, s));
            tool.innerCalls(_multicall(c), 0, makeAddr("vault"));
        }
    }

    /// The new withdraw and lock print the value and the expected beneficiary in full (EIP-55).
    function test_newVaultSignatures_printedInFull() public {
        address a = makeAddr("a");
        string[] memory got =
            tool.innerCalls(abi.encodeWithSignature("withdraw(uint256,address)", 1000 ether, a), 0, makeAddr("vault"));
        assertEq(got.length, 1);
        assertEq(got[0], string.concat("withdraw(1000000000000000000000, ", vm.toString(a), ")"));
        got = tool.innerCalls(abi.encodeWithSignature("lockBeneficiary(address)", a), 0, makeAddr("vault"));
        assertEq(got.length, 1);
        assertEq(got[0], string.concat("lockBeneficiary(", vm.toString(a), ")"));
    }

    /// The tool's safeTxHash for the new vault calls is the one a real Safe 1.4.1 computes (calldata copy needed).
    function test_newVaultSignatures_hashMatchesSafe() public {
        address a = makeAddr("a");
        this.matchesSafe(abi.encodeWithSignature("withdraw(uint256,address)", 1000 ether, a));
        this.matchesSafe(abi.encodeWithSignature("lockBeneficiary(address)", a));
    }

    function matchesSafe(bytes calldata data) external {
        _assertMatches(_newSafe(_owners3(), 2), makeAddr("vault"), 0, data, 0, true, false);
    }

    // --- Strict decoding (Certora 1.3.0 I-01): each case is the valid encoding with one change ---

    function test_multicall_nested_reverts() public {
        bytes[] memory inner = new bytes[](1);
        inner[0] = _transfer();
        bytes[] memory c = new bytes[](2);
        c[0] = _transfer();
        c[1] = _multicall(inner);
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.MulticallNested.selector, 1));
        tool.innerCalls(_multicall(c), 0);
    }

    /// An empty batch is a nonce-burning no-op.
    function test_multicall_empty_reverts() public {
        _assertMalformed(_multicall(new bytes[](0)));
    }

    function test_multicall_trailingByte_reverts() public {
        _assertMalformed(bytes.concat(_multicall(_rotation()), hex"00"));
    }

    /// Head offset 0x40 over an inserted zero word: abi.decode reads the same array, the bytes differ.
    function test_multicall_nonCanonicalOffset_reverts() public {
        bytes memory d = _multicall(_one(_transfer()));
        _assertMalformed(bytes.concat(MULTICALL, bytes32(uint256(0x40)), bytes32(0), _from(d, 36)));
    }

    /// Bit 160 set in the address word of transfer(to, value).
    function test_multicall_dirtyAddress_reverts() public {
        bytes memory item = _transfer();
        item[4 + 11] = 0x01;
        _assertMalformed(_multicall(_one(item)));
    }

    function test_multicall_innerTrailingByte_reverts() public {
        _assertMalformed(_multicall(_one(bytes.concat(_transfer(), hex"00"))));
    }

    function test_multicall_innerShort_reverts() public {
        _assertMalformed(_multicall(_one(hex"a9059c")));
    }

    /// The selector plus 31 bytes: abi.decode itself reverts, with no data, before any line.
    function test_multicall_truncated_reverts() public {
        vm.expectRevert();
        tool.innerCalls(bytes.concat(MULTICALL, bytes31(0)), 0);
    }

    /// Every WBX function of the closed list, in order: covers each _known branch and the three argument kinds.
    function test_multicall_allKnownSelectors_printed() public {
        address a = makeAddr("a");
        address b = makeAddr("b");
        string memory sa = vm.toString(a);
        string memory sb = vm.toString(b);
        bytes[] memory c = new bytes[](9);
        string[] memory want = new string[](9);
        c[0] = abi.encodeCall(IERC20.transfer, (a, 7));
        want[0] = string.concat("call 0 transfer(", sa, ", 7)");
        c[1] = abi.encodeCall(WBX.blockAccount, (a));
        want[1] = string.concat("call 1 blockAccount(", sa, ")");
        c[2] = abi.encodeCall(WBX.unblockAccount, (a));
        want[2] = string.concat("call 2 unblockAccount(", sa, ")");
        c[3] = abi.encodeCall(WBX.destroyBlackFunds, (a));
        want[3] = string.concat("call 3 destroyBlackFunds(", sa, ")");
        c[4] = abi.encodeCall(IAccessControl.grantRole, (BL, a));
        want[4] = string.concat("call 4 grantRole(BLOCKLISTER_ROLE, ", sa, ")");
        c[5] = abi.encodeCall(IAccessControl.revokeRole, (DE, b));
        want[5] = string.concat("call 5 revokeRole(DESTROYER_ROLE, ", sb, ")");
        c[6] = abi.encodeCall(IAccessControlDefaultAdminRules.beginDefaultAdminTransfer, (b));
        want[6] = string.concat("call 6 beginDefaultAdminTransfer(", sb, ")");
        c[7] = abi.encodeCall(IAccessControlDefaultAdminRules.acceptDefaultAdminTransfer, ());
        want[7] = "call 7 acceptDefaultAdminTransfer()";
        c[8] = abi.encodeCall(IAccessControlDefaultAdminRules.cancelDefaultAdminTransfer, ());
        want[8] = "call 8 cancelDefaultAdminTransfer()";
        assertEq(tool.innerCalls(_multicall(c), 0, makeAddr("vault")), want);
    }

    /// GOVERNANCE "Cofre de reserva": destroyBlackFunds(vault) is refused direct and behind blockAccount(vault)
    /// (IN-07); without the vault every destroyBlackFunds is refused; any other address prints and hashes.
    function test_destroyBlackFunds_reserveVault() public {
        address vault = makeAddr("vault");
        bytes4 sel = WBX.destroyBlackFunds.selector;
        bytes memory destroyVault = abi.encodeCall(WBX.destroyBlackFunds, (vault));
        bytes[] memory c = new bytes[](2);
        c[0] = abi.encodeCall(WBX.blockAccount, (vault));
        c[1] = destroyVault;
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallForbidden.selector, 0, sel));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, destroyVault, 0, 0, vault);
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.CallForbidden.selector, 1, sel));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, _multicall(c), 0, 0, vault);

        bytes memory data = abi.encodeCall(WBX.destroyBlackFunds, (makeAddr("hacker")));
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.ReserveVaultRequired.selector, 0));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, data, 0, 0);
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.ReserveVaultRequired.selector, 0));
        tool.run(1, SAFE_SINGLETON, WBX_R, 0, data, 0, 0, address(0));
        c[1] = data;
        vm.expectRevert(abi.encodeWithSelector(SafeTxHash.ReserveVaultRequired.selector, 1));
        tool.innerCalls(_multicall(c), 0);

        string[] memory want = new string[](2);
        want[0] = string.concat("call to ", vm.toString(WBX_R), " value 0");
        want[1] = string.concat("destroyBlackFunds(", vm.toString(makeAddr("hacker")), ")");
        assertEq(tool.printedLines(WBX_R, 0, data, 0, vault), want);
        vm.chainId(1);
        assertEq(
            tool.run(1, SAFE_SINGLETON, WBX_R, 0, data, 0, 0, vault), _safeHash(SAFE_SINGLETON, WBX_R, 0, data, 0, 0)
        );
    }

    function _assertMalformed(bytes memory data) internal {
        vm.expectRevert(SafeTxHash.CallMalformed.selector);
        tool.innerCalls(data, 0);
    }

    /// Mirrors SafeTxHash._known (WBX list; the vault list too when not batched).
    function _inCatalog(bytes4 s, bool batched) internal pure returns (bool) {
        bytes4[9] memory wbx = [
            IERC20.transfer.selector,
            WBX.blockAccount.selector,
            WBX.unblockAccount.selector,
            WBX.destroyBlackFunds.selector,
            IAccessControl.grantRole.selector,
            IAccessControl.revokeRole.selector,
            IAccessControlDefaultAdminRules.beginDefaultAdminTransfer.selector,
            IAccessControlDefaultAdminRules.acceptDefaultAdminTransfer.selector,
            IAccessControlDefaultAdminRules.cancelDefaultAdminTransfer.selector
        ];
        bytes4[5] memory vault = [
            ReserveVault.withdraw.selector,
            ReserveVault.setBeneficiary.selector,
            ReserveVault.lockBeneficiary.selector,
            Ownable.transferOwnership.selector,
            Ownable2Step.acceptOwnership.selector
        ];
        for (uint256 i; i < wbx.length; ++i) {
            if (s == wbx[i]) return true;
        }
        for (uint256 i; i < vault.length; ++i) {
            if (!batched && s == vault[i]) return true;
        }
        return false;
    }

    function _forbidden(bytes4 s) internal pure returns (bool) {
        return s == IAccessControl.renounceRole.selector
            || s == IAccessControlDefaultAdminRules.changeDefaultAdminDelay.selector
            || s == Ownable.renounceOwnership.selector;
    }

    function _transfer() internal returns (bytes memory) {
        return abi.encodeCall(IERC20.transfer, (makeAddr("a"), 1));
    }

    function _one(bytes memory item) internal pure returns (bytes[] memory c) {
        c = new bytes[](1);
        c[0] = item;
    }

    function _from(bytes memory b, uint256 start) internal pure returns (bytes memory r) {
        r = new bytes(b.length - start);
        for (uint256 i; i < r.length; ++i) {
            r[i] = b[start + i];
        }
    }

    /// acceptDefaultAdminTransfer first; grant BLOCKLISTER/DESTROYER to the new Safe; revoke both from the old Safe.
    function _rotation() internal returns (bytes[] memory c) {
        address newSafe = makeAddr("newSafe");
        address oldSafe = makeAddr("oldSafe");
        c = new bytes[](5);
        c[0] = abi.encodeCall(IAccessControlDefaultAdminRules.acceptDefaultAdminTransfer, ());
        c[1] = abi.encodeCall(IAccessControl.grantRole, (BL, newSafe));
        c[2] = abi.encodeCall(IAccessControl.grantRole, (DE, newSafe));
        c[3] = abi.encodeCall(IAccessControl.revokeRole, (BL, oldSafe));
        c[4] = abi.encodeCall(IAccessControl.revokeRole, (DE, oldSafe));
    }

    function _multicall(bytes[] memory c) internal pure returns (bytes memory) {
        return abi.encodeCall(Multicall.multicall, (c));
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
