import { readFileSync } from 'node:fs';
import { type Address, erc20Abi, getAddress, type Hex, parseAbiItem, zeroAddress } from 'viem';
import { isChecksummed } from './exclusions.ts';
import { type BlockRef, DEPLOY_BLOCK, getLegacyLogs, LEGACY_TOKEN, type LegacyLog, MULTICALL_BATCH_BYTES, type Rpc } from './rpc.ts';

export type LabelKind = 'cex' | 'dex' | 'bridge' | 'system';
export type Label = { address: Address; kind: LabelKind; label: string; source: string };
export type Hop = {
  depth: number;
  from: Address;
  to: Address;
  value: string;
  blockNumber: string;
  logIndex: number;
  txHash: Hex;
  stop: LabelKind | 'visited' | 'max-depth' | null;
};
export type TaintReport = {
  block: { hash: Hex; number: string };
  maxDepth: number;
  roots: { address: Address; balance: string; inflow: string; outflow: string }[];
  hops: Hop[];
  // reconciled: its outflows were followed, so its full log history was checked against balanceOf.
  reached: { address: Address; balance: string; depth: number; flagged: boolean; reconciled: boolean }[];
};

export const MAX_DEPTH = 5;
const KINDS: readonly string[] = ['cex', 'dex', 'bridge', 'system'];
export const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const nonEmpty = (x: unknown): boolean => typeof x === 'string' && x.trim() !== '';

