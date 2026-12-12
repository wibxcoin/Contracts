import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useState } from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { encodeFunctionData, erc20Abi, type Address, type Chain } from 'viem';
import { foundry, mainnet } from 'viem/chains';
import { afterEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import type { Claim } from '../claim.ts';
import type { EligibilityState } from '../eligibility.ts';
import { renderWithWagmi, ser, type ChainState } from '../test/rpc.ts';
import type { WalletId } from '../wallets.ts';
import { LookupResult } from './Balances.tsx';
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
  Object.values(spies).forEach((x) => x.mockClear());
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const shard = (xx: string) => JSON.parse(readFileSync(resolve(ROOT, `packages/snapshot/out/26438039/proofs/${xx}.json`), 'utf8'));
const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' as Address;
const NON_HOLDER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const CAP = 5125489957554348246791014000n;
const WBX = 10n ** 18n;
const MB_STATE: ChainState = { root: BUILD.root, old: { [MB.toLowerCase()]: CAP }, blockTimestamp: 1762041600n };

type Props = Parameters<typeof ClaimPanel>[0];
const spies = { onSent: vi.fn(), onReconnect: vi.fn(), onLookup: vi.fn(), onStep: vi.fn(), onWallet: vi.fn() };
// App holds the step and the wallet (nav.ts); this host does the same.
function Host({ step: first = 'amount', wallet: w = 'metamask', ...over }: Partial<Props>) {
  const [step, setStep] = useState(first);
  const [wallet, setWallet] = useState<WalletId>(w);
  return (
    <ClaimPanel
      account={MB}
      {...spies}
      {...over}
      step={step}
      onStep={(x) => {
        spies.onStep(x);
        setStep(x);
      }}
      wallet={wallet}
      onWallet={(x) => {
        spies.onWallet(x);
        setWallet(x);
      }}
    />
  );
}
const panel = (over: Partial<Props> = {}) => renderWithWagmi(<Host {...over} />, { state: MB_STATE, files: { '/proofs/8c.json': shard('8c') } });
// The read-only answer for a pasted address.
const result = (account: Address = MB, onNext = vi.fn()) => {
  renderWithWagmi(<LookupResult account={account} onNext={onNext} />, { state: MB_STATE, files: { '/proofs/8c.json': shard('8c'), '/proofs/f3.json': shard('f3') } });
  return onNext;
};
const texts = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.textContent);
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

const balances = () => [texts('.kv dt'), texts('.kv dd')];
const h1 = () => screen.queryAllByRole('heading', { level: 1 }).map((x) => x.textContent);

