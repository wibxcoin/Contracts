import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpRequestError } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FIXTURE_PATH, DEFAULT_FORK_FIXTURE_PATH, forkFixture, labelAddress, makeFixture } from './fixture.ts';
import { toJson } from './json.ts';
import { legacyState, renderLegacyStateMd } from './legacy-state.ts';
import { EXCLUDED } from './exclusions.ts';
import { ANALYSIS_DIR, type Deps, defaultDeps, run, SNAPSHOT_DIR } from './main.ts';
import { DEFAULT_RPC_URL, DEPLOY_BLOCK, LEGACY_TOKEN, MULTICALL3_BLOCK, type Rpc } from './rpc.ts';
import { snapshot } from './snapshot.ts';
import { LABELS, renderTaintMd, traceTaint } from './taint.ts';
import { buildTree } from './tree.ts';

const ROOT = '0x1142b939219ec6477505771c4de21e2d2d97fe4fcf9b078e33aee47464809a80';

const SECRET_URL = 'https://eth.example.invalid/v2/SECRET-KEY-123';
const BLOCK_HASH = `0x${'ab'.repeat(32)}`;
// The lowest block resolveBlock accepts, and a finalized head above it.
const NB = MULTICALL3_BLOCK;
const NS = String(NB);
const HEAD = NB + 100n;

// Finalized at `finalized`; no legacy events unless `logs` says so; paused() false, owner() zero, balances 0.
function fakeRpc(finalized = HEAD, fail?: Error, logs: (p: { args?: Record<string, unknown> }) => unknown[] = () => []): Rpc {
  return {
    getBlock: async (p: { blockNumber?: bigint; blockTag?: string }) => {
      if (fail) throw fail;
      return p.blockTag === 'finalized' ? { number: finalized, hash: BLOCK_HASH } : { number: p.blockNumber, hash: BLOCK_HASH };
    },
    getLogs: async (p: { args?: Record<string, unknown> }) => logs(p),
    multicall: async (p: { contracts: { functionName: string }[] }) =>
      p.contracts.map((c) =>
        c.functionName === 'owner' ? '0x0000000000000000000000000000000000000000' : c.functionName === 'balanceOf' ? 0n : false,
      ),
  } as unknown as Rpc;
}

function fakeDeps(files: Record<string, string> = {}, rpc: Rpc = fakeRpc()) {
  const out = { writes: [] as [string, string][], logs: [] as string[], errors: [] as string[], urls: [] as string[] };
  const deps: Deps = {
    readFile: (p) => {
      if (!(p in files)) throw new Error(`ENOENT: ${p}`);
      return files[p] as string;
    },
    writeFile: (p, d) => {
      out.writes.push([p, d]);
    },
    log: (l) => {
      out.logs.push(l);
    },
    error: (l) => {
      out.errors.push(l);
    },
    rpcUrl: () => SECRET_URL,
    rpc: (u) => {
      out.urls.push(u);
      return rpc;
    },
  };
  return { deps, out };
}

const tmp = () => mkdtempSync(join(tmpdir(), 'wibx-snapshot-'));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('run fixture', () => {
  it('writes makeFixture() to --out with the default deps and resolves 0', async () => {
    const out = join(tmp(), 'nested', 'tree.json');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await run(['fixture', '--out', out])).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out, 'utf8') === makeFixture()).toBe(true);
  });

  it('defaults to DEFAULT_FIXTURE_PATH and logs the path and root', async () => {
    const { deps, out } = fakeDeps();
    expect(await run(['fixture'], deps)).toBe(0);
    expect(out.writes.length).toBe(1);
    expect(out.writes[0]?.[0]).toBe(DEFAULT_FIXTURE_PATH);
    expect(out.writes[0]?.[1] === makeFixture()).toBe(true);
    expect(out.logs.join('\n')).toContain(ROOT);
    expect(out.logs.join('\n')).toContain(DEFAULT_FIXTURE_PATH);
  });
});

