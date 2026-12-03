// Where the person is, kept in the browser history: Back and Forward move between screens instead of leaving the site,
// and a reload keeps the screen. Display only: nothing here decides what is sent. `over` covers the current view, which
// stays mounted underneath, so a typed amount or a request open in the wallet is never lost. Going back never changes
// the wallet model already chosen.
import { useEffect, useRef, useState } from 'react';
import type { WalletId } from './wallets.ts';

export type View = 'start' | 'wallet' | 'doors' | 'lookup' | 'gate' | 'real';
export type Nav = { view: View; over: 'training' | 'help' | null; step: 'amount' | 'confirm'; moment: number; wallet: WalletId };

const START: Nav = { view: 'start', over: null, step: 'amount', moment: 0, wallet: 'metamask' };
const read = (): Nav => ({ ...START, ...(window.history.state as { nav?: Partial<Nav> } | null)?.nav });

export function useNav() {
  const [nav, setNav] = useState(read);
  const now = useRef(nav);
  const set = (n: Nav) => {
    now.current = n;
    setNav(n);
  };
  const go = (patch: Partial<Nav>, replace = false) => {
    const n = { ...now.current, ...patch };
    window.history[replace ? 'replaceState' : 'pushState']({ nav: n }, '');
    set(n);
  };
  useEffect(() => {
    // Every entry of the page carries its screen, so one without it (a link to a hash) is not a step back.
    window.history.replaceState({ nav: now.current }, '');
    const pop = () => window.history.state && set({ ...read(), wallet: now.current.wallet });
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  return { nav, go };
}
