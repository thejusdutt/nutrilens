/**
 * What a weak network does to an offline app, in real Chrome.
 *
 * eval/offline-test.mjs proves the good path: install, cut the network, use the
 * app. Each scenario here breaks one thing on the way — an update that loses a
 * file, a model that fails to download once, a full disk — and then checks that
 * the app still opens and still says something true.
 *
 * A "release" is the same build published under another version, so an update
 * can be staged without building twice.
 *
 * Usage: node eval/offline-failures.mjs [--only <regex>] [--dist <dir>] [--headed]
 * Needs `npm run build` and the photos in eval/data.
 */
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { toImage } from '@nutrilens/barcode';
import { createDistServer } from '../tools/serve-dist.mjs';
import { MODELS } from '../app/src/model-cache.js';
import {
  openBrowser, assertNoNetwork, workerSettled, lookUpBarcode, analysePhoto, tapPhoto,
} from './lib/browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const dist = resolve(arg('--dist') ?? join(root, 'app/dist'));
const only = arg('--only') ? new RegExp(arg('--only'), 'i') : null;

const COLA = '5449000000996';
const BEIGNETS = join(root, 'eval/data/smoke_0_beignets.jpg');
const table = JSON.parse(readFileSync(join(dist, 'data/barcodes.json'), 'utf8'));

const scenarios = [];
const scenario = (name, run) => { if (!only || only.test(name)) scenarios.push([name, run]); };

const results = [];

async function play([name, run]) {
  const lines = [];
  const t0 = Date.now();
  const seconds = () => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
  const check = (label, ok, got) => {
    results.push(!!ok);
    lines.push(`  ${ok ? 'ok  ' : 'FAIL'} ${seconds().padStart(5)}  ${label}${ok ? '' : ` — got ${JSON.stringify(got)}`}`);
  };
  const profile = mkdtempSync(join(tmpdir(), 'nutrilens-offline-'));
  const site = { release: 'v1', files: new Map() };
  const server = createDistServer(dist, (path) => site.files.get(path) ?? release(site, path));
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  let browser = null;
  /** Close Chrome and open the app again, as a person would later that day. */
  const open = async ({ offline = false, args = [], prepare } = {}) => {
    await browser?.close();
    browser = await openBrowser(profile, { offline, args });
    const page = await browser.newPage();
    await page.setViewport({ width: 520, height: 900 });
    await prepare?.(page);
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    // The diary is drawn by the app's own script: it on screen means the app runs.
    const version = await page.waitForSelector('#today-root .cal-card', { timeout: 10000 })
      .then(() => page.evaluate(() => document.documentElement.dataset.release)).catch(() => null);
    if (offline && version) await assertNoNetwork(page);
    return { page, version };
  };
  try {
    await run({ site, open, base, check, profile });
  } catch (err) {
    check('scenario ran to the end', false, err.message.split('\n')[0]);
  } finally {
    await browser?.close();
    server.close();
    server.closeAllConnections();
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    console.log([`${name} (${seconds()})`, ...lines].join('\n'));
  }
}

/** The files that differ between releases: the worker's version and a mark on the page. */
function release(site, path) {
  if (path === '/sw.js') {
    const source = readFileSync(join(dist, 'sw.js'), 'utf8');
    // A release with another barcode table is stamped for that table, as postbuild.mjs would.
    const print = (body) => createHash('sha256').update(body).digest('hex').slice(0, 16);
    const table = site.files.get('/data/barcodes.json')?.body;
    const hash = table && print(table);
    const stamped = Object.entries(site.stamped ?? {});
    return { body: source.replace(/(const SHELL_VERSION = )'[^']+'/, `$1'${site.release}'`).replace(/("\/data\/barcodes\.json":)"\w+"/, (all, key) => (hash ? `${key}"${hash}"` : all))
      .replace(/"(\/[^"]+)":"\w{16}"/g, (all, url) => { const own = stamped.find(([u]) => u === url); return own ? `"${url}":"${print(own[1])}"` : all; }) };
  }
  if (path === '/') {
    return { body: readFileSync(join(dist, 'index.html'), 'utf8').replace('<html', `<html data-release="${site.release}"`) };
  }
  return null;
}

const saved = (page, path) => page.evaluate((p) => caches.match(p).then(Boolean), path);
const waitSaved = (page, path, timeout = 60000) => page.waitForFunction(
  (p) => caches.match(p).then(Boolean), { timeout, polling: 250 }, path,
).then(() => true, () => false);

/** Press "Save the camera now" and return what the button says at the end. */
async function pressDownload(page) {
  await page.evaluate(() => document.getElementById('btn-prefetch').click());
  const label = await page.waitForFunction(() => /Available offline|Failed.*/.exec(document.getElementById('btn-prefetch').textContent)?.[0],
    { timeout: 60000, polling: 100 });
  return label.jsonValue();
}

