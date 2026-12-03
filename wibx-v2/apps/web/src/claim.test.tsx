import { act } from 'react';
import { cleanup, waitFor } from '@testing-library/react';
import {
  ContractFunctionRevertedError,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionData,
  erc20Abi,
  MethodNotFoundRpcError,
  MethodNotSupportedRpcError,
  type Address,
} from 'viem';
import { useReadContract } from 'wagmi';
import { switchChain } from 'wagmi/actions';
import { foundry, mainnet } from 'viem/chains';
import { afterEach, expect, test, vi } from 'vitest';

// Atomic (07-06): the mock connector never reports atomic support on 31337, so `h.caps` overrides useCapabilities'
// result; useSendCalls stays real (the mock connector forwards each call as eth_sendTransaction) and records every
// mutate. viem's simulateCalls is a vi.fn (eth_simulateV1 is not in the harness).
// The mock connector always answers wallet_getCallsStatus with 200, so `h.callsStatus` overrides a batch's status.
const h = vi.hoisted(() => ({ caps: null as Record<string, unknown> | null, callsStatus: null as Record<string, unknown> | null, batches: [] as unknown[], sim: vi.fn() }));
vi.mock('wagmi', async (orig) => {
  const m = await orig<typeof import('wagmi')>();
  return {
    ...m,
    useCapabilities: (p: Parameters<typeof m.useCapabilities>[0]) => {
      const r = m.useCapabilities(p);
      return h.caps ? { ...r, ...h.caps } : r;
    },
    useWaitForCallsStatus: (p: Parameters<typeof m.useWaitForCallsStatus>[0]) => {
      const r = m.useWaitForCallsStatus(p);
      return p?.id && h.callsStatus ? { ...r, ...h.callsStatus } : r;
    },
    useSendCalls: () => {
      const r = m.useSendCalls();
      return { ...r, mutate: (v: Parameters<typeof r.mutate>[0], o: Parameters<typeof r.mutate>[1]) => (h.batches.push(v), r.mutate(v, o)) };
    },
  };
});
vi.mock('viem/actions', async (orig) => ({ ...(await orig<typeof import('viem/actions')>()), simulateCalls: h.sim }));
import { migratorAbi } from './abi.ts';
import { BUILD } from './build.ts';
import { useClaim, type Claim } from './claim.ts';
import type { Leaf } from './eligibility.ts';
import { hash, renderWithWagmi, ser, type ChainState } from './test/rpc.ts';

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' as Address;
const mb = MB.toLowerCase();
const WBX = 10n ** 18n;
const CAP = 1000n * WBX;
const LEAF: Leaf = { cap: CAP, proof: [hash(7), hash(8)] };
const OLD = BUILD.oldToken.toLowerCase();
const MIG = BUILD.migrator.toLowerCase();
const approveData = (amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [BUILD.migrator, amount] });
const claimData = (amount: bigint) => encodeFunctionData({ abi: migratorAbi, functionName: 'claim', args: [CAP, amount, LEAF.proof] });

// Every state a test used, with the amount it passed: the last test checks every approve ever sent.
const ledger: { amount: bigint; state: ChainState }[] = [];
const chain = (over: Partial<ChainState> = {}, amount = CAP): ChainState => {
  const state: ChainState = { root: BUILD.root, old: { [mb]: CAP }, blockTimestamp: 1n, calls: [], sent: [], ...over };
  ledger.push({ amount, state });
  return state;
};
const sims = (s: ChainState) => s.calls!.filter((c) => c.functionName === 'approve' || c.functionName === 'claim').map((c) => [c.to, c.data]);
const sent = (s: ChainState) => s.sent!.map((x) => [x.from, x.to, x.data]);

let last: Claim;
let phases: string[] = [];
const onConfirmed = vi.fn();
const onSent = vi.fn();

