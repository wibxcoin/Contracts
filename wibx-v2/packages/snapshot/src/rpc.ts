import { type AbiEvent, type Address, createPublicClient, type Hex, http, isAddress, type PublicClient } from 'viem';
import { mainnet } from 'viem/chains';

export const LEGACY_TOKEN: Address = '0xbB97e381F1d1e94ffa2A5844F6875e6146981009';
export const DEPLOY_BLOCK = 7615116n;
// viem's mainnet multicall3.blockCreated. Above DEPLOY_BLOCK, so it is the lowest usable N.
export const MULTICALL3_BLOCK = 14_353_601n;
export const DEFAULT_RPC_URL = 'https://mainnet.gateway.tenderly.co';
export const MULTICALL_BATCH_BYTES = 65_536;

export type Rpc = Pick<PublicClient, 'getLogs' | 'multicall' | 'getBlock' | 'getCode'>;
export type LegacyLog = { args: Record<string, unknown>; blockNumber: bigint; logIndex: number; transactionHash: Hex };
export type BlockRef = { number: bigint; hash: Hex };

const HASH = /^0x[0-9a-f]{64}$/;

// chain mainnet so multicall finds Multicall3. Creating the client makes no request.
export const createRpc = (url: string): Rpc =>
  createPublicClient({ chain: mainnet, transport: http(url, { timeout: 60_000 }) }) as unknown as Rpc;

// ponytail: halves the window on ANY error (429 included) and rethrows the provider error at a single
// block, so no range is ever skipped. A persistent error costs one left-edge descent (~log2(span) calls),
// not a sweep. The window carries over to the next range and doubles only after GROW_AFTER successes in
// a row, so a provider with a fixed block-range cap pays one refusal per GROW_AFTER windows. That matters:
// viem retries a 413 three times with backoff, so each refusal costs 4 calls and about a second.
// A frontier-sized OR topic is unbounded; split the topic list if a provider caps it.
const GROW_AFTER = 8;
export async function getLogsChunked<T>(fetch: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint): Promise<T[]> {
  // An inverted range would loop forever.
  if (from > to) throw new Error(`invalid log range [${from}, ${to}]`);
  const out: T[] = [];
  let span = to - from + 1n;
  let streak = 0;
  for (let cur = from; cur <= to; ) {
    const end = cur + span - 1n < to ? cur + span - 1n : to;
    let got: T[];
    try {
      got = await fetch(cur, end);
    } catch (e) {
      if (cur === end) throw e;
      span = (end - cur + 2n) / 2n;
      streak = 0;
      continue;
    }
    for (const x of got) out.push(x);
    cur = end + 1n;
    if (++streak === GROW_AFTER) [span, streak] = [span * 2n, 0];
  }
  return out;
}

type RawLog = {
  address: string;
  args?: Record<string, unknown>;
  blockNumber: bigint | null;
  logIndex: number | null;
  removed: boolean;
  transactionHash: string | null;
};

const argOk = (type: string, v: unknown): boolean | undefined => {
  if (type === 'address') return typeof v === 'string' && isAddress(v);
  if (type === 'uint256') return typeof v === 'bigint' && v >= 0n;
  if (type === 'bool') return typeof v === 'boolean';
  return undefined;
};

// viem itself drops every log whose topic0 or indexed args do not match the request, strict or not
// (harmless: nobody asked for them; rpc.test pins this through a real client). strict would also drop
// logs whose data fails to decode, so it stays off and every returned log is validated here: a
// malformed log that matches the request fails loudly instead of disappearing.
export async function getLegacyLogs(
  rpc: Rpc,
  event: AbiEvent,
  args: Record<string, unknown> | undefined,
  from: bigint,
  to: bigint,
): Promise<LegacyLog[]> {
  const raw = await getLogsChunked(
    async (fromBlock, toBlock) =>
      (await rpc.getLogs({ address: LEGACY_TOKEN, event, args, fromBlock, toBlock } as Parameters<Rpc['getLogs']>[0])) as unknown as RawLog[],
    from,
    to,
  );
  const seen = new Set<string>();
  const out: LegacyLog[] = [];
  for (const l of raw) {
    const fail = (why: string) => new Error(`${event.name} log tx ${l.transactionHash} logIndex ${l.logIndex}: ${why}`);
    if (l.address.toLowerCase() !== LEGACY_TOKEN.toLowerCase()) throw fail(`emitted by another address ${l.address}`);
    if (typeof l.blockNumber !== 'bigint' || l.blockNumber < from || l.blockNumber > to)
      throw fail(`block ${l.blockNumber} outside [${from}, ${to}]`);
    if (l.removed) throw fail('removed (reorged) log');
    if (typeof l.transactionHash !== 'string' || !HASH.test(l.transactionHash)) throw fail('malformed transactionHash');
    if (!Number.isInteger(l.logIndex)) throw fail('malformed logIndex');
    const key = `${l.blockNumber}:${l.logIndex}`;
    if (seen.has(key)) throw fail(`duplicate (blockNumber, logIndex) ${key}`);
    seen.add(key);
    const a = l.args ?? {};
    for (const input of event.inputs) {
      const name = String(input.name);
      const ok = argOk(input.type, a[name]);
      if (ok === undefined) throw fail(`unsupported arg type ${input.type} for ${name}`);
      if (!ok) throw fail(`arg ${name} is missing or not a valid ${input.type}`);
    }
    out.push({ args: a, blockNumber: l.blockNumber, logIndex: l.logIndex as number, transactionHash: l.transactionHash as Hex });
  }
  return out.sort((x, y) => Number(x.blockNumber - y.blockNumber) || x.logIndex - y.logIndex);
}

// N must be readable through Multicall3, finalized (no reorg can change the snapshot), and the node
// must return exactly block N.
export async function resolveBlock(rpc: Rpc, n: bigint): Promise<BlockRef> {
  if (n < MULTICALL3_BLOCK)
    throw new Error(
      `block ${n} is below ${MULTICALL3_BLOCK}, the Multicall3 deployment block (balances at N are read through Multicall3; the legacy token was deployed at ${DEPLOY_BLOCK})`,
    );
  const finalized = await rpc.getBlock({ blockTag: 'finalized' });
  if (n > finalized.number) throw new Error(`block ${n} is above finalized ${finalized.number}`);
  const b = await rpc.getBlock({ blockNumber: n });
  if (b.number !== n) throw new Error(`asked for block ${n}, returned block ${b.number}`);
  if (typeof b.hash !== 'string' || !HASH.test(b.hash)) throw new Error(`block ${n} has a malformed hash`);
  return { number: n, hash: b.hash };
}
