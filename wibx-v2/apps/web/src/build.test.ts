import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { buildInputs, csp } from './inputs.ts';
import { chainFor, explorerUrl } from './build.ts';
import { ser } from './test/rpc.ts';

// Reads committed repo files relative to this test (src → apps/web → apps → repo root).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const repo = (rel: string) => JSON.parse(readFileSync(resolve(ROOT, rel), 'utf8'));
const thrown = (f: () => unknown) => {
  try {
    f();
    return 'no error';
  } catch (e) {
    return (e as Error).message;
  }
};

const DEP = repo('packages/contracts/deployments/31337.json');
const META = repo('packages/snapshot/out/26438039/meta.json');
const fake = (files: Record<string, unknown>) => (rel: string) => {
  if (!(rel in files)) throw new Error(`ENOENT: ${rel}`);
  return structuredClone(files[rel]);
};
const files = (dep: object, meta: object, id = 31337) => ({
  [`packages/contracts/deployments/${id}.json`]: dep,
  'packages/snapshot/out/26438039/meta.json': meta,
});

test('buildInputs reads the 31337 deployment and snapshot from the repo', () => {
  expect(ser(buildInputs({ env: { VITE_CHAIN_ID: '31337' }, command: 'build', read: repo }))).toBe(
    ser({
      build: {
        chainId: 31337,
        projectId: '',
        rpcUrl: 'http://127.0.0.1:8545',
        wbx: '0x54B4c9DbEBE49AF407246d62f0b4f2A3F85CaDA9',
        migrator: '0x0A56757D3B182900437117fDd8FD92f8235dc8f1',
        oldToken: '0xbB97e381F1d1e94ffa2A5844F6875e6146981009',
        root: '0x7f0e703b7b4f582547eccf4d2af6b85976b554d2f12eead5d5ac4e0d6a1b8e93',
        snapshotBlock: '26438039',
        deployBlock: '26440434',
      },
      snapshotDir: 'packages/snapshot/out/26438039',
    }),
  );
});

test('serve with no VITE_CHAIN_ID resolves 31337', () => {
  expect(buildInputs({ env: {}, command: 'serve', read: repo }).build.chainId).toBe(31337);
});

test('build with no VITE_CHAIN_ID fails closed', () => {
  expect(thrown(() => buildInputs({ env: {}, command: 'build', read: repo }))).toContain('VITE_CHAIN_ID must be 1 or 31337');
});

test('VITE_CHAIN_ID 5 fails closed', () => {
  expect(thrown(() => buildInputs({ env: { VITE_CHAIN_ID: '5' }, command: 'serve', read: repo }))).toContain('VITE_CHAIN_ID must be 1 or 31337');
});

test('a missing deployments/1.json fails closed', () => {
  expect(thrown(() => buildInputs({ env: { VITE_CHAIN_ID: '1' }, command: 'build', read: fake({}) }))).toContain('deployments/1.json');
});

test.each(['root', 'block', 'treeTotal'])('a meta.json %s different from the deployment fails closed', (field) => {
  const meta = { ...META, [field]: field === 'root' ? `0x${'1'.repeat(64)}` : '1' };
  expect(thrown(() => buildInputs({ env: { VITE_CHAIN_ID: '31337' }, command: 'build', read: fake(files(DEP, meta)) }))).toContain(`mismatch: ${field}`);
});

// The tap-flat YAML parser rejects vitest's \' escapes, so policies are compared with ' mapped to " (exact: no policy contains ").
const tapSafe = (s: string) => s.replaceAll("'", '"');

const gate = (dep: object, env: Record<string, string> = { VITE_CHAIN_ID: '31337' }, id = 31337) =>
  thrown(() => buildInputs({ env, command: 'build', read: fake(files(dep, META, id)) }));

test('a deployment for another chainId fails closed', () => {
  expect(gate({ ...DEP, chainId: 1 })).toContain('chainId');
});

test.each(['0', '', '01', 26440432])('deployBlock %j fails closed as not finalized', (deployBlock) => {
  expect(gate({ ...DEP, deployBlock })).toContain('deployment not finalized');
});

test.each(['wbx', 'migrator', 'oldToken', 'safe'])('an unchecksummed %s fails closed', (field) => {
  expect(gate({ ...DEP, [field]: DEP[field].toLowerCase() })).toContain(`checksum: ${field}`);
});

test('a wbx that is not an address fails closed', () => {
  expect(gate({ ...DEP, wbx: 'not-an-address' })).toContain('checksum: wbx');
});

