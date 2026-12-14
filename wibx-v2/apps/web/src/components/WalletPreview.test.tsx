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

const render = (kind: 'approve' | 'claim' | 'atomic', state: ChainState, enabled = true, amount = 10n ** 18n, over: Partial<Parameters<typeof WalletPreview>[0]> = {}) =>
  renderWithWagmi(<WalletPreview account={MB} kind={kind} amount={amount} exact="1" leaf={LEAF} enabled={enabled} wallet="metamask" onWallet={vi.fn()} checks={[]} onCheck={vi.fn()} {...over} />, { state });
const cell = (label: string) => screen.queryByText(label, { selector: 'dt' })?.nextElementSibling?.textContent ?? null;

test('WalletPreview approve: the request type, the exact amount, the Migrator in full with copy, the network and the fee in ETH', async () => {
  const calls: ChainState['calls'] = [];
  render('approve', FEE_STATE(calls));
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`cerca de 0,00065 ETH`));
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
      'Compare com a sua carteira',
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
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`cerca de 0,00065 ETH`));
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
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`cerca de 0,00065 ETH`));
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
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.`));
});

test('WalletPreview shows Calculando… while estimating, then unavailable when the RPC cannot estimate', async () => {
  render('approve', { root: BUILD.root, blockTimestamp: 1n });
  expect(cell('Taxa estimada da rede')).toBe(`Calculando…`);
  await waitFor(() => expect(cell('Taxa estimada da rede')).toBe(`Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.`));
});

test('WalletPreview disabled estimates nothing and shows the fee as unavailable; who receives it is always there', () => {
  const calls: ChainState['calls'] = [];
  render('approve', FEE_STATE(calls), false);
  expect(ser([cell('Taxa estimada da rede'), screen.queryByText('A taxa vai para a rede Ethereum, não para a WibxCo.') !== null, calls.length])).toBe(
    ser(['Não foi possível estimar agora. A carteira mostra a taxa antes de você confirmar.', true, 0]),
  );
});

// The screens to compare; the collapsed blind-signing reminder (its own test below) is left out.
const shots = () => [...document.querySelectorAll('.shot img')].filter((x) => !x.closest('details')).map((x) => x.getAttribute('src')?.replace('/guia/img/', ''));

test('WalletPreview shows only the screens to compare, from the chosen wallet, and its guidance on the migration; none for the atomic request', () => {
  const cases: ['approve' | 'claim' | 'atomic', WalletId][] = [
    ['approve', 'metamask'],
    ['claim', 'metamask'],
    ['approve', 'ledger-nano'],
    ['claim', 'ledger-nano'],
    ['claim', 'trezor-safe5'],
    ['approve', 'other'],
    ['claim', 'other'],
    ['atomic', 'metamask'],
  ];
  const got = cases.map(([kind, wallet]) => {
    render(kind, FEE_STATE(), false, undefined, { wallet });
    const r = [shots(), document.querySelector('.callout-title')?.textContent ?? null, document.querySelectorAll('.tab').length];
    cleanup();
    return r;
  });
  expect(got).toEqual([
    [['metamask/aprovar.png'], null, 6],
    [['metamask/migrar.png'], 'É normal', 6],
    [['ledger-nano/04-approve.png', 'ledger-nano/05-approve.png'], null, 6],
    [['ledger-nano/16-claim.png'], 'No aparelho', 6],
    [['trezor-safe5/migrar-2-contrato.png'], 'No aparelho', 6],
    [[], null, 6],
    [[], 'É normal', 6],
    [[], null, 0],
  ]);
});

test('WalletPreview reminds a Ledger, collapsed and right after the device note, to turn Blind signing on before the migration; nothing anywhere else', () => {
  const cases: ['approve' | 'claim' | 'atomic', WalletId][] = [
    ['claim', 'ledger-nano'],
    ['claim', 'ledger-flex'],
    ['approve', 'ledger-nano'],
    ['atomic', 'ledger-nano'],
    ['claim', 'metamask'],
    ['claim', 'trezor-safe5'],
    ['claim', 'other'],
  ];
  const got = cases.map(([kind, wallet]) => {
    render(kind, FEE_STATE(), false, undefined, { wallet });
    const d = [...document.querySelectorAll('details.accordion')].find((x) => x.querySelector('summary')?.textContent?.startsWith('Lembrete')) as HTMLDetailsElement | undefined;
    const r = d
      ? [d.open, d.previousElementSibling?.classList.contains('callout'), d.querySelector('p')!.textContent!.length > 20, [...d.querySelectorAll('img')].map((x) => x.getAttribute('src')?.replace('/guia/img/', ''))]
      : null;
    cleanup();
    return r;
  });
  const nano = ['1-open', '2-settings', '3-off', '4-on', '5-forgot'].map((s) => `ledger-nano/blind-${s}.png`);
  const flex = ['01-home', '02-settings-blind-off', '08-settings-blind-on', '07-claim-blind-off'].map((s) => `ledger-flex/${s}.png`);
  expect(got).toEqual([[false, true, true, nano], [false, true, true, flex], null, null, null, null, null]);
});

test('WalletPreview asks for the three checks on approve and atomic, none on claim', () => {
  const onCheck = vi.fn();
  const got = (['approve', 'atomic', 'claim'] as const).map((kind) => {
    render(kind, FEE_STATE(), false, undefined, { onCheck, checks: ['preview.amount'] });
    const boxes = screen.queryAllByRole('checkbox') as HTMLInputElement[];
    if (kind === 'approve') fireEvent.click(boxes[2]!);
    const r = boxes.map((b) => [b.getAttribute('aria-label'), b.checked]);
    cleanup();
    return r;
  });
  const three = [['Vou conferir: Tipo do pedido', false], ['Vou conferir: Quantidade', true], ['Vou conferir: Contrato Migrator', false]];
  expect(ser([got, onCheck.mock.calls])).toBe(ser([[three, three, []], [['preview.contract']]]));
});
