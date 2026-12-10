import { readFileSync } from 'node:fs';
import type { Address } from 'viem';
import type { Kind } from './classify.ts';
import { isChecksummed } from './exclusions.ts';

export type Verdict = {
  address: Address;
  basis: 'verified-source' | 'bytecode' | 'unproven';
  evidence: string;
  verdict: 'tree' | 'unredeemable';
};

const BASIS = ['verified-source', 'bytecode', 'unproven'];
const VERDICT = ['tree', 'unredeemable'];

// Validates the reviewed per-contract verdicts at the trust boundary, in parseExcluded's style.
// `unredeemable` needs verified source: bytecode alone never takes a claim away.
export function parseVerdicts(raw: unknown): Verdict[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('contract-verdicts.json must be a non-empty array');
  const seen = new Map<string, number>();
  let prev = '';
  raw.forEach((item: unknown, i) => {
    const at = `contract-verdicts[${i}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error(`${at} must be an object`);
    if (Object.keys(item).sort().join() !== 'address,basis,evidence,verdict')
      throw new Error(`${at} must have exactly the keys address, basis, evidence, verdict`);
    const { address, basis, evidence, verdict } = item as Record<string, unknown>;
    const key = String(address).toLowerCase();
    const first = seen.get(key);
    if (first !== undefined) throw new Error(`${at}.address duplicates contract-verdicts[${first}]`);
    seen.set(key, i);
    if (!isChecksummed(address)) throw new Error(`${at}.address must be a checksummed address`);
    if (!BASIS.includes(basis as string)) throw new Error(`${at}.basis must be verified-source, bytecode or unproven`);
    if (!VERDICT.includes(verdict as string)) throw new Error(`${at}.verdict must be tree or unredeemable`);
    if (typeof evidence !== 'string' || evidence.trim() === '') throw new Error(`${at}.evidence must be a non-empty string`);
    if (/[0-9a-fA-F]{64}/.test(evidence)) throw new Error(`${at}.evidence must not contain a 64-digit hex token`);
    if (verdict === 'unredeemable' && basis !== 'verified-source') throw new Error(`${at}.verdict unredeemable requires basis verified-source`);
    if (key < prev) throw new Error(`${at}.address is not sorted by lowercase address`);
    prev = key;
  });
  return raw as Verdict[];
}

// Loaded once: a bad file fails at import time for every consumer. Changes only by reviewed commit.
export const VERDICTS: readonly Verdict[] = parseVerdicts(
  JSON.parse(readFileSync(new URL('../contract-verdicts.json', import.meta.url), 'utf8')),
);

// Every contract leaf must have a `tree` verdict. A verdict for an address that is not a leaf is ignored.
export function assertVerdicts(leaves: ReadonlyArray<readonly [string, Kind]>, verdicts: readonly Verdict[] = VERDICTS): void {
  const of = new Map(verdicts.map((v) => [v.address.toLowerCase(), v.verdict]));
  for (const [address, kind] of leaves) {
    if (kind !== 'contract') continue;
    const verdict = of.get(address.toLowerCase());
    if (verdict === undefined) throw new Error(`contract ${address} has no verdict in contract-verdicts.json`);
    if (verdict === 'unredeemable')
      throw new Error(`contract ${address} is unredeemable in contract-verdicts.json but still a leaf: move it to unredeemable.json`);
  }
}
