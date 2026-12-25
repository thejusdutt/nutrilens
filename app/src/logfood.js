/**
 * The "log food" flow, modelled on how a food tracker actually gets used:
 *
 *   pick a meal → find the food (search, recent, frequent, my foods, my meals,
 *   recipes, barcode, photo, quick add) → choose a serving and how many →
 *   add to the diary.
 *
 * Serving size and serving count are separate fields on purpose. "2 × 1 slice"
 * is how people describe food; grams are derived. Logging the same food again
 * reuses the serving you chose last time, so the second day of tracking is much
 * faster than the first.
 */
import { makeEntry, rankRecent, rankFrequent, normalizeEntry, shiftDate, SLOTS } from '@nutrilens/diary';
import { SLOT_LABEL, mealWord } from './goals.js';
import { $, el, fill, fmt, EU, fromEnergyUnit, toEnergyUnit, openSheet, closeSheet, toast, emit, on } from './ui.js';
import { food as foodById, search as searchFoods, servingsFor, nutrients, kcalFor, listMyFoods, listMyMeals, listMyRecipes, upsertCustomFood, upsertSavedMeal, per100gFromLabel, nutrientMeta, allFoodsLoaded } from './foods.js';
import { saveMeal, listMeals, dateKey, updateMeal, deleteMeal, getMeal } from './db.js';
import { macroRow, microDetails } from './nutrients-ui.js';
import { iconEl } from './icons.js';

/** "1 banana", "2 × 1 egg", "150 g". */
export const amountText = ({ label, servings = 1 }) => (label === '1 g' ? `${fmt.amount(servings)} g`
  : servings === 1 ? label : `${fmt.servings(servings)} × ${label}`);

/** Remembered serving choice per food, so repeat logging is one tap. */
const lastServing = new Map();

const LOG_TABS = [
  { id: 'recent', label: 'Recent' },
  { id: 'frequent', label: 'Often' },
  { id: 'foods', label: 'My foods' },
  { id: 'meals', label: 'Meals' },
  { id: 'recipes', label: 'Recipes' },
];

/**
 * Open the log-food sheet.
 * @param {{date:string, slot:string, onPhoto?:Function}} p
 */
