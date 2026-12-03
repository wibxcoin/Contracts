# Launch runbook — WiBX 2.0

This document is the WiBX 2.0 go-live, written as a sequence of checks that are never skipped. Every Step has a goal, the exact repo command, an exit check (a command and its expected result) and a sign-off line. A Step only starts when the previous one is signed off. If a check fails, the rule is **STOP**: do not move on to the next Step, write down what happened in the sign-off and escalate. Some Steps name a specific recovery; outside of those, do not improvise.

CI (`packages/snapshot/src/docs.test.ts`) guarantees that every Step has the four fields and that the numbering runs from Step 1 to Step 18 with no gap; that every address is EIP-55; that the hacker, sink, old token and BCH handler addresses and the Safe proxy codehash, read from the code constants, appear here, together with the vault beneficiary; that Step 14 orders the vault gate (`CheckLive`, the test withdraw, the beneficiary read on two providers and only then the lock, in its own tx) and that no Step that runs the deploy touches the lock; that the signer review of the root (Step 9) and the pre-built brake (Step 10) come before the deploy (Step 11); that the maximum supply appears as 13.2B; that every cited path exists in the repo; that no link points to a host outside the allowlist; that the text is English; that no retired term comes back; and that every Step reference is valid.

## Before you start

- Run from a commit with the launch tag and a clean tree. The tag marks the code. Steps 4, 5, 7 and 12 add data commits only (`packages/snapshot/excluded.json`, `packages/snapshot/out/$N/`, `packages/contracts/script/config/1.json`, the deploy artifacts and the chainId 1 entries of the three `packages/contracts/erc7730/*.json` descriptors). No launch document is edited after the tag.
- Never share the terminal or its log (screen, recording, CI, chat). `forge` errors can print the resolved RPC URL (warning in `packages/contracts/script/deploy.sh`).
- One person executes (the operator) and a second person reads along and checks every output (the reviewer). Both sign every Step.
- Commands run at the repo root. The ones that need `packages/contracts` run in a subshell: `(cd packages/contracts && …)`, and the registry lint of Step 16 runs the same way inside the registry clone: `(cd "$REG" && …)`.
- No secret goes into this document or into the shell history, and only Steps 1, 4 and 8 put one on a process command line (the `ci` of Steps 1 and 4 runs the rehearsal and the e2e, and Step 8 is the rehearsal). RPC URLs and API keys live only in environment variables read with `read -rs`. The exception: the rehearsal `anvil` only accepts the archive RPC URL as `--fork-url`, so it is visible in `ps` to other users of the machine (warning in `packages/contracts/script/rehearse.sh`). Run Steps 1, 4 and 8 on a machine where you are the only account. Every signature is made on the Ledger. A private key is never passed in a flag, a file or a variable.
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
| `DEPLOYER` | Deployer address on the Ledger | Operator: `export DEPLOYER="$(cast wallet address --ledger)"`, with the Ledger connected and the Ethereum app open. For another derivation path, add `--mnemonic-derivation-path "$DEPLOYER_HD_PATH"` and export `DEPLOYER_HD_PATH` (read by `deploy.sh`). Signers: `export DEPLOYER=<the deployer address recorded in Step 9>` |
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
ETH_RPC_URL="$RPC_A" cast codehash "$VSAFE"
ETH_RPC_URL="$RPC_A" cast call "$VSAFE" "getOwners()(address[])"
ETH_RPC_URL="$RPC_A" cast call "$VSAFE" "getThreshold()(uint256)"
owners() { ETH_RPC_URL="$RPC_A" cast call "$1" "getOwners()(address[])" | tr -d '[] ' | tr ',' '\n' | tr 'A-F' 'a-f' | LC_ALL=C sort; }
echo "owners read: SAFE=$(owners "$SAFE" | wc -l) VSAFE=$(owners "$VSAFE" | wc -l)"
comm -12 <(owners "$SAFE") <(owners "$VSAFE")
```

**Exit check:**

- `git status --porcelain` prints nothing, and the next line prints `TAG_OK`: the launch tag recorded by the signers points at the recorded commit, and HEAD is that commit (write the tag in the sign-off).
- The first line of `forge --version` is `forge Version: 1.9.0`.
- `NX_SKIP_NX_CACHE=true pnpm run ci` exits with code 0 (`echo $?` prints `0`). `ci` includes the fork test and the rehearsal, which read `MAINNET_RPC_URL`. After it, `git status --porcelain` is still empty. During `ci` the `RPC_A` URL shows up in `ps` (the `--fork-url` argument of the rehearsal and e2e `anvil`): run it only on a machine where you are the only account.
- `cast codehash "$SAFE"` prints `0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c`. Modules, guard and singleton are checked in Step 7 by the preflight of `packages/contracts/script/Deploy.s.sol`.
- `getOwners()` lists exactly the owners accepted in `docs/launch/GOVERNANCE.md`, no more and no fewer (the order may vary). `getThreshold()` prints a number ≥ 2, equal to the agreed one.
- `cast codehash "$VSAFE"` prints the same proxy codehash. The `getOwners()` of `$VSAFE` lists exactly the 3 owners of the vault table in `docs/launch/GOVERNANCE.md`, and `getThreshold()` prints `2`. `$VSAFE` is different from `$SAFE`.
- The `owners read:` line prints, for `SAFE` and `VSAFE`, the same number of owners the `getOwners()` calls above listed (the vault one is 3). `0` is an RPC failure (provider, `$RPC_A` or wrong address), not the absence of a shared owner: STOP, fix it and redo the whole Step. Only with both numbers right does the next line count.
- `comm -12` prints nothing (recommended), or every address it prints (an owner of both Safes) is recorded on the line "Owners shared between `$SAFE` and `$VSAFE` (who, why): ____". The Step 7 preflight only refuses an identical owner set (`VaultSafeSameOwners`); an owner shared by two threshold-2 Safes signs on both, so the decision is written down here.
- The human preconditions are signed: items 1 to 4 of `docs/launch/MB-CHECKLIST.md`; the `blockAccount` practice vector of the "Verifiable example" section of `docs/launch/SAFE-SIGNING.md`, reproduced by every signer on their own Ledger; and the acceptance of `docs/launch/GOVERNANCE.md` by all signers, including the vault table signed by the vault Safe signers.
- Any item different: STOP.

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

**Exit check:**

- Both commands exit with code 0, and the `block=` of the summaries is `N`.
- `jq -r '.[].address' packages/snapshot/excluded.json` still lists `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` (hacker) and `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` (sink).
- `pnpm --filter @wibx/snapshot test` exits with code 0 (it validates the list format and this runbook). A new address always fails it, and then `ci` too, until the fix-forward of the last check of this Step: `packages/snapshot/src/exclusions.test.ts` pins the list to exactly the hacker and the sink, and `packages/snapshot/src/fixture.test.ts` needs every excluded address in the fixture. That failure is expected and pauses the launch: follow the last check of this Step.
- Items 8 and 9 of `docs/launch/MB-CHECKLIST.md` are signed off (the BCH handler key challenge and the written commitment not to use it after N). Without both: STOP.
- `NX_SKIP_NX_CACHE=true pnpm run ci` exits with code 0. During `ci` the `RPC_A` URL shows up in `ps` (the `--fork-url` argument of the rehearsal and e2e `anvil`): run it only on a machine where you are the only account.
- A new address in the list (or any other test or `ci` failure after the list changes) pauses the launch until a complete new acceptance. CI stays pinned to candidate 26438039. Fix forward in a separate commit (the tests and the fixture) and never edit `packages/snapshot/out/26438039/`. That commit changes code after the launch tag, so Steps 9, 10 and 13 STOP on it. To resume: the signers review the diff from the old launch tag to the fix-forward commit and agree on a new launch tag on a commit that contains the fix-forward and the data commits of this Step; every signer redoes the section "Signer acceptance" of `docs/launch/SAFE-SIGNING.md` in the launch record (new lines with the new tag and its full commit hash, read on their own clone; the old values are struck, not erased); then Step 1 is redone at that tag, and this Step is redone from its exit check. The launch artifact is `packages/snapshot/out/$N/`, generated in Step 5.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 5 — Final snapshot on provider A

**Goal:** generate the launch artifact at N (Merkle tree, proofs, `meta.json` and the reconciliation report) from provider A, and commit it.

**Command:**

```sh
ARCHIVE_RPC_URL="$RPC_A" node packages/snapshot/src/bin.ts snapshot --block "$N"
```

It takes about 14 minutes and ends with `wrote … files to …/out/$N` and the summary `block=$N leaves=… treeTotal=… treasury=… root=0x… eoa=… eoa-7702=… contract=…`. Review `packages/snapshot/out/$N/report.md` (the treasury reconciliation and the balances of the hacker, the sink and the unclaimable accounts). Then commit `packages/snapshot/out/$N/`.

**Exit check:**

- `jq -r '.block, .blockHash, .root, .treeTotal, .treasury' packages/snapshot/out/$N/meta.json` prints `N` on the first line and, on the second, the same hash written down in Step 3.
- The reviewer confirms in `report.md` that the treasury reconciles (the script itself refuses to generate an inconsistent report).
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

- Exit code 0 and the line `OK block=$N leaves=… treeTotal=… treasury=… root=0x…`.
- The root on that line is equal to `jq -r .root packages/snapshot/out/$N/meta.json`.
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

Fund the deployer with ETH for gas first, from another wallet (that does not change its nonce). Edit `packages/contracts/script/config/1.json` with exactly these seven keys:

```json
{
  "beneficiary": "0xC1AB0c708aA638aD492D99383217C033f0eeaB95",
  "deployerNonce": <number printed by cast nonce>,
  "owners": ["<owner 1 in EIP-55>", "<owner 2 in EIP-55>", "<…>"],
  "safe": "<the same $SAFE as Step 1>",
  "snapshotBlock": "<N, as a string>",
  "threshold": <the threshold from Step 1>,
  "vaultSafe": "<the same $VSAFE as Step 1>"
}
```

The `beneficiary` is already pinned in the file (it is the one from the "Reference addresses" table) and never changes. The owners come from the acceptance table of `docs/launch/GOVERNANCE.md`, not from reading the Safe: the simulation compares the two. The vault Safe owners are not in the file: the simulation reads 3 owners and threshold 2 from the chain. Commit the file. Then run the simulation:

```sh
(cd packages/contracts && forge script script/Deploy.s.sol --rpc-url mainnet --sender "$DEPLOYER")
```

**Exit check:**

- The simulation exits with code 0, without `--broadcast` and without the Ledger. The `== Return ==` section shows the predicted addresses of `wbx`, `migrator` and the vault. They match `cast compute-address "$DEPLOYER" --nonce <deployerNonce>` (vault), `--nonce <deployerNonce + 1>` (WBX) and `--nonce <deployerNonce + 2>` (Migrator). The Migrator at `deployerNonce + 2` is the one address the WBX trusts to mint, fixed in its constructor.
- `(cd packages/contracts && test ! -e broadcast/Deploy.s.sol/1/run-latest.json)` passes. A simulation only writes to `dry-run/`, so the "never broadcast twice" guard of `deploy.sh` stays free.
- Clean up the simulation leftovers, so that the real broadcast is the only audit trail: `(cd packages/contracts && jq -e '.deployBlock == "0"' deployments/1.json && rm deployments/1.json && rm -rf broadcast/Deploy.s.sol/1/dry-run)`. Then `git status --porcelain packages/contracts` is empty.
- A preflight revert names the field to fix, for example `DeployerNonceMismatch` (nonce), `DeployerNoncePending` (the deployer has a pending tx in the mempool: wait for it or let it drop before continuing), `DeployerIs7702Delegated` (the deployer has an EIP-7702 delegation: use another Ledger address), `OwnerNotExpected` or `OwnerCountMismatch` (owners; on the vault Safe, a number of owners other than 3), `ThresholdMismatch` (including a vault threshold other than 2), `SafeNotCanonicalProxy`, `SafeHasModules` or `SafeHasGuard` (Safe), `SnapshotBlockMismatch` (N), `VaultSafeIsTreasurySafe` (`vaultSafe` equal to `safe`), `VaultSafeSameOwners` (the vault with the same owners as the treasury), `BeneficiaryNotPinned` (`beneficiary` other than the pinned one) and `BeneficiaryExcluded`. Fix the file, make a new commit and run the simulation again. No tx may leave the deployer between this Step and Step 11: if one does, Step 11 refuses with `DeployerNonceMismatch`, and this Step and Step 10 must be redone.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 8 — (Recommended) Fork rehearsal with the final artifact

**Goal:** rehearse the whole go-live on a local mainnet fork with the final artifact of N: the real Safe 1.4.1, `Deploy.s.sol` unchanged, finalization from the receipts, `CheckLive`, the vault Safe making a withdraw, a destination change, the lock, the refusal after the lock and the two-step owner change (`packages/contracts/script/VaultRehearsal.s.sol`), and a real claim by MB Cold 1.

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
jq -r '.[].address' packages/snapshot/excluded.json
jq -r .deployerNonce packages/contracts/script/config/1.json
```

