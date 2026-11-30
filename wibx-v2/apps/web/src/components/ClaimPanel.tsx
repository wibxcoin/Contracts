// Screen 2 (WEB-02, WEB-04, WEB-10). Both modes: the eligibility <dl>, the state alert, the shortfall note and the
// proof line; one alert under the h1: the read error or rootMismatch first, else `alert` (a wallet error), the flow's or the state's. Connected mode adds the
// new-balance row and, when eligibility is `ok`, the action (C-08): amount field + Máximo (default and Máximo = the
// full-precision claimable), the step list with the exact-approve note, what the wallet will show (WalletPreview),
// the irreversible summary (with the account in full) right above the migrate button, and the primary. Send gate: useClaim is enabled only on the build chain, with kind ok (proof verified
// against the on-chain root equal to BUILD.root) and a valid amount; the primary acts only in phase ready. Read-only
// mode (pasted address) always has the back link, plus the primary connect CTA only when the address can migrate (ok). All text is rendered through React
// (no raw HTML), so shard or RPC data can never inject markup.
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { formatUnits, type Address } from 'viem';
import { BUILD } from '../build.ts';
import { useClaim } from '../claim.ts';
import { useEligibility, useSnapshotDate, type Leaf } from '../eligibility.ts';
import { alertOf, type Alert } from '../errors.ts';
import { formatAmount, formatExact, parseAmount } from '../format.ts';
import { LangContext, useT } from '../i18n.ts';
import type { TxEntry } from '../txStore.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { useWrongNetwork } from './NetworkGuard.tsx';
import { WalletPreview } from './WalletPreview.tsx';

const NO_LEAF: Leaf = { cap: 0n, proof: [] };
// Contract-side amount errors are field errors, not alerts.
const FIELD = { amountZero: 'amount.zero', amountExceeds: 'amount.exceeds' } as const;

