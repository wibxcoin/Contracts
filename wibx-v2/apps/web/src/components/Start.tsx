// The start screen: the h1 and any alert, the 1:1 note and until when this site stays online (what ends on that date is
// the site, never the migration), the triage question (an exchange customer gets the warning and stops there; a
// self-custody holder goes on to the wallet choice) and the map of the six stages. Nothing here connects a wallet.
import { useState } from 'react';
import { BUILD } from '../build.ts';
import type { Alert } from '../errors.ts';
import { useT } from '../i18n.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { STAGES } from './Journey.tsx';
import { ExchangeNotice } from './Triage.tsx';
import { Callout, Icon, Safe, useHeadingFocus } from './ui.tsx';

const WHERE = [
  ['exchange', 'triage.exchange', 'triage.exchangeExample'],
  ['wallet', 'triage.self', 'triage.selfExample'],
] as const;

export function Start({ onNext, alert, autoFocus }: { onNext(): void; alert?: Alert | null; autoFocus?: boolean }) {
  const tr = useT();
  const heading = useHeadingFocus(autoFocus);
  const [where, setWhere] = useState<(typeof WHERE)[number][0] | null>(null);
  return (
    <div className="start">
      <section className="hero">
        <div className="screen-head">
          <p className="eyebrow">{tr('start.eyebrow')}</p>
          <h1 ref={heading} className="screen-heading" tabIndex={-1}>
            {tr('empty.heading')}
          </h1>
          {alert && <ErrorAlert k={alert.k} vars={alert.vars} />}
          <p className="lead">{tr('empty.body', { N: BUILD.snapshotBlock })}</p>
          <p className="badges">
            <span className="safe safe-read">{tr('start.badgeDate')}</span>
            <span className="safe safe-read">{tr('start.badgeOne')}</span>
            <span className="safe safe-read">{tr('start.badgeSame')}</span>
          </p>
          <p>{tr('triage.siteDate')}</p>
          <details className="accordion">
            <summary>{tr('after.heading')}</summary>
            <div>
              <p>{tr('after.contract')}</p>
              <p>{tr('after.skills')}</p>
              <p className="is-warning">{tr('after.beware')}</p>
            </div>
          </details>
        </div>
        <div className="card triage">
          <p className="eyebrow">{tr('triage.eyebrow')}</p>
          <h2>{tr('triage.question')}</h2>
          <div className="choices">
            {WHERE.map(([k, title, example]) => (
              <button key={k} type="button" className="choice" aria-pressed={where === k} onClick={() => setWhere(k)}>
                <Icon name={k} size={26} />
                <strong>{tr(title)}</strong>
                <span>{tr(example)}</span>
              </button>
            ))}
          </div>
          <div aria-live="polite" className="stack">
            {where === null && <p className="hint">{tr('triage.pick')}</p>}
            {where === 'exchange' && <ExchangeNotice />}
            {where === 'wallet' && (
              <>
                <Callout tone="info" icon="check" title={tr('triage.forYou')}>
                  <p>{tr('triage.who')}</p>
                </Callout>
                <button type="button" className="btn btn-primary" onClick={onNext}>
                  {tr('triage.next')}
                  <Icon name="arrow" />
                </button>
              </>
            )}
          </div>
        </div>
      </section>
      <section className="stack">
        <p className="eyebrow">{tr('how.eyebrow')}</p>
        <h2>{tr('how.heading')}</h2>
        <p className="lead">{tr('how.body')}</p>
        <ol className="stages">
          {STAGES.map(([k, safe], i) => (
            <li key={k} className="panel">
              <p className="stage-name">
                <span className="dot" aria-hidden="true">
                  {i + 1}
                </span>
                {tr(`stage.${k}`)}
              </p>
              <p className="hint">{tr(`stage.${k}Body`)}</p>
              <Safe k={safe} />
            </li>
          ))}
        </ol>
        <ul className="legend">
          {(['safe.unsigned', 'safe.confirm', 'safe.final'] as const).map((k) => (
            <li key={k}>
              <Safe k={k} />
              {tr(`${k}Why`)}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
