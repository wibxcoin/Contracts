// Real Ledger screens for the migration guide: the official Ethereum app (release ELF in apps/) on Ledger's own
// emulator (Speculos, docker), fed the exact approve + claim transactions the dApp sends, resolved through Ledger's
// public metadata service like MetaMask does. Each screen → out/ledger-<model>/NN-<step>.png, texts in index.json.
// Usage: node ledger.mjs [nanosp]   (docker running; starts and removes its own speculos container)
// Screen sequences below were mapped by hand on app 1.24.0 (Nano S Plus; Nano X has the same UI).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { encodeFunctionData, erc20Abi, parseGwei, serializeTransaction } from 'viem';

// The Ledger packages' lib-es build is not valid Node ESM (extensionless imports): load their CommonJS build.
const require = createRequire(import.meta.url);
const { default: Eth, ledgerService } = require('@ledgerhq/hw-app-eth');
const SpeculosTransport = require('@ledgerhq/hw-transport-node-speculos').default;

const MODEL = process.argv[2] ?? 'nanosp';
const ELF = { nanosp: 'app-1.24.0-nanos2.elf', flex: 'app-1.24.0-flex.elf' }[MODEL];
if (!ELF) throw new Error(`model ${MODEL} not supported yet`);
const API = 'http://127.0.0.1:5055'; // host port 5000 is taken by the macOS AirPlay Receiver
const OUT = new URL(`out/ledger-${MODEL}/`, import.meta.url).pathname;
const NAME = 'wibx-speculos';

