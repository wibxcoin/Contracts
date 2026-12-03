import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { encodeFunctionData, erc20Abi, ProviderDisconnectedError, UserRejectedRequestError } from 'viem';
import { foundry, mainnet } from 'viem/chains';
import { connect, disconnect } from 'wagmi/actions';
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
beforeEach(() => {
  localStorage.setItem(BOOKMARK_KEY, '1');
  window.history.replaceState(null, '', '/');
});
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
const FILES = { '/proofs/8c.json': SHARD_8C, '/proofs/f3.json': SHARD_F3 };
const MB_STATE = { root: BUILD.root, old: { [MB.toLowerCase()]: 1n } };
const main = () => within(document.querySelector('main')!);
const visible = () => [...document.querySelectorAll('main .screen-heading')].find((x) => !x.closest('[hidden]'));
const screenHeading = () => visible()?.textContent;
const at = () => [screenHeading(), document.activeElement === visible()];
const click = (name: string | RegExp) => fireEvent.click(main().getByRole('button', { name }));

test('App opens on the question of the start screen', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(screen.queryByRole('heading', { name: 'Onde está o seu WBX hoje?' })).not.toBeNull();
});

// [group name, PT aria-pressed, EN aria-pressed]
const toggle = () => {
  const g = document.querySelector('.lang-toggle');
  return [g?.getAttribute('aria-label'), ...[...(g?.querySelectorAll('button') ?? [])].map((b) => b.getAttribute('aria-pressed'))];
};
// From the start screen to the three doors.
const toDoors = (wallet = /^MetaMask/) => {
  click(/^Na minha própria carteira/);
  click(wallet);
};
const toLookup = (a: string) => {
  click('Consultar um endereço');
  fireEvent.change(main().getByRole('textbox', { name: 'Endereço da carteira' }), { target: { value: a } });
  click('Consultar endereço');
};
// From the amount to the wallet confirmation.
const confirm = async (name: string) => {
  await waitFor(() => expect(main().queryByRole('button', { name: /^Continuar com/ })).not.toBeNull());
  click(/^Continuar com/);
  await unlock(name);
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
  expect(ser([document.documentElement.lang, document.title, document.querySelector('main h2')?.textContent, toggle()])).toBe(
    ser(['en', 'Wibx Migration', 'Where is your WBX today?', ['Language', 'false', 'true']]),
  );
});

test('App PT after EN restores pt-BR, and a remount starts in pt-BR again (not persisted)', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  press('EN');
  press('PT');
  const back = [document.documentElement.lang, document.title, document.querySelector('main h2')?.textContent];
  press('EN');
  cleanup();
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(ser([back, document.documentElement.lang, document.title, document.querySelector('main h2')?.textContent, toggle()])).toBe(
    ser([['pt-BR', 'Migração Wibx', 'Onde está o seu WBX hoje?'], 'pt-BR', 'Migração Wibx', 'Onde está o seu WBX hoje?', ['Idioma', 'true', 'false']]),
  );
});

test('App starts on Screen 1 without moving focus', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  expect(ser([screenHeading(), screen.queryByRole('textbox'), document.activeElement?.tagName])).toBe(ser(['WBX Migrator', null, 'BODY']));
});

test('App keeps focus on body when Screen 1 re-renders without a screen change (language switch)', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  press('EN');
  press('PT');
  expect(ser([document.activeElement?.tagName, screenHeading()])).toBe(ser(['BODY', 'WBX Migrator']));
});

test('App renders the fork banner and the header bar before the .app column, not inside it', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const app = document.querySelector('.app');
  const kids = [...(app?.parentElement?.children ?? [])].map((e) => e.tagName + (e.className ? `.${e.className}` : ''));
  const noneInside = document.querySelector('.app .site-header, .app .fork-banner') === null;
  expect(ser([kids, app?.firstElementChild?.tagName, noneInside])).toBe(ser([['P.fork-banner', 'P.site-id', 'HEADER.site-header', 'DIV.app', 'FOOTER.site-footer'], 'MAIN', true]));
});

test('App: the footer has its links, the one line of safety and the disclaimer', () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const footer = document.querySelector('footer')!;
  expect(ser([[...footer.querySelectorAll('a')].map((a) => a.getAttribute('href')), footer.textContent?.includes('Nunca pedimos sua frase de recuperação nem sua chave privada.'), !!footer.querySelector('.disclaimer')])).toBe(
    ser([['/verificar/', '/#ensaio'], true, true]),
  );
});