The operator shows, on their own screen, the root and the treeTotal printed by Steps 5 and 6 and the deployer address (`$DEPLOYER`, the Ledger that signs Step 11). Each signer compares them with the output above, reads `packages/snapshot/out/$N/report.md` and compares the exclusion list with the list MB confirmed in item 1 of `docs/launch/MB-CHECKLIST.md`.

**Independent rebuild of the root (mandatory for at least one signer who is not the operator).** Steps 5 and 6 are the operator's, and `meta.json` comes from the operator's repo: comparing against that repo does not prove that the tree is the chain's. At least one signer who is not the operator rebuilds the tree from the chain with their own archive RPC and checks the root. `verify` uses the code and the `packages/snapshot/excluded.json` of the clone, so the signer also checks that the list is exactly the one MB confirmed:

```sh
ARCHIVE_RPC_URL="$MY_RPC" node packages/snapshot/src/bin.ts verify --block "$N"
```

The other signers may run the same command (recommended). If the signer's `MY_RPC` is not archive, they use another archive RPC of their own, never the operator's `RPC_A` or `RPC_B`.

**Exit check:**

- `TAG_OK` is printed, and `git diff --name-only "$LAUNCH_TAG" HEAD` lists only the data paths of the principle "Check that only data came in after the launch tag" of `docs/launch/SAFE-SIGNING.md`. Otherwise the code that `verify` runs is not the accepted code: STOP before running it.
- `jq -r .root` and `.treeTotal` of `meta.json` are equal, all digits, to what the operator showed. The `block` is `N`.
- The exclusion list is exactly the one in item 1 of `docs/launch/MB-CHECKLIST.md` (same addresses, no more and no fewer), and it still lists `0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478` (hacker) and `0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744` (sink).
- `verify --block` exits with code 0 and the line `OK block=$N … root=0x…`, with the same root as `meta.json`. Any `… differs from the chain at block $N` or `… does not match meta.json root …`: STOP.
- Each signer records the deployer address in the table. It is the anchor of the deployer check of Step 13.
- Any difference: STOP. Nothing has been deployed yet, so the fix is to go back to the Step that produced the wrong value.

