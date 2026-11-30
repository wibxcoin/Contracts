import { expect, test } from 'vitest';
import { ERROR_KEYS, strings, t, type Lang } from './i18n.ts';
import { ser } from './test/rpc.ts';

const LANGS: Lang[] = ['pt-BR', 'en'];
const placeholders = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();

test('t renders info.blockValue with N and drops the missing date group', () => {
  expect(t('pt-BR', 'info.blockValue', { N: '26438039' })).toBe('26438039');
});

test('t drops the date group when date is empty', () => {
  expect(t('pt-BR', 'info.blockValue', { N: '26438039', date: '' })).toBe('26438039');
});

test('t renders info.blockValue with N and date', () => {
  expect(t('pt-BR', 'info.blockValue', { N: '26438039', date: '2 de novembro de 2026' })).toBe('26438039 (2 de novembro de 2026)');
});

test('t renders panel.cap with N', () => {
  expect(t('pt-BR', 'panel.cap', { N: '26438039' })).toBe('Teto no snapshot (bloco 26438039)');
});

test('t renders a placeholder with no value as an empty string', () => {
  expect(t('pt-BR', 'info.blockValue')).toBe('');
});

test('t returns plain strings unchanged', () => {
  expect(t('pt-BR', 'network.31337')).toBe('rede de teste local (chain 31337)');
});

test('pt-BR and en have identical key lists', () => {
  expect(ser(Object.keys(strings.en).sort())).toBe(ser(Object.keys(strings['pt-BR']).sort()));
});

test('every key has the same placeholder set in pt-BR and en', () => {
  const [pt, en] = LANGS.map((l) => strings[l] as Record<string, string>);
  const diff = Object.keys(pt!).filter((k) => ser(placeholders(pt![k]!)) !== ser(placeholders(en![k] ?? '')));
  expect(ser(diff)).toBe(ser([]));
});

test('no string is empty in either language', () => {
  const empty = LANGS.flatMap((l) => Object.entries(strings[l]).filter(([, v]) => v.trim() === '').map(([k]) => `${l}:${k}`));
  expect(ser(empty)).toBe(ser([]));
});

test('ERROR_KEYS lists the 16 UI-SPEC error keys in order, each with a title and body', () => {
  expect(ser(ERROR_KEYS)).toBe(
    ser([
      'notEligible', 'blocked', 'noOldBalance', 'alreadyClaimed', 'wrongNetwork', 'rejected', 'disconnected', 'noGas', 'allowanceLow',
      'rootMismatch', 'shardFailed', 'rpcFailed', 'simulationFailed', 'txReverted', 'safeServiceFailed', 'unknown',
    ]),
  );
  const missing = ERROR_KEYS.flatMap((k) => [`err.${k}.title`, `err.${k}.body`]).filter((k) => !(k in strings['pt-BR']) || !(k in strings.en));
  expect(ser(missing)).toBe(ser([]));
});

test('the Copywriting Contract keys are present', () => {
  const want = [
    'cta.connect', 'cta.approve', 'cta.migrate', 'cta.atomic', 'cta.readOnly', 'cta.watch', 'empty.heading', 'empty.body', 'confirm.migrate',
    'app.title', 'lang.group', 'connect.account', 'connect.connecting', 'fork.banner',
    'lookup.heading', 'lookup.label', 'lookup.placeholder', 'lookup.hint', 'lookup.cta', 'lookup.invalid',
    'panel.heading', 'panel.headingReadOnly', 'panel.cap', 'panel.claimed', 'panel.oldBalance', 'panel.claimable', 'panel.newBalance',
    'panel.shortfall', 'panel.lookupAnother', 'amount.label', 'amount.max', 'amount.maxAria', 'amount.zero', 'amount.exceeds',
    'amount.format', 'steps.heading', 'steps.approve', 'steps.approveDone', 'steps.migrate', 'steps.atomic', 'steps.exactNote',
    'loading.shard', 'loading.reads', 'loading.proof', 'loading.simulate', 'loading.signature', 'proof.ok',
    'track.heading', 'track.approve', 'track.migrate', 'track.atomic', 'status.awaiting', 'status.pending', 'status.confirmed',
    'status.failed', 'status.replaced', 'status.replacedBody', 'status.safeQueue', 'status.safeSignatures', 'status.safeHash',
    'track.explorer', 'track.hash', 'track.resumed', 'success.heading', 'success.body', 'watch.done', 'watch.failed', 'track.back',
    'err.wrongNetwork.action', 'err.allowanceLow.action', 'err.allowanceLow.secondary', 'err.shardFailed.action', 'err.rpcFailed.action',
    'err.txReverted.action', 'err.safeServiceFailed.action', 'network.1', 'network.31337',
  ];
  expect(ser(want.filter((k) => !(k in strings['pt-BR'])))).toBe(ser([]));
});

test('selected strings are copied verbatim from the UI-SPEC', () => {
  const got = [
    t('pt-BR', 'err.notEligible.body', { N: '26438039', date: '2 de novembro de 2025' }),
    t('en', 'err.alreadyClaimed.body', { cap: '1,500' }),
    t('pt-BR', 'confirm.migrate', { amount: '10', short: '0x8CE1…2C00' }),
    t('en', 'lookup.invalid'),
  ];
  expect(ser(got)).toBe(
    ser([
      'Este endereço não tinha WBX antigo no bloco 26438039 (2 de novembro de 2025). Só endereços com saldo nesse bloco podem migrar.',
      'This address already migrated its full snapshot cap (1,500 WBX). There is nothing left to migrate.',
      'Ao migrar, 10 WBX antigo serão queimados e 10 WBX novo serão enviados para 0x8CE1…2C00. Isso não pode ser desfeito.',
      'Invalid address. Paste a full Ethereum address that starts with 0x and has 42 characters.',
    ]),
  );
});