export async function openLogFood({ date, slot, onPhoto, onCopy }) {
  const state = { date, slot, tab: 'recent', query: '' };
  const searching = () => state.query.trim().length >= 2;
  const history = (await listMeals(600)).map(normalizeEntry);

  const results = el('div.food-results');
  let body = null;
  const searchInput = el('input', {
    type: 'search', placeholder: 'What did you eat?',
    autocomplete: 'off', enterkeyhint: 'search',
    'aria-label': 'Search foods',
    oninput: (e) => { state.query = e.target.value; render(); },
  });

  // The title is the choice: which meal this goes to.
  const slotSelect = el('select.slot-title', {
    'aria-label': 'Meal',
    onchange: (e) => { state.slot = e.target.value; },
  }, SLOTS.map((s) => el('option', { value: s, selected: s === state.slot }, SLOT_LABEL[s])));

  const tabs = el('div.tabs', { role: 'tablist' }, LOG_TABS.map((t) => el('button.tab', {
    role: 'tab', dataset: { tab: t.id }, 'aria-selected': t.id === state.tab,
    onclick: () => { state.tab = t.id; render(); },
  }, t.label)));

  function render() {
    for (const btn of tabs.children) {
      const on = btn.dataset.tab === state.tab;
      btn.setAttribute('aria-selected', on);
      btn.classList.toggle('active', on);
    }
    // While searching, the results need the room the keyboard leaves.
    body?.classList.toggle('searching', searching());
    const rows = rowsFor(state, history);
    fill(results, rows.length ? rows : el('p.muted.empty', null, emptyText(state)));
  }

  const log = (id, opts) => openFoodDetail({ ...opts, foodId: id, date: state.date, slot: state.slot });

  /** What to say when a tab has nothing in it — each emptiness has its own cause. */
  function emptyText(s) {
    if (searching()) {
      return !allFoodsLoaded ? 'Still loading the full food list…' : `Nothing called “${s.query.trim()}”. Try fewer words, or add it below.`;
    }
    return {
      recent: 'Type a food, like “2 eggs” or “150 g rice”. What you eat shows up here for next time.',
      frequent: 'Foods you log often will be here.',
      foods: 'None yet. “New food” makes one from a label.',
      meals: 'None yet. Tap a meal’s name in the diary to save it.',
      recipes: 'None yet. Make one under You, My foods and recipes.',
    }[s.tab];
  }

  function rowsFor(s, log0) {
    if (searching()) return searchFoods(s.query, { limit: 40 }).map((hit) => foodRow(hit, s));
    if (s.tab === 'recent') return rankRecent(log0, { limit: 40 }).map((r) => historyRow(r.entry, s));
    if (s.tab === 'frequent') {
      return rankFrequent(log0, { limit: 40 }).map((r) => historyRow(r.entry, s));
    }
    if (s.tab === 'foods') {
      return listMyFoods().map((f) => foodRow({ id: f.id, name: f.name, brand: f.brand, kind: 'custom' }, s));
    }
    if (s.tab === 'meals') {
      return listMyMeals().map((m) => foodRow({ id: m.id, name: m.name, brand: `${m.items.length} items`, kind: 'meal' }, s));
    }
    return listMyRecipes().map((m) => foodRow({ id: m.id, name: m.name, brand: `${m.servings} servings`, kind: 'recipe' }, s));
  }

  /** A database / custom / product / meal hit. */
  function foodRow(hit, s) {
    const f = foodById(hit.id);
    if (!f) return null;
    const usual = lastServing.get(hit.id) ?? servingsFor(f)[0];
    const choice = hit.grams ? { label: '1 g', grams: 1, servings: hit.grams } : hit.count ? { ...usual, servings: hit.count } : usual;
    const kcal = kcalFor(f, choice.grams * (choice.servings ?? 1));
    return el('div.food-row', null,
      el('button.fr-main', { onclick: () => log(hit.id, hit.grams || hit.count
        ? { slot: s.slot, servingLabel: choice.label, servingGrams: choice.grams, servings: choice.servings } : { slot: s.slot }) },
        el('b', null, f.name),
        el('span.muted', null, [f.brand, amountText(choice)].filter(Boolean).join(' · '))),
      el('span.fr-kcal', null, fmt.kcal(kcal)),
      el('button.fr-add', {
        title: 'Log this serving', 'aria-label': `Quick log ${f.name}`,
        onclick: () => quickLog(hit.id, choice, s),
      }, '＋'));
  }

  /** A row rebuilt from something already logged — one tap repeats it exactly. */
  function historyRow(entry, s) {
    const f = entry.foodId ? foodById(entry.foodId) : null;
    return el('div.food-row', null,
      el('button.fr-main', {
        onclick: () => (f
          ? log(entry.foodId, { slot: s.slot, servingLabel: entry.servingLabel, servingGrams: entry.servingGrams, servings: entry.servings })
          : repeatOrphan(entry, s)),
      },
      el('b', null, entry.foodName),
      el('span.muted', null, amountText({ label: entry.servingLabel, servings: entry.servings }))),
      el('span.fr-kcal', null, fmt.kcal(entry.kcal)),
      el('button.fr-add', {
        title: 'Log again', 'aria-label': `Log ${entry.foodName} again`,
        onclick: () => repeatEntry(entry, s),
      }, '＋'));
  }

  async function quickLog(id, choice, s) {
    const f = foodById(id);
    const grams = choice.grams * (choice.servings ?? 1);
    const r = nutrients(f, grams);
    await addEntry(makeEntry({
      foodId: id, foodName: f.name, brand: f.brand, date: s.date, slot: s.slot,
      servingLabel: choice.label, servingGrams: choice.grams, servings: choice.servings ?? 1,
      nutrients: r.nutrients, source: f.kind === 'product' ? 'barcode' : 'search', ts: Date.now(),
    }));
    lastServing.set(id, choice);
    toast(`${f.name} added to ${mealWord(s.slot)}`);
  }

  const repeatEntry = async (entry, s) => {
    await addEntry({ ...entry, id: undefined, date: s.date, slot: s.slot, ts: Date.now() });
    toast(`${entry.foodName} added to ${mealWord(s.slot)}`);
  };
  const repeatOrphan = (entry, s) => openSheet({
    title: entry.foodName,
    body: el('div.stack', null,
      el('p.muted', null, 'This entry was logged from a food that is no longer stored. You can log it again exactly as it was.'),
      el('p', null, `${fmt.servings(entry.servings)} × ${entry.servingLabel} · ${fmt.energy(entry.kcal)}`),
      el('button.primary.wide', { onclick: () => { repeatEntry(entry, s); closeSheet(); } }, 'Log again')),
  });

  render();
  // The full food list may arrive while someone is already typing.
  const stop = on('foods', () => { if (results.isConnected) render(); else stop(); });

  const handoff = (open) => () => { closeSheet({ all: true, historyMode: 'replace' }); open(); };
  openSheet({
    title: slotSelect,
    focus: searchInput,
    body: body = el('div.logfood', null,
      el('div.search-line', null, searchInput,
        onPhoto && el('button.icon-btn', { 'aria-label': 'Use the camera', onclick: handoff(onPhoto) }, iconEl('camera', { size: 24 }))),
      tabs,
      results,
      el('div.log-actions', null,
        el('button', { id: 'add-quick', onclick: () => openQuickAdd({ date: state.date, slot: state.slot }) }, 'Just calories'),
        el('button', { onclick: () => openCreateFood({ onSaved: (id) => log(id, { slot: state.slot }) }) }, 'New food'),
        onCopy && el('button', { onclick: handoff(onCopy) }, 'Copy a meal'))),
  });
}