| Signer (address) | Commit | Root equal | Root rebuilt (verify) | treeTotal equal | Exclusion list = MB item 1 | `report.md` read | Deployer address | When (UTC) |
|------------------|--------|------------|-----------------------|-----------------|----------------------------|------------------|------------------|------------|
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ | ____ |

The "Root rebuilt (verify)" column holds `OK` from at least one signer who is not the operator. Without it, Step 10 does not start.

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

Before asking for the signature, `deploy.sh` prints the commit, the deployer, `script/config/1.json`, `block/root/treeTotal/treasury` from the `meta.json` of N and the list of initially blocked accounts. The reviewer checks each value against Steps 5 to 7 and the deployer against Step 9. `deploy.sh` also prints `safe … on-chain threshold …, owners …` and `vaultSafe … on-chain threshold …, owners …`, read from the chain: the reviewer compares both lines with the two tables of `docs/launch/GOVERNANCE.md` (the vault owner set is not pinned in the code, so this reading is the check). Only then does the operator type `DEPLOY` and confirm each tx on the Ledger (the Ledger shows only an opaque CREATE payload, so the check is on the terminal screen). Never share the terminal or its log.

**Never cancel or replace a deploy tx.** The `MIGRATOR` of the WBX is the CREATE at `deployerNonce + 2`. Any other deployer tx that consumes that nonce (a cancellation, a speed-up with another payload, a 0 ETH tx to itself) leaves the WBX orphaned forever: nobody can mint, and there is no remedy. A stuck tx: wait. A partial broadcast: only the same command with `RESUME=1` in front (`forge --resume`, same signer and flags).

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
  - `deployment finalized, verification incomplete: run VERIFY_ONLY=1` or `deployment finalized, forge reported an error …`: the deploy is done; go to Step 12;
  - never run the command again without one of these flags. `deploy.sh` refuses (`never broadcast twice`) and, even if it did not, a second deploy would create another token.
