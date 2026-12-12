// finalize_deployment (packages/contracts/script/deploy-lib.sh) against a stub `cast`: each refusal, one test,
// plus deploy.sh's draft checks with stub cast/curl/forge. Run: node --test tools/deploy-lib.test.mjs
// (needs bash and jq, like the deploy scripts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const contracts = new URL('../packages/contracts/', import.meta.url).pathname;
const DEP = '0xa444916ae267a81dc8d09c269800ce06b49a314b';
const VAULT = '0xc8cd5832f11e54b4abb6eb980f9e38ddfe5b570c';
const WBX = '0x54b4c9dbebe49af407246d62f0b4f2a3f85cada9';
const MIG = '0x0a56757d3b182900437117fdd8fd92f8235dc8f1';
const SAFE = '0x65b9014edcca2fa118c86395fe616416396d5d87';
const VSAFE = '0xe10d54fb65988bd998a863663fa7c24b06b0fa10';
const BEN = '0xc1ab0c708aa638ad492d99383217c033f0eeaB95';
const ROOT = `0x${'1'.repeat(64)}`;
const RESERVE = '1200000000000000000000000000';
const OLD = '0xbb97e381f1d1e94ffa2a5844f6875e6146981009';
const ZERO = '0x0000000000000000000000000000000000000000';
const hashOf = { [VAULT]: '0x01', [WBX]: '0x02', [MIG]: '0x03' };
const hex = (n) => `0x${n.toString(16)}`;

// The stub answers `cast call ADDR SIG [ARG]` from calls.json ("addr sig" or "addr sig arg"), `cast receipt H` from
// receipts.json, `cast chain-id`, and `cast to-dec`. An unknown call exits 1, like an RPC error.
const STUB = `#!/usr/bin/env bash
case "$1" in
  chain-id) echo 31337 ;;
  to-dec) printf '%d\\n' "$2" ;;
  receipt) jq -er --arg h "$2" '.[$h]' "$STUB_DIR/receipts.json" ;;
  call) v=$(jq -er --arg k "$(printf '%s' "$2 $3 $4" | tr 'A-Z' 'a-z' | sed 's/ *$//')" '.[$k]' "$STUB_DIR/calls.json") || exit 1; echo "$v" ;;
  *) exit 1 ;;
esac
`;

// draft.json is the broadcast draft (deployBlock "0"), run.json the recorded broadcast, out.json the final file.
// A modifier returning null leaves that file out.
function setup({ calls = {}, receipts = {}, tx = (t) => t, draft = (d) => d, run = (r) => r, out } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'finalize-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'cast'), STUB);
  chmodSync(join(dir, 'bin', 'cast'), 0o755);
  const draftJson = draft({
    beneficiary: BEN, chainId: 31337, deployBlock: '0', deployer: DEP, migrator: MIG, reserveVault: VAULT,
    oldToken: OLD, root: ROOT, safe: SAFE, vaultSafe: VSAFE, wbx: WBX,
  });
  const create = (name, addr, nonce) => ({
    transactionType: 'CREATE', contractName: name, contractAddress: addr, hash: hashOf[addr], transaction: { from: DEP, nonce: hex(nonce) },
  });
  const runJson = run({ chain: 31337, pending: [], transactions: tx([create('ReserveVault', VAULT, 2), create('WBX', WBX, 3), create('Migrator', MIG, 4)]) });
  const okCalls = {
    [`${MIG} merkle_root()(bytes32)`]: ROOT,
    [`${MIG} old()(address)`]: OLD,
    [`${WBX} defaultadmin()(address)`]: SAFE,
    [`${VAULT} token()(address)`]: WBX,
    [`${VAULT} owner()(address)`]: VSAFE,
    [`${VAULT} pendingowner()(address)`]: ZERO,
    [`${VAULT} beneficiary()(address)`]: BEN,
    [`${VAULT} beneficiarylocked()(bool)`]: 'false',
    [`${WBX} reserve_supply()(uint256)`]: `${RESERVE} [1.2e27]`,
    [`${WBX} balanceof(address)(uint256) ${VAULT}`]: `${RESERVE} [1.2e27]`,
  };
  const okReceipt = (addr) => JSON.stringify({ status: '0x1', from: DEP, contractAddress: addr, blockNumber: '0x10' });
  writeFileSync(join(dir, 'calls.json'), JSON.stringify({ ...okCalls, ...calls }));
  writeFileSync(join(dir, 'receipts.json'), JSON.stringify({
    ...Object.fromEntries(Object.entries(hashOf).map(([a, h]) => [h, okReceipt(a)])), ...receipts,
  }));
  if (draftJson) writeFileSync(join(dir, 'draft.json'), JSON.stringify(draftJson));
  if (runJson) writeFileSync(join(dir, 'run.json'), JSON.stringify(runJson));
  if (out !== undefined) writeFileSync(join(dir, 'out.json'), out);
  return dir;
}

