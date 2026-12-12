import { createPublicClient, custom, encodeAbiParameters, pad, parseAbiItem, toEventSelector, toHex } from 'viem';
import { mainnet } from 'viem/chains';
import { describe, expect, it, vi } from 'vitest';
import {
  createRpc,
  DEFAULT_RPC_URL,
  DEPLOY_BLOCK,
  getLegacyLogs,
  getLogsChunked,
  LEGACY_TOKEN,
  MULTICALL3_BLOCK,
  type Rpc,
  resolveBlock,
} from './rpc.ts';

const ser = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
const errOf = async (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message);
const hash = (i: number) => `0x${i.toString(16).padStart(64, '0')}`;

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const BCH = parseAbiItem('event BchApproval(address indexed to, bool state)');
const A = '0x02F61ee95e2E7497Bfe4FAfE797ad97A4e8eFe33';
const B = '0x4261cDfEA93118677c04f880380d9b86b79C9b6a';

const tlog = (over: Record<string, unknown> = {}) => ({
  address: LEGACY_TOKEN.toLowerCase(),
  args: { from: A, to: B, value: 5n },
  blockNumber: 10n,
  logIndex: 0,
  removed: false,
  transactionHash: hash(1),
  ...over,
});
const logsRpc = (logs: unknown[]) => {
  const getLogs = vi.fn(async () => logs);
  return { rpc: { getLogs } as unknown as Rpc, getLogs };
};

describe('constants and createRpc', () => {
  it('exposes the legacy token, deploy block and default gateway', () => {
    expect(LEGACY_TOKEN).toBe('0xbB97e381F1d1e94ffa2A5844F6875e6146981009');
    expect(DEPLOY_BLOCK).toBe(7615116n);
    expect(DEFAULT_RPC_URL).toBe('https://mainnet.gateway.tenderly.co');
    expect(`${MULTICALL3_BLOCK} ${MULTICALL3_BLOCK > DEPLOY_BLOCK}`).toBe(`${mainnet.contracts.multicall3.blockCreated} true`);
  });

  it('createRpc returns getLogs, multicall, getBlock and getCode without a network call', () => {
    const rpc = createRpc('http://127.0.0.1:1');
    expect([typeof rpc.getLogs, typeof rpc.multicall, typeof rpc.getBlock, typeof rpc.getCode].join()).toBe('function,function,function,function');
  });
});

describe('getLogsChunked', () => {
  it('returns the single call result when it succeeds', async () => {
    const fetch = vi.fn(async (f: bigint, t: bigint) => [`${f}-${t}`]);
    expect(ser(await getLogsChunked(fetch, 3n, 9n))).toBe('["3-9"]');
    expect(fetch.mock.calls.length).toBe(1);
  });

  it('getLogsChunked halves on error', async () => {
    const fetch = async (f: bigint, t: bigint) => {
      if (t - f + 1n > 10n) throw new Error('too many results');
      const out: bigint[] = [];
      for (let b = f; b <= t; b++) out.push(b);
      return out;
    };
    const got = await getLogsChunked(fetch, 0n, 100n);
    expect(`${got.length}:${got.join()}`).toBe(`101:${Array.from({ length: 101 }, (_, i) => i).join()}`);
  });

  it('carries the learned window forward, so a fixed range cap costs one refusal per 8 windows', async () => {
    const fetch = vi.fn(async (f: bigint, t: bigint) => {
      if (t - f + 1n > 10n) throw new Error('range too large');
      return [`${f}-${t}`];
    });
    const got = await getLogsChunked(fetch, 0n, 999n);
    expect(got.join()).toBe(Array.from({ length: 125 }, (_, i) => `${i * 8}-${i * 8 + 7}`).join());
    const refused = fetch.mock.calls.length - got.length;
    // 7 to learn the window, then one per 8 successes. A descent from the whole range would refuse ~1 per success.
    expect(refused <= 7 + Math.ceil(got.length / 8)).toBe(true);
  });

  it('rethrows the original error at a single block after a bounded number of calls', async () => {
    const boom = new Error('always');
    const fetch = vi.fn(async () => {
      throw boom;
    });
    const caught = await getLogsChunked(fetch, 0n, 100n).then(
      () => null,
      (e: unknown) => e,
    );
    expect(caught === boom).toBe(true);
    // [0,100] [0,50] [0,25] [0,12] [0,6] [0,3] [0,1] [0,0]: one left-edge descent, not a full sweep.
    expect(fetch.mock.calls.length).toBe(8);
  });

  it('rejects an inverted range without calling fetch', async () => {
    const fetch = vi.fn(async () => []);
    expect(await errOf(getLogsChunked(fetch, 10n, 5n))).toBe('invalid log range [10, 5]');
    expect(fetch.mock.calls.length).toBe(0);
  });
});

