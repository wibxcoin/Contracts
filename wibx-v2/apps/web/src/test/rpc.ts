// Vitest harness (excluded from coverage): a fake JSON-RPC node that answers wagmi/viem reads from a ChainState,
// a fetch stub that serves it plus static files, and renderWithWagmi. No network is ever touched.
import { createElement, type ReactNode } from 'react';
import { configure, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  erc20Abi,
  parseAbi,
  toFunctionSelector,
  type Abi,
  type AbiEvent,
  type Address,
  type Hex,
} from 'viem';
import { foundry, type Chain } from 'viem/chains';
import { createConfig, custom, WagmiProvider } from 'wagmi';
import { mock } from 'wagmi/connectors';
import { vi } from 'vitest';
import { migratorAbi, wbxAbi } from '../abi.ts';
import { BUILD } from '../build.ts';

// Keep failure messages on one line (tap-flat): no DOM dump appended to waitFor/getBy errors.
configure({ getElementError: (message) => Object.assign(new Error(message ?? ''), { name: 'TestingLibraryElementError' }) });

export const ser =(x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
export const errOf = async (p: Promise<unknown>) => p.then(() => 'no error', (e: Error) => e.message);
export const hash = (i: number) => `0x${i.toString(16).padStart(64, '0')}` as Hex;

// Per-account maps are keyed by lowercase address. `fail` makes every eth_call throw; eth_getBlockByNumber answers
// with blockTimestamp (seconds) and throws when it is unset. Every eth_call is appended to `calls` when present.
// Writes (07-04): an approve/claim eth_call (the simulation) succeeds, or reverts with `revert[fn]` (an ABI error, or
// null for a bare revert). eth_sendTransaction is appended to `sent` and applies its effect (approve sets the allowance
// to `approveOverride ?? amount`; claim moves old -> wbx and raises claimed), or fails with code 4001 when
// `rejectSend`. Receipts carry `receiptStatus` (default 1). 07-06: eth_getCode answers `code[lowercase address]`
// (default 0x) and is appended to `calls` as functionName eth_getCode; every non-POST request is appended to `gets`.
// Review fix: a status-1 receipt carries its effect log (approve: Approval(from, spender, value) on the old token;
// claim: Migrated(from, amount, totalClaimed) on the Migrator); eth_getLogs answers `logs` filtered by address and
// topic 1, and is appended to `calls` as functionName eth_getLogs.
type Revert = { errorName: string; args?: readonly unknown[] } | null;
export type ChainState = {
  root: Hex;
  fail?: boolean;
  blockTimestamp?: bigint;
  calls?: { to: string; functionName: string; data: Hex }[];
  claimed?: Record<string, bigint>;
  old?: Record<string, bigint>;
  allowance?: Record<string, bigint>;
  blocked?: Record<string, boolean>;
  wbx?: Record<string, bigint>;
  revert?: Partial<Record<'approve' | 'claim', Revert>>;
  sent?: { from: string; to: string; data: Hex; total?: bigint }[];
  approveOverride?: bigint;
  rejectSend?: boolean;
  holdSend?: Promise<void>; // eth_sendTransaction waits for it (the wallet prompt is open)
  receiptStatus?: 0 | 1;
  code?: Record<string, Hex>;
  gets?: { url: string; init?: RequestInit }[];
  logs?: RpcLog[];
  threshold?: Record<string, bigint>; // Safe getThreshold() per account; any other account reverts it (not a Safe)
  migratorOld?: Address; // Migrator.OLD() (default BUILD.oldToken)
  migratorWbx?: Address; // Migrator.WBX() (default BUILD.wbx)
  gas?: bigint; // eth_estimateGas answer (appended to `calls` as estimateGas:<fn>); unset = unsupported, not recorded
  baseFee?: bigint; // latest block baseFeePerGas (default 1)
};

export type RpcLog = { address: Address; topics: Hex[]; data: Hex; blockHash: Hex; blockNumber: Hex; transactionHash: Hex; transactionIndex: Hex; logIndex: Hex; removed: false };

// One event log in JSON-RPC shape (also accepted by viem's parseEventLogs as a receipt log).
export function rpcLog(address: Address, abi: Abi, eventName: string, args: Record<string, unknown>, tx: Hex = hash(0)): RpcLog {
  const ev = abi.find((x): x is AbiEvent => x.type === 'event' && x.name === eventName)!;
  const topics = encodeEventTopics({ abi: [ev], eventName, args } as Parameters<typeof encodeEventTopics>[0]) as Hex[];
  const rest = ev.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(rest, rest.map((i) => args[i.name!]));
  return { address, topics, data, blockHash: hash(1), blockNumber: '0x1', transactionHash: tx, transactionIndex: '0x0', logIndex: '0x0', removed: false };
}
export const approvalLog = (owner: Address, value: bigint, tx?: Hex, spender: Address = BUILD.migrator, token: Address = BUILD.oldToken) =>
  rpcLog(token, erc20Abi, 'Approval', { owner, spender, value }, tx);
// Declared here, not taken from abi.ts: the harness must not trust the app's own ABI.
const MIGRATED = parseAbi(['event Migrated(address indexed account, uint256 amount, uint256 totalClaimed)']);
export const migratedLog = (account: Address, amount: bigint, totalClaimed: bigint, tx?: Hex, migrator: Address = BUILD.migrator) =>
  rpcLog(migrator, MIGRATED, 'Migrated', { account, amount, totalClaimed }, tx);

export type Rpc = (method: string, params: unknown[]) => Promise<unknown>;

const rpcError = (code: number, message: string, data?: Hex) => Object.assign(new Error(message), { code, data });
const abiFor = (to: string): Abi => (to === BUILD.migrator.toLowerCase() ? migratorAbi : to === BUILD.wbx.toLowerCase() ? wbxAbi : erc20Abi);
const add = (m: Record<string, bigint>, k: string, d: bigint) => (m[k] = (m[k] ?? 0n) + d);
const effectLogs = (h: Hex, s: { from: string; to: string; data: Hex; total?: bigint }): RpcLog[] => {
  const { functionName, args } = decodeFunctionData({ abi: abiFor(s.to), data: s.data });
  const from = s.from as Address;
  if (functionName === 'approve') return [approvalLog(from, args![1] as bigint, h, args![0] as Address, s.to as Address)];
  if (functionName === 'claim') return [migratedLog(from, args![1] as bigint, s.total ?? (args![1] as bigint), h, s.to as Address)];
  return [];
};

export function fakeRpc(state: ChainState): Rpc {
  const tx = (h: Hex) => {
    const i = Number(BigInt(h)) - 0x100;
    const s = state.sent?.[i];
    return s && { i, ...s };
  };
  return async (method, params) => {
    switch (method) {
      case 'eth_chainId':
        return '0x7a69';
      case 'eth_blockNumber':
        return '0x1';
      case 'eth_getBlockByNumber':
        if (state.blockTimestamp === undefined) throw rpcError(-32000, 'injected block failure');
        return {
          number: String(params[0]).startsWith('0x') ? params[0] : '0x1', // a tag (latest) reads block 1
          hash: hash(1),
          parentHash: hash(0),
          timestamp: `0x${state.blockTimestamp.toString(16)}`,
          gasLimit: '0x1c9c380',
          gasUsed: '0x0',
          baseFeePerGas: `0x${(state.baseFee ?? 1n).toString(16)}`,
          transactions: [],
          uncles: [],
        };
      case 'eth_estimateGas': {
        // Unset: answered exactly like any unsupported method (as before this case existed), and not recorded.
        if (state.gas === undefined) throw rpcError(-32601, `fakeRpc: unsupported method ${method}`);
        const { to, data } = params[0] as { to: string; data: Hex };
        const t = to.toLowerCase();
        state.calls?.push({ to: t, functionName: `estimateGas:${decodeFunctionData({ abi: abiFor(t), data }).functionName}`, data });
        return `0x${state.gas.toString(16)}`;
      }
      case 'eth_maxPriorityFeePerGas':
        return '0x3b9aca00'; // 1 gwei
      case 'eth_getCode': {
        const a = String(params[0]).toLowerCase();
        state.calls?.push({ to: a, functionName: 'eth_getCode', data: '0x' });
        return state.code?.[a] ?? '0x';
      }
      case 'eth_sendTransaction': {
        const { from, to, data } = params[0] as { from: string; to: string; data: Hex };
        await state.holdSend;
        if (state.rejectSend) throw rpcError(4001, 'User rejected the request.');
        const f = from.toLowerCase();
        const t = to.toLowerCase();
        const { functionName, args } = decodeFunctionData({ abi: abiFor(t), data });
        (state.sent ??= []).push({ from: f, to: t, data });
        const amount = args?.[1] as bigint; // approve(spender, amount) and claim(cap, amount, proof)
        if (functionName === 'approve') (state.allowance ??= {})[f] = state.approveOverride ?? amount;
        if (functionName === 'claim') {
          add((state.old ??= {}), f, -amount);
          add((state.allowance ??= {}), f, -amount);
          add((state.wbx ??= {}), f, amount);
          state.sent.at(-1)!.total = add((state.claimed ??= {}), f, amount);
        }
        return hash(0x100 + state.sent.length - 1);
      }
      case 'eth_getTransactionByHash': {
        const s = tx(params[0] as Hex);
        if (!s) return null;
        return {
          hash: params[0], from: s.from, to: s.to, input: s.data, nonce: `0x${s.i.toString(16)}`, gas: '0x5208', value: '0x0',
          type: '0x2', maxFeePerGas: '0x2', maxPriorityFeePerGas: '0x1', chainId: '0x7a69', blockHash: hash(1), blockNumber: '0x1',
          transactionIndex: '0x0', accessList: [], v: '0x0', r: hash(2), s: hash(3), yParity: '0x0',
        };
      }
      case 'eth_getTransactionReceipt': {
        const s = tx(params[0] as Hex);
        if (!s) return null;
        return {
          transactionHash: params[0], from: s.from, to: s.to, blockHash: hash(1), blockNumber: '0x1', transactionIndex: '0x0',
          status: state.receiptStatus === 0 ? '0x0' : '0x1', gasUsed: '0x5208', cumulativeGasUsed: '0x5208', effectiveGasPrice: '0x1',
          contractAddress: null, logs: state.receiptStatus === 0 ? [] : effectLogs(params[0] as Hex, s), logsBloom: `0x${'0'.repeat(512)}`, type: '0x2',
        };
      }
      case 'eth_getLogs': {
        const { address, topics } = params[0] as { address?: string; topics?: (Hex | null)[] };
        state.calls?.push({ to: String(address).toLowerCase(), functionName: 'eth_getLogs', data: '0x' });
        return (state.logs ?? []).filter((l) => l.address.toLowerCase() === String(address).toLowerCase() && (!topics?.[1] || l.topics[1] === topics[1]));
      }
      case 'eth_call': {
        const { to, data } = params[0] as { to: Address; data: Hex };
        const t = to.toLowerCase();
        if (data === toFunctionSelector('getThreshold()')) {
          state.calls?.push({ to: t, functionName: 'getThreshold', data });
          const n = state.threshold?.[t];
          if (n === undefined) throw rpcError(3, 'execution reverted', '0x');
          return encodeAbiParameters([{ type: 'uint256' }], [n]);
        }
        const abi = abiFor(t);
        const { functionName, args } = decodeFunctionData({ abi, data });
        state.calls?.push({ to: t, functionName, data });
        if (state.fail) throw rpcError(-32000, 'injected RPC failure');
        if (functionName === 'approve' || functionName === 'claim') {
          const r = state.revert?.[functionName];
          if (r === null) throw rpcError(3, 'execution reverted', '0x');
          if (r) throw rpcError(3, 'execution reverted', encodeErrorResult({ abi: migratorAbi, errorName: r.errorName, args: r.args } as Parameters<typeof encodeErrorResult>[0]));
          return functionName === 'approve' ? encodeFunctionResult({ abi: erc20Abi, functionName, result: true }) : '0x';
        }
        const a = String(args?.[0] ?? '').toLowerCase();
        const result =
          functionName === 'MERKLE_ROOT' ? state.root
          : functionName === 'OLD' ? (state.migratorOld ?? BUILD.oldToken)
          : functionName === 'WBX' ? (state.migratorWbx ?? BUILD.wbx)
          : functionName === 'claimed' ? (state.claimed?.[a] ?? 0n)
          : functionName === 'isBlocked' ? (state.blocked?.[a] ?? false)
          : functionName === 'allowance' ? (state.allowance?.[a] ?? 0n)
          : functionName === 'balanceOf' ? ((abi === wbxAbi ? state.wbx : state.old)?.[a] ?? 0n)
          : undefined;
        if (result === undefined) throw rpcError(-32601, `fakeRpc: unsupported call ${functionName}`);
        return encodeFunctionResult({ abi, functionName, result } as Parameters<typeof encodeFunctionResult>[0]);
      }
      default:
        throw rpcError(-32601, `fakeRpc: unsupported method ${method}`);
    }
  };
}

type RpcRequest = { id: number; method: string; params?: unknown[] };

// `files` is keyed by path (static files) or by full URL (e.g. the Safe service). A function value is called and its
// Response returned (or its throw propagated, like a network error).
export function jsonRpcFetch(rpc: Rpc, files: Record<string, unknown> = {}, gets?: { url: string; init?: RequestInit }[]) {
  const one = async (r: RpcRequest) => {
    try {
      return { jsonrpc: '2.0', id: r.id, result: await rpc(r.method, r.params ?? []) };
    } catch (e) {
      return { jsonrpc: '2.0', id: r.id, error: { code: (e as { code?: number }).code ?? -32603, message: (e as Error).message } };
    }
  };
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
    if ((init?.method ?? 'GET').toUpperCase() === 'POST') {
      const body = JSON.parse(String(init?.body)) as RpcRequest | RpcRequest[];
      return json(Array.isArray(body) ? await Promise.all(body.map(one)) : await one(body));
    }
    const url = input instanceof Request ? input.url : String(input);
    gets?.push({ url, init });
    const key = url in files ? url : new URL(url, 'http://localhost').pathname;
    // A string file is served raw (e.g. a non-JSON body); anything else as JSON. Missing paths are 404.
    if (!(key in files)) return new Response('not found', { status: 404 });
    const f = files[key];
    if (typeof f === 'function') return (f as () => Response)();
    return typeof f === 'string' ? new Response(f, { status: 200 }) : json(f);
  };
}

// `connected` gives the mock connector that account, connected on mount unless `features` says otherwise. The mock
// starts on chains[0] (foundry by default). The wagmi config is returned so a test can drive connect/disconnect.
type MockFeatures = NonNullable<Parameters<typeof mock>[0]['features']>;
export function renderWithWagmi(
  ui: ReactNode,
  { state, connected, files, features, chains = [foundry] }: { state: ChainState; connected?: Address; files?: Record<string, unknown>; features?: MockFeatures; chains?: readonly [Chain, ...Chain[]] },
) {
  const rpc = fakeRpc(state);
  vi.stubGlobal('fetch', jsonRpcFetch(rpc, files, state.gets));
  const transport = custom({ request: ({ method, params }) => rpc(method, (params ?? []) as unknown[]) }, { retryCount: 0 });
  const config = createConfig({
    chains,
    pollingInterval: 10,
    connectors: connected ? [mock({ accounts: [connected], features: features ?? { defaultConnected: true, reconnect: true } })] : [],
    transports: Object.fromEntries(chains.map((c) => [c.id, transport])),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { ...render(createElement(WagmiProvider, { config }, createElement(QueryClientProvider, { client }, ui))), config, client };
}
