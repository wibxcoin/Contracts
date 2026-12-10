import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ERROR_KEYS, LangContext, t, type Lang } from '../i18n.ts';
import { ser } from '../test/rpc.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

afterEach(cleanup);

const VARS = { N: '26438039', date: 'D', remaining: '1', cap: '2', network: 'Ethereum', allowance: '3', amount: '4', reason: 'R' };
const WITH_ACTION = ['wrongNetwork', 'disconnected', 'allowanceLow', 'shardFailed', 'rpcFailed', 'txReverted', 'safeServiceFailed'];

const inLang = (lang: Lang, ui: ReactNode) => render(<LangContext.Provider value={lang}>{ui}</LangContext.Provider>);

test('ErrorAlert renders title and body for every error key in both languages', () => {
  const bad: string[] = [];
  for (const lang of ['pt-BR', 'en'] as Lang[])
    for (const k of ERROR_KEYS) {
      const { unmount } = inLang(lang, <ErrorAlert k={k} vars={VARS} />);
      const alert = screen.queryByRole('alert');
      const text = alert?.textContent ?? '';
      const title = t(lang, `err.${k}.title`, VARS);
      const body = t(lang, `err.${k}.body`, VARS);
      if (!alert || !text.includes(title) || !text.includes(body)) bad.push(`${lang}:${k}`);
      unmount();
    }
  expect(ser(bad)).toBe(ser([]));
});

test('ErrorAlert renders the action button only for keys that define one, and only with onAction', () => {
  const got = ERROR_KEYS.filter((k) => {
    const { unmount } = render(<ErrorAlert k={k} vars={VARS} onAction={() => {}} />);
    const has = screen.queryAllByRole('button').length > 0;
    unmount();
    return has;
  });
  expect(ser(got)).toBe(ser(WITH_ACTION));
  render(<ErrorAlert k="shardFailed" />);
  expect(screen.queryAllByRole('button').length).toBe(0);
});

test('ErrorAlert action button is labelled from err.<k>.action and calls onAction', () => {
  const onAction = vi.fn();
  inLang('en', <ErrorAlert k="wrongNetwork" vars={VARS} onAction={onAction} />);
  const btn = screen.queryByRole('button', { name: 'Switch to Ethereum' });
  expect(btn).not.toBeNull();
  fireEvent.click(btn!);
  expect(onAction.mock.calls.length).toBe(1);
});

test('ErrorAlert allowanceLow renders the secondary button when onSecondary is passed', () => {
  const onSecondary = vi.fn();
  render(<ErrorAlert k="allowanceLow" vars={VARS} onAction={() => {}} onSecondary={onSecondary} />);
  const names = screen.queryAllByRole('button').map((b) => b.textContent);
  expect(ser(names)).toBe(ser(['Migrar 3 WBX', 'Aprovar de novo']));
  fireEvent.click(screen.queryAllByRole('button')[1]!);
  expect(onSecondary.mock.calls.length).toBe(1);
});

test('ErrorAlert adds a collapsed "O que isso quer dizer?" disclosure only for keys that define err.<k>.more', () => {
  const got = ERROR_KEYS.filter((k) => {
    const { unmount } = render(<ErrorAlert k={k} vars={VARS} />);
    const d = document.querySelector('.alert details.more') as HTMLDetailsElement | null;
    const ok = !!d && !d.open && d.querySelector('summary')?.textContent === 'O que isso quer dizer?' && d.querySelector('p')?.textContent === t('pt-BR', `err.${k}.more` as never, VARS);
    unmount();
    return ok;
  });
  expect(ser(got)).toBe(
    ser(['notEligible', 'noOldBalance', 'wrongNetwork', 'noGas', 'allowanceLow', 'rootMismatch', 'rpcFailed', 'simulationFailed', 'txReverted', 'safeServiceFailed']),
  );
});

test('ErrorAlert links the official-channels page for the texts that mention them, never anything else', () => {
  const got = ERROR_KEYS.flatMap((k) => {
    const { unmount } = render(<ErrorAlert k={k} vars={VARS} />);
    const links = screen.queryAllByRole('link').map((a) => [k, a.textContent, a.getAttribute('href')]);
    unmount();
    return links;
  });
  expect(ser(got)).toBe(
    ser([
      ['blocked', 'Ver os canais oficiais', '/verificar/'],
      ['rootMismatch', 'Ver os canais oficiais', '/verificar/'],
    ]),
  );
  // Every text that sends the user to the official channels has that link.
  const mention = ERROR_KEYS.filter((k) => /canais oficiais/.test(t('pt-BR', `err.${k}.body`)));
  expect(ser(mention)).toBe(ser(['blocked', 'rootMismatch']));
});

test('ErrorAlert says first what happened to the WBX; red is only for the security block; full makes the title the h1', () => {
  const got = ERROR_KEYS.map((k) => {
    const { unmount } = render(<ErrorAlert k={k} vars={VARS} full={k === 'blocked'} />);
    const a = screen.getByRole('alert');
    const r = [k, a.firstElementChild?.textContent, a.classList.contains('is-stop'), a.querySelector('h1') !== null];
    unmount();
    return r;
  });
  const chips: Record<string, string> = {
    alreadyClaimed: 'Tudo certo',
    allowanceLow: 'Aprovação feita, WBX não migrado',
    txReverted: 'Nenhum WBX foi migrado',
    safeServiceFailed: 'Na fila do Safe',
    rootMismatch: 'Envio bloqueado por segurança',
  };
  expect(got).toEqual(ERROR_KEYS.map((k) => [k, chips[k] ?? 'Nada foi enviado', k === 'rootMismatch', k === 'blocked']));
});
