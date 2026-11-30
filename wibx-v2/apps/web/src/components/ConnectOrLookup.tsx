// Screen 1 (WEB-08), the triage screen. Order (B): the h1 and any alert, the exchange-customer warning (B1), who the site
// is for (B2), the 1:1 note and the no-deadline note, then step 1, the read-only lookup (B3: the first safe step, nothing signed, so it
// holds the screen's primary), then step 2: the step-by-step wallet guide link (/guia/), the connect button and the
// phone tip (G2). Input is validated with viem's strict isAddress (all-lowercase ok, a wrong mixed-case checksum
// rejected) and normalized with getAddress before anything reads it. `alert` (e.g. a rejected connect) renders under
// the h1.
import { useEffect, useId, useRef, useState } from 'react';
import { getAddress, isAddress, type Address } from 'viem';
import { BUILD } from '../build.ts';
import type { Alert } from '../errors.ts';
import { useT } from '../i18n.ts';
import { GUIDE_PATH } from '../site.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { ExchangeNotice } from './Triage.tsx';

export function ConnectOrLookup({ onLookup, onConnect, alert, autoFocus }: { onLookup(a: Address): void; onConnect(): void; alert?: Alert | null; autoFocus?: boolean }) {
  const tr = useT();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    if (autoFocus) heading.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- mount only: focus follows a screen change, never a prop flip
  return (
    <section className="card">
      <h1 ref={heading} className="screen-heading" tabIndex={-1}>
        {tr('empty.heading')}
      </h1>
      {alert && <ErrorAlert k={alert.k} vars={alert.vars} />}
      <ExchangeNotice />
      <p>{tr('triage.who')}</p>
      <p>{tr('empty.body', { N: BUILD.snapshotBlock })}</p>
      <p>{tr('triage.noDeadline')}</p>
      <form
        className="step-block"
        onSubmit={(e) => {
          e.preventDefault();
          const v = value.trim();
          const ok = isAddress(v);
          setInvalid(!ok);
          if (ok) onLookup(getAddress(v));
        }}
      >
        <h2>{tr('lookup.heading')}</h2>
        <div className="field">
          <label htmlFor={id}>{tr('lookup.label')}</label>
          <input
            id={id}
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder={tr('lookup.placeholder')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-hint ${id}-error` : `${id}-hint`}
          />
          <p className="hint" id={`${id}-hint`}>
            {tr('lookup.hint')}
          </p>
          {invalid && (
            <p className="field-error" id={`${id}-error`}>
              {tr('lookup.invalid')}
            </p>
          )}
        </div>
        <button type="submit" className="btn btn-primary">
          {tr('lookup.cta')}
        </button>
      </form>
      <hr className="divider" />
      <div className="step-block">
        <h2>{tr('connect.heading')}</h2>
        <p className="hint">{tr('connect.hint')}</p>
        <p className="guide-link">
          <a href={GUIDE_PATH} target="_blank" rel="noopener">
            {tr('guide.link')}
          </a>
        </p>
        <button type="button" className="btn btn-secondary" onClick={onConnect}>
          {tr('cta.connect')}
        </button>
        <p className="hint">{tr('mobile.tip')}</p>
      </div>
    </section>
  );
}
