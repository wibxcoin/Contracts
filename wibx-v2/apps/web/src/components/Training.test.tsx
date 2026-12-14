import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { compareShots, isLedger, REHEARSAL } from '../rehearsal.ts';
import { WALLETS, type WalletId } from '../wallets.ts';
import { Training } from './Training.tsx';

afterEach(cleanup);

const spies = { exit: vi.fn(), done: vi.fn() };
function Host({ wallet: w }: { wallet: WalletId }) {
  const [wallet, setWallet] = useState(w);
  const [moment, setMoment] = useState(0);
  return <Training wallet={wallet} moment={moment} onWallet={setWallet} onMoment={setMoment} onExit={spies.exit} onDone={spies.done} />;
}
const h1 = () => screen.getByRole('heading', { level: 1 }).textContent;
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const open = () => document.querySelectorAll('details').forEach((d) => (d.open = true));

test('Training: MetaMask has four moments, one per screen; previous leaves from the first; the last ends it', () => {
  render(<Host wallet="metamask" />);
  const first = [h1(), document.querySelector('.eyebrow')?.textContent, document.querySelector('.mode')?.className];
  click('← Anterior');
  const exits = spies.exit.mock.calls.length;
  click('Próximo: aprovar');
  const second = h1();
  click('← Anterior');
  const back = h1();
  ['Próximo: aprovar', 'Próximo: migrar', 'Próximo: ver o WBX novo'].forEach(click);
  const last = h1();
  click('Terminar o treino');
  expect([first, exits, second, back, last, spies.done.mock.calls.length]).toEqual([
    ['Conectar a carteira', 'Treino · momento 1 de 4 · MetaMask', 'mode mode-training'],
    1,
    'Confirmação 1: aprovar',
    'Conectar a carteira',
    'Ver o WBX novo',
    1,
  ]);
});

test('Training: a device shows its own numbered screens, with the MetaMask window collapsed; a wallet with fewer moments never overflows', () => {
  render(<Host wallet="ledger-flex" />);
  const prepare = h1();
  click('Próximo: conectar');
  const connect = [screen.queryByText('Neste momento o aparelho não pede nada.') !== null, document.querySelectorAll('.device-shots').length];
  click('Próximo: aprovar');
  const own = [...document.querySelectorAll('.device-shots img')].map((x) => x.getAttribute('src'));
  const collapsed = (document.querySelector('.training details') as HTMLDetailsElement).open;
  const numbered = document.querySelector('.device-shots figcaption')?.textContent?.startsWith('1. ');
  click('Próximo: migrar');
  click('Próximo: ver o WBX novo');
  open();
  click(/Trezor Safe 3/);
  expect([prepare, connect, own, collapsed, numbered, h1(), document.querySelector('.eyebrow')?.textContent]).toEqual([
    'Preparar a Ledger',
    [true, 0],
    REHEARSAL['ledger-flex'][2]!.screens!.map(([f]) => `/guia/img/${f}.png`),
    false,
    true,
    'Ver o WBX novo',
    'Treino · momento 4 de 4 · Trezor Safe 3',
  ]);
});

test('Training: every moment of every wallet renders and names no real action', () => {
  for (const { id } of WALLETS)
    REHEARSAL[id].forEach((_, moment) => {
      render(<Training wallet={id} moment={moment} onWallet={vi.fn()} onMoment={vi.fn()} onExit={vi.fn()} onDone={vi.fn()} />);
      expect([document.querySelectorAll('.btn-primary, .btn-send, input').length, [...document.images].every((x) => x.alt !== '')]).toEqual([0, true]);
      cleanup();
    });
});

test('Training: the Nano prepares with the drawn blind-signing steps; the Flex with its own touch screens', () => {
  const prepare = (wallet: WalletId) => {
    render(<Training wallet={wallet} moment={0} onWallet={vi.fn()} onMoment={vi.fn()} onExit={vi.fn()} onDone={vi.fn()} />);
    const grid = document.querySelector('.training > div')!;
    const figures = [...grid.querySelectorAll('figure')];
    const out = [
      grid.className,
      figures.map((f) => f.className),
      figures.map((f) => f.querySelector('img')!.getAttribute('src')),
      figures.every((f, i) => f.querySelector('figcaption')!.textContent!.startsWith(`${i + 1}. `)),
      document.querySelectorAll('.is-art').length > 0,
    ];
    cleanup();
    return out;
  };
  const nano = ['1-open', '2-settings', '3-off', '4-on', '5-forgot'].map((s) => `/guia/img/ledger-nano/blind-${s}.png`);
  const flex = ['01-home', '02-settings-blind-off', '08-settings-blind-on', '07-claim-blind-off'].map((s) => `/guia/img/ledger-flex/${s}.png`);
  expect([prepare('ledger-nano'), prepare('ledger-flex')]).toEqual([
    ['device-shots is-art', Array(5).fill('shot is-art'), nano, true, true],
    ['device-shots is-touch', Array(4).fill('shot is-device'), flex, true, false],
  ]);
});

test('the training shows every wallet screen on disk, and only those; every wallet rehearses both requests, with a screen to compare when it has any', () => {
  const img = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../docs/guia-migracao/img');
  const disk = readdirSync(img, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.png'));
  const shown = WALLETS.flatMap(({ id }) => REHEARSAL[id].flatMap((m) => [...(m.screens ?? []).map(([f]) => `${f}.png`), ...(m.metamask ? [`${m.metamask}.png`] : [])]));
  expect([...new Set(shown)].sort()).toEqual(disk.sort());
  for (const { id } of WALLETS) for (const request of ['approve', 'claim'] as const) expect([id, request, compareShots(id, request).length > 0]).toEqual([id, request, id !== 'other']);
});

// Every Ledger model has blind-signing steps (BLIND), and every wallet with a `prepare` moment is one of them: a new
// model without its steps fails here instead of losing the Gate card.
test('blind-signing steps exist for exactly the Ledger models', () => {
  expect(WALLETS.filter((w) => isLedger(w.id)).map((w) => w.id)).toEqual(WALLETS.filter((w) => w.brand === 'Ledger').map((w) => w.id));
  for (const w of WALLETS) expect(REHEARSAL[w.id].some((m) => m.id === 'prepare')).toBe(isLedger(w.id));
});
