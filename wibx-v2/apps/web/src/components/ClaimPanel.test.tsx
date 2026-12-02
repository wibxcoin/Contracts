import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { encodeFunctionData, erc20Abi, type Address, type Chain } from 'viem';
import { foundry, mainnet } from 'viem/chains';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import type { Claim } from '../claim.ts';
import type { EligibilityState } from '../eligibility.ts';
import { renderWithWagmi, ser, type ChainState } from '../test/rpc.ts';
import { ClaimPanel } from './ClaimPanel.tsx';

// `h.state` overrides useEligibility, `h.claim` overrides useClaim (for the transient phases) and `h.wrong` overrides
// useWrongNetwork; null runs the real engine/hook against the harness. `h.params` is the last useClaim input.
const h = vi.hoisted(() => ({ state: null as EligibilityState | null, claim: null as Claim | null, wrong: null as boolean | null, params: null as { enabled: boolean; amount: bigint | null } | null }));
vi.mock('../eligibility.ts', async (orig) => {
  const m = await orig<typeof import('../eligibility.ts')>();
  return { ...m, useEligibility: (a: Address | null) => h.state ?? m.useEligibility(a) };
});
vi.mock('./NetworkGuard.tsx', async (orig) => {
  const m = await orig<typeof import('./NetworkGuard.tsx')>();
  return { ...m, useWrongNetwork: () => h.wrong ?? m.useWrongNetwork() };
});
vi.mock('../claim.ts', async (orig) => {
  const m = await orig<typeof import('../claim.ts')>();
  return {
    ...m,
    useClaim: (p: Parameters<typeof m.useClaim>[0]) => {
      h.params = p;
      return h.claim ?? m.useClaim(p);
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  h.state = null;
  h.claim = null;
  h.wrong = null;
  h.params = null;
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const shard = (xx: string) => JSON.parse(readFileSync(resolve(ROOT, `packages/snapshot/out/26438039/proofs/${xx}.json`), 'utf8'));
const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' as Address;
const NON_HOLDER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const CAP = 5125489957554348246791014000n;
const WBX = 10n ** 18n;
const MB_STATE: ChainState = { root: BUILD.root, old: { [MB.toLowerCase()]: CAP }, blockTimestamp: 1762041600n };

const panel = (over: Partial<Parameters<typeof ClaimPanel>[0]> = {}, state: ChainState = MB_STATE, files: Record<string, unknown> = { '/proofs/8c.json': shard('8c') }) => {
  const onBack = vi.fn();
  renderWithWagmi(<ClaimPanel account={MB} readOnly onBack={onBack} {...over} />, { state, files });
  return onBack;
};
const buttonsInOrder = () => [...document.querySelectorAll('button')].map((b) => [b.textContent, b.className]);
const texts = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.textContent);
// The eligibility list only (the wallet preview has its own <dl>).
const listTexts = (cell: 'dt' | 'dd') => texts(`section.card > dl > ${cell}`);
const done = (result: Partial<Extract<EligibilityState, { state: 'done' }>['result']>): EligibilityState => ({
  state: 'done',
  result: { kind: 'ok', remaining: 100n * WBX, claimable: 0n, shortfall: false, cap: 100n * WBX, claimed: 0n, oldBalance: 100n * WBX, allowance: 0n, newBalance: 0n, ...result },
  leaf: { cap: 100n * WBX, proof: [] },
  refetch: () => {},
});
// Title + body of the alert (its disclosure, link and buttons are asserted on their own).
const alertText = () => {
  const a = screen.queryByRole('alert');
  return a ? `${a.querySelector('.alert-title')?.textContent}${a.querySelector(':scope > p')?.textContent}` : null;
};

test('ClaimPanel read-only shows MB Cold 1 cap, claimed, old balance and claimable from the shard and the chain', async () => {
  panel();
  await waitFor(() => expect(screen.queryByText('Migrável agora')).not.toBeNull());
  expect(ser([texts('dt'), texts('dd')])).toBe(
    ser([
      ['Teto no snapshot (bloco 26438039)', 'Já migrado', 'Saldo de WBX antigo hoje', 'Migrável agora'],
      ['5.125.489.957,55', '0', '5.125.489.957,55', '5.125.489.957,55 WBX'],
    ]),
  );
});

test('ClaimPanel read-only has the heading, mono address, proof line, no textbox or new balance, and a back link', async () => {
  const onBack = panel();
  await waitFor(() => expect(screen.queryByText('✓ Prova conferida com a raiz do contrato')).not.toBeNull());
  const back = screen.queryByRole('button', { name: 'Consultar outro endereço' });
  const got = [
    screen.queryByRole('heading', { level: 1, name: 'Consulta de endereço' }) !== null,
    screen.queryByText(MB)?.className,
    screen.queryAllByRole('textbox').length,
    screen.queryByText('Saldo de WBX novo'),
    document.querySelector('.amount-display + .unit')?.textContent,
    back?.className,
    alertText(),
  ];
  fireEvent.click(back!);
  expect(ser([...got, onBack.mock.calls.length])).toBe(ser([true, 'mono', 0, null, 'WBX', 'link', null, 1]));
});

test('ClaimPanel connected mode uses panel.heading and has no back link', () => {
  panel({ readOnly: false });
  expect(ser([screen.queryByRole('heading', { name: 'Sua migração' }) !== null, screen.queryByText('Consultar outro endereço')])).toBe(ser([true, null]));
});

test('ClaimPanel shows each loading step inside aria-live=polite', () => {
  h.state = { state: 'loading', step: 'shard' };
  panel();
  const shardText = !!screen.queryByText('Consultando o snapshot…')?.closest('[aria-live="polite"]');
  cleanup();
  h.state = { state: 'loading', step: 'reads' };
  panel();
  const readsText = !!screen.queryByText('Lendo saldos na rede…')?.closest('[aria-live="polite"]');
  expect(ser([shardText, readsText])).toBe(ser([true, true]));
});

test('ClaimPanel shardFailed and rpcFailed alerts retry through Tentar de novo', () => {
  const got = (['shardFailed', 'rpcFailed'] as const).map((key) => {
    const retry = vi.fn();
    h.state = { state: 'error', key, retry };
    panel();
    const title = screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent;
    fireEvent.click(screen.queryByRole('button', { name: 'Tentar de novo' })!);
    cleanup();
    return [title, retry.mock.calls.length];
  });
  expect(ser(got)).toBe(ser([['Não foi possível carregar o snapshot', 1], ['Não foi possível ler a rede', 1]]));
});

test('ClaimPanel notEligible shows the alert with block N and date, and no list or textbox', async () => {
  renderWithWagmi(<ClaimPanel account={NON_HOLDER} readOnly />, { state: MB_STATE, files: { '/proofs/f3.json': shard('f3') } });
  await waitFor(() => expect(alertText()).toContain('no bloco 26438039 (2 de novembro de 2025), o momento'));
  expect(ser([alertText()?.startsWith('Endereço fora do snapshot'), document.querySelectorAll('dl').length, screen.queryAllByRole('textbox').length])).toBe(
    ser([true, 0, 0]),
  );
});

test('ClaimPanel blocked, rootMismatch, alreadyClaimed and noOldBalance show their alert plus the list', () => {
  const cases = [
    done({ kind: 'blocked' }),
    done({ kind: 'rootMismatch' }),
    done({ kind: 'alreadyClaimed', claimed: 100n * WBX, remaining: 0n }),
    done({ kind: 'noOldBalance', remaining: 60n * WBX, claimed: 40n * WBX, oldBalance: 0n }),
  ];
  const got = cases.map((s) => {
    h.state = s;
    panel();
    const r = [alertText(), texts('dd').at(-1), screen.queryByText('✓ Prova conferida com a raiz do contrato')];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      ['Este endereço não pode migrarA migração não está disponível para este endereço. Se acha que é um engano, fale com a WibxCo pelos canais oficiais.', '0 WBX', null],
      ['Dados do snapshot não conferemA prova deste endereço não confere com o registro gravado no contrato Migrator. Por segurança, o envio está bloqueado. Não use outro site; aguarde avisos nos canais oficiais da WibxCo.', '0 WBX', null],
      ['Migração já feitaEste endereço já migrou todo o teto do snapshot (100 WBX). Não há mais nada a migrar.', '0 WBX', null],
      ['Sem WBX antigo nesta carteiraEste endereço ainda pode migrar 60 WBX, mas a carteira não tem WBX antigo agora. Para migrar, o WBX antigo precisa estar nesta carteira.', '0 WBX', null],
    ]),
  );
});

test('ClaimPanel shows the shortfall note when the old balance is below the remaining cap', () => {
  h.state = done({ oldBalance: 40n * WBX, claimable: 40n * WBX, shortfall: true });
  panel();
  expect(ser([document.querySelector('.note')?.textContent, texts('dd').at(-1)])).toBe(
    ser(['Você tem menos WBX antigo hoje do que tinha no snapshot. Pode migrar o restante depois, se voltar a ter esse saldo nesta carteira.', '40 WBX']),
  );
});

test('ClaimPanel focuses its heading only with autoFocus', () => {
  h.state = { state: 'loading', step: 'shard' };
  panel();
  const before = document.activeElement?.tagName;
  cleanup();
  panel({ autoFocus: true });
  expect(ser([before, document.activeElement?.tagName, document.activeElement?.textContent])).toBe(ser(['BODY', 'H1', 'Consulta de endereço']));
});

test('ClaimPanel connected shows Sua migração and a 5th row Saldo de WBX novo for MB Cold 1', async () => {
  panel({ readOnly: false });
  await waitFor(() => expect(screen.queryByText('Saldo de WBX novo')).not.toBeNull());
  expect(ser([screen.queryByRole('heading', { level: 1 })?.textContent, listTexts('dt'), listTexts('dd')])).toBe(
    ser([
      'Sua migração',
      ['Teto no snapshot (bloco 26438039)', 'Já migrado', 'Saldo de WBX antigo hoje', 'Migrável agora', 'Saldo de WBX novo'],
      ['5.125.489.957,55', '0', '5.125.489.957,55', '5.125.489.957,55 WBX', '0'],
    ]),
  );
});

test('ClaimPanel read-only has a primary Conecte esta carteira para migrar above the back link that calls onConnect', () => {
  h.state = done({});
  const onConnect = vi.fn();
  panel({ onConnect });
  const b = screen.queryByRole('button', { name: 'Conecte esta carteira para migrar' });
  if (b) fireEvent.click(b);
  expect(ser([buttonsInOrder(), onConnect.mock.calls.length, screen.queryByText('Saldo de WBX novo')])).toBe(
    ser([[['Conecte esta carteira para migrar', 'btn btn-primary'], ['Consultar outro endereço', 'link']], 1, null]),
  );
});

test('ClaimPanel read-only offers Conecte esta carteira para migrar only for kind ok; loading, a read error and every other kind show only the back link', () => {
  const cases: EligibilityState[] = [
    { state: 'loading', step: 'shard' },
    { state: 'error', key: 'rpcFailed', retry: vi.fn() },
    done({ kind: 'notEligible' }),
    done({ kind: 'blocked' }),
    done({ kind: 'rootMismatch' }),
    done({ kind: 'alreadyClaimed', claimed: 100n * WBX, remaining: 0n }),
    done({ kind: 'noOldBalance', remaining: 60n * WBX, claimed: 40n * WBX, oldBalance: 0n }),
    done({}),
  ];
  const got = cases.map((s) => {
    h.state = s;
    panel();
    const r = [screen.queryByRole('button', { name: 'Conecte esta carteira para migrar' }) !== null, screen.queryByRole('button', { name: 'Consultar outro endereço' }) !== null];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(ser([...Array(7).fill([false, true]), [true, true]]));
});

test('ClaimPanel connected has no read-only connect button', () => {
  h.state = done({});
  panel({ readOnly: false, onConnect: vi.fn() });
  expect(screen.queryByRole('button', { name: 'Conecte esta carteira para migrar' })).toBeNull();
});

test('ClaimPanel renders the alert prop directly under the h1', () => {
  h.state = done({});
  panel({ alert: { k: 'rejected' } });
  const h1 = screen.queryByRole('heading', { level: 1 });
  expect(ser([h1?.nextElementSibling?.getAttribute('role'), h1?.nextElementSibling?.querySelector('.alert-title')?.textContent])).toBe(
    ser(['alert', 'Você cancelou na carteira']),
  );
});

// ---- connected action (07-04) ----

const mb = MB.toLowerCase();
const FULL = '5125489957.554348246791014';
const SHOWN = '5.125.489.957,55';
const EXACT = '5.125.489.957,554348246791014';
const mbState = (over: Partial<ChainState> = {}): ChainState => ({ ...MB_STATE, old: { [mb]: CAP }, sent: [], ...over });
// Chain 1 without multicall3, so the harness still answers the eligibility reads one eth_call at a time.
const CHAIN_1: Chain = { ...mainnet, contracts: {} };
const connectedPanel = (state: ChainState = mbState(), chains: readonly [Chain, ...Chain[]] = [foundry]) =>
  renderWithWagmi(<ClaimPanel account={MB} readOnly={false} />, { state, files: { '/proofs/8c.json': shard('8c') }, connected: MB, chains });
const box = () => screen.queryByRole('textbox', { name: 'Quantidade a migrar' }) as HTMLInputElement | null;
const primary = () => document.querySelector('button.btn-primary') as HTMLButtonElement | null;
// Ticks every soft-gate box on screen ("Vou conferir" x3, "Entendi").
const tick = () => (screen.queryAllByRole('checkbox') as HTMLInputElement[]).filter((b) => !b.checked).forEach((b) => fireEvent.click(b));
const type = (v: string) => fireEvent.change(box()!, { target: { value: v } });
const fieldError = () => {
  const e = document.querySelector('.field-error');
  return [e?.textContent ?? null, box()?.getAttribute('aria-invalid'), !!e?.id && (box()?.getAttribute('aria-describedby') ?? '').split(' ').includes(e.id)];
};
const mockClaim = (over: Partial<Claim> = {}): Claim => ({ mode: 'twoTx', step: 'approve', approveDone: false, phase: 'ready', error: null, send: vi.fn(), ...over });
const okState = () => done({ cap: CAP, remaining: CAP, oldBalance: CAP, claimable: CAP });

test('ClaimPanel connected MB defaults the amount field to the full-precision claimable, inputmode decimal, autocomplete off', async () => {
  connectedPanel();
  await waitFor(() => expect(box()).not.toBeNull());
  const b = box()!;
  expect(ser([b.value, b.type, b.getAttribute('inputmode'), b.getAttribute('autocomplete')])).toBe(ser([FULL, 'text', 'decimal', 'off']));
});

test('ClaimPanel connected MB on the approve step: primary Aprovar, the step list with the exact-approve note, no summary', async () => {
  connectedPanel();
  await waitFor(() => expect(primary()).not.toBeNull());
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  expect(ser([primary()?.textContent, texts('.steps li'), texts('.steps li.is-current'), texts('.steps + .note'), document.querySelector('.summary')])).toBe(
    ser([
      `Aprovar ${SHOWN} WBX`,
      [`Aprovar: autoriza o Migrator a queimar exatamente ${EXACT} WBX antigo`, 'Migrar: queima o WBX antigo e envia o WBX novo'],
      [`Aprovar: autoriza o Migrator a queimar exatamente ${EXACT} WBX antigo`],
      ['A aprovação é da quantidade exata, nunca ilimitada.'],
      null,
    ]),
  );
});

test('ClaimPanel step list heading Passos is level 2 and no level-3 heading renders', () => {
  h.state = okState();
  h.claim = mockClaim();
  panel({ readOnly: false });
  expect(ser([screen.queryByRole('heading', { level: 2, name: 'Passos' }) !== null, document.querySelectorAll('h3').length])).toBe(ser([true, 0]));
});

test('ClaimPanel amount field: 1500,25 relabels the primary; 0, too much and a malformed value show their field error with aria-invalid; Máximo restores', () => {
  h.state = okState();
  h.claim = mockClaim();
  panel({ readOnly: false });
  tick();
  type('1500,25');
  const relabel = [primary()?.textContent, primary()?.disabled, ser(h.params?.amount), fieldError()];
  type('0');
  const zero = [...fieldError(), primary()?.disabled, h.params?.enabled];
  type('9999999999');
  const exceeds = fieldError();
  type('1,2,3');
  const format = fieldError();
  fireEvent.click(screen.queryByRole('button', { name: 'Usar o máximo migrável' })!);
  expect(ser([relabel, zero, exceeds, format, box()?.value, screen.queryByRole('button', { name: 'Usar o máximo migrável' })?.textContent])).toBe(
    ser([
      ['Aprovar 1.500,25 WBX', false, ser(1500250000000000000000n), [null, 'false', false]],
      ['Digite uma quantidade maior que zero.', 'true', true, true, false],
      [`O máximo migrável agora é ${SHOWN} WBX.`, 'true', true],
      ['Use só números e uma vírgula para os decimais, por exemplo 1500,25.', 'true', true],
      FULL,
      'Máximo',
    ]),
  );
});

test('ClaimPanel primary is disabled with the loading copy while simulating, signing or pending; signing badges the current step', () => {
  h.state = okState();
  const got = (['simulating', 'signing', 'pending'] as const).map((phase) => {
    h.claim = mockClaim({ phase });
    panel({ readOnly: false });
    const badge = document.querySelector('.steps li.is-current .badge.badge-awaiting');
    const r = [primary()?.disabled, primary()?.textContent, !!screen.queryAllByText(primary()?.textContent ?? '-').find((e) => e.closest('[aria-live="polite"]')), badge?.textContent ?? null, badge?.querySelector('[aria-hidden="true"]')?.textContent ?? null];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      [true, 'Simulando a transação…', true, null, null],
      [true, 'Confirme na sua carteira…', true, '… Aguardando assinatura', '…'],
      [true, 'Confirme na sua carteira…', true, null, null],
    ]),
  );
});

test('ClaimPanel on the wrong network keeps the primary disabled and useClaim off', async () => {
  const s = mbState({ calls: [] });
  connectedPanel(s, [CHAIN_1, foundry]);
  await waitFor(() => expect(box()).not.toBeNull());
  await new Promise((r) => setTimeout(r, 50));
  expect(ser([primary()?.disabled, h.params?.enabled, screen.queryByRole('button', { name: 'Usar o máximo migrável' })?.hasAttribute('disabled'), s.calls!.filter((c) => c.functionName === 'approve').length])).toBe(
    ser([true, false, true, 0]),
  );
});

test('ClaimPanel with a proof that does not match the on-chain root renders no amount field and no primary', () => {
  h.state = done({ kind: 'rootMismatch' });
  panel({ readOnly: false });
  expect(ser([box(), primary(), screen.queryAllByRole('button').length])).toBe(ser([null, null, 0]));
});

test('ClaimPanel with allowance >= amount shows Aprovação suficiente, Migrar and the irreversible summary and its Entendi box right above it', async () => {
  connectedPanel(mbState({ allowance: { [mb]: CAP } }));
  await waitFor(() => expect(primary()?.textContent).toBe(`Migrar ${SHOWN} WBX`));
  const summary = document.querySelector('.summary');
  expect(ser([screen.queryByText(`Aprovação suficiente para ${SHOWN} WBX`) !== null, texts('.steps li.is-done').length, texts('.steps li.is-current'), summary?.textContent, primary()?.previousElementSibling?.previousElementSibling === summary])).toBe(
    ser([true, 1, ['Migrar: queima o WBX antigo e envia o WBX novo'], `Ao migrar, ${EXACT} WBX antigo serão queimados e ${EXACT} WBX novo serão enviados para ${MB}. Isso não pode ser desfeito.`, true]),
  );
});

test('ClaimPanel back from an approve of part of the cap starts at that amount and goes straight to Migrar', async () => {
  renderWithWagmi(<ClaimPanel account={MB} readOnly={false} approved={1000n * WBX} />, {
    state: mbState({ allowance: { [mb]: 1000n * WBX } }),
    files: { '/proofs/8c.json': shard('8c') },
    connected: MB,
    chains: [foundry],
  });
  await waitFor(() => expect(primary()?.textContent).toBe('Migrar 1.000 WBX'));
  expect(box()?.value).toBe('1000');
});

test('ClaimPanel atomic mode: one current step, Aprovar e migrar with the irreversible summary right above it, the exact-approve note kept', () => {
  h.state = okState();
  const send = vi.fn();
  h.claim = mockClaim({ mode: 'atomic', send });
  panel({ readOnly: false });
  const summary = document.querySelector('.summary');
  tick();
  fireEvent.click(primary()!);
  expect(ser([texts('.steps li'), texts('.steps li.is-current'), primary()?.textContent, summary?.textContent, primary()?.previousElementSibling?.previousElementSibling === summary, texts('.steps + .note'), send.mock.calls.length])).toBe(
    ser([
      ['Sua carteira faz os dois passos em uma única confirmação.'],
      ['Sua carteira faz os dois passos em uma única confirmação.'],
      `Aprovar e migrar ${SHOWN} WBX`,
      `Ao migrar, ${EXACT} WBX antigo serão queimados e ${EXACT} WBX novo serão enviados para ${MB}. Isso não pode ser desfeito.`,
      true,
      ['A aprovação é da quantidade exata, nunca ilimitada.'],
      1,
    ]),
  );
});

test('ClaimPanel allowanceLow offers Migrar {allowance} WBX (sets the amount) and Aprovar de novo (sends a new approve)', () => {
  h.state = okState();
  const send = vi.fn();
  h.claim = mockClaim({ error: { key: 'allowanceLow', allowance: 400n * WBX }, send });
  panel({ readOnly: false });
  const title = screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent;
  const body = screen.queryByRole('alert')?.querySelector('p')?.textContent;
  fireEvent.click(screen.queryByRole('button', { name: 'Migrar 400 WBX' })!);
  fireEvent.click(screen.queryByRole('button', { name: 'Aprovar de novo' })!);
  expect(ser([title, body, box()?.value, send.mock.calls.length])).toBe(
    ser(['A aprovação ficou menor que a quantidade', `Sua carteira aprovou 400 WBX, menos que os ${SHOWN} WBX pedidos.`, '400', 1]),
  );
});

test('ClaimPanel shows rejected and simulationFailed (with the error name) as alerts under the heading, and a simulated amountExceeds inline', () => {
  h.state = okState();
  const got = [{ key: 'rejected' }, { key: 'simulationFailed', reason: 'ERC20ExceededCap' }, { key: 'amountExceeds' }].map((error) => {
    h.claim = mockClaim({ error: error as Claim['error'] });
    panel({ readOnly: false });
    const h1 = screen.queryByRole('heading', { level: 1 });
    const r = [h1?.nextElementSibling?.getAttribute('role') === 'alert' ? alertText() : null, fieldError()[0]];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      ['Você cancelou na carteiraNada foi enviado. Clique no botão de novo quando quiser continuar.', null],
      ['A transação seria recusadaAntes de enviar, o site testa a transação, e o teste mostrou que o contrato recusaria o pedido (ERC20ExceededCap). Nada foi enviado e nenhuma taxa foi cobrada.', null],
      [null, `O máximo migrável agora é ${SHOWN} WBX.`],
    ]),
  );
});

test('ClaimPanel connected MB approves exactly, then migrates, and ends on Migração já feita', async () => {
  const s = mbState();
  connectedPanel(s);
  await waitFor(() => expect(primary()).not.toBeNull());
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  fireEvent.click(primary()!);
  await waitFor(() => expect(screen.queryByText(`Aprovação suficiente para ${SHOWN} WBX`)).not.toBeNull());
  await waitFor(() => expect(primary()?.textContent).toBe(`Migrar ${SHOWN} WBX`));
  expect(primary()?.disabled).toBe(true);
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  fireEvent.click(primary()!);
  await waitFor(() => expect(alertText()?.startsWith('Migração já feita')).toBe(true));
  expect(ser([s.sent![0]?.data, s.claimed?.[mb], s.wbx?.[mb], s.allowance?.[mb], primary()])).toBe(
    ser([encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [BUILD.migrator, CAP] }), CAP, CAP, 0n, null]),
  );
});

