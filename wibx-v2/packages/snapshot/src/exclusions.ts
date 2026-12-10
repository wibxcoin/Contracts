import { readFileSync } from 'node:fs';
import { type Address, getAddress, isAddress } from 'viem';

export type Excluded = { address: Address; evidence: string; reason: string };

// isAddress strict still accepts all-lowercase input, so also require the exact checksum form.
export const isChecksummed = (x: unknown): x is Address =>
  typeof x === 'string' && isAddress(x, { strict: true }) && getAddress(x) === x;
const nonEmpty = (x: unknown): boolean => typeof x === 'string' && x.trim() !== '';

// Validates a reviewed address list (excluded.json, unredeemable.json) at the trust boundary.
// An address also in `taken` (named `takenName` in the error) is rejected, so the lists stay disjoint.
// Throws naming the offending index and field.
export function parseExcluded(
  raw: unknown,
  name = 'excluded',
  taken: ReadonlyArray<{ address: string }> = [],
  takenName = 'excluded',
): Excluded[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${name}.json must be a non-empty array`);
  const out = new Set(taken.map((t) => t.address.toLowerCase()));
  const seen = new Map<string, number>();
  let prev = '';
  raw.forEach((item: unknown, i) => {
    const at = `${name}[${i}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error(`${at} must be an object`);
    if (Object.keys(item).sort().join() !== 'address,evidence,reason')
      throw new Error(`${at} must have exactly the keys address, evidence, reason`);
    const { address, evidence, reason } = item as Record<string, unknown>;
    const key = String(address).toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) throw new Error(`${at}.address duplicates ${name}[${first}]`);
    if (out.has(key)) throw new Error(`${at}.address is also in ${takenName}.json`);
    seen.set(key, i);
    if (!isChecksummed(address)) throw new Error(`${at}.address must be a checksummed address`);
    if (!nonEmpty(reason)) throw new Error(`${at}.reason must be a non-empty string`);
    if (!nonEmpty(evidence)) throw new Error(`${at}.evidence must be a non-empty string`);
    if (key < prev) throw new Error(`${at}.address is not sorted by lowercase address`);
    prev = key;
  });
  return raw as Excluded[];
}

// Loaded once: a bad file fails at import time for every consumer. Changes only by reviewed commit.
export const EXCLUDED: readonly Excluded[] = parseExcluded(
  JSON.parse(readFileSync(new URL('../excluded.json', import.meta.url), 'utf8')),
);

// Burn/no-key addresses: never a leaf, their balance goes to the treasury. Disjoint from EXCLUDED.
export const UNREDEEMABLE: readonly Excluded[] = parseExcluded(
  JSON.parse(readFileSync(new URL('../unredeemable.json', import.meta.url), 'utf8')),
  'unredeemable',
  EXCLUDED,
);

// The two incident addresses (sink, hacker), lowercase order. Pinned here and in Deploy.s.sol, never edited
// together with excluded.json: dropping one makes verifyMeta fail naming it.
export const INCIDENT: readonly Address[] = ['0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744', '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478'];

export function applyExclusions<T extends readonly [string, bigint]>(
  entries: ReadonlyArray<T>,
  excluded: ReadonlyArray<{ address: string }> = EXCLUDED,
): { kept: T[]; removed: T[] } {
  const out = new Set(excluded.map((e) => e.address.toLowerCase()));
  const kept: T[] = [];
  const removed: T[] = [];
  for (const e of entries) (out.has(e[0].toLowerCase()) ? removed : kept).push(e);
  return { kept, removed };
}
