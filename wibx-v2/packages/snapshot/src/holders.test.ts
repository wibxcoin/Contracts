import type { AbiEvent, Address } from 'viem';
import { describe, expect, it } from 'vitest';
import { labelAddress } from './fixture.ts';
import { discoverHolders } from './holders.ts';
import { DEPLOY_BLOCK, LEGACY_TOKEN, MULTICALL3_BLOCK, type Rpc } from './rpc.ts';

const N = MULTICALL3_BLOCK;
const ZERO: Address = '0x0000000000000000000000000000000000000000';
const A = labelAddress('alice'); // 0x3288…
const B = labelAddress('bob'); // 0x1D96…
const C = labelAddress('carol'); // 0xA4d4…
const D = labelAddress('dave'); // 0x7E09…
const X = labelAddress('extra'); // no Transfer at all

type Get = { address: string; event: AbiEvent; args?: unknown; fromBlock: bigint; toBlock: bigint };
type Log = { from: string; to: string; block: bigint; emitter?: string };

// Answers the logs in [fromBlock, toBlock]; throws (like a 20k-result cap) when more than `maxLogs` match.
function logsRpc(logs: Log[], maxLogs = Infinity) {
  const calls: Get[] = [];
  const rpc = {
    getLogs: async (p: Get) => {
      calls.push(p);
      const hit = logs.filter((l) => l.block >= p.fromBlock && l.block <= p.toBlock);
      if (hit.length > maxLogs) throw new Error('query returned more than 2 results');
      return hit.map((l) => ({
        address: l.emitter ?? LEGACY_TOKEN,
        args: { from: l.from, to: l.to, value: 1n },
        blockNumber: l.block,
        logIndex: 0,
        removed: false,
        transactionHash: `0x${'aa'.repeat(32)}`,
      }));
    },
  } as unknown as Rpc;
  return { rpc, calls };
}

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: Error) => `rejected: ${e.message}`,
  );

const LOGS: Log[] = [
  { from: ZERO, to: A, block: DEPLOY_BLOCK + 1n },
  { from: A.toLowerCase(), to: B, block: DEPLOY_BLOCK + 2n }, // lowercase duplicate of A
  { from: B, to: C.toLowerCase(), block: DEPLOY_BLOCK + 3n },
  { from: C, to: D, block: DEPLOY_BLOCK + 4n },
  { from: D, to: A, block: DEPLOY_BLOCK + 5n },
];
// Sorted by lowercase address: 0x0000…, 0x1D96… (bob), 0x3288… (alice), 0x7E09… (dave), 0xA4d4… (carol), then the extra.
const sortedOf = (xs: string[]) => [...xs].sort((x, y) => (x.toLowerCase() < y.toLowerCase() ? -1 : 1)).join();

describe('discoverHolders', () => {
  it('unions from, to and extra, deduplicated case-insensitively, sorted by lowercase, checksummed, 0x0 kept', async () => {
    const got = await discoverHolders(logsRpc(LOGS).rpc, N, [X.toLowerCase(), A]);
    expect(got.join()).toBe(sortedOf([ZERO, A, B, C, D, X]));
  });

  it('calls getLogs once on LEGACY_TOKEN with the Transfer event, no args, from DEPLOY_BLOCK to n', async () => {
    const { rpc, calls } = logsRpc(LOGS);
    await discoverHolders(rpc, N, []);
    const shape = calls
      .map((c) => `${c.address} ${c.event.name}(${c.event.inputs.map((i) => `${i.type} ${i.name}`).join(',')}) args=${String(c.args)} ${c.fromBlock}..${c.toBlock}`)
      .join(' | ');
    expect(shape).toBe(`${LEGACY_TOKEN} Transfer(address from,address to,uint256 value) args=undefined ${DEPLOY_BLOCK}..${N}`);
  });

  it('a provider that refuses more than 2 logs per range still yields the full set (halving)', async () => {
    const { rpc, calls } = logsRpc(LOGS, 2);
    const got = await discoverHolders(rpc, N, []);
    expect(`${got.join()} halved=${calls.length > 1}`).toBe(`${sortedOf([ZERO, A, B, C, D])} halved=true`);
  });

  it('a log emitted by another address rejects with getLegacyLogs message', async () => {
    const other = '0x00000000000000000000000000000000000000f1';
    const { rpc } = logsRpc([{ from: A, to: B, block: DEPLOY_BLOCK + 1n, emitter: other }]);
    expect(await outcome(discoverHolders(rpc, N, []))).toBe(
      `rejected: Transfer log tx 0x${'aa'.repeat(32)} logIndex 0: emitted by another address ${other}`,
    );
  });
});
