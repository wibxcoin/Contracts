import { readFileSync } from 'node:fs';
import { type Address, getAddress } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import { toJson } from './json.ts';
import { DEPLOY_BLOCK, LEGACY_TOKEN, type Rpc } from './rpc.ts';
import { LABELS, type Label, MAX_DEPTH, parseLabels, renderTaintMd, type TaintReport, traceTaint } from './taint.ts';

const ser = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
const errOf = async (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message);
const hash = (i: number): `0x${string}` => `0x${i.toString(16).padStart(64, '0')}`;
const ad = (i: number): Address => getAddress(`0x${i.toString(16).padStart(40, '0')}`);
const low = (a: string) => a.toLowerCase();

const N = DEPLOY_BLOCK + 1000n;
const BLOCK = { number: N, hash: hash(0xb10c) } as const;
const ZERO = '0x0000000000000000000000000000000000000000';
const [A, B, C, D, E, L] = [ad(0xa1), ad(0xb2), ad(0xc3), ad(0xd4), ad(0xe5), ad(0x1abe1)];
const LAB: Label[] = [{ address: L, kind: 'cex', label: 'Some exchange', source: 'test' }];

type T = { from: Address; to: Address; value?: bigint; at: number; logIndex?: number };

// getLogs answers from an in-memory transfer list, honouring args.from / args.to (OR arrays) and the
// block range. Balances default to each account's net flow, so reconciliation holds unless overridden.
function fakeRpc(transfers: T[], opts: { balances?: Record<string, bigint> } = {}) {
  const logs = transfers.map((t, i) => ({
    address: LEGACY_TOKEN,
    args: { from: t.from, to: t.to, value: t.value ?? 1n },
    blockNumber: DEPLOY_BLOCK + BigInt(t.at),
    logIndex: t.logIndex ?? i,
    removed: false,
    transactionHash: hash(i + 1),
  }));
  const net: Record<string, bigint> = {};
  for (const l of logs) {
    net[low(l.args.to)] = (net[low(l.args.to)] ?? 0n) + l.args.value;
    net[low(l.args.from)] = (net[low(l.args.from)] ?? 0n) - l.args.value;
  }
  const balances = { ...net, ...opts.balances };
  const match = (xs: unknown, a: string) => xs === undefined || (xs as string[]).some((x) => low(x) === low(a));
  const getLogs = vi.fn(async (p: { args?: { from?: string[]; to?: string[] }; fromBlock: bigint; toBlock: bigint }) => {
    const out = logs.filter(
      (l) => l.blockNumber >= p.fromBlock && l.blockNumber <= p.toBlock && match(p.args?.from, l.args.from) && match(p.args?.to, l.args.to),
    );
    return out;
  });
  const multicall = vi.fn(
    async (p: {
      contracts: { address: string; functionName: string; args: string[] }[];
      allowFailure?: boolean;
      blockNumber?: bigint;
      batchSize?: number;
    }) =>
    p.contracts.map((c) => balances[low(String(c.args[0]))] ?? 0n),
  );
  return { rpc: { getLogs, multicall } as unknown as Rpc, getLogs, multicall };
}

const trace = (transfers: T[], roots: Address[] = [A], extra: { labels?: Label[]; maxDepth?: number } = {}) => {
  const f = fakeRpc(transfers);
  return { ...f, report: traceTaint(f.rpc, { roots, labels: extra.labels ?? LAB, block: BLOCK, maxDepth: extra.maxDepth }) };
};
const hops = (r: TaintReport) => ser(r.hops.map((h) => `${h.depth}:${h.from}>${h.to}:${h.stop}`));
const reached = (r: TaintReport) => ser(r.reached.map((x) => `${x.address}@${x.depth}`));
const fromQueries = (getLogs: ReturnType<typeof fakeRpc>['getLogs']) =>
  getLogs.mock.calls.map((c) => c[0]).filter((p) => p.args?.from !== undefined);

