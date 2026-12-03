// The migration page: Header (the fork banner, the official-site line and the header bar, full-width outside the content
// column), the root-mismatch warning (on every screen), the current screen and the footer (one line, links, disclaimer).
// The screen is `nav` (nav.ts, kept in the browser history), no router. Three separate places: the training (nothing is
// real), the lookup (read only) and the real migration, whose gate holds the only connect button.
// The connected wallet's flow (AccountFlow, keyed by account, IN-03: a switched wallet never inherits the typed amount or
// a send) stays mounted and hidden while another screen shows: a typed amount or a request open in the wallet is never
// lost. Screen 3 (TxTracker) shows once a tx was sent this session, or when storage holds pending entries for the account
// (resumed, C-07); going back re-derives Screen 2 from the chain; an approve confirmed there hands it its amount.
// Focus moves to the new screen's heading on every screen change, never on the initial mount or the wallet reconnect that
// settles it. The language (pt-BR on every load, never persisted) drives LangContext, <html lang> and the title.
import { useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';
import { useConnection, useDisconnect } from 'wagmi';
import { LookupResult } from './components/Balances.tsx';
import { ClaimPanel } from './components/ClaimPanel.tsx';
import { Doors } from './components/Doors.tsx';
import { Gate } from './components/Gate.tsx';
import { Header } from './components/Header.tsx';
import { Help } from './components/Help.tsx';
import { Lookup } from './components/Lookup.tsx';
import { NetworkGuard } from './components/NetworkGuard.tsx';
import { RootWarning } from './components/OfficialInfo.tsx';
import { Start } from './components/Start.tsx';
import { Training } from './components/Training.tsx';
import { Footer } from './components/Trust.tsx';
import { TxTracker } from './components/TxTracker.tsx';
import { WalletChoice } from './components/WalletChoice.tsx';
import { focusHeading } from './components/ui.tsx';
import { BUILD } from './build.ts';
import { alertOf, errorKey, type Alert, type UiError } from './errors.ts';
import { documentLang, LangContext, type Lang } from './i18n.ts';
import { useNav, type Nav } from './nav.ts';
import { REHEARSAL_HASH } from './site.ts';
import { loadTx, upsertTx, type TxEntry } from './txStore.ts';
import { openConnect } from './wallet.ts';

function AccountFlow({ account, nav, go, alert, onReconnect, onLookup, autoFocus }: {
  account: Address;
  nav: Nav;
  go(patch: Partial<Nav>, replace?: boolean): void;
  alert: Alert | null;
  onReconnect(): void;
  onLookup(): void;
  autoFocus: boolean;
}) {
  const [track, setTrack] = useState<{ entries: TxEntry[]; resumed: boolean; open: boolean; approved: bigint | null }>(() => {
    const entries = loadTx(BUILD.chainId, account);
    return { entries, resumed: entries.length > 0, open: entries.length > 0, approved: null };
  });
  // Screen 2 and Screen 3 change without a `nav` change: the new one takes the focus.
  useEffect(() => {
    if (autoFocus) focusHeading();
  }, [track.open]); // eslint-disable-line react-hooks/exhaustive-deps -- on each change of screen
  const panel = (step: Nav['step']) => {
    setTrack((x) => ({ ...x, open: false }));
    go({ step }, true);
  };
  return track.open ? (
    <TxTracker
      account={account}
      entries={track.entries}
      resumed={track.resumed}
      connected
      onChange={(entries) => setTrack((x) => ({ ...x, entries }))}
      onApproved={(approved) => setTrack((x) => ({ ...x, approved }))}
      onNext={() => panel('confirm')}
      onBack={() => panel('amount')}
      onOther={onLookup}
    />
  ) : (
    <ClaimPanel
      account={account}
      approved={track.approved}
      step={nav.step}
      onStep={(step) => go({ step })}
      onSent={(e) => {
        upsertTx(BUILD.chainId, account, e);
        setTrack((x) => ({ ...x, entries: [...x.entries, e], open: true }));
        // Whatever the person opened while the wallet was asking, the sent tx is what matters now.
        go({ view: 'real', over: null }, true);
      }}
      onReconnect={onReconnect}
      onLookup={onLookup}
      wallet={nav.wallet}
      onWallet={(wallet) => go({ wallet }, true)}
      alert={alert}
    />
  );
}

export function App() {
  const [lang, setLang] = useState<Lang>('pt-BR');
  useEffect(() => documentLang(lang, 'app.title'), [lang]);
  const conn = useConnection();
  const connected = conn.status === 'connected' ? conn.address : undefined;
  const disconnect = useDisconnect();
  const { nav, go } = useNav();
  const [lookup, setLookup] = useState<Address | null>(null);
  const [alert, setAlert] = useState<Alert | null>(null);
  const [trained, setTrained] = useState(false);
  // Without a wallet the real migration is at its gate.
  const view = nav.view === 'real' && !connected ? 'gate' : nav.view;
  // "Mounted" only once wagmi's load-time reconnect has settled (WR-01): the screen a returning wallet restores on load
  // does not take focus. A user-initiated connect goes through `connecting`, after the latch, so it still focuses.
  const mounted = useRef(false);
  const screen = `${nav.over ?? view} ${nav.over === 'training' ? nav.moment : nav.over ? '' : nav.step}`;
  const last = useRef(screen);
  useEffect(() => {
    if (!connected) return;
    setAlert(null);
    // A wallet restored on load opens the migration only from the start; a screen kept by a reload, or a training that
    // came in the URL, stays. A connect made by the person always opens it.
    if (mounted.current) go({ view: 'real', over: null, step: 'amount' });
    else if (nav.view === 'start') {
      last.current = `real ${nav.step}`;
      go({ view: 'real' }, true);
    }
  }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps -- once per connected account
  useEffect(() => {
    if (last.current === screen) return;
    last.current = screen;
    if (!mounted.current) return;
    document.documentElement.scrollTop = 0;
    focusHeading();
  }, [screen]);
  useEffect(() => {
    if (conn.status !== 'reconnecting') mounted.current = true;
  }, [conn.status]);
  const fail = (e: UiError) => setAlert(alertOf(e));
  const connect = () => {
    setAlert(null);
    if (connected) go({ view: 'real' });
    else openConnect().catch((e: unknown) => fail(errorKey(e)));
  };
  // The footer link (here and on /verificar/) opens the training by hash: nothing typed on this page is lost. The hash
  // is cleared so the link works again.
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== REHEARSAL_HASH) return;
      window.history.replaceState({ nav }, '', window.location.pathname + window.location.search);
      go({ over: 'training', moment: 0 });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [nav]); // eslint-disable-line react-hooks/exhaustive-deps -- `go` always reads the current nav
  const train = () => go({ over: 'training', moment: 0 });
  const toLookup = () => go({ view: 'lookup', over: null });
  return (
    <LangContext.Provider value={lang}>
      <Header lang={lang} onLang={setLang} onHelp={() => nav.over !== 'help' && go({ over: 'help' })} onError={fail} />
      <div className="app">
        <RootWarning />
        <main className="screen">
          {nav.over === 'training' && (
            <Training
              wallet={nav.wallet}
              moment={nav.moment}
              onWallet={(wallet) => go({ wallet }, true)}
              onMoment={(moment) => go({ moment })}
              onExit={() => go({ over: null })}
              onDone={() => {
                setTrained(true);
                go({ over: null, ...(view === 'real' ? {} : { view: 'doors' }) });
              }}
            />
          )}
          {nav.over === 'help' && <Help onClose={() => window.history.back()} onTrain={train} />}
          <div hidden={nav.over !== null}>
            {view === 'start' && <Start onNext={() => go({ view: 'wallet' })} />}
            {view === 'wallet' && <WalletChoice onPick={(wallet) => go({ wallet, view: 'doors' })} onBack={() => go({ view: 'start' })} />}
            {view === 'doors' && (
              <Doors
                wallet={nav.wallet}
                trained={trained}
                onWallet={() => go({ view: 'wallet' })}
                onTrain={train}
                onLookup={toLookup}
                onMigrate={() => {
                  setAlert(null);
                  go({ view: 'gate' });
                }}
              />
            )}
            {view === 'lookup' && (
              <Lookup onLookup={setLookup} onExit={() => go({ view: 'doors' })}>
                {lookup && <LookupResult key={lookup} account={lookup} onNext={() => go({ view: 'doors' })} />}
              </Lookup>
            )}
            {view === 'gate' && <Gate wallet={nav.wallet} alert={alert} onBack={() => go({ view: 'doors' })} onConnect={connect} />}
            {connected && (
              <div hidden={view !== 'real'}>
                <NetworkGuard />
                <AccountFlow
                  key={connected}
                  account={connected}
                  nav={nav}
                  go={go}
                  alert={alert}
                  onReconnect={() => disconnect.mutate({})}
                  onLookup={toLookup}
                  autoFocus={mounted.current && view === 'real' && nav.over === null}
                />
              </div>
            )}
          </div>
        </main>
      </div>
      <Footer links={['verify', 'guide']} />
    </LangContext.Provider>
  );
}
