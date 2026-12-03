// Adds the new WBX to the wallet's list (the watched token is always BUILD.wbx), or shows its address in full, with the
// fake-token warning, to do it by hand.
import { useState } from 'react';
import { useWatchAsset } from 'wagmi';
import { BUILD } from '../build.ts';
import { useT } from '../i18n.ts';
import { Value } from './Address.tsx';

export function AddToken({ connected = true }: { connected?: boolean }) {
  const tr = useT();
  const [watch, setWatch] = useState<'done' | 'failed' | null>(null);
  const watchAsset = useWatchAsset();
  const add = () =>
    watchAsset.mutate(
      { type: 'ERC20', options: { address: BUILD.wbx, symbol: 'WBX', decimals: 18 } },
      { onSuccess: (ok) => setWatch(ok ? 'done' : 'failed'), onError: () => setWatch('failed') },
    );
  return (
    <section className="card add-token">
      <h2>{tr('success.addHeading')}</h2>
      {connected && (
        <>
          <p>{tr('success.addBody')}</p>
          <button type="button" className="btn btn-primary btn-send" onClick={add}>
            {tr('cta.watch')}
          </button>
          <p data-watch aria-live="polite">
            {watch === 'done' ? tr('watch.done') : watch ? tr('watch.failed', { address: BUILD.wbx }) : ''}
          </p>
        </>
      )}
      <details className="accordion" open={!connected}>
        <summary>{tr('success.manual')}</summary>
        <div>
          <p className="address-label">{tr('success.token')}</p>
          <Value chainId={BUILD.chainId} kind="address" value={BUILD.wbx} copy={tr('success.token')} />
          <p className="note">{tr('success.fakeTokens')}</p>
        </div>
      </details>
    </section>
  );
}
