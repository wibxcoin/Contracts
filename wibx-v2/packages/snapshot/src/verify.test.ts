import { readFileSync } from 'node:fs';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FIXTURE_PATH, FIXTURE_INPUT } from './fixture.ts';
import { toJson } from './json.ts';
import { LEAF_ENCODING, MIGRATION_SUPPLY } from './tree.ts';
import { verifyFixture, verifyMeta } from './verify.ts';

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

describe('verifyMeta', () => {
  const SINK = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
  const HACKER = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
  const DEAD = '0x000000000000000000000000000000000000dEaD';
  const LEGACY = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';
  // The five committed entries, in order: burn address, PoolManager, legacy token, vesting, V2 pair.
  const UN = [DEAD, '0x000000000004444c5dc75cB358380D2e3dE08A90', LEGACY, '0xBeD07c0fe8F8Bb43514504560B7Ab1aeFF628A9D', '0xcF83Ee741DfCF03935427d884F64Edd13203C75D'];
  const HASH = `0x${'ab'.repeat(32)}`;
  const ROOT = `0x${'cd'.repeat(32)}`;
  const addrs = (xs: string[]) => xs.map((address) => ({ address }));
  const base = (): Record<string, unknown> => ({
    block: '100',
    blockHash: HASH,
    excluded: [SINK, HACKER],
    generatedBy: 'packages/snapshot snapshot --block 100',
    leafCount: 3,
    legacyTotalSupply: '100',
    root: ROOT,
    treasury: '5',
    treeTotal: String(MIGRATION_SUPPLY - 5n),
    unredeemable: UN,
  });
  // Edits a valid meta, writes it canonically and checks it against the given reviewed lists.
  const check = (edit: (m: Record<string, unknown>) => void, ex = [SINK, HACKER], un = UN): string[] => {
    const m = base();
    edit(m);
    return verifyMeta(toJson(m), addrs(ex), addrs(un));
  };
  const KEYS = Object.keys(base());

  it('verifyMeta accepts a valid 10-key meta, and the committed lists by default', () => {
    expect(`${JSON.stringify(check(() => {}))} ${JSON.stringify(verifyMeta(toJson(base())))}`).toBe('[] []');
  });

  it('verifyMeta refuses text that is not JSON, naming the parser', () => {
    expect(verifyMeta('{')).toEqual([expect.stringMatching(/^meta\.json is not valid JSON: /)]);
  });

  it.each([['[]\n'], ['"x"\n'], ['null\n']])('verifyMeta refuses %j, which is not an object', (text) => {
    expect(verifyMeta(text)).toEqual(['meta.json must be a JSON object']);
  });

  it.each(KEYS)('verifyMeta names the missing key %s', (k) => {
    expect(check((m) => delete m[k])).toEqual([`meta.json lacks key ${k}`]);
  });

  it('verifyMeta names an unexpected key', () => {
    expect(check((m) => (m.extra = 1))).toEqual(['meta.json has unexpected key extra']);
  });

  it.each([
    ['reordered keys', (t: string) => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(t) as object).reverse()), null, 2) + '\n'],
    ['CRLF line ends', (t: string) => t.replaceAll('\n', '\r\n')],
    ['no final newline', (t: string) => t.trimEnd()],
    ['4-space indent', (t: string) => JSON.stringify(JSON.parse(t), null, 4) + '\n'],
  ])('verifyMeta refuses the non canonical form: %s', (_n, bend) => {
    expect(verifyMeta(bend(toJson(base())))).toEqual(['meta.json is not in canonical toJson form']);
  });

  it.each([
    ['block', '0100', 'block must be a decimal string without leading zeros'],
    ['block', '0x10', 'block must be a decimal string without leading zeros'],
    ['block', 100, 'block must be a decimal string without leading zeros'],
    ['blockHash', `0x${'AB'.repeat(32)}`, 'blockHash must be 0x + 64 lowercase hex chars'],
    ['blockHash', '0xab', 'blockHash must be 0x + 64 lowercase hex chars'],
    ['root', `0x${'g'.repeat(64)}`, 'root must be 0x + 64 lowercase hex chars'],
    ['root', 1, 'root must be 0x + 64 lowercase hex chars'],
    ['generatedBy', 'packages/snapshot snapshot --block 101', 'generatedBy must be "packages/snapshot snapshot --block 100"'],
    ['generatedBy', 7, 'generatedBy must be "packages/snapshot snapshot --block 100"'],
    ['leafCount', 0, 'leafCount must be a positive integer'],
    ['leafCount', '3', 'leafCount must be a positive integer'],
    ['leafCount', 1.5, 'leafCount must be a positive integer'],
    ['legacyTotalSupply', '01', 'legacyTotalSupply must be a decimal string'],
    ['legacyTotalSupply', 100, 'legacyTotalSupply must be a decimal string'],
    ['treasury', '-1', 'treasury must be a decimal string'],
    ['treeTotal', '1e3', 'treeTotal must be a decimal string'],
  ])('verifyMeta refuses %s = %j', (k, v, msg) => {
    expect(check((m) => (m[k] = v))).toEqual([msg]);
  });

  it('verifyMeta skips the generatedBy comparison when block is already refused', () => {
    expect(check((m) => ((m.block = 'x'), (m.generatedBy = 'anything')))).toEqual(['block must be a decimal string without leading zeros']);
  });

  it.each([[5n], [-5n]])('verifyMeta refuses a treeTotal + treasury off 12B by %s', (d) => {
    expect(check((m) => (m.treasury = String(5n + d)))).toEqual([`treeTotal + treasury is ${MIGRATION_SUPPLY + d}, not ${MIGRATION_SUPPLY}`]);
  });

  it.each(['excluded', 'unredeemable'])('verifyMeta refuses %s that is not an array', (k) => {
    expect(check((m) => (m[k] = 'x'))).toEqual([`${k} must be an array of addresses`]);
  });

  it('verifyMeta refuses a non-EIP-55 item and a non-string item, each also differing from the reviewed list', () => {
    expect(check((m) => (m.excluded = [SINK, 5, HACKER]))).toEqual(['excluded[1] is not an EIP-55 address', 'excluded differs from excluded.json']);
    expect(check((m) => (m.unredeemable = [DEAD.toLowerCase(), LEGACY]))).toEqual([
      'unredeemable[0] is not an EIP-55 address',
      'unredeemable differs from unredeemable.json',
    ]);
  });

  it('verifyMeta refuses excluded out of order or repeated', () => {
    expect(check((m) => (m.excluded = [HACKER, SINK]), [HACKER, SINK])).toEqual([`excluded[1] is out of order (${SINK})`]);
    expect(check((m) => (m.excluded = [SINK, SINK, HACKER]), [SINK, SINK, HACKER])).toEqual([`excluded[1] repeats ${SINK}`]);
  });

  it('verifyMeta refuses unredeemable out of order or repeated', () => {
    expect(check((m) => (m.unredeemable = [LEGACY, DEAD]), undefined, [LEGACY, DEAD])).toEqual([`unredeemable[1] is out of order (${DEAD})`]);
    expect(check((m) => (m.unredeemable = [DEAD, DEAD, LEGACY]), undefined, [DEAD, DEAD, LEGACY])).toEqual([`unredeemable[1] repeats ${DEAD}`]);
  });

  it('verifyMeta refuses an address in both lists', () => {
    expect(check((m) => (m.unredeemable = [DEAD, LEGACY, HACKER]), undefined, [DEAD, LEGACY, HACKER])).toEqual([`excluded and unredeemable both list ${HACKER}`]);
  });

  it('verifyMeta refuses an excluded without the sink', () => {
    expect(check((m) => (m.excluded = [HACKER]), [HACKER])).toEqual([`excluded lacks ${SINK}`]);
  });

  it('verifyMeta refuses an excluded without the hacker', () => {
    expect(check((m) => (m.excluded = [SINK]), [SINK])).toEqual([`excluded lacks ${HACKER}`]);
  });

  it('verifyMeta refuses an excluded that differs from excluded.json', () => {
    expect(check(() => {}, [SINK])).toEqual(['excluded differs from excluded.json']);
  });

  it('verifyMeta refuses an unredeemable that differs from unredeemable.json', () => {
    expect(check(() => {}, undefined, [DEAD])).toEqual(['unredeemable differs from unredeemable.json']);
  });
});
