import type { Hex } from 'viem';
import { expect, test } from 'vitest';
import { errOf, hash, ser } from './test/rpc.ts';
import { fetchSafeTx, isContractAccount, SAFE_TX_SERVICE } from './safe.ts';

const SAFE = '0x65b9014Edcca2FA118C86395fE616416396d5d87';
const ID = hash(0x5afe);
const BODY = { safe: SAFE, safeTxHash: ID, isExecuted: true, isSuccessful: true, transactionHash: hash(0x77), confirmations: [{}, {}], confirmationsRequired: 2, nonce: '7' };
// A fetch stub that records each call and answers with `res` (a Response factory) or throws it.
const stub = (res: () => Response) => {
  const calls: unknown[][] = [];
  const f = (async (...a: unknown[]) => (calls.push(a), res())) as typeof fetch;
  return { f, calls };
};
const json = (x: unknown, status = 200) => () => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });

test('isContractAccount: empty code and EIP-7702 delegations (0xef0100 + 20 bytes, any case) are EOAs; anything else is a contract', () => {
  const cases: (Hex | undefined)[] = [
    undefined,
    '0x',
    `0xef0100${'ab'.repeat(20)}`,
    `0xEF0100${'aB'.repeat(20)}`,
    `0xef0100${'ab'.repeat(19)}`,
    '0x608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e',
  ];
  expect(ser(cases.map(isContractAccount))).toBe(ser([false, false, false, false, true, true]));
});

test('fetchSafeTx: a valid 200 body maps to the SafeTx shape; the URL is the keyless service URL and no init (no Authorization) is sent', async () => {
  const s = stub(json(BODY));
  const got = await fetchSafeTx(ID, s.f);
  expect(ser([got, s.calls])).toBe(
    ser([{ safe: SAFE, isExecuted: true, isSuccessful: true, transactionHash: hash(0x77), confirmations: 2, required: 2 }, [[`${SAFE_TX_SERVICE}${ID}/`]]]),
  );
});

test('fetchSafeTx: the service URL is exactly api.safe.global/tx-service/eth/api/v2/multisig-transactions/', () => {
  expect(SAFE_TX_SERVICE).toBe('https://api.safe.global/tx-service/eth/api/v2/multisig-transactions/');
});

test('fetchSafeTx: 404 is null (not indexed yet), 500 throws 500, a queued body has a null hash and null isSuccessful', async () => {
  const queued = { ...BODY, isExecuted: false, isSuccessful: null, transactionHash: null, confirmations: [{}] };
  expect(ser([await fetchSafeTx(ID, stub(json({}, 404)).f), await errOf(fetchSafeTx(ID, stub(json({}, 500)).f)), await fetchSafeTx(ID, stub(json(queued)).f)])).toBe(
    ser([null, '500', { safe: SAFE, isExecuted: false, isSuccessful: null, transactionHash: null, confirmations: 1, required: 2 }]),
  );
});

test('fetchSafeTx: a missing or ill-typed field throws invalid Safe service response', async () => {
  const bad = [
    null,
    { ...BODY, safe: undefined },
    { ...BODY, safe: '0x1234' },
    { ...BODY, isExecuted: 'yes' },
    { ...BODY, isSuccessful: 'yes' },
    { ...BODY, transactionHash: '0xnothex' },
    { ...BODY, transactionHash: 7 },
    { ...BODY, confirmations: 2 },
    { ...BODY, confirmationsRequired: -1 },
    { ...BODY, confirmationsRequired: 0 },
    { ...BODY, confirmationsRequired: 1.5 },
    { ...BODY, confirmationsRequired: '2' },
    { ...BODY, safeTxHash: undefined },
    { ...BODY, safeTxHash: hash(0x5aff) },
  ];
  const got = await Promise.all(bad.map((b) => errOf(fetchSafeTx(ID, stub(json(b)).f))));
  expect(ser(got)).toBe(ser(bad.map(() => 'invalid Safe service response')));
});

test('fetchSafeTx: an id that is not 32-byte hex throws before any fetch (no path injection)', async () => {
  const s = stub(json(BODY));
  const got = await Promise.all((['0x1234', `${ID}/../../x`, `${ID.slice(0, -1)}g`, ''] as Hex[]).map((id) => errOf(fetchSafeTx(id, s.f))));
  expect(ser([got, s.calls.length])).toBe(ser([Array(4).fill('invalid safeTxHash'), 0]));
});
