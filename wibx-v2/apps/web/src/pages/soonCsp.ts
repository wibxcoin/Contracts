// CSP of the pre-launch build (vite.soon.config.ts). That page has no wallet, no RPC and no chain reads, so it gets a
// policy stricter than the app's (inputs.ts csp(), unchanged): only its own scripts, styles, images and fonts;
// connect-src 'self' is only for Vite's modulepreload fetches; nothing external anywhere.
export const SOON_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
