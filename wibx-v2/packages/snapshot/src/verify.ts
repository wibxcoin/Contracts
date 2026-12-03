import type { Address } from 'viem';
import { isChecksummed } from './exclusions.ts';
import { buildTree } from './tree.ts';

const HEX32 = /^0x[0-9a-f]{64}$/;
const CAP = /^[1-9][0-9]*$/;
const TOTAL = /^(0|[1-9][0-9]*)$/;

type Leaf = { account: Address; cap: string; proof: string[] };

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const matches = (x: unknown, re: RegExp): x is string => typeof x === 'string' && re.test(x);

// Rebuilds the tree from the fixture leaves with the production encoder (which refuses an excluded
// leaf) and compares root, treeTotal and every proof. Never throws: returns one message per
// problem ([] = valid).
export function verifyFixture(json: string): string[] {
  let f: unknown;
  try {
    f = JSON.parse(json);
  } catch (e) {
    return [`invalid JSON: ${(e as Error).message}`];
  }
  if (!isObject(f)) return ['fixture must be a JSON object'];

  const problems: string[] = [];
  const { leaves, root, treeTotal } = f;
  if (!Array.isArray(leaves) || leaves.length === 0) problems.push('leaves must be a non-empty array');
  if (!matches(root, HEX32)) problems.push('root must be 0x + 64 lowercase hex chars');
  if (!matches(treeTotal, TOTAL)) problems.push('treeTotal must be a decimal string');
  (Array.isArray(leaves) ? leaves : []).forEach((l: unknown, i) => {
    const at = `leaves[${i}]`;
    if (!isObject(l)) {
      problems.push(`${at} must be an object`);
      return;
    }
    if (!isChecksummed(l.account)) problems.push(`${at}.account must be a checksummed address`);
    if (!matches(l.cap, CAP)) problems.push(`${at}.cap must be a positive decimal string`);
    if (!Array.isArray(l.proof) || !l.proof.every((p) => matches(p, HEX32)))
      problems.push(`${at}.proof must be an array of 0x + 64 lowercase hex chars`);
  });
  if (problems.length > 0) return problems;

  const valid = leaves as Leaf[];
  let rebuilt;
  try {
    rebuilt = buildTree(valid.map((l) => [l.account, BigInt(l.cap)]));
  } catch (e) {
    return [(e as Error).message]; // duplicate or excluded account
  }
  const { tree } = rebuilt;
  if (tree.root !== root) problems.push(`root mismatch: file ${root as string}, rebuilt ${tree.root}`);
  if (rebuilt.treeTotal.toString() !== treeTotal)
    problems.push(`treeTotal mismatch: file ${treeTotal as string}, sum of caps ${rebuilt.treeTotal}`);
  for (const l of valid)
    if (l.proof.join() !== tree.getProof([l.account, l.cap]).join()) problems.push(`${l.account}: proof mismatch`);
  return problems;
}
