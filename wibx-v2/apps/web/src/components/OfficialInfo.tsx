// WEB-12: the official addresses (OfficialAddresses, shared with /verificar/) plus the live on-chain root check, the
// snapshot block date and the link to /verificar/. Collapsed by default, except the root check: a mismatch ("Não
// assine nada") must never be hidden.
import { useContext } from 'react';
import { useRootCheck, useSnapshotDate } from '../eligibility.ts';
import { LangContext, useT, type Key } from '../i18n.ts';
import { VERIFY_PATH } from '../site.ts';
import { OfficialAddresses } from './OfficialAddresses.tsx';

const CHECK: Record<ReturnType<typeof useRootCheck>['status'], Key> = {
  pending: 'loading.proof',
  error: 'err.rpcFailed.title',
  ok: 'info.rootOk',
  bad: 'info.rootBad',
};

// On every screen, whatever is open: only when the page's root differs from the contract's.
export function RootWarning() {
  const tr = useT();
  return useRootCheck().status === 'bad' ? (
    <p role="alert" className="root-warning">
      {tr('info.rootBad')}
    </p>
  ) : null;
}

export function OfficialInfo() {
  const tr = useT();
  const check = useRootCheck();
  const date = useSnapshotDate(useContext(LangContext));
  return (
    <section className="official">
      <details className="fold">
        <summary>
          <h2>{tr('info.heading')}</h2>
        </summary>
        <div>
          <p>{tr('info.intro')}</p>
          <p>
            <a className="link" href={VERIFY_PATH}>
              {tr('info.verifyLink')}
            </a>
          </p>
          <OfficialAddresses date={date} />
        </div>
      </details>
      <p aria-live="polite">{tr(CHECK[check.status])}</p>
    </section>
  );
}
