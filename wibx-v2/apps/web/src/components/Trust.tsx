// Anti-phishing blocks shared by every page (app, /verificar/, the pre-launch page). None of them reads build.ts, so
// the pre-launch build (no deployment yet) can use them too.
// SiteBar: the official address and the address-bar check, on top of every page.
// BookmarkInvite: shown until dismissed; the dismissal is kept in localStorage (a private window that refuses
// storage simply shows it again).
// NeverAsks: at the gate and in Help. Glossary: collapsed by default. Footer: the never-asks line and the verbatim disclaimer.
import { useId, useState } from 'react';
import { REHEARSAL_PATH, SITE_SUFFIX, VERIFY_PATH } from '../site.ts';
import { useT, type Key } from '../i18n.ts';
import { Icon } from './ui.tsx';

// The address-bar suffix in green; whatever follows it in the sentence ("sempre!") stands out too. Each language places
// the suffix where its own grammar wants it.
export function SiteBar() {
  const tr = useT();
  const text = tr('site.here');
  const at = text.lastIndexOf(SITE_SUFFIX);
  return (
    <p className="site-id">
      <Icon name="lock" size={16} />
      <span>
        {text.slice(0, at)}
        <strong className="site-suffix">{SITE_SUFFIX}</strong>
        <strong>{text.slice(at + SITE_SUFFIX.length)}</strong>
      </span>
    </p>
  );
}

export const BOOKMARK_KEY = 'wibx.bookmark.v1';

function seen(): boolean {
  try {
    return localStorage.getItem(BOOKMARK_KEY) === '1';
  } catch {
    return false;
  }
}

export function BookmarkInvite() {
  const tr = useT();
  const id = useId();
  const [open, setOpen] = useState(() => !seen());
  if (!open) return null;
  const close = () => {
    try {
      localStorage.setItem(BOOKMARK_KEY, '1');
    } catch {
      // Storage refused: the invite comes back on the next visit, nothing else depends on it.
    }
    setOpen(false);
  };
  return (
    <section className="callout callout-info bookmark" aria-labelledby={id}>
      <span className="callout-icon">
        <Icon name="bookmark" />
      </span>
      <div>
        <h2 id={id}>{tr('bookmark.title')}</h2>
        <p>{tr('bookmark.body')}</p>
        <p className="hint">{tr('bookmark.howto')}</p>
      </div>
      <button type="button" className="btn btn-secondary" onClick={close}>
        {tr('bookmark.dismiss')}
      </button>
    </section>
  );
}

const NEVER: Key[] = ['never.seed', 'never.key', 'never.message', 'never.unlimited', 'never.permit', 'never.send'];

export function NeverAsks() {
  const tr = useT();
  const id = useId();
  return (
    <section className="never" aria-labelledby={id}>
      <h2 id={id}>{tr('never.heading')}</h2>
      <ul>
        {NEVER.map((k) => (
          <li key={k}>
            <Icon name="stop" size={16} />
            <span>{tr(k)}</span>
          </li>
        ))}
      </ul>
      <p className="never-close">{tr('never.close')}</p>
    </section>
  );
}

const WORDS = ['wallet', 'network', 'fee', 'approve', 'migrate'] as const;

export function Glossary() {
  const tr = useT();
  return (
    <details className="glossary">
      <summary>{tr('glossary.heading')}</summary>
      <dl>
        {WORDS.map((w) => (
          <div key={w}>
            <dt>{tr(`glossary.${w}`)}</dt>
            <dd>{tr(`glossary.${w}Def`)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

// `links` lists the same-origin pages that exist in this build (none in the pre-launch build).
export function Footer({ links = [] }: { links?: ('home' | 'verify' | 'guide')[] }) {
  const tr = useT();
  const href = { home: '/', verify: VERIFY_PATH, guide: REHEARSAL_PATH } as const;
  return (
    <footer className="site-footer">
      <p className="footer-never">{tr('footer.never')}</p>
      {links.length > 0 && (
        <nav>
          {links.map((l) => (
            <a key={l} className="link" href={href[l]}>
              {tr(`footer.${l}`)}
            </a>
          ))}
        </nav>
      )}
      <p className="disclaimer">{tr('footer.disclaimer')}</p>
    </footer>
  );
}
