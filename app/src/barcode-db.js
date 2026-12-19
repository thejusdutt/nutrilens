/**
 * The bundled barcode table: a quarter of a million of the most-scanned Open
 * Food Facts products, resolved on the device.
 *
 * /data/barcodes.json (precached with the shell, tiny) names the current table
 * file, which carries a content hash in its name. The table itself goes into the
 * model cache rather than the shell cache, so a UI release does not re-download
 * it, and a rebuilt table can never be confused with a cached old one.
 *
 * Opened once per session: a gunzip and a few typed-array views, no parsing.
 */
import { BarcodeIndex } from '@nutrilens/off-food';
import { loadModelBytes, saveModel, MODEL_CACHE } from './model-cache.js';

let opening = null;
let warming = null;

/** GTIN-13 key: UPC-A and EAN-8 left-padded with zeros, as GS1 normalizes them. */
export const gtin13 = (code) => code.padStart(13, '0');

async function gunzip(bytes) {
  // Some hosts send the file with Content-Encoding: gzip and fetch has already
  // inflated it; only inflate what still starts with the gzip magic.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const openTable = async (bytes) => new BarcodeIndex(await gunzip(bytes));

/** Path of the table that belongs to this build, or null when it ships none. */
async function currentTable() {
  const meta = await fetch('/data/barcodes.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return meta?.file ? `/data/${meta.file}` : null;
}

/** Paths of the tables saved on this device, whichever build they came from. */
async function savedTables(cache) {
  const paths = (await cache.keys()).map((req) => new URL(req.url).pathname);
  return paths.filter((path) => path.startsWith('/data/barcodes-'));
}

/**
 * Put the table bytes in the cache without opening it, so startup costs no
 * memory or CPU. Safe to call repeatedly: a saved table is left alone. Tables
 * from earlier builds go once this one is saved, and not before.
 */
export function warmBarcodeDb() {
  warming ??= (async () => {
    const current = await currentTable();
    if (!current) return;
    await saveModel(current);
    const cache = await caches.open(MODEL_CACHE);
    for (const path of await savedTables(cache)) if (path !== current) await cache.delete(path);
  })().finally(() => { warming = null; });
  return warming;
}

/**
 * The first saved table that opens, this build's before any other. After an
 * update the app may be opened before its new table has been downloaded; the
 * previous one answers at once, where waiting for a download would fail offline.
 */
async function openSaved(current) {
  const cache = await caches.open(MODEL_CACHE).catch(() => null);
  if (!cache) return null;
  const paths = await savedTables(cache);
  for (const path of [current, ...paths.filter((p) => p !== current)]) {
    const hit = await cache.match(path);
    if (!hit) continue;
    try {
      return await openTable(new Uint8Array(await hit.arrayBuffer()));
    } catch {
      // Unreadable, and trusted forever if left here: let it download again.
      if (path === current) await cache.delete(path);
    }
  }
  return null;
}

/**
 * @param {(loaded:number,total:number)=>void} [onProgress]
 * @returns {Promise<BarcodeIndex|null>} null when no table ships with this build
 */
export function openBarcodeDb(onProgress) {
  opening ??= (async () => {
    const current = await currentTable();
    if (!current) return null;
    return await openSaved(current) ?? openTable(await loadModelBytes(current, onProgress));
  })().catch((err) => { opening = null; throw err; });
  return opening;
}

/**
 * @param {string} barcode as scanned or typed
 * @returns {Promise<object|null>} a food record shaped like fromOffProduct's
 */
export async function bundledProduct(barcode) {
  const index = await openBarcodeDb();
  const food = index?.lookup(gtin13(barcode));
  // Keep the id keyed on the code as scanned, like every other product path.
  return food ? { ...food, id: `off:${barcode}`, barcode } : null;
}
