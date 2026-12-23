import { readdirSync, readFileSync } from 'node:fs';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { type Address, type Hex, keccak256, toBytes } from 'viem';
import { describe, expect, it } from 'vitest';
import { EXCLUDED, UNREDEEMABLE } from './exclusions.ts';
import { labelAddress } from './fixture.ts';
import { toJson } from './json.ts';
import { type Report, renderReportMd } from './report.ts';
import { DEPLOY_BLOCK, LEGACY_TOKEN, MULTICALL3_BLOCK, type Rpc } from './rpc.ts';
import { shards } from './shards.ts';
import { snapshot } from './snapshot.ts';
import { buildTree, MIGRATION_SUPPLY, RESERVE_SUPPLY, type TreeValue } from './tree.ts';
import { verifyMeta } from './verify.ts';
import type { Verdict } from './verdicts.ts';

// The tiny fake chain (planner-computed with the repo's buildTree).
const N = MULTICALL3_BLOCK;
const H: Hex = `0x${'ab'.repeat(32)}`;
const ZERO: Address = '0x0000000000000000000000000000000000000000';
const A = labelAddress('alice');
const B = labelAddress('bob');
const C = labelAddress('carol');
const D = labelAddress('dave');
const R: Address = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744'; // excluded
const ROOT = '0xc8bcb6ae99efbdb9318ff303d104e4750c97dfe2edc694ed0ca806052c86cbc0';
const TREASURY = '11999999999999999999999999905';

type Log = { from: Address; to: Address; value: bigint; block: bigint };
// hashes: what successive blockNumber reads return (the last one repeats); reverse: logs come back newest first.
// codes: getCode answers by lowercase address (undefined = no code); codeFail: getCode rejects with it.
type Chain = {
  logs: Log[];
  balances: Record<string, bigint>;
  supply: bigint;
  head: bigint;
  hashes?: Hex[];
  reverse?: boolean;
  codes?: Record<string, Hex>;
  codeFail?: Error;
};
type Multicall = { contracts: { address: string; functionName: string; args?: readonly unknown[] }[]; blockNumber?: bigint; blockHash?: Hex; requireCanonical?: boolean };

const TINY: Chain = {
  logs: [
    { from: ZERO, to: A, value: 100n, block: DEPLOY_BLOCK + 1n },
    { from: A, to: B, value: 40n, block: DEPLOY_BLOCK + 2n },
    { from: A, to: C, value: 10n, block: DEPLOY_BLOCK + 3n },
    { from: C, to: D, value: 10n, block: DEPLOY_BLOCK + 4n },
    { from: B, to: R, value: 5n, block: DEPLOY_BLOCK + 5n },
  ],
  balances: { [A.toLowerCase()]: 50n, [B.toLowerCase()]: 35n, [D.toLowerCase()]: 10n, [R.toLowerCase()]: 5n },
  supply: 100n,
  head: N + 100n,
};

