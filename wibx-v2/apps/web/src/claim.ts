// Two-tx claim flow (C-08, C-09; WEB-04, WEB-10). The old token, the approve spender and the Migrator are BUILD
// constants, never user input; the approve amount is exactly the claim amount (never more, never unlimited). Each tx
// is simulated first and the wallet only ever receives that simulation's request; send() acts only in phase ready,
// once. The step follows the on-chain allowance: claim is simulated only once allowance >= amount (before that the
// legacy burnFrom would revert). `enabled` is the caller's gate (build chain, proof verified, valid amount). Each sent
// hash goes to onSent once (07-05: the tracker's pending entry), stamped with base = the on-chain claimed at send time
// (CR-01: claimed is cumulative, so the tracker settles a claim at claimed >= base + amount). WR-01: the phase stays
// simulating while the caller's chain reads (`syncing`) or the active simulation re-fetch, so a remount on cached data
// never offers a step the chain has already moved past. WR-02: `approved` is the amount of the last approve confirmed
// this session (Screen 3 reports it through App, since the panel unmounts once a tx is sent); allowanceLow is raised
// once fresh reads show the wallet approved less than that and less than the amount.
// Atomic mode (07-06, C-08; WEB-05): when the wallet reports atomic `supported` for the build chain and an approve is
// still needed (WR-03: not `ready`, which would make the migration also authorize an EIP-7702 account upgrade), approve + claim go as ONE wallet_sendCalls with forceAtomic (the wallet may not split it).
// The batch is sent only after viem simulateCalls (eth_simulateV1) returned success for both calls; never an
// unsimulated batch. An RPC without eth_simulateV1 falls back to the 2-tx flow (with its own simulations). viem's
// experimental sequential fallback is deliberately not used: it would estimate the claim before the approve is mined.
// WR-08: wagmi's sendCalls never asserts the connector chain, so the capabilities query and the batch name
// BUILD.chainId, and send() re-checks the live connection chain at click time (both paths).
import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BaseError, erc20Abi, MethodNotFoundRpcError, MethodNotSupportedRpcError, type Address, type Hex } from 'viem';
import { simulateCalls } from 'viem/actions';
import { getConnection } from 'wagmi/actions';
import {
  useCapabilities,
  useConfig,
  usePublicClient,
  useSendCalls,
  useSimulateContract,
  useWaitForCallsStatus,
  useWaitForTransactionReceipt,
  useWriteContract,
} from 'wagmi';
import { migratorAbi } from './abi.ts';
import { BUILD } from './build.ts';
import type { Leaf } from './eligibility.ts';
import { errorKey, receiptErrorKey, type UiError } from './errors.ts';
import type { TxEntry } from './txStore.ts';

export type ClaimPhase = 'idle' | 'simulating' | 'ready' | 'signing' | 'pending';
export type ClaimError = UiError & { allowance?: bigint };
export type Claim = {
  mode: 'twoTx' | 'atomic';
  step: 'approve' | 'claim';
  approveDone: boolean;
  phase: ClaimPhase;
  error: ClaimError | null;
  send(): void;
  hash?: Hex;
};