// Mirrors the panel: the allowance is an on-chain read, refetched by onConfirmed.
function Probe({ amount, enabled = true, syncing, approved }: { amount: bigint | null; enabled?: boolean; syncing?: boolean; approved?: bigint | null }) {
  const a = useReadContract({ address: BUILD.oldToken, abi: erc20Abi, functionName: 'allowance', args: [MB, BUILD.migrator] });
  last = useClaim({
    account: MB,
    leaf: LEAF,
    amount,
    allowance: a.data ?? 0n,
    claimed: 0n,
    syncing,
    approved,
    enabled: enabled && a.isSuccess,
    onConfirmed: () => {
      onConfirmed();
      void a.refetch();
    },
    onSent,
  });
  if (phases.at(-1) !== last.phase) phases.push(last.phase);
  return null;
}
const run = (state: ChainState, amount: bigint | null = CAP, enabled = true) => renderWithWagmi(<Probe amount={amount} enabled={enabled} />, { state, connected: MB });
const view = () => ({ step: last.step, approveDone: last.approveDone, phase: last.phase, error: last.error });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  onConfirmed.mockClear();
  onSent.mockClear();
  phases = [];
  h.caps = null;
  h.callsStatus = null;
  h.batches = [];
  h.sim.mockReset();
});

test('useClaim approve: the simulation is approve(BUILD.migrator, amount) on the old token and send() sends exactly that, once', async () => {
  const s = chain();
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  const before = [view(), sims(s), sent(s), phases.indexOf('simulating') >= 0 && phases.indexOf('simulating') < phases.indexOf('ready')];
  act(() => last.send());
  await waitFor(() => expect(s.sent!.length).toBe(1));
  expect(ser([before, sent(s)])).toBe(
    ser([[{ step: 'approve', approveDone: false, phase: 'ready', error: null }, [[OLD, approveData(CAP)]], [], true], [[mb, OLD, approveData(CAP)]]]),
  );
});

test('useClaim after the approve receipt calls onConfirmed, follows the re-read allowance to claim, simulates and sends claim(cap, amount, proof)', async () => {
  const s = chain();
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  act(() => last.send());
  await waitFor(() => expect(ser([onConfirmed.mock.calls.length, last.step, last.phase])).toBe(ser([1, 'claim', 'ready'])));
  const claimSim = sims(s).at(-1);
  act(() => last.send());
  await waitFor(() => expect(onConfirmed.mock.calls.length).toBe(2));
  expect(ser([claimSim, sent(s)[1], s.claimed?.[mb], s.wbx?.[mb], s.allowance?.[mb]])).toBe(
    ser([[MIG, claimData(CAP)], [mb, MIG, claimData(CAP)], CAP, CAP, 0n]),
  );
});

test('useClaim calls onSent once per sent hash with the step, kind tx, the amount and a timestamp', async () => {
  const s = chain();
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  act(() => last.send());
  await waitFor(() => expect(ser([onSent.mock.calls.length, last.step, last.phase])).toBe(ser([1, 'claim', 'ready'])));
  act(() => last.send());
  await waitFor(() => expect(onConfirmed.mock.calls.length).toBe(2));
  const calls = onSent.mock.calls.map(([e]) => ({ ...e, at: typeof e.at }));
  expect(ser(calls)).toBe(
    ser([
      { step: 'approve', kind: 'tx', id: hash(0x100), amount: CAP.toString(), at: 'number', base: '0' },
      { step: 'claim', kind: 'tx', id: hash(0x101), amount: CAP.toString(), at: 'number', base: '0' },
    ]),
  );
});

test('useClaim with allowance >= amount starts on claim with approveDone and never simulates approve', async () => {
  const s = chain({ allowance: { [mb]: CAP } });
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  expect(ser([view(), sims(s)])).toBe(ser([{ step: 'claim', approveDone: true, phase: 'ready', error: null }, [[MIG, claimData(CAP)]]]));
});

