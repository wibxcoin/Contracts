// Fail-closed build gate: the only source of the values baked into the bundle is deployments/<id>.json + the
// snapshot meta.json, read through `read`. Node-free: only vite.config.ts imports it, never the browser.
// csp() is the per-chain Content-Security-Policy meta. frame-ancestors needs an HTTP header (a meta tag cannot
// set it), so clickjacking protection belongs to the Phase 8 hosting runbook.
// VITE_RPC_URL is baked into the public bundle with its path (IN-06): a provider key in it must be origin-restricted.
import { getAddress, isAddress, type Address, type Hex } from 'viem';

export type Build = {
  chainId: 1 | 31337;
  projectId: string;
  rpcUrl: string;
  wbx: Address;
  migrator: Address;
  oldToken: Address;
  root: Hex;
  snapshotBlock: string;
  deployBlock: string;
};

type Deployment = Pick<Build, 'wbx' | 'migrator' | 'oldToken' | 'root' | 'snapshotBlock' | 'deployBlock'> & {
  chainId: number;
  safe: Address;
  treeTotal: string;
};
type Meta = { root: string; block: string; treeTotal: string };

const BLOCK = /^[1-9][0-9]*$/;
// IN-07: RegExp.test stringifies its argument, so a JSON number would pass; block numbers must be strings.
const isBlock = (v: unknown) => typeof v === 'string' && BLOCK.test(v);
// Migrator.OLD (packages/contracts/src/Migrator.sol): the legacy token is a constant of the deployed bytecode.
const OLD_TOKEN = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';

export function buildInputs({ env, command, read }: {
  env: Record<string, string | undefined>;
  command: 'build' | 'serve';
  read: (repoRelPath: string) => unknown;
}): { build: Build; snapshotDir: string } {
  // Only dev, preview and vitest ('serve') may default; `vite build` must name its chain.
  const id = env.VITE_CHAIN_ID ?? (command === 'serve' ? '31337' : '');
  if (id !== '1' && id !== '31337') throw new Error(`VITE_CHAIN_ID must be 1 or 31337 (got '${id}')`);
  let dep: Deployment;
  try {
    dep = read(`packages/contracts/deployments/${id}.json`) as Deployment;
  } catch (e) {
    throw new Error(`deployments/${id}.json not found (${(e as Error).message})`);
  }
  if (String(dep.chainId) !== id) throw new Error(`deployments/${id}.json has chainId ${dep.chainId}`);
  if (!isBlock(dep.deployBlock)) throw new Error(`deployment not finalized: deployBlock '${dep.deployBlock}'`);
  for (const field of ['wbx', 'migrator', 'oldToken', 'safe'] as const) {
    const a = dep[field];
    if (!isAddress(a, { strict: false }) || getAddress(a) !== a) throw new Error(`deployment address fails checksum: ${field}`);
  }
  if (dep.oldToken !== OLD_TOKEN) throw new Error(`deployment oldToken must be the Migrator's OLD ${OLD_TOKEN}`);
  if (!/^0x[0-9a-f]{64}$/.test(dep.root)) throw new Error('deployment root must be 0x + 64 lowercase hex');
  // Checked before the path is built: no traversal out of packages/snapshot/out.
  if (!isBlock(dep.snapshotBlock)) throw new Error(`deployment snapshotBlock must be a block number`);
  const snapshotDir = `packages/snapshot/out/${dep.snapshotBlock}`;
  const meta = read(`${snapshotDir}/meta.json`) as Meta;
  const pairs: [string, string, string][] = [
    ['root', meta.root, dep.root],
    ['block', meta.block, dep.snapshotBlock],
    ['treeTotal', meta.treeTotal, dep.treeTotal],
  ];
  for (const [field, a, b] of pairs) if (a !== b) throw new Error(`deployment/snapshot mismatch: ${field}`);
  if (id === '1') {
    if (!env.VITE_REOWN_PROJECT_ID) throw new Error('VITE_REOWN_PROJECT_ID is required for a chain-1 build');
    const rpc = env.VITE_RPC_URL ?? '';
    // WR-06: https only. Over http every read (root check, eligibility, receipts) could be forged, and an https site
    // would block it as mixed content anyway.
    if (!URL.canParse(rpc) || new URL(rpc).protocol !== 'https:') throw new Error('VITE_RPC_URL must be an https URL for a chain-1 build');
  }
  return {
    build: {
      chainId: id === '1' ? 1 : 31337,
      projectId: env.VITE_REOWN_PROJECT_ID ?? '',
      rpcUrl: env.VITE_RPC_URL || 'http://127.0.0.1:8545',
      wbx: dep.wbx,
      migrator: dep.migrator,
      oldToken: dep.oldToken,
      root: dep.root,
      snapshotBlock: dep.snapshotBlock,
      deployBlock: dep.deployBlock,
    },
    snapshotDir,
  };
}

// Chain 1 adds the Safe Transaction Service and the Reown/WalletConnect hosts; the fork allows only its RPC. WR-05:
// @walletconnect/core fetches `${verify}/v3/public-key`, so the verify hosts are in connect-src too (not only frame-src);
// build.test.ts checks every host the installed core names against this list.
export function csp(build: Build): string {
  const main = build.chainId === 1;
  const connect = main
    ? ' https://api.safe.global https://rpc.walletconnect.org wss://relay.walletconnect.org https://relay.walletconnect.org https://pulse.walletconnect.org https://api.web3modal.org https://keys.walletconnect.org https://verify.walletconnect.org https://verify.walletconnect.com'
    : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    main ? "img-src 'self' data: blob: https:" : "img-src 'self' data: blob:",
    main ? "font-src 'self' https://fonts.reown.com" : "font-src 'self'",
    `connect-src 'self' ${new URL(build.rpcUrl).origin}${connect}`,
    main ? 'frame-src https://verify.walletconnect.org https://verify.walletconnect.com https://secure.walletconnect.org' : "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}