test('LookupResult shows the amount MB Cold 1 can migrate, its balances from the shard and the chain, and goes back to the doors', async () => {
  const onNext = result();
  await waitFor(() => expect(screen.queryByText('Este endereço pode migrar agora')).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Voltar e escolher o próximo passo' }));
  expect(ser([document.querySelector('.amount-display')?.textContent, screen.queryByText(MB)?.className, balances(), screen.queryByText('✓ Prova conferida com a raiz do contrato') !== null, onNext.mock.calls.length, screen.queryAllByRole('textbox').length, alertText()])).toBe(
    ser([
      '5.125.489.957,55',
      'mono',
      [
        ['Teto no snapshot (bloco 26438039)', 'Já migrado', 'Saldo de WBX antigo hoje', 'Migrável agora'],
        ['5.125.489.957,55', '0', '5.125.489.957,55', '5.125.489.957,55'],
      ],
      true,
      1,
      0,
      null,
    ]),
  );
});

test('LookupResult never offers to connect, whatever the address can do', () => {
  const got = ([{}, { kind: 'blocked' }, { kind: 'alreadyClaimed' }, { shortfall: true }] as const).map((x) => {
    h.state = done(x);
    result();
    const out = [screen.getAllByRole('button').map((b) => b.textContent), screen.queryByText(/^Você tem menos WBX antigo/) !== null];
    cleanup();
    return out;
  });
  const back = ['Voltar e escolher o próximo passo'];
  expect(ser(got)).toBe(ser([[back, false], [back, false], [back, false], [back, true]]));
});

test('no balance row shows when nothing was read: a malformed leaf is never "0 migrated"', () => {
  h.state = { state: 'done', result: { kind: 'rootMismatch', remaining: 0n, claimable: 0n, shortfall: false }, leaf: null, refetch: vi.fn() } as unknown as EligibilityState;
  result();
  const lookup = document.querySelectorAll('dl').length;
  cleanup();
  panel();
  expect([lookup, document.querySelectorAll('dl').length, alertText()?.includes('Dados do snapshot não conferem')]).toEqual([0, 0, true]);
});

test('LookupResult notEligible names the block and its date, with no balances', async () => {
  result(NON_HOLDER);
  await waitFor(() => expect(alertText()).toContain('no bloco 26438039 (2 de novembro de 2025), o momento'));
  expect(ser([alertText()?.startsWith('Endereço fora do snapshot'), document.querySelectorAll('dl').length])).toBe(ser([true, 0]));
});

test('LookupResult and ClaimPanel show each loading step inside aria-live=polite, and a read error with its retry', () => {
  const got = [() => result(), () => panel()].map((show) => {
    const steps = (['shard', 'reads'] as const).map((step) => {
      h.state = { state: 'loading', step };
      show();
      const x = !!screen.queryByText(step === 'shard' ? 'Consultando o snapshot…' : 'Lendo saldos na rede…')?.closest('[aria-live="polite"]');
      cleanup();
      return x;
    });
    const errors = (['shardFailed', 'rpcFailed'] as const).map((key) => {
      const retry = vi.fn();
      h.state = { state: 'error', key, retry };
      show();
      const title = screen.queryByRole('alert')?.querySelector('.alert-title')?.textContent;
      fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
      cleanup();
      return [title, retry.mock.calls.length];
    });
    return [steps, errors];
  });
  const want = [[true, true], [['Não foi possível carregar o snapshot', 1], ['Não foi possível ler a rede', 1]]];
  expect(ser(got)).toBe(ser([want, want]));
});

test('ClaimPanel: an address that cannot migrate gets a screen of its own, with what happened first and no way to send', () => {
  const cases = [
    done({ kind: 'notEligible' }),
    done({ kind: 'blocked' }),
    done({ kind: 'rootMismatch' }),
    done({ kind: 'alreadyClaimed', claimed: 100n * WBX, remaining: 0n }),
    done({ kind: 'noOldBalance', remaining: 60n * WBX, claimed: 40n * WBX, oldBalance: 0n }),
  ];
  const got = cases.map((state) => {
    h.state = state;
    panel();
    const a = screen.getByRole('alert');
    const out = [a.querySelector('.safe')?.textContent, h1(), a.querySelector(':scope > p')?.textContent, a.classList.contains('is-stop'), screen.queryAllByRole('button').map((b) => b.textContent), document.querySelector('.btn-send')?.textContent ?? null];
    cleanup();
    return out;
  });
  expect(ser(got)).toBe(
    ser([
      ['Nada foi enviado', ['Endereço fora do snapshot'], 'Este endereço não tinha WBX antigo no bloco 26438039, o momento em que os saldos foram registrados. Só quem tinha saldo nesse momento pode migrar.', false, ['Consultar outro endereço'], null],
      ['Nada foi enviado', ['Este endereço não pode migrar'], 'A migração não está disponível para este endereço. Se acha que é um engano, fale com a WibxCo pelos canais oficiais.', false, [], null],
      ['Envio bloqueado por segurança', ['Dados do snapshot não conferem'], 'A prova deste endereço não confere com o registro gravado no contrato Migrator. Por segurança, o envio está bloqueado. Não use outro site; aguarde avisos nos canais oficiais da WibxCo.', true, [], null],
      ['Tudo certo', ['Migração já feita'], 'Este endereço já migrou todo o teto do snapshot (100 WBX). Não há mais nada a migrar.', false, ['Adicionar WBX à carteira', 'Copiar'], 'Adicionar WBX à carteira'],
      ['Nada foi enviado', ['Sem WBX antigo nesta carteira'], 'Este endereço ainda pode migrar 60 WBX, mas a carteira não tem WBX antigo agora. Para migrar, o WBX antigo precisa estar nesta carteira.', false, ['Consultar outro endereço'], null],
    ]),
  );
});

test('ClaimPanel shows the shortfall note, the new balance row and the account in full', () => {
  h.state = done({ oldBalance: 40n * WBX, claimable: 40n * WBX, newBalance: 7n * WBX, shortfall: true });
  panel();
  expect(ser([h1(), document.querySelector('.note')?.textContent, balances()[1], screen.queryByText(MB) !== null])).toBe(
    ser([['Você pode migrar 40 WBX'], 'Você tem menos WBX antigo hoje do que tinha no snapshot. Pode migrar o restante depois, se voltar a ter esse saldo nesta carteira.', ['100', '0', '40', '40', '7'], true]),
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
  renderWithWagmi(<Host />, { state, files: { '/proofs/8c.json': shard('8c') }, connected: MB, chains });
const box = () => screen.queryByRole('textbox', { name: 'Quantidade a migrar' }) as HTMLInputElement | null;
const primary = () => document.querySelector('button.btn-send') as HTMLButtonElement | null;
// From the amount to the wallet confirmation.
const next = () => fireEvent.click(screen.getByRole('button', { name: /^Continuar com/ }));
// Ticks every soft-gate box on screen ("Vou conferir" x3, "Entendi").
const tick = () => (screen.queryAllByRole('checkbox') as HTMLInputElement[]).filter((b) => !b.checked).forEach((b) => fireEvent.click(b));
const type = (v: string) => fireEvent.change(box()!, { target: { value: v } });
const fieldError = () => {
  const e = document.querySelector('.field-error');
  return [e?.textContent ?? null, box()?.getAttribute('aria-invalid'), !!e?.id && (box()?.getAttribute('aria-describedby') ?? '').split(' ').includes(e.id)];
};
const mockClaim = (over: Partial<Claim> = {}): Claim => ({ mode: 'twoTx', step: 'approve', approveDone: false, phase: 'ready', error: null, send: vi.fn(), ...over });
const gateText = () => document.getElementById(primary()?.getAttribute('aria-describedby') ?? '-')?.textContent;
const okState = () => done({ cap: CAP, remaining: CAP, oldBalance: CAP, claimable: CAP });

test('ClaimPanel connected MB defaults the amount field to the full-precision claimable, inputmode decimal, autocomplete off', async () => {
  connectedPanel();
  await waitFor(() => expect(box()).not.toBeNull());
  const b = box()!;
  expect(ser([b.value, b.type, b.getAttribute('inputmode'), b.getAttribute('autocomplete')])).toBe(ser([FULL, 'text', 'decimal', 'off']));
});

// ---- step 1: the amount ----

test('ClaimPanel amount: the button never opens the wallet; 0, too much and a malformed value show their field error and lock it; Máximo restores', () => {
  h.state = okState();
  const send = vi.fn();
  h.claim = mockClaim({ send });
  panel();
  type('1500,25');
  const relabel = [primary()?.textContent, primary()?.disabled, ser(h.params?.amount), fieldError()];
  type('0');
  const zero = [...fieldError(), primary()?.disabled, h.params?.enabled];
  type('9999999999');
  const exceeds = fieldError();
  type('1,2,3');
  const format = fieldError();
  const max = screen.getByRole('button', { name: 'Usar o máximo migrável' });
  fireEvent.click(max);
  const restored = [box()?.value, max.textContent];
  fireEvent.click(primary()!);
  expect(ser([relabel, zero, exceeds, format, restored, spies.onStep.mock.calls, send.mock.calls.length])).toBe(
    ser([
      ['Continuar com 1.500,25 WBX', false, ser(1500250000000000000000n), [null, 'false', false]],
      ['Digite uma quantidade maior que zero.', 'true', true, true, false],
      [`O máximo migrável agora é ${SHOWN} WBX.`, 'true', true],
      ['Use só números e uma vírgula para os decimais, por exemplo 1500,25.', 'true', true],
      [FULL, 'Máximo'],
      [['confirm']],
      0,
    ]),
  );
});

test('ClaimPanel: a confirmation never shows without a chosen amount, and "Mudar a quantidade" goes back to it', () => {
  h.state = okState();
  h.claim = mockClaim();
  panel({ step: 'confirm' });
  const direct = [box() !== null, screen.queryAllByRole('checkbox').length];
  next();
  const confirm = [box(), screen.queryAllByRole('checkbox').length];
  fireEvent.click(screen.getByRole('button', { name: /Mudar a quantidade/ }));
  expect(ser([direct, confirm, box()?.value])).toBe(ser([[true, 0], [null, 3], FULL]));
});

test('ClaimPanel: an approval already on the chain offers the second confirmation, capped at what can migrate, or another amount', () => {
  const got = ([[400n * WBX, 100n * WBX], [40n * WBX, 100n * WBX]] as const).map(([allowance, claimable]) => {
    h.state = done({ allowance, claimable });
    h.claim = mockClaim({ step: 'claim', approveDone: true });
    panel();
    const title = h1()[0];
    fireEvent.click(primary()!);
    const out = [title, h1()[0], ser(h.params?.amount)];
    cleanup();
    return out;
  });
  h.state = done({ allowance: 40n * WBX, claimable: 100n * WBX });
  panel();
  fireEvent.click(screen.getByRole('button', { name: 'Migrar outra quantidade' }));
  expect(ser([got, box()?.value, spies.onStep.mock.calls.length])).toBe(
    ser([
      [
        ['Você já aprovou 100 WBX', 'Migrar 100 WBX', ser(100n * WBX)],
        ['Você já aprovou 40 WBX', 'Migrar 40 WBX', ser(40n * WBX)],
      ],
      '100',
      2,
    ]),
  );
});

// ---- step 2: one wallet request at a time ----

// The panel on its confirmation, with the claimable amount chosen.
const confirming = (over: Partial<Props> = {}) => {
  panel(over);
  next();
};

test('ClaimPanel on the wrong network keeps the primary disabled and useClaim off', async () => {
  const s = mbState({ calls: [] });
  connectedPanel(s, [CHAIN_1, foundry]);
  await waitFor(() => expect(box()).not.toBeNull());
  await new Promise((r) => setTimeout(r, 50));
  expect(ser([primary()?.disabled, h.params?.enabled, screen.queryByRole('button', { name: 'Usar o máximo migrável' })?.hasAttribute('disabled'), s.calls!.filter((c) => c.functionName === 'approve').length])).toBe(
    ser([true, false, true, 0]),
  );
});

test('ClaimPanel on the wrong network keeps the confirmation locked even with every box ticked', () => {
  h.wrong = true;
  h.state = okState();
  h.claim = mockClaim();
  panel({ step: 'confirm', approved: 1000n * WBX });
  tick();
  expect(ser([h1(), primary()?.disabled, h.params?.enabled])).toBe(ser([['Aprovar 1.000 WBX'], true, false]));
});

test('ClaimPanel approve: the exact amount in the lead, no irreversible summary, and it unlocks only with the three Vou conferir boxes', () => {
  h.state = okState();
  const send = vi.fn();
  h.claim = mockClaim({ send });
  confirming();
  const head = [document.querySelector('.eyebrow')?.textContent, h1(), document.querySelector('.lead')?.textContent?.includes(EXACT), document.querySelector('.summary')];
  const start = [primary()?.disabled, gateText()];
  tick();
  const all = [primary()?.disabled, gateText()];
  fireEvent.click(screen.getByRole('checkbox', { name: 'Vou conferir: Quantidade' }));
  const off = [primary()?.disabled, gateText()];
  tick();
  fireEvent.click(primary()!);
  expect(ser([head, start, all, off, send.mock.calls.length])).toBe(
    ser([
      ['Confirmação 1 de 2', [`Aprovar ${SHOWN} WBX`], true, null],
      [true, 'Marque os 3 itens que você vai conferir na tela da carteira. Faltam 3.'],
      [false, 'Tudo conferido. Ao clicar, a carteira abre o pedido para você confirmar.'],
      [true, 'Marque os 3 itens que você vai conferir na tela da carteira. Faltam 1.'],
      1,
    ]),
  );
});

test('ClaimPanel migrate: before and after, the irreversible summary right above Entendi, which is ticked for the exact amount', () => {
  h.state = okState();
  h.claim = mockClaim({ step: 'claim', approveDone: true });
  confirming();
  const ack = () => screen.getByRole('checkbox', { name: 'Entendi: depois de confirmar, não existe volta para o WBX antigo.' });
  const summary = document.querySelector('.summary');
  const head = [document.querySelector('.eyebrow')?.textContent, texts('.balances .amount-display'), summary?.textContent, primary()?.previousElementSibling?.previousElementSibling === summary];
  const start = [primary()?.disabled, gateText()];
  fireEvent.click(ack());
  const on = primary()?.disabled;
  fireEvent.click(ack());
  const off = primary()?.disabled;
  fireEvent.click(ack());
  fireEvent.click(screen.getByRole('button', { name: /Mudar a quantidade/ }));
  type('1000');
  next();
  expect(ser([head, start, on, off, primary()?.disabled, texts('.balances .amount-display')])).toBe(
    ser([
      ['Confirmação 2 de 2', [`${SHOWN} → 0`, `0 → ${SHOWN}`], `Ao migrar, ${EXACT} WBX antigo serão queimados e ${EXACT} WBX novo serão enviados para ${MB}. Isso não pode ser desfeito.`, true],
      [true, ''],
      false,
      true,
      true,
      ['5.125.489.957,55 → 5.125.488.957,55', '0 → 1.000'],
    ]),
  );
});

test('ClaimPanel atomic: one confirmation, the three boxes and Entendi, and the irreversible summary', () => {
  h.state = okState();
  const send = vi.fn();
  h.claim = mockClaim({ mode: 'atomic', send });
  confirming();
  const head = [h1(), document.querySelector('.lead')?.textContent, document.querySelector('.summary')?.textContent?.includes(MB)];
  fireEvent.click(screen.getByRole('checkbox', { name: /^Entendi/ }));
  const onlyAck = primary()?.disabled;
  tick();
  fireEvent.click(primary()!);
  expect(ser([head, onlyAck, send.mock.calls.length])).toBe(ser([[[`Aprovar e migrar ${SHOWN} WBX`], 'Sua carteira faz as duas confirmações de uma vez: aprovar e migrar.', true], true, 1]));
});

test('ClaimPanel primary is disabled with the loading copy while simulating, signing or pending; the way back locks once the wallet is open', () => {
  h.state = okState();
  const got = (['simulating', 'signing', 'pending'] as const).map((phase) => {
    h.claim = mockClaim({ phase });
    confirming();
    tick();
    const r = [primary()?.disabled, primary()?.textContent, (screen.getByRole('button', { name: /Mudar a quantidade/ }) as HTMLButtonElement).disabled];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(ser([[true, 'Simulando a transação…', false], [true, 'Confirme na sua carteira…', true], [true, 'Confirme na sua carteira…', true]]));
});

test('ClaimPanel explains what to do while the wallet is open, per request', () => {
  h.state = okState();
  const got = (['approve', 'claim'] as const).map((step) => {
    h.claim = mockClaim({ step, approveDone: step === 'claim', phase: 'signing' });
    confirming();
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

test('ClaimPanel shows what the wallet will show for the current request right before the summary and the primary, and only on the confirmation', () => {
  h.state = okState();
  const region = () => screen.queryByRole('region', { name: 'Compare com a sua carteira' });
  const got = (
    [
      [{ step: 'approve' }, 'Aprovação. Pode aparecer como "Approve", "Spending cap" ou "Permitir".'],
      [{ step: 'claim', approveDone: true }, 'Interação com contrato (migração). Pode aparecer como "Claim" ou "Contract interaction".'],
      [{ mode: 'atomic' }, 'Um único pedido com os dois passos juntos: a aprovação e a migração.'],
    ] as [Partial<Claim>, string][]
  ).map(([over, type]) => {
    h.claim = mockClaim(over);
    panel();
    const before = region();
    next();
    const order = [...(region()?.nextElementSibling?.querySelectorAll('.summary, input, .btn-primary') ?? [])].map((x) => x.className || x.tagName);
    const r = [before, region()?.querySelector('dd')?.textContent === type, region()?.textContent?.includes(BUILD.migrator), order.join()];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      [null, true, true, 'btn btn-primary btn-send'],
      [null, true, true, 'summary,INPUT,btn btn-primary btn-send'],
      [null, true, true, 'summary,INPUT,btn btn-primary btn-send'],
    ]),
  );
});

test('ClaimPanel: "Trocar de carteira" changes the screens shown and reports it', () => {
  h.state = okState();
  h.claim = mockClaim();
  confirming();
  (document.querySelector('.two-up details') as HTMLDetailsElement).open = true;
  for (const name of [/Ledger Nano/, /Ledger Flex/]) fireEvent.click(screen.getByRole('button', { name }));
  expect(ser([document.querySelector('.shot img')?.getAttribute('src')?.startsWith('/guia/img/ledger-flex/'), spies.onWallet.mock.calls])).toBe(ser([true, [['ledger-nano'], ['ledger-flex']]]));
});

test('ClaimPanel marks the progress for each state', () => {
  const cases: [EligibilityState, Claim, boolean][] = [
    [okState(), mockClaim(), false],
    [okState(), mockClaim(), true],
    [okState(), mockClaim({ step: 'claim', approveDone: true }), true],
    [okState(), mockClaim({ mode: 'atomic' }), true],
    [done({ allowance: 1n }), mockClaim({ step: 'claim' }), false],
    [done({ kind: 'alreadyClaimed' }), mockClaim(), false],
    [done({ kind: 'blocked' }), mockClaim(), false],
  ];
  const got = cases.map(([state, claim, go]) => {
    h.state = state;
    h.claim = claim;
    panel();
    if (go) next();
    const r = document.querySelector('.mode [aria-current="step"]')?.textContent;
    cleanup();
    return r;
  });
  expect(got).toEqual(['Aprovar', 'Aprovar', 'Migrar', 'Aprovar', 'Migrar', 'Pronto', 'Aprovar']);
});

// ---- the whole flow against the mocked chain ----

test('ClaimPanel back from an approve of part of the cap goes straight to Migrar with that amount', async () => {
  renderWithWagmi(<Host approved={1000n * WBX} step="confirm" />, {
    state: mbState({ allowance: { [mb]: 1000n * WBX } }),
    files: { '/proofs/8c.json': shard('8c') },
    connected: MB,
    chains: [foundry],
  });
  await waitFor(() => expect(primary()?.textContent).toBe('Migrar 1.000 WBX'));
  fireEvent.click(screen.getByRole('button', { name: /Mudar a quantidade/ }));
  expect(box()?.value).toBe('1000');
});

test('ClaimPanel connected MB approves exactly, then migrates, and ends on Migração já feita', async () => {
  const s = mbState();
  connectedPanel(s);
  await waitFor(() => expect(box()).not.toBeNull());
  next();
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  fireEvent.click(primary()!);
  await waitFor(() => expect(primary()?.textContent).toBe(`Migrar ${SHOWN} WBX`));
  expect(primary()?.disabled).toBe(true);
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  fireEvent.click(primary()!);
  await waitFor(() => expect(h1()).toEqual(['Migração já feita']));
  expect(ser([s.sent![0]?.data, s.claimed?.[mb], s.wbx?.[mb], s.allowance?.[mb]])).toBe(
    ser([encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [BUILD.migrator, CAP] }), CAP, CAP, 0n]),
  );
});

test('ClaimPanel stamps each sent entry with base = the on-chain claimed at send time (CR-01)', async () => {
  const onSent = vi.fn();
  renderWithWagmi(<Host onSent={onSent} />, {
    state: mbState({ claimed: { [mb]: 600n * WBX } }),
    files: { '/proofs/8c.json': shard('8c') },
    connected: MB,
  });
  await waitFor(() => expect(box()).not.toBeNull());
  next();
  tick();
  await waitFor(() => expect(primary()?.disabled).toBe(false));
  fireEvent.click(primary()!);
  await waitFor(() => expect(onSent.mock.calls.length).toBe(1));
  expect(ser([onSent.mock.calls[0]![0].step, onSent.mock.calls[0]![0].base])).toBe(ser(['approve', (600n * WBX).toString()]));
});

// ---- one alert per screen (08-02) ----

// [titles of every alert, it takes the screen]
const alerts = () => {
  const all = screen.queryAllByRole('alert');
  return [all.map((a) => a.querySelector('.alert-title')?.textContent), all.length === 1 && all[0]!.querySelector('h1') !== null];
};

test('ClaimPanel: what can just be retried shows right above the button, with the boxes still ticked; a simulated amountExceeds is a field error', () => {
  h.state = okState();
  const got = ([{ key: 'rejected' }, { key: 'simulationFailed', reason: 'ERC20ExceededCap' }] as Claim['error'][]).map((error) => {
    h.claim = mockClaim({ error });
    confirming();
    tick();
    const r = [alerts(), primary()?.previousElementSibling?.getAttribute('role'), primary()?.disabled, alertText()?.includes('(ERC20ExceededCap)')];
    cleanup();
    return r;
  });
  h.claim = mockClaim({ error: { key: 'amountExceeds' } });
  panel();
  expect(ser([got, alerts(), fieldError()[0]])).toBe(
    ser([
      [
        [[['Você cancelou na carteira'], false], 'alert', false, false],
        [[['A transação seria recusada'], false], 'alert', false, true],
      ],
      [[], false],
      `O máximo migrável agora é ${SHOWN} WBX.`,
    ]),
  );
});

test('ClaimPanel allowanceLow takes the screen: migrate what was approved, or approve again, which goes back to the checks and never straight to the wallet', () => {
  h.state = okState();
  const send = vi.fn();
  h.claim = mockClaim({ error: { key: 'allowanceLow', allowance: 400n * WBX }, send });
  panel({ step: 'confirm', approved: CAP });
  const body = screen.getByRole('alert').querySelector(':scope > p')?.textContent;
  const first = alerts();
  fireEvent.click(screen.getByRole('button', { name: 'Migrar 400 WBX' }));
  const amount = ser(h.params?.amount);
  fireEvent.click(screen.getByRole('button', { name: 'Aprovar de novo' }));
  expect(ser([first, body, amount, alerts(), primary()?.disabled, send.mock.calls.length])).toBe(
    ser([[['A aprovação ficou menor que a quantidade'], true], `Sua carteira aprovou 400 WBX, menos que os ${SHOWN} WBX pedidos.`, ser(400n * WBX), [[], false], true, 0]),
  );
});

test('ClaimPanel alert priority: a read error beats the prop and the flow error; the prop beats the flow error, which beats the state alert', () => {
  const err: EligibilityState = { state: 'error', key: 'rpcFailed', retry: vi.fn() };
  const none = done({ kind: 'noOldBalance', oldBalance: 0n });
  const sim = mockClaim({ error: { key: 'simulationFailed' } });
  const got = (
    [
      [err, mockClaim(), { k: 'rejected' }],
      [err, sim, null],
      [none, sim, { k: 'rejected' }],
      [none, sim, null],
      [none, mockClaim(), null],
      [okState(), sim, { k: 'rejected' }],
    ] as const
  ).map(([state, claim, alert]) => {
    h.state = state;
    h.claim = claim;
    panel({ alert });
    const r = alerts();
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(
    ser([
      [['Não foi possível ler a rede'], true],
      [['Não foi possível ler a rede'], true],
      [['Você cancelou na carteira'], true],
      [['A transação seria recusada'], true],
      [['Sem WBX antigo nesta carteira'], true],
      [['Você cancelou na carteira'], false],
    ]),
  );
});

test('ClaimPanel: a wallet that disconnected takes the screen and offers to connect again, from the prop or from the flow', () => {
  h.state = okState();
  h.claim = mockClaim();
  panel({ alert: { k: 'disconnected' } });
  fireEvent.click(screen.getByRole('button', { name: 'Conectar de novo' }));
  cleanup();
  h.claim = mockClaim({ error: { key: 'disconnected' } });
  panel();
  fireEvent.click(screen.getByRole('button', { name: 'Conectar de novo' }));
  expect(ser([alerts()[1], spies.onReconnect.mock.calls.length])).toBe(ser([true, 2]));
});

test('ClaimPanel notEligible and noOldBalance offer to look up another address', () => {
  for (const kind of ['notEligible', 'noOldBalance'] as const) {
    h.state = done({ kind });
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Consultar outro endereço' }));
    cleanup();
  }
  expect(spies.onLookup.mock.calls.length).toBe(2);
});

// WR-05: a lingering wallet error must not hide the only retry of a screen without data.
test('ClaimPanel with the rejected alert prop over a read error shows the read error and its retry', () => {
  const retry = vi.fn();
  h.state = { state: 'error', key: 'rpcFailed', retry };
  h.claim = mockClaim();
  panel({ alert: { k: 'rejected' } });
  const got = alerts();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
  expect(ser([got, retry.mock.calls.length])).toBe(ser([[['Não foi possível ler a rede'], true], 1]));
});

// WR-05: reads target the build chain whatever the wallet is on, so a lookup keeps its eligibility alert.
test('LookupResult on the wrong network still shows the eligibility alert', () => {
  h.wrong = true;
  const got = (['blocked', 'rootMismatch', 'alreadyClaimed', 'noOldBalance'] as const).map((kind) => {
    h.state = done({ kind });
    result();
    const r = alerts()[0];
    cleanup();
    return r;
  });
  expect(ser(got)).toBe(ser([['Este endereço não pode migrar'], ['Dados do snapshot não conferem'], ['Migração já feita'], ['Sem WBX antigo nesta carteira']]));
});

// WR-05: the integrity warning and the read-error retry survive the wrong network in connected mode too.
test('ClaimPanel on the wrong network still shows rootMismatch and the read error with its retry, and nothing else', () => {
  h.wrong = true;
  h.claim = mockClaim();
  h.state = done({ kind: 'rootMismatch' });
  panel({ alert: { k: 'rejected' } });
  const mismatch = [alerts(), primary()];
  cleanup();
  const retry = vi.fn();
  h.state = { state: 'error', key: 'rpcFailed', retry };
  panel({ alert: { k: 'rejected' } });
  const readError = alerts();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
  cleanup();
  h.state = done({ kind: 'blocked' });
  panel();
  expect(ser([mismatch, readError, retry.mock.calls.length, alerts(), primary()])).toBe(
    ser([[[['Dados do snapshot não conferem'], true], null], [['Não foi possível ler a rede'], true], 1, [[], false], null]),
  );
});

test('ClaimPanel on the wrong network renders no alert at all, even with the alert prop and a flow error', async () => {
  h.state = okState();
  h.claim = mockClaim({ error: { key: 'simulationFailed' } });
  renderWithWagmi(<Host alert={{ k: 'rejected' }} />, { state: mbState(), files: { '/proofs/8c.json': shard('8c') }, connected: MB, chains: [CHAIN_1, foundry] });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Usar o máximo migrável' })?.hasAttribute('disabled')).toBe(true));
  expect(screen.queryAllByRole('alert').length).toBe(0);
});