test('ClaimPanel stamps each sent entry with base = the on-chain claimed at send time (CR-01)', async () => {
  const onSent = vi.fn();
  renderWithWagmi(<ClaimPanel account={MB} readOnly={false} onSent={onSent} />, {
    state: mbState({ claimed: { [mb]: 600n * WBX } }),
    files: { '/proofs/8c.json': shard('8c') },
    connected: MB,
  });
  await waitFor(() => expect(primary()).not.toBeNull());
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  fireEvent.click(primary()!);
  await waitFor(() => expect(onSent.mock.calls.length).toBe(1));
  expect(ser([onSent.mock.calls[0]![0].step, onSent.mock.calls[0]![0].base])).toBe(ser(['approve', (600n * WBX).toString()]));
});

// ---- one alert per screen (08-02) ----

// [alert count, title of each alert, the single alert is the h1's next element sibling]
const alerts = () => {
  const all = screen.queryAllByRole('alert');
  const h1 = screen.queryByRole('heading', { level: 1 });
  return [all.length, all.map((a) => a.querySelector('.alert-title')?.textContent), all.length === 1 && h1?.nextElementSibling === all[0]];
};

test('ClaimPanel with the rejected alert prop and a noOldBalance result shows one alert, the prop, under the h1', () => {
  h.state = done({ kind: 'noOldBalance', oldBalance: 0n });
  panel({ alert: { k: 'rejected' } });
  expect(ser(alerts())).toBe(ser([1, ['Você cancelou na carteira'], true]));
});

