import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ser } from '../test/rpc.ts';
import { Start } from './Start.tsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const option = (name: RegExp) => screen.getByRole('button', { name });

test('Start asks one question with two options; an exchange customer gets the answer right under that option and stays; a self-custody holder goes on', () => {
  const onNext = vi.fn();
  render(<Start onNext={onNext} />);
  const head = [...document.querySelectorAll('.screen-head > *')].map((e) => [e.tagName, e.textContent]);
  fireEvent.click(option(/^Numa corretora/));
  const exchange = [screen.queryByRole('region', { name: 'Seu WBX está numa corretora, como o Mercado Bitcoin?' })?.textContent?.includes('Você não precisa fazer nada, ela fará o que é preciso por você.'), option(/^Numa corretora/).getAttribute('aria-pressed'), onNext.mock.calls.length];
  const options = [...document.querySelectorAll('.options > button')].map((b) => b.querySelector('strong')?.textContent);
  const under = screen.queryByRole('region', { name: /corretora/ })?.closest('[aria-live]')?.previousElementSibling?.textContent?.startsWith('Numa corretora');
  fireEvent.click(option(/^Na minha própria carteira/));
  expect(ser([head, exchange, options, under, onNext.mock.calls.length])).toBe(ser([[['H1', 'WBX Migrator'], ['H2', 'Onde está o seu WBX?'], ['P', 'A migração troca WBX antigo por WBX novo, 1 para 1, na mesma carteira.']], [true, 'true', 0], ['Numa corretora', 'Na minha própria carteira'], true, 1]));
});

test('Start keeps the date (of the site, never of the migration) and who can migrate one click away, both collapsed', () => {
  render(<Start onNext={vi.fn()} />);
  expect([...document.querySelectorAll<HTMLDetailsElement>('.folds details')].map((d) => [d.open, d.querySelector('summary')?.textContent, [...d.querySelectorAll('p')].map((p) => p.textContent)])).toEqual([
    [
      false,
      'Até quando posso migrar?',
      [
        expect.stringMatching(/^Você tem bastante tempo! Este site fica no ar até 31 de dezembro de 2029/),
        'Sem o site, é preciso usar o contrato diretamente, por conta própria. Isso exige experiência.',
        'Depois dessa data, desconfie de qualquer site ou pessoa que ofereça migrar por você.',
      ],
    ],
    [false, 'Quem pode migrar?', ['Só pode migrar quem tinha WBX antigo na carteira no bloco 26438039. A troca é de 1 para 1: cada WBX antigo vira um WBX novo.']],
  ]);
});
