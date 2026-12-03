import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, useState } from 'react';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Address, Hex } from 'viem';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { approvalLog, hash, migratedLog, renderWithWagmi, ser, type ChainState, type RpcLog } from '../test/rpc.ts';
import { SAFE_TX_SERVICE } from '../safe.ts';
import { loadTx, saveTx, type TxEntry } from '../txStore.ts';
import { TxTracker } from './TxTracker.tsx';

// The receipt hook is driven by the test (h.set, and the captured onReplaced), like viem: a replacement calls onReplaced,
// then the old hash's wait resolves with the replacement's receipt. watchAsset records its args and answers h.watchResult.
type R = { isSuccess?: boolean; isError?: boolean; data?: { transactionHash: Hex; logs: RpcLog[] }; error?: unknown };
type P = { hash?: Hex; timeout?: number; scopeKey?: string; onReplaced?: (r: { reason: string; transaction: { hash: Hex } }) => void };
const h = vi.hoisted(() => {
  let v = 0;
  const subs = new Set<() => void>();
  return {
    chainId: 31337 as 1 | 31337,
    receipts: {} as Record<string, unknown>,
    calls: {} as Record<string, unknown>,
    params: [] as unknown[],
    watch: [] as unknown[],
    watchResult: true as boolean | Error,
    set(k: string, r: unknown, map: 'receipts' | 'calls' = 'receipts') {
      this[map][k] = r;
      v++;
      subs.forEach((f) => f());
    },
    sub: (f: () => void) => (subs.add(f), () => void subs.delete(f)),
    snap: () => v,
  };
});
vi.mock('wagmi', async (orig) => {
  const m = await orig<typeof import('wagmi')>();
  const { useSyncExternalStore } = await import('react');
  return {
    ...m,
    useWaitForTransactionReceipt: (p: { hash: string }) => {
      useSyncExternalStore(h.sub, h.snap);
      h.params.push(p);
      return h.receipts[p.hash] ?? {};
    },
    useWaitForCallsStatus: (p: { id: string }) => {
      useSyncExternalStore(h.sub, h.snap);
      h.params.push(p);
      return h.calls[p.id] ?? {};
    },
    useWatchAsset: () => ({
      mutate: (p: unknown, o: { onSuccess(ok: boolean): void; onError(e: Error): void }) => {
        h.watch.push(p);
        if (h.watchResult instanceof Error) o.onError(h.watchResult);
        else o.onSuccess(h.watchResult);
      },
    }),
  };
});
vi.mock('../build.ts', async (orig) => {
  const m = await orig<typeof import('../build.ts')>();
  return {
    ...m,
    BUILD: {
      ...m.BUILD,
      get chainId() {
        return h.chainId;
      },
    },
  };
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const SHARD_8C = JSON.parse(readFileSync(resolve(ROOT, 'packages/snapshot/out/26438039/proofs/8c.json'), 'utf8'));
const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' as Address;
const mb = MB.toLowerCase();
const WBX = 10n ** 18n;
const A: TxEntry = { step: 'approve', kind: 'tx', id: hash(1), amount: (1000n * WBX).toString(), at: Date.now() };
const B: TxEntry = { step: 'claim', kind: 'tx', id: hash(2), amount: (1234n * WBX).toString(), at: Date.now() };
const onBack = vi.fn();
const onNext = vi.fn();
const onOther = vi.fn();
let changes: TxEntry[][] = [];
let client: QueryClient;

function Host({ initial, resumed = false, connected = true }: { initial: TxEntry[]; resumed?: boolean; connected?: boolean }) {
  const [entries, setEntries] = useState(initial);
  return (
    <TxTracker
      account={MB}
      entries={entries}
      resumed={resumed}
      connected={connected}
      onChange={(e) => {
        changes.push(e);
        setEntries(e);
      }}
      onNext={onNext}
      onBack={onBack}
      onOther={onOther}
    />
  );
}
const run = (initial: TxEntry[], opts: { resumed?: boolean; connected?: boolean; state?: Partial<ChainState>; files?: Record<string, unknown> } = {}) => {
  saveTx(BUILD.chainId, MB, initial);
  const r = renderWithWagmi(<Host initial={initial} resumed={opts.resumed} connected={opts.connected} />, {
    state: { root: BUILD.root, old: { [mb]: 5000n * WBX }, ...opts.state },
    files: { '/proofs/8c.json': SHARD_8C, ...opts.files },
  });
  client = r.client;
  return r;
};
// WR-07: a positive marker before any negative assertion. Waits until the first query matching `key` succeeded, then
// flushes React so the rows have rendered its result.
const settled = async (key: QueryKey) => {
  await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: key }).some((q) => q.state.status === 'success')).toBe(true));
  await act(async () => {});
};
const rows = () => [...document.querySelectorAll('ul[aria-live="polite"] > li')];
const title = () => screen.queryByRole('heading', { level: 1 })?.textContent;
const lead = () => document.querySelector('.lead')?.textContent;
const current = () => document.querySelector('.mode [aria-current="step"]')?.textContent;
const badges = () => [...document.querySelectorAll('.tracking li .badge')].map((b) => [b.className, b.textContent]);
// A status-1 receipt; with an entry it carries that step's effect log (approve: Approval, claim: Migrated).
const effect = (e: TxEntry) => (e.step === 'approve' ? [approvalLog(MB, BigInt(e.amount))] : [migratedLog(MB, BigInt(e.amount), BigInt(e.amount))]);
const ok = (id: Hex, e?: TxEntry, logs: RpcLog[] = e ? effect(e) : []): R => ({ isSuccess: true, data: { transactionHash: id, logs } });
const params = (id: Hex) => (h.params as P[]).findLast((p) => p.hash === id);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  h.chainId = 31337;
  h.receipts = {};
  h.calls = {};
  h.params = [];
  h.watch = [];
  h.watchResult = true;
  changes = [];
  [onBack, onNext, onOther].forEach((x) => x.mockClear());
});

