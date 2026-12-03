// The start screen: the page's name, then one question. An exchange customer gets the warning and stops there; "não sei" gets how to find out;
// a self-custody holder goes on to the wallet choice. The date (of this site, never of the migration) is one click away.
// Nothing here connects a wallet.
import { useState } from 'react';
import { BUILD } from '../build.ts';
import { useT } from '../i18n.ts';
import { ExchangeNotice } from './Triage.tsx';
import { BookmarkInvite } from './Trust.tsx';
import { Callout, Icon } from './ui.tsx';

const WHERE = [
  ['exchange', 'triage.exchange', 'triage.exchangeExample'],
  ['wallet', 'triage.self', 'triage.selfExample'],
  ['info', 'triage.unsure', 'triage.unsureExample'],
] as const;

export function Start({ onNext }: { onNext(): void }) {
  const tr = useT();
  const [where, setWhere] = useState<'exchange' | 'info' | null>(null);
  return (
    <div className="page">
      <div className="screen-head">
        <h1 className="screen-heading" tabIndex={-1}>
          {tr('start.title')}
        </h1>
        <h2>{tr('triage.question')}</h2>
        <p className="lead">{tr('start.intro')}</p>
      </div>
      <div className="options">
        {WHERE.map(([k, title, example]) => (
          <button key={k} type="button" className="option" aria-pressed={where === k} onClick={() => (k === 'wallet' ? onNext() : setWhere(k))}>
            <Icon name={k} size={28} />
            <span>
              <strong>{tr(title)}</strong>
              <span className="hint">{tr(example)}</span>
            </span>
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {where === 'exchange' && <ExchangeNotice />}
        {where === 'info' && (
          <Callout tone="info" title={tr('unsure.title')}>
            <p>{tr('unsure.body')}</p>
            <p>
              <strong>{tr('unsure.never')}</strong>
            </p>
          </Callout>
        )}
      </div>
      <div className="folds">
        <details className="accordion">
          <summary>{tr('start.until')}</summary>
          <div>
            <p>{tr('triage.siteDate')}</p>
            <p>{tr('after.skills')}</p>
            <p className="is-warning">{tr('after.beware')}</p>
          </div>
        </details>
        <details className="accordion">
          <summary>{tr('start.who')}</summary>
          <div>
            <p>{tr('empty.body', { N: BUILD.snapshotBlock })}</p>
          </div>
        </details>
      </div>
      <BookmarkInvite />
    </div>
  );
}
