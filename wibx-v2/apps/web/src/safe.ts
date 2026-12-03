// Safe holders (C-10; WEB-07). A connected contract account (non-empty code that is not an EIP-7702 delegation) on
// chain 1 may return a safeTxHash instead of a tx hash, so its id is also followed through the Safe Transaction
// Service until executed. Keyless on purpose: a key in a static site is public. The response is untrusted (strict
// shape check, the id is validated before it reaches the URL, and the response must name that same safeTxHash), and the
// service is never the final authority: the tracker waits for the executed transactionHash's receipt on the app's own
// RPC and confirms only on the step's effect log in it (a Safe execTransaction whose inner call fails does not revert).
import { useQuery } from '@tanstack/react-query';
import { isAddress, type Address, type Hex } from 'viem';

export const SAFE_TX_SERVICE = 'https://api.safe.global/tx-service/eth/api/v2/multisig-transactions/';

export type SafeTx = { safe: Address; isExecuted: boolean; isSuccessful: boolean | null; transactionHash: Hex | null; confirmations: number; required: number };

const HASH = /^0x[0-9a-fA-F]{64}$/;
const DELEGATION = /^0xef0100[0-9a-f]{40}$/i;

export function isContractAccount(code: Hex | undefined): boolean {
  return !!code && code !== '0x' && !DELEGATION.test(code);
}

export async function fetchSafeTx(id: Hex, f: typeof fetch = fetch): Promise<SafeTx | null> {
  if (!HASH.test(id)) throw new Error('invalid safeTxHash');
  const r = await f(`${SAFE_TX_SERVICE}${id}/`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(String(r.status));
  const { safe, safeTxHash, isExecuted, isSuccessful, transactionHash, confirmations, confirmationsRequired: m } = Object(await r.json());
  const valid =
    typeof safeTxHash === 'string' &&
    safeTxHash.toLowerCase() === id.toLowerCase() &&
    typeof safe === 'string' &&
    isAddress(safe) &&
    typeof isExecuted === 'boolean' &&
    (isSuccessful === null || typeof isSuccessful === 'boolean') &&
    (transactionHash === null || (typeof transactionHash === 'string' && HASH.test(transactionHash))) &&
    Array.isArray(confirmations) &&
    Number.isInteger(m) &&
    m > 0;
  if (!valid) throw new Error('invalid Safe service response');
  return { safe, isExecuted, isSuccessful, transactionHash, confirmations: confirmations.length, required: m };
}

// 15 s keeps a holder well under the keyless rate limit; polling stops once executed.
export function useSafeTx(id: Hex, enabled: boolean) {
  return useQuery({
    queryKey: ['safeTx', id],
    enabled,
    retry: false,
    queryFn: () => fetchSafeTx(id),
    refetchInterval: (q) => (q.state.data?.isExecuted ? false : 15_000),
  });
}