test('TxTracker with one pending tx on 31337: Aprovação, Pendente na rede, Hash in mono, no explorer link, timeout 0', () => {
  run([A]);
  expect(
    ser([
      screen.queryByRole('heading', { level: 1 })?.textContent,
      rows().length,
      rows()[0]?.querySelector('span')?.textContent,
      badges(),
      document.querySelector('.tracking li .mono')?.textContent,
      screen.queryByRole('link', { name: 'Ver no Etherscan' }),
      params(A.id as Hex)?.timeout,
      document.querySelector('.note'),
    ]),
  ).toBe(ser(['Aprovação enviada', 1, 'Aprovação', [['badge badge-pending', '↻ Pendente na rede']], `Hash: ${A.id}`, null, 0, null]));
});

test('TxTracker row: a status-1 receipt shows Confirmada and removes the entry from storage', async () => {
  run([A]);
  act(() => h.set(A.id, ok(A.id as Hex, A)));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([badges(), rows().length])).toBe(ser([[['badge badge-confirmed', '✓ Confirmada']], 1]));
});

test('TxTracker row: a reverted receipt shows Falhou and the txReverted alert, whose action calls onBack', async () => {
  run([A]);
  act(() => h.set(A.id, { isError: true, error: new Error('reverted') }));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  const alert = screen.queryByRole('alert');
  const back = [...(alert?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Reler os saldos e tentar de novo');
  if (back) fireEvent.click(back);
  expect(ser([badges(), alert?.querySelector('.alert-title')?.textContent, onBack.mock.calls.length])).toBe(
    ser([[['badge badge-failed', '✕ Falhou']], 'A transação falhou na rede', 1]),
  );
});

test('TxTracker on chain 1 links Ver no Etherscan to etherscan.io/tx/<hash> in a new tab, with no bare hash', () => {
  h.chainId = 1;
  run([A]);
  const a = screen.queryByRole('link', { name: 'Ver no Etherscan' });
  expect(ser([a?.getAttribute('href'), a?.getAttribute('target'), a?.getAttribute('rel'), screen.queryByText(`Hash: ${A.id}`)])).toBe(
    ser([`https://etherscan.io/tx/${A.id}`, '_blank', 'noopener noreferrer', null]),
  );
});

test('TxTracker row: repriced (same tx, new fees) updates the same row to Substituída, tracks the new hash and stores it with replacedFrom', () => {
  run([A, B]);
  act(() => params(A.id as Hex)?.onReplaced?.({ reason: 'repriced', transaction: { hash: hash(9) } }));
  const row = { ...A, id: hash(9), replacedFrom: A.id };
  expect(
    ser([rows().length, badges(), screen.queryByText(`A carteira substituiu esta transação. Acompanhando a nova: ${hash(9)}`) !== null, params(hash(9))?.timeout, loadTx(BUILD.chainId, MB), changes.at(-1)]),
  ).toBe(ser([2, [['badge badge-replaced', '! Substituída'], ['badge badge-pending', '↻ Pendente na rede']], true, 0, [row, B], [row, B]]));
});

// CR-03: viem's `replaced` is a different tx that took the nonce; ours will never execute, even if that one succeeds.
test('TxTracker row: replaced (another tx took the nonce) is not followed; its successful receipt marks the row Falhou, never Confirmada', async () => {
  run([B]);
  act(() => {
    params(B.id as Hex)?.onReplaced?.({ reason: 'replaced', transaction: { hash: hash(9) } });
    h.set(B.id, ok(hash(9), B));
  });
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([rows().length, badges(), changes, params(hash(9)), screen.queryByText('Migração concluída')])).toBe(ser([1, FAILED, [], undefined, null]));
});

test('TxTracker row: a cancelled replacement marks the row Falhou and clears it from storage', async () => {
  run([A]);
  act(() => {
    params(A.id as Hex)?.onReplaced?.({ reason: 'cancelled', transaction: { hash: hash(9) } });
    h.set(A.id, ok(hash(9)));
  });
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([rows().length, badges(), changes])).toBe(ser([1, [['badge badge-failed', '✕ Falhou']], []]));
});

