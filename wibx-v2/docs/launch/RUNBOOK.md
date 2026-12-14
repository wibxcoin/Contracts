# Launch runbook — WiBX 2.0

This document is the WiBX 2.0 go-live, written as a sequence of checks that are never skipped. Every Step has a goal, the exact repo command, an exit check (a command and its expected result) and a sign-off line. A Step only starts when the previous one is signed off. If a check fails, the rule is **STOP**: do not move on to the next Step, write down what happened in the sign-off and escalate. Some Steps name a specific recovery; outside of those, do not improvise.

CI (`packages/snapshot/src/docs.test.ts`) guarantees that every Step has the four fields and that the numbering runs from Step 1 to Step 18 with no gap; that every address is EIP-55; that the hacker, sink, old token and BCH handler addresses and the Safe proxy codehash, read from the code constants, appear here, together with the vault beneficiary; that Step 14 orders the vault gate (`CheckLive`, the test withdraw, the beneficiary read on two providers and only then the lock, in its own tx) and that no Step that runs the deploy touches the lock; that the signer review of the root (Step 9) and the pre-built brake (Step 10) come before the deploy (Step 11); that the maximum supply appears as 13.2B; that every cited path exists in the repo; that no link points to a host outside the allowlist; that the text is English; that no retired term comes back; that every refusal message of the deploy scripts tied to recovery is named in the section "Recovering an interrupted deploy" and is still printed by the scripts; that each Step keeps the literals of its gates, each with its STOP sentence (the hash of `meta.json` in Steps 5, 6, 7 and 9, the handler and owner reads of Step 1, the contract triage in Steps 4, 5 and 9, the BCH sign-offs in Steps 4 and 9, the proof of control in Step 14 for the pinned beneficiary and for a new one, the recovery pointer and the rehearsal warning of Steps 8 and 11), and removing one of them fails the lint (the lint does not pin every STOP sentence of every Step: a stop rule outside this list is kept by the review of the signers, not by CI); that every key of `packages/contracts/script/config/1.json` is listed in Step 7; and that every Step reference is valid.

## Before you start

- Run from a commit with the launch tag and a clean tree. The tag marks the code. Steps 4, 5, 7 and 12 add data commits only (`packages/snapshot/excluded.json`, `packages/snapshot/contract-verdicts.json`, `packages/snapshot/unredeemable.json`, `packages/snapshot/out/$N/`, `packages/contracts/script/config/1.json`, the deploy artifacts and the chainId 1 entries of the three `packages/contracts/erc7730/*.json` descriptors). No launch document is edited after the tag. A new verdict or unredeemable entry at the final N is the exception: it is not data only (Step 4).
- Never share the terminal or its log (screen, recording, CI, chat). `forge` errors can print the resolved RPC URL (warning in `packages/contracts/script/deploy.sh`).
- One person executes (the operator) and a second person reads along and checks every output (the reviewer). Both sign every Step.
- Commands run at the repo root. The ones that need `packages/contracts` run in a subshell: `(cd packages/contracts && …)`, and the registry lint of Step 16 runs the same way inside the registry clone: `(cd "$REG" && …)`.
- No secret goes into this document or into the shell history, and only Steps 1, 4 and 8 put one on a process command line (the `ci` of Steps 1 and 4 runs the rehearsal and the e2e, and Step 8 is the rehearsal). RPC URLs and API keys live only in environment variables read with `read -rs`. The exception: the rehearsal `anvil` only accepts the archive RPC URL as `--fork-url`, so it is visible in `ps` to other users of the machine (warning in `packages/contracts/script/rehearse.sh`). Run Steps 1, 4 and 8 on a machine where you are the only account. Every signature is made on the Ledger; the only exception is the deployer, which may sign from an encrypted Foundry keystore (`DEPLOYER_ACCOUNT`, section "Variables"). A private key is never passed in a flag, a file or a variable.
- Claims open at deploy: from the block of Step 11 on, any holder in the tree can claim, and there is no later grant that could hold them back. Everything about the tree is reviewed before the deploy (Step 9), and the emergency brake exists before it is needed (Step 10).

## Reference addresses

Copied from the code constants. Check them character by character before use.

| What | Address | Source |
|------|---------|--------|
| Incident wallet (hacker) | `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` | `packages/snapshot/excluded.json`, `HACKER` in `packages/contracts/script/Deploy.s.sol` |
| Destination of the hacker funds (sink) | `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` | `packages/snapshot/excluded.json` |
| Old token (legacy WBX) | `0xbB97e381F1d1e94ffa2A5844F6875e6146981009` | `LEGACY_TOKEN` in `packages/snapshot/src/rpc.ts` |
| Mercado Bitcoin: Cold 1 | `0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00` | `packages/snapshot/known-labels.json` |
| Old token BCH handler | `0x4261cDfEA93118677c04f880380d9b86b79C9b6a` | `BCH_HANDLER` in `packages/snapshot/src/legacy-state.ts` |
| Vault beneficiary (fixed destination) | `0xC1AB0c708aA638aD492D99383217C033f0eeaB95` | `BENEFICIARY` in `packages/contracts/script/Deploy.s.sol` and `beneficiary` in `packages/contracts/script/config/1.json` |

Codehash of the canonical Safe 1.4.1 proxy (`SAFE_PROXY_CODEHASH` in `packages/contracts/script/Deploy.s.sol`): `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c`.

## Variables

Every Step uses these shell variables. No value is pasted into this document: each one comes from a command, from a repo file or from `read -rs` (no echo, nothing written to the history).

| Variable | What it is | How to set it |
|----------|------------|---------------|
| `LAUNCH_TAG`, `LAUNCH_COMMIT` | Launch tag name and its full commit hash, recorded by every signer before Step 1 in the launch record (section "Step format"), in its copy of the section "Signer acceptance" of `docs/launch/SAFE-SIGNING.md` | `export LAUNCH_TAG=<recorded launch tag> LAUNCH_COMMIT=<recorded full commit hash>`. Never from the operator or from `git describe` |
| `N` | Snapshot block agreed with Mercado Bitcoin (Step 2) | `export N=<decimal block number>` |
| `RPC_A` | URL of archive provider A (snapshot, deploy) | `read -rs RPC_A && export RPC_A` |
| `RPC_B` | URL of archive provider B, from **another company** than A (cross-check) | `read -rs RPC_B && export RPC_B` |
| `DEPLOYER` | Deployer address, on the Ledger or in the keystore of `DEPLOYER_ACCOUNT` | Operator: `export DEPLOYER="$(cast wallet address --ledger)"`, with the Ledger connected and the Ethereum app open. For another derivation path, add `--mnemonic-derivation-path "$DEPLOYER_HD_PATH"` and export `DEPLOYER_HD_PATH` (read by `deploy.sh`). Signers: `export DEPLOYER=<the deployer address recorded in Step 9>` |
| `DEPLOYER_ACCOUNT` | Optional: name of the encrypted Foundry keystore that signs the deploy in place of the Ledger (read by `deploy.sh`; never together with `DEPLOYER_HD_PATH`) | `export DEPLOYER_ACCOUNT=<keystore name>`, then `export DEPLOYER="$(cast wallet address --account "$DEPLOYER_ACCOUNT")"`. Leave it unset to sign with the Ledger. `forge` asks for the password in the terminal. Use a key made only for this deploy, and where Step 11 says Ledger for the deployer, read the keystore |
| `SAFE` | Safe that administers the token, accepted by everyone in `docs/launch/GOVERNANCE.md` | `export SAFE=<EIP-55 address>`. From Step 7 on, check it with `jq -r .safe packages/contracts/script/config/1.json` |
| `MAINNET_RPC_URL` | RPC used by `deploy.sh`, by `forge script --rpc-url mainnet` and by `ci` | `export MAINNET_RPC_URL="$RPC_A"` |
| `ETHERSCAN_API_KEY` | Etherscan V2 API key (verification) | `read -rs ETHERSCAN_API_KEY && export ETHERSCAN_API_KEY` |
| `VSAFE` | Vault Safe, 2-of-3, a **different** Safe from `SAFE`, accepted in the vault table of `docs/launch/GOVERNANCE.md` | `export VSAFE=<EIP-55 address>`. From Step 7 on, check it with `jq -r .vaultSafe packages/contracts/script/config/1.json` |
| `BENEFICIARY` | Fixed vault destination ("Reference addresses" table) | `export BENEFICIARY="$(jq -er .beneficiary packages/contracts/script/config/1.json)"` |
| `WBX`, `MIG` | New token and Migrator | Predicted in Step 10 with `cast compute-address`. From Step 11 on, read them from the deploy: `export WBX="$(jq -er .wbx packages/contracts/deployments/1.json)" MIG="$(jq -er .migrator packages/contracts/deployments/1.json)"`. Both readings must be equal |
| `VAULT` | ReserveVault, from Step 11 on | `export VAULT="$(jq -er .reserveVault packages/contracts/deployments/1.json)"` |
| `DATA`, `SIGS`, brake nonce | Calldata, ordered signatures and treasury Safe nonce of the pre-built brake | Built in Step 10 and kept outside the repo and outside the Safe Transaction Service until the brake is used or rebuilt |
| `NEW_BENEFICIARY` | New vault destination, only if the destination changes before the lock (Step 14) | `export NEW_BENEFICIARY=<EIP-55 address>` |
| `AMOUNT_WEI` | Amount of the Step 14 test withdraw: 1 WBX | `export AMOUNT_WEI=1000000000000000000` |
| `NEW_VSAFE` | New vault Safe, only for a vault owner change (`docs/launch/GOVERNANCE.md`) | `export NEW_VSAFE=<EIP-55 address>` |
| `MY_RPC` | Each signer's own RPC, never the operator's. Archive for whoever rebuilds the root in Step 9 | `read -rs MY_RPC && export MY_RPC` |
| `MY_RPC_B` | Each signer's second provider, from another company than `MY_RPC`, for the event counts of Step 13 and the reads of the section "Recovering an interrupted deploy" | `read -rs MY_RPC_B && export MY_RPC_B` |
| `REOWN_PROJECT_ID`, `SITE_RPC_URL` | Reown projectId restricted to the site origin and the dApp public RPC with a key restricted to the origin (Step 17) | `read -rs REOWN_PROJECT_ID && export REOWN_PROJECT_ID`, and the same for `SITE_RPC_URL` |
| `SITE_URL` | https URL of the official dApp site | `export SITE_URL='<https URL of the official site>'` |
| `REG` | Local clone of `ethereum/clear-signing-erc7730-registry` (Step 16) | `export REG=<absolute path of the registry clone>` |

Once set, check without printing a secret: `printf '%s\n' "$N" "$DEPLOYER" "$SAFE" "$VSAFE"` shows only the public values.

## Step format

Each Step is a heading `### Step <n> — <title>` followed by:

- `**Goal:**` what the Step proves or produces;
- `**Command:**` the exact command, ready to copy;
- `**Exit check:**` the check command and the expected result;
- `**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____`, filled in by the operator and the reviewer.

Every filled-in field goes into **the launch record**: these sign-offs, the tables of Steps 9 and 13, the "Signer acceptance" sections of `docs/launch/SAFE-SIGNING.md` (with the launch tag and commit) and `docs/launch/GOVERNANCE.md`, and the items of `docs/launch/MB-CHECKLIST.md`. The launch record is one filled-in copy of these documents, kept outside the repo and signed by every signer, each of whom keeps a copy. It is never committed: a commit cannot contain its own hash, any change to a launch document after the launch tag makes the tag check of Steps 9, 10 and 13 STOP, and an uncommitted edit breaks the empty `git status --porcelain` of Step 1. The documents in the repo stay blank.

### Step 1 — Pre-flight

**Goal:** confirm, before any irreversible action, that the repo is at the launch commit, that the toolchain is the pinned one, that CI passes without cache, that the Safe is a canonical Safe 1.4.1 with the agreed owners and threshold, that the vault Safe is another canonical Safe 1.4.1, 2-of-3, with the 3 accepted owners and an explicit record of any owner it shares with the Safe, and that the human preconditions are signed.

**Command:**

```sh
git status --porcelain
[ "$(git rev-parse "$LAUNCH_TAG^{commit}")" = "$LAUNCH_COMMIT" ] && [ "$(git rev-parse HEAD)" = "$LAUNCH_COMMIT" ] && echo TAG_OK
forge --version
NX_SKIP_NX_CACHE=true pnpm run ci
ETH_RPC_URL="$RPC_A" cast codehash "$SAFE"
ETH_RPC_URL="$RPC_A" cast call "$SAFE" "getOwners()(address[])"
ETH_RPC_URL="$RPC_A" cast call "$SAFE" "getThreshold()(uint256)"
ETH_RPC_URL="$RPC_A" cast storage "$SAFE" "$(cast keccak fallback_manager.handler.address)"
ETH_RPC_URL="$RPC_A" cast codehash "$VSAFE"
ETH_RPC_URL="$RPC_A" cast call "$VSAFE" "getOwners()(address[])"
ETH_RPC_URL="$RPC_A" cast call "$VSAFE" "getThreshold()(uint256)"
ETH_RPC_URL="$RPC_A" cast storage "$VSAFE" "$(cast keccak fallback_manager.handler.address)"
owners() { ETH_RPC_URL="$RPC_A" cast call "$1" "getOwners()(address[])" | tr -d '[] ' | tr ',' '\n' | tr 'A-F' 'a-f' | LC_ALL=C sort; }
echo "owners read: SAFE=$(owners "$SAFE" | wc -l) VSAFE=$(owners "$VSAFE" | wc -l)"
comm -12 <(owners "$SAFE") <(owners "$VSAFE")
for A in $(owners "$SAFE") $(owners "$VSAFE"); do echo "$A $(ETH_RPC_URL="$RPC_A" cast code "$A")"; done
```

