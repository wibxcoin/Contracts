# Governance — WiBX 2.0

This document holds the rules the Safe signers accept before the go-live: who can mint WBX, the emergency brake, how the token admin moves to another Safe and how the reserve vault is operated. Every transaction here is signed through the procedure in `docs/launch/SAFE-SIGNING.md`, with the hash computed by the signer from the intent.

The WBX roles (`packages/contracts/src/WBX.sol`):

- `DEFAULT_ADMIN_ROLE`: the Safe. Grants and revokes the other roles. It only changes hands through the two-step transfer with a 2-day delay (`AccessControlDefaultAdminRules` from OpenZeppelin 5.7.0).
- `BLOCKLISTER_ROLE`: the Safe. `blockAccount` and `unblockAccount`.
- `DESTROYER_ROLE`: the Safe. `destroyBlackFunds`, only on blocked addresses.
- `MIGRATOR`: not a role. An immutable address written in the constructor (the Migrator, `packages/contracts/src/Migrator.sol`, predicted at `deployerNonce + 2`), and the only address that mints. No role or setter changes it.
- The `ReserveVault` uses no WBX role: its owner is the vault Safe, a different Safe (section "Reserve vault").

### Unblocking an address

A blocked owner can only write a zero allowance: `approve(x, 0)`, or a `permit` of value zero, which any relayer can send and which uses up the nonce. `approve(x, 0)` does not cancel a permit signed before the block: only a zero-value permit with the same nonce cancels it (`test_approve_zero_doesNotCancelOlderPermit` and `test_permit_blockedOwner_zero_consumesNonce_invalidatesOlder` in `packages/contracts/test/WBX.t.sol`).

`unblockAccount` makes every allowance still stored usable again, and every permit that has not expired and whose nonce is unused. An unblock can therefore reopen spending that the owner thought was gone.

Before the Safe signs an `unblockAccount`:

1. Read the allowances of the address from its `Approval` logs on the WBX (`cast logs` with the address as the owner topic), then `allowance(owner, spender)` for each spender found.
2. Read `nonces(address)`. `nonces(address)` shows only the nonces already used: a permit that was signed and not yet used leaves no trace on chain, so a clean read does not prove there is none to reopen.
3. Announce the unblock on the official channels.
4. Wait for the period the project owner decides for that case (the rows "Wait before unblockAccount" of the section "Owner decisions" of `docs/launch/RUNBOOK.md`: the first for a holder, the second after a brake of the Migrator or the vault). No document sets its length.
5. Only then sign, through the private path of `docs/launch/SAFE-SIGNING.md`.

Nothing on chain enforces the wait. It is a procedure.

## Powers and quorums

Who can do what, what the chain bounds, and how long anyone has to react. The column `Delay` is the time between the signature and the effect: only the admin change has one.

| Role or holder | Can do | Bounded on chain by | Delay | Signed through |
|----------------|--------|---------------------|-------|----------------|
| `DEFAULT_ADMIN_ROLE` (treasury Safe) | grants and revokes `BLOCKLISTER_ROLE` and `DESTROYER_ROLE`; starts the move of the admin to another Safe | `grantRole` and `revokeRole` on the admin role are refused (`AccessControlEnforcedDefaultAdminRules`); the admin moves in two steps | 2 days, only for the admin change | `docs/launch/SAFE-SIGNING.md` |
| `BLOCKLISTER_ROLE` (same Safe) | `blockAccount` and `unblockAccount` on any address, the Migrator and the vault included: these are the brakes | a blocked owner can only write a zero allowance; blocking moves no funds | none | `docs/launch/SAFE-SIGNING.md` |
| `DESTROYER_ROLE` (same Safe) | `destroyBlackFunds` on a blocked address | never the reserve vault (`CannotDestroyReserve`) | none | `docs/launch/SAFE-SIGNING.md` |
| `MIGRATOR` (immutable address) | the only mint, up to each leaf's cap | `NotMigrator` for anyone else; the token's 13.2B maximum supply | none | n/a |
| Vault owner (the vault Safe, 2-of-3) | `withdraw` to the expected `beneficiary`; `setBeneficiary` until the lock; `lockBeneficiary` (one-way); the two-step `transferOwnership` | `BeneficiaryMismatch`, `InvalidBeneficiary`, `BeneficiaryIsLocked`, `AlreadyLocked`, `RenounceOwnershipDisabled`; no limit per transaction | none | `docs/launch/SAFE-SIGNING.md` |
| Deployer | nothing: it holds no role and no balance after the deploy | the constructor gives every role to the treasury Safe | n/a | n/a |
| Snapshot signers | approve the root, the sum, the block and the lists in Step 9 of `docs/launch/RUNBOOK.md` | `verify` rebuilds the tree from the chain; the `manifestHash` is pinned | the Step 9 gate | `docs/launch/RUNBOOK.md` |
| BCH handler of the old token | see "Old token BCH handler" below | it cannot touch the new WBX | n/a | n/a |