// RESEARCH Pattern 6: logs filtered by range and shaped like viem decoded logs; multicall answers
// totalSupply or balanceOf(args[0]) (0n by default). Every multicall argument and getLogs call is recorded.
function chainRpc(c: Chain = TINY) {
  const multicalls: Multicall[] = [];
  const counts = { getLogs: 0, reads: 0, getCode: 0 };
  const rpc = {
    getBlock: async (p: { blockNumber?: bigint; blockTag?: string }) => {
      if (p.blockTag === 'finalized') return { number: c.head, hash: H };
      const hs = c.hashes ?? [H];
      return { number: p.blockNumber, hash: hs[Math.min(counts.reads++, hs.length - 1)] };
    },
    getLogs: async (p: { fromBlock: bigint; toBlock: bigint }) => {
      counts.getLogs++;
      const hit = c.logs
        .filter((l) => l.block >= p.fromBlock && l.block <= p.toBlock)
        .map((l) => ({
          address: LEGACY_TOKEN,
          args: { from: l.from, to: l.to, value: l.value },
          blockNumber: l.block,
          logIndex: 0,
          removed: false,
          transactionHash: `0x${'aa'.repeat(32)}`,
        }));
      return c.reverse ? hit.reverse() : hit;
    },
    getCode: async (p: { address: Address; blockNumber?: bigint; blockHash?: Hex; requireCanonical?: boolean }) => {
      counts.getCode++;
      if (c.codeFail) throw c.codeFail;
      if (p.blockNumber !== undefined || p.blockHash !== H || p.requireCanonical !== true) throw new Error(`getCode at ${p.blockNumber}/${p.blockHash}`);
      return c.codes?.[p.address.toLowerCase()];
    },
    multicall: async (p: Multicall) => {
      multicalls.push(p);
      // WR-01: every state read is bound to the block hash resolved at the start.
      if (p.blockNumber !== undefined || p.blockHash !== H || p.requireCanonical !== true) throw new Error(`multicall at ${p.blockNumber}/${p.blockHash}`);
      return p.contracts.map((x) => (x.functionName === 'totalSupply' ? c.supply : (c.balances[String(x.args?.[0]).toLowerCase()] ?? 0n)));
    },
  } as unknown as Rpc;
  return { rpc, multicalls, counts };
}

// TAP-safe: a rejection becomes one line, compared with toBe.
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: Error) => `rejected: ${e.message}`,
  );
type Meta = Record<string, string | number | undefined>;
type Dump = { values: { value: [string, string] }[] };

