// Pending transactions per chain and address (C-07; WEB-06). localStorage only lets a pending id be watched again
// after a reload: the flow step is always derived from the chain, so a tampered or stale entry can at worst show a
// row that the chain then settles. Every read is validated (isEntry) and rebuilt from its allowed fields only (pick);
// corrupt JSON and storage exceptions yield []. Proofs and balances are never stored. IN-02: an entry older than 24 h
// is dropped on load (a tx dropped while the dApp was closed would otherwise reopen Screen 3 forever), except a Safe
// queue entry, which may wait days for signatures. `base` (CR-01) is the Migrator's
// cumulative claimed at send time: a claim/atomic entry only happened once claimed reaches base + amount.
import type { Hex } from 'viem';

export type Step = 'approve' | 'claim' | 'atomic';
export type TxKind = 'tx' | 'calls' | 'safe';
export type TxEntry = { step: Step; kind: TxKind; id: string; amount: string; at: number; base?: string; replacedFrom?: Hex };

const HASH = /^0x[0-9a-fA-F]{64}$/;
const UINT = /^(0|[1-9][0-9]*)$/;
export const TX_TTL = 24 * 60 * 60 * 1000;
const STEPS: readonly unknown[] = ['approve', 'claim', 'atomic'];
const KINDS: readonly unknown[] = ['tx', 'calls', 'safe'];

export function txKey(chainId: number, account: string): string {
  return `wibx.tx.v1:${chainId}:${account.toLowerCase()}`;
}

function isEntry(x: unknown): x is TxEntry {
  const e = x as Partial<Record<keyof TxEntry, unknown>> | null;
  if (typeof e !== 'object' || e === null || !STEPS.includes(e.step) || !KINDS.includes(e.kind)) return false;
  const id = e.id;
  const idOk = typeof id === 'string' && (e.kind === 'calls' ? id.length > 0 && id.length <= 4096 : HASH.test(id));
  return (
    idOk &&
    typeof e.amount === 'string' &&
    UINT.test(e.amount) &&
    Number.isFinite(e.at) &&
    (e.base === undefined || (typeof e.base === 'string' && UINT.test(e.base))) &&
    (e.replacedFrom === undefined || (typeof e.replacedFrom === 'string' && HASH.test(e.replacedFrom)))
  );
}

const pick = ({ step, kind, id, amount, at, base, replacedFrom }: TxEntry): TxEntry => ({
  step,
  kind,
  id,
  amount,
  at,
  ...(base === undefined ? {} : { base }),
  ...(replacedFrom ? { replacedFrom } : {}),
});

export function loadTx(chainId: number, account: string): TxEntry[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(txKey(chainId, account)) ?? '[]');
    const now = Date.now();
    return Array.isArray(raw) ? raw.filter((e) => isEntry(e) && (e.kind === 'safe' || now - e.at < TX_TTL)).map(pick) : [];
  } catch {
    return [];
  }
}

// An empty list removes the key. A throwing setter (quota, private mode) is ignored: tracking then lasts the session.
export function saveTx(chainId: number, account: string, entries: TxEntry[]): void {
  try {
    if (entries.length) localStorage.setItem(txKey(chainId, account), JSON.stringify(entries.map(pick)));
    else localStorage.removeItem(txKey(chainId, account));
  } catch {
    // ignored
  }
}

const update = (chainId: number, account: string, f: (l: TxEntry[]) => TxEntry[]) => {
  const next = f(loadTx(chainId, account));
  saveTx(chainId, account, next);
  return next;
};

export function upsertTx(chainId: number, account: string, entry: TxEntry): TxEntry[] {
  return update(chainId, account, (l) => (l.some((e) => e.id === entry.id) ? l.map((e) => (e.id === entry.id ? entry : e)) : [...l, entry]));
}

export function replaceTx(chainId: number, account: string, oldId: string, newId: Hex): TxEntry[] {
  return update(chainId, account, (l) => l.map((e) => (e.id === oldId ? { ...e, id: newId, replacedFrom: oldId as Hex } : e)));
}

export function removeTx(chainId: number, account: string, id: string): TxEntry[] {
  return update(chainId, account, (l) => l.filter((e) => e.id !== id));
}
