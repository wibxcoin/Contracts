import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { Address, Hex } from 'viem';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from './build.ts';
import { claimable, eligibilityOf, parseLeaf, shardUrl, useEligibility, useSnapshotDate, verifyLeaf, type Leaf, type Reads } from './eligibility.ts';
import type { Lang } from './i18n.ts';
import { hash, renderWithWagmi, ser, type ChainState } from './test/rpc.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const snap = (rel: string) => JSON.parse(readFileSync(resolve(ROOT, 'packages/snapshot/out/26438039', rel), 'utf8'));
const SHARD_8C = snap('proofs/8c.json') as Record<string, { cap: string; proof: Hex[] }>;
const SHARD_F3 = snap('proofs/f3.json');
const META_ROOT = snap('meta.json').root as Hex;

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' as Address;
const NON_HOLDER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const RAW = SHARD_8C[MB]!;
const LEAF: Leaf = { cap: BigInt(RAW.cap), proof: RAW.proof };
const CAP = 5125489957554348246791014000n;

// ---- pure part ----

test('shardUrl is <base>proofs/<first byte lowercase>.json for checksummed and lowercase input', () => {
  expect(ser([shardUrl(MB, '/'), shardUrl(MB.toLowerCase() as Address, '/'), shardUrl(MB)])).toBe(ser(['/proofs/8c.json', '/proofs/8c.json', '/proofs/8c.json']));
});

test('parseLeaf accepts the real MB Cold 1 entry', () => {
  expect(ser(parseLeaf(RAW))).toBe(ser({ cap: CAP, proof: RAW.proof }));
});

test('parseLeaf rejects malformed entries', () => {
  const bad = [
    { cap: '01', proof: RAW.proof },
    { cap: '1e3', proof: RAW.proof },
    { cap: '-1', proof: RAW.proof },
    { cap: 5, proof: RAW.proof },
    { cap: RAW.cap },
    { cap: RAW.cap, proof: [`${RAW.proof[0]}0`] },
    { cap: RAW.cap, proof: ['0x12'] },
    { cap: RAW.cap, proof: [5] },
    { cap: RAW.cap, proof: Array.from({ length: 257 }, () => RAW.proof[0]) },
    null,
    'x',
  ];
  expect(ser(bad.map(parseLeaf))).toBe(ser(bad.map(() => null)));
});

test('verifyLeaf accepts the real MB Cold 1 leaf against the meta.json root', () => {
  expect(verifyLeaf(META_ROOT, MB, LEAF)).toBe(true);
});

test('verifyLeaf rejects cap + 1, an altered proof node, a different root and a malformed root', () => {
  const p0 = RAW.proof[0]!;
  const altered = [`${p0.slice(0, -1)}${p0.endsWith('0') ? '1' : '0'}` as Hex, ...RAW.proof.slice(1)];
  const got = [
    verifyLeaf(META_ROOT, MB, { cap: CAP + 1n, proof: RAW.proof }),
    verifyLeaf(META_ROOT, MB, { cap: CAP, proof: altered }),
    verifyLeaf(hash(1), MB, LEAF),
    verifyLeaf('0xzz' as Hex, MB, LEAF),
  ];
  expect(ser(got)).toBe(ser([false, false, false, false]));
});

test('claimable is min(cap - claimed, oldBalance), clamped at 0', () => {
  const rows: [bigint, bigint, bigint][] = [[100n, 0n, 100n], [100n, 0n, 150n], [100n, 0n, 40n], [100n, 100n, 50n], [100n, 30n, 100n], [100n, 0n, 0n], [100n, 120n, 50n]];
  expect(ser(rows.map(([c, cl, o]) => claimable(c, cl, o)))).toBe(ser([100n, 100n, 40n, 0n, 70n, 0n, 0n]));
});

// ---- precedence ----

const reads = (over: Partial<Reads> = {}): Reads => ({
  root: BUILD.root, old: BUILD.oldToken, token: BUILD.wbx, claimed: 0n, oldBalance: 100n, allowance: 0n, blocked: false, newBalance: 0n, ...over,
});

