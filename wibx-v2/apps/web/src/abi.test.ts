import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { migratorAbi, wbxAbi } from './abi.ts';
import { ser } from './test/rpc.ts';

// The compiled artifacts (the web test target depends on ^build, so packages/contracts/out exists).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
type Entry = { type: string; name?: string; inputs?: readonly { name: string; type: string }[]; outputs?: readonly { type: string }[]; stateMutability?: string };
const artifact = (name: string): Entry[] => JSON.parse(readFileSync(resolve(ROOT, `packages/contracts/out/${name}.sol/${name}.json`), 'utf8')).abi;
const MIGRATOR = artifact('Migrator');
const WBX = artifact('WBX');

const norm = (e: Entry) =>
  JSON.stringify({
    type: e.type,
    name: e.name,
    inputs: (e.inputs ?? []).map((i) => ({ name: i.name, type: i.type })),
    outputs: (e.outputs ?? []).map((o) => o.type),
    stateMutability: e.stateMutability,
  });
const missing = (mine: readonly Entry[], compiled: Entry[]) => {
  const known = new Set(compiled.map(norm));
  return mine.filter((e) => !known.has(norm(e))).map((e) => e.name);
};

test('every migratorAbi entry exists in Migrator.json or WBX.json', () => {
  expect(ser(missing(migratorAbi, [...MIGRATOR, ...WBX]))).toBe('[]');
});

test('migratorAbi errors are exactly the reverts claim() can surface (no AccessControl since Phase 17)', () => {
  expect(ser(migratorAbi.filter((e) => e.type === 'error').map((e) => e.name))).toBe(
    ser(['InvalidProof', 'ZeroAmount', 'ExceedsCap', 'AccountBlocked', 'ERC20ExceededCap', 'ERC20InvalidReceiver']),
  );
});

test('every wbxAbi entry exists in WBX.json', () => {
  expect(ser(missing(wbxAbi, WBX))).toBe('[]');
});

test('a renamed entry is reported as missing', () => {
  expect(ser(missing([wbxAbi[0], { ...wbxAbi[1], name: 'balanceOff' }], WBX))).toBe(ser(['balanceOff']));
});
