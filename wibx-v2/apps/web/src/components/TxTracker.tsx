// Screen 3 (C-07, C-15; WEB-06, WEB-09). One row per sent tx, each waiting for its receipt with timeout 0 (a slow tx
// stays pending, never failed). viem's onReplaced: only `repriced` (the same tx with new fees) moves the row (in place)
// and its stored entry to the new hash. `replaced` (another tx took the nonce, CR-03) and `cancelled` are not followed:
// the old wait resolves with that tx's receipt, whose hash differs from the row's, so the row is Falhou. A final receipt removes the entry from storage while the row keeps its final state; chain state also clears
// an entry whose step is already done (approve: allowance >= amount; claim/atomic: claimed >= base + amount). The explorer link
// exists only on chain 1. A confirmed claim/atomic row turns the screen into the success one (D: what was burned and sent, the new
// token (AddToken), the leftover approval with the rows, now collapsed).
// CR-01: Migrator.claimed is cumulative, so a claim/atomic entry's step is done only at claimed >= base + amount (base =
// claimed at send time); an entry without base is never settled by chain state.
// 07-06: an atomic batch (kind calls) is one row waiting on useWaitForCallsStatus (timeout 0); wallet_getCallsStatus
// goes to the wallet, so only when it cannot answer for the id (another wallet, disconnected) the row settles on the
// chain: a Migrated(account, amount, base + amount) log from the Migrator (claimed only ever grows, so that total
// names exactly one claim of this account). A Safe account on chain 1 (07-06, C-10): each tx-row id is also followed as a
// safeTxHash through the Safe Transaction Service (queued: signatures + safeTxHash, stored as kind safe). Only when
// the service reports it executed by this very Safe does the row wait for that transactionHash's receipt on the app
// RPC; a mismatch or a service error shows safeServiceFailed. The direct receipt wait on the id keeps running, in case
// the id was a real tx hash after all. CR-02: a status-1 receipt is not enough (a Safe's failed inner call does not
// revert execTransaction): a row confirms only on its step's effect log in the receipt (approve: Approval(account,
// BUILD.migrator) from BUILD.oldToken; claim: Migrated(account, amount) from BUILD.migrator), and a Safe row also needs
// the service's isSuccessful === true. A receipt of the row's own tx without that is Falhou. IN-08: the service is asked
// only for a contract account that answers Safe's getThreshold(), so other smart wallets' hashes never leave the app.
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { erc20Abi, getAddress, isAddressEqual, parseAbi, parseEventLogs, type Address, type Hex, type TransactionReceipt } from 'viem';
import { useBytecode, usePublicClient, useReadContract, useWaitForCallsStatus, useWaitForTransactionReceipt } from 'wagmi';
import { migratorAbi } from '../abi.ts';
import { BUILD, explorerUrl } from '../build.ts';
import { useEligibility, type Eligibility } from '../eligibility.ts';
import { receiptErrorKey } from '../errors.ts';
import { isContractAccount, useSafeTx } from '../safe.ts';
import { formatAmount } from '../format.ts';
import { LangContext, useT, type Key } from '../i18n.ts';
import { removeTx, replaceTx, upsertTx, type Step, type TxEntry } from '../txStore.ts';
import { AddToken } from './AddToken.tsx';
import { ErrorAlert } from './ErrorAlert.tsx';
import { ModeBand } from './Mode.tsx';
import { Icon } from './ui.tsx';

type Status = 'pending' | 'confirmed' | 'failed' | 'replaced' | 'queued';
// [glyph, label, palette]: the Safe queue uses the pending palette.
const BADGE: Record<Status, [string, Key, string]> = {
  pending: ['↻', 'status.pending', 'pending'],
  confirmed: ['✓', 'status.confirmed', 'confirmed'],
  failed: ['✕', 'status.failed', 'failed'],
  replaced: ['!', 'status.replaced', 'replaced'],
  queued: ['↻', 'status.safeQueue', 'pending'],
};
const SAFE_PROBE = parseAbi(['function getThreshold() view returns (uint256)']);
const LABEL: Record<Step, Key> = { approve: 'track.approve', claim: 'track.migrate', atomic: 'track.atomic' };
const reverted = (e: unknown) => receiptErrorKey(e).key === 'txReverted';
// Transport errors retry (still pending); a reverted receipt fails at once.
const retry = (_n: number, e: unknown) => !reverted(e);
// claimed at which a claim/atomic entry is done (CR-01); null without a send-time base.
const target = (e: TxEntry) => (e.base === undefined ? null : BigInt(e.base) + BigInt(e.amount));
const reached = (e: TxEntry, r: Eligibility) => {
  const t = target(e);
  return e.step === 'approve' ? r.allowance! >= BigInt(e.amount) : t !== null && r.claimed! >= t;
};

