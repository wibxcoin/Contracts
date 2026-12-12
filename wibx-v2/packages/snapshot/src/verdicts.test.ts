import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UNREDEEMABLE } from './exclusions.ts';
import { labelAddress } from './fixture.ts';
import { toJson } from './json.ts';
import { assertVerdicts, parseVerdicts, type Verdict, VERDICTS } from './verdicts.ts';

const ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5';
const POOL_MANAGER = '0x000000000004444c5dc75cB358380D2e3dE08A90';
const VESTING = '0xBeD07c0fe8F8Bb43514504560B7Ab1aeFF628A9D';
const PAIR = '0xcF83Ee741DfCF03935427d884F64Edd13203C75D';

type Item = Record<string, unknown>;
// Two valid rows in ascending lowercase address order.
const [LOW, HIGH] = [labelAddress('alice'), labelAddress('bob')].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)) as [string, string];
const valid = (): Item[] => [
  { address: LOW, basis: 'bytecode', evidence: 'ok', verdict: 'tree' },
  { address: HIGH, basis: 'verified-source', evidence: 'ok', verdict: 'unredeemable' },
];
const edit = (i: number, change: (x: Item) => void): Item[] => {
  const list = valid();
  change(list[i] as Item);
  return list;
};
const flat = (x: unknown): string => JSON.stringify(x);
const thrown = (f: () => unknown): string => {
  try {
    f();
    return 'no error';
  } catch (e) {
    return (e as Error).message;
  }
};

const committed = (): { account: string; cap: string }[] =>
  (JSON.parse(readFileSync(new URL('../out/26438039/report.json', import.meta.url), 'utf8')) as { contracts: { account: string; cap: string }[] }).contracts;

// Tree verdicts for contracts that were not leaves at the candidate block 26438039 (found by a later test snapshot).
const AFTER_CANDIDATE: readonly string[] = ['0xb82CA0D5326DAF005ad8Bfe75e864f04B65c438b'];

describe('contract-verdicts.json', () => {
  it('VERDICTS has the 20 contracts, 3 unredeemable and 17 tree', () => {
    const n = (v: string) => VERDICTS.filter((x) => x.verdict === v).length;
    expect(`${VERDICTS.length} unredeemable=${n('unredeemable')} tree=${n('tree')}`).toBe('20 unredeemable=3 tree=17');
  });

  it("the committed report's contracts are exactly the tree verdicts, less the ones that became leaves after it", () => {
    const tree = VERDICTS.filter((v) => v.verdict === 'tree' && !AFTER_CANDIDATE.includes(v.address)).map((v) => v.address.toLowerCase());
    expect(flat(committed().map((c) => c.account.toLowerCase()))).toBe(flat(tree));
  });

  it('the unredeemable verdicts are the PoolManager, the V2 pair and the vesting contract, all verified-source', () => {
    const rows = VERDICTS.filter((v) => v.verdict === 'unredeemable');
    expect(flat(rows.map((v) => [v.address, v.basis]))).toBe(
      flat([
        [POOL_MANAGER, 'verified-source'],
        [VESTING, 'verified-source'],
        [PAIR, 'verified-source'],
      ]),
    );
  });

  it('the three bytecode-only incapable-looking contracts and the router stay in the tree', () => {
    const tree = new Set(VERDICTS.filter((v) => v.verdict === 'tree').map((v) => v.address));
    const keep = ['0x07197a25bF7297C2c41dd09a79160D05b6232BcF', '0x7b4e9914c7F8189Ce89f1e24A7F5729e936b01Cb', '0x848B519dF533Db837103a56209D08cE35D2548D4', ROUTER];
    expect(keep.filter((a) => !tree.has(a as Verdict['address'])).join()).toBe('');
  });

  it('every unredeemable verdict is in UNREDEEMABLE', () => {
    const listed = new Set(UNREDEEMABLE.map((e) => e.address.toLowerCase()));
    const rows = VERDICTS.filter((v) => v.verdict === 'unredeemable');
    expect(`${rows.length} missing=${rows.filter((v) => !listed.has(v.address.toLowerCase())).length}`).toBe('3 missing=0');
  });

  it('UNREDEEMABLE without the verdicts is the burn address and the legacy token', () => {
    const judged = new Set(VERDICTS.map((v) => v.address.toLowerCase()));
    expect(flat(UNREDEEMABLE.filter((e) => !judged.has(e.address.toLowerCase())).map((e) => e.address))).toBe(
      flat(['0x000000000000000000000000000000000000dEaD', '0xbB97e381F1d1e94ffa2A5844F6875e6146981009']),
    );
  });

  it('the committed file is in canonical toJson format', () => {
    const text = readFileSync(new URL('../contract-verdicts.json', import.meta.url), 'utf8');
    expect(text === toJson(JSON.parse(text))).toBe(true);
  });
});

