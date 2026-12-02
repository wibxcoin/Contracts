// Light/dark theme, chosen as on wibx.io: the visitor's saved choice ('wibx-theme'), else the system
// preference. It lives on <html data-theme>, which styles.css reads. No inline script: the CSP forbids it, so the theme is
// applied by the first render (the color-scheme meta keeps the blank page in the system's colors until then).
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'wibx-theme';

export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage refused: the system preference decides.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export const currentTheme = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export function saveTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage refused: the choice lasts until the page closes.
  }
}
