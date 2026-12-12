import type { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { toJson } from './json.ts';
import type { TreeValue } from './tree.ts';

type Shard = Record<string, { cap: string; proof: string[] }>;

// The dApp proof contract: out/<N>/proofs/<xx>.json, xx = the account's first byte in lowercase hex,
// each `{ [checksumAddress]: { cap, proof } }`. All 256 always exist (empty = `{}`), so no lookup 404s.
export const SHARD_KEYS: readonly string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function shards(tree: StandardMerkleTree<TreeValue>): Record<string, string> {
  const by: Record<string, Shard> = Object.fromEntries(SHARD_KEYS.map((k) => [k, {}]));
  // getProof(i) by value index: no leaf-hash lookup per account.
  for (const [i, [account, cap]] of tree.entries()) (by[account.slice(2, 4).toLowerCase()] as Shard)[account] = { cap, proof: tree.getProof(i) };
  return Object.fromEntries(SHARD_KEYS.map((k) => [k, toJson(by[k])]));
}
