/**
 * The Today screen: how much is left, what has been eaten, and nothing else
 * until it is asked for. Water, exercise, steps, weight, fasting, the note and
 * closing the day are folded under one line that says what is in them.
 */
import {
  dayTotals, remaining, streak, shiftDate, weightProjection,
  normalizeEntry, SLOTS,
} from '@nutrilens/diary';
import { exerciseKcal, exerciseMinutes } from '@nutrilens/exercise-db';
import {
  $, el, fill, fmt, toast, openSheet, closeSheet, emit, on,
  EU, WU, toWeightUnit, fromWeightUnit,
} from './ui.js';
import {
  listMealsByDate, getDay, patchDay, deleteMeals, dateKey, loggedDates,
  listExerciseByDate, saveMeal, listMealsBetween, deleteExercise, setMeasurement,
} from './db.js';
import {
  getProfile, dailyGoal, setProfile, suggestSlot, SLOT_LABEL, mealWord, mealGoals, shownCarbs, carbsLabel,
} from './goals.js';
import { openLogFood, openFoodDetail, openMealBuilder, amountText } from './logfood.js';
import { openExerciseSheet, openRoutinesSheet } from './exercise-view.js';
import { iconEl } from './icons.js';
import { fastingCard } from './fasting.js';

let current = dateKey();
let navigate = () => {};
let startBarcode = () => {};
let startSettings = () => {};
let takePhoto = () => {};
let choosePhoto = () => {};

export const diaryDate = () => current;
export const setDiaryDate = (d) => { current = d; };
export function initTodayActions(actions) {
  navigate = actions.navigate;
  startBarcode = actions.startBarcode;
  ({ startSettings, takePhoto, choosePhoto } = actions);
}

/** Rebuild the whole screen for `current`. */
export async function renderToday() {
  const date = current;
  const [entriesRaw, day, exercise] = await Promise.all([
    listMealsByDate(date), getDay(date), listExerciseByDate(date),
  ]);
  const entries = entriesRaw.map(normalizeEntry);
  const profile = getProfile();
  const goal = dailyGoal(profile, date);
  const totals = dayTotals(entries);
  const burned = exerciseKcal(exercise) + (day.exerciseKcal || 0);
  const credited = profile.creditExercise ? burned : 0;
  const rem = remaining({ goalKcal: goal.kcal, foodKcal: totals.kcal, exerciseKcal: credited });
  const perMeal = mealGoals(goal.kcal, profile);

  fill($('today-root'),
    hero({ date, rem, totals, goal, burned: credited }),
    installNote(),
    exampleGoalNote(),
    el('div.meals', null, SLOTS.map((slot) => mealSection(slot,
      entries.filter((e) => (SLOTS.includes(e.slot) ? e.slot : 'snacks') === slot), date, perMeal?.[slot]))),
    day.completed ? completed({ date, goal, totals, credited, profile }) : null,
    extras({ date, day, exercise, burned, profile, canComplete: entries.length > 0 }));
}

/** Folded, but not hidden: the line itself reports whatever is in use. */
function extras({ date, day, exercise, burned, profile, canComplete }) {
  const inUse = [
    day.water && `${day.water} of ${profile.waterGoal} water`,
    burned && `${fmt.energy(burned)} burned`,
    day.steps && `${day.steps.toLocaleString()} steps`,
  ].filter(Boolean).join(', ');
  return el('details.extras', {
    id: 'extras', open: localStorage.getItem('extrasOpen') === '1',
    ontoggle: (e) => localStorage.setItem('extrasOpen', e.target.open ? '1' : '0'),
  },
  el('summary', null, el('h3', null, 'More'), el('span.muted', null, inUse || 'water, exercise, weight')),
  habits(day, profile),
  exerciseSection(exercise, day, burned, date),
  // The fast runs on its own clock, so it is only shown on today.
  date === dateKey() ? fastingCard() : null,
  el('div.card', null, el('textarea', {
    id: 'day-note', rows: '2', placeholder: 'A note about today', 'aria-label': 'Note', value: day.note ?? '',
    onchange: async (e) => { await patchDay(day.date, { note: e.target.value }); toast('Note saved'); },
  })),
  !day.completed && el('button.wide', {
    id: 'btn-complete', disabled: !canComplete,
    onclick: async () => { await patchDay(date, { completed: true }); emit('day', { date }); scrollTo({ top: 0, behavior: 'smooth' }); },
  }, 'Finish the day'));
}

