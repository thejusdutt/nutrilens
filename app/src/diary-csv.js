/**
 * The diary as one CSV file, there and back.
 *
 * One table for everything, so the file opens in any spreadsheet and still loses
 * nothing: a row for each day with its totals, a row for each food eaten, then
 * exercise, body measurements, the person's own foods and meals, and settings.
 * The columns a person can read are the ones that count: change a figure in a
 * spreadsheet and that is what is read back. "More" holds, as JSON, the few things
 * with no column of their own.
 *
 * Day totals are written for reading and ignored when read: the foods decide them.
 * Photos are not in the file.
 */
import { dayTotals, normalizeEntry } from '@nutrilens/diary';

export const FILE_NAME = 'nutrilens.csv';
const BOM = '\ufeff'; // tells Excel the file is UTF-8

const LEAD = ['Date', 'Time', 'Kind', 'Meal', 'Name', 'Brand', 'Amount', 'Serving', 'Serving (g)', 'Total (g)'];
const TAIL = ['Minutes', 'Water (glasses)', 'Steps', 'Weight (kg)', 'Note', 'Source', 'Food ID', 'More'];
const PREFS = ['profile', 'profileSet', 'theme', 'fasting', 'routines'];

const known = new Set(['id', 'date', 'ts', 'slot', 'foodId', 'foodName', 'brand', 'servingLabel', 'servingGrams', 'servings', 'grams', 'kcal', 'nutrients', 'source', 'thumb']);
const pad = (n) => String(n).padStart(2, '0');
const clock = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const round = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : '');
const rest = (o, drop) => {
  const kept = Object.fromEntries(Object.entries(o).filter(([k, v]) => !drop.has(k) && v != null && !(typeof Blob !== 'undefined' && v instanceof Blob)));
  return Object.keys(kept).length ? JSON.stringify(kept) : '';
};

