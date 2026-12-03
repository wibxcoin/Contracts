import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { classify, kindOf } from './classify.ts';
import type { BlockRef, Rpc } from './rpc.ts';

const N = 26438039n;
const BLOCK: BlockRef = { number: N, hash: `0x${'cd'.repeat(32)}` };
const addr = (i: number): Address => `0x${(i + 1).toString(16).padStart(40, '0')}`;
const H40 = 'ab'.repeat(20);

// getCode answers from `codes` after a delay that shrinks with the index, so later addresses finish first.
// It records every call and the most calls ever in flight at once.
function codeRpc(codes: Record<string, Hex | undefined>, fail?: Address) {
  type Call = { address: Address; blockNumber?: bigint; blockHash?: Hex; requireCanonical?: boolean };
  const calls: Call[] = [];
  const st = { inFlight: 0, max: 0 };
  const order = Object.keys(codes);
  const rpc = {
    getCode: async (p: Call) => {
      calls.push(p);
      st.inFlight++;
      st.max = Math.max(st.max, st.inFlight);
      await new Promise((r) => setTimeout(r, (order.length - order.indexOf(p.address)) * 2));
      st.inFlight--;
      if (p.address === fail) throw new Error(`getCode failed for ${p.address}`);
      return codes[p.address];
    },
  } as unknown as Rpc;
  return { rpc, calls, st };
}

const outcome = (p: Promise<unknown>) =>
  p.then(
    (v) => `resolved ${JSON.stringify(v)}`,
    (e: Error) => `rejected: ${e.message}`,
  );

describe('kindOf', () => {
  it('kindOf classifies empty code as eoa, an exact 0xef0100 designator as eoa-7702 and anything else as contract', () => {
    const table: [string, Hex | undefined][] = [
      ['undefined', undefined],
      ['0x', '0x'],
      ['7702 lower', `0xef0100${H40}`],
      ['7702 mixed', `0xEF0100${'aB'.repeat(20)}`],
      ['22 bytes', `0xef0100${'ab'.repeat(19)}`],
      ['24 bytes', `0xef0100${H40}ab`],
      ['bytecode', '0x6080604052'],
      ['real 7702', '0xef0100000000009b1d0af20d8c6d0a44e162d11f9b8f00'],
    ];
    expect(table.map(([name, c]) => `${name}=${kindOf(c)}`).join(' ')).toBe(
      'undefined=eoa 0x=eoa 7702 lower=eoa-7702 7702 mixed=eoa-7702 22 bytes=contract 24 bytes=contract bytecode=contract real 7702=eoa-7702',
    );
  });
});

describe('classify', () => {
  it('classify calls getCode once per address pinned to the block hash (canonical) and returns kinds in input order', async () => {
    const codes: Record<string, Hex | undefined> = {
      [addr(0)]: undefined,
      [addr(1)]: '0x6080604052',
      [addr(2)]: `0xef0100${H40}`,
      [addr(3)]: undefined,
      [addr(4)]: '0x60',
    };
    const { rpc, calls } = codeRpc(codes);
    const kinds = await classify(rpc, BLOCK, Object.keys(codes) as Address[]);
    const asked = calls
      .map((c) => `${c.address.slice(-2)}@${c.blockNumber ?? c.blockHash}/${c.requireCanonical}`)
      .sort()
      .join();
    expect(`${kinds.join()} | ${asked}`).toBe(`eoa,contract,eoa-7702,eoa,contract | ${[1, 2, 3, 4, 5].map((i) => `0${i}@${BLOCK.hash}/true`).join()}`);
  });

  it('classify keeps at most 4 getCode calls in flight by default and 2 with concurrency 2', async () => {
    const codes = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [addr(i), undefined]));
    const a = codeRpc(codes);
    const b = codeRpc(codes);
    const ka = await classify(a.rpc, BLOCK, Object.keys(codes) as Address[]);
    const kb = await classify(b.rpc, BLOCK, Object.keys(codes) as Address[], 2);
    expect(`max=${a.st.max}/${b.st.max} calls=${a.calls.length}/${b.calls.length} kinds=${ka.length}/${kb.length}`).toBe(
      'max=4/2 calls=10/10 kinds=10/10',
    );
  });

  it('classify of no addresses resolves [] without any getCode call', async () => {
    const { rpc, calls } = codeRpc({});
    expect(`${await outcome(classify(rpc, BLOCK, []))} calls=${calls.length}`).toBe('resolved [] calls=0');
  });

  it('classify rejects with the getCode error', async () => {
    const codes = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [addr(i), undefined]));
    const { rpc } = codeRpc(codes, addr(3));
    expect(await outcome(classify(rpc, BLOCK, Object.keys(codes) as Address[]))).toBe(`rejected: getCode failed for ${addr(3)}`);
  });

  it('after the first getCode failure no worker starts another call (only the 3 already in flight finish)', async () => {
    let calls = 0;
    const rpc = {
      getCode: async () => {
        // The first call fails at once; every other call answers after 5 ms.
        if (calls++ === 0) throw new Error('429 once');
        await new Promise((r) => setTimeout(r, 5));
        return undefined;
      },
    } as unknown as Rpc;
    const o = await outcome(classify(rpc, BLOCK, Array.from({ length: 20 }, (_, i) => addr(i))));
    const atReject = calls;
    await new Promise((r) => setTimeout(r, 50));
    expect(`${o} atReject=${atReject} later=${calls}`).toBe('rejected: 429 once atReject=4 later=4');
  });
});
