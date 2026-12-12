import { expect, test } from 'vitest';
import { formatAmount, formatEth, formatExact, parseAmount } from './format.ts';
import { ser } from './test/rpc.ts';

const WBX = 10n ** 18n;

test('formatAmount groups thousands per locale and truncates to 2 decimals', () => {
  expect(ser([formatAmount(5125489957554348246791014000n, 'pt-BR'), formatAmount(5125489957554348246791014000n, 'en')])).toBe(
    ser(['5.125.489.957,55', '5,125,489,957.55']),
  );
});

test('formatAmount truncates 1.999… to 1,99 and never rounds up', () => {
  expect(formatAmount(1999999999999999999n, 'pt-BR')).toBe('1,99');
});

// WR-04: an engine without NumberFormat v3 ignores roundingMode and would round half-up; the output must not depend on it.
test('formatAmount never hands Intl a fraction it could round: 0.999 and 1.999… stay 0,99 and 1,99 without roundingMode support', () => {
  const Real = Intl.NumberFormat;
  const seen: unknown[] = [];
  const Legacy = function (lang: string, o: Intl.NumberFormatOptions = {}) {
    const { roundingMode: _ignored, ...rest } = o as Intl.NumberFormatOptions & { roundingMode?: string };
    const nf = new Real(lang, rest);
    return { format: (v: unknown) => (seen.push(v), nf.format(typeof v === 'string' ? Number(v) : (v as number))), formatToParts: (v: number) => nf.formatToParts(v) };
  } as unknown as typeof Intl.NumberFormat;
  Intl.NumberFormat = Legacy;
  try {
    expect(ser([formatAmount(999n * 10n ** 15n, 'pt-BR'), formatAmount(1999999999999999999n, 'en'), seen.every((v) => typeof v === 'bigint')])).toBe(ser(['0,99', '1.99', true]));
  } finally {
    Intl.NumberFormat = Real;
  }
});

test('formatAmount shows exactly 0.01, dust below it as < 0.01, zero and whole numbers', () => {
  const got = [
    formatAmount(10n ** 16n, 'en'),
    formatAmount(10n ** 16n - 1n, 'pt-BR'),
    formatAmount(10n ** 16n - 1n, 'en'),
    formatAmount(1n, 'en'),
    formatAmount(0n, 'pt-BR'),
    formatAmount(1500n * WBX, 'pt-BR'),
  ];
  expect(ser(got)).toBe(ser(['0.01', '< 0,01', '< 0.01', '< 0.01', '0', '1.500']));
});

test('formatExact keeps every digit with locale grouping (IN-01)', () => {
  expect(ser([formatExact(5125489957554348246791014000n, 'pt-BR'), formatExact(1n, 'en'), formatExact(1500n * WBX, 'pt-BR')])).toBe(
    ser(['5.125.489.957,554348246791014', '0.000000000000000001', '1.500']),
  );
});

test('parseAmount parses either decimal separator exactly to wei', () => {
  const got = ['1500,25', '1500.25', '1', '0.000000000000000001', ' 2 ', '1.'].map(parseAmount);
  expect(ser(got)).toBe(ser([1500250000000000000000n, 1500250000000000000000n, WBX, 1n, 2n * WBX, WBX]));
});

test('parseAmount rejects malformed or over-precise input', () => {
  const bad = ['1.0000000000000000001', '1,5.2', '1.500,25', '', '  ', '-1', '1e18', '0x10', '.5', '1 000', 'abc'];
  expect(ser(bad.map(parseAmount))).toBe(ser(bad.map(() => null)));
});

test('formatEth cuts a fee to 6 decimals per locale, never rounding up; dust shows as < 0.000001; zero is 0', () => {
  const got = [
    formatEth(1234567890123456n, 'pt-BR'),
    formatEth(1234567890123456n, 'en'),
    formatEth(1999999999999999999n, 'en'),
    formatEth(10n ** 12n, 'pt-BR'),
    formatEth(10n ** 12n - 1n, 'pt-BR'),
    formatEth(1n, 'en'),
    formatEth(0n, 'en'),
  ];
  expect(ser(got)).toBe(ser(['0,001234', '0.001234', '1.999999', '0,000001', '< 0,000001', '< 0.000001', '0']));
});