/** Persist an entry and tell the app. */
export async function addEntry(entry) {
  await saveMeal(entry);
  emit('diary', { date: entry.date });
  return entry;
}

/**
 * Food detail: choose serving, count, meal and date, see the numbers, add it.
 * Also used to edit an existing entry (`entryId`), which is the same screen with
 * a different verb — as it should be.
 */
/** Local timestamp for a calendar date and a "HH:MM" clock time. */
const stampFor = (date, time) => {
  const t = new Date(`${date}T${/^\d\d:\d\d$/.test(time ?? '') ? time : '12:00'}:00`).getTime();
  return Number.isFinite(t) ? t : Date.now();
};

export function openFoodDetail({ foodId, date, slot, servingLabel, servingGrams, servings = 1, entryId, entry }) {
  const f = foodById(foodId) ?? (entry ? orphanFood(entry) : null);
  if (!f) { toast('That food is no longer available'); return; }
  const options = f.weightless ? [{ label: servingLabel, grams: 100 }] : servingsFor(f);
  const nowish = entry?.ts ?? Date.now();
  const state = {
    date, slot,
    time: fmt.time(nowish),
    repeatDays: 0,
    servings: Number(servings) || 1,
    choice: options.find((o) => o.label === servingLabel) ?? { label: servingLabel ?? options[0].label, grams: servingGrams ?? options[0].grams },
  };
  if (!options.some((o) => o.label === state.choice.label)) options.unshift(state.choice);

  const summary = el('div.detail-summary');
  const macros = el('div.macro-bars');
  const micros = el('div');

  const servingSelect = el('select', {
    'aria-label': 'Serving size', id: 'detail-serving',
    onchange: (e) => {
      const opt = options[Number(e.target.value)];
      if (opt) state.choice = opt;
      update();
    },
  }, options.map((o, i) => el('option', { value: String(i), selected: o.label === state.choice.label }, f.weightless ? o.label : `${o.label} (${fmt.amount(o.grams)} g)`)));

  const servingsInput = el('input', {
    type: 'number', min: '0.1', step: '0.5', value: String(state.servings),
    id: 'detail-servings', 'aria-label': 'Number of servings',
    oninput: (e) => { state.servings = Math.max(0.01, Number(e.target.value) || 0); update(); },
  });

  function update() {
    const grams = state.choice.grams * state.servings;
    const r = nutrients(f, grams);
    fill(summary,
      el('div.ds-kcal', null, el('b', null, fmt.kcal(r.nutrients.kcal?.value ?? 0)), ` ${EU()}`),
      !f.weightless && el('div.muted', null, `${fmt.amount(grams)} g`));
    fill(macros, ['protein', 'carbs', 'fat'].filter((k) => r.nutrients[k]).map((k) => macroRow(r.nutrients[k])));
    fill(micros, microDetails(r.nutrients, { open: !!micros.querySelector('details')?.open }));
  }
  update();

  const save = async () => {
    const grams = state.choice.grams * state.servings;
    const r = nutrients(f, grams);
    const built = makeEntry({
      foodId: f.id, foodName: f.name, brand: f.brand, date: state.date, slot: state.slot,
      servingLabel: state.choice.label, servingGrams: f.weightless ? 0 : state.choice.grams, servings: state.servings,
      nutrients: r.nutrients, source: entry?.source ?? (f.kind === 'product' ? 'barcode' : 'search'),
      thumb: entry?.thumb ?? null, ts: stampFor(state.date, state.time),
    });
    if (entryId) {
      await updateMeal(entryId, built);
      emit('diary', { date: state.date });
      toast('Entry updated');
    } else {
      await addEntry(built);
      // Multi-day logging: the same food, meal and time on each following day.
      for (let i = 1; i <= state.repeatDays; i++) {
        const day = shiftDate(state.date, i);
        await addEntry({ ...built, id: undefined, date: day, ts: stampFor(day, state.time) });
      }
      lastServing.set(f.id, { label: state.choice.label, grams: state.choice.grams, servings: state.servings });
      toast(state.repeatDays
        ? `${f.name} added to ${mealWord(state.slot)} on ${state.repeatDays + 1} days`
        : `${f.name} added to ${mealWord(state.slot)}`);
    }
    closeSheet({ all: true });
  };

  openSheet({
    title: f.name,
    body: el('div.stack.detail', null,
      (f.brand || f.source) && el('p.muted.tiny', null, [f.brand, f.source].filter(Boolean).join(' · ')),
      summary,
      el('div.amount', null,
        el('label', null, 'How many', servingsInput),
        el('label', null, 'Serving', servingSelect)),
      macros,
      micros,
      el('details', { id: 'detail-when' },
        el('summary', null, el('span.link', null, `${SLOT_LABEL[slot]}, ${date === dateKey() ? 'today' : fmt.date(date)}, ${state.time}`)),
        el('div.stack', null,
          el('div.fields2', null,
            el('label', null, 'Meal', el('select', {
              onchange: (e) => { state.slot = e.target.value; },
            }, SLOTS.map((s) => el('option', { value: s, selected: s === state.slot }, SLOT_LABEL[s])))),
            el('label', null, 'Date', el('input', {
              type: 'date', value: state.date, onchange: (e) => { state.date = e.target.value || state.date; },
            }))),
          el('div.fields2', null,
            el('label', null, 'Time', el('input', {
              type: 'time', id: 'detail-time', value: state.time, onchange: (e) => { state.time = e.target.value || state.time; },
            })),
            !entryId && el('label', null, 'Also the next … days', el('input', {
              type: 'number', id: 'detail-repeat', min: '0', max: '30', step: '1', value: '0', inputmode: 'numeric',
              oninput: (e) => { state.repeatDays = Math.max(0, Math.min(30, Math.round(Number(e.target.value) || 0))); },
            }))))),
      f.items && el('button.wide', {
        onclick: async () => {
          // A saved meal can go in as separate lines, which is what you want when
          // you ate most of it but not all — each part stays editable.
          for (const it of f.items) {
            const itemFood = foodById(it.id) ?? { name: it.name, per100g: it.per100g ?? {}, id: it.id };
            const r = nutrients(itemFood, it.grams * state.servings);
            if (!r) continue;
            await addEntry(makeEntry({
              foodId: it.id, foodName: it.name ?? itemFood.name, date: state.date, slot: state.slot,
              servingLabel: `${fmt.amount(it.grams)} g`, servingGrams: it.grams, servings: state.servings,
              nutrients: r.nutrients, source: f.kind === 'recipe' ? 'recipe' : 'meal', ts: Date.now(),
            }));
          }
          toast(`${f.items.length} items added`);
          closeSheet({ all: true });
        },
      }, 'Add items separately'),
      el('div.sheet-foot', null,
        el('button.primary.wide', { onclick: save }, entryId ? 'Save changes' : `Add to ${mealWord(slot)}`),
        entryId && el('button.wide.danger.de-del', { onclick: () => removeEntry(entryId) }, 'Remove'))),
  });
}

