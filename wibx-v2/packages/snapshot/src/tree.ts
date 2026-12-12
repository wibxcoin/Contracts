import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { type Address, getAddress, zeroAddress } from 'viem';
import { EXCLUDED, UNREDEEMABLE } from './exclusions.ts';

// THE encoder. Leaves are keccak256(bytes.concat(keccak256(abi.encode(account, cap)))),
// matching OZ MerkleProof in the Migrator. Never add a second implementation. It is also the single
// enforcement point of excluded.json and unredeemable.json: no caller can build a tree with either as a leaf.
export const LEAF_ENCODING: string[] = ['address', 'uint256'];

export type TreeValue = [Address, string];

// = WBX.MIGRATION_SUPPLY (packages/contracts/src/WBX.sol). treeTotal + treasury = MIGRATION_SUPPLY.
export const MIGRATION_SUPPLY = 12_000_000_000n * 10n ** 18n;
// = WBX.RESERVE_SUPPLY: minted to the ReserveVault at deploy. Report-only: the tree never sees it.
export const RESERVE_SUPPLY = 1_200_000_000n * 10n ** 18n;

const BANNED = new Map<string, string>([
  ...EXCLUDED.map((e) => [e.address.toLowerCase(), 'excluded'] as const),
  ...UNREDEEMABLE.map((e) => [e.address.toLowerCase(), 'unredeemable'] as const),
]);

export function buildTree(entries: ReadonlyArray<readonly [string, bigint]>): {
  tree: StandardMerkleTree<TreeValue>;
  values: TreeValue[];
  treeTotal: bigint;
} {
  const seen = new Set<string>();
  let treeTotal = 0n;
  const values = entries.map(([a, amount]): TreeValue => {
    const account = getAddress(a); // throws on invalid input
    const key = account.toLowerCase();
    // The library accepts duplicate leaves; a duplicate would get two budgets.
    if (seen.has(key)) throw new Error(`duplicate leaf ${account}`);
    // No key can claim it: a balance there would be locked forever instead of going to the treasury.
    if (key === zeroAddress) throw new Error('zero address cannot be a leaf');
    const kind = BANNED.get(key);
    if (kind) throw new Error(`${kind} address ${account} cannot be a leaf`);
    if (amount <= 0n) throw new Error(`non-positive amount for ${account}`);
    seen.add(key);
    treeTotal += amount;
    return [account, amount.toString()];
  });
  values.sort((x, y) => (x[0].toLowerCase() < y[0].toLowerCase() ? -1 : 1));
  const tree = StandardMerkleTree.of(values, LEAF_ENCODING); // throws on []
  return { tree, values, treeTotal };
}