test.each([DEP.root.toUpperCase().replace('0X', '0x'), DEP.root.slice(0, 65), `${DEP.root}00`])('a malformed root %s fails closed', (root) => {
  expect(gate({ ...DEP, root })).toContain('root must be 0x + 64 lowercase hex');
});

test('a numeric snapshotBlock fails closed (IN-07)', () => {
  expect(gate({ ...DEP, snapshotBlock: 26438039 })).toContain('snapshotBlock');
});

test('an oldToken other than the Migrator OLD constant fails closed (IN-07)', () => {
  expect(gate({ ...DEP, oldToken: DEP.wbx })).toContain('oldToken must be');
});

test('a path-like snapshotBlock fails closed before any meta read', () => {
  const read = fake({ 'packages/contracts/deployments/31337.json': { ...DEP, snapshotBlock: '../26438039' } });
  expect(thrown(() => buildInputs({ env: { VITE_CHAIN_ID: '31337' }, command: 'build', read }))).toContain('snapshotBlock');
});

test('a chain-1 build without VITE_REOWN_PROJECT_ID fails closed', () => {
  expect(gate({ ...DEP, chainId: 1 }, { VITE_CHAIN_ID: '1', VITE_RPC_URL: 'https://rpc.example/x' }, 1)).toContain('VITE_REOWN_PROJECT_ID');
});

test.each([undefined, 'ftp://x', 'not a url', 'http://rpc.example/x'])('a chain-1 build with VITE_RPC_URL %s fails closed', (rpc) => {
  const env: Record<string, string> = { VITE_CHAIN_ID: '1', VITE_REOWN_PROJECT_ID: 'pid', ...(rpc === undefined ? {} : { VITE_RPC_URL: rpc }) };
  expect(gate({ ...DEP, chainId: 1 }, env, 1)).toContain('VITE_RPC_URL');
});

test('csp of the 31337 build allows only self and the local RPC', () => {
  const { build } = buildInputs({ env: { VITE_CHAIN_ID: '31337' }, command: 'build', read: repo });
  expect(tapSafe(csp(build))).toBe(
    tapSafe("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' http://127.0.0.1:8545; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'"),
  );
});

test('csp of a chain-1 build allows the RPC origin, Safe and WalletConnect hosts', () => {
  const env = { VITE_CHAIN_ID: '1', VITE_REOWN_PROJECT_ID: 'pid', VITE_RPC_URL: 'https://rpc.example/x' };
  const { build } = buildInputs({ env, command: 'build', read: fake(files({ ...DEP, chainId: 1 }, META, 1)) });
  expect(tapSafe(csp(build))).toBe(
    tapSafe("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' https://fonts.reown.com; connect-src 'self' https://rpc.example https://api.safe.global https://rpc.walletconnect.org wss://relay.walletconnect.org https://relay.walletconnect.org https://pulse.walletconnect.org https://api.web3modal.org https://keys.walletconnect.org https://verify.walletconnect.org https://verify.walletconnect.com; frame-src https://verify.walletconnect.org https://verify.walletconnect.com https://secure.walletconnect.org; object-src 'none'; base-uri 'self'; form-action 'self'"),
  );
});

// The packages apps/web actually links: its dependencies and, transitively, theirs (incl. optional and peer), resolved
// the way Node does (walk up node_modules, follow the link with realpath). Orphan store dirs pnpm has not pruned yet,
// and the store layout itself, never enter.
const pkgJson = (dir: string) => JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
const linked = (from: string, name: string): string | undefined => {
  for (let d = from; ; d = dirname(d)) {
    if (existsSync(resolve(d, 'node_modules', name))) return realpathSync(resolve(d, 'node_modules', name));
    if (d === dirname(d)) return undefined;
  }
};
const webPackages = () => {
  const seen = new Map<string, { name: string; version: string }>();
  const visit = (dir: string) => {
    if (seen.has(dir)) return;
    const pkg = pkgJson(dir);
    seen.set(dir, pkg);
    for (const n of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies })) {
      const d = linked(dir, n);
      if (d) visit(d);
    }
  };
  const web = resolve(ROOT, 'apps/web');
  for (const n of Object.keys(pkgJson(web).dependencies)) visit(linked(web, n)!);
  return [...seen].map(([dir, { name, version }]) => ({ dir, name, version }));
};

