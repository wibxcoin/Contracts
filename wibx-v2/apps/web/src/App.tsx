// The migration page: Header (the fork banner, the official-site line and the header bar, full-width outside the 640px
// column), then inside the column the first-visit bookmark invite, the wrong-network guard, the current screen (derived
// from state, no router), and on every screen the "never asks" block, the glossary and the official-addresses section
// (WEB-12); the footer (links + disclaimer) closes every screen. The account is the pasted lookup, else the connected wallet; a
// pasted address other than the connected one is read-only, and a newly connected wallet clears the lookup. Wallet
// errors (a rejected connect) show under the current screen's heading. Screen 3 (TxTracker) shows once a tx was sent
// this session, or when storage holds pending entries for the account (resumed, C-07); Back returns to Screen 2, which
// re-derives its state from the chain; an approve confirmed on Screen 3 hands its amount to Screen 2 (allowanceLow).
// Screen 2 is keyed by account (IN-03): a switched wallet never inherits the typed amount or a send. Focus moves to the
// new screen's heading on every screen change, never on the initial mount or the wallet reconnect that settles it. The language (pt-BR on every load, never
// persisted) drives LangContext, <html lang> and the title.
import { useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';
import { useConnection } from 'wagmi';
import { ClaimPanel } from './components/ClaimPanel.tsx';
import { ConnectOrLookup } from './components/ConnectOrLookup.tsx';
import { Header } from './components/Header.tsx';
import { NetworkGuard } from './components/NetworkGuard.tsx';
import { OfficialInfo } from './components/OfficialInfo.tsx';
import { BookmarkInvite, Footer, Glossary, NeverAsks } from './components/Trust.tsx';
import { TxTracker } from './components/TxTracker.tsx';
import { BUILD } from './build.ts';
import { alertOf, errorKey, type Alert, type UiError } from './errors.ts';
import { documentLang, LangContext, type Lang } from './i18n.ts';
import { loadTx, upsertTx, type TxEntry } from './txStore.ts';
import { openConnect } from './wallet.ts';

export function App() {
  const [lang, setLang] = useState<Lang>('pt-BR');
  useEffect(() => documentLang(lang, 'app.title'), [lang]);
  const conn = useConnection();
  const connected = conn.status === 'connected' ? conn.address : undefined;
  const [lookup, setLookup] = useState<Address | null>(null);
  const [alert, setAlert] = useState<Alert | null>(null);
  // "Mounted" only once wagmi's load-time reconnect has settled (WR-01): the screen a returning wallet restores on load
  // does not take focus. A user-initiated connect goes through `connecting`, after the latch, so it still focuses.
  const mounted = useRef(false);
  useEffect(() => {
    if (conn.status !== 'reconnecting') mounted.current = true;
  }, [conn.status]);
  useEffect(() => {
    if (!connected) return;
    setLookup(null);
    setAlert(null);
  }, [connected]);
  const fail = (e: UiError) => setAlert(alertOf(e));
  const connect = () => {
    setAlert(null);
    openConnect().catch((e: unknown) => fail(errorKey(e)));
  };
  const go = (a: Address | null) => {
    setAlert(null);
    setLookup(a);
  };
  const account = lookup ?? connected ?? null;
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
          {account && track.open ? (
            <TxTracker
              key={account}
              account={account}
              entries={track.entries}
              resumed={track.resumed}
              connected={!readOnly}
              onChange={(entries) => setTrack((t) => ({ ...t, entries }))}
              onApproved={(approved) => setTrack((t) => ({ ...t, approved }))}
              onBack={() => setTrack((t) => ({ ...t, open: false }))}
              autoFocus={focus}
            />
          ) : account ? (
            <ClaimPanel key={account} account={account} readOnly={readOnly} approved={track.approved} onBack={() => go(null)} onConnect={connect} onSent={sent} alert={alert} autoFocus={focus} />
          ) : (
            <ConnectOrLookup onLookup={go} onConnect={connect} alert={alert} autoFocus={focus} />
          )}
        </main>
        <NeverAsks />
        <Glossary />
        <OfficialInfo />
      </div>
      <Footer links={['verify', 'guide']} />
    </LangContext.Provider>
  );
}
