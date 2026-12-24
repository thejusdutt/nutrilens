/**
 * The Today screen: the diary itself, and the first thing the app opens on.
 *
 * Layout follows what a food tracker's home screen has to answer, in order:
 *   how many days in a row have I logged · how many calories are left ·
 *   how are my macros · what have I eaten, by meal · water, exercise, steps ·
 *   notes · am I done for today (and what does that mean for my weight).
 */
import {
  dayTotals, remaining, macroEnergy, streak, shiftDate, weightProjection,
  normalizeEntry, SLOTS,
} from '@nutrilens/diary';
import { exerciseKcal, exerciseMinutes } from '@nutrilens/exercise-db';
import { donut, barRows } from '@nutrilens/charts';
import { stackedScale } from './readout.js';
import {
  $, el, fill, fmt, toast, openSheet, closeSheet, emit, on, enterKey,
  MACRO_COLORS,
  EU, WU, toWeightUnit, fromWeightUnit,
} from './ui.js';
import {
  listMealsByDate, getDay, patchDay, deleteMeal, deleteMeals, getMeal, dateKey, loggedDates,
  listExerciseByDate, saveMeal, listMealsBetween, deleteExercise, setMeasurement,
} from './db.js';
import {
  getProfile, dailyGoal, setProfile, suggestSlot, SLOT_LABEL, mealWord, mealGoals, shownCarbs, carbsLabel,
} from './goals.js';
import { openLogFood, openFoodDetail, openQuickAdd, openMealBuilder } from './logfood.js';
import { openExerciseSheet, openRoutinesSheet } from './exercise-view.js';
import { openWeightSheet } from './progress-view.js';
import { iconEl } from './icons.js';
import { fastingCard } from './fasting.js';

let current = dateKey();
let navigate = () => {};
let startPhoto = () => {};
let startBarcode = () => {};
let startSettings = () => {};
let takePhoto = () => {};
let choosePhoto = () => {};

export const diaryDate = () => current;
export const setDiaryDate = (d) => { current = d; };
export function initTodayActions(actions) {
  navigate = actions.navigate;
  startPhoto = actions.startPhoto;
  startBarcode = actions.startBarcode;
  ({ startSettings, takePhoto, choosePhoto } = actions);
}

/** Rebuild the whole screen for `current`. */
export async function renderToday() {
  const date = current;
  const [entriesRaw, day, exercise, logged] = await Promise.all([
    listMealsByDate(date), getDay(date), listExerciseByDate(date), loggedDates(),
  ]);
  const entries = entriesRaw.map(normalizeEntry);
  const profile = getProfile();
  const goal = dailyGoal(profile, date);
  const totals = dayTotals(entries);
  const burned = exerciseKcal(exercise) + (day.exerciseKcal || 0);
  const credited = profile.creditExercise ? burned : 0;
  const rem = remaining({ goalKcal: goal.kcal, foodKcal: totals.kcal, exerciseKcal: credited });
  const st = streak(logged, dateKey());
  const perMeal = mealGoals(goal.kcal, profile);

  fill($('today-root'),
    installNote(),
    dateNav(date),
    streakChip(st),
    caloriesCard(rem, totals, goal),
    exampleGoalNote(goal),
    macrosCard(totals, goal),
    ...SLOTS.map((slot) => mealSection(slot, entries.filter((e) => (SLOTS.includes(e.slot) ? e.slot : 'snacks') === slot), date, perMeal?.[slot])),
    exerciseSection(exercise, day, burned, date),
    habitsCard(day, profile),
    // The fast runs on its own clock, so it is only shown on today.
    date === dateKey() ? fastingCard() : null,
    notesCard(day),
    completeCard({ date, day, goal, totals, credited, profile, entries }),
  );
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
  const note = el('div.card.install-note', { role: 'note' },
    el('p', null, el('b', null, 'Add NutriLens to your Home Screen. '),
      'Safari can delete this diary if you do not open it for 7 days. Tap Share, then “Add to Home Screen”, and log from there.'),
    el('p.muted', null, 'The Home Screen app starts empty. To move a diary, export a full backup in Settings and restore it there.'),
    el('button', { onclick: () => { localStorage.setItem('installNote', 'hidden'); note.remove(); } }, 'Got it'));
  return note;
}

function dateNav(date) {
  const label = date === dateKey() ? 'Today'
    : date === shiftDate(dateKey(), -1) ? 'Yesterday'
      : date === shiftDate(dateKey(), 1) ? 'Tomorrow' : fmt.date(date);
  return el('div.diary-date-nav', null,
    el('button.icon-btn', { 'aria-label': 'Previous day', onclick: () => go(-1) }, '‹'),
    el('h2', { id: 'diary-date' }, label),
    el('button.icon-btn', { 'aria-label': 'Next day', onclick: () => go(1) }, '›'),
    date !== dateKey() && el('button.link', { onclick: () => { current = dateKey(); renderToday(); } }, 'Jump to today'));
}
const go = (days) => { current = shiftDate(current, days); renderToday(); };

