// The six stages of the journey. STAGES says what each one does to the wallet; Journey is the "Seu caminho" rail beside
// every screen after the start (a row of six steps on top on a phone); StageTag is the line above a screen's heading.
// "Etapa" always means one of these six; "Passo 1 de 2 / 2 de 2" only the two wallet confirmations.
import { useT, type Key } from '../i18n.ts';
import { Safe, type SafeKey } from './ui.tsx';

export const STAGES = [
  ['prepare', 'safe.unsigned'],
  ['lookup', 'safe.unsigned'],
  ['connect', 'safe.readOnly'],
  ['approve', 'safe.confirm'],
  ['migrate', 'safe.final'],
  ['done', 'safe.confirm'],
] as const satisfies readonly (readonly [string, SafeKey])[];
export type Stage = (typeof STAGES)[number][0];
const at = (s: Stage) => STAGES.findIndex(([k]) => k === s);

export function StageTag({ stage, safe = STAGES[at(stage)]![1], detail = `stage.${stage}` }: { stage: Stage; safe?: SafeKey | null; detail?: Key }) {
  const tr = useT();
  return (
    <div className="stage-tag">
      <p className="eyebrow">{`${tr('stage.number', { n: String(at(stage) + 1) })} · ${tr(detail)}`}</p>
      {safe && <Safe k={safe} />}
    </div>
  );
}

export function Journey({ stage, prepared, onRehearse }: { stage: Stage; prepared?: string; onRehearse?: () => void }) {
  const tr = useT();
  const now = at(stage);
  return (
    <nav className="card journey" aria-label={tr('rail.heading')}>
      <p className="eyebrow">{tr('rail.heading')}</p>
      <ol className="rail">
        {STAGES.map(([k, safe], i) => (
          <li key={k} className={i < now ? 'is-done' : i === now ? 'is-now' : undefined} aria-current={i === now ? 'step' : undefined}>
            <span className="dot" aria-hidden="true">
              {i < now ? '✓' : i + 1}
            </span>
            <div>
              <p className="rail-title">{tr(`stage.${k}`)}</p>
              {i === now && <p className="rail-text">{k === 'done' ? tr('rail.doneNow') : `${tr('rail.here')} ${tr(safe)}.`}</p>}
              {i > now && <p className="rail-text">{k === 'done' ? tr('rail.doneLater') : `${tr(safe)}.`}</p>}
              {k === 'prepare' && i < now && prepared && <p className="rail-text">{prepared}</p>}
            </div>
          </li>
        ))}
      </ol>
      {onRehearse && (
        <button type="button" className="link" onClick={onRehearse}>
          {tr('rail.rehearse')}
        </button>
      )}
    </nav>
  );
}
