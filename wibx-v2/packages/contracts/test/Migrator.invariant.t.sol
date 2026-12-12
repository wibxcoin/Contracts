// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {OldWBXMock} from "./mocks/OldWBXMock.sol";
// FixtureTest.Leaf is the one tree.json schema: a second struct named Leaf makes parseJsonTypeArray ambiguous.
import {FixtureTest, WBXVaultFixture} from "./Fixture.t.sol";

string constant LEAF = "Leaf(address account,uint256 cap,bytes32[] proof)";

contract MigratorHandler is Test {
    OldWBXMock internal immutable OLD_;
    WBX internal immutable WBX_;
    Migrator internal immutable MIGRATOR;
    address internal immutable SAFE;
    address internal immutable STRANGER;
    FixtureTest.Leaf[] internal leaves;

    uint256 public ghostMinted;
    uint256 public ghostBurned;
    uint256 public ghostDestroyed; // WBX burned by the Safe through destroyBlackFunds

    // Leaves are parsed here: passing Leaf[] memory into the constructor is stack-too-deep.
    constructor(OldWBXMock old, WBX wbx, Migrator migrator, address safe) {
        OLD_ = old;
        WBX_ = wbx;
        MIGRATOR = migrator;
        SAFE = safe;
        STRANGER = makeAddr("stranger");
        string memory json = vm.readFile("./test/fixtures/tree.json");
        FixtureTest.Leaf[] memory l =
            abi.decode(vm.parseJsonTypeArray(json, ".leaves", LEAF), (FixtureTest.Leaf[]));
        for (uint256 i = 0; i < l.length; ++i) {
            leaves.push(l[i]);
        }
    }

    function leafCount() external view returns (uint256) {
        return leaves.length;
    }

    function leafAt(uint256 i) external view returns (address, uint256) {
        return (leaves[i].account, leaves[i].cap);
    }

    function claim(uint256 who, uint256 amount, uint8 mode) external {
        FixtureTest.Leaf storage l = leaves[who % leaves.length];
        uint256 cap = mode == 1 ? l.cap + 1 : l.cap; // mode 1 probes InvalidProof
        // Bound by legacy balance, not remaining cap: a leaf that received extra legacy WBX probes ExceedsCap.
        amount = bound(amount, 0, OLD_.balanceOf(l.account) + 1);
        uint256 oldSupply = OLD_.totalSupply();
        uint256 newSupply = WBX_.totalSupply();
        if (mode != 2) {
            vm.prank(l.account);
            OLD_.approve(address(MIGRATOR), amount); // mode 2 relies on the approve() handler
        }
        // vm.prank, not startPrank: a reverting claim would leave a startPrank active and poison later calls.
        vm.prank(l.account);
        MIGRATOR.claim(cap, amount, l.proof);
        ghostBurned += oldSupply - OLD_.totalSupply();
        ghostMinted += WBX_.totalSupply() - newSupply;
    }

    /// Success-biased claim (keeps the ghosts non-vacuous): the first leaf from `who` on that has legacy WBX and
    /// remaining cap claims a valid partial amount. Bails out when no leaf can, or while the Migrator is blocked.
    function claimValid(uint256 who, uint256 amount) external {
        if (WBX_.isBlocked(address(MIGRATOR))) return;
        for (uint256 k = 0; k < leaves.length; ++k) {
            FixtureTest.Leaf storage l = leaves[(who + k) % leaves.length];
            uint256 room = l.cap - MIGRATOR.claimed(l.account);
            uint256 balance = OLD_.balanceOf(l.account);
            uint256 max = room < balance ? room : balance;
            if (max == 0 || WBX_.isBlocked(l.account)) continue;
            amount = bound(amount, 1, max);
            uint256 oldSupply = OLD_.totalSupply();
            uint256 newSupply = WBX_.totalSupply();
            vm.prank(l.account);
            OLD_.approve(address(MIGRATOR), amount);
            vm.prank(l.account);
            MIGRATOR.claim(l.cap, amount, l.proof);
            ghostBurned += oldSupply - OLD_.totalSupply();
            ghostMinted += WBX_.totalSupply() - newSupply;
            return;
        }
    }

    function approve(uint256 who, uint256 amount) external {
        vm.prank(leaves[who % leaves.length].account);
        OLD_.approve(address(MIGRATOR), amount);
    }

    function transferOld(uint256 from, uint256 to, uint256 amount) external {
        address f = leaves[from % leaves.length].account;
        address t = to % 4 == 0 ? STRANGER : leaves[to % leaves.length].account; // legacy WBX bought after N
        amount = bound(amount, 0, OLD_.balanceOf(f)); // before the prank: a view call would consume it
        vm.prank(f);
        OLD_.transfer(t, amount);
    }

    function strangerClaim(uint256 who, uint256 amount) external {
        FixtureTest.Leaf storage l = leaves[who % leaves.length];
        amount = bound(amount, 1, OLD_.balanceOf(STRANGER) + 1);
        vm.prank(STRANGER);
        OLD_.approve(address(MIGRATOR), amount); // a real approve: only the proof check stops this claim
        vm.prank(STRANGER);
        MIGRATOR.claim(l.cap, amount, l.proof); // always InvalidProof
    }

    /// A stranger (or the Safe) mints directly: always NotMigrator. A success would break invariant_supplyEquation.
    function strangerMint(uint256 amount, bool asSafe) external {
        vm.prank(asSafe ? SAFE : STRANGER);
        WBX_.mint(STRANGER, bound(amount, 1, type(uint128).max));
    }

    /// Same stranger mint inside a multicall: the delegatecall keeps msg.sender, so the gate holds inside the batch.
    function strangerMulticallMint(uint256 amount, bool asSafe) external {
        bytes[] memory c = new bytes[](1);
        c[0] = abi.encodeCall(WBX_.mint, (STRANGER, bound(amount, 1, type(uint128).max)));
        vm.prank(asSafe ? SAFE : STRANGER);
        WBX_.multicall(c);
    }

    /// The Safe's only brake on claims: block the Migrator (every mint reverts AccountBlocked), unblock to resume.
    function toggleMigratorBlock(bool blockIt) external {
        vm.prank(SAFE);
        if (blockIt) WBX_.blockAccount(address(MIGRATOR));
        else WBX_.unblockAccount(address(MIGRATOR));
    }

    /// The Safe blocks a holder (if not already) and burns their WBX: the supply drops, the cap headroom grows.
    function destroy(uint256 who) external {
        address a = leaves[who % leaves.length].account;
        uint256 balance = WBX_.balanceOf(a);
        if (balance == 0) return; // nothing to burn: not a destroy, no ghost
        if (!WBX_.isBlocked(a)) {
            vm.prank(SAFE);
            WBX_.blockAccount(a);
        }
        vm.prank(SAFE);
        WBX_.destroyBlackFunds(a);
        ghostDestroyed += balance;
    }

    function toggleBlock(uint256 who, bool blockIt) external {
        address a = leaves[who % leaves.length].account;
        vm.prank(SAFE);
        if (blockIt) WBX_.blockAccount(a);
        else WBX_.unblockAccount(a);
    }
}

