// Before each wallet request, what the wallet will show in plain words: the request type (approval, the
// migration's contract interaction, or both in one atomic request), the exact amount, the Migrator in full (copy +
// Etherscan) and the estimated network fee in ETH with who receives it. Display only: the request itself is built by
// claim.ts. `checks`/`onCheck` (approve and atomic requests) add the three "Vou conferir" boxes that unlock the primary in
// ClaimPanel. The tabs show the real wallet screen (test values) next to the data. No "check the first and last characters" advice anywhere: lookalike addresses match those.
import { useContext, type ReactNode } from 'react';
import type { Address } from 'viem';
import { BUILD } from '../build.ts';
import type { Leaf } from '../eligibility.ts';
import { useFeeEstimate, type FeeKind } from '../fee.ts';
import { formatEth } from '../format.ts';
import { LangContext, useT } from '../i18n.ts';
import { walletOf, type WalletId } from '../wallets.ts';
import { Value } from './Address.tsx';
import { Shot, WalletTabs } from './Rehearsal.tsx';
import { Callout } from './ui.tsx';

const TYPE = { approve: 'preview.typeApprove', claim: 'preview.typeClaim', atomic: 'preview.typeAtomic' } as const;

// What the user says they will compare on the wallet screen before an approval.
export const GATE = ['preview.type', 'preview.amount', 'preview.contract'] as const;
export type GateKey = (typeof GATE)[number];

export function WalletPreview({ account, kind, amount, exact, leaf, enabled, wallet, onWallet, checks, onCheck }: {
  account: Address;
  kind: FeeKind;
  amount: bigint | null;
  exact: string; // the exact amount, formatted
  leaf: Leaf;
  enabled: boolean;
  wallet: WalletId;
  onWallet(w: WalletId): void;
  checks: readonly GateKey[];
  onCheck(k: GateKey): void;
}) {
  const tr = useT();
  const lang = useContext(LangContext);
  const fee = useFeeEstimate({ account, kind, amount, leaf, enabled });
  const feeText = fee.isSuccess ? tr('fee.value', { fee: formatEth(fee.data, lang) }) : fee.isError || !enabled || amount === null ? tr('fee.unavailable') : tr('fee.loading');
  const w = walletOf(wallet);
  const name = w.brand === 'MetaMask' ? w.brand : `${w.brand} ${w.model}`;
  const row = (k: GateKey, value: ReactNode) => (
    <div className="preview-row">
      <dt>{tr(k)}</dt>
      <dd>{value}</dd>
      {kind !== 'claim' && (
        <dd className="will-check">
          <label>
            <input type="checkbox" checked={checks.includes(k)} onChange={() => onCheck(k)} aria-label={`${tr('gate.check')}: ${tr(k)}`} />
            {tr('gate.check')}
          </label>
        </dd>
      )}
    </div>
  );
  return (
    <section className="preview" aria-label={tr('preview.heading')}>
      <div className="stack">
        <h2>{tr('preview.heading')}</h2>
        <p className="hint">{tr('preview.intro')}</p>
        {kind !== 'atomic' && <WalletTabs label={tr('wallet.group')} wallet={wallet} onWallet={onWallet} />}
      </div>
      <div className="two-up">
        <dl>
          {row('preview.type', tr(TYPE[kind]))}
          {row(
            'preview.amount',
            <>
              {kind !== 'claim' && <p>{tr('preview.amountApprove', { amount: exact })}</p>}
              {kind !== 'approve' && <p>{tr('preview.amountClaim', { amount: exact })}</p>}
            </>,
          )}
          {row(
            'preview.contract',
            <>
              <Value chainId={BUILD.chainId} kind="address" value={BUILD.migrator} copy={tr('preview.contract')} />
              <p className="hint">{tr('preview.contractHint')}</p>
            </>,
          )}
          <div className="preview-row">
            <dt>{tr('info.network')}</dt>
            <dd>{tr(`network.${BUILD.chainId}`)}</dd>
            <dt>{tr('fee.label')}</dt>
            <dd aria-live="polite">
              <p>{feeText}</p>
              <p className="hint">{tr('fee.note')}</p>
            </dd>
          </div>
        </dl>
        {/* No wallet screen exists for the atomic request: nothing to compare with. */}
        {kind !== 'atomic' && (
          <div className="shots">
            <Shot
              src={w[kind]}
              kind={w.brand !== 'MetaMask' ? 'device' : undefined}
              alt={tr(kind === 'approve' ? 'preview.altApprove' : 'preview.altClaim', { wallet: name })}
              caption={w.brand !== 'MetaMask' ? tr('preview.shotDevice', { wallet: name }) : tr(kind === 'approve' ? 'preview.shotMetaMaskApprove' : 'preview.shotMetaMaskClaim')}
            />
            <Callout tone="info" icon={w.id === 'metamask' ? 'info' : 'device'} title={tr(w.id === 'metamask' ? 'reh.normal' : 'reh.device')}>
              <p>{w.id === 'metamask' ? tr(kind === 'approve' ? 'reh.5.normal' : 'reh.8.normal') : tr(`device.${w.id}.${kind}`)}</p>
            </Callout>
          </div>
        )}
      </div>
    </section>
  );
}