// The two that read photos come first: they take a minute, the rest seconds.
scenario('after one photo online, photos work offline', async ({ open, check }) => {
  const online = await open();
  await workerSettled(online.page);
  const first = await analysePhoto(online.page, BEIGNETS);
  check('first photo, online', first.kcal > 0, first);
  check('the camera was saved along with it', await waitSaved(online.page, MODELS.recognizer, 15000));

  const { page } = await open({ offline: true });
  const photo = await analysePhoto(page, BEIGNETS);
  check('photo, offline', photo.kcal > 0, photo);
  const tapped = await tapPhoto(page);
  check('tapping a food in it, offline', tapped.kcal > 0 && !tapped.message, tapped);
});

scenario('a camera that failed to download can be fetched again', async ({ site, open, check }) => {
  site.files.set(MODELS.recognizer, { drop: true });
  const { page } = await open();
  const failed = await analysePhoto(page, BEIGNETS);
  check('the photo says what is missing', /Save the camera now/.test(failed.message), failed);
  site.files.clear();
  const retried = await analysePhoto(page, BEIGNETS);
  check('the next photo is read once the download works', retried.kcal > 0 && !retried.message, retried);
  check('and nothing claims to be downloading still', retried.downloading === null, retried.downloading);
});

scenario('the app opens again after the first visit', async ({ open, check }) => {
  const first = await open();
  check('first visit', first.version === 'v1', first.version);
  check('the whole app was saved', await workerSettled(first.page));
  const second = await open();
  check('second visit, online', second.version === 'v1', second.version);
  const third = await open({ offline: true });
  check('third visit, offline', third.version === 'v1', third.version);
});

scenario('an update that loses a file leaves the old version working', async ({ site, open, check }) => {
  await workerSettled((await open()).page);
  site.release = 'v2';
  site.files.set('/assets/index.js', { drop: true });
  await workerSettled((await open()).page);
  const broken = await open({ offline: true });
  check('offline after the failed update', broken.version === 'v1', broken.version);

  site.files.clear();
  await workerSettled((await open()).page);
  const updated = await open({ offline: true });
  check('offline after the update succeeds', updated.version === 'v2', updated.version);
});

scenario('an update that gets files of two versions is not used', async ({ site, open, check }) => {
  await workerSettled((await open()).page);
  site.release = 'v2';
  // The release has new weights, but a network still spreading it answers with the previous ones.
  site.stamped = { '/data/dishes.bin': 'the weights of v2' };
  await workerSettled((await open()).page);
  const mixed = await open({ offline: true });
  check('offline after the mixed update', mixed.version === 'v1', mixed.version);
  site.files.set('/data/dishes.bin', { body: site.stamped['/data/dishes.bin'] });
  await workerSettled((await open()).page);
  const updated = await open({ offline: true });
  check('offline once all of it is there', updated.version === 'v2', updated.version);
});

scenario('a phone that an old version locked out gets back in', async ({ site, open, check }) => {
  // What every version up to December 2026 did: save '/index.html' the way
  // Cloudflare Pages answers it, as a redirect, and open the app from that.
  site.release = 'old';
  site.files.set('/sw.js', { body: `const shell = caches.open('nutrilens-shell-old');
    addEventListener('install', (e) => e.waitUntil(shell.then((c) => c.add('/index.html')).then(() => skipWaiting())));
    addEventListener('activate', (e) => e.waitUntil(clients.claim()));
    addEventListener('fetch', (e) => { if (e.request.mode === 'navigate') e.respondWith(shell.then((c) => c.match('/index.html'))); });` });
  const first = await open();
  await workerSettled(first.page);
  check('the old version opens once', first.version === 'old', first.version);

  // The fix is out, but its largest file does not get through yet.
  site.release = 'new';
  site.files.clear();
  site.files.set('/ort/ort-wasm-simd-threaded.wasm', { drop: true });
  const locked = await open();
  check('and not a second time', locked.version === null, locked.version);
  const back = await open();
  check('while that page was failing, the new version mended the old one', back.version === 'old', back.version);
  check('which still has its threads', await back.page.evaluate(() => crossOriginIsolated));

  site.files.clear();
  await workerSettled((await open()).page);
  const updated = await open({ offline: true });
  check('and the new version takes over once it is complete', updated.version === 'new', updated.version);
});

scenario('a first visit that lost a file is finished later', async ({ site, open, check }) => {
  for (const url of Object.values(MODELS)) site.files.set(url, { body: Buffer.alloc(1e5, 1) }); // stand-ins
  site.files.set('/assets/index.css', { drop: true });
  const { page } = await open();
  check('an incomplete app does not count as saved', !await workerSettled(page));
  const failed = await pressDownload(page);
  check('and the download button says so', failed.startsWith('Failed: the app itself'), failed);

  site.files.delete('/assets/index.css');
  await page.setOfflineMode(true);
  await page.setOfflineMode(false); // the connection comes back while the app is open
  const finished = await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated', { timeout: 20000 })
    .then(() => true, () => false);
  check('coming back online finishes it', finished);
  const label = await pressDownload(page);
  check('then the button succeeds', label === 'Available offline', label);
  const offline = await open({ offline: true });
  check('and the app opens offline', offline.version === 'v1', offline.version);
});