// ---------------------------------------------------------------------------
/**
 * Safari deletes what a site has saved, diary included, after seven days of use
 * without a visit; an app on the home screen is exempt. It also keeps its own
 * storage, so this has to be said before there is a diary to move.
 * `navigator.standalone` exists only on iOS: false there means a browser tab.
 */
function installNote() {
  if (navigator.standalone !== false || localStorage.getItem('installNote') === 'hidden') return null;
  const hide = () => { localStorage.setItem('installNote', 'hidden'); note.remove(); };
  const note = el('div.notice.install-note', { role: 'note' },
    el('span', null, 'Safari can delete this diary. Keep it on your Home Screen.'),
    el('button', { onclick: () => {
      hide();
      openSheet({
        title: 'Keep your diary',
        body: el('div.stack', null,
          el('p', null, 'Safari can delete what a site has saved if you do not open it for 7 days. An app on the Home Screen is safe from that.'),
          el('p', null, 'Tap Share, then “Add to Home Screen”, and log from there.'),
          el('p.muted', null, 'It starts empty. To move a diary, export a full backup in Settings and restore it there.'),
          el('button.primary.wide', { onclick: () => closeSheet() }, 'Got it')),
      });
    } }, 'How'));
  return note;
}

const dayName = (date) => (date === dateKey() ? 'Today'
  : date === shiftDate(dateKey(), -1) ? 'Yesterday'
    : date === shiftDate(dateKey(), 1) ? 'Tomorrow' : fmt.date(date));
const go = (days) => { current = shiftDate(current, days); renderToday(); };

/** How full the vessel was last drawn, so it rises from there and not from empty. */
let lastFill = 2.5;

/**
 * The day as a vessel: one figure, and colour behind it that rises with every
 * meal. The face is drawn twice, in the page's ink and in dark ink on the
 * colour, and the second is uncovered from the bottom; only the first is real.
 */
function hero({ date, rem, totals, goal, burned }) {
  const { over } = rem;
  const shown = (k) => (k === 'carbs' ? shownCarbs(totals.nutrients) : totals.nutrients[k] ?? 0);
  const left = fmt.kcal(rem.left);
  // Digits are about twice as wide as the comma between them.
  const ems = Math.max(1.5, [...left].reduce((w, c) => w + (/\d/.test(c) ? 0.53 : 0.24), 0));
  const face = (real) => {
    const id = (x) => (real ? x : null);
    const goInsights = real ? () => navigate('nutrition') : null;
    return [
      el('div.diary-date-nav', null,
        el('button.icon-btn', { 'aria-label': 'Previous day', onclick: real ? () => go(-1) : null }, '‹'),
        el('h2', { id: id('diary-date') }, dayName(date)),
        date !== dateKey() && el('button.link', { onclick: real ? () => { current = dateKey(); renderToday(); } : null }, 'Jump to today'),
        el('button.icon-btn', { 'aria-label': 'Next day', onclick: real ? () => go(1) : null }, '›')),
      el('button.hero-main', { onclick: goInsights },
        el('span.hero-num', { id: id('rem-left'), style: `--ems:${ems.toFixed(2)}` }, left),
        el('span.hero-unit.readout-unit', null, `${EU()} ${over ? 'over' : 'left'}`),
        el('span.cal-math.muted', null,
          el('span', { id: id('rem-food') }, fmt.kcal(rem.foodKcal)), ' of ',
          el('span', { id: id('rem-goal') }, fmt.kcal(goal.kcal)), ' eaten',
          el('span', { hidden: !burned }, ', ', el('span', { id: id('rem-exercise') }, fmt.kcal(rem.exerciseKcal)), ' burned'))),
      el('button.hero-macros', { id: id('macros-card'), onclick: goInsights },
        ['carbs', 'protein', 'fat'].map((k) => el('span.hero-macro', null,
          el('b', null, `${Math.round(shown(k))} g`),
          el('span', null, `${k === 'carbs' ? carbsLabel() : k[0].toUpperCase() + k.slice(1)} of ${goal.macros[k]}`)))),
    ];
  };
  // An untouched day still shows the waterline.
  const pct = Math.min(100, Math.max(2.5, totals.kcal / Math.max(1, goal.kcal + burned) * 100));
  const node = el('section', { id: 'calories-card', class: over ? 'hero cal-card over' : 'hero cal-card', style: `--fill:${lastFill}%` },
    el('div.hero-face', null, face(true)),
    el('div.hero-face.hero-fill', { 'aria-hidden': 'true', inert: true }, face(false)));
  lastFill = pct;
  // Two frames: the old level has to be painted before the new one can rise from it.
  requestAnimationFrame(() => requestAnimationFrame(() => node.style.setProperty('--fill', `${pct}%`)));
  return node;
}