describe('snapshot on the tiny fake chain', () => {
  it('tree.json is the dump of buildTree(A 50, B 35, D 10) and its root is pinned', async () => {
    const { files } = await snapshot(chainRpc().rpc, N);
    const { tree } = buildTree([
      [A, 50n],
      [B, 35n],
      [D, 10n],
    ]);
    expect(`${tree.root} equal=${files['tree.json'] === toJson(tree.dump())}`).toBe(`${ROOT} equal=true`);
  });

  it('meta.json is byte-for-byte the 10-key contract', async () => {
    const { files } = await snapshot(chainRpc().rpc, N);
    const want = toJson({
      block: '14353601',
      blockHash: H,
      excluded: ['0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744', '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478'],
      generatedBy: 'packages/snapshot snapshot --block 14353601',
      leafCount: 3,
      legacyTotalSupply: '100',
      root: ROOT,
      treasury: TREASURY,
      treeTotal: '95',
      unredeemable: [
        '0x000000000000000000000000000000000000dEaD',
        '0x000000000004444c5dc75cB358380D2e3dE08A90',
        '0xbB97e381F1d1e94ffa2A5844F6875e6146981009',
        '0xBeD07c0fe8F8Bb43514504560B7Ab1aeFF628A9D',
        '0xcF83Ee741DfCF03935427d884F64Edd13203C75D',
      ],
    });
    // Same bytes on one line (tap-flat cannot carry a multi-line failure); no meta value contains '|'.
    const oneLine = (x: string) => x.replaceAll('\n', '|');
    expect(oneLine(files['meta.json'] ?? 'missing')).toBe(oneLine(want));
  });

  it('the summary carries manifest= the keccak256 of the meta.json bytes', async () => {
    const { files, summary } = await snapshot(chainRpc().rpc, N);
    const manifest = keccak256(toBytes(files['meta.json'] as string));
    expect(`${summary.includes(` root=${ROOT} manifest=${manifest}`)} ${summary.split(' manifest=').length}`).toBe('true 2');
  });

  it('verifyMeta accepts the generated meta.json', async () => {
    const { files } = await snapshot(chainRpc().rpc, N);
    expect(verifyMeta(files['meta.json'] as string)).toEqual([]);
  });

  it('the excluded R (balance 5) is not a leaf and its 5 lands in the treasury', async () => {
    const { files } = await snapshot(chainRpc().rpc, N);
    const dump = JSON.parse(files['tree.json'] ?? '{"values":[]}') as Dump;
    const meta = JSON.parse(files['meta.json'] ?? '{}') as Meta;
    const hasR = dump.values.some((v) => v.value[0].toLowerCase() === R.toLowerCase());
    expect(`leaves=${dump.values.length} hasR=${hasR} treeTotal=${meta.treeTotal} treasury=${meta.treasury}`).toBe(
      `leaves=3 hasR=false treeTotal=95 treasury=${TREASURY}`,
    );
  });

  it('a totalSupply of 101 rejects with Σ 100 against 101, before any exclusion', async () => {
    const { rpc } = chainRpc({ ...TINY, supply: 101n });
    expect(await outcome(snapshot(rpc, N))).toBe(`rejected: Σ balanceOf at block ${N} is 100 but totalSupply is 101`);
  });

  it('a legacy totalSupply above MIGRATION_SUPPLY rejects naming both values', async () => {
    const over = MIGRATION_SUPPLY + 1n;
    const { rpc } = chainRpc({ ...TINY, balances: { [A.toLowerCase()]: over }, supply: over });
    expect(await outcome(snapshot(rpc, N))).toBe(`rejected: legacy totalSupply ${over} at block ${N} exceeds MIGRATION_SUPPLY ${MIGRATION_SUPPLY}`);
  });

  it('a treeTotal above MIGRATION_SUPPLY (negative treasury) rejects before any file is built', async () => {
    // Σ still equals totalSupply ≤ MIGRATION_SUPPLY, but a negative balance from the provider lifts the leaves over the cap.
    const { rpc } = chainRpc({ ...TINY, balances: { [A.toLowerCase()]: MIGRATION_SUPPLY + 1n, [B.toLowerCase()]: -2n }, supply: MIGRATION_SUPPLY - 1n });
    expect(await outcome(snapshot(rpc, N))).toBe(`rejected: treeTotal ${MIGRATION_SUPPLY + 1n} exceeds MIGRATION_SUPPLY ${MIGRATION_SUPPLY} (treasury would be -1)`);
  });

  it('snapshot rejects when the block hash changes between reads', async () => {
    const H2: Hex = `0x${'cd'.repeat(32)}`;
    const { rpc } = chainRpc({ ...TINY, hashes: [H, H2] });
    expect(await outcome(snapshot(rpc, N))).toBe(`rejected: block ${N} hash changed between reads: ${H} then ${H2}`);
  });

  it('an N above the finalized head rejects and never calls getLogs or multicall', async () => {
    const { rpc, multicalls, counts } = chainRpc({ ...TINY, head: N - 1n });
    const o = await outcome(snapshot(rpc, N));
    expect(`${o} getLogs=${counts.getLogs} multicall=${multicalls.length}`).toBe(
      `rejected: block ${N} is above finalized ${N - 1n} getLogs=0 multicall=0`,
    );
  });

  it('two runs, and a run whose logs come back in reverse order, produce identical files', async () => {
    const [x, y, z] = await Promise.all([snapshot(chainRpc().rpc, N), snapshot(chainRpc().rpc, N), snapshot(chainRpc({ ...TINY, reverse: true }).rpc, N)]);
    const same = (p: Record<string, string>, q: Record<string, string>) =>
      Object.keys(p).sort().join() === Object.keys(q).sort().join() && Object.keys(p).every((k) => p[k] === q[k]);
    expect(`files=${Object.keys(x.files).length >= 2} twice=${same(x.files, y.files)} reversed=${same(x.files, z.files)}`).toBe(
      'files=true twice=true reversed=true',
    );
  });

  it('the hacker (no Transfer, balance 0) and R are multicall candidates and never leaves', async () => {
    const HACKER = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
    const { rpc, multicalls } = chainRpc();
    const { files } = await snapshot(rpc, N);
    const asked = new Set(multicalls.flatMap((m) => m.contracts.map((c) => String(c.args?.[0]).toLowerCase())));
    const leaves = new Set((JSON.parse(files['tree.json'] ?? '{"values":[]}') as Dump).values.map((v) => v.value[0].toLowerCase()));
    const of = (a: string) => `${asked.has(a.toLowerCase())}/${leaves.has(a.toLowerCase())}`;
    expect(`hacker=${of(HACKER)} R=${of(R)}`).toBe('hacker=true/false R=true/false');
  });
});

