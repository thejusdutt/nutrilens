/**
 * The diary file, `nutrilens.csv`: written after every change, believed when it
 * differs, and enough on its own to move a diary to another phone.
 *
 * Usage: node eval/diary-file-e2e.mjs [--headed]   (needs `npm run build`)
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
const tmp = mkdtempSync(join(tmpdir(), 'nutrilens-file-'));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: !process.argv.includes('--headed') });
let failures = 0;
const check = (label, ok, got = '') => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` — got ${JSON.stringify(got)}`}`); };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** A phone of its own: nothing is shared between two of these. */
async function phone(before) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.emulate(KnownDevices['iPhone 13']);
  const outside = [];
  page.on('request', (r) => { if (!/^(http:\/\/localhost|blob:|data:)/.test(r.url())) outside.push(r.url()); });
  page.on('pageerror', (e) => { failures++; console.log('FAIL script error', e.message); });
  if (before) await page.evaluateOnNewDocument(before);
  const open = async () => { await page.goto(base); await page.waitForSelector('#rem-goal'); await sleep(500); };
  await open();
  const ui = {
    page, outside, open,
    diary: () => page.evaluate(() => ({
      foods: [...document.querySelectorAll('.meals .de-name')].map((r) => `${r.querySelector('b').textContent} ${r.querySelector('.de-kcal').textContent}`),
      eaten: Number(document.getElementById('rem-food').textContent.replace(/\D/g, '')), goal: Number(document.getElementById('rem-goal').textContent.replace(/\D/g, '')),
    })),
    file: () => page.evaluate(async () => (await (await caches.open('diary-file')).match('/nutrilens.csv'))?.text()),
    log: async (query) => {
      await page.tap('#btn-add'); await page.waitForSelector('.logfood input');
      await page.$eval('.logfood input[type=search]', (n, q) => { n.value = q; n.dispatchEvent(new Event('input')); }, query);
      await page.waitForSelector('.fr-add'); await page.tap('.fr-add'); await sleep(200);
      await page.tap('.sheet-head .icon-btn'); await sleep(900);
    },
    tab: async (view) => { await page.tap(`.tab-btn[data-view="${view}"]`); await sleep(350); },
    openFile: async (path) => { await ui.tab('more'); await (await page.$('#diary-file')).uploadFile(path); await page.waitForSelector('.sheet'); await sleep(200); },
  };
  return ui;
}
const save = (name, text) => { const path = join(tmp, name); writeFileSync(path, text); return path; };

