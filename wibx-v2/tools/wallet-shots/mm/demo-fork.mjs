// LOCAL FORK ONLY. Makes a known-key test account eligible so a real MetaMask can walk the whole migration:
// MetaMask signs with its own key, and every snapshot leaf is a real holder whose key nobody here has.
//   1. demo snapshot = the real 26438039 leaves + [TEST, 5,000 WBX] → packages/snapshot/out/99000001/
//   2. the fork's Migrator runtime code gets the new root in place of the immutable one (anvil_setCode)
//   3. deployments/31337.json points at the demo snapshot (backup kept; `git checkout` that file to undo)
//   4. TEST gets 0.01 ETH and 5,000 legacy WBX (from a large holder, impersonated)
// Usage (fork on 8545 up): node mm/demo-fork.mjs        Undo: restart rehearse.sh + git checkout deployments/31337.json
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';

const ROOT = new URL('../../../', import.meta.url).pathname;
const RPC = 'http://127.0.0.1:8545';
// Anvil/Hardhat account #0: a PUBLIC test key. Never send real funds to it.
export const TEST = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const CAP = 5000n * 10n ** 18n;
const SRC = `${ROOT}packages/snapshot/out/26438039`;
const DEMO_BLOCK = '99000001';
const DEMO = `${ROOT}packages/snapshot/out/${DEMO_BLOCK}`;
const DEP = `${ROOT}packages/contracts/deployments/31337.json`;
const OLD = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';
// Source of TEST's legacy WBX: a large holder (the rehearsal one may already have migrated everything).
const HOLDER = '0xaAA2262E5d2b34b9246F3f01C515731735770f64';

async function rpc(method, params = []) {
  const r = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
}

// 1) demo tree + the dApp's proof shards (same layout as packages/snapshot/src/shards.ts).
const meta = JSON.parse(readFileSync(`${SRC}/meta.json`, 'utf8'));
const real = StandardMerkleTree.load(JSON.parse(readFileSync(`${SRC}/tree.json`, 'utf8')));
const values = [...real.entries()].map(([, v]) => v).filter(([a]) => a.toLowerCase() !== TEST.toLowerCase());
values.push([TEST, CAP.toString()]);
const tree = StandardMerkleTree.of(values, ['address', 'uint256']);
const shards = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [i.toString(16).padStart(2, '0'), {}]));
for (const [i, [account, cap]] of tree.entries()) shards[account.slice(2, 4).toLowerCase()][account] = { cap, proof: tree.getProof(i) };
mkdirSync(`${DEMO}/proofs`, { recursive: true });
for (const [k, v] of Object.entries(shards)) writeFileSync(`${DEMO}/proofs/${k}.json`, JSON.stringify(v));
const treeTotal = (BigInt(meta.treeTotal) + CAP).toString();
writeFileSync(`${DEMO}/meta.json`, JSON.stringify({ ...meta, block: DEMO_BLOCK, root: tree.root, treeTotal, leafCount: values.length, generatedBy: 'tools/wallet-shots/mm/demo-fork.mjs (LOCAL DEMO, not a real snapshot)' }, null, 2));
console.log('demo root', tree.root, 'leaves', values.length);

// 2) swap the immutable root inside the deployed Migrator's runtime code.
const dep = JSON.parse(readFileSync(DEP, 'utf8'));
const code = await rpc('eth_getCode', [dep.migrator, 'latest']);
const oldRoot = (dep.snapshotBlock === DEMO_BLOCK ? JSON.parse(readFileSync(`${SRC}/meta.json`, 'utf8')).root : dep.root).slice(2);
const current = code.includes(oldRoot) ? oldRoot : code.includes(tree.root.slice(2)) ? null : (() => { throw new Error('Migrator root not found in runtime code'); })();
if (current) await rpc('anvil_setCode', [dep.migrator, code.replaceAll(current, tree.root.slice(2))]);
const onchain = await rpc('eth_call', [{ to: dep.migrator, data: '0x51e75e8b' /* MERKLE_ROOT() */ }, 'latest']);
if (onchain !== tree.root) throw new Error(`MERKLE_ROOT() is ${onchain}, expected ${tree.root}`);

// 3) point the dApp at the demo snapshot (original kept next to it).
if (!existsSync(`${DEP}.orig`) && dep.snapshotBlock !== DEMO_BLOCK) copyFileSync(DEP, `${DEP}.orig`);
writeFileSync(DEP, JSON.stringify({ ...dep, root: tree.root, snapshotBlock: DEMO_BLOCK, treeTotal }, null, 2) + '\n');

// 4) fund TEST: gas ETH (what the guide recommends) + the legacy WBX its leaf covers.
await rpc('anvil_setBalance', [TEST, '0x' + (10n ** 16n).toString(16)]); // 0.01 ETH
// The public key's mainnet address carries an EIP-7702 delegation (0xef0100…, a sweeper bot's): on the fork it would
// look like a smart account and push wallets/dApp onto the batch path. Clear it so TEST is a plain EOA, like a user's.
await rpc('anvil_setCode', [TEST, '0x']);
// Idempotent: moves only the difference, either way, so TEST ends with exactly CAP legacy WBX.
const word = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const balanceOf = async (a) => BigInt(await rpc('eth_call', [{ to: OLD, data: '0x70a08231' + word(a) }, 'latest']));
const move = async (from, to, amount) => {
  await rpc('anvil_impersonateAccount', [from]);
  await rpc('anvil_setBalance', [from, '0xDE0B6B3A7640000']);
  await rpc('eth_sendTransaction', [{ from, to: OLD, data: '0xa9059cbb' + word(to) + amount.toString(16).padStart(64, '0') }]);
  await rpc('anvil_stopImpersonatingAccount', [from]);
};
const have = await balanceOf(TEST);
if (have < CAP) await move(HOLDER, TEST, CAP - have);
if (have > CAP) await move(TEST, HOLDER, have - CAP);
await rpc('anvil_setBalance', [TEST, '0x' + (10n ** 16n).toString(16)]); // reset gas money after any move
if ((await balanceOf(TEST)) !== CAP) throw new Error('legacy WBX balance of TEST is not 5,000');
console.log(`ready: ${TEST} eligible for 5,000 WBX, funded with 0.01 ETH + 5,000 legacy WBX. Restart vite to load the demo snapshot.`);
