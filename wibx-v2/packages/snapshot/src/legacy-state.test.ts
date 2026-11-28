import { describe, expect, it, vi } from 'vitest';
import { toJson } from './json.ts';
import { BCH_HANDLER, type LegacyState, legacyState, renderLegacyStateMd } from './legacy-state.ts';
import { DEPLOY_BLOCK, LEGACY_TOKEN, MULTICALL_BATCH_BYTES, type Rpc } from './rpc.ts';

const ser = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
const errOf = async (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message);
const hash = (i: number): `0x${string}` => `0x${i.toString(16).padStart(64, '0')}`;

const N = DEPLOY_BLOCK + 1000n;
const BLOCK = { number: N, hash: hash(0xb10c) } as const;
const ZERO = '0x0000000000000000000000000000000000000000';
const A = '0x02F61ee95e2E7497Bfe4FAfE797ad97A4e8eFe33';
const X = '0xC1AB0c708aA638aD492D99383217C033f0eeaB95';
const Y = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';

let tx = 0;
const lg = (args: Record<string, unknown>, at: number, logIndex = 0) => ({
  address: LEGACY_TOKEN,
  args,
  blockNumber: DEPLOY_BLOCK + BigInt(at),
  logIndex,
  removed: false,
  transactionHash: hash(++tx),
});

type Views = {
  isPauser?: Record<string, boolean>;
  isBchHandled?: Record<string, boolean>;
  balanceOf?: Record<string, bigint>;
  paused?: boolean;
  owner?: string;
};

// cap: silent per-response log cap. maxSpan: ranges wider than this many blocks are rejected.
function fakeRpc(logs: Record<string, unknown[]>, views: Views = {}, cap = Infinity, maxSpan = Infinity) {
  const getLogs = vi.fn(async (p: { event: { name: string }; fromBlock: bigint; toBlock: bigint }) => {
    if (Number(p.toBlock - p.fromBlock + 1n) > maxSpan) throw new Error('block range too wide');
    return ((logs[p.event.name] ?? []) as { blockNumber: bigint }[])
      .filter((l) => l.blockNumber >= p.fromBlock && l.blockNumber <= p.toBlock)
      .slice(0, cap);
  });
  const multicall = vi.fn(async (p: { contracts: { functionName: string; args?: string[] }[] }) =>
    p.contracts.map(({ functionName: fn, args }) => {
      const a = String(args?.[0]).toLowerCase();
      if (fn === 'paused') return views.paused ?? false;
      if (fn === 'owner') return views.owner ?? ZERO;
      if (fn === 'balanceOf') return views.balanceOf?.[a] ?? 0n;
      return (fn === 'isPauser' ? views.isPauser : views.isBchHandled)?.[a] ?? false;
    }),
  );
  return { rpc: { getLogs, multicall } as unknown as Rpc, getLogs, multicall };
}
const low = (a: string) => a.toLowerCase();

describe('legacyState pausers', () => {
  it('added then removed leaves no active pauser', async () => {
    const { rpc } = fakeRpc({ PauserAdded: [lg({ account: A }, 0)], PauserRemoved: [lg({ account: A }, 5)] });
    const s = await legacyState(rpc, BLOCK);
    expect(`${s.pausers.events.length} ${ser(s.pausers.active)} ${s.pausers.allRemoved}`).toBe('2 [] true');
  });

  it('an added pauser with no removal stays active', async () => {
    const { rpc } = fakeRpc({ PauserAdded: [lg({ account: A }, 0)] }, { isPauser: { [low(A)]: true } });
    const s = await legacyState(rpc, BLOCK);
    expect(`${ser(s.pausers.active)} ${s.pausers.allRemoved}`).toBe(`["${A}"] false`);
  });

  it('added, removed and added again is active, replayed in (block, logIndex) order', async () => {
    const { rpc } = fakeRpc(
      { PauserAdded: [lg({ account: A }, 9, 1), lg({ account: A }, 0)], PauserRemoved: [lg({ account: A }, 9, 0)] },
      { isPauser: { [low(A)]: true } },
    );
    const s = await legacyState(rpc, BLOCK);
    expect(ser(s.pausers.active)).toBe(`["${A}"]`);
    expect(ser(s.pausers.events.map((e) => `${e.event}@${e.block}:${e.logIndex}`))).toBe(
      ser([`PauserAdded@${DEPLOY_BLOCK}:0`, `PauserRemoved@${DEPLOY_BLOCK + 9n}:0`, `PauserAdded@${DEPLOY_BLOCK + 9n}:1`]),
    );
  });

  it('isPauser mismatch rejects naming the account', async () => {
    const { rpc } = fakeRpc({ PauserAdded: [lg({ account: A }, 0)] }, { isPauser: { [low(A)]: false } });
    expect(await errOf(legacyState(rpc, BLOCK))).toContain(A);
  });
});