function streakChip({ days, atRisk }) {
  if (!days) {
    return el('div.streak-chip.new', { id: 'streak-chip' }, 'Log a food to start a streak');
  }
  return el('div.streak-chip', { id: 'streak-chip', class: atRisk ? 'streak-chip at-risk' : 'streak-chip' },
    `${days}-day streak`,
    atRisk && el('span.muted', null, ' · log today to keep it'));
}

/**
 * The day's calories.
 *
 * A ruler rather than the ring every tracker draws. The question this card
 * answers is "how far through the day's allowance am I", which is a position
 * on a scale — a donut makes you compare two arc lengths to find out. The
 * track is split into what food and exercise each contributed, so the
 * arithmetic below it is visible in the bar itself.
 */
function caloriesCard(rem, totals, goal) {
  const over = rem.over;
  const parts = [
    { value: Math.min(totals.kcal, goal.kcal), color: over ? 'var(--alert)' : 'var(--accent)' },
  ];
  return el('div.card.cal-card', {
    id: 'calories-card', role: 'button', tabindex: '0',
    'aria-label': `${fmt.energy(rem.left)} ${over ? 'over' : 'remaining'}. Open the nutrition dashboard.`,
    onclick: () => navigate('nutrition'),
    onkeydown: enterKey(() => navigate('nutrition')),
  },
  el('div.readout', null,
    el('div.readout-line', null,
      el('span', { class: over ? 'readout-figure over' : 'readout-figure', id: 'rem-left' }, fmt.kcal(rem.left)),
      el('span.readout-unit', null, `${EU()} ${over ? 'over' : 'left'}`),
      el('span.readout-band', null, `of ${fmt.kcal(goal.kcal)}`)),
    el('div', { html: stackedScale(parts, goal.kcal, 12) }),
    el('div.cal-math', null,
      mathCell('rem-goal', goal.kcal, 'Goal'),
      el('span.op', null, '−'),
      mathCell('rem-food', rem.foodKcal, 'Food'),
      el('span.op', null, '+'),
      mathCell('rem-exercise', rem.exerciseKcal, 'Exercise'))));
}

/** Until someone enters their own details the goal is a stranger's, and has to say so. */
function exampleGoalNote(goal) {
  // Whoever changed a goal before this note existed has set one too.
  const p = getProfile();
  if (localStorage.getItem('profileSet') || p.customKcal || p.sex !== 'male' || p.age !== 30 || p.weightKg !== 70 || p.heightCm !== 170) return null;
  return el('div.card.example-goal', { role: 'note' },
    el('p', null, `${fmt.energy(goal.kcal)} is an example, for a man of 30 who weighs 70 kg. Yours may be quite different.`),
    el('button.primary', { onclick: () => startSettings() }, 'Set your goal'));
}

const mathCell = (id, value, label) => el('div', null, el('b', { id }, fmt.kcal(value)), el('span', null, label));

function macrosCard(totals, goal) {
  const energy = macroEnergy(totals.nutrients);
  const shown = (k) => (k === 'carbs' ? shownCarbs(totals.nutrients) : totals.nutrients[k] ?? 0);
  const bars = ['carbs', 'protein', 'fat'].map((k) => ({
    label: k === 'carbs' ? carbsLabel() : k[0].toUpperCase() + k.slice(1),
    value: shown(k),
    goal: goal.macros[k],
    color: MACRO_COLORS[k],
    text: `${Math.round(shown(k))} / ${goal.macros[k]} g`,
  }));
  return el('div.card.macro-card', { id: 'macros-card', role: 'button', tabindex: '0',
    onclick: () => navigate('nutrition'), onkeydown: enterKey(() => navigate('nutrition')) },
  el('div.card-head', null, el('h3', null, 'Macros'),
    el('span.tag', null, energy.total > 0
      ? `C ${Math.round(energy.pct.carbs)}% · P ${Math.round(energy.pct.protein)}% · F ${Math.round(energy.pct.fat)}%`
      : 'nothing logged yet')),
  el('div.macro-split', null,
    el('div.macro-donut', { html: donut({
      slices: [
        { label: 'Carbs', value: energy.kcal.carbs, color: MACRO_COLORS.carbs },
        { label: 'Protein', value: energy.kcal.protein, color: MACRO_COLORS.protein },
        { label: 'Fat', value: energy.kcal.fat, color: MACRO_COLORS.fat },
      ],
      size: 104, thickness: 16, title: 'Macro split',
    }) }),
    el('div.macro-bars', { id: 'day-macros', html: barRows({ bars, width: 300, title: 'Macros against goal' }) })));
}

