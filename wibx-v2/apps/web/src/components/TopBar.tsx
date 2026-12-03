// TopBar on every page: the fork banner (31337 builds only, not dismissible), the official-site line, then the
// header bar with the Wibx logo, the PT/EN language toggle and the light/dark toggle (theme.ts), followed by `children` (the app's connect/account
// button). Imports neither build.ts nor the wallet layer, so the pre-launch page (no deployment) can use it.
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useT, type Lang } from '../i18n.ts';
import { initialTheme, saveTheme, type Theme } from '../theme.ts';
import { SiteBar } from './Trust.tsx';
import { Icon } from './ui.tsx';

const LANGS: [Lang, string][] = [
  ['pt-BR', 'PT'],
  ['en', 'EN'],
];

export function TopBar({ lang, onLang, fork = false, children }: { lang: Lang; onLang(l: Lang): void; fork?: boolean; children?: ReactNode }) {
  const tr = useT();
  const [theme, setTheme] = useState<Theme>(initialTheme);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const next = theme === 'dark' ? 'light' : 'dark';
  const toggle = () => {
    setTheme(next);
    saveTheme(next);
  };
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
          <button type="button" className="theme-toggle" aria-label={tr(`theme.${next}`)} onClick={toggle}>
            <Icon name={next === 'dark' ? 'moon' : 'sun'} size={20} />
          </button>
          {children}
        </div>
      </header>
    </>
  );
}
