// Screens of the migration page itself, for the guide: walks the whole flow on the HOLD rehearsal fork with the E2E
// test wallet (holder impersonated on anvil, no wallet popups) and saves the <main> column at each step.
// Needs: rehearse.sh (HOLD=1) on 8545 + `vite` on 5173, holder not yet migrated. Out: out/page/NN-<step>.png
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { installTestWallet } from '../../apps/web/e2e/wallet.ts';

const RPC = 'http://127.0.0.1:8545';
const HOLDER = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const OUT = new URL('out/page/', import.meta.url).pathname;
const rpc = async (method, params = []) =>
  (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();

mkdirSync(OUT, { recursive: true });
// Reset the holder's legacy allowance (an earlier run may have approved), and snapshot so the run leaves no trace.
await rpc('anvil_impersonateAccount', [HOLDER]);
await rpc('anvil_setBalance', [HOLDER, '0xDE0B6B3A7640000']);
await rpc('eth_sendTransaction', [{ from: HOLDER, to: '0xbB97e381F1d1e94ffa2A5844F6875e6146981009', data: '0x095ea7b3' + '0A56757D3B182900437117fDd8FD92f8235dc8f1'.toLowerCase().padStart(64, '0') + '0'.repeat(64) }]);
const snap = (await rpc('evm_snapshot')).result;
await rpc('anvil_setBalance', [HOLDER, '0xDE0B6B3A7640000']);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 760, height: 1000 }, deviceScaleFactor: 2 });
await page.addInitScript(installTestWallet, { rpc: RPC, account: HOLDER });
let n = 0;
const shot = async (step) => {
  await page.waitForTimeout(600);
  const file = `${OUT}${String(++n).padStart(2, '0')}-${step}.png`;
  await page.locator('main').screenshot({ path: file });
  console.log(file);
};
const main = page.locator('main');

await page.goto('http://localhost:5173/');
await shot('inicio');
await main.getByRole('button', { name: 'Conectar carteira' }).click();
await page.getByText('Prova conferida').waitFor();
await page.getByRole('textbox', { name: 'Quantidade a migrar' }).fill('1000');
await page.getByRole('button', { name: 'Aprovar 1.000 WBX' }).waitFor();
await shot('painel-aprovar');
await page.getByRole('button', { name: 'Aprovar 1.000 WBX' }).click();
await page.getByText('Passo 1 de 2 concluído').waitFor({ timeout: 30000 });
await shot('passo1-concluido');
await page.getByRole('button', { name: 'Continuar para o passo 2: migrar' }).click();
await page.getByText('Prova conferida').waitFor();
if (process.env.DEBUG) { await shot('debug-voltou'); console.log((await main.ariaSnapshot()).split('\n').filter((l) => !/definition|term/.test(l)).join('\n')); }
await page.getByRole('button', { name: 'Migrar 1.000 WBX' }).waitFor();
await shot('painel-migrar');
await page.getByRole('button', { name: 'Migrar 1.000 WBX' }).click();
await page.getByText('Migração concluída').waitFor({ timeout: 30000 });
await page.getByRole('button', { name: 'Adicionar WBX à carteira' }).click();
await page.getByText('WBX adicionado à carteira.').waitFor();
await shot('concluido');
await browser.close();
await rpc('evm_revert', [snap]);
