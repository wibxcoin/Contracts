# Safe signing — WiBX 2.0

This document is the procedure of every signer of the Safe that administers the WBX. It applies to every transaction of the treasury Safe: the pre-built emergency brake of Step 10 of `docs/launch/RUNBOOK.md`, the blocks, the emergency stop, the vault gate of Step 14 and the governance transactions of `docs/launch/GOVERNANCE.md`. It also applies to the vault Safe (`$VSAFE`), which operates the `ReserveVault`: the section "Vault catalog" lists its operations, including those of Step 14 of `docs/launch/RUNBOOK.md`. The central rule is a single one: **you sign a hash that you computed yourself from the intent, never a hash, calldata or nonce copied from the Safe{Wallet} UI or from the Safe Transaction Service.** This is exactly what failed in the Bybit incident (February 2025): the UI showed one transaction and the signers signed another.

CI (`packages/snapshot/src/docs.test.ts`) proves that the EIP-712 template of this document produces the hash of the verifiable example, that the `data` and `safeTxHash` of the vault example are recomputed from `packages/contracts/deployments/31337.json`, that every error the tool declares is explained here, and that no address, path or link breaks the rules of the launch documents.

## Principles

- **Build the `data` from the intent.** Use `cast calldata "<signature>" <arguments>` with the addresses of `packages/contracts/deployments/1.json` (and of `docs/launch/RUNBOOK.md`). Never use the UI copy button as a source.
- **Compare the full 32 bytes.** A hash matches only when all 64 hex digits are equal. Comparing the start and the end is not enough.
- **`operation` is always 0.** Refuse every transaction with `operation` other than 0, even if someone says it is a batch. A batch is a `WBX.multicall` with operation 0, decoded line by line by the tool.
- **One transaction at a time** during the go-live. A queue with several transactions changes the nonce and confuses the check.
- **Refuse anything that is not in the catalog** (section "Operation catalog"). When in doubt, refuse and escalate.
- **Run the tools on your own machine**, from your clone of the repo at the latest data commit: the Step 7 commit before the deploy, and the deploy commit of Step 12 after it (the launch tag plus the data commits; only the deploy commit has `packages/contracts/deployments/1.json`), with `pnpm install --frozen-lockfile` and `pnpm --filter @wibx/contracts run deps` already run. Never use someone else's output.
- **Check that only data came in after the launch tag.** The tag is pinned by name and by commit: `LAUNCH_TAG` and `LAUNCH_COMMIT` are the values every signer recorded in the section "Signer acceptance" of the launch record before Step 1, never a tag or a hash taken later from the operator, and never the nearest tag (anyone who can push can create a tag on a commit that changes the code). First:

  ```sh
  export LAUNCH_TAG=<the launch tag recorded in "Signer acceptance">
  export LAUNCH_COMMIT=<the full launch commit hash recorded in "Signer acceptance">
  [ "$(git rev-parse "$LAUNCH_TAG^{commit}")" = "$LAUNCH_COMMIT" ] && echo TAG_OK
  git diff --name-only "$LAUNCH_TAG" HEAD
  ```

  Without `TAG_OK` (the tag is missing, or it points at another commit): STOP and escalate. Then `git diff --name-only "$LAUNCH_TAG" HEAD` lists only paths that start with `packages/snapshot/excluded.json`, `packages/snapshot/contract-verdicts.json`, `packages/snapshot/unredeemable.json`, `packages/snapshot/out/`, `packages/contracts/script/config/1.json`, `packages/contracts/deployments/1.json`, `packages/contracts/broadcast/Deploy.s.sol/1/`, `packages/contracts/erc7730/calldata-Migrator.json`, `packages/contracts/erc7730/calldata-WBX.json`, `packages/contracts/erc7730/calldata-ReserveVault.json` or `packages/contracts/erc7730/eip712-permit-WBX.json` (the four descriptors get their chainId 1 entries in the deploy commit of Step 12). The two triage files are data paths only while their tests already hold: a new verdict or `unredeemable.json` entry at the final N is a code commit first (Step 4 of `docs/launch/RUNBOOK.md`). In `wibxcoin/Contracts`, where Wibx 2.0 lives in `wibx-v2/`, `git diff --name-only` returns paths from the repo root: each of these carries the `wibx-v2/` prefix (for example `wibx-v2/packages/snapshot/out/`), and any path outside `wibx-v2/` is also STOP. Any other path (code, scripts, documents): STOP and escalate.
