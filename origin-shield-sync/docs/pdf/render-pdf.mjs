import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
const [, , input, output, shots] = process.argv;
const browser = await chromium.launch({ executablePath: '/Users/bruno.jesus/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell' });
const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
await page.goto(pathToFileURL(input).href, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
const report = await page.evaluate(() => [...document.querySelectorAll('.page')].map((pg, i) => {
  const top = pg.getBoundingClientRect().top;
  const footer = pg.querySelector('.footer');
  const limit = footer ? footer.getBoundingClientRect().top - top - 8 : pg.clientHeight;
  let max = 0;
  pg.querySelectorAll('.content *').forEach((el) => { const r = el.getBoundingClientRect(); if (r.height) max = Math.max(max, r.bottom - top); });
  const wide = [...pg.querySelectorAll('.content *')].some((el) => el.getBoundingClientRect().right > pg.getBoundingClientRect().right - 40);
  return { page: i + 1, bottom: Math.round(max), limit: Math.round(limit), overflow: max > limit, wide };
}));
console.table(report);
console.log('fonts:', await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight).join(', ')));
if (shots) { const pages = await page.$$('.page'); for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: `${shots}/p${i + 1}.png` }); }
await page.emulateMedia({ media: 'print' });
await page.pdf({ path: output, width: '794px', height: '1123px', printBackground: true, preferCSSPageSize: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
await browser.close();
