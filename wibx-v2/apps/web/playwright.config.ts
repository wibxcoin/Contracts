// E2E against the Phase 6 rehearsal fork: rehearse.sh in HOLD mode (anvil on 8545, claim reverted, prints
// "rehearsal ready") plus `vite preview` of the 31337 dist. Both are stopped by Playwright; no anvil survives.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4173' },
  webServer: [
    {
      name: 'fork',
      command: 'HOLD=1 bash ../../packages/contracts/script/rehearse.sh',
      wait: { stdout: /^rehearsal ready/m },
      timeout: 180_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
      reuseExistingServer: false,
    },
    {
      name: 'web',
      command: 'pnpm exec vite preview --port 4173 --strictPort --host 127.0.0.1',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
    },
  ],
});
