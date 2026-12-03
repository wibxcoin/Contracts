# Governance — WiBX 2.0

This document holds the rules the Safe signers accept before the go-live: who can mint WBX, the emergency brake, how the token admin moves to another Safe and how the reserve vault is operated. Every transaction here is signed through the procedure in `docs/launch/SAFE-SIGNING.md`, with the hash computed by the signer from the intent.

The WBX roles (`packages/contracts/src/WBX.sol`):

- `DEFAULT_ADMIN_ROLE`: the Safe. Grants and revokes the other roles. It only changes hands through the two-step transfer with a 2-day delay (`AccessControlDefaultAdminRules` from OpenZeppelin 5.7.0).
- `BLOCKLISTER_ROLE`: the Safe. `blockAccount` and `unblockAccount`.
- `DESTROYER_ROLE`: the Safe. `destroyBlackFunds`, only on blocked addresses.
- `MIGRATOR`: not a role. An immutable address written in the constructor (the Migrator, `packages/contracts/src/Migrator.sol`, predicted at `deployerNonce + 2`), and the only address that mints. No role or setter changes it.
- The `ReserveVault` uses no WBX role: its owner is the vault Safe, a different Safe (section "Reserve vault").

## Minting

- `mint` from any address other than the `MIGRATOR` reverts with `NotMigrator`. There is no minter role for the Safe to grant, no second migration round and no mint kill switch.
- Claims open in the deploy block. Allocations not yet claimed stay claimable on the same Migrator, with no deadline.
- The headroom that `destroyBlackFunds` frees under the cap (NatSpec of `destroyBlackFunds` in `packages/contracts/src/WBX.sol`) is never minted again: only the `MIGRATOR` mints, and only up to each leaf's cap. The biggest such case is the vault: `destroyBlackFunds(vault)` is forbidden (section "Reserve vault").
- **Known behavior, accepted:** the `Migrator` checks the caller's leaf and unused cap, not where the old WBX it burns came from. Old WBX that reaches a leaf with unused cap after the snapshot (a leaf that sold its balance after N) migrates through that leaf, once: the claimed amount only grows and never passes the leaf's cap, so a cap cannot be reused and the new supply never exceeds the planned total. At N every leaf's cap equals its balance, so unused cap starts at zero and grows only when a leaf sells old WBX instead of migrating. The incident wallets have no leaf, are blocked from the constructor on and are watched after N.
- **Emergency brake:** `blockAccount(migrator)` by the treasury Safe. While the Migrator is blocked, every claim reverts atomically and the holder keeps the old tokens. It is reversible: `unblockAccount(migrator)` resumes the claims where they stopped (`test_claim_migratorBlocked_thenUnblocked_resumes` in `packages/contracts/test/Migrator.t.sol`). The brake is pre-built and signed in Step 10 of `docs/launch/RUNBOOK.md`, and executed through the private path of `docs/launch/SAFE-SIGNING.md`.
- Machine check at the go-live: `CheckLive` with `--sig "check()"` in Step 13 of `docs/launch/RUNBOOK.md` checks the live contracts against `packages/contracts/deployments/1.json`. It holds only at the go-live: while the brake is applied it reverts with `LiveAccountBlocked`, and after any treasury movement or vault transaction the same facts are checked with direct `cast call` reads.

## Reserve vault

- **The vault:** `packages/contracts/src/ReserveVault.sol` (`Ownable2Step`, immutable, WBX only, no `receive`, no `fallback` and no rescue) holds the 1.2B (`RESERVE_SUPPLY`) minted at deploy. The maximum supply of the new WBX is 13.2B (`MAX_SUPPLY`) = `MIGRATION_SUPPLY` 12B (holders and treasury) + `RESERVE_SUPPLY` 1.2B (vault).
- **Vault Safe:** its own Safe 1.4.1, 2-of-3 (3 owners, threshold 2), different from the treasury Safe. The `_checkVaultSafe` preflight in `packages/contracts/script/Deploy.s.sol` refuses the deploy otherwise (`VaultSafeIsTreasurySafe`, `OwnerCountMismatch`, `VaultSafeSameOwners`), and `CheckLive` checks it again.
- **What the owner can and cannot do:**
  - `withdraw(uint256 amount)` always pays the `beneficiary` (`TOKEN.safeTransfer`) and reverts with `ZeroAmount` if `amount` is 0. There is no per-transaction limit: two signers move the whole 1.2B at once. Only the destination is fixed. The `beneficiary` starts at `0xC1AB0c708aA638aD492D99383217C033f0eeaB95` (`BENEFICIARY` in `packages/contracts/script/Deploy.s.sol`).
  - `setBeneficiary(address)` only before the lock (`BeneficiaryIsLocked` after it). It reverts with `InvalidBeneficiary` for the zero address, the vault itself or the token, and with `BeneficiaryUnchanged` for the same address.
  - `lockBeneficiary()` is one-way: a second call reverts with `AlreadyLocked`, and the event `BeneficiaryLocked(address indexed beneficiary)` records the locked destination.
  - `transferOwnership(address)`, `acceptOwnership()` and the cancel with `transferOwnership(address(0))` follow `Ownable2Step` (subsection "Vault owner change"). `renounceOwnership()` always reverts with `RenounceOwnershipDisabled`.
