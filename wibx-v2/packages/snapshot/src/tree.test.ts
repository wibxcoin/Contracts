import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { describe, expect, it } from 'vitest';
import { EXCLUDED } from './exclusions.ts';
import { LEAF_ENCODING, buildTree } from './tree.ts';

const BOB = '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e';
const ALICE = '0x328809Bc894f92807417D2dAD6b7C998c1aFdac6';
const CAROL = '0xA4d4c1f8a763Ef6a0140D04291eCEef913Ffc272';

const flat = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));

describe('buildTree', () => {
  it('uses the [address, uint256] leaf encoding', () => {
    expect(flat(LEAF_ENCODING)).toBe(flat(['address', 'uint256']));
  });

  it('checksums, sorts by lowercase address and stringifies caps', () => {
    const { values, treeTotal } = buildTree([
      [ALICE.toLowerCase(), 10n],
      [CAROL.toLowerCase(), 3n],
      [BOB.toLowerCase(), 1n],
    ]);
    expect(flat(values)).toBe(
      flat([
        [BOB, '1'],
        [ALICE, '10'],
        [CAROL, '3'],
      ]),
    );
    expect(treeTotal).toBe(14n);
  });

  it('every value verifies against the root with its proof', () => {
    const { tree, values } = buildTree([
      [ALICE, 10n],
      [BOB, 1n],
      [CAROL, 3n],
    ]);
    expect(values.length).toBe(3);
    for (const v of values) {
      expect(StandardMerkleTree.verify(tree.root, LEAF_ENCODING, v, tree.getProof(v))).toBe(true);
    }
  });

  it('buildTree rejects a case-insensitive duplicate', () => {
    expect(() => buildTree([[ALICE.toLowerCase(), 1n], [ALICE, 2n]])).toThrow(/duplicate/);
  });

  it('rejects a zero amount', () => {
    expect(() => buildTree([[ALICE, 0n]])).toThrow(/non-positive/);
  });

  it('rejects a negative amount', () => {
    expect(() => buildTree([[ALICE, -1n]])).toThrow(/non-positive/);
  });

  it('rejects an invalid address', () => {
    expect(() => buildTree([['0xnope', 1n]])).toThrow(/Address/);
  });

  it.each(EXCLUDED.map((e) => [e.address]))('refuses excluded address %s, whatever its case', (addr) => {
    for (const a of [addr, addr.toLowerCase()])
      expect(() => buildTree([[ALICE, 1n], [a, 3n]])).toThrow(`excluded address ${addr} cannot be a leaf`);
  });

  it.each([['0x000000000000000000000000000000000000dEaD'], ['0xbB97e381F1d1e94ffa2A5844F6875e6146981009']])(
    'refuses unredeemable address %s, whatever its case',
    (addr) => {
      for (const a of [addr, addr.toLowerCase()])
        expect(() => buildTree([[ALICE, 1n], [a, 3n]])).toThrow(`unredeemable address ${addr} cannot be a leaf`);
    },
  );

  it('refuses the zero address as a leaf', () => {
    expect(() => buildTree([[ALICE, 1n], ['0x0000000000000000000000000000000000000000', 3n]])).toThrow('zero address cannot be a leaf');
  });

  it('rejects an empty list', () => {
    expect(() => buildTree([])).toThrow();
  });
});