/** Until someone enters their own details the goal is a stranger's, and has to say so. */
function exampleGoalNote() {
  // Whoever changed a goal before this note existed has set one too.
  const p = getProfile();
  if (localStorage.getItem('profileSet') || p.customKcal || p.sex !== 'male' || p.age !== 30 || p.weightKg !== 70 || p.heightCm !== 170) return null;
  return el('div.notice.example-goal', { role: 'note' },
    el('span', null, 'This goal is only an example.'),
    el('button', { onclick: () => startSettings() }, 'Set your goal'));
}

// ---------------------------------------------------------------------------
function mealSection(slot, entries, date, mealGoalKcal = null) {
  const kcal = entries.reduce((s, e) => s + (e.kcal ?? 0), 0);
  // With meal goals set, every meal shows its share even while empty.
  const headKcal = mealGoalKcal
    ? `${fmt.kcal(kcal)} of ${fmt.kcal(mealGoalKcal)}`
    : (kcal ? fmt.kcal(kcal) : '');
  const log = () => openLogFood({
    date, slot,
    onPhoto: () => openCameraMenu({ date, slot }),
    onCopy: () => openMealMenu(slot, entries, date),
  });
  return el('section', { class: entries.length ? 'meal-section' : 'meal-section empty', dataset: { slot } },
    el('div.meal-section-head', null,
      // An empty meal has nothing to do but be filled; a full one can be copied, saved or cleared.
      el('button.meal-name', { onclick: entries.length ? () => openMealMenu(slot, entries, date) : log },
        el('h3', null, SLOT_LABEL[slot]),
        el('span', { class: mealGoalKcal && kcal > mealGoalKcal ? 'kcal over' : 'kcal' }, headKcal)),
      el('button.meal-log', { dataset: { slot }, 'aria-label': `Log ${mealWord(slot)}`, onclick: log }, '+')),
    entries.map((e) => entryRow(e)));
}

/** One line: what, how much, how many. The rest is a tap away. */
function entryRow(entry) {
  return el('div.diary-entry', { dataset: { id: String(entry.id) } },
    el('button.de-name', {
      onclick: () => openFoodDetail({
        foodId: entry.foodId, entry, entryId: entry.id, date: entry.date, slot: entry.slot,
        servingLabel: entry.servingLabel, servingGrams: entry.servingGrams, servings: entry.servings,
      }),
    },
    el('b', null, entry.foodName),
    el('span', null, amountText({ label: entry.servingLabel, servings: entry.servings })),
    el('span.de-kcal', null, fmt.kcal(entry.kcal))));
}

/** A copied entry keeps the time it was eaten, on its new day. */
const sameTimeOn = (date, ts) => {
  const at = new Date(`${date}T00:00:00`);
  const was = new Date(ts ?? Date.now());
  at.setHours(was.getHours(), was.getMinutes(), was.getSeconds(), 0);
  return at.getTime();
};

/** Per-meal tools: copy from another day, copy to another day, clear. */
function openMealMenu(slot, entries, date) {
  const dateInput = el('input', { type: 'date', value: shiftDate(date, -1) });
  const targetInput = el('input', { type: 'date', value: shiftDate(date, 1) });
  const targetSlot = el('select', null, SLOTS.map((s) => el('option', { value: s, selected: s === slot }, SLOT_LABEL[s])));

  openSheet({
    title: SLOT_LABEL[slot],
    body: el('div.stack', null,
      el('h4', null, 'Copy food from another day'),
      el('div.row2', null, dateInput, el('button', { id: 'copy-from-day',
        onclick: async () => {
          const source = (await listMealsByDate(dateInput.value)).map(normalizeEntry).filter((e) => e.slot === slot);
          if (!source.length) { toast('Nothing logged in that meal'); return; }
          for (const e of source) await saveMeal({ ...e, id: undefined, date, ts: sameTimeOn(date, e.ts) });
          emit('diary', { date });
          toast(`${source.length} items copied`);
          closeSheet();
        },
      }, 'Copy here')),
      el('h4', null, 'Copy this meal to another day'),
      el('div.row3', null, targetInput, targetSlot, el('button', { id: 'copy-to-day',
        onclick: async () => {
          if (!entries.length) { toast('This meal is empty'); return; }
          for (const e of entries) await saveMeal({ ...e, id: undefined, date: targetInput.value, slot: targetSlot.value, ts: sameTimeOn(targetInput.value, e.ts) });
          emit('diary', { date });
          toast(`Copied to ${fmt.date(targetInput.value)}`);
          closeSheet();
        },
      }, 'Copy to that day')),
      el('h4', null, 'Save as a meal'),
      el('button.wide', {
        onclick: () => {
          if (!entries.length) { toast('This meal is empty'); return; }
          closeSheet({ historyMode: 'replace' });
          openMealBuilder({
            kind: 'meal',
            seedItems: entries.map((e) => ({ id: e.foodId, name: e.foodName, grams: e.grams, nutrients: e.nutrients })),
          });
        },
      }, `Save ${mealWord(slot)} as a reusable meal`),
      entries.length > 0 && el('button.wide.danger', {
        onclick: () => openClearMealConfirm(slot, entries, date),
      }, `Clear ${mealWord(slot)} (${entries.length} items)`)),
  });
}

