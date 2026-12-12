import { type Address, erc20Abi } from 'viem';
import { describe, expect, it } from 'vitest';
import { readBalances } from './balances.ts';
import { labelAddress } from './fixture.ts';
import { type BlockRef, LEGACY_TOKEN, MULTICALL3_BLOCK, MULTICALL_BATCH_BYTES, type Rpc } from './rpc.ts';

const N = MULTICALL3_BLOCK;
const BLOCK: BlockRef = { number: N, hash: `0x${'ab'.repeat(32)}` };
const A = labelAddress('alice');
const B = labelAddress('bob');
const C = labelAddress('carol');
const ADDRS: Address[] = [A, B, C];
const HELD: Record<string, bigint> = { [A]: 50n, [B]: 35n, [C]: 0n };

type Multicall = {
  contracts: { address: string; abi: unknown; functionName: string; args?: readonly unknown[] }[];
  allowFailure?: boolean;
  blockNumber?: bigint;
  blockHash?: string;
  requireCanonical?: boolean;
  batchSize?: number;
};

// balanceOf answers from HELD, totalSupply with `supply`; `mangle` rewrites the result (bad provider).
function balancesRpc(supply = 85n, mangle: (r: unknown[]) => unknown[] = (r) => r) {
  const calls: Multicall[] = [];
  const rpc = {
    multicall: async (p: Multicall) => {
      calls.push(p);
      return mangle(p.contracts.map((c) => (c.functionName === 'totalSupply' ? supply : HELD[String(c.args?.[0])])));
    },
  } as unknown as Rpc;
  return { rpc, calls };
}

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: Error) => `rejected: ${e.message}`,
  );
const shape = (ms: Multicall[]) =>
  `calls=${ms.length} ` +
  ms
    .map(
      (m) =>
        `${m.contracts.map((c) => `${c.address}.${c.functionName}(${(c.args ?? []).join()})${c.abi === erc20Abi ? '' : ' wrong abi'}`).join(';')}` +
        ` allowFailure=${m.allowFailure} blockNumber=${m.blockNumber} blockHash=${m.blockHash} requireCanonical=${m.requireCanonical} batchSize=${m.batchSize}`,
    )
    .join(' | ');

describe('readBalances', () => {
  it('makes one multicall: balanceOf per address in input order, then totalSupply, allowFailure false, pinned to the block hash (canonical), MULTICALL_BATCH_BYTES', async () => {
    const { rpc, calls } = balancesRpc();
    await readBalances(rpc, BLOCK, ADDRS);
    const want = `${ADDRS.map((a) => `${LEGACY_TOKEN}.balanceOf(${a})`).join(';')};${LEGACY_TOKEN}.totalSupply()`;
    expect(shape(calls)).toBe(`calls=1 ${want} allowFailure=false blockNumber=undefined blockHash=${BLOCK.hash} requireCanonical=true batchSize=${MULTICALL_BATCH_BYTES}`);
  });

  it('pairs each address with its balance and returns totalSupply', async () => {
    const r = await readBalances(balancesRpc().rpc, BLOCK, ADDRS);
    expect(`${r.balances.map(([a, b]) => `${a}=${b}`).join()} supply=${r.totalSupply}`).toBe(`${A}=50,${B}=35,${C}=0 supply=85`);
  });

  it('a Σ balanceOf that differs from totalSupply rejects with both values', async () => {
    expect(await outcome(readBalances(balancesRpc(86n).rpc, BLOCK, ADDRS))).toBe(`rejected: Σ balanceOf at block ${N} is 85 but totalSupply is 86`);
  });

  it('readBalances rejects a short multicall result', async () => {
    const { rpc } = balancesRpc(85n, (r) => r.slice(1));
    expect(await outcome(readBalances(rpc, BLOCK, ADDRS))).toBe('rejected: multicall returned malformed results for 3 balances + totalSupply');
  });

  it('readBalances rejects a non-bigint element', async () => {
    const { rpc } = balancesRpc(85n, (r) => r.map((x, i) => (i === 1 ? String(x) : x)));
    expect(await outcome(readBalances(rpc, BLOCK, ADDRS))).toBe('rejected: multicall returned malformed results for 3 balances + totalSupply');
  });
});