**Exit check:**

- `git status --porcelain` prints nothing, and the next line prints `TAG_OK`: the launch tag recorded by the signers points at the recorded commit, and HEAD is that commit (write the tag in the sign-off).
- The first line of `forge --version` is `forge Version: 1.9.0`.
- `NX_SKIP_NX_CACHE=true pnpm run ci` exits with code 0 (`echo $?` prints `0`). `ci` includes the fork test and the rehearsal, which read `MAINNET_RPC_URL`. After it, `git status --porcelain` is still empty. During `ci` the `RPC_A` URL shows up in `ps` (the `--fork-url` argument of the rehearsal and e2e `anvil`): run it only on a machine where you are the only account.
- `cast codehash "$SAFE"` prints `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c`. Modules, guard, singleton and fallback handler are checked in Step 7 by the preflight of `packages/contracts/script/Deploy.s.sol`.
- `getOwners()` lists exactly the owners accepted in `docs/launch/GOVERNANCE.md`, no more and no fewer (the order may vary). `getThreshold()` prints a number ≥ 2, equal to the agreed one.
- `cast codehash "$VSAFE"` prints the same proxy codehash. The `getOwners()` of `$VSAFE` lists exactly the 3 owners of the vault table in `docs/launch/GOVERNANCE.md`, and `getThreshold()` prints `2`. `$VSAFE` is different from `$SAFE`.
- Each `cast storage` read of the fallback handler slot (`$SAFE` and `$VSAFE`) prints 32 zero bytes (no handler) or the canonical handler `0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99` left-padded with zeros to 32 bytes. Any other value: STOP, and make the Safe again (with no handler or with the canonical one) before Step 7, because a handler at another address (the predicted address of WBX or of the vault included) lets anyone call that contract as if it were the Safe.
- Two signers repeat the two `cast storage` reads above on their own `$MY_RPC` (`ETH_RPC_URL="$MY_RPC"` in place of `ETH_RPC_URL="$RPC_A"`, never the operator's provider) and write the values on the line "Handler slot (`$SAFE` / `$VSAFE`): ____ / ____" of the sign-off. Without it: STOP.
- The `owners read:` line prints, for `SAFE` and `VSAFE`, the same number of owners the `getOwners()` calls above listed (the vault one is 3). `0` is an RPC failure (provider, `$RPC_A` or wrong address), not the absence of a shared owner: STOP, fix it and redo the whole Step. Only with both numbers right does the next line count.
- `comm -12` prints nothing (recommended) or exactly one address, recorded on the line "Owners shared between `$SAFE` and `$VSAFE` (who, why): ____". Two or more addresses: STOP. The Step 7 preflight refuses it with `VaultSafeSameOwners`, because two shared owners sign on both threshold-2 Safes alone; recreate one of the Safes with other owners and redo this Step.
- The `cast code` loop prints one line `<owner> 0x` for every owner of `$SAFE` and of `$VSAFE` (a shared owner appears twice), and as many lines as the two numbers of the `owners read:` line add up to. Any other value, an empty one (an RPC failure), code of any kind (a contract, or an EIP-7702 delegation `0xef0100…`) or a different number of lines: STOP. The signers do not accept an owner that is a contract (`docs/launch/GOVERNANCE.md`, section "Quorums").
- Two signers repeat the owner `cast code` loop on their own `$MY_RPC` (redefine `owners` with `ETH_RPC_URL="$MY_RPC"` in its body, and put `ETH_RPC_URL="$MY_RPC"` in the loop in place of `ETH_RPC_URL="$RPC_A"`, never the operator's provider) and write the result on the line "Owner code (`$SAFE` / `$VSAFE`): ____ / ____" of the sign-off. Without it: STOP.
- Two signers repeat both `getOwners()` reads on their own `$MY_RPC` (never the operator's provider), compare both lists with the two owner tables of `docs/launch/GOVERNANCE.md` and sign the line "Owners compared (`$SAFE` / `$VSAFE`): ____ / ____" of the sign-off. Without it: STOP.
- The human preconditions are signed: items 1 to 4 of `docs/launch/MB-CHECKLIST.md`; the `blockAccount` practice vector of the "Verifiable example" section of `docs/launch/SAFE-SIGNING.md`, reproduced by every signer on their own Ledger; and the acceptance of `docs/launch/GOVERNANCE.md` by all signers, including the vault table signed by the vault Safe signers.
- Any item different: STOP.

Handler slot (`$SAFE` / `$VSAFE`): ____ / ____

Owners compared (`$SAFE` / `$VSAFE`): ____ / ____

Owner code (`$SAFE` / `$VSAFE`): ____ / ____

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 2 — Agree N with Mercado Bitcoin and publish the advance notice

**Goal:** fix a **future** block N together with Mercado Bitcoin, with the freeze of old token deposits and withdrawals confirmed in writing, and warn holders before N (only balances at N count).

**Command:**

```sh
ETH_RPC_URL="$RPC_A" cast block-number
```

**Exit check:**

- The printed number is lower than `N` (N has not arrived yet). A block takes about 12 s; use that to agree the date and time with MB.
- MB's written confirmation of the freeze before N is recorded in item 3 of `docs/launch/MB-CHECKLIST.md`.
- "Part A" of `docs/launch/ANNOUNCEMENT.md` was published on the official channels, with N and the expected date (write the link in the sign-off).
- If N has already passed or MB did not confirm: STOP and agree another N.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 3 — Freeze N

**Goal:** only move on when N is finalized on both providers and both agree on the hash of block N. A lying or broken provider shows up here, before any snapshot.

**Command:**

```sh
ETH_RPC_URL="$RPC_A" cast block finalized -f number
ETH_RPC_URL="$RPC_B" cast block finalized -f number
ETH_RPC_URL="$RPC_A" cast block "$N" -f hash
ETH_RPC_URL="$RPC_B" cast block "$N" -f hash
```

**Exit check:**

- Both `finalized` numbers are ≥ `N`. If not, wait and run again (N is not finalized yet).
- Both hashes of block `N` are identical byte for byte. To compare without a reading mistake: `[ "$(ETH_RPC_URL="$RPC_A" cast block "$N" -f hash)" = "$(ETH_RPC_URL="$RPC_B" cast block "$N" -f hash)" ] && echo EQUAL` prints `EQUAL`.
- Write the hash in the sign-off: Steps 5 and 6 check against it.
- Different hashes: STOP (one of the providers is wrong; switch provider and redo this Step).

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 4 — Exclusions at N

**Goal:** re-evaluate at N the legacy state (pausers, BCH handler) and the trail of the hacker funds, and only then close the `packages/snapshot/excluded.json` list, reviewed by a person and confirmed by MB.

**Command:**

```sh
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts legacy-state --block "$N"
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts taint --block "$N"
```

Each one prints `wrote …/legacy-state.json and …/legacy-state.md` (or `taint.*`) and a summary line (`block=$N activePausers=… bchActive=…` and `block=$N hops=… flagged=…`). A person reads `packages/snapshot/out/analysis/$N/taint.md` and `packages/snapshot/out/analysis/$N/legacy-state.md`. Every new hop of the trail needs MB's written confirmation (item 1 of `docs/launch/MB-CHECKLIST.md`). Only then edit `packages/snapshot/excluded.json`. Each entry has exactly the keys `address` (EIP-55), `evidence` and `reason`, and the list stays sorted by lowercase address, as `packages/snapshot/src/exclusions.ts` validates. New addresses are recorded only in `packages/snapshot/excluded.json` and in MB's signed item 1 in the launch record (section "Step format", outside the repo): no launch document changes after the launch tag, and the lint pins only the hacker and the sink. Commit `packages/snapshot/out/analysis/$N/` and, if it changed, `packages/snapshot/excluded.json`.

**Contract triage at N.** The generator of Step 5 refuses to write the tree while a contract in it has no verdict (`contract <address> has no verdict in contract-verdicts.json`), so each contract that is new at N gets a verdict before Step 5. A person writes it in `packages/snapshot/contract-verdicts.json` (exactly the keys `address`, `basis`, `evidence` and `verdict`, which is `tree` or `unredeemable`, and `unredeemable` only with the basis `verified-source`, as `packages/snapshot/src/verdicts.ts` validates), and a second person reviews it. A contract that cannot `approve` or `claim` goes to `packages/snapshot/unredeemable.json` (the keys `address`, `evidence` and `reason`) and leaves the tree: its balance stays with the treasury (the owner decides any compensation: section "Owner decisions"). Every contract added to `packages/snapshot/unredeemable.json` at N needs its own row in the launch-record copy of the section "Owner decisions", signed before Step 9. A new verdict or a new entry in `packages/snapshot/unredeemable.json` at the final N is not a data-only commit: `packages/snapshot/src/verdicts.test.ts` pins the verdict list (20 contracts, 3 unredeemable, 17 in the tree, and the contracts of the candidate report plus the ones that became leaves after it) and `packages/snapshot/src/exclusions.test.ts` pins `unredeemable.json` to five addresses, so both go red, and `ci` with them. It is a code commit that updates those tests, and it follows the same fix-forward, new launch tag and re-acceptance as a new excluded address (last check of this Step). Commit both files together with the rest of this Step.

**Exit check:**

- Both commands exit with code 0, and the `block=` of the summaries is `N`.
- `jq -r '.[].address' packages/snapshot/excluded.json` still lists `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` (hacker) and `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` (sink).
- `pnpm --filter @wibx/snapshot test` exits with code 0 (it validates the list format and this runbook). A new address always fails it, and then `ci` too, until the fix-forward of the last check of this Step: `packages/snapshot/src/exclusions.test.ts` pins the list to exactly the hacker and the sink, and `packages/snapshot/src/fixture.test.ts` needs every excluded address in the fixture. That failure is expected and pauses the launch: follow the last check of this Step. A new entry in `contract-verdicts.json` or `unredeemable.json` fails it the same way and follows the same fix-forward.
- A reviewed verdict exists in `packages/snapshot/contract-verdicts.json` for every contract that will be in the tree, and every contract that cannot claim has its entry in `packages/snapshot/unredeemable.json`. The reviewer signs the two files; the generator of Step 5 is the machine check.
- Items 8 and 9 of `docs/launch/MB-CHECKLIST.md` are signed off (the BCH handler key challenge and the written commitment not to use it after N). Without both: STOP.
- `NX_SKIP_NX_CACHE=true pnpm run ci` exits with code 0. During `ci` the `RPC_A` URL shows up in `ps` (the `--fork-url` argument of the rehearsal and e2e `anvil`): run it only on a machine where you are the only account.
- A new address in the list, a new verdict or unredeemable entry (or any other test or `ci` failure after those files change) pauses the launch until a complete new acceptance. CI stays pinned to candidate 26438039. Fix forward in a separate commit (the tests and the fixture) and never edit `packages/snapshot/out/26438039/`. That commit changes code after the launch tag, so Steps 9, 10 and 13 STOP on it. To resume: the signers review the diff from the old launch tag to the fix-forward commit and agree on a new launch tag on a commit that contains the fix-forward and the data commits of this Step; every signer redoes the section "Signer acceptance" of `docs/launch/SAFE-SIGNING.md` in the launch record (new lines with the new tag and its full commit hash, read on their own clone; the old values are struck, not erased); then Step 1 is redone at that tag, and this Step is redone from its exit check. The launch artifact is `packages/snapshot/out/$N/`, generated in Step 5.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 5 — Final snapshot on provider A

**Goal:** generate the launch artifact at N (Merkle tree, proofs, `meta.json` and the reconciliation report) from provider A, and commit it.

**Command:**

```sh
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts snapshot --block "$N"
```

It takes about 14 minutes and ends with `wrote … files to …/out/$N` and the summary `block=$N leaves=… treeTotal=… treasury=… root=0x… manifest=0x… eoa=… eoa-7702=… contract=…`. The `manifest=0x…` value is the hash of the bytes of `packages/snapshot/out/$N/meta.json`, the file the deploy reads: the signers approve that value in Step 9. Review `packages/snapshot/out/$N/report.md` (the treasury reconciliation and the balances of the hacker, the sink and the unclaimable accounts). If the generator refuses with `contract <address> has no verdict in contract-verdicts.json` (or says that a contract with an `unredeemable` verdict is still a leaf), go back to Step 4: write the verdict or move the contract to `packages/snapshot/unredeemable.json`. Never edit the artifact. Then commit `packages/snapshot/out/$N/`.

**Exit check:**

- `jq -r '.block, .blockHash, .root, .treeTotal, .treasury' packages/snapshot/out/$N/meta.json` prints `N` on the first line and, on the second, the same hash written down in Step 3.
- The reviewer confirms in `report.md` that the treasury reconciles (the script itself refuses to generate an inconsistent report).
- The operator writes down the `manifest=0x…` value of the summary, and `cast keccak < packages/snapshot/out/$N/meta.json` prints the same value.
- `git status --porcelain packages/snapshot` is empty after the commit.
- Hash different from Step 3 or an error in the command: STOP.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 6 — Root cross-check on provider B

**Goal:** prove that a second provider rebuilds from the chain, byte for byte, the same `packages/snapshot/out/$N/` (including the `blockHash` of `meta.json`). There is no new code: it is the existing `verify --block` pointed at provider B.

**Command:**

```sh
ARCHIVE_RPC_URL="$RPC_B" node packages/snapshot/src/bin.ts verify --block "$N"
```

**Exit check:**

- Exit code 0 and the line `OK block=$N leaves=… treeTotal=… treasury=… root=0x… manifest=0x…`.
- The root on that line is equal to `jq -r .root packages/snapshot/out/$N/meta.json`.
- The `manifest=0x…` on that line is equal to the one of Step 5. Different: STOP.
- Optional: run the same command with `ARCHIVE_RPC_URL="$RPC_A"` and expect the same line.
- Any line `… differs from the chain at block $N` or `… does not match meta.json root …`: STOP. Do not edit the artifact; find out which provider diverges (redo Step 3 with a third provider).

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 7 — Fill `packages/contracts/script/config/1.json` and simulate (operator only)

**Goal:** write the mainnet deploy configuration and prove, with a simulation without broadcast and without the Ledger, that the whole preflight of `packages/contracts/script/Deploy.s.sol` (the vault Safe one included) passes with it. Only the operator fills this file, never automation.

**Command:**

```sh
ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"
cast to-check-sum-address <address of each owner>
```

Fund the deployer with ETH for gas first, from another wallet (that does not change its nonce). Edit `packages/contracts/script/config/1.json` with exactly these nine keys:

```json
{
  "beneficiary": "0xC1AB0c708aA638aD492D99383217C033f0eeaB95",
  "deployerNonce": <number printed by cast nonce>,
  "manifestHash": "<the manifest= value of Step 5>",
  "owners": ["<owner 1 in EIP-55>", "<owner 2 in EIP-55>", "<…>"],
  "safe": "<the same $SAFE as Step 1>",
  "snapshotBlock": "<N, as a string>",
  "threshold": <the threshold from Step 1>,
  "vaultOwners": ["<vault owner 1 in EIP-55>", "<vault owner 2 in EIP-55>", "<vault owner 3 in EIP-55>"],
  "vaultSafe": "<the same $VSAFE as Step 1>"
}
```

The `beneficiary` is already pinned in the file (it is the one from the "Reference addresses" table) and never changes. The `manifestHash` is the `manifest=0x…` value that Steps 5 and 6 printed, between quotes; the preflight hashes the `meta.json` of N on disk and refuses a different one. The owners come from the acceptance table of `docs/launch/GOVERNANCE.md`, not from reading the Safe: the simulation compares the two. The `vaultOwners` are the 3 owners of the vault table of `docs/launch/GOVERNANCE.md`, never read from `$VSAFE`: the simulation compares them with the chain. Commit the file. Then run the simulation:

```sh
(cd packages/contracts && forge script script/Deploy.s.sol --rpc-url mainnet --sender "$DEPLOYER")
```

**Exit check:**

- The simulation exits with code 0, without `--broadcast` and without the Ledger. The `== Return ==` section shows the predicted addresses of `wbx`, `migrator` and the vault. They match `cast compute-address "$DEPLOYER" --nonce <deployerNonce>` (vault), `--nonce <deployerNonce + 1>` (WBX) and `--nonce <deployerNonce + 2>` (Migrator). The Migrator at `deployerNonce + 2` is the one address the WBX trusts to mint, fixed in its constructor.
- `(cd packages/contracts && test ! -e broadcast/Deploy.s.sol/1/run-latest.json)` passes. A simulation only writes to `broadcast/Deploy.s.sol/1/dry-run/` and `deployments/dry-run/1.json`, never to `deployments/1.json` or a draft, so the "never broadcast twice" guard of `deploy.sh` stays free.
- A well-formed pending nonce is not proof of truth: a provider can answer a canonical number that is stale or wrong. Read `ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"` and the same with `--block pending`, then repeat both with `ETH_RPC_URL="$RPC_B"` (another company than A) and compare the four numbers with `deployerNonce`. Any difference: STOP, do not go on to Step 11 until the providers agree.
- `jq -r .manifestHash packages/contracts/script/config/1.json` prints the same value as `cast keccak < packages/snapshot/out/$N/meta.json` and as the `manifest=` of Steps 5 and 6. Different: STOP.
- Clean up the simulation leftovers, so that the real broadcast is the only audit trail: `(cd packages/contracts && rm -rf deployments/dry-run broadcast/Deploy.s.sol/1/dry-run && test ! -e deployments/1.json)`. Then `git status --porcelain packages/contracts` is empty.
- A preflight revert names the field to fix, for example `DeployerNonceMismatch` (nonce), `DeployerNoncePending` (the deployer has a pending tx in the mempool: wait for it or let it drop before continuing), `PendingNonceInvalid` (the RPC answered the pending nonce in a form other than a canonical hex number: switch to another provider and run the simulation again), `DeployerIs7702Delegated` (the deployer has an EIP-7702 delegation: use another Ledger address), `OwnerNotExpected` or `OwnerCountMismatch` (owners of either Safe; on the vault Safe, an owner that is not in `vaultOwners`), `VaultOwnersNotPinned` (`vaultOwners` empty or not exactly 3), `VaultOwnersDuplicate` (an owner repeated in `vaultOwners`), `ThresholdMismatch` (including a vault threshold other than 2), `SafeNotCanonicalProxy`, `SafeHasModules`, `SafeHasGuard`, `SafeFallbackHandlerNotAllowed` or `SafeFallbackHandlerCodehash` (Safe: a fallback handler other than none or the canonical one), `SnapshotBlockMismatch` (N), `VaultSafeIsTreasurySafe` (`vaultSafe` equal to `safe`), `VaultSafeSameOwners` (two or more owners shared with the treasury Safe), `BeneficiaryNotPinned` (`beneficiary` other than the pinned one) and `BeneficiaryExcluded`. Fix the file, make a new commit and run the simulation again. Six more errors are about the artifact and not about the file, so editing the file or `meta.json` does not fix them. `ManifestHashMismatch`, `SnapshotBlockHashMismatch` and `SnapshotBlockInvalid`: the action of each is in the table "Refusals about the artifact" of the section "Recovering an interrupted deploy". `HackerNotExcluded`, `SinkNotExcluded` and `NoBlockedAccounts` (the `.excluded` of the pinned `meta.json` lacks the hacker, lacks the sink or is empty): STOP, the artifact is not the reviewed one, go back to Steps 4 and 5 and never edit `meta.json`. No tx may leave the deployer between this Step and Step 11: if one does, Step 11 refuses with `DeployerNonceMismatch`, and this Step and Step 10 must be redone.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 8 — (Recommended) Fork rehearsal with the final artifact

**Goal:** rehearse the whole go-live on a local mainnet fork with the final artifact of N: the real Safe 1.4.1, `Deploy.s.sol` unchanged, finalization from the receipts, `CheckLive`, the vault Safe making a withdraw, a destination change, the lock, the refusal after the lock and the two-step owner change (`packages/contracts/script/VaultRehearsal.s.sol`), and a real claim by MB Cold 1.

The rehearsal refuses to run (`unfinalized mainnet broadcast`) while `packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json` exists and `deployments/1.json` does not. A draft alone does not block it (Step 11). On that refusal the script says what to do: "Treat it as a real broadcast: STOP and escalate (finalize with RESUME=1 only as RUNBOOK Step 11 says). Never delete the draft or broadcast/Deploy.s.sol/1/". The escalation decides by the section "Recovering an interrupted deploy". Only a set abandoned there is archived (moved, never deleted), as its list "Before a new set" says.

**Command:**

```sh
SNAPSHOT_BLOCK="$N" FORK_BLOCK=finalized MAINNET_RPC_URL="$RPC_A" pnpm --filter @wibx/contracts rehearse
git checkout -- packages/contracts/script/config/31337.json packages/contracts/deployments/31337.json
```

**Exit check:**

- The rehearsal output contains `CheckLive OK` and ends with `rehearsal OK fork=… safe=… vaultSafe=… vault=… wbx=… migrator=… claimed=…`.
- The rehearsal at N rewrites the committed 31337 files (CI stays pinned to 26438039). After the `git checkout` above, `git status --porcelain packages/contracts` is empty.
- Rehearsal failure: STOP. The real deploy uses the same script.
- During the rehearsal, the `RPC_A` URL shows up in `ps` (the `--fork-url` argument of `anvil`): run it only on a machine where you are the only account.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 9 — Signer review of root, treeTotal and exclusion list

**Goal:** every Safe signer confirms, alone, with their own RPC and their own clone of the repo at the data commit of Step 7, that the tree going into the deploy is the reviewed one: root, treeTotal and the exclusion list. **Claims open at deploy:** as soon as Step 11 is on chain, any holder in the tree can claim, and there is no later grant that could hold them back. A wrong root or a wrong exclusion list cannot be fixed after Step 11, so this review comes first.

**Command:** each signer, at the commit of Step 7, with `pnpm install --frozen-lockfile` already run:

```sh
git rev-parse HEAD
[ "$(git rev-parse "$LAUNCH_TAG^{commit}")" = "$LAUNCH_COMMIT" ] && echo TAG_OK
git diff --name-only "$LAUNCH_TAG" HEAD
jq -r '.block, .root, .treeTotal, .treasury' packages/snapshot/out/$N/meta.json
jq -r '.excluded[]' packages/snapshot/out/$N/meta.json
jq -r '.unredeemable[]' packages/snapshot/out/$N/meta.json
cast keccak < packages/snapshot/out/$N/meta.json
jq -r .manifestHash packages/contracts/script/config/1.json
jq -r .deployerNonce packages/contracts/script/config/1.json
```

The operator shows, on their own screen, the root, the treeTotal and the `manifest=` printed by Steps 5 and 6 and the deployer address (`$DEPLOYER`, the Ledger that signs Step 11). Each signer compares them with the output above, reads `packages/snapshot/out/$N/report.md` and compares the exclusion list (the `.excluded` of `meta.json`, the list the deploy reads) with the list MB confirmed in item 1 of `docs/launch/MB-CHECKLIST.md`.

**Independent rebuild of the root (mandatory for at least one signer who is not the operator).** Steps 5 and 6 are the operator's, and `meta.json` comes from the operator's repo: comparing against that repo does not prove that the tree is the chain's. At least one signer who is not the operator rebuilds the tree from the chain with their own archive RPC and checks the root. `verify` uses the code and the `packages/snapshot/excluded.json` of the clone, so the signer also checks that the list is exactly the one MB confirmed:

```sh
ARCHIVE_RPC_URL="$MY_RPC" node packages/snapshot/src/bin.ts verify --block "$N"
```

The other signers may run the same command (recommended). If the signer's `MY_RPC` is not archive, they use another archive RPC of their own, never the operator's `RPC_A` or `RPC_B`.

**Exit check:**

- `TAG_OK` is printed, and `git diff --name-only "$LAUNCH_TAG" HEAD` lists only the data paths of the principle "Check that only data came in after the launch tag" of `docs/launch/SAFE-SIGNING.md`. Otherwise the code that `verify` runs is not the accepted code: STOP before running it.
- `jq -r .root` and `.treeTotal` of `meta.json` are equal, all digits, to what the operator showed. The `block` is `N`.
- The exclusion list is exactly the one in item 1 of `docs/launch/MB-CHECKLIST.md` (same addresses, no more and no fewer), and it still lists `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` (hacker) and `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` (sink).
- `verify --block` exits with code 0 and the line `OK block=$N … root=0x… manifest=0x…`, with the same root as `meta.json`, and the `manifest=` that `verify` prints is equal to the `manifestHash` of `packages/contracts/script/config/1.json` (the pin of the data commit under review, which the preflight compares with the file on disk). Any `… differs from the chain at block $N` or `… does not match meta.json root …`: STOP.
- The `.unredeemable` list of `meta.json` is equal to the addresses in `packages/snapshot/unredeemable.json`, and to the section "Unredeemable addresses" of `report.md`. No contract was removed from the tree without a reviewed verdict in `packages/snapshot/contract-verdicts.json`. Any difference: STOP.
- `cast keccak < packages/snapshot/out/$N/meta.json` and `jq -r .manifestHash packages/contracts/script/config/1.json` print the same value, equal to the `manifest=` that the operator showed from Steps 5 and 6. Different: STOP, the deploy would read another artifact than the one reviewed.
- Each signer records the deployer address in the table. It is the anchor of the deployer check of Step 13.
- Every row of the section "Owner decisions" is signed by the owner in the launch record, except the row of the PoolManager reimbursement amounts, which has no deploy gate. Only two rows can be signed `not applicable: <what did not happen>`, and that signature counts: "Treatment of a contract added to `unredeemable.json` at the final N", valid only when Step 4 recorded no contract added to `packages/snapshot/unredeemable.json` and the `.unredeemable` list of `meta.json` equals that file (the comparison of the `.unredeemable` bullet above); and "Outcome for claims made on an abandoned live set", valid only when the launch record has no abandoned set, or when the `Migrated` count of every abandoned set is `0` on two providers (section "Recovering an interrupted deploy"). Every other row needs a real decision. A blank row, or a `not applicable` on any other row: STOP.
- Items 8 and 9 of `docs/launch/MB-CHECKLIST.md` are signed off (Step 4) and each signer reads both signed copies in the launch record. Without both: STOP, no root approval and no deploy.
- Any difference: STOP. Nothing has been deployed yet, so the fix is to go back to the Step that produced the wrong value.

| Signer (address) | Commit | Root equal | Root rebuilt (verify) | treeTotal equal | Exclusion list = MB item 1 | `report.md` read | Deployer address | Manifest hash | When (UTC) |
|------------------|--------|------------|-----------------------|-----------------|----------------------------|------------------|------------------|---------------|------------|
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |

The "Root rebuilt (verify)" column holds `OK` from at least one signer who is not the operator. The "Manifest hash" column holds `OK` when the `cast keccak` value, the pin in `packages/contracts/script/config/1.json` and the `manifest=` of Steps 5 and 6 are equal. Without both, Step 10 does not start.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 10 — Pre-built emergency brake

**Goal:** have the emergency brake signed before it can be needed. Claims open at deploy, so the treasury Safe pre-builds `blockAccount(migrator)` on the Migrator address predicted at `deployerNonce + 2`, at the current treasury Safe nonce, with the signatures collected and kept outside the Safe Transaction Service. Executed later, it stops every claim at once; `unblockAccount(migrator)` resumes them.

**Command:** each signer, with `DEPLOYER` set to the address recorded in Step 9:

```sh
[ "$(git rev-parse "$LAUNCH_TAG^{commit}")" = "$LAUNCH_COMMIT" ] && echo TAG_OK
git diff --name-only "$LAUNCH_TAG" HEAD
NONCE0="$(jq -er .deployerNonce packages/contracts/script/config/1.json)"
export WBX="$(cast compute-address "$DEPLOYER" --nonce "$((NONCE0 + 1))")" MIG="$(cast compute-address "$DEPLOYER" --nonce "$((NONCE0 + 2))")"
DATA="$(cast calldata "blockAccount(address)" "$MIG")"
NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$SAFE" "nonce()(uint256)" | cut -d' ' -f1)"
(cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$SAFE" "$WBX" 0 "$DATA" 0 "$NONCE")
```

`cast compute-address` prints only the address. Each signer signs through steps 1 and 2 of the private path of `docs/launch/SAFE-SIGNING.md` (section "Private path"), with `X="$MIG"` set first: step 1 then rebuilds the same `TO`, `OP`, `DATA` and `NONCE` as above and must print the same `safeTxHash`. The executor checks and orders the signatures (step 3 of the same path) and keeps `SIGS`, `DATA` and `NONCE` outside the repo and outside the Safe Transaction Service (an offline copy each, for the executor and one other signer). Never propose it in the Safe{Wallet} UI.

**Exit check:**

- `TAG_OK` is printed, and `git diff --name-only "$LAUNCH_TAG" HEAD` lists only the data paths of the principle "Check that only data came in after the launch tag" of `docs/launch/SAFE-SIGNING.md`. Otherwise: STOP, do not trust the `SafeTxHash` output.
- The tool prints `call to <WBX> value 0` and `blockAccount(<MIG>)` with the predicted `$WBX` and `$MIG`, and every signer gets the same `safeTxHash`.
- The predicted `$WBX` and `$MIG` are equal to the `wbx` and `migrator` of the `== Return ==` section of Step 7.
- `cast wallet verify` prints `Validation succeeded` for every signature, and `SIGS` holds exactly the threshold number of signatures, in ascending owner order.
- **Rule until the brake is used or rebuilt:** the treasury Safe executes no other tx. Any tx at this nonce invalidates the signatures. If the nonce changes anyway, redo this Step at the new nonce.
- There is no dry run here: before the deploy, a call to an address without code passes and misleads. The dry run is in Step 13.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____  Brake nonce: ____

### Step 11 — Deploy

**Goal:** deploy the ReserveVault, the WBX and the Migrator on mainnet (three CREATEs) with a single Ledger-signed broadcast, finalize `packages/contracts/deployments/1.json` from the receipts and verify the three contracts on the explorers.

**Command:**

```sh
DEPLOYER="$DEPLOYER" ETHERSCAN_API_KEY="$ETHERSCAN_API_KEY" MAINNET_RPC_URL="$MAINNET_RPC_URL" pnpm --filter @wibx/contracts deploy:mainnet
```

Before asking for the signature, `deploy.sh` prints the commit, the deployer, `script/config/1.json` (with its `manifestHash`), `block`, `blockHash`, `root`, `treeTotal` and `treasury` from the `meta.json` of N, the list of initially blocked accounts (its `.excluded`) and the list of accounts that are out of the tree and not blocked (its `.unredeemable`). It does not print the hash of `meta.json`: the preflight already refused a file other than the pinned one (`ManifestHashMismatch`), and the reviewer may read `cast keccak < packages/snapshot/out/$N/meta.json` and compare it with the printed `manifestHash`. The reviewer checks each value against Steps 5 to 7 and 9, and the deployer against Step 9. `deploy.sh` also prints `safe … on-chain threshold …, owners …` and `vaultSafe … on-chain threshold …, owners …`, read from the chain: the reviewer compares both lines with the two tables of `docs/launch/GOVERNANCE.md` (the simulation already compared both Safes with the pinned owner lists; this reading is the last look before the signature). Only then does the operator type `DEPLOY` and confirm each tx on the Ledger (the Ledger shows only an opaque CREATE payload, so the check is on the terminal screen). Never share the terminal or its log.

Right before typing `DEPLOY`, repeat the second-provider reading of Step 7: `ETH_RPC_URL="$RPC_B" cast nonce "$DEPLOYER"` and `ETH_RPC_URL="$RPC_B" cast nonce "$DEPLOYER" --block pending` must both print the `deployerNonce` of `packages/contracts/script/config/1.json`, like the same two commands on `$MAINNET_RPC_URL`. If the providers disagree, do not sign.

**Never cancel or replace a deploy tx.** The `MIGRATOR` of the WBX is the CREATE at `deployerNonce + 2`. Any other deployer tx that consumes that nonce (a cancellation, a speed-up with another payload, a 0 ETH tx to itself) leaves the WBX orphaned forever: nobody can mint, and there is no remedy. A stuck tx: wait. A partial broadcast: only the same command with `RESUME=1` in front (`forge --resume`, same signer and flags).

**Do not run `rehearse` or `ci` until `finalize` succeeded** (`deployments/1.json` exists). They work in the same `broadcast/` and `deployments/` folders as the deploy, and from the broadcast on the draft in `deployments/drafts/` is the only record that binds the broadcast to its three CREATEs. `rehearse` and `ci` refuse with `unfinalized mainnet broadcast` only when `broadcast/Deploy.s.sol/1/run-latest.json` exists without `deployments/1.json`; finalize it (`RESUME=1`). A draft alone, left by a declined Ledger signing, does not block them.

**Exit check:**

- The last line is `deployed vault=… wbx=… migrator=… (deployBlock …)`, followed by `Next: commit deployments/1.json and broadcast/Deploy.s.sol/1/ …`.
- `jq -r '.reserveVault, .wbx, .migrator' packages/contracts/deployments/1.json` prints the three addresses predicted in Step 7.
- `jq -r '.wbx, .migrator' packages/contracts/deployments/1.json` prints the same `$WBX` and `$MIG` as Step 10. If not: STOP (the pre-built brake points at another address). Export `VAULT`, `WBX` and `MIG` (section Variables).
- Recovery, exactly as `deploy.sh` documents:
  - partial broadcast (for example, the Ledger disconnected after the first tx): run the same command with `RESUME=1` in front. It finishes the broadcast with `--resume`, the same signer and the same flags, then finalizes and verifies;
  - `deploy: finalize refused the broadcast; deployments/1.json is not authoritative`: `deploy.sh` runs `finalize` even when `forge` failed, so decide by the `finalize: …` line printed just before it, never by this line alone, and never send any other tx from the deployer:
    - `finalize: … has pending transactions` or `finalize: the chain has no successful CREATE …`: a partial or unconfirmed broadcast, and a CREATE may already be on chain. Check `ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"`. Below `deployerNonce + 3`: run the same command with `RESUME=1` in front. Equal to `deployerNonce + 3`: wait until the three receipts are mined, then run it with `RESUME=1` in front;
    - `finalize: … not found`: usually the simulation reverted in the preflight and nothing went on chain. Follow the item "Any other failure" below with the error `forge` printed (its nonce check decides); `RESUME=1` would only refuse;
    - `finalize: the on-chain root or admin differs …` or `finalize: the on-chain vault state differs …`: the three CREATEs are on chain and their receipts passed. Never run `RESUME=1` (it sends nothing, and `finalize` refuses again): STOP and escalate. Any WBX transfer to the vault, which any holder can make once claims open, fails the vault balance check by design;
    - any other `finalize: …` line: STOP and escalate.
  - `RESUME=1 refused: …`, always printed after a `draft: …` line (`not found`, `does not match`, `for another chain`, `exactly 3 CREATE`, `not consecutive`): the draft in `deployments/drafts/` does not match the recorded broadcast. The refusal comes before the Ledger, so nothing was signed. Do not sign anything: compare `ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"` with the CREATE nonces in `packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json`. If a CREATE is already on chain, STOP and escalate, and send no other tx from the deployer. Decide by the section "Recovering an interrupted deploy";
  - `draft: the oldToken in … is not the Migrator's OLD() on chain` or `draft: the oldToken in … is missing or not a 0x address of 40 hex digits`: `finalize` refuses after the receipts, so all three CREATEs are already confirmed on chain. STOP and escalate. Never run `RESUME=1` (it sends nothing and the refusal repeats) and do not delete the draft: it is the only record that binds the broadcast to its three CREATEs;
  - an orphan draft, from a declined or unsigned Ledger signing, exists only when `packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json` does not exist. If `run-latest.json` exists and `deployments/1.json` does not, it is a real broadcast: STOP, escalate, never remove the draft or the `broadcast/Deploy.s.sol/1/` folder, whatever the Ledger showed. Without `run-latest.json`, nothing was sent only when the pending nonce, `ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER" --block pending` (not `latest`: a tx may still wait in the mempool), still equals the `deployerNonce` of `packages/contracts/script/config/1.json`, and none of the three predicted CREATE addresses has code (`cast code` of the addresses that `cast compute-address "$DEPLOYER" --nonce <n>` gives for `deployerNonce`, `deployerNonce + 1` and `deployerNonce + 2`, as in Step 7, prints `0x`). Only then may the draft be removed by hand or simply overwritten by the next deploy; the nonce pin in `Deploy.s.sol` is what prevents a second broadcast, not this check. If the nonce moved or a CREATE has code while `run-latest.json` is missing, or in any doubt: STOP and escalate: `RESUME=1` cannot run without `run-latest.json` (`deploy.sh` refuses), and send no other tx from the deployer. If the third predicted address has code, the set is live: the pre-built brake of Step 10 comes first, as in the paragraph "Abandoning costs" of "Recovering an interrupted deploy". The existence of `run-latest.json` is judged here, on the operator's machine; a signer judges it only from the copy the operator hands over, as the recovery section says, never from their own clone. As soon as the broadcast starts, copy `deployments/drafts/1-<n>.json` offline (under `packages/contracts`; the file is gitignored, so git does not keep it);
  - `finalize: … already exists; it is never overwritten` or `deployments/1.json already exists; never broadcast twice`: the deployment is already finalized. Do not broadcast; run `VERIFY_ONLY=1`;
  - `deployment finalized, verification incomplete: run VERIFY_ONLY=1` or `deployment finalized, forge reported an error …`: the deploy is done; go to Step 12;
  - never run the command again without one of these flags. `deploy.sh` refuses (`never broadcast twice`) and, even if it did not, a second deploy would create another token.
- Any other failure while `ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"` and the same command with `--block pending` both still print `deployerNonce`: STOP, nothing went on chain. Fix the cause and start again from the Step the error points to. A nonce above `deployerNonce`: it is a partial broadcast, follow the `RESUME=1` recovery above.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 12 — Explorer verification and deploy commit

**Goal:** confirm, independently, the verified source code of the ReserveVault, the WBX and the Migrator on Etherscan (API V2) and on Sourcify, add the chainId 1 entry to the four ERC-7730 descriptors and commit the deploy audit trail. That single commit is "the deploy commit" that Step 13 onwards and `docs/launch/SAFE-SIGNING.md` use.

**Command:**

```sh
VERIFY_ONLY=1 DEPLOYER="$DEPLOYER" ETHERSCAN_API_KEY="$ETHERSCAN_API_KEY" MAINNET_RPC_URL="$MAINNET_RPC_URL" pnpm --filter @wibx/contracts deploy:mainnet
```

Then add the chainId 1 entry to each descriptor in `packages/contracts/erc7730/` (the WBX in `calldata-WBX.json` and in the EIP-712 `Permit` of `eip712-permit-WBX.json`, the Migrator in `calldata-Migrator.json`, the vault in `calldata-ReserveVault.json`), check them and commit everything together:

```sh
T="$(mktemp)"
jq --arg a "$WBX" '.context.contract.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/calldata-WBX.json > "$T" && mv "$T" packages/contracts/erc7730/calldata-WBX.json
jq --arg a "$MIG" '.context.contract.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/calldata-Migrator.json > "$T" && mv "$T" packages/contracts/erc7730/calldata-Migrator.json
jq --arg a "$WBX" '.context.eip712.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/eip712-permit-WBX.json > "$T" && mv "$T" packages/contracts/erc7730/eip712-permit-WBX.json
jq --arg a "$VAULT" '.context.contract.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/calldata-ReserveVault.json > "$T" && mv "$T" packages/contracts/erc7730/calldata-ReserveVault.json
(cd packages/contracts && forge test --match-contract ERC7730Test)
pnpm --filter @wibx/contracts run erc7730
git add packages/contracts/deployments/1.json packages/contracts/broadcast/Deploy.s.sol/1/ packages/contracts/erc7730/calldata-WBX.json packages/contracts/erc7730/calldata-Migrator.json packages/contracts/erc7730/eip712-permit-WBX.json packages/contracts/erc7730/calldata-ReserveVault.json
git commit -m "deploy: mainnet ReserveVault, WBX and Migrator"
```

`jq` reformats `calldata-WBX.json` and `eip712-permit-WBX.json`: a layout diff in those two files is expected. The only content change in the four files is the new chainId 1 entry (the vault descriptor is already in the `jq` layout, so it is not reformatted).

**Exit check:**

- The verification output ends with `verified wbx=… migrator=… vault=… on Etherscan and Sourcify`.
- `jq -r .deployBlock packages/contracts/deployments/1.json` prints a number greater than zero, the block of the WBX receipt.
- Keyless check, by anyone: `curl -fsS "https://sourcify.dev/server/v2/contract/1/$WBX" | jq -r .match` prints `exact_match` or `match`, and the same holds for `$MIG` and `$VAULT`. On the page `https://etherscan.io/address/<WBX>#code` (and on the Migrator and vault pages) the code shows as verified.
- `forge test --match-contract ERC7730Test` and `pnpm --filter @wibx/contracts run erc7730` exit with code 0. With `deployments/1.json` present, `ERC7730Test` fails until every descriptor has its chainId 1 entry, which is why the entries go into this same commit.
- `packages/contracts/deployments/1.json`, `packages/contracts/broadcast/Deploy.s.sol/1/` and the four descriptors are in the deploy commit (`.gitignore` ignores `broadcast/*/31337/`, `deployments/drafts/` and `deployments/dry-run/`, never the mainnet files), and `git status --porcelain packages/contracts` is empty. Write the deploy commit hash in the sign-off.
- This Step closes the real Etherscan V2 verification (`etherscan_verified` has not yet been exercised with a real `ETHERSCAN_API_KEY`) and the proof of the real Ledger-signed deploy. Incomplete verification: run the command again (it does not broadcast). If it persists, STOP.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 13 — Signers' live check

**Goal:** every Safe signer confirms alone, with their own RPC and their own clone of the repo at the deploy commit (Step 12), that the deploy is exactly the reviewed one: Safe, wiring, roles, balances, blocked accounts, the vault (owner, destination and balance), the root reviewed in Step 9, a deployer that is the one recorded in Step 9 with three direct CREATEs, and a pre-built brake that would execute.

**Command:** each signer, at the deploy commit, with `pnpm install --frozen-lockfile` and `pnpm --filter @wibx/contracts run deps` already run:

```sh
[ "$(git rev-parse "$LAUNCH_TAG^{commit}")" = "$LAUNCH_COMMIT" ] && echo TAG_OK
git diff --name-only "$LAUNCH_TAG" HEAD
FIN="$(ETH_RPC_URL="$MY_RPC" cast block finalized -f number)"
jq -r .deployBlock packages/contracts/deployments/1.json
(cd packages/contracts && MAINNET_RPC_URL="$MY_RPC" forge script script/CheckLive.s.sol --tc CheckLive --sig "check()" --rpc-url mainnet --fork-block-number "$FIN")
ETH_RPC_URL="$MY_RPC" cast call "$MIG" "MERKLE_ROOT()(bytes32)"
jq -r .root packages/snapshot/out/$N/meta.json
```

Event counts on two providers (read-only). `CheckLive` proves the blocked accounts only as far as the logs of the provider it ran on reach, so each signer counts the `Blocked` and `Unblocked` events of the WBX on `$MY_RPC` and on a second provider:

```sh
WBX="$(jq -er .wbx packages/contracts/deployments/1.json)"
D="$(jq -er .deployBlock packages/contracts/deployments/1.json)"
: "${WBX:?}" "${D:?}" "${FIN:?}" "${N:?}" "${MY_RPC:?}" "${MY_RPC_B:?}"
jq '.excluded | length' packages/snapshot/out/$N/meta.json
for R in "$MY_RPC" "$MY_RPC_B"; do
  for E in "Blocked(address indexed account)" "Unblocked(address indexed account)"; do
    L="$(ETH_RPC_URL="$R" cast logs --json --address "$WBX" --from-block "$D" --to-block "$FIN" "$E")" || { echo "read failed"; continue; }
    printf '%s' "$L" | jq 'if type == "array" then length else "read failed" end'
  done
done
```

Deployer check (the `.deployer` in the JSON is the operator's word; the receipts on the signer's own RPC are the chain's):

```sh
jq -r .deployer packages/contracts/deployments/1.json
for H in $(jq -r '.transactions[] | select(.transactionType == "CREATE") | .hash' packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json); do
  ETH_RPC_URL="$MY_RPC" cast receipt "$H" --json | jq -r '[.from, .to, .contractAddress, .status] | map(tostring) | join(" ")'
done
jq -r '.reserveVault, .wbx, .migrator' packages/contracts/deployments/1.json
```

Dry run of the pre-built brake (the executor, with `EXECUTOR` set to the executor's Ledger address and the `DATA` and `SIGS` kept in Step 10). It is a call, never sent:

```sh
ETH_RPC_URL="$MY_RPC" cast call "$SAFE" "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)(bool)" "$WBX" 0 "$DATA" 0 0 0 0 0x0000000000000000000000000000000000000000 0x0000000000000000000000000000000000000000 "$SIGS" --from "$EXECUTOR"
```

**Exit check:**

- `TAG_OK` is printed, and `git diff --name-only "$LAUNCH_TAG" HEAD` lists only the data paths of the principle "Check that only data came in after the launch tag" of `docs/launch/SAFE-SIGNING.md`. Otherwise `CheckLive` is not the accepted code: STOP before running it.
- `FIN` (the finalized block) is ≥ `deployBlock`. If not, wait for the deploy to finalize and run again. `CheckLive` runs pinned to `FIN` because the proof that no role has an extra member comes from `eth_getLogs`, and a log index lagging behind the state could hide a recent grant. At `FIN`, logs and state are from the same finalized block.
- The `forge script` exits with code 0 and prints `CheckLive OK`. It is read-only: it sends nothing and writes no file. Without `--sig "check()"` it reverts with `UseCheckSig()`.
- Run `CheckLive` at the deploy commit. A `DeploymentCodeMismatch` from another commit is a false alarm of the commit (the compiler metadata is part of the code identity), not an attack: check out the deploy commit and run again. Never learn to ignore it at the deploy commit. A `DeploymentAddressMismatch` means `deployments/1.json` does not match the addresses predicted from its deployer and nonce: STOP. An `IncompleteRoleLogs` revert means the provider returned incomplete logs (for example, pruned receipts): switch provider and run again. Never treat it as a false alarm.
- `CheckLive` requires the exact set of blocked accounts since `deployBlock`: every account in the `.excluded` of the pinned `meta.json` is blocked and no other account is. `UnexpectedBlockedAccount`: STOP and escalate, someone blocked an account outside the approved list, and the go-live is not signed. `IncompleteBlockedLogs`: the provider returned incomplete `Blocked` logs: switch provider and run again, never a false alarm. The actions are also in the table "Refusals about the artifact" of the section "Recovering an interrupted deploy".
- The event counts block prints five numbers: the number of accounts in the `.excluded` of `meta.json` (`E`), then `Blocked` and `Unblocked` on `$MY_RPC`, then `Blocked` and `Unblocked` on `$MY_RPC_B`. The four counts are equal across the two providers (the first equals the third, the second equals the fourth), and the `Blocked` count is at least `E`. A line `read failed`, a failed `cast logs` (an error, or a provider that caps the log range), an error of the line that checks the variables of the block (a variable that is not set) or fewer than five numbers: STOP, switch provider (or set the variable) and run it again. A difference between the providers, or a `Blocked` count below `E`, means that a provider hides logs, which `CheckLive` alone cannot see: STOP and escalate, and do not sign the go-live.
- `MERKLE_ROOT()` prints exactly the root reviewed in Step 9, equal to the root of `meta.json` (all 32 bytes).
- `jq -r .deployer` prints the deployer address recorded in Step 9. The receipt loop prints three lines `<deployer> null <vault|wbx|migrator> 0x1`, in the order of the third `jq` (vault, WBX, Migrator). The receipts print addresses in lowercase, so compare without case. A null `to` proves a direct CREATE, with no factory. Any other `from`, a non-null `to`, a status other than `0x1` or a number of lines other than three: STOP.
- `jq -r .migrator packages/contracts/deployments/1.json` is equal to the `$MIG` of Step 10.
- The brake dry run prints `true`. A revert or `false`: STOP and rebuild Step 10 at the current treasury Safe nonce.
- `CheckLive` requires the Safe to hold exactly `MIGRATION_SUPPLY − treeTotal`: its supply equation accepts claims, but not a treasury movement. The treasury Safe executes no tx (Step 10 rule). Run it right after the deploy, while the log range since `deployBlock` is small.
- `CheckLive` also proves the vault Safe and the vault: owner = `vaultSafe`, no `pendingOwner`, destination not locked and equal to the pinned one, `TOKEN` = WBX, `MIGRATOR` = the Migrator, vault and beneficiary not blocked and balance ≥ 1.2B. No vault tx may happen before Step 14: the first withdraw, a destination change, the lock or an owner change step make `CheckLive` revert on purpose.
- Any revert or a different root: STOP and go to "If something goes wrong".

| Signer (address) | Commit | `CheckLive OK` | `MERKLE_ROOT()` = Step 9 root | Deployer = Step 9 | Brake dry run `true` | Event counts equal on 2 providers | When (UTC) |
|------------------|--------|----------------|-------------------------------|-------------------|----------------------|-----------------------------------|------------|
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 14 — Vault gate

**Goal:** prove that the vault really pays the beneficiary and only then lock the destination, after re-confirming it on two providers, in a vault Safe tx of its own, never together with the deploy. Mandatory before Step 17.

**Command:** four sub-steps, in this order. No vault tx happens before sub-step 1, and the lock only comes in sub-step 4. The signer reads `docs/launch/SAFE-SIGNING.md` (section "Vault catalog") before signing.

1. The last `CheckLive` that can pass, pinned to `FIN`:

   ```sh
   FIN="$(ETH_RPC_URL="$MY_RPC" cast block finalized -f number)"
   (cd packages/contracts && MAINNET_RPC_URL="$MY_RPC" forge script script/CheckLive.s.sol --tc CheckLive --sig "check()" --rpc-url mainnet --fork-block-number "$FIN")
   ```

2. Test withdraw of `AMOUNT_WEI` (1 WBX) from the vault to the beneficiary, signed by the vault signers:

   ```sh
   B0="$(ETH_RPC_URL="$MY_RPC" cast call "$WBX" "balanceOf(address)(uint256)" "$BENEFICIARY" | cut -d' ' -f1)"
   DATA="$(cast calldata "withdraw(uint256,address)" "$AMOUNT_WEI" "$BENEFICIARY")"
   NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
   ```

   Signing and execution follow `docs/launch/SAFE-SIGNING.md`: every value the Ledger shows must be equal to a value printed by `SafeTxHash`; if not, refuse. This `DATA` and `NONCE` are the vault Safe's: the pre-built brake of Step 10 keeps its own. After the tx is finalized (`ETH_RPC_URL="$MY_RPC" cast receipt <tx hash> blockNumber` ≤ `$(ETH_RPC_URL="$MY_RPC" cast block finalized -f number)`; the tx is already mined, so `cast receipt` returns at once, and a command that hangs means the hash is not the one executed):

   ```sh
   B1="$(ETH_RPC_URL="$MY_RPC" cast call "$WBX" "balanceOf(address)(uint256)" "$BENEFICIARY" | cut -d' ' -f1)"
   node -e 'console.log(String(BigInt(process.argv[1]) - BigInt(process.argv[2])))' "$B1" "$B0"
   ETH_RPC_URL="$MY_RPC" cast call "$WBX" "balanceOf(address)(uint256)" "$VAULT" | cut -d' ' -f1
   ```

3. Re-confirmation of the destination on two providers, by two people reading the screen:

   ```sh
   ETH_RPC_URL="$RPC_A" cast call "$VAULT" "beneficiary()(address)"
   ETH_RPC_URL="$RPC_B" cast call "$VAULT" "beneficiary()(address)"
   ETH_RPC_URL="$RPC_A" cast code "$BENEFICIARY"
   ETH_RPC_URL="$RPC_B" cast code "$BENEFICIARY"
   ETH_RPC_URL="$RPC_A" cast call "$WBX" "isBlocked(address)(bool)" "$BENEFICIARY"
   ```

4. The destination lock, **in a separate tx** of the vault Safe, with a new nonce. This sub-step only runs if sub-step 3 printed the same address on both providers, `0x` on both `cast code` and `false` on `isBlocked`, and the proof of control of the beneficiary key passed: the signers hold a verified challenge signature in the launch record (the challenge bullet of the Exit check). `lockBeneficiary(address)` takes the expected destination, `$BENEFICIARY` of the "Reference addresses" table (never a value read from the vault), and reverts with `BeneficiaryMismatch` if the vault holds another. The comparison below stays mechanical and runs twice, right after reading `NONCE` and again immediately before the executor sends the tx. Any `DIFFERENT`: STOP, never lock.

   ```sh
   DATA="$(cast calldata "lockBeneficiary(address)" "$BENEFICIARY")"
   NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   for R in "$RPC_A" "$RPC_B"; do [ "$(ETH_RPC_URL="$R" cast call "$VAULT" "beneficiary()(address)")" = "$BENEFICIARY" ] && echo EQUAL || echo DIFFERENT; done
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
   ```

   Both `EQUAL` are mandatory. Signing and execution as in sub-step 2; repeat the `for` immediately before sending. After the execution:

   ```sh
   ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "beneficiaryLocked()(bool)"
   ETH_RPC_URL="$MY_RPC" cast logs --address "$VAULT" --from-block "$(jq -er .deployBlock packages/contracts/deployments/1.json)" "BeneficiaryLocked(address indexed beneficiary)"
   ```

**If the destination changes before the lock:** `setBeneficiary` ("Vault catalog" of `docs/launch/SAFE-SIGNING.md`, with `"$NEW_BENEFICIARY"`) is a vault Safe tx of its own, made between sub-steps 1 and 2, never before `CheckLive` (after it, `CheckLive` reverts with `VaultWrongBeneficiary`). Before the signers sign it, the owner of the key of the new address gives the same proof of control: they sign a new challenge (the template of the Exit check, with `$NEW_BENEFICIARY`, a new UTC date and a new random number, never starting with `0x`) on their own Ledger, and each signer runs `cast wallet verify --address "$NEW_BENEFICIARY" "<challenge>" "<signature>"` and sees the verification pass. Without it, no `setBeneficiary`. Once it is finalized, run `export BENEFICIARY="$NEW_BENEFICIARY"` and write the new address on the line "Final beneficiary: ____" of the sign-off. Sub-steps 2, 3 and 4 then apply to the new address (`$BENEFICIARY` now equals `$NEW_BENEFICIARY`, so the expected destination of sub-steps 2 and 4 is `"$NEW_BENEFICIARY"`): the test withdraw must pay the new destination (the one to the old destination proves nothing about it), and the re-confirmation of sub-step 3 compares both providers with the recorded address, not with `config/1.json` or `deployments/1.json`, which keep listing the deploy address. Without that withdraw and that re-confirmation on the new address, never lock. The Exit check then reads the new address through `"$BENEFICIARY"`.

**Exit check:**

- The `CheckLive` of sub-step 1 exits with code 0 and prints `CheckLive OK`.
- After the test withdraw, the difference `B1 − B0` prints exactly `1000000000000000000` and the vault balance prints `1199999999000000000000000000` (more only if someone donated to the vault). From here on `CheckLive` reverts with `VaultBalanceMismatch` on purpose: it is not a failure (see "If something goes wrong").
- Both providers print `0xC1AB0c708aA638aD492D99383217C033f0eeaB95`, equal to `$BENEFICIARY` and to `jq -r .beneficiary packages/contracts/deployments/1.json`. If the destination changed before the lock, they print the new address recorded in "Final beneficiary", equal to `$BENEFICIARY` (the difference from `deployments/1.json` is expected only in that case).
- Both `cast code` print `0x` (an EOA). Code `0xef0100…` is an EIP-7702 delegation: STOP and decide in governance before any lock.
- `isBlocked` prints `false`.
- The beneficiary key passes the proof of control. The signers write the challenge as one line of text, with this template: `WiBX 2.0 vault <vault address> beneficiary <beneficiary address> UTC <date> code <random number>` (the vault address and `$BENEFICIARY` in full, the date in UTC and a random number the signers choose). The message never starts with `0x`: `cast wallet sign` reads it as hex bytes and fails with `Could not decode 0x-prefixed string`. The owner of the key signs it on their own Ledger (`cast wallet sign --ledger "<challenge>"`) and returns the signature over a separate channel. Each signer runs `cast wallet verify --address "$BENEFICIARY" "<challenge>" "<signature>"` and sees the verification pass. After the test withdraw, only then the lock. The challenge and the signature go into the launch record. Without the proof of control: STOP, never lock.
- In sub-step 4, the `for` prints `EQUAL` twice, both after `NONCE` and immediately before sending. A `DIFFERENT` or a `for` that printed nothing: STOP, never lock.
- After the lock, `beneficiaryLocked()` prints `true`, the log shows the beneficiary and `beneficiary()` is unchanged.
- Any difference before the lock: STOP, never lock.

| Sub-step | Tx or output | Who | When (UTC) |
|----------|--------------|-----|------------|
| 1 CheckLive | ____ | ____ | ____ |
| 2 test withdraw | ____ | ____ | ____ |
| 3 re-check RPC_A / RPC_B | ____ | ____ | ____ |
| 4 lock | ____ | ____ | ____ |

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____  Final beneficiary (only if it changed before the lock): ____

### Step 15 — (Optional) Smoke claim

**Goal:** prove the real claim path on mainnet before opening it to the public, with a holder controlled by WiBX making a small partial claim (claims add up to the leaf cap).

**Command:**

```sh
export HOLDER=<EIP-55 address of the WiBX holder, on the Ledger>
SHARD="packages/snapshot/out/$N/proofs/$(printf '%s' "$HOLDER" | cut -c3-4 | tr 'A-F' 'a-f').json"
CAP="$(jq -er --arg a "$HOLDER" '.[$a].cap' "$SHARD")"
PROOF="$(jq -ec --arg a "$HOLDER" '.[$a].proof' "$SHARD" | tr -d '"')"
AMT=<small amount in wei, lower than CAP>
ETH_RPC_URL="$RPC_A" cast send 0xbB97e381F1d1e94ffa2A5844F6875e6146981009 "approve(address,uint256)" "$MIG" "$AMT" --ledger --from "$HOLDER"
ETH_RPC_URL="$RPC_A" cast send "$MIG" "claim(uint256,uint256,bytes32[])" "$CAP" "$AMT" "$PROOF" --ledger --from "$HOLDER"
```

The `approve` is for the exact amount, never unlimited. If the holder is not on the default Ledger derivation path, add `--mnemonic-derivation-path` to both `cast send`.

**Exit check:**

- `ETH_RPC_URL="$RPC_A" cast call "$MIG" "claimed(address)(uint256)" "$HOLDER"` prints `AMT` (the first number on the line).
- `ETH_RPC_URL="$RPC_A" cast call "$WBX" "balanceOf(address)(uint256)" "$HOLDER"` also prints `AMT` (the first number on the line).
- Claim reverted: STOP and investigate before publication.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 16 — Clear signing on Ledger

**Goal:** prove on a physical Ledger that every WBX and Migrator call a holder makes, and every direct call on the vault, is shown in clear, and submit the descriptors to the public clear-signing registry. Detail in `packages/contracts/erc7730/README.md`, section "Go-live (human, in order)", items 3 to 7.

**Command:**

1. On a physical Ledger, load the four descriptors of the deploy commit with the ERC-7730 Tester (`app.devicesdk.ledger.com/clear-signing-tools`) and check, one by one: `claim`, the old token `approve` through the real dApp path, `transfer`, `approve`, `transferFrom`, the EIP-712 `Permit` and `multicall`, then `withdraw`, `setBeneficiary` and `lockBeneficiary` as direct calls on the vault. That is a check of the descriptor only: the vault Safe signers sign a Safe EIP-712 transaction, where the Ledger shows hashes and not the beneficiary, and their control is `SafeTxHash` (`docs/launch/SAFE-SIGNING.md`, "Vault catalog"), not this descriptor.
2. Build `testsv2` and copy the descriptors, with chainId 1 only, to the clone of `ethereum/clear-signing-erc7730-registry` at `$REG` (README item 5), then lint them with the registry's own tools. These two commands only exist inside the registry clone, so they run in a subshell there, not at the repo root:

   ```sh
   (cd "$REG" && uvx --from "$(cat .github/requirements.txt)" erc7730 lint --require-verified registry/wibx/calldata-*.json registry/wibx/eip712-*.json)
   (cd "$REG" && .github/scripts/validate-json-schemas.sh)
   ```

3. Open the PR on `ethereum/clear-signing-erc7730-registry` with the README "Registry PR text", every placeholder filled from `deployments/1.json`. This is a public, irreversible action on a third-party repo.

**Exit check:**

- On the Ledger screen, every call of item 1 shows the function and its fields in clear, with the amounts and addresses equal to what was sent. Any blind-signing prompt or a field that differs: STOP, do not open the PR.
- `erc7730 lint --require-verified` exits with code 0. It requires the Sourcify verification of Step 12; a failure there means Step 12 is not complete.
- `validate-json-schemas.sh` exits with code 0.
- The PR link is written in the sign-off.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 17 — dApp publication

**Goal:** publish the migration dApp only after the signers' live check (Step 13) and the vault gate (Step 14), with clickjacking protection, origin-restricted keys and a checked wallet modal. Claims are already open on chain; the dApp is the safe path to them, and publishing it late leaves room for phishing clones, so this Step follows Step 14 without delay.

**Command:**

```sh
VITE_REOWN_PROJECT_ID="$REOWN_PROJECT_ID" VITE_RPC_URL="$SITE_RPC_URL" pnpm --filter @wibx/web build:mainnet
```

Publish `apps/web/dist` only over HTTPS, with the HTTP header `Content-Security-Policy: frame-ancestors 'none'` configured on the host. A meta tag cannot set `frame-ancestors` (note in `apps/web/src/inputs.ts`), so the header belongs to the host. `VITE_RPC_URL` goes whole into the public bundle: use a provider key restricted to the site origin, never the archive RPC one. Recommended: also restrict the Reown projectId to the site origin in the Reown Cloud dashboard.

AppKit modal smoke test on the published site (the dApp UI is in Portuguese; its labels are quoted as they appear):

1. `Conectar carteira` opens the AppKit 2.0.0 modal with accent `#1D4ED8`, light theme and 2px radius, with no email, social, swap or onramp option, and the WalletConnect QR pairs with a phone.
2. The short address in the header opens the Account view, and disconnecting goes back to the first screen.
3. A Safe connected through WalletConnect reports `atomic`. The second screen shows the single step `Aprovar e migrar {amount} WBX`, and the third shows `Na fila do Safe` and `Assinaturas: {n} de {m}`.
4. The browser console shows only the known CSP violation: the inline telemetry script of the Base/Coinbase SDK, directive `script-src`, hash `sha256-NzvNrqk5jB9YZATwo5BF4JoRlJ02HsnFikbKXgEPdaQ=`, already blocked. Any other violation (another hash, `connect-src`, `frame-src`) fails the smoke test.

**Exit check:**

- The build exits with code 0. `build:mainnet` fails without `packages/contracts/deployments/1.json` or without an https `VITE_RPC_URL`. Without `VITE_REOWN_PROJECT_ID` it falls back to the project's default projectId, so pass `$REOWN_PROJECT_ID` explicitly as above.
- Step 13 has every signer's row with `CheckLive OK`.
- Step 14 is signed off with the lock executed (`beneficiaryLocked()` printed `true`).
- `curl -sI "$SITE_URL" | grep -i 'frame-ancestors'` shows the `content-security-policy:` line with `frame-ancestors 'none'`.
- A person opens the published site and confirms that the root check shows as OK and that the WBX, Migrator and old token addresses shown are equal to those in `packages/contracts/deployments/1.json`.
- The four items of the AppKit modal smoke test pass.
- Missing header, a different address or a failed smoke item: take the site down and STOP.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 18 — Announcement and MB claim

**Goal:** publish the launch announcement with the full official addresses and follow the Mercado Bitcoin claim (Cold 1, about 43.6% of the old token's supply at N).

**Command:**

```sh
jq -r '.wbx, .migrator, .reserveVault, .oldToken, .safe, .root, .snapshotBlock' packages/contracts/deployments/1.json
```

Fill the `{{…}}` placeholders of "Part B" of `docs/launch/ANNOUNCEMENT.md` with these values, whole (`{{VAULT}}` is one of them), in the text to publish, plus the site URL published in Step 17. Publish on the official WiBX channels. MB starts the Cold 1 claim as described in `docs/launch/MB-CHECKLIST.md`: first a small test claim, then the rest.

**Exit check:**

- Items 5, 6 and 7 of `docs/launch/MB-CHECKLIST.md` are signed off before the publication (credit and listing plan, joint announcement, contacts). Without them: STOP, do not publish.
- The published text contains the seven values above, whole and equal in both languages, and no `{{`.
- Before the MB claim, the four commands of item 9 of `docs/launch/MB-CHECKLIST.md` pass again: both `cast nonce 0x4261cDfEA93118677c04f880380d9b86b79C9b6a` (at N and now) print the same number, and `ETH_RPC_URL="$RPC_A" cast code 0x4261cDfEA93118677c04f880380d9b86b79C9b6a` prints `0x` with `--block "$N"` and without it. Code `0xef0100…` (EIP-7702 delegation): STOP.
- The MB test claim confirms: `ETH_RPC_URL="$RPC_A" cast call "$MIG" "claimed(address)(uint256)" 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00` prints (first number on the line) the test amount and, after the rest, the Cold 1 leaf cap.
- Real claims through a Safe{Wallet} and through an EIP-5792 wallet confirm in the dApp.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

## Recovering an interrupted deploy

This section is not a Step: it applies to every run of Step 11 that did not end with `deployed vault=…`. "STOP and escalate" in Step 11 means: bring the state below to the signers of Step 9. They decide to resume or to abandon by the two rules of this section and write the verdict in the launch record (section "Step format"). Until then, no tx leaves the deployer, no `RESUME=1` runs, and nothing in `packages/contracts/broadcast/Deploy.s.sol/1/` or in `deployments/drafts/` is edited, moved or deleted. `run-latest.json` and the draft exist only on the operator's machine until the deploy commit of Step 12 (`deployments/drafts/` is never committed), so the operator hands each signer, before the recovery read, a read-only copy of `packages/contracts/broadcast/Deploy.s.sol/1/` (the file) and of the draft in `deployments/drafts/`, kept outside the signer's clone; where the commands below name `packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json`, the signer reads the copy. That `run-latest.json` does not exist is judged only on the operator's machine, in front of the reviewer, and never on a signer's clone.

**Read the state first.** The reviewer reads along. Every command is a read. Each signer reads on their own providers, `$MY_RPC` and `$MY_RPC_B`, never the operator's `$MAINNET_RPC_URL`: every number and every line below is read on both, and a difference between the two providers is STOP and escalate (read both again first: a provider can lag one block). For the third `cast code` line, a value other than `0x` on either provider counts as code.

```sh
N0="$(jq -er .deployerNonce packages/contracts/script/config/1.json)"
I=0
for R in "$MY_RPC" "$MY_RPC_B"; do
  I=$((I + 1)); echo "provider $I"
  ETH_RPC_URL="$R" cast nonce "$DEPLOYER"
  ETH_RPC_URL="$R" cast nonce "$DEPLOYER" --block pending
  for K in 0 1 2; do
    ETH_RPC_URL="$R" cast code "$(cast compute-address "$DEPLOYER" --nonce "$((N0 + K))")"
  done
done
```

A signer without the copy runs only the state block above, then STOPS and escalates: it never concludes "no `run-latest.json`" from its own clone and never brakes or abandons on that basis alone. For the operator and for a signer with the copy: if `packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json` does not exist, there is no broadcast to resume, and `RESUME=1` cannot run. Read the three `cast code` lines of the block above first (they do not need `run-latest.json`): if the third address has code, the set is live and, with no `run-latest.json`, it cannot be resumed: go to the abandon rule below (STOP, escalate, pre-built brake of Step 10 first, as in the paragraph that starts "Abandoning costs"). If the third address has no code, follow the orphan draft item of Step 11 and stop reading here. Otherwise read the receipt of each recorded transaction, on both providers:

```sh
I=0
for R in "$MY_RPC" "$MY_RPC_B"; do
  I=$((I + 1)); echo "provider $I"
  for H in $(jq -r '.transactions[].hash' packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json); do
    ETH_RPC_URL="$R" cast receipt --async "$H" status || echo "$H no receipt"
  done
done
```

The three `cast code` lines of each provider are, in order, the ReserveVault at `deployerNonce`, the WBX at `deployerNonce + 1` and the Migrator at `deployerNonce + 2`. `0x` means that CREATE is not on chain. If the third line is not `0x`, the Migrator has code: the set is live and claims are open. That holds whatever else is wrong, and it decides the rule "Abandon when" below. `--async` makes `cast receipt` return at once for a hash that has no receipt: without it the command waits for that tx and the read hangs on the very case it is for. `no receipt` is the expected output for a hash that is still pending. A hash without a receipt is still waiting: never cancel or replace it (Step 11). The number to compare is the latest nonce minus `deployerNonce`: it is how many nonces the deployer has spent since Step 7.

**Resume when** all of these hold:

- `run-latest.json` exists. Without it `RESUME=1` does not run, as Step 11 says.
- The deployer spent no nonce from `deployerNonce` to `deployerNonce + 2` on anything but the recorded CREATEs: the latest nonce minus `deployerNonce` is equal to the number of recorded hashes that have a receipt.
- The draft in `deployments/drafts/` matches the broadcast. `deploy.sh` checks it before the Ledger is asked for anything.
- Every CREATE that has a receipt has status 1 and code at its predicted address, and every CREATE without a receipt has `0x` at its predicted address.
- The last `finalize:` line, if any, is `has pending transactions` or `the chain has no successful CREATE`, the only two that Step 11 sends to `RESUME=1`. No `finalize:` line at all (the run was interrupted before it) also counts. Any other `finalize:` line and any `draft:` line is STOP and escalate, never a resume, as Step 11 says: `RESUME=1` sends nothing and the refusal repeats, `finalize: … deployBlock is not "0"` included. The content refusals (`the on-chain root or admin differs`, `the on-chain vault state differs`, `draft: the oldToken in`) are in that group.

A Migrator with code does not stop a resume. The brake rule of "Abandon when" applies only to a set the signers decide to abandon: a set that is resumed is the official one, and its claims are open by design (Step 11).

Then run the command of Step 11 once more with `RESUME=1` in front, as Step 11 says, and nothing else.

**Abandon when** any of these holds:

- A CREATE was mined with status 0. The predicted address will never have that code.
- Another tx of the deployer spent a nonce from `deployerNonce` to `deployerNonce + 2`. The WBX trusts the Migrator at `deployerNonce + 2`, so the WBX would have no minter (Step 11).
- The code at one of the three predicted addresses is not the one expected: code where the CREATE has no receipt, or `0x` where the CREATE has status 1.
- The draft was lost and no identical copy exists. Without it `RESUME=1` always refuses. All three CREATEs may be live in this case: read the third `cast code` line first, and read the nonces for a CREATE that has no receipt (paragraph "No code yet is not no code for good" below). Restore only an identical copy: never edit a draft and never rebuild one by hand.

Abandoning costs gas, time and one more round of acceptance. It moves no holder funds only while the Migrator (`deployerNonce + 2`) has no code and cannot appear: then nothing was migrated and every holder keeps the old token. **If the Migrator has code, the set is live.** Claims are open on it, and any holder with a proof burns old WBX into a WBX that this section is about to call not official. STOP, escalate to the signers and execute the pre-built brake of Step 10 before any other decision (section "If something goes wrong", item "Emergency stop", through the private path of `docs/launch/SAFE-SIGNING.md`). Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"`, which prints `true`. The signers write the verdict in the launch record only after that. Never declare a set void while its Migrator can still be claimed from.

No code yet is not no code for good: a CREATE that is pending can be mined after the read, and the Migrator is the CREATE of the nonce `deployerNonce + 2`, which the doc forbids to cancel or replace (Step 11). The `0x` of the third `cast code` line is final only when the latest nonce, read on both of the signer's own providers before the code lines, is at or above `deployerNonce + 3`: that nonce is spent, so the Migrator CREATE can no longer land. Nothing else is conclusive: a latest nonce equal to the pending nonce, on one provider or on two, only says what the pools of those nodes hold, and a tx sent through a private relay or held by a builder is in none of them. Such a set is possibly live, and it is marked void only by the second alternative of "Mark the abandoned set void" (the pre-built brake executed). While the latest nonce is below `deployerNonce + 3`, wait: the Migrator can still appear with its claims open. If the signers have decided to abandon the set (an item of "Abandon when") and the WBX has code and the Migrator does not, they may execute the pre-built brake of Step 10 at once: it blocks the predicted Migrator address, which works before that address has code, and then they wait for the tx. On the resume path they do not brake: a set that is resumed is the official one, and braking it makes `CheckLive` revert with `LiveAccountBlocked` and stops the claims of that set, so they run the resume of Step 11.

**Claims already made on a live set.** Holders who already claimed from a live set hold the WBX of that set, and nothing the brake or the void mark does undoes it. The brake only stops the next claims, and each claim already burned old WBX. Before the verdict, the signers count the claims on two providers, with `$MIG` as exported in Step 10 (in a new shell, run the `cast compute-address` lines of Step 10 again) and the snapshot block as the first block read (every CREATE of the set comes after block `$N`, so this needs no `run-latest.json`):

```sh
export FROM_BLOCK="$N"
I=0
for R in "$MY_RPC" "$MY_RPC_B"; do
  I=$((I + 1)); echo "provider $I"
  L="$(ETH_RPC_URL="$R" cast logs --json --address "$MIG" --from-block "$FROM_BLOCK" --query-size 10000 "Migrated(address indexed account, uint256 amount, uint256 totalClaimed)")" || { echo "read failed"; continue; }
  printf '%s' "$L" | jq 'if type == "array" then length else "read failed" end'
done
```

Two numbers must print, one per provider. Both numbers must be equal. A line `read failed`, fewer than two numbers, any `cast logs` error or a provider that caps the log range: STOP, use another provider. An empty read is never `0`. Only two equal numbers count, and `0` on both is the only answer that allows `not applicable` in the row "Outcome for claims made on an abandoned live set" of the section "Owner decisions". If any `Migrated` event exists: STOP and take it to the owner (row "Outcome for claims made on an abandoned live set" of the section "Owner decisions") before "Before a new set". The docs decide nothing about those holders.

What to do next is the list below.

**Before a new set.** An abandoned set is never reused: the new set starts again at Step 7. Regenerate, in this order:

1. Archive, outside the repo and into the launch record, `packages/contracts/broadcast/Deploy.s.sol/1/`, the draft in `deployments/drafts/` and any `deployments/1.json` of the abandoned set. Move them, never delete them without a copy: `deploy.sh` refuses a new broadcast while the old one exists (`a mainnet broadcast already exists`).
2. Write the new `deployerNonce` in `packages/contracts/script/config/1.json` and redo Step 7: the three predicted addresses change.
3. Redo Step 10: the pre-built brake is bound to the Migrator address and to the nonce of the treasury Safe.
4. Redo Step 9: the deployer and the predicted addresses are part of what the signers approve.
5. The chain 1 entries of the descriptors in `packages/contracts/erc7730/` and the announcement of Step 18 take the new addresses only.
6. A change to any launch document after the launch tag needs a new tag and a new acceptance: the tag check of Steps 9, 10 and 13 STOPs on it.

**Mark the abandoned set void.** Only when the Migrator of that set has no code and cannot appear (the rule above: the latest nonce at or above `deployerNonce + 3`), or the pre-built brake was executed and `isBlocked` of the Migrator prints `true`. Write its three addresses in the launch record and in the announcement of Step 18 as not official. Nobody sends funds to them or signs anything for them. Any balance that the constructor of an abandoned set created is not the token: the official WBX is only the one in the published `deployments/1.json`. The void mark covers the three contracts, not the WBX a holder received by claiming on that set. Nothing undoes it, and its outcome is a row of the section "Owner decisions".

**Refusal messages.** The scripts print these. Each row says what the line means and what to do.

| Message | What it means | What to do |
|---------|---------------|------------|
| `RESUME=1 needs a previous mainnet broadcast` | `RESUME=1` was set and `run-latest.json` does not exist. Nothing is recorded to resume. | Nothing was signed. Follow the orphan draft item of Step 11. Never create `run-latest.json` by hand. |
| `RESUME=1 refused: cannot name the draft of the broadcast in` | The first CREATE nonce cannot be read from `run-latest.json`, so the draft cannot be named. | The refusal comes before the Ledger: nothing was signed. Do not edit `run-latest.json`. Read the state above. |
| `does not match the recorded broadcast` | The draft in `deployments/drafts/` is not the one of the broadcast. It is printed after a `draft: …` line that says why. | Nothing was signed. Never edit or rebuild a draft: restore only an identical copy, or the rule "Abandon when" decides. |
| `does not hold exactly 3 CREATE transactions` | `run-latest.json` does not record the three CREATEs of this deploy. | As the row above. Compare the latest nonce with the CREATE nonces of `run-latest.json`: if a CREATE is on chain, STOP, escalate and send no other tx from the deployer. |
| `is not ReserveVault, WBX, Migrator` | The CREATEs of `run-latest.json` are not in the order of `packages/contracts/script/Deploy.s.sol`. | As the row above. |
| `was not sent by the deployer of` | A CREATE of `run-latest.json` was sent by another address than the deployer of the draft. | As the row above. |
| `are not consecutive` | The CREATE nonces of `run-latest.json` are not `deployerNonce`, `+ 1`, `+ 2`. | As the row above. The rule "Abandon when" applies if another tx took one of these nonces. |
| `a mainnet broadcast already exists` | `deploy.sh` was run without `RESUME=1` and `run-latest.json` exists. | Do not broadcast again. Read the state above: resume only by the rule "Resume when". |
| `already exists; never broadcast twice` | `deployments/1.json` exists: the deploy is finalized. | Do not broadcast. Run `VERIFY_ONLY=1` (Step 12). |
| `already exists; it is never overwritten` | `finalize` found `deployments/1.json` already written. | The same: run `VERIFY_ONLY=1` (Step 12). |
| `draft: the oldToken in` | `finalize` refuses the `oldToken` of the draft (missing, malformed, or not the Migrator's `OLD()`). The receipts came first, so all three CREATEs are confirmed on chain. | STOP and escalate. Never run `RESUME=1` (it sends nothing and the refusal repeats). Never delete the draft: it is the only record that binds the broadcast to its three CREATEs. |
| `unfinalized mainnet broadcast` | `rehearse` found `run-latest.json` without `deployments/1.json` and refuses to run (Step 8). | Treat it as a real broadcast: STOP and escalate (finalize with RESUME=1 only as RUNBOOK Step 11 says). Never delete the draft or broadcast/Deploy.s.sol/1/ |

**Refusals about the artifact.** The deploy and `CheckLive` read the exclusion list and the blocked accounts only from the `.excluded` of the pinned `meta.json`. `packages/snapshot/excluded.json` is an input of the snapshot generator (Steps 4 and 5), never of the deploy. The first three refusals come from the preflight of `packages/contracts/script/Deploy.s.sol` (Step 7, and again inside `deploy.sh` before the Ledger): nothing was signed. The last two come from `CheckLive` (Step 13), after the deploy.

| Error | What it means | What to do |
|-------|---------------|------------|
| `ManifestHashMismatch` | The hash of the `meta.json` on disk is not the `manifestHash` pinned in `packages/contracts/script/config/1.json`. | STOP and escalate. Never edit `meta.json` or the pin to make it pass: the signers compare the `manifest=` of Steps 5 and 6 with both. |
| `SnapshotBlockInvalid` | The provider did not answer block N as a block (for example `null` for a block it does not serve). | Nothing was signed. Switch to a provider that serves block N and run again. |
| `SnapshotBlockHashMismatch` | The provider answers block N with another hash than the `blockHash` of `meta.json`. | STOP and escalate. Do not edit `meta.json`: either the provider follows another chain or the artifact is not the reviewed one. |
| `UnexpectedBlockedAccount` | A WBX account that is not in the `.excluded` of `meta.json` is blocked. | STOP and escalate: someone blocked an account outside the approved list. Do not sign the go-live. |
| `IncompleteBlockedLogs` | The provider's logs lack a `Blocked` event of an excluded account (pruned receipts or a log index behind the state). | STOP and escalate. Never treat it as a false alarm: the signers may run `CheckLive` again on another provider. |

## If something goes wrong

This section is not a Step: it applies at any time after Step 11.

- **Emergency stop:** execute the pre-built brake of Step 10 (`blockAccount(migrator)`): repeat the dry run (step 4 of the private path of `docs/launch/SAFE-SIGNING.md`), then send and follow it through steps 5 and 6 of that path, with `TO="$WBX"`, `OP=0` and the `DATA`, `SIGS` and nonce kept in Step 10. If the treasury Safe nonce changed, rebuild it at the current nonce with the same recipe (`X="$MIG"`, calldata: `cast calldata "blockAccount(address)" "$MIG"`). With the Migrator blocked, every claim reverts atomically: the `_update` of `packages/contracts/src/WBX.sol` refuses the mint because the Migrator is the `_msgSender()`, and the burn on the old token is undone with it. Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"`, which prints `true`.
- **Resume:** `unblockAccount(migrator)`, through the same private path. Only after the wait that the owner signed in the row "Wait before unblockAccount(migrator) or unblockAccount(vault) after a brake" of the section "Owner decisions" (Step 9 signs it before the deploy). Then `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"` prints `false`. Nothing else changes: the Migrator is the immutable minter of the WBX, so there is no role to check.
- **`CheckLive` only holds during the go-live (Step 13 and the start of Step 14).** It requires the exact treasury balance in the Safe, which any `transfer` from the catalog changes, reads every log since `deployBlock`, a range that only grows, and requires an intact vault: after the test withdraw, a destination change, the lock or an owner change step it reverts on purpose (`VaultBalanceMismatch`, `VaultWrongBeneficiary`, `VaultBeneficiaryLocked`, `VaultWrongOwner`/`VaultPendingOwner`). While the brake is applied it reverts with `LiveAccountBlocked`. After that, the checks are the direct calls above (`isBlocked`) and, on the vault, direct reads, each with `ETH_RPC_URL="$MY_RPC"`: `owner()(address)`, `pendingOwner()(address)`, `beneficiary()(address)` and `beneficiaryLocked()(bool)` on `"$VAULT"`, and `balanceOf(address)(uint256)` of `"$VAULT"` on the WBX. Never `CheckLive`: a failure of it in that phase says nothing, and learning to ignore it is the risk.
- **Vault emergency brake:** `blockAccount(vault)` sent by the treasury Safe (`$SAFE`, holder of `BLOCKLISTER_ROLE`) through the private path of `docs/launch/SAFE-SIGNING.md` with `X="$VAULT"` (calldata: `cast calldata "blockAccount(address)" "$VAULT"`). With the vault blocked, every `withdraw` reverts (`AccountBlocked`). Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$VAULT"`, which prints `true`. To resume, `unblockAccount(vault)` through the same path, only after the same wait (the row named in the item "Resume"); then the same command prints `false`.
- **Never `destroyBlackFunds(vault)`:** the token refuses it on chain (`CannotDestroyReserve`, section "Reserve vault" of `docs/launch/GOVERNANCE.md`). Never build or sign it anyway: the `SafeTxHash` tool refuses it (`CallForbidden`). It would burn the 1.2B of the vault and reopen that room under the 13.2B cap.
- Never propose these txs in the Safe{Wallet} UI: the Safe Transaction Service queue is visible before execution and allows front-running.
- Compromised dApp or phishing clone: take the site down, warn on the official channels with the full addresses and only republish from a Step 17 build.

## Owner decisions

These are decisions the code cannot make. The owner signs each row in the launch record (section "Step format"), outside the repo. This file stays blank: it never records a decision as taken.

Only the two rows that say so can be signed `not applicable`; every other row needs a decision, and a blank row stops Step 9.

| Decision | What the docs state until it is signed | Used in |
|----------|----------------------------------------|---------|
| Wait before unblockAccount of a holder | no length is set; the procedure of `docs/launch/GOVERNANCE.md`, section "Unblocking an address" | every `unblockAccount` of a blocked holder |
| Wait before unblockAccount(migrator) or unblockAccount(vault) after a brake | not decided; the owner states whether it is exempt from the wait of the row above, or its length | the items "Resume" and "Vault emergency brake" of the section "If something goes wrong" |
| PoolManager reimbursement terms and window | the reimbursement is decided (`docs/launch/GOVERNANCE.md`, section "PoolManager reimbursement"); claim format, accepted proof, window and when the treasury pays are not set | the announcement of Step 18 |
| PoolManager reimbursement amounts | not set; measured at N and signed by the owner when they are assessed, after Step 14, with no deploy gate | the payment, never before Step 14 is closed |
| Treatment of a contract added to `unredeemable.json` at the final N | no automatic compensation is promised; one row per contract, written in the launch-record copy at Step 4. If Step 4 added no contract, the row reads `not applicable: no contract added` and the owner signs it. | Steps 4 and 9 |
| Outcome for claims made on an abandoned live set | not decided; no outcome is stated. Signable as `not applicable: <what did not happen>` only when no live set was abandoned, or the `Migrated` count of every abandoned set is `0` on two providers (Step 9) | Step 9 of the new set and the announcement of Step 18 |
| Removed allocations of the Uniswap V2 pair and the vesting contract | no automatic compensation is promised | `docs/launch/GOVERNANCE.md`, section "PoolManager reimbursement" |
| Compensation for contracts in the tree that cannot claim | no automatic compensation is promised | `docs/launch/GOVERNANCE.md`, section "PoolManager reimbursement" |

## Pending human items

Real-world human items this runbook closes. None is done by automation.

| Item | Where it closes |
|------|-----------------|
| Signer review of root, treeTotal and exclusion list, with the independent root rebuild | Step 9 |
| Pre-built emergency brake signed and kept outside the Safe Transaction Service | Step 10 |
| Real Ledger-signed deploy and verification on Etherscan V2 and Sourcify | Steps 11 and 12 |
| `etherscan_verified` of the deploy exercised with a real `ETHERSCAN_API_KEY` (not run yet) | Step 12 |
| Each signer's live check, deployer check and brake dry run | Step 13 |
| Vault test withdraw, beneficiary re-checked on 2 providers and `lockBeneficiary` in a separate tx | Step 14 |
| Owner approval of the Step 14 text for a new beneficiary (`$NEW_BENEFICIARY`) and the proof of control | Step 14 |
| Physical Ledger clear-signing check and the registry PR | Step 16 |
| Visual review of the published screens and the AppKit modal smoke test with a real projectId | Step 17 |
| Real claims through Safe{Wallet} and an EIP-5792 wallet | Step 18 |
| Vault Safe creation (Safe 1.4.1, 3 owners, threshold 2) and acceptance by the vault signers | Step 1, through `docs/launch/GOVERNANCE.md` |
| MB written confirmations (incident wallets, Cold 1, freeze, claim) | Steps 1, 2, 4 and 18, through `docs/launch/MB-CHECKLIST.md` |
| Challenge signed by the BCH handler key `0x4261cDfEA93118677c04f880380d9b86b79C9b6a` and written commitment not to use it after N | Step 4, through `docs/launch/MB-CHECKLIST.md` |
| Publication of the dApp and the announcement | Steps 17 and 18 |
| Owner decisions signed (section "Owner decisions"): every row with a decision, except the amounts row, signed after Step 14; a signed `not applicable: …` only on the two rows that allow it | Step 9, and after Step 14 for the amounts row |
| `manifestHash` of `packages/contracts/script/config/1.json` pinned at the final N (the current pin is the candidate block) | Step 7 |
| The go-live provider serves block N to the preflight (the `blockHash` of `meta.json` read at N) | Step 7 |
| Fallback handler slot of the real Safes, created in the Safe{Wallet} UI, read and signed (zero or the canonical handler) | Step 1 |
| Hex review of the pinned handler codehash and of the origin of `packages/contracts/test/fixtures/safe-fallback-handler-1.4.1.hex` | Step 1 |
| Real `packages/contracts/script/config/1.json` with the owners of the real Safes | Step 7 |