describe('run verify', () => {
  const committed = readFileSync(DEFAULT_FIXTURE_PATH, 'utf8');

  it('accepts the committed fixture at the default path and logs root, leaves and treeTotal', async () => {
    const { deps, out } = fakeDeps({ [DEFAULT_FIXTURE_PATH]: committed });
    expect(await run(['verify'], deps)).toBe(0);
    expect(out.logs.join('\n')).toBe(`OK root=${ROOT} leaves=4 treeTotal=5125740957554348246791014001`);
  });

  it('resolves 1 and writes each problem for a tampered fixture', async () => {
    const f = JSON.parse(committed) as { leaves: { cap: string }[]; treeTotal: string };
    (f.leaves[0] as { cap: string }).cap = '2';
    f.treeTotal = '1';
    const { deps, out } = fakeDeps({ '/t.json': toJson(f) });
    expect(await run(['verify', '/t.json'], deps)).toBe(1);
    expect(out.errors.length >= 2).toBe(true);
    expect(out.errors.join(' | ')).toContain('treeTotal');
  });

  it('resolves 1 for a missing file', async () => {
    const { deps, out } = fakeDeps();
    expect(await run(['verify', '/missing.json'], deps)).toBe(1);
    expect(out.errors.join(' | ')).toContain('/missing.json');
  });
});

describe('run usage errors', () => {
  it.each([[[]], [['nope']], [['fixture', '--bogus']]])('run(%j) resolves 2 and prints usage', async (argv) => {
    const { deps, out } = fakeDeps();
    expect(await run(argv, deps)).toBe(2);
    expect(out.errors.join('\n')).toContain('usage:');
    expect(out.writes.length).toBe(0);
  });
});

describe('defaultDeps', () => {
  it('writeFile creates parent directories and readFile reads utf8', () => {
    const p = join(tmp(), 'a', 'b', 'c.txt');
    defaultDeps.writeFile(p, 'héllo');
    expect(defaultDeps.readFile(p) === 'héllo').toBe(true);
  });

  it('log and error forward to console', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    defaultDeps.log('l');
    defaultDeps.error('e');
    expect(JSON.stringify(log.mock.calls)).toBe('[["l"]]');
    expect(JSON.stringify(error.mock.calls)).toBe('[["e"]]');
  });
});

describe('run legacy-state', () => {
  it('legacy-state writes json and md under ANALYSIS_DIR/<N>', async () => {
    const { deps, out } = fakeDeps();
    expect(await run(['legacy-state', '--block', NS], deps)).toBe(0);
    const json = join(ANALYSIS_DIR, NS, 'legacy-state.json');
    const md = join(ANALYSIS_DIR, NS, 'legacy-state.md');
    expect(JSON.stringify(out.writes.map((w) => w[0]))).toBe(JSON.stringify([json, md]));
    const report = await legacyState(fakeRpc(), { number: NB, hash: BLOCK_HASH as `0x${string}` });
    expect(out.writes[0]?.[1] === toJson(report)).toBe(true);
    expect(out.writes[1]?.[1] === renderLegacyStateMd(report)).toBe(true);
    expect(out.urls.join() === SECRET_URL).toBe(true);
    expect(out.logs.join('\n').includes(json)).toBe(true);
    expect(out.logs.join('\n').includes(SECRET_URL)).toBe(false);
  });

  it.each([[[]], [['--block', '0x10']], [['--block', 'abc']], [['--block', '1.5']], [['--block=-1']]])(
    'legacy-state %j resolves 2 with usage',
    async (extra) => {
      const { deps, out } = fakeDeps();
      expect(await run(['legacy-state', ...extra], deps)).toBe(2);
      expect(out.errors.join('\n').includes('usage:')).toBe(true);
      expect(out.writes.length).toBe(0);
    },
  );

  it('a block above finalized resolves 1 and writes no file', async () => {
    const { deps, out } = fakeDeps({}, fakeRpc(NB - 1n));
    expect(await run(['legacy-state', '--block', NS], deps)).toBe(1);
    expect(out.writes.length).toBe(0);
    expect(out.errors.join('\n').includes('finalized')).toBe(true);
  });

  it.each([['legacy-state'], ['taint']])('%s below the Multicall3 block resolves 1 without fetching logs', async (cmd) => {
    let calls = 0;
    const { deps, out } = fakeDeps({}, fakeRpc(HEAD, undefined, () => (calls++, [])));
    expect(await run([cmd, '--block', '100'], deps)).toBe(1);
    expect(`${calls} ${out.writes.length} ${out.errors.join('\n').includes('below 14353601')}`).toBe('0 0 true');
  });

  it('redacts the RPC URL', async () => {
    const boom = new Error(`HTTP request failed.\n\nURL: ${SECRET_URL}\nRequest body: {}\nretry ${SECRET_URL}`);
    const { deps, out } = fakeDeps({}, fakeRpc(HEAD, boom));
    expect(await run(['legacy-state', '--block', NS], deps)).toBe(1);
    const err = out.errors.join('\n');
    expect(`${err.includes(SECRET_URL)} ${err.includes('[ARCHIVE_RPC_URL]')} ${err.includes('Set ARCHIVE_RPC_URL')}`).toBe(
      'false true true',
    );
    expect(out.writes.length).toBe(0);
  });
});

