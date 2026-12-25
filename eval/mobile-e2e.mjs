/**
 * The built app driven as a phone: touch, a small screen, a camera.
 *
 * Chrome wearing a phone's screen size is still Chrome. This covers layout,
 * touch, the camera path and what the app does when a phone refuses something;
 * it cannot show that Safari's own engine runs the models.
 *
 * Usage: node eval/mobile-e2e.mjs [--headed]   (needs `npm run build` and the models)
 */
import puppeteer, { KnownDevices } from 'puppeteer-core';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createDistServer } from '../tools/serve-dist.mjs';
import { CHROME } from './lib/browser.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const server = createDistServer(join(root, 'app/dist'));
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;
const tmp = mkdtempSync(join(tmpdir(), 'nutrilens-mobile-'));
const badPhoto = join(tmp, 'IMG_0001.heic');
writeFileSync(badPhoto, 'ftypheic: not something this browser can open');

let failures = 0;
const checker = (name) => (label, ok, got = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} · ${label}${ok ? '' : ` — got ${JSON.stringify(got)}`}`);
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: !process.argv.includes('--headed'),
  protocolTimeout: 120000,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});

async function phone(name, device, { ios = false, breakThreads = false } = {}) {
  const check = checker(name);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.emulate(KnownDevices[device]);
  if (ios) {
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'standalone', { value: false }); // a Safari tab
    });
  }
  if (breakThreads) {
    // The first start reports what a phone that refuses shared memory reports.
    await page.evaluateOnNewDocument(() => {
      window.starts = [];
      window.Worker = class extends Worker {
        postMessage(msg, transfer) {
          if (msg.type === 'init') {
            window.starts.push(!!msg.singleThread);
            if (window.starts.length === 1) {
              setTimeout(() => this.onmessage({ data: { type: 'error', message: 'RangeError: Out of memory' } }));
              return;
            }
          }
          super.postMessage(msg, transfer);
        }
      };
    });
  }
  await page.goto(base);
  await page.waitForSelector('#today-root .cal-card', { timeout: 30000 });

  const settle = () => new Promise((r) => { setTimeout(r, 250); });
  const layout = async (screen) => {
    const { over, small } = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea')]
        .filter((n) => parseFloat(getComputedStyle(n).fontSize) < 16).map((n) => n.id || n.className || n.type),
    }));
    check(`${screen}: nothing runs off the side`, over <= 0, over);
    check(`${screen}: no field is small enough to make iOS zoom`, !small.length, small.slice(0, 5));
  };
  const toPhoto = async () => {
    await page.tap('.tab-btn[data-view="diary"]');
    await page.tap('#btn-photo');
    await page.tap('#add-photo');
    await settle();
  };
  const analysed = () => page.waitForFunction(() => !document.getElementById('view-analyze').hidden
    && document.getElementById('analyze-spinner').hidden && document.getElementById('sides-status').hidden
    && ['nutrition-card', 'meal-card', 'nonfood-warning'].some((id) => !document.getElementById(id).hidden), { timeout: 90000 });
  const message = () => page.$eval('#nonfood-warning', (n) => (n.hidden ? null : n.textContent));

  const note = await page.$('.install-note');
  check(ios ? 'a Safari tab is told to use the Home Screen' : 'no iOS advice on other phones', !!note === ios);
  if (note) {
    await page.tap('.install-note button');
    await page.waitForSelector('.sheet');
    await page.reload();
    await page.waitForSelector('#today-root .cal-card');
    check('and only until it is dismissed', !await page.$('.install-note'));
  }

  await layout('diary');
  for (const view of ['nutrition', 'progress', 'more']) {
    await page.tap(view === 'progress' ? '.switch [data-view="progress"]' : `.tab-btn[data-view="${view}"]`);
    await settle();
    await layout(view);
  }
  await page.tap('#more-settings');
  await settle();
  await layout('settings');

  await toPhoto();
  await (await page.$('#file-input')).uploadFile(badPhoto);
  await analysed();
  check('a photo the browser cannot open says so', /cannot open that photo/.test(await message()), await message());

  await page.tap('#btn-back');
  await page.tap('#btn-camera');
  await page.waitForFunction(() => document.getElementById('camera-video').videoWidth > 0, { timeout: 15000 });
  await page.tap('#btn-shutter');
  await analysed();
  check('the camera button leads to an analysis', await page.$$eval('.candidate, .dish', (n) => n.length) > 0, await message());
  if (breakThreads) {
    const starts = await page.evaluate(() => window.starts);
    check('a failed threaded start is retried on one thread', JSON.stringify(starts) === '[false,true]', starts);
  }

  await page.tap('#btn-back');
  await (await page.$('#file-input')).uploadFile(join(root, 'eval/data/smoke_0_beignets.jpg'));
  await analysed();
  await layout('result');
  const kcal = await page.$eval('#kcal-value', (n) => Number(n.textContent.replace(/\D/g, '')));
  const bar = await page.$eval('#btn-save', (n) => n.getBoundingClientRect().bottom <= innerHeight);
  check('the save button is on screen without scrolling', bar);
  await page.tap('#btn-save');
  await settle();
  check('saving a photo goes to the diary', await page.$eval('#view-diary', (n) => !n.hidden));
  const logged = await page.$$eval('.de-kcal', (n) => n.map((x) => Number(x.textContent.replace(/\D/g, ''))));
  check('a photo is analysed and lands in the diary', kcal > 0 && Math.abs(logged.reduce((a, b) => a + b, 0) - kcal) <= logged.length, { kcal, logged });
  await page.tap('.toast-action');
  await settle();
  check('and can be undone', await page.$$eval('.de-kcal', (n) => n.length) === 0);

  await page.tap('.tab-btn[data-view="nutrition"]');
  await settle();
  await page.goBack();
  await settle();
  check('Back returns to the diary', await page.$eval('#view-diary', (n) => !n.hidden));

  // What one tap logs has to be a serving somebody would recognise.
  await page.tap('#btn-add');
  await settle();
  await page.waitForSelector('.logfood input[type=search]');
  for (const [query, want] of [['banana', '1 banana'], ['2 eggs', '2 × 1 egg'], ['150g rice', '150 g']]) {
    await page.$eval('.logfood input[type=search]', (n, q) => { n.value = q; n.dispatchEvent(new Event('input')); }, query);
    await settle();
    const row = await page.$eval('.food-row .muted', (n) => n.textContent);
    check(`searching "${query}" offers ${want}`, row === want, row);
  }
  check('no script errors', !errors.length, errors);
  await context.close();
}

try {
  await Promise.all([
    phone('Pixel 5', 'Pixel 5'),
    phone('iPhone SE', 'iPhone SE', { ios: true, breakThreads: true }),
  ]);
} catch (err) {
  failures++;
  console.error(err);
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `MOBILE TEST FAIL (${failures})` : 'MOBILE TEST PASS');
process.exitCode = failures ? 1 : 0;