describe('known-labels.json', () => {
  it('LABELS has 7 entries sorted by lowercase address in toJson format', () => {
    const text = readFileSync(new URL('../known-labels.json', import.meta.url), 'utf8');
    const keys = LABELS.map((l) => low(l.address));
    expect(`${LABELS.length} ${ser(keys) === ser([...keys].sort())} ${text === toJson(JSON.parse(text))}`).toBe('7 true true');
    expect(LABELS.some((l) => l.address === '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' && l.kind === 'cex')).toBe(true);
  });
});

describe('parseLabels', () => {
  const ok = { address: A, kind: 'cex', label: 'x', source: 'y' };
  it('accepts a valid list', () => {
    expect(ser(parseLabels([ok, { ...ok, address: B, kind: 'system' }]))).toBe(ser([ok, { ...ok, address: B, kind: 'system' }]));
  });
  it.each([
    ['non-array', { a: 1 }, 'array'],
    ['non-object item', [1], 'object'],
    ['lowercase address', [{ ...ok, address: low(A) }], 'checksummed'],
    ['invalid address', [{ ...ok, address: '0x123' }], 'checksummed'],
    ['duplicate address', [ok, { ...ok, label: 'z' }], 'duplicates'],
    ['unsorted', [{ ...ok, address: B }, ok], 'sorted'],
    ['bad kind', [{ ...ok, kind: 'wallet' }], 'kind'],
    ['empty label', [{ ...ok, label: ' ' }], 'label'],
    ['empty source', [{ ...ok, source: '' }], 'source'],
    ['missing key', [{ address: A, kind: 'cex', label: 'x' }], 'exactly the keys'],
    ['extra key', [{ ...ok, note: 'n' }], 'exactly the keys'],
  ])('rejects %s', (_name, raw, msg) => {
    let m = 'no error';
    try {
      parseLabels(raw);
    } catch (e) {
      m = (e as Error).message;
    }
    expect(m.includes(msg) ? 'ok' : m).toBe('ok');
  });
});

describe('traceTaint inputs', () => {
  // roots [] would send to: [] (a wildcard topic: every Transfer); maxDepth 0 crashed in reconcile.
  it.each([
    ['no roots', [], undefined],
    ['maxDepth 0', [A], 0],
    ['maxDepth -1', [A], -1],
    ['fractional maxDepth', [A], 1.5],
  ] as [string, Address[], number | undefined][])('rejects %s before any request', async (_name, roots, maxDepth) => {
    const { report, getLogs, multicall } = trace([{ from: A, to: B, at: 1 }], roots, { maxDepth });
    const m = await errOf(report);
    expect(`${m} ${getLogs.mock.calls.length + multicall.mock.calls.length}`).toBe('traceTaint needs >= 1 root and an integer maxDepth >= 1 0');
  });
});

