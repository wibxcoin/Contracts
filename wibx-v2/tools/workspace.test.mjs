// Phase 1 (WS-01..03), v1.7 HYG-03, Phase 18 SIGN-04 and Phase 19 WEB-13 workspace checks. Run: node --test tools/workspace.test.mjs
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

test('HYG-03: no release-age exemptions in pnpm-workspace.yaml', () => {
  assert.doesNotMatch(read('pnpm-workspace.yaml'), /minimumReleaseAgeExclude/);
});

test('WEB-13: AppKit 2.0.0 pins and one version of wagmi core, connectors and viem', () => {
  const deps = JSON.parse(read('apps/web/package.json')).dependencies;
  assert.deepEqual([deps['@reown/appkit'], deps['@reown/appkit-adapter-wagmi'], deps['@wagmi/connectors']], ['2.0.0', '2.0.0', '8.2.4']);
  const lock = read('pnpm-lock.yaml');
  const versions = (n) => [...new Set([...lock.matchAll(new RegExp(`^  '?${n}@([0-9][^(':]*)`, 'gm'))].map((m) => m[1]))];
  assert.deepEqual(versions('@wagmi/connectors'), ['8.2.4']);
  // Every @reown/appkit* the lockfile resolves is 2.0.0 (a lockfile fact; build.test.ts scans only what apps/web links).
  assert.deepEqual(versions('@reown/appkit[a-z-]*'), ['2.0.0']);
  for (const n of ['@wagmi/core', 'viem']) assert.equal(versions(n).length, 1, `${n}: ${versions(n)}`);
});

test('HYG-04: no axios/@coinbase/cdp-sdk in the lockfile (supply-chain scanners flag axios ranges)', () => {
  assert.doesNotMatch(read('pnpm-lock.yaml'), /axios|@coinbase\/cdp-sdk@/);
  // Single YAML document: coldclone fails closed on pnpm 12's boot document (pmOnFail: ignore keeps it out).
  assert.doesNotMatch(read('pnpm-lock.yaml'), /^---$/m);
  assert.match(read('pnpm-workspace.yaml'), /^pmOnFail: ignore$/m);
  assert.match(JSON.parse(read('package.json')).scripts.ci, /^pnpm audit && /);
});

test('WS-03: ci script runs every gate in order', () => {
  const gate = JSON.parse(read('package.json')).scripts.ci;
  for (const t of ['build lint test coverage', 'run slither', 'run halmos', 'run erc7730']) assert.ok(gate.includes(t), t);
  assert.ok(gate.indexOf('run slither') < gate.indexOf('run halmos') && gate.indexOf('run halmos') < gate.indexOf('test:fork'), 'halmos runs after slither, before test:fork');
  assert.ok(gate.indexOf('run halmos') < gate.indexOf('run erc7730') && gate.indexOf('run erc7730') < gate.indexOf('test:fork'), 'erc7730 runs after halmos, before test:fork');
  const halmos = JSON.parse(read('packages/contracts/package.json')).scripts.halmos;
  assert.match(halmos, /halmos 0\.3\.3/, 'halmos version guard');
  assert.match(halmos, /--contract ReserveVaultHalmosTest/);
  assert.match(read('packages/contracts/test/ReserveVault.halmos.t.sol'), /contract ReserveVaultHalmosTest\b/);
});

test('deploy drafts and simulations stay out of git status', () => {
  // A broadcast draft or a dry-run file is never the record; only the finalized deployments/<chainId>.json is.
  const ignored = (p) => spawnSync('git', ['check-ignore', '-q', '--', p], { cwd: root }).status;
  assert.equal(ignored('packages/contracts/deployments/dry-run/31337.json'), 0);
  assert.equal(ignored('packages/contracts/deployments/drafts/31337-2.json'), 0);
  assert.equal(ignored('packages/contracts/deployments/31337.json'), 1);
});

test('snapshot artifacts are text with eol=lf, so the manifest hash is checkout-independent', () => {
  const f = 'packages/snapshot/out/26438039/meta.json';
  const attrs = spawnSync('git', ['check-attr', 'text', 'eol', '--', f], { cwd: root, encoding: 'utf8' }).stdout;
  assert.equal(attrs, `${f}: text: set\n${f}: eol: lf\n`);
});

test('SIGN-04: erc7730 lint script and hash pin', () => {
  const lint = JSON.parse(read('packages/contracts/package.json')).scripts.erc7730;
  // Version guard like slither/halmos: the interpreter on the entry point's shebang reports the installed erc7730.
  const guard = `[ "$("$(sed -n '1s/^#!//p' "$(command -v erc7730)")" -c 'import importlib.metadata as m;print(m.version("erc7730"))')" = 1.0.13 ] && `;
  assert.equal(lint, `${guard}erc7730 lint --v2 erc7730/calldata-Migrator.json erc7730/calldata-ReserveVault.json erc7730/calldata-WBX.json erc7730/eip712-permit-WBX.json`);
  const req = read('packages/contracts/erc7730-requirements.txt');
  assert.match(req, /^erc7730==1\.0\.13 \\$/m);
  assert.ok(req.includes('--hash=sha256:'), 'hash-pinned requirements');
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