scenario('barcodes keep working when an update changes the table', async ({ site, open, check }) => {
  const oldTable = `/data/${table.file}`;
  const newTable = '/data/barcodes-0000000000.bin.gz';
  const v1 = await open();
  await workerSettled(v1.page);
  check('table saved on the first visit', await waitSaved(v1.page, oldTable));

  site.release = 'v2';
  site.files.set('/data/barcodes.json', { body: JSON.stringify({ ...table, file: newTable.slice('/data/'.length) }) });
  site.files.set(newTable, { drop: true });
  await workerSettled((await open()).page);
  const offline = await open({ offline: true });
  check('offline, updated app', offline.version === 'v2', offline.version);
  const sheet = await lookUpBarcode(offline.page, COLA);
  check('the previous table answers', sheet.includes('offline database'), sheet.slice(0, 120));

  site.files.set(newTable, { body: readFileSync(join(dist, oldTable)), type: 'application/octet-stream' });
  const online = await open();
  check('the new table is fetched once online', await waitSaved(online.page, newTable));
  // It is deleted after the new one is saved, so give that a moment.
  for (let i = 0; i < 20 && await saved(online.page, oldTable); i++) await new Promise((r) => { setTimeout(r, 250); });
  check('and replaces the previous one', !(await saved(online.page, oldTable)));
});

scenario('the new barcode table arrives in the same session as the update', async ({ site, open, check }) => {
  const newTable = '/data/barcodes-0000000000.bin.gz';
  const { page } = await open();
  await workerSettled(page);
  site.release = 'v2';
  site.files.set('/data/barcodes.json', { body: JSON.stringify({ ...table, file: newTable.slice('/data/'.length) }) });
  site.files.set(newTable, { body: readFileSync(join(dist, 'data', table.file)), type: 'application/octet-stream' });
  await workerSettled(page);
  check('saved without another visit', await waitSaved(page, newTable, 15000));
});

scenario('a photo with no models on the device says what to do', async ({ open, check }) => {
  await workerSettled((await open()).page);
  const { page } = await open({ offline: true });
  const photo = await analysePhoto(page, BEIGNETS);
  check('the message names the fix', /Save the camera now/.test(photo.message), photo);
});

scenario('scanning works while Android has no barcode library yet', async ({ open, check, profile }) => {
  // A still of the barcode, as the camera.
  const [W, H] = [640, 480];
  const code = toImage(COLA, { moduleWidth: 5, height: 240 });
  const luma = Buffer.alloc(W * H, 235);
  for (let y = 0; y < code.height; y++) {
    for (let x = 0; x < code.width; x++) {
      luma[(y + ((H - code.height) >> 1)) * W + x + ((W - code.width) >> 1)] = code.data[(y * code.width + x) * 4] ? 235 : 16;
    }
  }
  const video = join(profile, 'barcode.y4m');
  writeFileSync(video, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\nFRAME\n`), luma, Buffer.alloc(W * H / 2, 128)]));

  const { page } = await open({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
    // Chromium's Android detector returns an empty list, not an error, until
    // Play Services has downloaded the library behind it.
    prepare: (p) => p.evaluateOnNewDocument(() => {
      globalThis.BarcodeDetector = class {
        static async getSupportedFormats() { return ['ean_13', 'ean_8', 'upc_a', 'upc_e']; }
        async detect() { return []; }
      };
    }),
  });
  await page.evaluate(() => document.getElementById('btn-photo').click());
  await page.waitForSelector('#add-barcode');
  await page.evaluate(() => document.getElementById('add-barcode').click());
  const sheet = await page.waitForSelector('.sheet .detail-summary', { timeout: 20000 })
    .then(() => page.$eval('.sheet', (n) => n.textContent), () => null);
  check('our own decoder reads it', sheet?.includes(COLA), sheet ?? 'still looking after 20 s');
});

scenario('a full disk is not reported as "Available offline"', async ({ site, open, base, check }) => {
  for (const url of Object.values(MODELS)) site.files.set(url, { body: Buffer.alloc(4e6, 1) }); // stand-ins
  const { page } = await open();
  await workerSettled(page);
  const cdp = await page.createCDPSession();
  const { usage } = await cdp.send('Storage.getUsageAndQuota', { origin: base });
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: base, quotaSize: usage + 2e6 });
  const full = await pressDownload(page);
  check('the button reports the failure', full.startsWith('Failed'), full);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: base });
  const room = await pressDownload(page);
  check('and succeeds once there is room', room === 'Available offline', room);
});

// Every scenario has its own server, port and Chrome profile, so they can run
// side by side.
const queue = [...scenarios];
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) await play(queue.shift());
}));

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length} checks, ${failed} failure(s)\nOFFLINE FAILURES ${failed ? 'FAIL' : 'PASS'}`);
process.exitCode = failed ? 1 : 0;