const readOr = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

function finalize(dir) {
  const r = spawnSync('bash', ['-c', `source script/deploy-lib.sh; finalize_deployment 31337 http://stub "$D/out.json" "$D/run.json" "$D/draft.json"`], {
    cwd: contracts, encoding: 'utf8', env: { ...process.env, D: dir, STUB_DIR: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
  });
  const out = readOr(join(dir, 'out.json'));
  const draft = readOr(join(dir, 'draft.json'));
  return { ...r, out, draft, outJson: out && JSON.parse(out), draftJson: draft && JSON.parse(draft) };
}

// A refusal: non-zero, its own message, no final file (or the pre-existing one untouched), the draft untouched.
const refused = (name, opts, msg) =>
  test(`finalize refuses: ${name}`, () => {
    const dir = setup(opts);
    const before = readOr(join(dir, 'draft.json'));
    const r = finalize(dir);
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, msg);
    assert.equal(r.out, opts.out ?? null, 'a refusal leaves no final file');
    assert.equal(r.draft, before, 'the draft is never edited');
  });

test('finalize writes the final file from the draft with the WBX receipt block', () => {
  const r = finalize(setup());
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outJson.deployBlock, '16');
  assert.deepEqual(r.outJson, { ...r.draftJson, deployBlock: '16' });
  assert.equal(r.draftJson.deployBlock, '0', 'the draft stays as broadcast');
});

