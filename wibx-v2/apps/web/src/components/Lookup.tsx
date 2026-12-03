// The read-only lookup (WEB-08): nothing connects and nothing is signed here. Input is validated with viem's strict
// isAddress (all-lowercase ok, a wrong mixed-case checksum rejected) and normalized with getAddress before anything
// reads it. `children` is the result of the last address.
import { useId, useState, type ReactNode } from 'react';
import { getAddress, isAddress, type Address } from 'viem';
import { useT } from '../i18n.ts';
import { ModeBand } from './Mode.tsx';

export function Lookup({ onLookup, onExit, children }: { onLookup(a: Address): void; onExit(): void; children?: ReactNode }) {
  const tr = useT();
  const id = useId();
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  return (
    <div className="page">
      <ModeBand mode="lookup" onExit={onExit} />
      <div className="screen-head">
        <h1 className="screen-heading" tabIndex={-1}>
          {tr('lookup.heading')}
        </h1>
        <p className="lead" id={`${id}-hint`}>
          {tr('lookup.hint')}
        </p>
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
        <button type="submit" className="btn btn-neutral">
          {tr('lookup.cta')}
        </button>
      </form>
      {children}
    </div>
  );
}