- **`cast safe sign` and `cast safe propose` are not verification.** They sign the hash that the Safe Transaction Service returns, which is exactly the value that is not trusted.
- **Every signature is on the Ledger.** A private key is never passed in a flag, a file or an environment variable. The seed never leaves the device.

## SafeTxHash tool

`packages/contracts/script/SafeTxHash.s.sol` recomputes, offline, the EIP-712 hash of a Safe 1.4.1 transaction. It reads no RPC, file or environment variable, and it never signs or sends anything. Before any hash it describes the transaction in full: the `to`, the `value` and the decoded call, so the signer reads what is about to be signed.

**Command:**

```sh
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$SAFE" "$TO" 0 "$DATA" 0 "$NONCE")
```

`destroyBlackFunds` needs the 8-argument form, with the `reserveVault` of `packages/contracts/deployments/1.json` last (`"$VAULT"`, copied in full):

```sh
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256,address)" 1 "$SAFE" "$TO" 0 "$DATA" 0 "$NONCE" "$VAULT")
```

- The arguments, in order: `chainId`, Safe, `to`, `value`, `data`, `operation`, `nonce` and, in the 8-argument form, the reserve vault.
- The 7-argument form covers the whole catalog except `destroyBlackFunds`, which it refuses with `ReserveVaultRequired`. The 8-argument form refuses `destroyBlackFunds(vault)` with `CallForbidden`.
- The first argument is the `chainId`, and on mainnet it is always `1`. Without an RPC, `forge script` runs on chain 31337. If you pass another number, the hash differs from the UI and from the Ledger, and the right answer is to fix the argument, never to "trust the UI".
- `value` is `0` and `operation` is `0` (CALL) in every operation. There is no exception.
- `safeTxGas`, `baseGas`, `gasPrice`, `gasToken` and `refundReceiver` are always zero by project rule. The tool already fixes these fields at zero: a UI transaction with any of them non-zero gives another hash and must be refused.

**Expected output:** after `== Logs ==`, the Safe, then the decoded transaction, then the three hashes. A direct call:

```text
  Safe: <the Safe address>
  call to <to> value 0
  <function>(<arguments>)
  Domain hash: 0x<64 hex digits>
  Message hash: 0x<64 hex digits>
  safeTxHash: 0x<64 hex digits>
```

A `WBX.multicall` prints one line per inner call, in order:

```text
  Safe: <the Safe address>
  multicall to <to> value 0
  call 0 <function>(<arguments>)
  call 1 <function>(<arguments>)
  Domain hash: 0x<64 hex digits>
  Message hash: 0x<64 hex digits>
  safeTxHash: 0x<64 hex digits>
```

- Addresses are printed in EIP-55, amounts in decimal wei, and roles only by name: `BLOCKLISTER_ROLE` or `DESTROYER_ROLE`. Any other role, the admin role included, is refused.
- Check every printed line against the intent: the `to` is the full `$WBX` (or `$VAULT` in the vault catalog), the function and every argument are the ones you meant, and a multicall has exactly the calls you expect, in order. A line you did not expect: refuse.
- The function names come from the selector, whatever the `to`. That is why the `to` is compared in full with `packages/contracts/deployments/1.json`.

**Refusals:** if the tool ends with an error and does not print `safeTxHash:`, **do not sign**. The possible errors are:

- `OperationRefused`: `operation` other than 0. Every delegatecall is refused.
- `CallToSafeRefused`: the `to` is the Safe itself (owners, threshold, modules, guard).
- `ValueRefused`: `value` other than 0.
- `CallMalformed`: a `data` outside the canonical encoding, under 4 bytes, an empty multicall, or a multicall that is not the exact output of `cast calldata "multicall(bytes[])"`.
- `CallForbidden`: a forbidden function: `renounceRole`, `changeDefaultAdminDelay`, `renounceOwnership`, `beginDefaultAdminTransfer` to the zero address, or `destroyBlackFunds(vault)`.
- `CallUnknownSelector`: a function outside the catalog (for example `approve`, `transferFrom` or `mint`), or a vault function inside a multicall (the vault functions only pass as a direct call).
- `MulticallNested`: a multicall inside a multicall.
- `RoleRefused`: a `grantRole` or `revokeRole` on any role other than `BLOCKLISTER_ROLE` and `DESTROYER_ROLE`, the admin role included.
- `ReserveVaultRequired`: `destroyBlackFunds` without the 8th argument, the `reserveVault`.

## Verifiable example (practice before go-live)