describe('defaultDeps rpc', () => {
  it('rpcUrl returns ARCHIVE_RPC_URL when set and DEFAULT_RPC_URL otherwise', () => {
    vi.stubEnv('ARCHIVE_RPC_URL', 'https://archive.example.invalid/key');
    expect(defaultDeps.rpcUrl()).toBe('https://archive.example.invalid/key');
    vi.stubEnv('ARCHIVE_RPC_URL', undefined);
    expect(defaultDeps.rpcUrl()).toBe(DEFAULT_RPC_URL);
  });

  it('rpc builds a client without a network call', () => {
    expect(typeof defaultDeps.rpc('http://127.0.0.1:1').getLogs).toBe('function');
  });
});

describe('run taint', () => {
  const TN = NB;
  const COLD = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
  const MB_HOT = '0x5cc7787778B4d20A947dcc53b41f593cFd27d548';
  const INCIDENT = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
  const tlog = (from: string, to: string, at: bigint, logIndex: number) => ({
    address: LEGACY_TOKEN,
    args: { from, to, value: 5n },
    blockNumber: DEPLOY_BLOCK + at,
    logIndex,
    removed: false,
    transactionHash: BLOCK_HASH,
  });
  // The incident wallet receives 5 from MB hot and sends 5 to `to` (default MB Cold 1, labeled cex): balance 0 reconciles.
  const taintRpc = (to = COLD) =>
    fakeRpc(10n ** 9n, undefined, (p) =>
      (p.args?.from as string[] | undefined)?.includes(INCIDENT)
        ? [tlog(INCIDENT, to, 50n, 1)]
        : p.args?.to
          ? [tlog(MB_HOT, INCIDENT, 40n, 0)]
          : [],
    );

  it('taint writes json and md under ANALYSIS_DIR/<N>', async () => {
    const rpc = taintRpc();
    const { deps, out } = fakeDeps({}, rpc);
    expect(await run(['taint', '--block', String(TN)], deps)).toBe(0);
    const json = join(ANALYSIS_DIR, String(TN), 'taint.json');
    const md = join(ANALYSIS_DIR, String(TN), 'taint.md');
    expect(JSON.stringify(out.writes.map((w) => w[0]))).toBe(JSON.stringify([json, md]));
    const report = await traceTaint(rpc, {
      roots: EXCLUDED.map((e) => e.address),
      labels: LABELS,
      block: { number: TN, hash: BLOCK_HASH as `0x${string}` },
    });
    expect(report.hops.map((h) => `${h.from}>${h.to}:${h.stop}`).join()).toBe(`${INCIDENT}>${COLD}:cex`);
    expect(out.writes[0]?.[1] === toJson(report)).toBe(true);
    expect(out.writes[1]?.[1] === renderTaintMd(report)).toBe(true);
    const logs = out.logs.join('\n');
    expect(`${logs.includes(json)} ${logs.includes('hops=1 flagged=0')} ${logs.includes(SECRET_URL)}`).toBe('true true false');
  });

  it('never writes outside ANALYSIS_DIR', async () => {
    const { deps, out } = fakeDeps({}, taintRpc('0x00000000000000000000000000000000000000f1'));
    expect(await run(['taint', '--block', String(TN)], deps)).toBe(0);
    expect(out.logs.join('\n').includes('hops=1 flagged=0')).toBe(true);
    expect(`${out.writes.length} ${out.writes.every((w) => w[0].startsWith(ANALYSIS_DIR) && !w[0].includes('excluded.json'))}`).toBe('2 true');
  });

  it.each([[[]], [['--block', '0x10']], [['--block', 'abc']]])('taint %j resolves 2 with usage', async (extra) => {
    const { deps, out } = fakeDeps();
    expect(await run(['taint', ...extra], deps)).toBe(2);
    expect(`${out.errors.join('\n').includes('usage:')} ${out.writes.length}`).toBe('true 0');
  });

  it('a block above finalized resolves 1 and writes no file', async () => {
    const { deps, out } = fakeDeps({}, fakeRpc(NB - 1n));
    expect(await run(['taint', '--block', NS], deps)).toBe(1);
    expect(`${out.writes.length} ${out.errors.join('\n').includes('finalized')}`).toBe('0 true');
  });

  it('redacts the RPC URL on an RPC error', async () => {
    const boom = new Error(`HTTP request failed. URL: ${SECRET_URL}`);
    const { deps, out } = fakeDeps({}, fakeRpc(HEAD, boom));
    expect(await run(['taint', '--block', NS], deps)).toBe(1);
    const err = out.errors.join('\n');
    expect(`${err.includes(SECRET_URL)} ${err.includes('[ARCHIVE_RPC_URL]')} ${out.writes.length}`).toBe('false true 0');
  });
});