test('ClaimPanel with a simulationFailed flow error and a non-ok result shows only the flow alert', () => {
  h.state = done({ kind: 'noOldBalance', oldBalance: 0n });
  h.claim = mockClaim({ error: { key: 'simulationFailed' } });
  panel({ readOnly: false });
  expect(ser(alerts())).toBe(ser([1, ['A transação seria recusada'], true]));
});

test('ClaimPanel alert priority: a read error beats the prop and the flow error; the prop beats the flow error, which beats the state alert', () => {
  const retry = vi.fn();
  const err: EligibilityState = { state: 'error', key: 'rpcFailed', retry };
  const got = [
    { state: err, claim: mockClaim(), alert: { k: 'rejected' as const } },
    { state: err, claim: mockClaim({ error: { key: 'simulationFailed' } }), alert: null },
    { state: done({ kind: 'noOldBalance', oldBalance: 0n }), claim: mockClaim({ error: { key: 'simulationFailed' } }), alert: { k: 'rejected' as const } },
  ].map(({ state, claim, alert }) => {
    h.state = state;
    h.claim = claim;
    panel({ readOnly: false, alert });
    const r = alerts();
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(ser([[1, ['Não foi possível ler a rede'], true], [1, ['Não foi possível ler a rede'], true], [1, ['Você cancelou na carteira'], true]]));
});

// WR-05: a lingering wallet error must not hide the only retry of a screen without data.
test('ClaimPanel with the rejected alert prop over a read error shows the read error and its retry', () => {
  const retry = vi.fn();
  h.state = { state: 'error', key: 'rpcFailed', retry };
  h.claim = mockClaim();
  panel({ readOnly: false, alert: { k: 'rejected' } });
  const got = alerts();
  fireEvent.click(screen.queryByRole('button', { name: 'Tentar de novo' })!);
  expect(ser([got, retry.mock.calls.length])).toBe(ser([[1, ['Não foi possível ler a rede'], true], 1]));
});

// WR-05: reads target the build chain whatever the wallet is on, so a read-only lookup keeps its eligibility alert.
test('ClaimPanel read-only on the wrong network still shows the eligibility alert', () => {
  h.wrong = true;
  const got = (['blocked', 'rootMismatch', 'alreadyClaimed', 'noOldBalance'] as const).map((kind) => {
    h.state = done({ kind });
    panel();
    const r = alerts();
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      [1, ['Este endereço não pode migrar'], true],
      [1, ['Dados do snapshot não conferem'], true],
      [1, ['Migração já feita'], true],
      [1, ['Sem WBX antigo nesta carteira'], true],
    ]),
  );
});

// WR-05: the integrity warning and the read-error retry survive the wrong network in connected mode too.
test('ClaimPanel connected on the wrong network still shows rootMismatch and the read error with its retry', () => {
  h.wrong = true;
  h.claim = mockClaim();
  h.state = done({ kind: 'rootMismatch' });
  panel({ readOnly: false, alert: { k: 'rejected' } });
  const mismatch = alerts();
  cleanup();
  const retry = vi.fn();
  h.state = { state: 'error', key: 'rpcFailed', retry };
  panel({ readOnly: false, alert: { k: 'rejected' } });
  const readError = alerts();
  fireEvent.click(screen.queryByRole('button', { name: 'Tentar de novo' })!);
  cleanup();
  h.state = done({ kind: 'blocked' });
  panel({ readOnly: false });
  expect(ser([mismatch, readError, retry.mock.calls.length, alerts()])).toBe(
    ser([[1, ['Dados do snapshot não conferem'], true], [1, ['Não foi possível ler a rede'], true], 1, [0, [], false]]),
  );
});

test('ClaimPanel with an eligibility read error shows only that alert, with its retry action', () => {
  const retry = vi.fn();
  h.state = { state: 'error', key: 'rpcFailed', retry };
  h.claim = mockClaim();
  panel({ readOnly: false });
  const got = alerts();
  fireEvent.click(screen.queryByRole('button', { name: 'Tentar de novo' })!);
  expect(ser([got, retry.mock.calls.length])).toBe(ser([[1, ['Não foi possível ler a rede'], true], 1]));
});

test('ClaimPanel notEligible with the snapshot date still pending has no empty () in the single alert body', () => {
  h.state = done({ kind: 'notEligible' });
  panel();
  const all = screen.queryAllByRole('alert');
  expect(ser([all.length, all[0]?.querySelector('p')?.textContent])).toBe(
    ser([1, 'Este endereço não tinha WBX antigo no bloco 26438039, o momento em que os saldos foram registrados. Só quem tinha saldo nesse momento pode migrar.']),
  );
});

test('ClaimPanel on the wrong network renders no alert at all, even with the alert prop and a flow error', async () => {
  h.state = okState();
  h.claim = mockClaim({ error: { key: 'simulationFailed' } });
  renderWithWagmi(<ClaimPanel account={MB} readOnly={false} alert={{ k: 'rejected' }} />, { state: mbState(), files: { '/proofs/8c.json': shard('8c') }, connected: MB, chains: [CHAIN_1, foundry] });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Usar o máximo migrável' })?.hasAttribute('disabled')).toBe(true));
  expect(screen.queryAllByRole('alert').length).toBe(0);
});

test('ClaimPanel screen heading is level 1 with the screen-heading class and takes focus with autoFocus', () => {
  h.state = done({});
  panel({ autoFocus: true });
  const h1 = screen.queryByRole('heading', { level: 1 });
  expect(ser([h1?.className, document.activeElement === h1, screen.queryByRole('heading', { level: 2, name: 'Consulta de endereço' }) === null])).toBe(ser(['screen-heading', true, true]));
});

test('ClaimPanel connected shows what the wallet will show for the current request right before the summary and the primary; never in read-only', () => {
  h.state = okState();
  const got = (
    [
      [{ step: 'approve' }, 'Aprovação. Pode aparecer como "Approve", "Spending cap" ou "Permitir".'],
      [{ step: 'claim', approveDone: true }, 'Interação com contrato (migração). Pode aparecer como "Claim" ou "Contract interaction".'],
      [{ mode: 'atomic' }, 'Um único pedido com os dois passos juntos: a aprovação e a migração.'],
    ] as [Partial<Claim>, string][]
  ).map(([over, type]) => {
    h.claim = mockClaim(over);
    panel({ readOnly: false });
    const preview = screen.queryByRole('region', { name: 'O que você vai ver na sua carteira' });
    const send = preview?.nextElementSibling;
    const order = [...(send?.querySelectorAll('.summary, input, .btn-primary') ?? [])].map((x) => x.className || x.tagName);
    const r = [
      preview?.querySelector('dd')?.textContent === type,
      preview?.textContent?.includes(BUILD.migrator),
      order.join(),
    ];
    cleanup();
    return r;
  });
  h.claim = mockClaim();
  panel();
  expect(ser([got, screen.queryByRole('region', { name: 'O que você vai ver na sua carteira' })])).toBe(ser([
      [
        [true, true, 'btn btn-primary btn-send'],
        [true, true, 'summary,INPUT,btn btn-primary btn-send'],
        [true, true, 'summary,INPUT,btn btn-primary btn-send'],
      ],
      null,
    ]));
});

// ---- soft gates and the journey around the panel ----

const gateText = () => document.getElementById(primary()?.getAttribute('aria-describedby') ?? '-')?.textContent;
const now = () => document.querySelector('.rail [aria-current="step"] .rail-title')?.textContent;

test('ClaimPanel approve unlocks only with the three Vou conferir boxes; unticking one locks it again', () => {
  h.state = okState();
  h.claim = mockClaim();
  panel({ readOnly: false });
  const start = [primary()?.disabled, gateText()];
  tick();
  const all = [primary()?.disabled, gateText()];
  fireEvent.click(screen.getByRole('checkbox', { name: 'Vou conferir: Quantidade' }));
  expect(ser([start, all, primary()?.disabled, gateText(), screen.queryByText('Antes de clicar: neste passo nada sai da sua carteira') !== null])).toBe(
    ser([
      [true, 'Marque os 3 itens que você vai conferir na tela da carteira. Faltam 3.'],
      [false, 'Tudo conferido. Ao clicar, a carteira abre o pedido para você confirmar.'],
      true,
      'Marque os 3 itens que você vai conferir na tela da carteira. Faltam 1.',
      true,
    ]),
  );
});

test('ClaimPanel migrate unlocks only with Entendi, ticked for the exact amount: a new amount locks it again', () => {
  h.state = okState();
  h.claim = mockClaim({ step: 'claim', approveDone: true });
  panel({ readOnly: false });
  const box = screen.getByRole('checkbox', { name: 'Entendi: depois de confirmar, não existe volta para o WBX antigo.' });
  const start = [primary()?.disabled, gateText()];
  fireEvent.click(box);
  const on = primary()?.disabled;
  fireEvent.click(box);
  const off = primary()?.disabled;
  fireEvent.click(box);
  type('1000');
  expect(ser([start, on, off, primary()?.disabled, texts('.balances .amount-display'), screen.queryByText('Quer parar aqui?') !== null])).toBe(
    ser([[true, ''], false, true, true, ['5.125.489.957,55 → 5.125.488.957,55', '0 → 1.000'], true]),
  );
  type('x');
  expect(document.querySelector('.balances')).toBeNull();
});

test('ClaimPanel atomic needs the three boxes and Entendi', () => {
  h.state = okState();
  h.claim = mockClaim({ mode: 'atomic' });
  panel({ readOnly: false });
  fireEvent.click(screen.getByRole('checkbox', { name: /^Entendi/ }));
  const onlyAck = primary()?.disabled;
  tick();
  expect(ser([onlyAck, primary()?.disabled, screen.queryByText('Quer parar aqui?')])).toBe(ser([true, false, null]));
});

test('ClaimPanel explains what to do while the wallet is open, per request', () => {
  h.state = okState();
  const got = (['approve', 'claim'] as const).map((step) => {
    h.claim = mockClaim({ step, approveDone: step === 'claim', phase: 'signing' });
    panel({ readOnly: false });
    const r = gateText();
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      'A janela da carteira abriu? Compare com os itens acima e confirme lá. Não feche esta página: ela acompanha a confirmação sozinha.',
      'Confira "Interacting with" na carteira e confirme. Esta página acompanha a transação sozinha; não precisa recarregar.',
    ]),
  );
});