describe('traceTaint walk', () => {
  it('follows two fresh hops', async () => {
    const r = await trace([
      { from: A, to: B, at: 1 },
      { from: B, to: C, at: 2 },
    ]).report;
    expect(hops(r)).toBe(ser([`1:${A}>${B}:null`, `2:${B}>${C}:null`]));
    expect(reached(r)).toBe(ser([`${B}@1`, `${C}@2`]));
    expect(`${r.maxDepth} ${r.block.number} ${r.block.hash}`).toBe(`${MAX_DEPTH} ${N} ${BLOCK.hash}`);
  });

  it('stops at a labeled address', async () => {
    const { report, getLogs } = trace([
      { from: A, to: L, at: 1 },
      { from: L, to: D, at: 2 },
      { from: A, to: L, at: 3 },
    ]);
    const r = await report;
    expect(hops(r)).toBe(ser([`1:${A}>${L}:cex`, `1:${A}>${L}:cex`]));
    expect(reached(r)).toBe('[]');
    expect(fromQueries(getLogs).length).toBe(1);
  });

  it('marks transfers to a root or an already reached address as visited', async () => {
    const r = await trace(
      [
        { from: A, to: B, at: 1 },
        { from: A, to: C, at: 2 },
        { from: A, to: C, at: 3 },
      ],
      [A, B],
    ).report;
    expect(hops(r)).toBe(ser([`1:${A}>${B}:visited`, `1:${A}>${C}:null`, `1:${A}>${C}:visited`]));
    expect(reached(r)).toBe(ser([`${C}@1`]));
  });

  it('skips 0-value transfers and burns', async () => {
    const r = await trace([
      { from: A, to: B, value: 0n, at: 1 },
      { from: A, to: ZERO as Address, value: 5n, at: 2 },
    ]).report;
    expect(`${hops(r)} ${reached(r)}`).toBe('[] []');
  });

  it('ignores outflows before the first tainted inflow', async () => {
    const r = await trace([
      { from: B, to: C, at: 1 },
      { from: B, to: E, at: 2, logIndex: 0 },
      { from: A, to: B, at: 2, logIndex: 1 },
      { from: B, to: D, at: 3 },
    ]).report;
    expect(hops(r)).toBe(ser([`1:${A}>${B}:null`, `2:${B}>${D}:null`]));
  });

  it('caps the trace at depth 5 and at opts.maxDepth', async () => {
    const chain = [A, ...[1, 2, 3, 4, 5, 6].map((i) => ad(0xf00 + i))];
    const ts = chain.slice(1).map((to, i) => ({ from: chain[i] as Address, to, at: i + 1 }));
    const r = await trace(ts).report;
    expect(hops(r)).toBe(ser(ts.slice(0, 5).map((t, i) => `${i + 1}:${t.from}>${t.to}:${i === 4 ? 'max-depth' : null}`)));
    expect(reached(r)).toBe(ser(chain.slice(1, 6).map((a, i) => `${a}@${i + 1}`)));
    const r2 = await trace(ts, [A], { maxDepth: 2 }).report;
    expect(`${r2.maxDepth} ${hops(r2)}`).toBe(`2 ${ser([`1:${A}>${chain[1]}:null`, `2:${chain[1]}>${chain[2]}:max-depth`])}`);
  });

  it('queries each new frontier once over its full history DEPLOY_BLOCK..N, and stops on an empty frontier', async () => {
    const { report, getLogs } = trace([
      { from: A, to: C, at: 3 },
      { from: A, to: B, at: 5 },
    ]);
    await report;
    // join, not nested JSON: vitest's tap-flat output mis-escapes quotes inside quotes.
    const q = fromQueries(getLogs).map((p) => `${p.args?.from?.join(',')} ${p.fromBlock} ${p.toBlock}`);
    expect(`${q.length}: ${q.join(' | ')}`).toBe(`2: ${A} ${DEPLOY_BLOCK} ${N} | ${C},${B} ${DEPLOY_BLOCK} ${N}`);
  });

  it('follows the chronologically first tainted inflow even when it arrives through a longer path', async () => {
    // B is first reached at depth 1 via A>B@500, but C>B@200 tainted it earlier, so B>D@300 carries taint.
    const { report, getLogs } = trace([
      { from: A, to: C, at: 100 },
      { from: C, to: B, at: 200 },
      { from: B, to: D, at: 300 },
      { from: A, to: B, at: 500 },
    ]);
    const r = await report;
    expect(hops(r)).toBe(ser([`1:${A}>${C}:null`, `2:${C}>${B}:null`, `3:${B}>${D}:null`, `1:${A}>${B}:null`]));
    expect(ser(r.reached.map((x) => `${x.address}@${x.depth}:${x.flagged}`))).toBe(ser([`${C}@1:false`, `${B}@1:true`, `${D}@3:true`]));
    // B's history is fetched once and re-walked from the earlier inflow, not refetched.
    expect(fromQueries(getLogs).map((p) => p.args?.from?.join(',')).join(' | ')).toBe(`${A} | ${C},${B} | ${D}`);
  });

  it('carries the shallowest depth tainted before each outflow, so max-depth inflows do not expand', async () => {
    // maxDepth 2: B's earliest taint (C>B@2) is at depth 2, so B>D@3 is not followed; A>B@5 makes B depth 1.
    const r = await trace(
      [
        { from: A, to: C, at: 1 },
        { from: C, to: B, at: 2 },
        { from: B, to: D, at: 3 },
        { from: A, to: B, at: 5 },
        { from: B, to: E, at: 6 },
      ],
      [A],
      { maxDepth: 2 },
    ).report;
    expect(hops(r)).toBe(ser([`1:${A}>${C}:null`, `2:${C}>${B}:max-depth`, `1:${A}>${B}:null`, `2:${B}>${E}:max-depth`]));
    expect(reached(r)).toBe(ser([`${C}@1`, `${B}@1`, `${E}@2`]));
  });
});

