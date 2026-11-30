// Screen 1 (WEB-08): the empty state and the read-only lookup form. Input is validated with viem's strict isAddress
// (all-lowercase ok, a wrong mixed-case checksum rejected) and normalized with getAddress before anything reads it.
// The step-by-step wallet guide (/guia/, served from docs/guia-migracao) is linked above the connect button.
// The primary connect button (WEB-01) sits before the divider; `alert` (e.g. a rejected connect) renders under the h1.
import { useEffect, useId, useRef, useState } from 'react';
import { getAddress, isAddress, type Address } from 'viem';
import { BUILD } from '../build.ts';
import type { Alert } from '../errors.ts';
import { useT } from '../i18n.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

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
      <p>{tr('empty.body', { N: BUILD.snapshotBlock })}</p>
      <p className="guide-link">
        <a href="/guia/" target="_blank" rel="noopener">
          {tr('guide.link')}
        </a>
      </p>
      <button type="button" className="btn btn-primary" onClick={onConnect}>
        {tr('cta.connect')}
      </button>
      <hr className="divider" />
      <form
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
        <button type="submit" className="btn btn-secondary">
          {tr('lookup.cta')}
        </button>
      </form>
    </section>
  );
}
