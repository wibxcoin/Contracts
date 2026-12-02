// Screen 2 (WEB-02, WEB-04, WEB-10): stage 2 for a pasted address, stages 4 and 5 for the connected wallet, with the
// journey rail beside it. Both modes: the eligibility <dl>, the state alert, the shortfall note and the
// proof line; one alert under the h1: the read error or rootMismatch first, else `alert` (a wallet error), the flow's or the state's. Connected mode adds the
// new-balance row and, when eligibility is `ok`, the action (C-08): amount field + Máximo (default and Máximo = the
// full-precision claimable), the step list with the exact-approve note, what the wallet will show (WalletPreview),
// the irreversible summary (with the account in full) and its "Entendi" box right above the migrate button, and the
// primary, which the soft gates also hold (the three "Vou conferir" boxes before an approval). Send gate: useClaim is enabled only on the build chain, with kind ok (proof verified
// against the on-chain root equal to BUILD.root) and a valid amount; the primary acts only in phase ready. Read-only
// mode (pasted address) always has the back link, plus the primary connect CTA only when the address can migrate (ok). All text is rendered through React
// (no raw HTML), so shard or RPC data can never inject markup.
import { useContext, useId, useState } from 'react';
import { formatUnits, type Address } from 'viem';
import { BUILD } from '../build.ts';
import { useClaim } from '../claim.ts';
import { useEligibility, useSnapshotDate, type Leaf } from '../eligibility.ts';
import { alertOf, type Alert } from '../errors.ts';
import { formatAmount, formatExact, parseAmount } from '../format.ts';
import { LangContext, useT } from '../i18n.ts';
import type { TxEntry } from '../txStore.ts';
import type { WalletId } from '../wallets.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { Journey, StageTag, type Stage } from './Journey.tsx';
import { useWrongNetwork } from './NetworkGuard.tsx';
import { NeverAsks } from './Trust.tsx';
import { Callout, Icon, useHeadingFocus } from './ui.tsx';
import { GATE, WalletPreview, type GateKey } from './WalletPreview.tsx';

const NO_LEAF: Leaf = { cap: 0n, proof: [] };
// Contract-side amount errors are field errors, not alerts.
const FIELD = { amountZero: 'amount.zero', amountExceeds: 'amount.exceeds' } as const;

