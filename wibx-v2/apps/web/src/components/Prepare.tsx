// Stage 1: the wallet (Ledger and Trezor open their two models), the "Antes de começar" checklist (it never blocks), why
// there are two confirmations, then the rehearsal or straight to the lookup. The choice only picks which real screens
// the rehearsal and the wallet preview show.
import type { Alert } from '../errors.ts';
import { useT, type Key } from '../i18n.ts';
import { BRANDS, logoOf, modelsOf, pickBrand, walletOf, type WalletId } from '../wallets.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { Journey, StageTag } from './Journey.tsx';
import { Icon, useHeadingFocus } from './ui.tsx';

type Check = { k: Key; body?: Key; brands?: readonly string[] };
const CHECKS: readonly Check[] = [
  { k: 'check.same', body: 'check.sameBody' },
  { k: 'check.eth', body: 'check.ethBody' },
  { k: 'check.time' },
  { k: 'check.device', brands: ['Ledger', 'Trezor'] },
  { k: 'check.blind', body: 'check.blindBody', brands: ['Ledger'] },
];

export function Prepare({ wallet, onWallet, checked, onChecked, onRehearse, onNext, onBack, alert, autoFocus }: {
  wallet: WalletId;
  onWallet(w: WalletId): void;
  checked: readonly Key[];
  onChecked(next: Key[]): void;
  onRehearse(): void;
  onNext(): void;
  onBack(): void;
  alert?: Alert | null;
  autoFocus?: boolean;
}) {
  const tr = useT();
  const heading = useHeadingFocus(autoFocus);
  const { brand } = walletOf(wallet);
  const list = CHECKS.filter((c) => !c.brands || c.brands.includes(brand));
  const done = list.filter((c) => checked.includes(c.k)).length;
  const toggle = (k: Key) => onChecked(checked.includes(k) ? checked.filter((x) => x !== k) : [...checked, k]);
  return (
    <div className="flow">
      <div className="flow-main">
        <div className="screen-head">
          <button type="button" className="link" onClick={onBack}>
            ← {tr('nav.back')}
          </button>
          <StageTag stage="prepare" />
          <h1 ref={heading} className="screen-heading" tabIndex={-1}>
            {tr('wallet.heading')}
          </h1>
          {alert && <ErrorAlert k={alert.k} vars={alert.vars} />}
          <p className="lead">{tr('wallet.intro')}</p>
        </div>
        <div className="stack">
          <div className="wallet-cards" role="group" aria-label={tr('wallet.group')}>
            {BRANDS.map((b) => {
              const on = b === brand;
              const models = modelsOf(b);
              const many = models.length > 1;
              return (
                <div key={b} className={on ? 'wallet-card is-on' : 'wallet-card'}>
                  <button type="button" className="wallet-pick" aria-pressed={on} aria-expanded={many ? on : undefined} onClick={() => onWallet(pickBrand(b, wallet))}>
                    <img src={logoOf(b)} alt="" width={44} height={44} />
                    <span>
                      <strong>{b}</strong>
                      <span className="hint">{tr(many ? 'wallet.models' : models[0]!.kind)}</span>
                    </span>
                    {many && <Icon name="down" />}
                  </button>
                  {on && many && (
                    <fieldset className="models">
                      <legend>{tr('wallet.which')}</legend>
                      {models.map((m) => (
                        <label key={m.id} className="model">
                          <input type="radio" name="model" checked={m.id === wallet} onChange={() => onWallet(m.id)} />
                          <span>
                            <strong>{m.model}</strong>
                            <span className="hint">{tr(m.kind)}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>
          <p className="hint">{tr('wallet.hardware')}</p>
        </div>
        <section className="card">
          <div className="actions spread">
            <h2>{tr('check.heading')}</h2>
            <span className="safe safe-read" aria-live="polite">
              {tr('check.count', { n: String(done), total: String(list.length) })}
            </span>
          </div>
          <progress value={done} max={list.length} aria-label={tr('check.heading')} />
          <div className="checks">
            {list.map((c) => (
              <label key={c.k} className="check">
                <input type="checkbox" checked={checked.includes(c.k)} onChange={() => toggle(c.k)} />
                <span>
                  <strong>{tr(c.k)}</strong>
                  {c.body && <span className="hint">{tr(c.body)}</span>}
                </span>
              </label>
            ))}
          </div>
          <p className="hint">{tr('check.missing')}</p>
        </section>
        <details className="accordion" open>
          <summary>{tr('two.heading')}</summary>
          <div>
            <div className="term-row">
              <span className="safe safe-sign">1 · {tr('stage.approve')}</span>
              <p>{tr('two.approve')}</p>
            </div>
            <div className="term-row">
              <span className="safe safe-final">2 · {tr('stage.migrate')}</span>
              <p>{tr('two.migrate')}</p>
            </div>
            <p className="is-warning">{tr('two.final')}</p>
          </div>
        </details>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={onRehearse}>
            <Icon name="play" />
            {tr('wallet.rehearse', { wallet: brand })}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onNext}>
            {tr('wallet.skip')}
          </button>
        </div>
      </div>
      <aside className="flow-side">
        <Journey stage="prepare" />
        <p className="panel hint">{tr('triage.siteDate')}</p>
      </aside>
    </div>
  );
}
