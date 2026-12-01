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
const CANON = ['RUNBOOK.md', 'SAFE-SIGNING.md', 'GOVERNANCE.md', 'MB-CHECKLIST.md', 'ANNOUNCEMENT.md'];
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
// Only the two fixed exclusions: the hacker (HACKER in Deploy.s.sol) and its sink. A new hop at N lives only in
// excluded.json and in MB's signed item 1, so no launch doc changes after the launch tag (CR-01, iteration 2).
const SINK = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
const FIXED_EXCLUDED = [constant('HACKER'), SINK];
const REQUIRED: Record<string, string[]> = {
  'RUNBOOK.md': [
    ...FIXED_EXCLUDED,
    LEGACY_TOKEN,
    BCH_HANDLER,
    'verify --block',
    'script/CheckLive.s.sol',
    '--sig "check()"',
    PROXY_CODEHASH,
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
    // The maximum supply the CI paragraph promises, as the cap statement itself (the bare 13.2B is in that paragraph).
    'under the 13.2B cap',
  ],
  'SAFE-SIGNING.md': [
    TAG_OK,
    TAG_DIFF,
    'Launch tag: ____  Launch commit: ____',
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
    'cast calldata "withdraw(uint256)" "$AMOUNT_WEI"',
    'cast calldata "setBeneficiary(address)"',
    'cast calldata "lockBeneficiary()"',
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
  ],
  'GOVERNANCE.md': [
    'beginDefaultAdminTransfer',
    'acceptDefaultAdminTransfer',
    'cancelDefaultAdminTransfer',
    PROXY_CODEHASH,
    constant('SAFE_GUARD_SLOT'),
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
  ],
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
const FORBIDDEN = /MINTER_ROLE|GrantMinter|pendente de confirmação|pending confirmation|check\(bool\)|minterGranted|Rodada 2|\bPasso\b|MultiSendCallOnly|describe --tags --abbrev/;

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
  forbidden: (doc) => doc.split('\n').filter((l) => FORBIDDEN.test(l)).map((l) => `forbidden term: ${l.trim().slice(0, 80)}`),
  stepRefs: (doc) =>
    [...doc.matchAll(STEP_REF)]
      .filter(([, list]) => (list as string).split(STEP_SEP).some((t) => !/^\d+$/.test(t) || Number(t) < 1 || Number(t) > RUNBOOK_LAST))
      .map(([m]) => `bad step reference: ${m}`),
  testNames: (doc) => [...new Set(doc.match(TEST_NAME) ?? [])].filter((t) => !TEST_SRC.includes(`function ${t}(`)).map((t) => `unknown test: ${t}`),
};
// v2 docs outside docs/launch, keyed by their path from wibx-v2/ (the name the rules receive), with the rules they run.
const OTHER_DOCS: Record<string, string[]> = {
  'packages/contracts/erc7730/README.md': ['ptBr', 'forbidden', 'stepRefs'],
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
const VAULT_GATE = [
  '--sig "check()"',
  'cast calldata "withdraw(uint256)"',
  'ETH_RPC_URL="$RPC_A" cast call "$VAULT" "beneficiary()(address)"',
  'ETH_RPC_URL="$RPC_B" cast call "$VAULT" "beneficiary()(address)"',
  'cast calldata "lockBeneficiary()"',
  // The lock freezes whatever beneficiary() is at execution, so the mechanical comparison comes after the lock's calldata and NONCE.
  '= "$BENEFICIARY" ] && echo EQUAL || echo DIFFERENT',
] as const;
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
const STEP_MUST: Array<[number, string]> = [
  [4, 'Items 8 and 9 of `docs/launch/MB-CHECKLIST.md` are signed off'],
  // A new exclusion at N always breaks the snapshot tests, and its fix-forward needs a full new acceptance (WR-01).
  [4, 'A new address always fails it'],
  [4, 'complete new acceptance'],
  [18, 'Items 5, 6 and 7 of `docs/launch/MB-CHECKLIST.md` are signed off'],
  [ROOT_REVIEW_STEP, TAG_OK],
  [ROOT_REVIEW_STEP, TAG_DIFF],
  [BRAKE_STEP, TAG_OK],
  [BRAKE_STEP, TAG_DIFF],
  [13, TAG_OK],
  [13, TAG_DIFF],
];
function stepLiteralProblems(doc: string): string[] {
  const all = steps(doc);
  return STEP_MUST.filter(([n, lit]) => !(all.find(([k]) => k === n)?.[1] ?? '').includes(lit)).map(([n, lit]) => `Step ${n} lacks ${lit}`);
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
  it('each Step carries the literals its gate depends on (MB items in Steps 4 and 18, the launch tag check in Steps 9, 10 and 13)', () => {
    expect(flat(stepLiteralProblems(read('RUNBOOK.md')))).toBe('');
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
  'function withdraw(uint256 amount)',
  'function setBeneficiary(address newBeneficiary)',
  'function lockBeneficiary()',
  'function transferOwnership(address newOwner)',
]);
const VAULT_OPS: Hex[] = [
  encodeFunctionData({ abi: vaultAbi, functionName: 'withdraw', args: [10n ** 21n] }), // WITHDRAW = 1_000e18 in VaultRehearsal.s.sol
  encodeFunctionData({ abi: vaultAbi, functionName: 'setBeneficiary', args: [constant('NEW_BENEFICIARY', REHEARSAL_SRC) as Address] }),
  encodeFunctionData({ abi: vaultAbi, functionName: 'lockBeneficiary' }),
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
  ['a checklist without the Cold 1', (d) => RULES.required!(d, 'MB-CHECKLIST.md'), REQUIRED['MB-CHECKLIST.md']!.filter((r) => r !== COLD_1).join('\n')],
  ['a runbook without the sink', (d) => RULES.required!(d, 'RUNBOOK.md'), read('RUNBOOK.md').replaceAll(SINK, '')],
  ['a runbook quoting another Safe proxy codehash', (d) => RULES.required!(d, 'RUNBOOK.md'),
    read('RUNBOOK.md').replaceAll('0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c', `0x${'00'.repeat(32)}`)],
  ['a runbook without the 13.2B cap its CI paragraph promises', (d) => RULES.required!(d, 'RUNBOOK.md'), read('RUNBOOK.md').replaceAll('13.2B', '')],
  ['a governance doc quoting another guard slot', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8', `0x${'00'.repeat(32)}`)],
  ['a governance acceptance that drops the vault section', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('and the "Reserve vault" section (including the emergency brake', 'and x')],
  ['a vault gate that locks before reading RPC_B', vaultGateProblems,
    gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[4], VAULT_GATE[3], VAULT_GATE[5]])],
  ['a vault gate without the last-moment EQUAL comparison', vaultGateProblems, gate14(VAULT_GATE.filter((_, i) => i !== 5))],
  ['a vault gate that compares before the lock calldata', vaultGateProblems, gate14([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], VAULT_GATE[5], VAULT_GATE[4]])],
  ['a vault gate without the test withdraw', vaultGateProblems, gate14(VAULT_GATE.filter((_, i) => i !== 1))],
  ['a deploy Step that also locks', vaultGateProblems, `### Step 11 — t\ndeploy:mainnet\nlockBeneficiary\n${gate14(VAULT_GATE)}`],
  ['a vault example with another safeTxHash', vaultExampleProblems,
    read('SAFE-SIGNING.md').replaceAll('0x2ccf3c8e86bd91c6d35113ad90ec072023851f25b905eb1635ca678803a8b424', `0x${'00'.repeat(32)}`)],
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
  ['the nearest-tag diff', (d) => RULES.forbidden!(d, 'x.md'), 'git diff --name-only "$(git describe --tags --abbrev=0)" HEAD'],
  ['a Step 10 without the launch tag check', stepLiteralProblems, `### Step 10 — t\n${TAG_DIFF}\n`],
  ['a Step 4 that does not gate on MB items 8 and 9', stepLiteralProblems,
    read('RUNBOOK.md').replace('Items 8 and 9 of `docs/launch/MB-CHECKLIST.md` are signed off', 'x')],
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
  ['a signing guide that drops RoleRefused', safeTxHashErrorProblems, TOOL_ERRORS.filter((e) => e !== 'RoleRefused').join('\n')],
  ['orchestrator wording in English', (d) => RULES.planning!(d, 'x.md'), 'the orchestrator chose this'],
  ['a locked decision in English', (d) => RULES.planning!(d, 'x.md'), 'a locked decision of this phase'],
];
// And must accept what the docs legitimately contain.
const GOOD: Array<[string, (doc: string) => string[], string]> = [
  ['a checksummed address and a 32-byte hash', (d) => RULES.addresses!(d, 'x.md'), `${LEGACY_TOKEN} 0x${'ab'.repeat(32)}`],
  ['an existing path, a launch output and a forward doc reference', (d) => RULES.paths!(d, 'x.md'),
    'packages/snapshot/src/main.ts, script/Deploy.s.sol, packages/contracts/deployments/1.json, packages/snapshot/out/$N/ and docs/launch/GOVERNANCE.md.'],
  ['an allowlisted host', (d) => RULES.hosts!(d, 'x.md'), 'https://sourcify.dev/server/v2/contract/1/$WBX'],
  ['the Ledger derivation-path flag', (d) => RULES.rawKeys!(d, 'x.md'), '--mnemonic-derivation-paths "$DEPLOYER_HD_PATH"'],
  ['consecutive steps', stepProblems, step(1) + step(2)],
  ['the vault gate in order', vaultGateProblems, gate14(VAULT_GATE)],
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
  it.each(BAD)('rejects %s', (_label, rule, sample) => {
    expect(rule(sample).length > 0).toBe(true);
  });
  it.each(GOOD)('accepts %s', (_label, rule, sample) => {
    expect(flat(rule(sample))).toBe('');
  });
});
