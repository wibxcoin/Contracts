import { type AbiEvent, type Address, getAddress, type Hex, parseAbi, parseAbiItem } from 'viem';
import { type BlockRef, DEPLOY_BLOCK, getLegacyLogs, LEGACY_TOKEN, type LegacyLog, MULTICALL_BATCH_BYTES, type Rpc } from './rpc.ts';

// Constructor argument of the legacy token: no setter, private (slot 11). Etherscan "WiBX: Blockchain Handler".
export const BCH_HANDLER: Address = '0x4261cDfEA93118677c04f880380d9b86b79C9b6a';

const PAUSER_ADDED = parseAbiItem('event PauserAdded(address indexed account)');
const PAUSER_REMOVED = parseAbiItem('event PauserRemoved(address indexed account)');
const BCH_APPROVAL = parseAbiItem('event BchApproval(address indexed to, bool state)');
const VIEWS = parseAbi([
  'function isPauser(address account) view returns (bool)',
  'function paused() view returns (bool)',
  'function owner() view returns (address)',
  'function isBchHandled(address account) view returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
]);

export type PauserEvent = { account: Address; block: string; event: 'PauserAdded' | 'PauserRemoved'; logIndex: number; tx: Hex };
export type LegacyState = {
  block: { hash: Hex; number: string };
  token: Address;
  paused: boolean;
  owner: Address;
  pausers: { active: Address[]; allRemoved: boolean; events: PauserEvent[] };
  bch: {
    active: { account: Address; balance: string }[];
    activeCount: number;
    approvalEvents: number;
    handler: Address;
    totalBalance: string;
    withBalanceCount: number;
  };
};

const byOrder = (x: LegacyLog, y: LegacyLog) => Number(x.blockNumber - y.blockNumber) || x.logIndex - y.logIndex;
const key = (a: unknown) => String(a).toLowerCase();
const activeKeys = (m: Map<string, boolean>) => [...m.keys()].filter((k) => m.get(k)).sort();

// The legacy token cannot enumerate pausers or BCH accounts, so completeness is not provable on-chain.
// What is checked: each event set is fetched as one range and again split at one third, and both
// must agree, which catches a provider that silently caps a response. Not at the midpoint: when the
// whole-range call errors, getLogsChunked splits it there, and the two fetches would be the same requests.
async function fetchTwice(rpc: Rpc, event: AbiEvent, n: bigint): Promise<LegacyLog[]> {
  const cut = DEPLOY_BLOCK + (n - DEPLOY_BLOCK) / 3n;
  const whole = await getLegacyLogs(rpc, event, undefined, DEPLOY_BLOCK, n);
  const split = [...(await getLegacyLogs(rpc, event, undefined, DEPLOY_BLOCK, cut)), ...(await getLegacyLogs(rpc, event, undefined, cut + 1n, n))];
  const ids = (ls: LegacyLog[]) => ls.map((l) => `${l.blockNumber}:${l.logIndex}`).join();
  if (ids(whole) !== ids(split))
    throw new Error(
      `${event.name}: the whole range returned ${whole.length} logs but the range split at one third returned ${split.length} logs (provider truncated a response)`,
    );
  return whole;
}

