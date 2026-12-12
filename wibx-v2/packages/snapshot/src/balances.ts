import { type Address, erc20Abi } from 'viem';
import { type BlockRef, LEGACY_TOKEN, MULTICALL_BATCH_BYTES, type Rpc } from './rpc.ts';

// One multicall at N: balanceOf(a) for each address in order, then totalSupply() last, so balances and
// supply come from the same state. Σ balanceOf == totalSupply is exact, so it is also the completeness
// proof for discovery: a missed nonzero holder breaks it. Pinned to the resolved block hash (EIP-1898,
// requireCanonical): every eth_call chunk reads exactly that block, whichever backend answers it.
export async function readBalances(
  rpc: Rpc,
  block: BlockRef,
  addrs: readonly Address[],
): Promise<{ balances: (readonly [Address, bigint])[]; totalSupply: bigint }> {
  const r: readonly unknown[] = await rpc.multicall({
    contracts: [
      ...addrs.map((a) => ({ address: LEGACY_TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [a] }) as const),
      { address: LEGACY_TOKEN, abi: erc20Abi, functionName: 'totalSupply' } as const,
    ],
    allowFailure: false,
    blockHash: block.hash,
    requireCanonical: true,
    batchSize: MULTICALL_BATCH_BYTES, // bytes, not calls
  });
  // RPC trust boundary (IN-03): a short or mistyped result would shift balances onto the wrong holders.
  const ok = (x: readonly unknown[]): x is readonly bigint[] => x.length === addrs.length + 1 && x.every((v) => typeof v === 'bigint');
  if (!ok(r)) throw new Error(`multicall returned malformed results for ${addrs.length} balances + totalSupply`);
  const totalSupply = r[addrs.length] as bigint;
  const balances = addrs.map((a, i) => [a, r[i] as bigint] as const);
  const sum = balances.reduce((s, [, x]) => s + x, 0n);
  if (sum !== totalSupply) throw new Error(`Σ balanceOf at block ${block.number} is ${sum} but totalSupply is ${totalSupply}`);
  return { balances, totalSupply };
}
