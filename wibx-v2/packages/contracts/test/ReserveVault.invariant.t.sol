// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {WBXVaultFixture} from "./Fixture.t.sol";

/// Drives the real vault holding real WBX: every owner action, a treasury donation and the Safe's emergency block.
/// Each handler records a ghost only after the call succeeded, so a reverted (discarded) call leaves no trace.
contract ReserveVaultHandler is Test {
    WBX internal immutable WBX_;
    ReserveVault internal immutable VAULT;
    address internal immutable SAFE;
    address[] internal pool; // valid owner/beneficiary candidates (EOAs + the treasury Safe)

    mapping(address account => uint256) public initialBalance;
    mapping(address account => uint256) public received; // WBX that left the vault while `account` was the beneficiary
    uint256 public ghostWithdrawn;
    uint256 public ghostDonated;
    uint256 public ghostWithdraws;
    uint256 public ghostDonations;
    uint256 public ghostBeneficiaryChanges;
    uint256 public ghostLocks;
    uint256 public ghostOwnerChanges;
    uint256 public ghostBlocks;
    uint256 public misdirected; // withdraws whose WBX did not land entirely on the beneficiary
    uint256 public renounced; // renounceOwnership calls that did not revert (must stay 0)
    bool public wasLocked;
    address public lockedBeneficiary;

    constructor(WBX wbx, ReserveVault vault, address safe) {
        WBX_ = wbx;
        VAULT = vault;
        SAFE = safe;
        for (uint256 i = 0; i < 4; ++i) {
            pool.push(makeAddr(string.concat("pool", vm.toString(i))));
        }
        pool.push(safe);
        for (uint256 i = 0; i < pool.length; ++i) {
            initialBalance[pool[i]] = wbx.balanceOf(pool[i]);
        }
    }

    function getPool() external view returns (address[] memory) {
        return pool;
    }

    /// Candidates for setBeneficiary: the pool plus the three values the vault must refuse.
    function _candidate(uint256 seed) internal view returns (address) {
        uint256 i = seed % (pool.length + 3);
        if (i < pool.length) return pool[i];
        if (i == pool.length) return address(0);
        return i == pool.length + 1 ? address(VAULT) : address(WBX_);
    }

    function withdraw(uint256 amount) external {
        address ben = VAULT.beneficiary();
        uint256 vaultBefore = WBX_.balanceOf(address(VAULT));
        uint256 benBefore = WBX_.balanceOf(ben);
        amount = bound(amount, 0, vaultBefore + 1); // 0 and +1 probe ZeroAmount and insufficient balance
        address owner_ = VAULT.owner(); // bound before the prank: the getter call would consume it
        vm.prank(owner_);
        VAULT.withdraw(amount);
        ghostWithdrawn += amount;
        received[ben] += amount;
        ++ghostWithdraws;
        if (vaultBefore - WBX_.balanceOf(address(VAULT)) != amount || WBX_.balanceOf(ben) - benBefore != amount) {
            ++misdirected;
        }
    }

    function setBeneficiary(uint256 seed) external {
        address next = _candidate(seed);
        address owner_ = VAULT.owner();
        vm.prank(owner_);
        VAULT.setBeneficiary(next);
        ++ghostBeneficiaryChanges;
    }

    /// Gated: locking first would freeze setBeneficiary out of most runs and starve its ghost counter. Calls after
    /// the lock still probe that every further change and a second lock revert.
    function lockBeneficiary() external {
        if (ghostBeneficiaryChanges == 0 || ghostWithdraws == 0) return;
        address owner_ = VAULT.owner();
        vm.prank(owner_);
        VAULT.lockBeneficiary();
        wasLocked = true;
        lockedBeneficiary = VAULT.beneficiary();
        ++ghostLocks;
    }

    function transferOwnership(uint256 seed) external {
        address next = seed % 7 == 0 ? address(0) : pool[seed % pool.length]; // address(0) clears the proposal
        address owner_ = VAULT.owner();
        vm.prank(owner_);
        VAULT.transferOwnership(next);
    }

    function acceptOwnership() external {
        address pending = VAULT.pendingOwner();
        if (pending == address(0)) return; // msg.sender is never address(0); pranking it would fake an owner-less vault
        vm.prank(pending);
        VAULT.acceptOwnership();
        ++ghostOwnerChanges;
    }

    function renounceOwnership() external {
        address owner_ = VAULT.owner();
        vm.prank(owner_);
        try VAULT.renounceOwnership() {
            ++renounced;
        } catch {}
    }

    /// Anyone may add WBX to the vault; the treasury Safe is the only account that holds any.
    function donate(uint256 amount) external {
        amount = bound(amount, 1, WBX_.balanceOf(SAFE));
        vm.prank(SAFE);
        assertTrue(WBX_.transfer(address(VAULT), amount));
        ghostDonated += amount;
        ++ghostDonations;
    }

    /// The treasury Safe's emergency brake: a blocked vault cannot withdraw, whatever the owner wants.
    function blockVault() external {
        vm.prank(SAFE);
        WBX_.blockAccount(address(VAULT));
        ++ghostBlocks;
    }

    function unblockVault() external {
        vm.prank(SAFE);
        WBX_.unblockAccount(address(VAULT));
    }
}

