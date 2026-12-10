import { readFileSync } from 'node:fs';
import { erc20Abi, getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { EXCLUDED, UNREDEEMABLE } from './exclusions.ts';
import { DEFAULT_FIXTURE_PATH, DEFAULT_FORK_FIXTURE_PATH, FIXTURE_INPUT, FORK_HOLDERS, forkFixture, labelAddress, makeFixture } from './fixture.ts';
import { LEGACY_TOKEN, MULTICALL_BATCH_BYTES, type Rpc } from './rpc.ts';
import { verifyFixture } from './verify.ts';
import { VERDICTS } from './verdicts.ts';

const ROOT = '0x1142b939219ec6477505771c4de21e2d2d97fe4fcf9b078e33aee47464809a80';
const MB_COLD_1 = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const RECIPIENT = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
const HACKER = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';

type Fixture = { leaves: { account: string; cap: string; proof: string[] }[]; root: string; treeTotal: string };
const flat = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));
const parse = (text: string): Fixture => JSON.parse(text) as Fixture;

describe('fixture', () => {
  it('labelAddress matches forge-std makeAddr("alice")', () => {
    expect(labelAddress('alice')).toBe('0x328809Bc894f92807417D2dAD6b7C998c1aFdac6');
  });

  it('FIXTURE_INPUT holds alice, bob, carol, MB Cold 1 and both excluded incident addresses', () => {
    expect(flat(FIXTURE_INPUT)).toBe(
      flat([
        ['0x328809Bc894f92807417D2dAD6b7C998c1aFdac6', 1000n * 10n ** 18n],
        [labelAddress('bob'), 1n],
        [labelAddress('carol'), 250000n * 10n ** 18n],
        [MB_COLD_1, 5125489957554348246791014000n],
        [RECIPIENT, 411849223197556649048007783n],
        [HACKER, 1n],
      ]),
    );
  });

  it('makeFixture output has no excluded leaf, although every excluded address is in its input', () => {
    const excluded = new Set(EXCLUDED.map((e) => e.address.toLowerCase()));
    const inInput = FIXTURE_INPUT.filter(([a]) => excluded.has(a.toLowerCase())).length;
    expect(`${inInput} of ${excluded.size}`).toBe(`${EXCLUDED.length} of ${EXCLUDED.length}`);
    const hits = parse(makeFixture()).leaves.filter((l) => excluded.has(l.account.toLowerCase()));
    expect(flat(hits.map((l) => l.account))).toBe('[]');
  });

  it('makeFixture drops an excluded entry given in lowercase', () => {
    expect(parse(makeFixture([[MB_COLD_1, 7n], [RECIPIENT.toLowerCase(), 3n]])).treeTotal).toBe('7');
  });

  it('makeFixture returns the expected root', () => {
    expect(parse(makeFixture()).root).toBe(ROOT);
  });

  it('makeFixture returns the expected treeTotal', () => {
    expect(parse(makeFixture()).treeTotal).toBe('5125740957554348246791014001');
  });

  it('makeFixture orders leaves bob, alice, MB Cold 1, carol', () => {
    expect(flat(parse(makeFixture()).leaves.map((l) => l.account))).toBe(
      flat([
        '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e',
        '0x328809Bc894f92807417D2dAD6b7C998c1aFdac6',
        MB_COLD_1,
        '0xA4d4c1f8a763Ef6a0140D04291eCEef913Ffc272',
      ]),
    );
  });

  it('makeFixture is deterministic across calls', () => {
    expect(makeFixture()).toBe(makeFixture());
  });

  it('makeFixture accepts a custom input', () => {
    expect(parse(makeFixture([[MB_COLD_1, 7n]])).treeTotal).toBe('7');
  });

  it('DEFAULT_FIXTURE_PATH points at the contracts fixture', () => {
    expect(DEFAULT_FIXTURE_PATH.endsWith('packages/contracts/test/fixtures/tree.json')).toBe(true);
  });

  it('makeFixture equals the committed fixture bytes', () => {
    expect(readFileSync(DEFAULT_FIXTURE_PATH, 'utf8') === makeFixture()).toBe(true);
  });
});