test('eligibilityOf applies the precedence notEligible, blocked, rootMismatch, alreadyClaimed, noOldBalance, ok', () => {
  const real = { account: MB, leaf: LEAF };
  const r = (x: Partial<Parameters<typeof reads>[0]>) => reads({ oldBalance: CAP, ...x });
  const got = [
    eligibilityOf({ account: MB, leaf: null }).kind,
    eligibilityOf({ ...real, reads: r({ blocked: true, claimed: CAP }) }).kind,
    eligibilityOf({ ...real, reads: r({ root: hash(1) }) }).kind,
    eligibilityOf({ ...real, reads: r({ old: BUILD.wbx }) }).kind,
    eligibilityOf({ ...real, reads: r({ token: BUILD.oldToken }) }).kind,
    eligibilityOf({ account: MB, leaf: { cap: CAP + 1n, proof: RAW.proof }, reads: r({}) }).kind,
    eligibilityOf({ ...real, reads: r({ claimed: CAP }) }).kind,
    eligibilityOf({ ...real, reads: r({ oldBalance: 0n }) }).kind,
    eligibilityOf({ ...real, reads: r({}) }).kind,
  ];
  expect(ser(got)).toBe(ser(['notEligible', 'blocked', 'rootMismatch', 'rootMismatch', 'rootMismatch', 'rootMismatch', 'alreadyClaimed', 'noOldBalance', 'ok']));
});

test('eligibilityOf ok with a shortfall gives claimable = oldBalance; without one claimable = remaining', () => {
  const short = eligibilityOf({ account: MB, leaf: LEAF, reads: reads({ claimed: 1n, oldBalance: 40n }) });
  const full = eligibilityOf({ account: MB, leaf: LEAF, reads: reads({ claimed: 1n, oldBalance: CAP }) });
  const pick = (e: ReturnType<typeof eligibilityOf>) => [e.kind, e.remaining, e.claimable, e.shortfall];
  expect(ser([pick(short), pick(full)])).toBe(ser([['ok', CAP - 1n, 40n, true], ['ok', CAP - 1n, CAP - 1n, false]]));
});

test('eligibilityOf carries every read value through, and only ok has a claimable or shortfall', () => {
  const e = eligibilityOf({ account: MB, leaf: LEAF, reads: reads({ claimed: 5n, oldBalance: 7n, allowance: 3n, newBalance: 5n, blocked: true }) });
  expect(ser(e)).toBe(ser({ kind: 'blocked', remaining: CAP - 5n, claimable: 0n, shortfall: false, cap: CAP, claimed: 5n, oldBalance: 7n, allowance: 3n, newBalance: 5n }));
  expect(ser(eligibilityOf({ account: MB, leaf: null }))).toBe(ser({ kind: 'notEligible', remaining: 0n, claimable: 0n, shortfall: false }));
});

// ---- hooks ----

type E = ReturnType<typeof useEligibility>;
const label = (e: E) => (e.state === 'loading' ? `loading/${e.step}` : e.state === 'error' ? `error/${e.key}` : e.state === 'done' ? `done/${e.result.kind}` : 'idle');

function probe(account: Address | null, state: ChainState, files: Record<string, unknown>) {
  const out = { log: [] as string[], last: undefined as E | undefined };
  function Probe() {
    const e = useEligibility(account);
    const s = label(e);
    if (out.log.at(-1) !== s) out.log.push(s);
    out.last = e;
    return <p data-testid="s">{s}</p>;
  }
  renderWithWagmi(<Probe />, { state, files });
  return out;
}

const shown = () => screen.queryByTestId('s')?.textContent;
const MB_STATE = (): ChainState => ({ root: BUILD.root, old: { [MB.toLowerCase()]: CAP }, calls: [] });

test('useEligibility is idle with no account', () => {
  probe(null, MB_STATE(), {});
  expect(shown()).toBe('idle');
});

