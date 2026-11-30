import {
  BaseError,
  CallExecutionError,
  ChainDisconnectedError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  encodeErrorResult,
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
import { expect, test } from 'vitest';
import { migratorAbi } from './abi.ts';
import { alertOf, errorKey, receiptErrorKey } from './errors.ts';
import { ser } from './test/rpc.ts';

const MB = '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00';
const MIGRATOR = '0xC8cd5832f11e54b4aBB6eb980F9E38dDFE5b570c';
const ROLE = `0x${'9f'.repeat(32)}` as const;
const URL_ = 'http://127.0.0.1:8545';

// Real viem errors, wrapped the way simulateContract/writeContract surface them.
const wrap = (cause: BaseError) => new ContractFunctionExecutionError(cause, { abi: migratorAbi, functionName: 'claim', args: [] });
const revert = (data?: `0x${string}`) => wrap(new ContractFunctionRevertedError({ abi: migratorAbi, functionName: 'claim', data }));
const custom = (errorName: string, args?: readonly unknown[]) => revert(encodeErrorResult({ abi: migratorAbi, errorName, args } as never));

test('errorKey maps every wallet, contract and transport error to one UI key', () => {
  const cases: [string, unknown][] = [
    ['rejected', wrap(new UserRejectedRequestError(new Error('User rejected the request.')))],
    ['noGas', new InsufficientFundsError()],
    ['unauthorized 4100', wrap(new UnauthorizedProviderError(new Error('The requested account and/or method has not been authorized by the user.')))],
    ['disconnected 4900', new ProviderDisconnectedError(new Error('Disconnected'))],
    ['chain disconnected 4901', new ChainDisconnectedError(new Error('Chain disconnected'))],
    ['blocked', custom('AccountBlocked', [MB])],
    ['rootMismatch', custom('InvalidProof')],
    ['alreadyClaimed', custom('ExceedsCap', [100n, 100n, 5n])],
    ['amountExceeds', custom('ExceedsCap', [100n, 40n, 70n])],
    ['amountZero', custom('ZeroAmount')],
    ['AccessControl', custom('AccessControlUnauthorizedAccount', [MIGRATOR, ROLE])],
    ['bare revert', revert()],
    ['receipt timeout', new WaitForTransactionReceiptTimeoutError({ hash: `0x${'ab'.repeat(32)}` })],
    ['calls timeout', new WaitForCallsStatusTimeoutError({ id: '0x01' })],
    ['http', new HttpRequestError({ url: URL_, status: 502 })],
    ['rpc', new RpcRequestError({ url: URL_, body: {}, error: { code: -32000, message: 'header not found' } })],
    ['transport timeout', new TimeoutError({ url: URL_, body: {} })],
    ['plain Error', new Error('x')],
    ['string', 'x'],
  ];
  expect(ser(cases.map(([name, e]) => [name, errorKey(e)]))).toBe(
    ser([
      ['rejected', { key: 'rejected' }],
      ['noGas', { key: 'noGas' }],
      ['unauthorized 4100', { key: 'disconnected' }],
      ['disconnected 4900', { key: 'disconnected' }],
      ['chain disconnected 4901', { key: 'disconnected' }],
      ['blocked', { key: 'blocked' }],
      ['rootMismatch', { key: 'rootMismatch' }],
      ['alreadyClaimed', { key: 'alreadyClaimed' }],
      ['amountExceeds', { key: 'amountExceeds' }],
      ['amountZero', { key: 'amountZero' }],
      ['AccessControl', { key: 'simulationFailed', reason: 'AccessControlUnauthorizedAccount' }],
      ['bare revert', { key: 'simulationFailed' }],
      ['receipt timeout', { key: 'pending' }],
      ['calls timeout', { key: 'pending' }],
      ['http', { key: 'rpcFailed' }],
      ['rpc', { key: 'rpcFailed' }],
      ['transport timeout', { key: 'rpcFailed' }],
      ['plain Error', { key: 'unknown' }],
      ['string', { key: 'unknown' }],
    ]),
  );
});

test('errorKey maps any other viem error to simulationFailed with no reason', () => {
  expect(ser(errorKey(new BaseError('Chain mismatch')))).toBe(ser({ key: 'simulationFailed' }));
});

test('errorKey finds a rejection or revert anywhere in the cause chain', () => {
  const deep = new BaseError('outer', { cause: wrap(new UserRejectedRequestError(new Error('no'))) });
  const deepRevert = new BaseError('outer', { cause: custom('ZeroAmount') });
  expect(ser([errorKey(deep), errorKey(deepRevert)])).toBe(ser([{ key: 'rejected' }, { key: 'amountZero' }]));
});

test('receiptErrorKey: a reverted receipt (plain Error or the replay CallExecutionError) is txReverted; transport errors keep their key', () => {
  const replay = new CallExecutionError(new BaseError('execution reverted'), { account: undefined } as never);
  const got = [receiptErrorKey(new Error('unknown reason')), receiptErrorKey(replay), receiptErrorKey(new HttpRequestError({ url: URL_, status: 502 }))];
  expect(ser(got)).toBe(ser([{ key: 'txReverted' }, { key: 'txReverted' }, { key: 'rpcFailed' }]));
});

test('alertOf turns a UI error into ErrorAlert props; keys with no alert of their own fall back to unknown', () => {
  expect(ser([alertOf({ key: 'rejected' }), alertOf({ key: 'simulationFailed', reason: 'X' }), alertOf({ key: 'pending' }), alertOf({ key: 'amountZero' })])).toBe(
    ser([{ k: 'rejected', vars: {} }, { k: 'simulationFailed', vars: { reason: 'X' } }, { k: 'unknown', vars: {} }, { k: 'unknown', vars: {} }]),
  );
});
