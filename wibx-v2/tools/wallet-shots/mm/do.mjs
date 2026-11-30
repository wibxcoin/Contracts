// One step against the browser from launch.mjs: `node mm/do.mjs <pageMatch> '<js using page>' [shotName]`.
// Runs the JS (async, `page` in scope) on the first tab whose URL contains pageMatch, then saves a screenshot to
// out/mm-explore/<shotName>.png and prints the visible buttons / data-testids, to map MetaMask's flows.
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const [match = '', code = '', name] = process.argv.slice(2);
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const pages = browser.contexts().flatMap((c) => c.pages());
console.log('tabs:', pages.map((p) => p.url().slice(0, 90)).join('\n      '));
const page = pages.find((p) => p.url().includes(match)) ?? pages[0];
await page.bringToFront();
if (code) await new Function('page', `return (async () => { ${code} })()`)(page);
await page.waitForTimeout(1200);
if (name) {
  const dir = new URL('../out/mm-explore/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}${name}.png` });
}
// MetaMask's LavaMoat scuttling blocks main-world evaluation: read the accessibility tree + testids instead.
console.log((await page.locator('body').ariaSnapshot()).split('\n').filter((l) => !l.includes('- option')).slice(0, 70).join('\n'));
const ids = [];
for (const el of (await page.locator('[data-testid]').all()).slice(0, 80)) if (await el.isVisible()) ids.push(await el.getAttribute('data-testid'));
console.log('testids:', ids.join(' '));
await browser.close().catch(() => {});
process.exit(0);
