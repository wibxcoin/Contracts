import type { Address } from 'viem';
import { EXCLUDED, INCIDENT, isChecksummed, UNREDEEMABLE } from './exclusions.ts';
import { toJson } from './json.ts';
import { buildTree, MIGRATION_SUPPLY } from './tree.ts';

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

const META_KEYS = ['block', 'blockHash', 'excluded', 'generatedBy', 'leafCount', 'legacyTotalSupply', 'root', 'treasury', 'treeTotal', 'unredeemable'];
const BLOCK = /^[1-9][0-9]*$/;

// Checks the meta.json text against the generator contract before any chain read: ten keys, canonical
// toJson bytes, field formats, treeTotal + treasury = 12B, both exclusion lists in order with EIP-55
// addresses and disjoint, the incident addresses present, and both lists equal to the reviewed files.
// Never throws: returns one phrase per problem ([] = valid).
export function verifyMeta(
  text: string,
  excluded: ReadonlyArray<{ address: string }> = EXCLUDED,
  unredeemable: ReadonlyArray<{ address: string }> = UNREDEEMABLE,
): string[] {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch (e) {
    return [`meta.json is not valid JSON: ${(e as Error).message}`];
  }
  if (!isObject(m)) return ['meta.json must be a JSON object'];

  const p: string[] = [];
  for (const k of META_KEYS) if (!Object.hasOwn(m, k)) p.push(`meta.json lacks key ${k}`);
  for (const k of Object.keys(m)) if (!META_KEYS.includes(k)) p.push(`meta.json has unexpected key ${k}`);
  if (text !== toJson(m)) p.push('meta.json is not in canonical toJson form');

  // A field is judged only when present (a missing key is already reported once).
  const field = (k: string, ok: boolean, msg: string) => {
    if (Object.hasOwn(m as object, k) && !ok) p.push(msg);
  };
  const { block, blockHash, root, generatedBy, leafCount, legacyTotalSupply, treasury, treeTotal } = m;
  field('block', matches(block, BLOCK), 'block must be a decimal string without leading zeros');
  field('blockHash', matches(blockHash, HEX32), 'blockHash must be 0x + 64 lowercase hex chars');
  field('root', matches(root, HEX32), 'root must be 0x + 64 lowercase hex chars');
  field(
    'generatedBy',
    !matches(block, BLOCK) || generatedBy === `packages/snapshot snapshot --block ${block}`,
    `generatedBy must be "packages/snapshot snapshot --block ${String(block)}"`,
  );
  field('leafCount', Number.isInteger(leafCount) && (leafCount as number) > 0, 'leafCount must be a positive integer');
  field('legacyTotalSupply', matches(legacyTotalSupply, TOTAL), 'legacyTotalSupply must be a decimal string');
  field('treasury', matches(treasury, TOTAL), 'treasury must be a decimal string');
  field('treeTotal', matches(treeTotal, TOTAL), 'treeTotal must be a decimal string');
  if (matches(treasury, TOTAL) && matches(treeTotal, TOTAL)) {
    const sum = BigInt(treeTotal) + BigInt(treasury);
    if (sum !== MIGRATION_SUPPLY) p.push(`treeTotal + treasury is ${sum}, not ${MIGRATION_SUPPLY}`);
  }

  const list = (name: 'excluded' | 'unredeemable', want: ReadonlyArray<{ address: string }>): unknown[] | undefined => {
    if (!Object.hasOwn(m as object, name)) return undefined;
    const v = (m as Record<string, unknown>)[name];
    if (!Array.isArray(v)) {
      p.push(`${name} must be an array of addresses`);
      return undefined;
    }
    v.forEach((a: unknown, i) => {
      if (!isChecksummed(a)) p.push(`${name}[${i}] is not an EIP-55 address`);
      else if (isChecksummed(v[i - 1])) {
        const [prev, cur] = [(v[i - 1] as string).toLowerCase(), a.toLowerCase()];
        if (cur === prev) p.push(`${name}[${i}] repeats ${a}`);
        else if (cur < prev) p.push(`${name}[${i}] is out of order (${a})`);
      }
    });
    if (JSON.stringify(v) !== JSON.stringify(want.map((e) => e.address))) p.push(`${name} differs from ${name}.json`);
    return v;
  };
  const ex = list('excluded', excluded);
  const un = list('unredeemable', unredeemable);
  const low = (xs: unknown[]) => xs.filter((x): x is string => typeof x === 'string').map((x) => x.toLowerCase());
  if (ex && un)
    for (const a of ex) if (low(un).includes(String(a).toLowerCase())) p.push(`excluded and unredeemable both list ${String(a)}`);
  if (ex) for (const a of INCIDENT) if (!low(ex).includes(a.toLowerCase())) p.push(`excluded lacks ${a}`);
  return p;
}