function openClearMealConfirm(slot, entries, date) {
  openSheet({
    title: `Clear ${SLOT_LABEL[slot]}?`,
    body: el('div.stack', null,
      el('p', null, `Remove all ${entries.length} ${entries.length === 1 ? 'item' : 'items'} from ${SLOT_LABEL[slot].toLowerCase()}?`),
      el('p.muted', null, 'This cannot be undone.'),
      el('button.primary.wide.danger', {
        onclick: async () => {
          await deleteMeals(entries.map((entry) => entry.id));
          emit('diary', { date });
          closeSheet({ all: true });
          toast(`${SLOT_LABEL[slot]} cleared`);
        },
      }, `Clear ${entries.length} ${entries.length === 1 ? 'item' : 'items'}`),
      el('button.wide', { onclick: () => closeSheet() }, 'Cancel')),
  });
}

// ---------------------------------------------------------------------------
function exerciseSection(exercise, day, burned, date) {
  return el('div.card', { id: 'exercise-section' },
    exercise.map((e) => el('div.diary-entry', null,
      el('button.de-name', { onclick: () => openExerciseSheet({ date, existing: e }) },
        el('b', null, e.name),
        el('span', null, [`${e.minutes} min`, e.sets ? `${e.sets}×${e.reps}` : null].filter(Boolean).join(', ')),
        el('span.de-kcal', null, fmt.kcal(e.kcal))))),
    el('div.exercise-actions', null,
      el('button', { id: 'log-exercise', onclick: () => openExerciseSheet({ date }) }, 'Log exercise'),
      el('button', { id: 'btn-routines', onclick: () => openRoutinesSheet({ date, exercise }) }, 'Routines')));
}

function habits(day, profile) {
  const glasses = day.water || 0;
  return el('div.habits', null,
    el('div.habit-row', null,
      el('span.habit-label', null, 'Water'),
      el('span.habit-value', { id: 'water-count', role: 'status', 'aria-live': 'polite' }, `${glasses} / ${profile.waterGoal}`),
      el('div.habit-actions', null,
        el('button.icon-btn', {
          id: 'water-minus', disabled: glasses <= 0, 'aria-label': 'One glass less',
          onclick: () => bumpWater(day, -1, profile.waterGoal),
        }, '−'),
        el('button.icon-btn', {
          id: 'water-plus', disabled: glasses >= profile.waterGoal, 'aria-label': 'One glass more',
          onclick: () => bumpWater(day, 1, profile.waterGoal),
        }, '+'))),
    el('div.water-track', { 'aria-hidden': 'true' }, Array.from({ length: profile.waterGoal }, (_, i) => el('span', { class: i < glasses ? 'drop full' : 'drop' }))),
    el('div.habit-row', null,
      el('label.habit-label', { for: 'steps-input' }, 'Steps'),
      el('input.habit-input', {
        id: 'steps-input', type: 'number', min: '0', step: '100', value: day.steps ? String(day.steps) : '', placeholder: '0', inputmode: 'numeric',
        onchange: async (e) => { await patchDay(day.date, { steps: Math.max(0, Number(e.target.value) || 0) }); emit('day', { date: day.date }); },
      })),
    el('div.habit-row', null,
      el('label.habit-label', { for: 'weight-kg' }, `Weight, ${WU()}`),
      el('input.habit-input', {
        id: 'weight-kg', type: 'number', min: '20', max: '900', step: '0.1', inputmode: 'decimal',
        value: day.weightKg != null ? String(Math.round(toWeightUnit(day.weightKg) * 10) / 10) : '', placeholder: '–',
        onchange: async (e) => {
          const weightKg = e.target.value ? Math.round(fromWeightUnit(Number(e.target.value)) * 100) / 100 : null;
          await patchDay(day.date, { weightKg });
          if (weightKg) await setMeasurement({ date: day.date, weightKg });
          // Today's weigh-in is also the number every goal is computed from.
          if (weightKg && day.date === dateKey()) setProfile({ weightKg });
          emit('day', { date: day.date });
          emit('profile');
        },
      })));
}

