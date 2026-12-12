// Eligibility engine (C-09; WEB-02, WEB-03, WEB-10). The static shard proofs/<xx>.json is untrusted: parseLeaf checks
// its shape, and verifyLeaf proves it against the Migrator's on-chain MERKLE_ROOT(), which must also equal BUILD.root;
// IN-07: the Migrator's OLD() and WBX() must also equal BUILD.oldToken and BUILD.wbx, else sending is blocked the same way.
// LEAF ENCODING must equal packages/snapshot/src/tree.ts LEAF_ENCODING (double-hashed StandardMerkleTree).
// Amounts are bigint wei throughout. useRootCheck() is the official section's root line (07-01). WR-01: `fetching` is
// true while the chain reads re-fetch (a cached result may be stale), and `poll` re-reads them every 12 s (Screen 3).
import { StandardMerkleTree } from '@openzeppelin/merkle-tree';
import { useQuery } from '@tanstack/react-query';
import { erc20Abi, getAddress, zeroAddress, type Address, type Hex } from 'viem';
import { useBlock, useReadContract, useReadContracts } from 'wagmi';
import { migratorAbi, wbxAbi } from './abi.ts';
import { BUILD } from './build.ts';
import type { Lang } from './i18n.ts';

export type Leaf = { cap: bigint; proof: Hex[] };
export type Kind = 'blocked' | 'notEligible' | 'rootMismatch' | 'alreadyClaimed' | 'noOldBalance' | 'ok';
export type Reads = { root: Hex; old: Address; token: Address; claimed: bigint; oldBalance: bigint; allowance: bigint; blocked: boolean; newBalance: bigint };
export type Eligibility = {
  kind: Kind;
  remaining: bigint;
  claimable: bigint;
  shortfall: boolean;
  cap?: bigint;
  claimed?: bigint;
  oldBalance?: bigint;
  allowance?: bigint;
  newBalance?: bigint;
};

export function shardUrl(account: Address, base: string = import.meta.env.BASE_URL): string {
  return `${base}proofs/${getAddress(account).slice(2, 4).toLowerCase()}.json`;
}

export function parseLeaf(raw: unknown): Leaf | null {
  const r = raw as { cap?: unknown; proof?: unknown } | null;
  if (typeof r?.cap !== 'string' || !/^(0|[1-9][0-9]*)$/.test(r.cap)) return null;
  const proof = r.proof;
  if (!Array.isArray(proof) || proof.length > 256 || !proof.every((p) => typeof p === 'string' && /^0x[0-9a-fA-F]{64}$/.test(p))) return null;
  return { cap: BigInt(r.cap), proof: proof as Hex[] };
}

export function verifyLeaf(root: Hex, account: Address, leaf: Leaf): boolean {
  try {
    return StandardMerkleTree.verify(root, ['address', 'uint256'], [account, leaf.cap.toString()], leaf.proof);
  } catch {
    return false;
  }
}

export function claimable(cap: bigint, claimed: bigint, oldBalance: bigint): bigint {
  const remaining = cap > claimed ? cap - claimed : 0n;
  return remaining < oldBalance ? remaining : oldBalance;
}

// First match wins: notEligible (no leaf), blocked, rootMismatch, alreadyClaimed, noOldBalance, ok.
export function eligibilityOf(p: { account: Address; leaf: null; reads?: undefined } | { account: Address; leaf: Leaf; reads: Reads }): Eligibility {
  if (!p.leaf) return { kind: 'notEligible', remaining: 0n, claimable: 0n, shortfall: false };
  const { account, leaf, reads: r } = p;
  const remaining = leaf.cap > r.claimed ? leaf.cap - r.claimed : 0n;
  const kind: Kind = r.blocked
    ? 'blocked'
    : r.root !== BUILD.root || r.old !== BUILD.oldToken || r.token !== BUILD.wbx || !verifyLeaf(r.root, account, leaf)
      ? 'rootMismatch'
      : remaining === 0n
        ? 'alreadyClaimed'
        : r.oldBalance === 0n
          ? 'noOldBalance'
          : 'ok';
  const ok = kind === 'ok';
  return {
    kind,
    remaining,
    claimable: ok ? claimable(leaf.cap, r.claimed, r.oldBalance) : 0n,
    shortfall: ok && r.oldBalance < remaining,
    cap: leaf.cap,
    claimed: r.claimed,
    oldBalance: r.oldBalance,
    allowance: r.allowance,
    newBalance: r.newBalance,
  };
}