test('TxTracker clears a pending approve from storage once the on-chain allowance covers it, and keeps a claim not yet claimed', async () => {
  run([A, B], { state: { allowance: { [mb]: 1000n * WBX } } });
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe(ser([B])));
});

test('TxTracker shows the resumed note', () => {
  run([A], { resumed: true });
  expect(screen.queryByText('Retomamos o acompanhamento de uma transação enviada antes de recarregar a página.')).not.toBeNull();
});

test('TxTracker after a confirmed approve alone says half is done, whose primary goes on to confirmation 2', async () => {
  run([A]);
  const before = [title(), current()];
  act(() => h.set(A.id, ok(A.id as Hex, A)));
  await waitFor(() => expect(title()).toBe('Metade feita. Falta migrar.'));
  fireEvent.click(screen.getByRole('button', { name: 'Continuar para a confirmação 2' }));
  expect(ser([before, current(), document.querySelector('.eyebrow')?.textContent, screen.queryByText('Quer parar aqui?') !== null, (document.querySelector('.tracking') as HTMLDetailsElement).open, onNext.mock.calls.length, onBack.mock.calls.length])).toBe(
    ser([['Aprovação enviada', 'Aprovar'], 'Migrar', 'Confirmação 1 de 2 concluída', true, false, 1, 0]),
  );
});

test('TxTracker offers no confirmation 2 once the claim is also sent or confirmed, nor without a connected wallet', async () => {
  const next = () => screen.queryByRole('button', { name: 'Continuar para a confirmação 2' });
  run([A, B]);
  act(() => h.set(A.id, ok(A.id as Hex, A)));
  await waitFor(() => expect(badges()[0]?.[1]).toBe('✓ Confirmada'));
  const sent = [title(), next()];
  act(() => h.set(B.id, ok(B.id as Hex, B)));
  await waitFor(() => expect(title()).toBe('Migração concluída'));
  const withClaim = next();
  cleanup();
  localStorage.clear();
  run([A], { connected: false });
  act(() => h.set(A.id, ok(A.id as Hex, A)));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([sent, withClaim, title(), next(), document.querySelector('.mode')])).toBe(ser([['Migração enviada', null], null, 'Acompanhamento', null, null]));
});

test('TxTracker: the title follows the latest transaction; the rows never remount', async () => {
  run([A, B]);
  const list = document.querySelector('.tracking');
  const got = [[title(), lead()]];
  act(() => params(B.id as Hex)?.onReplaced?.({ reason: 'repriced', transaction: { hash: hash(9) } }));
  got.push([title(), lead()]);
  act(() => h.set(hash(9), { isError: true, error: new Error('reverted') }));
  await waitFor(() => expect(title()).toBe('Acompanhamento'));
  got.push([lead(), screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent]);
  expect(ser([got, document.querySelector('.tracking') === list])).toBe(
    ser([
      [
        ['Migração enviada', 'Agora é com a rede Ethereum. Esta página acompanha sozinha e avisa quando o WBX novo chegar.'],
        ['A carteira substituiu esta transação', 'Estamos acompanhando a nova. Você não precisa fazer nada.'],
        [undefined, 'A transação falhou na rede'],
      ],
      true,
    ]),
  );
});

