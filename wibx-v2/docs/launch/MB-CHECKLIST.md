# Mercado Bitcoin and BCH handler checklist — WiBX 2.0

This document lists what WiBX and Mercado Bitcoin (MB) must confirm **in writing** before and during the go-live of `docs/launch/RUNBOOK.md`. MB holds the custody of the Cold 1, the largest leaf of the snapshot (about 43.6% of the old token's supply at N), and is the source of the attribution of the excluded wallets. Items 8 and 9 prove that WiBX controls the key of the old token's BCH handler and commits to not using it after N.

The CI (`packages/snapshot/src/docs.test.ts`) checks that every item has the two fields MB reads and then the sign-off line, that the numbering does not skip, that every address cited is EIP-55, that the addresses of the hacker, the sink, the Cold 1, the BCH handler and the old token, read from the code constants, appear here, and that every path cited exists in the repo. The CI does not prove that any other address cited is the right one: check each one character by character.

## How to use

- Each item is confirmed in writing by both sides: one person in charge at MB and one at WiBX sign the **Sign-off** line and attach the evidence (e-mail, signed document, tx, command output).
- **Deadlines:** items 1 to 4 are signed off before Step 1 of the runbook ends. Item 3 is reconfirmed in Step 2, when N is agreed, and item 1 in Step 4, with the trail at N; the signers read the exclusion list again in Step 9. Items 8 and 9 cite N, so they are signed off after Step 2 and before Step 4 ends. Items 5, 6 and 7 are signed off before Step 18.
- The filled-in copy, with names and contacts, belongs to the launch record (section "Step format" of `docs/launch/RUNBOOK.md`): it stays **outside the repo** and is never committed, because any change to a launch document after the launch tag makes the tag check of Steps 9, 10 and 13 STOP. No personal data is committed here.
- The commands use the variables of the "Variables" section of `docs/launch/RUNBOOK.md` (`N`, `RPC_A`, `MIG`). Addresses are copied from this document or from the code constants, never from a chat.
- Any item without confirmation: the go-live stops at the Step that depends on it (STOP).

Each item has this format: a title; then the two fields MB reads, **What:** (what must be confirmed) and **How to confirm:** (the command or evidence that proves it); and last the line `**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____`.

## Mercado Bitcoin

### Item 1 — Excluded addresses

**What:** MB confirms that `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` is the incident wallet and that `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` is controlled by the attacker (it received the whole stolen amount). Both stay out of the tree and are blocked on the new token from the constructor. Every new hop the trail finds at N (Step 4 of the runbook) also needs this confirmation before it joins the list. The new address is recorded only in `packages/snapshot/excluded.json` and in the signed copy of this item, outside the repo (no launch document changes after the launch tag), and the signers read the list again in Step 9. The generator copies it into the `.excluded` of `packages/snapshot/out/$N/meta.json`, which is the list the deploy and `CheckLive` read.

**How to confirm:**

```sh
jq -r '.excluded[]' packages/snapshot/out/$N/meta.json
```

It prints exactly the confirmed addresses (today the two above), and each one has the same tx evidence MB has in its own records. The trail at N is in `packages/snapshot/out/analysis/$N/taint.md` (for the candidate, `packages/snapshot/out/analysis/26438039/taint.md`: one hop, no new address).

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 2 — Cold 1 custody can `approve` and `claim`

**What:** the Cold 1 `0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00` belongs to MB and is an EOA. Its custody can sign arbitrary contract calls (the `approve` on the old token and the `claim` on the Migrator), holds ETH for gas and approves **the exact amount** of each claim, never an unlimited amount.

**How to confirm:**

```sh
ETH_RPC_URL="$RPC_A" cast code 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00
ETH_RPC_URL="$RPC_A" cast balance 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00 --ether
```

The first prints `0x` (no code: an EOA). The second prints an ETH balance large enough for two transactions per claim. Check both again on go-live day, because the account state changes. MB confirms in writing that the custody signs a tx with arbitrary `data` to a contract and that its policy does not require an unlimited approval.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 3 — Freeze around N

**What:** MB freezes deposits and withdrawals of the old token before N and keeps the freeze until the Cold 1 claim is done and customers are credited on the new token. That way the Cold 1 balance at N is what the customers hold, and nothing leaves it before the claim.

**How to confirm:** MB's written confirmation with the agreed N and the expected date and time (Step 2 of the runbook). In Step 5, the Cold 1 balance at N is in its leaf in `packages/snapshot/out/$N/proofs/8c.json`.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 4 — Test claim, then the rest

**What:** MB first makes a small test claim and, after checking it, claims the rest. Claims add up to the leaf cap: the Migrator accepts several calls as long as the sum stays within the cap. WiBX delivers the exact calldata and the proof from `packages/snapshot/out/$N/proofs/8c.json`, and MB checks them before signing.

**How to confirm:** MB builds the calldata of each claim on its own, at the repo root, on the launch commit, and compares it byte by byte with the calldata WiBX delivered (`APPROVE_FROM_WIBX` and `CLAIM_FROM_WIBX`):

```sh
SHARD="packages/snapshot/out/$N/proofs/8c.json"
CAP="$(jq -er '."0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00".cap' "$SHARD")"
PROOF="$(jq -ec '."0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00".proof' "$SHARD" | tr -d '"')"
AMOUNT=<this claim's amount in wei: small for the test, then CAP minus what was already claimed>
APPROVE_DATA="$(cast calldata "approve(address,uint256)" "$MIG" "$AMOUNT")"
CLAIM_DATA="$(cast calldata "claim(uint256,uint256,bytes32[])" "$CAP" "$AMOUNT" "$PROOF")"
[ "$(printf '%s' "$APPROVE_FROM_WIBX" | tr 'A-F' 'a-f')" = "$APPROVE_DATA" ] && echo EQUAL
[ "$(printf '%s' "$CLAIM_FROM_WIBX" | tr 'A-F' 'a-f')" = "$CLAIM_DATA" ] && echo EQUAL
```

- Both comparisons print `EQUAL`. No `EQUAL` on either one: do not sign. This is the proof: the calldata the custody signs is, byte by byte, what MB built from the intent.
- The `approve` goes to the old token `0xbB97e381F1d1e94ffa2A5844F6875e6146981009`, for the exact amount `AMOUNT`.
- The `claim` goes to the Migrator `$MIG`, the `migrator` address in `packages/contracts/deployments/1.json`.
- `cast decode-calldata "claim(uint256,uint256,bytes32[])" "$CLAIM_DATA"` shows `CAP`, `AMOUNT` and the proof in readable form, but it is for reading only: in cast 1.9.0 it does not check the selector and decodes another function's calldata without error (a `transfer` with the same arguments would pass as an `approve`). It is never the proof.

After each claim:

```sh
ETH_RPC_URL="$RPC_A" cast call "$MIG" "claimed(address)(uint256)" 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00
ETH_RPC_URL="$RPC_A" cast call 0xbB97e381F1d1e94ffa2A5844F6875e6146981009 "allowance(address,address)(uint256)" 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00 "$MIG"
```

The first prints the sum of the claims (the test amount and, at the end, the `CAP`), as the first number on the line: cast annotates large integers with the scientific form in brackets. The second prints `0`: `burnFrom` consumed the whole approval. A reverted claim burns nothing on the old token; stop and investigate before trying again.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 5 — Credit and listing plan

**What:** after the claim, MB credits its customers on the new token, delists the old token and lists the new token **only** at the official address, the `wbx` in `packages/contracts/deployments/1.json`. The new token's cap is 13.2B: 12B from the migration (holders and treasury) and 1.2B in the reserve vault, outside the snapshot. MB's credit does not change: the Cold 1 receives exactly its leaf cap.

**How to confirm:** MB's written plan with the dates. The listed address equals the output of `jq -r .wbx packages/contracts/deployments/1.json`, character by character.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 6 — Joint announcement

**What:** MB and WiBX agree when and where each side publishes the text of `docs/launch/ANNOUNCEMENT.md`: Part A before N (Step 2 of the runbook) and Part B at launch (Step 18). MB tells its own customers they do not need to do anything.

**How to confirm:** a written calendar with each side's dates and channels. MB's text uses the same addresses as Part B.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 7 — Contacts and escalation

**What:** each side names a person in charge and a backup for the go-live, and both agree on an escalation channel for incidents (for example, a reverted claim or a clone site).

**How to confirm:** filled in only on the signed copy, outside the repo.

- MB: in charge ____  backup ____
- WiBX: in charge ____  backup ____
- Escalation channel: ____

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

## BCH handler

The old token's BCH handler is `0x4261cDfEA93118677c04f880380d9b86b79C9b6a`, a constructor argument with no setter, held by an EOA. It moves legacy balances of accounts that called `bchAuthorize`, **with no allowance**. At the candidate N = 26438039 there were 5531 active accounts with a balance (`packages/snapshot/out/analysis/26438039/legacy-state.md`, section "BCH authorizations"). At N the number is the one in `packages/snapshot/out/analysis/$N/legacy-state.md`, generated in Step 4 of the runbook. A move made by the handler after N would leave those holders with no balance to burn in the claim.

### Item 8 — WiBX proves it controls the BCH handler key

**What:** whoever holds the BCH handler key signs a dated challenge, and anyone can check the signature against the handler address.

**How to confirm:** MB writes the challenge text, on one line, not starting with `0x` (`cast` would treat it as hex bytes). Template:

```text
WiBX 2.0: WiBX controls the key of BCH handler 0x4261cDfEA93118677c04f880380d9b86b79C9b6a of token 0xbB97e381F1d1e94ffa2A5844F6875e6146981009. Date: <YYYY-MM-DD>. Block N: <N>. MB code: <code>.
```

The key holder signs in their own custody. The example uses `--ledger`; replace it with the signer option of the custody that holds the key (`--keystore "$KEYSTORE_PATH"` or `--aws`, for example). The key is never passed in a flag, a file or a variable:

```sh
export CHALLENGE='<the text above, filled in, exactly as MB sent it>'
cast wallet sign "$CHALLENGE" --ledger
```

The printed signature (`SIG`) goes back to MB, which checks it:

```sh
cast wallet verify --address 0x4261cDfEA93118677c04f880380d9b86b79C9b6a "$CHALLENGE" "$SIG"
```

It prints `Validation succeeded. Address 0x4261cDfEA93118677c04f880380d9b86b79C9b6a signed this message.` and exits with code 0. `Validation failed` (code 1): STOP, WiBX has not proved control of the key.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____

### Item 9 — Commitment not to use the handler after N

**What:** WiBX commits in writing not to use the BCH handler on legacy balances after N. The reason is at the top of this section: each move would leave an active holder without the balance their leaf expects.

**How to confirm:** a document signed by a WiBX representative, delivered to MB. Anyone can check that the key has sent no tx since N and that the handler has no code:

```sh
ETH_RPC_URL="$RPC_A" cast nonce 0x4261cDfEA93118677c04f880380d9b86b79C9b6a --block "$N"
ETH_RPC_URL="$RPC_A" cast nonce 0x4261cDfEA93118677c04f880380d9b86b79C9b6a
ETH_RPC_URL="$RPC_A" cast code 0x4261cDfEA93118677c04f880380d9b86b79C9b6a --block "$N"
ETH_RPC_URL="$RPC_A" cast code 0x4261cDfEA93118677c04f880380d9b86b79C9b6a
```

- Both `cast nonce` print the same number. A larger number in the second: the key signed something after N; check the tx on https://etherscan.io and escalate.
- Both `cast code` print `0x`. The nonce comparison only proves non-use if the handler is an EOA with no code: with an EIP-7702 delegation (code `0xef0100…`), anyone calling the handler address runs the delegate's code with the handler as `msg.sender`, and it can move BCH balances without changing the nonce. The item 8 signature does not rule out a delegation either. Any output other than `0x`: STOP and escalate.
- The four commands are repeated in Step 18 of the runbook, before MB's claim.

**Sign-off:** MB: ____  WiBX: ____  When (UTC): ____  Evidence: ____
