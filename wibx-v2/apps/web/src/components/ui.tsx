// Small shared pieces of the migration design: line icons, callouts, the safety badges that say what a step does to the
// wallet, and the heading focus on a screen change. No wallet layer and no build.ts (the pre-launch page uses them).
import { useEffect, useRef, type ReactNode } from 'react';
import { useT, type Key } from '../i18n.ts';

const PATHS = {
  check: 'M5 12l5 5L20 7',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 8v.01M12 11v5',
  warn: 'M12 3l9 16H3zM12 10v4M12 17v.01',
  stop: 'M6 6l12 12M18 6L6 18',
  device: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 17h2',
  lock: 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4',
  bookmark: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z',
  exchange: 'M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-7 10 7z',
  wallet: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7M16 14v.01',
  down: 'M6 9l6 6 6-6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  play: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM10 8l6 4-6 4z',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19',
  moon: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z',
} as const;

export function Icon({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg className={`icon icon-${name}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

const TONE = { info: 'info', ok: 'check', warn: 'warn' } as const;

export function Callout({ tone, icon, title, children }: { tone: keyof typeof TONE; icon?: keyof typeof PATHS; title: string; children: ReactNode }) {
  return (
    <div className={`callout callout-${tone}`}>
      <span className="callout-icon">
        <Icon name={icon ?? TONE[tone]} />
      </span>
      <div>
        <strong className="callout-title">{title}</strong>
        {children}
      </div>
    </div>
  );
}

// What the step does to the wallet: green reads, blue asks for a confirmation, amber cannot be undone.
const SAFE = {
  'safe.unsigned': 'read',
  'safe.readOnly': 'read',
  'safe.unsent': 'read',
  'safe.confirm': 'sign',
  'safe.final': 'final',
} as const satisfies Partial<Record<Key, string>>;
export type SafeKey = keyof typeof SAFE;

export function Safe({ k }: { k: SafeKey }) {
  return <span className={`safe safe-${SAFE[k]}`}>{useT()(k)}</span>;
}

// Focus follows a screen change: on mount only, never on a prop flip.
export function useHeadingFocus(autoFocus?: boolean) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (autoFocus) heading.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- mount only
  return heading;
}
