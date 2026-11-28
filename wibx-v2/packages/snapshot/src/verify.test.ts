import { readFileSync } from 'node:fs';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FIXTURE_PATH, FIXTURE_INPUT } from './fixture.ts';
import { toJson } from './json.ts';
import { LEAF_ENCODING } from './tree.ts';
import { verifyFixture } from './verify.ts';

type Leaf = { account: unknown; cap: unknown; proof: unknown };
type Fixture = { leaves: Leaf[]; root: unknown; treeTotal: unknown };

const committed = readFileSync(DEFAULT_FIXTURE_PATH, 'utf8');
const original = JSON.parse(committed) as { leaves: { account: string; proof: string[] }[]; root: string };
const ACCOUNT_0 = original.leaves[0]?.account as string;

function tamper(edit: (f: Fixture) => void): string {
  const f = JSON.parse(committed) as Fixture;
  edit(f);
  return toJson(f);
}
const problems = (json: string): string => verifyFixture(json).join(' | ');
const leaf0 = (f: Fixture): Leaf => f.leaves[0] as Leaf;

// A tree-consistent fixture built straight with the library, bypassing buildTree (which refuses it):
// every FIXTURE_INPUT entry, the excluded ones included. Sorted, so 0x2Ce1 is the first excluded leaf.
const RECIPIENT = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
const values = FIXTURE_INPUT.map(([a, cap]) => [a, cap.toString()]).sort((x, y) => (String(x[0]).toLowerCase() < String(y[0]).toLowerCase() ? -1 : 1));
const tree = StandardMerkleTree.of(values, LEAF_ENCODING);
const withExcluded = toJson({
  leaves: values.map(([account, cap]) => ({ account, cap, proof: tree.getProof([account, cap]) })),
  root: tree.root,
  treeTotal: FIXTURE_INPUT.reduce((s, [, cap]) => s + cap, 0n).toString(),
});

describe('verifyFixture', () => {
  it('accepts the committed fixture', () => {
    expect(verifyFixture(committed).length).toBe(0);
  });

  it('flags an excluded leaf in an otherwise consistent fixture', () => {
    expect(problems(withExcluded)).toBe(`excluded address ${RECIPIENT} cannot be a leaf`);
  });

  it('rejects a changed cap', () => {
    expect(problems(tamper((f) => (leaf0(f).cap = '2')))).toContain('root');
  });

  it('rejects an account replaced by another leaf account (duplicate)', () => {
    expect(problems(tamper((f) => ((f.leaves[1] as Leaf).account = (f.leaves[2] as Leaf).account)))).toContain('duplicate');
  });

  it('rejects a replaced proof element', () => {
    const out = problems(tamper((f) => ((leaf0(f).proof as string[])[0] = original.root)));
    expect(out).toContain(`${ACCOUNT_0}: proof`);
  });

  it('rejects a replaced root', () => {
    expect(problems(tamper((f) => (f.root = original.leaves[0]?.proof[0])))).toContain('root');
  });

  it('rejects a changed treeTotal', () => {
    expect(problems(tamper((f) => (f.treeTotal = '1')))).toContain('treeTotal');
  });

  it.each(['0', '-1', '1e18', '0x10', 5])('rejects cap %j', (cap) => {
    expect(problems(tamper((f) => (leaf0(f).cap = cap)))).toContain('cap');
  });

  it.each([ACCOUNT_0.toLowerCase(), '0xnope', 7])('rejects account %j', (account) => {
    expect(problems(tamper((f) => (leaf0(f).account = account)))).toContain('account');
  });

  it('rejects a root that is not 0x plus 64 hex chars', () => {
    expect(problems(tamper((f) => (f.root = '0x1234')))).toContain('root');
  });

  it('rejects a proof element that is not 0x plus 64 hex chars', () => {
    expect(problems(tamper((f) => ((leaf0(f).proof as string[])[0] = '0xzz')))).toContain('proof');
  });

  it('rejects a proof that is not an array', () => {
    expect(problems(tamper((f) => (leaf0(f).proof = 'x')))).toContain('proof');
  });

  it('rejects a treeTotal that is not a decimal string', () => {
    expect(problems(tamper((f) => (f.treeTotal = 5)))).toContain('treeTotal');
  });

  it('rejects a leaf that is not an object', () => {
    expect(problems(tamper((f) => (f.leaves[0] = 'x' as unknown as Leaf)))).toContain('leaves[0]');
  });

  it.each([
    ['invalid JSON', '{', 'JSON'],
    ['a non-object fixture', 'null', 'object'],
    ['a missing leaves key', '{"root":"0x","treeTotal":"1"}', 'leaves'],
    ['a non-array leaves value', '{"leaves":"x","root":"0x","treeTotal":"1"}', 'leaves'],
    ['an empty leaves array', '{"leaves":[],"root":"0x","treeTotal":"1"}', 'leaves'],
  ])('returns a problem for %s instead of throwing', (_name, json, word) => {
    expect(problems(json)).toContain(word);
  });
});
