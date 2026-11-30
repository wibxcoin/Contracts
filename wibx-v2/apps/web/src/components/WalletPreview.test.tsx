import { cleanup, screen, waitFor } from '@testing-library/react';
import type { Address } from 'viem';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { renderWithWagmi, ser, type ChainState } from '../test/rpc.ts';
import { WalletPreview } from './WalletPreview.tsx';

// eth_simulateV1 is not in the harness: the atomic estimate goes through a mocked simulateCalls.
const h = vi.hoisted(() => ({ sim: vi.fn() }));
vi.mock('viem/actions', async (orig) => ({ ...(await orig<typeof import('viem/actions')>()), simulateCalls: h.sim }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.sim.mockReset();
});

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' as Address;
const LEAF = { cap: 100n * 10n ** 18n, proof: [] };
// maxFeePerGas = baseFee x 1.2 + 1 gwei priority = 13 gwei; x 50,000 gas = 0.00065 ETH.
const GWEI = 10n ** 9n;
const FEE_STATE = (calls: ChainState['calls'] = []): ChainState => ({ root: BUILD.root, blockTimestamp: 1n, baseFee: 10n * GWEI, gas: 50_000n, calls });

const render = (kind: 'approve' | 'claim' | 'atomic', state: ChainState, enabled = true, amount: bigint | null = 10n ** 18n) =>
  renderWithWagmi(<WalletPreview account={MB} kind={kind} amount={amount} exact="1" leaf={LEAF} enabled={enabled} />, { state });
const cell = (label: string) => screen.queryByText(label, { selector: 'dt' })?.nextElementSibling?.textContent ?? null;
const FEE_NOTE = 'A taxa vai para a rede Ethereum, não para a WibxCo.';

test('WalletPreview approve: the request type, the exact amount, the Migrator in full with copy, the network and the fee in ETH (C2, C5)', async () => {
  const calls: ChainState['calls'] = [];
  render('approve', FEE_STATE(calls));
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`cerca de 0,00065 ETH${FEE_NOTE}`));
  expect(
    ser([
      screen.queryByRole('heading', { level: 2 })?.textContent,
      cell('Tipo do pedido'),
      cell('Quantidade'),
      screen.queryByText(BUILD.migrator)?.className,
      screen.queryByRole('button', { name: 'Copiar Contrato Migrator' }) !== null,
      cell('Rede'),
      calls.map((c) => [c.to, c.functionName]),
    ]),
  ).toBe(
    ser([
      'O que você vai ver na sua carteira',
      'Aprovação. Pode aparecer como "Approve", "Spending cap" ou "Permitir".',
      'Exatamente 1 WBX antigo. Nunca "ilimitado".',
      'mono',
      true,
      'rede de teste local (chain 31337)',
      [[BUILD.oldToken.toLowerCase(), 'estimateGas:approve']],
    ]),
  );
});

test('WalletPreview claim: contract interaction, 1:1 amount with 0 ETH sent, the fee estimated on the Migrator claim', async () => {
  const calls: ChainState['calls'] = [];
  render('claim', FEE_STATE(calls));
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`cerca de 0,00065 ETH${FEE_NOTE}`));
  expect(ser([cell('Tipo do pedido'), cell('Quantidade'), calls.map((c) => [c.to, c.functionName])])).toBe(
    ser([
      'Interação com contrato (migração). Pode aparecer como "Claim" ou "Contract interaction".',
      '1 WBX antigo trocados por 1 WBX novo. O ETH enviado deve ser 0: você paga só a taxa da rede.',
      [[BUILD.migrator.toLowerCase(), 'estimateGas:claim']],
    ]),
  );
});

test('WalletPreview atomic: one request with both steps, both amounts, the fee from the simulated batch gas (approve + claim)', async () => {
  h.sim.mockResolvedValue({ results: [{ status: 'success', gasUsed: 20_000n }, { status: 'success', gasUsed: 30_000n }] });
  render('atomic', FEE_STATE());
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`cerca de 0,00065 ETH${FEE_NOTE}`));
  const [, args] = h.sim.mock.calls[0]!;
  expect(
    ser([
      cell('Tipo do pedido'),
      cell('Quantidade'),
      args.account,
      args.calls.map((c: { to: string; functionName: string; args: unknown[] }) => [c.to, c.functionName, c.args]),
    ]),
  ).toBe(
    ser([
      'Um único pedido com os dois passos juntos: a aprovação e a migração.',
      'Exatamente 1 WBX antigo. Nunca "ilimitado".1 WBX antigo trocados por 1 WBX novo. O ETH enviado deve ser 0: você paga só a taxa da rede.',
      MB,
      [
        [BUILD.oldToken, 'approve', [BUILD.migrator, 10n ** 18n]],
        [BUILD.migrator, 'claim', [LEAF.cap, 10n ** 18n, []]],
      ],
    ]),
  );
});

test('WalletPreview shows the fee as unavailable when a simulated batch call fails', async () => {
  h.sim.mockResolvedValue({ results: [{ status: 'success', gasUsed: 20_000n }, { status: 'failure', gasUsed: 0n }] });
  render('atomic', FEE_STATE());
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.${FEE_NOTE}`));
});

test('WalletPreview shows Calculando… while estimating, then unavailable when the RPC cannot estimate', async () => {
  render('approve', { root: BUILD.root, blockTimestamp: 1n });
  expect(cell('Taxa estimada da rede')).toBe(`Calculando…${FEE_NOTE}`);
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.${FEE_NOTE}`));
});

test('WalletPreview disabled or without a valid amount estimates nothing and shows the fee as unavailable', () => {
  const calls: ChainState['calls'] = [];
  render('approve', FEE_STATE(calls), false);
  const a = cell('Taxa estimada da rede');
  cleanup();
  render('claim', FEE_STATE(calls), true, null);
  expect(ser([a, cell('Taxa estimada da rede'), calls.length])).toBe(
    ser([`Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.${FEE_NOTE}`, `Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.${FEE_NOTE}`, 0]),
  );
});