Powers with no delay: `blockAccount`, `unblockAccount`, `destroyBlackFunds`, granting and revoking the operational roles, and every function of the vault. The only waits are the 2 days of the admin change and the procedure of "Unblocking an address", which nothing on chain enforces.

### Quorums

- **Treasury Safe:** the canonical Safe 1.4.1, with a threshold equal to the one pinned in `packages/contracts/script/config/1.json` (`ThresholdMismatch`) and at least 2 (`ThresholdTooLow`), no module (`SafeHasModules`), no guard (`SafeHasGuard`) and a fallback handler that is zero or the canonical one (`SafeFallbackHandlerNotAllowed`).
- **Vault Safe:** 2-of-3 exactly, with the three owners pinned in `vaultOwners` (`VaultOwnersNotPinned`, `OwnerCountMismatch`, `OwnerNotExpected`).
- **Owners in common:** none is recommended. One shared owner is allowed and recorded in Step 1 of `docs/launch/RUNBOOK.md`. Two or more are refused (`VaultSafeSameOwners`), in the preflight and in `CheckLive`.
- **Declared limit:** an owner that is itself a Safe or another contract can hide an overlap that the preflight does not see. The signers refuse any owner that has code: Step 1 of `docs/launch/RUNBOOK.md` reads the code of every owner of both Safes, and anything but `0x` is a STOP.

### Cost of the vault rule

The token refuses to destroy the reserve vault. The price is that a compromised reserve (a `beneficiary` nobody holds the key of, a lost vault Safe, a lock set on the wrong destination) has one brake left: `blockAccount(vault)`. The 1.2B reserve can stay frozen forever. Destroying it would not have freed anything either: the room under the cap is never minted again.

### Old token BCH handler

The old token has a handler, `0x4261cDfEA93118677c04f880380d9b86b79C9b6a` (a constructor argument, with no setter). It moves the legacy balance of any account that called `bchAuthorize()`, with no allowance. A holder revokes this with `bchRevoke()` on the old token as soon as possible: the handler can move a balance at any time, including after N, and a holder it empties has nothing left to burn.

At the candidate block 26438039 (`packages/snapshot/out/analysis/26438039/legacy-state.md`, section "BCH authorizations"): 15963 `BchApproval` events, 15351 accounts with the authorization active, 5531 of them with a balance, holding 41029262.536412997023738918 WBX (41029262536412997023738918 wei) together. The value at the final N comes from the `legacy-state.md` generated in Step 4 of `docs/launch/RUNBOOK.md`.

This is not a supply risk: a claim is limited by the leaf, and `burnFrom` still needs an allowance. The harm is a holder emptied by the handler, who then has no balance left to burn. The sign-offs of items 8 and 9 of `docs/launch/MB-CHECKLIST.md` (control of the handler key and the commitment not to use it after N) gate Step 4. No document records them as obtained.

## Minting

