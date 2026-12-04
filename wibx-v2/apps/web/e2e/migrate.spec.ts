// E2E on the HOLD rehearsal fork: every test runs between evm_snapshot and evm_revert, and the page may only
// talk to 127.0.0.1/localhost (anything else is aborted and recorded).
import { expect, test, type Page } from '@playwright/test';
import { decodeFunctionResult, encodeFunctionData, erc20Abi, type Abi, type Hex } from 'viem';
import { migratorAbi } from '../src/abi.ts';
import { installTestWallet } from './wallet.ts';

// The fork's RPC (rehearse.sh ANVIL_PORT); the dist under test must be built with the same VITE_RPC_URL.
const RPC = process.env.VITE_RPC_URL || 'http://127.0.0.1:8545';
const WBX = '0x54B4c9DbEBE49AF407246d62f0b4f2A3F85CaDA9';
const MIGRATOR = '0x0A56757D3B182900437117fDd8FD92f8235dc8f1';
const OLD = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';
const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const MB_CAP = 5125489957554348246791014000n;

async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

// A view call at latest, encoded and decoded with viem.
async function read(to: string, abi: Abi, functionName: string, args: unknown[]): Promise<unknown> {
  const data = (await rpc('eth_call', [{ to, data: encodeFunctionData({ abi, functionName, args }) }, 'latest'])) as Hex;
  return decodeFunctionResult({ abi, functionName, data });
}

let snapshot: unknown;
test.beforeEach(async () => {
  snapshot = await rpc('evm_snapshot');
  await rpc('anvil_impersonateAccount', [MB]);
  await rpc('anvil_setBalance', [MB, '0xDE0B6B3A7640000']); // 1 ETH for gas
});
test.afterEach(async () => {
  expect(await rpc('evm_revert', [snapshot])).toBe(true);
});

// Aborts and records every non-local request.
async function guard(page: Page): Promise<string[]> {
  const external: string[] = [];
  await page.route(
    (url) => url.hostname !== '127.0.0.1' && url.hostname !== 'localhost',
    (route) => {
      external.push(route.request().url());
      return route.abort();
    },
  );
  return external;
}

// From the start screen to the three doors.
async function toDoors(page: Page, wallet = /^MetaMask/) {
  const main = page.locator('main');
  await main.getByRole('button', { name: /^Na minha própria carteira/ }).click();
  await main.getByRole('button', { name: wallet }).click();
  await expect(page.getByRole('heading', { name: 'Por onde começar?' })).toBeVisible();
}

// From the doors to the gate, whose button is the only one that connects.
async function toGate(page: Page) {
  await toDoors(page);
  await page.getByRole('button', { name: 'Iniciar migração' }).click();
  await expect(page.getByRole('heading', { name: 'Daqui em diante é de verdade' })).toBeVisible();
}

const PANEL = { name: 'Você pode migrar 5.125.489.957,55 WBX' };

// Ticks every soft-gate box ("Vou conferir", "Entendi"): the send button is disabled until then.
async function tick(page: Page, button: string) {
  await expect(page.getByRole('button', { name: button })).toBeDisabled();
  for (const b of await page.locator('main').getByRole('checkbox').all()) await b.check();
}

async function lookup(page: Page, address: string) {
  await page.goto('/');
  await toDoors(page);
  await page.getByRole('button', { name: 'Consultar um endereço' }).click();
  await page.getByLabel('Endereço da carteira').fill(address);
  await page.getByRole('button', { name: 'Consultar endereço' }).click();
}

test('official addresses and on-chain root check', async ({ page, request }) => {
  const cspErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy')) cspErrors.push(m.text());
  });
  const external = await guard(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ajuda', exact: true }).click();
  await expect(page.getByText('✓ Raiz igual à do contrato on-chain')).toBeVisible();
  await page.locator('.official summary').click(); // collapsed by default
  const text = await page.locator('body').innerText();
  for (const a of [MIGRATOR, WBX, OLD]) expect(text).toContain(a);
  const shard = (await (await request.get('/proofs/8c.json')).json()) as Record<string, { cap: string }>;
  expect(shard[MB]?.cap).toBe('5125489957554348246791014000');
  expect(external).toEqual([]);
  expect(cspErrors).toEqual([]);
});

