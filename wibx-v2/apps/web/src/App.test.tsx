import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { encodeFunctionData, erc20Abi, UserRejectedRequestError } from 'viem';
import { foundry, mainnet } from 'viem/chains';
import { connect } from 'wagmi/actions';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { App } from './App.tsx';
import { BUILD } from './build.ts';
import { fakeRpc, hash, jsonRpcFetch, renderWithWagmi, ser } from './test/rpc.ts';
import { loadTx, saveTx } from './txStore.ts';
import { BOOKMARK_KEY } from './components/Trust.tsx';

// `h.connect` replaces openConnect (the real one targets the app's wagmiConfig, not the harness config).
const h = vi.hoisted(() => ({ connect: null as null | (() => Promise<void>), account: vi.fn(async () => {}) }));
// Pass-through spy on the real receipt hook: keeps the tracker row's onReplaced so a test can report a replacement.
const r = vi.hoisted(() => ({ onReplaced: null as null | ((x: { reason: string; transaction: { hash: string } }) => void) }));
// `c.restored` reports the harness's load-time `connecting` as `reconnecting`: a returning wallet wagmi restores from
// storage (reconnect() picks `reconnecting` when a persisted connection exists).
const c = vi.hoisted(() => ({ restored: false }));
vi.mock('wagmi', async (orig) => {
  const m = await orig<typeof import('wagmi')>();
  return {
    ...m,
    useConnection: (p?: Parameters<typeof m.useConnection>[0]) => {
      const x = m.useConnection(p);
      return c.restored && x.status === 'connecting' ? { ...x, status: 'reconnecting' as const } : x;
    },
    useWaitForTransactionReceipt: (p: Parameters<typeof m.useWaitForTransactionReceipt>[0]) => {
      if (p?.scopeKey === 'track') r.onReplaced = p.onReplaced as typeof r.onReplaced;
      return m.useWaitForTransactionReceipt(p);
    },
  };
});
vi.mock('./wallet.ts', async (orig) => {
  const m = await orig<typeof import('./wallet.ts')>();
  return { ...m, openConnect: () => (h.connect ? h.connect() : m.openConnect()), openAccount: h.account };
});

// A returning visitor by default: the first-visit bookmark invite has its own tests below.
beforeEach(() => localStorage.setItem(BOOKMARK_KEY, '1'));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.connect = null;
  localStorage.clear();
  r.onReplaced = null;
  c.restored = false;
  document.documentElement.lang = '';
  document.title = '';
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SHARD_8C = JSON.parse(readFileSync(resolve(ROOT, 'packages/snapshot/out/26438039/proofs/8c.json'), 'utf8'));
const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const NON_HOLDER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SHARD_F3 = JSON.parse(readFileSync(resolve(ROOT, 'packages/snapshot/out/26438039/proofs/f3.json'), 'utf8'));
// Another holder of the 8c shard.
const OTHER = Object.keys(SHARD_8C).find((a) => a.toLowerCase() !== MB.toLowerCase())!;
const FILES = { '/proofs/8c.json': SHARD_8C, '/proofs/f3.json': SHARD_F3 };
const MB_STATE = { root: BUILD.root, old: { [MB.toLowerCase()]: 1n } };
const main = () => within(document.querySelector('main')!);
const screenHeading = () => document.querySelector('main .screen-heading')?.textContent;

test('App renders the Migrator WBX heading', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(screen.queryByRole('heading', { name: 'Migrator WBX' })).not.toBeNull();
});

// [group name, PT aria-pressed, EN aria-pressed]
const toggle = () => {
  const g = document.querySelector('.lang-toggle');
  return [g?.getAttribute('aria-label'), ...[...(g?.querySelectorAll('button') ?? [])].map((b) => b.getAttribute('aria-pressed'))];
};
// The journey from the start screen to the lookup, without the rehearsal.
const toLookup = () => {
  fireEvent.click(main().getByRole('button', { name: /^Na minha própria carteira/ }));
  fireEvent.click(main().getByRole('button', { name: 'Escolher minha carteira' }));
  fireEvent.click(main().getByRole('button', { name: 'Já conheço: consultar meu endereço' }));
};
// Ticks the soft-gate boxes once the primary `name` is on screen, then waits for it to be enabled.
const unlock = async (name: string) => {
  await waitFor(() => expect(main().queryByRole('button', { name })).not.toBeNull());
  (main().queryAllByRole('checkbox') as HTMLInputElement[]).filter((b) => !b.checked).forEach((b) => fireEvent.click(b));
  await waitFor(() => expect(enabled(name)).toBe(true));
};
const press = (name: 'PT' | 'EN') => {
  const b = screen.queryByRole('button', { name });
  if (b) fireEvent.click(b);
};