// WR-05: the chain-1 policy against the installed WalletConnect core bundle (no deployments/1.json needed). Every
// walletconnect host it names must be reachable by fetch, except echo (push-token registration, React Native only).
test('csp of a chain-1 build lets the installed @walletconnect/core reach every host it names', () => {
  const env = { VITE_CHAIN_ID: '1', VITE_REOWN_PROJECT_ID: 'pid', VITE_RPC_URL: 'https://rpc.example/x' };
  const { build } = buildInputs({ env, command: 'build', read: fake(files({ ...DEP, chainId: 1 }, META, 1)) });
  const connect = csp(build).split('; ').find((d) => d.startsWith('connect-src '))!.split(' ');
  const cores = webPackages().filter((p) => p.name === '@walletconnect/core');
  const hosts = new Set(cores.flatMap((p) => readFileSync(resolve(p.dir, 'dist/index.js'), 'utf8').match(/(?:https|wss):\/\/[a-z0-9.-]+\.walletconnect\.(?:org|com)/g) ?? []));
  const missing = [...hosts].filter((h) => h !== 'https://echo.walletconnect.com' && !connect.includes(h));
  expect(ser([cores.length > 0, hosts.has('https://verify.walletconnect.org'), missing])).toBe(ser([true, true, []]));
});

// WEB-14: same check for the @reown/appkit* packages apps/web links (shipped dist/esm code only, not their bundled tests).
// Every Reown/WalletConnect host they name is allowed by the chain-1 directive that matches how it is loaded, or is
// reviewed here as never loaded by the page: a console-message link (dashboard), a target=_blank link (walletguide), and
// frame-ancestors entries of Reown's own embedded wallet (secure-mobile). The directive is connect-src (fetch/WebSocket)
// unless DIRECTIVE says otherwise: secure.walletconnect.org is only an iframe src (W3mFrame), fonts.reown.com only a font.
const DIRECTIVE: Record<string, string> = { 'https://secure.walletconnect.org': 'frame-src', 'https://fonts.reown.com': 'font-src' };
const NOT_LOADED = ['https://dashboard.reown.com', 'https://walletguide.walletconnect.com', 'https://secure-mobile.walletconnect.com', 'https://secure-mobile.walletconnect.org'];
test('csp of a chain-1 build covers every host the installed @reown/appkit* code names', () => {
  const env = { VITE_CHAIN_ID: '1', VITE_REOWN_PROJECT_ID: 'pid', VITE_RPC_URL: 'https://rpc.example/x' };
  const { build } = buildInputs({ env, command: 'build', read: fake(files({ ...DEP, chainId: 1 }, META, 1)) });
  const directive = (name: string) => csp(build).split('; ').find((d) => d.startsWith(`${name} `))!.split(' ');
  const appkit = webPackages().filter((p) => p.name.startsWith('@reown/appkit'));
  const js = appkit.flatMap((p) => {
    const esm = resolve(p.dir, 'dist/esm');
    return ['src', 'exports']
      .filter((sub) => existsSync(resolve(esm, sub)))
      .flatMap((sub) => (readdirSync(resolve(esm, sub), { recursive: true }) as string[]).filter((f) => f.endsWith('.js')).map((f) => resolve(esm, sub, f)));
  });
  const hosts = new Set(js.flatMap((f) => readFileSync(f, 'utf8').match(/(?:https|wss):\/\/[a-z0-9.-]+\.(?:walletconnect\.(?:org|com|network)|reown\.com|web3modal\.(?:org|com))/g) ?? []));
  const missing = [...hosts].filter((h) => !NOT_LOADED.includes(h) && !directive(DIRECTIVE[h] ?? 'connect-src').includes(h));
  const versions = [...new Set(appkit.map((p) => p.version))];
  expect(ser([appkit.length > 0, versions, hosts.has('https://api.web3modal.org'), missing])).toBe(ser([true, ['2.0.0'], true, []]));
});

test('VITE_REOWN_PROJECT_ID and VITE_RPC_URL reach the build', () => {
  const env = { VITE_CHAIN_ID: '1', VITE_REOWN_PROJECT_ID: 'pid', VITE_RPC_URL: 'https://rpc.example/x' };
  const { build } = buildInputs({ env, command: 'build', read: fake(files({ ...DEP, chainId: 1 }, META, 1)) });
  expect(ser([build.chainId, build.projectId, build.rpcUrl])).toBe(ser([1, 'pid', 'https://rpc.example/x']));
});

test('chainFor maps 1 to mainnet and 31337 to foundry', () => {
  expect(ser([chainFor(1).id, chainFor(31337).id])).toBe(ser([1, 31337]));
});

test('explorerUrl links etherscan.io on chain 1 only', () => {
  const A = '0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c';
  expect(ser([explorerUrl(1, 'address', A), explorerUrl(1, 'block', '26438039'), explorerUrl(31337, 'tx', `0x${'ab'.repeat(32)}`)])).toBe(
    ser([`https://etherscan.io/address/${A}`, 'https://etherscan.io/block/26438039', null]),
  );
});
