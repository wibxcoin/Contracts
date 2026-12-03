// Screen 2, the connected wallet (WEB-02, WEB-04, WEB-10), in two steps so each screen asks for one thing: `amount` (how
// much; its button never opens the wallet) and `confirm` (one wallet request: approve, migrate, or both in atomic mode),
// with what the wallet will show (WalletPreview), the irreversible summary (with the account in full) and its "Entendi"
// box right above the migrate button, and the primary, which the soft gates also hold (the three "Vou conferir" boxes
// before an approval). Send gate: useClaim is enabled only on the build chain, with kind ok (proof verified against the
// on-chain root equal to BUILD.root) and a valid amount; the primary acts only in phase ready.
// One alert at a time: a read error or rootMismatch first, else `alert` (a wallet error), the flow's or the state's. What
// the person can just retry shows above the button, with everything ticked kept; the rest takes the screen.
// `text` null = no amount chosen yet: the confirm step then falls back to the amount step, and an approval already on the
// chain (the page was closed after it) offers to go straight to the second confirmation.
import { useContext, useId, useState } from 'react';
import { formatUnits, type Address } from 'viem';
import { BUILD } from '../build.ts';
import { useClaim } from '../claim.ts';
import { useEligibility, type Leaf } from '../eligibility.ts';
import { alertOf, type Alert } from '../errors.ts';
import { formatAmount, formatExact, parseAmount } from '../format.ts';
import { LangContext, useT, type ErrorKey } from '../i18n.ts';
import type { TxEntry } from '../txStore.ts';
import type { WalletId } from '../wallets.ts';
import { AddToken } from './AddToken.tsx';
import { Balances, useStateAlert } from './Balances.tsx';
import { ErrorAlert } from './ErrorAlert.tsx';
import { ModeBand } from './Mode.tsx';
import { useWrongNetwork } from './NetworkGuard.tsx';
import { Icon } from './ui.tsx';
import { GATE, WalletPreview, type GateKey } from './WalletPreview.tsx';

const NO_LEAF: Leaf = { cap: 0n, proof: [] };
// Contract-side amount errors are field errors, not alerts.
const FIELD = { amountZero: 'amount.zero', amountExceeds: 'amount.exceeds' } as const;
// Wallet and flow errors that need a screen of their own; the others are retried from where the person is.
const FULL: readonly ErrorKey[] = ['notEligible', 'blocked', 'noOldBalance', 'alreadyClaimed', 'rootMismatch', 'disconnected', 'allowanceLow', 'shardFailed'];