test('App starts in pt-BR: <html lang="pt-BR">, title Migração Wibx, PT pressed', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(ser([document.documentElement.lang, document.title, toggle()])).toBe(ser(['pt-BR', 'Migração Wibx', ['Idioma', 'true', 'false']]));
});

test('App EN switches <html lang>, the title, Screen 1 copy and the toggle to English', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  press('EN');
  expect(ser([document.documentElement.lang, document.title, document.querySelector('main h1')?.textContent, toggle()])).toBe(
    ser(['en', 'Wibx Migration', 'WBX Migrator', ['Language', 'false', 'true']]),
  );
});

test('App PT after EN restores pt-BR, and a remount starts in pt-BR again (not persisted)', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  press('EN');
  press('PT');
  const back = [document.documentElement.lang, document.title, document.querySelector('main h1')?.textContent];
  press('EN');
  cleanup();
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(ser([back, document.documentElement.lang, document.title, document.querySelector('main h1')?.textContent, toggle()])).toBe(
    ser([['pt-BR', 'Migração Wibx', 'Migrator WBX'], 'pt-BR', 'Migração Wibx', 'Migrator WBX', ['Idioma', 'true', 'false']]),
  );
});

test('App starts on Screen 1 without moving focus', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(ser([screenHeading(), screen.queryByRole('textbox'), document.activeElement?.tagName])).toBe(ser(['Migrator WBX', null, 'BODY']));
});

test('App keeps focus on body when Screen 1 re-renders without a screen change (language switch)', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  press('EN');
  press('PT');
  expect(ser([document.activeElement?.tagName, screenHeading()])).toBe(ser(['BODY', 'Migrator WBX']));
});

test('App lookup moves to Screen 2 read-only with focus on its heading, and back returns to Screen 1 focused', async () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root, old: { [MB.toLowerCase()]: 1n } }, files: { '/proofs/8c.json': SHARD_8C } });
  toLookup();
  fireEvent.change(screen.queryByRole('textbox', { name: 'Endereço da carteira' })!, { target: { value: MB } });
  fireEvent.click(screen.queryByRole('button', { name: 'Consultar endereço' })!);
  const onPanel = [document.activeElement?.tagName, document.activeElement?.textContent];
  await waitFor(() => expect(screen.queryByText('Consultar outro endereço')).not.toBeNull());
  fireEvent.click(screen.queryByRole('button', { name: 'Consultar outro endereço' })!);
  expect(ser([onPanel, document.activeElement?.tagName, document.activeElement?.textContent, screen.queryByText('Endereços oficiais') !== null])).toBe(
    ser([['H1', 'Consulta de endereço'], 'H1', 'Consulte quanto você pode migrar', true]),
  );
});

test('App renders the fork banner and the header bar before the .app column, not inside it', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const app = document.querySelector('.app');
  const kids = [...(app?.parentElement?.children ?? [])].map((e) => e.tagName + (e.className ? `.${e.className}` : ''));
  const noneInside = document.querySelector('.app .site-header, .app .fork-banner') === null;
  expect(ser([kids, app?.firstElementChild?.tagName, noneInside])).toBe(ser([['P.fork-banner', 'P.site-id', 'HEADER.site-header', 'DIV.app', 'FOOTER.site-footer'], 'MAIN', true]));
});

test('App: main is followed by never-asks, the glossary and the official addresses, then the footer with its links', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const after = [...document.querySelectorAll('.app > main ~ *')].map((e) => e.tagName + '.' + e.className);
  const footer = [...document.querySelectorAll('footer a')].map((a) => a.getAttribute('href'));
  expect(ser([after, footer, !!document.querySelector('footer .disclaimer')])).toBe(ser([['SECTION.never', 'DETAILS.glossary', 'SECTION.official'], ['/verificar/', '/#ensaio'], true]));
});

test('App connected shows never-asks once, beside the panel', async () => {
  renderWithWagmi(<App />, { state: MB_STATE, connected: MB, files: FILES });
  await waitFor(() => expect(screenHeading()).toBe('Sua migração'));
  expect(ser([document.querySelectorAll('.never').length, !!document.querySelector('.flow-side .never')])).toBe(ser([1, true]));
});

