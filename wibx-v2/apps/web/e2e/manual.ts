// Manual walkthrough on the HOLD rehearsal fork: opens a real (headed) Chromium on the dev server with the E2E test
// wallet injected as a real snapshot holder (impersonated on anvil), so a person can click through the whole flow.
// Run (fork on 8545 + `vite` on 5173 already up):  node e2e/manual.ts   [ATOMIC=1 for the EIP-5792 one-click path]
// Closing the browser ends it. Nothing is reverted: restart rehearse.sh for a fresh, unclaimed holder.
import { chromium } from '@playwright/test';
import { installTestWallet } from './wallet.ts';

const RPC = 'http://127.0.0.1:8545';
const URL = process.env.URL ?? 'http://localhost:5173/';
// Same holder as migrate.spec.ts (the largest leaf of the 26438039 snapshot).
const ACCOUNT = process.env.ACCOUNT ?? '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';

async function rpc(method: string, params: unknown[] = []) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
}

await rpc('anvil_impersonateAccount', [ACCOUNT]);
await rpc('anvil_setBalance', [ACCOUNT, '0xDE0B6B3A7640000']); // 1 ETH for gas
const browser = await chromium.launch({ headless: false });
const page = await browser.newPage({ viewport: null });
await page.addInitScript(installTestWallet, { rpc: RPC, account: ACCOUNT, atomic: !!process.env.ATOMIC });
await page.addInitScript(walletPopup, { ledger: !!process.env.LEDGER });
await page.goto(URL);
console.log(`open: ${URL} as ${ACCOUNT}. Close the browser to exit.`);
await new Promise((r) => browser.on('disconnected', r));

// Runs after installTestWallet: makes the test wallet behave like an extension for a person clicking through.
// 1) A popup (Aprovar / Rejeitar) before connect and every signature; Rejeitar throws EIP-1193 4001 like MetaMask.
// 2) EIP-6963 announce, so the Reown AppKit modal (VITE_REOWN_PROJECT_ID set) lists it as an installed wallet.
// 3) LEDGER=1: after Aprovar, a second "device" stage for every signature (tx/batch), as a Ledger behind MetaMask:
//    a live wait timer, blind-signing warning on the claim, and the three device outcomes (approve, reject on the
//    device = 4001, blind signing disabled = MetaMask's -32603 Ledger error).
// Self-contained: Playwright serializes it.
function walletPopup({ ledger }: { ledger: boolean }) {
  const w = window as unknown as { ethereum: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> } };
  const inner = w.ethereum.request.bind(w.ethereum);
  const ASK: Record<string, string> = {
    eth_requestAccounts: 'Conectar este site à sua carteira?',
    eth_sendTransaction: 'Assinar e enviar esta transação?',
    wallet_sendCalls: 'Assinar e enviar este lote de transações?',
    wallet_switchEthereumChain: 'Permitir que o site troque de rede?',
    wallet_watchAsset: 'Adicionar o token à carteira?',
  };
  const ask = (title: string, detail: string) =>
    new Promise<boolean>((done) => {
      const box = document.createElement('div');
      box.style.cssText =
        'position:fixed;top:16px;right:16px;z-index:2147483647;width:340px;padding:16px;background:#fff;color:#111;border:1px solid #ccc;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.25);font:14px system-ui,sans-serif';
      box.innerHTML =
        '<b style="display:block;margin-bottom:4px">🦊 Carteira de teste</b><div style="margin-bottom:8px"></div>' +
        '<pre style="max-height:160px;overflow:auto;font-size:11px;background:#f4f4f4;padding:8px;white-space:pre-wrap;word-break:break-all"></pre>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px"><button>Rejeitar</button><button style="background:#1D4ED8;color:#fff;border:0;padding:6px 14px;border-radius:6px">Aprovar</button></div>';
      box.querySelector('div')!.textContent = title;
      box.querySelector('pre')!.textContent = detail;
      const [no, yes] = box.querySelectorAll('button');
      const close = (ok: boolean) => (box.remove(), done(ok));
      no!.onclick = () => close(false);
      yes!.onclick = () => close(true);
      document.body.append(box);
    });
  type Outcome = 'ok' | 'reject' | 'blind';
  const device = (blind: boolean) =>
    new Promise<Outcome>((done) => {
      const box = document.createElement('div');
      box.style.cssText =
        'position:fixed;top:16px;right:16px;z-index:2147483647;width:340px;padding:16px;background:#111;color:#eee;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.4);font:14px system-ui,sans-serif';
      box.innerHTML =
        '<b style="display:block;margin-bottom:6px">🔐 Ledger (simulada)</b>' +
        '<div style="background:#000;border:1px solid #444;border-radius:6px;padding:10px;font:12px ui-monospace,monospace;margin-bottom:8px;white-space:pre-line"></div>' +
        '<div style="font-size:12px;color:#aaa;margin-bottom:8px">MetaMask: aguardando confirmação no aparelho… <span>0</span> s</div>' +
        '<div style="display:flex;flex-direction:column;gap:6px"><button data-o="ok">Aprovar no aparelho</button><button data-o="reject">Rejeitar no aparelho</button><button data-o="blind">Simular: Blind signing desativado</button></div>';
      box.querySelector('div')!.textContent = blind
        ? '⚠ Blind signing\nEsta transação não pode ser decodificada.\nAceite apenas se confiar no site.\nHash: 0x…'
        : 'Review transaction\nApprove · WBX\nAmount · Address · Fees';
      const secs = box.querySelector('span')!;
      const t0 = Date.now();
      const timer = setInterval(() => (secs.textContent = String(Math.round((Date.now() - t0) / 1000))), 500);
      box.querySelectorAll('button').forEach((b) => {
        b.style.cssText = 'padding:6px;border-radius:6px;border:1px solid #555;background:#222;color:#eee;cursor:pointer';
        b.onclick = () => (clearInterval(timer), box.remove(), done(b.dataset.o as Outcome));
      });
      document.body.append(box);
    });
  const SIGN = new Set(['eth_sendTransaction', 'wallet_sendCalls']);
  const APPROVE = '0x095ea7b3'; // ERC-20 approve selector: clear-signed on a Ledger; anything else (the claim) is blind.
  w.ethereum.request = async (a) => {
    const title = ASK[a.method];
    if (title && !(a.method === 'eth_requestAccounts' && sessionStorage.getItem('wibx.e2e.authorized'))) {
      if (!(await ask(title, JSON.stringify(a.params ?? [], null, 1)))) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
      if (ledger && SIGN.has(a.method)) {
        const data = String((a.params?.[0] as { data?: string } | undefined)?.data ?? '');
        const o = await device(!data.startsWith(APPROVE));
        if (o === 'reject') throw Object.assign(new Error('Ledger: User rejected the transaction'), { code: 4001 });
        if (o === 'blind') throw Object.assign(new Error('Ledger: Blind signing must be enabled'), { code: -32603 });
      }
    }
    return inner(a);
  };
  const icon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1D4ED8"/><text x="16" y="22" font-size="16" text-anchor="middle" fill="#fff">T</text></svg>')}`;
  const detail = Object.freeze({
    info: { uuid: '6c3b2b8e-0000-4000-8000-00000000test', name: 'Carteira de teste', icon, rdns: 'io.wibx.testwallet' },
    provider: w.ethereum,
  });
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  announce();
}