test('TxTracker success: a confirmed claim shows Migração concluída; Adicionar WBX à carteira watches exactly BUILD.wbx and reports the result', async () => {
  run([A, B]);
  act(() => {
    h.set(A.id, ok(A.id as Hex, A));
    h.set(B.id, ok(B.id as Hex, B));
  });
  await waitFor(() => expect(screen.queryByText('Migração concluída')).not.toBeNull());
  const body = lead();
  const msgs = [];
  for (const result of [true, false, new Error('nope')]) {
    h.watchResult = result;
    fireEvent.click(screen.queryByRole('button', { name: 'Adicionar WBX à carteira' })!);
    msgs.push(document.querySelector('[data-watch]')?.textContent);
  }
  const failed = `A carteira não adicionou o token. Adicione manualmente com o endereço ${BUILD.wbx}.`;
  const asset = { type: 'ERC20', options: { address: BUILD.wbx, symbol: 'WBX', decimals: 18 } };
  expect(ser([body, msgs, h.watch, BUILD.wbx])).toBe(
    ser([
      `1.234 WBX antigo foram queimados, ou seja, destruídos para sempre: ninguém pode mais usá-los. No lugar deles, 1.234 WBX novo foram enviados para a sua carteira ${MB}.`,
      ['WBX adicionado à carteira.', failed, failed],
      [asset, asset, asset],
      '0x54B4c9DbEBE49AF407246d62f0b4f2A3F85CaDA9',
    ]),
  );
});

test('TxTracker success takes the screen: Pronto, level-1 Migração concluída, the records collapsed, the empty data-watch live region in the DOM', async () => {
  run([A, B]);
  act(() => {
    h.set(A.id, ok(A.id as Hex, A));
    h.set(B.id, ok(B.id as Hex, B));
  });
  await waitFor(() => expect(title()).toBe('Migração concluída'));
  const watch = document.querySelector('[data-watch]');
  expect(ser([current(), (document.querySelector('.tracking') as HTMLDetailsElement).open, rows().length, document.querySelectorAll('h3').length, watch?.getAttribute('aria-live'), watch?.matches(':empty')])).toBe(
    ser(['Pronto', false, 2, 0, 'polite', true]),
  );
});

test('TxTracker success shows the new token address in full with copy, the fake-token warning and the leftover approval read on-chain', async () => {
  run([A, B]);
  act(() => {
    h.set(A.id, ok(A.id as Hex, A));
    h.set(B.id, ok(B.id as Hex, B));
  });
  await waitFor(() => expect(screen.queryByText('0 WBX. O Migrator usou toda a aprovação: não sobrou nada aprovado.')).not.toBeNull());
  const card = document.querySelector('.page');
  const labels = [...(card?.querySelectorAll('.address-label') ?? [])].map((x) => [x.textContent, x.nextElementSibling?.textContent]);
  expect(
    ser([
      labels,
      card?.querySelector('.value-copy .mono')?.textContent,
      screen.queryByRole('button', { name: 'Copiar Endereço do WBX novo (token)' }) !== null,
      card?.querySelector('.note')?.textContent,
    ]),
  ).toBe(
    ser([
      [
        ['Endereço do WBX novo (token)', `${BUILD.wbx}Copiar`],
        ['Aprovação restante para o Migrator (lida na rede agora)', '0 WBX. O Migrator usou toda a aprovação: não sobrou nada aprovado.'],
      ],
      BUILD.wbx,
      true,
      'Existem tokens falsos com o mesmo nome. Se adicionar manualmente, confira o endereço.',
    ]),
  );
});

test('TxTracker success reports a leftover approval amount, and the read error when the network fails', async () => {
  run([B], { state: { allowance: { [mb]: 5n * WBX } } });
  act(() => h.set(B.id, ok(B.id as Hex, B)));
  const left = '5 WBX. Sobrou porque a aprovação foi maior que a quantidade migrada. Ela só deixa o Migrator migrar WBX antigo desta carteira.';
  await waitFor(() => expect(screen.queryByText(left)).not.toBeNull());
  cleanup();
  run([B], { state: { fail: true } });
  act(() => h.set(B.id, ok(B.id as Hex, B)));
  await waitFor(() => expect(screen.queryByText('Migração concluída')).not.toBeNull());
  const leftover = () => screen.queryByText('Aprovação restante para o Migrator (lida na rede agora)')?.nextElementSibling?.textContent;
  const first = leftover();
  await waitFor(() => expect(leftover()).toBe('Não foi possível ler a rede'));
  expect(first).toBe('Lendo saldos na rede…');
});

test('TxTracker success without a connected wallet offers no add button; a confirmed approve alone shows no success card', async () => {
  run([B], { connected: false });
  act(() => h.set(B.id, ok(B.id as Hex, B)));
  await waitFor(() => expect(screen.queryByText('Migração concluída')).not.toBeNull());
  const noButton = screen.queryByRole('button', { name: 'Adicionar WBX à carteira' });
  cleanup();
  run([A]);
  act(() => h.set(A.id, ok(A.id as Hex, A)));
  await waitFor(() => expect(badges()[0]?.[1]).toBe('✓ Confirmada'));
  expect(ser([noButton, screen.queryByText('Migração concluída')])).toBe(ser([null, null]));
});

test('TxTracker Voltar aos saldos calls onBack', () => {
  run([A]);
  fireEvent.click(screen.getByRole('button', { name: 'Voltar aos saldos' }));
  expect(onBack.mock.calls.length).toBe(1);
});