export function useClaim({ account, leaf, amount: requested, allowance, claimed, approved = null, syncing = false, enabled, onConfirmed, onSent }: {
  account: Address;
  leaf: Leaf;
  amount: bigint | null;
  allowance: bigint;
  claimed: bigint;
  approved?: bigint | null;
  syncing?: boolean;
  enabled: boolean;
  onConfirmed(): void;
  onSent(entry: TxEntry): void;
}): Claim {
  const on = enabled && requested !== null;
  const amount = requested ?? 0n;
  const needApprove = allowance < amount;

  const config = useConfig();
  const caps = useCapabilities({ chainId: BUILD.chainId, query: { enabled: on && needApprove } });
  const atomicStatus = caps.data?.atomic?.status;
  const atomicOk = on && needApprove && atomicStatus === 'supported';
  const calls = [
    { to: BUILD.oldToken, abi: erc20Abi, functionName: 'approve', args: [BUILD.migrator, amount] },
    { to: BUILD.migrator, abi: migratorAbi, functionName: 'claim', args: [leaf.cap, amount, leaf.proof] },
  ] as const;
  const pc = usePublicClient({ chainId: BUILD.chainId });
  // 'unsupported' = the RPC has no eth_simulateV1 (switch to 2-tx); a failed call result throws its error (blocks).
  const simCalls = useQuery({
    queryKey: ['simCalls', account, amount.toString(), allowance.toString()],
    enabled: atomicOk,
    retry: false,
    queryFn: async () => {
      try {
        const { results } = await simulateCalls(pc!, { account, calls });
        const bad = results.find((x) => x.status !== 'success');
        if (bad) throw bad.error;
        return 'ok' as const;
      } catch (e) {
        if (e instanceof BaseError && e.walk((x) => x instanceof MethodNotFoundRpcError || x instanceof MethodNotSupportedRpcError)) return 'unsupported' as const;
        throw e;
      }
    },
  });
  const atomic = atomicOk && simCalls.data !== 'unsupported';

  const approve = useSimulateContract({
    account,
    address: BUILD.oldToken,
    abi: erc20Abi,
    functionName: 'approve',
    args: [BUILD.migrator, amount],
    query: { enabled: on && needApprove && !atomic },
  });
  const claim = useSimulateContract({
    account,
    address: BUILD.migrator,
    abi: migratorAbi,
    functionName: 'claim',
    args: [leaf.cap, amount, leaf.proof],
    query: { enabled: on && !needApprove },
  });
  const sim = atomic ? simCalls : needApprove ? approve : claim;
  const write = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: write.data, timeout: 0 });
  const batch = useSendCalls();
  const batchStatus = useWaitForCallsStatus({ id: batch.data?.id, timeout: 0 });

  const lock = useRef(false);
  const confirmed = receipt.isSuccess ? receipt.data.transactionHash : batchStatus.data?.status === 'success' ? batch.data!.id : undefined;
  useEffect(() => {
    if (!confirmed) return;
    onConfirmed();
  }, [confirmed]); // eslint-disable-line react-hooks/exhaustive-deps -- once per confirmed hash

  const phase: ClaimPhase = write.isPending || batch.isPending
    ? 'signing'
    : receipt.isLoading || batchStatus.isLoading
      ? 'pending'
      : !on
        ? 'idle'
        : syncing || sim.isFetching
          ? 'simulating'
          : sim.isSuccess
            ? 'ready'
            : 'idle';

  // Fresh allowance below both the confirmed approve and the amount: the wallet approved less than requested.
  const low = !syncing && approved !== null && allowance < approved && allowance < amount;
  const sendError = write.error ?? batch.error;
  const error: ClaimError | null = sendError
    ? errorKey(sendError)
    : receipt.error
      ? receiptErrorKey(receipt.error)
      : batchStatus.data?.status === 'failure'
        ? { key: 'txReverted' }
        : low
        ? { key: 'allowanceLow', allowance }
        : on && sim.error
          ? errorKey(sim.error)
          : null;

  const send = () => {
    if (lock.current || phase !== 'ready' || getConnection(config).chainId !== BUILD.chainId) return;
    lock.current = true;
    const onSettled = () => void (lock.current = false);
    if (atomic) {
      batch.mutate(
        { calls, forceAtomic: true, chainId: BUILD.chainId },
        { onSettled, onSuccess: ({ id }) => onSent({ step: 'atomic', kind: 'calls', id, amount: amount.toString(), at: Date.now(), base: claimed.toString() }) },
      );
      return;
    }
    const step = needApprove ? 'approve' : 'claim';
    const opts = { onSettled, onSuccess: (id: Hex) => onSent({ step, kind: 'tx', id, amount: amount.toString(), at: Date.now(), base: claimed.toString() }) };
    if (needApprove) write.mutate(approve.data!.request, opts);
    else write.mutate(claim.data!.request, opts);
  };

  return { mode: atomic ? 'atomic' : 'twoTx', step: needApprove ? 'approve' : 'claim', approveDone: !needApprove, phase, error, send, hash: write.data };
}