describe('getLegacyLogs', () => {
  it('passes address, event, args and the block range to getLogs, without strict', async () => {
    const { rpc, getLogs } = logsRpc([]);
    await getLegacyLogs(rpc, TRANSFER, { from: [A] }, 5n, 20n);
    const call = getLogs.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(ser(call[0])).toBe(ser({ address: LEGACY_TOKEN, event: TRANSFER, args: { from: [A] }, fromBlock: 5n, toBlock: 20n }));
    expect('strict' in call[0]).toBe(false);
  });

  it('returns logs sorted by (blockNumber, logIndex)', async () => {
    const { rpc } = logsRpc([
      tlog({ blockNumber: 12n, logIndex: 0, transactionHash: hash(3) }),
      tlog({ blockNumber: 10n, logIndex: 4, transactionHash: hash(2) }),
      tlog({ blockNumber: 10n, logIndex: 1, transactionHash: hash(1) }),
    ]);
    const got = await getLegacyLogs(rpc, TRANSFER, undefined, 1n, 20n);
    expect(ser(got.map((l) => `${l.blockNumber}:${l.logIndex}`))).toBe('["10:1","10:4","12:0"]');
    expect(ser(got[0])).toBe(ser({ args: { from: A, to: B, value: 5n }, blockNumber: 10n, logIndex: 1, transactionHash: hash(1) }));
  });

  it('accepts a valid bool arg', async () => {
    const { rpc } = logsRpc([tlog({ args: { to: A, state: false } })]);
    expect((await getLegacyLogs(rpc, BCH, undefined, 1n, 20n)).length).toBe(1);
  });

  it('getLegacyLogs rejects a log from another address', async () => {
    const { rpc } = logsRpc([tlog({ address: B })]);
    expect(await errOf(getLegacyLogs(rpc, TRANSFER, undefined, 1n, 20n))).toContain('address');
  });

  it.each([
    ['below the range', { blockNumber: 0n }, 'block'],
    ['above the range', { blockNumber: 21n }, 'block'],
    ['removed', { removed: true }, 'removed'],
    ['a malformed transactionHash', { transactionHash: '0x12' }, 'transactionHash'],
    ['a non-integer logIndex', { logIndex: null }, 'malformed logIndex'],
    ['a null blockNumber', { blockNumber: null }, 'outside'],
    ['a null transactionHash', { transactionHash: null }, 'malformed transactionHash'],
    ['a missing arg', { args: { from: A, to: B } }, 'value'],
    ['no args at all', { args: undefined }, 'from'],
    ['an address arg that is not an address', { args: { from: '0x12', to: B, value: 5n } }, 'from'],
    ['a negative uint256', { args: { from: A, to: B, value: -1n } }, 'value'],
    ['a number uint256', { args: { from: A, to: B, value: 5 } }, 'value'],
  ])('getLegacyLogs rejects %s', async (_name, over, word) => {
    const { rpc } = logsRpc([tlog(over)]);
    const msg = await errOf(getLegacyLogs(rpc, TRANSFER, undefined, 1n, 20n));
    expect(msg).toContain(word);
    expect(msg === 'no error').toBe(false);
  });

  it('getLegacyLogs rejects a duplicate (blockNumber, logIndex) and names the tx and logIndex', async () => {
    const { rpc } = logsRpc([tlog(), tlog({ transactionHash: hash(9) })]);
    const msg = await errOf(getLegacyLogs(rpc, TRANSFER, undefined, 1n, 20n));
    expect(msg).toContain('duplicate');
    expect(msg).toContain(hash(9));
  });

  it('getLegacyLogs rejects a bool arg that is not a boolean', async () => {
    const { rpc } = logsRpc([tlog({ args: { to: A, state: 'true' } })]);
    expect(await errOf(getLegacyLogs(rpc, BCH, undefined, 1n, 20n))).toContain('state');
  });

  it('getLegacyLogs rejects an event input of an unsupported type', async () => {
    const ev = parseAbiItem('event Note(bytes32 indexed tag)');
    const { rpc } = logsRpc([tlog({ args: { tag: hash(1) } })]);
    expect(await errOf(getLegacyLogs(rpc, ev, undefined, 1n, 20n))).toContain('unsupported');
  });
});

