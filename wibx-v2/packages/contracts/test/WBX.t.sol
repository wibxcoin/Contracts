// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Test, Vm} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {
    IAccessControlDefaultAdminRules
} from "@openzeppelin/contracts/access/extensions/IAccessControlDefaultAdminRules.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20Capped} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Capped.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {WBX} from "../src/WBX.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {WBXVaultFixture} from "./Fixture.t.sol";

contract WBXTest is WBXVaultFixture {
    address internal constant HACKER = 0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478;
    address internal constant SINK = 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744;
    uint256 internal constant TREE_TOTAL = 1_000 ether;
    uint256 internal constant MIGRATION = 12_000_000_000e18;
    uint256 internal constant RESERVE = 1_200_000_000e18;
    uint256 internal constant MAX = MIGRATION + RESERVE;

    WBX internal wbx;
    ReserveVault internal vault;
    address internal safe;
    address internal deployer;
    address internal alice;
    uint256 internal alicePk;
    address internal bob;
    address internal carol;
    address internal migrator;

    function setUp() public {
        safe = makeAddr("safe");
        vm.etch(safe, hex"00");
        deployer = makeAddr("deployer");
        (alice, alicePk) = makeAddrAndKey("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        migrator = makeAddr("migrator");
        address v = _vaultFor(deployer);
        vm.prank(deployer);
        wbx = new WBX(safe, v, migrator, TREE_TOTAL, _list2(HACKER, SINK));
        vault = ReserveVault(v);
    }

    function _list2(address a, address b) internal pure returns (address[] memory l) {
        l = new address[](2);
        l[0] = a;
        l[1] = b;
    }

    function test_metadata() public view {
        assertEq(wbx.name(), "WiBX Utility Token");
        assertEq(wbx.symbol(), "WBX");
        assertEq(wbx.decimals(), 18);
        assertEq(wbx.MAX_SUPPLY(), MAX);
        assertEq(wbx.cap(), wbx.MAX_SUPPLY());
        (, string memory name, string memory version,,,,) = wbx.eip712Domain();
        assertEq(name, "WiBX Utility Token");
        assertEq(version, "1");
    }

    function test_constructor_rolesAndTreasury() public view {
        bytes32[3] memory roles = [wbx.DEFAULT_ADMIN_ROLE(), wbx.BLOCKLISTER_ROLE(), wbx.DESTROYER_ROLE()];
        assertEq(wbx.defaultAdmin(), safe);
        assertEq(wbx.defaultAdminDelay(), 2 days);
        assertEq(wbx.MIGRATOR(), migrator);
        assertEq(wbx.RESERVE_VAULT(), address(vault));
        assertTrue(wbx.hasRole(roles[0], safe));
        assertTrue(wbx.hasRole(roles[1], safe));
        assertTrue(wbx.hasRole(roles[2], safe));
        assertEq(wbx.balanceOf(safe), MIGRATION - TREE_TOTAL);
        assertEq(wbx.balanceOf(address(vault)), RESERVE);
        assertEq(wbx.totalSupply(), MAX - TREE_TOTAL);
        for (uint256 i = 0; i < roles.length; ++i) {
            assertFalse(wbx.hasRole(roles[i], deployer));
        }
        assertEq(wbx.balanceOf(deployer), 0);
    }

    function test_constructor_incidentAddressesBlocked() public {
        vm.recordLogs();
        WBX fresh = _newWbx(safe, TREE_TOTAL, _list2(HACKER, SINK));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 sig = keccak256("Blocked(address)");
        address[2] memory want = [HACKER, SINK];
        uint256 n;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter == address(fresh) && logs[i].topics[0] == sig) {
                assertLt(n, 2);
                assertEq(logs[i].topics[1], bytes32(uint256(uint160(want[n]))));
                ++n;
            }
        }
        assertEq(n, 2);
        assertTrue(fresh.isBlocked(HACKER));
        assertTrue(fresh.isBlocked(SINK));
    }

    function test_constructor_treeTotalEqualsCap_mintsNothing() public {
        WBX fresh = _newWbx(safe, MIGRATION, _list2(HACKER, SINK));
        assertEq(fresh.totalSupply(), RESERVE); // no treasury, the reserve is still minted
        assertEq(fresh.balanceOf(safe), 0);
    }

    function test_transfer_toBlocked_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, HACKER));
        vm.prank(safe);
        wbx.transfer(HACKER, 1);
    }

    // --- constructor validation ---

    function test_constructor_zeroMigrator_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(WBX.MigratorZero.selector);
        new WBX(safe, v, address(0), TREE_TOTAL, l);
    }

    /// The Safe has code: the identity check comes first, so the error names the Safe, not the code.
    function test_constructor_migratorIsSafe_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(WBX.MigratorIsSafe.selector);
        new WBX(safe, v, safe, TREE_TOTAL, l);
    }

    function test_constructor_migratorIsReserve_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(WBX.MigratorIsReserve.selector);
        new WBX(safe, v, v, TREE_TOTAL, l);
    }

    /// MIGRATOR is the Migrator's future CREATE address: any code there already means a wrong prediction.
    function test_constructor_migratorHasCode_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(abi.encodeWithSelector(WBX.MigratorHasCode.selector, address(wbx)));
        new WBX(safe, v, address(wbx), TREE_TOTAL, l);
    }

    function test_constructor_migratorInList_reverts() public {
        address[] memory l = _list2(HACKER, migrator);
        address v = _vaultFor(address(this));
        vm.expectRevert(abi.encodeWithSelector(WBX.MigratorInitiallyBlocked.selector, migrator));
        new WBX(safe, v, migrator, TREE_TOTAL, l);
    }

    function test_constructor_zeroSafe_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControlDefaultAdminRules.AccessControlInvalidDefaultAdmin.selector, address(0)
            )
        );
        new WBX(address(0), v, migrator, TREE_TOTAL, l);
    }

    function test_constructor_safeWithoutCode_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(abi.encodeWithSelector(WBX.SafeHasNoCode.selector, bob));
        new WBX(bob, v, migrator, TREE_TOTAL, l);
    }

    function test_constructor_treeTotalOverMigrationSupply_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(abi.encodeWithSelector(WBX.TreeTotalExceedsMigrationSupply.selector, MIGRATION + 1, MIGRATION));
        new WBX(safe, v, migrator, MIGRATION + 1, l);
    }

    function test_constructor_zeroTreeTotal_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address v = _vaultFor(address(this));
        vm.expectRevert(WBX.ZeroTreeTotal.selector);
        new WBX(safe, v, migrator, 0, l);
    }

    function test_constructor_safeInList_reverts() public {
        address[] memory l = _list2(HACKER, safe);
        address v = _vaultFor(address(this));
        vm.expectRevert(abi.encodeWithSelector(WBX.SafeInitiallyBlocked.selector, safe));
        new WBX(safe, v, migrator, TREE_TOTAL, l);
    }

    function test_constructor_zeroInList_reverts() public {
        address[] memory l = _list2(HACKER, address(0));
        address v = _vaultFor(address(this));
        vm.expectRevert(WBX.ZeroAddressBlock.selector);
        new WBX(safe, v, migrator, TREE_TOTAL, l);
    }

    function test_constructor_duplicateInList_reverts() public {
        address[] memory l = new address[](3);
        l[0] = HACKER;
        l[1] = SINK;
        l[2] = HACKER;
        address v = _vaultFor(address(this));
        vm.expectRevert(abi.encodeWithSelector(WBX.AlreadyBlocked.selector, HACKER));
        new WBX(safe, v, migrator, TREE_TOTAL, l);
    }

    // --- reserve vault guards (TOK-08) ---

    function test_constructor_vaultWithoutCode_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        vm.expectRevert(abi.encodeWithSelector(WBX.ReserveHasNoCode.selector, bob));
        new WBX(safe, bob, migrator, TREE_TOTAL, l);
    }

    function test_constructor_vaultWrongToken_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address elsewhere = makeAddr("elsewhere");
        ReserveVault other = new ReserveVault(IERC20(elsewhere), makeAddr("vaultOwner"), VAULT_BENEFICIARY, migrator);
        vm.expectRevert(abi.encodeWithSelector(WBX.ReserveWrongToken.selector, address(other), elsewhere));
        new WBX(safe, address(other), migrator, TREE_TOTAL, l);
    }

    function test_constructor_vaultInList_reverts() public {
        address v = _vaultFor(address(this));
        address[] memory l = _list2(HACKER, v);
        vm.expectRevert(abi.encodeWithSelector(WBX.ReserveInitiallyBlocked.selector, v));
        new WBX(safe, v, migrator, TREE_TOTAL, l);
    }

    /// Code but no TOKEN() getter (the Safe's 0x00 runtime): the typed call's empty return fails to decode.
    function test_constructor_vaultWithoutTokenGetter_reverts() public {
        address[] memory l = _list2(HACKER, SINK);
        address noGetter = makeAddr("noGetter");
        vm.etch(noGetter, hex"00");
        vm.expectRevert();
        new WBX(safe, noGetter, migrator, TREE_TOTAL, l);
    }

    // --- supply split (TOK-06/07) ---

    /// Any valid tree: the vault holds exactly the reserve, the Safe the rest of the 12B, and the headroom is the tree.
    function testFuzz_constructor_supplySplit(uint256 treeTotal) public {
        treeTotal = bound(treeTotal, 1, MIGRATION);
        address v = _vaultFor(address(this));
        WBX fresh = new WBX(safe, v, migrator, treeTotal, _list2(HACKER, SINK));
        assertEq(fresh.balanceOf(v), RESERVE);
        assertEq(fresh.balanceOf(safe), MIGRATION - treeTotal);
        assertEq(fresh.totalSupply(), MAX - treeTotal);
        assertEq(fresh.cap() - fresh.totalSupply(), treeTotal);
    }

    function test_constructor_supplySplit() public view {
        assertEq(wbx.MIGRATION_SUPPLY(), MIGRATION);
        assertEq(wbx.RESERVE_SUPPLY(), RESERVE);
        assertEq(wbx.MAX_SUPPLY(), wbx.MIGRATION_SUPPLY() + wbx.RESERVE_SUPPLY());
        assertEq(wbx.cap(), MAX);
        assertEq(wbx.balanceOf(address(vault)), RESERVE);
        assertEq(wbx.balanceOf(safe), MIGRATION - TREE_TOTAL);
        assertEq(wbx.totalSupply(), MAX - TREE_TOTAL);
        assertEq(wbx.cap() - wbx.totalSupply(), TREE_TOTAL); // the Migrator's headroom, unchanged
        assertEq(address(vault.TOKEN()), address(wbx));
    }

    // --- admin rules ---

    function test_admin_grantDefaultAdmin_reverts() public {
        bytes32 adminRole = wbx.DEFAULT_ADMIN_ROLE();
        vm.expectRevert(IAccessControlDefaultAdminRules.AccessControlEnforcedDefaultAdminRules.selector);
        vm.prank(safe);
        wbx.grantRole(adminRole, bob);
        vm.expectRevert(IAccessControlDefaultAdminRules.AccessControlEnforcedDefaultAdminRules.selector);
        vm.prank(safe);
        wbx.revokeRole(adminRole, safe);
    }

    function test_admin_twoStepTransfer_respectsDelay() public {
        bytes32 adminRole = wbx.DEFAULT_ADMIN_ROLE();
        address newSafe = makeAddr("newSafe");
        vm.prank(safe);
        wbx.beginDefaultAdminTransfer(newSafe);
        (address pending, uint48 schedule) = wbx.pendingDefaultAdmin();
        assertEq(pending, newSafe);
        assertEq(schedule, block.timestamp + 2 days);

        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControlDefaultAdminRules.AccessControlEnforcedDefaultAdminDelay.selector, schedule
            )
        );
        vm.prank(newSafe);
        wbx.acceptDefaultAdminTransfer();

        vm.warp(uint256(schedule) + 1);
        vm.prank(newSafe);
        wbx.acceptDefaultAdminTransfer();
        assertEq(wbx.defaultAdmin(), newSafe);
        assertTrue(wbx.hasRole(adminRole, newSafe));
        assertFalse(wbx.hasRole(adminRole, safe));
    }

    /// The admin transfer moves only DEFAULT_ADMIN_ROLE: the old Safe keeps BLOCKLISTER/DESTROYER (and uses them)
    /// until the new admin revokes them, which it can do in the same block as the accept (runbook LNCH-03).
    function test_admin_rotation_oldSafeKeepsOperationalRoles_untilRevoked() public {
        bytes32 blocklisterRole = wbx.BLOCKLISTER_ROLE();
        bytes32 destroyerRole = wbx.DESTROYER_ROLE();
        address newSafe = makeAddr("newSafe");
        vm.prank(safe);
        wbx.beginDefaultAdminTransfer(newSafe);
        vm.warp(block.timestamp + 2 days + 1);
        vm.prank(newSafe);
        wbx.acceptDefaultAdminTransfer();

        assertTrue(wbx.hasRole(blocklisterRole, safe));
        assertTrue(wbx.hasRole(destroyerRole, safe));
        assertFalse(wbx.hasRole(blocklisterRole, newSafe));
        assertFalse(wbx.hasRole(destroyerRole, newSafe));
        vm.prank(safe);
        wbx.blockAccount(bob); // residual power after rotation
        assertTrue(wbx.isBlocked(bob));

        uint256 acceptedAt = block.number;
        vm.startPrank(newSafe);
        wbx.revokeRole(blocklisterRole, safe);
        wbx.revokeRole(destroyerRole, safe);
        vm.stopPrank();
        assertEq(block.number, acceptedAt);
        assertFalse(wbx.hasRole(blocklisterRole, safe));
        assertFalse(wbx.hasRole(destroyerRole, safe));

        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, safe, blocklisterRole)
        );
        vm.prank(safe);
        wbx.unblockAccount(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, safe, destroyerRole)
        );
        vm.prank(safe);
        wbx.destroyBlackFunds(bob);
    }

    function test_admin_revokesRoles() public {
        bytes32 blocklisterRole = wbx.BLOCKLISTER_ROLE();
        bytes32 destroyerRole = wbx.DESTROYER_ROLE();
        vm.startPrank(safe);
        vm.expectEmit(true, true, true, false, address(wbx));
        emit IAccessControl.RoleRevoked(blocklisterRole, safe, safe);
        wbx.revokeRole(blocklisterRole, safe);

        vm.expectEmit(true, true, true, false, address(wbx));
        emit IAccessControl.RoleRevoked(destroyerRole, safe, safe);
        wbx.revokeRole(destroyerRole, safe);
        vm.stopPrank();

        assertFalse(wbx.hasRole(blocklisterRole, safe));
        assertFalse(wbx.hasRole(destroyerRole, safe));

        // revoked holders lose the power, not just the flag
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, safe, blocklisterRole)
        );
        vm.prank(safe);
        wbx.blockAccount(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, safe, destroyerRole)
        );
        vm.prank(safe);
        wbx.destroyBlackFunds(HACKER);
    }

    // --- mint, transfer, permit, surface ---

    function test_mint_byMigrator_works() public {
        uint256 supply = wbx.totalSupply();
        vm.expectEmit(true, true, false, true, address(wbx));
        emit IERC20.Transfer(address(0), bob, 500 ether);
        vm.prank(migrator);
        wbx.mint(bob, 500 ether);
        assertEq(wbx.balanceOf(bob), 500 ether);
        assertEq(wbx.totalSupply(), supply + 500 ether);
    }

    /// No role grants mint: anyone but MIGRATOR reverts, the admin Safe included.
    function test_mint_nonMigrator_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.NotMigrator.selector, bob));
        vm.prank(bob);
        wbx.mint(bob, 1);
        vm.expectRevert(abi.encodeWithSelector(WBX.NotMigrator.selector, safe));
        vm.prank(safe);
        wbx.mint(bob, 1);
    }

    function test_mint_overCap_reverts() public {
        uint256 room = MAX - wbx.totalSupply();
        vm.prank(migrator);
        wbx.mint(bob, room);
        assertEq(wbx.totalSupply(), MAX);
        vm.expectRevert(abi.encodeWithSelector(ERC20Capped.ERC20ExceededCap.selector, MAX + 1, MAX));
        vm.prank(migrator);
        wbx.mint(bob, 1);
    }

    function test_mint_toBlocked_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, HACKER));
        vm.prank(migrator);
        wbx.mint(HACKER, 1);
    }

    function test_transfer_clean_movesExactAmount() public {
        uint256 safeBefore = wbx.balanceOf(safe);
        uint256 supply = wbx.totalSupply();
        vm.prank(safe);
        assertTrue(wbx.transfer(bob, 7 ether));
        assertEq(wbx.balanceOf(safe), safeBefore - 7 ether);
        assertEq(wbx.balanceOf(bob), 7 ether);
        assertEq(wbx.totalSupply(), supply);
    }

    /// Signs a permit with deadline = block.timestamp. Returns the signature so callers can arm expectRevert first.
    function _signPermit(uint256 pk, address owner, address spender, uint256 value)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        bytes32 permitTypehash =
            keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
        bytes32 sh = keccak256(abi.encode(permitTypehash, owner, spender, value, wbx.nonces(owner), block.timestamp));
        (v, r, s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", wbx.DOMAIN_SEPARATOR(), sh)));
    }

    function test_permit_clean_works() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, bob, 10 ether);
        vm.prank(carol);
        wbx.permit(alice, bob, 10 ether, block.timestamp, v, r, s);
        assertEq(wbx.allowance(alice, bob), 10 ether);
        assertEq(wbx.nonces(alice), 1);
    }

    /// WBX has no fallback, so an unknown selector reverts with empty data. A real function reverts with data
    /// (role/allowance errors) or succeeds (valid inputs from the funded Safe), so either outcome fails here.
    function test_noForbiddenSurface() public {
        address[] memory to = new address[](1);
        to[0] = bob;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1;
        bytes[9] memory calls = [
            abi.encodeWithSignature("pause()"),
            abi.encodeWithSignature("unpause()"),
            abi.encodeWithSignature("sendBatch(address[],uint256[])", to, amounts),
            abi.encodeWithSignature("burn(uint256)", 1),
            abi.encodeWithSignature("burnFrom(address,uint256)", safe, 1),
            abi.encodeWithSignature("upgradeToAndCall(address,bytes)", bob, ""),
            abi.encodeWithSignature("upgradeTo(address)", bob),
            abi.encodeWithSignature("proxiableUUID()"),
            abi.encodeWithSignature("setMigrator(address)", bob)
        ];
        for (uint256 i = 0; i < calls.length; ++i) {
            vm.prank(safe);
            (bool ok, bytes memory ret) = address(wbx).call(calls[i]);
            assertFalse(ok, "forbidden call succeeded");
            assertEq(ret.length, 0, "selector exists (reverted with data)");
        }
    }

    /// Exact ABI pin: the compiled artifact exposes these 45 functions and nothing else (T-03-25).
    function test_abiSurface_exactly45Selectors() public view {
        string memory json = vm.readFile("out/WBX.sol/WBX.json");
        string[] memory got = vm.parseJsonKeys(json, ".methodIdentifiers");
        string[45] memory want = [
            "BLOCKLISTER_ROLE()",
            "DEFAULT_ADMIN_ROLE()",
            "DESTROYER_ROLE()",
            "DOMAIN_SEPARATOR()",
            "MIGRATOR()",
            "RESERVE_VAULT()",
            "MAX_SUPPLY()",
            "MIGRATION_SUPPLY()",
            "RESERVE_SUPPLY()",
            "acceptDefaultAdminTransfer()",
            "allowance(address,address)",
            "approve(address,uint256)",
            "balanceOf(address)",
            "beginDefaultAdminTransfer(address)",
            "blockAccount(address)",
            "cancelDefaultAdminTransfer()",
            "cap()",
            "changeDefaultAdminDelay(uint48)",
            "decimals()",
            "defaultAdmin()",
            "defaultAdminDelay()",
            "defaultAdminDelayIncreaseWait()",
            "destroyBlackFunds(address)",
            "eip712Domain()",
            "getRoleAdmin(bytes32)",
            "grantRole(bytes32,address)",
            "hasRole(bytes32,address)",
            "isBlocked(address)",
            "mint(address,uint256)",
            "multicall(bytes[])",
            "name()",
            "nonces(address)",
            "owner()",
            "pendingDefaultAdmin()",
            "pendingDefaultAdminDelay()",
            "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
            "renounceRole(bytes32,address)",
            "revokeRole(bytes32,address)",
            "rollbackDefaultAdminDelay()",
            "supportsInterface(bytes4)",
            "symbol()",
            "totalSupply()",
            "transfer(address,uint256)",
            "transferFrom(address,address,uint256)",
            "unblockAccount(address)"
        ];
        assertEq(got.length, want.length, "selector count drift");
        for (uint256 i = 0; i < want.length; ++i) {
            bool found;
            for (uint256 j = 0; j < got.length; ++j) {
                if (keccak256(bytes(got[j])) == keccak256(bytes(want[i]))) found = true;
            }
            assertTrue(found, want[i]);
        }
    }

    /// T-03-09: constructor emits RoleGranted for the 3 Safe roles (none to deployer) one reserve mint to the vault (first) and one treasury mint.
    function test_constructor_emitsRoleGrantsAndTreasuryMint() public {
        address vaultAddr = _vaultFor(deployer);
        vm.recordLogs();
        vm.prank(deployer);
        WBX fresh = new WBX(safe, vaultAddr, migrator, TREE_TOTAL, _list2(HACKER, SINK));
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 granted = keccak256("RoleGranted(bytes32,address,address)");
        bytes32 xfer = keccak256("Transfer(address,address,uint256)");
        uint256 grants;
        uint256 mints;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter != address(fresh)) continue;
            if (logs[i].topics[0] == granted) {
                assertEq(logs[i].topics[2], bytes32(uint256(uint160(safe))), "role granted to non-Safe");
                bytes32 role = logs[i].topics[1];
                assertTrue(
                    role == fresh.DEFAULT_ADMIN_ROLE() || role == fresh.BLOCKLISTER_ROLE()
                        || role == fresh.DESTROYER_ROLE(),
                    "unexpected role"
                );
                ++grants;
            } else if (logs[i].topics[0] == xfer) {
                assertEq(logs[i].topics[1], bytes32(0), "not a mint");
                address to = address(uint160(uint256(logs[i].topics[2])));
                uint256 amount = abi.decode(logs[i].data, (uint256));
                if (mints == 0) {
                    assertEq(to, vaultAddr, "first mint not to the vault");
                    assertEq(amount, RESERVE);
                } else {
                    assertEq(to, safe, "mint not to Safe");
                    assertEq(amount, MIGRATION - TREE_TOTAL);
                }
                ++mints;
            }
        }
        assertEq(grants, 3);
        assertEq(mints, 2);
        // TOK-07: the reserve mint precedes the blocklist loop (a blocked vault would otherwise revert the mint).
        bytes32 blockedSig = keccak256("Blocked(address)");
        uint256 vaultMint = type(uint256).max;
        uint256 firstBlocked = type(uint256).max;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter != address(fresh)) continue;
            if (logs[i].topics[0] == xfer && vaultMint == type(uint256).max) vaultMint = i;
            if (logs[i].topics[0] == blockedSig && firstBlocked == type(uint256).max) firstBlocked = i;
        }
        assertLt(vaultMint, firstBlocked, "reserve mint after the blocklist loop");
    }

    // --- blocklister management ---

    function test_block_emits_and_unblock_emits() public {
        vm.expectEmit(true, false, false, false, address(wbx));
        emit WBX.Blocked(bob);
        vm.prank(safe);
        wbx.blockAccount(bob);
        assertTrue(wbx.isBlocked(bob));

        vm.expectEmit(true, false, false, false, address(wbx));
        emit WBX.Unblocked(bob);
        vm.prank(safe);
        wbx.unblockAccount(bob);
        assertFalse(wbx.isBlocked(bob));
    }

    function test_block_nonBlocklister_reverts() public {
        bytes32 role = wbx.BLOCKLISTER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, bob, role));
        vm.prank(bob);
        wbx.blockAccount(carol);
    }

    function test_unblock_nonBlocklister_reverts() public {
        bytes32 role = wbx.BLOCKLISTER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, bob, role));
        vm.prank(bob);
        wbx.unblockAccount(HACKER);
        assertTrue(wbx.isBlocked(HACKER));
    }

    function test_block_zero_reverts() public {
        vm.expectRevert(WBX.ZeroAddressBlock.selector);
        vm.prank(safe);
        wbx.blockAccount(address(0));
    }

    function test_block_twice_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.AlreadyBlocked.selector, HACKER));
        vm.prank(safe);
        wbx.blockAccount(HACKER);
    }

    function test_unblock_notBlocked_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.NotBlocked.selector, bob));
        vm.prank(safe);
        wbx.unblockAccount(bob);
    }

    function test_block_safe_canUnblockItself() public {
        bytes32 role = wbx.BLOCKLISTER_ROLE();
        vm.startPrank(safe);
        wbx.blockAccount(safe);
        assertTrue(wbx.isBlocked(safe));
        wbx.unblockAccount(safe);
        vm.stopPrank();
        assertFalse(wbx.isBlocked(safe));
        assertTrue(wbx.hasRole(role, safe));
    }

    function test_unblock_restoresTransfers() public {
        vm.prank(safe);
        wbx.blockAccount(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(safe);
        wbx.transfer(bob, 1);

        vm.prank(safe);
        wbx.unblockAccount(bob);
        vm.prank(safe);
        assertTrue(wbx.transfer(bob, 1));
        assertEq(wbx.balanceOf(bob), 1);
    }

    // --- send / spend / mint vectors (allowances set before the block) ---

    function _fund(address to, uint256 amount) internal {
        vm.prank(safe);
        wbx.transfer(to, amount);
    }

    function _blockBySafe(address account) internal {
        vm.prank(safe);
        wbx.blockAccount(account);
    }

    function _approveAs(address owner, address spender, uint256 amount) internal {
        vm.prank(owner);
        wbx.approve(spender, amount);
    }

    function test_transfer_fromBlocked_reverts() public {
        _fund(bob, 10 ether);
        _blockBySafe(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(bob);
        wbx.transfer(carol, 1);
    }

    function test_mint_byBlockedMigrator_reverts() public {
        _blockBySafe(migrator);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, migrator));
        vm.prank(migrator);
        wbx.mint(bob, 1);
    }

    function test_transferFrom_blockedSpender_finiteAllowance_reverts() public {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, 100);
        _blockBySafe(carol);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, carol));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
    }

    function test_transferFrom_blockedSpender_infiniteAllowance_reverts() public {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, type(uint256).max);
        _blockBySafe(carol);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, carol));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
    }

    function test_transferFrom_blockedSpender_exactAllowance_reverts() public {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, 50);
        _blockBySafe(carol);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, carol));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
    }

    function test_transferFrom_blockedOwner_finiteAllowance_reverts() public {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, 100);
        _blockBySafe(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
    }

    function test_transferFrom_blockedOwner_infiniteAllowance_reverts() public {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, type(uint256).max);
        _blockBySafe(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
        assertEq(wbx.balanceOf(bob), 10 ether);
    }

    function test_transferFrom_clean_works() public {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, 50);
        vm.prank(carol);
        assertTrue(wbx.transferFrom(bob, alice, 50));
        assertEq(wbx.balanceOf(alice), 50);
        assertEq(wbx.allowance(bob, carol), 0);
    }

    // --- allowance vectors (approve, permit) ---

    function test_approve_byBlockedOwner_reverts() public {
        _blockBySafe(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(bob);
        wbx.approve(carol, 1);
    }

    function test_approve_toBlockedSpender_nonzero_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, HACKER));
        vm.prank(bob);
        wbx.approve(HACKER, 1);
    }

    function test_approve_toBlockedSpender_zero_works() public {
        _approveAs(bob, carol, 5);
        _blockBySafe(carol);
        vm.expectEmit(true, true, false, true, address(wbx));
        emit IERC20.Approval(bob, carol, 0);
        vm.prank(bob);
        assertTrue(wbx.approve(carol, 0));
        assertEq(wbx.allowance(bob, carol), 0);
    }

    function test_permit_blockedOwner_reverts() public {
        _blockBySafe(alice);
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, bob, 10 ether);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        wbx.permit(alice, bob, 10 ether, block.timestamp, v, r, s);
    }

    function test_permit_blockedOwner_validAfterUnblock() public {
        _blockBySafe(alice);
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, bob, 10 ether);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        wbx.permit(alice, bob, 10 ether, block.timestamp, v, r, s);
        assertEq(wbx.nonces(alice), 0);
        vm.prank(safe);
        wbx.unblockAccount(alice);
        wbx.permit(alice, bob, 10 ether, block.timestamp, v, r, s);
        assertEq(wbx.allowance(alice, bob), 10 ether);
    }

    function test_approve_byBlockedOwner_zero_zeroesAllowance() public {
        _approveAs(bob, carol, 5);
        _blockBySafe(bob);
        vm.expectEmit(true, true, false, true, address(wbx));
        emit IERC20.Approval(bob, carol, 0);
        vm.prank(bob);
        assertTrue(wbx.approve(carol, 0));
        assertEq(wbx.allowance(bob, carol), 0);
    }

    function test_permit_blockedOwner_zero_consumesNonce_invalidatesOlder() public {
        _approveAs(alice, bob, 5);
        _blockBySafe(alice);
        // both signed at nonce 0: _signPermit reads nonces(owner), so sign before sending either
        (uint8 v1, bytes32 r1, bytes32 s1) = _signPermit(alicePk, alice, bob, 10 ether);
        (uint8 v0, bytes32 r0, bytes32 s0) = _signPermit(alicePk, alice, bob, 0);
        vm.expectEmit(true, true, false, true, address(wbx));
        emit IERC20.Approval(alice, bob, 0);
        wbx.permit(alice, bob, 0, block.timestamp, v0, r0, s0);
        assertEq(wbx.nonces(alice), 1);
        assertEq(wbx.allowance(alice, bob), 0);

        vm.prank(safe);
        wbx.unblockAccount(alice);
        vm.expectPartialRevert(ERC20Permit.ERC2612InvalidSigner.selector);
        wbx.permit(alice, bob, 10 ether, block.timestamp, v1, r1, s1);
        assertEq(wbx.allowance(alice, bob), 0);
    }

    function test_approve_byBlockedOwner_positive_keepsAllowance() public {
        _approveAs(bob, carol, 5);
        _blockBySafe(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(bob);
        wbx.approve(carol, 7);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(bob);
        wbx.approve(carol, type(uint256).max);
        assertEq(wbx.allowance(bob, carol), 5);
    }

    function test_permit_blockedOwner_zero_byBlockedRelayer_works() public {
        _approveAs(alice, bob, 5);
        _blockBySafe(alice);
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, bob, 0);
        vm.prank(HACKER);
        wbx.permit(alice, bob, 0, block.timestamp, v, r, s);
        assertEq(wbx.allowance(alice, bob), 0);
        assertEq(wbx.nonces(alice), 1);
    }

    /// A zero approve does not cancel a permit signed before the block: only a zero permit with the same nonce does.
    function test_approve_zero_doesNotCancelOlderPermit() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, bob, 10 ether);
        _blockBySafe(alice);
        vm.prank(alice);
        assertTrue(wbx.approve(bob, 0));
        vm.prank(safe);
        wbx.unblockAccount(alice);
        wbx.permit(alice, bob, 10 ether, block.timestamp, v, r, s);
        assertEq(wbx.allowance(alice, bob), 10 ether);
    }

    function _assertOwnerUntouched(
        address owner,
        address spender,
        address to,
        uint256 ownerBal,
        uint256 toBal,
        uint256 allowance_,
        uint256 nonce
    ) internal view {
        assertEq(wbx.balanceOf(owner), ownerBal);
        assertEq(wbx.balanceOf(to), toBal);
        assertEq(wbx.allowance(owner, spender), allowance_);
        assertEq(wbx.nonces(owner), nonce);
    }

    /// bob holds 10 ether and has granted carol `allowance_` before the Safe blocks him.
    function _blockedBobWithAllowance(uint256 allowance_) internal {
        _fund(bob, 10 ether);
        _approveAs(bob, carol, allowance_);
        _blockBySafe(bob);
    }

    function test_transferFrom_blockedOwner_exactAllowance_reverts() public {
        _blockedBobWithAllowance(50);
        uint256 toBal = wbx.balanceOf(alice);
        uint256 nonce = wbx.nonces(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
        _assertOwnerUntouched(bob, carol, alice, 10 ether, toBal, 50, nonce);
    }

    function test_transferFrom_blockedOwner_partialAllowance_reverts() public {
        _blockedBobWithAllowance(100);
        uint256 toBal = wbx.balanceOf(alice);
        uint256 nonce = wbx.nonces(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
        _assertOwnerUntouched(bob, carol, alice, 10 ether, toBal, 100, nonce);
    }

    function test_transferFrom_blockedOwner_maxAllowance_reverts() public {
        _blockedBobWithAllowance(type(uint256).max);
        uint256 toBal = wbx.balanceOf(alice);
        uint256 nonce = wbx.nonces(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 50);
        _assertOwnerUntouched(bob, carol, alice, 10 ether, toBal, type(uint256).max, nonce);
    }

    function test_transferFrom_blockedOwner_zeroValue_reverts() public {
        _blockedBobWithAllowance(0);
        uint256 toBal = wbx.balanceOf(alice);
        uint256 nonce = wbx.nonces(bob);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, bob));
        vm.prank(carol);
        wbx.transferFrom(bob, alice, 0);
        _assertOwnerUntouched(bob, carol, alice, 10 ether, toBal, 0, nonce);

        // second owner, allowance 50
        _fund(alice, 10 ether);
        _approveAs(alice, carol, 50);
        _blockBySafe(alice);
        uint256 bobBal = wbx.balanceOf(bob);
        uint256 aliceNonce = wbx.nonces(alice);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, alice));
        vm.prank(carol);
        wbx.transferFrom(alice, bob, 0);
        _assertOwnerUntouched(alice, carol, bob, 10 ether, bobBal, 50, aliceNonce);
    }

    function test_permit_blockedSpender_reverts() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPermit(alicePk, alice, HACKER, 1);
        vm.expectRevert(abi.encodeWithSelector(WBX.AccountBlocked.selector, HACKER));
        wbx.permit(alice, HACKER, 1, block.timestamp, v, r, s);
    }

    // --- destroyBlackFunds ---

    function test_destroy_burnsAll_emits_supplyDrops_capUnchanged() public {
        _fund(bob, 100 ether);
        _blockBySafe(bob);
        uint256 supply = wbx.totalSupply();
        vm.expectEmit(true, true, false, true, address(wbx));
        emit IERC20.Transfer(bob, address(0), 100 ether);
        vm.expectEmit(true, false, false, true, address(wbx));
        emit WBX.BlackFundsDestroyed(bob, 100 ether);
        vm.prank(safe);
        wbx.destroyBlackFunds(bob);
        assertEq(wbx.balanceOf(bob), 0);
        assertEq(wbx.totalSupply(), supply - 100 ether);
        assertEq(wbx.cap(), wbx.MAX_SUPPLY());
        assertTrue(wbx.isBlocked(bob));
    }

    function test_destroy_reserveVault_blocked_reverts() public {
        _blockBySafe(address(vault));
        uint256 supply = wbx.totalSupply();
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, address(vault)));
        vm.prank(safe);
        wbx.destroyBlackFunds(address(vault));
        assertEq(wbx.balanceOf(address(vault)), RESERVE);
        assertEq(wbx.totalSupply(), supply);
        assertTrue(wbx.isBlocked(address(vault)));
    }

    function test_destroy_reserveVault_unblocked_reverts() public {
        uint256 supply = wbx.totalSupply();
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, address(vault)));
        vm.prank(safe);
        wbx.destroyBlackFunds(address(vault));
        assertEq(wbx.balanceOf(address(vault)), RESERVE);
        assertEq(wbx.totalSupply(), supply);
        assertFalse(wbx.isBlocked(address(vault)));
    }

    function test_destroy_reserveVault_anyDestroyer_reverts() public {
        bytes32 role = wbx.DESTROYER_ROLE();
        vm.prank(safe);
        wbx.grantRole(role, carol);
        uint256 supply = wbx.totalSupply();
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, address(vault)));
        vm.prank(carol);
        wbx.destroyBlackFunds(address(vault));
        _blockBySafe(address(vault));
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, address(vault)));
        vm.prank(carol);
        wbx.destroyBlackFunds(address(vault));
        assertEq(wbx.balanceOf(address(vault)), RESERVE);
        assertEq(wbx.totalSupply(), supply);
    }

    function test_destroy_reserveVault_nonDestroyer_reverts() public {
        bytes32 role = wbx.DESTROYER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, bob, role));
        vm.prank(bob);
        wbx.destroyBlackFunds(address(vault));
    }

    function test_reserveVault_blockAndUnblock_stillWork() public {
        vm.expectEmit(true, false, false, false, address(wbx));
        emit WBX.Blocked(address(vault));
        _blockBySafe(address(vault));
        assertTrue(wbx.isBlocked(address(vault)));
        vm.expectRevert(abi.encodeWithSelector(WBX.CannotDestroyReserve.selector, address(vault)));
        vm.prank(safe);
        wbx.destroyBlackFunds(address(vault));
        assertTrue(wbx.isBlocked(address(vault)));
        assertEq(wbx.balanceOf(address(vault)), RESERVE);

        vm.expectEmit(true, false, false, false, address(wbx));
        emit WBX.Unblocked(address(vault));
        vm.prank(safe);
        wbx.unblockAccount(address(vault));
        assertFalse(wbx.isBlocked(address(vault)));
        assertEq(wbx.balanceOf(address(vault)), RESERVE);
    }

    function test_destroy_notBlocked_reverts() public {
        vm.expectRevert(abi.encodeWithSelector(WBX.NotBlocked.selector, bob));
        vm.prank(safe);
        wbx.destroyBlackFunds(bob);
    }

    function test_destroy_nonDestroyer_reverts() public {
        bytes32 role = wbx.DESTROYER_ROLE();
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, bob, role));
        vm.prank(bob);
        wbx.destroyBlackFunds(HACKER);
    }

    function test_destroy_zeroBalance_emitsZero() public {
        vm.expectEmit(true, false, false, true, address(wbx));
        emit WBX.BlackFundsDestroyed(HACKER, 0);
        vm.prank(safe);
        wbx.destroyBlackFunds(HACKER);
    }
}
