import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import type { Key } from '../i18n.ts';
import { ser } from '../test/rpc.ts';
import { REHEARSAL, stepAt } from '../rehearsal.ts';
import { WALLETS, type WalletId } from '../wallets.ts';
import { Prepare } from './Prepare.tsx';
import { Rehearsal } from './Rehearsal.tsx';

afterEach(cleanup);

const noop = () => {};
function Host({ alert }: { alert?: boolean }) {
  const [wallet, setWallet] = useState<WalletId>('metamask');
  const [checked, setChecked] = useState<Key[]>([]);
  return <Prepare wallet={wallet} onWallet={setWallet} checked={checked} onChecked={setChecked} onRehearse={noop} onNext={noop} onBack={noop} alert={alert ? { k: 'rejected' } : null} />;
}
const card = (name: RegExp) => screen.getByRole('button', { name });
const checks = () => screen.getAllByRole('checkbox').length;

test('Prepare: Ledger and Trezor open their two models; the brand keeps the model already chosen', () => {
  render(<Host alert />);
  const radios = () => (screen.queryAllByRole('radio') as HTMLInputElement[]).map((r) => [r.parentElement?.querySelector('strong')?.textContent, r.checked]);
  const start = [radios(), card(/^MetaMask/).getAttribute('aria-expanded'), checks()];
  fireEvent.click(card(/^Ledger/));
  const ledger = [radios(), card(/^Ledger/).getAttribute('aria-expanded'), checks()];
  fireEvent.click(screen.getByRole('radio', { name: /^Flex/ }));
  fireEvent.click(card(/^Ledger/));
  const flex = radios();
  fireEvent.click(card(/^Trezor/));
  expect(ser([start, ledger, flex, radios(), checks(), screen.getByRole('heading', { level: 1 }).nextElementSibling?.getAttribute('role')])).toBe(
    ser([
      [[], null, 3],
      [[['Nano S Plus / Nano X', true], ['Flex / Stax', false]], 'true', 5],
      [['Nano S Plus / Nano X', false], ['Flex / Stax', true]],
      [['Safe 3', true], ['Safe 5', false]],
      4,
      'alert',
    ]),
  );
});

test('Prepare: the checklist counts and never blocks', () => {
  render(<Host />);
  const count = () => screen.getByText(/conferidos$/).textContent;
  const box = screen.getAllByRole('checkbox')[0]!;
  const a = count();
  fireEvent.click(box);
  const b = count();
  fireEvent.click(box);
  expect(ser([a, b, count(), screen.getAllByRole('button').filter((x) => (x as HTMLButtonElement).disabled).length])).toBe(ser(['0 de 3 conferidos', '1 de 3 conferidos', '0 de 3 conferidos', 0]));
});

const text = () => document.querySelector('.rehearsal section')?.textContent ?? '';
const shots = () => [...document.querySelectorAll('.shot img')].map((i) => i.getAttribute('src'));

test('Rehearsal: nine steps with the MetaMask screens; jumps, previous and next; the last step is ready', () => {
  const onReady = vi.fn();
  render(<Rehearsal wallet="metamask" onWallet={noop} back="Voltar" onBack={noop} onReady={onReady} />);
  const steps = [...document.querySelectorAll<HTMLButtonElement>('.rehearsal-step')];
  const first = (screen.getByRole('button', { name: '← Anterior' }) as HTMLButtonElement).disabled;
  fireEvent.click(steps[4]!);
  const five = [text().startsWith('Passo 5 de 9Pede confirmação'), shots(), text().includes('E se eu cancelar?')];
  fireEvent.click(screen.getByRole('button', { name: '← Anterior' }));
  const four = text().startsWith('Passo 4 de 9Nada é assinado');
  fireEvent.click(screen.getByRole('button', { name: 'Próximo passo' }));
  fireEvent.click(steps[6]!);
  const warn = text().includes('Atenção');
  fireEvent.click(steps[8]!);
  fireEvent.click(screen.getByRole('button', { name: 'Estou pronto: consultar meu endereço' }));
  expect(ser([steps.length, first, five, four, warn, onReady.mock.calls.length, screen.queryByRole('link'), document.querySelectorAll('details').length])).toBe(
    ser([9, true, [true, ['/guia/img/metamask/aprovar.png'], true], true, true, 1, null, 7]),
  );
});

const titles = () => [...document.querySelectorAll('.rehearsal-step .rail-title')].map((x) => x.textContent);
function Host2({ wallet: w, start, onBack }: { wallet: WalletId; start?: 'approve' | 'claim'; onBack(): void }) {
  const [wallet, setWallet] = useState(w);
  return <Rehearsal wallet={wallet} onWallet={setWallet} start={start} back="Voltar ao painel" onBack={onBack} />;
}

test('Rehearsal: a Ledger has its own steps and screens; another wallet opens at the same request; the last step returns to the panel', () => {
  const onBack = vi.fn();
  render(<Host2 wallet="ledger-flex" start="claim" onBack={onBack} />);
  const flex = [titles(), text().includes('Back to safety'), shots()];
  fireEvent.click(screen.getByRole('button', { name: 'Flex / Stax' })); // already chosen: stays on the step
  const same = document.querySelector('.rehearsal h2')?.textContent;
  fireEvent.click(screen.getByRole('button', { name: 'Nano S Plus / Nano X' }));
  const nano = [titles().length, document.querySelector('.rehearsal h2')?.textContent, shots().length, document.querySelector('.device-shots')?.className];
  fireEvent.click(screen.getByRole('button', { name: 'Próximo passo' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Voltar ao painel' })[0]!);
  fireEvent.click(screen.getByRole('button', { name: 'Ver os passos da página e da MetaMask' }));
  expect(ser([flex, same, nano, onBack.mock.calls.length, titles().length, document.querySelector('.rehearsal h2')?.textContent])).toBe(
    ser([
      [
        ['Abra o app Ethereum e ative o Blind signing', 'Aprovar: deslize, confira e segure para assinar', 'Migrar: toque em "Accept risk and continue"', 'Confira o endereço e segure para assinar', 'Pronto! Adicione o WBX novo à carteira'],
        true,
        ['/guia/img/ledger-flex/09-claim-warning.png'],
      ],
      'Migrar: toque em "Accept risk and continue"',
      [7, 'Migrar: aceite o aviso, confira o endereço e confirme', 5, 'device-shots'],
      1,
      9,
      'Abra a página e clique em "Conectar carteira"',
    ]),
  );
});

test('the rehearsal shows every wallet and page screen on disk, and only those; every wallet rehearses both requests', () => {
  const img = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../docs/guia-migracao/img');
  const disk = readdirSync(img, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.png')).sort();
  const shown = WALLETS.flatMap(({ id }) =>
    REHEARSAL[id].flatMap((s) => [...(s.page ? [`pagina/${s.page[0]}.png`] : []), ...(s.metamask ? [`metamask/${s.metamask[0]}.png`] : []), ...(s.device ?? []).map(([f]) => `${id}/${f}.png`)]),
  ).sort();
  expect(ser(shown)).toBe(ser(disk));
  expect(WALLETS.every(({ id }) => stepAt(id, 'approve') >= 0 && stepAt(id, 'claim') > stepAt(id, 'approve'))).toBe(true);
});