/** Take an entry out of the diary, with a way back. */
async function removeEntry(id) {
  const snapshot = await getMeal(id);
  closeSheet({ all: true });
  if (!snapshot) return;
  await deleteMeal(id);
  emit('diary', { date: snapshot.date });
  toast(`${snapshot.foodName} removed`, {
    ms: 5000,
    action: 'Undo',
    onAction: async () => {
      await saveMeal(snapshot);
      emit('diary', { date: snapshot.date });
    },
  });
}

/** An entry whose food is gone: rebuild a food record from the entry itself. */
function orphanFood(entry) {
  const e = normalizeEntry(entry);
  // Calories typed in by hand have no weight, so one serving stands in for 100 g.
  const weightless = !(e.grams > 0);
  const hundreds = weightless ? e.servings || 1 : e.grams / 100;
  const per100g = Object.fromEntries(Object.entries(e.nutrients ?? {}).map(([k, v]) => [k, v / hundreds]));
  return { weightless, id: e.foodId ?? `orphan:${e.foodName}`, name: e.foodName, brand: e.brand, per100g, portions: [[e.servingLabel, e.servingGrams]] };
}

/**
 * Quick add: calories now, details never. The escape hatch for restaurant food,
 * someone else's cooking, and everything a database will never contain.
 */
