// The band on top of a screen that says which of the three places the person is in: training (dashed blue, nothing is
// real), lookup (grey, read only) or the real migration (green, with its trail of four). Nothing else uses these looks.
import { useT } from '../i18n.ts';

const TRAIL = ['stage.connect', 'stage.approve', 'stage.migrate', 'stage.done'] as const;

export function ModeBand({ mode, at, onExit }: { mode: 'training' | 'lookup' | 'real'; at?: number; onExit?: () => void }) {
  const tr = useT();
  return (
    <div className={`mode mode-${mode}`} role="note">
      <p>
        <strong>{tr(`mode.${mode}`)}</strong> · {tr(`mode.${mode}Body`)}
      </p>
      {onExit && mode !== 'real' && (
        <button type="button" className="link" onClick={onExit}>
          {tr(`mode.${mode}Exit`)}
        </button>
      )}
      {at !== undefined && (
        <ol aria-label={tr('rail.heading')}>
          {TRAIL.map((k, i) => (
            <li key={k} aria-current={i === at ? 'step' : undefined}>
              {i < at && <span aria-hidden="true">✓ </span>}
              {tr(k)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
