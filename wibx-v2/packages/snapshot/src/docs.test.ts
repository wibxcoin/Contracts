import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { type Address, type Hex, type TypedDataDefinition, encodeFunctionData, hashDomain, hashStruct, hashTypedData, parseAbi, zeroAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { isChecksummed } from './exclusions.ts';
import { BCH_HANDLER } from './legacy-state.ts';
import { LEGACY_TOKEN } from './rpc.ts';
import { LABELS as KNOWN_LABELS } from './taint.ts';

// Doc lint for docs/launch, README.md and packages/contracts/erc7730/README.md: the docs the operator, the signers,
// MB and integrators act on cannot drift from the repo.
// ponytail: Nx re-runs this only when those docs, contracts/script or contracts/test change; a path referenced
// elsewhere and later deleted is caught by the next uncached run (NX_SKIP_NX_CACHE=true pnpm run ci, the phase gate).
const ROOT = new URL('../../../', import.meta.url);
const CANON = ['RUNBOOK.md', 'SAFE-SIGNING.md', 'GOVERNANCE.md', 'MB-CHECKLIST.md', 'ANNOUNCEMENT.md', 'CONTRACT-HOLDERS.md'];
// Every .md on disk is linted; the test below keeps it equal to CANON, so a new doc cannot skip the lint.
const DOCS = readdirSync(new URL('docs/launch/', ROOT)).filter((f) => f.endsWith('.md'));
// 32-byte Safe identity values the docs quote, read from the Deploy.s.sol constants (the ADDRESS rule skips them).
const DEPLOY = readFileSync(new URL('packages/contracts/script/Deploy.s.sol', ROOT), 'utf8');
const constant = (name: string, src = DEPLOY): string => new RegExp(`constant ${name} = (0x[0-9a-fA-F]+);`).exec(src)?.[1] ?? `${name} (absent from its source)`;
const PROXY_CODEHASH = constant('SAFE_PROXY_CODEHASH');
// Practice vector: blockAccount(0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c) from the Verifiable example, printed by
// packages/contracts/script/SafeTxHash.s.sol and rebuilt by viem below; the domain is unchanged.
const VECTOR = {
  domain: '0xc4864056e21022913a49884ba9fb4035364d5c2ab8b40f0305583ae419c72f86',
  message: '0xd0f6a1cc2dd41cf3bcde9c8b446a1f179b5e4af7af4c9485972b5a931df9bfe7',
  safeTxHash: '0xcd15056ab71df8ce5e499fe437cc105d8576dba7100dce118e0c23c20050abc1',
};
// Safe v1.4.1 canonical batch contracts: operation 0 only, so the tool must name neither (no doc quotes them).
const CALL_ONLY = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const MULTI_SEND = '0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526';
// Read by its label from known-labels.json, never retyped: the checklist must name the custody the tree pays.
const COLD_1 = KNOWN_LABELS.find((l) => l.label === 'Mercado Bitcoin: Cold 1')?.address ?? 'Mercado Bitcoin: Cold 1 (absent from known-labels.json)';
// The launch values the operator publishes in Step 18; RUNBOOK and ANNOUNCEMENT quote the same command.
const LAUNCH_JQ = "jq -r '.wbx, .migrator, .reserveVault, .oldToken, .safe, .root, .snapshotBlock' packages/contracts/deployments/1.json";
// The signers' code anchor: the launch tag by name and by the commit recorded in their acceptance, never the nearest tag (CR-01).
const TAG_OK = '[ "$(git rev-parse "$LAUNCH_TAG^{commit}")" = "$LAUNCH_COMMIT" ] && echo TAG_OK';
const TAG_DIFF = 'git diff --name-only "$LAUNCH_TAG" HEAD';
// The one source of the expected vault destination: the approved config, never a read of the vault being signed.
const BENEFICIARY_PIN = 'export BENEFICIARY="$(jq -er .beneficiary packages/contracts/script/config/1.json)"';
// Only the two fixed exclusions: the hacker (HACKER in Deploy.s.sol) and its sink. A new hop at N lives only in
// excluded.json and in MB's signed item 1, so no launch doc changes after the launch tag (CR-01, iteration 2).
const SINK = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
const FIXED_EXCLUDED = [constant('HACKER'), SINK];
// The recovery section: a Migrator with code is live (claims open), so the brake comes before any abandon, and void only after it.
const ABANDON_LIVE = 'If the third line is not `0x`, the Migrator has code: the set is live and claims are open.';
const ABANDON_BRAKE = 'execute the pre-built brake of Step 10 before any other decision';
const ABANDON_VOID = 'Only when the Migrator of that set has no code and cannot appear (the rule above: the latest nonce at or above `deployerNonce + 3`), or the pre-built brake was executed and `isBlocked` of the Migrator prints `true`.';
// `0x` at the Migrator is a state at one instant: a CREATE of the nonce deployerNonce + 2 that is still pending can land after it is read.
// Only a spent nonce is conclusive: equal latest and pending nonces describe the pool of a node, not the chain (a private relay or a builder holds the tx elsewhere).
const ABANDON_CANT_LAND = 'The `0x` of the third `cast code` line is final only when the latest nonce, read on both of the signer\'s own providers before the code lines, is at or above `deployerNonce + 3`: that nonce is spent, so the Migrator CREATE can no longer land.';
const ABANDON_NOT_CONCLUSIVE = 'Nothing else is conclusive: a latest nonce equal to the pending nonce, on one provider or on two, only says what the pools of those nodes hold, and a tx sent through a private relay or held by a builder is in none of them. Such a set is possibly live, and it is marked void only by the second alternative of "Mark the abandoned set void" (the pre-built brake executed).';
const ABANDON_WAIT = 'While the latest nonce is below `deployerNonce + 3`, wait: the Migrator can still appear with its claims open.';
const ABANDON_NEVER_VOID = 'Never declare a set void while its Migrator can still be claimed from.';
const ABANDON_VERDICT_AFTER = 'The signers write the verdict in the launch record only after that.';
const ABANDON_EARLY_BRAKE = 'If the signers have decided to abandon the set (an item of "Abandon when") and the WBX has code and the Migrator does not, they may execute the pre-built brake of Step 10 at once: it blocks the predicted Migrator address, which works before that address has code, and then they wait for the tx.';
// The same state (WBX mined, Migrator not yet) is the ordinary partial deploy: on the resume path the brake is never used.
const RESUME_NO_BRAKE = 'On the resume path they do not brake: a set that is resumed is the official one, and braking it makes `CheckLive` revert with `LiveAccountBlocked` and stops the claims of that set, so they run the resume of Step 11.';
// With no run-latest.json nothing can be resumed, so a live set goes to the abandon rule (brake first), not only to the orphan draft item.
const NO_RUNLATEST_LIVE = 'if the third address has code, the set is live and, with no `run-latest.json`, it cannot be resumed: go to the abandon rule below (STOP, escalate, pre-built brake of Step 10 first, as in the paragraph that starts "Abandoning costs").';
const ORPHAN_LIVE = 'If the third predicted address has code, the set is live: the pre-built brake of Step 10 comes first, as in the paragraph "Abandoning costs" of "Recovering an interrupted deploy".';
// `cast receipt` waits for a hash that has no receipt; the read of a pending or dropped CREATE must return at once (--async).
const RECEIPT_ASYNC = 'ETH_RPC_URL="$R" cast receipt --async "$H" status || echo "$H no receipt"';
// The state that decides resume, abandon and void is read by the signers on their own two providers, never on the operator's: a provider that hides a CREATE steers the verdict.
const RECOVERY_OWN_RPC = 'Each signer reads on their own providers, `$MY_RPC` and `$MY_RPC_B`, never the operator\'s `$MAINNET_RPC_URL`: every number and every line below is read on both, and a difference between the two providers is STOP and escalate (read both again first: a provider can lag one block). For the third `cast code` line, a value other than `0x` on either provider counts as code.';
const RECOVERY_NONCE = '  ETH_RPC_URL="$R" cast nonce "$DEPLOYER"\n  ETH_RPC_URL="$R" cast nonce "$DEPLOYER" --block pending\n';
const RECOVERY_CODE_CMD = 'ETH_RPC_URL="$R" cast code "$(cast compute-address "$DEPLOYER" --nonce "$((N0 + K))")"';
const RECEIPT_NONE = '`no receipt` is the expected output for a hash that is still pending';
// The irreversible lock names the proof of control in its own run condition, not only in the Exit check read after the Command block.
const LOCK_PROOF = 'and the proof of control of the beneficiary key passed: the signers hold a verified challenge signature in the launch record';
// A new verdict or unredeemable entry at the final N trips verdicts.test.ts and exclusions.test.ts: it is a code commit with the same fix-forward as a new excluded address.
const VERDICT_FIXFWD = 'A new verdict or a new entry in `packages/snapshot/unredeemable.json` at the final N is not a data-only commit';
const VERDICT_NOT_DATA = 'A new verdict or unredeemable entry at the final N is the exception: it is not data only (Step 4).';
const SAFE_VERDICT = 'a new verdict or `unredeemable.json` entry at the final N is a code commit first (Step 4 of `docs/launch/RUNBOOK.md`)';
// The Migrator has no deadline, so no doc names a migration window; bchRevoke() is useful at any time, before the handler moves the balance.
const BCH_ANYTIME = 'as soon as possible: the handler can move a balance at any time, including after N, and a holder it empties has nothing left to burn';
const CH_BCH_ANYTIME = 'as soon as possible: the handler can move the balance at any time, and a holder it empties cannot burn it';
const CH_NO_DEADLINE = 'that makes both calls. Claims have no deadline.';
// The reimbursement is decided; its terms, window, timing and amounts are not. No doc says "paid at the go-live", no payment is signed before
// the vault gate (Step 14) closes, and only the amounts row of "Owner decisions" is not a deploy gate (it is signed when assessed).
const PM_ROW_TERMS = 'PoolManager reimbursement terms and window';
const PM_ROW_AMOUNTS = '| PoolManager reimbursement amounts |';
const PM_OPEN = 'The terms, the window, the amounts and when the treasury pays are not set yet';
const PM_AFTER_14 = 'No payment is signed before Step 14 of `docs/launch/RUNBOOK.md` is closed';
const PM_AMOUNTS_LATE = 'signed by the owner when they are assessed, after Step 14, with no deploy gate';
const STEP9_AMOUNTS = ', except the row of the PoolManager reimbursement amounts, which has no deploy gate.';
// `not applicable` is signable on two rows only (no contract added at N, no claims on an abandoned live set), each with its own validity check; every other row needs a decision, a blank row stops Step 9.
const STEP9_NA = 'Only two rows can be signed `not applicable: <what did not happen>`, and that signature counts: "Treatment of a contract added to `unredeemable.json` at the final N", valid only when Step 4 recorded no contract added to `packages/snapshot/unredeemable.json` and the `.unredeemable` list of `meta.json` equals that file (the comparison of the `.unredeemable` bullet above); and "Outcome for claims made on an abandoned live set", valid only when the launch record has no abandoned set, or when the `Migrated` count of every abandoned set is `0` on two providers (section "Recovering an interrupted deploy"). Every other row needs a real decision.';
const STEP9_BLANK = 'A blank row, or a `not applicable` on any other row: STOP.';
const OWNER_NA_INTRO = 'Only the two rows that say so can be signed `not applicable`; every other row needs a decision, and a blank row stops Step 9.';
const CLAIMS_ROW_NA = 'Signable as `not applicable: <what did not happen>` only when no live set was abandoned, or the `Migrated` count of every abandoned set is `0` on two providers (Step 9)';
const DROP_NA = 'If Step 4 added no contract, the row reads `not applicable: no contract added` and the owner signs it.';
const PENDING_OWNER = '| Owner decisions signed (section "Owner decisions"): every row with a decision, except the amounts row, signed after Step 14; a signed `not applicable: …` only on the two rows that allow it | Step 9, and after Step 14 for the amounts row |';
// Only the PoolManager reimbursement is decided. A contract dropped at the final N has no decided treatment: it gets its own signed
// row of "Owner decisions" before Step 9, and no doc calls the forfeit to the treasury a policy.
const DROP_OWNER = 'the owner decides any compensation: section "Owner decisions"';
const DROP_ROW_STEP4 = 'Every contract added to `packages/snapshot/unredeemable.json` at N needs its own row in the launch-record copy of the section "Owner decisions", signed before Step 9';
const DROP_ROW_TABLE = '| Treatment of a contract added to `unredeemable.json` at the final N |';
const DROP_GOV = 'A contract that a later snapshot drops has no decided treatment: the owner signs one row of the section "Owner decisions" for each';
// "Resume when" holds only after the finalize lines Step 11 sends to RESUME=1 (an allow list); any other refusal repeats if resumed.
const RESUME_SPLIT = 'The last `finalize:` line, if any, is `has pending transactions` or `the chain has no successful CREATE`, the only two that Step 11 sends to `RESUME=1`';
// An allow list like Step 11, not an exclusion list: every other refusal (a content refusal, a stale deployBlock, one nobody listed) is a STOP.
const RESUME_OTHER = 'Any other `finalize:` line and any `draft:` line is STOP and escalate, never a resume, as Step 11 says: `RESUME=1` sends nothing and the refusal repeats, `finalize: … deployBlock is not "0"` included.';
// Holders who claimed from an abandoned live set burned old WBX and hold the WBX of a set that is not official: the docs state it, read the Migrated events,
// and leave the outcome to a row of "Owner decisions" (pending, never decided here).
const CLAIMS_FACT = 'Holders who already claimed from a live set hold the WBX of that set, and nothing the brake or the void mark does undoes it.';
const CLAIMS_STOP = 'If any `Migrated` event exists: STOP and take it to the owner (row "Outcome for claims made on an abandoned live set" of the section "Owner decisions") before "Before a new set".';
const CLAIMS_VOID = 'The void mark covers the three contracts, not the WBX a holder received by claiming on that set.';
const CLAIMS_ROW = '| Outcome for claims made on an abandoned live set |';
// The count is read on two providers from block N (every CREATE of the set comes after it). A failed `cast logs --json` prints its error as an object on stdout,
// so a bare `| jq length` turns a failed read into a number: the command checks the exit status and the type, and an empty or failed read is STOP, never 0.
const COUNT_FROM = 'export FROM_BLOCK="$N"';
const COUNT_CMD = 'L="$(ETH_RPC_URL="$R" cast logs --json --address "$MIG" --from-block "$FROM_BLOCK" --query-size 10000 "Migrated(address indexed account, uint256 amount, uint256 totalClaimed)")" || { echo "read failed"; continue; }';
const COUNT_READ = 'Two numbers must print, one per provider. Both numbers must be equal. A line `read failed`, fewer than two numbers, any `cast logs` error or a provider that caps the log range: STOP, use another provider. An empty read is never `0`. Only two equal numbers count, and `0` on both is the only answer that allows `not applicable` in the row "Outcome for claims made on an abandoned live set" of the section "Owner decisions".';
// run-latest.json and the draft are on the operator's machine until the deploy commit of Step 12, so a signer cannot judge "does not exist" on their own clone:
// the operator hands each signer a copy, a signer without it stops after the state block, and neither brakes nor abandons on a missing file alone.
const RL_COPY = 'the operator hands each signer, before the recovery read, a read-only copy of `packages/contracts/broadcast/Deploy.s.sol/1/` (the file) and of the draft in `deployments/drafts/`';
const RL_JUDGED = 'That `run-latest.json` does not exist is judged only on the operator\'s machine, in front of the reviewer, and never on a signer\'s clone.';
const RL_NO_COPY = 'A signer without the copy runs only the state block above, then STOPS and escalates: it never concludes "no `run-latest.json`" from its own clone and never brakes or abandons on that basis alone.';
const RL_STEP11 = 'The existence of `run-latest.json` is judged here, on the operator\'s machine; a signer judges it only from the copy the operator hands over, as the recovery section says, never from their own clone.';
// The Step 13 event counts: `cast logs --json` prints its error as an object on stdout, so a bare `| jq length` counts the keys of that object (always 5) and a failed read
// on both providers would pass "counts equal". Same capture form as the Migrated count; an unset variable is a STOP, never an empty `--address`.
const EVENT_VARS = ': "${WBX:?}" "${D:?}" "${FIN:?}" "${N:?}" "${MY_RPC:?}" "${MY_RPC_B:?}"';
const EVENT_CMD = 'L="$(ETH_RPC_URL="$R" cast logs --json --address "$WBX" --from-block "$D" --to-block "$FIN" "$E")" || { echo "read failed"; continue; }';
const EVENT_TYPE = 'printf \'%s\' "$L" | jq \'if type == "array" then length else "read failed" end\'';
const EVENT_STOP = 'A line `read failed`, a failed `cast logs` (an error, or a provider that caps the log range), an error of the line that checks the variables of the block (a variable that is not set) or fewer than five numbers: STOP, switch provider (or set the variable) and run it again.';
// A live Migrator does not stop a resume: the brake is only for a set the signers abandon, and the resumed set is the official one.
const RESUME_BRAKE_SCOPE = 'The brake rule of "Abandon when" applies only to a set the signers decide to abandon: a set that is resumed is the official one, and its claims are open by design (Step 11).';
// The CI paragraph of the RUNBOOK says what the lint covers and what it does not: not every STOP sentence of every Step is pinned.
const CI_SCOPE = 'the lint does not pin every STOP sentence of every Step: a stop rule outside this list is kept by the review of the signers, not by CI';
// GOVERNANCE has the signers refuse a contract as an owner, so Step 1 reads the code of every owner of both Safes and stops on anything but 0x.
const OWNER_CODE_CMD = 'for A in $(owners "$SAFE") $(owners "$VSAFE"); do echo "$A $(ETH_RPC_URL="$RPC_A" cast code "$A")"; done';
const OWNER_CODE_STOP = 'Any other value, an empty one (an RPC failure), code of any kind (a contract, or an EIP-7702 delegation `0xef0100…`) or a different number of lines: STOP';
const GOV_OWNER_CODE = 'The signers refuse any owner that has code: Step 1 of `docs/launch/RUNBOOK.md` reads the code of every owner of both Safes, and anything but `0x` is a STOP.';
// `cast wallet sign` reads a message that starts with 0x as hex bytes and fails (`Could not decode 0x-prefixed string`), so the challenge starts with text.
const CHALLENGE_TEMPLATE = 'with this template: `WiBX 2.0 vault <vault address> beneficiary <beneficiary address> UTC <date> code <random number>`';
const CHALLENGE_NO_0X = 'The message never starts with `0x`: `cast wallet sign` reads it as hex bytes and fails with `Could not decode 0x-prefixed string`.';
const CHALLENGE_NEW = 'a new challenge (the template of the Exit check, with `$NEW_BENEFICIARY`, a new UTC date and a new random number, never starting with `0x`)';
// The wait before an unblock has two rows: a holder, and the Migrator or the vault after a brake (the brake's undo). The docs set no length and no exemption; the owner signs both before the deploy.
const WAIT_ROW_HOLDER = '| Wait before unblockAccount of a holder |';
const WAIT_ROW_BRAKE = '| Wait before unblockAccount(migrator) or unblockAccount(vault) after a brake |';
const WAIT_RESUME = 'Only after the wait that the owner signed in the row "Wait before unblockAccount(migrator) or unblockAccount(vault) after a brake" of the section "Owner decisions" (Step 9 signs it before the deploy).';
const WAIT_VAULT = 'only after the same wait (the row named in the item "Resume")';
const GOV_WAIT = 'Wait for the period the project owner decides for that case (the rows "Wait before unblockAccount" of the section "Owner decisions" of `docs/launch/RUNBOOK.md`: the first for a holder, the second after a brake of the Migrator or the vault). No document sets its length.';
// A permit signed and not yet used leaves no trace in nonces(address): a clean read does not prove there is nothing to reopen.
const GOV_PERMIT = '`nonces(address)` shows only the nonces already used: a permit that was signed and not yet used leaves no trace on chain, so a clean read does not prove there is none to reopen.';
// The treasury Safe is idle from Step 10 until the vault gate closes, except the emergency brakes: they move no WBX and the docs tell the signers to execute them.
const GOV_BRAKE_EXCEPTION = 'the treasury Safe executes no tx from Step 10 on until then, except the emergency brakes of the section "If something goes wrong" of `docs/launch/RUNBOOK.md`';
const REQUIRED: Record<string, string[]> = {
  'RUNBOOK.md': [
    ...FIXED_EXCLUDED,
    LEGACY_TOKEN,
    BCH_HANDLER,
    'verify --block',
    'script/CheckLive.s.sol',
    '--sig "check()"',
    PROXY_CODEHASH,
    // The fallback handler of both Safes is read before Step 7.
    constant('SAFE_FALLBACK_HANDLER'),
    'ETH_RPC_URL="$RPC_A" cast storage "$VSAFE" "$(cast keccak fallback_manager.handler.address)"',
    // CheckLive's role-log proof is only sound at a block the log index has certainly reached (CR-01).
    '--fork-block-number "$FIN"',
    `cast code ${BCH_HANDLER}`,
    // At least one non-operator signer rebuilds the root from the chain with their own RPC (WR-04).
    'ARCHIVE_RPC_URL="$MY_RPC" node packages/snapshot/src/bin.ts verify --block "$N"',
    'Root rebuilt (verify)',
    'deploy:mainnet',
    'VERIFY_ONLY=1',
    'build:mainnet',
    "frame-ancestors 'none'",
    // The vault go-live gate (Step 14) and the fixed destination the operator re-reads on two providers.
    constant('BENEFICIARY'),
    'export VAULT="$(jq -er .reserveVault packages/contracts/deployments/1.json)"',
    'cast code "$BENEFICIARY"',
    '"beneficiaryLocked()(bool)"',
    // The vault deploy facts: vault at deployerNonce, WBX +1, Migrator +2; the script output lines; the treasury rule.
    'ETH_RPC_URL="$RPC_A" cast codehash "$VSAFE"',
    'comm -12 <(owners "$SAFE") <(owners "$VSAFE")',
    'two or more owners shared with the treasury Safe',
    '--nonce <deployerNonce + 2>',
    'VaultSafeSameOwners',
    'vaultSafe=… vault=…',
    'deployed vault=… wbx=… migrator=…',
    'verified wbx=… migrator=… vault=… on Etherscan and Sourcify',
    'MIGRATION_SUPPLY − treeTotal',
    // The vault emergency brake and ban, the launch values the announcement quotes, and the Cold 1 share's base.
    'cast calldata "blockAccount(address)" "$VAULT"',
    'destroyBlackFunds(vault)',
    LAUNCH_JQ,
    "of the old token's supply at N",
    // Claims open at deploy, so the signer review and the pre-built brake come first; the deploy is only ever resumed.
    'RESUME=1',
    'Never cancel or replace',
    'Claims open at deploy',
    'cast calldata "blockAccount(address)" "$MIG"',
    // The rehearsal output, the deployer cross-check and CheckLive at the deploy commit (IN-10, IN-11).
    'CheckLive OK',
    'rehearsal OK fork=',
    'jq -r .deployer packages/contracts/deployments/1.json',
    // A simulation never writes the deploy file, so Step 7 only clears the simulation directories.
    'rm -rf deployments/dry-run broadcast/Deploy.s.sol/1/dry-run',
    // Step 7 pins the vault owners from the vault table, not from the Safe.
    '"vaultOwners": [',
    'VaultOwnersNotPinned',
    'VaultOwnersDuplicate',
    'at the deploy commit',
    // The AppKit modal smoke test: the accent color and the one pinned CSP hash.
    '#1D4ED8',
    'sha256-NzvNrqk5jB9YZATwo5BF4JoRlJ02HsnFikbKXgEPdaQ=',
    'atomic',
    // Clear signing on Ledger: the registry PR and the descriptor checks.
    'clear-signing-erc7730-registry',
    'ERC7730Test',
    'pnpm --filter @wibx/contracts run erc7730',
    TAG_OK,
    TAG_DIFF,
    // The expected vault destination has one source: the approved config (the circular rule bans every other one).
    BENEFICIARY_PIN,
    // The key of every beneficiary proves control by a signature the signers verify.
    'cast wallet verify --address "$BENEFICIARY"',
    // The CI paragraph says what the lint really checks about the gates of each Step.
    'each Step keeps the literals of its gates',
    CI_SCOPE,
    // The maximum supply the CI paragraph promises, as the cap statement itself (the bare 13.2B is in that paragraph).
    'under the 13.2B cap',
    // The token itself refuses the vault burn; the doc names the error the signer will see.
    'CannotDestroyReserve',
    // Decisions the code cannot make stay open in this section, and Step 9 waits for the owner to sign each row.
    '## Owner decisions',
    // The rows the owner still has to sign for the reimbursement and the allocations the tree dropped.
    PM_ROW_TERMS,
    PM_ROW_AMOUNTS,
    PM_AMOUNTS_LATE,
    DROP_ROW_TABLE,
    DROP_NA,
    PENDING_OWNER,
    OWNER_NA_INTRO,
    CLAIMS_ROW_NA,
    'Removed allocations of the Uniswap V2 pair and the vesting contract',
    'Compensation for contracts in the tree that cannot claim',
    'Wait before unblockAccount',
    WAIT_ROW_HOLDER,
    WAIT_ROW_BRAKE,
    WAIT_RESUME,
    WAIT_VAULT,
    // An interrupted deploy is decided by the state on chain, with a rule to resume and a rule to abandon.
    '## Recovering an interrupted deploy',
    'Resume when',
    'Abandon when',
    'cast receipt',
    // A live Migrator means open claims: abandoning never comes before the pre-built brake, and a set is void only once claims cannot happen.
    RECOVERY_OWN_RPC,
    RECOVERY_NONCE,
    RECOVERY_CODE_CMD,
    ABANDON_LIVE,
    ABANDON_BRAKE,
    ABANDON_VOID,
    ABANDON_CANT_LAND,
    ABANDON_NOT_CONCLUSIVE,
    ABANDON_WAIT,
    ABANDON_NEVER_VOID,
    ABANDON_VERDICT_AFTER,
    ABANDON_EARLY_BRAKE,
    RESUME_NO_BRAKE,
    NO_RUNLATEST_LIVE,
    RL_COPY,
    RL_JUDGED,
    RL_NO_COPY,
    RESUME_SPLIT,
    RESUME_OTHER,
    RESUME_BRAKE_SCOPE,
    CLAIMS_FACT,
    CLAIMS_STOP,
    CLAIMS_VOID,
    CLAIMS_ROW,
    COUNT_FROM,
    COUNT_CMD,
    COUNT_READ,
    RECEIPT_ASYNC,
    RECEIPT_NONE,
    VERDICT_NOT_DATA,
    // After an abandoned set, what to regenerate before the next one, and the abandoned addresses marked void.
    'Before a new set',
    'void',
    // The deploy reads the exclusion list from the pinned meta.json only: excluded.json is an input of the generator.
    'only from the `.excluded` of the pinned `meta.json`',
    // The signers approve the bytes the deploy reads: the hash of meta.json is printed by the command, never copied into the doc.
    'cast keccak < packages/snapshot/out/$N/meta.json',
    // The preflight refusals of the exclusion list that Step 7 names (the other artifact refusals have their own table).
    'HackerNotExcluded',
    'SinkNotExcluded',
    'NoBlockedAccounts',
    // CheckLive proves the blocked set up to the logs of the provider; each signer counts the events on a second provider.
    'cast logs --json',
  ],
  'SAFE-SIGNING.md': [
    TAG_OK,
    TAG_DIFF,
    'Launch tag: ____  Launch commit: ____',
    // The data paths after the launch tag include the contract triage files: a verdict at the final N is a data commit.
    'packages/snapshot/contract-verdicts.json',
    'packages/snapshot/unredeemable.json',
    SAFE_VERDICT,
    // The only way to change LAUNCH_TAG/LAUNCH_COMMIT after the sign-off is the re-acceptance of RUNBOOK Step 4 (WR-01).
    'except through a complete new acceptance of this section',
    'script/SafeTxHash.s.sol',
    VECTOR.safeTxHash,
    'rpc.flashbots.net?hint=hash',
    'cast wallet sign --data --from-file',
    'cast decode-calldata',
    'blockAccount',
    '## Signer acceptance',
    '**Sign-off:**',
    '## Vault example (rehearsal)',
    // The vault Safe catalog: each op hashed for $VSAFE (or $NEW_VSAFE for the accept) and the vault, never the WBX.
    '### Vault catalog',
    '1 "$VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE"',
    '1 "$NEW_VSAFE" "$VAULT" 0 "$DATA" 0 "$NONCE"',
    'cast calldata "withdraw(uint256,address)" "$AMOUNT_WEI" "$BENEFICIARY"',
    'cast calldata "setBeneficiary(address)"',
    'cast calldata "lockBeneficiary(address)" "$BENEFICIARY"',
    // The expected beneficiary comes from the approved address table, never from the vault being signed.
    'never a value read from the vault being signed',
    'cast calldata "transferOwnership(address)" "$NEW_VSAFE"',
    'cast calldata "acceptOwnership()"',
    'X="$VAULT"',
    'destroyBlackFunds(vault)',
    // In wibxcoin/Contracts `git diff --name-only` is relative to the repo root, so the data paths carry the wibx-v2/ prefix.
    'each of these carries the `wibx-v2/` prefix',
    // The STOP rules that close the tag-to-HEAD check: deleting either must fail a test.
    'any path outside `wibx-v2/` is also STOP',
    'Any other path (code, scripts, documents): STOP and escalate.',
    // The 8-argument run destroyBlackFunds needs, the tool's printed description, and the descriptors as data paths.
    'run(uint256,address,address,uint256,bytes,uint8,uint256,address)',
    'multicall to ',
    'call 0 ',
    'packages/contracts/erc7730/',
    // The unblock goes through the review of the GOVERNANCE (stale allowances and permits come back).
    'section "Unblocking an address" of',
  ],
  'GOVERNANCE.md': [
    BCH_ANYTIME,
    'refuses two or more shared owners',
    GOV_OWNER_CODE,
    GOV_WAIT,
    GOV_PERMIT,
    'proof of control',
    'vaultOwners',
    // The same rule on the GOVERNANCE side: the list comes from this page's vault table, and Step 7 writes it to the config.
    'taken from the vault table of this page',
    'also the `vaultOwners` list that Step 7 writes to `packages/contracts/script/config/1.json`',
    'beginDefaultAdminTransfer',
    'acceptDefaultAdminTransfer',
    'cancelDefaultAdminTransfer',
    PROXY_CODEHASH,
    constant('SAFE_GUARD_SLOT'),
    'cast storage "$NEW_SAFE" "$(cast keccak fallback_manager.handler.address)"',
    constant('SAFE_SINGLETON'),
    constant('SAFE_L2_SINGLETON'),
    'defaultAdminDelay',
    '## Signer acceptance',
    '**Sign-off:**',
    // The treasury-Safe signers hold the power the vault section describes, so their acceptance must name it.
    'and the "Reserve vault" section (including the emergency brake',
    // The vault trust model the signers accept (GOV-05): dropping any of these statements fails the lint.
    '## Reserve vault',
    'packages/contracts/src/ReserveVault.sol',
    'Ownable2Step',
    '2-of-3',
    '13.2B',
    'emergency brake',
    'destroyBlackFunds(vault)',
    'lockBeneficiary',
    'acceptOwnership',
    'transferOwnership(address(0))',
    'VaultSafeSameOwners',
    'Vault Safe: ____  Threshold: ____',
    // The admin rotation as one op 0 multicall from the new Safe, and the Migrator brake (GOV-06).
    'cast calldata "multicall(bytes[])"',
    'call 4 revokeRole(DESTROYER_ROLE, ',
    'packages/contracts/test/AdminRotation.fork.t.sol',
    'blockAccount(migrator)',
    'NotMigrator',
    'CannotDestroyReserve',
    // A permit signed before the block survives approve(x, 0), and unblocking reopens it (test names are checked by testNames).
    'only a zero-value permit with the same nonce cancels it',
    'test_approve_zero_doesNotCancelOlderPermit',
    '### Unblocking an address',
    // The vault checks the expected beneficiary first, so ZeroAmount and AlreadyLocked need the stored one.
    'a different one reverts first with BeneficiaryMismatch',
    'test_withdraw_zeroAndWrongExpected_revertsMismatch',
    // The powers table (with its Delay column), the quorum errors the preflight raises, the cost of the vault rule and the legacy BCH handler.
    '## Powers and quorums',
    '| Delay |',
    'ThresholdTooLow',
    'frozen forever',
    'bchRevoke()',
    'packages/snapshot/out/analysis/26438039/legacy-state.md',
    // The owner decided the reimbursement; only its terms, window and amounts are still open (RUNBOOK, "Owner decisions").
    '## PoolManager reimbursement',
    'The treasury reimburses',
    PM_OPEN,
    PM_AFTER_14,
    GOV_BRAKE_EXCEPTION,
    DROP_GOV,
    'measured at block N',
    'no automatic compensation is promised',
    'section "Owner decisions" of',
  ],
  'MB-CHECKLIST.md': [
    ...FIXED_EXCLUDED,
    COLD_1,
    BCH_HANDLER,
    LEGACY_TOKEN,
    `cast wallet verify --address ${BCH_HANDLER}`,
    // An EIP-7702 delegation lets code move BCH balances without bumping the handler's nonce (WR-03).
    `cast code ${BCH_HANDLER} --block "$N"`,
    'proofs/8c.json',
    // The Cold 1 share is of the old token's supply, and the new cap is 13.2B (item 5).
    '13.2B',
    "of the old token's supply at N",
  ],
  'ANNOUNCEMENT.md': ['13.2B', '{{VAULT}}', LAUNCH_JQ],
  // The leaf, the burn and the mint all use msg.sender, so a contract holder must make both calls itself.
  'CONTRACT-HOLDERS.md': [CH_BCH_ANYTIME, CH_NO_DEADLINE, 'claim(uint256,uint256,bytes32[])', 'msg.sender', 'the contract itself must call both', 'approve(', 'proofs/', 'InvalidProof', '## If the contract cannot make the calls', 'no automatic compensation is promised', 'bchRevoke()', 'isBlocked', 'claimed(address)', 'never an unlimited approve'],
  // The batch recipe that replaces the v1 sendBatch (DOC-04) and the Migrator brake (GOV-06).
  'README.md': [
    '## Batch transfers',
    'at most 200',
    'isBlocked',
    '16,777,216',
    'EIP-7825',
    'cast estimate',
    // The cast recipe stops above the EIP-7825 cap instead of only printing the estimate (T-20-06).
    '[ "$G" -le 16777216 ] || { echo "estimate $G above the EIP-7825 cap: STOP"; exit 1; }',
    'estimateContractGas',
    // The viem resume never defaults to batch 0, and batch k is always rows[200k..200k+199], whatever is blocked (WR-02).
    "throw new Error('set START_BATCH explicitly",
    'const part = rows.slice(i, i + 200);',
    '**Exchange deposits:**',
    'sendBatch',
    'blockAccount(migrator)',
    'NotMigrator',
    'CannotDestroyReserve',
    'only a zero-value permit with the same nonce cancels it',
    'docs/launch/CONTRACT-HOLDERS.md',
  ],
  // The vault descriptor serves direct calls; the vault Safe signs a SafeTx, where the device shows hashes (SAFE-SIGNING).
  'packages/contracts/erc7730/README.md': ['the Ledger shows hashes and not the beneficiary', 'SafeTxHash'],
};
// The go-live is Step 1 (pre-flight) to Step 18 (announcement and MB claim).
const RUNBOOK_LAST = 18;
// Every `Step N` any v2 doc cites, and every number of a list (`Steps 4, 5, 7 and 12`, `Steps 5 to 7`); a suffix
// (`Step 14a`) or a number outside 1..RUNBOOK_LAST is stale.
const STEP_SEP = /, | and | to /;
const STEP_REF = new RegExp(`\\bSteps? (\\d+\\w*(?:(?:${STEP_SEP.source})\\d+\\w*)*)`, 'g');
// MB items 1-7, BCH handler items 8-9.
const MB_LAST = 9;
// Public hosts only. Add one deliberately, never a paid RPC provider (its URL carries a key).
const ALLOWED_HOSTS = new Set([
  'rpc.flashbots.net',
  'protect.flashbots.net',
  'etherscan.io',
  'sourcify.dev',
  'repo.sourcify.dev',
  'app.safe.global',
  'mainnet.gateway.tenderly.co',
]);
// Exist only after the go-live, so they are exempt from the existence check.
const LAUNCH_OUTPUTS = ['packages/contracts/deployments/1.json', 'packages/contracts/broadcast/', 'apps/web/dist'];

// \b on both sides: a 32-byte hash has no boundary after its 40th hex digit, so it is skipped.
const ADDRESS = /\b0x[0-9a-fA-F]{40}\b/g;
// A repo path stops before a shell expansion or placeholder ($ < { *) and never ends in punctuation.
const PATH = /(?<![\w./-])(?:packages|apps|docs|script)\/[^\s`'"$<>{}*()|,;[\]]*/g;
// Public docs never cite local planning artifacts: phase UAT files, requirement IDs or internal-process wording.
const PLANNING_REF = /\bUAT\b|\bLNCH-\d+\b|orquestrador|confirmação do usuário|decisão travada|\bda fase\b|\bPhase \d+\b|orchestrator|locked decision/;
const URL_HOST = /https?:\/\/([^\s/?#:`'"<>()[\]]*)/g;
// The raw-key flags of cast/forge, any *PRIVATE_KEY env name, and a bare mnemonic flag. The Ledger's
// --mnemonic-derivation-path(s) stays allowed (deploy.sh uses it).
const RAW_KEY = [/--private-keys?(?![\w-])/, /PRIVATE_KEY/, /--mnemonics?(?![\w-])/];
// 12B, `12 bilh…`, `12 billion`, 12.000.000.000 or 12_000_000_000; the look-behind skips `12B` inside hex (the sink address
// ...fd12BdE...) and `1,2B`. Case-sensitive on purpose: a lowercase `12b` is not the supply.
const TWELVE_B = /(?<![\w,.])12(?:\s?B\b|\s?[Bb]ilh|\s?[Bb]illion|\.000\.000\.000|_000_000_000)/;
// A sentence that talks about a cap, ceiling or maximum (PT-BR and English verbs included).
const CAP_WORD = /\bcap\b|teto|\bpass(?:a|e|ar)\b|exced|ultrapass|≤|limite|máximo|maximum|MAX_SUPPLY/i;
// Only the 13,2B split, MIGRATION_SUPPLY or 12B right next to holders/the treasury is the migration share, not the cap;
// a bare "migração" or "holders" elsewhere in the sentence is no excuse.
const CAP_ANCHOR = /\b13?[,.]2\s?B|MIGRATION_SUPPLY|12\s?B\b.{0,40}(?:holders|tesouraria|treasury)|(?:holders|tesouraria|treasury).{0,40}12\s?B\b/i;
// A sentence ends at . ; ! ? before whitespace, at a blank line or before a list/table/heading line; a hard-wrapped line joins.
const SENTENCE = /[.;!?](?:\s|$)|\n\s*\n|\n(?=\s*(?:[-*|#]|\d+[.)]\s))/;

// No Portuguese in any doc (DOC-07): no pt-BR block markers; accents are checked everywhere, code included (an
// English doc has no reason for ã/ç/é even in a placeholder); function words only in prose, after code, URLs,
// placeholders, shell vars, hex and domain/file names are blanked.
const MARKER = /<!-- pt-BR:(?:start|end) -->/;
const ACCENT = /[ãõçáéíóúâêôàÃÕÇÁÉÍÓÚÂÊÔÀ]/;
const CODE = /```[\s\S]*?```|`[^`\n]*`/g;
const NOISE = /https?:\/\/\S+|\{\{[A-Z_]+\}\}|\$[A-Za-z_]+|0x[0-9a-fA-F]+|\b[\w-]+(?:\.[\w-]+)+\b/g;
// Lowercase Portuguese function words and the old runbook vocabulary; none is an English word. Case-sensitive:
// "TODO" is not "todo".
const WORDS = new Set(
  'que para uma com dos das pelo pela pelos pelas cada nunca sempre sem mais quando depois antes ou ao aos nos nas seu sua seus suas foi ser tem fica ficam deve precisa isso este esta esse essa aqui onde porque todo toda todos todas mesmo mesma outro outra passo objetivo comando checagem rodada cofre tesouraria saque trava'.split(' '),
);
// pt-BR shell names the old docs used; they live in code, so the word rule never sees them.
const IDENT = /\b(?:MEU_RPC|NOVO_BENEFICIARY|IGUAL|DIFERENTE|VALOR_WEI|DATA_N|CANAIS_OFICIAIS)\b|\$PARA\b/;
function ptBr(doc: string): string[] {
  const out: string[] = [];
  if (MARKER.test(doc)) out.push('pt-BR block marker');
  const blank = (m: string): string => m.replace(/[^\n]/g, ' ');
  doc.split('\n').forEach((l, i) => {
    if (ACCENT.test(l) || IDENT.test(l)) out.push(`pt-BR at line ${i + 1}: ${l.trim().slice(0, 60)}`);
  });
  doc.replace(CODE, blank).replace(NOISE, blank).split('\n').forEach((l, i) => {
    const w = l.split(/[^A-Za-zÀ-ÿ]+/).find((t) => WORDS.has(t));
    if (w) out.push(`pt-BR word "${w}" at line ${i + 1}`);
  });
  return [...new Set(out)];
}
// What the v1.7 docs must never say again, read on the raw doc: the minter role and its
// grant script, the pending-confirmation phrase in both languages, the old CheckLive signature and rehearsal output,
// a second round, the old step word and the delegatecall batch (WR-06 closed).
// Every test a doc cites must exist in packages/contracts/test (top-level *.sol, no recursion).
const TEST_DIR = new URL('packages/contracts/test/', ROOT);
const TEST_SRC = readdirSync(TEST_DIR).filter((f) => f.endsWith('.sol')).map((f) => readFileSync(new URL(f, TEST_DIR), 'utf8')).join('\n');
const TEST_NAME = /\btest(?:Fuzz)?_\w+/g;
// `git describe --tags --abbrev=0` is the nearest tag, which anyone who pushes can create (CR-01).
// The token refuses `destroyBlackFunds(vault)` on chain (CannotDestroyReserve), so no doc may call it a signer policy.
const FORBIDDEN = /MINTER_ROLE|GrantMinter|pendente de confirmação|pending confirmation|check\(bool\)|minterGranted|Rodada 2|\bPasso\b|MultiSendCallOnly|describe --tags --abbrev|rm deployments\/1\.json|seven keys|eight keys|not pinned in the code|only refuses an identical|Signer: the vault Safe|\(vault Safe\)|then the vault Safe's `withdraw`|\.gitignore` only ignores|migration window|paid at the go-live|\(policy in the section|forbidden by policy|only signer policy|Nothing on chain prevents|proposed policy|the brake rule of "Abandon when" comes first|was not a content refusal|a challenge message \(the vault address|and every recorded hash without a receipt prints|While neither holds, wait|executes no tx from Step 10 on until then, and|\| Wait before unblockAccount \||If the WBX has code and the Migrator does not, the signers may|A row whose subject did not happen|The valid signed state until a live set is abandoned|--from-block <|cast logs --json --address "\$WBX" --from-block "\$D" --to-block "\$FIN" "\$E" \| jq length|ETH_RPC_URL="\$MAINNET_RPC_URL" cast (?:receipt --async|code)/;

function pathProblems(doc: string): string[] {
  const out: string[] = [];
  for (const [raw] of doc.matchAll(PATH)) {
    const p = raw.replace(/[.:!?]+$/, '');
    const rel = p.startsWith('script/') ? `packages/contracts/${p}` : p;
    // Forward references between launch docs are allowed, but only to a CANON name.
    if (rel.startsWith('docs/launch/') && rel !== 'docs/launch/') {
      if (!CANON.includes(rel.slice('docs/launch/'.length))) out.push(`not a launch doc: ${p}`);
    } else if (!LAUNCH_OUTPUTS.some((o) => rel.startsWith(o)) && !existsSync(new URL(rel, ROOT))) {
      out.push(`missing path: ${p}`);
    }
  }
  return out;
}

const RULES: Record<string, (doc: string, name: string) => string[]> = {
  addresses: (doc) => [...doc.matchAll(ADDRESS)].map(([a]) => a).filter((a) => !isChecksummed(a)).map((a) => `not EIP-55: ${a}`),
  paths: pathProblems,
  hosts: (doc) => [...doc.matchAll(URL_HOST)].map(([, h]) => h as string).filter((h) => !ALLOWED_HOSTS.has(h)).map((h) => `host not allowed: ${h}`),
  rawKeys: (doc) => RAW_KEY.filter((r) => r.test(doc)).map((r) => `raw key material: ${r.source}`),
  required: (doc, name) => (REQUIRED[name] ?? []).filter((s) => !doc.includes(s)).map((s) => `missing: ${s}`),
  planning: (doc) => doc.split('\n').filter((l) => PLANNING_REF.test(l)).map((l) => `local planning reference: ${l.trim().slice(0, 80)}`),
  // The cap is MAX_SUPPLY (13,2B); 12B is only MIGRATION_SUPPLY. A period inside `13.2B` is not followed by whitespace, so it does not split.
  oldCap: (doc) =>
    doc.split(SENTENCE).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => TWELVE_B.test(x) && CAP_WORD.test(x) && !CAP_ANCHOR.test(x)).map((x) => `12B as the cap: ${x}`),
  ptBr: (doc) => ptBr(doc),
  circular: (doc) => circularProblems(doc),
  forbidden: (doc) => doc.split('\n').filter((l) => FORBIDDEN.test(l)).map((l) => `forbidden term: ${l.trim().slice(0, 80)}`),
  stepRefs: (doc) =>
    [...doc.matchAll(STEP_REF)]
      .filter(([, list]) => (list as string).split(STEP_SEP).some((t) => !/^\d+$/.test(t) || Number(t) < 1 || Number(t) > RUNBOOK_LAST))
      .map(([m]) => `bad step reference: ${m}`),
  testNames: (doc) => [...new Set(doc.match(TEST_NAME) ?? [])].filter((t) => !TEST_SRC.includes(`function ${t}(`)).map((t) => `unknown test: ${t}`),
};
// v2 docs outside docs/launch, keyed by their path from wibx-v2/ (the name the rules receive), with the rules they run.
const OTHER_DOCS: Record<string, string[]> = {
  'packages/contracts/erc7730/README.md': ['required', 'ptBr', 'forbidden', 'stepRefs'],
  // No paths/hosts rules: the README cites badges and sites outside the allowlist on purpose.
  'README.md': ['addresses', 'rawKeys', 'required', 'planning', 'oldCap', 'ptBr', 'forbidden', 'stepRefs', 'testNames'],
};

const LABELS = ['**Goal:**', '**Command:**', '**Exit check:**', '**Sign-off:**'];
// MB reads the two fields of each item, then signs off.
const ITEM_LABELS = ['**What:**', '**How to confirm:**', '**Sign-off:**'];
// Sections are `### <kind> <n> — <title>`, numbered from `first`; a body ends at the next one or at a `## `
// section. With `last`, they must be exactly first..last.
function numbered(doc: string, kind: string, first: number, labels: string[], last?: number): string[] {
  const out = (doc.match(new RegExp(`^### ${kind}(?! \\d+ — ).*$`, 'gm')) ?? []).map((h) => `malformed heading: ${h}`);
  const parts = doc.split(new RegExp(`^### ${kind} (\\d+) — `, 'm'));
  if (parts.length === 1) out.push(`no ${kind}`);
  for (let k = 1; k < parts.length; k += 2) {
    const n = Number(parts[k]);
    const want = first + (k - 1) / 2;
    const body = (parts[k + 1] as string).split(/^## /m)[0] as string;
    if (n !== want) out.push(`${kind} ${n} out of order (expected ${want})`);
    for (const l of labels) if (!body.includes(l)) out.push(`${kind} ${n} lacks ${l}`);
  }
  const count = (parts.length - 1) / 2;
  if (last !== undefined && count !== last - first + 1) out.push(`${count} sections, expected ${kind} ${first} to ${kind} ${last}`);
  return out;
}
const stepProblems = (doc: string, last?: number): string[] => numbered(doc, 'Step', 1, LABELS, last);
const itemProblems = (doc: string, last?: number): string[] => numbered(doc, 'Item', 1, ITEM_LABELS, last);

// The RUNBOOK step map: the signer review of the root, the pre-built brake and the deploy, in this order (claims open
// at deploy, so nothing about the tree can be fixed afterwards), and the vault gate after the live check.
const ROOT_REVIEW_STEP = 9;
const BRAKE_STEP = 10;
const DEPLOY_STEP = 11;
const VAULT_GATE_STEP = 14;
// Step number and body (cut at the next `## `), split like numbered() does.
function steps(doc: string): Array<[number, string]> {
  const parts = doc.split(/^### Step (\d+) — /m);
  const out: Array<[number, string]> = [];
  for (let k = 1; k < parts.length; k += 2) out.push([Number(parts[k]), (parts[k + 1] as string).split(/^## /m)[0] as string]);
  return out;
}
// The vault go-live gate (Step 14), in the order CONTEXT fixes: CheckLive dies at the first vault write, so it runs first;
// the test withdraw proves the vault pays; the beneficiary is re-read on two providers; the lock is irreversible, so it is last.
// The expected beneficiary of the withdraw and of the lock is $BENEFICIARY, from the approved address table.
const VAULT_GATE = [
  '--sig "check()"',
  'cast calldata "withdraw(uint256,address)" "$AMOUNT_WEI" "$BENEFICIARY"',
  'ETH_RPC_URL="$RPC_A" cast call "$VAULT" "beneficiary()(address)"',
  'ETH_RPC_URL="$RPC_B" cast call "$VAULT" "beneficiary()(address)"',
  'cast calldata "lockBeneficiary(address)" "$BENEFICIARY"',
  // The lock freezes whatever beneficiary() is at execution, so the mechanical comparison comes after the lock's calldata and NONCE.
  '= "$BENEFICIARY" ] && echo EQUAL || echo DIFFERENT',
] as const;
// The expected beneficiary cannot come from the vault being signed: a withdraw or lock calldata line reading beneficiary() is circular.
const CIRCULAR = /cast calldata "(?:withdraw\(uint256,address\)|lockBeneficiary\(address\))"[^\n]*beneficiary\(\)/;
// Nor can any variable carry it (the next line's calldata would then look fine). The origin is pinned, not the variable name:
// the vault may be read on two providers, but only printed or compared with "$BENEFICIARY" on the same line, never captured,
// and every *BENEFICIARY variable takes its value from the approved config (BENEFICIARY_PIN), from NEW_BENEFICIARY or from a placeholder.
const VAULT_READ = /cast call[^\n]*beneficiary\(\)/;
const ENV_PREFIX = String.raw`(?:[A-Za-z_]+="[^"]*"\s+)*`;
const VAULT_READ_CALL = String.raw`cast call "\$VAULT" "beneficiary\(\)\(address\)"`;
const VAULT_READ_PRINTED = new RegExp(String.raw`^\s*${ENV_PREFIX}${VAULT_READ_CALL}\s*$`);
const VAULT_READ_COMPARED = new RegExp(String.raw`\[ "\$\(${ENV_PREFIX}${VAULT_READ_CALL}\)" = "\$BENEFICIARY" \]`, 'g');
const BENEFICIARY_ASSIGN = /\b(?:export\s+)?[A-Za-z_]*BENEFICIARY[A-Za-z_]*=([^\n]*)/gi;
const BENEFICIARY_SOURCES = [BENEFICIARY_PIN.slice(BENEFICIARY_PIN.indexOf('=') + 1), '"$NEW_BENEFICIARY"', '<EIP-55 address>'];
function circularProblems(text: string): string[] {
  // A backslash continuation and a line break right after `$(` or a backtick are one command.
  const joined = text.replace(/\\\n\s*/g, ' ').replace(/(\$\(|`)\s*\n\s*/g, '$1');
  const out: string[] = [];
  if (CIRCULAR.test(joined)) out.push('a calldata line derives the expected beneficiary from the vault');
  for (const line of joined.split('\n')) {
    const rest = line.replace(VAULT_READ_COMPARED, '');
    if (VAULT_READ.test(rest) && !VAULT_READ_PRINTED.test(rest)) out.push(`beneficiary() on the vault is captured: ${line.trim().slice(0, 80)}`);
  }
  for (const [, rhs] of joined.matchAll(BENEFICIARY_ASSIGN)) {
    if (!BENEFICIARY_SOURCES.some((src) => (rhs as string).startsWith(src))) out.push(`a BENEFICIARY variable is assigned from outside the pinned config read: ${(rhs as string).slice(0, 60)}`);
  }
  return out;
}
function vaultGateProblems(doc: string): string[] {
  const out: string[] = [];
  const all = steps(doc);
  const gate = all.find(([n]) => n === VAULT_GATE_STEP)?.[1] ?? '';
  let at = -1;
  for (const lit of VAULT_GATE) {
    const i = gate.indexOf(lit);
    if (i < 0) out.push(`Step ${VAULT_GATE_STEP} lacks ${lit}`);
    else if (i <= at) out.push(`Step ${VAULT_GATE_STEP} has ${lit} out of order`);
    else at = i;
  }
  out.push(...circularProblems(gate).map((p) => `Step ${VAULT_GATE_STEP}: ${p}`));
  // The lock is its own Safe tx: no Step that runs the deploy may even mention it.
  for (const [n, body] of all) if (body.includes('deploy:mainnet') && body.includes('lockBeneficiary')) out.push(`Step ${n} runs the deploy and mentions the lock`);
  return out;
}
// The first Step that rebuilds the root, pre-builds the brake on the predicted Migrator and runs the deploy must be
// 9, 10 and 11; the review warns that claims open at deploy, and the deploy is only ever resumed.
const ROOT_REVIEW = 'Root rebuilt (verify)';
const MIG_BRAKE = 'cast calldata "blockAccount(address)" "$MIG"';
function orderProblems(doc: string): string[] {
  const all = steps(doc);
  const out: string[] = [];
  for (const [lit, want] of [[ROOT_REVIEW, ROOT_REVIEW_STEP], [MIG_BRAKE, BRAKE_STEP], ['deploy:mainnet', DEPLOY_STEP]] as const) {
    const n = all.find(([, body]) => body.includes(lit))?.[0];
    if (n !== want) out.push(`the first Step with ${lit} is ${n ?? 'none'}, expected Step ${want}`);
  }
  const body = (n: number): string => all.find(([k]) => k === n)?.[1] ?? '';
  if (!body(ROOT_REVIEW_STEP).includes('Claims open at deploy')) out.push(`Step ${ROOT_REVIEW_STEP} lacks Claims open at deploy`);
  for (const lit of ['RESUME=1', 'Never cancel or replace']) if (!body(DEPLOY_STEP).includes(lit)) out.push(`Step ${DEPLOY_STEP} lacks ${lit}`);
  return out;
}
// Literals a given Step body must carry, not just the doc: every signer Step that runs repo code first pins the launch
// tag and diffs it against HEAD (CR-01); the MB items gate the Step that closes them (WR-05).
// The handler key challenge and the written commitment are signed before the root is approved: Step 4 closes them, Step 9 repeats the gate.
const BCH_SIGNED = 'Items 8 and 9 of `docs/launch/MB-CHECKLIST.md` are signed off';
// The STOP sentence of each gate, and the line it points at, pinned apart: a literal that occurs twice in its Step (the command and the bullet, a
// header and its paragraph) stays green when only the bullet with the STOP is deleted. Each entry below occurs once in its Step (STEP_ONCE).
const GATE_PINS: Array<[number, string]> = [
  [1, 'Any other value: STOP, and make the Safe again (with no handler or with the canonical one) before Step 7'],
  // The independent reads of the two signers go through their own provider, never the operator's RPC_A the Command block uses.
  [1, 'Two signers repeat the two `cast storage` reads above on their own `$MY_RPC` (`ETH_RPC_URL="$MY_RPC"` in place of `ETH_RPC_URL="$RPC_A"`, never the operator\'s provider) and write the values on the line "Handler slot (`$SAFE` / `$VSAFE`): ____ / ____" of the sign-off. Without it: STOP.'],
  [1, '\nHandler slot (`$SAFE` / `$VSAFE`): ____ / ____\n'],
  [1, 'Two signers repeat both `getOwners()` reads on their own `$MY_RPC` (never the operator\'s provider), compare both lists with the two owner tables of `docs/launch/GOVERNANCE.md` and sign the line "Owners compared (`$SAFE` / `$VSAFE`): ____ / ____" of the sign-off. Without it: STOP.'],
  [1, '\nOwners compared (`$SAFE` / `$VSAFE`): ____ / ____\n'],
  [1, OWNER_CODE_CMD],
  [1, OWNER_CODE_STOP],
  // The loop is the operator's read on RPC_A; the signers repeat it on their own provider and sign it, like the handler slot and the owner lists.
  [1, 'The signers do not accept an owner that is a contract (`docs/launch/GOVERNANCE.md`, section "Quorums").'],
  [1, 'Two signers repeat the owner `cast code` loop on their own `$MY_RPC` (redefine `owners` with `ETH_RPC_URL="$MY_RPC"` in its body, and put `ETH_RPC_URL="$MY_RPC"` in the loop in place of `ETH_RPC_URL="$RPC_A"`, never the operator\'s provider) and write the result on the line "Owner code (`$SAFE` / `$VSAFE`): ____ / ____" of the sign-off. Without it: STOP.'],
  [1, '\nOwner code (`$SAFE` / `$VSAFE`): ____ / ____\n'],
  [4, 'A person writes it in `packages/snapshot/contract-verdicts.json`'],
  [4, 'A reviewed verdict exists in `packages/snapshot/contract-verdicts.json` for every contract that will be in the tree, and every contract that cannot claim has its entry in `packages/snapshot/unredeemable.json`. The reviewer signs the two files; the generator of Step 5 is the machine check.'],
  [4, 'Without both: STOP.'],
  [5, 'treasury=… root=0x… manifest=0x… eoa=… eoa-7702=… contract=…`'],
  [5, 'The `manifest=0x…` value is the hash of the bytes of `packages/snapshot/out/$N/meta.json`, the file the deploy reads: the signers approve that value in Step 9.'],
  [5, 'The operator writes down the `manifest=0x…` value of the summary, and `cast keccak < packages/snapshot/out/$N/meta.json` prints the same value.'],
  [7, '`jq -r .manifestHash packages/contracts/script/config/1.json` prints the same value as `cast keccak < packages/snapshot/out/$N/meta.json` and as the `manifest=` of Steps 5 and 6. Different: STOP.'],
  [6, 'Exit code 0 and the line `OK block=$N leaves=… treeTotal=… treasury=… root=0x… manifest=0x…`.'],
  [6, 'The `manifest=0x…` on that line is equal to the one of Step 5. Different: STOP.'],
  [ROOT_REVIEW_STEP, "jq -r '.unredeemable[]' packages/snapshot/out/$N/meta.json"],
  [ROOT_REVIEW_STEP, 'The `.unredeemable` list of `meta.json` is equal to the addresses in `packages/snapshot/unredeemable.json`, and to the section "Unredeemable addresses" of `report.md`. No contract was removed from the tree without a reviewed verdict in `packages/snapshot/contract-verdicts.json`. Any difference: STOP.'],
  [ROOT_REVIEW_STEP, '| Deployer address | Manifest hash | When (UTC) |'],
  [ROOT_REVIEW_STEP, 'The "Manifest hash" column holds `OK` when the `cast keccak` value, the pin in `packages/contracts/script/config/1.json` and the `manifest=` of Steps 5 and 6 are equal. Without both, Step 10 does not start.'],
  [ROOT_REVIEW_STEP, 'Without both: STOP, no root approval and no deploy.'],
  [ROOT_REVIEW_STEP, '\n' + TAG_DIFF + '\n'],
  [ROOT_REVIEW_STEP, 'Otherwise the code that `verify` runs is not the accepted code: STOP before running it.'],
  [BRAKE_STEP, '\n' + TAG_DIFF + '\n'],
  [BRAKE_STEP, 'Otherwise: STOP, do not trust the `SafeTxHash` output.'],
  [13, '\n' + TAG_DIFF + '\n'],
  [13, 'Otherwise `CheckLive` is not the accepted code: STOP before running it.'],
  // The new destination needs the same proof before setBeneficiary, and the pinned one the sign and verify procedure before the lock.
  [VAULT_GATE_STEP, 'Without it, no `setBeneficiary`.'],
  [VAULT_GATE_STEP, 'The owner of the key signs it on their own Ledger (`cast wallet sign --ledger "<challenge>"`) and returns the signature over a separate channel. Each signer runs `cast wallet verify --address "$BENEFICIARY" "<challenge>" "<signature>"` and sees the verification pass.'],
];
const STEP_MUST: Array<[number, string]> = [
  ...GATE_PINS,
  [4, BCH_SIGNED],
  [ROOT_REVIEW_STEP, BCH_SIGNED],
  // A new exclusion at N always breaks the snapshot tests, and its fix-forward needs a full new acceptance (WR-01).
  [4, 'A new address always fails it'],
  [4, 'complete new acceptance'],
  // The vault owner list is pinned from the accepted signer table, never read from the Safe it is meant to check (the simulation compares the two).
  [7, 'never read from `$VSAFE`'],
  // The deploy recovery: the refusals the scripts print and the order of rehearse and finalize (a draft is the only record of the broadcast).
  [DEPLOY_STEP, 'RESUME=1 refused'],
  [DEPLOY_STEP, 'a `draft: …` line'],
  [DEPLOY_STEP, 'already exists; it is never overwritten'],
  [DEPLOY_STEP, 'Do not run `rehearse` or `ci` until `finalize` succeeded'],
  // The guard of rehearse and ci blocks only a recorded broadcast without the final file; a draft alone (declined signing) does not.
  [DEPLOY_STEP, 'refuse with `unfinalized mainnet broadcast` only when `broadcast/Deploy.s.sol/1/run-latest.json` exists without `deployments/1.json`; finalize it (`RESUME=1`)'],
  [DEPLOY_STEP, 'A draft alone, left by a declined Ledger signing, does not block them.'],
  // The refusals of finalize about the old token come after the three CREATEs are confirmed: escalate, never resume, keep the draft.
  [DEPLOY_STEP, "is not the Migrator's OLD() on chain"],
  [DEPLOY_STEP, 'is missing or not a 0x address of 40 hex digits'],
  [DEPLOY_STEP, 'do not delete the draft'],
  // An orphan draft is only the case with no run-latest.json: a recorded broadcast is real (never remove the draft), the
  // nonce is read on the pending block, the three CREATEs have no code, and a moved nonce without run-latest.json is an escalation.
  [DEPLOY_STEP, 'exists only when `packages/contracts/broadcast/Deploy.s.sol/1/run-latest.json` does not exist'],
  [DEPLOY_STEP, 'If `run-latest.json` exists and `deployments/1.json` does not, it is a real broadcast: STOP, escalate, never remove the draft or the `broadcast/Deploy.s.sol/1/` folder'],
  [DEPLOY_STEP, 'cast nonce "$DEPLOYER" --block pending` (not `latest`'],
  [DEPLOY_STEP, 'still equals the `deployerNonce` of `packages/contracts/script/config/1.json`'],
  [DEPLOY_STEP, 'none of the three predicted CREATE addresses has code'],
  [DEPLOY_STEP, 'Only then may the draft be removed by hand or simply overwritten by the next deploy'],
  [DEPLOY_STEP, 'STOP and escalate: `RESUME=1` cannot run without `run-latest.json`'],
  [DEPLOY_STEP, 'the nonce pin in `Deploy.s.sol` is what prevents a second broadcast'],
  // A live set with no run-latest.json cannot be resumed: the brake comes first, as in the recovery section.
  [DEPLOY_STEP, ORPHAN_LIVE],
  [DEPLOY_STEP, RL_STEP11],
  // The offline copy of the gitignored draft.
  [DEPLOY_STEP, 'copy `deployments/drafts/1-<n>.json` offline'],
  // A well-formed pending nonce is not proof of truth: the deployer nonce is read on a second provider before the broadcast.
  [7, 'is not proof of truth'],
  [DEPLOY_STEP, 'ETH_RPC_URL="$RPC_B" cast nonce "$DEPLOYER" --block pending'],
  // The Step points to the section that decides between resuming and abandoning an interrupted deploy.
  [DEPLOY_STEP, 'section "Recovering an interrupted deploy"'],
  // The rehearsal refuses to run over a recorded broadcast without the final file, so Step 8 says so and what to do.
  [8, 'unfinalized mainnet broadcast'],
  [12, '`.gitignore` ignores `broadcast/*/31337/`, `deployments/drafts/` and `deployments/dry-run/`'],
  // The descriptor check of the vault calls is not the control of the vault Safe path (SafeTxHash is).
  [16, 'the Ledger shows hashes and not the beneficiary'],
  [16, 'SafeTxHash'],
  [18, 'Items 5, 6 and 7 of `docs/launch/MB-CHECKLIST.md` are signed off'],
  // Decisions the code cannot make are owner gates before the deploy; the docs never state them as decided.
  [ROOT_REVIEW_STEP, 'Every row of the section "Owner decisions" is signed by the owner'],
  [ROOT_REVIEW_STEP, STEP9_AMOUNTS],
  [ROOT_REVIEW_STEP, STEP9_NA],
  [ROOT_REVIEW_STEP, STEP9_BLANK],
  [4, DROP_OWNER],
  [4, DROP_ROW_STEP4],
  [ROOT_REVIEW_STEP, TAG_OK],
  [BRAKE_STEP, TAG_OK],
  [13, TAG_OK],
  // The signers approve the bytes the deploy reads, so each Step that produces, rebuilds, pins or reviews meta.json carries its hash.
  [7, '"manifestHash":'],
  // The signer who does not operate compares what verify prints with the pin of the launch tag, besides root and treeTotal.
  [ROOT_REVIEW_STEP, 'the `manifest=` that `verify` prints is equal to the `manifestHash` of `packages/contracts/script/config/1.json`'],
  // CheckLive proves the exact blocked set only as far as the provider's logs reach, so the event counts are read on a second provider.
  [13, 'the exact set of blocked accounts'],
  [13, 'a second provider'],
  // The counts have an expected relation and a rule for a failed read: a provider that caps eth_getLogs prints fewer numbers, and two providers on one upstream agree on a wrong one.
  [13, "jq '.excluded | length' packages/snapshot/out/$N/meta.json"],
  [13, 'The four counts are equal across the two providers (the first equals the third, the second equals the fourth), and the `Blocked` count is at least `E`.'],
  // The event counts take the capture form of the Migrated count: a failed read prints `read failed`, never a number, and the block defines or checks every variable it uses.
  [13, EVENT_VARS],
  [13, EVENT_CMD],
  [13, EVENT_TYPE],
  [13, EVENT_STOP],
  [13, 'A difference between the providers, or a `Blocked` count below `E`, means that a provider hides logs, which `CheckLive` alone cannot see: STOP and escalate, and do not sign the go-live.'],
  // A contract new at N gets a reviewed verdict before the generator runs (it refuses without one), and the signers read the dropped list in meta.json.
  [5, 'has no verdict in contract-verdicts.json'],
  // The fallback handler slot of both Safes is read and signed before anything irreversible.
  [1, 'cast storage "$SAFE" "$(cast keccak fallback_manager.handler.address)"'],
  [1, 'cast storage "$VSAFE" "$(cast keccak fallback_manager.handler.address)"'],
  // The owners of both Safes are compared with the accepted tables and signed before anything irreversible.
  [1, 'comm -12 <(owners "$SAFE") <(owners "$VSAFE")'],
  // The beneficiary key signs a challenge that every signer verifies before the lock, and the same for a new destination before setBeneficiary.
  // The two Step 14 literals are distinct: the paragraph of the change carries its own, so deleting only that paragraph still fails.
  // A bare `proof of control` would be a substring of every sentence that names it (the removal case would then flag them all), so the Exit check pins its STOP sentence.
  [VAULT_GATE_STEP, 'Without the proof of control: STOP, never lock.'],
  [VAULT_GATE_STEP, 'cast wallet verify --address "$NEW_BENEFICIARY"'],
  [VAULT_GATE_STEP, CHALLENGE_TEMPLATE],
  [VAULT_GATE_STEP, CHALLENGE_NO_0X],
  [VAULT_GATE_STEP, CHALLENGE_NEW],
  [VAULT_GATE_STEP, LOCK_PROOF],
  [4, VERDICT_FIXFWD],
];
// The operator acts on these lines, so the RUNBOOK names each and the scripts still print each. A prefix is the static
// text of a message up to its first `$`.
const DEPLOY_MESSAGES = [
  'RESUME=1 needs a previous mainnet broadcast',
  'RESUME=1 refused: cannot name the draft of the broadcast in',
  'does not match the recorded broadcast',
  'a mainnet broadcast already exists',
  'already exists; never broadcast twice',
  'already exists; it is never overwritten',
  'does not hold exactly 3 CREATE transactions',
  'is not ReserveVault, WBX, Migrator',
  'was not sent by the deployer of',
  'are not consecutive',
  'draft: the oldToken in',
  'unfinalized mainnet broadcast',
] as const;
// The refusals of the preflight (Deploy.s.sol) and of the live check (CheckLive.s.sol) that come from the pinned meta.json: the
// operator needs the action for each, and each must still be declared in the code.
const ARTIFACT_ERRORS = ['ManifestHashMismatch', 'SnapshotBlockInvalid', 'SnapshotBlockHashMismatch', 'UnexpectedBlockedAccount', 'IncompleteBlockedLogs'] as const;
function stepLiteralProblems(doc: string): string[] {
  const all = steps(doc);
  return STEP_MUST.filter(([n, lit]) => !(all.find(([k]) => k === n)?.[1] ?? '').includes(lit)).map(([n, lit]) => `Step ${n} lacks ${lit}`);
}

// Step 7 only simulates: it reads the nonce and no Safe owner, so it never carries a contract read (the Safe owners come
// from the acceptance table, and the simulation compares them with the chain).
const STEP7_FORBIDDEN = ['getOwners', 'cast call'];
function step7ReadProblems(doc: string): string[] {
  const body = steps(doc).find(([k]) => k === 7)?.[1] ?? '';
  return STEP7_FORBIDDEN.filter((lit) => body.includes(lit)).map((lit) => `Step 7 has ${lit}`);
}

// The template of Step 7 lists every key of the committed config, read from the file: a key added to the pin cannot be left out of the doc.
function configKeyProblems(doc: string): string[] {
  const body = steps(doc).find(([k]) => k === 7)?.[1] ?? '';
  const keys = Object.keys(JSON.parse(readFileSync(new URL('packages/contracts/script/config/1.json', ROOT), 'utf8')) as Record<string, unknown>);
  return keys.filter((k) => !body.includes(`"${k}":`)).map((k) => `Step 7 lacks the key ${k}`);
}

const read = (name: string): string => readFileSync(new URL(`docs/launch/${name}`, ROOT), 'utf8');
const readAt = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');
// One line per failure (tap-flat).
const flat = (problems: string[]): string => problems.join('; ');

describe('launch docs', () => {
  it('DOCS is all of CANON', () => {
    expect([...DOCS].sort().join()).toBe([...CANON].sort().join());
  });
});

describe.each(DOCS)('docs/launch/%s', (name) => {
  it.each(Object.keys(RULES))('passes the %s rule', (rule) => {
    expect(flat((RULES[rule] as (doc: string, name: string) => string[])(read(name), name))).toBe('');
  });
});

describe.each(Object.entries(OTHER_DOCS))('%s', (path, rules) => {
  it.each(rules)('passes the %s rule', (rule) => {
    expect(flat((RULES[rule] as (doc: string, name: string) => string[])(readAt(path), path))).toBe('');
  });
});

describe('RUNBOOK.md', () => {
  it('every Step has Goal, Command, Exit check and Sign-off, numbered exactly 1..18', () => {
    expect(flat(stepProblems(read('RUNBOOK.md'), RUNBOOK_LAST))).toBe('');
  });
  it('Step 14 orders CheckLive, the test withdraw, the beneficiary on two providers and the lock, and no deploy Step locks', () => {
    expect(flat(vaultGateProblems(read('RUNBOOK.md')))).toBe('');
  });
  it('the signer review (Step 9) and the pre-built brake (Step 10) come before the deploy (Step 11), which says RESUME=1 and Never cancel or replace', () => {
    expect(flat(orderProblems(read('RUNBOOK.md')))).toBe('');
  });
  it('Step 7 reads no Safe owner from the chain (no getOwners, no cast call)', () => {
    expect(flat(step7ReadProblems(read('RUNBOOK.md')))).toBe('');
  });
  it('Step 7 lists every key of config/1.json', () => {
    expect(flat(configKeyProblems(read('RUNBOOK.md')))).toBe('');
  });
  it('each Step carries the literals its gate depends on (MB items in Steps 4 and 18, the launch tag check in Steps 9, 10 and 13)', () => {
    expect(flat(stepLiteralProblems(read('RUNBOOK.md')))).toBe('');
  });
});

describe('deploy recovery', () => {
  it('every recovery message is still printed by the deploy scripts', () => {
    const code = ['deploy.sh', 'deploy-lib.sh', 'rehearse.sh'].map((f) => readAt(`packages/contracts/script/${f}`)).join('\n');
    expect(DEPLOY_MESSAGES.filter((m) => !code.includes(m)).join('; ')).toBe('');
  });
  it('the RUNBOOK names every recovery message', () => {
    const doc = read('RUNBOOK.md');
    expect(DEPLOY_MESSAGES.filter((m) => !doc.includes(m)).join('; ')).toBe('');
  });
});

describe('artifact refusals', () => {
  it('the generator still refuses a contract without a verdict with the message the RUNBOOK quotes', () => {
    expect(readAt('packages/snapshot/src/verdicts.ts').includes('has no verdict in contract-verdicts.json')).toBe(true);
  });
  it('every artifact refusal is still declared by the preflight or by CheckLive', () => {
    const code = ['Deploy.s.sol', 'CheckLive.s.sol'].map((f) => readAt(`packages/contracts/script/${f}`)).join('\n');
    expect(ARTIFACT_ERRORS.filter((e) => !code.includes(`error ${e}(`)).join('; ')).toBe('');
  });
  it('the RUNBOOK names every artifact refusal', () => {
    const doc = read('RUNBOOK.md');
    expect(ARTIFACT_ERRORS.filter((e) => !doc.includes(e)).join('; ')).toBe('');
  });
});

describe('MB-CHECKLIST.md', () => {
  it('every Item has What and How to confirm, then Sign-off, numbered exactly 1..9', () => {
    expect(flat(itemProblems(read('MB-CHECKLIST.md'), MB_LAST))).toBe('');
  });
});

type Field = { name: string; type: string };
type TypedData = { types: Record<string, Field[]>; primaryType: string; domain: Record<string, unknown>; message: Record<string, unknown> };

// A `## ` section, from its heading to the next one.
const section = (doc: string, heading: string): string => doc.split(/^## /m).find((s) => s.startsWith(heading)) ?? '';
// The first json fence: the SafeTx typed data signers pass to `cast wallet sign --data --from-file`.
// viem needs uint values as bigint; the file keeps JSON numbers, as cast reads them.
function typedData(text: string): TypedData {
  const t = JSON.parse(/```json\n([\s\S]*?)```/.exec(text)?.[1] ?? 'null') as TypedData;
  const big = (fields: Field[], o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fields.find((f) => f.name === k)?.type.startsWith('uint') ? BigInt(v as number) : v]));
  return { ...t, domain: big(t.types.EIP712Domain as Field[], t.domain), message: big(t.types[t.primaryType] as Field[], t.message) };
}
const templateHashes = (t: TypedData): typeof VECTOR => ({
  domain: hashDomain({ domain: t.domain, types: t.types } as never),
  message: hashStruct({ data: t.message, primaryType: t.primaryType, types: t.types } as never),
  safeTxHash: hashTypedData(t as never),
});
const example = (): string => section(read('SAFE-SIGNING.md'), 'Verifiable example');
// The signing tool's source: its errors are read from it, never retyped (the guide must explain every refusal).
const TOOL_SRC = readFileSync(new URL('packages/contracts/script/SafeTxHash.s.sol', ROOT), 'utf8');
const TOOL_ERRORS = [...TOOL_SRC.matchAll(/\berror (\w+)\(/g)].map(([, e]) => e as string);
function safeTxHashErrorProblems(doc: string): string[] {
  if (TOOL_ERRORS.length === 0) return ['no errors read from SafeTxHash.s.sol'];
  return TOOL_ERRORS.filter((e) => !doc.includes(e)).map((e) => `not in the doc: ${e}`);
}

// The vault example is tied to the committed rehearsal (CI's drift check keeps these files stable), so its
// addresses cannot go stale like the old practice address did.
const REHEARSAL = JSON.parse(readFileSync(new URL('packages/contracts/deployments/31337.json', ROOT), 'utf8')) as Record<string, string>;
const REHEARSAL_SRC = readFileSync(new URL('packages/contracts/script/VaultRehearsal.s.sol', ROOT), 'utf8');
const vaultAbi = parseAbi([
  'function withdraw(uint256 amount, address expectedBeneficiary)',
  'function setBeneficiary(address newBeneficiary)',
  'function lockBeneficiary(address expectedBeneficiary)',
  'function transferOwnership(address newOwner)',
]);
const VAULT_OPS: Hex[] = [
  // WITHDRAW = 1_000e18 in VaultRehearsal.s.sol, paid to the original beneficiary of deployments/31337.json.
  encodeFunctionData({ abi: vaultAbi, functionName: 'withdraw', args: [10n ** 21n, REHEARSAL.beneficiary as Address] }),
  encodeFunctionData({ abi: vaultAbi, functionName: 'setBeneficiary', args: [constant('NEW_BENEFICIARY', REHEARSAL_SRC) as Address] }),
  // The rehearsal locks after setBeneficiary, so the expected one is the new beneficiary.
  encodeFunctionData({ abi: vaultAbi, functionName: 'lockBeneficiary', args: [constant('NEW_BENEFICIARY', REHEARSAL_SRC) as Address] }),
  encodeFunctionData({ abi: vaultAbi, functionName: 'transferOwnership', args: [constant('NEW_OWNER', REHEARSAL_SRC) as Address] }),
  encodeFunctionData({ abi: vaultAbi, functionName: 'transferOwnership', args: [zeroAddress] }),
];
// Every data and safeTxHash viem derives for the vault Safe and the vault (chainId 1, nonce 0) must be in the section.
function vaultExampleProblems(doc: string): string[] {
  const ex = section(doc, 'Vault example');
  const model = section(doc, 'Verifiable example');
  // Without the model there is nothing to hash (and the self-check must not throw on a doc mid-rewrite).
  if (!model.includes('```json\n')) return ['no json template in the Verifiable example'];
  const tpl = typedData(model);
  const want = [REHEARSAL.vaultSafe as string, REHEARSAL.reserveVault as string];
  for (const data of VAULT_OPS) {
    // The doc's JSON is parsed at runtime and its `types` map is not viem's literal-keyed one, so this is the one cast (via unknown: the shapes do not overlap).
    const hash = hashTypedData({
      ...tpl,
      domain: { ...tpl.domain, verifyingContract: REHEARSAL.vaultSafe },
      message: { ...tpl.message, to: REHEARSAL.reserveVault, data },
    } as unknown as TypedDataDefinition);
    want.push(data, hash);
  }
  return want.filter((v) => !ex.includes(v)).map((v) => `not in the vault example: ${v}`);
}

describe('SAFE-SIGNING.md', () => {
  it('the EIP-712 template hashes to the vector, and the section states its Domain, Message and safeTxHash', () => {
    const ex = example();
    expect(templateHashes(typedData(ex))).toEqual(VECTOR);
    expect(flat(Object.values(VECTOR).filter((h) => !ex.includes(h)).map((h) => `not in the section: ${h}`))).toBe('');
  });
  it('the tool names neither MultiSendCallOnly nor MultiSend (operation 0 only)', () => {
    const tool = TOOL_SRC.toLowerCase();
    expect(flat([CALL_ONLY, MULTI_SEND].filter((a) => tool.includes(a.toLowerCase())).map((a) => `tool names ${a}`))).toBe('');
  });
  it('the vault example quotes the data and safeTxHash viem derives from deployments/31337.json', () => {
    expect(flat(vaultExampleProblems(read('SAFE-SIGNING.md')))).toBe('');
  });
  it('quotes every error SafeTxHash.s.sol declares', () => {
    expect(flat(safeTxHashErrorProblems(read('SAFE-SIGNING.md')))).toBe('');
  });
  // A template the hash check cannot tell apart from the vector gives no protection.
  it.each([
    ['the nonce', '"nonce": 0', '"nonce": 1'],
    ['the chainId (31337, Pitfall 1)', '"chainId": 1,', '"chainId": 31337,'],
  ])('a template with %s changed does not hash to the vector', (_label, from, to) => {
    const ex = example();
    expect(ex.includes(from) && templateHashes(typedData(ex.replace(from, to))).safeTxHash !== VECTOR.safeTxHash).toBe(true);
  });
});

// The announcement text: the en section has Part A and Part B and the legacy token, names no other address, and
// carries every {{UPPER_SNAKE}} placeholder the operator fills in RUNBOOK Step 2 and Step 18 (never in the repo).
const PARTS = ['### Part A — ', '### Part B — '];
const PLACEHOLDER = /\{\{[A-Z_]+\}\}/g;
const PLACEHOLDERS = '{{MIGRATOR}} {{N_DATE}} {{N}} {{OFFICIAL_CHANNELS}} {{ROOT}} {{SAFE}} {{SITE_URL}} {{VAULT}} {{WBX}}';
const setOf = (re: RegExp, text: string): string => [...new Set(text.match(re) ?? [])].sort().join(' ');
function announcementProblems(doc: string): string[] {
  const out: string[] = [];
  const en = section(doc, 'en\n');
  for (const p of [...PARTS, LEGACY_TOKEN]) if (!en.includes(p)) out.push(`en lacks ${p.trim()}`);
  if (setOf(ADDRESS, en) !== LEGACY_TOKEN) out.push('en names an address other than the legacy token');
  if (setOf(PLACEHOLDER, en) !== PLACEHOLDERS) out.push(`en placeholders differ: ${setOf(PLACEHOLDER, en)}`);
  return out;
}
// Applies `f` to the en section only.
const inEn = (f: (en: string) => string): string => {
  const [head, en] = read('ANNOUNCEMENT.md').split('\n## en\n') as [string, string];
  return `${head}\n## en\n${f(en)}`;
};

describe('ANNOUNCEMENT.md', () => {
  it('en has Part A and Part B and the legacy token, with the expected placeholders and no other address', () => {
    expect(flat(announcementProblems(read('ANNOUNCEMENT.md')))).toBe('');
  });
});

const gate14 = (lits: readonly string[]): string => `### Step 14 — t\n${lits.join('\n')}\n`;
// The real gate with one extra line before the lock calldata.
const withLine = (line: string): string => gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], line, VAULT_GATE[4], VAULT_GATE[5]]);
const step = (n: number, signOff = true): string =>
  `### Step ${n} — t\n**Goal:** g\n**Command:**\n    c\n**Exit check:** x\n${signOff ? '**Sign-off:** Who: ____\n' : ''}`;
const item = (n: number, signOff = true): string =>
  `### Item ${n} — t\n**What:** o\n**How to confirm:** c\n${signOff ? '**Sign-off:** MB: ____  WiBX: ____\n' : ''}`;
// Steps 9, 10 and 11 with the given bodies, for the order rule.
const STEP_9 = `${ROOT_REVIEW}\nClaims open at deploy`;
const STEP_11 = 'deploy:mainnet\nRESUME=1\nNever cancel or replace';
const ordered = (s9: string, s10: string, s11: string): string => `### Step 9 — t\n${s9}\n### Step 10 — t\n${s10}\n### Step 11 — t\n${s11}\n`;

// Each rule must reject a known-bad sample: a rule that never fires gives no protection.
const BAD: Array<[string, (doc: string) => string[], string]> = [
  ['a lowercase address', (d) => RULES.addresses!(d, 'x.md'), 'Cold 1 0x8ce13c17b9c9cae9193538dc2a64ca7be07e2c00'],
  ['a missing repo path', (d) => RULES.paths!(d, 'x.md'), 'run packages/snapshot/src/missing.ts now'],
  ['a missing script path', (d) => RULES.paths!(d, 'x.md'), 'forge script script/Missing.s.sol'],
  ['a non-canonical launch doc', (d) => RULES.paths!(d, 'x.md'), 'see docs/launch/OTHER.md'],
  ['an unknown host', (d) => RULES.hosts!(d, 'x.md'), 'curl https://eth-mainnet.example.com/v2/k'],
  ['the raw-key flag', (d) => RULES.rawKeys!(d, 'x.md'), 'cast send --private-key 0x01'],
  ['a key env name', (d) => RULES.rawKeys!(d, 'x.md'), 'export DEPLOYER_PRIVATE_KEY=1'],
  ['a bare mnemonic flag', (d) => RULES.rawKeys!(d, 'x.md'), 'cast wallet import --mnemonic "w"'],
  ['a missing required literal', (d) => RULES.required!(d, 'RUNBOOK.md'), 'no addresses here'],
  ['a Step without Sign-off', stepProblems, step(1, false)],
  ['a skipped Step number', stepProblems, step(1) + step(3)],
  ['a malformed Step heading', stepProblems, `${step(1)}### Step 2 - wrong dash\n`],
  ['a doc with no Step', stepProblems, '# title only\n'],
  ['steps that stop before the last one', (d) => stepProblems(d, 2), step(1)],
  ['steps past the last one', (d) => stepProblems(d, 1), step(1) + step(2)],
  ['an Item without Sign-off', itemProblems, item(1, false)],
  ['a skipped Item number', itemProblems, item(1) + item(3)],
  ['Items numbered from 0', itemProblems, item(0) + item(1)],
  ['an Item without How to confirm', itemProblems, '### Item 1 — t\n**What:** o\n**Sign-off:** MB: ____  WiBX: ____\n'],
  ['an en section that drops a placeholder', announcementProblems, inEn((en) => en.replaceAll('{{SAFE}}', 'the Safe'))],
  ['an en section that drops the vault placeholder', announcementProblems, inEn((en) => en.replaceAll('{{VAULT}}', 'the vault'))],
  ['an en section with a different address', announcementProblems, inEn((en) => `${en}\n${COLD_1}\n`)],
  ['an announcement without the en section', announcementProblems, inEn(() => '').replace('\n## en\n', '\n')],
  ['a contract guide without the two calls by the contract', (d) => RULES.required!(d, 'CONTRACT-HOLDERS.md'), REQUIRED['CONTRACT-HOLDERS.md']!.filter((r) => r !== 'the contract itself must call both').join('\n')],
  ['a checklist without the Cold 1', (d) => RULES.required!(d, 'MB-CHECKLIST.md'), REQUIRED['MB-CHECKLIST.md']!.filter((r) => r !== COLD_1).join('\n')],
  ['a runbook without the sink', (d) => RULES.required!(d, 'RUNBOOK.md'), read('RUNBOOK.md').replaceAll(SINK, '')],
  ['a runbook quoting another Safe proxy codehash', (d) => RULES.required!(d, 'RUNBOOK.md'),
    read('RUNBOOK.md').replaceAll('0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c', `0x${'00'.repeat(32)}`)],
  ['a runbook without the 13.2B cap its CI paragraph promises', (d) => RULES.required!(d, 'RUNBOOK.md'), read('RUNBOOK.md').replaceAll('13.2B', '')],
  ['a governance doc quoting another guard slot', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8', `0x${'00'.repeat(32)}`)],
  ['a governance acceptance that drops the vault section', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('and the "Reserve vault" section (including the emergency brake', 'and x')],
  ['a governance doc without the powers table', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('## Powers and quorums', '## x')],
  ['a governance doc without the reimbursement section', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('## PoolManager reimbursement', '## x')],
  ['a vault gate that locks before reading RPC_B', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[4], VAULT_GATE[3], VAULT_GATE[5]])],
  ['a vault gate without the last-moment EQUAL comparison', vaultGateProblems, gate14(VAULT_GATE.filter((_, i) => i !== 5))],
  ['a vault gate that compares before the lock calldata', vaultGateProblems, gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], VAULT_GATE[5], VAULT_GATE[4]])],
  ['a vault gate without the test withdraw', vaultGateProblems, gate14(VAULT_GATE.filter((_, i) => i !== 1))],
  ['a vault gate that reads the expected beneficiary from the vault', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], `${VAULT_GATE[4]} "$(cast call "$VAULT" "beneficiary()(address)")"`, VAULT_GATE[5]])],
  // The assignment may sit on a line of its own, apart from the calldata line (multi-line aware).
  ['a vault gate that assigns BENEFICIARY from the vault on the line before the lock calldata', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3],
      `BENEFICIARY="$(ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "beneficiary()(address)")"\nDATA="$(${VAULT_GATE[4]})"`, VAULT_GATE[5]])],
  ['a vault gate that assigns the expected beneficiary over several lines', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3],
      `export BENEFICIARY="$(\n  ETH_RPC_URL="$MY_RPC" cast call "$VAULT" \\\n  "beneficiary()(address)"\n)"\n${VAULT_GATE[4]}`, VAULT_GATE[5]])],
  ['a signing guide that assigns NEW_BENEFICIARY from the vault', (d) => RULES.circular!(d, 'x.md'),
    'NEW_BENEFICIARY="$(cast call "$VAULT" "beneficiary()(address)")"\nDATA="$(cast calldata "setBeneficiary(address)" "$NEW_BENEFICIARY")"'],
  // The origin is pinned, not the variable name: any capture of beneficiary() that is not the comparison, and any other source of *BENEFICIARY.
  ['a vault gate that renames the variable (EXPECTED_BENEFICIARY)', vaultGateProblems,
    withLine('EXPECTED_BENEFICIARY="$(cast call "$VAULT" "beneficiary()(address)")"')],
  ['a vault gate that assigns a lowercase variable', vaultGateProblems, withLine('beneficiary=$(cast call "$VAULT" "beneficiary()(address)")')],
  ['a vault gate that reads the vault into a neutral variable and copies it', vaultGateProblems,
    withLine('OUT=$(cast call "$VAULT" "beneficiary()(address)"); BENEFICIARY=$OUT')],
  ['a vault gate that reads the vault into a neutral variable on its own line', vaultGateProblems,
    withLine('OUT="$(ETH_RPC_URL="$MY_RPC" cast call "$VAULT" "beneficiary()(address)")"\nDATA="$(cast calldata "lockBeneficiary(address)" "$OUT")"')],
  ['a vault gate that captures the read in backticks', vaultGateProblems, withLine('X=`cast call "$VAULT" "beneficiary()(address)"`')],
  ['a vault gate that pipes the read into a variable through a subshell', vaultGateProblems,
    withLine('export BENEFICIARY="$(cast call "$VAULT" "beneficiary()(address)" | cut -d" " -f1)"')],
  ['a vault gate that hardcodes the expected beneficiary', vaultGateProblems, withLine('export BENEFICIARY=0xC1AB0c708aA638aD492D99383217C033f0eeaB95')],
  ['a signing guide that renames the new destination', (d) => RULES.circular!(d, 'x.md'), 'export EXPECTED_BENEFICIARY="$(cast call "$VAULT" "beneficiary()(address)")"'],
  // The Step 14 literals are full command lines, argument included.
  ['a vault gate whose test withdraw takes another beneficiary', vaultGateProblems,
    gate14([VAULT_GATE[0], 'cast calldata "withdraw(uint256,address)" "$AMOUNT_WEI" "$X"', VAULT_GATE[2], VAULT_GATE[3], VAULT_GATE[4], VAULT_GATE[5]])],
  ['a vault gate whose lock takes another beneficiary', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], 'cast calldata "lockBeneficiary(address)" "$X"', VAULT_GATE[5]])],
  ['a vault gate whose lock takes no argument', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], 'cast calldata "lockBeneficiary()"', VAULT_GATE[5]])],
  ['a deploy Step that also locks', vaultGateProblems, `### Step 11 — t\ndeploy:mainnet\nlockBeneficiary\n${gate14(VAULT_GATE)}`],
  ['a vault example with another safeTxHash', vaultExampleProblems,
    read('SAFE-SIGNING.md').replaceAll('0xfb9b9297258bbfdca69e75f423756817e61d5216647e2e8994d67217bd4fca57', `0x${'00'.repeat(32)}`)],
  // The three pre-phase sentences, verbatim (literals, so the samples survive the fix).
  ['a governance closing sentence that caps the supply at 12B', (d) => RULES.oldCap!(d, 'x.md'),
    'Como `Σdropped` e `Σdestroyed` ficam de fora da árvore, a rodada 2 nunca cunha mais que as sobras da rodada 1 e o `totalSupply` nunca passa de 12B.'],
  ['a Core Value that caps the supply at 12B', (d) => RULES.oldCap!(d, 'x.md'),
    'Todo holder legítimo do snapshot consegue migrar exatamente o que tinha, de forma atômica e segura, sem que o `totalSupply` do token novo jamais passe de 12B e sem que a carteira do hacker ou qualquer endereço bloqueado consiga extrair valor.'],
  ['a Supply constraint that caps the supply at 12B', (d) => RULES.oldCap!(d, 'x.md'), '- **Supply**: `totalSupply` ≤ 12B sempre; tesouraria + soma da árvore = 12B exatos'],
  // Variants a narrower rule let through: PT-BR verbs, English and numeric spellings, an anchor word nearby, a hard-wrapped line.
  ['a local UAT citation', (d) => RULES.planning!(d, 'x.md'), 'fecha o teste 1 do 06-UAT'],
  ['a requirement ID', (d) => RULES.planning!(d, 'x.md'), 'como pede o LNCH-03'],
  ['orchestrator wording', (d) => RULES.planning!(d, 'x.md'), 'foi uma decisão do orquestrador'],
  ['a user confirmation', (d) => RULES.planning!(d, 'x.md'), 'pendente de confirmação do usuário'],
  ['a locked phase decision', (d) => RULES.planning!(d, 'x.md'), 'A decisão travada da fase é recusar'],
  ['a Portuguese verb (exceder)', (d) => RULES.oldCap!(d, 'x.md'), 'O totalSupply não pode exceder 12B.'],
  ['the English spelling (12 billion cap)', (d) => RULES.oldCap!(d, 'x.md'), 'The supply cap is 12 billion tokens.'],
  ['the dotted number as the teto', (d) => RULES.oldCap!(d, 'x.md'), 'O teto do supply é 12.000.000.000 WBX.'],
  ['the underscored number as the cap', (d) => RULES.oldCap!(d, 'x.md'), 'cap: 12_000_000_000e18'],
  ['a bare "migração" next to the stale cap', (d) => RULES.oldCap!(d, 'x.md'), 'O totalSupply nunca passa de 12B durante a migração.'],
  ['a hard-wrapped stale cap', (d) => RULES.oldCap!(d, 'x.md'), 'O supply máximo é\n12B no total.'],
  // pt-BR outside a block: accents, unaccented function words, an accent in code, a block where none is allowed,
  // an unbalanced marker and the old shell names.
  ['an accented prose line', (d) => RULES.ptBr!(d, 'x.md'), 'Este documento é o go-live'],
  ['Portuguese function words without accents', (d) => RULES.ptBr!(d, 'x.md'), 'Rode o comando para cada signer'],
  ['an accent inside a code fence', (d) => RULES.ptBr!(d, 'x.md'), '```sh\nexport N=<número decimal>\n```'],
  ['a pt-BR block marker', (d) => RULES.ptBr!(d, 'ANNOUNCEMENT.md'), '<!-- pt-BR:start -->\nx\n'],
  ['an old pt-BR shell word', (d) => RULES.ptBr!(d, 'x.md'), '```sh\necho IGUAL\n```'],
  ['an old pt-BR placeholder', (d) => RULES.ptBr!(d, 'x.md'), 'On {{DATA_N}} the snapshot is taken.'],
  // One per forbidden term.
  ['the minter role', (d) => RULES.forbidden!(d, 'x.md'), 'grant MINTER_ROLE to the Migrator'],
  ['the grant script', (d) => RULES.forbidden!(d, 'x.md'), 'forge script script/GrantMinter.s.sol'],
  ['the pending phrase in Portuguese', (d) => RULES.forbidden!(d, 'x.md'), 'pendente de confirmação'],
  ['the pending phrase in English', (d) => RULES.forbidden!(d, 'x.md'), 'pending confirmation by MB'],
  ['the old CheckLive signature', (d) => RULES.forbidden!(d, 'x.md'), '--sig "check(bool)" true'],
  ['the old rehearsal output', (d) => RULES.forbidden!(d, 'x.md'), 'rehearsal OK minterGranted=true'],
  ['a second round', (d) => RULES.forbidden!(d, 'x.md'), '## Rodada 2'],
  ['the old step word', (d) => RULES.forbidden!(d, 'x.md'), 'see Passo 12'],
  ['the delegatecall batch', (d) => RULES.forbidden!(d, 'x.md'), 'batch through MultiSendCallOnly'],
  ['the old Step 7 cleanup that deletes the deploy file', (d) => RULES.forbidden!(d, 'x.md'),
    "(cd packages/contracts && jq -e '.deployBlock == \"0\"' deployments/1.json && rm deployments/1.json && rm -rf broadcast/Deploy.s.sol/1/dry-run)"],
  ['a Step 7 that still lists seven keys', (d) => RULES.forbidden!(d, 'x.md'), 'with exactly these seven keys:'],
  ['a page that still allows two shared owners', (d) => RULES.forbidden!(d, 'x.md'),
    'The preflight only refuses an identical set (`VaultSafeSameOwners`). With threshold 2, two shared owners sign on both Safes.'],
  ['a Step 11 that calls the vault owner set unpinned', (d) => RULES.forbidden!(d, 'x.md'),
    '(the vault owner set is not pinned in the code, so this reading is the check)'],
  ['a Step 12 that still says only the 31337 broadcast is ignored', (d) => RULES.forbidden!(d, 'x.md'), '(`.gitignore` only ignores `broadcast/*/31337/`), and the tree is clean'],
  ['a descriptor README that labels the vault row as the vault Safe signing', (d) => RULES.forbidden!(d, 'x.md'), '| `calldata-ReserveVault.json` | `withdraw`. Signer: the vault Safe |'],
  ['a go-live list that checks the vault Safe on the descriptor', (d) => RULES.forbidden!(d, 'x.md'), '`withdraw`, `setBeneficiary`, `lockBeneficiary` (vault Safe), and the legacy token'],
  ['a Step 16 that checks the vault Safe on the descriptor', (d) => RULES.forbidden!(d, 'x.md'), "then the vault Safe's `withdraw`, `setBeneficiary` and `lockBeneficiary`."],
  ['the nearest-tag diff', (d) => RULES.forbidden!(d, 'x.md'), 'git diff --name-only "$(git describe --tags --abbrev=0)" HEAD'],
  // Step references: a sub-step suffix and numbers outside 1..RUNBOOK_LAST.
  ['a sub-step reference', (d) => RULES.stepRefs!(d, 'x.md'), 'see Step 12a'],
  ['a Step 0 reference', (d) => RULES.stepRefs!(d, 'x.md'), 'see Step 0'],
  ['a reference past the last Step', (d) => RULES.stepRefs!(d, 'x.md'), 'see Step 19'],
  ['a bad second number in a Step list', (d) => RULES.stepRefs!(d, 'x.md'), 'Steps 17 and 19'],
  ['a bad last number in a comma list', (d) => RULES.stepRefs!(d, 'x.md'), 'Steps 1, 2, 4 and 81'],
  ['a sub-step suffix later in a list', (d) => RULES.stepRefs!(d, 'x.md'), 'Steps 11 and 12a'],
  ['a doc citing a test that does not exist', (d) => RULES.testNames!(d, 'x.md'), 'covered by test_claim_minterRevoked_reverts'],
  ['a readme without the batch section', (d) => RULES.required!(d, 'README.md'), REQUIRED['README.md']!.filter((r) => r !== '## Batch transfers').join('\n')],
  ['a phase number', (d) => RULES.planning!(d, 'x.md'), 'decided in Phase 17'],
  // The step order, the tool's errors and the single announcement block.
  ['steps where the deploy comes before the root review', orderProblems, ordered(STEP_11, MIG_BRAKE, STEP_9)],
  ['a deploy step without RESUME=1', orderProblems, ordered(STEP_9, MIG_BRAKE, 'deploy:mainnet\nNever cancel or replace')],
  ['a root review step without the claims warning', orderProblems, ordered(ROOT_REVIEW, MIG_BRAKE, STEP_11)],
  ['the old config key count', (d) => RULES.forbidden!(d, 'x.md'), 'with exactly these eight keys:'],
  ['a Step 7 template that drops a key of config/1.json', configKeyProblems, inStep(7, '"vaultSafe":', '"x":')],
  ['a Step 7 that reads the Safe owners with getOwners', step7ReadProblems, inStep(7, 'Fund the deployer', 'cast call "$SAFE" "getOwners()(address[])". Fund the deployer')],
  ['a signing guide that drops RoleRefused', safeTxHashErrorProblems, TOOL_ERRORS.filter((e) => e !== 'RoleRefused').join('\n')],
  ['a reimbursement policy called proposed', (d) => RULES.forbidden!(d, 'x.md'), 'The reimbursement is a proposed policy.'],
  ['a migration window the Migrator does not have', (d) => RULES.forbidden!(d, 'x.md'), 'call `bchRevoke()` on the old token before the migration window.'],
  ['a forfeit to the treasury called a policy', (d) => RULES.forbidden!(d, 'x.md'), 'its balance stays with the treasury (policy in the section "PoolManager reimbursement" of GOVERNANCE).'],
  ['a reimbursement paid at the go-live', (d) => RULES.forbidden!(d, 'x.md'), 'The amounts are assessed and paid at the go-live, from the treasury Safe.'],
  ['a resume that waits for the brake', (d) => RULES.forbidden!(d, 'x.md'), 'if the Migrator has code the brake rule of "Abandon when" comes first.'],
  ['a resume rule that only excludes three refusals', (d) => RULES.forbidden!(d, 'x.md'), 'and the last `finalize:` or `draft:` line was not a content refusal (`draft: the oldToken in`)'],
  ['a void rule that trusts equal latest and pending nonces', (d) => RULES.forbidden!(d, 'x.md'),
    'or when the latest and the pending nonce are equal on two providers and every recorded hash without a receipt prints `no receipt` on both. While neither holds, wait: the Migrator can still appear.'],
  ['a count whose start block is an angle-bracket placeholder the shell reads as a redirect', (d) => RULES.forbidden!(d, 'x.md'),
    'ETH_RPC_URL="$R" cast logs --json --address "$MIG" --from-block <block of the Migrator CREATE receipt> "Migrated(address indexed account, uint256 amount, uint256 totalClaimed)" | jq length'],
  ['an event count that pipes cast logs to a bare jq length', (d) => RULES.forbidden!(d, 'x.md'),
    '    ETH_RPC_URL="$R" cast logs --json --address "$WBX" --from-block "$D" --to-block "$FIN" "$E" | jq length'],
  ['a not applicable open to every row', (d) => RULES.forbidden!(d, 'x.md'),
    'A row whose subject did not happen (no contract added, no live set abandoned) is signed `not applicable: <what did not happen>`, and that signature counts.'],
  ['a claims row whose not applicable ignores a live set abandoned with no claim', (d) => RULES.forbidden!(d, 'x.md'),
    'The valid signed state until a live set is abandoned is `not applicable: no live set was abandoned`'],
  ['an early brake offered to any set with a WBX and no Migrator, resumed ones included', (d) => RULES.forbidden!(d, 'x.md'),
    'If the WBX has code and the Migrator does not, the signers may execute the pre-built brake of Step 10 at once.'],
  ['one wait row for every unblock, a brake resume included', (d) => RULES.forbidden!(d, 'x.md'),
    '| Wait before unblockAccount | no length is set; the procedure of `docs/launch/GOVERNANCE.md`, section "Unblocking an address" | every `unblockAccount` |'],
  ['a treasury rule that forbids the emergency brakes too', (d) => RULES.forbidden!(d, 'x.md'),
    'the treasury Safe executes no tx from Step 10 on until then, and `CheckLive` needs the exact treasury balance.'],
  ['a recovery read on the operator provider', (d) => RULES.forbidden!(d, 'x.md'),
    'ETH_RPC_URL="$MAINNET_RPC_URL" cast receipt --async "$H" status || echo "$H no receipt"'],
  ['a challenge template that starts with the vault address', (d) => RULES.forbidden!(d, 'x.md'), 'The signers write a challenge message (the vault address, `$BENEFICIARY`, the date in UTC and a random number).'],
  ['the vault ban called a policy', (d) => RULES.forbidden!(d, 'x.md'), 'destroyBlackFunds(vault) is forbidden by policy.'],
  ['the vault ban called signer policy only', (d) => RULES.forbidden!(d, 'x.md'), 'The ban on the vault burn is only signer policy.'],
  ['a doc that says the chain does not stop the vault burn', (d) => RULES.forbidden!(d, 'x.md'), 'Nothing on chain prevents it: the signers refuse.'],
  ['orchestrator wording in English', (d) => RULES.planning!(d, 'x.md'), 'the orchestrator chose this'],
  ['a locked decision in English', (d) => RULES.planning!(d, 'x.md'), 'a locked decision of this phase'],
];
// A mutation of the REAL doc must fail for the removed literal and for nothing else: a hand-made sample that lacks the
// other Steps fails on their literals and proves nothing about the one it targets.
const docNamed = (name: string): string => (name.includes('/') ? readAt(name) : read(name));
// The real RUNBOOK with `from` replaced by `to` only inside Step n (the body ends at the next Step or `## `).
function inStep(n: number, from: string, to: string): string {
  const doc = read('RUNBOOK.md');
  const at = doc.indexOf(`### Step ${n} — `);
  const ends = [doc.indexOf('\n### Step ', at + 1), doc.indexOf('\n## ', at + 1)].filter((i) => i > 0);
  const end = ends.length > 0 ? Math.min(...ends) : doc.length;
  const body = doc.slice(at, end);
  if (at < 0 || !body.includes(from)) throw new Error(`Step ${n} of the RUNBOOK does not contain ${from}`);
  return doc.slice(0, at) + body.replaceAll(from, to) + doc.slice(end);
}
// Every literal a Step must carry, removed from that Step alone.
const EXACT_STEP: Array<[string, (doc: string) => string[], string, string[]]> = STEP_MUST.map(([n, lit]) => [
  `Step ${n} without ${lit}`, stepLiteralProblems, inStep(n, lit, 'x'), [`Step ${n} lacks ${lit}`],
]);
// The required literals whose doc and wording were added by the vault, deploy-recovery and signer-review fixes.
const REQUIRED_DROPS: Array<[string, string]> = [
  ['GOVERNANCE.md', 'taken from the vault table of this page'],
  ['GOVERNANCE.md', 'also the `vaultOwners` list that Step 7 writes to `packages/contracts/script/config/1.json`'],
  ['packages/contracts/erc7730/README.md', 'the Ledger shows hashes and not the beneficiary'],
  ['packages/contracts/erc7730/README.md', 'SafeTxHash'],
  ['RUNBOOK.md', BENEFICIARY_PIN],
  ['RUNBOOK.md', RECOVERY_OWN_RPC],
  ['RUNBOOK.md', RECOVERY_NONCE],
  ['RUNBOOK.md', RECOVERY_CODE_CMD],
  ['RUNBOOK.md', ABANDON_LIVE],
  ['RUNBOOK.md', ABANDON_BRAKE],
  ['RUNBOOK.md', ABANDON_VOID],
  ['RUNBOOK.md', ABANDON_CANT_LAND],
  ['RUNBOOK.md', ABANDON_NOT_CONCLUSIVE],
  ['RUNBOOK.md', ABANDON_WAIT],
  ['RUNBOOK.md', ABANDON_NEVER_VOID],
  ['RUNBOOK.md', ABANDON_VERDICT_AFTER],
  ['RUNBOOK.md', ABANDON_EARLY_BRAKE],
  ['RUNBOOK.md', RESUME_NO_BRAKE],
  ['RUNBOOK.md', NO_RUNLATEST_LIVE],
  ['RUNBOOK.md', RL_COPY],
  ['RUNBOOK.md', RL_JUDGED],
  ['RUNBOOK.md', RL_NO_COPY],
  ['RUNBOOK.md', RESUME_SPLIT],
  ['RUNBOOK.md', RESUME_OTHER],
  ['RUNBOOK.md', RESUME_BRAKE_SCOPE],
  ['RUNBOOK.md', CI_SCOPE],
  ['RUNBOOK.md', CLAIMS_FACT],
  ['RUNBOOK.md', CLAIMS_STOP],
  ['RUNBOOK.md', CLAIMS_VOID],
  ['RUNBOOK.md', CLAIMS_ROW],
  ['RUNBOOK.md', COUNT_FROM],
  ['RUNBOOK.md', COUNT_CMD],
  ['RUNBOOK.md', COUNT_READ],
  ['RUNBOOK.md', RECEIPT_ASYNC],
  ['RUNBOOK.md', RECEIPT_NONE],
  ['RUNBOOK.md', VERDICT_NOT_DATA],
  ['RUNBOOK.md', PM_ROW_TERMS],
  ['RUNBOOK.md', PM_ROW_AMOUNTS],
  ['RUNBOOK.md', DROP_ROW_TABLE],
  ['RUNBOOK.md', DROP_NA],
  ['RUNBOOK.md', PENDING_OWNER],
  ['RUNBOOK.md', WAIT_ROW_HOLDER],
  ['RUNBOOK.md', WAIT_ROW_BRAKE],
  ['RUNBOOK.md', WAIT_RESUME],
  ['RUNBOOK.md', WAIT_VAULT],
  ['GOVERNANCE.md', GOV_WAIT],
  ['GOVERNANCE.md', GOV_PERMIT],
  ['RUNBOOK.md', OWNER_NA_INTRO],
  ['RUNBOOK.md', CLAIMS_ROW_NA],
  ['GOVERNANCE.md', DROP_GOV],
  ['GOVERNANCE.md', GOV_OWNER_CODE],
  ['RUNBOOK.md', PM_AMOUNTS_LATE],
  ['GOVERNANCE.md', PM_OPEN],
  ['GOVERNANCE.md', PM_AFTER_14],
  ['GOVERNANCE.md', GOV_BRAKE_EXCEPTION],
  ['GOVERNANCE.md', BCH_ANYTIME],
  ['CONTRACT-HOLDERS.md', CH_BCH_ANYTIME],
  ['CONTRACT-HOLDERS.md', CH_NO_DEADLINE],
  ['SAFE-SIGNING.md', SAFE_VERDICT],
];
const EXACT_REQUIRED: Array<[string, (doc: string) => string[], string, string[]]> = REQUIRED_DROPS.map(([name, lit]) => [
  `${name} without ${lit}`, (d) => RULES.required!(d, name), docNamed(name).replaceAll(lit, 'x'), [`missing: ${lit}`],
]);
const EXACT = [...EXACT_STEP, ...EXACT_REQUIRED];
// A sentence that pins a gate occurs once in its Step (or once in the doc when no Step is named): replaceAll removes every copy,
// so a second copy elsewhere would keep the lint green after the gate itself is deleted.
const ONCE: Array<[string, number | undefined, string]> = [
  ['RUNBOOK.md', undefined, RECOVERY_OWN_RPC],
  ['RUNBOOK.md', undefined, RECOVERY_NONCE],
  ['RUNBOOK.md', undefined, RECOVERY_CODE_CMD],
  ['RUNBOOK.md', undefined, ABANDON_LIVE],
  ['RUNBOOK.md', undefined, ABANDON_BRAKE],
  ['RUNBOOK.md', undefined, ABANDON_VOID],
  ['RUNBOOK.md', undefined, ABANDON_CANT_LAND],
  ['RUNBOOK.md', undefined, ABANDON_NOT_CONCLUSIVE],
  ['RUNBOOK.md', undefined, ABANDON_WAIT],
  ['RUNBOOK.md', undefined, ABANDON_NEVER_VOID],
  ['RUNBOOK.md', undefined, ABANDON_VERDICT_AFTER],
  ['RUNBOOK.md', undefined, ABANDON_EARLY_BRAKE],
  ['RUNBOOK.md', undefined, RESUME_NO_BRAKE],
  ['RUNBOOK.md', undefined, NO_RUNLATEST_LIVE],
  ['RUNBOOK.md', undefined, RL_COPY],
  ['RUNBOOK.md', undefined, RL_JUDGED],
  ['RUNBOOK.md', undefined, RL_NO_COPY],
  ['RUNBOOK.md', undefined, RESUME_SPLIT],
  ['RUNBOOK.md', undefined, RESUME_OTHER],
  ['RUNBOOK.md', undefined, RESUME_BRAKE_SCOPE],
  ['RUNBOOK.md', undefined, CI_SCOPE],
  ['RUNBOOK.md', undefined, CLAIMS_FACT],
  ['RUNBOOK.md', undefined, CLAIMS_STOP],
  ['RUNBOOK.md', undefined, CLAIMS_VOID],
  ['RUNBOOK.md', undefined, CLAIMS_ROW],
  ['RUNBOOK.md', undefined, COUNT_FROM],
  ['RUNBOOK.md', undefined, COUNT_CMD],
  ['RUNBOOK.md', undefined, COUNT_READ],
  ['RUNBOOK.md', undefined, RECEIPT_ASYNC],
  ['RUNBOOK.md', undefined, RECEIPT_NONE],
  ['RUNBOOK.md', undefined, VERDICT_NOT_DATA],
  ['RUNBOOK.md', undefined, PM_ROW_TERMS],
  ['RUNBOOK.md', undefined, PM_ROW_AMOUNTS],
  ['RUNBOOK.md', undefined, DROP_ROW_TABLE],
  ['RUNBOOK.md', undefined, DROP_NA],
  ['RUNBOOK.md', undefined, PENDING_OWNER],
  ['RUNBOOK.md', undefined, WAIT_ROW_HOLDER],
  ['RUNBOOK.md', undefined, WAIT_ROW_BRAKE],
  ['RUNBOOK.md', undefined, WAIT_RESUME],
  ['RUNBOOK.md', undefined, WAIT_VAULT],
  ['GOVERNANCE.md', undefined, GOV_WAIT],
  ['GOVERNANCE.md', undefined, GOV_PERMIT],
  ['RUNBOOK.md', undefined, OWNER_NA_INTRO],
  ['RUNBOOK.md', undefined, CLAIMS_ROW_NA],
  ['RUNBOOK.md', 4, DROP_OWNER],
  ['RUNBOOK.md', 4, DROP_ROW_STEP4],
  ['GOVERNANCE.md', undefined, DROP_GOV],
  ['GOVERNANCE.md', undefined, GOV_OWNER_CODE],
  ['RUNBOOK.md', undefined, PM_AMOUNTS_LATE],
  ['RUNBOOK.md', ROOT_REVIEW_STEP, STEP9_AMOUNTS],
  ['GOVERNANCE.md', undefined, PM_OPEN],
  ['GOVERNANCE.md', undefined, PM_AFTER_14],
  ['GOVERNANCE.md', undefined, GOV_BRAKE_EXCEPTION],
  ['GOVERNANCE.md', undefined, BCH_ANYTIME],
  ['CONTRACT-HOLDERS.md', undefined, CH_BCH_ANYTIME],
  ['CONTRACT-HOLDERS.md', undefined, CH_NO_DEADLINE],
  ['SAFE-SIGNING.md', undefined, SAFE_VERDICT],
  ['RUNBOOK.md', 4, VERDICT_FIXFWD],
  ['RUNBOOK.md', VAULT_GATE_STEP, LOCK_PROOF],
  ['RUNBOOK.md', VAULT_GATE_STEP, 'Without the proof of control: STOP, never lock.'],
];
const occurrences = (text: string, lit: string): number => text.split(lit).length - 1;