test('useClaim raises allowanceLow when the fresh allowance is below the confirmed approve and the amount; not while syncing or without one', async () => {
  const got = [];
  for (const [approved, syncing] of [[CAP, false], [CAP, true], [null, false], [400n * WBX, false]] as const) {
    const s = chain({ allowance: { [mb]: 400n * WBX } });
    renderWithWagmi(<Probe amount={CAP} approved={approved} syncing={syncing} />, { state: s, connected: MB });
    await waitFor(() => expect(sims(s).length).toBe(1));
    got.push([last.error, last.step]);
    cleanup();
  }
  expect(ser(got)).toBe(ser([[{ key: 'allowanceLow', allowance: 400n * WBX }, 'approve'], [null, 'approve'], [null, 'approve'], [null, 'approve']]));
});

test('useClaim maps a claim simulation reverting ExceedsCap(cap, cap, amount) to alreadyClaimed and AccountBlocked to blocked, and cannot send', async () => {
  const got = [];
  for (const revert of [{ errorName: 'ExceedsCap', args: [CAP, CAP, CAP] }, { errorName: 'AccountBlocked', args: [MB] }]) {
    const s = chain({ allowance: { [mb]: CAP }, revert: { claim: revert } });
    run(s);
    await waitFor(() => expect(last.error).not.toBeNull());
    act(() => last.send());
    got.push([last.error?.key, last.phase, s.sent!.length]);
    cleanup();
  }
  expect(ser(got)).toBe(ser([['alreadyClaimed', 'idle', 0], ['blocked', 'idle', 0]]));
});

test('useClaim maps a wallet rejection to rejected and returns to ready', async () => {
  const s = chain({ rejectSend: true });
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  act(() => last.send());
  await waitFor(() => expect(last.error?.key).toBe('rejected'));
  expect(ser([view(), s.sent!.length])).toBe(ser([{ step: 'approve', approveDone: false, phase: 'ready', error: { key: 'rejected' } }, 0]));
});

test('useClaim maps a receipt with status 0 to txReverted', async () => {
  const s = chain({ receiptStatus: 0 });
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  act(() => last.send());
  await waitFor(() => expect(last.error?.key).toBe('txReverted'));
  expect(ser([last.error, onConfirmed.mock.calls.length, last.hash])).toBe(ser([{ key: 'txReverted' }, 0, hash(0x100)]));
});

test('useClaim send() while signing or pending issues no second transaction', async () => {
  let sign = () => {};
  const s = chain({ holdSend: new Promise<void>((r) => (sign = r)) });
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  act(() => {
    last.send();
    last.send();
  });
  await waitFor(() => expect(last.phase).toBe('signing'));
  act(() => last.send());
  sign();
  await waitFor(() => expect(onConfirmed.mock.calls.length).toBe(1));
  expect(ser([phases.includes('signing'), phases.includes('pending'), s.sent!.length])).toBe(ser([true, true, 1]));
});

test('useClaim with enabled false simulates nothing and send() does nothing', async () => {
  const s = chain();
  run(s, CAP, false);
  await waitFor(() => expect(s.calls!.some((c) => c.functionName === 'allowance')).toBe(true));
  await new Promise((r) => setTimeout(r, 50));
  act(() => last.send());
  expect(ser([view(), sims(s), s.sent!.length])).toBe(ser([{ step: 'approve', approveDone: false, phase: 'idle', error: null }, [], 0]));
});

test('useClaim stays simulating while the caller re-reads the chain (syncing), and send() does nothing then (WR-01)', async () => {
  const s = chain();
  renderWithWagmi(<Probe amount={CAP} syncing />, { state: s, connected: MB });
  await waitFor(() => expect(sims(s).length).toBe(1));
  await waitFor(() => expect(phases.includes('simulating')).toBe(true));
  act(() => last.send());
  expect(ser([last.phase, phases.includes('ready'), s.sent!.length])).toBe(ser(['simulating', false, 0]));
});

test('useClaim with a null amount is idle', async () => {
  const s = chain({}, 0n);
  run(s, null);
  await new Promise((r) => setTimeout(r, 50));
  expect(ser([last.phase, sims(s)])).toBe(ser(['idle', []]));
});