export function openQuickAdd({ date, slot }) {
  const fields = {
    kcal: el('input', { type: 'number', min: '0', step: '5', id: 'qa-kcal', placeholder: '0', inputmode: 'numeric' }),
    protein: el('input', { type: 'number', min: '0', step: '1', placeholder: '0', inputmode: 'decimal' }),
    carbs: el('input', { type: 'number', min: '0', step: '1', placeholder: '0', inputmode: 'decimal' }),
    fat: el('input', { type: 'number', min: '0', step: '1', placeholder: '0', inputmode: 'decimal' }),
  };
  const name = el('input', { type: 'text', placeholder: 'Quick add', maxlength: '60' });
  const slotSel = el('select', null, SLOTS.map((s) => el('option', { value: s, selected: s === slot }, SLOT_LABEL[s])));

  const save = async () => {
    // Typed in the shown unit (kcal or kJ); stored as kcal.
    const kcal = fromEnergyUnit(Number(fields.kcal.value) || 0);
    if (kcal <= 0) { toast('Enter some calories first'); fields.kcal.focus(); return; }
    const nutrientAmounts = { kcal };
    for (const k of ['protein', 'carbs', 'fat']) {
      const v = Number(fields[k].value);
      if (v > 0) nutrientAmounts[k] = v;
    }
    await addEntry(makeEntry({
      foodName: name.value.trim() || 'Quick add', date, slot: slotSel.value,
      servingLabel: 'quick add', servingGrams: 0, servings: 1,
      nutrients: nutrientAmounts, source: 'quick', ts: Date.now(),
    }));
    toast(`${fmt.energy(kcal)} added`);
    closeSheet({ all: true });
  };

  openSheet({
    title: 'Quick add',
    body: el('div.stack', null,
      el('label', { for: 'qa-kcal' }, `Calories (${EU()})`), fields.kcal,
      el('div.row3', null,
        el('label', null, 'Protein (g)', fields.protein),
        el('label', null, 'Carbs (g)', fields.carbs),
        el('label', null, 'Fat (g)', fields.fat)),
      el('label', null, 'Description', name),
      el('label', null, 'Meal', slotSel),
      el('p.muted.tiny', null, 'Macros are optional — calories alone still count toward your day.'),
      el('button.primary.wide', { onclick: save }, 'Add to diary')),
  });
}

const NUTRIENT_FIELDS = [
  ['kcal', 'Calories', 'kcal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbs', 'g'],
  ['fat', 'Fat', 'g'], ['satFat', 'Saturated fat', 'g'], ['fiber', 'Fibre', 'g'],
  ['sugars', 'Sugars', 'g'], ['sodium', 'Sodium', 'mg'], ['potassium', 'Potassium', 'mg'],
  ['cholesterol', 'Cholesterol', 'mg'], ['calcium', 'Calcium', 'mg'], ['iron', 'Iron', 'mg'],
];

/**
 * Create (or edit) a food from a nutrition label. Values are entered per serving,
 * exactly as the packet states them, and converted to per-100 g once here.
 */