// And must accept what the docs legitimately contain.
const GOOD: Array<[string, (doc: string) => string[], string]> = [
  ['a checksummed address and a 32-byte hash', (d) => RULES.addresses!(d, 'x.md'), `${LEGACY_TOKEN} 0x${'ab'.repeat(32)}`],
  ['an existing path, a launch output and a forward doc reference', (d) => RULES.paths!(d, 'x.md'),
    'packages/snapshot/src/main.ts, script/Deploy.s.sol, packages/contracts/deployments/1.json, packages/snapshot/out/$N/ and docs/launch/GOVERNANCE.md.'],
  ['an allowlisted host', (d) => RULES.hosts!(d, 'x.md'), 'https://sourcify.dev/server/v2/contract/1/$WBX'],
  ['the Ledger derivation-path flag', (d) => RULES.rawKeys!(d, 'x.md'), '--mnemonic-derivation-paths "$DEPLOYER_HD_PATH"'],
  ['consecutive steps', stepProblems, step(1) + step(2)],
  ['the vault gate in order', vaultGateProblems, gate14(VAULT_GATE)],
  ['the fixed beneficiary read from the config and compared with the vault', (d) => RULES.circular!(d, 'x.md'),
    'export BENEFICIARY="$(jq -er .beneficiary packages/contracts/script/config/1.json)"\nETH_RPC_URL="$RPC_A" cast call "$VAULT" "beneficiary()(address)"\nDATA="$(cast calldata "lockBeneficiary(address)" "$BENEFICIARY")"'],
  ['consecutive Items from 1', (d) => itemProblems(d, 2), item(1) + item(2)],
  ['the 13,2B split in Portuguese', (d) => RULES.oldCap!(d, 'x.md'),
    'Supply máximo do WBX novo: 13,2B. 12B são da migração (holders e tesouraria) e 1,2B ficam num cofre de reserva imutável.'],
  ['the 13.2B split in English', (d) => RULES.oldCap!(d, 'x.md'),
    'Maximum supply of the new WBX: 13.2B. 12B are for the migration (holders and treasury) and 1.2B sit in an immutable reserve vault.'],
  ['the MIGRATION_SUPPLY share next to the cap', (d) => RULES.oldCap!(d, 'x.md'),
    '`MIGRATION_SUPPLY` (12B) vai para holders e tesouraria; o cap é `MAX_SUPPLY` (13,2B).'],
  ['the sink address next to the word cap', (d) => RULES.oldCap!(d, 'x.md'), 'cap check: 0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744'],
  ['the treasury formula under the cap', (d) => RULES.oldCap!(d, 'x.md'), 'treasury = `12e27 − Σleaves` sob o cap'],
  ['12B next to holders and the treasury under the cap', (d) => RULES.oldCap!(d, 'x.md'), 'O cap é maior: holders e tesouraria somam 12B (MIGRATION_SUPPLY).'],
  ['the 13,2B split in a hard-wrapped line', (d) => RULES.oldCap!(d, 'x.md'), 'O cap é 13,2B,\ncom 12B para holders e tesouraria.'],
  ['EIP and ERC numbers', (d) => RULES.planning!(d, 'x.md'), 'an EIP-55 address of an ERC-20'],
  ['a Step label near the word cap', (d) => RULES.oldCap!(d, 'x.md'), 'In Step 15 the cap does not change.'],
  ['English prose with a proper name and a URL', (d) => RULES.ptBr!(d, 'x.md'), 'Mercado Bitcoin: Cold 1 claims first; see https://etherscan.io.'],
  ['inline code and a domain name', (d) => RULES.ptBr!(d, 'x.md'), 'Run `cast call` (e.g. on example.com)'],
  ['a pt-BR UI string quoted as code', (d) => RULES.ptBr!(d, 'x.md'), 'The UI shows `Aprovar e migrar {amount} WBX`.'],
  ['an uppercase TODO', (d) => RULES.ptBr!(d, 'x.md'), 'TODO: none'],
  ['the new CheckLive signature', (d) => RULES.forbidden!(d, 'x.md'), '--sig "check()"'],
  ['Step references in range', (d) => RULES.stepRefs!(d, 'x.md'), 'Steps 9 and 10 come before Step 11.'],
  ['tests that exist', (d) => RULES.testNames!(d, 'x.md'), 'see test_claim_migratorBlocked_thenUnblocked_resumes and testFuzz_matchesSafeSingleton'],
  ['an EIP number with a gas figure', (d) => RULES.planning!(d, 'x.md'), 'EIP-7825 caps a transaction at 16,777,216 gas'],
  ['the review, the brake and the deploy in order', orderProblems, ordered(STEP_9, MIG_BRAKE, STEP_11)],
  ['a signing guide with every error of the tool', safeTxHashErrorProblems, TOOL_ERRORS.join('\n')],
];

describe('doc lint self-check', () => {
  // Every literal a Step must carry occurs once in that Step: replaceAll in the removal case would otherwise delete every copy at once,
  // and deleting only the bullet that carries the STOP would leave the lint green.
  it.each(STEP_MUST)('Step %i carries its literal once: %s', (n, lit) => {
    expect(occurrences(steps(read('RUNBOOK.md')).find(([k]) => k === n)?.[1] ?? '', lit)).toBe(1);
  });
  it.each(ONCE)('%s pins once in its place: %#', (name, step, lit) => {
    const doc = docNamed(name);
    const place = step === undefined ? doc : (steps(doc).find(([n]) => n === step)?.[1] ?? '');
    expect(occurrences(place, lit)).toBe(1);
  });
  it.each(BAD)('rejects %s', (_label, rule, sample) => {
    expect(rule(sample).length > 0).toBe(true);
  });
  it.each(EXACT)('rejects the real doc with only %s, and for that literal alone', (_label, rule, sample, expected) => {
    expect(rule(sample)).toEqual(expected);
  });
  it.each(GOOD)('accepts %s',(_label, rule, sample) => {
    expect(flat(rule(sample))).toBe('');
  });
});
