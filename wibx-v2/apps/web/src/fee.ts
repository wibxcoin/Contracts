// C5: the estimated network fee (wei) of the next wallet request, shown before it is signed. Read-only: it estimates
// the same calls claim.ts sends (BUILD constants, the exact amount) but never builds or sends anything, and claim.ts
// does not depend on it. fee = gas x maxFeePerGas (an upper estimate of what the network may charge). The atomic batch
// is estimated with eth_simulateV1 (the sum of both calls' gas), the 2-tx steps with eth_estimateGas. Any failure
// (an RPC without the method, a reverting estimate) leaves the fee unavailable; the wallet shows its own figure anyway.
import { useQuery } from '@tanstack/react-query';
import { erc20Abi, type Address } from 'viem';
import { simulateCalls } from 'viem/actions';
import { usePublicClient } from 'wagmi';
import { migratorAbi } from './abi.ts';
import { BUILD } from './build.ts';
import type { Leaf } from './eligibility.ts';

export type FeeKind = 'approve' | 'claim' | 'atomic';

export function useFeeEstimate({ account, kind, amount, leaf, enabled }: { account: Address; kind: FeeKind; amount: bigint | null; leaf: Leaf; enabled: boolean }) {
  const pc = usePublicClient({ chainId: BUILD.chainId });
  return useQuery({
    queryKey: ['fee', account, kind, String(amount)],
    enabled: enabled && amount !== null,
    retry: false,
    queryFn: async () => {
      const a = amount!;
      const approve = { address: BUILD.oldToken, abi: erc20Abi, functionName: 'approve', args: [BUILD.migrator, a] } as const;
      const claim = { address: BUILD.migrator, abi: migratorAbi, functionName: 'claim', args: [leaf.cap, a, leaf.proof] } as const;
      const gas =
        kind === 'atomic'
          ? simulateCalls(pc!, { account, calls: [{ ...approve, to: approve.address }, { ...claim, to: claim.address }] }).then(({ results }) =>
              results.reduce((sum, r) => {
                if (r.status !== 'success') throw new Error('simulation failed');
                return sum + r.gasUsed;
              }, 0n),
            )
          : kind === 'approve'
            ? pc!.estimateContractGas({ account, ...approve })
            : pc!.estimateContractGas({ account, ...claim });
      const [g, fees] = await Promise.all([gas, pc!.estimateFeesPerGas()]);
      return g * fees.maxFeePerGas;
    },
  });
}