// ---- atomic (07-06) ----

const ATOMIC = { data: { atomic: { status: 'supported' } } };
const OK = { results: [{ status: 'success' }, { status: 'success' }] };
const shape = (calls: { to: string; functionName: string; args: unknown[] }[]) => calls.map((c) => [c.to, c.functionName, c.args]);
const CALLS = [
  [BUILD.oldToken, 'approve', [BUILD.migrator, CAP]],
  [BUILD.migrator, 'claim', [CAP, CAP, LEAF.proof]],
];
const revertedWith = (errorName: string, args: readonly unknown[]) =>
  new ContractFunctionRevertedError({ abi: migratorAbi, functionName: 'claim', data: encodeErrorResult({ abi: migratorAbi, errorName, args } as Parameters<typeof encodeErrorResult>[0]) });

test('useClaim picks atomic only for atomic status supported (not ready: no EIP-7702 upgrade) with allowance below the amount', async () => {
  h.sim.mockResolvedValue(OK);
  const got = [];
  const cases: [Record<string, unknown> | null, Partial<ChainState>][] = [
    [ATOMIC, {}],
    [{ data: { atomic: { status: 'ready' } } }, {}],
    [{ data: { atomic: { status: 'unsupported' } } }, {}],
    [{ data: {} }, {}],
    [{ data: undefined, isError: true, error: new Error('UnsupportedProviderMethodError') }, {}],
    [ATOMIC, { allowance: { [mb]: CAP } }],
  ];
  for (const [caps, over] of cases) {
    h.caps = caps;
    run(chain(over));
    await waitFor(() => expect(last.phase).toBe('ready'));
    got.push(last.mode);
    cleanup();
  }
  expect(ser(got)).toBe(ser(['atomic', 'twoTx', 'twoTx', 'twoTx', 'twoTx', 'twoTx']));
});

test('useClaim atomic: simulateCalls gets MB and [approve, claim]; send() issues one forceAtomic sendCalls with those calls and onSent kind calls', async () => {
  h.caps = ATOMIC;
  h.sim.mockResolvedValue(OK);
  const s = chain();
  run(s);
  await waitFor(() => expect(last.phase).toBe('ready'));
  const simArgs = h.sim.mock.calls.map(([, p]) => [p.account, shape(p.calls)]);
  const before = [last.mode, sims(s), sent(s)];
  act(() => {
    last.send();
    last.send();
  });
  await waitFor(() => expect(onConfirmed.mock.calls.length).toBe(1));
  const batches = (h.batches as { calls: { to: string; functionName: string; args: unknown[] }[]; forceAtomic?: boolean; chainId?: number }[]).map((b) => [shape(b.calls), b.forceAtomic, b.chainId]);
  const entries = onSent.mock.calls.map(([e]) => ({ ...e, id: typeof e.id, at: typeof e.at }));
  expect(ser([before, simArgs.at(-1), batches, entries, sent(s), s.claimed?.[mb], s.allowance?.[mb]])).toBe(
    ser([
      ['atomic', [], []],
      [MB, CALLS],
      [[CALLS, true, 31337]],
      [{ step: 'atomic', kind: 'calls', id: 'string', amount: CAP.toString(), at: 'number', base: '0' }],
      [[mb, OLD, approveData(CAP)], [mb, MIG, claimData(CAP)]],
      CAP,
      0n,
    ]),
  );
});

test('useClaim atomic: an unsupported eth_simulateV1 (method not found / not supported) falls back to the 2-tx flow with its own approve simulation', async () => {
  const got = [];
  for (const err of [new MethodNotFoundRpcError(new Error('eth_simulateV1')), new MethodNotSupportedRpcError(new Error('eth_simulateV1'))]) {
    h.caps = ATOMIC;
    h.sim.mockReset();
    h.sim.mockRejectedValue(err);
    const s = chain();
    run(s);
    await waitFor(() => expect(sims(s).length).toBe(1));
    await waitFor(() => expect(last.phase).toBe('ready'));
    got.push([h.sim.mock.calls.length > 0, last.mode, last.step, sims(s)]);
    cleanup();
  }
  const one = [true, 'twoTx', 'approve', [[OLD, approveData(CAP)]]];
  expect(ser(got)).toBe(ser([one, one]));
});

