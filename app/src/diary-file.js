/**
 * The diary file: `nutrilens.csv` is the diary, IndexedDB is the index that makes
 * it quick to use.
 *
 * Every change is written through to the file, and the file is read when the app
 * opens: if it is not what this app last wrote (edited in a spreadsheet, copied from
 * another phone, or the browser lost its database) the app takes the file's word.
 *
 * Where a browser lets a page keep a real file, the person can choose one, and it is
 * then an ordinary file in their own storage. Elsewhere (Safari, Firefox) the browser
 * keeps it with the app and "Save a copy" puts it in Files. It is never sent anywhere.
 */
import { FILE_NAME, diaryLines, mergeDiaries, parseDiaryCSV, sameFood } from './diary-csv.js';
import { onWrite, readStores, replaceStores } from './db.js';
import { reloadAll } from './foods.js';
import { emit, on } from './ui.js';

// Not "nutrilens-…": the service worker clears caches of that name it does not know.
const CACHE = 'diary-file';
const URL_IN_CACHE = `/${FILE_NAME}`;
const PREFS = ['profile', 'profileSet', 'theme', 'fasting', 'routines'];

let meta = null;
let handle = null;           // the person's own file, when they chose one
let needsPermission = false; // chosen, but this browser wants to be asked again
let timer = 0;
let queue = Promise.resolve();
/** One thing at a time: a write must not run into the read that follows it. */
const inTurn = (fn) => { const run = queue.then(fn); queue = run.catch((err) => console.warn('diary file', err)); return run; };

const get = (k) => localStorage.getItem(k);
const readPrefs = () => Object.fromEntries(PREFS.map((k) => [k, get(k)]));

/** Short fingerprint of a text: enough to tell "what I wrote" from "changed since". */
function fingerprint(text) {
  let a = 0x811c9dc5; let b = 0x1000193;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b + c, 0x85ebca6b) ^ (b >>> 13); }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

// --- where the file is ----------------------------------------------------------
/** A file handle outlives the page only in IndexedDB; it gets a small one of its own. */
const handles = (mode, fn) => new Promise((resolve, reject) => {
  const open = indexedDB.open('nutrilens-file', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kv');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const t = open.result.transaction('kv', mode); const req = fn(t.objectStore('kv'));
    t.oncomplete = () => { open.result.close(); resolve(req.result); };
    t.onerror = () => { open.result.close(); reject(t.error); };
  };
});

const kept = {
  read: async () => (await (await caches.open(CACHE)).match(URL_IN_CACHE))?.text() ?? null,
  write: async (text) => (await caches.open(CACHE)).put(URL_IN_CACHE, new Response(text, { headers: { 'Content-Type': 'text/csv; charset=utf-8' } })),
};
const own = {
  read: async () => (await handle.getFile()).text(),
  write: async (text) => { const w = await handle.createWritable(); await w.write(text); await w.close(); },
};
const place = () => (handle && !needsPermission ? own : kept);

// --- writing ----------------------------------------------------------------------
/** The whole diary as text, made in slices short enough that a finger does not notice. */
async function currentText() {
  const parts = [];
  let since = performance.now();
  for (const line of diaryLines({ stores: await readStores(), preferences: readPrefs() }, meta)) {
    parts.push(line);
    if (performance.now() - since > 8) { await new Promise((r) => { setTimeout(r); }); since = performance.now(); }
  }
  return parts.join('');
}

async function write() {
  if (!meta) return;
  // Somebody else changed the person's file since: fold their changes in first.
  if (place() === own) {
    const there = await own.read().catch(() => null);
    if (there && fingerprint(there) !== get('diaryFile.is')) await take(there, { merge: true });
  }
  const before = get('diaryFile.dirty');
  const text = await currentText();
  if (fingerprint(text) !== get('diaryFile.is')) {
    await kept.write(text);           // always, so there is one even if the chosen file goes away
    if (place() === own) await own.write(text);
    localStorage.setItem('diaryFile.is', fingerprint(text));
    localStorage.setItem('diaryFile.at', String(Date.now()));
  }
  // A change made while this was writing leaves its own mark.
  if (get('diaryFile.dirty') === before) localStorage.removeItem('diaryFile.dirty');
  emit('file');
}

/** Something changed: write soon, once, however many changes come together. */
function changed() {
  localStorage.setItem('diaryFile.dirty', String(Number(get('diaryFile.dirty') ?? 0) + 1));
  clearTimeout(timer);
  timer = setTimeout(() => inTurn(write), 400);
}
export const saveDiaryFile = () => { clearTimeout(timer); return inTurn(write); };

