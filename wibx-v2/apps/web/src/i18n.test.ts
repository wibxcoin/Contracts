import { expect, test } from 'vitest';
import { ERROR_KEYS, strings, t, type Key, type Lang } from './i18n.ts';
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
      'notEligible', 'blocked', 'noOldBalance', 'alreadyClaimed', 'wrongNetwork', 'rejected', 'disconnected', 'noWallet', 'noGas', 'allowanceLow',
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

test('selected strings render exactly (UI-SPEC, rewritten in plain language)', () => {
  const got = [
    t('pt-BR', 'err.notEligible.body', { N: '26438039', date: '2 de novembro de 2025' }),
    t('en', 'err.alreadyClaimed.body', { cap: '1,500' }),
    t('pt-BR', 'confirm.migrate', { amount: '10', address: '0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00' }),
    t('en', 'lookup.invalid'),
  ];
  expect(ser(got)).toBe(
    ser([
      'Este endereço não tinha WBX antigo no bloco 26438039 (2 de novembro de 2025), o momento em que os saldos foram registrados. Só quem tinha saldo nesse momento pode migrar.',
      'This address already migrated its full snapshot cap (1,500 WBX). There is nothing left to migrate.',
      'Ao migrar, 10 WBX antigo serão queimados e 10 WBX novo serão enviados para 0x8CE13C17B9C9caE9193538DC2a64ca7be07E2C00. Isso não pode ser desfeito.',
      'Invalid address. Paste a full Ethereum address that starts with 0x and has 42 characters.',
    ]),
  );
});

// Every text of every page, both languages, as rendered (with the default {site}/{suffix}).
const all = LANGS.flatMap((l) => (Object.keys(strings[l]) as Key[]).map((k) => [`${l}:${k}`, t(l, k)] as const));

test('the site texts name the official address from site.ts', () => {
  expect(ser([t('pt-BR', 'site.here'), t('en', 'site.here'), t('pt-BR', 'mobile.tip')])).toBe(
    ser([
      'Você está em migracao.wibx.io. Confira na barra do navegador: o endereço tem que terminar em .wibx.io.',
      "You are on migracao.wibx.io. Check your browser's address bar: the address must end in .wibx.io.",
      'Para abrir pelo celular, digite o endereço migracao.wibx.io no navegador da sua carteira. Não clique em links recebidos.',
    ]),
  );
});

test('t lets a caller override the site vars', () => {
  expect(t('en', 'bookmark.body', { site: 'x.example' })).toContain('typing x.example.');
});

test('the exchange-customer warning, the never-asks close and the 1:1 note are verbatim', () => {
  expect(ser([t('pt-BR', 'triage.exchangeTitle') + ' ' + t('pt-BR', 'triage.exchangeBody'), t('pt-BR', 'never.close'), t('pt-BR', 'empty.body', { N: '1' })])).toBe(
    ser([
      'Seu WBX está numa corretora, como o Mercado Bitcoin? Você não precisa fazer nada. Qualquer site ou pessoa que peça para você conectar a carteira para migrar um saldo de corretora é golpe.',
      'Se pedir, feche a página.',
      'Só pode migrar quem tinha WBX antigo na carteira no bloco 1. A troca é de 1 para 1: cada WBX antigo vira um WBX novo.',
    ]),
  );
});

test('the footer disclaimer is the approved text, word for word', () => {
  expect(t('pt-BR', 'footer.disclaimer')).toBe(
    'A Wibx é uma infraestrutura digital que utiliza tokens de utilidade para registrar, incentivar e mensurar ações humanas relevantes dentro de seu ecossistema. O Token WIBX (WBX) é um token de utilidade, destinado exclusivamente ao uso operacional na plataforma, não constituindo valor mobiliário, ativo financeiro, investimento ou promessa de retorno econômico. A Wibx não oferece produtos financeiros, não realiza captação de recursos, não garante geração de renda e não promete valorização de tokens. A Wibx não vende nem intermedeia o token. Eventuais recompensas decorrem exclusivamente de ações voluntárias e podem ser utilizadas conforme as regras do ecossistema, sem garantia de conversão ou liquidez. A Wibx atua como infraestrutura complementar de engajamento e incentivo, sem substituir sistemas financeiros, meios de pagamento oficiais ou auditorias independentes.',
  );
});

// The disclaimer is exempt: its mentions are negations ("não constituindo ... investimento").
const FORBIDDEN = [
  /\bswap/i, /investiment/i, /investment/i, /\bativos?\b/i, /\basset/i, /aplica[çc][ãa]o/i, /valoriza/i, /appreciat/i, /rentab/i, /rendiment/i,
  /\byield/i, /b[ôo]nus/i, /upgrade/i, /vai subir/i, /\bganh[ea]/i, /\bearn/i, /pre[çc]o/i, /\bprice/i, /cota[çc][ãa]o/i, /\breais\b/i, /lastro/i,
  /garanti/i, /guarantee/i, /\bmoedas?\b/i, /currenc/i, /\bcoins?\b/i, /\bvale\b/i,
];
test('no text uses forbidden vocabulary outside the disclaimer', () => {
  const hits = all.filter(([k]) => !k.endsWith(':footer.disclaimer')).flatMap(([k, v]) => FORBIDDEN.filter((re) => re.test(v)).map((re) => `${k} ${re}`));
  expect(ser(hits)).toBe(ser([]));
});

test('no text spells WiBX; the company is WibxCo and the brand Wibx', () => {
  expect(ser(all.filter(([, v]) => v.includes('WiBX')).map(([k]) => k))).toBe(ser([]));
});

test('no deadline, countdown or urgency wording besides "the migration has no deadline", and no "check the first and last characters" advice', () => {
  const re = /prazo|últimas horas|contagem|corra\b|deadline|countdown|last hours|hurry|come[çc]o e (o )?fim|in[íi]cio e (o )?fim|first and last|beginning and end/i;
  // The one allowed mention is the negation itself (the date is the site's, never the migration's).
  const neg = (v: string) => v.replace(/a migração não tem prazo|the migration has no deadline/gi, '');
  expect(ser(all.filter(([, v]) => re.test(neg(v))).map(([k]) => k))).toBe(ser([]));
  expect(ser([t('pt-BR', 'triage.siteDate'), t('en', 'triage.siteDate')])).toBe(
    ser([
      'Este site fica no ar até 31 de dezembro de 2029 para ajudar você a migrar. Migre quando quiser, com calma. Depois dessa data, a migração continua possível direto pelo contrato, mas exige experiência técnica.',
      'This site stays online until 31 December 2029 to help you migrate. Migrate whenever you want, at your own pace. After that date, migrating is still possible directly through the contract, but it takes technical experience.',
    ]),
  );
});

test('the only year any text names is 2029, always as the date of this site', () => {
  const years = all.flatMap(([k, v]) => (v.match(/\b20\d\d\b/g) ?? []).map((y) => [k, y] as const));
  expect(ser([[...new Set(years.map(([, y]) => y))], [...new Set(years.map(([k]) => k.split(':')[1]))].sort()])).toBe(
    ser([['2029'], ['after.heading', 'start.badgeDate', 'triage.siteDate', 'verify.scam.deadline']]),
  );
});
