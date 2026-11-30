// Opens Playwright's Chromium with the official MetaMask extension (apps/metamask) on a persistent profile
// (out/mm-profile) and exposes CDP on 9333, so mm/do.mjs can drive it step by step. Close the window to exit.
import { chromium } from '@playwright/test';

const EXT = new URL('../apps/metamask', import.meta.url).pathname;
const ctx = await chromium.launchPersistentContext(new URL('../out/mm-profile', import.meta.url).pathname, {
  headless: false,
  viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--remote-debugging-port=9333'],
});
console.log('ready');
await new Promise((r) => ctx.on('close', r));
