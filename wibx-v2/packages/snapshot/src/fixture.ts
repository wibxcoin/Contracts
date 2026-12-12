import { fileURLToPath } from 'node:url';
import { type Address, erc20Abi, keccak256, toBytes } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { applyExclusions } from './exclusions.ts';
import { toJson } from './json.ts';
import { LEGACY_TOKEN, MULTICALL_BATCH_BYTES, type Rpc, resolveBlock } from './rpc.ts';
import { buildTree } from './tree.ts';

export const DEFAULT_FIXTURE_PATH: string = fileURLToPath(
  new URL('../../contracts/test/fixtures/tree.json', import.meta.url),
);

// Same derivation as forge-std makeAddr(label), so Phase 4 tests can name holders.
export function labelAddress(label: string): Address {
  return privateKeyToAddress(keccak256(toBytes(label)));
}

export const FIXTURE_INPUT: ReadonlyArray<readonly [Address, bigint]> = [
  [labelAddress('alice'), 1000n * 10n ** 18n],
  [labelAddress('bob'), 1n], // 1 wei edge
  [labelAddress('carol'), 250000n * 10n ** 18n],
  // Mercado Bitcoin: Cold 1, a real holder Phase 4 can prank on a fork.
  ['0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00', 5125489957554348246791014000n],
  // Both excluded.json incident addresses: dropped by applyExclusions, never a leaf. Being in the
  // input is what makes Fixture.t.sol's absence check prove the filter ran.
  ['0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744', 411849223197556649048007783n],
  ['0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478', 1n],
];

export function makeFixture(input: ReadonlyArray<readonly [string, bigint]> = FIXTURE_INPUT): string {
  // Drop excluded holders first: buildTree refuses them rather than filtering.
  const { tree, values, treeTotal } = buildTree(applyExclusions(input).kept);
  // Proof by value, never by input index: the tree reorders leaves by hash.
  const leaves = values.map(([account, cap]) => ({ account, cap, proof: tree.getProof([account, cap]) }));
  return toJson({ leaves, root: tree.root, treeTotal: treeTotal.toString() });
}

export const DEFAULT_FORK_FIXTURE_PATH: string = fileURLToPath(
  new URL('../../contracts/test/fixtures/fork-tree.json', import.meta.url),
);

// Real holders at the fork block (balances read live at --block). Both excluded addresses stay in the
// input, so the fork test's absence check proves the committed fixture has no excluded leaf even though
// they were fed to the generator.
export const FORK_HOLDERS: readonly Address[] = [
  '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00', // MB Cold 1: full claim, revoke rollback
  '0x3F4c7209906fE4e47cD521058dB0a0595FA43fAe', // large EOA
  '0x61ed4B62E03798305818607C7160B2AbFF15cFeD', // large EOA
  '0xC1AB0c708aA638aD492D99383217C033f0eeaB95', // BCH-active EOA: no-allowance revert, sold after N
  '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5', // contract holder that stays in the tree: pranked approve
  '0x79aD858cDff50ca6728D2531894001F221e805c7', // EIP-7702 delegated EOA
  '0x2Ce194dC94e07D93E2658fd12BdE6f99D552F744', // excluded: dropped by applyExclusions, never a leaf
  '0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478', // excluded hacker, zero balance at N: dropped first
];

// One multicall of legacy balanceOf at a finalized N, then the production encoder. A zero balance
// is buildTree's own `non-positive amount` error; allowFailure false aborts on any failed call.
export async function forkFixture(rpc: Rpc, n: bigint): Promise<string> {
  const block = await resolveBlock(rpc, n);
  const balances: readonly unknown[] = await rpc.multicall({
    contracts: FORK_HOLDERS.map((a) => ({ address: LEGACY_TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [a] }) as const),
    allowFailure: false,
    blockNumber: block.number,
    batchSize: MULTICALL_BATCH_BYTES,
  });
  // RPC trust boundary: a short or mistyped result would shift balances onto the wrong holders.
  const ok = (b: readonly unknown[]): b is readonly bigint[] => b.length === FORK_HOLDERS.length && b.every((x) => typeof x === 'bigint');
  if (!ok(balances)) throw new Error(`multicall returned malformed balances for ${FORK_HOLDERS.length} holders`);
  return makeFixture(FORK_HOLDERS.map((a, i) => [a, balances[i] as bigint]));
}
