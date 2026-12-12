import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';
import { labelAddress } from './fixture.ts';
import { shards } from './shards.ts';
import { buildTree, LEAF_ENCODING } from './tree.ts';

const A = labelAddress('alice'); // 0x3288…
const B = labelAddress('bob'); // 0x1D96…
const D = labelAddress('dave'); // 0x7E09…
const KEYS = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
type Shard = Record<string, { cap: string; proof: string[] }>;

describe('shards', () => {
  it('shards(tree) has exactly the 256 keys 00…ff and every empty shard is {}', () => {
    const s = shards(buildTree([[A, 50n], [B, 35n], [D, 10n]]).tree);
    // A JS object enumerates integer-like keys (10…99) first, so the key set is compared sorted.
    const keys = Object.keys(s).sort();
    const empty = keys.filter((k) => s[k] === '{}\n').length;
    expect(`count=${keys.length} keys=${keys.join() === KEYS.join()} empty=${empty}`).toBe('count=256 keys=true empty=253');
  });

  it('each leaf sits only in its first-byte shard, checksummed, with its cap and the verifying getProof(i)', () => {
    const { tree } = buildTree([[A.toLowerCase(), 50n], [B, 35n], [D, 10n]]);
    const s = shards(tree);
    const bad: string[] = [];
    for (const [i, [account, cap]] of tree.entries()) {
      const k = account.slice(2, 4).toLowerCase();
      const entry = (JSON.parse(s[k] ?? '{}') as Shard)[account];
      const proof = entry?.proof ?? [];
      const ok =
        entry?.cap === cap &&
        proof.join() === tree.getProof(i).join() &&
        StandardMerkleTree.verify(tree.root, LEAF_ENCODING, [account, cap], proof) &&
        Object.entries(s).every(([j, t]) => j === k || !(account in (JSON.parse(t) as Shard)));
      if (!ok) bad.push(`${account}@${k}`);
    }
    expect(`leaves=${tree.length} bad=${bad.join()}`).toBe('leaves=3 bad=');
  });

  it('two accounts that share a first byte are both in that shard, keys sorted', () => {
    const X = getAddress('0x1d00000000000000000000000000000000000001');
    const s = shards(buildTree([[B, 35n], [X, 1n]]).tree);
    const keys = Object.keys(JSON.parse(s['1d'] ?? '{}') as Shard);
    expect(keys.join()).toBe([B, X].sort().join());
  });
});
