// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test} from "forge-std/Test.sol";
import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {WBXVaultFixture} from "./Fixture.t.sol";

/// Drives the real vault holding real WBX: every owner action, a treasury donation, the Safe's emergency block,
/// withdraws and locks signed for a beneficiary that may no longer be current, and the Safe's attempt to destroy
/// the blocked vault.
/// Each handler records a ghost only after the call succeeded, so a reverted (discarded) call leaves no trace.
contract ReserveVaultHandler is Test {
    WBX internal immutable WBX_;
    ReserveVault internal immutable VAULT;
    address internal immutable SAFE;
    address private constant OLD_TOKEN = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;
    address[] internal pool; // valid owner/beneficiary candidates (EOAs + the treasury Safe)

    mapping(address account => uint256) public initialBalance;
    mapping(address account => uint256) public received; // WBX that left the vault while `account` was the beneficiary
    uint256 public ghostWithdrawn;
    uint256 public ghostDonated;
    uint256 public ghostWithdraws;
    uint256 public ghostDonations;
    uint256 public ghostBeneficiaryChanges;
    mapping(address candidate => uint256) public forbiddenRefused; // setBeneficiary refused with InvalidBeneficiary(candidate)
    uint256 public ghostLocks;
    uint256 public ghostOwnerChanges;
    uint256 public ghostBlocks;
    uint256 public misdirected; // withdraws whose WBX did not land entirely on the beneficiary
    uint256 public renounced; // renounceOwnership calls that did not revert (must stay 0)
    bool public wasLocked;
    address public lockedBeneficiary;
    address public signedFor; // the beneficiary the last "signature" was made for
    uint256 public stalePaid; // stale-signature withdraws that did not revert (must stay 0)
    uint256 public staleLocked; // stale-signature locks that did not revert (must stay 0)
    uint256 public staleRejected; // stale withdraws/locks refused with exactly BeneficiaryMismatch(signed, current)
    uint256 public vaultDestroyed; // destroyBlackFunds(vault) calls that did not revert (must stay 0)
    uint256 public destroyRejected; // destroyBlackFunds(vault) refused with exactly CannotDestroyReserve(vault)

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

    /// Candidates for setBeneficiary: the pool plus the five values the vault must refuse.
    function _candidate(uint256 seed) internal view returns (address) {
        uint256 i = seed % (pool.length + 5);
        if (i < pool.length) return pool[i];
        uint256 k = i - pool.length;
        if (k == 0) return address(0);
        if (k == 1) return address(VAULT);
        if (k == 2) return address(WBX_);
        return k == 3 ? VAULT.MIGRATOR() : OLD_TOKEN;
    }

    function withdraw(uint256 amount) external {
        _withdraw(amount);
    }

    function _withdraw(uint256 amount) internal {
        address ben = VAULT.beneficiary();
        uint256 vaultBefore = WBX_.balanceOf(address(VAULT));
        uint256 benBefore = WBX_.balanceOf(ben);
        amount = bound(amount, 0, vaultBefore + 1); // 0 and +1 probe ZeroAmount and insufficient balance
        address owner_ = VAULT.owner(); // bound before the prank: the getter call would consume it
        vm.prank(owner_);
        VAULT.withdraw(amount, ben);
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
        try VAULT.setBeneficiary(next) {
            ++ghostBeneficiaryChanges;
        } catch (bytes memory ret) {
            if (keccak256(ret) == keccak256(abi.encodeWithSelector(ReserveVault.InvalidBeneficiary.selector, next))) {
                ++forbiddenRefused[next];
            }
        }
    }

    /// Gated: locking first would freeze setBeneficiary out of most runs and starve its ghost counter. Calls after
    /// the lock still probe that every further change and a second lock revert.
    function lockBeneficiary() external {
        if (ghostBeneficiaryChanges == 0 || ghostWithdraws == 0) return;
        address owner_ = VAULT.owner();
        address ben = VAULT.beneficiary(); // read before the prank: the getter call would consume it
        vm.prank(owner_);
        VAULT.lockBeneficiary(ben);
        wasLocked = true;
        lockedBeneficiary = VAULT.beneficiary();
        ++ghostLocks;
    }

    /// Remembers the current beneficiary, as a signer reviewing the vault would.
    function signForCurrent() external {
        signedFor = VAULT.beneficiary();
    }

    /// Executes a withdraw "signed" for `signedFor`. While it is still the beneficiary this is a plain withdraw
    /// (a revert is not swallowed); once it changed, the call must be refused and must never pay.
    function withdrawStale(uint256 amount) external {
        address signed = signedFor;
        address current = VAULT.beneficiary();
        if (signed == current) {
            _withdraw(amount);
            return;
        }
        amount = bound(amount, 1, WBX_.balanceOf(address(VAULT)) + 1);
        address owner_ = VAULT.owner();
        vm.prank(owner_);
        try VAULT.withdraw(amount, signed) {
            ++stalePaid;
        } catch (bytes memory ret) {
            if (_isMismatch(ret, signed, current)) ++staleRejected;
        }
    }

    /// Locks for `signedFor` once it is no longer the beneficiary: must be refused.
    function lockStale() external {
        address signed = signedFor;
        address current = VAULT.beneficiary();
        if (signed == current) return;
        address owner_ = VAULT.owner();
        vm.prank(owner_);
        try VAULT.lockBeneficiary(signed) {
            ++staleLocked;
        } catch (bytes memory ret) {
            if (_isMismatch(ret, signed, current)) ++staleRejected;
        }
    }

    /// The Safe blocks the vault (the precondition for destroying funds) and tries to destroy its balance.
    function destroyVault() external {
        if (!WBX_.isBlocked(address(VAULT))) {
            vm.prank(SAFE);
            WBX_.blockAccount(address(VAULT));
        }
        vm.prank(SAFE);
        try WBX_.destroyBlackFunds(address(VAULT)) {
            ++vaultDestroyed;
        } catch (bytes memory ret) {
            if (keccak256(ret) == keccak256(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, address(VAULT)))) {
                ++destroyRejected;
            }
        }
    }

    /// A rejection only counts when the revert is exactly BeneficiaryMismatch(signed, current).
    function _isMismatch(bytes memory ret, address signed, address current) private pure returns (bool) {
        return keccak256(ret)
            == keccak256(abi.encodeWithSelector(ReserveVault.BeneficiaryMismatch.selector, signed, current));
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
    address private constant OLD_TOKEN = 0xbB97e381F1d1e94ffa2A5844F6875e6146981009;

    WBX internal wbx;
    ReserveVault internal vault;
    ReserveVaultHandler internal handler;

    function setUp() public {
        address safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        address[] memory blocked = new address[](0);
        address migrator = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 2); // vault n, WBX n+1
        address v = _vaultFor(address(this));
        wbx = new WBX(safe, v, migrator, TREE_TOTAL, blocked);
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

    /// forge-config: default.invariant.depth = 384
    function invariant_staleSignatureNeverPays() public view {
        assertEq(handler.stalePaid(), 0, "a stale signature paid");
        assertEq(handler.staleLocked(), 0, "a stale signature locked");
    }

    /// forge-config: default.invariant.depth = 384
    function invariant_vaultNeverDestroyed() public view {
        assertEq(handler.vaultDestroyed(), 0, "the vault was destroyed");
    }

    /// The vault never accepts the five values it must refuse: zero, itself, the WBX, the Migrator, the old token.
    /// Both contracts agree on the Migrator, so the handler's Migrator candidate is the one the WBX knows.
    function invariant_beneficiaryNeverForbidden() public view {
        address b = vault.beneficiary();
        assertEq(vault.MIGRATOR(), wbx.MIGRATOR(), "vault and WBX disagree on the Migrator");
        assertTrue(
            b != address(0) && b != address(vault) && b != address(wbx) && b != vault.MIGRATOR() && b != wbx.MIGRATOR()
                && b != OLD_TOKEN,
            "a forbidden beneficiary was accepted"
        );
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

    /// Vacuity guard for the stale and destroy handlers: the refusals, the return of validity and the destroy
    /// guard are each reached deterministically.
    function test_staleAndDestroyHandlersReachTheirGuards() public {
        handler.setBeneficiary(1);
        handler.signForCurrent();
        handler.setBeneficiary(2);
        handler.withdrawStale(1 ether);
        handler.lockStale();
        assertGe(handler.staleRejected(), 2, "stale withdraw and lock refused");

        handler.setBeneficiary(1); // back to the signed beneficiary: the old signature is valid again
        uint256 withdrawsBefore = handler.ghostWithdraws();
        handler.withdrawStale(1 ether);
        assertGt(handler.ghostWithdraws(), withdrawsBefore, "valid again");

        handler.destroyVault();
        assertGt(handler.destroyRejected(), 0, "destroy refused");
        assertEq(handler.stalePaid() + handler.staleLocked() + handler.vaultDestroyed(), 0);
    }

    /// Vacuity guard for invariant_beneficiaryNeverForbidden: the handler tries each of the five forbidden values
    /// (seeds 5..9, after the five pool entries), each is refused with exactly InvalidBeneficiary, and a permitted
    /// address stays reachable.
    function test_handlerProbesEveryForbiddenBeneficiary() public {
        address[5] memory forbidden = [address(0), address(vault), address(wbx), vault.MIGRATOR(), OLD_TOKEN];
        address before = vault.beneficiary();
        for (uint256 i; i < forbidden.length; ++i) {
            handler.setBeneficiary(5 + i);
            assertEq(handler.forbiddenRefused(forbidden[i]), 1, "forbidden value not probed and refused");
        }
        assertEq(vault.beneficiary(), before, "a forbidden value was accepted");
        assertEq(handler.ghostBeneficiaryChanges(), 0, "nothing should have changed yet");
        handler.setBeneficiary(1);
        assertEq(handler.ghostBeneficiaryChanges(), 1, "permitted address unreachable");
        assertEq(vault.beneficiary(), handler.getPool()[1]);
    }
}