- Any other failure while `ETH_RPC_URL="$MAINNET_RPC_URL" cast nonce "$DEPLOYER"` and the same command with `--block pending` both still print `deployerNonce`: STOP, nothing went on chain. Fix the cause and start again from the Step the error points to. A nonce above `deployerNonce`: it is a partial broadcast, follow the `RESUME=1` recovery above.

**Sign-off:** Who: ____  When (UTC): ____  Commit/Tx: ____

### Step 12 — Explorer verification and deploy commit

**Goal:** confirm, independently, the verified source code of the ReserveVault, the WBX and the Migrator on Etherscan (API V2) and on Sourcify, add the chainId 1 entry to the three ERC-7730 descriptors and commit the deploy audit trail. That single commit is "the deploy commit" that Step 13 onwards and `docs/launch/SAFE-SIGNING.md` use.

**Command:**

```sh
VERIFY_ONLY=1 DEPLOYER="$DEPLOYER" ETHERSCAN_API_KEY="$ETHERSCAN_API_KEY" MAINNET_RPC_URL="$MAINNET_RPC_URL" pnpm --filter @wibx/contracts deploy:mainnet
```

Then add the chainId 1 entry to each descriptor in `packages/contracts/erc7730/` (the WBX in `calldata-WBX.json` and in the EIP-712 `Permit` of `eip712-permit-WBX.json`, the Migrator in `calldata-Migrator.json`), check them and commit everything together:

```sh
T="$(mktemp)"
jq --arg a "$WBX" '.context.contract.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/calldata-WBX.json > "$T" && mv "$T" packages/contracts/erc7730/calldata-WBX.json
jq --arg a "$MIG" '.context.contract.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/calldata-Migrator.json > "$T" && mv "$T" packages/contracts/erc7730/calldata-Migrator.json
jq --arg a "$WBX" '.context.eip712.deployments += [{"chainId": 1, "address": $a}]' packages/contracts/erc7730/eip712-permit-WBX.json > "$T" && mv "$T" packages/contracts/erc7730/eip712-permit-WBX.json
(cd packages/contracts && forge test --match-contract ERC7730Test)
pnpm --filter @wibx/contracts run erc7730
git add packages/contracts/deployments/1.json packages/contracts/broadcast/Deploy.s.sol/1/ packages/contracts/erc7730/calldata-WBX.json packages/contracts/erc7730/calldata-Migrator.json packages/contracts/erc7730/eip712-permit-WBX.json
git commit -m "deploy: mainnet ReserveVault, WBX and Migrator"
```

`jq` reformats `calldata-WBX.json` and `eip712-permit-WBX.json`: a layout diff in those two files is expected. The only content change in the three files is the new chainId 1 entry.

**Exit check:**

