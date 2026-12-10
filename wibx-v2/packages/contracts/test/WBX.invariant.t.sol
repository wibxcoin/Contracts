// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {WBXVaultFixture} from "./Fixture.t.sol";

contract WBXHandler is Test {
    WBX internal immutable WBX_;
    address internal immutable SAFE;
    address internal immutable MIGRATOR;
    address internal immutable VAULT;
    address[] internal actors;
    address[] internal keyed; // actors whose private key the handler holds, so it can sign permits for them
    mapping(address account => uint256) internal keyOf;
    mapping(address account => uint256) public frozenBalance;
    mapping(address owner => mapping(address spender => uint256)) public frozenAllowance;
    uint256 public ghostMints;
    uint256 public ghostTransfers;
    uint256 public ghostBlocks;
    uint256 public ghostDestroys;
    uint256 public ghostVaultDestroys; // destroyBlackFunds(VAULT) that went through: must stay 0
    uint256 public ghostStrangerMints; // mints by anyone but MIGRATOR that went through: must stay 0
    uint256 public ghostZeroApproves; // approve(x, 0) by an already blocked owner that went through
    uint256 public ghostZeroPermits; // zero-value permit for an already blocked owner that went through

    constructor(WBX wbx, address safe, address migrator, address vault, address[] memory initiallyBlocked) {
        WBX_ = wbx;
        SAFE = safe;
        MIGRATOR = migrator;
        VAULT = vault;
        for (uint256 i = 0; i < initiallyBlocked.length; ++i) {
            actors.push(initiallyBlocked[i]);
        }
        for (uint256 i = 0; i < 5; ++i) {
            (address a, uint256 k) = makeAddrAndKey(string.concat("actor", vm.toString(i)));
            actors.push(a);
            keyed.push(a);
            keyOf[a] = k;
        }
        actors.push(safe);
        actors.push(migrator);
        actors.push(vault); // holds the 1.2B reserve: in the actor set so balances sum to totalSupply
    }

    function getActors() external view returns (address[] memory) {
        return actors;
    }

    function _a(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function mint(uint256 to, uint256 amount) external {
        amount = bound(amount, 0, WBX_.MAX_SUPPLY() - WBX_.totalSupply() + 1);
        vm.prank(MIGRATOR);
        WBX_.mint(_a(to), amount);
        ++ghostMints;
    }

    /// Anyone but MIGRATOR (the Safe when asSafe) mints: always NotMigrator, so the ghost below is never reached.
    function strangerMint(uint256 who, uint256 to, uint256 amount, bool asSafe) external {
        address x = asSafe ? SAFE : _a(who);
        if (x == MIGRATOR) x = SAFE;
        vm.prank(x);
        WBX_.mint(_a(to), bound(amount, 1, type(uint128).max));
        ++ghostStrangerMints;
    }

    /// Same stranger mint inside a multicall: the delegatecall keeps msg.sender, so the gate holds inside the batch.
    function strangerMulticallMint(uint256 who, uint256 to, uint256 amount, bool asSafe) external {
        address x = asSafe ? SAFE : _a(who);
        if (x == MIGRATOR) x = SAFE;
        bytes[] memory c = new bytes[](1);
        c[0] = abi.encodeCall(WBX_.mint, (_a(to), bound(amount, 1, type(uint128).max)));
        vm.prank(x);
        WBX_.multicall(c);
        ++ghostStrangerMints;
    }

    function transfer(uint256 from, uint256 to, uint256 amount) external {
        address f = _a(from);
        amount = bound(amount, 0, WBX_.balanceOf(f));
        vm.prank(f);
        WBX_.transfer(_a(to), amount);
        ++ghostTransfers;
    }

    function approve(uint256 owner_, uint256 spender, uint256 amount) external {
        if (amount % 2 == 0) amount = type(uint256).max; // _spendAllowance skips _approve for it
        vm.prank(_a(owner_));
        WBX_.approve(_a(spender), amount);
    }

    function transferFrom(uint256 spender, uint256 from, uint256 to, uint256 amount) external {
        address f = _a(from);
        amount = bound(amount, 0, WBX_.balanceOf(f));
        vm.prank(_a(spender));
        WBX_.transferFrom(f, _a(to), amount);
    }

    function blockAccount(uint256 a) external {
        address x = _a(a);
        if (x == MIGRATOR) return; // a blocked MIGRATOR would starve the mint ghost for the rest of the run
        vm.prank(SAFE);
        WBX_.blockAccount(x);
        _freeze(x);
        ++ghostBlocks;
    }

    /// Snapshot of what a blocked account holds and has granted at the moment of the block.
    function _freeze(address x) internal {
        frozenBalance[x] = WBX_.balanceOf(x);
        for (uint256 i = 0; i < actors.length; ++i) {
            frozenAllowance[x][actors[i]] = WBX_.allowance(x, actors[i]);
        }
    }

    function approveZero(uint256 owner_, uint256 spender) external {
        address o = _a(owner_);
        bool wasBlocked = WBX_.isBlocked(o);
        vm.prank(o);
        WBX_.approve(_a(spender), 0);
        if (wasBlocked) ++ghostZeroApproves;
    }

    function permitZero(uint256 ownerSeed, uint256 spender, uint256 relayer) external {
        if (_permit(ownerSeed, spender, relayer, 0)) ++ghostZeroPermits;
    }

    function permitPositive(uint256 ownerSeed, uint256 spender, uint256 relayer, uint256 amount) external {
        _permit(ownerSeed, spender, relayer, bound(amount, 1, type(uint256).max));
    }

    /// Signs a permit for one of the keyed actors and sends it from `relayer`. Returns whether the owner was blocked.
    function _permit(uint256 ownerSeed, uint256 spender, uint256 relayer, uint256 amount)
        internal
        returns (bool wasBlocked)
    {
        address o = keyed[ownerSeed % keyed.length];
        address sp = _a(spender);
        wasBlocked = WBX_.isBlocked(o);
        bytes32 typehash =
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
        bytes32 sh = keccak256(abi.encode(typehash, o, sp, amount, WBX_.nonces(o), block.timestamp));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(keyOf[o], keccak256(abi.encodePacked("\x19\x01", WBX_.DOMAIN_SEPARATOR(), sh)));
        vm.prank(_a(relayer)); // after every getter: a getter between prank and permit would consume the prank
        WBX_.permit(o, sp, amount, block.timestamp, v, r, s);
    }

    function unblockAccount(uint256 a) external {
        vm.prank(SAFE);
        WBX_.unblockAccount(_a(a));
    }

    function destroy(uint256 a) external {
        address x = _a(a);
        vm.prank(SAFE);
        WBX_.destroyBlackFunds(x);
        frozenBalance[x] = 0;
        ++ghostDestroys;
        if (x == VAULT) ++ghostVaultDestroys;
    }

    /// Targets the reserve vault, blocked first or not. A call that passes would be a violation; a revert drops the
    /// whole call (block included) under fail_on_revert = false.
    function destroyVault(bool blockFirst) external {
        if (blockFirst && !WBX_.isBlocked(VAULT)) {
            vm.prank(SAFE);
            WBX_.blockAccount(VAULT);
            _freeze(VAULT);
        }
        vm.prank(SAFE);
        WBX_.destroyBlackFunds(VAULT);
        frozenBalance[VAULT] = 0;
        ++ghostVaultDestroys;
    }
}

contract WBXInvariantTest is WBXVaultFixture {
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    address internal constant SINK = 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744;

    WBX internal wbx;
    WBXHandler internal handler;
    address internal vault;

    function setUp() public {
        address safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        address migrator = makeAddr("migrator");
        address[] memory blocked = new address[](2);
        blocked[0] = HACKER;
        blocked[1] = SINK;
        vault = _vaultFor(address(this));
        wbx = new WBX(safe, vault, migrator, 6_000_000_000e18, blocked);
        handler = new WBXHandler(wbx, safe, migrator, vault, blocked);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_totalSupplyNeverExceedsCap() public view {
        assertLe(wbx.totalSupply(), wbx.MAX_SUPPLY());
        assertEq(wbx.cap(), 13_200_000_000e18); // 12B + 1.2B, independent literal
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_blockedBalanceFrozen() public view {
        address[] memory actors = handler.getActors();
        for (uint256 i = 0; i < actors.length; ++i) {
            if (wbx.isBlocked(actors[i])) assertEq(wbx.balanceOf(actors[i]), handler.frozenBalance(actors[i]));
        }
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_blockedAllowanceNeverGrows() public view {
        address[] memory actors = handler.getActors();
        for (uint256 i = 0; i < actors.length; ++i) {
            if (!wbx.isBlocked(actors[i])) continue;
            for (uint256 j = 0; j < actors.length; ++j) {
                assertLe(wbx.allowance(actors[i], actors[j]), handler.frozenAllowance(actors[i], actors[j]));
            }
        }
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_balancesSumToSupply() public view {
        address[] memory actors = handler.getActors();
        uint256 sum;
        for (uint256 i = 0; i < actors.length; ++i) {
            sum += wbx.balanceOf(actors[i]);
        }
        assertEq(sum, wbx.totalSupply());
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_onlyMigratorMints() public view {
        assertEq(handler.ghostStrangerMints(), 0, "a non-MIGRATOR mint succeeded");
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_reserveNeverDestroyed() public view {
        assertEq(handler.ghostVaultDestroys(), 0, "the reserve vault was destroyed");
    }

    /// Vacuity guard, per run: at least one state-changing handler call succeeded.
    function afterInvariant() public view {
        assertGt(
            handler.ghostMints() + handler.ghostTransfers() + handler.ghostBlocks() + handler.ghostDestroys(),
            0,
            "no handler call succeeded"
        );
    }

    /// Vacuity guard, per handler: a scripted sequence where mint, transfer, block and destroy all succeed.
    function test_everyHandlerCanSucceed() public {
        handler.mint(2, 1 ether); // actor 2 is the first non-blocked actor
        handler.transfer(2, 3, 1 ether);
        handler.blockAccount(4);
        handler.destroy(4);
        assertGt(handler.ghostMints(), 0, "mint");
        assertGt(handler.ghostTransfers(), 0, "transfer");
        assertGt(handler.ghostBlocks(), 0, "block");
        assertGt(handler.ghostDestroys(), 0, "destroy");
    }

    /// Vacuity guard for the zero-value path: a blocked owner zeroes an allowance by approve and by permit, and a
    /// positive permit for the same owner reverts.
    function test_zeroPathHandlersCanSucceed() public {
        address[] memory actors = handler.getActors();
        handler.approve(2, 3, 5);
        handler.blockAccount(2);
        handler.approveZero(2, 3);
        handler.permitZero(0, 3, 0); // owner actor0, relayer HACKER (blocked)
        assertGt(handler.ghostZeroApproves(), 0, "approveZero");
        assertGt(handler.ghostZeroPermits(), 0, "permitZero");
        assertEq(wbx.allowance(actors[2], actors[3]), 0);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, actors[2]));
        handler.permitPositive(0, 3, 0, 1);
    }

    /// Vacuity guard for the vault path: every handler that targets the reserve vault reaches the guard, not an earlier
    /// revert, with the vault blocked first, unblocked, or blocked by the plain block handler.
    function test_vaultDestroyReachesGuard() public {
        assertEq(handler.getActors()[9], vault);
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, vault));
        handler.destroyVault(true);
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, vault));
        handler.destroyVault(false);
        handler.blockAccount(9);
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, vault));
        handler.destroy(9);
        assertEq(handler.ghostVaultDestroys(), 0);
    }
}
