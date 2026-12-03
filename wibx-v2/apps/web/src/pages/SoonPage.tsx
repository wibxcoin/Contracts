// The pre-launch page ("Migração em breve"), built on its own by `pnpm build:soon` (vite.soon.config.ts) so it can
// go live before any deployment exists: it never imports build.ts (no __BUILD__, no addresses) nor the wallet layer.
// It carries the official address (TopBar), the bookmark invite, the exchange-customer warning and the never-asks
// block, and says until when this site stays online (the migration itself has no deadline). No countdown or urgency.
import { ExchangeNotice } from '../components/Triage.tsx';
import { NeverAsks } from '../components/Trust.tsx';
import { useT } from '../i18n.ts';
import { StaticPage } from './StaticPage.tsx';

function Content() {
  const tr = useT();
  return (
    <>
      <section className="card">
        <h1 className="screen-heading">{tr('soon.heading')}</h1>
        <p>{tr('soon.body')}</p>
        <p>{tr('soon.wait')}</p>
        <p>{tr('triage.siteDate')}</p>
        <p className="hint">{tr('mobile.tip')}</p>
      </section>
      <ExchangeNotice />
      <NeverAsks />
    </>
  );
}

export function SoonPage() {
  return (
    <StaticPage title="soon.title">
      <Content />
    </StaticPage>
  );
}