export function openCreateFood({ onSaved, existing, prefill } = {}) {
  const src = existing ?? prefill ?? {};
  const name = el('input', { type: 'text', required: true, id: 'cf-name', value: src.name ?? '', placeholder: 'e.g. Amul masala chaas' });
  const brand = el('input', { type: 'text', value: src.brand ?? '', placeholder: 'Brand (optional)' });
  const servingLabel = el('input', { type: 'text', value: src.portions?.[0]?.[0] ?? '1 serving', id: 'cf-serving' });
  const servingGrams = el('input', { type: 'number', min: '0.1', step: '0.1', id: 'cf-grams', value: String(src.portions?.[0]?.[1] ?? 100) });
  const inputs = {};
  const perServing = existing ? servingAmounts(existing) : {};
  for (const [key] of NUTRIENT_FIELDS) {
    inputs[key] = el('input', {
      type: 'number', min: '0', step: '0.1', inputmode: 'decimal',
      value: perServing[key] != null ? String(key === 'kcal' ? Math.round(toEnergyUnit(perServing[key])) : perServing[key])
        : (key === 'kcal' && prefill?.kcal ? String(Math.round(toEnergyUnit(prefill.kcal))) : ''),
      placeholder: '0',
    });
  }

  const save = async () => {
    const grams = Number(servingGrams.value);
    if (!name.value.trim()) { toast('Give the food a name'); name.focus(); return; }
    if (!(grams > 0)) { toast('Serving weight must be more than 0 g'); servingGrams.focus(); return; }
    const amounts = {};
    for (const [key] of NUTRIENT_FIELDS) {
      const v = Number(inputs[key].value);
      // Energy is typed in the shown unit, like the packet; everything else as labelled.
      if (Number.isFinite(v) && v > 0) amounts[key] = key === 'kcal' ? fromEnergyUnit(v) : v;
    }
    if (!(amounts.kcal > 0)) { toast('Calories per serving are required'); inputs.kcal.focus(); return; }
    const id = await upsertCustomFood({
      id: existing?.storageId,
      name: name.value.trim(),
      brand: brand.value.trim() || null,
      per100g: per100gFromLabel(amounts, grams),
      portions: [[servingLabel.value.trim() || '1 serving', grams]],
      prior: { servingG: grams },
    });
    emit('foods');
    toast(existing ? 'Food updated' : 'Food created');
    closeSheet({ historyMode: onSaved ? 'replace' : 'back' });
    onSaved?.(id);
  };

  openSheet({
    title: existing ? 'Edit food' : 'Create a food',
    body: el('div.stack', null,
      el('label', { for: 'cf-name' }, 'Name'), name,
      brand,
      el('div.row2', null,
        el('label', { for: 'cf-serving' }, 'Serving', servingLabel),
        el('label', { for: 'cf-grams' }, 'Weight (g)', servingGrams)),
      el('p.muted.tiny', null, 'Enter the numbers per serving, straight off the label.'),
      el('div.label-grid', null, NUTRIENT_FIELDS.map(([key, label, unit]) => el('label', null, `${label} (${key === 'kcal' ? EU() : unit})`, inputs[key]))),
      el('button.primary.wide', { onclick: save }, existing ? 'Save food' : 'Create food')),
  });
}

/** Per-serving amounts of a stored custom food, for the edit form. */
function servingAmounts(f) {
  const grams = f.portions?.[0]?.[1] ?? 100;
  const out = {};
  for (const [k, v] of Object.entries(f.per100g ?? {})) out[k] = Math.round(v * grams / 100 * 100) / 100;
  return out;
}

/**
 * Build a saved meal or a recipe from parts. The only difference is division:
 * a meal is eaten whole, a recipe splits into the servings it made.
 */
