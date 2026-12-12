import { type Address, getAddress } from 'viem';
import { DEPLOY_BLOCK, getLegacyLogs, type Rpc } from './rpc.ts';
import { TRANSFER } from './taint.ts';

// Candidates = every Transfer `from` and `to` from deploy to N, plus `extra` (the reviewed lists, so a
// zero-balance excluded holder is still read). Logs only discover addresses; balances come from N.
// 0x0…0 (the mint sender) stays: its zero balance drops it later.
// ponytail: every decoded log is held in memory (≈630 MB RSS at 430k logs); fold addresses per chunk
// if the history doubles.
export async function discoverHolders(rpc: Rpc, n: bigint, extra: readonly string[]): Promise<Address[]> {
  const seen = new Set(extra.map((a) => a.toLowerCase()));
  for (const l of await getLegacyLogs(rpc, TRANSFER, undefined, DEPLOY_BLOCK, n)) {
    seen.add(String(l.args.from).toLowerCase());
    seen.add(String(l.args.to).toLowerCase());
  }
  return [...seen].sort().map((a) => getAddress(a));
}