/** A cell. A leading = + - @ would run as a formula in a spreadsheet, so it is quoted. */
function cell(v) {
  if (v == null || v === '') return '';
  let s = String(v);
  if (typeof v === 'string' && /^['=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * @param {{stores:Record<string,object[]>, preferences:Record<string,string|null>}} state
 * @param {Record<string,{name:string,unit:string}>} meta  the nutrients, in table order
 */
export const toDiaryCSV = (state, meta) => [...diaryLines(state, meta)].join('');

/** The same text a line at a time, so a long diary can be written between frames. */
export function* diaryLines({ stores, preferences = {} }, meta) {
  const keys = Object.keys(meta);
  const head = [...LEAD, ...keys.map((k) => `${meta[k].name} (${meta[k].unit})`), ...TAIL];
  const line = (kind, values, nutrients = {}) => `${head.map((h, i) => {
    if (h === 'Kind') return kind;
    const n = keys[i - LEAD.length];
    return cell(n ? round(nutrients[n]) : values[h]);
  }).join(',')}\r\n`;
  yield `${BOM}${head.map(cell).join(',')}\r\n`;

  const byDate = new Map();
  const on = (date) => { if (!byDate.has(date)) byDate.set(date, { foods: [], exercise: [], day: null, body: null }); return byDate.get(date); };
  for (const e of stores.history ?? []) on(e.date).foods.push(e);
  for (const e of stores.exercise ?? []) on(e.date).exercise.push(e);
  for (const d of stores.day ?? []) on(d.date).day = d;
  for (const m of stores.measurements ?? []) on(m.date).body = m;
  const inOrder = (a, b) => (a.ts ?? 0) - (b.ts ?? 0) || (a.id ?? 0) - (b.id ?? 0);

  for (const date of [...byDate.keys()].sort()) {
    const { foods, exercise, day, body } = byDate.get(date);
    const totals = foods.length ? dayTotals(foods.map(normalizeEntry)) : null;
    yield line('Day', {
      Date: date, 'Water (glasses)': day?.water || '', Steps: day?.steps || '', 'Weight (kg)': day?.weightKg ?? '', Note: day?.note ?? '',
      More: day ? rest({ completed: day.completed || null, exerciseKcal: day.exerciseKcal || null }, new Set()) : '',
    }, totals ? { ...totals.nutrients, kcal: totals.kcal } : {});
    for (const e of foods.sort(inOrder)) {
      yield line('Food', {
        Date: date, Time: e.ts ? clock(e.ts) : '', Meal: e.slot, Name: e.foodName, Brand: e.brand, Amount: e.servings, Serving: e.servingLabel,
        'Serving (g)': e.servingGrams, 'Total (g)': e.grams, Source: e.source, 'Food ID': e.foodId, More: rest(e, known),
      }, { ...e.nutrients, kcal: e.kcal });
    }
    for (const e of exercise.sort(inOrder)) {
      yield line('Exercise', { Date: date, Time: e.ts ? clock(e.ts) : '', Name: e.name, Minutes: e.minutes, More: rest(e, new Set(['id', 'date', 'ts', 'name', 'minutes', 'kcal'])) }, { kcal: e.kcal });
    }
    if (body) yield line('Body', { Date: date, 'Weight (kg)': body.weightKg ?? '', More: rest(body, new Set(['date', 'weightKg'])) });
  }
  // Nutrients of your own foods are per 100 g, which is what "Total (g)" says.
  const own = (kind, f, id) => line(kind, {
    Name: f.name, Brand: f.brand, Serving: f.portions?.[0]?.[0], 'Serving (g)': f.portions?.[0]?.[1], 'Total (g)': 100, 'Food ID': id, More: JSON.stringify(f),
  }, f.per100g);
  for (const f of stores.foods ?? []) yield own('My food', f, `my:${f.id}`);
  for (const p of stores.products ?? []) yield own('Product', p.food ?? {}, p.barcode);
  for (const m of stores.meals ?? []) yield line(m.kind === 'recipe' ? 'Recipe' : 'Saved meal', { Name: m.name, Amount: m.servings, 'Food ID': `${m.kind}:${m.id}`, More: rest(m, new Set(['id', 'name', 'servings', 'kind'])) });
  for (const key of PREFS) if (preferences[key] != null) yield line('Setting', { Name: key, More: preferences[key] });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Rows of cells. Spreadsheets in much of the world save with ; or tabs, so look. */
export function readTable(text) {
  const src = text.replace(/^\ufeff/, '');
  const first = src.slice(0, (src.search(/[\r\n]/) + 1 || src.length + 1) - 1);
  const mark = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = []; let at = ''; let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { at += '"'; i++; } else if (c === '"') quoted = false; else at += c;
    } else if (c === '"' && at === '') quoted = true;
    else if (c === mark) { row.push(at); at = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(at); at = ''; if (row.some((x) => x !== '')) rows.push(row); row = [];
    } else at += c;
  }
  row.push(at); if (row.some((x) => x !== '')) rows.push(row);
  return { rows, decimalComma: mark === ';' };
}

const MEALS = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', supper: 'dinner', snacks: 'snacks', snack: 'snacks' };
/** What other trackers call the columns this one needs. */
const ALIASES = {
  date: ['day', 'log date'], time: ['hour'], kind: ['type'], meal: ['meal type', 'group'], name: ['food', 'food name', 'item', 'description'],
  amount: ['quantity', 'servings', 'number of servings'], serving: ['unit', 'units', 'serving size'], 'total (g)': ['grams', 'weight (g)', 'gram weight'],
  calories: ['energy', 'kcal', 'cals'], carbohydrates: ['carbs', 'carbs (g)', 'net carbs'], fiber: ['fibre'], sugars: ['sugar'], 'saturated fat': ['saturated', 'sat fat'], note: ['notes'],
};
const bare = (h) => h.toLowerCase().replace(/\s*\((?:kcal|g|mg|µg|mcg|ug|iu)\)\s*$/, '').trim();

/** Turn "24/12/2026" or "12/24/2026" into a date key; which it is, the file as a whole decides. */
function dateReader(values) {
  const parts = values.map((v) => /^\s*(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/.exec(v)).filter(Boolean).map((m) => m.slice(1, 4).map(Number));
  const short = parts.filter(([a]) => a < 100);
  const monthFirst = short.some(([, b]) => b > 12) || (!short.some(([a]) => a > 12) && /^en-(US|PH)/.test(globalThis.navigator?.language ?? ''));
  return (v) => {
    const m = /^\s*(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/.exec(v ?? '');
    if (!m) return null;
    let [y, mo, d] = m.slice(1, 4).map(Number);
    if (y < 100) { [mo, d, y] = monthFirst ? [y, mo, d] : [mo, y, d]; if (y < 100) y += 2000; }
    const date = new Date(y, mo - 1, d);
    return y > 1900 && y < 2200 && date.getMonth() === mo - 1 && date.getDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null;
  };
}

/** "8:05", "08:05:30" or "8:05 PM" as a moment on that day; noon when there is no time. */
function moment(date, time) {
  const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?/i.exec(time ?? '');
  let h = m ? Number(m[1]) : 12;
  if (m?.[4]) h = (h % 12) + (m[4].toLowerCase() === 'p' ? 12 : 0);
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(y, mo - 1, d, h, m ? Number(m[2]) : 0, m?.[3] ? Number(m[3]) : 0).getTime();
}

const slotAt = (ts) => { const h = new Date(ts).getHours(); return h < 11 ? 'breakfast' : h < 16 ? 'lunch' : h < 18 ? 'snacks' : 'dinner'; };

/**
 * Read a diary file, this app's or another tracker's: only a date and a food, or
 * its calories, are needed. Throws, in words for the person, when it is neither.
 * @returns {{stores:Record<string,object[]>, preferences:Record<string,string>, skipped:{line:number, why:string}[], own:boolean}}
 */
export function parseDiaryCSV(text, meta) {
  const { rows, decimalComma } = readTable(text);
  if (rows.length < 1) throw new Error('This file is empty.');
  const head = rows[0].map((h) => h.trim());
  const at = new Map();
  head.forEach((h, i) => { for (const n of [h.toLowerCase(), bare(h)]) if (!at.has(n)) at.set(n, i); });
  const column = (name) => { for (const n of [name, ...(ALIASES[name] ?? [])]) if (at.has(n)) return at.get(n); return -1; };
  const col = Object.fromEntries(['date', 'time', 'kind', 'meal', 'name', 'brand', 'amount', 'serving', 'serving (g)', 'total (g)', 'minutes', 'water (glasses)', 'steps', 'weight (kg)', 'note', 'source', 'food id', 'more'].map((n) => [n, column(n)]));
  const nutrientCol = Object.entries(meta).map(([k, m]) => [k, column(m.name.toLowerCase())]).filter(([, i]) => i >= 0);
  const kcalCol = nutrientCol.find(([k]) => k === 'kcal')?.[1] ?? -1;
  if (col.date < 0 || (col.name < 0 && kcalCol < 0)) throw new Error('This is not a diary: it needs a Date column, and Name or Calories.');
  const own = col.kind >= 0 && col.more >= 0;

  const readDate = dateReader(rows.slice(1).map((r) => r[col.date] ?? ''));
  const stores = { history: [], day: [], foods: [], meals: [], exercise: [], measurements: [], products: [] };
  const preferences = {}; const skipped = [];

  rows.slice(1).forEach((r, i) => {
    const skip = (why) => skipped.push({ line: i + 2, why });
    const text1 = (c) => { const v = (r[col[c]] ?? '').trim(); return /^'['=+\-@\t]/.test(v) ? v.slice(1) : v; };
    const number = (v) => { const s = String(v ?? '').trim(); if (!s) return null; const n = Number(decimalComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,(?=\d{3}\b)/g, '')); return Number.isFinite(n) ? n : null; };
    const num = (c) => (col[c] < 0 ? null : number(r[col[c]]));
    let more = {};
    if (own && text1('more') && text1('kind') !== 'Setting') { try { more = JSON.parse(text1('more')); } catch { return skip('its last column is damaged'); } }
    const nutrients = {};
    for (const [k, c] of nutrientCol) { const n = number(r[c]); if (n != null && n >= 0) nutrients[k] = n; }
    const kind = (own ? text1('kind') : 'Food').toLowerCase();
    const idOf = () => Number(/:(\d+)$/.exec(text1('food id'))?.[1]);
    // A figure someone changed in the sheet beats the exact one kept beside it.
    const edited = (exact = {}) => { const out = { ...exact }; for (const [k, v] of Object.entries(nutrients)) if (round(exact[k]) !== v) out[k] = v; return out; };

    if (kind === 'setting') { preferences[text1('name')] = text1('more'); return undefined; }
    if (kind === 'my food' || kind === 'product') {
      const portions = [...(more.portions ?? [])];
      if (text1('serving') && num('serving (g)') > 0) portions[0] = [text1('serving'), num('serving (g)')];
      const f = { ...more, name: text1('name'), brand: text1('brand') || null, per100g: edited(more.per100g), portions };
      if (!f.name) return skip('it has no name');
      if (kind === 'product') stores.products.push({ barcode: text1('food id'), food: f, ts: Date.now() });
      else stores.foods.push(Number.isFinite(idOf()) ? { ...f, id: idOf() } : f);
      return undefined;
    }
    if (kind === 'saved meal' || kind === 'recipe') {
      if (!Array.isArray(more.items)) return skip('its ingredients are missing');
      const m = { ...more, kind: kind === 'recipe' ? 'recipe' : 'meal', name: text1('name'), servings: num('amount') ?? 1 };
      stores.meals.push(Number.isFinite(idOf()) ? { ...m, id: idOf() } : m);
      return undefined;
    }

    const date = readDate(r[col.date]);
    if (!date) return skip(r[col.date] ? `“${r[col.date]}” is not a date` : 'it has no date');
    if (kind === 'day') {
      const water = num('water (glasses)') ?? 0; const steps = num('steps') ?? 0; const weightKg = num('weight (kg)'); const note = text1('note');
      if (water || steps || weightKg || note || more.completed || more.exerciseKcal) {
        stores.day.push({ date, water, exerciseKcal: more.exerciseKcal ?? 0, weightKg, note, completed: !!more.completed, steps });
      }
      return undefined;
    }
    if (kind === 'body') { stores.measurements.push({ ...more, date, ...(num('weight (kg)') != null ? { weightKg: num('weight (kg)') } : {}) }); return undefined; }
    const ts = moment(date, col.time < 0 ? '' : r[col.time]);
    if (kind === 'exercise') { stores.exercise.push({ ...more, date, ts, name: text1('name') || 'Exercise', minutes: num('minutes') ?? 0, kcal: Math.round(nutrients.kcal ?? 0) }); return undefined; }
    if (kind !== 'food') return skip(`“${text1('kind')}” is not a kind of row this app knows`);

    const name = text1('name');
    const meal = text1('meal').toLowerCase();
    if (!own && /^totals?$/.test(meal || name.toLowerCase())) return undefined; // another tracker's sums
    if (!name && nutrients.kcal == null) return skip('it has neither a name nor calories');
    const servings = num('amount') > 0 ? num('amount') : 1;
    const grams = num('total (g)') ?? 0;
    const each = num('serving (g)') ?? Math.round(grams / servings * 100) / 100;
    stores.history.push({
      ...more, date, slot: MEALS[meal] ?? slotAt(ts), foodId: text1('food id') || undefined, foodName: name || 'Food', brand: text1('brand') || undefined,
      servingLabel: text1('serving') || (grams ? `${Math.round(each)} g` : 'serving'), servingGrams: each, servings, grams,
      kcal: Math.round(nutrients.kcal ?? 0), nutrients, source: text1('source') || 'import', thumb: null, ts,
    });
    return undefined;
  });
  if (!Object.values(stores).some((s) => s.length) && !Object.keys(preferences).length && rows.length > 1) throw new Error(`Nothing in this file could be read. Line ${skipped[0].line}: ${skipped[0].why}.`);
  return { stores, preferences, skipped, own };
}

/** The file keeps whole seconds, cut off, not rounded. */
const second = (e) => Math.floor((e.ts ?? 0) / 1000);
/** What makes two rows the same meal, whoever wrote them. */
export const sameFood = (e) => [e.date, e.slot, second(e), e.foodName, e.kcal].join('|');
export const sameExercise = (e) => [e.date, second(e), e.name, e.kcal].join('|');

/**
 * Put another diary into this one. Nothing already here is changed or doubled:
 * rows that are the same are left out, and a day keeps its own water, steps and
 * weight where it has them. The other person's settings stay out.
 */
export function mergeDiaries(mine, theirs) {
  const out = Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, [...v]]));
  // Their food 3 may not be ours: match by name and content, else give it a new number.
  const renamed = new Map();
  const adopt = (store, prefix, alike) => {
    let next = Math.max(0, ...out[store].map((x) => x.id ?? 0));
    for (const rec of theirs[store] ?? []) {
      const twin = out[store].find((x) => alike(x, rec));
      const id = twin ? twin.id : ++next;
      renamed.set(`${prefix(rec)}:${rec.id}`, `${prefix(rec)}:${id}`);
      if (!twin) out[store].push({ ...rec, id });
    }
  };
  adopt('foods', () => 'my', (a, b) => a.name === b.name && Math.round(a.per100g?.kcal ?? 0) === Math.round(b.per100g?.kcal ?? 0));
  for (const m of theirs.meals ?? []) m.items = m.items.map((it) => ({ ...it, id: renamed.get(it.id) ?? it.id }));
  adopt('meals', (m) => m.kind, (a, b) => a.kind === b.kind && a.name === b.name && a.items.length === b.items.length);
  const addNew = (store, key, shape = (x) => x) => {
    const have = new Set(out[store].map(key));
    for (const rec of theirs[store] ?? []) if (!have.has(key(rec))) { const { id: _, ...r } = rec; out[store].push(shape(r)); }
  };
  addNew('history', sameFood, (e) => ({ ...e, foodId: renamed.get(e.foodId) ?? e.foodId }));
  addNew('exercise', sameExercise);
  addNew('products', (p) => p.barcode);
  for (const store of ['day', 'measurements']) {
    for (const rec of theirs[store] ?? []) {
      const i = out[store].findIndex((x) => x.date === rec.date);
      if (i < 0) out[store].push(rec);
      else out[store][i] = { ...rec, ...Object.fromEntries(Object.entries(out[store][i]).filter(([, v]) => v)) };
    }
  }
  return out;
}