// ---- calls rows (07-06) ----

const C: TxEntry = { step: 'atomic', kind: 'calls', id: '0xbatch01', amount: (1234n * WBX).toString(), at: Date.now() };
const cparams = (id: string) => (h.params as { id?: string; timeout?: number }[]).findLast((p) => p.id === id);
const done = (status: 'success' | 'failure') => ({ isSuccess: true, data: { status, receipts: [{ transactionHash: hash(0x31) }, { transactionHash: hash(0x32) }] } });

test('TxTracker calls row: one Aprovação e migração row, Pendente na rede, calls status waited with timeout 0 and no receipt wait or hash for the batch id', () => {
  run([C]);
  expect(
    ser([rows().length, rows()[0]?.querySelector('span')?.textContent, badges(), cparams(C.id)?.timeout, params(C.id as Hex) === undefined, document.querySelector('.tracking li .mono')?.textContent ?? null]),
  ).toBe(ser([1, 'Aprovação e migração', [['badge badge-pending', '↻ Pendente na rede']], 0, true, null]));
});

test('TxTracker calls row: success shows Confirmada with the last receipt hash (plain on 31337, Etherscan on 1), clears storage and shows the success card', async () => {
  const got = [];
  for (const chainId of [31337, 1] as const) {
    h.chainId = chainId;
    run([C]);
    act(() => h.set(C.id, done('success'), 'calls'));
    await waitFor(() => expect(screen.queryByText('Migração concluída')).not.toBeNull());
    got.push([badges(), document.querySelector('.tracking li .mono')?.textContent ?? null, screen.queryByRole('link', { name: 'Ver no Etherscan' })?.getAttribute('href') ?? null, loadTx(BUILD.chainId, MB)]);
    cleanup();
  }
  const ok = [['badge badge-confirmed', '✓ Confirmada']];
  expect(ser(got)).toBe(ser([[ok, `Hash: ${hash(0x32)}`, null, []], [ok, null, `https://etherscan.io/tx/${hash(0x32)}`, []]]));
});

test('TxTracker calls row: failure shows Falhou with the txReverted alert and clears storage', async () => {
  run([C]);
  act(() => h.set(C.id, done('failure'), 'calls'));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([badges(), screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent, screen.queryByText('Migração concluída')])).toBe(
    ser([[['badge badge-failed', '✕ Falhou']], 'A transação falhou na rede', null]),
  );
});

// CR-01: Migrator.claimed is cumulative. A repeat partial claim (cap 1000, 600 already claimed, now 400 more) only
// happened once claimed reaches base + amount, base being claimed at send time; an entry without base is never
// settled by chain state.
const PENDING = ['badge badge-pending', '↻ Pendente na rede'];
const W400 = (400n * WBX).toString();
const base = (n: bigint) => (n * WBX).toString();

test('TxTracker repeat partial claim: claimed still at base 600 keeps the stored 400 claim and the pending calls row, with no success card', async () => {
  const B2: TxEntry = { ...B, amount: W400, base: base(600n) };
  const C2: TxEntry = { ...C, amount: W400, base: base(600n) };
  run([A, B2, C2], { state: { allowance: { [mb]: 1000n * WBX }, claimed: { [mb]: 600n * WBX } } });
  // A leaving storage proves the reads landed and the cleanup ran.
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe(ser([B2, C2])));
  expect(ser([badges(), screen.queryByText('Migração concluída')])).toBe(ser([[PENDING, PENDING, PENDING], null]));
});

test('TxTracker clears a stored claim once claimed reaches base + amount; a claim short of it, or without base, stays', async () => {
  const B2: TxEntry = { ...B, amount: W400, base: base(600n) };
  const B3: TxEntry = { ...B, id: hash(3), amount: W400, base: base(700n) };
  const B4: TxEntry = { ...B, id: hash(4), amount: W400 };
  run([A, B2, B3, B4], { state: { allowance: { [mb]: 1000n * WBX }, claimed: { [mb]: 1000n * WBX } } });
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe(ser([B3, B4])));
});

test('TxTracker calls row: a wallet still reporting pending stays Pendente na rede even when the chain shows base + amount', async () => {
  const C2: TxEntry = { ...C, amount: W400, base: base(600n) };
  run([A, C2], { state: { allowance: { [mb]: 1000n * WBX }, claimed: { [mb]: 1000n * WBX } } });
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([badges(), screen.queryByText('Migração concluída')])).toBe(ser([[PENDING, PENDING], null]));
});