// Task 2 variant: A also sends 3 to the burn address and 2 to the legacy contract itself (both unredeemable).
const DEAD: Address = '0x000000000000000000000000000000000000dEaD';
const VARIANT: Chain = {
  ...TINY,
  logs: [
    ...TINY.logs,
    { from: A, to: DEAD, value: 3n, block: DEPLOY_BLOCK + 6n },
    { from: A, to: LEGACY_TOKEN, value: 2n, block: DEPLOY_BLOCK + 7n },
  ],
  balances: { ...TINY.balances, [A.toLowerCase()]: 45n, [DEAD.toLowerCase()]: 3n, [LEGACY_TOKEN.toLowerCase()]: 2n },
};

describe('snapshot with unredeemable holders', () => {
  it("an unredeemable holder's balance goes to the treasury and never becomes a leaf", async () => {
    const o = await snapshot(chainRpc(VARIANT).rpc, N).then(
      ({ files }) => {
        const meta = JSON.parse(files['meta.json'] ?? '{}') as Meta;
        const leaves = (JSON.parse(files['tree.json'] ?? '{"values":[]}') as Dump).values.map((v) => v.value[0].toLowerCase());
        const has = (a: string) => leaves.includes(a.toLowerCase());
        return `resolved root=${meta.root} treeTotal=${meta.treeTotal} treasury=${meta.treasury} leafCount=${meta.leafCount} dead=${has(DEAD)} legacy=${has(LEGACY_TOKEN)}`;
      },
      (e: Error) => `rejected: ${e.message}`,
    );
    expect(o).toBe(
      'resolved root=0x792d4b7907174b0bca279f2bb8f6b172952d0f359f5fdf8f6ff03906ac8a792e treeTotal=90 treasury=11999999999999999999999999910 leafCount=3 dead=false legacy=false',
    );
  });

  it('on the base chain both unredeemable addresses are multicall candidates without any Transfer, and the root is unchanged', async () => {
    const { rpc, multicalls } = chainRpc();
    const { files } = await snapshot(rpc, N);
    const asked = new Set(multicalls.flatMap((m) => m.contracts.map((c) => String(c.args?.[0]).toLowerCase())));
    const root = (JSON.parse(files['meta.json'] ?? '{}') as Meta).root;
    expect(`dead=${asked.has(DEAD.toLowerCase())} legacy=${asked.has(LEGACY_TOKEN.toLowerCase())} root=${root}`).toBe(
      `dead=true legacy=true root=${ROOT}`,
    );
  });

  it('a Σ off by one on the variant chain rejects before any exclusion', async () => {
    const { rpc } = chainRpc({ ...VARIANT, supply: 101n });
    expect(await outcome(snapshot(rpc, N))).toBe(`rejected: Σ balanceOf at block ${N} is 100 but totalSupply is 101`);
  });
});

