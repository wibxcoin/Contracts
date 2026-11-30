// Crops a PNG to a pixel box with headless Chromium (no image library on this machine).
// Usage: node crop.mjs <in.png> <out.png> x y w h
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
const [input, out, x, y, w, h] = process.argv.slice(2);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 4000, height: 3000 }, deviceScaleFactor: 1 });
await p.setContent(`<body style="margin:0"><img src="data:image/png;base64,${readFileSync(input).toString('base64')}">`, { waitUntil: 'load' });
await p.screenshot({ path: out, clip: { x: +x, y: +y, width: +w, height: +h } });
await b.close();
