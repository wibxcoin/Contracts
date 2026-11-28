// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
// One Leaf struct project-wide: a second one breaks vm.parseJsonTypeArray in every suite.
import {FixtureTest, WBXVaultFixture} from "./Fixture.t.sol";

/// Real legacy token (solc 0.5.0) at a pinned block. Never install code at OLD here.
contract MigratorForkTest is WBXVaultFixture {
    uint256 internal constant N = 26438039;
    uint256 internal constant RECENT = 26440430; // latest finalized on 2026-11-18 07:25:11 UTC (Tenderly gateway); rehearse.sh forks here too
    string internal constant DEFAULT_RPC = "https://mainnet.gateway.tenderly.co";
    IERC20 internal constant OLD = IERC20(0xbB97e381F1d1e94ffa2A5844F6875e6146981009);
    uint256 internal constant OLD_SUPPLY_AT_N = 11751286309000000000000000000;
    address internal constant MB_COLD_1 = 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00;
    address internal constant BCH_HOLDER = 0xC1AB0c708aA638aD492D99383217C033f0eeaB95;
    address internal constant POOL_MANAGER = 0x000000000004444c5dc75cB358380D2e3dE08A90; // contract holder
    address internal constant EOA_7702 = 0x79aD858cDff50ca6728D2531894001F221e805c7;
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    address internal constant SINK = 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744;

    event Migrated(address indexed account, uint256 amount, uint256 totalClaimed);

    WBX internal wbx;
    Migrator internal migrator;
    address internal safe;
    uint256 internal treeTotal;
    mapping(address => FixtureTest.Leaf) internal leafOf;
    address[] internal accounts; // leaf accounts in file order

    function setUp() public {
        // MAINNET_RPC_URL, else the snapshot tool's ARCHIVE_RPC_URL, else the public gateway. An empty
        // variable counts as unset, like snapshot's `||`.
        string memory url = vm.envOr("MAINNET_RPC_URL", string(""));
        if (bytes(url).length == 0) url = vm.envOr("ARCHIVE_RPC_URL", string(""));
        vm.createSelectFork(bytes(url).length == 0 ? DEFAULT_RPC : url, N);
        string memory json = vm.readFile("./test/fixtures/fork-tree.json");
        FixtureTest.Leaf[] memory leaves = abi.decode(
            vm.parseJsonTypeArray(json, ".leaves", "Leaf(address account,uint256 cap,bytes32[] proof)"),
            (FixtureTest.Leaf[])
        );
        for (uint256 i = 0; i < leaves.length; ++i) {
            leafOf[leaves[i].account] = leaves[i];
            accounts.push(leaves[i].account);
        }

        safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        address[] memory blocked = new address[](2);
        blocked[0] = HACKER;
        blocked[1] = SINK;
        treeTotal = vm.parseJsonUint(json, ".treeTotal");
        wbx = _newWbx(safe, treeTotal, blocked);
        migrator = new Migrator(wbx, vm.parseJsonBytes32(json, ".root"));
        bytes32 role = wbx.MINTER_ROLE();
        vm.prank(safe);
        wbx.grantRole(role, address(migrator));
    }

    function _approve(address who, uint256 amount) internal {
        vm.prank(who);
        assertTrue(OLD.approve(address(migrator), amount));
    }

    function test_fork_leafCapsMatchBalanceAtN() public view {
        assertGt(address(OLD).code.length, 0);
        assertEq(OLD.totalSupply(), OLD_SUPPLY_AT_N); // anchors the fork to the real token at N
        assertEq(accounts.length, 6);
        for (uint256 i = 0; i < accounts.length; ++i) {
            assertEq(leafOf[accounts[i]].cap, OLD.balanceOf(accounts[i]));
        }
        assertEq(leafOf[SINK].account, address(0)); // excluded: no leaf
        assertEq(leafOf[HACKER].account, address(0));
    }

    function test_fork_mbCold1FullClaim() public {
        FixtureTest.Leaf storage l = leafOf[MB_COLD_1];
        uint256 supply = OLD.totalSupply();
        _approve(MB_COLD_1, l.cap);
        vm.expectEmit(address(migrator));
        emit Migrated(MB_COLD_1, l.cap, l.cap);
        vm.prank(MB_COLD_1);
        migrator.claim(l.cap, l.cap, l.proof);
        assertEq(OLD.balanceOf(MB_COLD_1), 0);
        assertEq(OLD.totalSupply(), supply - l.cap); // real burnFrom reduced supply
        assertEq(OLD.allowance(MB_COLD_1, address(migrator)), 0);
        assertEq(wbx.balanceOf(MB_COLD_1), l.cap);
        assertEq(migrator.claimed(MB_COLD_1), l.cap);
    }

    // A pranked contract approve proves the Migrator does not discriminate on code,
    // not that the contract itself can act (R2-01).
    function test_fork_partialThenRest_contractAnd7702Holders() public {
        address[2] memory who = [POOL_MANAGER, EOA_7702];
        for (uint256 i = 0; i < 2; ++i) {
            FixtureTest.Leaf storage l = leafOf[who[i]];
            uint256 half = l.cap / 2;
            _approve(who[i], l.cap);
            vm.prank(who[i]);
            migrator.claim(l.cap, half, l.proof);
            vm.prank(who[i]);
            migrator.claim(l.cap, l.cap - half, l.proof);
            assertEq(migrator.claimed(who[i]), l.cap);
            assertEq(wbx.balanceOf(who[i]), l.cap);
        }
    }

    function test_fork_everyLeafClaimsFull() public {
        uint256 supply = OLD.totalSupply();
        for (uint256 i = 0; i < accounts.length; ++i) {
            address a = accounts[i];
            FixtureTest.Leaf storage l = leafOf[a];
            _approve(a, l.cap);
            vm.prank(a);
            migrator.claim(l.cap, l.cap, l.proof);
            assertEq(migrator.claimed(a), l.cap);
            assertEq(wbx.balanceOf(a), l.cap);
        }
        assertEq(wbx.totalSupply(), wbx.MAX_SUPPLY()); // treasury + treeTotal + reserve == 13.2B exactly
        assertEq(OLD.totalSupply(), supply - treeTotal);
    }

    // BchApproval lets the BCH handler transferFrom without allowance, but burnFrom still needs one.
    function test_fork_bchHolder_noAllowance_revertsAtomically() public {
        FixtureTest.Leaf storage l = leafOf[BCH_HOLDER];
        uint256 supply = OLD.totalSupply();
        vm.prank(BCH_HOLDER);
        vm.expectRevert(bytes(""));
        migrator.claim(l.cap, 1 ether, l.proof);
        assertEq(migrator.claimed(BCH_HOLDER), 0);
        assertEq(wbx.balanceOf(BCH_HOLDER), 0);
        assertEq(OLD.totalSupply(), supply);
    }

    function test_fork_soldAfterN_revertsAtomically() public {
        FixtureTest.Leaf storage l = leafOf[BCH_HOLDER];
        vm.prank(BCH_HOLDER);
        assertTrue(OLD.transfer(makeAddr("buyer"), l.cap)); // tax is 0 at N
        _approve(BCH_HOLDER, l.cap);
        vm.prank(BCH_HOLDER);
        vm.expectRevert(bytes(""));
        migrator.claim(l.cap, l.cap, l.proof);
        assertEq(migrator.claimed(BCH_HOLDER), 0);
        assertEq(OLD.allowance(BCH_HOLDER, address(migrator)), l.cap); // approve kept: the burn rolled back
    }

    function test_fork_minterRevoked_rollsBackRealBurn() public {
        FixtureTest.Leaf storage l = leafOf[MB_COLD_1];
        bytes32 role = wbx.MINTER_ROLE();
        vm.prank(safe);
        wbx.revokeRole(role, address(migrator));
        uint256 supply = OLD.totalSupply();
        _approve(MB_COLD_1, l.cap);
        vm.prank(MB_COLD_1);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, address(migrator), role)
        );
        migrator.claim(l.cap, l.cap, l.proof);
        assertEq(OLD.balanceOf(MB_COLD_1), l.cap);
        assertEq(OLD.totalSupply(), supply);
        assertEq(OLD.allowance(MB_COLD_1, address(migrator)), l.cap);
        assertEq(migrator.claimed(MB_COLD_1), 0);
    }

    // Claims run after deploy, not at N: re-check the legacy approve -> burnFrom path at a recent block.
    // Bump RECENT before Phase 6 deploy (latest finalized via the RPC); the N tree still applies while
    // the holder's balance covers the claim.
    function test_forkRecent_notPaused_realApproveAndClaim() public {
        vm.makePersistent(address(wbx), address(migrator), safe); // locally deployed: survive the roll
        vm.rollFork(RECENT);
        assertEq(block.number, RECENT);
        assertFalse(Pausable(address(OLD)).paused()); // approve is whenNotPaused
        FixtureTest.Leaf storage l = leafOf[MB_COLD_1];
        uint256 amount = l.cap < OLD.balanceOf(MB_COLD_1) ? l.cap : OLD.balanceOf(MB_COLD_1);
        assertGt(amount, 0);
        uint256 supply = OLD.totalSupply();
        _approve(MB_COLD_1, amount);
        vm.prank(MB_COLD_1);
        migrator.claim(l.cap, amount, l.proof);
        assertEq(OLD.totalSupply(), supply - amount);
        assertEq(wbx.balanceOf(MB_COLD_1), amount);
    }

    // Both excluded addresses are in the generator input (FORK_HOLDERS) yet own no leaf. Each tries every
    // honest leaf's real proof, with that leaf's cap and with its own balance at N as the cap, after
    // approving the Migrator: a claim that only the missing leaf can stop.
    function test_fork_excludedHolders_cannotClaim() public {
        address[2] memory banned = [SINK, HACKER];
        for (uint256 b = 0; b < 2; ++b) {
            uint256 bal = OLD.balanceOf(banned[b]);
            _approve(banned[b], type(uint256).max);
            for (uint256 i = 0; i < accounts.length; ++i) {
                assertTrue(accounts[i] != banned[b]); // no leaf in fork-tree.json
                FixtureTest.Leaf storage l = leafOf[accounts[i]];
                uint256[2] memory caps = [l.cap, bal];
                for (uint256 c = 0; c < 2; ++c) {
                    vm.prank(banned[b]);
                    vm.expectRevert(Migrator.InvalidProof.selector);
                    migrator.claim(caps[c], 1, l.proof);
                }
            }
        }
        assertGt(OLD.balanceOf(SINK), 0); // SINK holds a real balance the burn would accept
    }
}
