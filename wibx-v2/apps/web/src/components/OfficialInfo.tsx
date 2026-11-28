// WEB-12: official addresses, root and snapshot block in full (never truncated: anti-phishing), with the live
// on-chain root check and the snapshot block date. On chain 1 each address and the block link to etherscan.io;
// on the fork they are plain text.
import { BUILD, explorerUrl } from '../build.ts';
import { useContext } from 'react';
import { useRootCheck, useSnapshotDate } from '../eligibility.ts';
import { LangContext, useT, type Key } from '../i18n.ts';

const CHECK: Record<ReturnType<typeof useRootCheck>['status'], Key> = {
  pending: 'loading.proof',
  error: 'err.rpcFailed.title',
  ok: 'info.rootOk',
  bad: 'info.rootBad',
};

function Value({ kind, value, text = value }: { kind?: 'address' | 'block'; value: string; text?: string }) {
  const url = kind && explorerUrl(BUILD.chainId, kind, value);
  return url ? (
    <a className="link mono" href={url} target="_blank" rel="noopener noreferrer">
      {text}
    </a>
  ) : (
    <span className="mono">{text}</span>
  );
}

export function OfficialInfo() {
  const tr = useT();
  const check = useRootCheck();
  const date = useSnapshotDate(useContext(LangContext));
  return (
    <section className="official">
      <h2>{tr('info.heading')}</h2>
      <p>{tr('info.intro')}</p>
      <dl>
        <dt>{tr('info.wbx')}</dt>
        <dd><Value kind="address" value={BUILD.wbx} /></dd>
        <dt>{tr('info.migrator')}</dt>
        <dd><Value kind="address" value={BUILD.migrator} /></dd>
        <dt>{tr('info.old')}</dt>
        <dd><Value kind="address" value={BUILD.oldToken} /></dd>
        <dt>{tr('info.root')}</dt>
        <dd><Value value={BUILD.root} /></dd>
        <dt>{tr('info.block')}</dt>
        <dd><Value kind="block" value={BUILD.snapshotBlock} text={tr('info.blockValue', { N: BUILD.snapshotBlock, date: date ?? '' })} /></dd>
        <dt>{tr('info.network')}</dt>
        <dd>{tr(`network.${BUILD.chainId}`)}</dd>
      </dl>
      <p aria-live="polite">{tr(CHECK[check.status])}</p>
      <p>{tr('info.warning')}</p>
    </section>
  );
}
