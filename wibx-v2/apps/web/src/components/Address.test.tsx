import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ser } from '../test/rpc.ts';
import { Value } from './Address.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const A = '0x0A56757D3B182900437117fDd8FD92f8235dc8f1';
const stubClipboard = (writeText: (s: string) => Promise<void>) => vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
const status = () => document.querySelector('.copy-status');

test('Value on the fork shows the full address as mono text, with no link and no copy button unless asked', () => {
  render(<Value chainId={31337} kind="address" value={A} />);
  expect(ser([screen.queryByText(A)?.tagName, screen.queryByText(A)?.className, screen.queryAllByRole('link').length, screen.queryAllByRole('button').length])).toBe(
    ser(['SPAN', 'mono', 0, 0]),
  );
});

test('Value on chain 1 links the full address to etherscan.io next to its copy button (C3)', () => {
  render(<Value chainId={1} kind="address" value={A} copy="Migrator" />);
  const a = screen.queryByRole('link', { name: A });
  const b = screen.queryByRole('button', { name: 'Copiar Migrator' });
  expect(ser([a?.getAttribute('href'), a?.parentElement?.className, b?.textContent, b?.className, b?.previousElementSibling === a])).toBe(
    ser([`https://etherscan.io/address/${A}`, 'value-copy', 'Copiar', 'btn btn-secondary btn-copy', true]),
  );
});

test('CopyButton writes the exact full value to the clipboard and announces Copiado', async () => {
  const writeText = vi.fn(async () => {});
  stubClipboard(writeText);
  render(<Value chainId={31337} kind="address" value={A} copy="Migrator" />);
  const before = [status()?.textContent, status()?.getAttribute('aria-live')];
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copiar Migrator' })));
  expect(ser([before, writeText.mock.calls, status()?.textContent])).toBe(ser([['', 'polite'], [[A]], 'Copiado']));
});

test('CopyButton announces nothing when the clipboard refuses', async () => {
  stubClipboard(async () => {
    throw new Error('denied');
  });
  render(<Value chainId={31337} kind="address" value={A} copy="Migrator" />);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copiar Migrator' })));
  expect(status()?.textContent).toBe('');
});