test('App journey: start, wallet, rehearsal and lookup, each focusing its heading; back returns; the rail keeps the rehearsal', async () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const click = (name: string | RegExp) => fireEvent.click(main().getByRole('button', { name }));
  const at = () => [screenHeading(), document.activeElement?.textContent];
  const got: unknown[] = [];
  click(/^Na minha própria carteira/);
  click('Escolher minha carteira');
  got.push(at());
  click('← Voltar');
  got.push(at());
  click(/^Na minha própria carteira/);
  click('Escolher minha carteira');
  click(/^Ledger/);
  fireEvent.click(main().getByRole('checkbox', { name: /^Separe uns 10 minutos/ }));
  click('Ver o ensaio da Ledger');
  got.push([...at(), document.querySelector('main > [hidden]') !== null]);
  click('← Voltar');
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Qual carteira você usa?'));
  got.push([(main().getByRole('checkbox', { name: /^Separe uns 10 minutos/ }) as HTMLInputElement).checked]);
  click('Ver o ensaio da Ledger');
  for (let i = 0; i < 6; i++) click('Próximo passo');
  click('Estou pronto: consultar meu endereço');
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Consulte quanto você pode migrar'));
  got.push([screen.queryByText('Ledger · ensaio visto') !== null, document.querySelector('main > [hidden]')]);
  click('Ver este passo no ensaio');
  got.push(screenHeading());
  click('← Voltar');
  click('← Voltar');
  got.push(screenHeading());
  expect(ser(got)).toBe(
    ser([
      ['Qual carteira você usa?', 'Qual carteira você usa?'],
      ['Migrator WBX', 'Migrator WBX'],
      ['Veja tudo antes de fazer', 'Veja tudo antes de fazer', true],
      [true],
      [true, null],
      'Veja tudo antes de fazer',
      'Qual carteira você usa?',
    ]),
  );
});

test('App: the footer link (#ensaio) opens the rehearsal over the screen, focuses it and clears the hash', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await unlock(APPROVE);
  fireEvent.change(main().getByRole('textbox'), { target: { value: '12' } });
  window.history.replaceState(null, '', '/#other');
  fireEvent(window, new Event('hashchange'));
  const other = document.querySelector('.rehearsal');
  window.history.replaceState(null, '', '/#ensaio');
  fireEvent(window, new Event('hashchange'));
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Veja tudo antes de fazer'));
  const open = [screenHeading(), document.querySelector('.rehearsal h2')?.textContent, window.location.hash];
  fireEvent.click(main().getAllByRole('button', { name: '← Voltar ao painel' })[0]!);
  expect(ser([other, open, (main().getByRole('textbox') as HTMLInputElement).value])).toBe(
    ser([null, ['Veja tudo antes de fazer', 'Abra a página e clique em "Conectar carteira"', ''], '12']),
  );
});

test('App: a page opened at /#ensaio keeps the rehearsal when the stored wallet is restored', async () => {
  c.restored = true;
  window.history.replaceState(null, '', '/#ensaio');
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await waitFor(() => expect(main().queryAllByRole('button', { name: '← Voltar ao painel' }).length).toBe(1));
  expect(ser([screenHeading(), window.location.hash])).toBe(ser(['Veja tudo antes de fazer', '']));
});

test('App: the rehearsal over the connected panel opens at the approval and gives the typed amount back', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await unlock(APPROVE);
  fireEvent.change(main().getByRole('textbox'), { target: { value: '12' } });
  fireEvent.click(main().getByRole('button', { name: 'Ver este passo no ensaio' }));
  const open = [screenHeading(), document.querySelector('.rehearsal h2')?.textContent];
  for (let i = 0; i < 4; i++) fireEvent.click(main().getByRole('button', { name: 'Próximo passo' }));
  fireEvent.click(main().getAllByRole('button', { name: 'Voltar ao painel' })[0]!);
  expect(ser([open, screenHeading(), (main().getByRole('textbox') as HTMLInputElement).value])).toBe(
    ser([['Veja tudo antes de fazer', 'Na MetaMask, confira e confirme a aprovação'], 'Sua migração', '12']),
  );
});