describe('snapshot proof shards', () => {
  it('snapshot writes tree.json, meta.json and all 256 proofs/xx.json shards', async () => {
    const { files } = await snapshot(chainRpc().rpc, N);
    const want = ['meta.json', 'tree.json', ...Array.from({ length: 256 }, (_, i) => `proofs/${i.toString(16).padStart(2, '0')}.json`)].sort();
    const caps = (k: string) =>
      Object.entries(JSON.parse(files[`proofs/${k}.json`] ?? '{}') as Record<string, { cap: string }>)
        .map(([a, v]) => `${a}=${v.cap}`)
        .join();
    const others = Object.keys(files).filter((k) => k.startsWith('proofs/') && !['proofs/1d.json', 'proofs/32.json', 'proofs/7e.json'].includes(k));
    const empty = others.every((k) => files[k] === '{}\n');
    expect(`keys=${Object.keys(files).length} set=${Object.keys(files).sort().join() === want.join()} 32=${caps('32')} 1d=${caps('1d')} 7e=${caps('7e')} empty=${others.length}/${empty}`).toBe(
      `keys=258 set=true 32=${A}=50 1d=${B}=35 7e=${D}=10 empty=253/true`,
    );
  });
});

// The base chain with a code map: A no code, B bytecode, D an EIP-7702 designator.
const CODED: Chain = { ...TINY, codes: { [B.toLowerCase()]: '0x6080604052', [D.toLowerCase()]: `0xef0100${'ab'.repeat(20)}` } };
const HACKER: Address = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
// The one contract leaf (B) needs a reviewed verdict whenever the report classifies the leaves.
const B_TREE: Verdict = { address: B, basis: 'bytecode', evidence: 'test', verdict: 'tree' };
const WITH_B = { report: true, verdicts: [B_TREE] };

describe('snapshot report', () => {
  it('snapshot with { report: true } writes report.json with the classified leaves, the lists and the treasury', async () => {
    const o = await snapshot(chainRpc(CODED).rpc, N, WITH_B).then(
      ({ files }) => {
        const r = JSON.parse(files['report.json'] ?? '{}') as Record<string, unknown>;
        const meta = JSON.parse(files['meta.json'] ?? '{}') as Meta;
        const md = files['report.md'] ?? '';
        return JSON.stringify({
          classes: r.classes,
          contracts: r.contracts,
          excluded: (r.excluded as { address: string; balance: string }[] | undefined)?.map((x) => `${x.address}=${x.balance}`),
          unredeemable: (r.unredeemable as { address: string; balance: string }[] | undefined)?.map((x) => `${x.address}=${x.balance}`),
          treasury: r.treasury,
          meta: r.root === meta.root && r.treeTotal === meta.treeTotal && r.treasury === meta.treasury,
          md: md.includes(`12000000000000000000000000000 = 95 (treeTotal) + ${TREASURY} (treasury)`),
        });
      },
      (e: Error) => `rejected: ${e.message}`,
    );
    expect(o).toBe(
      JSON.stringify({
        classes: { contract: { count: 1, sum: '35' }, eoa: { count: 1, sum: '50' }, 'eoa-7702': { count: 1, sum: '10' } },
        contracts: [{ account: B, cap: '35' }],
        excluded: [`${R}=5`, `${HACKER}=0`],
        unredeemable: [
          `${DEAD}=0`,
          '0x000000000004444c5dc75cB358380D2e3dE08A90=0',
          `${LEGACY_TOKEN}=0`,
          '0xBeD07c0fe8F8Bb43514504560B7Ab1aeFF628A9D=0',
          '0xcF83Ee741DfCF03935427d884F64Edd13203C75D=0',
        ],
        treasury: TREASURY,
        meta: true,
        md: true,
      }),
    );
  });

  it('snapshot without the option returns the same 258 files, no report and no getCode call', async () => {
    const plain = chainRpc(CODED);
    const x = await snapshot(plain.rpc, N);
    const y = await snapshot(chainRpc(CODED).rpc, N, WITH_B);
    const shared = Object.keys(x.files).every((k) => x.files[k] === y.files[k]);
    const extra = Object.keys(y.files).filter((k) => !(k in x.files)).sort().join();
    expect(`files=${Object.keys(x.files).length}/${Object.keys(y.files).length} getCode=${plain.counts.getCode} shared=${shared} extra=${extra}`).toBe(
      'files=258/260 getCode=0 shared=true extra=report.json,report.md',
    );
  });

  it('with { report: true } the summary carries the per-kind counts', async () => {
    const { files, summary } = await snapshot(chainRpc(CODED).rpc, N, WITH_B);
    const manifest = keccak256(toBytes(files['meta.json'] as string));
    expect(summary).toBe(`block=${N} leaves=3 treeTotal=95 treasury=${TREASURY} root=${ROOT} manifest=${manifest} eoa=1 eoa-7702=1 contract=1`);
  });

  it('a getCode rejection makes snapshot { report: true } reject', async () => {
    const { rpc } = chainRpc({ ...CODED, codeFail: new Error('429 Too Many Requests') });
    expect(await outcome(snapshot(rpc, N, WITH_B))).toBe('rejected: 429 Too Many Requests');
  });

  it('the final hash check runs after classification', async () => {
    const H2: Hex = `0x${'cd'.repeat(32)}`;
    const { rpc, counts } = chainRpc({ ...CODED, hashes: [H, H2] });
    const o = await outcome(snapshot(rpc, N, WITH_B));
    expect(`${o} getCode=${counts.getCode}`).toBe(`rejected: block ${N} hash changed between reads: ${H} then ${H2} getCode=3`);
  });

  it('with report, a contract leaf with no verdict rejects naming it', async () => {
    expect(await outcome(snapshot(chainRpc(CODED).rpc, N, { report: true, verdicts: [] }))).toBe(`rejected: contract ${B} has no verdict in contract-verdicts.json`);
  });

  it('with report, a contract leaf whose verdict is unredeemable rejects', async () => {
    const verdicts: Verdict[] = [{ ...B_TREE, basis: 'verified-source', verdict: 'unredeemable' }];
    expect(await outcome(snapshot(chainRpc(CODED).rpc, N, { report: true, verdicts }))).toBe(
      `rejected: contract ${B} is unredeemable in contract-verdicts.json but still a leaf: move it to unredeemable.json`,
    );
  });

  it('without report no verdict is needed', async () => {
    const { files } = await snapshot(chainRpc(CODED).rpc, N, { verdicts: [] });
    expect((JSON.parse(files['meta.json'] ?? '{}') as Meta).root).toBe(ROOT);
  });
});