describe('getLegacyLogs through a real viem client', () => {
  // What the provider sends back: a match, a log whose indexed from misses the filter, and one with another topic0.
  const E = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
  const raw = (from: string, topic0: string, i: number) => ({
    address: LEGACY_TOKEN.toLowerCase(),
    topics: [topic0, pad(from as `0x${string}`), pad(B)],
    data: encodeAbiParameters([{ type: 'uint256' }], [5n]),
    blockNumber: '0xa',
    blockHash: hash(99),
    logIndex: toHex(i),
    transactionHash: hash(i + 1),
    transactionIndex: '0x0',
    removed: false,
  });
  const rpc = createPublicClient({
    chain: mainnet,
    transport: custom({
      request: async () => [raw(A, toEventSelector(TRANSFER), 0), raw(E, toEventSelector(TRANSFER), 1), raw(A, toEventSelector(BCH), 2)],
    }),
  }) as unknown as Rpc;

  it('drops logs that miss the args filter or the event topic before they reach validation', async () => {
    const idx = async (args: Record<string, unknown> | undefined) =>
      (await getLegacyLogs(rpc, TRANSFER, args, 1n, 20n)).map((l) => `${l.logIndex}:${l.args.from}`).join();
    expect(`${await idx({ from: [A] })} | ${await idx(undefined)}`).toBe(`0:${A} | 0:${A},1:${E}`);
  });
});

describe('resolveBlock', () => {
  const M = MULTICALL3_BLOCK;
  const blockRpc = (n: bigint, h: string, finalized: bigint) => {
    const getBlock = vi.fn(async (p: { blockNumber?: bigint; blockTag?: string }) =>
      p.blockTag === 'finalized' ? { number: finalized, hash: hash(7) } : { number: n, hash: h },
    );
    return { rpc: { getBlock } as unknown as Rpc, getBlock };
  };

  it('returns { number, hash } when n is at or below finalized', async () => {
    const { rpc, getBlock } = blockRpc(M, hash(5), M);
    expect(ser(await resolveBlock(rpc, M))).toBe(ser({ number: M, hash: hash(5) }));
    expect(ser(getBlock.mock.calls)).toContain('"blockTag":"finalized"');
    expect(ser(getBlock.mock.calls)).toContain(`"blockNumber":"${M}n"`);
  });

  it('rejects a block below the Multicall3 deployment without any request', async () => {
    const { rpc, getBlock } = blockRpc(M - 1n, hash(5), M + 10n);
    expect(await errOf(resolveBlock(rpc, M - 1n))).toBe(
      `block ${M - 1n} is below 14353601, the Multicall3 deployment block (balances at N are read through Multicall3; the legacy token was deployed at ${DEPLOY_BLOCK})`,
    );
    expect(getBlock.mock.calls.length).toBe(0);
  });

  it('throws when n is above finalized', async () => {
    const { rpc } = blockRpc(M + 1n, hash(5), M);
    expect(await errOf(resolveBlock(rpc, M + 1n))).toContain('finalized');
  });

  it('throws when the returned block number differs from n', async () => {
    const { rpc } = blockRpc(M, hash(5), M + 100n);
    expect(await errOf(resolveBlock(rpc, M + 1n))).toContain(`returned block ${M}`);
  });

  it.each([['0xabc'], [null]])('throws when the hash is %s', async (h) => {
    const { rpc } = blockRpc(M, h as string, M + 100n);
    expect(await errOf(resolveBlock(rpc, M))).toContain('malformed hash');
  });
});
