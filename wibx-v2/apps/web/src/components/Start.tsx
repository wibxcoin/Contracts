// The start screen: the page's name, then one question. An exchange customer gets the warning right under that option
// and stops there; a self-custody holder goes on to the wallet choice. The date (of this site, never of the migration) is one click away.
// Nothing here connects a wallet.
import { useState } from 'react';
import { BUILD } from '../build.ts';
import { useT } from '../i18n.ts';
import { ExchangeNotice } from './Triage.tsx';
import { BookmarkInvite } from './Trust.tsx';
import { Icon } from './ui.tsx';

export function Start({ onNext }: { onNext(): void }) {
  const tr = useT();
  const [exchange, setExchange] = useState(false);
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
        <button type="button" className="option" aria-pressed={exchange} onClick={() => setExchange(true)}>
          <Icon name="exchange" size={28} />
          <span>
            <strong>{tr('triage.exchange')}</strong>
            <span className="hint">{tr('triage.exchangeExample')}</span>
          </span>
        </button>
        {/* The answer sits right under the option that asked it. */}
        <div aria-live="polite">{exchange && <ExchangeNotice />}</div>
        <button type="button" className="option" aria-pressed={false} onClick={onNext}>
          <Icon name="wallet" size={28} />
          <span>
            <strong>{tr('triage.self')}</strong>
            <span className="hint">{tr('triage.selfExample')}</span>
          </span>
        </button>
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