Every signer reproduces this example on their own machine before Step 1 of the runbook. It is a `blockAccount` with fixed practice addresses, computed for the Safe 1.4.1 singleton on mainnet, and the same hashes are reproduced independently by the tool and by viem's `hashTypedData`.

| Field | Value |
|-------|-------|
| chainId | `1` |
| Safe (`verifyingContract`) | `0x41675C099F32341bf84BFc5382aF534df5C7461a` (the Safe 1.4.1 singleton) |
| to | `0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D` (a fixed practice address) |
| value, operation, nonce | `0`, `0`, `0` |
| data | `blockAccount(0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c)` (the rehearsal `reserveVault` in `packages/contracts/deployments/31337.json`, used here only as a fixed address) |

**Command:**

```sh
cast calldata "blockAccount(address)" 0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 0x41675C099F32341bf84BFc5382aF534df5C7461a 0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D 0 0x7c0a893d000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c 0 0)
```

**Expected result:**

- `cast calldata` prints exactly the `data` used on the second line: `0x7c0a893d000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c`.
- After `== Logs ==`, the tool prints these six lines:

```text
  Safe: 0x41675C099F32341bf84BFc5382aF534df5C7461a
  call to 0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D value 0
  blockAccount(0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c)
  Domain hash: 0xc4864056e21022913a49884ba9fb4035364d5c2ab8b40f0305583ae419c72f86
  Message hash: 0xd0f6a1cc2dd41cf3bcde9c8b446a1f179b5e4af7af4c9485972b5a931df9bfe7
  safeTxHash: 0xcd15056ab71df8ce5e499fe437cc105d8576dba7100dce118e0c23c20050abc1
```

Any difference, in any digit: STOP. Your clone, your toolchain or your command differs and must be fixed before the go-live.

**EIP-712 template (safetx.json).** This is the same transaction in the JSON format that `cast wallet sign --data --from-file` reads. The private path (section "Private path") uses this template, replacing only `domain.verifyingContract` with `$SAFE` and the `to`, `data`, `operation` and `nonce` fields with those of the real transaction (`operation` is always 0). The other fields stay exactly as they are: `chainId` 1, `value` 0, and the gas and refund fields at zero or the zero address.

```json
{
  "types": {
    "EIP712Domain": [
      { "name": "chainId", "type": "uint256" },
      { "name": "verifyingContract", "type": "address" }
    ],
    "SafeTx": [
      { "name": "to", "type": "address" },
      { "name": "value", "type": "uint256" },
      { "name": "data", "type": "bytes" },
      { "name": "operation", "type": "uint8" },
      { "name": "safeTxGas", "type": "uint256" },
      { "name": "baseGas", "type": "uint256" },
      { "name": "gasPrice", "type": "uint256" },
      { "name": "gasToken", "type": "address" },
      { "name": "refundReceiver", "type": "address" },
      { "name": "nonce", "type": "uint256" }
    ]
  },
  "primaryType": "SafeTx",
  "domain": {
    "chainId": 1,
    "verifyingContract": "0x41675C099F32341bf84BFc5382aF534df5C7461a"
  },
  "message": {
    "to": "0x5531480B2DAFb009EE2CD050076b9AAC31d4bA2D",
    "value": 0,
    "data": "0x7c0a893d000000000000000000000000c8cd5832f11e54b4abb6eb980f9e38ddfe5b570c",
    "operation": 0,
    "safeTxGas": 0,
    "baseGas": 0,
    "gasPrice": 0,
    "gasToken": "0x0000000000000000000000000000000000000000",
    "refundReceiver": "0x0000000000000000000000000000000000000000",
    "nonce": 0
  }
}
```

**Optional Ledger practice:** save the block above as `safetx.json` and run `cast wallet sign --data --from-file safetx.json --ledger`. Check that what the Ledger shows equals the Domain hash and the Message hash above (see section "Ledger") and discard the printed signature. It is useless: the domain is the Safe 1.4.1 singleton, which has no owners and never executes a transaction.

## Nonce

The nonce of a transaction is the on-chain `nonce()` of the Safe plus the number of queued transactions that execute before it:

```sh
ETH_RPC_URL="$MY_RPC" cast call "$SAFE" "nonce()(uint256)"
```

The value is the first number of the line: from 10000 on, cast 1.9.0 appends the scientific form in brackets (for example `12345 [1.234e4]`), which is why every capture into a variable uses `| cut -d' ' -f1`. During the go-live the queue is empty, so the nonce is the on-chain value. If the UI shows another nonce, **STOP**: do not sign, find out which transaction is in the queue and reconcile with the other signers before going on. The wrong nonce gives another hash, and an old transaction in the queue can execute in place of the one you reviewed.