describe('legacyState BCH', () => {
  const bchLogs = {
    BchApproval: [lg({ to: X, state: true }, 1), lg({ to: X, state: false }, 2), lg({ to: Y, state: true }, 3)],
  };
  const views = { isBchHandled: { [low(Y)]: true }, balanceOf: { [low(Y)]: 1234567890123456789012345678n } };

  it('the last BchApproval decides; active accounts carry balanceOf at N as a decimal string', async () => {
    const { rpc } = fakeRpc(bchLogs, views);
    const s = await legacyState(rpc, BLOCK);
    expect(ser(s.bch.active)).toBe(ser([{ account: Y, balance: '1234567890123456789012345678' }]));
    expect(ser([s.bch.approvalEvents, s.bch.activeCount, s.bch.withBalanceCount, s.bch.totalBalance])).toBe(
      ser([3, 1, 1, '1234567890123456789012345678']),
    );
  });

  it('isBchHandled mismatch rejects', async () => {
    const { rpc } = fakeRpc(bchLogs, { ...views, isBchHandled: { [low(Y)]: true, [low(X)]: true } });
    expect(await errOf(legacyState(rpc, BLOCK))).toContain(X);
  });

  it('sorts active accounts by lowercase address and counts zero balances as active without balance', async () => {
    const { rpc } = fakeRpc(
      { BchApproval: [lg({ to: Y, state: true }, 1), lg({ to: X, state: true }, 2)] },
      { isBchHandled: { [low(X)]: true, [low(Y)]: true }, balanceOf: { [low(X)]: 7n } },
    );
    const s = await legacyState(rpc, BLOCK);
    expect(ser(s.bch.active.map((a) => a.account))).toBe(ser([Y, X].sort((p, q) => (low(p) < low(q) ? -1 : 1))));
    expect(ser([s.bch.activeCount, s.bch.withBalanceCount, s.bch.totalBalance])).toBe(ser([2, 1, '7']));
  });
});

