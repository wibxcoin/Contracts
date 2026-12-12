// C-11: the only place a raw wallet/contract/transport error becomes a UI key. Rejection and gas are found anywhere in
// viem's cause chain; custom reverts are read from the decoded ContractFunctionRevertedError (migratorAbi carries the
// WBX errors that bubble out of claim). Anything else that is not a viem BaseError is `unknown`.
import {
  BaseError,
  CallExecutionError,
  ChainDisconnectedError,
  ContractFunctionRevertedError,
  HttpRequestError,
  InsufficientFundsError,
  ProviderDisconnectedError,
  RpcRequestError,
  TimeoutError,
  UnauthorizedProviderError,
  UserRejectedRequestError,
  WaitForCallsStatusTimeoutError,
  WaitForTransactionReceiptTimeoutError,
} from 'viem';
import { ProviderNotFoundError } from 'wagmi';
import { ERROR_KEYS, type ErrorKey } from './i18n.ts';

export type UiError = { key: ErrorKey | 'amountZero' | 'amountExceeds' | 'pending'; reason?: string };

const is = (e: BaseError, ...classes: (abstract new (...a: never[]) => unknown)[]) => !!e.walk((x) => classes.some((c) => x instanceof c));

export function errorKey(e: unknown): UiError {
  // wagmi's own error, not a viem one: injected() found no wallet in this browser (builds without the AppKit modal).
  if (e instanceof ProviderNotFoundError) return { key: 'noWallet' };
  if (!(e instanceof BaseError)) return { key: 'unknown' };
  if (is(e, UserRejectedRequestError)) return { key: 'rejected' };
  // EIP-1193 4100/4900/4901: the wallet dropped this site's authorization or its connection (e.g. the extension
  // restarted). Not a contract verdict: telling the user the contract would reject it sends them the wrong way.
  if (is(e, UnauthorizedProviderError, ProviderDisconnectedError, ChainDisconnectedError)) return { key: 'disconnected' };
  if (is(e, InsufficientFundsError)) return { key: 'noGas' };
  const rev = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
  if (rev) {
    const name = rev.data?.errorName;
    const args = rev.data?.args ?? [];
    if (name === 'AccountBlocked') return { key: 'blocked' };
    if (name === 'InvalidProof') return { key: 'rootMismatch' };
    if (name === 'ZeroAmount') return { key: 'amountZero' };
    // ExceedsCap(cap, claimed, amount): nothing left under the cap means already claimed.
    if (name === 'ExceedsCap') return { key: args[0] === args[1] ? 'alreadyClaimed' : 'amountExceeds' };
    return name ? { key: 'simulationFailed', reason: name } : { key: 'simulationFailed' };
  }
  // A receipt/calls-status wait that timed out: the tx may still land, so it is pending, not failed.
  if (is(e, WaitForTransactionReceiptTimeoutError, WaitForCallsStatusTimeoutError)) return { key: 'pending' };
  if (is(e, HttpRequestError, RpcRequestError, TimeoutError)) return { key: 'rpcFailed' };
  return { key: 'simulationFailed' };
}

// A failed receipt wait. For a status-0 receipt wagmi throws a plain Error (the replayed revert reason), or the
// CallExecutionError of that replay; viem's own wait only raises transport errors, which keep their errorKey.
export function receiptErrorKey(e: unknown): UiError {
  return e instanceof BaseError && !is(e, CallExecutionError) ? errorKey(e) : { key: 'txReverted' };
}

export type Alert = { k: ErrorKey; vars?: Record<string, string> };

// ErrorAlert props for a UI error. pending/amountZero/amountExceeds are shown by the tracker and the amount field
// (07-04), not as an alert, so here they fall back to unknown.
export function alertOf(e: UiError): Alert {
  const k = (ERROR_KEYS as readonly string[]).includes(e.key) ? (e.key as ErrorKey) : 'unknown';
  return { k, vars: e.reason ? { reason: e.reason } : {} };
}
