import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXCLUDED, INCIDENT, UNREDEEMABLE, applyExclusions, parseExcluded } from './exclusions.ts';
import { labelAddress } from './fixture.ts';
import { toJson } from './json.ts';

const RECIPIENT = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
const HACKER = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
const ALICE = labelAddress('alice');

type Item = Record<string, unknown>;
const valid = (): Item[] => [
  { address: RECIPIENT, evidence: 'block 1 tx 0xaa: received', reason: 'recipient' },
  { address: HACKER, evidence: 'block 2 tx 0xbb: received', reason: 'incident' },
];
const flat = (x: unknown): string => JSON.stringify(x, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));
const DEAD = '0x000000000000000000000000000000000000dEaD';
const LEGACY = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';
const POOL_MANAGER = '0x000000000004444c5dc75cB358380D2e3dE08A90';
const VESTING = '0xBeD07c0fe8F8Bb43514504560B7Ab1aeFF628A9D';
const PAIR = '0xcF83Ee741DfCF03935427d884F64Edd13203C75D';
const thrown = (raw: unknown, ...rest: [string?, ReadonlyArray<{ address: string }>?, string?]): string => {
  try {
    parseExcluded(raw, ...rest);
    return 'no error';
  } catch (e) {
    return (e as Error).message;
  }
};
const edit = (i: number, change: (x: Item) => void): Item[] => {
  const list = valid();
  change(list[i] as Item);
  return list;
};

describe('excluded.json', () => {
  it('EXCLUDED lists both incident addresses', () => {
    expect(flat(EXCLUDED.map((e) => e.address))).toBe(flat([RECIPIENT, HACKER]));
  });

  it('the committed file is in canonical toJson format', () => {
    const text = readFileSync(new URL('../excluded.json', import.meta.url), 'utf8');
    expect(text === toJson(JSON.parse(text))).toBe(true);
  });
});

describe('INCIDENT', () => {
  const script = readFileSync(new URL('../../contracts/script/Deploy.s.sol', import.meta.url), 'utf8');
  const pinned = [...script.matchAll(/constant (HACKER|SINK) = (0x[0-9a-fA-F]{40});/g)].map((m) => m[2]);

  it('INCIDENT is exactly the addresses of excluded.json', () => {
    expect(flat(INCIDENT)).toBe(flat(EXCLUDED.map((e) => e.address)));
  });

  it('every incident address constant in Deploy.s.sol is in INCIDENT, and HACKER is there', () => {
    const hacker = /constant HACKER = (0x[0-9a-fA-F]{40});/.exec(script)?.[1];
    expect(`${hacker !== undefined && INCIDENT.includes(hacker as never)} ${pinned.every((a) => INCIDENT.includes(a as never))}`).toBe('true true');
  });
});

describe('unredeemable.json', () => {
  it('UNREDEEMABLE lists exactly the burn address, the PoolManager, the legacy token, the vesting contract and the V2 pair', () => {
    expect(flat(UNREDEEMABLE.map((e) => e.address))).toBe(flat([DEAD, POOL_MANAGER, LEGACY, VESTING, PAIR]));
  });

  it('the committed file is in canonical toJson format', () => {
    const text = readFileSync(new URL('../unredeemable.json', import.meta.url), 'utf8');
    expect(text === toJson(JSON.parse(text))).toBe(true);
  });
});

describe('parseExcluded', () => {
  it.each([
    ['an empty list', [], 'unredeemable.json must be a non-empty array'],
    ['a bad item', ['x'], 'unredeemable[0] must be an object'],
    ['a duplicate', [...valid(), valid()[0]], 'unredeemable[2].address duplicates unredeemable[0]'],
  ])('names unredeemable in every message: %s', (_name, raw, message) => {
    expect(thrown(raw, 'unredeemable')).toContain(message);
  });

  it('rejects an item whose address, in any case, is also in the taken list', () => {
    const taken = [{ address: HACKER.toLowerCase() }];
    expect(thrown(valid(), 'unredeemable', taken)).toBe('unredeemable[1].address is also in excluded.json');
  });

  it('names the taken list it collides with, not a hardcoded excluded.json', () => {
    const taken = [{ address: HACKER.toLowerCase() }];
    expect(thrown(valid(), 'unredeemable', taken, 'reserved')).toBe('unredeemable[1].address is also in reserved.json');
  });

  it('rejects an item that is in EXCLUDED', () => {
    expect(thrown(valid(), 'unredeemable', EXCLUDED)).toBe('unredeemable[0].address is also in excluded.json');
  });

  it('returns a valid list unchanged', () => {
    expect(flat(parseExcluded(valid()))).toBe(flat(valid()));
  });

  it.each([
    ['a non-array', {}, 'non-empty array'],
    ['an empty array', [], 'non-empty array'],
    ['a non-object item', ['x'], 'excluded[0] must be an object'],
    ['a null item', [null], 'excluded[0] must be an object'],
    ['a missing key', edit(1, (x) => delete x.evidence), 'excluded[1] must have exactly'],
    ['an extra key', edit(0, (x) => (x.note = 'n')), 'excluded[0] must have exactly'],
    ['a non-checksummed address', edit(0, (x) => (x.address = RECIPIENT.toLowerCase())), 'excluded[0].address must be a checksummed'],
    ['an invalid address', edit(1, (x) => (x.address = '0xnope')), 'excluded[1].address must be a checksummed'],
    ['a non-string address', edit(1, (x) => (x.address = 7)), 'excluded[1].address must be a checksummed'],
    ['a duplicate in different case', [...valid(), { ...valid()[0], address: RECIPIENT.toLowerCase() }], 'excluded[2].address duplicates'],
    ['an empty reason', edit(0, (x) => (x.reason = '')), 'excluded[0].reason must be a non-empty string'],
    ['a whitespace-only reason', edit(1, (x) => (x.reason = '  ')), 'excluded[1].reason must be a non-empty string'],
    ['a non-string reason', edit(1, (x) => (x.reason = 1)), 'excluded[1].reason must be a non-empty string'],
    ['an empty evidence', edit(0, (x) => (x.evidence = '')), 'excluded[0].evidence must be a non-empty string'],
    ['an unsorted list', valid().reverse(), 'excluded[1].address is not sorted'],
  ])('rejects %s', (_name, raw, message) => {
    expect(thrown(raw)).toContain(message);
  });
});

describe('applyExclusions', () => {
  it('drops an excluded address given in lowercase', () => {
    const out = applyExclusions([[HACKER.toLowerCase(), 5n] as const, [ALICE, 1n] as const], EXCLUDED);
    expect(flat(out)).toBe(flat({ kept: [[ALICE, 1n]], removed: [[HACKER.toLowerCase(), 5n]] }));
  });

  it('uses EXCLUDED by default', () => {
    expect(applyExclusions([[RECIPIENT, 1n] as const]).removed.length).toBe(1);
  });

  it('keeps every entry in input order with an empty list', () => {
    const entries = [[HACKER, 2n] as const, [ALICE, 1n] as const];
    expect(flat(applyExclusions(entries, []))).toBe(flat({ kept: entries, removed: [] }));
  });
});
