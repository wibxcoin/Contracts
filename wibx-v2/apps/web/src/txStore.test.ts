import { afterEach, expect, test, vi } from 'vitest';
import { hash, ser } from './test/rpc.ts';
import { loadTx, removeTx, replaceTx, saveTx, TX_TTL, txKey, upsertTx, type TxEntry } from './txStore.ts';

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const KEY = 'wibx.tx.v1:31337:0x8ce13c17b9c9cae9193538dc2a64ca7be07e2c00';
const A: TxEntry = { step: 'approve', kind: 'tx', id: hash(1), amount: '1000', at: Date.now() };
const B: TxEntry = { step: 'claim', kind: 'tx', id: hash(2), amount: '1000', at: Date.now() };
const C: TxEntry = { step: 'atomic', kind: 'calls', id: 'c'.repeat(4096), amount: '0', at: Date.now() };
const put = (x: unknown) => localStorage.setItem(KEY, typeof x === 'string' ? x : JSON.stringify(x));

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test('txKey is wibx.tx.v1:<chainId>:<lowercase address>', () => {
  expect(txKey(31337, MB)).toBe(KEY);
});

test('loadTx yields [] for an absent key, corrupt JSON, a non-array and a throwing getter', () => {
  const got = [loadTx(31337, MB)];
  put('{');
  got.push(loadTx(31337, MB));
  put({ step: 'approve' });
  got.push(loadTx(31337, MB));
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied');
  });
  got.push(loadTx(31337, MB));
  expect(ser(got)).toBe(ser([[], [], [], []]));
});

test('loadTx keeps only valid entries from a mixed array', () => {
  const bad = [
    { ...A, id: `0x${'1'.repeat(63)}` },
    { ...C, id: '' },
    { ...C, id: 'c'.repeat(4097) },
    { ...A, amount: '1.5' },
    { ...A, amount: '-1' },
    { ...A, step: 'burn' },
    { ...A, kind: 'sms' },
    { step: 'approve', kind: 'tx', id: hash(3), amount: '1' },
    { ...A, at: Number.NaN },
    { ...A, replacedFrom: '0x1234' },
    { ...A, base: '1.5' },
    { ...A, base: 600 },
    null,
    'x',
  ];
  put([bad[0], A, ...bad.slice(1, 5), B, ...bad.slice(5), C, { ...B, id: hash(4), base: '600', replacedFrom: hash(2) }]);
  expect(ser(loadTx(31337, MB))).toBe(ser([A, B, C, { ...B, id: hash(4), base: '600', replacedFrom: hash(2) }]));
});

test('loadTx strips extra fields; the re-saved JSON has only the allowed keys', () => {
  put([{ ...A, proof: [hash(9)], balance: '5' }, { ...B, replacedFrom: hash(1), cap: '1' }]);
  saveTx(31337, MB, loadTx(31337, MB));
  expect(localStorage.getItem(KEY)).toBe(JSON.stringify([A, { ...B, replacedFrom: hash(1) }]));
});

test('upsertTx appends a new id and replaces the same id in place; replaceTx keeps the position', () => {
  const steps = [upsertTx(31337, MB, A), upsertTx(31337, MB, B), upsertTx(31337, MB, { ...A, amount: '7' })];
  steps.push(replaceTx(31337, MB, hash(1), hash(5)));
  expect(ser([...steps, loadTx(31337, MB)])).toBe(
    ser([[A], [A, B], [{ ...A, amount: '7' }, B], [{ ...A, amount: '7', id: hash(5), replacedFrom: hash(1) }, B], [{ ...A, amount: '7', id: hash(5), replacedFrom: hash(1) }, B]]),
  );
});

test('removeTx deletes an entry, and removing the last one deletes the key', () => {
  upsertTx(31337, MB, A);
  upsertTx(31337, MB, B);
  const one = removeTx(31337, MB, hash(1));
  const none = removeTx(31337, MB, hash(2));
  expect(ser([one, none, localStorage.getItem(KEY)])).toBe(ser([[B], [], null]));
});

test('chain 1 and 31337 are independent; address case does not matter', () => {
  upsertTx(1, MB, A);
  upsertTx(31337, MB.toLowerCase(), B);
  expect(ser([loadTx(1, MB.toLowerCase()), loadTx(31337, MB), localStorage.length])).toBe(ser([[A], [B], 2]));
});

test('loadTx drops an entry older than 24 h, except a Safe queue entry, and the next write removes it from storage (IN-02)', () => {
  const old = Date.now() - TX_TTL - 1;
  const S: TxEntry = { ...A, id: hash(6), kind: 'safe', at: old };
  put([{ ...A, at: old }, B, S]);
  const loaded = loadTx(31337, MB);
  upsertTx(31337, MB, C);
  expect(ser([loaded, JSON.parse(localStorage.getItem(KEY)!)])).toBe(ser([[B, S], [B, S, C]]));
});

test('saveTx swallows a throwing setter', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('QuotaExceededError');
  });
  expect(ser([upsertTx(31337, MB, A), localStorage.getItem(KEY)])).toBe(ser([[A], null]));
});