contract ReserveVaultInvariantTest is WBXVaultFixture {
    uint256 internal constant MIGRATION = 12_000_000_000e18;
    uint256 internal constant RESERVE = 1_200_000_000e18;
    uint256 internal constant TREE_TOTAL = 6_000_000_000e18;

    WBX internal wbx;
    ReserveVault internal vault;
    ReserveVaultHandler internal handler;

    function setUp() public {
        address safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        address[] memory blocked = new address[](0);
        address v = _vaultFor(address(this));
        wbx = new WBX(safe, v, makeAddr("migrator"), TREE_TOTAL, blocked);
        vault = ReserveVault(v);
        handler = new ReserveVaultHandler(wbx, vault, safe);
        // The vault's owner is the fixture's: hand it to a pool member through the real two-step flow.
        address first = handler.getPool()[0];
        vm.prank(vault.owner());
        vault.transferOwnership(first);
        vm.prank(first);
        vault.acceptOwnership();
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_vaultOnlyPaysTheBeneficiary() public view {
        assertEq(handler.misdirected(), 0, "a withdraw missed the beneficiary");
        address[] memory pool = handler.getPool();
        for (uint256 i = 0; i < pool.length; ++i) {
            uint256 expected = handler.initialBalance(pool[i]) + handler.received(pool[i]);
            if (pool[i] == wbx.defaultAdmin()) expected -= handler.ghostDonated(); // the treasury Safe is the donor
            assertEq(wbx.balanceOf(pool[i]), expected, "WBX reached an account the vault never paid");
        }
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_reserveConserved() public view {
        assertEq(wbx.balanceOf(address(vault)) + handler.ghostWithdrawn(), RESERVE + handler.ghostDonated());
        assertEq(wbx.totalSupply(), 13_200_000_000e18 - TREE_TOTAL, "nothing minted or burned");
        assertEq(wbx.cap(), MIGRATION + RESERVE);
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_lockIsOneWay() public view {
        if (handler.wasLocked()) {
            assertTrue(vault.beneficiaryLocked(), "lock reopened");
            assertEq(vault.beneficiary(), handler.lockedBeneficiary(), "beneficiary moved after the lock");
        }
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_ownerNeverZero() public view {
        assertNotEq(vault.owner(), address(0));
        assertEq(handler.renounced(), 0, "renounceOwnership succeeded");
    }

    /// Vacuity guard, per run: at least one handler call changed state. (Per-handler > 0 per run is not a sound
    /// guard: a run can legitimately block the vault early and starve donations.)
    function afterInvariant() public view {
        assertGt(
            handler.ghostWithdraws() + handler.ghostDonations() + handler.ghostBeneficiaryChanges()
                + handler.ghostLocks() + handler.ghostOwnerChanges() + handler.ghostBlocks(),
            0,
            "no handler call succeeded"
        );
    }

    /// Vacuity guard, per handler: a scripted sequence in which every handler succeeds, so a ghost that can never
    /// move (a broken prank, a wrong bound) fails here deterministically instead of passing the invariants unseen.
    function test_everyHandlerCanSucceed() public {
        handler.withdraw(1 ether);
        handler.donate(1 ether);
        handler.setBeneficiary(1);
        handler.lockBeneficiary();
        handler.transferOwnership(2);
        handler.acceptOwnership();
        handler.blockVault();
        assertGt(handler.ghostWithdraws(), 0, "withdraw");
        assertGt(handler.ghostDonations(), 0, "donate");
        assertGt(handler.ghostBeneficiaryChanges(), 0, "setBeneficiary");
        assertGt(handler.ghostLocks(), 0, "lock");
        assertGt(handler.ghostOwnerChanges(), 0, "ownership");
        assertGt(handler.ghostBlocks(), 0, "block");
    }
}