describe('parseVerdicts', () => {
  it('returns a valid list unchanged', () => {
    const list = valid();
    expect(parseVerdicts(list) === (list as unknown)).toBe(true);
  });

  it.each([
    ['not an array', {}, 'contract-verdicts.json must be a non-empty array'],
    ['an empty array', [], 'contract-verdicts.json must be a non-empty array'],
    ['a non-object item', ['x'], 'contract-verdicts[0] must be an object'],
    ['a null item', [null], 'contract-verdicts[0] must be an object'],
    ['an array item', [[]], 'contract-verdicts[0] must be an object'],
    ['an extra key', edit(1, (x) => (x.extra = 1)), 'contract-verdicts[1] must have exactly the keys address, basis, evidence, verdict'],
    ['a missing key', edit(0, (x) => delete x.evidence), 'contract-verdicts[0] must have exactly the keys address, basis, evidence, verdict'],
    ['an address repeated in another case', [...valid(), { ...valid()[0], address: LOW.toLowerCase() }], 'contract-verdicts[2].address duplicates contract-verdicts[0]'],
    ['an address outside EIP-55', edit(0, (x) => (x.address = LOW.toLowerCase())), 'contract-verdicts[0].address must be a checksummed address'],
    ['an address that is not a string', edit(0, (x) => (x.address = 1)), 'contract-verdicts[0].address must be a checksummed address'],
    ['an unsorted address', [valid()[1], valid()[0]], 'contract-verdicts[1].address is not sorted by lowercase address'],
    ['a basis outside the enum', edit(0, (x) => (x.basis = 'guess')), 'contract-verdicts[0].basis must be verified-source, bytecode or unproven'],
    ['a verdict outside the enum', edit(0, (x) => (x.verdict = 'move')), 'contract-verdicts[0].verdict must be tree or unredeemable'],
    ['an empty evidence', edit(0, (x) => (x.evidence = '  ')), 'contract-verdicts[0].evidence must be a non-empty string'],
    ['an evidence that is not a string', edit(0, (x) => (x.evidence = 7)), 'contract-verdicts[0].evidence must be a non-empty string'],
    ['an evidence with a 64-digit hex token', edit(0, (x) => (x.evidence = `see ${'a'.repeat(64)}`)), 'contract-verdicts[0].evidence must not contain a 64-digit hex token'],
    ['unredeemable on bytecode', edit(1, (x) => (x.basis = 'bytecode')), 'contract-verdicts[1].verdict unredeemable requires basis verified-source'],
    ['unredeemable on unproven', edit(1, (x) => (x.basis = 'unproven')), 'contract-verdicts[1].verdict unredeemable requires basis verified-source'],
  ])('rejects %s', (_name, raw, message) => {
    expect(thrown(() => parseVerdicts(raw))).toBe(message);
  });

  it('accepts a 63-digit hex run in the evidence', () => {
    expect(thrown(() => parseVerdicts(edit(0, (x) => (x.evidence = 'a'.repeat(63)))))).toBe('no error');
  });
});

describe('assertVerdicts', () => {
  const A = labelAddress('alice');
  const rows = (verdict: Verdict['verdict'], basis: Verdict['basis'] = 'verified-source'): Verdict[] => [{ address: A, basis, evidence: 'ok', verdict }];

  it('ignores eoa and eoa-7702 leaves', () => {
    expect(thrown(() => assertVerdicts([[A, 'eoa'], [labelAddress('bob'), 'eoa-7702']], []))).toBe('no error');
  });

  it('accepts a contract leaf with a tree verdict, whatever the address case', () => {
    expect(thrown(() => assertVerdicts([[A, 'contract']], rows('tree').map((r) => ({ ...r, address: A.toLowerCase() as Verdict['address'] }))))).toBe('no error');
  });

  it('rejects a contract leaf without a row, naming it', () => {
    expect(thrown(() => assertVerdicts([[A, 'contract']], []))).toBe(`contract ${A} has no verdict in contract-verdicts.json`);
  });

  it('rejects a contract leaf whose row is unredeemable', () => {
    expect(thrown(() => assertVerdicts([[A, 'contract']], rows('unredeemable')))).toBe(
      `contract ${A} is unredeemable in contract-verdicts.json but still a leaf: move it to unredeemable.json`,
    );
  });

  it('an orphan verdict does not fail assertVerdicts', () => {
    expect(thrown(() => assertVerdicts([], rows('unredeemable')))).toBe('no error');
  });

  it('defaults to the committed verdicts', () => {
    expect(thrown(() => assertVerdicts([[ROUTER, 'contract']]))).toBe('no error');
  });
});