// A final row leaves storage once and re-reads the chain state (WR-01: wagmi's readContracts queries, i.e. the
// eligibility reads); a confirmed one reports up (success card).
function useSettle(account: Address, id: string, status: Status, onConfirmed: () => void) {
  const qc = useQueryClient();
  const final = status === 'confirmed' || status === 'failed';
  useEffect(() => {
    if (!final) return;
    removeTx(BUILD.chainId, account, id);
    void qc.invalidateQueries({ queryKey: ['readContracts'] });
    if (status === 'confirmed') onConfirmed();
  }, [final, id]); // eslint-disable-line react-hooks/exhaustive-deps -- once per final id
}

function Row({ step, status, hash, children }: { step: Step; status: Status; hash?: Hex; children?: ReactNode }) {
  const tr = useT();
  const [glyph, label, palette] = BADGE[status];
  const url = hash && explorerUrl(BUILD.chainId, 'tx', hash);
  return (
    <li>
      <span>{tr(LABEL[step])}</span>{' '}
      <span className={`badge badge-${palette}`}>
        <span aria-hidden="true">{glyph}</span> {tr(label)}
      </span>
      {children}
      {hash &&
        (url ? (
          <a className="link" href={url} target="_blank" rel="noopener noreferrer">
            {tr('track.explorer')}
          </a>
        ) : (
          <p className="mono">{tr('track.hash', { hash })}</p>
        ))}
    </li>
  );
}

// Display only: the screen's heading follows its rows.
function useReport(status: Status, onStatus: (s: Status) => void) {
  useEffect(() => onStatus(status), [status]); // eslint-disable-line react-hooks/exhaustive-deps -- on each new status
}

function TxRow({ account, entry, onStatus, onReplace, onConfirmed, onBack }: {
  account: Address;
  entry: TxEntry;
  onStatus(s: Status): void;
  onReplace(next: Hex): void;
  onConfirmed(): void;
  onBack(): void;
}) {
  const tr = useT();
  const id = entry.id as Hex;
  const r = useWaitForTransactionReceipt({
    hash: id,
    timeout: 0,
    scopeKey: 'track',
    onReplaced: (x) => x.reason === 'repriced' && onReplace(x.transaction.hash),
    query: { retry },
  });
  const code = useBytecode({ address: account });
  const probe = useReadContract({
    address: account,
    abi: SAFE_PROBE,
    functionName: 'getThreshold',
    query: { enabled: isContractAccount(code.data) && BUILD.chainId === 1 },
  });
  const safe = useSafeTx(id, probe.isSuccess);
  const d = safe.data;
  const mine = !!d && getAddress(d.safe) === getAddress(account);
  const queued = mine && !d.isExecuted;
  const execHash = mine && d.isExecuted ? (d.transactionHash ?? undefined) : undefined;
  const x = useWaitForTransactionReceipt({ hash: execHash, timeout: 0, scopeKey: 'safeExec', query: { retry } });
  useEffect(() => {
    if (queued && entry.kind !== 'safe') upsertTx(BUILD.chainId, account, { ...entry, kind: 'safe' });
  }, [queued]); // eslint-disable-line react-hooks/exhaustive-deps -- once when the Safe queue is seen
  const effect = (rc: TransactionReceipt) =>
    entry.step === 'approve'
      ? parseEventLogs({ abi: erc20Abi, eventName: 'Approval', logs: rc.logs }).some(
          (l) => isAddressEqual(l.address, BUILD.oldToken) && isAddressEqual(l.args.owner, account) && isAddressEqual(l.args.spender, BUILD.migrator),
        )
      : parseEventLogs({ abi: migratorAbi, eventName: 'Migrated', logs: rc.logs }).some(
          (l) => isAddressEqual(l.address, BUILD.migrator) && isAddressEqual(l.args.account, account) && l.args.amount === BigInt(entry.amount),
        );
  const own = r.isSuccess && r.data.transactionHash === id;
  const ownOk = own && effect(r.data);
  const execOk = x.isSuccess && mine && d.isSuccessful === true && effect(x.data);
  const rev = (r.isError && reverted(r.error)) || (x.isError && reverted(x.error)) || (own && !ownOk) || (x.isSuccess && !execOk);
  const failed = rev || (r.isSuccess && !own);
  const status: Status = failed ? 'failed' : ownOk || execOk ? 'confirmed' : entry.replacedFrom ? 'replaced' : queued ? 'queued' : 'pending';
  useSettle(account, id, status, onConfirmed);
  useReport(status, onStatus);
  return (
    <Row step={entry.step} status={status} hash={execHash ?? (queued ? undefined : id)}>
      {entry.replacedFrom && <p className="note">{tr('status.replacedBody', { hash: id })}</p>}
      {queued && (
        <>
          <p>{tr('status.safeSignatures', { n: String(d.confirmations), m: String(d.required) })}</p>
          <p className="mono">{tr('status.safeHash', { hash: id })}</p>
        </>
      )}
      {rev ? (
        <ErrorAlert k="txReverted" onAction={onBack} />
      ) : (
        (safe.isError || (!!d && !mine)) && <ErrorAlert k="safeServiceFailed" onAction={() => void safe.refetch()} />
      )}
    </Row>
  );
}