test('App: after a migration, Consultar outro endereço sets the connected wallet aside; its panel is one click away; connecting opens the account view', async () => {
  renderWithWagmi(<App />, { state: { ...FULL(), allowance: { [MB.toLowerCase()]: MB_CAP } }, connected: MB, files: FILES });
  await unlock(MIGRATE);
  fireEvent.click(main().getByRole('button', { name: MIGRATE }));
  await waitFor(() => expect(screen.queryByText('Tem outra carteira com WBX antigo?')).not.toBeNull());
  fireEvent.click(main().getByRole('button', { name: 'Consultar outro endereço' }));
  const lookup = screenHeading();
  fireEvent.click(main().getByRole('button', { name: 'Voltar ao painel' }));
  const panel = screenHeading();
  // Another holder's read-only screen, with a wallet connected: its connect button opens the account view (switch).
  cleanup();
  renderWithWagmi(<App />, { state: { ...FULL(), old: { [MB.toLowerCase()]: MB_CAP, [OTHER.toLowerCase()]: 10n ** 30n }, allowance: { [MB.toLowerCase()]: MB_CAP } }, connected: MB, files: FILES });
  await unlock(MIGRATE);
  fireEvent.click(main().getByRole('button', { name: MIGRATE }));
  await waitFor(() => expect(screen.queryByText('Tem outra carteira com WBX antigo?')).not.toBeNull());
  fireEvent.click(main().getByRole('button', { name: 'Consultar outro endereço' }));
  fireEvent.change(main().getByRole('textbox', { name: 'Endereço da carteira' }), { target: { value: OTHER } });
  fireEvent.click(main().getByRole('button', { name: 'Consultar endereço' }));
  h.account.mockClear();
  await waitFor(() => expect(main().queryByRole('button', { name: 'Conecte esta carteira para migrar' })).not.toBeNull());
  fireEvent.click(main().getByRole('button', { name: 'Conecte esta carteira para migrar' }));
  expect(ser([lookup, panel, h.account.mock.calls.length])).toBe(ser(['Consulte quanto você pode migrar', 'Sua migração', 1]));
});

test('App: a first visit opens with the bookmark invite above main; Entendi dismisses it without moving focus', () => {
  localStorage.clear();
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const first = document.querySelector('.app')?.firstElementChild;
  const name = first?.querySelector('h2')?.textContent;
  fireEvent.click(screen.getByRole('button', { name: 'Entendi' }));
  expect(ser([first?.className, name, document.querySelector('.app')?.firstElementChild?.tagName, document.activeElement?.tagName])).toBe(
    ser(['callout callout-info bookmark', 'Primeira vez aqui? Salve este site nos favoritos.', 'MAIN', 'BODY']),
  );
});

test('App connected as MB Cold 1 shows Sua migração for MB', async () => {
  renderWithWagmi(<App />, { state: MB_STATE, connected: MB, files: FILES });
  await waitFor(() => expect(screenHeading()).toBe('Sua migração'));
  expect(ser([document.querySelector('main .mono')?.textContent, main().queryByRole('textbox')])).toBe(ser([MB, null]));
});

test('App with the wallet disconnected shows Screen 1; a pasted address is read-only and a connect clears it', async () => {
  const { config } = renderWithWagmi(<App />, { state: MB_STATE, connected: MB, files: FILES, features: { defaultConnected: false, reconnect: false } });
  h.connect = async () => void (await connect(config, { connector: config.connectors[0]! }));
  const screen1 = main().queryByRole('heading', { level: 1 })?.textContent;
  toLookup();
  fireEvent.change(main().queryByRole('textbox', { name: 'Endereço da carteira' })!, { target: { value: NON_HOLDER } });
  fireEvent.click(main().queryByRole('button', { name: 'Consultar endereço' })!);
  const readOnly = [screenHeading(), document.querySelector('main .mono')?.textContent];
  await waitFor(() => expect(screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent).toBe('Endereço fora do snapshot'));
  const noCta = main().queryByRole('button', { name: 'Conecte esta carteira para migrar' }) === null;
  await waitFor(() => expect(document.querySelector('.header-actions > button:last-child')?.textContent).toBe('Conectar carteira'));
  fireEvent.click(document.querySelector('.header-actions > button:last-child')!);
  await waitFor(() => expect(screenHeading()).toBe('Sua migração'));
  expect(ser([screen1, readOnly, noCta, document.querySelector('main .mono')?.textContent])).toBe(ser(['Migrator WBX', ['Consulta de endereço', NON_HOLDER], true, MB]));
});