test('TxTracker calls row whose wallet cannot answer: Confirmada only on a Migrated(account, amount, base + amount) log from the Migrator', async () => {
  const C1: TxEntry = { ...C, amount: W400, base: base(600n) };
  const C3: TxEntry = { ...C, id: '0xbatch03', amount: W400, base: base(700n) };
  const C4: TxEntry = { ...C, id: '0xbatch04', amount: W400 };
  for (const e of [C1, C3, C4]) h.calls[e.id] = { isError: true, error: new Error('wallet does not know this id') };
  const logs = [migratedLog(MB, 400n * WBX, 1000n * WBX), migratedLog(MB, 300n * WBX, 1100n * WBX), migratedLog(MB, 400n * WBX, 1100n * WBX, undefined, BUILD.wbx)];
  run([C3, C4, C1], { state: { claimed: { [mb]: 1100n * WBX }, logs } });
  await waitFor(() => expect(badges()[2]?.[1]).toBe('✓ Confirmada'));
  expect(ser([badges(), lead()])).toBe(
    ser([[PENDING, PENDING, ['badge badge-confirmed', '✓ Confirmada']], `400 WBX antigo foram queimados, ou seja, destruídos para sempre: ninguém pode mais usá-los. No lugar deles, 400 WBX novo foram enviados para a sua carteira ${MB}.`]),
  );
});

// ---- Safe holders (07-06) ----

const PROXY = '0x608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e' as Hex;
const SAFE_URL = `${SAFE_TX_SERVICE}${A.id}/`;
const EXEC = hash(0x77);
const safeBody = (over: Record<string, unknown> = {}) => ({ safe: MB, safeTxHash: A.id, isExecuted: false, isSuccessful: null, transactionHash: null, confirmations: [{}], confirmationsRequired: 2, ...over });
const safeRun = (body: unknown, over: Partial<ChainState> = {}) => {
  const state: ChainState = { root: BUILD.root, old: { [mb]: 5000n * WBX }, code: { [mb]: PROXY }, threshold: { [mb]: 2n }, calls: [], gets: [], ...over };
  run([A], { state, files: body === undefined ? {} : { [SAFE_URL]: body } });
  return state;
};
const safeGets = (s: ChainState) => s.gets!.filter((g) => g.url.startsWith('https://api.safe.global/'));
const alertTitle = () => screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent ?? null;

test('TxTracker Safe on chain 1: a queued safeTxHash shows Na fila do Safe, Assinaturas 1 de 2, the safeTxHash, and stores the entry as kind safe', async () => {
  h.chainId = 1;
  const s = safeRun(safeBody());
  await waitFor(() => expect(screen.queryByText('Assinaturas: 1 de 2')).not.toBeNull());
  expect(
    ser([badges(), screen.queryByText(`safeTxHash: ${A.id}`) !== null, loadTx(BUILD.chainId, MB).map((e) => e.kind), safeGets(s).map((g) => [g.url, g.init ?? null]), screen.queryByRole('link', { name: 'Ver no Etherscan' })]),
  ).toBe(ser([[['badge badge-pending', '↻ Na fila do Safe']], true, ['safe'], [[SAFE_URL, null]], null]));
});

test('TxTracker Safe on chain 1: executed by this Safe waits for the transactionHash receipt on the app RPC; status 1 is Confirmada linked to Etherscan', async () => {
  h.chainId = 1;
  safeRun(safeBody({ isExecuted: true, isSuccessful: true, transactionHash: EXEC, confirmations: [{}, {}] }));
  await waitFor(() => expect(params(EXEC)?.timeout).toBe(0));
  const before = badges();
  act(() => h.set(EXEC, ok(EXEC, A)));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([before, badges(), screen.queryByRole('link', { name: 'Ver no Etherscan' })?.getAttribute('href'), alertTitle()])).toBe(
    ser([[['badge badge-pending', '↻ Pendente na rede']], [['badge badge-confirmed', '✓ Confirmada']], `https://etherscan.io/tx/${EXEC}`, null]),
  );
});

test('TxTracker Safe: an executed transaction whose receipt reverts is Falhou with txReverted; executed without a transactionHash stays pending', async () => {
  h.chainId = 1;
  safeRun(safeBody({ isExecuted: true, isSuccessful: false, transactionHash: EXEC }));
  await waitFor(() => expect(params(EXEC)?.timeout).toBe(0));
  act(() => h.set(EXEC, { isError: true, error: new Error('reverted') }));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  const reverted = [badges(), alertTitle()];
  cleanup();
  const s = safeRun(safeBody({ isExecuted: true, isSuccessful: true, transactionHash: null }));
  await waitFor(() => expect(safeGets(s).length).toBe(1));
  await settled(['safeTx', A.id]);
  expect(ser([reverted, badges(), alertTitle(), loadTx(BUILD.chainId, MB).length])).toBe(
    ser([[[['badge badge-failed', '✕ Falhou']], 'A transação falhou na rede'], [['badge badge-pending', '↻ Pendente na rede']], null, 1]),
  );
});

