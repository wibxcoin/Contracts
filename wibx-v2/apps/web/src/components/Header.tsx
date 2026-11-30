// The app's header: TopBar (fork banner on 31337 builds, official-site line, logo, language toggle) plus the
// connect/account button. The buttons are secondary: the screen's own primary keeps the single accent.
// The connected account button names no address on screen: a shortened one would teach users to compare only its ends
// (rule: addresses only ever in full); its accessible name carries the full address, and Screen 2 shows it in full.
import { useConnection } from 'wagmi';
import { BUILD } from '../build.ts';
import { errorKey, type UiError } from '../errors.ts';
import { useT, type Lang } from '../i18n.ts';
import { openAccount, openConnect } from '../wallet.ts';
import { TopBar } from './TopBar.tsx';

export function Header({ lang, onLang, onError }: { lang: Lang; onLang(l: Lang): void; onError(e: UiError): void }) {
  return (
    <TopBar lang={lang} onLang={onLang} fork={BUILD.chainId === 31337}>
      <ConnectButton onError={onError} />
    </TopBar>
  );
}

function ConnectButton({ onError }: { onError(e: UiError): void }) {
  const tr = useT();
  const { status, address } = useConnection();
  const fail = (e: unknown) => onError(errorKey(e));
  if (status === 'connected')
    return (
      <button type="button" className="btn btn-secondary" aria-label={tr('connect.account', { address })} onClick={() => void openAccount().catch(fail)}>
        {tr('connect.connected')}
      </button>
    );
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
