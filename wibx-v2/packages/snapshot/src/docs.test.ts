import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { type Address, type Hex, type TypedDataDefinition, encodeFunctionData, hashDomain, hashStruct, hashTypedData, parseAbi, zeroAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { EXCLUDED, isChecksummed } from './exclusions.ts';
import { BCH_HANDLER } from './legacy-state.ts';
import { LEGACY_TOKEN } from './rpc.ts';
import { LABELS as KNOWN_LABELS } from './taint.ts';

// Doc lint for docs/launch: the runbooks the operator, the signers and MB act on cannot drift from the repo.
// ponytail: Nx re-runs this only when docs/launch or contracts/script change; a path referenced elsewhere and
// later deleted is caught by the next uncached run (NX_SKIP_NX_CACHE=true pnpm run ci, the phase gate).
const ROOT = new URL('../../../', import.meta.url);
const CANON = ['RUNBOOK.md', 'SAFE-SIGNING.md', 'GOVERNANCE.md', 'MB-CHECKLIST.md', 'ANNOUNCEMENT.md'];
// Every .md on disk is linted; the test below keeps it equal to CANON, so a new doc cannot skip the lint.
const DOCS = readdirSync(new URL('docs/launch/', ROOT)).filter((f) => f.endsWith('.md'));
// 32-byte Safe identity values the docs quote, read from the Deploy.s.sol constants (the ADDRESS rule skips them).
const DEPLOY = readFileSync(new URL('packages/contracts/script/Deploy.s.sol', ROOT), 'utf8');
const constant = (name: string, src = DEPLOY): string => new RegExp(`constant ${name} = (0x[0-9a-fA-F]+);`).exec(src)?.[1] ?? `${name} (absent from its source)`;
const PROXY_CODEHASH = constant('SAFE_PROXY_CODEHASH');
// The mainnet vector pinned in packages/contracts/test/SafeTxHash.t.sol (08-01).
const VECTOR = {
  domain: '0xc4864056e21022913a49884ba9fb4035364d5c2ab8b40f0305583ae419c72f86',
  message: '0xabd735af9fd6654485f9c612923233c75fc81ffafa74240d0ca5e22664c82639',
  safeTxHash: '0x33548db481355195175cf849ebfca1815d419441dacd487d95e46fc59e4c8e7a',
};
// Safe v1.4.1 canonical: CallOnly is the single delegatecall signers accept, MultiSend is always refused.
const CALL_ONLY = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const MULTI_SEND = '0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526';
// Read by its label from known-labels.json, never retyped: the checklist must name the custody the tree pays.
const COLD_1 = KNOWN_LABELS.find((l) => l.label === 'Mercado Bitcoin: Cold 1')?.address ?? 'Mercado Bitcoin: Cold 1 (absent from known-labels.json)';
// The launch values the operator publishes in Passo 14; RUNBOOK and ANNOUNCEMENT quote the same command.
const LAUNCH_JQ = "jq -r '.wbx, .migrator, .reserveVault, .oldToken, .safe, .root, .snapshotBlock' packages/contracts/deployments/1.json";
// Every excluded.json address (the hacker and its sink today): a new one at the final N goes in the runbook too.
const REQUIRED: Record<string, string[]> = {
  'RUNBOOK.md': [
    ...EXCLUDED.map((e) => e.address),
    LEGACY_TOKEN,
    BCH_HANDLER,
    'verify --block',
    'script/CheckLive.s.sol',
    '"check(bool)" false',
    '"check(bool)" true',
    PROXY_CODEHASH,
    // CheckLive's role-log proof is only sound at a block the log index has certainly reached (CR-01).
    '--fork-block-number "$FIN"',
    `cast code ${BCH_HANDLER}`,
    // At least one non-operator signer rebuilds the root from the chain with their own RPC (WR-04).
    'ARCHIVE_RPC_URL="$MEU_RPC" node packages/snapshot/src/bin.ts verify --block "$N"',
    'Root reconstruída (verify)',
    'deploy:mainnet',
    'VERIFY_ONLY=1',
    'build:mainnet',
    "frame-ancestors 'none'",
    // The vault go-live gate (Passo 12a) and the fixed destination the operator re-reads on two providers.
    constant('BENEFICIARY'),
    '#### 12a — Gate do cofre (obrigatório)',
    '#### 12b — Claim de fumaça (opcional)',
    'export VAULT="$(jq -er .reserveVault packages/contracts/deployments/1.json)"',
    'cast code "$BENEFICIARY"',
    '"beneficiaryLocked()(bool)"',
    // The Phase 11 deploy facts: vault at deployerNonce, WBX +1, Migrator +2; the new script lines; the treasury rule.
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
    'do supply do token antigo em N',
  ],
  'SAFE-SIGNING.md': [
    'script/SafeTxHash.s.sol',
    VECTOR.safeTxHash,
    CALL_ONLY,
    MULTI_SEND,
    'rpc.flashbots.net?hint=hash',
    'cast wallet sign --data --from-file',
    'cast decode-calldata',
    'blockAccount',
    '## Aceite dos signers',
    '**Sign-off:**',
    '## Exemplo do cofre (ensaio)',
    // The vault Safe catalog: each op hashed for $VSAFE (or $NEW_VSAFE for the accept) and the vault, never the WBX.
    '### Catálogo do cofre',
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
    'cada um desses vem com o prefixo `wibx-v2/`',
    // The STOP rules that close the tag-to-HEAD check: deleting either must fail a test.
    'qualquer caminho fora de `wibx-v2/` também é STOP',
    'Qualquer outro caminho (código, scripts, documentos): STOP e escale.',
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
    'revokeRole(MINTER_ROLE',
    CALL_ONLY,
    '## Rodada 2',
    '## Aceite dos signers',
    '**Sign-off:**',
    // The treasury-Safe signers hold the power the vault section describes, so their acceptance must name it.
    'e a seção "Cofre de reserva" (incluindo o freio de emergência',
    // The vault trust model the signers accept (GOV-05): dropping any of these statements fails the lint.
    '## Cofre de reserva',
    'packages/contracts/src/ReserveVault.sol',
    'Ownable2Step',
    '2-de-3',
    '13,2B',
    'freio de emergência',
    'destroyBlackFunds(vault)',
    'lockBeneficiary',
    'acceptOwnership',
    'transferOwnership(address(0))',
    'VaultSafeSameOwners',
    'Safe do cofre: ____  Threshold: ____',
  ],
  'MB-CHECKLIST.md': [
    ...EXCLUDED.map((e) => e.address),
    COLD_1,
    BCH_HANDLER,
    LEGACY_TOKEN,
    `cast wallet verify --address ${BCH_HANDLER}`,
    // An EIP-7702 delegation lets code move BCH balances without bumping the handler's nonce (WR-03).
    `cast code ${BCH_HANDLER} --block "$N"`,
    'proofs/8c.json',
    // The Cold 1 share is of the old token's supply, and the new cap is 13,2B (vault outside the snapshot).
    '13,2B',
    'do supply do token antigo em N',
  ],
  'ANNOUNCEMENT.md': ['13,2B', '{{VAULT}}', LAUNCH_JQ],
};
// The go-live is Passo 0 (pre-flight) to Passo 14 (announcement and MB claim).
const RUNBOOK_LAST = 14;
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
const PLANNING_REF = /\bUAT\b|\bLNCH-\d+\b|orquestrador|confirmação do usuário|decisão travada|\bda fase\b/;
const URL_HOST = /https?:\/\/([^\s/?#:`'"<>()[\]]*)/g;
// The raw-key flags of cast/forge, any *PRIVATE_KEY env name, and a bare mnemonic flag. The Ledger's
// --mnemonic-derivation-path(s) stays allowed (deploy.sh uses it).
const RAW_KEY = [/--private-keys?(?![\w-])/, /PRIVATE_KEY/, /--mnemonics?(?![\w-])/];
// 12B, `12 bilh…`, `12 billion`, 12.000.000.000 or 12_000_000_000; the look-behind skips `12B` inside hex (the sink address
// ...fd12BdE...) and `1,2B`. Case-sensitive on purpose: `12b` is the Passo 12b label.
const TWELVE_B = /(?<![\w,.])12(?:\s?B\b|\s?[Bb]ilh|\s?[Bb]illion|\.000\.000\.000|_000_000_000)/;
// A sentence that talks about a cap, ceiling or maximum (PT-BR and English verbs included).
const CAP_WORD = /\bcap\b|teto|\bpass(?:a|e|ar)\b|exced|ultrapass|≤|limite|máximo|maximum|MAX_SUPPLY/i;
// Only the 13,2B split, MIGRATION_SUPPLY or 12B right next to holders/the treasury is the migration share, not the cap;
// a bare "migração" or "holders" elsewhere in the sentence is no excuse.
const CAP_ANCHOR = /\b13?[,.]2\s?B|MIGRATION_SUPPLY|12\s?B\b.{0,40}(?:holders|tesouraria|treasury)|(?:holders|tesouraria|treasury).{0,40}12\s?B\b/i;
// A sentence ends at . ; ! ? before whitespace, at a blank line or before a list/table/heading line; a hard-wrapped line joins.
const SENTENCE = /[.;!?](?:\s|$)|\n\s*\n|\n(?=\s*(?:[-*|#]|\d+[.)]\s))/;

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
};

const LABELS = ['**Objetivo:**', '**Comando:**', '**Checagem de saída:**', '**Sign-off:**'];
const ITEM_LABELS = ['**O quê:**', '**Como confirmar:**', '**Sign-off:**'];
// Sections are `### <kind> <n> — <título>`, numbered from `first`; a body ends at the next one or at a `## `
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
const stepProblems = (doc: string, last?: number): string[] => numbered(doc, 'Passo', 0, LABELS, last);
const itemProblems = (doc: string, last?: number): string[] => numbered(doc, 'Item', 1, ITEM_LABELS, last);

// Passo number and body (cut at the next `## `), split like numbered() does.
function steps(doc: string): Array<[number, string]> {
  const parts = doc.split(/^### Passo (\d+) — /m);
  const out: Array<[number, string]> = [];
  for (let k = 1; k < parts.length; k += 2) out.push([Number(parts[k]), (parts[k + 1] as string).split(/^## /m)[0] as string]);
  return out;
}
// The go-live gate of Passo 12a, in the order CONTEXT fixes: CheckLive dies at the first vault write, so it runs first;
// the test withdraw proves the vault pays; the beneficiary is re-read on two providers; the lock is irreversible, so it is last.
const VAULT_GATE = [
  '"check(bool)" true',
  'cast calldata "withdraw(uint256)"',
  'ETH_RPC_URL="$RPC_A" cast call "$VAULT" "beneficiary()(address)"',
  'ETH_RPC_URL="$RPC_B" cast call "$VAULT" "beneficiary()(address)"',
  'cast calldata "lockBeneficiary()"',
  // The lock freezes whatever beneficiary() is at execution, so the mechanical comparison comes after the lock's calldata and NONCE.
  '= "$BENEFICIARY" ] && echo IGUAL || echo DIFERENTE',
] as const;
function vaultGateProblems(doc: string): string[] {
  const out: string[] = [];
  const all = steps(doc);
  const gate = all.find(([n]) => n === 12)?.[1] ?? '';
  let at = -1;
  for (const lit of VAULT_GATE) {
    const i = gate.indexOf(lit);
    if (i < 0) out.push(`Passo 12 lacks ${lit}`);
    else if (i <= at) out.push(`Passo 12 has ${lit} out of order`);
    else at = i;
  }
  // The lock is its own Safe tx: no Passo that runs the deploy may even mention it.
  for (const [n, body] of all) if (body.includes('deploy:mainnet') && body.includes('lockBeneficiary')) out.push(`Passo ${n} runs the deploy and mentions the lock`);
  return out;
}

const read = (name: string): string => readFileSync(new URL(`docs/launch/${name}`, ROOT), 'utf8');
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

describe('RUNBOOK.md', () => {
  it('every Passo has Objetivo, Comando, Checagem de saída and Sign-off, numbered exactly 0..14', () => {
    expect(flat(stepProblems(read('RUNBOOK.md'), RUNBOOK_LAST))).toBe('');
  });
});

describe('RUNBOOK.md vault gate', () => {
  it('Passo 12 orders CheckLive, the test withdraw, the beneficiary on two providers and the lock, and no deploy Passo locks', () => {
    expect(flat(vaultGateProblems(read('RUNBOOK.md')))).toBe('');
  });
});

describe('MB-CHECKLIST.md', () => {
  it('every Item has O quê, Como confirmar and Sign-off, numbered exactly 1..9', () => {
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
const example = (): string => section(read('SAFE-SIGNING.md'), 'Exemplo verificável');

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
  const ex = section(doc, 'Exemplo do cofre');
  const tpl = typedData(section(doc, 'Exemplo verificável'));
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
  it('the MultiSendCallOnly it quotes is the tool constant, and the tool never names plain MultiSend', () => {
    const tool = readFileSync(new URL('packages/contracts/script/SafeTxHash.s.sol', ROOT), 'utf8');
    expect(flat([tool.includes(CALL_ONLY) ? '' : `tool lacks ${CALL_ONLY}`, tool.includes(MULTI_SEND) ? `tool names ${MULTI_SEND}` : ''].filter(Boolean))).toBe('');
  });
  it('the vault example quotes the data and safeTxHash viem derives from deployments/31337.json', () => {
    expect(flat(vaultExampleProblems(read('SAFE-SIGNING.md')))).toBe('');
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

// The announcement's two languages: each has Part A and Part B, and both carry the same addresses and the same
// {{UPPER_SNAKE}} placeholders (filled by the operator in RUNBOOK Passo 1 and Passo 14, never in the repo).
const LANGS: Record<string, string[]> = { 'pt-BR': ['### Parte A — ', '### Parte B — '], en: ['### Part A — ', '### Part B — '] };
const PLACEHOLDER = /\{\{[A-Z_]+\}\}/g;
const setOf = (re: RegExp, text: string): string => [...new Set(text.match(re) ?? [])].sort().join(' ');
function announcementProblems(doc: string): string[] {
  const out: string[] = [];
  const [pt, en] = Object.entries(LANGS).map(([lang, parts]) => {
    const s = section(doc, `${lang}\n`);
    for (const p of [...parts, LEGACY_TOKEN]) if (!s.includes(p)) out.push(`${lang} lacks ${p.trim()}`);
    return s;
  }) as [string, string];
  if (setOf(ADDRESS, pt) !== setOf(ADDRESS, en)) out.push('pt-BR and en name different addresses');
  if (setOf(PLACEHOLDER, pt) !== setOf(PLACEHOLDER, en)) out.push('pt-BR and en carry different placeholders');
  return out;
}
// Applies `f` to the en section only.
const inEn = (f: (en: string) => string): string => {
  const [head, en] = read('ANNOUNCEMENT.md').split('\n## en\n') as [string, string];
  return `${head}\n## en\n${f(en)}`;
};

describe('ANNOUNCEMENT.md', () => {
  it('pt-BR and en each have Part A and Part B and the legacy token, with the same addresses and placeholders', () => {
    expect(flat(announcementProblems(read('ANNOUNCEMENT.md')))).toBe('');
  });
});

const gate12 = (lits: readonly string[]): string => `### Passo 12 — t\n${lits.join('\n')}\n`;
const step = (n: number, signOff = true): string =>
  `### Passo ${n} — t\n**Objetivo:** o\n**Comando:**\n    c\n**Checagem de saída:** x\n${signOff ? '**Sign-off:** Quem: ____\n' : ''}`;
const item = (n: number, signOff = true): string =>
  `### Item ${n} — t\n**O quê:** o\n**Como confirmar:** c\n${signOff ? '**Sign-off:** MB: ____  WiBX: ____\n' : ''}`;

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
  ['a Passo without Sign-off', stepProblems, step(0, false)],
  ['a skipped Passo number', stepProblems, step(0) + step(2)],
  ['a malformed Passo heading', stepProblems, `${step(0)}### Passo 1 - wrong dash\n`],
  ['a doc with no Passo', stepProblems, '# title only\n'],
  ['steps that stop before the last one', (d) => stepProblems(d, 1), step(0)],
  ['steps past the last one', (d) => stepProblems(d, 0), step(0) + step(1)],
  ['an Item without Sign-off', itemProblems, item(1, false)],
  ['a skipped Item number', itemProblems, item(1) + item(3)],
  ['Items numbered from 0', itemProblems, item(0) + item(1)],
  ['an en section that drops a placeholder', announcementProblems, inEn((en) => en.replaceAll('{{SAFE}}', 'the Safe'))],
  ['an en section that drops the vault placeholder', announcementProblems, inEn((en) => en.replaceAll('{{VAULT}}', 'the vault'))],
  ['an en section with a different address', announcementProblems, inEn((en) => `${en}\n${COLD_1}\n`)],
  ['an announcement without the en section', announcementProblems, inEn(() => '').replace('\n## en\n', '\n')],
  ['a checklist without the Cold 1', (d) => RULES.required!(d, 'MB-CHECKLIST.md'), REQUIRED['MB-CHECKLIST.md']!.filter((r) => r !== COLD_1).join('\n')],
  ['a runbook quoting another Safe proxy codehash', (d) => RULES.required!(d, 'RUNBOOK.md'),
    read('RUNBOOK.md').replaceAll('0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c', `0x${'00'.repeat(32)}`)],
  ['a governance doc quoting another guard slot', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('0x4a204f620c8c5ccdca3fd54d003badd85ba500436a431f0cbda4f558c93c34c8', `0x${'00'.repeat(32)}`)],
  ['a governance acceptance that drops the vault section', (d) => RULES.required!(d, 'GOVERNANCE.md'),
    read('GOVERNANCE.md').replaceAll('e a seção "Cofre de reserva" (incluindo o freio de emergência', 'e x')],
  ['a vault gate that locks before reading RPC_B', vaultGateProblems,
    gate12([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[4], VAULT_GATE[3], VAULT_GATE[5]])],
  ['a vault gate without the last-moment IGUAL comparison', vaultGateProblems, gate12(VAULT_GATE.filter((_, i) => i !== 5))],
  ['a vault gate that compares before the lock calldata', vaultGateProblems, gate12([VAULT_GATE[0], VAULT_GATE[1], VAULT_GATE[2], VAULT_GATE[3], VAULT_GATE[5], VAULT_GATE[4]])],
  ['a vault gate without the test withdraw', vaultGateProblems, gate12(VAULT_GATE.filter((_, i) => i !== 1))],
  ['a deploy Passo that also locks', vaultGateProblems, `### Passo 8 — t\ndeploy:mainnet\nlockBeneficiary\n${gate12(VAULT_GATE)}`],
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
];
// And must accept what the docs legitimately contain.
const GOOD: Array<[string, (doc: string) => string[], string]> = [
  ['a checksummed address and a 32-byte hash', (d) => RULES.addresses!(d, 'x.md'), `${LEGACY_TOKEN} 0x${'ab'.repeat(32)}`],
  ['an existing path, a launch output and a forward doc reference', (d) => RULES.paths!(d, 'x.md'),
    'packages/snapshot/src/main.ts, script/Deploy.s.sol, packages/contracts/deployments/1.json, packages/snapshot/out/$N/ and docs/launch/GOVERNANCE.md.'],
  ['an allowlisted host', (d) => RULES.hosts!(d, 'x.md'), 'https://sourcify.dev/server/v2/contract/1/$WBX'],
  ['the Ledger derivation-path flag', (d) => RULES.rawKeys!(d, 'x.md'), '--mnemonic-derivation-paths "$DEPLOYER_HD_PATH"'],
  ['consecutive steps', stepProblems, step(0) + step(1)],
  ['the vault gate in order', vaultGateProblems, gate12(VAULT_GATE)],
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
  ['EIP and ERC numbers', (d) => RULES.planning!(d, 'x.md'), 'endereço EIP-55 de um ERC-20'],
  ['the Passo 12b label near the word cap', (d) => RULES.oldCap!(d, 'x.md'), 'No Passo 12b o cap não muda.'],
];

describe('doc lint self-check', () => {
  it.each(BAD)('rejects %s', (_label, rule, sample) => {
    expect(rule(sample).length > 0).toBe(true);
  });
  it.each(GOOD)('accepts %s', (_label, rule, sample) => {
    expect(flat(rule(sample))).toBe('');
  });
});