- The verification output ends with `verified wbx=… migrator=… vault=… on Etherscan and Sourcify`.
- `jq -r .deployBlock packages/contracts/deployments/1.json` prints a number greater than zero, the block of the WBX receipt.
- Keyless check, by anyone: `curl -fsS "https://sourcify.dev/server/v2/contract/1/$WBX" | jq -r .match` prints `exact_match` or `match`, and the same holds for `$MIG` and `$VAULT`. On the page `https://etherscan.io/address/<WBX>#code` (and on the Migrator and vault pages) the code shows as verified.
- `forge test --match-contract ERC7730Test` and `pnpm --filter @wibx/contracts run erc7730` exit with code 0. With `deployments/1.json` present, `ERC7730Test` fails until every descriptor has its chainId 1 entry, which is why the entries go into this same commit.
- `packages/contracts/deployments/1.json`, `packages/contracts/broadcast/Deploy.s.sol/1/` and the three descriptors are in the deploy commit (`.gitignore` only ignores `broadcast/*/31337/`), and `git status --porcelain packages/contracts` is empty. Write the deploy commit hash in the sign-off.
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
- `MERKLE_ROOT()` prints exactly the root reviewed in Step 9, equal to the root of `meta.json` (all 32 bytes).
- `jq -r .deployer` prints the deployer address recorded in Step 9. The receipt loop prints three lines `<deployer> null <vault|wbx|migrator> 0x1`, in the order of the third `jq` (vault, WBX, Migrator). The receipts print addresses in lowercase, so compare without case. A null `to` proves a direct CREATE, with no factory. Any other `from`, a non-null `to`, a status other than `0x1` or a number of lines other than three: STOP.
- `jq -r .migrator packages/contracts/deployments/1.json` is equal to the `$MIG` of Step 10.
- The brake dry run prints `true`. A revert or `false`: STOP and rebuild Step 10 at the current treasury Safe nonce.
- `CheckLive` requires the Safe to hold exactly `MIGRATION_SUPPLY − treeTotal`: its supply equation accepts claims, but not a treasury movement. The treasury Safe executes no tx (Step 10 rule). Run it right after the deploy, while the log range since `deployBlock` is small.
- `CheckLive` also proves the vault Safe and the vault: owner = `vaultSafe`, no `pendingOwner`, destination not locked and equal to the pinned one, `TOKEN` = WBX, vault and beneficiary not blocked and balance ≥ 1.2B. No vault tx may happen before Step 14: the first withdraw, a destination change, the lock or an owner change step make `CheckLive` revert on purpose.
- Any revert or a different root: STOP and go to "If something goes wrong".