describe('forkFixture', () => {
  const N = 26438039n;
  // Fork Holders at N (RESEARCH, balanceOf verified with cast), in FORK_HOLDERS order.
  const TABLE: ReadonlyArray<readonly [string, bigint]> = [
    [MB_COLD_1, 5125489957554348246791014000n],
    ['0x3F4c7209906fE4e47cD521058dB0a0595FA43fAe', 26194774000000000000000000n],
    ['0x61ed4B62E03798305818607C7160B2AbFF15cFeD', 23175861387697178533266609n],
    ['0xC1AB0c708aA638aD492D99383217C033f0eeaB95', 33610691971473705127213292n],
    ['0x6131B5fae19EA4f9D964eAc0408E4408b66337b5', 431594005794419112828580n],
    ['0x79aD858cDff50ca6728D2531894001F221e805c7', 657041084370112000000n],
    [RECIPIENT, 411849223197556649048007783n],
    [HACKER, 0n], // excluded with no balance: applyExclusions drops it before buildTree sees the zero
  ];
  type Call = { address: string; abi: unknown; functionName: string; args: string[] };
  type Multicall = { contracts: Call[]; allowFailure: boolean; blockNumber: bigint; batchSize: number };

  // Finalized at `finalized`; balanceOf answers from `balances` by holder address.
  function fake(finalized = N + 64n, balances: ReadonlyMap<string, bigint> = new Map(TABLE)) {
    const calls: Multicall[] = [];
    const rpc = {
      getBlock: async (p: { blockNumber?: bigint; blockTag?: string }) =>
        p.blockTag === 'finalized' ? { number: finalized, hash: `0x${'ab'.repeat(32)}` } : { number: p.blockNumber, hash: `0x${'ab'.repeat(32)}` },
      getLogs: async () => [],
      multicall: async (p: Multicall) => {
        calls.push(p);
        return p.contracts.map((c) => balances.get(c.args[0] as string));
      },
    } as unknown as Rpc;
    return { rpc, calls };
  }
  const shape = (ms: Multicall[]) =>
    `calls=${ms.length} ` +
    ms
      .map(
        (m) =>
          `${m.contracts.map((c) => `${c.address}.${c.functionName}(${c.args.join()})${c.abi === erc20Abi ? '' : ' wrong abi'}`).join(';')}` +
          ` allowFailure=${m.allowFailure} blockNumber=${m.blockNumber} batchSize=${m.batchSize}`,
      )
      .join(' | ');
  // TAP-safe: a rejection becomes one line, compared with toBe (rejects.toThrow breaks tap-flat).
  const outcome = (p: Promise<string>) =>
    p.then(
      () => 'resolved',
      (e: Error) => `rejected: ${e.message}`,
    );

  it('FORK_HOLDERS lists the 8 fork holders, checksummed and unique, MB Cold 1 and both excluded holders included', () => {
    const ok = FORK_HOLDERS.every((a) => getAddress(a) === a);
    const unique = new Set(FORK_HOLDERS.map((a) => a.toLowerCase())).size;
    expect(`${flat(FORK_HOLDERS)} checksummed=${ok} unique=${unique}`).toBe(`${flat(TABLE.map(([a]) => a))} checksummed=true unique=8`);
  });

  it('no fork holder has an unredeemable verdict or is in UNREDEEMABLE', () => {
    const banned = new Set([...VERDICTS.filter((v) => v.verdict === 'unredeemable'), ...UNREDEEMABLE].map((x) => x.address.toLowerCase()));
    expect(FORK_HOLDERS.filter((a) => banned.has(a.toLowerCase())).join()).toBe('');
  });

  it('forkFixture reads balanceOf for every holder on the legacy token in one multicall at N', async () => {
    const { rpc, calls } = fake();
    await forkFixture(rpc, N);
    const want = `${TABLE.map(([a]) => `${LEGACY_TOKEN}.balanceOf(${a})`).join(';')} allowFailure=false blockNumber=${N} batchSize=${MULTICALL_BATCH_BYTES}`;
    expect(shape(calls)).toBe(`calls=1 ${want}`);
  });

  it('forkFixture equals makeFixture of the holders and their balances, with 6 leaves and none for either excluded holder', async () => {
    const out = await forkFixture(fake().rpc, N);
    const leaves = parse(out).leaves ?? [];
    const banned = new Set(EXCLUDED.map((e) => e.address.toLowerCase()));
    const excluded = leaves.some((l) => banned.has(l.account.toLowerCase()));
    expect(`equal=${out === makeFixture(TABLE)} leaves=${leaves.length} excluded=${excluded}`).toBe('equal=true leaves=6 excluded=false');
  });

  it('a zero balance for a kept holder rejects with non-positive amount', async () => {
    const balances = new Map(TABLE);
    balances.set(MB_COLD_1, 0n);
    expect(await outcome(forkFixture(fake(N + 64n, balances).rpc, N))).toBe(`rejected: non-positive amount for ${MB_COLD_1}`);
  });

  it.each([
    ['a short result', (r: unknown[]) => r.slice(1)],
    ['a non-bigint balance', (r: unknown[]) => r.map((b, i) => (i === 2 ? String(b) : b))],
  ])('%s from multicall rejects with a clear error', async (_name, mangle) => {
    const { rpc } = fake();
    const real = rpc.multicall.bind(rpc);
    const bad = { ...rpc, multicall: async (p: unknown) => mangle((await real(p as never)) as unknown[]) } as unknown as Rpc;
    expect(await outcome(forkFixture(bad, N))).toBe(`rejected: multicall returned malformed balances for ${FORK_HOLDERS.length} holders`);
  });

  it('an N above finalized rejects and never calls multicall', async () => {
    const { rpc, calls } = fake(N - 1n);
    const o = await outcome(forkFixture(rpc, N));
    expect(`${o} calls=${calls.length}`).toBe(`rejected: block ${N} is above finalized ${N - 1n} calls=0`);
  });

  it('DEFAULT_FORK_FIXTURE_PATH points at the contracts fork fixture', () => {
    expect(DEFAULT_FORK_FIXTURE_PATH.endsWith('packages/contracts/test/fixtures/fork-tree.json')).toBe(true);
  });

  it('the committed fork fixture verifies, with the root generated at N and 6 leaves', () => {
    const json = readFileSync(DEFAULT_FORK_FIXTURE_PATH, 'utf8');
    const f = parse(json);
    expect(`${flat(verifyFixture(json))} root=${f.root} leaves=${f.leaves.length}`).toBe(
      '[] root=0xb7aecace881f71c7add062b69860d1e613f0e0dece84a91149e29f505d021100 leaves=6',
    );
  });
});
