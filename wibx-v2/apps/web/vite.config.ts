import { cpSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { buildInputs, csp } from './src/inputs.ts';

// Repo root: two levels above this config's own directory.
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
// The per-wallet step-by-step guide (static HTML + screenshots), served at /guia/ and copied into dist/guia/.
const guide = resolve(root, 'docs/guia-migracao');
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };

export default defineConfig(({ command, mode }) => {
  // Fail closed: buildInputs throws before anything is written when the inputs are missing or inconsistent.
  const { build, snapshotDir } = buildInputs({
    env: loadEnv(mode, process.cwd(), 'VITE_'),
    command,
    read: (rel) => JSON.parse(readFileSync(resolve(root, rel), 'utf8')),
  });
  return {
    plugins: [
      react(),
      // Build only: the dev server injects inline scripts that script-src 'self' would block. Injected as text, not
      // a tag descriptor (which escapes ' to &#39;); the policy holds no '"' (fixed strings plus a URL origin).
      {
        name: 'wibx-guide',
        configureServer(server) {
          server.middlewares.use('/guia', (req, res, next) => {
            const path = decodeURIComponent((req.url ?? '/').split('?')[0]!);
            const file = resolve(guide, '.' + (path.endsWith('/') ? path + 'index.html' : path));
            if (!file.startsWith(guide + sep) || !existsSync(file) || !statSync(file).isFile()) return next();
            res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
            createReadStream(file).pipe(res);
          });
        },
        writeBundle: (out) => cpSync(guide, resolve(out.dir!, 'guia'), { recursive: true }),
      },
      {
        name: 'wibx-csp',
        apply: 'build',
        transformIndexHtml: (html) =>
          html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp(build)}" />`),
      },
    ],
    define: { __BUILD__: JSON.stringify(build) },
    // dist/proofs/<xx>.json + meta.json (also tree.json/report.*, so anyone can recompute the root).
    publicDir: resolve(root, snapshotDir),
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.{ts,tsx}'],
      coverage: {
        provider: 'v8',
        // Vitest 5 defaults (text, html, clover, json) plus lcov for the Codecov upload.
        reporter: ['text', 'html', 'clover', 'json', 'lcov'],
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
        thresholds: { 100: true },
      },
    },
  };
});