describe('run fork-fixture', () => {
  // The shared fakeRpc answers balanceOf with 0n, which buildTree rejects: every holder holds 1 wei here.
  const forkRpc = (finalized = HEAD, fail?: Error): Rpc => ({
    ...fakeRpc(finalized, fail),
    multicall: async (p: { contracts: unknown[] }) => p.contracts.map(() => 1n),
  }) as unknown as Rpc;
  const rootOf = (json: string) => (JSON.parse(json) as { root: string }).root;

  it('writes forkFixture(rpc, N) to DEFAULT_FORK_FIXTURE_PATH and logs the path and root', async () => {
    const rpc = forkRpc();
    const { deps, out } = fakeDeps({}, rpc);
    const code = await run(['fork-fixture', '--block', NS], deps);
    const want = await forkFixture(rpc, NB);
    const [path, data] = out.writes[0] ?? ['none', 'none'];
    expect(`${code} writes=${out.writes.length} path=${path === DEFAULT_FORK_FIXTURE_PATH} equal=${data === want}`).toBe('0 writes=1 path=true equal=true');
    expect(out.logs.join('\n')).toBe(`wrote ${DEFAULT_FORK_FIXTURE_PATH} root=${rootOf(want)}`);
  });

  it('--out writes to the given path instead', async () => {
    const { deps, out } = fakeDeps({}, forkRpc());
    const code = await run(['fork-fixture', '--block', NS, '--out', '/x/fork.json'], deps);
    expect(`${code} ${JSON.stringify(out.writes.map((w) => w[0]))}`).toBe('0 ["/x/fork.json"]');
  });

  it.each([[[]], [['--block', '0x10']], [['--block', 'abc']]])('fork-fixture %j resolves 2 with usage, no rpc and no write', async (extra) => {
    const { deps, out } = fakeDeps({}, forkRpc());
    const code = await run(['fork-fixture', ...extra], deps);
    const err = out.errors.join('\n');
    expect(`${code} usage=${err.includes('usage:')} mentions=${err.includes('fork-fixture --block <N>')} rpc=${out.urls.length} writes=${out.writes.length}`).toBe(
      '2 usage=true mentions=true rpc=0 writes=0',
    );
  });

  it('an RPC failure resolves 1, redacts the URL, prints the hint and writes nothing', async () => {
    const boom = new Error(`HTTP request failed.\n\nURL: ${SECRET_URL}\nretry ${SECRET_URL}`);
    const { deps, out } = fakeDeps({}, forkRpc(HEAD, boom));
    const code = await run(['fork-fixture', '--block', NS], deps);
    const err = out.errors.join('\n');
    expect(
      `${code} failed=${err.includes('fork-fixture failed:')} redacted=${err.includes('[ARCHIVE_RPC_URL]')} leak=${err.includes(SECRET_URL)} hint=${err.includes('Set ARCHIVE_RPC_URL')} writes=${out.writes.length}`,
    ).toBe('1 failed=true redacted=true leak=false hint=true writes=0');
  });
});

