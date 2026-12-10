// "Migração" / "Qual carteira você usa?": a brand, then its model when it has two (Ledger, Trezor). It only picks which screens to
// show. WalletSwitch is the same choice in one line, for whoever reaches a later screen without having passed here.
import { useState } from 'react';
import { useT } from '../i18n.ts';
import { BRANDS, brandName, logoOf, modelsOf, walletName, WALLETS, type Brand, type WalletId } from '../wallets.ts';
import { Icon } from './ui.tsx';

export function WalletChoice({ onPick, onBack }: { onPick(w: WalletId): void; onBack(): void }) {
  const tr = useT();
  const [brand, setBrand] = useState<Brand | null>(null);
  const models = brand ? modelsOf(brand) : [];
  return (
    <div className="page">
      <div className="screen-head">
        <button type="button" className="link" onClick={onBack}>
          ← {tr('nav.back')}
        </button>
        <h1 className="screen-heading" tabIndex={-1}>
          {tr('wallet.heading')}
        </h1>
        <h2>{tr('wallet.question')}</h2>
      </div>
      <div className="options is-grid">
        {BRANDS.map((b) => {
          const [first, second] = modelsOf(b);
          return (
            <button key={b} type="button" className="option" aria-pressed={b === brand} onClick={() => (second ? setBrand(b) : onPick(first!.id))}>
              {b === 'other' ? <Icon name="wallet" size={40} /> : <img src={logoOf(b)} alt="" width={40} height={40} />}
              <span>
                <strong>{brandName(b, tr)}</strong>
                <span className="hint">{tr(second ? 'wallet.models' : first!.kind)}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div aria-live="polite">
        {models.length > 0 && (
          <section className="panel">
            <h2>{tr('wallet.which', { wallet: brand! })}</h2>
            <div className="actions">
              {models.map((m) => (
                <button key={m.id} type="button" className="btn btn-secondary" onClick={() => onPick(m.id)}>
                  {m.model} ({tr(m.kind)})
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export function WalletSwitch({ wallet, onWallet }: { wallet: WalletId; onWallet(w: WalletId): void }) {
  const tr = useT();
  return (
    <details className="accordion">
      <summary>{tr('wallet.switch', { wallet: walletName(wallet, tr) })}</summary>
      <div className="tabs" role="group" aria-label={tr('wallet.group')}>
        {WALLETS.map(({ id }) => (
          <button key={id} type="button" className="tab" aria-pressed={id === wallet} onClick={() => onWallet(id)}>
            {walletName(id, tr)}
          </button>
        ))}
      </div>
    </details>
  );
}
