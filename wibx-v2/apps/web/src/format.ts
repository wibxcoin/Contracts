// Amounts are bigint wei (18 decimals) end to end. Display truncates to 2 decimals and never rounds up, on any engine
// (WR-04): the cut is done on formatUnits' exact decimal string, and Intl only groups the bigint integer part, so no
// engine (with or without NumberFormat v3 roundingMode) ever sees a digit it could round. Input parses exactly, or not
// at all.
import { formatUnits, parseUnits } from 'viem';
import type { Lang } from './i18n.ts';

const CENT = 10n ** 16n; // 0.01 WBX

// x wei in `lang`, with at most `digits` fraction digits (cut, trailing zeros dropped).
function fmt(x: bigint, lang: Lang, digits: number): string {
  const [int, frac = ''] = formatUnits(x, 18).split('.');
  const f = frac.slice(0, digits).replace(/0+$/, '');
  const nf = new Intl.NumberFormat(lang);
  return nf.format(BigInt(int!)) + (f ? nf.formatToParts(1.5).find((p) => p.type === 'decimal')!.value + f : '');
}

export function formatAmount(x: bigint, lang: Lang): string {
  if (x === 0n) return '0';
  if (x < CENT) return `< ${fmt(CENT, lang, 2)}`;
  return fmt(x, lang, 2);
}

// IN-01: every digit, for what will actually be burned (the wallet prompt shows the exact value too).
export function formatExact(x: bigint, lang: Lang): string {
  return fmt(x, lang, 18);
}

// Digits with one optional `,` or `.` decimal separator, no thousands separators, at most 18 decimals.
export function parseAmount(s: string): bigint | null {
  const v = s.trim();
  return /^\d+([.,]\d{0,18})?$/.test(v) ? parseUnits(v.replace(',', '.'), 18) : null;
}

// C5: a fee in wei as ETH, cut (never rounded up) to 6 fraction digits; dust below that shows as < 0.000001.
const MICRO = 10n ** 12n; // 0.000001 ETH
export function formatEth(x: bigint, lang: Lang): string {
  return x > 0n && x < MICRO ? `< ${fmt(MICRO, lang, 6)}` : fmt(x, lang, 6);
}
