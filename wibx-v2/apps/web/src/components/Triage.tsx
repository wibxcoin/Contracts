// B1: the exchange-customer warning, first on Screen 1 and on the pre-launch page (no build.ts: usable before deploy).
import { useId } from 'react';
import { useT } from '../i18n.ts';

export function ExchangeNotice() {
  const tr = useT();
  const id = useId();
  return (
    <section className="callout callout-warn" aria-labelledby={id}>
      <h2 id={id}>{tr('triage.exchangeTitle')}</h2>
      <p>{tr('triage.exchangeBody')}</p>
    </section>
  );
}