export function ClaimPanel({ account, readOnly, approved, onBack, onConnect, onSent, alert, autoFocus }: {
  account: Address;
  readOnly: boolean;
  approved?: bigint | null;
  onBack?: () => void;
  onConnect?: () => void;
  onSent?: (entry: TxEntry) => void;
  alert?: Alert | null;
  autoFocus?: boolean;
}) {
  const tr = useT();
  const lang = useContext(LangContext);
  const e = useEligibility(account);
  const date = useSnapshotDate(lang) ?? '';
  const wrong = useWrongNetwork();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (autoFocus) heading.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- mount only: focus follows a screen change, never a prop flip
  const amt = (x?: bigint | null) => formatAmount(x ?? 0n, lang);
  const done = e.state === 'done' ? e : null;
  const r = done?.result ?? null;
  const leaf = done?.leaf ?? NO_LEAF;

  // null text follows the full-precision claimable (the default, and what Máximo restores). Back from Screen 3 after an
  // approve, the field starts at that approved amount: resetting it to the maximum asked a partial migrator to approve
  // again, as if step 1 had not happened.
  const [text, setText] = useState<string | null>(approved ? formatUnits(approved, 18) : null);
  const claimable = r?.claimable ?? 0n;
  const value = text ?? formatUnits(claimable, 18);
  const parsed = parseAmount(value);
  const local = parsed === null ? 'amount.format' : parsed === 0n ? 'amount.zero' : parsed > claimable ? 'amount.exceeds' : null;
  const amount = local === null ? parsed : null;
  const claim = useClaim({
    account,
    leaf,
    amount,
    allowance: r?.allowance ?? 0n,
    claimed: r?.claimed ?? 0n,
    syncing: !!done?.fetching,
    approved,
    enabled: !readOnly && !wrong && r?.kind === 'ok' && local === null,
    onConfirmed: () => done?.refetch(),
    onSent: (entry) => onSent?.(entry),
  });
  const field = local ?? FIELD[claim.error?.key as keyof typeof FIELD] ?? null;
  const flow = claim.error && !(claim.error.key in FIELD) ? claim.error : null;
  const shown = amt(amount);
  // IN-01: the approve step and the irreversible summary state the exact amount burned; CTAs and the list truncate.
  const exact = formatExact(amount ?? 0n, lang);
  const atomic = claim.mode === 'atomic';
  const loading = claim.phase === 'simulating' ? tr('loading.simulate') : claim.phase === 'signing' || claim.phase === 'pending' ? tr('loading.signature') : '';
  // One alert per screen (08-02), in priority order. A read error (its retry is the only way back to data) and
  // rootMismatch (the integrity warning) always show. On the wrong network NetworkGuard shows its alert, so the
  // action-related ones are dropped; a read-only lookup keeps its eligibility alert (reads target the build chain).
  type Shown = Parameters<typeof ErrorAlert>[0];
  const stateAlert: Shown | null =
    e.state === 'error'
      ? { k: e.key, onAction: e.retry }
      : r && r.kind !== 'ok'
        ? { k: r.kind, vars: { N: BUILD.snapshotBlock, date, cap: amt(r.cap), remaining: amt(r.remaining) } }
        : null;
  const flowAlert: Shown | null = flow && {
    k: alertOf(flow).k,
    vars: { ...alertOf(flow).vars, allowance: amt(flow.allowance), amount: shown },
    onAction: flow.key === 'allowanceLow' ? () => setText(formatUnits(flow.allowance!, 18)) : undefined,
    onSecondary: claim.send,
  };
  const critical = e.state === 'error' || r?.kind === 'rootMismatch';
  const shownAlert = critical ? stateAlert : wrong ? (readOnly ? stateAlert : null) : (alert ?? flowAlert ?? stateAlert);
  const badge = claim.phase === 'signing' && (
    <span className="badge badge-awaiting">
      <span aria-hidden="true">…</span> {tr('status.awaiting')}
    </span>
  );

  return (
    <section className="card">
      <h1 ref={heading} className="screen-heading" tabIndex={-1}>
        {tr(readOnly ? 'panel.headingReadOnly' : 'panel.heading')}
      </h1>
      {shownAlert && <ErrorAlert {...shownAlert} />}
      <p className="address-label">{tr(readOnly ? 'panel.addressLookup' : 'panel.address')}</p>
      <p className="mono">{account}</p>
      <p className="hint">{tr(readOnly ? 'panel.addressLookupHint' : 'panel.addressHint')}</p>
      <p aria-live="polite">{e.state === 'loading' ? tr(e.step === 'shard' ? 'loading.shard' : 'loading.reads') : loading}</p>
      {r && r.kind !== 'notEligible' && (
        <>
          <dl>
            <dt>{tr('panel.cap', { N: BUILD.snapshotBlock })}</dt>
            <dd>{amt(r.cap)}</dd>
            <dt>{tr('panel.claimed')}</dt>
            <dd>{amt(r.claimed)}</dd>
            <dt>{tr('panel.oldBalance')}</dt>
            <dd>{amt(r.oldBalance)}</dd>
            <dt>{tr('panel.claimable')}</dt>
            <dd>
              <span className="amount-display">{amt(r.claimable)}</span> <span className="unit">WBX</span>
            </dd>
            {!readOnly && (
              <>
                <dt>{tr('panel.newBalance')}</dt>
                <dd>{amt(r.newBalance)}</dd>
              </>
            )}
          </dl>
          {r.shortfall && <p className="note">{tr('panel.shortfall')}</p>}
          {!readOnly && r.kind === 'ok' && (
            <>
              <div className="field">
                <label htmlFor={id}>{tr('amount.label')}</label>
                <input
                  id={id}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  value={value}
                  onChange={(ev) => setText(ev.target.value)}
                  aria-invalid={field !== null}
                  aria-describedby={field ? `${id}-error` : undefined}
                />
                <button type="button" className="btn btn-secondary" aria-label={tr('amount.maxAria')} disabled={wrong} onClick={() => setText(null)}>
                  {tr('amount.max')}
                </button>
                {field && (
                  <p className="field-error" id={`${id}-error`}>
                    {tr(field, { claimable: amt(claimable) })}
                  </p>
                )}
              </div>
              <h2>{tr('steps.heading')}</h2>
              <ol className="steps">
                {atomic ? (
                  <li className="step is-current">
                    {tr('steps.atomic')}
                    {badge}
                  </li>
                ) : (
                  <>
                    <li className={claim.approveDone ? 'step is-done' : 'step is-current'}>
                      {claim.approveDone ? (
                        <>
                          <span aria-hidden="true">✓</span> <span>{tr('steps.approveDone', { amount: shown })}</span>
                        </>
                      ) : (
                        <>
                          {tr('steps.approve', { amount: exact })}
                          {badge}
                        </>
                      )}
                    </li>
                    <li className={claim.approveDone ? 'step is-current' : 'step'}>
                      {tr('steps.migrate')}
                      {claim.approveDone && badge}
                    </li>
                  </>
                )}
              </ol>
              <p className="note">{tr('steps.exactNote')}</p>
            </>
          )}
          {r.kind === 'ok' && <p>{tr('proof.ok')}</p>}
          {!readOnly && r.kind === 'ok' && (
            <>
              {/* C2, C5: what the wallet will show for the next request (type, exact amount, the Migrator in full, the
                  estimated fee), above the irreversible summary and the button, to compare on the wallet or device screen. */}
              <WalletPreview
                account={account}
                kind={atomic ? 'atomic' : claim.step}
                amount={amount}
                exact={exact}
                leaf={leaf}
                enabled={!wrong && local === null}
              />
              {(atomic || claim.step === 'claim') && <p className="summary">{tr('confirm.migrate', { amount: exact, address: account })}</p>}
              <button type="button" className="btn btn-primary" disabled={claim.phase !== 'ready' || wrong || local !== null} onClick={claim.send}>
                {loading || tr(atomic ? 'cta.atomic' : claim.step === 'approve' ? 'cta.approve' : 'cta.migrate', { amount: shown })}
              </button>
            </>
          )}
        </>
      )}
      {readOnly && (
        <>
          {r?.kind === 'ok' && (
            <button type="button" className="btn btn-primary" onClick={onConnect}>
              {tr('cta.readOnly')}
            </button>
          )}
          <button type="button" className="link" onClick={onBack}>
            {tr('panel.lookupAnother')}
          </button>
        </>
      )}
    </section>
  );
}
