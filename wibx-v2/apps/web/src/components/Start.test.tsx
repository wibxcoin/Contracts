import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ser } from '../test/rpc.ts';
import { Start } from './Start.tsx';

afterEach(cleanup);

test('Start: the heading with any alert right under it, the 1:1 note, then the date of the site (never of the migration)', () => {
  render(<Start onNext={vi.fn()} alert={{ k: 'rejected' }} />);
  const h1 = screen.getByRole('heading', { level: 1, name: 'Migrator WBX' });
  expect(
    ser([
      h1.nextElementSibling?.getAttribute('role'),
      screen.queryByText('Só pode migrar quem tinha WBX antigo na carteira no bloco 26438039. A troca é de 1 para 1: cada WBX antigo vira um WBX novo.') !== null,
      screen.queryByText('Este site fica no ar até 31 de dezembro de 2029', { exact: false }) !== null,
      [...document.querySelectorAll('details.accordion p')].map((p) => p.textContent),
    ]),
  ).toBe(
    ser([
      'alert',
      true,
      true,
      [
        'O que termina nessa data é este site, não a migração. O contrato não tem data para acabar: quem tem direito pode continuar migrando, seguindo as regras dele.',
        'Sem o site, é preciso usar o contrato diretamente, por conta própria. Isso exige experiência. Se você não tem essa experiência, migre por aqui enquanto o site está no ar.',
        'Depois dessa data, desconfie de qualquer site ou pessoa que ofereça migrar por você.',
      ],
    ]),
  );
});

test('Start: an exchange customer gets the warning and no way forward; a self-custody holder goes on', () => {
  const onNext = vi.fn();
  render(<Start onNext={onNext} />);
  const buttons = () => screen.getAllByRole('button').length;
  const hint = screen.queryByText('Escolha uma opção. Nada aqui conecta sua carteira.') !== null;
  fireEvent.click(screen.getByRole('button', { name: /^Numa corretora/ }));
  const exchange = [screen.queryByRole('region', { name: 'Seu WBX está numa corretora, como o Mercado Bitcoin?' })?.textContent?.includes('Você não precisa fazer nada.'), buttons()];
  fireEvent.click(screen.getByRole('button', { name: /^Na minha própria carteira/ }));
  const self = [screen.queryByText('Este site é para quem guarda WBX na própria carteira (MetaMask, Trust, Ledger, Safe).') !== null, screen.queryByRole('region', { name: /corretora/ })];
  fireEvent.click(screen.getByRole('button', { name: 'Escolher minha carteira' }));
  expect(ser([hint, exchange, self, onNext.mock.calls.length])).toBe(ser([true, [true, 2], [true, null], 1]));
});

test('Start maps the six stages with what each does to the wallet', () => {
  render(<Start onNext={vi.fn()} />);
  expect(ser([...document.querySelectorAll('.stages li')].map((li) => [li.querySelector('.stage-name')?.textContent, li.querySelector('.safe')?.textContent]))).toBe(
    ser([
      ['1Preparar', 'Nada é assinado'],
      ['2Consultar', 'Nada é assinado'],
      ['3Conectar', 'Só leitura'],
      ['4Aprovar', 'Pede confirmação'],
      ['5Migrar', 'Não pode ser desfeito'],
      ['6Pronto', 'Pede confirmação'],
    ]),
  );
});
