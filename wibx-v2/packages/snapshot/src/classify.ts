import type { Address, Hex } from 'viem';
import type { BlockRef, Rpc } from './rpc.ts';

export type Kind = 'contract' | 'eoa' | 'eoa-7702';

// The full code decides, never its length: an EIP-7702 delegated EOA has exactly 0xef0100 || address
// (23 bytes) and can still sign approve. viem turns '0x' into undefined.
const DELEGATION = /^0xef0100[0-9a-f]{40}$/i;
export const kindOf = (code: Hex | undefined): Kind =>
  code === undefined || code === '0x' ? 'eoa' : DELEGATION.test(code) ? 'eoa-7702' : 'contract';

// ponytail: pool of 4 because Tenderly 429s at 20 concurrent calls and on http batching; raise it for a paid provider.
// Any getCode error rejects the whole run (Promise.all), so nothing is written, and stops every worker:
// only the calls already in flight finish, so the CLI exits instead of draining ~18k more requests.
export async function classify(rpc: Rpc, block: BlockRef, addrs: readonly Address[], concurrency = 4): Promise<Kind[]> {
  const out: Kind[] = new Array(addrs.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < addrs.length) {
      const i = next++;
      try {
        out[i] = kindOf(await rpc.getCode({ address: addrs[i] as Address, blockHash: block.hash, requireCanonical: true }));
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, addrs.length) }, worker));
  return out;
}
