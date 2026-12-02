// Stage 2 (WEB-08): the read-only lookup, the first safe step (nothing signed, so it holds the screen's primary), then
// "Próximo: conectar a carteira" with the link to the rehearsal, the connect button and the phone tip.
// Input is validated with viem's strict isAddress (all-lowercase ok, a wrong mixed-case checksum rejected) and
// normalized with getAddress before anything reads it. `alert` (e.g. a rejected connect) renders under the h1.
// `onPanel` is given when a wallet is already connected (a lookup of another address): back to its panel, no connect.
import { useId, useState } from 'react';
import { getAddress, isAddress, type Address } from 'viem';
import type { Alert } from '../errors.ts';
import { useT } from '../i18n.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { Journey, StageTag } from './Journey.tsx';
import { useHeadingFocus } from './ui.tsx';

export function ConnectOrLookup({ onLookup, onConnect, onPanel, onBack, prepared, onRehearse, alert, autoFocus }: {
  onLookup(a: Address): void;
  onConnect(): void;
  onPanel?: () => void;
  onBack?: () => void;
  prepared?: string;
  onRehearse?: () => void;
  alert?: Alert | null;
  autoFocus?: boolean;
}) {
  const tr = useT();
  const id = useId();
  const heading = useHeadingFocus(autoFocus);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  return (
    <div className="flow">
      <div className="flow-main">
        <div className="screen-head">
          {onBack && (
            <button type="button" className="link" onClick={onBack}>
              ← {tr('nav.back')}
            </button>
          )}
          <StageTag stage="lookup" />
          <h1 ref={heading} className="screen-heading" tabIndex={-1}>
            {tr('lookup.heading')}
          </h1>
          {alert && <ErrorAlert k={alert.k} vars={alert.vars} />}
        </div>
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            const v = value.trim();
            const ok = isAddress(v);
            setInvalid(!ok);
            if (ok) onLookup(getAddress(v));
          }}
        >
          <p id={`${id}-hint`}>{tr('lookup.hint')}</p>
          <div className="field">
            <label htmlFor={id}>{tr('lookup.label')}</label>
            <input
              id={id}
              className="mono"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={tr('lookup.placeholder')}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${id}-hint ${id}-error` : `${id}-hint`}
            />
            {invalid && (
              <p className="field-error" id={`${id}-error`}>
                {tr('lookup.invalid')}
              </p>
            )}
            <p className="hint">{tr('lookup.where')}</p>
          </div>
          <button type="submit" className="btn btn-primary">
            {tr('lookup.cta')}
          </button>
        </form>
        <section className="card">
          <h2>{tr('connect.heading')}</h2>
          <p>{`${tr('connect.hint')} ${tr('connect.review')}`}</p>
          {onRehearse && (
            <button type="button" className="link" onClick={onRehearse}>
              {tr('guide.link')}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={onPanel ?? onConnect}>
            {tr(onPanel ? 'track.back' : 'cta.connect')}
          </button>
          <p className="hint">{tr('mobile.tip')}</p>
        </section>
      </div>
      <aside className="flow-side">
        <Journey stage="lookup" prepared={prepared} onRehearse={onRehearse} />
      </aside>
    </div>
  );
}