test('draft_path_for_run names the draft by the first CREATE nonce', () => {
  const path = (first) => {
    const dir = setup({ tx: (t) => t.map((x, i) => ({ ...x, transaction: { ...x.transaction, nonce: hex(first + i) } })) });
    const r = spawnSync('bash', ['-c', 'source script/deploy-lib.sh; draft_path_for_run 31337 "$D/run.json"'], {
      cwd: contracts, encoding: 'utf8', env: { ...process.env, D: dir },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  assert.equal(path(2), 'deployments/drafts/31337-2.json');
  assert.equal(path(0x1f), 'deployments/drafts/31337-31.json');
});

// A CALL entry (contractAddress null) in the run file is not an on-chain problem.
test('finalize ignores a non-CREATE transaction in the run file', () => {
  const r = finalize(setup({ tx: (t) => [{ transactionType: 'CALL', contractAddress: null, hash: '0x09' }, ...t] }));
  assert.equal(r.status, 0, r.stderr);
});

const swap = (t) => [t[1], t[0], t[2]];
const nonces = (...n) => (t) => t.map((x, i) => ({ ...x, transaction: { ...x.transaction, nonce: hex(n[i]) } }));
refused('the draft file is missing', { draft: () => null }, /finalize: .*draft\.json not found/);
refused('the run file is missing', { run: () => null }, /finalize: .*run\.json not found/);
refused('the final file already exists', { out: '{"keep":1}' }, /already exists/);
refused('a draft that is already finalized', { draft: (d) => ({ ...d, deployBlock: '5' }) }, /deployBlock/);
refused('a draft of another deployer', { draft: (d) => ({ ...d, deployer: SAFE }) }, /draft:.*deployer/);
refused('non-consecutive nonces', { tx: nonces(2, 4, 5) }, /draft:.*nonces/);
refused('CREATE out of order', { tx: swap }, /draft:.*order/);
refused('a draft address that is not the run file CREATE', { draft: (d) => ({ ...d, reserveVault: SAFE }) }, /draft:.*address/);
refused('a run of another chain', { run: (r) => ({ ...r, chain: 1 }) }, /another chain/);
refused('a run with pending transactions', { run: (r) => ({ ...r, pending: ['0x01'] }) }, /pending transactions/);

// oldToken is the address the dApp sends approve to: the draft's copy must be the one the Migrator holds on chain.
refused('a draft oldToken that is not the Migrator OLD', { draft: (d) => ({ ...d, oldToken: SAFE }) }, /draft:.*oldToken/);
refused('a chain Migrator OLD that is not the draft oldToken', { calls: { [`${MIG} old()(address)`]: SAFE } }, /draft:.*oldToken/);
refused('a draft without oldToken', { draft: ({ oldToken, ...d }) => d }, /draft:.*oldToken/);
// Empty must never equal empty: a failed OLD() read (stub: null answer, exit 1) with an empty or malformed draft value.
const oldFails = { [`${MIG} old()(address)`]: undefined }; // JSON.stringify drops the key: the stub exits 1 with no output, like a failed RPC
refused('a failed OLD() read', { calls: oldFails }, /draft:.*oldToken/);
refused('an empty draft oldToken and a failed OLD() read', { draft: (d) => ({ ...d, oldToken: '' }), calls: oldFails }, /draft:.*oldToken/);
refused('an empty draft oldToken', { draft: (d) => ({ ...d, oldToken: '' }) }, /draft:.*oldToken/);
refused('a malformed draft oldToken that the chain repeats', { draft: (d) => ({ ...d, oldToken: '0x1234' }), calls: { [`${MIG} old()(address)`]: '0x1234' } }, /draft:.*oldToken/);
refused('a draft oldToken with a non-hex digit', { draft: (d) => ({ ...d, oldToken: `0x${'g'.repeat(40)}` }), calls: { [`${MIG} old()(address)`]: `0x${'g'.repeat(40)}` } }, /draft:.*oldToken/);

// Every vault fact is read back from the chain.
const vault = (sig, v) => ({ [`${VAULT} ${sig}`]: v });
refused('vault TOKEN of another token', { calls: vault('token()(address)', MIG) }, /vault state differs/);
refused('vault owner is not the vault Safe', { calls: vault('owner()(address)', SAFE) }, /vault state differs/);
refused('vault with a pending owner', { calls: vault('pendingowner()(address)', SAFE) }, /vault state differs/);
refused('vault beneficiary differs from the JSON', { calls: vault('beneficiary()(address)', SAFE) }, /vault state differs/);
refused('vault beneficiary already locked', { calls: vault('beneficiarylocked()(bool)', 'true') }, /vault state differs/);
refused('vault balance below the reserve', { calls: { [`${WBX} balanceof(address)(uint256) ${VAULT}`]: '1199999999999999999999999999 [1.1e27]' } }, /vault state differs/);
refused('a receipt sent by another deployer', { receipts: { '0x02': JSON.stringify({ status: '0x1', from: SAFE, contractAddress: WBX, blockNumber: '0x10' }) } }, /no successful CREATE/);

// deploy.sh, copied next to deploy-lib.sh in a temp tree with stub cast/curl/forge: the draft checks run before forge.
// The run file is a chain 1 broadcast, its first CREATE at nonce 2, so the draft is deployments/drafts/1-2.json.
function deploySh({ resume, draft = (d) => d, final }) {
  const dir = mkdtempSync(join(tmpdir(), 'deploysh-'));
  for (const d of ['script', 'bin', 'broadcast/Deploy.s.sol/1', 'deployments/drafts']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ['deploy.sh', 'deploy-lib.sh']) copyFileSync(join(contracts, 'script', f), join(dir, 'script', f));
  const stub = (n, body) => {
    writeFileSync(join(dir, 'bin', n), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, 'bin', n), 0o755);
  };
  stub('cast', 'case "$1" in chain-id) echo 1 ;; client) echo Geth/v1.0 ;; *) exit 1 ;; esac');
  stub('curl', 'exit 1');
  stub('forge', 'touch "$FORGE_MARK"; exit 1');
  if (resume) {
    const src = setup({ run: (r) => ({ ...r, chain: 1 }), draft: (d) => draft({ ...d, chainId: 1 }) });
    copyFileSync(join(src, 'run.json'), join(dir, 'broadcast/Deploy.s.sol/1/run-latest.json'));
    copyFileSync(join(src, 'draft.json'), join(dir, 'deployments/drafts/1-2.json'));
  }
  if (final) writeFileSync(join(dir, 'deployments/1.json'), JSON.stringify({ chainId: 1, deployBlock: '0' }));
  const mark = join(dir, 'forge-called');
  const r = spawnSync('bash', [join(dir, 'script/deploy.sh')], {
    cwd: dir, encoding: 'utf8', input: '',
    env: {
      ...process.env, DEPLOYER: DEP, ETHERSCAN_API_KEY: 'fake', MAINNET_RPC_URL: 'https://rpc.example.invalid/key',
      FORGE_MARK: mark, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, ...(resume ? { RESUME: '1' } : {}),
    },
  });
  return { ...r, forgeCalled: existsSync(mark) };
}

test('deploy.sh RESUME=1 refuses a draft that does not match the recorded run, before forge', () => {
  const r = deploySh({ resume: true, draft: (d) => ({ ...d, deployer: SAFE }) });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /RESUME=1 refused/);
  assert.equal(r.forgeCalled, false);
});

test('deploy.sh RESUME=1 with the matching draft passes the draft check without calling forge', () => {
  const r = deploySh({ resume: true });
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stderr, /RESUME=1 refused/);
  assert.match(r.stderr, /cannot read script\/config\/1\.json/);
  assert.equal(r.forgeCalled, false);
});

