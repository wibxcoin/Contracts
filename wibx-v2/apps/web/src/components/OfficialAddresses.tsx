// The official addresses, root and snapshot block as baked into this build, in full (never truncated: anti-phishing),
// each address with a copy button; on chain 1 the addresses and the block link to etherscan.io, on the fork they are
// plain text. Static (no chain reads): the app's OfficialInfo and /verificar/ both render it, so both show the same
// values. `date` is the snapshot block date, when known.
import { Fragment } from 'react';
import { BUILD } from '../build.ts';
import { useT } from '../i18n.ts';
import { Value } from './Address.tsx';

const ADDRESSES = [
  ['info.wbx', BUILD.wbx],
  ['info.migrator', BUILD.migrator],
  ['info.old', BUILD.oldToken],
] as const;

export function OfficialAddresses({ date = '' }: { date?: string }) {
  const tr = useT();
  const id = BUILD.chainId;
  return (
    <dl className="addresses">
      {ADDRESSES.map(([k, a]) => (
        <Fragment key={k}>
          <dt>{tr(k)}</dt>
          <dd>
            <Value chainId={id} kind="address" value={a} copy={tr(k)} />
          </dd>
        </Fragment>
      ))}
      <dt>{tr('info.root')}</dt>
      <dd>
        <Value chainId={id} value={BUILD.root} />
      </dd>
      <dt>{tr('info.block')}</dt>
      <dd>
        <Value chainId={id} kind="block" value={BUILD.snapshotBlock} text={tr('info.blockValue', { N: BUILD.snapshotBlock, date })} />
      </dd>
      <dt>{tr('info.network')}</dt>
      <dd>{tr(`network.${id}`)}</dd>
    </dl>
  );
}