// The committed production snapshot (05-04), pinned offline: any edit to a leaf, cap, proof, shard,
// meta or report fails here. No network: everything is re-derived from the committed files.
const ART = (rel: string) => readFileSync(new URL(`../out/26438039/${rel}`, import.meta.url), 'utf8');
let committed: StandardMerkleTree<TreeValue> | undefined;
// load validates every leaf hash and every internal node (throws on any tampering).
const committedTree = () => (committed ??= StandardMerkleTree.load(JSON.parse(ART('tree.json')) as Parameters<typeof StandardMerkleTree.load<TreeValue>>[0]));
const HEAVY = 300_000; // 18,694 leaves and 256 shards under v8 coverage: ~130 s on a slow CI runner (Vitest default 5 s)

describe('committed out/26438039', () => {
  const meta = () => JSON.parse(ART('meta.json')) as Meta;
  const report = () => JSON.parse(ART('report.json')) as Report;

  it('meta.json is the canonical 10-key contract with the measured values', () => {
    const want = toJson({
      block: '26438039',
      blockHash: '0x1b78f3f7c31cd5816085c215191aa0ec48c699c065ad3da1afafa0506e911a34',
      excluded: ['0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744', '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478'],
      generatedBy: 'packages/snapshot snapshot --block 26438039',
      leafCount: 18694,
      legacyTotalSupply: '11751286309000000000000000000',
      root: '0x0d30a495fb00e463dc9ba859a9274d4026b6ce3885b33d49b12349bff4172eee',
      treasury: '662793056326857536636589391',
      treeTotal: '11337206943673142463363410609',
      unredeemable: [
        '0x000000000000000000000000000000000000dEaD',
        '0x000000000004444c5dc75cB358380D2e3dE08A90',
        '0xbB97e381F1d1e94ffa2A5844F6875e6146981009',
        '0xBeD07c0fe8F8Bb43514504560B7Ab1aeFF628A9D',
        '0xcF83Ee741DfCF03935427d884F64Edd13203C75D',
      ],
    });
    const oneLine = (x: string) => x.replaceAll('\n', '|');
    expect(oneLine(ART('meta.json'))).toBe(oneLine(want));
  });

  it('the committed meta.json passes verifyMeta', () => {
    expect(verifyMeta(ART('meta.json'))).toEqual([]);
  });

  it(
    'tree.json loads and validates, matches meta (root, length, Σ caps, treasury) and has no excluded or unredeemable leaf',
    () => {
      const tree = committedTree();
      const m = meta();
      const banned = new Set([...EXCLUDED, ...UNREDEEMABLE].map((e) => e.address.toLowerCase()));
      let total = 0n;
      let hits = 0;
      for (const [, [account, cap]] of tree.entries()) {
        total += BigInt(cap);
        if (banned.has(account.toLowerCase())) hits++;
      }
      expect(
        `root=${tree.root === m.root} length=${tree.length === m.leafCount} treeTotal=${String(total) === m.treeTotal} treasury=${String(MIGRATION_SUPPLY - total) === m.treasury} banned=${hits}`,
      ).toBe('root=true length=true treeTotal=true treasury=true banned=0');
    },
    HEAVY,
  );

  it(
    'proofs/ is exactly 00.json…ff.json and every committed shard equals shards(tree)',
    () => {
      const want = Array.from({ length: 256 }, (_, i) => `${i.toString(16).padStart(2, '0')}.json`);
      const names = readdirSync(new URL('../out/26438039/proofs/', import.meta.url)).sort();
      const s = shards(committedTree());
      const differ = Object.keys(s).filter((k) => ART(`proofs/${k}.json`) !== s[k]);
      expect(`names=${names.join() === want.join()} differ=${differ.join()}`).toBe('names=true differ=');
    },
    HEAVY,
  );

  it('report.json agrees with meta and reconciles the treasury to the wei', () => {
    const r = report();
    const m = meta();
    const keys = ['root', 'treeTotal', 'treasury', 'leafCount', 'legacyTotalSupply'] as const;
    const off = keys.filter((k) => r[k] !== m[k]);
    const classes = Object.values(r.classes);
    const sum = classes.reduce((t, c) => t + BigInt(c.sum), 0n);
    const count = classes.reduce((t, c) => t + c.count, 0);
    const reconciles = BigInt(r.treasury) === BigInt(r.burned) + BigInt(r.excludedTotal) + BigInt(r.unredeemableTotal);
    expect(`off=${off.join()} sum=${String(sum) === r.treeTotal} count=${count === r.leafCount} reconciles=${reconciles}`).toBe(
      'off= sum=true count=true reconciles=true',
    );
  });

  it('report.json splits the cap: migrationSupply + reserveSupply = maxSupply (13.2B), burned and treasury against migrationSupply', () => {
    const r = report();
    expect(
      [
        r.migrationSupply === String(MIGRATION_SUPPLY),
        r.reserveSupply === String(RESERVE_SUPPLY),
        BigInt(r.maxSupply) === BigInt(r.migrationSupply) + BigInt(r.reserveSupply),
        r.maxSupply === '13200000000000000000000000000',
        BigInt(r.migrationSupply) - BigInt(r.legacyTotalSupply) === BigInt(r.burned),
        BigInt(r.migrationSupply) - BigInt(r.treeTotal) === BigInt(r.treasury),
      ].join(),
    ).toBe('true,true,true,true,true,true');
  });

  it('report.md re-renders byte for byte from report.json', () => {
    expect(renderReportMd(report()) === ART('report.md')).toBe(true);
  });
});
