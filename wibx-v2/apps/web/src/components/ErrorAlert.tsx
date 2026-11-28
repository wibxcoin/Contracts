// Renders any ErrorKey as role=alert: err.<k>.title, err.<k>.body with vars, then the action (only when the key
// defines err.<k>.action and onAction is passed) and allowanceLow's secondary action.
import { strings, useT, type ErrorKey, type Key } from '../i18n.ts';

const has = (key: string): key is Key => key in strings['pt-BR'];

export function ErrorAlert({ k, vars, onAction, onSecondary }: { k: ErrorKey; vars?: Record<string, string>; onAction?: () => void; onSecondary?: () => void }) {
  const tr = useT();
  const action = `err.${k}.action`;
  const secondary = `err.${k}.secondary`;
  return (
    <div role="alert" className="alert">
      <strong className="alert-title">{tr(`err.${k}.title`, vars)}</strong>
      <p>{tr(`err.${k}.body`, vars)}</p>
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
