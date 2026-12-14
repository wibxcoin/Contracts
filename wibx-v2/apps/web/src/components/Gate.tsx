// The gate to the real migration: what to have at hand, what this site never asks for, and the only "Conectar carteira"
// of the site. A wallet already connected goes on without connecting again. Connect errors show above the button. A
// Ledger first sees how to turn Blind signing on (BLIND), so the migration request does not stop at the device.
import { useConnection } from 'wagmi';
import type { Alert } from '../errors.ts';
import { useT } from '../i18n.ts';
import type { LedgerId } from '../rehearsal.ts';
import { walletOf, type WalletId } from '../wallets.ts';
import { ErrorAlert } from './ErrorAlert.tsx';
import { ModeBand } from './Mode.tsx';
import { BlindSteps } from './Training.tsx';
import { NeverAsks } from './Trust.tsx';

export function Gate({ wallet, alert, onBack, onConnect }: { wallet: WalletId; alert: Alert | null; onBack(): void; onConnect(): void }) {
  const tr = useT();
  const { status } = useConnection();
  const { brand } = walletOf(wallet);
  const busy = status === 'connecting' || status === 'reconnecting';
  return (
    <div className="page">
      <ModeBand mode="real" at={0} />
      <div className="screen-head">
        <button type="button" className="link" onClick={onBack}>
          ← {tr('gate.back')}
        </button>
        <h1 className="screen-heading" tabIndex={-1}>
          {tr('gate.heading')}
        </h1>
        <p className="lead">{tr('gate.intro')}</p>
      </div>
      <section className="stack">
        <h2>{tr('check.heading')}</h2>
        <ul className="bullets">
          <li>{tr('check.same')}</li>
          <li>{tr('check.eth')}</li>
          <li>{tr('check.time')}</li>
          {brand === 'Ledger' && <li>{tr('check.ledger')}</li>}
          {brand === 'Trezor' && <li>{tr('check.trezor')}</li>}
        </ul>
      </section>
      {brand === 'Ledger' && (
        <section className="stack">
          <h2>{tr('nano.blind')}</h2>
          <p>{tr(`blind.${wallet as LedgerId}`)}</p>
          <BlindSteps wallet={wallet as LedgerId} />
        </section>
      )}
      <NeverAsks />
      <section className="send">
        {alert && <ErrorAlert k={alert.k} vars={alert.vars} />}
        <button type="button" className="btn btn-primary btn-send" disabled={busy} onClick={onConnect}>
          {tr(busy ? 'connect.connecting' : status === 'connected' ? 'gate.connected' : 'cta.connect')}
        </button>
        <p className="hint">{tr('mobile.tip')}</p>
      </section>
    </div>
  );
}
