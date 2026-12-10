import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BUILD } from '../build.ts';
import { fillSite, SITE_HOST, SITE_SUFFIX, SITE_URL } from '../site.ts';
import { ser } from '../test/rpc.ts';
import { SoonPage } from './SoonPage.tsx';
import { SOON_CSP } from './soonCsp.ts';
import { VerifyPage } from './VerifyPage.tsx';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const src = (rel: string) => readFileSync(resolve(WEB, rel), 'utf8');

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.resetModules();
});

const h2s = () => screen.queryAllByRole('heading', { level: 2 }).map((x) => x.textContent);

test('VerifyPage: site address, channels placeholder, official addresses from the build, scam signs, never-asks, how to report', () => {
  render(<VerifyPage />);
  const text = document.body.textContent ?? '';
  expect(
    ser([
      document.title,
      screen.queryByRole('heading', { level: 1 })?.textContent,
      h2s(),
      [BUILD.wbx, BUILD.migrator, BUILD.oldToken, BUILD.root].map((v) => screen.queryByText(v) !== null),
      text.includes('[CANAIS OFICIAIS]'),
      text.includes('A migração não tem prazo: só este site tem data, e fica no ar até 31 de dezembro de 2029.'),
      text.includes('O site oficial da migração é migracao.wibx.io.'),
      screen.queryAllByRole('link').map((a) => [a.getAttribute('href'), a.getAttribute('href')?.startsWith('/') ? null : a.textContent, a.getAttribute('target'), a.getAttribute('rel')]),
      screen.queryByRole('note')?.textContent,
    ]),
  ).toBe(
    ser([
      'Como verificar | Migração Wibx',
      'Como verificar se você está no site oficial',
      [
        'Primeira vez aqui? Salve este site nos favoritos.',
        'O endereço do site',
        'Canais oficiais',
        'Endereços oficiais dos contratos',
        'Como reconhecer um golpe',
        'Este site nunca pede',
        'Como denunciar',
      ],
      [true, true, true, true],
      false,
      true,
      true,
      [
        ...[
          'https://wibx.io',
          'https://wibx.io/empresa#contato',
          'https://www.linkedin.com/company/wibxcompany',
          'https://www.instagram.com/wibxcompany/',
          'https://x.com/wibxcompany',
          'https://www.facebook.com/wibx.oficial',
          'https://www.youtube.com/@WibxCompany',
          'https://wibx.io/empresa#contato',
        ].map((u) => [u, u, '_blank', 'noopener noreferrer']),
        ['/', null, null, null],
        ['/#ensaio', null, null, null],
      ],
      'Ambiente de teste: fork local (chain 31337). Não use fundos de verdade.',
    ]),
  );
});

test('VerifyPage switches to English: <html lang>, the title and the copy', () => {
  render(<VerifyPage />);
  fireEvent.click(screen.getByRole('button', { name: 'EN' }));
  expect(ser([document.documentElement.lang, document.title, screen.queryByRole('heading', { level: 1 })?.textContent])).toBe(
    ser(['en', 'How to verify | Wibx Migration', 'How to check that you are on the official site']),
  );
});

test('SoonPage: no wallet, no addresses; the site address, the bookmark invite, the exchange warning and never-asks', () => {
  render(<SoonPage />);
  const text = document.body.textContent ?? '';
  expect(
    ser([
      document.title,
      screen.queryByRole('heading', { level: 1 })?.textContent,
      h2s(),
      document.querySelector('.site-id')?.textContent,
      screen.queryByRole('note'),
      /0x[0-9a-fA-F]{40}/.test(text),
      text.includes('Este site fica no ar até 31 de dezembro de 2029 para ajudar você a migrar.'),
      screen.queryByRole('button', { name: 'Conectar carteira' }),
      screen.queryAllByRole('link').length,
      document.querySelector('footer .disclaimer') !== null,
    ]),
  ).toBe(
    ser([
      'Migração Wibx: em breve',
      'A migração do WBX vai acontecer neste endereço',
      ['Primeira vez aqui? Salve este site nos favoritos.', 'Seu WBX está numa corretora, como o Mercado Bitcoin?', 'Este site nunca pede'],
      'Você está em migracao.wibx.io. Confira na barra do navegador: o endereço tem que terminar em .wibx.io sempre!',
      null,
      false,
      true,
      null,
      0,
      true,
    ]),
  );
});

test('the pre-launch page never imports build.ts or the wallet layer (it must build before any deployment)', () => {
  const imports = (rel: string) => [...src(rel).matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  const files = ['src/pages/soon.tsx', 'src/pages/SoonPage.tsx', 'src/pages/StaticPage.tsx', 'src/components/TopBar.tsx', 'src/components/Trust.tsx', 'src/components/Triage.tsx', 'src/components/ui.tsx', 'src/theme.ts', 'src/i18n.ts', 'src/site.ts'];
  const bad = files.flatMap((f) => imports(f).filter((i) => /build\.ts|wallet\.ts|wagmi|inputs\.ts/.test(i!)).map((i) => `${f}: ${i}`));
  expect(ser(bad)).toBe(ser([]));
});

test('the page entries mount into #root', async () => {
  for (const [entry, heading] of [
    ['./verify.tsx', 'Como verificar se você está no site oficial'],
    ['./soon.tsx', 'A migração do WBX vai acontecer neste endereço'],
  ]) {
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => {
      await import(entry!);
    });
    expect(document.querySelector('#root h1')?.textContent).toBe(heading);
    document.body.innerHTML = '';
    vi.resetModules();
  }
});

test('SOON_CSP allows nothing external: self-only scripts, styles, fonts and connections, no frames or objects', () => {
  expect(SOON_CSP).toBe(
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  );
});

test('site.ts: one official host, its suffix and URL; fillSite writes them into the HTML placeholders', () => {
  expect(ser([SITE_HOST, SITE_SUFFIX, SITE_URL, fillSite('%SITE_HOST% %SITE_SUFFIX% %SITE_URL%/og.png %SITE_HOST%')])).toBe(
    ser(['migracao.wibx.io', '.wibx.io', 'https://migracao.wibx.io', 'migracao.wibx.io .wibx.io https://migracao.wibx.io/og.png migracao.wibx.io']),
  );
});

test('every HTML entry has its own title, description and og tags, with an in-build og:image and no external resource', () => {
  const got = ['index.html', 'verificar/index.html', 'soon.html'].map((f) => {
    const html = fillSite(src(f));
    const meta = (attr: string, name: string) => new RegExp(`<meta ${attr}="${name}" content="([^"]+)"`).exec(html)?.[1] ?? null;
    return [
      /<title>[^<]+<\/title>/.test(html),
      !!meta('name', 'description'),
      !!meta('property', 'og:title'),
      !!meta('property', 'og:description'),
      meta('property', 'og:image'),
      html.includes('%'),
      // Only the og:url/og:image metadata may name an absolute URL; nothing is loaded from elsewhere.
      [...html.matchAll(/(?:src|href)="(https?:)?\/\//g)].length,
    ];
  });
  expect(ser(got)).toBe(ser(Array(3).fill([true, true, true, true, 'https://migracao.wibx.io/og.png', false, 0])));
});
