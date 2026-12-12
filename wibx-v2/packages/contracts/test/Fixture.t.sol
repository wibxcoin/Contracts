// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";

/// Deploys the ReserveVault the WBX constructor demands: TOKEN is the address `from`'s next-but-one CREATE
/// produces (vault at nonce n, WBX at n+1) and MIGRATOR is the one after (n+2), so the caller must `new WBX(...)`
/// from `from` right after, then `new Migrator(wbx, root)`, with no CREATE between.
abstract contract WBXVaultFixture is Test {
    address internal constant VAULT_BENEFICIARY = 0xC1AB0c708aA638aD492D99383217C033f0eeaB95;

    function _vaultFor(address from) internal returns (address) {
        return _vaultFor(from, makeAddr("vaultOwner"));
    }

    function _vaultFor(address from, address owner_) internal returns (address) {
        address predicted = vm.computeCreateAddress(from, vm.getNonce(from) + 1);
        address migrator_ = vm.computeCreateAddress(from, vm.getNonce(from) + 2);
        vm.prank(from);
        return address(new ReserveVault(IERC20(predicted), owner_, VAULT_BENEFICIARY, migrator_));
    }

    function _newWbx(address safe, uint256 treeTotal, address[] memory blocked) internal returns (WBX) {
        address migrator = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2); // vault n, WBX n+1
        return new WBX(safe, _vaultFor(address(this)), migrator, treeTotal, blocked);
    }
}

/// JS-to-Solidity parity: every proof from the snapshot encoder verifies with OZ MerkleProof.
contract FixtureTest is Test {
    // Fields in alphabetical order: Foundry matches struct fields to sorted JSON keys.
    struct Leaf {
        address account;
        uint256 cap;
        bytes32[] proof;
    }

    string internal constant LEAF = "Leaf(address account,uint256 cap,bytes32[] proof)";
    address internal constant MB_COLD_1 = 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00;
    address internal constant INCIDENT_HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    address internal constant INCIDENT_SINK = 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744;

    string internal json;
    bytes32 internal root;
    uint256 internal treeTotal;

    function setUp() public {
        json = vm.readFile("./test/fixtures/tree.json");
        root = vm.parseJsonBytes32(json, ".root");
        treeTotal = vm.parseJsonUint(json, ".treeTotal");
    }

    // Typed decode only: the untyped JSON cheatcode misreads decimal-string caps.
    function _leaves() internal view returns (Leaf[] memory) {
        return abi.decode(vm.parseJsonTypeArray(json, ".leaves", LEAF), (Leaf[]));
    }

    function _verifies(Leaf memory l) internal view returns (bool) {
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(l.account, l.cap))));
        return MerkleProof.verify(l.proof, root, leaf);
    }

    function test_fixture_hasFourLeaves() public view {
        assertEq(_leaves().length, 4);
    }

    function test_fixture_everyProofVerifies() public view {
        Leaf[] memory leaves = _leaves();
        for (uint256 i = 0; i < leaves.length; ++i) {
            assertTrue(_verifies(leaves[i]));
        }
    }

    function test_fixture_capsSumToTreeTotal() public view {
        Leaf[] memory leaves = _leaves();
        uint256 sum;
        for (uint256 i = 0; i < leaves.length; ++i) {
            sum += leaves[i].cap;
        }
        assertEq(sum, treeTotal);
    }

    function test_fixture_aliceCapIs1000Ether() public {
        address alice = makeAddr("alice");
        Leaf[] memory leaves = _leaves();
        uint256 found;
        for (uint256 i = 0; i < leaves.length; ++i) {
            if (leaves[i].account == alice) {
                assertEq(leaves[i].cap, 1000 ether);
                ++found;
            }
        }
        assertEq(found, 1);
    }

    function test_fixture_mbCold1Cap() public view {
        Leaf[] memory leaves = _leaves();
        uint256 found;
        for (uint256 i = 0; i < leaves.length; ++i) {
            if (leaves[i].account == MB_COLD_1) {
                assertEq(leaves[i].cap, 5125489957554348246791014000);
                ++found;
            }
        }
        assertEq(found, 1);
    }

    // Both addresses are in the generator input (snapshot FIXTURE_INPUT), so their absence proves the exclusion filter.
    function test_fixture_incidentAddressesAbsent() public view {
        Leaf[] memory leaves = _leaves();
        for (uint256 i = 0; i < leaves.length; ++i) {
            assertNotEq(leaves[i].account, INCIDENT_HACKER);
            assertNotEq(leaves[i].account, INCIDENT_SINK);
        }
    }

    function test_fixture_capPlusOneDoesNotVerify() public view {
        Leaf memory l = _leaves()[0];
        l.cap += 1;
        assertFalse(_verifies(l));
    }
}