export function ClaimPanel({ account, readOnly, approved, onBack, onConnect, onSent, wallet: preferred = 'metamask', onWallet: onPrefer, prepared, onRehearse, alert, autoFocus }: {
  account: Address;
  readOnly: boolean;
  approved?: bigint | null;
  onBack?: () => void;
  onConnect?: () => void;
  onSent?: (entry: TxEntry) => void;
  wallet?: WalletId;
  onWallet?: (w: WalletId) => void;
  prepared?: string;
  onRehearse?: (request: 'approve' | 'claim') => void;
  alert?: Alert | null;
  autoFocus?: boolean;
}) {
  const tr = useT();
  const lang = useContext(LangContext);
  const e = useEligibility(account);
  const date = useSnapshotDate(lang) ?? '';
  const wrong = useWrongNetwork();
  const id = useId();
  const heading = useHeadingFocus(autoFocus);
  const [wallet, setWallet] = useState(preferred);
  const onWallet = (w: WalletId) => {
    setWallet(w);
    onPrefer?.(w);
  };
  const [checks, setChecks] = useState<readonly GateKey[]>([]);
  const [ack, setAck] = useState<string | null>(null);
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

  const kind = atomic ? 'atomic' : claim.step;
  const ok = !readOnly && r?.kind === 'ok';
  const calm = ok && kind === 'approve'; // the approve step moves nothing
  // The soft gates (display only, never a security check): the three "Vou conferir" boxes before an approval, the
  // "Entendi" box before anything irreversible, bound to the exact amount it was ticked for.
  const left = kind === 'claim' ? 0 : GATE.length - checks.length;
  const open = left === 0 && (kind === 'approve' || ack === exact);
  const toggle = (k: GateKey) => setChecks((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));
  const stage: Stage = readOnly ? 'lookup' : ok ? (kind === 'claim' ? 'migrate' : 'approve') : r?.kind === 'alreadyClaimed' ? 'done' : 'connect';

  return (
    <div className="flow">
      <div className="flow-main">
        <div className="screen-head">
          {ok && !atomic ? <StageTag stage={stage} detail={kind === 'claim' ? 'stage.two' : 'stage.one'} /> : <StageTag stage={stage} safe={atomic && ok ? 'safe.final' : stage === 'done' ? null : undefined} />}
          <h1 ref={heading} className="screen-heading" tabIndex={-1}>
            {tr(readOnly ? 'panel.headingReadOnly' : 'panel.heading')}
          </h1>
          {shownAlert && <ErrorAlert {...shownAlert} />}
        </div>
        {ok && (
          <section className="steps-block">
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
          </section>
        )}
        <section className="card">
          <div>
            <p className="address-label">{tr(readOnly ? 'panel.addressLookup' : 'panel.address')}</p>
            <p className="mono">{account}</p>
            <p className="hint">{tr(readOnly ? 'panel.addressLookupHint' : 'panel.addressHint')}</p>
          </div>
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
                <dt className="is-key">{tr('panel.claimable')}</dt>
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
              {r.kind === 'ok' && <p className="hint">{tr('panel.sameAmount')}</p>}
              {r.shortfall && <p className="note">{tr('panel.shortfall')}</p>}
              {ok && (
                <div className="field">
                  <label htmlFor={id}>{tr('amount.label')}</label>
                  <div className="amount-row">
                    <input
                      id={id}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      spellCheck={false}
                      value={value}
                      onChange={(ev) => setText(ev.target.value)}
                      aria-invalid={field !== null}
                      aria-describedby={field ? `${id}-hint ${id}-error` : `${id}-hint`}
                    />
                    <button type="button" className="btn btn-secondary" aria-label={tr('amount.maxAria')} disabled={wrong} onClick={() => setText(null)}>
                      {tr('amount.max')}
                    </button>
                  </div>
                  {field && (
                    <p className="field-error" id={`${id}-error`}>
                      {tr(field, { claimable: amt(claimable) })}
                    </p>
                  )}
                  <p className="hint" id={`${id}-hint`}>
                    {tr('amount.partial')}
                  </p>
                </div>
              )}
              {r.kind === 'ok' && <p className="safe safe-read">{tr('proof.ok')}</p>}
            </>
          )}
          {readOnly && r?.kind === 'ok' && (
            <Callout tone="info" title={tr('connect.heading')}>
              <p>{`${tr('connect.hint')} ${tr('connect.review')}`}</p>
            </Callout>
          )}
          {readOnly && (
            <div className="actions">
              {r?.kind === 'ok' && (
                <button type="button" className="btn btn-primary" onClick={onConnect}>
                  {tr('cta.readOnly')}
                </button>
              )}
              <button type="button" className="link" onClick={onBack}>
                {tr('panel.lookupAnother')}
              </button>
            </div>
          )}
        </section>
        {ok && (
          <>
            {calm ? (
              <Callout tone="ok" title={tr('calm.title')}>
                <p>{tr('calm.body', { amount: exact })}</p>
              </Callout>
            ) : (
              amount !== null && (
                <section className="card">
                  <h2>{tr('balances.heading')}</h2>
                  {/* An `ok` result always carries both balances (eligibility.ts). */}
                  <div className="balances">
                    <div className="panel">
                      <strong>{tr('balances.old')}</strong>
                      <span className="amount-display">{`${amt(r.oldBalance)} → ${amt(r.oldBalance! - amount)}`}</span>
                      <span className="hint">{tr('balances.oldNote')}</span>
                    </div>
                    <Icon name="arrow" size={32} />
                    <div className="panel balance-new">
                      <strong>{tr('balances.new')}</strong>
                      <span className="amount-display">{`${amt(r.newBalance)} → ${amt(r.newBalance! + amount)}`}</span>
                      <span className="hint">{tr('balances.newNote')}</span>
                    </div>
                  </div>
                </section>
              )
            )}
            {/* What the wallet will show for the next request (type, exact amount, the Migrator in full, the
                estimated fee), above the irreversible summary and the button, to compare on the wallet or device screen. */}
            <WalletPreview
              account={account}
              kind={kind}
              amount={amount}
              exact={exact}
              leaf={leaf}
              enabled={!wrong && local === null}
              wallet={wallet}
              onWallet={onWallet}
              checks={checks}
              onCheck={toggle}
            />
            <section className={calm ? 'send' : 'send final'}>
              {!calm && (
                <>
                  <p className="summary">{tr('confirm.migrate', { amount: exact, address: account })}</p>
                  <label className="check">
                    <input type="checkbox" checked={ack === exact} onChange={() => setAck(ack === exact ? null : exact)} />
                    <strong>{tr('gate.ack')}</strong>
                  </label>
                </>
              )}
              <button type="button" className="btn btn-primary btn-send" disabled={claim.phase !== 'ready' || wrong || local !== null || !open} aria-describedby={`${id}-gate`} onClick={claim.send}>
                {loading || tr(atomic ? 'cta.atomic' : claim.step === 'approve' ? 'cta.approve' : 'cta.migrate', { amount: shown })}
              </button>
              <p className="hint" id={`${id}-gate`} aria-live="polite">
                {claim.phase === 'signing' ? tr(kind === 'claim' ? 'sign.migrate' : 'sign.approve') : left > 0 ? tr('gate.left', { n: String(left) }) : open ? tr('gate.ready') : ''}
              </p>
            </section>
          </>
        )}
      </div>
      <aside className="flow-side">
        <Journey stage={stage} prepared={prepared} onRehearse={onRehearse && (() => onRehearse(kind === 'claim' ? 'claim' : 'approve'))} />
        {ok && kind === 'claim' && (
          <div className="panel">
            <strong>{tr('pause.title')}</strong>
            <p className="hint">{tr('pause.body')}</p>
          </div>
        )}
        {!readOnly && <NeverAsks />}
      </aside>
    </div>
  );
}