| Signer (address) | Commit | `CheckLive OK` | `MERKLE_ROOT()` = Step 9 root | Deployer = Step 9 | Brake dry run `true` | When (UTC) |
|------------------|--------|----------------|-------------------------------|-------------------|----------------------|------------|
| ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ |
| ____ | ____ | ____ | ____ | ____ | ____ | ____ |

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
   DATA="$(cast calldata "withdraw(uint256)" "$AMOUNT_WEI")"
   NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
   ```

   Signing and execution follow `docs/launch/SAFE-SIGNING.md`: every value the Ledger shows must be equal to a value printed by `SafeTxHash`; if not, refuse. This `DATA` and `NONCE` are the vault Safe's: the pre-built brake of Step 10 keeps its own. After the tx is finalized (`ETH_RPC_URL="$MY_RPC" cast receipt <tx hash> blockNumber` ≤ `$(ETH_RPC_URL="$MY_RPC" cast block finalized -f number)`):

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

4. The destination lock, **in a separate tx** of the vault Safe, with a new nonce. This sub-step only runs if sub-step 3 printed the same address on both providers, `0x` on both `cast code` and `false` on `isBlocked`. `lockBeneficiary()` takes no argument: what the Ledger shows does not say which destination it freezes, and it freezes the `beneficiary()` at execution time. So the comparison below is mechanical and runs twice, right after reading `NONCE` and again immediately before the executor sends the tx. Any `DIFFERENT`: STOP, never lock.

   ```sh
   DATA="$(cast calldata "lockBeneficiary()")"
   NONCE="$(ETH_RPC_URL="$MY_RPC" cast call "$VSAFE" "nonce()(uint256)" | cut -d' ' -f1)"
   for R in "$RPC_A" "$RPC_B"; do [ "$(ETH_RPC_URL="$R" cast call "$VAULT" "beneficiary()(address)")" = "$BENEFICIARY" ] && echo EQUAL || echo DIFFERENT; done
   (cd packages/contracts && forge script script/SafeTxHash.s.sol --sig "run(uint256,address,address,uint256,bytes,uint8,uint256)" 1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE")
   ```

   Both `EQUAL` are mandatory. Signing and execution as in sub-step 2; repeat the `for` immediately before sending. After the execution:

   ```sh
   ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "beneficiaryLocked()(bool)"
   ETH_RPC_URL="$MY_RPC" cast logs --address "$VAULT" --from-block "$(jq -er .deployBlock packages/contracts/deployments/1.json)" "BeneficiaryLocked(address indexed beneficiary)"
   ```

**If the destination changes before the lock:** `setBeneficiary` ("Vault catalog" of `docs/launch/SAFE-SIGNING.md`, with `"$NEW_BENEFICIARY"`) is a vault Safe tx of its own, made between sub-steps 1 and 2, never before `CheckLive` (after it, `CheckLive` reverts with `VaultWrongBeneficiary`). Once it is finalized, run `export BENEFICIARY="$NEW_BENEFICIARY"` and write the new address on the line "Final beneficiary: ____" of the sign-off. Sub-steps 2, 3 and 4 then apply to the new address: the test withdraw must pay the new destination (the one to the old destination proves nothing about it), and the re-confirmation of sub-step 3 compares both providers with the recorded address, not with `config/1.json` or `deployments/1.json`, which keep listing the deploy address. Without that withdraw and that re-confirmation on the new address, never lock.

**Exit check:**

- The `CheckLive` of sub-step 1 exits with code 0 and prints `CheckLive OK`.
- After the test withdraw, the difference `B1 − B0` prints exactly `1000000000000000000` and the vault balance prints `1199999999000000000000000000` (more only if someone donated to the vault). From here on `CheckLive` reverts with `VaultBalanceMismatch` on purpose: it is not a failure (see "If something goes wrong").
- Both providers print `0xC1AB0c708aA638aD492D99383217C033f0eeaB95`, equal to `$BENEFICIARY` and to `jq -r .beneficiary packages/contracts/deployments/1.json`. If the destination changed before the lock, they print the new address recorded in "Final beneficiary", equal to `$BENEFICIARY` (the difference from `deployments/1.json` is expected only in that case).
- Both `cast code` print `0x` (an EOA). Code `0xef0100…` is an EIP-7702 delegation: STOP and decide in governance before any lock.
- `isBlocked` prints `false`.
- The owner of the beneficiary key confirms in writing, over a separate channel, that they control the key. Only then the lock.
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

**Goal:** prove on a physical Ledger that every WBX and Migrator call a holder or signer makes is shown in clear, and submit the descriptors to the public clear-signing registry. Detail in `packages/contracts/erc7730/README.md`, section "Go-live (human, in order)", items 3 to 7.

**Command:**

1. On a physical Ledger, load the three descriptors of the deploy commit with the ERC-7730 Tester (`app.devicesdk.ledger.com/clear-signing-tools`) and check, one by one: `claim`, the old token `approve` through the real dApp path, `transfer`, `approve`, `transferFrom`, the EIP-712 `Permit` and `multicall`.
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

- The build exits with code 0. `build:mainnet` fails without `packages/contracts/deployments/1.json`, without `VITE_REOWN_PROJECT_ID` or without an https `VITE_RPC_URL`.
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

## If something goes wrong

This section is not a Step: it applies at any time after Step 11.

- **Emergency stop:** execute the pre-built brake of Step 10 (`blockAccount(migrator)`): repeat the dry run (step 4 of the private path of `docs/launch/SAFE-SIGNING.md`), then send and follow it through steps 5 and 6 of that path, with `TO="$WBX"`, `OP=0` and the `DATA`, `SIGS` and nonce kept in Step 10. If the treasury Safe nonce changed, rebuild it at the current nonce with the same recipe (`X="$MIG"`, calldata: `cast calldata "blockAccount(address)" "$MIG"`). With the Migrator blocked, every claim reverts atomically: the `_update` of `packages/contracts/src/WBX.sol` refuses the mint because the Migrator is the `_msgSender()`, and the burn on the old token is undone with it. Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"`, which prints `true`.
- **Resume:** `unblockAccount(migrator)`, through the same private path. Then `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$MIG"` prints `false`. Nothing else changes: the Migrator is the immutable minter of the WBX, so there is no role to check.
- **`CheckLive` only holds during the go-live (Step 13 and the start of Step 14).** It requires the exact treasury balance in the Safe, which any `transfer` from the catalog changes, reads every log since `deployBlock`, a range that only grows, and requires an intact vault: after the test withdraw, a destination change, the lock or an owner change step it reverts on purpose (`VaultBalanceMismatch`, `VaultWrongBeneficiary`, `VaultBeneficiaryLocked`, `VaultWrongOwner`/`VaultPendingOwner`). While the brake is applied it reverts with `LiveAccountBlocked`. After that, the checks are the direct calls above (`isBlocked`) and, on the vault, direct reads, each with `ETH_RPC_URL="$MY_RPC"`: `owner()(address)`, `pendingOwner()(address)`, `beneficiary()(address)` and `beneficiaryLocked()(bool)` on `"$VAULT"`, and `balanceOf(address)(uint256)` of `"$VAULT"` on the WBX. Never `CheckLive`: a failure of it in that phase says nothing, and learning to ignore it is the risk.
- **Vault emergency brake:** `blockAccount(vault)` sent by the treasury Safe (`$SAFE`, holder of `BLOCKLISTER_ROLE`) through the private path of `docs/launch/SAFE-SIGNING.md` with `X="$VAULT"` (calldata: `cast calldata "blockAccount(address)" "$VAULT"`). With the vault blocked, every `withdraw` reverts (`AccountBlocked`). Check with `ETH_RPC_URL="$MY_RPC" cast call "$WBX" "isBlocked(address)(bool)" "$VAULT"`, which prints `true`. To resume, `unblockAccount(vault)` through the same path; then the same command prints `false`.
- **Never `destroyBlackFunds(vault)`:** forbidden by policy (`docs/launch/GOVERNANCE.md`, section "Reserve vault"): it would burn the 1.2B of the vault and reopen that room under the 13.2B cap.
- Never propose these txs in the Safe{Wallet} UI: the Safe Transaction Service queue is visible before execution and allows front-running.
- Compromised dApp or phishing clone: take the site down, warn on the official channels with the full addresses and only republish from a Step 17 build.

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
| Physical Ledger clear-signing check and the registry PR | Step 16 |
| Visual review of the published screens and the AppKit modal smoke test with a real projectId | Step 17 |
| Real claims through Safe{Wallet} and an EIP-5792 wallet | Step 18 |
| Vault Safe creation (Safe 1.4.1, 3 owners, threshold 2) and acceptance by the vault signers | Step 1, through `docs/launch/GOVERNANCE.md` |
| MB written confirmations (incident wallets, Cold 1, freeze, claim) | Steps 1, 2, 4 and 18, through `docs/launch/MB-CHECKLIST.md` |
| Challenge signed by the BCH handler key `0x4261cDfEA93118677c04f880380d9b86b79C9b6a` and written commitment not to use it after N | Step 4, through `docs/launch/MB-CHECKLIST.md` |
| Publication of the dApp and the announcement | Steps 17 and 18 |