test('TxTracker Safe: an executed transaction reported for another Safe shows Não foi possível consultar o Safe and is never confirmed', async () => {
  h.chainId = 1;
  safeRun(safeBody({ safe: '0x65b9014Edcca2FA118C86395fE616416396d5d87', isExecuted: true, isSuccessful: true, transactionHash: EXEC }));
  await waitFor(() => expect(alertTitle()).toBe('Não foi possível consultar o Safe'));
  act(() => h.set(EXEC, ok(EXEC, A)));
  expect(ser([badges(), params(EXEC), loadTx(BUILD.chainId, MB).length])).toBe(ser([[['badge badge-pending', '↻ Pendente na rede']], undefined, 1]));
});

test('TxTracker Safe: a service network error shows the alert and Tentar de novo fetches again', async () => {
  h.chainId = 1;
  const s = safeRun(() => {
    throw new TypeError('Failed to fetch');
  });
  await waitFor(() => expect(alertTitle()).toBe('Não foi possível consultar o Safe'));
  const n = safeGets(s).length;
  fireEvent.click(screen.queryByRole('button', { name: 'Tentar de novo' })!);
  await waitFor(() => expect(safeGets(s).length).toBe(n + 1));
  expect(ser([n, badges()])).toBe(ser([1, [['badge badge-pending', '↻ Pendente na rede']]]));
});

test('TxTracker Safe: a 404 (not indexed yet) stays Pendente na rede with no alert', async () => {
  h.chainId = 1;
  const s = safeRun(undefined);
  await waitFor(() => expect(safeGets(s).length).toBe(1));
  await settled(['safeTx', A.id]);
  expect(ser([badges(), alertTitle()])).toBe(ser([[['badge badge-pending', '↻ Pendente na rede']], null]));
});

test('TxTracker Safe: no Safe service request for an EOA or a 7702 EOA on chain 1, nor for a Safe on 31337', async () => {
  const got = [];
  for (const [chainId, code] of [[1, '0x'], [1, `0xef0100${'ab'.repeat(20)}`], [31337, PROXY]] as const) {
    h.chainId = chainId;
    const s = safeRun(safeBody(), { code: { [mb]: code as Hex } });
    await waitFor(() => expect(s.calls!.some((c) => c.functionName === 'eth_getCode')).toBe(true));
    await settled(['getBytecode']);
    got.push([safeGets(s).length, badges()]);
    cleanup();
    localStorage.clear();
  }
  const none = [0, [['badge badge-pending', '↻ Pendente na rede']]];
  expect(ser(got)).toBe(ser([none, none, none]));
});

// ---- CR-02: a row confirms only on its on-chain effect ----

const FAILED = [['badge badge-failed', '✕ Falhou']];

test('TxTracker row: a status-1 receipt of its own hash without the step effect is Falhou with txReverted, never Confirmada', async () => {
  const got = [];
  const cases: [TxEntry, RpcLog[]][] = [
    [A, []],
    [A, [approvalLog(MB, BigInt(A.amount), undefined, BUILD.wbx)]], // another spender
    [A, [approvalLog(MB, BigInt(A.amount), undefined, BUILD.migrator, BUILD.wbx)]], // another token
    [A, [approvalLog('0x65b9014Edcca2FA118C86395fE616416396d5d87', BigInt(A.amount))]], // another owner
    [B, [migratedLog(MB, BigInt(B.amount) - 1n, BigInt(B.amount))]], // another amount
    [B, [migratedLog(MB, BigInt(B.amount), BigInt(B.amount), undefined, BUILD.wbx)]], // not the Migrator
  ];
  for (const [e, logs] of cases) {
    run([e]);
    act(() => h.set(e.id, ok(e.id as Hex, undefined, logs)));
    await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
    got.push([badges(), alertTitle(), screen.queryByText('Migração concluída')]);
    cleanup();
    localStorage.clear();
  }
  const one = [FAILED, 'A transação falhou na rede', null];
  expect(ser(got)).toBe(ser(cases.map(() => one)));
});