- **Accepted trust model:** the treasury Safe, which holds `BLOCKLISTER_ROLE`, can call `blockAccount(vault)` as an emergency brake: every `withdraw` reverts with `AccountBlocked` until `unblockAccount(vault)`. The vault is not exempt from the blocklist (by design), and a blocked `beneficiary` also stops the withdrawals. Whoever accepts this document accepts that the treasury Safe has this power.
- **`destroyBlackFunds(vault)` is forbidden by policy:** it needs `DESTROYER_ROLE` (the treasury Safe) and a blocked vault, and it would burn the 1.2B reserve. The room it frees under the cap is never minted again, because only the `MIGRATOR` mints, and only up to each leaf's cap, so the burn would simply destroy the reserve. Nothing on chain prevents it: the signers do, by refusing the transaction (it is outside the catalog of `docs/launch/SAFE-SIGNING.md`, and the tool refuses it with `CallForbidden`).
- **The lock (`lockBeneficiary`):** executed only after the vault gate of Step 14 of `docs/launch/RUNBOOK.md`, in its own transaction, never at deploy. Consequences: a wrong `beneficiary`, or one without a key, leaves the reserve stuck; a `beneficiary` blocked after the lock freezes the reserve until it is unblocked; `transferOwnership` still works after the lock (it changes who decides when, not where the funds go).
- **Owners shared between the two Safes:** the recommendation is no shared owner. The preflight only refuses an identical set (`VaultSafeSameOwners`). With threshold 2, two shared owners sign on both Safes. Any partial overlap is recorded (who and why) in Step 1 of `docs/launch/RUNBOOK.md`, before the deploy.

### Vault owner change

**(0) Check the new Safe.** The new vault Safe (`$NEW_VSAFE`) must already be deployed on mainnet and goes through the same checks as item (0) of "Admin rotation", with `$NEW_VSAFE` in place of `$NEW_SAFE`, and through the owner policy above.

**(1) Start.** The vault Safe (`$VSAFE`) signs `transferOwnership(address)` to `$NEW_VSAFE` on the vault (`$VAULT`), with the hash from the procedure in `docs/launch/SAFE-SIGNING.md`:

```sh
DATA="$(cast calldata "transferOwnership(address)" "$NEW_VSAFE")"
ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "pendingOwner()(address)"
```

After execution, `pendingOwner()` prints `$NEW_VSAFE`. Before the accept, the vault Safe can back out by signing `transferOwnership(address(0))` (`cast calldata "transferOwnership(address)" 0x0000000000000000000000000000000000000000`).

**(2) Accept.** The new Safe signs `acceptOwnership()` with its own address and nonce:

```sh
DATA="$(cast calldata "acceptOwnership()")"
ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "owner()(address)"
ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "pendingOwner()(address)"
```

After execution, `owner()` prints `$NEW_VSAFE` and `pendingOwner()` prints the zero address. From then on `CheckLive` no longer holds without a change, because it compares against the `vaultSafe` in `packages/contracts/script/config/1.json`. The variables `$VAULT`, `$VSAFE` and `$NEW_VSAFE` come from the "Variables" section of `docs/launch/RUNBOOK.md`.

## Admin rotation

The rotation moves `DEFAULT_ADMIN_ROLE` from the current Safe (`$SAFE`, the old one) to a new Safe (`$NEW_SAFE`) and takes `BLOCKLISTER_ROLE` and `DESTROYER_ROLE` with it. The OpenZeppelin transfer moves only the admin: the old Safe keeps the other roles until someone revokes them. So the new Safe grants both roles to itself and revokes them from the old Safe in the same transaction in which it accepts the admin.

**(0) Check the new Safe before any transaction.** It must already be deployed on mainnet (the Wintermute lesson: a Safe address with no contract on chain yet can end up with another owner).

```sh
ETH_RPC_URL="$MY_RPC" cast codehash "$NEW_SAFE"
ETH_RPC_URL="$MY_RPC" cast storage "$NEW_SAFE" 0
ETH_RPC_URL="$MY_RPC" cast call "$NEW_SAFE" "getModulesPaginated(address,uint256)(address[],address)" 0x0000000000000000000000000000000000000001 10
ETH_RPC_URL="$MY_RPC" cast storage "$NEW_SAFE" 0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8
ETH_RPC_URL="$MY_RPC" cast call "$NEW_SAFE" "getOwners()(address[])"
ETH_RPC_URL="$MY_RPC" cast call "$NEW_SAFE" "getThreshold()(uint256)"
```

