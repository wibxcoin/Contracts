// The three separate places, side by side from 720px: training (nothing is real), lookup (read only) and the real migration.
import { useT } from '../i18n.ts';
import { walletName, type WalletId } from '../wallets.ts';
import { Icon } from './ui.tsx';

export function Doors({ wallet, trained, onWallet, onTrain, onLookup, onMigrate }: {
  wallet: WalletId;
  trained: boolean;
  onWallet(): void;
  onTrain(): void;
  onLookup(): void;
  onMigrate(): void;
}) {
  const tr = useT();
  return (
    <div className="page">
      <div className="screen-head">
        <button type="button" className="link" onClick={onWallet}>
          ← {tr('doors.wallet', { wallet: walletName(wallet, tr) })}
        </button>
        <h1 className="screen-heading" tabIndex={-1}>
          {tr('doors.heading')}
        </h1>
        <p className="lead">{tr('doors.intro')}</p>
      </div>
      <div className="options is-doors">
        <section className="door door-training">
          <p className="badges">
            <span className="safe safe-sign">{tr('doors.trainTag')}</span>
            {trained && <span className="safe safe-read">✓ {tr('doors.trained')}</span>}
          </p>
          <h2>{tr('doors.train')}</h2>
          <p>{tr('doors.trainBody')}</p>
          <button type="button" className="btn btn-training" onClick={onTrain}>
            {tr(trained ? 'doors.trainAgain' : 'doors.trainCta')}
          </button>
        </section>
        <section className="door door-lookup">
          <p className="badges">
            <span className="safe safe-plain">{tr('safe.readOnly')}</span>
          </p>
          <h2>{tr('doors.lookup')}</h2>
          <p>{tr('doors.lookupBody')}</p>
          <button type="button" className="btn btn-secondary" onClick={onLookup}>
            {tr('doors.lookupCta')}
          </button>
        </section>
        <section className="door door-real">
          <p className="badges">
            <span className="safe safe-read">{tr('doors.realTag')}</span>
          </p>
          <h2>{tr('doors.real')}</h2>
          <p>{tr('doors.realBody')}</p>
          <button type="button" className="btn btn-primary" onClick={onMigrate}>
            {tr('doors.realCta')}
            <Icon name="arrow" />
          </button>
        </section>
      </div>
    </div>
  );
}