test('useEligibility(MB) goes loading/shard, loading/reads, then done ok with the real shard', async () => {
  const out = probe(MB, MB_STATE(), { '/proofs/8c.json': SHARD_8C });
  await waitFor(() => expect(shown()).toBe('done/ok'));
  const e = out.last as Extract<E, { state: 'done' }>;
  const r = e.result;
  expect(ser([out.log, r.cap, r.claimed, r.oldBalance, r.claimable, r.shortfall, e.leaf?.cap])).toBe(
    ser([['loading/shard', 'loading/reads', 'done/ok'], CAP, 0n, CAP, CAP, false, CAP]),
  );
});

test('useEligibility for an address absent from its shard is notEligible with zero eth_call', async () => {
  const state = MB_STATE();
  probe(NON_HOLDER, state, { '/proofs/f3.json': SHARD_F3 });
  await waitFor(() => expect(shown()).toBe('done/notEligible'));
  await new Promise((r) => setTimeout(r, 30));
  expect(state.calls?.length).toBe(0);
});

test('useEligibility maps a 404 shard to shardFailed and retry() refetches it', async () => {
  const files: Record<string, unknown> = {};
  const out = probe(MB, MB_STATE(), files);
  await waitFor(() => expect(shown()).toBe('error/shardFailed'));
  files['/proofs/8c.json'] = SHARD_8C;
  await act(async () => (out.last as Extract<E, { state: 'error' }>).retry());
  await waitFor(() => expect(shown()).toBe('done/ok'));
});

test('useEligibility maps a non-JSON or non-object shard to shardFailed', async () => {
  probe(MB, MB_STATE(), { '/proofs/8c.json': 'not json' });
  await waitFor(() => expect(shown()).toBe('error/shardFailed'));
  cleanup();
  probe(MB, MB_STATE(), { '/proofs/8c.json': [1] });
  await waitFor(() => expect(shown()).toBe('error/shardFailed'));
});

test('useEligibility maps a failing eth_call to rpcFailed and retry() reads again', async () => {
  const state = { ...MB_STATE(), fail: true };
  const out = probe(MB, state, { '/proofs/8c.json': SHARD_8C });
  await waitFor(() => expect(shown()).toBe('error/rpcFailed'));
  state.fail = false;
  await act(async () => (out.last as Extract<E, { state: 'error' }>).retry());
  await waitFor(() => expect(shown()).toBe('done/ok'));
});

test('useEligibility maps a malformed leaf to rootMismatch without reading the chain', async () => {
  const state = MB_STATE();
  probe(MB, state, { '/proofs/8c.json': { [MB]: { cap: '01', proof: [] } } });
  await waitFor(() => expect(shown()).toBe('done/rootMismatch'));
  expect(state.calls?.length).toBe(0);
});

test('useEligibility done.refetch re-reads the chain', async () => {
  const state = MB_STATE();
  const out = probe(MB, state, { '/proofs/8c.json': SHARD_8C });
  await waitFor(() => expect(shown()).toBe('done/ok'));
  state.claimed = { [MB.toLowerCase()]: CAP };
  await act(async () => (out.last as Extract<E, { state: 'done' }>).refetch());
  await waitFor(() => expect(shown()).toBe('done/alreadyClaimed'));
});

function DateProbe({ lang }: { lang: Lang }) {
  return <p data-testid="s">{useSnapshotDate(lang) ?? 'none'}</p>;
}

test('useSnapshotDate formats the snapshot block timestamp in UTC per language', async () => {
  renderWithWagmi(<DateProbe lang="pt-BR" />, { state: { root: BUILD.root, blockTimestamp: 1762041600n } });
  await waitFor(() => expect(shown()).toBe('2 de novembro de 2025'));
  cleanup();
  renderWithWagmi(<DateProbe lang="en" />, { state: { root: BUILD.root, blockTimestamp: 1762041600n } });
  await waitFor(() => expect(shown()).toBe('November 2, 2025'));
});

test('useSnapshotDate is undefined while pending and when the block read fails', async () => {
  renderWithWagmi(<DateProbe lang="pt-BR" />, { state: { root: BUILD.root } });
  const pending = shown();
  await new Promise((r) => setTimeout(r, 30));
  expect(ser([pending, shown()])).toBe(ser(['none', 'none']));
});