test('TxTracker Safe: an executed transaction whose service isSuccessful is not true, or whose receipt lacks the effect (inner ExecutionFailure), is Falhou', async () => {
  h.chainId = 1;
  const got = [];
  for (const [isSuccessful, logs] of [[false, effect(A)], [null, effect(A)], [true, []]] as const) {
    safeRun(safeBody({ isExecuted: true, isSuccessful, transactionHash: EXEC, confirmations: [{}, {}] }));
    await waitFor(() => expect(params(EXEC)?.timeout).toBe(0));
    act(() => h.set(EXEC, ok(EXEC, undefined, [...logs])));
    await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
    got.push([badges(), alertTitle()]);
    cleanup();
    localStorage.clear();
    h.receipts = {};
  }
  const one = [FAILED, 'A transação falhou na rede'];
  expect(ser(got)).toBe(ser([one, one, one]));
});

test('TxTracker Safe: a service response for another safeTxHash shows Não foi possível consultar o Safe and never waits for its transactionHash', async () => {
  h.chainId = 1;
  safeRun(safeBody({ safeTxHash: hash(0x99), isExecuted: true, isSuccessful: true, transactionHash: EXEC }));
  await waitFor(() => expect(alertTitle()).toBe('Não foi possível consultar o Safe'));
  expect(ser([badges(), params(EXEC), loadTx(BUILD.chainId, MB).length])).toBe(ser([[PENDING], undefined, 1]));
});

// ---- WR-01: Screen 3 re-reads the chain ----

const claimedReads = (s: ChainState) => s.calls!.filter((c) => c.functionName === 'claimed').length;

test('TxTracker re-reads the eligibility state when a row becomes final', async () => {
  const state: ChainState = { root: BUILD.root, old: { [mb]: 5000n * WBX }, calls: [] };
  run([A], { state });
  await waitFor(() => expect(claimedReads(state)).toBe(1));
  act(() => h.set(A.id, ok(A.id as Hex, A)));
  await waitFor(() => expect(claimedReads(state)).toBe(2));
});

test('TxTracker polls the eligibility state every 12 s while open', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const state: ChainState = { root: BUILD.root, old: { [mb]: 5000n * WBX }, calls: [] };
    run([A], { state });
    await waitFor(() => expect(claimedReads(state)).toBe(1));
    await act(() => vi.advanceTimersByTimeAsync(12_000));
    await waitFor(() => expect(claimedReads(state)).toBe(2));
  } finally {
    vi.useRealTimers();
  }
});

test('TxTracker Safe: a contract account on chain 1 that does not answer getThreshold() (not a Safe) never reaches the Safe service (IN-08)', async () => {
  h.chainId = 1;
  const s = safeRun(safeBody(), { threshold: {} });
  await waitFor(() => expect(s.calls!.some((c) => c.functionName === 'getThreshold' && c.to === mb)).toBe(true));
  await waitFor(() => expect(client.getQueryCache().findAll({ queryKey: ['readContract'] }).some((q) => q.state.status === 'error')).toBe(true));
  await act(async () => {});
  expect(ser([safeGets(s).length, badges()])).toBe(ser([0, [PENDING]]));
});

// ---- one alert per row (08-02) ----

test('TxTracker Safe row: a reverted receipt while the Safe service reports another Safe shows only the txReverted alert', async () => {
  h.chainId = 1;
  safeRun(safeBody({ safe: '0x65b9014Edcca2FA118C86395fE616416396d5d87', isExecuted: true, isSuccessful: true, transactionHash: EXEC }));
  await waitFor(() => expect(alertTitle()).toBe('Não foi possível consultar o Safe'));
  act(() => h.set(A.id, { isError: true, error: new Error('reverted') }));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([badges(), screen.queryAllByRole('alert').map((a) => a.querySelector('.alert-title')?.textContent)])).toBe(ser([FAILED, ['A transação falhou na rede']]));
});

test('TxTracker Safe row: a reverted receipt while the Safe service read fails shows only the txReverted alert', async () => {
  h.chainId = 1;
  safeRun(() => {
    throw new TypeError('Failed to fetch');
  });
  await waitFor(() => expect(alertTitle()).toBe('Não foi possível consultar o Safe'));
  act(() => h.set(A.id, { isError: true, error: new Error('reverted') }));
  await waitFor(() => expect(ser(loadTx(BUILD.chainId, MB))).toBe('[]'));
  expect(ser([badges(), screen.queryAllByRole('alert').map((a) => a.querySelector('.alert-title')?.textContent)])).toBe(ser([FAILED, ['A transação falhou na rede']]));
});

test('TxTracker: another wallet is offered only after the migration', async () => {
  run([B]);
  const before = screen.queryByText('Tem outra carteira com WBX antigo?');
  act(() => h.set(B.id, ok(B.id as Hex, B)));
  await waitFor(() => expect(screen.queryByText('Tem outra carteira com WBX antigo?')).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Consultar outro endereço' }));
  expect(ser([before, onOther.mock.calls.length])).toBe(ser([null, 1]));
});
