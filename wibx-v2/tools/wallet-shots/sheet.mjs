// Contact sheet for the guides: lays captured screens out in a numbered grid (device screens upscaled with no
// smoothing, so the pixels stay crisp) and saves one PNG via headless Chromium.
// PIXEL=1 for device screens (upscaled, no smoothing). Usage: node sheet.mjs <out.png> <cols> <cellWidthPx> "<image path>|<caption>" ...
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const [out, cols, width, ...items] = process.argv.slice(2);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cells = items.map((it, i) => {
  // Optional 3rd field "x,y,w,h,naturalWidth" crops the image to that pixel box (e.g. a popup inside a full window).
  const [path, caption = '', crop] = it.split('|');
  const src = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  let img = `<img src="${src}">`;
  if (crop) {
    const [x, y, w, h, nat] = crop.split(',').map(Number);
    img = `<div style="aspect-ratio:${w}/${h};overflow:hidden;position:relative;border:1px solid #ddd;border-radius:6px">` +
      `<img src="${src}" style="position:absolute;border:0;border-radius:0;width:${(nat / w) * 100}%;left:${(-x / w) * 100}%;top:${(-y / h) * 100}%"></div>`;
  }
  return `<figure>${img}<figcaption><b>${i + 1}</b> ${esc(caption)}</figcaption></figure>`;
});
const html = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;padding:24px;background:#fff;font:15px/1.35 system-ui,-apple-system,sans-serif;color:#111}
  .g{display:grid;grid-template-columns:repeat(${cols},${width}px);gap:20px 16px;align-items:start}
  figure{margin:0} img{width:100%;image-rendering:${process.env.PIXEL ? "pixelated" : "auto"};border:1px solid #ddd;border-radius:6px;background:#000;display:block}
  figcaption{margin-top:6px} b{display:inline-block;min-width:22px;height:22px;border-radius:11px;background:#1D4ED8;color:#fff;text-align:center;font-size:13px;line-height:22px;margin-right:4px}
</style><div class="g">${cells.join('')}</div>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 48 + Number(cols) * (Number(width) + 16), height: 300 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: 'load' });
await page.locator('.g').screenshot({ path: out });
await browser.close();
console.log(out);