test('useClaim atomic: a failed call result (ExceedsCap) or a non-RPC simulation error blocks the send with its alert', async () => {
  const got = [];
  for (const sim of [() => Promise.resolve({ results: [{ status: 'success' }, { status: 'failure', error: revertedWith('ExceedsCap', [CAP, CAP, CAP]) }] }), () => Promise.reject(new Error('boom'))]) {
    h.caps = ATOMIC;
    h.sim.mockReset();
    h.sim.mockImplementation(sim);
    const s = chain();
    run(s);
    await waitFor(() => expect(last.error).not.toBeNull());
    act(() => last.send());
    got.push([last.mode, last.error?.key, last.phase, h.batches.length, s.sent!.length]);
    cleanup();
  }
  expect(ser(got)).toBe(ser([['atomic', 'alreadyClaimed', 'idle', 0, 0], ['atomic', 'unknown', 'idle', 0, 0]]));
});

test('useClaim atomic: a wallet rejection maps to rejected; a failed batch (status-0 receipts) maps to txReverted', async () => {
  const got = [];
  for (const [over, status] of [[{ rejectSend: true }, null], [{}, { data: { status: 'failure' }, isLoading: false }]] as const) {
    h.caps = ATOMIC;
    h.callsStatus = status;
    h.sim.mockResolvedValue(OK);
    run(chain(over));
    await waitFor(() => expect(last.phase).toBe('ready'));
    act(() => last.send());
    await waitFor(() => expect(last.error).not.toBeNull());
    got.push([last.error?.key, onConfirmed.mock.calls.length]);
    cleanup();
  }
  expect(ser(got)).toBe(ser([['rejected', 0], ['txReverted', 0]]));
});

test('useClaim send() re-checks the live connection chain: a wallet switched off the build chain sends nothing, on either path (WR-08)', async () => {
  const got = [];
  for (const caps of [null, ATOMIC]) {
    h.caps = caps;
    h.sim.mockResolvedValue(OK);
    const s = chain();
    const { config } = renderWithWagmi(<Probe amount={CAP} />, { state: s, connected: MB, chains: [foundry, { ...mainnet, contracts: {} }] });
    await waitFor(() => expect(last.phase).toBe('ready'));
    await act(() => switchChain(config, { chainId: 1 }));
    await waitFor(() => expect(last.phase).toBe('ready'));
    act(() => last.send());
    got.push([last.mode, s.sent!.length, h.batches.length, onSent.mock.calls.length]);
    cleanup();
  }
  expect(ser(got)).toBe(ser([['twoTx', 0, 0, 0], ['atomic', 0, 0, 0]]));
});

// Runs last: the ledger holds every state the tests above used.
test('guard: every tx ever sent is approve(BUILD.migrator, the amount passed in) on the old token or claim(cap, amount, proof) on the Migrator', () => {
  const txs = ledger.flatMap(({ amount, state }) => state.sent!.map((x) => ({ amount, ...x })));
  const ok = (x: (typeof txs)[number]) =>
    x.from === mb &&
    (x.to === OLD
      ? ser(decodeFunctionData({ abi: erc20Abi, data: x.data })) === ser({ functionName: 'approve', args: [BUILD.migrator, x.amount] })
      : x.to === MIG && ser(decodeFunctionData({ abi: migratorAbi, data: x.data })) === ser({ functionName: 'claim', args: [CAP, x.amount, LEAF.proof] }));
  expect(ser([txs.some((x) => x.to === OLD), txs.some((x) => x.to === MIG), txs.filter((x) => !ok(x))])).toBe(ser([true, true, []]));
});
