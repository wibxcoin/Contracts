// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {OldWBXMock} from "./mocks/OldWBXMock.sol";
// FixtureTest.Leaf is the one tree.json schema: a second struct named Leaf makes parseJsonTypeArray ambiguous.
import {FixtureTest, WBXVaultFixture} from "./Fixture.t.sol";

contract MigratorTest is WBXVaultFixture {
    address internal constant OLD = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;
    address internal constant MB_COLD_1 = 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00;
    string internal constant LEAF = "Leaf(address account,uint256 cap,bytes32[] proof)";

    event Migrated(address indexed account, uint256 amount, uint256 totalClaimed);

    OldWBXMock internal old;
    WBX internal wbx;
    Migrator internal migrator;
    address internal safe;
    bytes32 internal root;
    uint256 internal treeTotal;
    mapping(address => FixtureTest.Leaf) internal leafOf;
    address internal alice;
    address internal bob;

    function setUp() public {
        string memory json = vm.readFile("./test/fixtures/tree.json");
        root = vm.parseJsonBytes32(json, ".root");
        treeTotal = vm.parseJsonUint(json, ".treeTotal");
        FixtureTest.Leaf[] memory leaves = abi.decode(vm.parseJsonTypeArray(json, ".leaves", LEAF), (FixtureTest.Leaf[]));

        vm.etch(OLD, address(new OldWBXMock()).code);
        old = OldWBXMock(OLD);
        for (uint256 i = 0; i < leaves.length; ++i) {
            leafOf[leaves[i].account] = leaves[i];
            old.mint(leaves[i].account, leaves[i].cap);
        }
        alice = makeAddr("alice");
        bob = makeAddr("bob");

        safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        wbx = _newWbx(safe, treeTotal, new address[](0));
        migrator = new Migrator(wbx, root);
    }

    function _claim(address who, uint256 amount) internal {
        FixtureTest.Leaf storage l = leafOf[who];
        vm.startPrank(who);
        old.approve(address(migrator), amount);
        migrator.claim(l.cap, amount, l.proof);
        vm.stopPrank();
    }

    function test_constructor_getters() public view {
        assertEq(address(migrator.OLD()), OLD);
        assertEq(address(migrator.WBX()), address(wbx));
        assertEq(migrator.MERKLE_ROOT(), root);
    }

    function test_constructor_zeroToken_reverts() public {
        vm.expectRevert(Migrator.InvalidToken.selector);
        new Migrator(WBX(address(0)), root);
    }

    function test_constructor_eoaToken_reverts() public {
        vm.expectRevert(Migrator.InvalidToken.selector);
        new Migrator(WBX(makeAddr("eoa")), root);
    }

    function test_constructor_zeroRoot_reverts() public {
        vm.expectRevert(Migrator.ZeroRoot.selector);
        new Migrator(wbx, bytes32(0));
    }

    /// Back-pointer: a WBX whose MIGRATOR is some other address rejects this Migrator at construction.
    function test_constructor_wrongMigrator_reverts() public {
        address x = makeAddr("notTheMigrator");
        WBX w = new WBX(safe, _vaultFor(address(this)), x, treeTotal, new address[](0));
        address next = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.expectRevert(abi.encodeWithSelector(Migrator.WrongMigrator.selector, next, x));
        new Migrator(w, root);
    }

    function test_claim_full_burnsAndMints() public {
        uint256 supply = old.totalSupply();
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.startPrank(alice);
        old.approve(address(migrator), 1000 ether);
        vm.expectEmit(address(migrator));
        emit Migrated(alice, 1000 ether, 1000 ether);
        migrator.claim(l.cap, 1000 ether, l.proof);
        vm.stopPrank();
        assertEq(old.balanceOf(alice), 0);
        assertEq(old.totalSupply(), supply - 1000 ether);
        assertEq(old.allowance(alice, address(migrator)), 0);
        assertEq(wbx.balanceOf(alice), 1000 ether);
        assertEq(migrator.claimed(alice), 1000 ether);
    }

    function test_claim_partial_accumulates() public {
        _claim(alice, 400 ether);
        vm.startPrank(alice);
        old.approve(address(migrator), 600 ether);
        vm.expectEmit(address(migrator));
        emit Migrated(alice, 600 ether, 1000 ether);
        migrator.claim(leafOf[alice].cap, 600 ether, leafOf[alice].proof);
        vm.stopPrank();
        assertEq(migrator.claimed(alice), 1000 ether);
    }

    function test_claim_overCap_reverts() public {
        _claim(alice, 400 ether);
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Migrator.ExceedsCap.selector, l.cap, 400 ether, 600 ether + 1));
        migrator.claim(l.cap, 600 ether + 1, l.proof);
    }

    function test_claim_maxAmount_revertsExceedsCap_notPanic() public {
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Migrator.ExceedsCap.selector, l.cap, 0, type(uint256).max));
        migrator.claim(l.cap, type(uint256).max, l.proof);
    }

    function test_claim_inflatedCap_reverts() public {
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.prank(alice);
        vm.expectRevert(Migrator.InvalidProof.selector);
        migrator.claim(l.cap + 1, 1, l.proof);
    }

    function test_claim_othersProof_reverts() public {
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.prank(bob);
        vm.expectRevert(Migrator.InvalidProof.selector);
        migrator.claim(l.cap, 1, l.proof);
    }

    function test_claim_zeroAmount_reverts() public {
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.prank(alice);
        vm.expectRevert(Migrator.ZeroAmount.selector);
        migrator.claim(l.cap, 0, l.proof);
    }

    function test_claim_noAllowance_revertsAtomically() public {
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.prank(alice);
        vm.expectRevert(bytes(""));
        migrator.claim(l.cap, 1 ether, l.proof);
        assertEq(migrator.claimed(alice), 0);
        assertEq(wbx.balanceOf(alice), 0);
    }

    function test_claim_soldAfterSnapshot_revertsAtomically() public {
        vm.prank(alice);
        old.transfer(bob, 1000 ether);
        FixtureTest.Leaf storage l = leafOf[alice];
        vm.startPrank(alice);
        old.approve(address(migrator), 1000 ether);
        vm.expectRevert(bytes(""));
        migrator.claim(l.cap, 1000 ether, l.proof);
        vm.stopPrank();
        assertEq(migrator.claimed(alice), 0);
        assertEq(old.allowance(alice, address(migrator)), 1000 ether);
    }

    function test_claim_blocked_reverts() public {
        vm.prank(safe);
        wbx.blockAccount(alice);
        vm.startPrank(alice);
        old.approve(address(migrator), 1 ether);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        migrator.claim(leafOf[alice].cap, 1 ether, leafOf[alice].proof);
        vm.stopPrank();
        assertEq(old.balanceOf(alice), 1000 ether);
    }

    // Emergency stop: WBX _update rejects a blocked _msgSender() on mint. Reversible: unblock and the same claim passes.
    function test_claim_migratorBlocked_thenUnblocked_resumes() public {
        vm.prank(safe);
        wbx.blockAccount(address(migrator));
        vm.startPrank(alice);
        old.approve(address(migrator), 1 ether);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, address(migrator)));
        migrator.claim(leafOf[alice].cap, 1 ether, leafOf[alice].proof);
        vm.stopPrank();
        assertEq(old.balanceOf(alice), 1000 ether);
        assertEq(migrator.claimed(alice), 0);

        vm.prank(safe);
        wbx.unblockAccount(address(migrator));
        vm.prank(alice);
        migrator.claim(leafOf[alice].cap, 1 ether, leafOf[alice].proof); // the same allowance, intact after the revert
        assertEq(wbx.balanceOf(alice), 1 ether);
        assertEq(old.balanceOf(alice), 999 ether);
        assertEq(migrator.claimed(alice), 1 ether);
    }

    // Pitfall 3: a leaf holder with headroom cannot spend a victim's allowance.
    function test_claim_cannotBurnVictimsAllowance() public {
        vm.prank(alice);
        old.approve(address(migrator), type(uint256).max);
        FixtureTest.Leaf storage c = leafOf[makeAddr("carol")];
        vm.prank(c.account); // carol has headroom but no allowance of her own
        vm.expectRevert(bytes(""));
        migrator.claim(c.cap, 1 ether, c.proof);
        assertEq(old.balanceOf(alice), 1000 ether);
    }

    function test_claim_oneWeiLeaf_and_mbCold1Full() public {
        _claim(bob, 1);
        _claim(MB_COLD_1, leafOf[MB_COLD_1].cap);
        assertEq(wbx.balanceOf(MB_COLD_1), leafOf[MB_COLD_1].cap);
        assertLe(wbx.totalSupply(), wbx.MAX_SUPPLY());
    }

    function testFuzz_claim_twoParts(uint256 a, uint256 b) public {
        uint256 cap = leafOf[alice].cap;
        a = bound(a, 1, cap);
        b = bound(b, 1, type(uint256).max);
        _claim(alice, a);
        vm.startPrank(alice);
        old.approve(address(migrator), b);
        if (b > cap - a) vm.expectRevert(abi.encodeWithSelector(Migrator.ExceedsCap.selector, cap, a, b));
        migrator.claim(cap, b, leafOf[alice].proof);
        vm.stopPrank();
        assertLe(migrator.claimed(alice), cap);
        assertEq(wbx.totalSupply() - (wbx.MAX_SUPPLY() - treeTotal), migrator.claimed(alice));
    }
}