try {
  const a = await phone();
  await a.log('2 eggs'); await a.log('banana');
  await a.page.evaluate(() => { document.getElementById('extras').open = true; });
  await a.page.tap('#water-plus'); await sleep(900);
  const first = await a.diary();
  const csv = await a.file();
  check('the file has a row for every food and one for the day', /,Food,.*Boiled egg/.test(csv) && /,Food,.*Banana/.test(csv) && (csv.match(/,Day,/g) ?? []).length === 1, csv?.slice(0, 200));
  check('the day row has the calories and the water', new RegExp(`,Day,.*,${first.eaten},`).test(csv), first.eaten);

  // The browser loses the database but not the file.
  await a.page.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase('nutrilens'); q.onsuccess = r; q.onblocked = r; }));
  await a.page.reload(); await a.page.waitForSelector('#rem-goal'); await sleep(1500);
  check('a lost database is rebuilt from the file', JSON.stringify((await a.diary()).foods) === JSON.stringify(first.foods), await a.diary());

  // The file is changed by something else, as a spreadsheet would.
  await a.page.evaluate(async () => {
    const c = await caches.open('diary-file'); const text = await (await c.match('/nutrilens.csv')).text();
    const [head, ...rows] = text.split('\r\n'); const at = head.split(',').findIndex((h) => /^Calories/.test(h));
    await c.put('/nutrilens.csv', new Response([head, ...rows.map((r) => { const v = r.split(','); if (v[4] === 'Banana') v[at] = '99'; return v.join(','); })].join('\r\n')));
  });
  await a.page.reload(); await a.page.waitForSelector('#rem-goal'); await sleep(1500);
  check('a figure changed in the file changes the diary', (await a.diary()).foods.includes('Banana 99'), await a.diary());

  // Another phone, with nothing on it, opens the file.
  await a.page.evaluate(() => localStorage.setItem('profile', JSON.stringify({ customKcal: 1900 }))); await a.open(); await a.log('dal');
  const mine = await a.diary(); const path = save('friend.csv', await a.file());
  const b = await phone();
  await b.openFile(path);
  check('it says what is in the file first', /1\s*day, 3 foods/.test(await b.page.$eval('#import-preview', (n) => n.textContent)), await b.page.$eval('#import-preview', (n) => n.textContent));
  await b.page.tap('#import-replace'); await sleep(1200); await b.tab('diary');
  check('an empty phone shows the same diary and goal', JSON.stringify(await b.diary()) === JSON.stringify(mine), [await b.diary(), mine]);
  check('and writes the very same file', (await b.file()) === (await a.file()));

  // A phone with its own diary adds the file, twice.
  const c = await phone();
  await c.log('150g rice'); const own = await c.diary();
  for (let i = 0; i < 2; i++) { await c.openFile(path); await c.page.tap('#import-merge'); await sleep(1200); }
  await c.tab('diary'); let d = await c.diary();
  check('adding keeps both diaries, and adding again doubles nothing', d.foods.length === 4 && d.eaten === own.eaten + mine.eaten, d);
  check('adding leaves your own goal alone', d.goal === own.goal, d);
  await c.openFile(path); await c.page.tap('#import-replace'); await sleep(1200); await c.page.tap('.toast-action'); await sleep(1200); await c.tab('diary');
  check('replacing can be undone', JSON.stringify(await c.diary()) === JSON.stringify(d), await c.diary());

  // Files that are not diaries.
  const before = await c.diary();
  await c.openFile(save('notes.csv', 'Title,Text\nHello,World\n'));
  check('a file that is not a diary says so', /not a diary/.test(await c.page.$eval('.sheet', (n) => n.textContent)));
  await c.page.tap('.sheet .primary'); await sleep(300); await c.tab('diary');
  check('and changes nothing', JSON.stringify(await c.diary()) === JSON.stringify(before));

  // A real file of the person's own. The picker cannot be driven, so it hands back a
  // file from the browser's private folder, which is the same kind of object.
  const e = await phone(() => { window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('my diary.csv', { create: true }); });
  const onDisk = () => e.page.evaluate(async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('my diary.csv')).getFile()).text());
  const writeDisk = (text) => e.page.evaluate(async (x) => { const w = await (await (await navigator.storage.getDirectory()).getFileHandle('my diary.csv')).createWritable(); await w.write(x); await w.close(); }, text);
  await e.log('2 eggs'); await e.tab('more'); await e.page.tap('#file-choose'); await sleep(900);
  check('a chosen file gets the diary at once', (await onDisk()).includes('Boiled egg'));
  await e.tab('diary'); await e.log('banana');
  check('and every change after that', (await onDisk()).includes('Banana'));
  await e.open(); await e.log('dal');
  check('also after the app was closed', /,Dal,/.test(await onDisk()));
  await writeDisk((await onDisk()).split('\r\n').filter((r) => !r.includes(',Banana,')).join('\r\n')); await e.open(); await sleep(900);
  d = await e.diary();
  check('a row deleted in the file is gone from the app', d.foods.length === 2 && !d.foods.some((f) => f.startsWith('Banana')), d);
  await e.tab('more');
  check('the screen names the chosen file', (await e.page.$eval('#file-where', (n) => n.textContent)).includes('my diary.csv'));

  check('nothing went anywhere but this device', ![a, b, c, e].flatMap((p) => p.outside).length, [a, b, c, e].flatMap((p) => p.outside));
} catch (err) { failures++; console.log('FAIL', err); }
await browser.close(); server.close(); rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `DIARY FILE FAIL (${failures})` : 'DIARY FILE PASS');
process.exit(failures ? 1 : 0);