describe('withRpc redaction (WR-01)', () => {
  // Run legacy-state with `url` as ARCHIVE_RPC_URL and an RPC whose first call throws `thrown`.
  const failWith = async (url: string, thrown: unknown) => {
    const rpc = { getBlock: async () => Promise.reject(thrown) } as unknown as Rpc;
    const { deps, out } = fakeDeps({}, rpc);
    const code = await run(['legacy-state', '--block', NS], { ...deps, rpcUrl: () => url });
    return { code, err: out.errors.join('\n') };
  };
  const leaks = (err: string, secrets: string[]) => secrets.filter((s) => err.includes(s)).join(',');

  it('a userinfo URL printed by a real viem HttpRequestError leaks neither credentials nor the path key', async () => {
    const url = 'https://user:pass@eth.example.invalid/v2/SECRET-KEY-123';
    const { code, err } = await failWith(url, new HttpRequestError({ url, body: { id: 1 }, details: 'boom' }));
    expect(`${code} leaks=[${leaks(err, ['SECRET-KEY-123', 'user', 'pass', 'eth.example.invalid'])}] redacted=${err.includes('[ARCHIVE_RPC_URL]')}`).toBe('1 leaks=[] redacted=true');
  });

  it('a key in the path is redacted in every form: full URL, host+path, and the bare key', async () => {
    const url = 'https://eth.example.invalid/v2/SECRET-KEY-123';
    const msg = `a ${url} b eth.example.invalid/v2/SECRET-KEY-123 c invalid api key SECRET-KEY-123`;
    const { code, err } = await failWith(url, new Error(msg));
    expect(`${code} leaks=[${leaks(err, ['SECRET-KEY-123', 'eth.example.invalid'])}]`).toBe('1 leaks=[]');
  });

  it('a thrown string (not an Error) resolves 1, is redacted and keeps the hint', async () => {
    const url = 'https://eth.example.invalid/v2/SECRET-KEY-123';
    const { code, err } = await failWith(url, `boom ${url}`);
    expect(`${code} leak=${err.includes('SECRET-KEY-123')} kept=${err.includes('legacy-state failed: boom [ARCHIVE_RPC_URL]')} hint=${err.includes('Set ARCHIVE_RPC_URL')}`).toBe('1 leak=false kept=true hint=true');
  });

  it('a query-string key is redacted', async () => {
    const url = 'https://rpc.example.invalid/?apikey=SECRET-KEY-123';
    const { err } = await failWith(url, new Error('rate limited for apikey=SECRET-KEY-123'));
    expect(leaks(err, ['SECRET-KEY-123'])).toBe('');
  });

  it('an unparsable URL is still redacted verbatim', async () => {
    const { err } = await failWith('not a url SECRET', new Error('bad not a url SECRET'));
    expect(err.includes('SECRET')).toBe(false);
  });
});

