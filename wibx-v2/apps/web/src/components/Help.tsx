// Help: opens over any screen and gives back the same point with nothing lost. What went wrong, safety (never asks, the
// official addresses, how to verify) and understanding (why two confirmations, the glossary).
import { useContext } from 'react';
import { BUILD } from '../build.ts';
import { useSnapshotDate } from '../eligibility.ts';
import { LangContext, useT, type Key } from '../i18n.ts';
import { TROUBLE } from '../rehearsal.ts';
import { OfficialInfo } from './OfficialInfo.tsx';
import { Glossary, NeverAsks } from './Trust.tsx';

// Mistakes users actually made with the migrator: each one can lose WBX or block the migration.
const AVOID: readonly (readonly [Key, Key])[] = [
  ['avoid.send', 'avoid.sendBody'],
  ['avoid.exchange', 'avoid.exchangeBody'],
  ['avoid.merge', 'avoid.mergeBody'],
  ['avoid.late', 'avoid.lateBody'],
  ['avoid.fake', 'avoid.fakeBody'],
];

export function Help({ onClose, onTrain }: { onClose(): void; onTrain(): void }) {
  const tr = useT();
  const vars = { N: BUILD.snapshotBlock, date: useSnapshotDate(useContext(LangContext)) ?? '' };
  return (
    <div className="page">
      <div className="screen-head">
        <button type="button" className="link" onClick={onClose}>
          ← {tr('help.back')}
        </button>
        <h1 className="screen-heading" tabIndex={-1}>
          {tr('help.open')}
        </h1>
        <p className="lead">{tr('help.intro')}</p>
      </div>
      <section className="folds">
        <h2>{tr('trouble.heading')}</h2>
        {TROUBLE.map(([q, a]) => (
          <details key={q} className="accordion">
            <summary>{tr(q)}</summary>
            <div>
              <p>{tr(a)}</p>
            </div>
          </details>
        ))}
      </section>
      <section className="folds">
        <h2>{tr('avoid.heading')}</h2>
        {AVOID.map(([q, a]) => (
          <details key={q} className="accordion">
            <summary>{tr(q)}</summary>
            <div>
              <p>{tr(a, vars)}</p>
            </div>
          </details>
        ))}
      </section>
      <section className="folds">
        <h2>{tr('help.safety')}</h2>
        <NeverAsks />
        <OfficialInfo />
      </section>
      <section className="folds">
        <h2>{tr('help.understand')}</h2>
        <details className="accordion">
          <summary>{tr('two.heading')}</summary>
          <div>
            <p>{tr('two.approve')}</p>
            <p>{tr('two.migrate')}</p>
            <p className="is-warning">{tr('two.final')}</p>
          </div>
        </details>
        <Glossary />
        <button type="button" className="btn btn-secondary is-start" onClick={onTrain}>
          {tr('help.train')}
        </button>
      </section>
    </div>
  );
}
