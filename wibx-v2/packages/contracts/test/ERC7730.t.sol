// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {VmSafe} from "forge-std/Vm.sol";
import {WBX} from "../src/WBX.sol";
import {Migrator} from "../src/Migrator.sol";
import {ReserveVault} from "../src/ReserveVault.sol";
import {DeployTestBase, DeployHarness} from "./Deploy.t.sol";

/// ERC-7730 descriptors vs the compiled contracts and Deploy._predicted. The v2 linter skips field checks until
/// the ABI is fetchable (undeployed contract), so this suite is the proof that keys, paths and addresses are real.
contract ERC7730Test is DeployTestBase {
    string internal constant MIGRATOR_JSON = "./erc7730/calldata-Migrator.json";
    string internal constant WBX_JSON = "./erc7730/calldata-WBX.json";
    string internal constant VAULT_JSON = "./erc7730/calldata-ReserveVault.json";
    string internal constant PERMIT_JSON = "./erc7730/eip712-permit-WBX.json";

    /// Which deployed address a descriptor must carry: WBX and Migrator come from Deploy._predicted, the vault is
    /// the CREATE at the deployer's nonce n.
    enum Target {
        Wbx,
        Migrator,
        Vault
    }

    WBX internal wbx;
    Migrator internal migrator;
    DeployHarness internal h;

    function setUp() public override {
        super.setUp();
        wbx = _newWbx(_newSafe(_owners3(), 2), TREE_TOTAL, new address[](0));
        migrator = new Migrator(wbx, ROOT); // right after _newWbx: the fixture pins MIGRATOR to n+2
        h = new DeployHarness("", "", "");
    }

    function test_migrator_claimFormat_matchesContract() public view {
        string memory json = vm.readFile(MIGRATOR_JSON);
        string[] memory keys = vm.parseJsonKeys(json, ".display.formats");
        assertEq(keys.length, 1, "formats");
        (string memory canon, string[] memory names) = _parse(keys[0]);
        assertEq(bytes4(keccak256(bytes(canon))), Migrator.claim.selector, "claim selector");
        _checkFields(json, keys[0], names);
        string[2] memory amounts = ["amount", "cap"];
        for (uint256 i; i < amounts.length; ++i) {
            string memory f = _field(json, keys[0], amounts[i]);
            assertEq(vm.parseJsonString(json, string.concat(f, ".format")), "tokenAmount", amounts[i]);
            assertEq(
                vm.parseJsonString(json, string.concat(f, ".params.token")),
                "$.metadata.constants.legacyWbx",
                amounts[i]
            );
        }
        assertEq(vm.parseJsonString(json, ".metadata.constants.legacyWbx"), vm.toString(address(migrator.OLD())));
        assertEq(vm.parseJsonString(json, ".metadata.info.url"), "https://wibx.io");
    }

    /// Exactly the five holder functions (no mint, no admin); multicall is readable only because every inner
    /// holder call has its own format in this same descriptor.
    function test_wbx_calldataFormats_matchContract() public view {
        string memory json = vm.readFile(WBX_JSON);
        string[] memory keys = vm.parseJsonKeys(json, ".display.formats");
        bytes4[5] memory expected = [
            wbx.transfer.selector,
            wbx.approve.selector,
            wbx.transferFrom.selector,
            wbx.permit.selector,
            wbx.multicall.selector
        ];
        assertEq(keys.length, expected.length, "formats");
        bool[5] memory seen;
        for (uint256 i; i < keys.length; ++i) {
            (string memory canon, string[] memory names) = _parse(keys[i]);
            bytes4 sel = bytes4(keccak256(bytes(canon)));
            uint256 j;
            while (j < expected.length && expected[j] != sel) ++j;
            assertLt(j, expected.length, string.concat("not a holder function: ", keys[i]));
            assertFalse(seen[j], string.concat("duplicate format: ", keys[i]));
            seen[j] = true;
            _checkFields(json, keys[i], names);
            _checkValues(json, keys[i], names, sel == wbx.approve.selector || sel == wbx.permit.selector);
            if (sel == wbx.multicall.selector) {
                string memory f = _field(json, keys[i], "data.[]");
                assertEq(vm.parseJsonString(json, string.concat(f, ".format")), "calldata", "multicall format");
                assertEq(vm.parseJsonString(json, string.concat(f, ".params.calleePath")), "@.to", "calleePath");
            }
        }
        _checkToken(json);
        _checkMax(json);
        assertEq(vm.parseJsonString(json, ".metadata.info.url"), "https://wibx.io");
    }

    /// Exactly the three vault functions that take a beneficiary; the amount shows as WBX with the token's
    /// symbol and decimals, the beneficiary as an address name.
    function test_vault_calldataFormats_matchContract() public view {
        string memory json = vm.readFile(VAULT_JSON);
        string[] memory keys = vm.parseJsonKeys(json, ".display.formats");
        bytes4[3] memory expected = [
            ReserveVault.withdraw.selector, ReserveVault.setBeneficiary.selector, ReserveVault.lockBeneficiary.selector
        ];
        assertEq(keys.length, expected.length, "formats");
        bool[3] memory seen;
        for (uint256 i; i < keys.length; ++i) {
            (string memory canon, string[] memory names) = _parse(keys[i]);
            bytes4 sel = bytes4(keccak256(bytes(canon)));
            uint256 j;
            while (j < expected.length && expected[j] != sel) ++j;
            assertLt(j, expected.length, string.concat("not a vault function: ", keys[i]));
            assertFalse(seen[j], string.concat("duplicate format: ", keys[i]));
            seen[j] = true;
            _checkFields(json, keys[i], names);
            _checkValues(json, keys[i], names, false);
            _checkLocalNamesOnly(json, keys[i], names);
            if (sel == ReserveVault.withdraw.selector) {
                string memory f = _field(json, keys[i], "amount");
                assertEq(vm.parseJsonString(json, string.concat(f, ".format")), "unit", "amount format");
                assertEq(vm.parseJsonString(json, string.concat(f, ".params.base")), wbx.symbol(), "unit base");
                assertEq(vm.parseJsonUint(json, string.concat(f, ".params.decimals")), wbx.decimals(), "unit decimals");
            }
        }
        assertEq(vm.parseJsonString(json, ".metadata.info.url"), "https://wibx.io");
    }

    /// The format key's keccak256 is the typehash the contract uses: a permit signed with it goes through.
    function test_permit_eip712_matchesContract() public {
        string memory json = vm.readFile(PERMIT_JSON);
        string[] memory keys = vm.parseJsonKeys(json, ".display.formats");
        assertEq(keys.length, 1, "formats");
        (, string[] memory names) = _parse(keys[0]);
        _checkFields(json, keys[0], names);
        _checkValues(json, keys[0], names, true);
        (, string memory name, string memory version,,,,) = wbx.eip712Domain();
        assertEq(vm.parseJsonString(json, ".context.eip712.domain.name"), name, "domain name");
        assertEq(vm.parseJsonString(json, ".context.eip712.domain.version"), version, "domain version");
        _checkToken(json);
        _checkMax(json);
        assertEq(vm.parseJsonString(json, ".metadata.info.url"), "https://wibx.io");

        (address alice, uint256 alicePk) = makeAddrAndKey("alice");
        address carol = makeAddr("carol");
        uint256 value = 10 ether;
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 sh = keccak256(abi.encode(keccak256(bytes(keys[0])), alice, carol, value, wbx.nonces(alice), deadline));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(alicePk, keccak256(abi.encodePacked("\x19\x01", wbx.DOMAIN_SEPARATOR(), sh)));
        wbx.permit(alice, carol, value, deadline, v, r, s);
        assertEq(wbx.allowance(alice, carol), value);
    }

    function test_deployments_matchPredicted() public view {
        _checkDeployments(vm.readFile(MIGRATOR_JSON), ".context.contract.deployments", Target.Migrator);
        _checkDeployments(vm.readFile(WBX_JSON), ".context.contract.deployments", Target.Wbx);
        _checkDeployments(vm.readFile(PERMIT_JSON), ".context.eip712.deployments", Target.Wbx);
        _checkDeployments(vm.readFile(VAULT_JSON), ".context.contract.deployments", Target.Vault);
    }

    /// `value` is a WBX tokenAmount (with the Unlimited threshold where it is an allowance); counterparties are
    /// addressName.
    function _checkValues(string memory json, string memory key, string[] memory names, bool allowance) internal view {
        for (uint256 i; i < names.length; ++i) {
            string memory p = names[i];
            if (_eq(p, "value")) {
                string memory f = _field(json, key, p);
                assertEq(vm.parseJsonString(json, string.concat(f, ".format")), "tokenAmount", key);
                assertEq(vm.parseJsonString(json, string.concat(f, ".params.tokenPath")), "@.to", key);
                if (allowance) {
                    assertEq(
                        vm.parseJsonString(json, string.concat(f, ".params.threshold")), "$.metadata.constants.max", key
                    );
                    assertEq(vm.parseJsonString(json, string.concat(f, ".params.message")), "Unlimited", key);
                }
            } else if (
                _eq(p, "to") || _eq(p, "from") || _eq(p, "spender") || _eq(p, "owner") || _eq(p, "expectedBeneficiary")
                    || _eq(p, "newBeneficiary")
            ) {
                string memory f = _field(json, key, p);
                assertEq(vm.parseJsonString(json, string.concat(f, ".format")), "addressName", key);
            }
        }
    }

    /// A vault beneficiary shows as the device's local name or the raw address, never an ENS name in its place.
    function _checkLocalNamesOnly(string memory json, string memory key, string[] memory names) internal view {
        for (uint256 i; i < names.length; ++i) {
            if (!_eq(names[i], "expectedBeneficiary") && !_eq(names[i], "newBeneficiary")) continue;
            string[] memory sources =
                vm.parseJsonStringArray(json, string.concat(_field(json, key, names[i]), ".params.sources"));
            assertEq(sources.length, 1, string.concat("sources ", names[i]));
            assertEq(sources[0], "local", string.concat("sources ", names[i]));
        }
    }

    function _checkToken(string memory json) internal view {
        assertEq(vm.parseJsonString(json, ".metadata.token.name"), wbx.name(), "token name");
        assertEq(vm.parseJsonString(json, ".metadata.token.ticker"), wbx.symbol(), "token ticker");
        assertEq(vm.parseJsonUint(json, ".metadata.token.decimals"), wbx.decimals(), "token decimals");
    }

    /// The "Unlimited" threshold is 2^255: a lower value (0x01 would show every approve as Unlimited) misleads.
    function _checkMax(string memory json) internal pure {
        assertEq(vm.parseJsonString(json, ".metadata.constants.max"), vm.toString(bytes32(uint256(1) << 255)), "max");
    }

    /// The label the device shows for each parameter path: a swap (cap/amount, from/to) fails here.
    function _label(string memory path) internal pure returns (string memory) {
        string[16] memory paths = [
            "value",
            "amount",
            "cap",
            "to",
            "from",
            "spender",
            "owner",
            "deadline",
            "proof",
            "nonce",
            "v",
            "r",
            "s",
            "data",
            "expectedBeneficiary",
            "newBeneficiary"
        ];
        string[16] memory labels = [
            "Amount",
            "Amount",
            "Snapshot balance",
            "To",
            "From",
            "Spender",
            "Owner",
            "Valid until",
            "Merkle proof",
            "Nonce",
            "Signature v",
            "Signature r",
            "Signature s",
            "Action",
            "Beneficiary",
            "New beneficiary"
        ];
        for (uint256 i; i < paths.length; ++i) {
            if (_eq(paths[i], path)) return labels[i];
        }
        revert(string.concat("no label pinned for ", path));
    }

    /// "fn(type a, type b)" → (canonical "fn(type,type)", names [a, b]). Every described function takes parameters.
    function _parse(string memory key) internal pure returns (string memory canon, string[] memory names) {
        string[] memory p = vm.split(key, "(");
        require(p.length == 2, "key shape");
        string memory list = vm.replace(p[1], ")", "");
        require(bytes(vm.trim(list)).length > 0, "no parameters");
        string[] memory params = vm.split(list, ",");
        canon = string.concat(p[0], "(");
        names = new string[](params.length);
        for (uint256 i; i < params.length; ++i) {
            string[] memory tn = vm.split(vm.trim(params[i]), " ");
            require(tn.length == 2, "param shape");
            canon = string.concat(canon, i == 0 ? "" : ",", tn[0]);
            names[i] = tn[1];
        }
        canon = string.concat(canon, ")");
    }

    function _fmt(string memory key) internal pure returns (string memory) {
        return string.concat(".display.formats['", key, "']");
    }

    function _fieldAt(string memory key, uint256 i) internal pure returns (string memory) {
        return string.concat(_fmt(key), ".fields[", vm.toString(i), "]");
    }

    /// The field whose path is `path` (fails if there is none).
    function _field(string memory json, string memory key, string memory path) internal view returns (string memory f) {
        for (uint256 i;; ++i) {
            f = _fieldAt(key, i);
            require(vm.keyExistsJson(json, f), string.concat("no field ", path));
            if (_eq(vm.parseJsonString(json, string.concat(f, ".path")), path)) return f;
        }
    }

    /// Field paths (".[]" dropped) are exactly the parameter names, each with its pinned label; only
    /// proof/nonce/v/r/s may be hidden (so every pinned `{placeholder}` stays a visible field); intent fits the
    /// 30 characters a Ledger shows untruncated; interpolatedIntent is the pinned text.
    function _checkFields(string memory json, string memory key, string[] memory names) internal view {
        assertLe(bytes(vm.parseJsonString(json, string.concat(_fmt(key), ".intent"))).length, 30, "intent > 30");
        bool[] memory seen = new bool[](names.length);
        uint256 n;
        for (; vm.keyExistsJson(json, _fieldAt(key, n)); ++n) {
            string memory f = _fieldAt(key, n);
            string memory path = vm.replace(vm.parseJsonString(json, string.concat(f, ".path")), ".[]", "");
            uint256 j = _indexOf(names, path);
            assertFalse(seen[j], string.concat("duplicate field ", path));
            seen[j] = true;
            assertEq(vm.parseJsonString(json, string.concat(f, ".label")), _label(path), string.concat("label ", path));
            string memory visible = string.concat(f, ".visible");
            if (vm.keyExistsJson(json, visible) && _eq(vm.parseJsonString(json, visible), "never")) {
                assertTrue(_hideable(path), string.concat("hidden field ", path));
            }
        }
        assertEq(n, names.length, "a parameter has no field");
        assertEq(
            vm.parseJsonString(json, string.concat(_fmt(key), ".interpolatedIntent")),
            _intent(vm.split(key, "(")[0]),
            string.concat("interpolatedIntent ", key)
        );
    }

    /// The exact interpolatedIntent per function, the first thing the device shows: a swapped pair of
    /// placeholders (from/to, owner/spender) or `{cap}` in place of `{amount}` fails here.
    function _intent(string memory fn) internal pure returns (string memory) {
        string[10] memory fns = [
            "claim",
            "transfer",
            "approve",
            "transferFrom",
            "permit",
            "multicall",
            "Permit",
            "withdraw",
            "setBeneficiary",
            "lockBeneficiary"
        ];
        string[10] memory intents = [
            "Burn {amount} of legacy WBX and receive the same amount of WBX v2",
            "Send {value} to {to}",
            "Allow {spender} to spend {value}",
            "Send {value} from {from} to {to}",
            "Apply {owner}'s permit letting {spender} spend {value}",
            "Run every action below in one transaction; if one fails, all revert",
            "Allow {spender} to spend {value} until {deadline}",
            "Withdraw {amount} to {expectedBeneficiary}",
            "Set vault beneficiary to {newBeneficiary}",
            "Lock vault beneficiary to {expectedBeneficiary}"
        ];
        for (uint256 i; i < fns.length; ++i) {
            if (_eq(fns[i], fn)) return intents[i];
        }
        revert(string.concat("no intent pinned for ", fn));
    }

    /// Each entry's address is the EIP-55 string of _predicted(deployments/<id>.json .deployer,
    /// script/config/<id>.json .deployerNonce); every chain with a deployments/<id>.json has an entry.
    function _checkDeployments(string memory json, string memory prefix, Target target) internal view {
        string memory ids = ",";
        uint256 n;
        for (; vm.keyExistsJson(json, string.concat(prefix, "[", vm.toString(n), "]")); ++n) {
            string memory e = string.concat(prefix, "[", vm.toString(n), "]");
            string memory id = vm.toString(vm.parseJsonUint(json, string.concat(e, ".chainId")));
            address deployer =
                vm.parseJsonAddress(vm.readFile(string.concat("./deployments/", id, ".json")), ".deployer");
            uint256 nonce =
                vm.parseJsonUint(vm.readFile(string.concat("./script/config/", id, ".json")), ".deployerNonce");
            (address wbxAt, address migratorAt) = h.exposed_predicted(deployer, nonce);
            address expected = target == Target.Vault
                ? vm.computeCreateAddress(deployer, nonce)
                : (target == Target.Migrator ? migratorAt : wbxAt);
            assertEq(
                vm.parseJsonString(json, string.concat(e, ".address")),
                vm.toString(expected),
                string.concat("chain ", id)
            );
            ids = string.concat(ids, id, ",");
        }
        assertGt(n, 0, "no deployment");
        VmSafe.DirEntry[] memory files = vm.readDir("./deployments");
        for (uint256 i; i < files.length; ++i) {
            if (files[i].isDir) continue;
            string[] memory parts = vm.split(files[i].path, "/");
            string memory id = vm.replace(parts[parts.length - 1], ".json", "");
            assertTrue(vm.contains(ids, string.concat(",", id, ",")), string.concat("missing chain ", id));
        }
    }

    function _hideable(string memory path) internal pure returns (bool) {
        return _eq(path, "proof") || _eq(path, "nonce") || _eq(path, "v") || _eq(path, "r") || _eq(path, "s");
    }

    function _indexOf(string[] memory names, string memory name) internal pure returns (uint256) {
        for (uint256 i; i < names.length; ++i) {
            if (_eq(names[i], name)) return i;
        }
        revert(string.concat("field is not a parameter: ", name));
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
