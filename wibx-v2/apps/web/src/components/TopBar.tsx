// TopBar on every page: the fork banner (31337 builds only, not dismissible), the official-site line (A2), then the
// header bar with the Wibx logo and the PT/EN language toggle, followed by `children` (the app's connect/account
// button). Imports neither build.ts nor the wallet layer, so the pre-launch page (no deployment) can use it.
import type { ReactNode } from 'react';
import { useT, type Lang } from '../i18n.ts';
import { SiteBar } from './Trust.tsx';

const LANGS: [Lang, string][] = [
  ['pt-BR', 'PT'],
  ['en', 'EN'],
];

export function TopBar({ lang, onLang, fork = false, children }: { lang: Lang; onLang(l: Lang): void; fork?: boolean; children?: ReactNode }) {
  const tr = useT();
  return (
    <>
      {fork && (
        <p className="fork-banner" role="note">
          {tr('fork.banner')}
        </p>
      )}
      <SiteBar />
      <header className="site-header">
        <span className="logo">Wibx</span>
        <div className="header-actions">
          <div role="group" aria-label={tr('lang.group')} className="lang-toggle">
            {LANGS.map(([l, label]) => (
              <button key={l} type="button" aria-pressed={l === lang} onClick={() => onLang(l)}>
                {label}
              </button>
            ))}
          </div>
          {children}
        </div>
      </header>
    </>
  );
}
