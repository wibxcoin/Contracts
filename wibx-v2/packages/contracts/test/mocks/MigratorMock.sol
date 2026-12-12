// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {WBX as WBXToken} from "../../src/WBX.sol";

/// Migrator getters without the back-pointer check: only to reach the script's postflight wiring branches.
contract MigratorMock {
    WBXToken public immutable WBX;
    bytes32 public immutable MERKLE_ROOT;

    constructor(WBXToken token, bytes32 root) {
        WBX = token;
        MERKLE_ROOT = root;
    }
}
