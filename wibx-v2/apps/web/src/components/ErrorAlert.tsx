// Renders any ErrorKey as role=alert, always in the same order: a chip with what happened to the WBX, then
// err.<k>.title, err.<k>.body with vars, the action (only when the key defines err.<k>.action and onAction is passed)
// and the secondary one, the link to the official-channels page for the keys whose text sends the user there (never a
// loose WhatsApp/Telegram/profile) and the "O que isso quer dizer?" disclosure (only when the key defines err.<k>.more).
// `full` is a screen of its own: the title is its h1. Red is only for rootMismatch, the security block.
import { strings, useT, type ErrorKey, type Key } from '../i18n.ts';
import { VERIFY_PATH } from '../site.ts';

const has = (key: string): key is Key => key in strings['pt-BR'];
// Keys whose body says "canais oficiais".
const CHANNELS: ErrorKey[] = ['blocked', 'rootMismatch'];
const CHIP: Partial<Record<ErrorKey, readonly [Key, string]>> = {
  alreadyClaimed: ['chip.ok', 'read'],
  allowanceLow: ['chip.approved', 'sign'],
  txReverted: ['chip.notMigrated', 'final'],
  safeServiceFailed: ['status.safeQueue', 'sign'],
  rootMismatch: ['chip.blocked', 'stop'],
};

export function ErrorAlert({ k, vars, full = false, onAction, onSecondary }: {
  k: ErrorKey;
  vars?: Record<string, string>;
  full?: boolean;
  onAction?: () => void;
  onSecondary?: () => void;
}) {
  const tr = useT();
  const more = `err.${k}.more`;
  const action = `err.${k}.action`;
  const secondary = `err.${k}.secondary`;
  const [chip, tone] = CHIP[k] ?? (['chip.unsent', 'read'] as const);
  const title = tr(`err.${k}.title`, vars);
  return (
    <div role="alert" className={`alert${full ? ' is-full' : ''}${k === 'rootMismatch' ? ' is-stop' : ''}`}>
      <span className={`safe safe-${tone}`}>{tr(chip)}</span>
      {full ? (
        <h1 className="screen-heading alert-title" tabIndex={-1}>
          {title}
        </h1>
      ) : (
        <strong className="alert-title">{title}</strong>
      )}
      <p>{tr(`err.${k}.body`, vars)}</p>
      {onAction && has(action) && (
        <button type="button" className="btn btn-primary" onClick={onAction}>
          {tr(action, vars)}
        </button>
      )}
      {onSecondary && has(secondary) && (
        <button type="button" className="btn btn-secondary" onClick={onSecondary}>
          {tr(secondary, vars)}
        </button>
      )}
      {CHANNELS.includes(k) && (
        <a className="link" href={VERIFY_PATH}>
          {tr('err.channels')}
        </a>
      )}
      {has(more) && (
        <details className="more">
          <summary>{tr('err.more')}</summary>
          <p>{tr(more, vars)}</p>
        </details>
      )}
    </div>
  );
}