function CallsRow({ account, entry, onStatus, onConfirmed, onBack }: {
  account: Address;
  entry: TxEntry;
  onStatus(s: Status): void;
  onConfirmed(): void;
  onBack(): void;
}) {
  const r = useWaitForCallsStatus({ id: entry.id, timeout: 0 });
  const s = r.data?.status;
  const total = target(entry);
  const pc = usePublicClient({ chainId: BUILD.chainId });
  // Shared by every calls row of the account; polled only while the wallet cannot answer.
  const logs = useQuery({
    queryKey: ['migrated', account],
    enabled: r.isError && total !== null,
    refetchInterval: 12_000,
    queryFn: () => pc!.getContractEvents({ address: BUILD.migrator, abi: migratorAbi, eventName: 'Migrated', args: { account }, fromBlock: BigInt(BUILD.deployBlock) }),
  });
  const settled = r.isError && !!logs.data?.some((l) => l.args.amount === BigInt(entry.amount) && l.args.totalClaimed === total);
  const status: Status = s === 'failure' ? 'failed' : s === 'success' || settled ? 'confirmed' : 'pending';
  useSettle(account, entry.id, status, onConfirmed);
  useReport(status, onStatus);
  return (
    <Row step={entry.step} status={status} hash={r.data?.receipts?.at(-1)?.transactionHash}>
      {s === 'failure' && <ErrorAlert k="txReverted" onAction={onBack} />}
    </Row>
  );
}

// The Migrator allowance left after the migration, read on-chain when the success card mounts (its own query, so
// never the pre-claim value the eligibility reads still hold for a moment). After a full exact approve it is 0.
function LeftoverApproval({ account }: { account: Address }) {
  const tr = useT();
  const lang = useContext(LangContext);
  const r = useReadContract({ address: BUILD.oldToken, abi: erc20Abi, functionName: 'allowance', args: [account, BUILD.migrator] });
  return (
    <>
      <p className="address-label">{tr('success.allowance')}</p>
      <p aria-live="polite">
        {r.isSuccess
          ? r.data === 0n
            ? tr('success.allowanceZero')
            : tr('success.allowanceLeft', { amount: formatAmount(r.data, lang) })
          : tr(r.isError ? 'err.rpcFailed.title' : 'loading.reads')}
      </p>
    </>
  );
}

