import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { UseConnectionReturnType } from 'wagmi';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { renderWithWagmi, ser } from '../test/rpc.ts';
import type { WalletId } from '../wallets.ts';
import { Gate } from './Gate.tsx';

// `h.conn` overrides useConnection (for the transient connecting state); null uses the real hook.
const h = vi.hoisted(() => ({ conn: null as Partial<UseConnectionReturnType> | null }));
vi.mock('wagmi', async (orig) => {
  const m = await orig<typeof import('wagmi')>();
  return { ...m, useConnection: () => (h.conn as UseConnectionReturnType | null) ?? m.useConnection() };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.conn = null;
});

const onBack = vi.fn();
const onConnect = vi.fn();
const show = (over: Partial<Parameters<typeof Gate>[0]> = {}, connected?: `0x${string}`) =>
  renderWithWagmi(<Gate wallet="metamask" alert={null} onBack={onBack} onConnect={onConnect} {...over} />, { state: { root: BUILD.root }, connected });
const primary = () => document.querySelector('.btn-send') as HTMLButtonElement;

test('Gate says that from here on it is real, what the site never asks for, and holds the connect button, with the phone tip after it', async () => {
  show();
  await waitFor(() => expect(primary().textContent).toBe('Conectar carteira'));
  fireEvent.click(primary());
  fireEvent.click(screen.getByRole('button', { name: '← Ainda não, voltar' }));
  expect(ser([screen.getByRole('heading', { level: 1 }).textContent, document.querySelector('.mode [aria-current="step"]')?.textContent, document.querySelectorAll('.never').length, primary().nextElementSibling?.textContent, onConnect.mock.calls.length, onBack.mock.calls.length])).toBe(
    ser(['Daqui em diante é de verdade', 'Conectar', 1, 'Para abrir pelo celular, digite o endereço migracao.wibx.io no navegador da sua carteira. Não clique em links recebidos.', 1, 1]),
  );
});

test('Gate lists what to have at hand for the chosen wallet', () => {
  const got = (['metamask', 'other', 'ledger-nano', 'trezor-safe5'] as WalletId[]).map((wallet) => {
    show({ wallet });
    const r = [...document.querySelectorAll('.bullets li')].slice(3).map((x) => x.textContent?.slice(0, 18));
    cleanup();
    return r;
  });
  expect(got).toEqual([[], [], ['A Ledger conectada'], ['A Trezor conectada']]);
});

test('Gate is disabled with Conectando… while the wallet is open, and a connected wallet goes on without connecting again', async () => {
  const busy = (['connecting', 'reconnecting'] as const).map((status) => {
    h.conn = { status } as Partial<UseConnectionReturnType>;
    show();
    const r = [primary().disabled, primary().textContent];
    cleanup();
    return r;
  });
  h.conn = null;
  show({}, '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00');
  await waitFor(() => expect(primary().textContent).toBe('Continuar com a carteira conectada'));
  expect(busy).toEqual([[true, 'Conectando…'], [true, 'Conectando…']]);
});

test('Gate shows a connect error right above the button', async () => {
  show({ alert: { k: 'rejected' } });
  expect(ser([primary().previousElementSibling?.getAttribute('role'), document.querySelector('.alert-title')?.textContent])).toBe(ser(['alert', 'Você cancelou na carteira']));
});
