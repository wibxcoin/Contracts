// The migration page: Header (the fork banner, the official-site line and the header bar, full-width outside the content
// column), then inside the column the first-visit bookmark invite, the wrong-network guard, the current screen (derived
// from state, no router), and on every screen the "never asks" block, the glossary and the official-addresses section
// (WEB-12; the connected panel shows the never-asks block in its own side column instead); the footer (links + disclaimer) closes every screen. The account is the pasted lookup, else the connected wallet; a
// pasted address other than the connected one is read-only, and a newly connected wallet clears the lookup. Wallet
// errors (a rejected connect) show under the current screen's heading. Screen 3 (TxTracker) shows once a tx was sent
// this session, or when storage holds pending entries for the account (resumed, C-07); Back returns to Screen 2, which
// re-derives its state from the chain; an approve confirmed on Screen 3 hands its amount to Screen 2 (allowanceLow).
// Screen 2 is keyed by account (IN-03): a switched wallet never inherits the typed amount or a send. Focus moves to the
// new screen's heading on every screen change, never on the initial mount or the wallet reconnect that settles it. The language (pt-BR on every load, never
// persisted) drives LangContext, <html lang> and the title.
// Without an account the journey goes start -> wallet (choice and checklist) -> lookup (`view`). The rehearsal covers
// the current screen, which stays mounted and hidden: a typed amount or a request open in the wallet is never lost.
// `browse` sets the connected account aside to look up another address ("Tem outra carteira?").
import { useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';
import { useConnection } from 'wagmi';
import { ClaimPanel } from './components/ClaimPanel.tsx';
import { ConnectOrLookup } from './components/ConnectOrLookup.tsx';
import { Header } from './components/Header.tsx';
import { NetworkGuard } from './components/NetworkGuard.tsx';
import { OfficialInfo } from './components/OfficialInfo.tsx';
import { Prepare } from './components/Prepare.tsx';
import { Rehearsal } from './components/Rehearsal.tsx';
import { Start } from './components/Start.tsx';
import { BookmarkInvite, Footer, Glossary, NeverAsks } from './components/Trust.tsx';
import { TxTracker } from './components/TxTracker.tsx';
import { BUILD } from './build.ts';
import { alertOf, errorKey, type Alert, type UiError } from './errors.ts';
import { documentLang, LangContext, t, type Key, type Lang } from './i18n.ts';
import type { Request } from './rehearsal.ts';
import { REHEARSAL_HASH } from './site.ts';
import { loadTx, upsertTx, type TxEntry } from './txStore.ts';
import { openAccount, openConnect } from './wallet.ts';
import { walletOf, type WalletId } from './wallets.ts';

export function App() {
  const [lang, setLang] = useState<Lang>('pt-BR');
  useEffect(() => documentLang(lang, 'app.title'), [lang]);
  const conn = useConnection();
  const connected = conn.status === 'connected' ? conn.address : undefined;
  const [lookup, setLookup] = useState<Address | null>(null);
  const [alert, setAlert] = useState<Alert | null>(null);
  const [view, setView] = useState<'start' | 'wallet' | 'lookup'>('start');
  const [browse, setBrowse] = useState(false);
  const [wallet, setWallet] = useState<WalletId>('metamask');
  const [checked, setChecked] = useState<Key[]>([]);
  const [rehearsal, setRehearsal] = useState<Request | 'start' | null>(null); // where it opens
  const [rehearsed, setRehearsed] = useState(false);
  const screen = useRef<HTMLDivElement>(null);
  // "Mounted" only once wagmi's load-time reconnect has settled (WR-01): the screen a returning wallet restores on load
  // does not take focus. A user-initiated connect goes through `connecting`, after the latch, so it still focuses.
  const mounted = useRef(false);
  useEffect(() => {
    setBrowse(false);
    if (!connected) return;
    setLookup(null);
    // Before the latch below: the wallet restored on load leaves open a rehearsal that came in the URL.
    if (mounted.current) setRehearsal(null);
    setAlert(null);
  }, [connected]);
  useEffect(() => {
    if (conn.status !== 'reconnecting') mounted.current = true;
  }, [conn.status]);
  const fail = (e: UiError) => setAlert(alertOf(e));
  const connect = () => {
    setAlert(null);
    // Already connected (another address was looked up): the account view is where the wallet is switched.
    (connected ? openAccount() : openConnect()).catch((e: unknown) => fail(errorKey(e)));
  };
  const go = (a: Address | null) => {
    setAlert(null);
    setLookup(a);
    setView('lookup');
  };
  const show = (v: typeof view) => {
    setAlert(null);
    setView(v);
  };
  const rehearse = (at: Request | 'start' = 'start') => {
    setRehearsal(at);
    setRehearsed(true);
  };
  // The footer link (here and on /verificar/) opens the rehearsal by hash: nothing typed on this page is lost. The hash
  // is cleared so the link works again; the rehearsal is the first heading in <main>.
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== REHEARSAL_HASH) return;
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      rehearse();
      requestAnimationFrame(() => document.querySelector<HTMLElement>('main .screen-heading')?.focus());
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  const closeRehearsal = () => {
    setRehearsal(null);
    // The screen underneath was only hidden: its heading takes the focus back.
    requestAnimationFrame(() => screen.current?.querySelector<HTMLElement>('.screen-heading')?.focus());
  };
  const prepared = rehearsed ? t(lang, 'rail.rehearsed', { wallet: walletOf(wallet).brand }) : undefined;
  const account = lookup ?? (browse ? null : connected) ?? null;
  const readOnly = lookup !== null && lookup !== connected;
  const focus = mounted.current;
  // Session rows for the current account, reset from storage whenever the account changes (during render, no flash).
  const [track, setTrack] = useState<{ account: Address | null; entries: TxEntry[]; resumed: boolean; open: boolean; approved: bigint | null }>({
    account: null,
    entries: [],
    resumed: false,
    open: false,
    approved: null,
  });
  if (track.account !== account) {
    const entries = account ? loadTx(BUILD.chainId, account) : [];
    setTrack({ account, entries, resumed: entries.length > 0, open: entries.length > 0, approved: null });
  }
  const sent = (e: TxEntry) => {
    upsertTx(BUILD.chainId, account!, e);
    setTrack((t) => ({ ...t, entries: [...t.entries, e], open: true }));
  };
  return (
    <LangContext.Provider value={lang}>
      <Header lang={lang} onLang={setLang} onError={fail} />
      <div className="app">
        <BookmarkInvite />
        <NetworkGuard />
        <main className="screen">
          {rehearsal !== null && (
            <Rehearsal
              wallet={wallet}
              onWallet={setWallet}
              start={rehearsal === 'start' ? undefined : rehearsal}
              back={t(lang, account ? 'track.back' : 'nav.back')}
              onBack={closeRehearsal}
              onReady={
                account
                  ? undefined
                  : () => {
                      show('lookup');
                      closeRehearsal();
                    }
              }
            />
          )}
          <div ref={screen} hidden={rehearsal !== null}>
            {account && track.open ? (
              <TxTracker
                key={account}
                account={account}
                entries={track.entries}
                resumed={track.resumed}
                connected={!readOnly}
                onChange={(entries) => setTrack((x) => ({ ...x, entries }))}
                onApproved={(approved) => setTrack((x) => ({ ...x, approved }))}
                onBack={() => setTrack((x) => ({ ...x, open: false }))}
                onOther={() => {
                  setBrowse(true);
                  go(null);
                }}
                prepared={prepared}
                onRehearse={rehearse}
                autoFocus={focus}
              />
            ) : account ? (
              <ClaimPanel
                key={account}
                account={account}
                readOnly={readOnly}
                approved={track.approved}
                onBack={() => go(null)}
                onConnect={connect}
                onSent={sent}
                wallet={wallet}
                onWallet={setWallet}
                prepared={prepared}
                onRehearse={rehearse}
                alert={alert}
                autoFocus={focus}
              />
            ) : view === 'lookup' ? (
              <ConnectOrLookup
                onLookup={go}
                onConnect={connect}
                onPanel={connected ? () => setBrowse(false) : undefined}
                onBack={() => show('wallet')}
                prepared={prepared}
                onRehearse={() => rehearse()}
                alert={alert}
                autoFocus={focus}
              />
            ) : view === 'wallet' ? (
              <Prepare
                wallet={wallet}
                onWallet={setWallet}
                checked={checked}
                onChecked={setChecked}
                onRehearse={() => rehearse()}
                onNext={() => show('lookup')}
                onBack={() => show('start')}
                alert={alert}
                autoFocus={focus}
              />
            ) : (
              <Start onNext={() => show('wallet')} alert={alert} autoFocus={focus} />
            )}
          </div>
        </main>
        {(!account || readOnly || track.open) && <NeverAsks />}
        <Glossary />
        <OfficialInfo />
      </div>
      <Footer links={['verify', 'guide']} />
    </LangContext.Provider>
  );
}