export function openMealBuilder({ kind = 'meal', existing, seedItems = [], onSaved } = {}) {
  const state = {
    name: existing?.name ?? '',
    servings: existing?.servings ?? (kind === 'recipe' ? 4 : 1),
    items: existing?.items ? [...existing.items] : [...seedItems],
  };
  const list = el('div.builder-items');
  const totals = el('div.detail-summary');

  const searchBox = el('input', { type: 'search', placeholder: 'Add an ingredient…', autocomplete: 'off' });
  const searchOut = el('div.food-results.compact');
  searchBox.oninput = () => {
    const q = searchBox.value.trim();
    if (q.length < 2) { fill(searchOut); return; }
    fill(searchOut, searchFoods(q, { limit: 8 }).map((hit) => {
      const f = foodById(hit.id);
      if (!f || f.items) return null; // no meals inside meals
      const choice = servingsFor(f)[0];
      return el('button.food-row', {
        onclick: () => {
          const r = nutrients(f, choice.grams);
          state.items.push({ id: f.id, name: f.name, grams: choice.grams, nutrients: flatten(r.nutrients) });
          searchBox.value = ''; fill(searchOut); renderItems();
        },
      }, el('span.fr-main', null, el('b', null, f.name), el('span.muted', null, `${choice.label} · ${fmt.energy(kcalFor(f, choice.grams))}`)),
      el('span.fr-add', null, '＋'));
    }));
  };

  function renderItems() {
    fill(list, state.items.length
      ? state.items.map((it, i) => el('div.builder-item', null,
        el('span.bi-name', null, it.name),
        el('input.bi-grams', {
          type: 'number', min: '1', step: '5', value: String(it.grams), 'aria-label': `${it.name} grams`,
          oninput: (e) => {
            const grams = Math.max(1, Number(e.target.value) || 0);
            const f = foodById(it.id);
            const r = f ? nutrients(f, grams) : null;
            state.items[i] = { ...it, grams, nutrients: r ? flatten(r.nutrients) : scaleFlat(it, grams) };
            renderTotals();
          },
        }),
        el('span.muted', null, 'g'),
        el('button.mi-del', { title: 'Remove', onclick: () => { state.items.splice(i, 1); renderItems(); } }, iconEl('close', { size: 14 }))))
      : el('p.muted.empty', null, 'No ingredients yet — search above to add some.'));
    renderTotals();
  }

  function renderTotals() {
    const n = Math.max(1, state.servings);
    const sum = {};
    let grams = 0;
    for (const it of state.items) {
      grams += it.grams;
      for (const [k, v] of Object.entries(it.nutrients ?? {})) sum[k] = (sum[k] ?? 0) + v;
    }
    fill(totals,
      el('div.ds-kcal', null, el('b', null, fmt.kcal((sum.kcal ?? 0) / n)), ` ${EU()} per serving`),
      el('div.muted', null, `${fmt.amount(grams / n)} g per serving · ${fmt.energy(sum.kcal ?? 0)} total`));
  }
  renderItems();

  const nameInput = el('input', { type: 'text', id: 'mb-name', value: state.name, placeholder: kind === 'recipe' ? 'e.g. Sunday dal' : 'e.g. My usual breakfast', oninput: (e) => { state.name = e.target.value; } });
  const servingsInput = el('input', {
    type: 'number', min: '1', step: '1', value: String(state.servings), id: 'mb-servings',
    oninput: (e) => { state.servings = Math.max(1, Number(e.target.value) || 1); renderTotals(); },
  });

  const save = async () => {
    if (!state.name.trim()) { toast('Give it a name'); nameInput.focus(); return; }
    if (!state.items.length) { toast('Add at least one ingredient'); return; }
    const id = await upsertSavedMeal({
      id: existing?.storageId, kind, name: state.name.trim(),
      servings: kind === 'recipe' ? state.servings : 1, items: state.items,
    });
    emit('foods');
    toast(kind === 'recipe' ? 'Recipe saved' : 'Meal saved');
    closeSheet({ historyMode: onSaved ? 'replace' : 'back' });
    onSaved?.(id);
  };

  openSheet({
    title: existing ? `Edit ${kind}` : (kind === 'recipe' ? 'Create a recipe' : 'Create a meal'),
    body: el('div.stack', null,
      el('label', { for: 'mb-name' }, 'Name'), nameInput,
      kind === 'recipe' && el('label', { for: 'mb-servings' }, 'Servings this makes'),
      kind === 'recipe' && servingsInput,
      searchBox, searchOut,
      list, totals,
      el('button.primary.wide', { onclick: save }, existing ? 'Save changes' : `Save ${kind}`)),
  });
}

const flatten = (nutrientTable) => Object.fromEntries(Object.entries(nutrientTable).map(([k, n]) => [k, Math.round(n.value * 100) / 100]));
const scaleFlat = (item, grams) => Object.fromEntries(Object.entries(item.nutrients ?? {})
  .map(([k, v]) => [k, Math.round(v / (item.grams || 1) * grams * 100) / 100]));

/** Log a food straight to the diary — used by the photo flow and the scanner. */
export async function logFoodDirect({ foodRecord, foodId, date, slot, servingLabel, servingGrams, servings = 1, source, thumb }) {
  const f = foodRecord ?? foodById(foodId);
  const r = nutrients(f, servingGrams * servings);
  return addEntry(makeEntry({
    foodId: foodId ?? f.id, foodName: f.name, brand: f.brand, date: date ?? dateKey(), slot,
    servingLabel, servingGrams, servings, nutrients: r.nutrients, source, thumb, ts: Date.now(),
  }));
}

export { lastServing, nutrientMeta };
