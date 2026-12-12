import { type Hex, keccak256, toBytes } from 'viem';
import { readBalances } from './balances.ts';
import { classify, type Kind } from './classify.ts';
import { applyExclusions, EXCLUDED, UNREDEEMABLE } from './exclusions.ts';
import { discoverHolders } from './holders.ts';
import { shards } from './shards.ts';
import { toJson } from './json.ts';
import { buildReport, renderReportMd } from './report.ts';
import { type Rpc, resolveBlock } from './rpc.ts';
import { buildTree, MIGRATION_SUPPLY } from './tree.ts';
import { assertVerdicts, type Verdict, VERDICTS } from './verdicts.ts';

// The production pipeline at a finalized N. Pure: returns every out/<N>/ file (relative path → bytes)
// and touches no filesystem, so the caller writes only after the whole run succeeded. No clock, no
// git SHA: two runs on the same chain are byte-identical.
export async function snapshot(
  rpc: Rpc,
  n: bigint,
  { report = false, verdicts = VERDICTS }: { report?: boolean; verdicts?: readonly Verdict[] } = {},
): Promise<{ files: Record<string, string>; summary: string }> {
  const block = await resolveBlock(rpc, n);
  // Every listed address is always read, even with no Transfer (its balance is reported at N).
  const candidates = await discoverHolders(
    rpc,
    n,
    [...EXCLUDED, ...UNREDEEMABLE].map((e) => e.address),
  );
  // Σ assert runs over every candidate, before any exclusion.
  const { balances, totalSupply } = await readBalances(rpc, block, candidates);
  // Core Value: holders + treasury never exceed MIGRATION_SUPPLY (12B). Both guards run before any file is built.
  if (totalSupply > MIGRATION_SUPPLY) throw new Error(`legacy totalSupply ${totalSupply} at block ${n} exceeds MIGRATION_SUPPLY ${MIGRATION_SUPPLY}`);
  const held = balances.filter(([, b]) => b > 0n);
  const { kept } = applyExclusions(held, EXCLUDED);
  const { tree, values, treeTotal } = buildTree(applyExclusions(kept, UNREDEEMABLE).kept);
  // Excluded and unredeemable balances are not in treeTotal, so the treasury absorbs them.
  const treasury = MIGRATION_SUPPLY - treeTotal;
  if (treasury < 0n) throw new Error(`treeTotal ${treeTotal} exceeds MIGRATION_SUPPLY ${MIGRATION_SUPPLY} (treasury would be ${treasury})`);
  const files: Record<string, string> = {
    'tree.json': toJson(tree.dump()),
    'meta.json': toJson({
      block: String(n),
      blockHash: block.hash,
      excluded: EXCLUDED.map((e) => e.address),
      generatedBy: `packages/snapshot snapshot --block ${n}`,
      leafCount: tree.length,
      legacyTotalSupply: String(totalSupply),
      root: tree.root,
      treasury: String(treasury),
      treeTotal: String(treeTotal),
      unredeemable: UNREDEEMABLE.map((e) => e.address),
    }),
  };
  for (const [k, shard] of Object.entries(shards(tree))) files[`proofs/${k}.json`] = shard;
  let kinds = '';
  if (report) {
    // Report-only (never changes the root), so verify skips it.
    const accounts = values.map(([a]) => a);
    const k = await classify(rpc, block, accounts);
    // Only here are leaves classified: a contract without a reviewed verdict stops the run before anything is written.
    assertVerdicts(accounts.map((a, i) => [a, k[i] as Kind] as const), verdicts);
    // Every listed address is a candidate, so its balance is always present.
    const of = new Map(balances.map(([a, b]) => [a.toLowerCase(), b]));
    const listed = (xs: typeof EXCLUDED) => xs.map((e) => ({ address: e.address, balance: of.get(e.address.toLowerCase()) as bigint, reason: e.reason }));
    const r = buildReport({
      block,
      root: tree.root as Hex,
      totalSupply,
      leaves: values.map(([a, cap], i) => [a, BigInt(cap), k[i] as Kind] as const),
      excluded: listed(EXCLUDED),
      unredeemable: listed(UNREDEEMABLE),
    });
    files['report.json'] = toJson(r);
    files['report.md'] = renderReportMd(r);
    kinds = ` eoa=${r.classes.eoa.count} eoa-7702=${r.classes['eoa-7702'].count} contract=${r.classes.contract.count}`;
  }
  // Read N again: balances and code are pinned to block.hash, but getLogs over a range cannot be, so a
  // different hash means discovery may have seen another chain (also re-checks N ≤ finalized).
  const end = await resolveBlock(rpc, n);
  if (end.hash !== block.hash) throw new Error(`block ${n} hash changed between reads: ${block.hash} then ${end.hash}`);
  return { files, summary: `block=${n} leaves=${tree.length} treeTotal=${treeTotal} treasury=${treasury} root=${tree.root} manifest=${keccak256(toBytes(files['meta.json'] as string))}${kinds}` };
}
