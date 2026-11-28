// Phase 1 (WS-01..03) workspace smoke checks. Run: node --test tools/workspace.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');

test('WS-01: nx graph links web->contracts and contracts->snapshot', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'nxg-')), 'graph.json');
  execSync(`npx nx graph --file=${file}`, { cwd: root, stdio: 'ignore', env: { ...process.env, NX_DAEMON: 'false' } });
  const deps = JSON.parse(readFileSync(file, 'utf8')).graph.dependencies;
  const has = (a, b) => (deps[a] ?? []).some((d) => d.target === b);
  assert.ok(has('@wibx/web', '@wibx/contracts'), 'web -> contracts');
  assert.ok(has('@wibx/contracts', '@wibx/snapshot'), 'contracts -> snapshot');
});

test('WS-02: toolchain pins (solc 0.8.38, osaka, OZ 5.7.0 + forge-std 1.17.0 via soldeer, no submodules)', () => {
  const toml = read('packages/contracts/foundry.toml');
  assert.match(toml, /^solc = "0\.8\.38"$/m);
  assert.match(toml, /^evm_version = "osaka"$/m);
  const lock = read('packages/contracts/soldeer.lock');
  assert.match(lock, /name = "@openzeppelin-contracts"\nversion = "5\.7\.0"/);
  assert.match(lock, /name = "forge-std"\nversion = "1\.17\.0"/);
  assert.ok(!existsSync(join(root, '.gitmodules')), 'no git submodules');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.packageManager, 'pnpm@12.21.0');
  assert.equal(pkg.devDependencies.typescript, '6.0.3');
  assert.match(pkg.scripts.ci, /grep -qxF 'forge Version: 1\.9\.0'/);
});

test('WS-03: ci script runs every gate in order', () => {
  const gate = JSON.parse(read('package.json')).scripts.ci;
  for (const t of ['build lint test coverage', 'run slither', 'run halmos']) assert.ok(gate.includes(t), t);
  assert.ok(gate.indexOf('run slither') < gate.indexOf('run halmos') && gate.indexOf('run halmos') < gate.indexOf('test:fork'), 'halmos runs after slither, before test:fork');
  const halmos = JSON.parse(read('packages/contracts/package.json')).scripts.halmos;
  assert.match(halmos, /halmos 0\.3\.3/, 'halmos version guard');
  assert.match(halmos, /--contract ReserveVaultHalmosTest/);
  assert.match(read('packages/contracts/test/ReserveVault.halmos.t.sol'), /contract ReserveVaultHalmosTest\b/);
});

test('WS-03: 100% coverage gate fails on an uncovered web file', () => {
  const f = join(root, 'apps/web/src/__nyquist_uncovered.ts');
  writeFileSync(f, 'export const nyquistUncovered = (x: number): number => x + 1;\n');
  try {
    const r = spawnSync('pnpm', ['exec', 'vitest', 'run', '--coverage'], { cwd: join(root, 'apps/web'), encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'coverage must fail');
    assert.match(r.stdout + r.stderr, /__nyquist_uncovered|threshold/i);
  } finally {
    rmSync(f, { force: true });
  }
});
