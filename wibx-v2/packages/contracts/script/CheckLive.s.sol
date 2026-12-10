// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Vm} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";
import {Deploy} from "./Deploy.s.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ReserveVault} from "../src/ReserveVault.sol";

/// Read-only live audit of a finalized deployment: the signers' review after the deploy (claims are open from the
/// deploy block on). Read-only: never broadcasts, writes nothing; run with `--sig "check()"` and an RPC only.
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
    error DeploymentAddressMismatch(address expected, address actual);
    error DeploymentCodeMismatch(address account);
    error LiveAccountBlocked(address account);
    error IncompleteRoleLogs(uint256 count);
    error UnexpectedBlockedAccount(address account);
    error IncompleteBlockedLogs(uint256 count);
    error UseCheckSig();

    bytes32 internal constant MIGRATED = keccak256("Migrated(address,uint256,uint256)");
    bytes32 internal constant BLOCKED = keccak256("Blocked(address)");

    function check() external {
        Config memory c = _config();
        Inputs memory i = _inputs(c.snapshotBlock);
        // The repo's inputs are what is checked, so the deploy's pins run again: the meta.json pin, the block, the
        // treasury, and a non-empty list from the pinned artifact with HACKER and SINK in it. _checkBlocked then
        // proves them blocked. Block N on the chain in use must also carry the artifact's hash.
        _preflightInputs(c, i);
        _preflightBlockHash(i);
        Deployment memory d = _deployment();
        if (d.safe != c.safe) revert DeploymentSafeMismatch(c.safe, d.safe);
        if (d.root != i.root) revert DeploymentRootMismatch(i.root, d.root);
        if (d.vaultSafe != c.vaultSafe) revert DeploymentVaultSafeMismatch(c.vaultSafe, d.vaultSafe);
        if (d.beneficiary != c.beneficiary) revert DeploymentBeneficiaryMismatch(c.beneficiary, d.beneficiary);
        // The deploy's own prediction (DEP-09), before any call to the JSON's addresses.
        (address w, address m) = _predicted(d.deployer, c.deployerNonce);
        if (address(d.wbx) != w) revert DeploymentAddressMismatch(w, address(d.wbx));
        if (address(d.migrator) != m) revert DeploymentAddressMismatch(m, address(d.migrator));
        // The prediction binds the addresses to d.deployer, which comes from the same JSON (WR-01): the repo's
        // runtime at each one makes the getters every check below reads the repo's code, not a lookalike's.
        _checkCode("WBX.sol:WBX", address(d.wbx));
        _checkCode("Migrator.sol:Migrator", address(d.migrator));
        _checkCode("ReserveVault.sol:ReserveVault", address(d.vault));
        _checkSafe(c, d.deployer);
        _checkVaultSafe(c, d.deployer);
        _checkWiring(i, d.wbx, d.migrator);
        _checkAdmin(c.safe, d.wbx);
        _checkMembers(c.safe, d);
        _checkLiveState(c.safe, i, d);
        console.log("CheckLive OK");
    }

    /// Inherited from Deploy: without --sig "check()" forge would run a deploy simulation that writes
    /// deployments/<chainId>.json. Refused outright, so the read-only promise never depends on the flag.
    function run() external pure override returns (WBX, Migrator, ReserveVault) {
        revert UseCheckSig();
    }

    /// The runtime at `at` is the compiled `artifact` byte for byte, except inside its immutables. solc leaves each
    /// immutable as an all-zero PUSH32 operand in the artifact and pushes a literal 0 with PUSH0, so those operands
    /// are exactly the immutables; their values are proved by the getters (_checkWiring, _checkVault). The code
    /// proves the getters honest, not the storage: custom initcode can return this runtime over forged state, so
    /// the JSON's deployer must still be the deploy's own signer.
    function _checkCode(string memory artifact, address at) internal view {
        bytes memory want = vm.getDeployedCode(artifact);
        bytes memory code = at.code;
        if (code.length == want.length) {
            for (uint256 k = 0; k < want.length; ++k) {
                uint8 op = uint8(want[k]);
                if (op < 0x60 || op > 0x7f) continue; // not a PUSH1..PUSH32
                if (op == 0x7f && k + 32 < want.length) {
                    bool zero = true;
                    for (uint256 b = k + 1; b <= k + 32; ++b) {
                        zero = zero && want[b] == 0;
                    }
                    if (zero) {
                        for (uint256 b = k + 1; b <= k + 32; ++b) {
                            want[b] = code[b];
                        }
                    }
                }
                k += op - 0x5f; // skip the operand
            }
        }
        if (keccak256(code) != keccak256(want)) revert DeploymentCodeMismatch(at);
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
    /// CheckLive right after the deploy.
    function _checkLiveState(address safe, Inputs memory i, Deployment memory d) internal view {
        WBX wbx = d.wbx;
        uint256 deployerBalance = wbx.balanceOf(d.deployer);
        if (deployerBalance != 0) revert DeployerHasBalance(deployerBalance);
        uint256 safeBalance = wbx.balanceOf(safe);
        if (safeBalance != MIGRATION_SUPPLY - i.treeTotal) {
            revert SafeBalanceMismatch(MIGRATION_SUPPLY - i.treeTotal, safeBalance);
        }
        // Supply = treasury + reserve + claims. Missing Migrated logs show as excess: fail closed.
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
        _checkBlockedSet(i, d);
    }

    /// Exact blocked set without enumeration: the only accounts blocked are the pinned artifact's `excluded`
    /// (i.blocked). Every block emitted a Blocked event (the constructor's included), so the logs since the deploy
    /// bound the candidates and isBlocked decides who is still blocked: blocked and later unblocked passes. The
    /// excluded themselves are proved blocked by _checkBlocked. Fail closed on an incomplete log set: each excluded
    /// account must appear in the logs, or an empty or truncated result (pruned receipts, an index behind the state
    /// node) would hide an extra block. A block after the last excluded one is seen only if the index reached the
    /// forked block, so the RUNBOOK pins the fork to the finalized block.
    function _checkBlockedSet(Inputs memory i, Deployment memory d) internal view {
        Vm.EthGetLogs[] memory logs = _logs(address(d.wbx), BLOCKED, d.deployBlock);
        bool[] memory seen = new bool[](i.blocked.length);
        for (uint256 k = 0; k < logs.length; ++k) {
            address account = address(uint160(uint256(logs[k].topics[1])));
            bool expected;
            for (uint256 e = 0; e < i.blocked.length; ++e) {
                if (i.blocked[e] == account) {
                    seen[e] = true;
                    expected = true;
                }
            }
            if (!expected && d.wbx.isBlocked(account)) revert UnexpectedBlockedAccount(account);
        }
        for (uint256 k = 0; k < seen.length; ++k) {
            if (!seen[k]) revert IncompleteBlockedLogs(logs.length);
        }
    }

    /// Exact membership without enumeration: the only members are the Safe's three roles, and any other (role,
    /// account) still granted, whatever the role id, is refused. Every member was granted with a RoleGranted event,
    /// so the logs since the deploy bound the candidates and hasRole decides who still holds a role (revokes need
    /// no replay). Fail closed on an incomplete log set: an empty or truncated result (pruned receipts, an index
    /// behind the state node) must still contain every expected grant, or an extra member would go unseen. A rogue
    /// grant after the last expected one is seen only if the index reached the forked block, so the RUNBOOK pins
    /// the fork to the finalized block.
    function _checkMembers(address safe, Deployment memory d) internal view {
        WBX wbx = d.wbx;
        bytes32[3] memory roles = [wbx.DEFAULT_ADMIN_ROLE(), wbx.BLOCKLISTER_ROLE(), wbx.DESTROYER_ROLE()];
        Vm.EthGetLogs[] memory logs = _logs(address(wbx), ROLE_GRANTED, d.deployBlock);
        uint256 seen; // bit e set = expected pair (roles[e], safe) found in the logs
        for (uint256 k = 0; k < logs.length; ++k) {
            bytes32 role = logs[k].topics[1];
            address account = address(uint160(uint256(logs[k].topics[2])));
            bool expected;
            for (uint256 e = 0; e < 3; ++e) {
                if (roles[e] == role && account == safe) {
                    seen |= 1 << e;
                    expected = true;
                }
            }
            if (!expected && wbx.hasRole(role, account)) revert UnexpectedRoleMember(role, account);
        }
        for (uint256 k = 0; k < 3; ++k) {
            if (!wbx.hasRole(roles[k], safe)) revert MissingRoleMember(roles[k], safe);
        }
        if (seen != (1 << 3) - 1) revert IncompleteRoleLogs(logs.length);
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
    /// path = chunked ranges. Run it right after the deploy, while the range is small.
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
