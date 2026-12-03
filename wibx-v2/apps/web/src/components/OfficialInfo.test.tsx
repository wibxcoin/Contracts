import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { renderWithWagmi, ser } from '../test/rpc.ts';
import { OfficialInfo, RootWarning } from './OfficialInfo.tsx';

const h = vi.hoisted(() => ({ chainId: 31337 as 1 | 31337 }));
vi.mock('../build.ts', async (orig) => {
  const m = await orig<typeof import('../build.ts')>();
  return {
    ...m,
    BUILD: {
      ...m.BUILD,
      get chainId() {
        return h.chainId;
      },
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.chainId = 31337;
});

const OK = '✓ Raiz igual à do contrato on-chain';
const BAD = '✕ Raiz diferente da do contrato on-chain. Não assine nada.';

test('OfficialInfo shows rootOk when the on-chain root equals the build root', async () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root } });
  await waitFor(() => expect(screen.queryByText(OK)).not.toBeNull());
});

test('OfficialInfo shows rootBad when the on-chain root differs', async () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: `0x${'1'.repeat(64)}` } });
  await waitFor(() => expect(screen.queryByText(BAD)).not.toBeNull());
});

test('OfficialInfo shows the proof loading text while the read is pending', () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root } });
  expect(screen.queryByText('Conferindo a prova com o contrato…')).not.toBeNull();
});

test('OfficialInfo shows rpcFailed when the read fails', async () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root, fail: true } });
  await waitFor(() => expect(screen.queryByText('Não foi possível ler a rede')).not.toBeNull());
});

test('OfficialInfo is collapsed by default, with the root check always outside the fold', async () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: `0x${'1'.repeat(64)}` } });
  await waitFor(() => expect(screen.queryByText(BAD)).not.toBeNull());
  const d = document.querySelector('details');
  expect(ser([d?.open, d?.querySelector('summary')?.textContent, d?.contains(screen.getByText(BAD)), d?.contains(screen.getByText(BUILD.migrator))])).toBe(
    ser([false, 'Endereços oficiais', false, true]),
  );
});

test('OfficialInfo shows every value in full, with no explorer links on 31337', () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root } });
  expect(screen.queryByRole('heading', { name: 'Endereços oficiais' })).not.toBeNull();
  const shown = [BUILD.wbx, BUILD.migrator, BUILD.oldToken, BUILD.root, '26438039', 'rede de teste local (chain 31337)'].map((v) => screen.queryByText(v) !== null);
  expect(ser(shown)).toBe(ser([true, true, true, true, true, true]));
  // The only link on the fork: the same-origin verification page.
  expect(ser(screen.queryAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]))).toBe(ser([['Como verificar o site e os canais oficiais', '/verificar/']]));
});

test('OfficialInfo has a copy button for each address, named after its label', () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root } });
  const names = screen.queryAllByRole('button').map((b) => b.getAttribute('aria-label'));
  expect(ser(names)).toBe(ser(['Copiar WBX novo (token)', 'Copiar Migrator (contrato que você aprova)', 'Copiar WBX antigo']));
});

test('OfficialInfo links each address and the block to etherscan.io on chain 1', () => {
  h.chainId = 1;
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root } });
  const links = [BUILD.wbx, BUILD.migrator, BUILD.oldToken, '26438039'].map((v) => {
    const a = screen.queryByRole('link', { name: v });
    return a && [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')];
  });
  const rel = ['_blank', 'noopener noreferrer'];
  expect(ser(links)).toBe(
    ser([
      [`https://etherscan.io/address/${BUILD.wbx}`, ...rel],
      [`https://etherscan.io/address/${BUILD.migrator}`, ...rel],
      [`https://etherscan.io/address/${BUILD.oldToken}`, ...rel],
      ['https://etherscan.io/block/26438039', ...rel],
    ]),
  );
});

test('OfficialInfo shows the snapshot block date next to N once the block is read', async () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root, blockTimestamp: 1762041600n } });
  await waitFor(() => expect(screen.queryByText('26438039 (2 de novembro de 2025)')).not.toBeNull());
});

test('OfficialInfo shows only N when the block read fails', async () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root } });
  await waitFor(() => expect(screen.queryByText('✓ Raiz igual à do contrato on-chain')).not.toBeNull());
  expect(screen.queryByText('26438039')).not.toBeNull();
});

test('OfficialInfo shows only N, with no empty (), while the block read is still pending', () => {
  renderWithWagmi(<OfficialInfo />, { state: { root: BUILD.root, blockTimestamp: 1762041600n } });
  expect(ser([...document.querySelectorAll('dd')].map((d) => d.textContent).filter((t) => t?.startsWith('26438039')))).toBe(ser(['26438039']));
});

test('RootWarning shows only when the on-chain root differs from the build', async () => {
  renderWithWagmi(<RootWarning />, { state: { root: `0x${'1'.repeat(64)}` } });
  const before = screen.queryByRole('alert');
  await waitFor(() => expect(screen.queryByRole('alert')?.textContent).toContain('Não assine nada.'));
  cleanup();
  renderWithWagmi(
    <>
      <RootWarning />
      <OfficialInfo />
    </>,
    { state: { root: BUILD.root } },
  );
  await waitFor(() => expect(screen.queryByText(OK)).not.toBeNull());
  expect(ser([before, screen.queryByRole('alert')])).toBe(ser([null, null]));
});