export function ClaimPanel({ account, approved = null, step, onStep, onSent, onReconnect, onLookup, wallet, onWallet, alert }: {
  account: Address;
  approved?: bigint | null;
  step: 'amount' | 'confirm';
  onStep(s: 'amount' | 'confirm'): void;
  onSent(entry: TxEntry): void;
  onReconnect(): void;
  onLookup(): void;
  wallet: WalletId;
  onWallet(w: WalletId): void;
  alert?: Alert | null;
}) {
  const tr = useT();
  const lang = useContext(LangContext);
  const e = useEligibility(account);
  const stateAlert = useStateAlert(e);
  const wrong = useWrongNetwork();
  const id = useId();
  const [checks, setChecks] = useState<readonly GateKey[]>([]);
  const [ack, setAck] = useState<string | null>(null);
  // "Aprovar de novo" after the wallet lowered the approval: back to the checks, never straight to the wallet.
  const [again, setAgain] = useState(false);
  const amt = (x?: bigint | null) => formatAmount(x ?? 0n, lang);
  const done = e.state === 'done' ? e : null;
  const r = done?.result ?? null;
  const leaf = done?.leaf ?? NO_LEAF;

  // Back from Screen 3 after an approve, the field starts at that approved amount: resetting it to the maximum asked a
  // partial migrator to approve again, as if the first confirmation had not happened.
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
    enabled: !wrong && r?.kind === 'ok' && local === null,
    onConfirmed: () => done?.refetch(),
    onSent,
  });
  const field = local ?? FIELD[claim.error?.key as keyof typeof FIELD] ?? null;
  const flow = claim.error && !(claim.error.key in FIELD) && !(again && claim.error.key === 'allowanceLow') ? claim.error : null;
  const shown = amt(amount);
  // IN-01: the approve step and the irreversible summary state the exact amount burned; titles and buttons truncate.
  const exact = formatExact(amount ?? 0n, lang);
  const atomic = claim.mode === 'atomic';
  const kind = atomic ? 'atomic' : claim.step;
  const ok = r?.kind === 'ok';

  // A read error (its retry is the only way back to data) and rootMismatch (the integrity warning) always show. On the
  // wrong network NetworkGuard shows its alert, so the others are dropped.
  type Shown = Parameters<typeof ErrorAlert>[0];
  const flowAlert: Shown | null = flow && {
    k: alertOf(flow).k,
    vars: { ...alertOf(flow).vars, allowance: amt(flow.allowance), amount: shown },
    onAction: flow.key === 'allowanceLow' ? () => setText(formatUnits(flow.allowance!, 18)) : flow.key === 'disconnected' ? onReconnect : undefined,
    onSecondary: () => {
      setAgain(true);
      setChecks([]);
    },
  };
  const walletAlert: Shown | null = alert ? { ...alert, onAction: alert.k === 'disconnected' ? onReconnect : undefined } : null;
  const critical = e.state === 'error' || r?.kind === 'rootMismatch';
  const shownAlert = critical ? stateAlert : wrong ? null : (walletAlert ?? flowAlert ?? stateAlert);
  // Without an `ok` state there is no screen to show it on: it takes this one.
  const full = shownAlert && (!ok || FULL.includes(shownAlert.k)) ? shownAlert : null;
  const inline = full ? null : shownAlert;

  // The soft gates (display only, never a security check): the three "Vou conferir" boxes before an approval, the
  // "Entendi" box before anything irreversible, bound to the exact amount it was ticked for.
  const left = kind === 'claim' ? 0 : GATE.length - checks.length;
  const open = left === 0 && (kind === 'approve' || ack === exact);
  const toggle = (k: GateKey) => setChecks((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));
  const loading = claim.phase === 'simulating' ? tr('loading.simulate') : claim.phase === 'signing' || claim.phase === 'pending' ? tr('loading.signature') : '';
  const pending = claim.phase === 'signing' || claim.phase === 'pending';
  const confirm = ok && step === 'confirm' && text !== null && local === null;
  const resume = ok && text === null && r.allowance! > 0n && !wrong;
  const ready = r?.allowance! < claimable ? r?.allowance! : claimable; // what an approval already on the chain covers
  const choose = (x: bigint) => {
    setText(formatUnits(x, 18));
    onStep('confirm');
  };

  if (full)
    return (
      <div className="page">
        <ModeBand mode="real" at={full.k === 'alreadyClaimed' ? 3 : 1} />
        <ErrorAlert {...full} full />
        {full.k === 'alreadyClaimed' && <AddToken />}
        {(full.k === 'notEligible' || full.k === 'noOldBalance') && (
          <button type="button" className="btn btn-secondary is-start" onClick={onLookup}>
            {tr('panel.lookupAnother')}
          </button>
        )}
        {r && <Balances account={account} r={r} mine />}
      </div>
    );
  return (
    <div className="page">
      <ModeBand mode="real" at={(confirm && kind === 'claim') || resume ? 2 : 1} />
      {resume ? (
        <>
          <div className="screen-head">
            <span className="safe safe-read">{tr('resume.chip')}</span>
            <h1 className="screen-heading" tabIndex={-1}>
              {tr('resume.heading', { amount: amt(ready) })}
            </h1>
            <p className="lead">{tr('resume.body')}</p>
          </div>
          <div className="actions">
            <button type="button" className="btn btn-primary btn-send" onClick={() => choose(ready)}>
              {tr('next.cta')}
            </button>
            <button type="button" className="link" onClick={() => setText(formatUnits(claimable, 18))}>
              {tr('resume.other')}
            </button>
          </div>
          <details className="accordion">
            <summary>{tr('err.more')}</summary>
            <div>
              <p>{tr('resume.more')}</p>
            </div>
          </details>
        </>
      ) : !confirm ? (
        <>
          <div className="screen-head">
            <h1 className="screen-heading" tabIndex={-1}>
              {ok ? tr('panel.canMigrate', { amount: amt(claimable) }) : tr('panel.heading')}
            </h1>
            <p aria-live="polite">{e.state === 'loading' ? tr(e.step === 'shard' ? 'loading.shard' : 'loading.reads') : ''}</p>
            {ok && (
              <p className="lead" id={`${id}-hint`}>
                {tr('amount.partial')}
              </p>
            )}
            {r?.shortfall && <p className="note">{tr('panel.shortfall')}</p>}
          </div>
          {ok && (
            <section className="card">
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
                  <button type="button" className="btn btn-secondary" aria-label={tr('amount.maxAria')} disabled={wrong} onClick={() => setText(formatUnits(claimable, 18))}>
                    {tr('amount.max')}
                  </button>
                </div>
                {field && (
                  <p className="field-error" id={`${id}-error`}>
                    {tr(field, { claimable: amt(claimable) })}
                  </p>
                )}
              </div>
              <p>{tr('panel.sameAmount')}</p>
            </section>
          )}
          {r && <Balances account={account} r={r} mine />}
          {ok && (
            <section className="send">
              {inline && <ErrorAlert {...inline} />}
              <button type="button" className="btn btn-primary btn-send" disabled={wrong || field !== null} onClick={() => choose(amount!)}>
                {tr('amount.next', { amount: shown })}
              </button>
              <p className="hint">{tr('amount.nextHint')}</p>
            </section>
          )}
        </>
      ) : (
        <>
          <div className="screen-head">
            <button type="button" className="link" disabled={pending} onClick={() => onStep('amount')}>
              ← {tr('amount.change')}
            </button>
            <p className="eyebrow">{tr(kind === 'claim' ? 'stage.two' : atomic ? 'stage.only' : 'stage.one')}</p>
            <h1 className="screen-heading" tabIndex={-1}>
              {tr(atomic ? 'cta.atomic' : kind === 'claim' ? 'cta.migrate' : 'cta.approve', { amount: shown })}
            </h1>
            {kind !== 'claim' && <p className="lead">{atomic ? tr('steps.atomic') : tr('calm.body', { amount: exact })}</p>}
          </div>
          {kind !== 'approve' && (
            <section className="balances" aria-label={tr('balances.heading')}>
              {/* An `ok` result always carries both balances (eligibility.ts). */}
              <div className="panel">
                <strong>{tr('balances.old')}</strong>
                <span className="amount-display">{`${amt(r.oldBalance)} → ${amt(r.oldBalance! - amount!)}`}</span>
                <span className="hint">{tr('balances.oldNote')}</span>
              </div>
              <Icon name="arrow" size={32} />
              <div className="panel balance-new">
                <strong>{tr('balances.new')}</strong>
                <span className="amount-display">{`${amt(r.newBalance)} → ${amt(r.newBalance! + amount!)}`}</span>
                <span className="hint">{tr('balances.newNote')}</span>
              </div>
            </section>
          )}
          <WalletPreview account={account} kind={kind} amount={amount!} exact={exact} leaf={leaf} enabled={!wrong} wallet={wallet} onWallet={onWallet} checks={checks} onCheck={toggle} />
          <section className={kind === 'approve' ? 'send' : 'send final'}>
            {kind !== 'approve' && (
              <>
                <p className="summary">{tr('confirm.migrate', { amount: exact, address: account })}</p>
                <label className="check">
                  <input type="checkbox" checked={ack === exact} onChange={() => setAck(ack === exact ? null : exact)} />
                  <strong>{tr('gate.ack')}</strong>
                </label>
              </>
            )}
            {inline && <ErrorAlert {...inline} />}
            <button type="button" className="btn btn-primary btn-send" disabled={claim.phase !== 'ready' || wrong || !open} aria-describedby={`${id}-gate`} onClick={claim.send}>
              {loading || tr(atomic ? 'cta.atomic' : kind === 'claim' ? 'cta.migrate' : 'cta.approve', { amount: shown })}
            </button>
            <p className="hint" id={`${id}-gate`} aria-live="polite">
              {claim.phase === 'signing' ? tr(kind === 'claim' ? 'sign.migrate' : 'sign.approve') : left > 0 ? tr('gate.left', { n: String(left) }) : open ? tr('gate.ready') : ''}
            </p>
          </section>
        </>
      )}
    </div>
  );
}
