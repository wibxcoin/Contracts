// The exchange-customer notice (green: nothing to do), the answer to "Numa corretora" on the start screen and on the pre-launch page (no build.ts: usable before deploy).
import { useId } from 'react';
import { useT } from '../i18n.ts';
import { Icon } from './ui.tsx';

export function ExchangeNotice() {
  const tr = useT();
  const id = useId();
  return (
    <section className="callout callout-ok" aria-labelledby={id}>
      <span className="callout-icon">
        <Icon name="check" />
      </span>
      <div>
        <h2 id={id}>{tr('triage.exchangeTitle')}</h2>
        <p>{tr('triage.exchangeBody')}</p>
      </div>
    </section>
  );
}
