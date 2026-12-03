// The app's header: TopBar (fork banner on 31337 builds, official-site line, logo, language and theme toggles) plus Help,
// on every screen, and the account button once a wallet is connected. There is no connect button here: the only one is
// at the gate, after the preparation. The connected account button names no address on screen: a shortened one would
// teach users to compare only its ends (rule: addresses only ever in full); its accessible name carries the full address.
import { useConnection } from 'wagmi';
import { BUILD } from '../build.ts';
import { errorKey, type UiError } from '../errors.ts';
import { useT, type Lang } from '../i18n.ts';
import { openAccount } from '../wallet.ts';
import { TopBar } from './TopBar.tsx';
import { Icon } from './ui.tsx';

export function Header({ lang, onLang, onHelp, onError }: { lang: Lang; onLang(l: Lang): void; onHelp(): void; onError(e: UiError): void }) {
  const tr = useT();
  const { status, address } = useConnection();
  return (
    <TopBar lang={lang} onLang={onLang} fork={BUILD.chainId === 31337}>
      <button type="button" className="btn btn-secondary" onClick={onHelp}>
        <Icon name="help" />
        {tr('help.open')}
      </button>
      {status === 'connected' && (
        <button type="button" className="btn btn-secondary" aria-label={tr('connect.account', { address })} onClick={() => void openAccount().catch((e: unknown) => onError(errorKey(e)))}>
          <span className="connected-dot" aria-hidden="true" />
          {tr('connect.connected')}
        </button>
      )}
    </TopBar>
  );
}