describe('run snapshot / verify --block', () => {
  // The tiny chain of snapshot.test.ts: A 50, B 35, D 10 and the excluded R 5 (supply 100).
  const [A, B, C, D] = ['alice', 'bob', 'carol', 'dave'].map(labelAddress) as [string, string, string, string];
  const R = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
  const ZERO = '0x0000000000000000000000000000000000000000';
  const moves: [string, string, bigint][] = [
    [ZERO, A, 100n],
    [A, B, 40n],
    [A, C, 10n],
    [C, D, 10n],
    [B, R, 5n],
  ];
  const held: Record<string, bigint> = { [A.toLowerCase()]: 50n, [B.toLowerCase()]: 35n, [D.toLowerCase()]: 10n, [R.toLowerCase()]: 5n };
  const chainRpc = (fail?: Error): Rpc =>
    ({
      ...fakeRpc(HEAD, fail, () =>
        moves.map(([from, to, value], k) => ({
          address: LEGACY_TOKEN,
          args: { from, to, value },
          blockNumber: DEPLOY_BLOCK + BigInt(k + 1),
          logIndex: 0,
          removed: false,
          transactionHash: BLOCK_HASH,
        })),
      ),
      multicall: async (p: { contracts: { functionName: string; args?: readonly unknown[] }[] }) =>
        p.contracts.map((c) => (c.functionName === 'totalSupply' ? 100n : (held[String(c.args?.[0]).toLowerCase()] ?? 0n))),
      getCode: async (p: { address: string }) => {
        codeCalls.push(p.address);
        return codes[p.address.toLowerCase()];
      },
    }) as unknown as Rpc;
  // A and B no code, D an EIP-7702 designator (no contract leaf, so no verdict is needed). Every getCode call is recorded.
  const codes: Record<string, string> = { [D.toLowerCase()]: `0xef0100${'ab'.repeat(20)}` };
  const codeCalls: string[] = [];
  const DIR = join(SNAPSHOT_DIR, NS);

  // Run snapshot, then check every write against snapshot(rpc, N) under `dir`.
  const snap = async (extra: string[], dir: string) => {
    const rpc = chainRpc();
    const { deps, out } = fakeDeps({}, rpc);
    const code = await run(['snapshot', '--block', NS, ...extra], deps);
    const want = await snapshot(rpc, NB, { report: true });
    const paths = (xs: string[]) => JSON.stringify(xs.sort());
    const same = paths(out.writes.map((w) => w[0])) === paths(Object.keys(want.files).map((k) => join(dir, k)));
    const equal = out.writes.every(([p, d]) => d === want.files[p.slice(dir.length + 1)]);
    const logs = out.logs.join('\n');
    const line = `${code} writes>=2=${out.writes.length >= 2} paths=${same} equal=${equal} logs=${logs.includes(dir) && logs.includes(want.summary)} leak=${logs.includes(SECRET_URL)}`;
    return { line, out, want };
  };

  it('snapshot --block N writes every snapshot() file under SNAPSHOT_DIR/<N> and logs the dir and summary', async () => {
    expect((await snap([], DIR)).line).toBe('0 writes>=2=true paths=true equal=true logs=true leak=false');
  });

  it('--out <dir> writes under <dir> instead', async () => {
    expect((await snap(['--out', '/x/out'], '/x/out')).line).toBe('0 writes>=2=true paths=true equal=true logs=true leak=false');
  });

  it('verify --block N accepts the written files and rejects a one-byte change naming meta.json', async () => {
    const { out } = await snap([], DIR);
    const files = Object.fromEntries(out.writes);
    const ok = fakeDeps(files, chainRpc());
    const okCode = await run(['verify', '--block', NS], ok.deps);
    const meta = join(DIR, 'meta.json');
    const bad = fakeDeps({ ...files, [meta]: (files[meta] ?? '').replace('"block"', '"blocK"') }, chainRpc());
    const badCode = await run(['verify', '--block', NS], bad.deps);
    expect(`${okCode} ${badCode} names=${bad.out.errors.join('\n').includes(meta)}`).toBe('0 1 names=true');
  });

  it('verify --block N rejects one changed proof shard and names its proofs/<xx>.json path', async () => {
    const { out } = await snap([], DIR);
    const files = Object.fromEntries(out.writes);
    const shard = join(DIR, 'proofs', `${A.slice(2, 4).toLowerCase()}.json`);
    const bad = fakeDeps({ ...files, [shard]: (files[shard] ?? '{}\n').replace('{', '{ ') }, chainRpc());
    const code = await run(['verify', '--block', NS], bad.deps);
    expect(`${code} names=${bad.out.errors.join('\n').includes(shard)}`).toBe('1 names=true');
  });

  it('a block hash that changes between reads makes snapshot --block resolve 1 and write nothing', async () => {
    let reads = 0;
    const base = chainRpc();
    const moving = {
      ...base,
      getBlock: async (p: { blockNumber?: bigint; blockTag?: string }) =>
        p.blockTag === 'finalized' ? { number: HEAD, hash: BLOCK_HASH } : { number: p.blockNumber, hash: reads++ === 0 ? BLOCK_HASH : `0x${'cd'.repeat(32)}` },
    } as unknown as Rpc;
    const { deps, out } = fakeDeps({}, moving);
    const code = await run(['snapshot', '--block', NS], deps);
    expect(`${code} changed=${out.errors.join('\n').includes('hash changed between reads')} writes=${out.writes.length}`).toBe('1 changed=true writes=0');
  });

  it('snapshot --block N exits 1 and writes nothing when a contract leaf has no verdict', async () => {
    codes[B.toLowerCase()] = '0x6080604052';
    try {
      const { deps, out } = fakeDeps({}, chainRpc());
      const code = await run(['snapshot', '--block', NS], deps);
      expect(`${code} writes=${out.writes.length} named=${out.errors.join('\n').includes(`contract ${B} has no verdict in contract-verdicts.json`)}`).toBe('1 writes=0 named=true');
    } finally {
      delete codes[B.toLowerCase()];
    }
  });

  it('verify with both a path and --block resolves 2', async () => {
    const { deps, out } = fakeDeps({}, chainRpc());
    const code = await run(['verify', '/some/path.json', '--block', NS], deps);
    expect(`${code} usage=${out.errors.join('\n').includes('usage:')} rpc=${out.urls.length} writes=${out.writes.length}`).toBe('2 usage=true rpc=0 writes=0');
  });

  it('verify --out <dir> without --block resolves 2 with usage and never verifies the fixture', async () => {
    const { deps, out } = fakeDeps({ [DEFAULT_FIXTURE_PATH]: makeFixture() }, chainRpc());
    const code = await run(['verify', '--out', DIR], deps);
    expect(`${code} usage=${out.errors.join('\n').includes('usage:')} ok=${out.logs.some((l) => l.startsWith('OK'))} rpc=${out.urls.length}`).toBe(
      '2 usage=true ok=false rpc=0',
    );
  });

  it.each([[[]], [['--block', '0x10']], [['--block', 'abc']]])('snapshot %j resolves 2 with usage, no rpc and no write', async (extra) => {
    const { deps, out } = fakeDeps({}, chainRpc());
    const code = await run(['snapshot', ...extra], deps);
    expect(`${code} usage=${out.errors.join('\n').includes('usage:')} rpc=${out.urls.length} writes=${out.writes.length}`).toBe('2 usage=true rpc=0 writes=0');
  });

  it.each([['snapshot'], ['verify']])('an RPC failure in %s --block resolves 1, redacts the URL and writes nothing', async (cmd) => {
    const boom = new Error(`HTTP request failed.\n\nURL: ${SECRET_URL}\nretry ${SECRET_URL}`);
    // verify reads the disk first, so it gets a complete out/<N>/ and fails on the RPC.
    const { deps, out } = fakeDeps(Object.fromEntries((await snap([], DIR)).out.writes), chainRpc(boom));
    const code = await run([cmd, '--block', NS], deps);
    const err = out.errors.join('\n');
    expect(`${code} failed=${err.includes(`${cmd} failed:`)} redacted=${err.includes('[ARCHIVE_RPC_URL]')} leak=${err.includes(SECRET_URL)} writes=${out.writes.length}`).toBe(
      '1 failed=true redacted=true leak=false writes=0',
    );
  });

  it('verify --block N rejects a meta.json without the sink address before any rpc, naming the cause', async () => {
    const files = Object.fromEntries((await snap([], DIR)).out.writes);
    const meta = join(DIR, 'meta.json');
    const sink = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
    const stripped = (files[meta] as string).replace(`    "${sink}",\n`, '');
    const v = fakeDeps({ ...files, [meta]: stripped }, chainRpc(new Error('rpc must not be called')));
    const code = await run(['verify', '--block', NS], v.deps);
    const err = v.out.errors.join('\n');
    expect(`${code} named=${err.includes(`${meta}: excluded lacks ${sink}`)} rpc=${err.includes('rpc must not be called')}`).toBe('1 named=true rpc=false');
  });

  it('verify --block with a missing out file resolves 1 and names that path', async () => {
    const { out } = await snap([], DIR);
    const files = Object.fromEntries(out.writes);
    const meta = join(DIR, 'meta.json');
    delete files[meta];
    const v = fakeDeps(files, chainRpc());
    const code = await run(['verify', '--block', NS], v.deps);
    expect(`${code} names=${v.out.errors.join('\n').includes(meta)}`).toBe('1 names=true');
  });

  // getBlock is the first chain read of snapshot(): 0 calls means the disk check ran before any RPC work.
  const countedRpc = () => {
    const base = chainRpc();
    const n = { getBlock: 0 };
    const rpc = { ...base, getBlock: (p: Parameters<Rpc['getBlock']>[0]) => (n.getBlock++, base.getBlock(p)) } as unknown as Rpc;
    return { rpc, n };
  };

  it('verify --block names every missing out file and makes no chain read', async () => {
    const files = Object.fromEntries((await snap([], DIR)).out.writes);
    const meta = join(DIR, 'meta.json');
    const shard = join(DIR, 'proofs', '00.json');
    delete files[meta];
    delete files[shard];
    const { rpc, n } = countedRpc();
    const v = fakeDeps(files, rpc);
    const code = await run(['verify', '--block', NS], v.deps);
    const err = v.out.errors.join('\n');
    expect(`${code} meta=${err.includes(`cannot read ${meta}`)} shard=${err.includes(`cannot read ${shard}`)} errors=${v.out.errors.length} getBlock=${n.getBlock}`).toBe(
      '1 meta=true shard=true errors=2 getBlock=0',
    );
  });

  it('verify --block with a malformed tree.json resolves 1 before any chain read', async () => {
    const files = Object.fromEntries((await snap([], DIR)).out.writes);
    const { rpc, n } = countedRpc();
    const v = fakeDeps({ ...files, [join(DIR, 'tree.json')]: '{"format":"standard-v1"}' }, rpc);
    const code = await run(['verify', '--block', NS], v.deps);
    expect(`${code} failed=${v.out.errors.join('\n').includes('verify failed:')} getBlock=${n.getBlock}`).toBe('1 failed=true getBlock=0');
  });

  it('verify loads tree.json and names a root that differs from meta.json', async () => {
    const { out } = await snap([], DIR);
    const files = Object.fromEntries(out.writes);
    const treePath = join(DIR, 'tree.json');
    const swapped = buildTree([[A, 1n]]).tree;
    const metaRoot = (JSON.parse(files[join(DIR, 'meta.json')] ?? '{}') as { root?: string }).root;
    const v = fakeDeps({ ...files, [treePath]: toJson(swapped.dump()) }, chainRpc());
    const code = await run(['verify', '--block', NS], v.deps);
    const err = v.out.errors.join('\n');
    const rootMsg = err.includes(`tree.json root ${swapped.root} does not match meta.json root ${metaRoot}`);
    expect(`${code} root=${rootMsg} differs=${err.includes(`${treePath} differs from the chain`)}`).toBe('1 root=true differs=true');
  });

  it('snapshot --block N writes 260 files including report.json and report.md under SNAPSHOT_DIR/<N>', async () => {
    const { out } = await snap([], DIR);
    const paths = out.writes.map((w) => w[0]);
    const has = (f: string) => paths.includes(join(DIR, f));
    expect(`writes=${out.writes.length} json=${has('report.json')} md=${has('report.md')} under=${paths.every((p) => p.startsWith(`${DIR}/`))}`).toBe(
      'writes=260 json=true md=true under=true',
    );
  });

  it('verify --block N never calls getCode and ignores an edited report.md', async () => {
    const { out } = await snap([], DIR);
    const files = Object.fromEntries(out.writes);
    codeCalls.length = 0;
    const ok = fakeDeps(files, chainRpc());
    const okCode = await run(['verify', '--block', NS], ok.deps);
    const md = join(DIR, 'report.md');
    const edited = fakeDeps({ ...files, [md]: `${files[md] ?? ''}tampered\n` }, chainRpc());
    const editedCode = await run(['verify', '--block', NS], edited.deps);
    expect(`${okCode} ${editedCode} getCode=${codeCalls.length} errors=${ok.out.errors.length + edited.out.errors.length}`).toBe('0 0 getCode=0 errors=0');
  });
});