test('App: the root warning shows on every screen when the contract root differs', async () => {
  renderWithWagmi(<App />, { state: { root: `0x${'1'.repeat(64)}` } });
  await waitFor(() => expect(screen.queryByRole('alert')?.className).toContain('root-warning'));
  toDoors();
  expect(document.querySelectorAll('.root-warning').length).toBe(1);
});

test('App journey: start, wallet and model, three doors, training, lookup and gate, each focusing its heading; only the gate connects', async () => {
  renderWithWagmi(<App />, { state: MB_STATE, files: FILES });
  const connects = () => screen.queryAllByRole('button', { name: /^Conect/ }).length;
  const got: unknown[] = [];
  click(/^Na minha própria carteira/);
  got.push(at());
  click(/^Ledger/);
  click(/^Flex/);
  got.push([...at(), main().queryByRole('button', { name: '← Trocar de carteira (Ledger Flex / Stax)' }) !== null, connects()]);
  click('Começar o treino');
  got.push([...at(), connects()]);
  for (const x of ['conectar', 'aprovar', 'migrar', 'ver o WBX novo']) click(`Próximo: ${x}`);
  got.push(at());
  click('Terminar o treino');
  got.push([...at(), main().queryByText('✓ Treino visto') !== null]);
  toLookup(MB);
  got.push(at());
  await waitFor(() => expect(main().queryByText('Este endereço pode migrar agora')).not.toBeNull());
  got.push(connects());
  click('Voltar e escolher o próximo passo');
  click('Ir para a migração');
  got.push([...at(), connects()]);
  click('← Ainda não, voltar');
  click(/^← Trocar de carteira/);
  click('← Voltar');
  got.push(at());
  expect(got).toEqual([
    ['Qual carteira você usa?', true],
    ['O que você quer fazer agora?', true, true, 0],
    ['Preparar a Ledger', true, 0],
    ['Ver o WBX novo', true],
    ['O que você quer fazer agora?', true, true],
    ['Quanto você pode migrar?', true],
    0,
    ['Daqui em diante é de verdade', true, 1],
    ['WBX Migrator', true],
  ]);
});

test('App: the browser Back and Forward move between screens and keep the wallet chosen; a reload keeps the screen; a history entry without a screen changes nothing', async () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  toDoors(/^Outra carteira/);
  click('Começar o treino');
  click('Próximo: aprovar');
  act(() => window.history.back());
  await waitFor(() => expect(screenHeading()).toBe('Conectar a carteira'));
  act(() => window.history.back());
  await waitFor(() => expect(screenHeading()).toBe('O que você quer fazer agora?'));
  act(() => window.history.back());
  await waitFor(() => expect(screenHeading()).toBe('Qual carteira você usa?'));
  act(() => window.history.forward());
  await waitFor(() => expect(main().queryByRole('button', { name: '← Trocar de carteira (Outra carteira)' })).not.toBeNull());
  cleanup();
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const reloaded = screenHeading();
  window.history.replaceState(null, '', '/');
  fireEvent(window, new PopStateEvent('popstate'));
  expect([reloaded, screenHeading()]).toEqual(['O que você quer fazer agora?', 'O que você quer fazer agora?']);
});

test('App: Ajuda opens over any screen and gives the same point back; from it the training opens', async () => {
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  toDoors();
  click('Começar o treino');
  click('Próximo: aprovar');
  const help = () => fireEvent.click(screen.getByRole('button', { name: 'Ajuda' }));
  help();
  help(); // already open: stays
  const open = [...at(), document.querySelectorAll('main .never, main .official, main .glossary').length];
  click('← Voltar para onde eu estava');
  await waitFor(() => expect(screenHeading()).toBe('Confirmação 1: aprovar'));
  help();
  click('Abrir o treino com as telas');
  const train = at();
  click('Sair do treino');
  expect([open, train, screenHeading()]).toEqual([['Ajuda', true, 3], ['Conectar a carteira', true], 'O que você quer fazer agora?']);
});