// The dApp's real calldata (chain 1): approve(Migrator, amount) on the legacy token, then claim(cap, amount, proof).
const OLD = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';
const MIGRATOR = '0x0A56757D3B182900437117fDd8FD92f8235dc8f1'; // fork address: re-run with the mainnet one after deploy
const HOLDER = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const shard = JSON.parse(readFileSync(new URL('../../packages/snapshot/out/26438039/proofs/8c.json', import.meta.url), 'utf8'));
const { cap, proof } = shard[HOLDER];
const AMOUNT = 1000n * 10n ** 18n; // 1,000 WBX: a readable amount on the device
const claimAbi = [{ type: 'function', name: 'claim', stateMutability: 'nonpayable', inputs: [{ type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32[]' }], outputs: [] }];
// Gas limits ~ measured on the fork (+ wallet headroom); 20 gwei max fee is a busy-but-normal mainnet day.
const tx = (nonce, to, data, gas) =>
  serializeTransaction({ type: 'eip1559', chainId: 1, nonce, to, data, gas, maxFeePerGas: parseGwei('20'), maxPriorityFeePerGas: parseGwei('1'), value: 0n }).slice(2);
const APPROVE = tx(0, OLD, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [MIGRATOR, AMOUNT] }), 60000n);
const CLAIM = tx(1, MIGRATOR, encodeFunctionData({ abi: claimAbi, functionName: 'claim', args: [BigInt(cap), AMOUNT, proof] }), 150000n);
const PATH = "44'/60'/0'/0/0";

// --- speculos plumbing (bodies always consumed: unread responses pin undici's sockets and hang later calls) ---
const get = async (p) => (await fetch(API + p)).arrayBuffer();
const screenText = async () => {
  const body = new TextDecoder().decode(await get('/events?currentscreenonly=true'));
  return body ? (JSON.parse(body).events ?? []).map((e) => e.text).join(' | ') : '';
};
async function press(button) {
  await (await fetch(`${API}/button/${button}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"press-and-release"}' })).arrayBuffer();
  await sleep(700);
}
async function until(re, ms = 20000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(300)) if (re.test(await screenText())) return;
  throw new Error(`timeout waiting for ${re} (screen: ${await screenText()})`);
}
let n = 0;
const index = [];
async function shot(step) {
  const text = await screenText();
  const file = `${String(++n).padStart(2, '0')}-${step}.png`;
  writeFileSync(OUT + file, Buffer.from(await get('/screenshot')));
  index.push({ file, step, text });
  console.log(file, '·', text);
}
// Shoots the current screen, then presses right, until the screen matches `last` (shot, not pressed).
async function review(step, last) {
  for (let i = 0; i < 20; i++) {
    await shot(step);
    if (last.test(await screenText())) return;
    await press('right');
  }
  throw new Error(`${step}: never reached ${last}`);
}

// Flex (touchscreen, 480x600), mapped by hand on app 1.24.0: taps at the coordinates the screen events report.
const finger = async (action, x, y) =>
  (await fetch(`${API}/finger`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, x, y }) })).arrayBuffer();
const tap = async (x, y) => (await finger('press-and-release', x, y), sleep(1200));
const swipeLeft = async () => (await finger('press', 420, 300), await sleep(150), await finger('release', 60, 300), sleep(1200));
const holdToSign = async () => (await finger('press', 240, 430), await sleep(4000), await finger('release', 240, 430), sleep(300));
const GEAR = [405, 75], BACK = [50, 48], BLIND_TOGGLE = [418, 354], NEXT = [440, 552];
// Review pages: swipe off the intro, then "next" until the last page (its text matches `last`), shooting each.
async function flexReview(step, last) {
  await shot(step);
  await swipeLeft();
  for (let i = 0; i < 10; i++) {
    await shot(step);
    if (last.test(await screenText())) return;
    await tap(...NEXT);
  }
  throw new Error(`${step}: never reached ${last}`);
}
async function flexFlow(sign) {
  // 1) settings as the user finds them: Blind signing off.
  await tap(...GEAR);
  await shot('settings-blind-off');
  await tap(...BACK);
  // 2) approve, clear-signed: intro → details → fees → Hold to sign.
  const approve = sign(APPROVE);
  await until(/review transaction/i);
  await flexReview('approve', /hold to sign/i);
  await holdToSign();
  console.log('approve →', await approve);
  await until(/app enables signing/i);
  // 3) claim with blind signing off: the device offers "Go to settings".
  const blocked = sign(CLAIM);
  await until(/cannot/i);
  await shot('claim-blind-off');
  console.log('claim (blind off) →', await blocked);
  await tap(352, 460); // Go to settings
  await tap(...BLIND_TOGGLE);
  await shot('settings-blind-on');
  await tap(...BACK);
  await until(/app enables signing/i);
  // 4) claim: "Blind signing ahead" (primary button = Back to safety) → Accept risk and continue → review → hold.
  const claim = sign(CLAIM);
  await until(/blind signing ahead/i);
  await shot('claim-warning');
  await tap(279, 552); // Accept risk and continue
  await until(/review transaction/i);
  await flexReview('claim', /hold to sign/i);
  await holdToSign();
  console.log('claim →', await claim);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });
execFileSync('docker', ['run', '-d', '--name', NAME, '-v', `${new URL('apps', import.meta.url).pathname}:/speculos/apps`, '-p', '5055:5000', '-p', '9999:9999',
  'ghcr.io/ledgerhq/speculos', '--model', MODEL, '--display', 'headless', '--api-port', '5000', '--apdu-port', '9999', `apps/${ELF}`]);
try {
  for (let i = 0; i < 60; i++) { try { await screenText(); break; } catch { await sleep(1000); } }
  await until(/is ready|app enables signing/i, 60000);
  await shot('home');
  const eth = new Eth(await SpeculosTransport.open({ apduPort: 9999 }));
  const resolve = (raw) => ledgerService.resolveTransaction(raw, {}, { erc20: true, externalPlugins: true, nft: false });
  const sign = async (raw) => eth.signTransaction(PATH, raw, await resolve(raw)).then(() => 'signed', (e) => `error: ${e.message}`);
  if (MODEL === 'flex') await flexFlow(sign);
  else {

  // 1) approve: clear-signed (Ledger's metadata service knows the legacy WBX). Review → … → Sign transaction.
  const approve = sign(APPROVE);
  await until(/review transaction/i);
  await review('approve', /^sign transaction$/i);
  await press('both');
  await until(/transaction signed/i);
  await shot('approve-signed');
  console.log('approve →', await approve);
  await until(/is ready/i);

  // 2) claim with blind signing OFF (the app default): the device refuses; the wallet gets an error.
  const blocked = sign(CLAIM);
  await until(/blind signing must/i);
  await shot('claim-blind-off');
  await press('both');
  console.log('claim (blind off) →', await blocked);
  await until(/is ready/i);

  // 3) App settings → Blind signing: Disabled → Enabled → Back → home.
  await press('right');
  await shot('settings');
  await press('both');
  await shot('settings-blind-off');
  await press('both');
  await shot('settings-blind-on');
  for (let i = 0; i < 8 && !/^back$/i.test(await screenText()); i++) await press('right');
  await press('both');
  await press('left');
  await until(/is ready/i);

  // 4) claim with blind signing ON: warning (both = accept risk) → review → Accept risk and sign transaction.
  const claim = sign(CLAIM);
  await until(/blind signing ahead/i);
  await shot('claim-warning');
  await press('both');
  await until(/review transaction/i);
  await review('claim', /accept risk and/i);
  await press('both');
  await until(/transaction signed/i);
  await shot('claim-signed');
  console.log('claim →', await claim);
  }
} finally {
  writeFileSync(OUT + 'index.json', JSON.stringify(index, null, 2));
  execFileSync('docker', ['rm', '-f', NAME], { stdio: 'ignore' });
}
console.log(`${index.length} screens → ${OUT}`);
process.exit(0); // the TCP transport keeps the event loop alive