// Replays PauserAdded/PauserRemoved and BchApproval (last event per account wins: Roles.add requires
// !has, remove requires has) and cross-checks every replayed account against isPauser/isBchHandled
// at N. Any disagreement aborts: evidence that contradicts the chain is never written.
export async function legacyState(rpc: Rpc, block: BlockRef): Promise<LegacyState> {
  const n = block.number;
  const [added, removed, approvals] = await Promise.all([PAUSER_ADDED, PAUSER_REMOVED, BCH_APPROVAL].map((e) => fetchTwice(rpc, e, n)));
  const tagged = [
    ...added.map((l) => ({ l, event: 'PauserAdded' as const })),
    ...removed.map((l) => ({ l, event: 'PauserRemoved' as const })),
  ].sort((x, y) => byOrder(x.l, y.l));
  const events: PauserEvent[] = tagged.map(({ l, event }) => ({
    account: getAddress(key(l.args.account)),
    block: l.blockNumber.toString(),
    event,
    logIndex: l.logIndex,
    tx: l.transactionHash,
  }));
  const pauser = new Map<string, boolean>();
  for (const e of events) pauser.set(key(e.account), e.event === 'PauserAdded');
  const bch = new Map<string, boolean>();
  for (const l of approvals) bch.set(key(l.args.to), l.args.state as boolean);

  const read = async (calls: { functionName: string; args?: string[] }[]) =>
    (await rpc.multicall({
      contracts: calls.map((c) => ({ address: LEGACY_TOKEN, abi: VIEWS, ...c })),
      allowFailure: false,
      blockNumber: n,
      batchSize: MULTICALL_BATCH_BYTES,
    } as unknown as Parameters<Rpc['multicall']>[0])) as unknown[];

  const pKeys = [...pauser.keys()];
  const bKeys = [...bch.keys()];
  const r = await read([
    ...pKeys.map((a) => ({ functionName: 'isPauser', args: [a] })),
    ...bKeys.map((a) => ({ functionName: 'isBchHandled', args: [a] })),
    { functionName: 'paused' },
    { functionName: 'owner' },
  ]);
  const problems: string[] = [];
  const check = (view: string, keys: string[], replay: Map<string, boolean>, offset: number) =>
    keys.forEach((k, i) => {
      if (r[offset + i] !== replay.get(k))
        problems.push(`${view}(${getAddress(k)}) at ${n} is ${r[offset + i]} but the event replay says ${replay.get(k)}`);
    });
  check('isPauser', pKeys, pauser, 0);
  check('isBchHandled', bKeys, bch, pKeys.length);
  if (problems.length > 0) throw new Error(`legacy state at block ${n} disagrees with the event replay:\n${problems.join('\n')}`);

  const activeBch = activeKeys(bch);
  const balances = (await read(activeBch.map((a) => ({ functionName: 'balanceOf', args: [a] })))) as bigint[];
  const activePausers = activeKeys(pauser).map((k) => getAddress(k));
  return {
    block: { hash: block.hash, number: n.toString() },
    token: LEGACY_TOKEN,
    paused: r[r.length - 2] as boolean,
    owner: r[r.length - 1] as Address,
    pausers: { active: activePausers, allRemoved: activePausers.length === 0, events },
    bch: {
      active: activeBch.map((k, i) => ({ account: getAddress(k), balance: String(balances[i]) })),
      activeCount: activeBch.length,
      approvalEvents: approvals.length,
      handler: BCH_HANDLER,
      totalBalance: balances.reduce((s, b) => s + b, 0n).toString(),
      withBalanceCount: balances.filter((b) => b > 0n).length,
    },
  };
}

export function renderLegacyStateMd(s: LegacyState): string {
  const count = (e: PauserEvent['event']) => s.pausers.events.filter((x) => x.event === e).length;
  const verdict = s.pausers.allRemoved ? 'YES' : `NO (active: ${s.pausers.active.join(', ')})`;
  // Stable sort over the account-sorted list, so equal balances keep account order.
  const top = [...s.bch.active].sort((x, y) => Number(BigInt(y.balance) - BigInt(x.balance))).slice(0, 50);
  return [
    `# Legacy WBX state at block ${s.block.number}`,
    '',
    `- Token: \`${s.token}\``,
    `- Block N: ${s.block.number} (hash \`${s.block.hash}\`)`,
    `- Events replayed from deploy block ${DEPLOY_BLOCK} to N. Each event set was fetched as the whole range and again split at one third of the range, and both agree.`,
    '- Every account in the replayed events matches isPauser / isBchHandled at N.',
    '- The legacy token cannot enumerate pausers or BCH accounts, so completeness is not provable on-chain: an account',
    '  whose every event the provider dropped from both fetches would be missing from this report.',
    '',
    '## Pausers',
    '',
    `- PauserAdded events: ${count('PauserAdded')}`,
    `- PauserRemoved events: ${count('PauserRemoved')}`,
    `- Every PauserAdded has a matching PauserRemoved: ${verdict}`,
    `- paused() at N: ${s.paused}`,
    `- owner() at N: ${s.owner}`,
    '',
    '## BCH authorizations',
    '',
    `- BCH handler: \`${s.bch.handler}\` (constructor argument, no setter)`,
    `- BchApproval events: ${s.bch.approvalEvents}`,
    `- Accounts with BchApproval active at N: ${s.bch.activeCount}`,
    `- Active accounts with balance > 0: ${s.bch.withBalanceCount}`,
    `- Total balance of active accounts: ${s.bch.totalBalance} wei`,
    '',
    '### Top 50 BCH-active accounts by balance at N',
    '',
    '| # | account | balance (wei) |',
    '|---|---------|---------------|',
    ...top.map((a, i) => `| ${i + 1} | \`${a.account}\` | ${a.balance} |`),
    '',
    'The full list is `bch.active` in legacy-state.json.',
    '',
    '## Phase 8 coordination note',
    '',
    `The BCH handler \`${s.bch.handler}\` can transferFrom every BCH-active account without an allowance.`,
    'Before launch, confirm that WiBX still controls its key (Phase 8, next to LNCH-04). It is not a supply',
    'risk, because claims are capped by the Merkle leaves, but a drained holder would have no legacy balance left to burn.',
    '',
  ].join('\n');
}