## Ledger

Depending on the model and the app, the Ledger shows the Domain hash and the Message hash, the Safe address in place of the Domain hash, or a single hash (the `safeTxHash`) when the wallet falls back to `eth_sign`. The rule holds in every case: **every value the Ledger shows must be equal, in all 32 bytes, to a value printed by the tool** (`Safe:`, `Domain hash:`, `Message hash:` or `safeTxHash:`). If the Ledger shows a value that is not in the tool output, or if you cannot see the whole value, refuse the signature.

## Operation catalog

These are the only transactions a signer signs. `$WBX`, `$MIG`, `$SAFE`, `$VAULT` and `$VSAFE` come from `packages/contracts/deployments/1.json` (section "Variables" of `docs/launch/RUNBOOK.md`). The table below is for the treasury Safe (`$SAFE`): in it the `to` is always the WBX, `value` is 0 and `operation` is 0. The vault operations are in "Vault catalog", with the Safe `$VSAFE`, the `to` `$VAULT` and the nonce of `$VSAFE`. There is no minter role to grant or revoke: only the immutable `MIGRATOR` mints.

| Operation | When | How to build the `data` | Path |
|-----------|------|-------------------------|------|
| `blockAccount(address)` | Block a new address | `cast calldata "blockAccount(address)" "$X"` | Private path only |
| `unblockAccount(address)` | Unblock an address, only after the review and the wait of the section "Unblocking an address" of `docs/launch/GOVERNANCE.md` | `cast calldata "unblockAccount(address)" "$X"` | Private path only |
| `blockAccount(migrator)` | Emergency stop. Pre-built and signed in Step 10 of the runbook | `cast calldata "blockAccount(address)" "$MIG"` | Private path only |
| `unblockAccount(migrator)` | Resume the claims | `cast calldata "unblockAccount(address)" "$MIG"` | Private path only |
| `destroyBlackFunds(address)` | Only for an address that is already blocked (`cast call "$WBX" "isBlocked(address)(bool)" "$X"` prints `true`), under the headroom rule of `docs/launch/GOVERNANCE.md`. Hashed only with the 8-argument form, `"$VAULT"` last. Never for the vault: `destroyBlackFunds(vault)` is forbidden (section "Reserve vault" of `docs/launch/GOVERNANCE.md`) | `cast calldata "destroyBlackFunds(address)" "$X"` | Private path only |
| `transfer(address,uint256)` from the treasury | Treasury movement decided by governance. After it `CheckLive` no longer holds; the checks become direct `hasRole`/`isBlocked` reads (section "If something goes wrong" of the runbook) | `cast calldata "transfer(address,uint256)" "$RECIPIENT" "$VALUE_WEI"` | Safe{Wallet} UI allowed, with the check below |
| Treasury batch | Several treasury transfers in one transaction: a `WBX.multicall` with inner `transfer` calls, operation 0. The tool prints one `call i transfer(<to>, <amount>)` line per item. Recipe: section "Batch transfers" of the [v2 README](../../README.md#batch-transfers) | `cast calldata "multicall(bytes[])" "[$C0,$C1,…]"`, each `C` from `cast calldata "transfer(address,uint256)"` | Safe{Wallet} UI allowed, with the check below |
| `beginDefaultAdminTransfer(address)`, `cancelDefaultAdminTransfer()` | Admin rotation, signed by the old Safe | See `docs/launch/GOVERNANCE.md` | Safe{Wallet} UI allowed, with the check below |
| Admin rotation `multicall` | Admin rotation, signed by the new Safe after the delay: one operation 0 transaction to `WBX.multicall` that accepts the admin, grants the two roles to the new Safe and revokes them from the old one. The tool prints five lines, `call 0 acceptDefaultAdminTransfer()` to `call 4 revokeRole(DESTROYER_ROLE, <old Safe>)` | See `docs/launch/GOVERNANCE.md` | Safe{Wallet} UI allowed, with the check below |

**The pre-built brake after any treasury Safe transaction.** Every transaction of the treasury Safe in this table (a `transfer`, a treasury batch, `beginDefaultAdminTransfer`, `cancelDefaultAdminTransfer`, a block or an unblock) consumes the treasury Safe nonce, and the signatures of the pre-built brake of Step 10 of `docs/launch/RUNBOOK.md` become invalid. Rebuild the brake with the Step 10 recipe, at the new nonce and with the `$MIG` of `packages/contracts/deployments/1.json`, right after the transaction executes. After the admin rotation the old Safe no longer holds `BLOCKLISTER_ROLE` and its brake would revert: from then on the brake is built and signed by `$NEW_SAFE`, at the nonce of `$NEW_SAFE`.

### Vault catalog

The vault Safe (`$VSAFE`) signs only these operations, always with `to` `$VAULT`, `value` 0, `operation` 0 and the nonce of `$VSAFE`. Exception: `acceptOwnership()` is signed by the new Safe (`$NEW_VSAFE`), with its own nonce. The vault functions are only ever a direct call, never inside a `multicall` (the tool refuses them there with `CallUnknownSelector`).

| Operation | Safe that signs | When | How to build the `data` | Path |
|-----------|-----------------|------|-------------------------|------|
| `withdraw(amount, expectedBeneficiary)` | `$VSAFE` | The test withdraw of Step 14 of `docs/launch/RUNBOOK.md` and the withdrawals decided by governance. Pays the vault beneficiary only if it is `expectedBeneficiary`; otherwise it reverts with `BeneficiaryMismatch` and nothing moves. After the first withdraw `CheckLive` no longer holds | `cast calldata "withdraw(uint256,address)" "$AMOUNT_WEI" "$BENEFICIARY"` | Safe{Wallet} UI allowed, with the check below |
| `setBeneficiary(address)` | `$VSAFE` | Only before the lock, between sub-steps 1 and 2 of Step 14. The vault refuses (`InvalidBeneficiary`) the zero address, the vault itself, the WBX, the Migrator and the old token. The test withdraw and the two-provider re-confirmation of Step 14 are repeated for the new destination, recorded as "Final beneficiary", before any lock | `cast calldata "setBeneficiary(address)" "$NEW_BENEFICIARY"` | Safe{Wallet} UI allowed, with the check below |
| `lockBeneficiary(expectedBeneficiary)` | `$VSAFE` | Once, in a tx of its own, only in Step 14, after the test withdraw and the re-read on two providers. Locks only if the vault beneficiary is `expectedBeneficiary`; otherwise it reverts with `BeneficiaryMismatch`. Irreversible | `cast calldata "lockBeneficiary(address)" "$BENEFICIARY"` | Safe{Wallet} UI allowed, with the check below |
| `transferOwnership(address)` | `$VSAFE` | Propose a new vault owner, a Safe checked as in the subsection "Vault owner change" of `docs/launch/GOVERNANCE.md` | `cast calldata "transferOwnership(address)" "$NEW_VSAFE"` | Safe{Wallet} UI allowed, with the check below |
| `transferOwnership(address(0))` (cancel) | `$VSAFE` | Cancel the proposal before it is accepted | `cast calldata "transferOwnership(address)" 0x0000000000000000000000000000000000000000` | Safe{Wallet} UI allowed, with the check below |
| `acceptOwnership()` | `$NEW_VSAFE` | The new Safe accepts the proposal, with its own nonce | `cast calldata "acceptOwnership()"` | Safe{Wallet} UI allowed, with the check below |

The `safeTxHash` of each one comes from the tool, for the Safe and the nonce of whoever signs:

```sh
DATA="$(cast calldata "withdraw(uint256,address)" "$AMOUNT_WEI" "$BENEFICIARY")"
NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
```

For `acceptOwnership()` the Safe and the nonce are those of the new Safe:

```sh
DATA="$(cast calldata "acceptOwnership()")"
NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$NEW_VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$NEW_VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
```

- The Safe and the `to` the UI shows must be `$VSAFE` (or `$NEW_VSAFE`, for the accept) and `$VAULT`. Anything else: refuse.
- The tool prints `call to <VAULT> value 0` and the decoded call: compare both with the catalog line.
- `$BENEFICIARY` is the destination of the "Reference addresses" table of `docs/launch/RUNBOOK.md` (`$NEW_BENEFICIARY` after an approved change made before the lock), never a value read from the vault being signed. The tool prints it in full in the decoded line (`withdraw(<amount>, <beneficiary>)` or `lockBeneficiary(<beneficiary>)`): compare it with that table, digit by digit.
- Outside this catalog the vault Safe signs nothing: in particular `renounceOwnership()`, which always reverts (the tool refuses it with `CallForbidden`), and any call to the Safe itself.
- Examples with computed values: section "Vault example (rehearsal)".

**Check of what the UI shows.** For the transactions that go through the UI, copy the `data` it shows into `UI_DATA` and compare it with the `DATA` you built:

```sh
[ "$(printf '%s' "$UI_DATA" | tr 'A-F' 'a-f')" = "$DATA" ] && echo EQUAL
cast decode-calldata "transfer(address,uint256)" "$DATA"
```

- The first line must print `EQUAL`. That is the test: the UI `data` is, byte for byte, what you built from the intent. Without `EQUAL`, refuse.
- `cast decode-calldata` (offline) shows the arguments in readable form; use the signature of the catalog line. Beware: in cast 1.9.0 it does **not** check the selector and decodes without error a `data` of another function. So it is only for reading, never a proof. The decoded lines of the tool are the reading that counts.
- Besides the `data`, the `to`, the `value`, the `operation`, the gas fields and the nonce in the UI must be the ones you passed to `SafeTxHash`, and the UI hash must equal the printed `safeTxHash:`.

**Outside the catalog:** any other transaction, and in particular any call to the Safe itself (owners, threshold, modules, guard, fallback handler) or `changeDefaultAdminDelay` on the WBX, is refused. A change like that needs a new governance decision and a new version of this document.

## Vault example (rehearsal)

Practice before the go-live with the rehearsal addresses (chainId `1`, nonce `0`). The values come from `packages/contracts/deployments/31337.json` and from `packages/contracts/script/VaultRehearsal.s.sol`, and CI recomputes all of them with viem. A real vault operation on mainnet uses `$VSAFE`, `$VAULT` and the real nonce, never these values.

| Field | Value |
|-------|-------|
| chainId | `1` |
| Vault Safe (`verifyingContract`) | `0xe10d54FB65988bD998a863663Fa7c24b06b0fA10` (`vaultSafe`) |
| to | `0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c` (`reserveVault`) |
| value, operation, nonce | `0`, `0`, `0` |

**Command:**

```sh
cast calldata "withdraw(uint256,address)" 1000000000000000000000 0xC1AB0c708aA638aD492D99383217C033f0eeaB95
cast calldata "setBeneficiary(address)" 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955
cast calldata "lockBeneficiary(address)" 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955
cast calldata "transferOwnership(address)" 0xa0Ee7A142d267C1f36714E4a8F75612F20a79720
cast calldata "transferOwnership(address)" 0x0000000000000000000000000000000000000000
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 0xe10d54FB65988bD998a863663Fa7c24b06b0fA10 0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c 0 "$DATA" 0 0)
```

The last line runs once per operation, with the `data` printed by the matching `cast calldata` line in `DATA`.

**Expected result:**

| Operation | `data` | `safeTxHash` |
|-----------|--------|--------------|
| `withdraw(1000e18, 0xC1AB0c708aA638aD492D99383217C033f0eeaB95)` | `0x00f714ce00000000000000000000000000000000000000000000003635c9adc5dea00000000000000000000000000000c1ab0c708aa638ad492d99383217c033f0eeab95` | `0xfb9b9297258bbfdca69e75f423756817e61d5216647e2e8994d67217bd4fca57` |
| `setBeneficiary(0x14dC79964da2C08b23698B3D3cc7Ca32193d9955)` | `0x1c31f71000000000000000000000000014dc79964da2c08b23698b3d3cc7ca32193d9955` | `0x453b776e60386f53c1568e5221fb26235b40f584656165d45b21895d4f5e4e1a` |
| `lockBeneficiary(0x14dC79964da2C08b23698B3D3cc7Ca32193d9955)` | `0xc0e27b6b00000000000000000000000014dc79964da2c08b23698b3d3cc7ca32193d9955` | `0x09c9886672a6613f5974fa9adde75eb2ef8b5992ba5ecdd0b8817e7723ec4178` |
| `transferOwnership(0xa0Ee7A142d267C1f36714E4a8F75612F20a79720)` | `0xf2fde38b000000000000000000000000a0ee7a142d267c1f36714e4a8f75612f20a79720` | `0xdbe2f31c1fdaad3c689672baad2e448cdfaa4be3c4fb0556f6582533d2b4778b` |
| `transferOwnership(address(0))` (cancel) | `0xf2fde38b0000000000000000000000000000000000000000000000000000000000000000` | `0xb2bc98477a7a76b96ba229e103798c1560cb7edf447c12d71d571c8137457f4f` |

The withdraw pays the original beneficiary (`beneficiary` of `deployments/31337.json`) and the lock names the new one (`NEW_BENEFICIARY`, after the `setBeneficiary` of the rehearsal).

`acceptOwnership()` (`0x79ba5097`) has no line: the signer is the new Safe, so the hash uses `$NEW_VSAFE` and its nonce. Any difference, in any digit: STOP.

## Private path (blockAccount and emergency stop)

`blockAccount`, `unblockAccount`, `destroyBlackFunds` and the emergency stop are never proposed in Safe{Wallet}: the Safe Transaction Service queue is visible before execution, and whoever is about to be blocked can move the funds first. These cases are signed outside the UI and sent through a private RPC, without going through the public mempool.

1. **Each signer** builds the transaction from the intent and computes the hash:

   ```sh
   TO="$WBX"
   OP=0
   DATA="$(cast calldata "blockAccount(address)" "$X")"
   NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$SAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$SAFE" "$TO" 0 "$DATA" "$OP" "$NONCE")
   export SAFE_TX_HASH=<the printed safeTxHash, in full>
   ```

   Set `X` (the address to block, unblock or destroy) before this block: without it `cast calldata` fails and no `safeTxHash` is printed. The `DATA=` line is only for `blockAccount`; for `unblockAccount` and `destroyBlackFunds` replace its signature, and for any other transaction sent through this path (the admin rotation `multicall` of `docs/launch/GOVERNANCE.md`, for example) skip the `DATA=` line and keep the `DATA` built for it. `TO` and `OP` stay `$WBX` and `0` in every operation. For `destroyBlackFunds`, run the 8-argument form of section "SafeTxHash tool", with `"$VAULT"` last. The following steps read the same variables, so nothing is edited by hand. The signers agree on the address `X` and the `safeTxHash` over a private channel. Different hashes between signers: STOP.

2. **Each signer** fills the `safetx.json` template of section "Verifiable example" (saved as `safetx-template.json`) with the values of this transaction and signs on the Ledger:

   ```sh
   jq --arg safe "$SAFE" --arg to "$TO" --arg data "$DATA" --argjson op "$OP" --argjson nonce "$NONCE" '.domain.verifyingContract = $safe | .message.to = $to | .message.data = $data | .message.operation = $op | .message.nonce = $nonce' safetx-template.json > safetx.json
   cast wallet sign --data --from-file safetx.json --ledger
   ```

   Every value the Ledger shows must equal the Domain hash, the Message hash or the `safeTxHash` of step 1 (section "Ledger"). Outside the default derivation path, add `--mnemonic-derivation-path "<path>"`. The command prints the signature (65 bytes, ending in `1b` or `1c`). The signer sends their owner address and the signature to the executor over the private channel.

3. **The executor** checks each signature and orders them:

   ```sh
   cast wallet verify --address "$OWNER" --no-hash "$SAFE_TX_HASH" "$SIG"
   ETH_RPC_URL="$MY_RPC" cast call "$SAFE" "getOwners()(address[])"
   printf '%s %s\n' "$OWNER_1" "$SIG_1" "$OWNER_2" "$SIG_2" | tr 'A-F' 'a-f' | LC_ALL=C sort
   SIGS="$(cast concat-hex <signature of the 1st line> <signature of the 2nd line>)"
   ```

   - `cast wallet verify` prints `Validation succeeded` for each owner/signature pair, and each owner is in the `getOwners()` list. Any failure: STOP.
   - Use exactly the threshold number of signatures.
   - `SIGS` concatenates the signatures **in ascending order of the owner address**, the order printed by `sort` (the same as `packages/contracts/script/SafeExec.s.sol`). Out of order, the Safe refuses.

4. **Dry run** (the executor, with their own RPC):

   ```sh
   ETH_RPC_URL="$MY_RPC" cast call "$SAFE" "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)(bool)" "$TO" 0 "$DATA" "$OP" 0 0 0 0x0000000000000000000000000000000000000000 0x0000000000000000000000000000000000000000 "$SIGS" --from "$EXECUTOR"
   ```

   It must print `true`. A revert (for example `GS026`: a signature out of order, from a non-owner or over another hash) or `false`: STOP, do not send.

5. **Send** through Flashbots Protect with full privacy, signed on the executor's Ledger:

   ```sh
   cast send "$SAFE" "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)" "$TO" 0 "$DATA" "$OP" 0 0 0 0x0000000000000000000000000000000000000000 0x0000000000000000000000000000000000000000 "$SIGS" --rpc-url "https://rpc.flashbots.net?hint=hash" --ledger --from "$EXECUTOR"
   ```

   The `EXECUTOR` is any Ledger address with ETH for gas; it does not need to be an owner. Write down the tx hash that `cast send` prints.

6. **Status** at `https://protect.flashbots.net/tx/<tx hash>`: `PENDING` (the builder is still trying), `INCLUDED` (on chain) or `FAILED` (not included within 25 blocks). Protect does not include a transaction that reverts, so a tx that would revert never shows up on chain. On `FAILED`, nothing was executed: redo the dry run and resend with a higher tip, for example `--priority-gas-price 2000000000` (2 gwei, in wei). After `INCLUDED`, `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$X"` prints `true`.

Always use `?hint=hash` through `--rpc-url`. Never use the `--flashbots` flag of cast: it sends to the `/fast` endpoint, which shares the transaction data with searchers. And never propose these transactions in Safe{Wallet}, not even "to check".

## Emergency stop

- **Stop:** `blockAccount(migrator)`, through the private path above with `X="$MIG"`. At the go-live it is the pre-built tx of Step 10 of `docs/launch/RUNBOOK.md`: repeat the dry run (step 4) and send it through steps 5 and 6. With the Migrator blocked, every claim reverts atomically: the `_update` of `packages/contracts/src/WBX.sol` refuses the mint because the Migrator is the `_msgSender()`, and the burn on the old token is undone with it (proven by `test_claim_migratorBlocked_thenUnblocked_resumes` in `packages/contracts/test/Migrator.t.sol`). Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"`, which prints `true`. While the brake is applied, `CheckLive` reverts with `LiveAccountBlocked`.
- **Resume:** `unblockAccount(migrator)`, through the same path. Then `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"` prints `false`, and the claims resume where they stopped. There is no role to check: the Migrator is the immutable minter of the WBX. `CheckLive` does not apply here: it only holds at the go-live (section "If something goes wrong" of `docs/launch/RUNBOOK.md`).
- **Vault brake:** `blockAccount(vault)` signed by the treasury Safe (`$SAFE`), through the private path above with `X="$VAULT"`. With the vault blocked, every `withdraw` reverts. Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$VAULT"`, which prints `true`. Resume with `unblockAccount(vault)`, through the same path: the same command prints `false`. Never `destroyBlackFunds(vault)` (section "Reserve vault" of `docs/launch/GOVERNANCE.md`).

## Signer acceptance

Each signer fills one line after reproducing the verifiable example on their own machine and checking the Ledger screen with the optional practice (or on a real go-live signature). Signing here means: I read this procedure, I reproduced the `blockAccount` vector and I will refuse every transaction that does not pass these checks, including every transaction with `operation` other than 0.

Before Step 1, the signers agree on the launch tag (the code they accept) and record its name and its full commit hash below. Each signer reads the hash on their own clone with `git rev-parse "<launch tag>^{commit}"`, and every signer must get the same 40 hex digits. These two values are the `LAUNCH_TAG` and `LAUNCH_COMMIT` of the principle "Check that only data came in after the launch tag" and of Steps 1, 9, 10 and 13 of `docs/launch/RUNBOOK.md`; nobody changes them after this sign-off, except through a complete new acceptance of this section (Step 4 of `docs/launch/RUNBOOK.md`, a new exclusion at N): every signer fills new lines with the new launch tag and commit, the old values are struck, not erased, and Step 1 of the runbook is redone at the new tag.

The filled-in copy of this section (the launch tag and commit, the tables and the sign-offs) belongs to the launch record (section "Step format" of `docs/launch/RUNBOOK.md`): it is kept outside the repo, signed by every signer, and never committed, because any change to a launch document after the launch tag makes the tag check of Steps 9, 10 and 13 STOP. This file stays blank.

Launch tag: ____  Launch commit: ____

| Signer (owner address) | Vector reproduced (same `safeTxHash`) | Ledger screen equal to the tool | When (UTC) |
|------------------------|---------------------------------------|---------------------------------|------------|
| ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit: ____

Each signer of the vault Safe reproduces the vector and the `withdraw` line of "Vault example (rehearsal)" on their own machine and checks the Ledger screen.

| Vault Safe signer (owner address) | Vector reproduced | Vault example reproduced (withdraw) | Ledger screen equal to the tool | When (UTC) |
|-----------------------------------|-------------------|-------------------------------------|---------------------------------|------------|
| ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit: ____