// --- reading ----------------------------------------------------------------------
/** Make the app hold what this text says. */
async function take(text, { merge = false } = {}) {
  const file = parseDiaryCSV(text, meta);
  const mine = await readStores();
  const next = merge ? mergeDiaries(mine, file.stores) : file.stores;
  // Photos are not in the file; an entry that was already here keeps its own.
  const photos = new Map(mine.history.filter((e) => e.thumb).map((e) => [sameFood(e), e.thumb]));
  for (const e of next.history) e.thumb ??= photos.get(sameFood(e)) ?? null;
  await replaceStores(next);
  if (!merge && file.own) for (const k of PREFS) if (file.preferences[k] != null) localStorage.setItem(k, file.preferences[k]);
  return file;
}
const announce = async () => { await reloadAll(); for (const what of ['foods', 'profile', 'diary']) emit(what, {}); };

/**
 * Called once the nutrient table is known. Resolves true when the file knew better
 * than the database and the screen has been redrawn from it.
 */
export async function openDiaryFile(nutrientMeta) {
  meta = nutrientMeta;
  onWrite(changed);
  on('profile', changed);
  // Fasts, routines and the theme live outside the database; leaving the app catches them.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDiaryFile(); });
  return inTurn(async () => {
    handle = await handles('readonly', (s) => s.get('handle')).catch(() => null) ?? null;
    if (handle) needsPermission = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'denied') !== 'granted';
    return catchUp();
  });
}

/** Compare the file with what was last written, and act on the difference. */
async function catchUp() {
  const there = await place().read().catch(() => null);
  const theirs = there && fingerprint(there) !== get('diaryFile.is');
  const emptied = there && !get('diaryFile.dirty') && !(await readStores()).history.length && parseDiaryCSV(there, meta).stores.history.length;
  if (theirs || emptied) {
    // Changed here as well, and not yet written: keep both.
    await take(there, { merge: !!get('diaryFile.dirty') && !emptied });
    if (!get('diaryFile.dirty')) localStorage.setItem('diaryFile.is', fingerprint(there));
    await announce();
  }
  await write();
  return !!(theirs || emptied);
}

// --- what the person can do with it -------------------------------------------------
export const canChooseFile = () => typeof globalThis.showSaveFilePicker === 'function';
export const fileStatus = () => ({
  name: handle?.name ?? FILE_NAME, chosen: !!handle, needsPermission,
  savedAt: Number(get('diaryFile.at')) || null, copiedAt: Number(get('diaryFile.copied')) || null,
});

/** Put the diary in a file of the person's choosing, and keep it there. */
export async function chooseFile() {
  const picked = await showSaveFilePicker({ suggestedName: FILE_NAME, types: [{ description: 'Diary', accept: { 'text/csv': ['.csv'] } }] });
  return inTurn(async () => {
    const there = await (await picked.getFile()).text().catch(() => '');
    handle = picked; needsPermission = false;
    await handles('readwrite', (s) => s.put(picked, 'handle'));
    // An existing diary was picked: that is the diary now, together with this one.
    if (there.trim()) { await take(there, { merge: true }); await announce(); }
    localStorage.setItem('diaryFile.is', there ? fingerprint(there) : '');
    await write();
  });
}
export async function allowFile() {
  needsPermission = await handle.requestPermission({ mode: 'readwrite' }) !== 'granted';
  if (!needsPermission) await inTurn(catchUp);
  emit('file');
  return !needsPermission;
}
export const forgetFile = () => inTurn(async () => {
  handle = null; needsPermission = false;
  await handles('readwrite', (s) => s.delete('handle'));
  emit('file');
});

/** The file itself, up to date, to save somewhere. */
export async function diaryFile() {
  await saveDiaryFile();
  return new File([await currentText()], FILE_NAME, { type: 'text/csv' });
}
export const markCopied = () => { localStorage.setItem('diaryFile.copied', String(Date.now())); emit('file'); };

/** What a file holds, before anything is done with it. */
export const readDiary = (text) => parseDiaryCSV(text, meta);

/** Bring a file in: replacing this diary, or added to it. Resolves to an undo. */
export function importDiary(text, { merge }) {
  return inTurn(async () => {
    const before = { stores: await readStores(), prefs: readPrefs() };
    await take(text, { merge });
    await write();
    await announce();
    return () => inTurn(async () => {
      await replaceStores(before.stores);
      for (const k of PREFS) if (before.prefs[k] == null) localStorage.removeItem(k); else localStorage.setItem(k, before.prefs[k]);
      await write();
      await announce();
    });
  });
}
