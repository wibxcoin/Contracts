// A1: the one place that names the official site. Every text that shows the address reads SITE_HOST through the {site}
// placeholder, and vite.config.ts writes it into the og:url/og:image of the HTML entries.
// TODO(Vagner): domínio final em configuração; quando estiver no ar, trocar só aqui e testar nele.
export const SITE_HOST = 'migracao.wibx.io';
// What the address bar must end with (A2). Derived, so a new SITE_HOST under another parent domain updates it too.
export const SITE_SUFFIX = SITE_HOST.slice(SITE_HOST.indexOf('.'));
export const SITE_URL = `https://${SITE_HOST}`;

// Same-origin static pages of this build.
export const VERIFY_PATH = '/verificar/';
export const GUIDE_PATH = '/guia/';

// Vars every page text may use.
export const SITE_VARS = { site: SITE_HOST, suffix: SITE_SUFFIX };

// F3: the HTML entries name the site through %SITE_HOST%, %SITE_SUFFIX% and %SITE_URL% (og:url, og:image must be
// absolute); both Vite configs fill them at build time from the constants above.
export function fillSite(html: string): string {
  return html.replaceAll('%SITE_HOST%', SITE_HOST).replaceAll('%SITE_SUFFIX%', SITE_SUFFIX).replaceAll('%SITE_URL%', SITE_URL);
}

// F1: the official channels, as published on the company site wibx.io (footer: LinkedIn and Contato; header: the
// other profiles), read on 2026-11-30. wibx.io itself is the reference: /verificar/ tells users to type it.
export const COMPANY_SITE = 'https://wibx.io';
export const CONTACT_URL = 'https://wibx.io/empresa#contato';
export const CHANNELS: readonly (readonly [name: string, url: string])[] = [
  ['LinkedIn', 'https://www.linkedin.com/company/wibxcompany'],
  ['Instagram', 'https://www.instagram.com/wibxcompany/'],
  ['X', 'https://x.com/wibxcompany'],
  ['Facebook', 'https://www.facebook.com/wibx.oficial'],
  ['YouTube', 'https://www.youtube.com/@WibxCompany'],
];
