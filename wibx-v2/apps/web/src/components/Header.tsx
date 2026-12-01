// Header on every screen: the fork banner (31337 builds only, not dismissible), the WiBX logo and the connect/account
// button, preceded by the PT/EN language toggle. The buttons are secondary: the screen's own primary keeps the single
// accent.
import { useConnection } from 'wagmi';
import { BUILD } from '../build.ts';
import { errorKey, type UiError } from '../errors.ts';
import { shortAddress } from '../format.ts';
import { useT, type Lang } from '../i18n.ts';
import { openAccount, openConnect } from '../wallet.ts';

const LANGS: [Lang, string][] = [
  ['pt-BR', 'PT'],
  ['en', 'EN'],
];

export function Header({ lang, onLang, onError }: { lang: Lang; onLang(l: Lang): void; onError(e: UiError): void }) {
  const tr = useT();
  return (
    <>
      {BUILD.chainId === 31337 && (
        <p className="fork-banner" role="note">
          {tr('fork.banner')}
        </p>
      )}
      <header className="site-header">
        <span className="logo">WiBX</span>
        <div className="header-actions">
          <div role="group" aria-label={tr('lang.group')} className="lang-toggle">
            {LANGS.map(([l, label]) => (
              <button key={l} type="button" aria-pressed={l === lang} onClick={() => onLang(l)}>
                {label}
              </button>
            ))}
          </div>
          <ConnectButton onError={onError} />
        </div>
      </header>
    </>
  );
}

function ConnectButton({ onError }: { onError(e: UiError): void }) {
  const tr = useT();
  const { status, address } = useConnection();
  const fail = (e: unknown) => onError(errorKey(e));
  if (status === 'connected') {
    const short = shortAddress(address);
    return (
      <button type="button" className="btn btn-secondary mono" aria-label={tr('connect.account', { short })} onClick={() => void openAccount().catch(fail)}>
        {short}
      </button>
    );
  }
  if (status === 'connecting' || status === 'reconnecting')
    return (
      <button type="button" className="btn btn-secondary" disabled>
        {tr('connect.connecting')}
      </button>
    );
  return (
    <button type="button" className="btn btn-secondary" onClick={() => void openConnect().catch(fail)}>
      {tr('cta.connect')}
    </button>
  );
}