describe('traceTaint reconciliation and flags', () => {
  const run = (transfers: T[], roots: Address[], opts: Parameters<typeof fakeRpc>[1] = {}) => {
    const f = fakeRpc(transfers, opts);
    return { ...f, report: traceTaint(f.rpc, { roots, labels: LAB, block: BLOCK }) };
  };

  it('reports inflow, outflow (tax legs and burns included) and balanceOf at N per root', async () => {
    const r = await run(
      [
        { from: ZERO as Address, to: A, value: 10n, at: 1 },
        { from: A, to: L, value: 0n, at: 2 },
        { from: A, to: C, value: 4n, at: 3 },
        { from: A, to: ZERO as Address, value: 1n, at: 4 },
        { from: D, to: B, value: 7n, at: 5 },
      ],
      [A, B],
    ).report;
    expect(ser(r.roots.map((x) => `${x.address}:${x.inflow}-${x.outflow}=${x.balance}`))).toBe(ser([`${A}:10-5=5`, `${B}:7-0=7`]));
  });

  it('rejects when logs do not reconcile with balanceOf', async () => {
    const { report } = run(
      [
        { from: ZERO as Address, to: A, value: 1000n, at: 1 },
        { from: A, to: B, value: 1n, at: 2 },
      ],
      [A],
      { balances: { [low(A)]: 998n } },
    );
    const m = await errOf(report);
    expect(`${m.includes(A)} ${m.includes('999')} ${m.includes('998')}`).toBe('true true true');
  });

  it('reconciles every followed holder, not only the roots, and names a holder whose logs fall short', async () => {
    const ts: T[] = [
      { from: A, to: B, value: 5n, at: 1 },
      { from: B, to: C, value: 2n, at: 2 },
    ];
    const ok = await run(ts, [A]).report;
    expect(ser(ok.reached.map((x) => `${x.address}:${x.reconciled}`))).toBe(ser([`${B}:true`, `${C}:true`]));
    // B's outflow history came back short of balanceOf (as if a page were silently dropped).
    const m = await errOf(run(ts, [A], { balances: { [low(B)]: 4n } }).report);
    expect(`${m.includes(`holder ${B}`)} ${m.includes('= 3')} ${m.includes('is 4')}`).toBe('true true true');
  });

  it('does not reconcile a holder stopped at max depth (its outflows are never followed)', async () => {
    const f = fakeRpc([
      { from: A, to: B, value: 5n, at: 1 },
      { from: B, to: C, value: 2n, at: 2 },
    ]);
    const r = await traceTaint(f.rpc, { roots: [A], labels: LAB, block: BLOCK, maxDepth: 1 });
    expect(ser(r.reached.map((x) => `${x.address}:${x.reconciled}`))).toBe(ser([`${B}:false`]));
    expect(renderTaintMd(r).includes(`| \`${B}\` | 1 | 3 | no (max depth) |`)).toBe(true);
    const to = f.getLogs.mock.calls.map((c) => c[0].args?.to).filter((x) => x !== undefined);
    expect(ser(to)).toBe(ser([[A]]));
  });

  it('flags a reached holder with balance', async () => {
    const r = await run(
      [
        { from: A, to: B, value: 5n, at: 1 },
        { from: A, to: C, value: 3n, at: 2 },
        { from: C, to: D, value: 3n, at: 3 },
      ],
      [A],
    ).report;
    expect(ser(r.reached.map((x) => `${x.address}@${x.depth}:${x.balance}:${x.flagged}`))).toBe(
      ser([`${B}@1:5:true`, `${C}@1:0:false`, `${D}@2:3:true`]),
    );
    expect(toJson(r).includes('"flagged": true')).toBe(true);
  });

  it('reconciles in time linear in the logs: a hub fanning out to 2K holders reads to no more than ~2x as often as K', async () => {
    // Counts reads of args.to across every returned log. Summing inflows per followed address
    // (review iteration 2 IN-06) is followed x inflows, so doubling K would quadruple the reads.
    const toReads = async (k: number) => {
      let reads = 0;
      const f = fakeRpc(Array.from({ length: k }, (_, i) => ({ from: A, to: ad(0x1000 + i), at: i + 1 })));
      const counted = (l: { args: Record<string, unknown> }) => {
        const { to, ...rest } = l.args;
        const args = Object.defineProperty({ ...rest }, 'to', { enumerable: true, get: () => (reads++, to) });
        return { ...l, args };
      };
      const getLogs = async (p: Parameters<typeof f.getLogs>[0]) => (await f.getLogs(p)).map(counted);
      await traceTaint({ ...f.rpc, getLogs } as unknown as Rpc, { roots: [A], labels: LAB, block: BLOCK });
      return reads;
    };
    const [r1, r2] = [await toReads(200), await toReads(400)];
    expect(r2 < 3 * r1 ? 'linear' : `quadratic: ${r1} -> ${r2}`).toBe('linear');
  });

  it('reads balances at N with allowFailure false, only the roots when nothing is reached', async () => {
    const shape = (m: ReturnType<typeof fakeRpc>['multicall']) =>
      `${m.mock.calls.length}: ` +
      m.mock.calls
        .map(([p]) => `${p.blockNumber} ${p.allowFailure} ${p.batchSize} ${p.contracts.map((c) => `${c.address}.${c.functionName}(${c.args})`).join(',')}`)
        .join(' | ');
    const none = run([{ from: A, to: L, at: 1 }], [A]);
    await none.report;
    expect(shape(none.multicall)).toBe(`1: ${N} false 65536 ${LEGACY_TOKEN}.balanceOf(${A})`);
    const some = run([{ from: A, to: B, at: 1 }], [A]);
    await some.report;
    expect(shape(some.multicall)).toBe(`1: ${N} false 65536 ${LEGACY_TOKEN}.balanceOf(${A}),${LEGACY_TOKEN}.balanceOf(${B})`);
  });
});

