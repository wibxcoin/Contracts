// Before each wallet request, what the wallet will show in plain words: the request type (approval, the migration's
// contract interaction, or both in one atomic request), the exact amount, the Migrator in full (copy + Etherscan) and the
// estimated network fee in ETH with who receives it. Display only: the request itself is built by claim.ts.
// `checks`/`onCheck` (approve and atomic requests) add the three "Vou conferir" boxes that unlock the primary in
// ClaimPanel. Beside them, only the screens of the chosen wallet that the person compares (test values). No "check the
// first and last characters" advice anywhere: lookalike addresses match those.
import { useContext, type ReactNode } from 'react';
import type { Address } from 'viem';
import { BUILD } from '../build.ts';
import type { Leaf } from '../eligibility.ts';
import { useFeeEstimate, type FeeKind } from '../fee.ts';
import { formatEth } from '../format.ts';
import { LangContext, useT } from '../i18n.ts';
import { compareShots, type LedgerId } from '../rehearsal.ts';
import { isDevice, walletName, walletOf, type WalletId } from '../wallets.ts';
import { Value } from './Address.tsx';
import { BlindSteps, Shots } from './Training.tsx';
import { Callout } from './ui.tsx';
import { WalletSwitch } from './WalletChoice.tsx';

const TYPE = { approve: 'preview.typeApprove', claim: 'preview.typeClaim', atomic: 'preview.typeAtomic' } as const;

// What the user says they will compare on the wallet screen before an approval.
export const GATE = ['preview.type', 'preview.amount', 'preview.contract'] as const;
export type GateKey = (typeof GATE)[number];

export function WalletPreview({ account, kind, amount, exact, leaf, enabled, wallet, onWallet, checks, onCheck }: {
  account: Address;
  kind: FeeKind;
  amount: bigint;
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
  const feeText = fee.isSuccess ? tr('fee.value', { fee: formatEth(fee.data, lang) }) : fee.isError || !enabled ? tr('fee.unavailable') : tr('fee.loading');
  // No wallet screen exists for the atomic request, nor for other wallets: nothing to compare with.
  const shots = kind === 'atomic' ? [] : compareShots(wallet, kind);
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
        <p>{tr('preview.intro')}</p>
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
        </dl>
        {kind !== 'atomic' && (
          <div className="stack">
            {shots.length > 0 && (
              <>
                <Shots wallet={wallet} screens={shots} />
                <p className="hint">{tr('preview.example', { wallet: walletName(wallet, tr) })}</p>
              </>
            )}
            {kind === 'claim' && (
              <Callout tone="info" icon={isDevice(wallet) ? 'device' : 'info'} title={tr(isDevice(wallet) ? 'reh.device' : 'reh.normal')}>
                <p>{tr(`claim.${wallet}`)}</p>
              </Callout>
            )}
            {/* The migration request only goes through a Ledger with Blind signing on: the Gate's steps, collapsed. */}
            {kind === 'claim' && walletOf(wallet).brand === 'Ledger' && (
              <details className="accordion">
                <summary>{tr('blind.remind')}</summary>
                <div>
                  <p>{tr(`blind.${wallet as LedgerId}`)}</p>
                  <BlindSteps wallet={wallet as LedgerId} />
                </div>
              </details>
            )}
            <WalletSwitch wallet={wallet} onWallet={onWallet} />
          </div>
        )}
      </div>
      <details className="accordion">
        <summary>{tr('preview.more')}</summary>
        <dl className="kv">
          <div>
            <dt>{tr('info.network')}</dt>
            <dd>{tr(`network.${BUILD.chainId}`)}</dd>
          </div>
          <div>
            <dt>{tr('fee.label')}</dt>
            <dd aria-live="polite">{feeText}</dd>
          </div>
        </dl>
        <p className="hint">{tr('fee.note')}</p>
      </details>
    </section>
  );
}