// ---------------------------------------------------------------------------
function mealSection(slot, entries, date, mealGoalKcal = null) {
  const kcal = entries.reduce((s, e) => s + (e.kcal ?? 0), 0);
  // With meal goals set, every meal shows its share even while empty.
  const headKcal = mealGoalKcal
    ? `${fmt.kcal(kcal)} / ${fmt.energy(mealGoalKcal)}`
    : (kcal ? fmt.energy(kcal) : '');
  return el('div.card.meal-section', { dataset: { slot } },
    el('div.meal-section-head', null,
      el('h3', null, SLOT_LABEL[slot]),
      el('span.kcal', { class: mealGoalKcal && kcal > mealGoalKcal ? 'kcal over' : 'kcal' }, headKcal),
      el('button.icon-btn.small', {
        'aria-label': `More options for ${mealWord(slot)}`, title: 'Meal options',
        onclick: () => openMealMenu(slot, entries, date),
      }, '⋯')),
    entries.map((e) => entryRow(e, date)),
    el('button.meal-log', {
      dataset: { slot },
      onclick: () => openLogFood({ date, slot, onPhoto: () => startPhoto({ date, slot }) }),
    }, `＋ Log ${mealWord(slot)}`));
}

function entryRow(entry, date) {
  return el('div.diary-entry', { dataset: { id: String(entry.id) } },
    el('button.de-name', {
      onclick: () => openFoodDetail({
        foodId: entry.foodId, entry, entryId: entry.id, date: entry.date, slot: entry.slot,
        servingLabel: entry.servingLabel, servingGrams: entry.servingGrams, servings: entry.servings,
      }),
    },
    el('b', null, entry.foodName),
    el('span', null, [
      `${fmt.servings(entry.servings)} × ${entry.servingLabel}`,
      entry.brand,
      `P ${Math.round(entry.nutrients?.protein ?? 0)} · C ${Math.round(entry.nutrients?.carbs ?? 0)} · F ${Math.round(entry.nutrients?.fat ?? 0)} g`,
      entry.ts ? fmt.time(entry.ts) : null,
    ].filter(Boolean).join(' · '))),
    el('span.de-kcal', null, `${fmt.energy(entry.kcal)}`),
    el('button.de-del', {
      title: 'Remove', 'aria-label': `Remove ${entry.foodName}`,
      onclick: async () => {
        const snapshot = await getMeal(entry.id);
        if (!snapshot) return;
        await deleteMeal(entry.id);
        emit('diary', { date });
        toast('Entry removed', {
          ms: 5000,
          action: 'Undo',
          onAction: async () => {
            await saveMeal(snapshot);
            emit('diary', { date: snapshot.date });
          },
        });
      },
    }, iconEl('close', { size: 14 })));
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
  return el('div.card.meal-section', { id: 'exercise-section' },
    el('div.meal-section-head', null,
      el('h3', null, 'Exercise'),
      el('span.kcal', null, burned ? `${fmt.energy(burned)} · ${exerciseMinutes(exercise)} min` : '')),
    exercise.map((e) => el('div.diary-entry', null,
      el('button.de-name', { onclick: () => openExerciseSheet({ date, existing: e }) },
        el('b', null, e.name),
        el('span', null, [`${e.minutes} min`, e.sets ? `${e.sets}×${e.reps}` : null, e.kcalSource === 'manual' ? 'manual' : `${e.met} MET`].filter(Boolean).join(' · '))),
      el('span.de-kcal', null, `${fmt.energy(e.kcal)}`),
      el('button.de-del', {
        title: 'Remove', onclick: async () => {
          await deleteExercise(e.id);
          emit('diary', { date });
        },
      }, iconEl('close', { size: 14 })))),
    el('div.row2.exercise-actions', null,
      el('button.meal-log', { onclick: () => openExerciseSheet({ date }) }, '＋ Log exercise'),
      el('button.meal-log', { id: 'btn-routines', onclick: () => openRoutinesSheet({ date, exercise }) }, 'Routines')));
}

