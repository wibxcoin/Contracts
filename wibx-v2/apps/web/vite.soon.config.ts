// F2: the pre-launch page as its own static build (`pnpm build:soon` -> dist-soon/), publishable before any deployment
// exists: no buildInputs (no deployments/<id>.json, no snapshot), no __BUILD__, no wallet layer. soon.html is written
// as dist-soon/index.html, with the strict SOON_CSP meta and the share image (static/og.png).
import { cpSync, renameSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { SOON_CSP } from './src/pages/soonCsp.ts';
import { fillSite } from './src/site.ts';

const web = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    { name: 'wibx-site', transformIndexHtml: { order: 'pre', handler: fillSite } },
    {
      name: 'wibx-soon',
      apply: 'build',
      transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${SOON_CSP}" />`),
      writeBundle: (out) => {
        renameSync(resolve(out.dir!, 'soon.html'), resolve(out.dir!, 'index.html'));
        cpSync(resolve(web, 'static/og.png'), resolve(out.dir!, 'og.png'));
      },
    },
  ],
  publicDir: false,
  build: { outDir: 'dist-soon', emptyOutDir: true, rollupOptions: { input: resolve(web, 'soon.html') } },
});
