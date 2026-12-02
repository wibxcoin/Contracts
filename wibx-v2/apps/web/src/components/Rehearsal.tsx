// The rehearsal: the steps of the chosen wallet (rehearsal.ts), one at a time, with every screen that shows up on the
// page, in MetaMask or on the device (test values), then "Se algo der errado". Nothing here touches a wallet or the
// chain. App keeps the screen it was opened from mounted underneath, so a typed amount or a request in the wallet survives.
import { useState } from 'react';
import { useT } from '../i18n.ts';
import { REHEARSAL, stepAt, TROUBLE, type Request } from '../rehearsal.ts';
import { BRANDS, guideImg, logoOf, modelsOf, pickBrand, walletOf, type WalletId } from '../wallets.ts';
import { StageTag } from './Journey.tsx';
import { Callout, Icon, Safe, useHeadingFocus } from './ui.tsx';

export function WalletTabs({ label, wallet, onWallet }: { label: string; wallet: WalletId; onWallet(w: WalletId): void }) {
  const { brand } = walletOf(wallet);
  const models = modelsOf(brand);
  return (
    <div className="tabs" role="group" aria-label={label}>
      {BRANDS.map((b) => (
        <button key={b} type="button" className="tab" aria-pressed={b === brand} onClick={() => onWallet(pickBrand(b, wallet))}>
          <img src={logoOf(b)} alt="" width={22} height={22} />
          {b}
        </button>
      ))}
      {models.length > 1 &&
        models.map((m) => (
          <button key={m.id} type="button" className="tab" aria-pressed={m.id === wallet} onClick={() => onWallet(m.id)}>
            {m.model}
          </button>
        ))}
    </div>
  );
}

export function Shot({ src, alt, caption, kind }: { src: string; alt: string; caption: string; kind?: 'device' | 'page' }) {
  return (
    <figure className={kind ? `shot is-${kind}` : 'shot'}>
      <img src={guideImg(src)} alt={alt} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export function Rehearsal({ wallet, onWallet, start, back, onBack, onReady }: {
  wallet: WalletId;
  onWallet(w: WalletId): void;
  start?: Request; // the wallet request to open at
  back: string;
  onBack(): void;
  onReady?: () => void; // absent when opened from a connected panel: the last step then returns to it
}) {
  const tr = useT();
  const heading = useHeadingFocus(true);
  const [i, setI] = useState(() => stepAt(wallet, start));
  const steps = REHEARSAL[wallet];
  const s = steps[i]!;
  const w = walletOf(wallet);
  const device = w.brand !== 'MetaMask';
  const last = i === steps.length - 1;
  // Each wallet has its own steps: another one opens at the same request, else at its first step.
  const pick = (next: WalletId) => {
    if (next === wallet) return;
    setI(stepAt(next, s.request));
    onWallet(next);
  };
  return (
    <div className="page">
      <div className="screen-head">
        <button type="button" className="link" onClick={onBack}>
          ← {back}
        </button>
        <StageTag stage="prepare" detail="stage.rehearsal" />
        <h1 ref={heading} className="screen-heading" tabIndex={-1}>
          {tr('reh.heading')}
        </h1>
        <p className="lead">{tr('reh.intro')}</p>
        <WalletTabs label={tr('reh.tabs')} wallet={wallet} onWallet={pick} />
      </div>
      {device && (
        <Callout tone="info" icon="device" title={tr('reh.hardwareTitle')}>
          <p>{tr('reh.hardware')}</p>
          <button type="button" className="link" onClick={() => pick('metamask')}>
            {tr('reh.seeMetaMask')}
          </button>
        </Callout>
      )}
      <div className="rehearsal">
        <ol className="card rail rehearsal-list" aria-label={tr('reh.steps')}>
          {steps.map((x, k) => (
            <li key={x.title} className={k < i ? 'is-done' : k === i ? 'is-now' : undefined}>
              <button type="button" className="rehearsal-step" aria-current={k === i ? 'step' : undefined} onClick={() => setI(k)}>
                <span className="dot" aria-hidden="true">
                  {k + 1}
                </span>
                <span>
                  <span className="rail-title">{tr(x.title)}</span> <Safe k={x.safe} />
                </span>
              </button>
            </li>
          ))}
        </ol>
        <section className="card" aria-live="polite">
          <div className="actions spread">
            <p className="eyebrow">{tr('reh.count', { n: String(i + 1), total: String(steps.length) })}</p>
            <Safe k={s.safe} />
          </div>
          <h2>{tr(s.title)}</h2>
          {s.body && <p className="lead">{tr(s.body)}</p>}
          <div className="two-up">
            <div className="checks">
              {s.notes?.map(([tone, title, body]) => (
                <Callout key={body} tone={tone} title={tr(title)}>
                  <p>{tr(body)}</p>
                </Callout>
              ))}
              <p className="panel">
                <strong>{tr('reh.cancel')}</strong> {tr('err.rejected.body')}
              </p>
            </div>
            {(s.page || s.metamask) && (
              <div className="shots">
                {s.page && <Shot kind="page" src={`pagina/${s.page[0]}.png`} alt={tr(s.page[1])} caption={tr('reh.shotPage')} />}
                {s.metamask && <Shot src={`metamask/${s.metamask[0]}.png`} alt={tr(s.metamask[1], s.metamask[2])} caption={tr('reh.shot')} />}
              </div>
            )}
          </div>
          {s.device && (
            <div className="stack">
              <div className={w.kind === 'wallet.touch' ? 'device-shots is-touch' : 'device-shots'}>
                {s.device.map(([file, words, caption]) => (
                  <Shot key={file} kind="device" src={`${wallet}/${file}.png`} alt={words} caption={tr(caption)} />
                ))}
              </div>
              <p className="hint">{tr('reh.shotDevice')}</p>
            </div>
          )}
          <hr className="divider" />
          <div className="actions spread">
            <button type="button" className="btn btn-secondary" disabled={i === 0} onClick={() => setI(i - 1)}>
              ← {tr('reh.prev')}
            </button>
            {last ? (
              <button type="button" className="btn btn-primary" onClick={onReady ?? onBack}>
                {onReady ? tr('reh.ready') : back}
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setI(i + 1)}>
                {tr('reh.next')}
                <Icon name="arrow" />
              </button>
            )}
          </div>
        </section>
      </div>
      <section className="stack">
        <h2>{tr('trouble.heading')}</h2>
        {TROUBLE.map(([q, a]) => (
          <details key={q} className="accordion">
            <summary>{tr(q)}</summary>
            <div>
              <p>{tr(a)}</p>
            </div>
          </details>
        ))}
      </section>
      <p className="hint">{tr('reh.testNote')}</p>
    </div>
  );
}
