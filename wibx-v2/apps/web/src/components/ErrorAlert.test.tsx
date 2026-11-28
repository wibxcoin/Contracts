import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ERROR_KEYS, LangContext, t, type Lang } from '../i18n.ts';
import { ser } from '../test/rpc.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

afterEach(cleanup);

const VARS = { N: '26438039', date: 'D', remaining: '1', cap: '2', network: 'Ethereum', allowance: '3', amount: '4', reason: 'R' };
const WITH_ACTION = ['wrongNetwork', 'allowanceLow', 'shardFailed', 'rpcFailed', 'txReverted', 'safeServiceFailed'];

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