// Validates known-labels.json with parseExcluded's strictness. A wrong label stops a trace early.
export function parseLabels(raw: unknown): Label[] {
  if (!Array.isArray(raw)) throw new Error('known-labels.json must be an array');
  let prev = '';
  raw.forEach((item: unknown, i) => {
    const at = `labels[${i}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error(`${at} must be an object`);
    if (Object.keys(item).sort().join() !== 'address,kind,label,source')
      throw new Error(`${at} must have exactly the keys address, kind, label, source`);
    const { address, kind, label, source } = item as Record<string, unknown>;
    if (!isChecksummed(address)) throw new Error(`${at}.address must be a checksummed address`);
    const key = address.toLowerCase();
    // Sorted, so a duplicate is always the previous entry.
    if (key === prev) throw new Error(`${at}.address duplicates labels[${i - 1}]`);
    if (key < prev) throw new Error(`${at}.address is not sorted by lowercase address`);
    prev = key;
    if (!KINDS.includes(kind as string)) throw new Error(`${at}.kind must be one of ${KINDS.join(', ')}`);
    if (!nonEmpty(label)) throw new Error(`${at}.label must be a non-empty string`);
    if (!nonEmpty(source)) throw new Error(`${at}.source must be a non-empty string`);
  });
  return raw as Label[];
}

export const LABELS: readonly Label[] = parseLabels(
  JSON.parse(readFileSync(new URL('../known-labels.json', import.meta.url), 'utf8')),
);

type Pos = readonly [bigint, number];
type Taint = { pos: Pos; depth: number };
const key = (a: unknown) => String(a).toLowerCase();
const cmp = (x: Pos, y: Pos) => Number(x[0] - y[0]) || x[1] - y[1];
const before = (x: Pos, y: Pos) => cmp(x, y) < 0;
const byPos = (x: LegacyLog, y: LegacyLog) => cmp([x.blockNumber, x.logIndex], [y.blockNumber, y.logIndex]);

// Chronological taint over legacy Transfer logs from the roots up to N (RESEARCH "Taint algorithm").
// Pure: takes roots and labels, writes nothing, and only reports. Nothing here excludes anyone.
export async function traceTaint(
  rpc: Rpc,
  opts: { roots: readonly Address[]; labels: readonly Label[]; block: BlockRef; maxDepth?: number },
): Promise<TaintReport> {
  const { roots, block, maxDepth = MAX_DEPTH } = opts;
  // No roots would send to: [], which eth_getLogs reads as "any address".
  if (roots.length === 0 || !Number.isInteger(maxDepth) || maxDepth < 1)
    throw new Error('traceTaint needs >= 1 root and an integer maxDepth >= 1');
  const kind = new Map(opts.labels.map((l) => [key(l.address), l.kind]));
  const rootKeys = roots.map(key);
  const isRoot = new Set(rootKeys);
  // taints[a]: a's tainted inflows that no other one beats on both time and depth. A taint found
  // later through a longer path can still be earlier in chain order, so the start can move back.
  const taints = new Map<string, Taint[]>(rootKeys.map((r) => [r, [{ pos: [DEPLOY_BLOCK, -1], depth: 0 }]]));
  // Full outflow history (DEPLOY_BLOCK..N) of every expanded address, fetched once: a start that
  // moves back re-walks it with no new query.
  const outflows = new Map<string, LegacyLog[]>();
  // Depth a transfer carries: 1 + the shallowest expandable taint of its sender before it, or
  // undefined when it carries none. 0-value logs are the 0% tax legs (Pitfall 6); to 0x0 are burns.
  const carried = (l: LegacyLog): number | undefined => {
    if ((l.args.value as bigint) === 0n || key(l.args.to) === zeroAddress) return undefined;
    const p: Pos = [l.blockNumber, l.logIndex];
    const ds = (taints.get(key(l.args.from)) as Taint[]).filter((t) => t.depth < maxDepth && before(t.pos, p)).map((t) => t.depth);
    return ds.length === 0 ? undefined : Math.min(...ds) + 1;
  };
  const isStart = (a: string, l: LegacyLog) =>
    (taints.get(a) ?? []).some((t) => t.pos[0] === l.blockNumber && t.pos[1] === l.logIndex);

  for (;;) {
    const batch = [...taints.keys()].filter((a) => !outflows.has(a) && (taints.get(a) as Taint[]).some((t) => t.depth < maxDepth));
    if (batch.length === 0) break;
    for (const a of batch) outflows.set(a, []);
    // ponytail: the whole batch goes into one OR topic with no size cap; chunk it if a trace
    // ever fans out to hundreds of addresses and the provider rejects the filter.
    // viem drops logs whose indexed args miss the filter (rpc.test pins this), so every from is in batch.
    for (const l of await getLegacyLogs(rpc, TRANSFER, { from: batch.map((a) => getAddress(a)) }, DEPLOY_BLOCK, block.number))
      (outflows.get(key(l.args.from)) as LegacyLog[]).push(l);
    // One pass in chain order reaches the fixpoint for the fetched logs: a taint added at p only
    // changes what outflows after p carry, and those come later in the pass.
    for (const l of [...outflows.values()].flat().sort(byPos)) {
      const to = key(l.args.to);
      const depth = carried(l);
      if (depth === undefined || kind.has(to) || isRoot.has(to)) continue;
      const pos: Pos = [l.blockNumber, l.logIndex];
      const have = taints.get(to) ?? [];
      if (have.some((t) => !before(pos, t.pos) && t.depth <= depth)) continue; // no earlier and no shallower
      taints.set(to, [...have.filter((t) => before(t.pos, pos) || t.depth < depth), { pos, depth }]);
    }
  }

  const hops: Hop[] = [];
  for (const l of [...outflows.values()].flat().sort(byPos)) {
    const depth = carried(l);
    if (depth === undefined) continue;
    const to = key(l.args.to);
    const fresh = !isRoot.has(to) && isStart(to, l);
    hops.push({
      depth,
      from: getAddress(key(l.args.from)),
      to: getAddress(to),
      value: (l.args.value as bigint).toString(),
      blockNumber: l.blockNumber.toString(),
      logIndex: l.logIndex,
      txHash: l.transactionHash,
      stop: kind.get(to) ?? (!fresh ? 'visited' : depth === maxDepth ? 'max-depth' : null),
    });
  }
  // In chain order of each holder's first tainted inflow; depth is the shallowest it was reached at.
  const first = (ts: Taint[]) => ts.reduce((m, t) => (before(t.pos, m) ? t.pos : m), (ts[0] as Taint).pos);
  const reached: TaintReport['reached'] = [...taints.entries()]
    .filter(([a]) => !isRoot.has(a))
    .sort(([, x], [, y]) => cmp(first(x), first(y)))
    .map(([a, ts]) => ({
      address: getAddress(a),
      balance: '0',
      depth: Math.min(...ts.map((t) => t.depth)),
      flagged: false,
      reconciled: outflows.has(a),
    }));

  // Reconciliation (T-02-15): every legacy balance change emits Transfer, so for each followed
  // address (every root and every expanded holder) Σinflow − Σoutflow over its full history must
  // equal balanceOf at N exactly. The outflows are the very logs the walk used, so a page the
  // provider silently dropped anywhere in the followed tree shows up here and no report is produced.
  const followed = [...outflows.keys()];
  const inflows = await getLegacyLogs(rpc, TRANSFER, { to: followed.map((a) => getAddress(a)) }, DEPLOY_BLOCK, block.number);
  const accounts = [...rootKeys, ...reached.map((r) => key(r.address))];
  const balances = (await rpc.multicall({
    contracts: accounts.map((a) => ({ address: LEGACY_TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [getAddress(a)] })),
    allowFailure: false,
    blockNumber: block.number,
    batchSize: MULTICALL_BATCH_BYTES,
  } as unknown as Parameters<Rpc['multicall']>[0])) as unknown as bigint[];
  const balanceOf = new Map(accounts.map((a, i) => [a, balances[i] as bigint]));
  // One pass over the inflows; outflows are already grouped by sender.
  const inSum = new Map<string, bigint>();
  for (const l of inflows) inSum.set(key(l.args.to), (inSum.get(key(l.args.to)) ?? 0n) + (l.args.value as bigint));
  const problems: string[] = [];
  const reconcile = (a: string) => {
    const inflow = inSum.get(a) ?? 0n;
    const outflow = (outflows.get(a) as LegacyLog[]).reduce((s, l) => s + (l.args.value as bigint), 0n);
    const balance = balanceOf.get(a) as bigint;
    if (inflow - outflow !== balance)
      problems.push(
        `${isRoot.has(a) ? 'root' : 'holder'} ${getAddress(a)}: logs give inflow ${inflow} - outflow ${outflow} = ${inflow - outflow}, balanceOf at ${block.number} is ${balance}`,
      );
    return { address: getAddress(a), balance: balance.toString(), inflow: inflow.toString(), outflow: outflow.toString() };
  };
  const rootRows = rootKeys.map(reconcile);
  for (const a of followed) if (!isRoot.has(a)) reconcile(a);
  if (problems.length > 0) throw new Error(`taint logs do not reconcile with balanceOf (incomplete provider history):\n${problems.join('\n')}`);
  for (const r of reached) {
    const b = balanceOf.get(key(r.address)) as bigint;
    r.balance = b.toString();
    r.flagged = b > 0n;
  }
  return { block: { hash: block.hash, number: block.number.toString() }, maxDepth, roots: rootRows, hops, reached };
}

export function renderTaintMd(r: TaintReport): string {
  const flagged = r.reached.filter((x) => x.flagged);
  return [
    `# Taint trace at block ${r.block.number}`,
    '',
    `- Block N: ${r.block.number} (hash \`${r.block.hash}\`)`,
    `- Roots: the ${r.roots.length} addresses in excluded.json`,
    `- Source: legacy \`Transfer\` logs from deploy block ${DEPLOY_BLOCK} to N; balances read at N`,
    '',
    '## Stop rules',
    '',
    '- A transfer to an address in known-labels.json is a hop whose stop is its kind (cex, dex, bridge, system); it is not expanded.',
    '- A transfer to a root, or one that gives its recipient neither an earlier nor a shallower taint than it already has, is a hop with stop `visited`.',
    `- A transfer that arrives at depth ${r.maxDepth} gets stop \`max-depth\` and is not followed. Its recipient is expanded only if another inflow tainted it at a shallower depth.`,
    '- Transfers with value 0 (the 0% tax legs) and burns (transfers to 0x0) are skipped.',
    "- Only transfers after an address's first tainted inflow in chain order (block, logIndex), over every path, are followed.",
    '- Each followed transfer has depth 1 + the shallowest depth its sender was tainted at before it; a reached holder shows its shallowest depth.',
    '',
    '## Reconciliation',
    '',
    'For every root and every reached holder whose outflows were followed (reconciled: yes), Σ inflow − Σ outflow over its',
    'full log history equals balanceOf at N (checked; a mismatch aborts with no report). The outflows checked are the very',
    'logs the trace walked, so a page the provider dropped from them is a mismatch (unless dropped inflows cancel it exactly).',
    'Holders reached only at max depth are not followed and are not reconciled (their balance is read directly at N); labeled',
    'addresses are neither followed nor reconciled.',
    '',
    '| root | inflow (wei) | outflow (wei) | balanceOf at N (wei) |',
    '|------|--------------|---------------|----------------------|',
    ...r.roots.map((x) => `| \`${x.address}\` | ${x.inflow} | ${x.outflow} | ${x.balance} |`),
    '',
    `## Hops (${r.hops.length})`,
    '',
    '| depth | from | to | value (wei) | block | logIndex | tx | stop |',
    '|-------|------|----|-------------|-------|----------|----|------|',
    ...r.hops.map(
      (h) =>
        `| ${h.depth} | \`${h.from}\` | \`${h.to}\` | ${h.value} | ${h.blockNumber} | ${h.logIndex} | \`${h.txHash}\` | ${h.stop ?? 'none (expanded)'} |`,
    ),
    '',
    `Reached holders (unlabeled, non-root): ${r.reached.length}. With balance > 0 at N: ${flagged.length}.`,
    '',
    '## Flagged for human review',
    '',
    ...(flagged.length === 0
      ? ['None.']
      : [
          '| holder | depth | balanceOf at N (wei) | reconciled |',
          '|--------|-------|----------------------|------------|',
          ...flagged.map((x) => `| \`${x.address}\` | ${x.depth} | ${x.balance} | ${x.reconciled ? 'yes' : 'no (max depth)'} |`),
        ]),
    '',
    'This trace only flags: nothing is auto-excluded. A flagged holder needs human review before anyone edits',
    'excluded.json, which changes only through a reviewed commit with evidence.',
    '',
  ].join('\n');
}