export type EligibilityState =
  | { state: 'idle' }
  | { state: 'loading'; step: 'shard' | 'reads' }
  | { state: 'error'; key: 'shardFailed' | 'rpcFailed'; retry(): void }
  | { state: 'done'; result: Eligibility; leaf: Leaf | null; refetch(): void; fetching?: boolean };

export function useEligibility(account: Address | null, poll = false): EligibilityState {
  // All 256 shards exist, so a non-2xx or a body that is not a JSON object is a load failure, not ineligibility.
  const shard = useQuery({
    queryKey: ['shard', account],
    queryFn: async () => {
      const r = await fetch(shardUrl(account as Address));
      if (!r.ok) throw new Error(`shard HTTP ${r.status}`);
      const data: unknown = await r.json();
      if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('shard is not a JSON object');
      return data as Record<string, unknown>;
    },
    staleTime: Infinity,
    enabled: !!account,
  });
  const present = !!account && !!shard.data && Object.hasOwn(shard.data, account);
  const leaf = present ? parseLeaf(shard.data![account!]) : null;
  const a = account ?? zeroAddress;
  const reads = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: BUILD.migrator, abi: migratorAbi, functionName: 'MERKLE_ROOT' },
      { address: BUILD.migrator, abi: migratorAbi, functionName: 'OLD' },
      { address: BUILD.migrator, abi: migratorAbi, functionName: 'WBX' },
      { address: BUILD.migrator, abi: migratorAbi, functionName: 'claimed', args: [a] },
      { address: BUILD.oldToken, abi: erc20Abi, functionName: 'balanceOf', args: [a] },
      { address: BUILD.oldToken, abi: erc20Abi, functionName: 'allowance', args: [a, BUILD.migrator] },
      { address: BUILD.wbx, abi: wbxAbi, functionName: 'isBlocked', args: [a] },
      { address: BUILD.wbx, abi: wbxAbi, functionName: 'balanceOf', args: [a] },
    ],
    query: { enabled: !!leaf, refetchInterval: poll ? 12_000 : false },
  });
  const refetch = () => void reads.refetch();
  if (!account) return { state: 'idle' };
  if (shard.isPending) return { state: 'loading', step: 'shard' };
  if (shard.isError) return { state: 'error', key: 'shardFailed', retry: () => void shard.refetch() };
  if (!present) return { state: 'done', result: eligibilityOf({ account, leaf: null }), leaf: null, refetch };
  // A malformed leaf cannot be proven against any root.
  if (!leaf) return { state: 'done', result: { kind: 'rootMismatch', remaining: 0n, claimable: 0n, shortfall: false }, leaf: null, refetch };
  if (reads.isPending) return { state: 'loading', step: 'reads' };
  if (reads.isError) return { state: 'error', key: 'rpcFailed', retry: refetch };
  const [root, old, token, claimed, oldBalance, allowance, blocked, newBalance] = reads.data;
  const result = eligibilityOf({ account, leaf, reads: { root, old, token, claimed, oldBalance, allowance, blocked, newBalance } });
  return { state: 'done', result, leaf, refetch, fetching: reads.isFetching };
}

// Block timestamps are seconds (Number() is fine there). Undefined while loading or on failure.
export function useSnapshotDate(lang: Lang): string | undefined {
  const b = useBlock({ blockNumber: BigInt(BUILD.snapshotBlock) });
  return b.data ? new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(Number(b.data.timestamp) * 1000)) : undefined;
}

export function useRootCheck(): { status: 'pending' | 'error' | 'ok' | 'bad'; onchain?: Hex } {
  const r = useReadContract({ address: BUILD.migrator, abi: migratorAbi, functionName: 'MERKLE_ROOT' });
  if (r.status !== 'success') return { status: r.status };
  return { status: r.data === BUILD.root ? 'ok' : 'bad', onchain: r.data };
}
