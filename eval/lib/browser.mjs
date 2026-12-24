/**
 * Chrome on a profile that survives a restart, with or without a network.
 *
 * "Offline" here means closing the browser and opening it again with every host
 * name unresolvable. DevTools' offline switch only covers the page: the service
 * worker keeps its own connection, quietly fetches whatever was never saved, and
 * the test passes for an app that does not work on a plane.
 */
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';

export const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);

/** @param {string} profile user data directory, kept between launches */
export const openBrowser = (profile, { offline = false, args = [] } = {}) => puppeteer.launch({
  executablePath: CHROME,
  headless: !process.argv.includes('--headed'),
  userDataDir: profile,
  protocolTimeout: 600000,
  args: [...args, ...(offline ? ['--host-resolver-rules=MAP * ~NOTFOUND'] : [])],
});

/** Throws if the page or its service worker can still reach anything. */
export async function assertNoNetwork(page) {
  const reached = await page.evaluate(() => fetch(`/never-saved-${Date.now()}`).then((r) => r.status, () => null));
  if (reached !== null) throw new Error(`the network is still up (HTTP ${reached}); this run proves nothing`);
}

/** Wait until the service worker has finished installing, or given up. */
export const workerSettled = (page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.register('/sw.js');
  await reg.update().catch(() => {});
  while (reg.installing || reg.waiting || (reg.active && reg.active.state !== 'activated')) {
    await new Promise((r) => setTimeout(r, 100));
  }
  return !!reg.active;
});

/** Type a barcode into the app and return the text of the sheet that opens. */
export async function lookUpBarcode(page, code) {
  await page.waitForSelector('#btn-photo', { timeout: 30000 });
  await page.evaluate(() => document.getElementById('btn-photo').click());
  await page.waitForSelector('#add-barcode');
  await page.evaluate(() => document.getElementById('add-barcode').click());
  await page.waitForSelector('#manual-barcode', { timeout: 15000 });
  await page.evaluate((value) => {
    document.getElementById('manual-barcode').value = value;
    [...document.querySelectorAll('.sheet button')].find((b) => b.textContent.includes('Look it up')).click();
  }, code);
  await page.waitForFunction(() => {
    const title = document.querySelector('.sheet .sheet-head')?.textContent ?? '';
    return title && !title.includes('Enter barcode');
  }, { timeout: 30000 });
  return page.$eval('.sheet', (n) => n.textContent);
}

/** Analyse a photo and return what the app logged on screen. */
export async function analysePhoto(page, file) {
  await (await page.$('#file-input')).uploadFile(file);
  // Either a result card or a message: a run that fails must say so quickly.
  await page.waitForFunction(() => !document.getElementById('view-analyze').hidden
    && document.getElementById('analyze-spinner').hidden
    && document.getElementById('sides-status').hidden
    && ['nutrition-card', 'meal-card', 'nonfood-warning'].some((id) => !document.getElementById(id).hidden),
  { timeout: 300000, polling: 200 });
  return screenResult(page);
}

/** The dishes and calories on whichever card is showing, and any message above them. */
export const screenResult = (page) => page.evaluate(() => {
  const shown = (id) => !document.getElementById(id).hidden;
  const split = shown('meal-card');
  return {
    split,
    dishes: split
      ? [...document.querySelectorAll('.dish')].map((n) => n.querySelector('.dish-name span')?.textContent)
      : [document.querySelector('.candidate.selected b')?.textContent].filter(Boolean),
    // Read the visible card. The plate card's elements exist while it is hidden
    // and answer "0", which once let a run with no energy pass.
    kcal: Number((split ? document.getElementById('plate-kcal') : document.getElementById('kcal-value')).textContent.replace(/[^0-9.]/g, '')),
    portion: shown('portion-card') ? document.getElementById('portion-note').textContent : null,
    downloading: shown('model-status') ? document.getElementById('model-status').textContent : null,
    message: shown('nonfood-warning') ? document.getElementById('nonfood-warning').textContent : null,
  };
});

/** Tap the middle of the photo: one use of the segmentation models, a fraction of a split's work. */
export async function tapPhoto(page) {
  await page.evaluate(() => {
    const canvas = document.getElementById('overlay-canvas');
    const r = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  });
  await page.waitForFunction(() => document.getElementById('analyze-spinner').hidden, { timeout: 300000, polling: 200 });
  return screenResult(page);
}

/** Press "Split the plate" and wait for the plate card or a message. */
export async function splitPlate(page) {
  await page.evaluate(() => {
    document.getElementById('nonfood-warning').hidden = true;
    document.getElementById('btn-split-plate').click();
  });
  await page.waitForFunction(() => document.getElementById('analyze-spinner').hidden
    && (!document.getElementById('meal-card').hidden || !document.getElementById('nonfood-warning').hidden),
  { timeout: 300000, polling: 200 });
  return screenResult(page);
}