- `cast codehash` prints `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c` (the canonical Safe 1.4.1 proxy, `SAFE_PROXY_CODEHASH` in `packages/contracts/script/Deploy.s.sol`).
- Slot 0 holds the Safe 1.4.1 singleton, `0x41675C099F32341bf84BFc5382aF534df5C7461a`, or the SafeL2 1.4.1, `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`, left-padded with zeros to 32 bytes.
- `getModulesPaginated` prints an empty list `[]`: no module.
- The guard slot prints 32 zero bytes: no guard.
- `getOwners()` lists exactly the owners accepted for the new Safe, and `getThreshold()` prints a number ≥ 2.
- Any difference: STOP. A module or a guard would let a single key act as the Safe, and that Safe is about to become the admin.

Rehearse the whole rotation (the transactions of items 1 and 3, with the delay) on a local mainnet fork before the real one. The repo already rehearses it in `packages/contracts/test/AdminRotation.fork.t.sol` (`test_fork_rotation_oneOperationZeroMulticall`, `test_fork_rotation_beforeDelay_revertsAtomically`).

**(1) Start.** The old Safe calls `beginDefaultAdminTransfer(newSafe)` on the WBX (`operation` 0), through the procedure in `docs/launch/SAFE-SIGNING.md`:

```sh
DATA="$(cast calldata "beginDefaultAdminTransfer(address)" "$NEW_SAFE")"
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "pendingDefaultAdmin()(address,uint48)"
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "defaultAdminDelay()(uint48)"
```

After execution, `pendingDefaultAdmin()` prints `$NEW_SAFE` and the `schedule` (a Unix timestamp), and `defaultAdminDelay()` prints `172800 [1.728e5]` (2 days in seconds; cast 1.9.0 annotates every integer ≥ 10000 with its scientific form in brackets, and the value is the first number on the line).

**(2) Wait.** The accept only goes through once the `schedule` is strictly in the past (`schedule < block.timestamp`). Check with `ETH_RPC_URL="$MY_RPC" cast block latest -f timestamp`, which must print a number greater than the `schedule`. While waiting, the old Safe can back out with `cancelDefaultAdminTransfer()` (`cast calldata "cancelDefaultAdminTransfer()"`), for example if any doubt about the new Safe comes up.

**(3) Accept and move the roles in one operation 0.** The new Safe signs a single Safe transaction, `operation` 0, to `$WBX`, whose `data` is a `multicall` of five calls, in this order: `acceptDefaultAdminTransfer()`, `grantRole(BLOCKLISTER_ROLE, newSafe)`, `grantRole(DESTROYER_ROLE, newSafe)`, `revokeRole(BLOCKLISTER_ROLE, oldSafe)` and `revokeRole(DESTROYER_ROLE, oldSafe)`. Each signer of the new Safe builds it alone and hashes it with the new Safe's address and nonce:

```sh
BL="$(cast keccak BLOCKLISTER_ROLE)"
DE="$(cast keccak DESTROYER_ROLE)"
C0="$(cast calldata "acceptDefaultAdminTransfer()")"
C1="$(cast calldata "grantRole(bytes32,address)" "$BL" "$NEW_SAFE")"
C2="$(cast calldata "grantRole(bytes32,address)" "$DE" "$NEW_SAFE")"
C3="$(cast calldata "revokeRole(bytes32,address)" "$BL" "$SAFE")"
C4="$(cast calldata "revokeRole(bytes32,address)" "$DE" "$SAFE")"
DATA="$(cast calldata "multicall(bytes[])" "[$C0,$C1,$C2,$C3,$C4]")"
NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$NEW_SAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$NEW_SAFE" "$WBX" 0 "$DATA" 0 "$NONCE")
```

Expected output:

```text
  Safe: <NEW_SAFE>
  multicall to <WBX> value 0
  call 0 acceptDefaultAdminTransfer()
  call 1 grantRole(BLOCKLISTER_ROLE, <NEW_SAFE>)
  call 2 grantRole(DESTROYER_ROLE, <NEW_SAFE>)
  call 3 revokeRole(BLOCKLISTER_ROLE, <SAFE>)
  call 4 revokeRole(DESTROYER_ROLE, <SAFE>)
  Domain hash: 0x…
  Message hash: 0x…
  safeTxHash: 0x…
```

