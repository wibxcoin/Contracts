// finalize_deployment (packages/contracts/script/deploy-lib.sh) against a stub `cast`: each refusal, one test.
// Run: node --test tools/deploy-lib.test.mjs   (needs bash and jq, like the deploy scripts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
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
const ROOT = '0x7f0e703b7b4f582547eccf4d2af6b85976b554d2f12eead5d5ac4e0d6a1b8e93';
const RESERVE = '1200000000000000000000000000';
const ZERO = '0x0000000000000000000000000000000000000000';
const hashOf = { [VAULT]: '0x01', [WBX]: '0x02', [MIG]: '0x03' };

// The stub answers `cast call ADDR SIG [ARG]` from calls.json ("addr sig" or "addr sig arg"), `cast receipt H` from
// receipts.json, `cast chain-id`, and `cast to-dec`. An unknown call exits 1, like an RPC error.
const STUB = `#!/usr/bin/env bash
case "$1" in
  chain-id) echo 31337 ;;
  to-dec) printf '%d\\n' "$2" ;;
  receipt) jq -er --arg h "$2" '.[$h]' "$STUB_DIR/receipts.json" ;;
  call) jq -er --arg k "$(printf '%s' "$2 $3 $4" | tr 'A-Z' 'a-z' | sed 's/ *$//')" '.[$k]' "$STUB_DIR/calls.json" ;;
  *) exit 1 ;;
esac
`;

function setup({ calls = {}, receipts = {}, tx = (t) => t, dep = (d) => d } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'finalize-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'cast'), STUB);
  chmodSync(join(dir, 'bin', 'cast'), 0o755);
  const json = dep({
    beneficiary: BEN, chainId: 31337, deployBlock: '0', deployer: DEP, migrator: MIG, reserveVault: VAULT,
    root: ROOT, safe: SAFE, vaultSafe: VSAFE, wbx: WBX,
  });
  const create = (name, addr) => ({ transactionType: 'CREATE', contractName: name, contractAddress: addr, hash: hashOf[addr] });
  const run = { chain: 31337, pending: [], transactions: tx([create('ReserveVault', VAULT), create('WBX', WBX), create('Migrator', MIG)]) };
  const okCalls = {
    [`${MIG} merkle_root()(bytes32)`]: ROOT,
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
  writeFileSync(join(dir, 'dep.json'), JSON.stringify(json));
  writeFileSync(join(dir, 'run.json'), JSON.stringify(run));
  return dir;
}

function finalize(dir) {
  const r = spawnSync('bash', ['-c', `source script/deploy-lib.sh; finalize_deployment 31337 http://stub "$D/dep.json" "$D/run.json"`], {
    cwd: contracts, encoding: 'utf8', env: { ...process.env, D: dir, STUB_DIR: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
  });
  return { ...r, deployBlock: JSON.parse(readFileSync(join(dir, 'dep.json'), 'utf8')).deployBlock };
}

const refused = (name, opts, msg) =>
  test(`finalize refuses: ${name}`, () => {
    const r = finalize(setup(opts));
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, msg);
    assert.equal(r.deployBlock, '0', 'a refused file stays unfinalized');
  });

test('finalize accepts the happy path and sets deployBlock from the WBX receipt', () => {
  const r = finalize(setup());
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.deployBlock, '16');
});

// WR-04: a CALL entry (contractAddress null) in the run file is not an on-chain problem.
test('finalize ignores a non-CREATE transaction in the run file', () => {
  const r = finalize(setup({ tx: (t) => [{ transactionType: 'CALL', contractAddress: null, hash: '0x09' }, ...t] }));
  assert.equal(r.status, 0, r.stderr);
});

// WR-03: every vault fact is read back from the chain.
const vault = (sig, v) => ({ [`${VAULT} ${sig}`]: v });
refused('vault TOKEN of another token', { calls: vault('token()(address)', MIG) }, /vault state differs/);
refused('vault owner is not the vault Safe', { calls: vault('owner()(address)', SAFE) }, /vault state differs/);
refused('vault with a pending owner', { calls: vault('pendingowner()(address)', SAFE) }, /vault state differs/);
refused('vault beneficiary differs from the JSON', { calls: vault('beneficiary()(address)', SAFE) }, /vault state differs/);
refused('vault beneficiary already locked', { calls: vault('beneficiarylocked()(bool)', 'true') }, /vault state differs/);
refused('vault balance below the reserve', { calls: { [`${WBX} balanceof(address)(uint256) ${VAULT}`]: '1199999999999999999999999999 [1.1e27]' } }, /vault state differs/);
refused('a receipt sent by another deployer', { receipts: { '0x02': JSON.stringify({ status: '0x1', from: SAFE, contractAddress: WBX, blockNumber: '0x10' }) } }, /no successful CREATE/);
refused('a vault address that is not the run file CREATE', { dep: (d) => ({ ...d, reserveVault: SAFE }) }, /do not match/);