function habitsCard(day, profile) {
  const glasses = day.water || 0;
  return el('div.card.habits', null,
    el('div.card-head', null, el('h3', null, 'Healthy habits')),
    el('div.habit-row', null,
      el('span.habit-label', null, iconEl('water'), ' Water'),
      el('span.habit-value', { id: 'water-count', role: 'status', 'aria-live': 'polite' }, `${glasses} / ${profile.waterGoal}`),
      el('span.muted', null, 'glasses'),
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
      el('span.habit-label', null, iconEl('steps'), ' Steps'),
      el('input.habit-input', {
        id: 'steps-input', type: 'number', min: '0', step: '100', value: String(day.steps || 0),
        'aria-label': 'Steps today',
        onchange: async (e) => { await patchDay(day.date, { steps: Math.max(0, Number(e.target.value) || 0) }); emit('day', { date: day.date }); },
      }),
      el('span.muted', null, `/ ${profile.stepGoal.toLocaleString()}`)),
    el('div.habit-row', null,
      el('span.habit-label', null, iconEl('scale'), ' Weight'),
      el('input.habit-input', {
        id: 'weight-kg', type: 'number', min: '20', max: '900', step: '0.1',
        value: day.weightKg != null ? String(Math.round(toWeightUnit(day.weightKg) * 10) / 10) : '', placeholder: '—', 'aria-label': `Weight today (${WU()})`,
        onchange: async (e) => {
          const weightKg = e.target.value ? Math.round(fromWeightUnit(Number(e.target.value)) * 100) / 100 : null;
          await patchDay(day.date, { weightKg });
          if (weightKg) await setMeasurement({ date: day.date, weightKg });
          // Today's weigh-in is also the number every goal is computed from.
          if (weightKg && day.date === dateKey()) setProfile({ weightKg });
          emit('day', { date: day.date });
          emit('profile');
        },
      }),
      el('span.muted', null, WU())));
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

function notesCard(day) {
  return el('details.card.notes', { open: !!day.note },
    el('summary', null, 'Notes'),
    el('textarea', {
      id: 'day-note', rows: '3', placeholder: 'How did today go?', value: day.note ?? '',
      onchange: async (e) => { await patchDay(day.date, { note: e.target.value }); toast('Note saved'); },
    }));
}

/**
 * "Finish today" — the ritual that closes a day, with the five-week
 * projection that makes today's number mean something.
 */
function completeCard({ date, day, goal, totals, credited, profile, entries }) {
  const projection = weightProjection({
    tdee: goal.tdee, foodKcal: totals.kcal, exerciseKcal: credited,
    weightKg: profile.weightKg, weeks: 5,
  });
  const canComplete = entries.length > 0;
  return el('div.card.complete-card', null,
    day.completed
      ? el('div.stack', null,
        el('p.done', null, iconEl('check'), ` Diary completed for ${date === dateKey() ? 'today' : fmt.date(date)}`),
        el('p.projection', { id: 'projection' }, projectionText(projection)),
        el('button.wide', { onclick: async () => { await patchDay(date, { completed: false }); emit('day', { date }); } }, 'Reopen day'))
      : el('div.stack', null,
        el('button.primary.wide', {
          id: 'btn-complete', disabled: !canComplete,
          onclick: async () => {
            await patchDay(date, { completed: true });
            emit('day', { date });
            toast('Nice work — day complete');
          },
        }, canComplete ? 'Finish today' : 'Log a food to complete the day'),
        canComplete && el('p.muted.tiny', null, 'See what today would mean in five weeks.')));
}

const projectionText = (p) => (p.direction === 'maintain'
  ? 'If every day were like today, your weight would stay about the same.'
  : `If every day were like today, you would ${p.direction} ${Math.abs(p.changeKg)} kg in ${p.weeks} weeks — about ${p.weightKg} kg.`);

// ---------------------------------------------------------------------------
/** The add button: every way into the diary, in one place. */
export function openAddMenu() {
  const date = current;
  // The meal defaults to whatever fits the clock, the same guess the meal
  // sections make — nobody logging lunch at 13:00 should have to say so.
  const slot = suggestSlot();
  const handoff = (open) => {
    closeSheet({ historyMode: 'replace' });
    open();
  };
  openSheet({
    title: 'Add to diary',
    body: el('div.add-menu', null,
      el('button', { id: 'add-search', onclick: () => handoff(() => openLogFood({ date, slot, onPhoto: () => startPhoto({ date, slot }) })) }, iconEl('search'), ' Search foods'),
      el('button', { id: 'add-photo', onclick: () => handoff(() => takePhoto({ date, slot })) }, iconEl('camera'), ' Take a photo'),
      el('button', { id: 'add-gallery', onclick: () => handoff(() => choosePhoto({ date, slot })) }, iconEl('image'), ' Choose a photo'),
      el('button', { id: 'add-barcode', onclick: () => handoff(() => startBarcode({ date, slot })) }, iconEl('barcode'), ' Scan a barcode'),
      el('button', { id: 'add-quick', onclick: () => handoff(() => openQuickAdd({ date, slot })) }, iconEl('quick'), ' Quick add calories'),
      el('button', { id: 'add-exercise', onclick: () => handoff(() => openExerciseSheet({ date })) }, iconEl('exercise'), ' Log exercise'),
      el('button', { id: 'add-weight', onclick: () => handoff(() => openWeightSheet()) }, iconEl('scale'), ' Log weight')),
  });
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
