import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { LangContext } from '../i18n.ts';
import { ser } from '../test/rpc.ts';
import { ExchangeNotice } from './Triage.tsx';
import { BOOKMARK_KEY, BookmarkInvite, Footer, Glossary, NeverAsks, SiteBar } from './Trust.tsx';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const DISMISS = { name: 'Entendi' };

test('SiteBar names the official address and how to check it in the address bar', () => {
  render(<SiteBar />);
  expect(document.querySelector('.site-id')?.textContent).toBe('Você está em migracao.wibx.io. Confira na barra do navegador: o endereço tem que terminar em .wibx.io sempre!');
});

test('BookmarkInvite shows on the first visit and stays away once dismissed', () => {
  render(<BookmarkInvite />);
  const region = screen.queryByRole('region', { name: 'Primeira vez aqui? Salve este site nos favoritos.' });
  const text = region?.textContent;
  fireEvent.click(screen.getByRole('button', DISMISS));
  const gone = screen.queryByRole('region');
  cleanup();
  render(<BookmarkInvite />);
  expect(ser([text, gone, localStorage.getItem(BOOKMARK_KEY), screen.queryByRole('button', DISMISS)])).toBe(
    ser([
      'Primeira vez aqui? Salve este site nos favoritos.Nas próximas vezes, abra pelos favoritos ou digitando migracao.wibx.io. Assim você não depende de links recebidos por mensagem, e-mail ou anúncio.No computador: Ctrl+D (Windows) ou ⌘+D (Mac). No celular: menu do navegador, opção "Adicionar aos favoritos".Entendi',
      null,
      '1',
      null,
    ]),
  );
});

test('BookmarkInvite still shows and dismisses when storage throws (private mode)', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied');
  });
  render(<BookmarkInvite />);
  const shown = screen.queryByRole('button', DISMISS) !== null;
  fireEvent.click(screen.getByRole('button', DISMISS));
  expect(ser([shown, screen.queryByRole('button', DISMISS)])).toBe(ser([true, null]));
});

test('NeverAsks lists every forbidden request and ends with Se pedir, feche a página', () => {
  render(<NeverAsks />);
  const region = screen.queryByRole('region', { name: 'Este site nunca pede' });
  expect(ser([[...(region?.querySelectorAll('li') ?? [])].map((li) => li.textContent), region?.querySelector('.never-close')?.textContent])).toBe(
    ser([
      [
        'Sua frase de recuperação (seed), as 12 ou 24 palavras',
        'Sua chave privada',
        'Assinatura de mensagem, como "login com carteira"',
        'Aprovação ilimitada',
        'Assinatura de "permit" (autorização fora de uma transação)',
        'Que você envie WBX ou ETH para algum endereço',
      ],
      'Se pedir, feche a página.',
    ]),
  );
});

test('Glossary is a collapsed <details> with the five words', () => {
  render(<Glossary />);
  const d = document.querySelector('details.glossary') as HTMLDetailsElement | null;
  expect(ser([d?.open, d?.querySelector('summary')?.textContent, [...(d?.querySelectorAll('dt') ?? [])].map((x) => x.textContent)])).toBe(
    ser([false, 'Glossário: o que quer dizer cada palavra', ['Carteira', 'Rede', 'Taxa', 'Aprovar', 'Migrar']]),
  );
});

test('Footer renders the same-origin links asked for and the disclaimer; no nav without links', () => {
  render(<Footer links={['home', 'verify', 'guide']} />);
  const links = screen.queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);
  const disclaimer = document.querySelector('footer .disclaimer')?.textContent?.slice(0, 45);
  cleanup();
  render(<Footer />);
  expect(ser([links, disclaimer, document.querySelector('footer nav'), document.querySelector('footer .disclaimer') !== null])).toBe(
    ser([
      [
        ['Site de migração', '/'],
        ['Como verificar os canais oficiais', '/verificar/'],
        ['Treino com as telas da carteira', '/#ensaio'],
      ],
      'A Wibx é uma infraestrutura digital que utili',
      null,
      true,
    ]),
  );
});

test('ExchangeNotice warns exchange customers in English too', () => {
  render(
    <LangContext.Provider value="en">
      <ExchangeNotice />
    </LangContext.Provider>,
  );
  expect(screen.queryByRole('region')?.textContent).toBe(
    'Is your WBX on an exchange, such as Mercado Bitcoin?You do not need to do anything: the exchange will do what is needed for you. Any site or person asking you to connect your wallet to migrate an exchange balance is a scam.',
  );
});
