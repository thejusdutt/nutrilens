/**
 * Offline verification: proves the PWA works with zero network after first use.
 *
 * 1. Online: the app installs, opens a second time, and Settings → "Download
 *    all models" finishes.
 * 2. Chrome is closed and opened again with no network at all.
 * 3. Every screen draws, a photo is analysed and its plate split, and a barcode
 *    resolves from the bundled table.
 *
 * Usage: node eval/offline-test.mjs [url] [--headed]
 *   Without a URL it serves app/dist the way Cloudflare Pages does (needs
 *   `npm run build`). After a deploy, give it the live address: the app once
 *   stopped opening because of how the host answers one path, and no local
 *   server did the same.
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createDistServer } from '../tools/serve-dist.mjs';
import {
  openBrowser, assertNoNetwork, workerSettled, lookUpBarcode, analysePhoto, splitPlate,
} from './lib/browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const live = process.argv.slice(2).find((a) => /^https?:/.test(a));
const server = live ? null : createDistServer(join(root, 'app/dist'));
if (server) await new Promise((r) => server.listen(0, r));
const base = live?.replace(/\/$/, '') ?? `http://localhost:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'nutrilens-offline-'));
const trouble = [];
let browser = null;

async function open({ offline = false } = {}) {
  await browser?.close();
  browser = await openBrowser(profile, { offline });
  const page = await browser.newPage();
  await page.setViewport({ width: 520, height: 900 });
  page.on('pageerror', (e) => trouble.push(`script error: ${e.message.slice(0, 200)}`));
  page.on('requestfailed', (r) => { if (offline) trouble.push(`wanted the network: ${r.url()}`); });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    .catch((e) => { throw new Error(`the app did not open: ${e.message.split('\n')[0]}`); });
  // Drawn by the app's own script, so it on screen means the app is running.
  await page.waitForSelector('#today-root .cal-card', { timeout: 30000 });
  return page;
}

const t0 = Date.now();
const step = (text) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${text}`);

try {
  console.log(`testing ${base}`);
  let page = await open();
  if (!await workerSettled(page)) throw new Error('the service worker did not install');
  step('first visit: opens and saves itself ✓');

  page = await open();
  step('second visit: opens ✓');
  await page.evaluate(() => {
    document.getElementById('btn-settings').click();
    document.getElementById('btn-prefetch').click();
  });
  // Either end state, not just the happy one: a failed download should be
  // reported as what it is, not as a timeout.
  const label = await page.waitForFunction(
    () => /^(Available offline|Failed.*)/.exec(document.getElementById('btn-prefetch').textContent.trim())?.[0],
    { timeout: 600000, polling: 500 },
  ).then((handle) => handle.jsonValue());
  if (label !== 'Available offline') throw new Error(`"Download all models": ${label}`);
  // The barcode table is fetched in the background, not by the button.
  await page.waitForFunction(() => fetch('/data/barcodes.json').then((r) => r.json())
    .then((meta) => caches.match(`/data/${meta.file}`)).then(Boolean), { timeout: 120000, polling: 500 });
  step('models and barcode table saved ✓');

  page = await open({ offline: true });
  await assertNoNetwork(page);
  trouble.length = 0; // that check is the one request allowed to fail
  const fonts = await page.evaluate(() => document.fonts.ready.then((set) => [...set].map((f) => `${f.family}: ${f.status}`)));
  if (!fonts.some((f) => f.endsWith('loaded')) || fonts.some((f) => f.endsWith('error'))) throw new Error(`fonts: ${fonts.join(', ')}`);
  if (!await page.evaluate(() => crossOriginIsolated)) throw new Error('not cross-origin isolated: photo analysis would run on one thread');
  step('no network: the app opens, with its fonts and threads ✓');

  for (const view of ['nutrition', 'progress', 'more', 'diary']) {
    await page.evaluate((v) => document.querySelector(`.tab-btn[data-view="${v}"]`).click(), view);
    await page.waitForFunction((v) => document.getElementById(`view-${v}`).innerText.trim().length > 60, { timeout: 10000 }, view);
  }
  for (const [button, view] of [['more-myfoods', 'myfoods'], ['more-settings', 'settings']]) {
    await page.evaluate((id) => document.getElementById(id).click(), button);
    await page.waitForFunction((v) => document.getElementById(`view-${v}`).innerText.trim().length > 20, { timeout: 10000 }, view);
  }
  await page.waitForFunction(() => /packaged products stored/.test(document.getElementById('barcode-db-status').textContent), { timeout: 15000 });
  step('no network: every screen draws ✓');

  const sheet = await lookUpBarcode(page, '5449000000996');
  if (!sheet.includes('offline database')) throw new Error(`barcode did not resolve: ${sheet.slice(0, 200)}`);
  step('no network: a barcode resolves ✓');

  page = await open({ offline: true });
  const photo = await analysePhoto(page, join(root, 'eval/data/smoke_0_beignets.jpg'));
  // Naming a dish is not enough: a run that reports no energy proves nothing.
  if (!photo.dishes[0] || !(photo.kcal > 0)) throw new Error(`photo analysis: ${JSON.stringify(photo)}`);
  step(`no network: a photo is analysed ✓ → ${photo.dishes[0]}, ${photo.kcal} kcal`);
  const split = await splitPlate(page);
  if (!split.split || !(split.kcal > 0)) throw new Error(`splitting the plate: ${JSON.stringify(split)}`);
  step(`no network: the plate is split ✓ → ${split.dishes.join(' + ')}, ${split.kcal} kcal`);

  if (trouble.length) throw new Error(trouble.join('\n  '));
  console.log('OFFLINE TEST PASS');
} catch (err) {
  console.error('OFFLINE TEST FAIL:', err.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server?.close();
  server?.closeAllConnections();
  rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