- `mint` from any address other than the `MIGRATOR` reverts with `NotMigrator`. There is no minter role for the Safe to grant, no second migration round and no mint kill switch.
- Claims open in the deploy block. Allocations not yet claimed stay claimable on the same Migrator, with no deadline.
- The headroom that `destroyBlackFunds` frees under the cap (NatSpec of `destroyBlackFunds` in `packages/contracts/src/WBX.sol`) is never minted again: only the `MIGRATOR` mints, and only up to each leaf's cap. The biggest such case is the vault: the token refuses it (`CannotDestroyReserve`, section "Reserve vault").
- **Known behavior, accepted:** the `Migrator` checks the caller's leaf and unused cap, not where the old WBX it burns came from. Old WBX that reaches a leaf with unused cap after the snapshot (a leaf that sold its balance after N) migrates through that leaf, once: the claimed amount only grows and never passes the leaf's cap, so a cap cannot be reused and the new supply never exceeds the planned total. At N every leaf's cap equals its balance, so unused cap starts at zero and grows only when a leaf sells old WBX instead of migrating. The incident wallets have no leaf, are blocked from the constructor on and are watched after N.
- **Emergency brake:** `blockAccount(migrator)` by the treasury Safe. While the Migrator is blocked, every claim reverts atomically and the holder keeps the old tokens. It is reversible: `unblockAccount(migrator)` resumes the claims where they stopped (`test_claim_migratorBlocked_thenUnblocked_resumes` in `packages/contracts/test/Migrator.t.sol`). The brake is pre-built and signed in Step 10 of `docs/launch/RUNBOOK.md`, and executed through the private path of `docs/launch/SAFE-SIGNING.md`.
- Machine check at the go-live: `CheckLive` with `--sig "check()"` in Step 13 of `docs/launch/RUNBOOK.md` checks the live contracts against `packages/contracts/deployments/1.json` and requires the exact set of blocked accounts: the `.excluded` of the pinned `meta.json` and no other account (`UnexpectedBlockedAccount`, `IncompleteBlockedLogs`). It holds only at the go-live: while the brake is applied it reverts with `LiveAccountBlocked`, and after any treasury movement or vault transaction the same facts are checked with direct `cast call` reads. A vault owner change after the go-live makes `CheckLive` revert with `OwnerNotExpected` until `vaultOwners` of `packages/contracts/script/config/1.json` is updated in a reviewed commit.

## Reserve vault

- **The vault:** `packages/contracts/src/ReserveVault.sol` (`Ownable2Step`, immutable, WBX only, no `receive`, no `fallback` and no rescue) holds the 1.2B (`RESERVE_SUPPLY`) minted at deploy. The maximum supply of the new WBX is 13.2B (`MAX_SUPPLY`) = `MIGRATION_SUPPLY` 12B (holders and treasury) + `RESERVE_SUPPLY` 1.2B (vault).
- **Vault Safe:** its own Safe 1.4.1, 2-of-3 (3 owners, threshold 2), different from the treasury Safe. The `_checkVaultSafe` preflight in `packages/contracts/script/Deploy.s.sol` refuses the deploy otherwise: it compares the vault owners with the `vaultOwners` list of the config, taken from the vault table of this page (`VaultSafeIsTreasurySafe`, `VaultOwnersNotPinned`, `VaultOwnersDuplicate`, `OwnerNotExpected`, `OwnerCountMismatch`, `VaultSafeSameOwners`), and `CheckLive` checks it again.
- **What the owner can and cannot do:**
  - `withdraw(uint256 amount, address expectedBeneficiary)` pays the `beneficiary` (`TOKEN.safeTransfer`) only if it is `expectedBeneficiary`, otherwise it reverts with `BeneficiaryMismatch(expected, actual)`, and it reverts with `ZeroAmount` if `amount` is 0, but only when `expectedBeneficiary` equals the stored one: a different one reverts first with BeneficiaryMismatch (`test_withdraw_zeroAndWrongExpected_revertsMismatch` in `packages/contracts/test/ReserveVault.t.sol`). There is no per-transaction limit: two signers move the whole 1.2B at once. Only the destination is fixed. The `beneficiary` starts at `0xC1AB0c708aA638aD492D99383217C033f0eeaB95` (`BENEFICIARY` in `packages/contracts/script/Deploy.s.sol`).
  - `setBeneficiary(address)` only before the lock (`BeneficiaryIsLocked` after it). It reverts with `InvalidBeneficiary` for the zero address, the vault itself, the token, the Migrator (`MIGRATOR`, fixed at construction) or the old token, and with `BeneficiaryUnchanged` for the same address. A new destination is used only after a proof of control: the owner of its key signs a challenge that the signers verify (Step 14 of `docs/launch/RUNBOOK.md`) before the `setBeneficiary`, and the test withdraw pays it before the lock.
  - `lockBeneficiary(address expectedBeneficiary)` locks only if the `beneficiary` is `expectedBeneficiary`, otherwise it reverts with `BeneficiaryMismatch`. It is one-way: a second call with the stored `beneficiary` reverts with `AlreadyLocked`, and any other argument reverts with `BeneficiaryMismatch` before that (`test_lock_afterLockWrongExpected_revertsMismatch`). The event `BeneficiaryLocked(address indexed beneficiary)` records the locked destination.
  - `transferOwnership(address)`, `acceptOwnership()` and the cancel with `transferOwnership(address(0))` follow `Ownable2Step` (subsection "Vault owner change"). `renounceOwnership()` always reverts with `RenounceOwnershipDisabled`.
