// C-06 wrong-network guard (WEB-01). wagmiConfig lists only the build chain, so reads always target it whatever the
// wallet is on; useWrongNetwork() is true while the connected wallet reports another chain, and 07-04 disables every
// action on it. The switch asks the wallet for BUILD.chainId; a rejected switch shows `rejected` in place of the
// alert, keeping the switch button for the next attempt.
import { useState } from 'react';
import { useConnection, useSwitchChain } from 'wagmi';
import { BUILD } from '../build.ts';
import { alertOf, errorKey, type Alert } from '../errors.ts';
import { useT } from '../i18n.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

export function useWrongNetwork(): boolean {
  const { status, chainId } = useConnection();
  return status === 'connected' && chainId !== BUILD.chainId;
}

export function NetworkGuard() {
  // Mounted only while wrong, so a stale rejection never outlives the wrong-network state.
  return useWrongNetwork() ? <Guard /> : null;
}

function Guard() {
  const tr = useT();
  const switchChain = useSwitchChain();
  const [err, setErr] = useState<Alert | null>(null);
  const network = tr(`network.${BUILD.chainId}` as const);
  const onSwitch = () => {
    setErr(null);
    switchChain.mutate({ chainId: BUILD.chainId }, { onError: (e) => setErr(alertOf(errorKey(e))) });
  };
  return (
    <div className="network-guard">
      {err ? (
        <>
          <ErrorAlert k={err.k} vars={err.vars} />
          <button type="button" className="btn btn-secondary" onClick={onSwitch}>
            {tr('err.wrongNetwork.action', { network })}
          </button>
        </>
      ) : (
        <ErrorAlert k="wrongNetwork" vars={{ network }} onAction={onSwitch} />
      )}
    </div>
  );
}
