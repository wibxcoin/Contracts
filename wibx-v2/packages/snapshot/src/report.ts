import type { Address, Hex } from 'viem';
import type { Kind } from './classify.ts';
import type { BlockRef } from './rpc.ts';
import { MIGRATION_SUPPLY, RESERVE_SUPPLY } from './tree.ts';

type Held = { address: Address; balance: bigint; reason: string };
export type ReportInput = {
  block: BlockRef;
  root: Hex;
  totalSupply: bigint;
  leaves: ReadonlyArray<readonly [Address, bigint, Kind]>;
  excluded: ReadonlyArray<Held>;
  unredeemable: ReadonlyArray<Held>;
};
type Row = { address: Address; balance: string; reason: string };
export type Report = {
  block: string;
  blockHash: Hex;
  burned: string;
  classes: Record<Kind, { count: number; sum: string }>;
  contracts: { account: Address; cap: string }[];
  excluded: Row[];
  excludedTotal: string;
  leafCount: number;
  legacyTotalSupply: string;
  maxSupply: string;
  migrationSupply: string;
  reserveSupply: string;
  root: Hex;
  treasury: string;
  treeTotal: string;
  unredeemable: Row[];
  unredeemableTotal: string;
};

const sum = (xs: ReadonlyArray<{ balance: bigint }>) => xs.reduce((t, x) => t + x.balance, 0n);
const rows = (xs: ReadonlyArray<Held>): Row[] => xs.map((x) => ({ address: x.address, balance: String(x.balance), reason: x.reason }));

// Pure: every term is recomputed from the leaves and balances. Throws instead of producing a report
// whose treasury does not reconcile (implied by the Σ assert upstream; this is the direct guard).
export function buildReport(input: ReportInput): Report {
  const counts: Record<Kind, { count: number; sum: bigint }> = {
    contract: { count: 0, sum: 0n },
    eoa: { count: 0, sum: 0n },
    'eoa-7702': { count: 0, sum: 0n },
  };
  let treeTotal = 0n;
  for (const [, cap, kind] of input.leaves) {
    counts[kind].count++;
    counts[kind].sum += cap;
    treeTotal += cap;
  }
  const burned = MIGRATION_SUPPLY - input.totalSupply;
  const treasury = MIGRATION_SUPPLY - treeTotal;
  const excludedTotal = sum(input.excluded);
  const unredeemableTotal = sum(input.unredeemable);
  const rhs = burned + excludedTotal + unredeemableTotal;
  if (treasury !== rhs)
    throw new Error(
      `treasury ${treasury} does not reconcile: ${burned} (burned) + ${excludedTotal} (excluded) + ${unredeemableTotal} (unredeemable) = ${rhs}`,
    );
  const cls = (k: Kind) => ({ count: counts[k].count, sum: String(counts[k].sum) });
  return {
    block: String(input.block.number),
    blockHash: input.block.hash,
    burned: String(burned),
    classes: { contract: cls('contract'), eoa: cls('eoa'), 'eoa-7702': cls('eoa-7702') },
    contracts: input.leaves.filter(([, , k]) => k === 'contract').map(([account, cap]) => ({ account, cap: String(cap) })),
    excluded: rows(input.excluded),
    excludedTotal: String(excludedTotal),
    leafCount: input.leaves.length,
    legacyTotalSupply: String(input.totalSupply),
    maxSupply: String(MIGRATION_SUPPLY + RESERVE_SUPPLY),
    migrationSupply: String(MIGRATION_SUPPLY),
    reserveSupply: String(RESERVE_SUPPLY),
    root: input.root,
    treasury: String(treasury),
    treeTotal: String(treeTotal),
    unredeemable: rows(input.unredeemable),
    unredeemableTotal: String(unredeemableTotal),
  };
}

export function renderReportMd(r: Report): string {
  const c = r.classes;
  const eoaCount = c.eoa.count + c['eoa-7702'].count;
  const eoaSum = BigInt(c.eoa.sum) + BigInt(c['eoa-7702'].sum);
  const list = (xs: Row[]) => [
    '| address | balance at N (wei) | reason |',
    '|---------|--------------------|--------|',
    ...xs.map((x) => `| \`${x.address}\` | ${x.balance} | ${x.reason} |`),
  ];
  return [
    `# WBX snapshot report at block ${r.block}`,
    '',
    `- Block N: ${r.block} (hash \`${r.blockHash}\`)`,
    `- Merkle root: \`${r.root}\``,
    `- Leaves: ${r.leafCount}`,
    `- Legacy totalSupply(N): ${r.legacyTotalSupply} wei`,
    '- Each leaf is classified from its account code at N. An EIP-7702 delegated EOA (code 0xef0100 + 20-byte address) counts as an EOA. Contracts stay in the tree.',
    '',
    '## Leaves by kind',
    '',
    '| kind | count | sum (wei) |',
    '|------|-------|-----------|',
    `| EOA | ${c.eoa.count} | ${c.eoa.sum} |`,
    `| EOA (EIP-7702 delegated) | ${c['eoa-7702'].count} | ${c['eoa-7702'].sum} |`,
    `| EOA total | ${eoaCount} | ${eoaSum} |`,
    `| Contract | ${c.contract.count} | ${c.contract.sum} |`,
    `| All leaves | ${r.leafCount} | ${r.treeTotal} |`,
    '',
    '## Contract leaves',
    '',
    ...(r.contracts.length === 0
      ? ['None.']
      : ['| # | account | cap (wei) |', '|---|---------|-----------|', ...r.contracts.map((x, i) => `| ${i + 1} | \`${x.account}\` | ${x.cap} |`)]),
    '',
    '## Excluded addresses (balance goes to the treasury)',
    '',
    ...list(r.excluded),
    '',
    `Excluded total: ${r.excludedTotal} wei`,
    '',
    '## Unredeemable addresses (balance goes to the treasury)',
    '',
    ...list(r.unredeemable),
    '',
    `Unredeemable total: ${r.unredeemableTotal} wei`,
    '',
    '## Supply proof',
    '',
    `- MIGRATION_SUPPLY: ${r.migrationSupply}`,
    `- totalSupply(N): ${r.legacyTotalSupply}`,
    `- Burned (MIGRATION_SUPPLY - totalSupply(N)): ${r.burned}`,
    `- treeTotal (sum of leaf caps): ${r.treeTotal}`,
    `- Treasury (MIGRATION_SUPPLY - treeTotal): ${r.treasury}`,
    `- RESERVE_SUPPLY (minted to the ReserveVault at deploy, outside the tree): ${r.reserveSupply}`,
    `- MAX_SUPPLY (cap): ${r.maxSupply}`,
    '',
    '```',
    `${r.migrationSupply} = ${r.treeTotal} (treeTotal) + ${r.treasury} (treasury)`,
    `${r.migrationSupply} (MIGRATION_SUPPLY) + ${r.reserveSupply} (RESERVE_SUPPLY) = ${r.maxSupply} (MAX_SUPPLY)`,
    `${r.treasury} (treasury) = ${r.burned} (burned) + ${r.excludedTotal} (excluded) + ${r.unredeemableTotal} (unredeemable)`,
    '```',
    '',
  ].join('\n');
}
