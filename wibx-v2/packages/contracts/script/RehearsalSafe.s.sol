// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script} from "forge-std/Script.sol";
import {
    ISafe,
    ISafeProxyFactory,
    SAFE_SINGLETON,
    SAFE_PROXY_FACTORY,
    SAFE_FALLBACK_HANDLER,
    BENEFICIARY
} from "./Deploy.s.sol";

/// Rehearsal only: two real 2-of-n Safe 1.4.1 (treasury and vault, different owners) from the canonical factory, plus the
/// config Deploy.s.sol reads. The config also pins the keccak256 of the bytes of the snapshot block's meta.json.
contract RehearsalSafe is Script {
    error NotRehearsalChain(uint256 chainId);

    uint256 internal constant REHEARSAL_CHAIN_ID = 31337;
    uint256 internal constant THRESHOLD = 2;
    // Project-specific salt, so this is not the salt-0 Safe of the public anvil owners. It is still public:
    // anyone can create this Safe on mainnet, and rehearse.sh then fails clearly on a later fork (change it).
    uint256 internal constant SALT_NONCE = uint256(keccak256("wibx.rehearsal.safe"));
    uint256 internal constant VAULT_SALT_NONCE = uint256(keccak256("wibx.rehearsal.vault-safe"));

    // Storage, so RehearsalSafeHarness (test/) can repoint it.
    string internal configDir = "./script/config/";
    string internal snapshotDir = "../snapshot/";

    function run(address[] memory owners, address[] memory vaultOwners, uint256 snapshotBlock)
        external
        returns (address safe, address vaultSafe)
    {
        if (block.chainid != REHEARSAL_CHAIN_ID) revert NotRehearsalChain(block.chainid); // before any side effect
        address sender = msg.sender; // the CLI sender; read before broadcasting
        vm.startBroadcast(sender);
        safe = _create(owners, SALT_NONCE);
        vaultSafe = _create(vaultOwners, VAULT_SALT_NONCE);
        vm.stopBroadcast();
        _write(vm.getNonce(sender), owners, vaultOwners, safe, vaultSafe, snapshotBlock); // Deploy, sent next by the same sender, starts here
    }

    function _create(address[] memory owners, uint256 saltNonce) internal returns (address) {
        bytes memory initializer = abi.encodeCall(
            ISafe.setup, (owners, THRESHOLD, address(0), "", SAFE_FALLBACK_HANDLER, address(0), 0, payable(address(0)))
        );
        return ISafeProxyFactory(SAFE_PROXY_FACTORY).createProxyWithNonce(SAFE_SINGLETON, initializer, saltNonce);
    }

    /// Same keys, order and types as script/config/1.json: snapshotBlock is a decimal string. manifestHash is the hash of
    /// the raw bytes of meta.json (never of parsed JSON); a missing file fails the rehearsal here.
    function _write(
        uint256 deployerNonce,
        address[] memory owners,
        address[] memory vaultOwners,
        address safe,
        address vaultSafe,
        uint256 snapshotBlock
    ) internal {
        string memory o = "rehearsalSafe";
        vm.serializeAddress(o, "beneficiary", BENEFICIARY);
        vm.serializeUint(o, "deployerNonce", deployerNonce);
        vm.serializeBytes32(
            o,
            "manifestHash",
            keccak256(vm.readFileBinary(string.concat(snapshotDir, "out/", vm.toString(snapshotBlock), "/meta.json")))
        );
        vm.serializeAddress(o, "owners", owners);
        vm.serializeAddress(o, "safe", safe);
        vm.serializeString(o, "snapshotBlock", vm.toString(snapshotBlock));
        vm.serializeUint(o, "threshold", THRESHOLD);
        vm.serializeAddress(o, "vaultOwners", vaultOwners);
        string memory json = vm.serializeAddress(o, "vaultSafe", vaultSafe);
        vm.writeJson(json, string.concat(configDir, vm.toString(block.chainid), ".json"));
    }
}
