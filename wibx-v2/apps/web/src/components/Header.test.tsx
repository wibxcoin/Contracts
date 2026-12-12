import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { UserRejectedRequestError } from 'viem';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { renderWithWagmi, ser } from '../test/rpc.ts';
import { Header } from './Header.tsx';

const h = vi.hoisted(() => ({
  openAccount: vi.fn(async () => {}),
}));
vi.mock('../wallet.ts', () => ({ openAccount: h.openAccount }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.doUnmock('../build.ts');
  vi.resetModules();
});

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const STATE = { root: BUILD.root };
const BANNER = 'Ambiente de teste: fork local (chain 31337). Não use fundos de verdade.';
test('Header on 31337 shows the fork banner as a note, the official-site line, then the header with the Wibx logo', () => {
  renderWithWagmi(<Header lang="pt-BR" onLang={() => {}} onHelp={() => {}} onError={() => {}} />, { state: STATE });
  const note = screen.queryByRole('note');
  const site = note?.nextElementSibling;
  expect(ser([note?.textContent, note?.className, site?.className, site?.textContent, site?.nextElementSibling?.tagName, document.querySelector('header .logo')?.textContent])).toBe(
    ser([BANNER, 'fork-banner', 'site-id', 'Você está em migracao.wibx.io. Confira na barra do navegador: o endereço tem que terminar em .wibx.io sempre!', 'HEADER', 'Wibx']),
  );
});

test('Header on a chain-1 build has no fork banner', async () => {
  vi.resetModules();
  vi.doMock('../build.ts', async (orig) => {
    const b = await orig<typeof import('../build.ts')>();
    return { ...b, BUILD: { ...b.BUILD, chainId: 1 } };
  });
  const { Header: H } = await import('./Header.tsx');
  renderWithWagmi(<H lang="pt-BR" onLang={() => {}} onHelp={() => {}} onError={() => {}} />, { state: STATE });
  expect(ser([screen.queryByRole('note'), screen.queryByText(BANNER), document.querySelector('.site-id')?.textContent, document.querySelector('header .logo')?.textContent])).toBe(
    ser([null, null, 'Você está em migracao.wibx.io. Confira na barra do navegador: o endereço tem que terminar em .wibx.io sempre!', 'Wibx']),
  );
});



test('Header connected shows Carteira conectada (no shortened address; the full one in its name) and opens the account view', async () => {
  renderWithWagmi(<Header lang="pt-BR" onLang={() => {}} onHelp={() => {}} onError={() => {}} />, { state: STATE, connected: MB });
  const name = `Carteira conectada ${MB}. Abrir detalhes`;
  await waitFor(() => expect(screen.queryByRole('button', { name })).not.toBeNull());
  const b = screen.queryByRole('button', { name });
  if (b) fireEvent.click(b);
  expect(ser([b?.textContent, b?.className, h.openAccount.mock.calls.length])).toBe(ser(['Carteira conectada', 'btn btn-secondary', 1]));
});

test('Header without a wallet has no connect nor account button: only Ajuda, which calls onHelp', () => {
  const onHelp = vi.fn();
  renderWithWagmi(<Header lang="pt-BR" onLang={() => {}} onHelp={onHelp} onError={() => {}} />, { state: STATE });
  fireEvent.click(screen.getByRole('button', { name: 'Ajuda' }));
  expect(ser([screen.queryByRole('button', { name: /carteira/i }), onHelp.mock.calls.length])).toBe(ser([null, 1]));
});

test('Header reports an account view that fails through onError', async () => {
  h.openAccount.mockRejectedValueOnce(new UserRejectedRequestError(new Error('User rejected the request.')));
  const onError = vi.fn();
  renderWithWagmi(<Header lang="pt-BR" onLang={() => {}} onHelp={() => {}} onError={onError} />, { state: STATE, connected: MB });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Carteira conectada/ })).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: /^Carteira conectada/ }));
  await waitFor(() => expect(ser(onError.mock.calls)).toBe(ser([[{ key: 'rejected' }]])));
});

test('Header language toggle: Idioma group of PT (pressed) and EN before the other actions; clicks call onLang', () => {
  const onLang = vi.fn();
  renderWithWagmi(<Header lang="pt-BR" onLang={onLang} onHelp={() => {}} onError={() => {}} />, { state: STATE });
  const group = screen.queryByRole('group', { name: 'Idioma' });
  const buttons = [...(group?.querySelectorAll('button') ?? [])];
  buttons.forEach((b) => fireEvent.click(b));
  expect(
    ser([
      group?.className,
      group?.parentElement?.className,
      group?.nextElementSibling?.tagName,
      buttons.map((b) => [b.textContent, b.getAttribute('aria-pressed'), b.type]),
      onLang.mock.calls,
    ]),
  ).toBe(ser(['lang-toggle', 'header-actions', 'BUTTON', [['PT', 'true', 'button'], ['EN', 'false', 'button']], [['pt-BR'], ['en']]]));
});