- Exactly these five `call` lines, in this order, with `$NEW_SAFE` and `$SAFE` where shown. Anything else (an error, four or six calls, another target, another role): refuse.
- Why it works: `multicall` runs each item as a delegatecall to the token itself with `msg.sender` preserved, so the new Safe is the `_msgSender()` of `acceptDefaultAdminTransfer()`, which requires `_msgSender() == pendingDefaultAdmin`. If the delay has not passed yet, the accept reverts and the whole batch reverts with it: the roles never sit in two Safes, or in none.
- Only `cast calldata "multicall(bytes[])"` produces the canonical encoding the tool decodes; any other encoding stops it with `CallMalformed`.
- The hash the Safe UI and the Ledger show must equal the printed `safeTxHash:`. If it differs, refuse and use the private path of `docs/launch/SAFE-SIGNING.md` with the new Safe. Build the `DATA` above first (`C3` and `C4` read the old `$SAFE`), then run `OLD_SAFE="$SAFE"; export SAFE="$NEW_SAFE"` and follow steps 1 to 5 of the private path, skipping the `DATA=` line of step 1 (it is only for block, unblock and destroy): `TO` is `$WBX` and the `DATA` stays the `multicall` above. Afterwards run `export SAFE="$OLD_SAFE"` before the checks below, which use `$SAFE` as the old Safe.

After execution, check:

```sh
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "defaultAdmin()(address)"
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$BL" "$NEW_SAFE"
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$DE" "$NEW_SAFE"
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$BL" "$SAFE"
ETH_RPC_URL="$MY_RPC" cast call "$WBX" "hasRole(bytes32,address)(bool)" "$DE" "$SAFE"
```

The outputs are `$NEW_SAFE`, `true`, `true`, `false` and `false`. From then on `CheckLive` no longer holds without a change, because it compares against the Safe in `packages/contracts/script/config/1.json`.

**(4) Treasury.** The treasury is a separate transaction from the old Safe, `transfer(address,uint256)` to the new Safe, through the catalog in `docs/launch/SAFE-SIGNING.md`.

**The pre-built brake during the rotation.** The transactions of items (1) and (2) (`beginDefaultAdminTransfer`, `cancelDefaultAdminTransfer`) consume the old Safe nonce and invalidate the signatures of the pre-built emergency brake (Step 10 of `docs/launch/RUNBOOK.md`): rebuild the brake with the Step 10 recipe at the new nonce right after each one executes. After item (3) the old Safe no longer holds `BLOCKLISTER_ROLE`, so its brake would revert: right after (3) executes, the brake is built and signed by `$NEW_SAFE`, at the nonce of `$NEW_SAFE`, and the old Safe's brake signatures are discarded.

**Forbidden, always:**

- `grantRole` or `revokeRole` on `DEFAULT_ADMIN_ROLE`. The WBX refuses both with `AccessControlEnforcedDefaultAdminRules`, and the only way to change the admin is `beginDefaultAdminTransfer`/`acceptDefaultAdminTransfer`.
- Renouncing the admin or transferring it to the zero address (`beginDefaultAdminTransfer` to `0x0000000000000000000000000000000000000000` followed by `renounceRole`). Without an admin, nobody grants or revokes roles, and an emergency stop is no longer possible.
- `changeDefaultAdminDelay`, and starting a transfer to an address that did not pass the item (0) checks.
- Any Safe transaction with `operation` other than 0. The tool refuses it with `OperationRefused`.

## Signer acceptance

Each Safe signer reads this document and fills in one row. Signing here means accepting, as written, the minting fact (only the immutable `MIGRATOR` mints), the emergency brake `blockAccount(migrator)`, the admin rotation and the "Reserve vault" section (including the emergency brake `blockAccount(vault)` and the ban on `destroyBlackFunds(vault)`). It is the treasury Safe that holds this power over the vault, so whoever signs here accepts the trust model of that section. This table is also the owner list that Step 1 and Step 7 of `docs/launch/RUNBOOK.md` check against the Safe.

The filled-in copy of this section (both tables and their sign-offs) belongs to the launch record (section "Step format" of `docs/launch/RUNBOOK.md`): it is kept outside the repo, signed by every signer, and never committed, because any change to a launch document after the launch tag makes the tag check of Steps 9, 10 and 13 STOP. This file stays blank.

Safe: ____  Threshold: ____

| Signer (owner address) | Read and accepted | When (UTC) |
|------------------------|-------------------|------------|
| ____ | ____ | ____ |
| ____ | ____ | ____ |
| ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit: ____

The three vault Safe signers do the same for the vault: each one reads this document and accepts the "Reserve vault" section. This table is the owner list that Step 1 of `docs/launch/RUNBOOK.md` checks against `getOwners()` of `$VSAFE`.

Vault Safe: ____  Threshold: ____

| Signer (owner address) | Read and accepted | When (UTC) |
|------------------------|-------------------|------------|
| ____ | ____ | ____ |
| ____ | ____ | ____ |
| ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit: ____