test('App: the footer link (#ensaio) opens the training over the panel, focuses it, clears the hash and gives the typed amount back', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await waitFor(() => expect(main().queryByRole('textbox')).not.toBeNull());
  fireEvent.change(main().getByRole('textbox'), { target: { value: '12' } });
  window.history.replaceState(window.history.state, '', '/#other');
  fireEvent(window, new Event('hashchange'));
  const other = document.querySelector('.mode-training');
  window.history.replaceState(window.history.state, '', '/#ensaio');
  fireEvent(window, new Event('hashchange'));
  await waitFor(() => expect(at()).toEqual(['Conectar a carteira', true]));
  const hash = window.location.hash;
  for (const x of ['aprovar', 'migrar', 'ver o WBX novo']) click(`Próximo: ${x}`);
  document.querySelectorAll('details').forEach((d) => (d.open = true));
  click(/^Ledger Nano/);
  const eyebrow = document.querySelector('.eyebrow.is-training')?.textContent;
  click('Próximo: ver o WBX novo');
  click('Terminar o treino');
  expect(ser([other, hash, eyebrow, screenHeading(), (main().getByRole('textbox') as HTMLInputElement).value])).toBe(
    ser([null, '', 'Treino · momento 4 de 5 · Ledger Nano S Plus / Nano X', 'Você pode migrar 5.125.489.957,55 WBX', '12']),
  );
});

test('App: a page opened at /#ensaio keeps the training when the stored wallet is restored', async () => {
  c.restored = true;
  window.history.replaceState(null, '', '/#ensaio');
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Carteira conectada/ })).not.toBeNull());
  expect(ser([screenHeading(), window.location.hash])).toBe(ser(['Conectar a carteira', '']));
});

test('App: Ajuda over a confirmation gives it back with the boxes ticked; the wallet can change there; Back returns to the amount', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await confirm(APPROVE);
  fireEvent.click(screen.getByRole('button', { name: 'Ajuda' }));
  click('← Voltar para onde eu estava');
  await waitFor(() => expect(screenHeading()).toBe(APPROVE));
  const kept = enabled(APPROVE);
  document.querySelectorAll('details').forEach((d) => (d.open = true));
  click(/^Trezor Safe 5/);
  const shot = document.querySelector('.device-shots img')?.getAttribute('src')?.startsWith('/guia/img/trezor-safe5/');
  act(() => window.history.back());
  await waitFor(() => expect(main().queryByRole('button', { name: /^Continuar com/ })).not.toBeNull());
  expect([kept, shot, screenHeading()]).toEqual([true, true, 'Você pode migrar 5.125.489.957,55 WBX']);
});

test('App: after a migration, Consultar outro endereço goes to the lookup; the gate takes the connected wallet back to its panel', async () => {
  h.connect = vi.fn(async () => {});
  renderWithWagmi(<App />, { state: { ...FULL(), allowance: { [MB.toLowerCase()]: MB_CAP } }, connected: MB, files: FILES });
  await waitFor(() => expect(main().queryByRole('button', { name: 'Continuar para a confirmação 2' })).not.toBeNull());
  click('Continuar para a confirmação 2');
  await unlock(MIGRATE);
  click(MIGRATE);
  await waitFor(() => expect(screen.queryByText('Tem outra carteira com WBX antigo?')).not.toBeNull());
  click('Consultar outro endereço');
  const lookup = screenHeading();
  click('Sair da consulta');
  click('Ir para a migração');
  click('Continuar com a carteira conectada');
  expect([lookup, at(), vi.mocked(h.connect).mock.calls.length]).toEqual(['Quanto você pode migrar?', ['Migração concluída', true], 0]);
});

test('App: a first visit ends the start screen with the bookmark invite; Entendi dismisses it without moving focus', () => {
  localStorage.clear();
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  const name = document.querySelector('main .bookmark h2')?.textContent;
  click('Entendi');
  expect(ser([name, document.querySelector('.bookmark'), document.activeElement?.tagName])).toBe(ser(['Primeira vez aqui? Salve este site nos favoritos.', null, 'BODY']));
});

test('App connected without old WBX takes the screen, still showing the account in full, with no amount field', async () => {
  renderWithWagmi(<App />, { state: { ...MB_STATE, old: {} }, connected: MB, files: FILES });
  await waitFor(() => expect(screenHeading()).toBe('Sem WBX antigo nesta carteira'));
  expect(ser([[...document.querySelectorAll('main .mono')].some((x) => x.textContent === MB), main().queryByRole('textbox')])).toBe(ser([true, null]));
});