for (const [name, input] of [
  ['checksummed', MB],
  ['all-lowercase', MB.toLowerCase()],
]) {
  test(`visitor checks MB Cold 1 (${name}) without connecting`, async ({ page }) => {
    const external = await guard(page);
    await lookup(page, input);
    await expect(page.getByText('Este endereço pode migrar agora')).toBeVisible();
    await expect(page.locator('.amount-display')).toHaveText(AMOUNT);
    await expect(page.getByRole('button', { name: /^Conect/ })).toHaveCount(0);
    await page.getByText('Ver endereço, saldos e teto do snapshot').click();
    await expect(page.getByText('✓ Prova conferida com a raiz do contrato')).toBeVisible();
    await expect(page.getByText(MB, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Voltar e escolher o próximo passo' }).click();
    await expect(page.getByRole('heading', { name: 'Por onde começar?' })).toBeVisible();
    expect(external).toEqual([]);
  });
}

test('an address outside the snapshot shows notEligible', async ({ page }) => {
  const external = await guard(page);
  await lookup(page, '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
  await expect(page.getByRole('alert')).toContainText('Endereço fora do snapshot');
  await expect(page.getByRole('button', { name: /^Conect/ })).toHaveCount(0);
  await expect(page.getByText('Migrável agora')).toHaveCount(0);
  expect(external).toEqual([]);
});

test('an invalid address stays on the lookup with the field error', async ({ page }) => {
  await guard(page);
  await lookup(page, '0x123');
  await expect(page.getByText('Endereço inválido.', { exact: false })).toBeVisible();
  await expect(page.getByLabel('Endereço da carteira')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('heading', { name: 'Quanto você pode migrar?' })).toBeVisible();
});

test('holder connects the injected wallet and sees their own migration panel', async ({ page }) => {
  const external = await guard(page);
  await page.addInitScript(installTestWallet, { rpc: RPC, account: MB });
  await page.goto('/');
  await expect(page.locator('.fork-banner')).toHaveText('Ambiente de teste: fork local (chain 31337). Não use fundos de verdade.');
  await toGate(page);
  await page.getByRole('button', { name: 'Conectar carteira' }).click();
  await expect(page.getByRole('button', { name: `Carteira conectada ${MB}. Abrir detalhes` })).toBeVisible();
  await expect(page.getByRole('heading', PANEL)).toBeVisible();
  await page.getByText('Ver endereço, saldos e teto do snapshot').click();
  await expect(page.locator('dt', { hasText: 'Saldo de WBX novo' }).locator('+ dd')).toHaveText('0');
  expect(external).toEqual([]);
});

test('a wallet on another network gets Rede errada and a one-click switch to the fork', async ({ page }) => {
  const external = await guard(page);
  await page.addInitScript(installTestWallet, { rpc: RPC, account: MB, chainId: '0x1' });
  await page.goto('/');
  await toGate(page);
  await page.getByRole('button', { name: 'Conectar carteira' }).click();
  await expect(page.getByText('Rede errada')).toBeVisible();
  await page.getByRole('button', { name: 'Trocar para rede de teste local (chain 31337)' }).click();
  await expect(page.getByText('Rede errada')).toHaveCount(0);
  await expect(page.getByRole('heading', PANEL)).toBeVisible();
  expect(external).toEqual([]);
});

const AMOUNT = '5.125.489.957,55';

// The end state every claim path must reach (assumption-delta invariant, 07-06): claimed = new WBX balance = the cap,
// and no legacy allowance left over.
async function expectMigrated(path: string) {
  const onchain = {
    claimed: await read(MIGRATOR, migratorAbi, 'claimed', [MB]),
    wbx: await read(WBX, erc20Abi, 'balanceOf', [MB]),
    allowance: await read(OLD, erc20Abi, 'allowance', [MB, MIGRATOR]),
  };
  console.log(`${path} on-chain: claimed=${onchain.claimed} wbx=${onchain.wbx} legacyAllowance=${onchain.allowance}`);
  expect(onchain).toEqual({ claimed: MB_CAP, wbx: MB_CAP, allowance: 0n });
}
const KEY = `wibx.tx.v1:31337:${MB.toLowerCase()}`;
const rows = (page: Page) => page.locator('main .tracking ul > li');

async function connect(page: Page, atomic = false) {
  await page.addInitScript(installTestWallet, { rpc: RPC, account: MB, atomic });
  await page.goto('/');
  await toGate(page);
  await page.getByRole('button', { name: 'Conectar carteira' }).click();
  await expect(page.getByRole('textbox', { name: 'Quantidade a migrar' })).toHaveValue('5125489957.554348246791014');
}

// From the amount to the confirmation `button`, with its boxes ticked; the click on it is the caller's.
async function confirm(page: Page, button: string) {
  await page.getByRole('button', { name: /^Continuar com/ }).click();
  await tick(page, button);
}

test('holder approves exactly and migrates (2 tx)', async ({ page }) => {
  const external = await guard(page);
  await connect(page);
  await confirm(page, `Aprovar ${AMOUNT} WBX`);
  await page.getByRole('button', { name: `Aprovar ${AMOUNT} WBX` }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Metade feita. Falta migrar.' })).toBeVisible({ timeout: 30_000 });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Aprovação');
  await expect(rows(page).first()).toContainText('Confirmada');
  await expect(rows(page).first()).toContainText('Hash: 0x');
  await expect(page.getByRole('link', { name: 'Ver no Etherscan' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continuar para a confirmação 2' }).click();
  await expect(page.getByRole('heading', { name: `Migrar ${AMOUNT} WBX` })).toBeFocused();
  await tick(page, `Migrar ${AMOUNT} WBX`);
  await page.getByRole('button', { name: `Migrar ${AMOUNT} WBX` }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Migração concluída' })).toBeVisible({ timeout: 30_000 });
  await page.getByText('Ver registros e aprovação restante').click();
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toContainText('Aprovação');
  await expect(rows(page).nth(1)).toContainText('Migração');
  for (const i of [0, 1]) await expect(rows(page).nth(i)).toContainText('Confirmada');
  await expect(page.getByText(`${AMOUNT} WBX novo foram enviados para a sua carteira ${MB}`, { exact: false })).toBeVisible();
  // The Migrator allowance left after the exact approve, read on-chain by the success card.
  await expect(page.getByText('0 WBX. O Migrator usou toda a aprovação: não sobrou nada aprovado.')).toBeVisible();
  await page.getByRole('button', { name: 'Adicionar WBX à carteira' }).click();
  await expect(page.getByText('WBX adicionado à carteira.')).toBeVisible();
  await page.screenshot({ path: 'test-results/07-05-screen3-success.png', fullPage: true });
  await expectMigrated('2-tx');
  await page.getByRole('button', { name: 'Voltar aos saldos' }).click();
  await expect(page.getByText('Migração já feita')).toBeVisible({ timeout: 30_000 });
  expect(external).toEqual([]);
});

test('pending approve survives a reload', async ({ page }) => {
  const external = await guard(page);
  await connect(page);
  await rpc('evm_setAutomine', [false]);
  try {
    await confirm(page, `Aprovar ${AMOUNT} WBX`);
    await page.getByRole('button', { name: `Aprovar ${AMOUNT} WBX` }).click({ timeout: 30_000 });
    await expect(rows(page).first()).toContainText('Pendente na rede', { timeout: 30_000 });
    await page.reload();
    await expect(page.getByText('Retomamos o acompanhamento de uma transação enviada antes de recarregar a página.')).toBeVisible({ timeout: 30_000 });
    await expect(rows(page).first()).toContainText('Pendente na rede');
    await page.screenshot({ path: 'test-results/07-05-resumed-row.png', fullPage: true });
    await rpc('evm_mine');
    await expect(page.getByRole('heading', { name: 'Metade feita. Falta migrar.' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  } finally {
    await rpc('evm_setAutomine', [true]);
  }
  expect(external).toEqual([]);
});

test('atomic wallet migrates in one confirmation', async ({ page }) => {
  const external = await guard(page);
  await connect(page, true);
  await page.getByRole('button', { name: /^Continuar com/ }).click();
  await expect(page.getByText('Sua carteira faz as duas confirmações de uma vez: aprovar e migrar.')).toBeVisible({ timeout: 30_000 });
  await tick(page, `Aprovar e migrar ${AMOUNT} WBX`);
  await page.getByRole('button', { name: `Aprovar e migrar ${AMOUNT} WBX` }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Migração concluída' })).toBeVisible({ timeout: 30_000 });
  await page.getByText('Ver registros e aprovação restante').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Aprovação e migração');
  await expect(rows(page).first()).toContainText('Confirmada');
  await expect(rows(page).first()).toContainText('Hash: 0x');
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  await page.screenshot({ path: 'test-results/07-06-atomic-success.png', fullPage: true });
  await expectMigrated('atomic');
  expect(external).toEqual([]);
});

// UI-SPEC backstops: nothing scrolls sideways at 320px.
// Empty list = no sideways scroll. On failure it names the elements whose right edge passes the viewport.
const hOverflow = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const w = root.clientWidth;
    if (root.scrollWidth <= w) return [] as string[];
    const out = [`scrollWidth ${root.scrollWidth} > clientWidth ${w}`];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > w + 0.5) {
        out.push(`${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '')} right=${Math.round(r.right)} "${(el.textContent ?? '').trim().slice(0, 40)}"`);
      }
    }
    return out.slice(0, 12);
  });
const box = async (l: ReturnType<Page['locator']>) => {
  const b = await l.boundingBox();
  expect(b).not.toBeNull();
  return b!;
};

test('320px layout holds on every screen', async ({ page }) => {
  const external = await guard(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(installTestWallet, { rpc: RPC, account: MB });
  await page.goto('/');
  const main = page.locator('main');
  const next = async (name: string | RegExp) => {
    expect(await hOverflow(page)).toEqual([]);
    await main.getByRole('button', { name }).click();
  };
  // The header: Ajuda never covers the logo nor the language toggle.
  const logo = await box(page.locator('header .logo'));
  const help = await box(page.locator('header').getByRole('button', { name: 'Ajuda', exact: true }));
  expect(help.y >= logo.y + logo.height || help.x >= logo.x + logo.width).toBe(true);
  // Help, with the full 66-char root wrapped inside the viewport.
  await page.getByRole('button', { name: 'Ajuda', exact: true }).click();
  await page.locator('.official summary').click();
  const root = await box(page.locator('dt', { hasText: 'Raiz Merkle' }).locator('+ dd'));
  expect(root.width).toBeLessThanOrEqual(320);
  await next('← Voltar para onde eu estava');
  await next(/^Na minha própria carteira/);
  await next(/^Ledger/);
  await next(/^Flex/);
  // The training, every moment of a touch device.
  await next('Começar o treino');
  for (const x of ['conectar', 'aprovar', 'migrar', 'ver o WBX novo']) await next(`Próximo: ${x}`);
  await next('Terminar o treino');
  await next('Consultar um endereço');
  await page.getByLabel('Endereço da carteira').fill(MB);
  await next('Consultar endereço');
  await expect(page.locator('.amount-display')).toHaveText(AMOUNT);
  await page.getByText('Ver endereço, saldos e teto do snapshot').click();
  await next('Voltar e escolher o próximo passo');
  await next('Iniciar migração');
  await next('Conectar carteira');
  await expect(page.getByRole('heading', PANEL)).toBeVisible({ timeout: 30_000 });
  await next(/^Continuar com/);
  await tick(page, `Aprovar ${AMOUNT} WBX`);
  await page.screenshot({ path: 'test-results/07-07-320-screen2.png', fullPage: true });
  await next(`Aprovar ${AMOUNT} WBX`);
  await expect(page.getByRole('heading', { name: 'Metade feita. Falta migrar.' })).toBeVisible({ timeout: 30_000 });
  await page.getByText('Ver o registro da transação').click();
  await next('Continuar para a confirmação 2');
  await tick(page, `Migrar ${AMOUNT} WBX`);
  for (const b of await page.locator('.balances .panel').all()) {
    const p = await box(b);
    const a = await box(b.locator('.amount-display'));
    expect(a.x + a.width).toBeLessThanOrEqual(p.x + p.width);
  }
  await next(`Migrar ${AMOUNT} WBX`);
  await expect(page.getByRole('heading', { name: 'Migração concluída' })).toBeVisible({ timeout: 30_000 });
  await page.getByText('Ver registros e aprovação restante').click();
  expect(await hOverflow(page)).toEqual([]);
  await page.screenshot({ path: 'test-results/07-07-320-screen3.png', fullPage: true });
  expect(external).toEqual([]);
});

// The browser Back and Forward move between screens; a reload keeps the one it is on.
test('Back, Forward and a reload keep the person where they are', async ({ page }) => {
  await guard(page);
  await page.goto('/');
  await toDoors(page, /^Outra carteira/);
  await page.getByRole('button', { name: 'Começar o treino' }).click();
  await page.getByRole('button', { name: 'Próximo: aprovar' }).click();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Conectar a carteira' })).toBeFocused();
  await page.goForward();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Confirmação 1: aprovar' })).toBeVisible();
  // The /verificar/ footer link opens the training by this hash.
  await page.evaluate(() => (window.location.hash = '#ensaio'));
  await expect(page.getByRole('heading', { name: 'Conectar a carteira' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

// UI-SPEC Layout: the fork banner and the header bar span the viewport; their content lines up with the content column.
test('1280px: the fork banner and the header bar span the viewport and line up with the content column', async ({ page }) => {
  const external = await guard(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(installTestWallet, { rpc: RPC, account: MB });
  await page.goto('/');
  const help = page.locator('header').getByRole('button', { name: 'Ajuda', exact: true });
  await expect(help).toBeVisible();
  // The initial load is no screen change: focus stays on the body once the header has settled.
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const banner = await box(page.locator('.fork-banner'));
  const bar = await box(page.locator('header.site-header'));
  const logo = await box(page.locator('header .logo'));
  const button = await box(help);
  const column = await box(page.locator('.app'));
  const pad = await page.locator('.app').evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  const card = { x: column.x + pad, width: column.width - 2 * pad };
  const bannerPad = await page.locator('.fork-banner').evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  expect(banner.x).toBeCloseTo(0, 0);
  expect(banner.width).toBeCloseTo(width, 0);
  expect(bar.x).toBeCloseTo(0, 0);
  expect(bar.width).toBeCloseTo(width, 0);
  expect(logo.x).toBeCloseTo(card.x, 0);
  expect(bannerPad).toBeCloseTo(card.x, 0);
  expect(button.x + button.width).toBeCloseTo(card.x + card.width, 0);
  expect(card.width).toBeLessThanOrEqual(1180);
  expect(await hOverflow(page)).toEqual([]);
  await page.screenshot({ path: 'test-results/07-08-1280-screen1.png', fullPage: true });
  await toGate(page);
  await page.getByRole('button', { name: 'Conectar carteira' }).click();
  await confirm(page, `Aprovar ${AMOUNT} WBX`);
  await expect(page.getByRole('button', { name: `Aprovar ${AMOUNT} WBX` })).toBeEnabled({ timeout: 30_000 });
  expect(await hOverflow(page)).toEqual([]);
  await page.screenshot({ path: 'test-results/07-08-1280-screen2.png', fullPage: true });
  expect(external).toEqual([]);
});

test('language switch: EN translates copy, <html lang>, the title and number format; PT restores', async ({ page }) => {
  const external = await guard(page);
  await page.addInitScript(installTestWallet, { rpc: RPC, account: MB });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page).toHaveTitle('Migração Wibx');
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Where is your WBX?' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Wibx Migration');
  await expect(page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'EN', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'PT', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Onde está o seu WBX?' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page).toHaveTitle('Migração Wibx');
  await toGate(page);
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.locator('main').getByRole('button', { name: 'Connect wallet' }).click();
  await expect(page.getByRole('heading', { name: 'You can migrate 5,125,489,957.55 WBX' })).toBeVisible({ timeout: 30_000 });
  await page.locator('main details:has(dl) > summary').click();
  await expect(page.locator('dt', { hasText: 'Migratable now' }).locator('+ dd')).toContainText('5,125,489,957.55', { timeout: 30_000 });
  await page.getByRole('button', { name: 'PT', exact: true }).click();
  await expect(page.locator('dt', { hasText: 'Migrável agora' }).locator('+ dd')).toContainText(AMOUNT);
  expect(external).toEqual([]);
});

// A: the official-site line on top and the first-visit bookmark invite, gone after Entendi and on the next load.
test('site identity line and the first-visit bookmark invite', async ({ page }) => {
  const external = await guard(page);
  await page.goto('/');
  await expect(page.locator('.site-id')).toHaveText('Você está em migracao.wibx.io. Confira na barra do navegador: o endereço tem que terminar em .wibx.io sempre!');
  await expect(page.locator('footer')).toContainText('Nunca pedimos sua frase de recuperação nem sua chave privada.');
  await page.getByRole('button', { name: 'Entendi' }).click();
  await expect(page.getByRole('button', { name: 'Entendi' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Onde está o seu WBX?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Entendi' })).toHaveCount(0);
  expect(external).toEqual([]);
});

// The verification page is part of the same build and origin, under the same CSP, with the build's addresses.
test('/verificar/ shows the official addresses from the build, with no external request and no CSP error', async ({ page }) => {
  const cspErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy')) cspErrors.push(m.text());
  });
  const external = await guard(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Como verificar os canais oficiais' }).click();
  await expect(page).toHaveURL(/\/verificar\/$/);
  await expect(page).toHaveTitle('Como verificar | Migração Wibx');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Como verificar se você está no site oficial');
  await page.locator('details.fold > summary').click(); // collapsed by default
  const text = await page.locator('body').innerText();
  for (const a of [MIGRATOR, WBX, OLD]) expect(text).toContain(a);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await hOverflow(page)).toEqual([]);
  expect(external).toEqual([]);
  expect(cspErrors).toEqual([]);
});