- **Accepted trust model:** the treasury Safe, which holds `BLOCKLISTER_ROLE`, can call `blockAccount(vault)` as an emergency brake: every `withdraw` reverts with `AccountBlocked` until `unblockAccount(vault)`. The vault is not exempt from the blocklist (by design), and a blocked `beneficiary` also stops the withdrawals. Whoever accepts this document accepts that the treasury Safe has this power.
- **`destroyBlackFunds(vault)` is refused by the token:** it reverts with `CannotDestroyReserve` when the account is the `RESERVE_VAULT` of the WBX. This holds for any holder of `DESTROYER_ROLE`, with the vault blocked or not, and the check runs before any other (`test_destroy_reserveVault_blocked_reverts` and `test_destroy_reserveVault_anyDestroyer_reverts` in `packages/contracts/test/WBX.t.sol`). The `SafeTxHash` tool also refuses the hash (`CallForbidden`), as a second layer, and the call is outside the catalog of `docs/launch/SAFE-SIGNING.md`. The room a burn would free under the cap is never minted again, because only the `MIGRATOR` mints, and only up to each leaf's cap.
- **The lock (`lockBeneficiary`):** executed only after the vault gate of Step 14 of `docs/launch/RUNBOOK.md`, in its own transaction, never at deploy. Consequences: a wrong `beneficiary`, or one without a key, leaves the reserve stuck; a `beneficiary` blocked after the lock freezes the reserve until it is unblocked; `transferOwnership` still works after the lock (it changes who decides when, not where the funds go).
- **Owners shared between the two Safes:** the recommendation is no shared owner. The preflight (and `CheckLive`, the same function) refuses two or more shared owners (`VaultSafeSameOwners`), because with threshold 2 two shared owners would sign on both Safes. One shared owner is allowed and recorded (who and why) in Step 1 of `docs/launch/RUNBOOK.md`, before the deploy.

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
ETH_RPC_URL="$MY_RPC" cast storage "$NEW_SAFE" "$(cast keccak fallback_manager.handler.address)"
ETH_RPC_URL="$MY_RPC" cast call "$NEW_SAFE" "getOwners()(address[])"
ETH_RPC_URL="$MY_RPC" cast call "$NEW_SAFE" "getThreshold()(uint256)"
```

- `cast codehash` prints `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c` (the canonical Safe 1.4.1 proxy, `SAFE_PROXY_CODEHASH` in `packages/contracts/script/Deploy.s.sol`).
- Slot 0 holds the Safe 1.4.1 singleton, `0x41675C099F32341bf84BFc5382aF534df5C7461a`, or the SafeL2 1.4.1, `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`, left-padded with zeros to 32 bytes.
- `getModulesPaginated` prints an empty list `[]`: no module.
- The guard slot prints 32 zero bytes: no guard.
- The fallback handler slot prints 32 zero bytes (no handler) or the canonical handler `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99` left-padded with zeros to 32 bytes.
- `getOwners()` lists exactly the owners accepted for the new Safe, and `getThreshold()` prints a number ≥ 2.
- Any difference: STOP. A module, a guard or another fallback handler would let a single key act as the Safe, and that Safe is about to become the admin.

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

## PoolManager reimbursement

The treasury reimburses the liquidity providers of the Uniswap v4 PoolManager, measured at block N. The owner has decided this. The terms, the window, the amounts and when the treasury pays are not set yet: they are rows of the section "Owner decisions" of `docs/launch/RUNBOOK.md`.

**Why it exists.** The PoolManager (`0x000000000004444c5dc75cB358380D2e3dE08A90`) held 351307.342815108856233421 WBX of the old token (351307342815108856233421 wei) at the candidate block 26438039 (`packages/snapshot/out/26438039/report.md`; the final N changes the value). It is a contract that cannot approve and claim from its own address, so it has no leaf in the tree (`packages/snapshot/unredeemable.json`, with the verdict in `packages/snapshot/contract-verdicts.json`). Its allocation went to the treasury: `treeTotal` plus the treasury is still the 12B for holders and treasury.

The list in `unredeemable.json` has five entries: the burn address, the PoolManager, the old token's own balance, the vesting contract and the Uniswap V2 pair. Three of them are contracts that cannot claim (the PoolManager, the vesting contract and the pair). The value of every removed entry stays with the treasury. Only the PoolManager reimbursement is decided. A contract that a later snapshot drops has no decided treatment: the owner signs one row of the section "Owner decisions" for each, before Step 9 of `docs/launch/RUNBOOK.md`.

- **Who.** Whoever owned, at block N, a PoolManager position that held old WBX. The right is the old WBX of the position measured at block N, not any balance read today.
- **How to prove.** The position and its owner, read at block N from an archive RPC, which anyone can do. The format of the request, the proof the owner accepts and the window are rows of the section "Owner decisions" of `docs/launch/RUNBOOK.md`, and have no value yet.
- **How the treasury pays.** A `transfer`, or a batch of them, signed by the treasury Safe through the catalog of `docs/launch/SAFE-SIGNING.md`, once the owner has set the terms. It is never a claim: the Migrator pays nobody outside the tree. No payment is signed before Step 14 of `docs/launch/RUNBOOK.md` is closed: the treasury Safe executes no tx from Step 10 on until then, except the emergency brakes of the section "If something goes wrong" of `docs/launch/RUNBOOK.md`, and `CheckLive` needs the exact treasury balance. After the first such transaction `CheckLive` no longer holds, and the pre-built brake is rebuilt, as that document says. The amounts are measured at the final N and are not set.

**What is not promised.** The Uniswap V2 pair (313246373548240 wei, 0.000313246373548240 WBX, at the candidate block) and the vesting contract (1 wei) held dust: no automatic compensation is promised. Contracts that stay in the tree and cannot claim have no automatic compensation either: no automatic compensation is promised, and any compensation is a decision the owner has not taken (rows of the section "Owner decisions" of `docs/launch/RUNBOOK.md`).

## Signer acceptance

Each Safe signer reads this document and fills in one row. Signing here means accepting, as written, the minting fact (only the immutable `MIGRATOR` mints), the emergency brake `blockAccount(migrator)`, the admin rotation, the "Powers and quorums" section and the "Reserve vault" section (including the emergency brake `blockAccount(vault)` and the ban on `destroyBlackFunds(vault)`). It is the treasury Safe that holds this power over the vault, so whoever signs here accepts the trust model of that section. This table is also the owner list that Step 1 and Step 7 of `docs/launch/RUNBOOK.md` check against the Safe.

The filled-in copy of this section (both tables and their sign-offs) belongs to the launch record (section "Step format" of `docs/launch/RUNBOOK.md`): it is kept outside the repo, signed by every signer, and never committed, because any change to a launch document after the launch tag makes the tag check of Steps 9, 10 and 13 STOP. This file stays blank.

Safe: ____  Threshold: ____

| Signer (owner address) | Read and accepted | When (UTC) |
|------------------------|-------------------|------------|
| ____ | ____ | ____ |
| ____ | ____ | ____ |
| ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit: ____

The three vault Safe signers do the same for the vault: each one reads this document and accepts the "Reserve vault" section. This table is the owner list that Step 1 of `docs/launch/RUNBOOK.md` checks against `getOwners()` of `$VSAFE`, and also the `vaultOwners` list that Step 7 writes to `packages/contracts/script/config/1.json`.

Vault Safe: ____  Threshold: ____

| Signer (owner address) | Read and accepted | When (UTC) |
|------------------------|-------------------|------------|
| ____ | ____ | ____ |
| ____ | ____ | ____ |
| ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit: ____