describe('legacyState reads', () => {
  it('fetches each event over DEPLOY_BLOCK..N and again split at one third; every multicall is at N with allowFailure false', async () => {
    const { rpc, getLogs, multicall } = fakeRpc(
      { PauserAdded: [lg({ account: A }, 0)], BchApproval: [lg({ to: Y, state: true }, 3)] },
      { isPauser: { [low(A)]: true }, isBchHandled: { [low(Y)]: true } },
    );
    await legacyState(rpc, BLOCK);
    const lc = getLogs.mock.calls.map(([p]) => p as unknown as { fromBlock: bigint; toBlock: bigint; event: { name: string } });
    const cut = DEPLOY_BLOCK + 333n; // (N - DEPLOY_BLOCK) / 3
    const ranges = [...new Set(lc.map((p) => `${p.fromBlock}-${p.toBlock}`))].sort().join(' ');
    expect(ranges).toBe([`${DEPLOY_BLOCK}-${N}`, `${DEPLOY_BLOCK}-${cut}`, `${cut + 1n}-${N}`].sort().join(' '));
    expect(lc.map((p) => p.event.name).sort().join()).toBe(
      ['BchApproval', 'PauserAdded', 'PauserRemoved'].flatMap((e) => [e, e, e]).join(),
    );
    const mc = multicall.mock.calls.map(([p]) => p as unknown as Record<string, unknown>);
    expect(mc.length >= 2).toBe(true);
    expect(mc.every((p) => p.blockNumber === N && p.allowFailure === false && p.batchSize === MULTICALL_BATCH_BYTES)).toBe(true);
    expect(mc.every((p) => (p.contracts as { address: string }[]).every((c) => c.address === LEGACY_TOKEN))).toBe(true);
  });

  it('rejects when the whole-range and split fetches disagree (a silently capped response)', async () => {
    // Every response is capped at one log: the whole range returns 1, the split fetch 1 + 1.
    const { rpc } = fakeRpc({ BchApproval: [lg({ to: Y, state: true }, 3), lg({ to: Y, state: false }, 999)] }, {}, 1);
    const m = await errOf(legacyState(rpc, BLOCK));
    expect(`${m.includes('BchApproval')} ${m.includes('1 log')} ${m.includes('2 logs')}`).toBe('true true true');
  });

  it('still rejects a silent cap when the whole-range request errors and the chunker splits it (review iteration 2 WR-01)', async () => {
    // Ranges over 600 blocks error and each accepted response is capped at 2 logs. The whole fetch
    // splits at the chunker midpoint (500); a second fetch cut there too would replay the same requests.
    const at = [400, 401, 402, 600, 601, 602];
    const { rpc } = fakeRpc({ BchApproval: at.map((b) => lg({ to: Y, state: false }, b)) }, {}, 2, 600);
    const m = await errOf(legacyState(rpc, BLOCK));
    expect(`${m.includes('BchApproval')} ${m.includes('4 logs')} ${m.includes('2 logs')}`).toBe('true true true');
  });

  it('reports paused, owner, token, block and handler, and survives toJson', async () => {
    const { rpc } = fakeRpc({}, { paused: true, owner: A });
    const s = await legacyState(rpc, BLOCK);
    expect(ser([s.block, s.token, s.paused, s.owner, s.bch.handler])).toBe(
      ser([{ hash: BLOCK.hash, number: N.toString() }, LEGACY_TOKEN, true, A, BCH_HANDLER]),
    );
    expect(toJson(s).length > 0).toBe(true);
  });
});

describe('renderLegacyStateMd', () => {
  const base: LegacyState = {
    block: { hash: hash(1), number: '26437719' },
    token: LEGACY_TOKEN,
    paused: false,
    owner: ZERO,
    pausers: {
      active: [],
      allRemoved: true,
      events: [
        { account: A, block: '7615116', event: 'PauserAdded', logIndex: 0, tx: hash(2) },
        { account: A, block: '7700000', event: 'PauserRemoved', logIndex: 3, tx: hash(3) },
      ],
    },
    bch: {
      active: Array.from({ length: 60 }, (_, i) => ({
        account: `0x${(i + 1).toString(16).padStart(40, '0')}` as `0x${string}`,
        balance: String(i * 10),
      })),
      activeCount: 60,
      approvalEvents: 75,
      handler: BCH_HANDLER,
      totalBalance: '17700',
      withBalanceCount: 59,
    },
  };

  it('states the YES verdict, paused, owner, counts and the coordination note', () => {
    const md = renderLegacyStateMd(base);
    for (const s of [
      'Every PauserAdded has a matching PauserRemoved: YES',
      'paused() at N: false',
      `owner() at N: ${ZERO}`,
      '26437719',
      hash(1),
      'BchApproval events: 75',
      'Accounts with BchApproval active at N: 60',
      'Active accounts with balance > 0: 59',
      'Total balance of active accounts: 17700 wei',
      BCH_HANDLER,
      'Phase 8',
      'whole range',
      'split at one third of the range',
      'not provable on-chain',
    ])
      expect(`${md.includes(s)} ${s}`).toBe(`true ${s}`);
  });

  it('has a top-50 table by balance, highest first', () => {
    const rows = renderLegacyStateMd(base)
      .split('\n')
      .filter((l) => /^\| \d+ \|/.test(l));
    expect(`${rows.length} ${rows[0]?.includes('| 590 |')} ${rows[49]?.includes('| 100 |')}`).toBe('50 true true');
  });

  it('says NO and lists the active pausers when one remains', () => {
    const md = renderLegacyStateMd({ ...base, pausers: { ...base.pausers, active: [A], allRemoved: false } });
    expect(md.includes(`Every PauserAdded has a matching PauserRemoved: NO (active: ${A})`)).toBe(true);
  });
});