test('deploy.sh refuses a new broadcast when deployments/1.json exists', () => {
  const r = deploySh({ final: true });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /never broadcast twice/);
  assert.equal(r.forgeCalled, false);
});

// A full first run up to forge, whose stub records its arguments and fails.
function forgeArgs(env) {
  const root = mkdtempSync(join(tmpdir(), 'signer-'));
  const dir = join(root, 'contracts');
  for (const d of ['contracts/script/config', 'contracts/bin', 'snapshot/out/7']) mkdirSync(join(root, d), { recursive: true });
  for (const f of ['deploy.sh', 'deploy-lib.sh']) copyFileSync(join(contracts, 'script', f), join(dir, 'script', f));
  writeFileSync(join(dir, 'script/config/1.json'), JSON.stringify({ snapshotBlock: '7', safe: SAFE, vaultSafe: VSAFE }));
  writeFileSync(join(root, 'snapshot/out/7/meta.json'), JSON.stringify({ excluded: [BEN], unredeemable: [OLD] }));
  const stubs = {
    cast: 'case "$1" in chain-id) echo 1 ;; client) echo Geth/v1.0 ;; call) echo 2 ;; *) exit 1 ;; esac',
    curl: 'exit 1', git: 'exit 0', forge: 'printf "%s\\n" "$@" > "$FORGE_MARK"; exit 1',
  };
  for (const [n, body] of Object.entries(stubs)) writeFileSync(join(dir, 'bin', n), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  const mark = join(dir, 'args');
  const { DEPLOYER_ACCOUNT, DEPLOYER_HD_PATH, RESUME, VERIFY_ONLY, ...clean } = process.env;
  const r = spawnSync('bash', [join(dir, 'script/deploy.sh')], {
    cwd: dir, encoding: 'utf8', input: 'DEPLOY\n',
    env: {
      ...clean, DEPLOYER: DEP, ETHERSCAN_API_KEY: 'fake', MAINNET_RPC_URL: 'https://rpc.example.invalid/key',
      FORGE_MARK: mark, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, ...env,
    },
  });
  return { ...r, args: existsSync(mark) ? readFileSync(mark, 'utf8').trim().split('\n') : null };
}
const HEAD = ['script', 'script/Deploy.s.sol', '--rpc-url', 'mainnet'];
const TAIL = ['--sender', DEP, '--broadcast', '--slow', '--verify', '--verifier', 'etherscan'];
for (const [name, env, signer] of [
  ['the Ledger by default', {}, ['--ledger']],
  ['the Ledger path', { DEPLOYER_HD_PATH: "m/44'/60'/1'/0/0" }, ['--ledger', '--mnemonic-derivation-paths', "m/44'/60'/1'/0/0"]],
  ['the DEPLOYER_ACCOUNT keystore, never the Ledger', { DEPLOYER_ACCOUNT: 'wibx-deployer' }, ['--account', 'wibx-deployer']],
]) {
  test(`deploy.sh signs with ${name}`, () => {
    const r = forgeArgs(env);
    assert.deepEqual(r.args, [...HEAD, ...signer, ...TAIL], r.stderr);
  });
}

test('deploy.sh refuses DEPLOYER_ACCOUNT together with DEPLOYER_HD_PATH, before forge', () => {
  const r = forgeArgs({ DEPLOYER_ACCOUNT: 'wibx-deployer', DEPLOYER_HD_PATH: "m/44'/60'/1'/0/0" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not both/);
  assert.equal(r.args, null);
});
