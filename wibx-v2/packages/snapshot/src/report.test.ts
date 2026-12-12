import type { Address, Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { labelAddress } from './fixture.ts';
import { toJson } from './json.ts';
import { buildReport, renderReportMd, type ReportInput } from './report.ts';
import { LEGACY_TOKEN, MULTICALL3_BLOCK } from './rpc.ts';

// Worked numbers (planner-computed, they reconcile).
const A = labelAddress('alice');
const B = labelAddress('bob');
const D = labelAddress('dave');
const R: Address = '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744';
const HACKER: Address = '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478';
const DEAD: Address = '0x000000000000000000000000000000000000dEaD';
const H: Hex = `0x${'ab'.repeat(32)}`;
const ROOT: Hex = '0xc8bcb6ae99efbdb9318ff303d104e4750c97dfe2edc694ed0ca806052c86cbc0';
const BURNED = '11999999999999999999999999900';
const TREASURY = '11999999999999999999999999905';
const PROOF = `12000000000000000000000000000 = 95 (treeTotal) + ${TREASURY} (treasury)`;
const SPLIT = '12000000000000000000000000000 (MIGRATION_SUPPLY) + 1200000000000000000000000000 (RESERVE_SUPPLY) = 13200000000000000000000000000 (MAX_SUPPLY)';
const RECON = `${TREASURY} (treasury) = ${BURNED} (burned) + 5 (excluded) + 0 (unredeemable)`;

const INPUT: ReportInput = {
  block: { number: MULTICALL3_BLOCK, hash: H },
  root: ROOT,
  totalSupply: 100n,
  leaves: [
    [A, 50n, 'eoa'],
    [B, 35n, 'contract'],
    [D, 10n, 'eoa-7702'],
  ],
  excluded: [
    { address: R, balance: 5n, reason: 'stolen funds recipient' },
    { address: HACKER, balance: 0n, reason: 'incident wallet' },
  ],
  unredeemable: [
    { address: DEAD, balance: 0n, reason: 'burn address' },
    { address: LEGACY_TOKEN, balance: 0n, reason: 'legacy self-balance' },
  ],
};

const outcome = (f: () => unknown) => {
  try {
    f();
    return 'resolved';
  } catch (e) {
    return `rejected: ${(e as Error).message}`;
  }
};
// TAP-safe: every required fragment that is missing, on one line ('' when all are present).
const missing = (md: string, parts: string[]) => parts.filter((p) => md.includes(p) !== true).join(' ~ ').replaceAll('\n', '\\n');

describe('buildReport', () => {
  it('buildReport proves 12B = treeTotal + treasury with exactly the report keys and the worked numbers', () => {
    const r = buildReport(INPUT);
    const json = outcome(() => toJson(r));
    const keys = Object.keys(r).sort().join();
    const scalars = [r.block, r.blockHash, r.burned, r.leafCount, r.legacyTotalSupply, r.maxSupply, r.migrationSupply, r.reserveSupply, r.root, r.treasury, r.treeTotal, r.excludedTotal, r.unredeemableTotal].join(' ');
    expect(`${json} | ${keys} | ${scalars}`).toBe(
      `resolved | block,blockHash,burned,classes,contracts,excluded,excludedTotal,leafCount,legacyTotalSupply,maxSupply,migrationSupply,reserveSupply,root,treasury,treeTotal,unredeemable,unredeemableTotal | ${MULTICALL3_BLOCK} ${H} ${BURNED} 3 100 13200000000000000000000000000 12000000000000000000000000000 1200000000000000000000000000 ${ROOT} ${TREASURY} 95 5 0`,
    );
  });

  it('classes sum to treeTotal and count to leafCount, and contracts lists only contract leaves in leaf order', () => {
    const r = buildReport({
      ...INPUT,
      leaves: [...INPUT.leaves, [R, 1n, 'contract'] as const],
      excluded: [{ address: HACKER, balance: 0n, reason: 'incident wallet' }],
      totalSupply: 96n,
    });
    expect(JSON.stringify({ classes: r.classes, contracts: r.contracts, leafCount: r.leafCount, treeTotal: r.treeTotal })).toBe(
      JSON.stringify({
        classes: { contract: { count: 2, sum: '36' }, eoa: { count: 1, sum: '50' }, 'eoa-7702': { count: 1, sum: '10' } },
        contracts: [
          { account: B, cap: '35' },
          { account: R, cap: '1' },
        ],
        leafCount: 4,
        treeTotal: '96',
      }),
    );
  });

  it('excluded and unredeemable keep input order and zero balances with their reasons and totals', () => {
    const r = buildReport(INPUT);
    expect(JSON.stringify([r.excluded, r.excludedTotal, r.unredeemable, r.unredeemableTotal])).toBe(
      JSON.stringify([
        [
          { address: R, balance: '5', reason: 'stolen funds recipient' },
          { address: HACKER, balance: '0', reason: 'incident wallet' },
        ],
        '5',
        [
          { address: DEAD, balance: '0', reason: 'burn address' },
          { address: LEGACY_TOKEN, balance: '0', reason: 'legacy self-balance' },
        ],
        '0',
      ]),
    );
  });

  it('buildReport throws when the treasury does not reconcile with burned + excluded + unredeemable', () => {
    expect(outcome(() => buildReport({ ...INPUT, totalSupply: 101n }))).toBe(
      `rejected: treasury ${TREASURY} does not reconcile: 11999999999999999999999999899 (burned) + 5 (excluded) + 0 (unredeemable) = 11999999999999999999999999904`,
    );
  });
});

describe('renderReportMd', () => {
  it('renders the block, root, kind rows, contract leaves, lists, burned, the proof line and the reconciliation line', () => {
    const md = renderReportMd(buildReport(INPUT));
    expect(
      missing(md, [
        `${MULTICALL3_BLOCK}`,
        H,
        ROOT,
        '| EOA | 1 | 50 |',
        '| EOA (EIP-7702 delegated) | 1 | 10 |',
        '| EOA total | 2 | 60 |',
        '| Contract | 1 | 35 |',
        `| 1 | \`${B}\` | 35 |`,
        'totalSupply(N): 100',
        `| \`${R}\` | 5 | stolen funds recipient |`,
        `| \`${HACKER}\` | 0 | incident wallet |`,
        `| \`${DEAD}\` | 0 | burn address |`,
        `| \`${LEGACY_TOKEN}\` | 0 | legacy self-balance |`,
        `Burned (MIGRATION_SUPPLY - totalSupply(N)): ${BURNED}`,
        PROOF,
        SPLIT,
        RECON,
      ]),
    ).toBe('');
  });

  it('prints None. under the contract leaves heading when no leaf is a contract', () => {
    const md = renderReportMd(buildReport({ ...INPUT, leaves: [[A, 50n, 'eoa'], [B, 35n, 'eoa'], [D, 10n, 'eoa-7702']] }));
    expect(missing(md, ['## Contract leaves\n\nNone.\n', '| Contract | 0 | 0 |'])).toBe('');
  });
});