test('App shows Você cancelou na carteira under the lookup heading when the connect is rejected', async () => {
  h.connect = () => Promise.reject(new UserRejectedRequestError(new Error('User rejected the request.')));
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  toLookup();
  const b = main().queryByRole('button', { name: 'Conectar carteira' });
  if (b) fireEvent.click(b);
  await waitFor(() => expect(screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent).toBe('Você cancelou na carteira'));
  expect(document.querySelector('main h1')?.nextElementSibling?.getAttribute('role')).toBe('alert');
});

test('App shows a header connect rejection on Screen 2 and clears it on the next lookup', async () => {
  h.connect = () => Promise.reject(new UserRejectedRequestError(new Error('User rejected the request.')));
  renderWithWagmi(<App />, { state: MB_STATE, files: FILES });
  toLookup();
  fireEvent.change(main().queryByRole('textbox', { name: 'Endereço da carteira' })!, { target: { value: MB } });
  fireEvent.click(main().queryByRole('button', { name: 'Consultar endereço' })!);
  await waitFor(() => expect(document.querySelector('.header-actions > button:last-child')?.textContent).toBe('Conectar carteira'));
  fireEvent.click(document.querySelector('.header-actions > button:last-child')!);
  await waitFor(() => expect(document.querySelector('main .screen-heading')?.nextElementSibling?.textContent?.startsWith('Você cancelou na carteira')).toBe(true));
  fireEvent.click(main().queryByRole('button', { name: 'Consultar outro endereço' })!);
  expect(screen.queryByText('Você cancelou na carteira')).toBeNull();
});

test('App renders the wrong-network guard between the Header and main', async () => {
  renderWithWagmi(<App />, { state: MB_STATE, connected: MB, files: FILES, chains: [mainnet, foundry] });
  await waitFor(() => expect(screen.queryByText('Rede errada')).not.toBeNull());
  const guard = screen.queryByText('Rede errada')?.closest('[role="alert"]')?.parentElement;
  expect(ser([guard?.parentElement?.className, guard?.parentElement?.previousElementSibling?.tagName, guard?.previousElementSibling === null, guard?.nextElementSibling?.tagName])).toBe(
    ser(['app', 'HEADER', true, 'MAIN']),
  );
});

const MB_CAP = 5125489957554348246791014000n;
const FULL = () => ({ root: BUILD.root, old: { [MB.toLowerCase()]: MB_CAP } });
const APPROVE = 'Aprovar 5.125.489.957,55 WBX';
const MIGRATE = 'Migrar 5.125.489.957,55 WBX';
const trackRows = () => [...document.querySelectorAll('main ul[aria-live="polite"] > li')].map((li) => [li.querySelector('span')?.textContent, li.querySelector('.badge')?.textContent]);
const enabled = (name: string) => {
  const b = main().queryByRole('button', { name }) as HTMLButtonElement | null;
  return b !== null && !b.disabled;
};

test('App in EN formats amounts in en: Migratable now 5,125,489,957.55 WBX', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  press('EN');
  await waitFor(() => expect(screen.queryByText('Migratable now')).not.toBeNull());
  expect(screen.queryByText('Migratable now')?.nextElementSibling?.textContent).toBe('5,125,489,957.55 WBX');
});

test('App: a sent approve opens Screen 3 with focus on its heading; Back returns to Screen 2 and a sent migrate shows 2 rows and the success card', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await unlock(APPROVE);
  fireEvent.click(main().queryByRole('button', { name: APPROVE })!);
  await waitFor(() => expect(ser(trackRows())).toBe(ser([['Aprovação', '✓ Confirmada']])));
  const first = [screenHeading(), document.activeElement?.textContent, loadTx(BUILD.chainId, MB)];
  fireEvent.click(main().queryByRole('button', { name: 'Voltar ao painel' })!);
  const panel = screenHeading();
  await unlock(MIGRATE);
  fireEvent.click(main().queryByRole('button', { name: MIGRATE })!);
  await waitFor(() => expect(screen.queryByText('Migração concluída')).not.toBeNull());
  expect(ser([first, panel, trackRows(), screen.queryByText('Retomamos', { exact: false })])).toBe(
    ser([['Acompanhamento', 'Acompanhamento', []], 'Sua migração', [['Aprovação', '✓ Confirmada'], ['Migração', '✓ Confirmada']], null]),
  );
});

