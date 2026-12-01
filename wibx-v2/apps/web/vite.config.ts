import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { buildInputs, csp } from './src/inputs.ts';

// Repo root: two levels above this config's own directory.
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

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
