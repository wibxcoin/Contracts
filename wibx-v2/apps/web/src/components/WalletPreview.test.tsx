import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Address } from 'viem';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { renderWithWagmi, ser, type ChainState } from '../test/rpc.ts';
import { WalletPreview } from './WalletPreview.tsx';
import type { WalletId } from '../wallets.ts';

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

const render = (kind: 'approve' | 'claim' | 'atomic', state: ChainState, enabled = true, amount: bigint | null = 10n ** 18n, over: Partial<Parameters<typeof WalletPreview>[0]> = {}) =>
  renderWithWagmi(<WalletPreview account={MB} kind={kind} amount={amount} exact="1" leaf={LEAF} enabled={enabled} wallet="metamask" onWallet={vi.fn()} checks={[]} onCheck={vi.fn()} {...over} />, { state });
const cell = (label: string) => screen.queryByText(label, { selector: 'dt' })?.nextElementSibling?.textContent ?? null;
const FEE_NOTE = 'A taxa vai para a rede Ethereum, não para a WibxCo.';

test('WalletPreview approve: the request type, the exact amount, the Migrator in full with copy, the network and the fee in ETH', async () => {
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

const shot = () => [document.querySelector('.shot img')?.getAttribute('src'), document.querySelector('.shot img')?.getAttribute('alt'), document.querySelector('.shot figcaption')?.textContent];

test('WalletPreview shows the chosen wallet screen and note for the approve and the claim, and none for the atomic request', () => {
  const cases: ['approve' | 'claim' | 'atomic', WalletId][] = [['approve', 'metamask'], ['claim', 'metamask'], ['approve', 'ledger-nano'], ['claim', 'trezor-safe5'], ['atomic', 'metamask']];
  const got = cases.map(([kind, wallet]) => {
    render(kind, FEE_STATE(), false, null, { wallet });
    const r = [...shot(), document.querySelector('.shots .callout-title')?.textContent, document.querySelectorAll('.tab').length];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      ['/guia/img/metamask/aprovar.png', 'Tela de aprovação na MetaMask', 'MetaMask: "Spending cap" = a quantidade; "Spender" = o Migrator. Ilustração, valores de teste.', 'É normal', 3],
      ['/guia/img/metamask/migrar.png', 'Tela da migração na MetaMask', '"Interacting with" = o endereço do contrato que a página mostra. Ilustração, valores de teste.', 'É normal', 3],
      ['/guia/img/ledger-nano/05-approve.png', 'Tela de aprovação na Ledger Nano S Plus / Nano X', 'Ledger Nano S Plus / Nano X: confira o endereço do contrato no aparelho. Tela real, valores de teste.', 'No aparelho', 5],
      ['/guia/img/trezor-safe5/migrar-2-contrato.png', 'Tela da migração na Trezor Safe 5', 'Trezor Safe 5: confira o endereço do contrato no aparelho. Tela real, valores de teste.', 'No aparelho', 5],
      [undefined, undefined, undefined, undefined, 0],
    ]),
  );
});

test('WalletPreview asks for the three checks on approve and atomic, none on claim', () => {
  const onCheck = vi.fn();
  const got = (['approve', 'atomic', 'claim'] as const).map((kind) => {
    render(kind, FEE_STATE(), false, null, { onCheck, checks: ['preview.amount'] });
    const boxes = screen.queryAllByRole('checkbox') as HTMLInputElement[];
    if (kind === 'approve') fireEvent.click(boxes[2]!);
    const r = boxes.map((b) => [b.getAttribute('aria-label'), b.checked]);
    cleanup();
    return r;
  });
  const three = [['Vou conferir: Tipo do pedido', false], ['Vou conferir: Quantidade', true], ['Vou conferir: Contrato Migrator', false]];
  expect(ser([got, onCheck.mock.calls])).toBe(ser([[three, three, []], [['preview.contract']]]));
});
