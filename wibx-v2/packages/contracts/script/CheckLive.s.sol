// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";
import {Deploy} from "./Deploy.s.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ReserveVault} from "../src/ReserveVault.sol";

/// Read-only live audit of a finalized deployment (Phase 8 RUNBOOK steps 10-11). check(false) is the signers'
/// pre-grant review, check(true) the post-grant exit check. Sends nothing, writes nothing; run with
/// `--sig "check(bool)"` and an RPC only.
contract CheckLive is Deploy {
    /// The finalized deployments/<chainId>.json.
    struct Deployment {
        uint256 deployBlock;
        address safe;
        WBX wbx;
        Migrator migrator;
        address deployer;
        bytes32 root;
        ReserveVault vault;
        address vaultSafe;
        address beneficiary;
    }

    error DeploymentNotFinalized(string path);
    error UnexpectedRoleMember(bytes32 role, address account);
    error MissingRoleMember(bytes32 role, address account);
    error DeploymentSafeMismatch(address expected, address actual);
    error DeploymentRootMismatch(bytes32 expected, bytes32 actual);
    error DeploymentVaultSafeMismatch(address expected, address actual);
    error DeploymentBeneficiaryMismatch(address expected, address actual);
    error LiveAccountBlocked(address account);
    error IncompleteRoleLogs(uint256 count);
    error UseCheckSig();

    bytes32 internal constant MIGRATED = keccak256("Migrated(address,uint256,uint256)");

    function check(bool minterGranted) external view {
        Config memory c = _config();
        Inputs memory i = _inputs(c.snapshotBlock);
        // The repo's inputs are what is checked, so the deploy's pins run again: metaBlock, treasury, a
        // non-empty excluded.json and the pinned HACKER in it. _checkBlocked then proves HACKER blocked.
        _preflightInputs(c, i);
        Deployment memory d = _deployment();
        if (d.safe != c.safe) revert DeploymentSafeMismatch(c.safe, d.safe);
        if (d.root != i.root) revert DeploymentRootMismatch(i.root, d.root);
        if (d.vaultSafe != c.vaultSafe) revert DeploymentVaultSafeMismatch(c.vaultSafe, d.vaultSafe);
        if (d.beneficiary != c.beneficiary) revert DeploymentBeneficiaryMismatch(c.beneficiary, d.beneficiary);
        _checkSafe(c, d.deployer);
        _checkVaultSafe(c, d.deployer);
        _checkWiring(i, d.wbx, d.migrator);
        _checkAdmin(c.safe, d.wbx);
        _checkMembers(c.safe, d, minterGranted);
        _checkLiveState(c.safe, i, d);
        console.log("CheckLive OK minterGranted", minterGranted);
    }

    /// Inherited from Deploy: without --sig "check(bool)" forge would run a deploy simulation that writes
    /// deployments/<chainId>.json. Refused outright, so the read-only promise never depends on the flag.
    function run() external pure override returns (WBX, Migrator, ReserveVault) {
        revert UseCheckSig();
    }

    function _deployment() internal view returns (Deployment memory d) {
        string memory path = string.concat(outDir, vm.toString(block.chainid), ".json");
        string memory j = vm.readFile(path);
        string memory deployBlock = vm.parseJsonString(j, ".deployBlock");
        if (_eq(deployBlock, "0")) revert DeploymentNotFinalized(path);
        d.deployBlock = vm.parseUint(deployBlock);
        d.safe = vm.parseJsonAddress(j, ".safe");
        d.wbx = WBX(vm.parseJsonAddress(j, ".wbx"));
        d.migrator = Migrator(vm.parseJsonAddress(j, ".migrator"));
        d.deployer = vm.parseJsonAddress(j, ".deployer");
        d.root = vm.parseJsonBytes32(j, ".root");
        d.vault = ReserveVault(vm.parseJsonAddress(j, ".reserveVault"));
        d.vaultSafe = vm.parseJsonAddress(j, ".vaultSafe");
        d.beneficiary = vm.parseJsonAddress(j, ".beneficiary");
    }

    /// The Safe-balance rule holds at go-live only: any later treasury move invalidates it, so the RUNBOOK runs
    /// CheckLive right after the grant.
    function _checkLiveState(address safe, Inputs memory i, Deployment memory d) internal view {
        WBX wbx = d.wbx;
        uint256 deployerBalance = wbx.balanceOf(d.deployer);
        if (deployerBalance != 0) revert DeployerHasBalance(deployerBalance);
        uint256 safeBalance = wbx.balanceOf(safe);
        if (safeBalance != MIGRATION_SUPPLY - i.treeTotal) {
            revert SafeBalanceMismatch(MIGRATION_SUPPLY - i.treeTotal, safeBalance);
        }
        // Supply = treasury + claims. A mint by a MINTER granted, used and revoked leaves no member for
        // _checkMembers but shows here, before it eats the cap headroom later claims need. Missing Migrated logs
        // also show as excess: fail closed.
        uint256 supply = wbx.totalSupply();
        uint256 accounted = safeBalance + RESERVE_SUPPLY + _migrated(address(d.migrator), d.deployBlock);
        if (supply != accounted) revert SupplyMismatch(supply, accounted);
        // After the supply rule, which never reads the vault: a withdraw moves the vault balance, not the supply, so
        // it is refused here, not as a supply mismatch. Only a shortfall: a donation to the vault is not a withdraw.
        _checkVault(d.vaultSafe, wbx, d.vault, false);
        _checkBlocked(i.blocked, wbx);
        // A blocked Migrator means claims are stopped (WBX._update checks the minting sender).
        if (wbx.isBlocked(address(d.migrator))) revert LiveAccountBlocked(address(d.migrator));
        if (wbx.isBlocked(safe)) revert LiveAccountBlocked(safe);
    }

    /// Exact membership without enumeration: every member was granted with a RoleGranted event, so the logs
    /// since the deploy bound the candidates and hasRole decides who still holds a role (revokes need no replay).
    /// Fail closed on an incomplete log set: an empty or truncated result (pruned receipts, an index behind the
    /// state node) must still contain every expected grant, or an extra member would go unseen. A rogue grant
    /// after the last expected one is seen only if the index reached the forked block, so the RUNBOOK pins the
    /// fork to the finalized block.
    function _checkMembers(address safe, Deployment memory d, bool minterGranted) internal view {
        WBX wbx = d.wbx;
        bytes32[4] memory roles =
            [wbx.DEFAULT_ADMIN_ROLE(), wbx.BLOCKLISTER_ROLE(), wbx.DESTROYER_ROLE(), wbx.MINTER_ROLE()];
        address[4] memory members = [safe, safe, safe, address(d.migrator)];
        uint256 n = minterGranted ? 4 : 3; // the MINTER pair is expected only after the grant
        Vm.EthGetLogs[] memory logs = _logs(address(wbx), ROLE_GRANTED, d.deployBlock);
        uint256 seen; // bit e set = expected pair e found in the logs
        for (uint256 k = 0; k < logs.length; ++k) {
            bytes32 role = logs[k].topics[1];
            address account = address(uint160(uint256(logs[k].topics[2])));
            bool expected;
            for (uint256 e = 0; e < n; ++e) {
                if (roles[e] == role && members[e] == account) {
                    seen |= 1 << e;
                    expected = true;
                }
            }
            if (!expected && wbx.hasRole(role, account)) revert UnexpectedRoleMember(role, account);
        }
        for (uint256 k = 0; k < n; ++k) {
            if (!wbx.hasRole(roles[k], members[k])) revert MissingRoleMember(roles[k], members[k]);
        }
        if (seen != (1 << n) - 1) revert IncompleteRoleLogs(logs.length);
    }

    /// Σ amount over the Migrator's Migrated(account, amount, totalClaimed) logs since the deploy.
    function _migrated(address migrator, uint256 fromBlock) internal view returns (uint256 sum) {
        Vm.EthGetLogs[] memory logs = _logs(migrator, MIGRATED, fromBlock);
        for (uint256 k = 0; k < logs.length; ++k) {
            (uint256 amount,) = abi.decode(logs[k].data, (uint256, uint256));
            sum += amount;
        }
    }

    /// Every `topic0` log of `emitter` since `fromBlock` (the deploy), up to the forked block.
    /// ponytail: one eth_getLogs over deployBlock..block.number, which providers cap on long ranges; upgrade
    /// path = chunked ranges. Run it right after the grant, while the range is small.
    function _logs(address emitter, bytes32 topic0, uint256 fromBlock)
        internal
        view
        virtual
        returns (Vm.EthGetLogs[] memory)
    {
        bytes32[] memory topics = new bytes32[](1);
        topics[0] = topic0;
        return vm.eth_getLogs(fromBlock, block.number, emitter, topics);
    }
}