describe('renderTaintMd', () => {
  const missing = (md: string, parts: string[]) => ser(parts.filter((p) => !md.includes(p)));

  it('shows block, stop rules, roots, hops and the flagged holders', async () => {
    const r = await traceTaint(
      fakeRpc([
        { from: A, to: B, value: 5n, at: 1 },
        { from: A, to: L, value: 2n, at: 2 },
      ]).rpc,
      { roots: [A], labels: LAB, block: BLOCK },
    );
    const md = renderTaintMd(r);
    expect(
      missing(md, [
        `block ${N}`,
        BLOCK.hash,
        'A transfer that arrives at depth 5 gets stop `max-depth` and is not followed',
        'expanded only if another inflow tainted it at a shallower depth',
        'Holders reached only at max depth are not followed',
        'known-labels.json',
        'visited',
        'value 0',
        'burns',
        `| \`${A}\` | 0 | 7 | -7 |`,
        `| 1 | \`${A}\` | \`${B}\` | 5 |`,
        '| cex |',
        '## Flagged for human review',
        `| \`${B}\` | 1 | 5 | yes |`,
        'Σ inflow − Σ outflow',
        'not reconciled',
        'nothing is auto-excluded',
        'excluded.json',
      ]),
    ).toBe('[]');
  });

  it('says none when no holder is flagged', async () => {
    const r = await traceTaint(fakeRpc([{ from: A, to: L, at: 1 }]).rpc, { roots: [A], labels: LAB, block: BLOCK });
    expect(missing(renderTaintMd(r), ['## Flagged for human review', 'None.', 'nothing is auto-excluded'])).toBe('[]');
  });
});