test('App: a pasted address is read-only; connecting at the gate opens the panel of the connected wallet, focused; disconnecting returns to the gate', async () => {
  const { config } = renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES, features: { defaultConnected: false, reconnect: false } });
  h.connect = async () => void (await connect(config, { connector: config.connectors[0]! }));
  toDoors();
  toLookup(NON_HOLDER);
  await waitFor(() => expect(screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent).toBe('Endereço fora do snapshot'));
  click('Sair da consulta');
  click('Ir para a migração');
  click('Conectar carteira');
  await waitFor(() => expect(screenHeading()).toBe('Você pode migrar 5.125.489.957,55 WBX'));
  const panel = [[...document.querySelectorAll('main .mono')].some((x) => x.textContent === MB), document.activeElement?.className];
  await act(() => disconnect(config));
  await waitFor(() => expect(screenHeading()).toBe('Daqui em diante é de verdade'));
  expect(panel).toEqual([true, 'screen-heading']);
});

test('App shows Você cancelou na carteira above the connect button when the connect is rejected, cleared when the gate opens again', async () => {
  h.connect = () => Promise.reject(new UserRejectedRequestError(new Error('User rejected the request.')));
  renderWithWagmi(<App />, { state: { root: BUILD.root } });
  toDoors();
  click('Ir para a migração');
  await waitFor(() => expect(enabled('Conectar carteira')).toBe(true));
  click('Conectar carteira');
  await waitFor(() => expect(screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent).toBe('Você cancelou na carteira'));
  click('← Ainda não, voltar');
  click('Ir para a migração');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('App: Conectar de novo, after the wallet drops the site, disconnects and returns to the gate', async () => {
  h.account.mockRejectedValueOnce(new ProviderDisconnectedError(new Error('disconnected')));
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await waitFor(() => expect(main().queryByRole('textbox')).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: /^Carteira conectada/ }));
  await waitFor(() => expect(screenHeading()).toBe('A carteira se desconectou deste site'));
  click('Conectar de novo');
  await waitFor(() => expect(screenHeading()).toBe('Daqui em diante é de verdade'));
});

test('App renders the wrong-network guard on the migration, above the panel, and not over the other places', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES, chains: [mainnet, foundry] });
  await waitFor(() => expect(screen.queryByText('Rede errada')).not.toBeNull());
  const alert = screen.getByText('Rede errada').closest('[role="alert"]')!;
  const before = !!(alert.compareDocumentPosition(document.querySelector('main .mode-real')!) & Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(screen.getByRole('button', { name: 'Ajuda' }));
  expect([before, alert.closest('[hidden]') !== null]).toEqual([true, true]);
});

const MB_CAP = 5125489957554348246791014000n;
const FULL = () => ({ root: BUILD.root, old: { [MB.toLowerCase()]: MB_CAP } });
const APPROVE = 'Aprovar 5.125.489.957,55 WBX';
const MIGRATE = 'Migrar 5.125.489.957,55 WBX';
const trackRows = () => [...document.querySelectorAll('main .tracking ul > li')].map((li) => [li.querySelector('span')?.textContent, li.querySelector('.badge')?.textContent]);
const enabled = (name: string) => {
  const b = main().queryByRole('button', { name }) as HTMLButtonElement | null;
  return b !== null && !b.disabled;
};

test('App in EN formats amounts in en: Migratable now 5,125,489,957.55 WBX', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  press('EN');
  await waitFor(() => expect(screen.queryByText('Migratable now')).not.toBeNull());
  expect(screen.queryByText('Migratable now')?.nextElementSibling?.textContent).toBe('5,125,489,957.55');
});

test('App: a sent approve opens Screen 3 focused; confirmation 2 is focused even with the step unchanged; a sent migrate shows 2 rows and the success screen', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await confirm(APPROVE);
  click(APPROVE);
  await waitFor(() => expect(screenHeading()).toBe('Metade feita. Falta migrar.'));
  const first = [at(), trackRows(), loadTx(BUILD.chainId, MB)];
  click('Continuar para a confirmação 2');
  await unlock(MIGRATE);
  const second = at();
  click(MIGRATE);
  await waitFor(() => expect(screenHeading()).toBe('Migração concluída'));
  expect(ser([first, second, trackRows()])).toBe(
    ser([[['Metade feita. Falta migrar.', true], [['Aprovação', '✓ Confirmada']], []], [MIGRATE, true], [['Aprovação', '✓ Confirmada'], ['Migração', '✓ Confirmada']]]),
  );
});

