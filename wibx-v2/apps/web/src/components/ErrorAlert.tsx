// Renders any ErrorKey as role=alert: err.<k>.title, err.<k>.body with vars, the plain-language "O que isso quer
// dizer?" disclosure (only when the key defines err.<k>.more), the link to the official-channels page for the keys whose
// text sends the user there (E2: never a loose WhatsApp/Telegram/profile), then the action (only when the key defines
// err.<k>.action and onAction is passed) and allowanceLow's secondary action.
import { strings, useT, type ErrorKey, type Key } from '../i18n.ts';
import { VERIFY_PATH } from '../site.ts';

const has = (key: string): key is Key => key in strings['pt-BR'];
// Keys whose body says "canais oficiais".
const CHANNELS: ErrorKey[] = ['blocked', 'rootMismatch'];

export function ErrorAlert({ k, vars, onAction, onSecondary }: { k: ErrorKey; vars?: Record<string, string>; onAction?: () => void; onSecondary?: () => void }) {
  const tr = useT();
  const more = `err.${k}.more`;
  const action = `err.${k}.action`;
  const secondary = `err.${k}.secondary`;
  return (
    <div role="alert" className="alert">
      <strong className="alert-title">{tr(`err.${k}.title`, vars)}</strong>
      <p>{tr(`err.${k}.body`, vars)}</p>
      {has(more) && (
        <details className="more">
          <summary>{tr('err.more')}</summary>
          <p>{tr(more, vars)}</p>
        </details>
      )}
      {CHANNELS.includes(k) && (
        <a className="link" href={VERIFY_PATH}>
          {tr('err.channels')}
        </a>
      )}
      {onAction && has(action) && (
        <button type="button" className="btn btn-secondary" onClick={onAction}>
          {tr(action, vars)}
        </button>
      )}
      {onSecondary && has(secondary) && (
        <button type="button" className="btn btn-secondary" onClick={onSecondary}>
          {tr(secondary, vars)}
        </button>
      )}
    </div>
  );
}