export function TxTracker({ account, entries, resumed, connected, onChange, onApproved, onNext, onBack, onOther }: {
  account: Address;
  entries: TxEntry[];
  resumed: boolean;
  connected: boolean;
  onChange(entries: TxEntry[]): void;
  onApproved?(amount: bigint | null): void;
  onNext(): void;
  onBack(): void;
  onOther(): void;
}) {
  const tr = useT();
  const lang = useContext(LangContext);

  const el = useEligibility(account, true);
  const r = el.state === 'done' ? el.result : null;
  useEffect(() => {
    for (const e of entries) if (r && reached(e, r)) removeTx(BUILD.chainId, account, e.id);
  }, [r?.allowance, r?.claimed]); // eslint-disable-line react-hooks/exhaustive-deps -- on each chain re-read

  const [migrated, setMigrated] = useState<TxEntry | null>(null);
  // Only an approve went through: the migration itself is still undone. Without this card users read "Aprovação
  // Confirmada" as the end and leave; it points them back to Screen 2 for step 2.
  const [approvedOnly, setApprovedOnly] = useState(false);
  const [statuses, setStatuses] = useState<Record<number, Status>>({});
  const replace = (old: string, next: Hex) => {
    replaceTx(BUILD.chainId, account, old, next);
    onChange(entries.map((e) => (e.id === old ? { ...e, id: next, replacedFrom: old as Hex } : e)));
  };

  // The screen tells the story of the latest tx; the earlier ones stay in the list below.
  const now = statuses[entries.length - 1] ?? 'pending';
  const approving = entries.every((e) => e.step === 'approve');
  const success = now === 'confirmed' ? migrated : null;
  const nextStep = now === 'confirmed' && approvedOnly && connected && approving;
  const finished = success !== null || nextStep;
  // What is happening now, in one title and one sentence. A failed row explains itself below a neutral title.
  const [title, text]: [Key, Key | null] = success
    ? ['success.heading', null]
    : nextStep
      ? ['next.heading', 'next.body']
      : now === 'failed' || now === 'confirmed'
        ? ['track.heading', null]
        : now === 'queued'
          ? ['track.safe', 'track.safeBody']
          : now === 'replaced'
            ? ['track.replaced', 'track.replacedBody']
            : approving
              ? ['track.sentApprove', 'track.sentApproveBody']
              : ['track.sentClaim', 'track.sentClaimBody'];
  const waiting = !finished && text !== null;
  return (
    <div className="page">
      {connected && <ModeBand mode="real" at={success ? 3 : approving && !nextStep ? 1 : 2} />}
      <div className="screen-head">
        {success && (
          <span className="success-mark">
            <Icon name="check" size={36} />
          </span>
        )}
        {nextStep && <p className="eyebrow">{tr('stage.oneDone')}</p>}
        {waiting && <span className="safe safe-sign">{tr(now === 'queued' ? 'status.safeQueue' : 'chip.sent')}</span>}
        <div aria-live="polite">
          <h1 className="screen-heading" tabIndex={-1}>
            {tr(title)}
          </h1>
        </div>
        {text && <p className="lead">{tr(text)}</p>}
        {success && <p className="lead">{tr('success.body', { amount: formatAmount(BigInt(success.amount), lang), address: account })}</p>}
        {resumed && !finished && <p className="note">{tr('track.resumed')}</p>}
      </div>
      {nextStep && (
        <>
          <button type="button" className="btn btn-primary btn-send is-start" onClick={onNext}>
            {tr('next.cta')}
          </button>
          <div className="panel">
            <strong>{tr('pause.title')}</strong>
            <p>{tr('pause.body')}</p>
          </div>
        </>
      )}
      {success && <AddToken connected={connected} />}
      {/* One element in every state: the rows wait for their receipts and must never remount. */}
      <details className="accordion tracking" open={!finished}>
        <summary>{tr(success ? 'track.records' : 'track.record')}</summary>
        <div>
          <ul aria-live="polite">
            {entries.map((e, i) => {
              // WR-02: a confirmed approve reports its amount up (allowanceLow on Screen 2); a confirmed claim clears it.
              const onConfirmed = () => {
                onApproved?.(e.step === 'approve' ? BigInt(e.amount) : null);
                if (e.step === 'approve') setApprovedOnly(true);
                else setMigrated(e);
              };
              const onStatus = (x: Status) => setStatuses((s) => ({ ...s, [i]: x }));
              return e.kind === 'calls' ? (
                <CallsRow key={i} account={account} entry={e} onStatus={onStatus} onConfirmed={onConfirmed} onBack={onBack} />
              ) : (
                <TxRow key={i} account={account} entry={e} onStatus={onStatus} onReplace={(next) => replace(e.id, next)} onConfirmed={onConfirmed} onBack={onBack} />
              );
            })}
          </ul>
          {success && <LeftoverApproval account={account} />}
        </div>
      </details>
      {waiting && (
        <details className="accordion">
          <summary>{tr('err.more')}</summary>
          <div>
            <p>{tr('track.more')}</p>
          </div>
        </details>
      )}
      {success && (
        <div className="panel">
          <strong>{tr('other.title')}</strong>
          <p>{tr('other.body')}</p>
          <button type="button" className="link" onClick={onOther}>
            {tr('panel.lookupAnother')}
          </button>
        </div>
      )}
      {!nextStep && (
        <button type="button" className="link is-start" onClick={onBack}>
          {tr('track.back')}
        </button>
      )}
    </div>
  );
}