contract MigratorInvariantTest is WBXVaultFixture {
    address internal constant OLD = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;

    OldWBXMock internal old;
    WBX internal wbx;
    Migrator internal migrator;
    MigratorHandler internal handler;
    uint256 internal treeTotal;
    uint256 internal baseline; // totalSupply right after the constructor: treasury + reserve
    uint256 internal oldStart;

    function setUp() public {
        string memory json = vm.readFile("./test/fixtures/tree.json");
        FixtureTest.Leaf[] memory leaves =
            abi.decode(vm.parseJsonTypeArray(json, ".leaves", LEAF), (FixtureTest.Leaf[]));
        vm.etch(OLD, address(new OldWBXMock()).code);
        old = OldWBXMock(OLD);
        for (uint256 i = 0; i < leaves.length; ++i) {
            old.mint(leaves[i].account, leaves[i].cap);
        }
        oldStart = old.totalSupply();
        address safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        treeTotal = vm.parseJsonUint(json, ".treeTotal");
        bytes32 root = vm.parseJsonBytes32(json, ".root");
        wbx = _newWbx(safe, treeTotal, new address[](0));
        migrator = new Migrator(wbx, root); // right after the WBX: the nonce its MIGRATOR was pinned to
        baseline = wbx.totalSupply();
        handler = new MigratorHandler(old, wbx, migrator, safe);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_supplyCap() public view {
        assertLe(wbx.totalSupply(), wbx.MAX_SUPPLY());
        assertEq(wbx.cap(), 13_200_000_000e18); // 12B + 1.2B, independent literal
    }

    /// The Migrator's headroom is exactly what the tree has not claimed, plus what the Safe destroyed.
    /// forge-config: default.invariant.depth = 384
    function invariant_capHeadroom() public view {
        uint256 sum;
        for (uint256 i = 0; i < handler.leafCount(); ++i) {
            (address a,) = handler.leafAt(i);
            sum += migrator.claimed(a);
        }
        assertEq(wbx.cap() - wbx.totalSupply(), treeTotal - sum + handler.ghostDestroyed(), "headroom drifted");
    }

    /// TOK-12's real ceiling: supply = reserve + treasury + Σclaimed − destroyed, with Σclaimed within the tree.
    /// forge-config: default.invariant.depth = 384
    function invariant_supplyEquation() public view {
        uint256 sum; // Σclaimed
        for (uint256 i = 0; i < handler.leafCount(); ++i) {
            (address a, uint256 cap) = handler.leafAt(i);
            assertLe(migrator.claimed(a), cap, "claimed > cap");
            sum += migrator.claimed(a);
        }
        assertEq(
            wbx.totalSupply(),
            wbx.RESERVE_SUPPLY() + (wbx.MIGRATION_SUPPLY() - treeTotal) + sum - handler.ghostDestroyed(),
            "supply equation"
        );
        assertLe(sum, treeTotal, "sum(claimed) > treeTotal");
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_burnedEqualsMinted() public view {
        assertEq(handler.ghostBurned(), handler.ghostMinted(), "ghost burned != minted");
        assertEq(
            oldStart - old.totalSupply(), wbx.totalSupply() + handler.ghostDestroyed() - baseline, "legacy drop != minted"
        );
    }

    /// Vacuity guard, per run: at least one claim minted. (Per-handler guards per run are not sound: a run can
    /// legitimately block the Migrator early and starve every claim.)
    function afterInvariant() public view {
        assertGt(handler.ghostMinted() + handler.ghostDestroyed(), 0, "no claim or destroy succeeded");
        assertEq(handler.ghostBurned(), handler.ghostMinted());
    }

    /// Vacuity guard, per handler: a scripted sequence where claim, claimValid and destroy all succeed.
    function test_everyHandlerCanSucceed() public {
        handler.claim(0, 1 ether, 0);
        uint256 afterClaim = handler.ghostMinted();
        assertGt(afterClaim, 0, "claim");
        handler.claimValid(0, 1 ether);
        assertGt(handler.ghostMinted(), afterClaim, "claimValid");
        handler.destroy(0);
        assertGt(handler.ghostDestroyed(), 0, "destroy");
    }
}
