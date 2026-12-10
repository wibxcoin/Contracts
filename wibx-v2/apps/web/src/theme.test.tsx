import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TopBar } from './components/TopBar.tsx';
import { ser } from './test/rpc.ts';
import { currentTheme, initialTheme, saveTheme, THEME_KEY } from './theme.ts';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});

const system = (dark: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: dark }));

test('initialTheme: the saved choice wins, an unknown value is ignored, then the system preference, then light', () => {
  const none = initialTheme();
  system(true);
  const dark = initialTheme();
  localStorage.setItem(THEME_KEY, 'light');
  const saved = initialTheme();
  localStorage.setItem(THEME_KEY, 'neon');
  const unknown = initialTheme();
  localStorage.setItem(THEME_KEY, 'dark');
  system(false);
  expect(ser([none, dark, saved, unknown, initialTheme()])).toBe(ser(['light', 'dark', 'light', 'dark', 'dark']));
});

test('theme.ts works when storage throws (private mode)', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied');
  });
  saveTheme('dark');
  expect(initialTheme()).toBe('light');
});

test('TopBar applies the theme to <html>, and its toggle switches and saves it', () => {
  render(<TopBar lang="pt-BR" onLang={() => {}} />);
  const first = currentTheme();
  fireEvent.click(screen.getByRole('button', { name: 'Ativar tema escuro' }));
  const dark = [currentTheme(), localStorage.getItem(THEME_KEY)];
  fireEvent.click(screen.getByRole('button', { name: 'Ativar tema claro' }));
  expect(ser([first, dark, currentTheme(), localStorage.getItem(THEME_KEY)])).toBe(ser(['light', ['dark', 'dark'], 'light', 'light']));
});
