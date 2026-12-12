// What the address holds (WEB-02): the balances list, collapsed on both screens that show it, and the eligibility alert
// as ErrorAlert props. LookupResult is the read-only answer for a pasted address. All text is rendered through React (no
// raw HTML), so shard or RPC data can never inject markup.
import { useContext } from 'react';
import type { Address } from 'viem';
import { BUILD } from '../build.ts';
import { useEligibility, useSnapshotDate, type Eligibility, type EligibilityState } from '../eligibility.ts';
import { formatAmount } from '../format.ts';
import { LangContext, useT } from '../i18n.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

export function useStateAlert(e: EligibilityState): Parameters<typeof ErrorAlert>[0] | null {
  const lang = useContext(LangContext);
  const date = useSnapshotDate(lang) ?? '';
  if (e.state === 'error') return { k: e.key, onAction: e.retry };
  if (e.state !== 'done' || e.result.kind === 'ok') return null;
  const { kind, cap, remaining } = e.result;
  return { k: kind, vars: { N: BUILD.snapshotBlock, date, cap: formatAmount(cap ?? 0n, lang), remaining: formatAmount(remaining, lang) } };
}

export function Balances({ account, r, mine }: { account: Address; r: Eligibility; mine: boolean }) {
  const tr = useT();
  const lang = useContext(LangContext);
  // Nothing was read for an address without a valid leaf: no row would be true.
  if (r.cap === undefined) return null;
  const rows = [
    ['panel.cap', r.cap],
    ['panel.claimed', r.claimed],
    ['panel.oldBalance', r.oldBalance],
    ['panel.claimable', r.claimable],
    ...(mine ? ([['panel.newBalance', r.newBalance]] as const) : []),
  ] as const;
  return (
    <details className="accordion">
      <summary>{tr('panel.details')}</summary>
      <div>
        <p className="address-label">{tr(mine ? 'panel.address' : 'panel.addressLookup')}</p>
        <p className="mono">{account}</p>
        <p className="hint">{tr(mine ? 'panel.addressHint' : 'panel.addressLookupHint')}</p>
        <dl className="kv">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{tr(k, { N: BUILD.snapshotBlock })}</dt>
              <dd>{formatAmount(v!, lang)}</dd>
            </div>
          ))}
        </dl>
        {r.kind === 'ok' && <p className="safe safe-read">{tr('proof.ok')}</p>}
      </div>
    </details>
  );
}

export function LookupResult({ account, onNext }: { account: Address; onNext(): void }) {
  const tr = useT();
  const lang = useContext(LangContext);
  const e = useEligibility(account);
  const alert = useStateAlert(e);
  const r = e.state === 'done' ? e.result : null;
  return (
    <section className="stack result" aria-label={tr('panel.addressLookup')}>
      <p aria-live="polite">{e.state === 'loading' ? tr(e.step === 'shard' ? 'loading.shard' : 'loading.reads') : ''}</p>
      {alert && <ErrorAlert {...alert} />}
      {r?.kind === 'ok' && (
        <div className="panel">
          <p className="address-label">{tr('lookup.result')}</p>
          <p>
            <span className="amount-display">{formatAmount(r.claimable!, lang)}</span> <span className="unit">WBX</span>
          </p>
          <p>{tr('panel.sameAmount')}</p>
          {r.shortfall && <p className="note">{tr('panel.shortfall')}</p>}
        </div>
      )}
      {r && <Balances account={account} r={r} mine={false} />}
      {r && (
        <button type="button" className="btn btn-secondary" onClick={onNext}>
          {tr('lookup.next')}
        </button>
      )}
    </section>
  );
}