async function bumpWater(day, delta, goal) {
  const water = Math.min(goal, Math.max(0, (day.water || 0) + delta));
  if (water === (day.water || 0)) return;
  // Count first, save second. Updating after the await let three quick taps
  // each read the same starting count, and only one glass was kept.
  day.water = water;
  $('water-count').textContent = `${water} / ${goal}`;
  $('water-minus').disabled = water <= 0;
  $('water-plus').disabled = water >= goal;
  document.querySelectorAll('.water-track .drop').forEach((drop, index) => {
    drop.classList.toggle('full', index < water);
  });
  // IndexedDB runs transactions in the order they start, so the last tap wins.
  await patchDay(day.date, { water });
}

/** A closed day, with the five-week projection that makes its number mean something. */
function completed({ date, goal, totals, credited, profile }) {
  const projection = weightProjection({
    tdee: goal.tdee, foodKcal: totals.kcal, exerciseKcal: credited,
    weightKg: profile.weightKg, weeks: 5,
  });
  return el('div.day-done.stack', null,
    el('p.done', null, 'Diary completed'),
    el('p.muted', { id: 'projection' }, projectionText(projection)),
    el('button', { onclick: async () => { await patchDay(date, { completed: false }); emit('day', { date }); } }, 'Reopen day'));
}

const projectionText = (p) => (p.direction === 'maintain'
  ? 'If every day were like today, your weight would stay about the same.'
  : `If every day were like today, you would ${p.direction} ${Math.abs(p.changeKg)} kg in ${p.weeks} weeks — about ${p.weightKg} kg.`);

// ---------------------------------------------------------------------------
/** "What did you eat?": straight to the search, for whichever meal fits the clock. */
export function openAdd() {
  const date = current;
  const slot = suggestSlot();
  openLogFood({ date, slot, onPhoto: () => openCameraMenu({ date, slot }) });
}

/** Everything a camera is good for here. */
export function openCameraMenu({ date = current, slot = suggestSlot() } = {}) {
  const handoff = (open) => () => {
    closeSheet({ historyMode: 'replace' });
    open({ date, slot });
  };
  openSheet({
    title: 'Use the camera',
    body: el('div.choices', null,
      el('button', { id: 'add-photo', onclick: handoff(takePhoto) }, 'Photograph food', iconEl('camera', { size: 24 })),
      el('button', { id: 'add-gallery', onclick: handoff(choosePhoto) }, 'Choose a photo', iconEl('image', { size: 24 })),
      el('button', { id: 'add-barcode', onclick: handoff(startBarcode) }, 'Scan a barcode', iconEl('barcode', { size: 24 }))),
  });
}

/** The You screen: the one number about the person rather than the day. */
export async function renderYou() {
  const { days, atRisk } = streak(await loggedDates(), dateKey());
  fill($('you-root'), el('div.streak-chip', { id: 'streak-chip' },
    el('div', { class: days ? 'big-figure' : 'big-figure word' }, days || 'Log a food to start a streak'),
    days > 0 && el('span', null, `${days === 1 ? 'day' : 'days'} in a row${atRisk ? '. Log today to keep it.' : ''}`)));
}

/** Weekly averages, used by the Nutrition and Progress screens. */
export async function weekSummary(endDate = current, days = 7) {
  const from = shiftDate(endDate, -(days - 1));
  const entries = (await listMealsBetween(from, endDate)).map(normalizeEntry);
  const byDate = new Map();
  for (const e of entries) {
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(e);
  }
  return { from, to: endDate, byDate };
}

on('diary', () => { if (!$('view-diary').hidden) renderToday(); });
on('day', () => { if (!$('view-diary').hidden) renderToday(); });
on('profile', () => { if (!$('view-diary').hidden) renderToday(); });