test('ClaimPanel marks the journey stage and the line above the heading for each state', () => {
  const cases: [EligibilityState, Claim, boolean][] = [
    [okState(), mockClaim(), false],
    [okState(), mockClaim({ step: 'claim', approveDone: true }), false],
    [okState(), mockClaim({ mode: 'atomic' }), false],
    [done({ kind: 'alreadyClaimed' }), mockClaim(), false],
    [done({ kind: 'blocked' }), mockClaim(), false],
    [done({}), mockClaim(), true],
  ];
  const got = cases.map(([state, claim, readOnly]) => {
    h.state = state;
    h.claim = claim;
    panel({ readOnly });
    const r = [now(), document.querySelector('.stage-tag')?.textContent, !!document.querySelector('.flow-side .never')];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      ['Aprovar', 'Etapa 4 · Passo 1 de 2Pede confirmação', true],
      ['Migrar', 'Etapa 5 · Passo 2 de 2Não pode ser desfeito', true],
      ['Aprovar', 'Etapa 4 · AprovarNão pode ser desfeito', true],
      ['Pronto', 'Etapa 6 · Pronto', true],
      ['Conectar', 'Etapa 3 · ConectarSó leitura', true],
      ['Consultar', 'Etapa 2 · ConsultarNada é assinado', false],
    ]),
  );
});

test('ClaimPanel: the preview tabs change the wallet shown and report it; the rail opens the rehearsal at the current request', () => {
  h.state = okState();
  const onWallet = vi.fn();
  const onRehearse = vi.fn();
  h.claim = mockClaim();
  panel({ readOnly: false, onWallet, onRehearse });
  fireEvent.click(screen.getByRole('button', { name: 'Ledger' }));
  fireEvent.click(screen.getByRole('button', { name: 'Flex / Stax' }));
  const src = document.querySelector('.shot img')?.getAttribute('src');
  fireEvent.click(screen.getByRole('button', { name: 'Ver este passo no ensaio' }));
  cleanup();
  h.claim = mockClaim({ step: 'claim', approveDone: true });
  panel({ readOnly: false, onRehearse });
  fireEvent.click(screen.getByRole('button', { name: 'Trezor' }));
  fireEvent.click(screen.getByRole('button', { name: 'Ver este passo no ensaio' }));
  expect(ser([src, onWallet.mock.calls, onRehearse.mock.calls])).toBe(ser(['/guia/img/ledger-flex/04-approve.png', [['ledger-nano'], ['ledger-flex']], [['approve'], ['claim']]]));
});
