// Renders static/og.html to static/og.png (1200x630) with the e2e suite's Playwright Chromium. Local only.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const html = fileURLToPath(new URL('./og.html', import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(`file://${html}`);
await page.screenshot({ path: fileURLToPath(new URL('./og.png', import.meta.url)) });
await browser.close();
