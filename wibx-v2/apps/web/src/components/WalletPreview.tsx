// C2, C5: before each wallet request, what the wallet will show in plain words: the request type (approval, the
// migration's contract interaction, or both in one atomic request), the exact amount, the Migrator in full (copy +
// Etherscan) and the estimated network fee in ETH with who receives it. Display only: the request itself is built by
// claim.ts. No "check the first and last characters" advice anywhere (C4): lookalike addresses match those.
import { useContext } from 'react';
import type { Address } from 'viem';
import { BUILD } from '../build.ts';
import type { Leaf } from '../eligibility.ts';
import { useFeeEstimate, type FeeKind } from '../fee.ts';
import { formatEth } from '../format.ts';
import { LangContext, useT } from '../i18n.ts';
import { Value } from './Address.tsx';

const TYPE = { approve: 'preview.typeApprove', claim: 'preview.typeClaim', atomic: 'preview.typeAtomic' } as const;

export function WalletPreview({ account, kind, amount, exact, leaf, enabled }: {
  account: Address;
  kind: FeeKind;
  amount: bigint | null;
  exact: string; // the exact amount, formatted
  leaf: Leaf;
  enabled: boolean;
}) {
  const tr = useT();
  const lang = useContext(LangContext);
  const fee = useFeeEstimate({ account, kind, amount, leaf, enabled });
  const feeText = fee.isSuccess ? tr('fee.value', { fee: formatEth(fee.data, lang) }) : fee.isError || !enabled || amount === null ? tr('fee.unavailable') : tr('fee.loading');
  return (
    <section className="preview" aria-label={tr('preview.heading')}>
      <h2>{tr('preview.heading')}</h2>
      <p className="hint">{tr('preview.intro')}</p>
      <dl>
        <dt>{tr('preview.type')}</dt>
        <dd>{tr(TYPE[kind])}</dd>
        <dt>{tr('preview.amount')}</dt>
        <dd>
          {kind !== 'claim' && <p>{tr('preview.amountApprove', { amount: exact })}</p>}
          {kind !== 'approve' && <p>{tr('preview.amountClaim', { amount: exact })}</p>}
        </dd>
        <dt>{tr('preview.contract')}</dt>
        <dd>
          <Value chainId={BUILD.chainId} kind="address" value={BUILD.migrator} copy={tr('preview.contract')} />
          <p className="hint">{tr('preview.contractHint')}</p>
        </dd>
        <dt>{tr('info.network')}</dt>
        <dd>{tr(`network.${BUILD.chainId}`)}</dd>
        <dt>{tr('fee.label')}</dt>
        <dd aria-live="polite">
          <p>{feeText}</p>
          <p className="hint">{tr('fee.note')}</p>
        </dd>
      </dl>
    </section>
  );
}