test('App: a returning wallet that settles reconnecting → connected on load shows Screen 2 without moving focus; a later screen change still focuses (WR-01)', async () => {
  c.restored = true;
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  const first = [screenHeading(), document.activeElement?.tagName];
  await unlock(APPROVE);
  const settled = [screenHeading(), document.activeElement?.tagName];
  fireEvent.click(main().queryByRole('button', { name: APPROVE })!);
  await waitFor(() => expect(screenHeading()).toBe('Acompanhamento'));
  expect(ser([first, settled, document.activeElement?.textContent])).toBe(ser([['Migrator WBX', 'BODY'], ['Sua migração', 'BODY'], 'Acompanhamento']));
});

test('App: an approve the wallet lowered to 400 confirms on Screen 3, and Back shows allowanceLow with Migrar 400 WBX (WR-02)', async () => {
  renderWithWagmi(<App />, { state: { ...FULL(), approveOverride: 400n * 10n ** 18n }, connected: MB, files: FILES });
  await unlock(APPROVE);
  fireEvent.click(main().queryByRole('button', { name: APPROVE })!);
  await waitFor(() => expect(ser(trackRows())).toBe(ser([['Aprovação', '✓ Confirmada']])));
  fireEvent.click(main().queryByRole('button', { name: 'Voltar ao painel' })!);
  await waitFor(() => expect(screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent).toBe('A aprovação ficou menor que a quantidade'));
  expect(ser([screen.queryByRole('alert')?.querySelector('p')?.textContent, main().queryByRole('button', { name: 'Migrar 400 WBX' }) !== null])).toBe(
    ser(['Sua carteira aprovou 400 WBX, menos que os 5.125.489.957,55 WBX pedidos.', true]),
  );
});

test('App: mounting with a stored pending entry for the connected account resumes on Screen 3 with the resumed note', async () => {
  saveTx(BUILD.chainId, MB, [{ step: 'approve', kind: 'tx', id: hash(0x200), amount: MB_CAP.toString(), at: Date.now() }]);
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await waitFor(() => expect(screenHeading()).toBe('Acompanhamento'));
  expect(ser([trackRows(), screen.queryByText('Retomamos o acompanhamento de uma transação enviada antes de recarregar a página.') !== null])).toBe(
    ser([[['Aprovação', '↻ Pendente na rede']], true]),
  );
});

test('App: a replacement reported on Screen 3 updates the row in place and tracks the new hash to its receipt', async () => {
  saveTx(BUILD.chainId, MB, [{ step: 'approve', kind: 'tx', id: hash(0x200), amount: MB_CAP.toString(), at: Date.now() }]);
  const old = BUILD.oldToken.toLowerCase();
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [BUILD.migrator, MB_CAP] });
  renderWithWagmi(<App />, { state: { ...FULL(), sent: [{ from: MB.toLowerCase(), to: old, data }] }, connected: MB, files: FILES });
  await waitFor(() => expect(r.onReplaced).not.toBeNull());
  act(() => r.onReplaced!({ reason: 'repriced', transaction: { hash: hash(0x100) } }));
  await waitFor(() => expect(ser(trackRows())).toBe(ser([['Aprovação', '✓ Confirmada']])));
  expect(ser([screen.queryByText(`A carteira substituiu esta transação. Acompanhando a nova: ${hash(0x100)}`) !== null, loadTx(BUILD.chainId, MB)])).toBe(ser([true, []]));
});

test('App: a reverted approve shows Falhou on Screen 3 and the alert action returns to the panel', async () => {
  renderWithWagmi(<App />, { state: { ...FULL(), receiptStatus: 0 }, connected: MB, files: FILES });
  await unlock(APPROVE);
  fireEvent.click(main().queryByRole('button', { name: APPROVE })!);
  await waitFor(() => expect(ser(trackRows())).toBe(ser([['Aprovação', '✕ Falhou']])));
  fireEvent.click(screen.queryByRole('alert')!.querySelector('button')!);
  expect(screenHeading()).toBe('Sua migração');
});

test('main.tsx mounts App into #root', async () => {
  vi.stubGlobal('fetch', jsonRpcFetch(fakeRpc({ root: BUILD.root })));
  document.body.innerHTML = '<div id="root"></div>';
  await act(() => import('./main.tsx'));
  expect(screen.queryByRole('heading', { name: 'Migrator WBX' })).not.toBeNull();
});