test('App: a transaction sent while Ajuda is open brings the tracking to the front', async () => {
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await confirm(APPROVE);
  click(APPROVE);
  fireEvent.click(screen.getByRole('button', { name: 'Ajuda' }));
  await waitFor(() => expect(screenHeading()).toBe('Metade feita. Falta migrar.'));
});

test('App: a returning wallet that settles reconnecting → connected on load shows Screen 2 without moving focus; a later screen change still focuses (WR-01)', async () => {
  c.restored = true;
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  const first = [screenHeading(), document.activeElement?.tagName];
  await waitFor(() => expect(main().queryByRole('textbox')).not.toBeNull());
  const settled = [screenHeading(), document.activeElement?.tagName];
  click(/^Continuar com/);
  expect(ser([first, settled, at()])).toBe(ser([['WBX Migrator', 'BODY'], ['Você pode migrar 5.125.489.957,55 WBX', 'BODY'], [APPROVE, true]]));
});

test('App: a reload keeps the screen when the wallet is restored: the lookup stays, the migration comes back, with no focus moved', async () => {
  const got = [];
  for (const view of ['lookup', 'real']) {
    c.restored = true;
    window.history.replaceState({ nav: { view } }, '', '/');
    renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
    await waitFor(() => expect(document.querySelector('main input[inputmode]')).not.toBeNull());
    got.push([screenHeading(), document.activeElement?.tagName]);
    cleanup();
  }
  expect(got).toEqual([['Quanto você pode migrar?', 'BODY'], ['Você pode migrar 5.125.489.957,55 WBX', 'BODY']]);
});

test('App: an approve the wallet lowered to 400 confirms on Screen 3, and going on shows allowanceLow with Migrar 400 WBX (WR-02)', async () => {
  renderWithWagmi(<App />, { state: { ...FULL(), approveOverride: 400n * 10n ** 18n }, connected: MB, files: FILES });
  await confirm(APPROVE);
  click(APPROVE);
  await waitFor(() => expect(ser(trackRows())).toBe(ser([['Aprovação', '✓ Confirmada']])));
  click('Continuar para a confirmação 2');
  await waitFor(() => expect(screenHeading()).toBe('A aprovação ficou menor que a quantidade'));
  const body = screen.getByRole('alert').querySelector('p')?.textContent;
  click('Migrar 400 WBX');
  await unlock('Migrar 400 WBX');
  expect(body).toBe('Sua carteira aprovou 400 WBX, menos que os 5.125.489.957,55 WBX pedidos.');
});

test('App: mounting with a stored pending entry for the connected account resumes on Screen 3 with the resumed note', async () => {
  saveTx(BUILD.chainId, MB, [{ step: 'approve', kind: 'tx', id: hash(0x200), amount: MB_CAP.toString(), at: Date.now() }]);
  renderWithWagmi(<App />, { state: FULL(), connected: MB, files: FILES });
  await waitFor(() => expect(screenHeading()).toBe('Aprovação enviada'));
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
  await confirm(APPROVE);
  click(APPROVE);
  await waitFor(() => expect(ser(trackRows())).toBe(ser([['Aprovação', '✕ Falhou']])));
  fireEvent.click(screen.queryByRole('alert')!.querySelector('button')!);
  // The harness applies the approve whatever the receipt says: the panel re-reads the chain, and finds it.
  await waitFor(() => expect(at()).toEqual(['Você já aprovou 5.125.489.957,55 WBX', true]));
});

test('main.tsx mounts App into #root', async () => {
  vi.stubGlobal('fetch', jsonRpcFetch(fakeRpc({ root: BUILD.root })));
  document.body.innerHTML = '<div id="root"></div>';
  await act(() => import('./main.tsx'));
  expect(screen.queryByRole('heading', { name: 'Onde está o seu WBX hoje?' })).not.toBeNull();
});
