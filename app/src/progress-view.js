/**
 * The Progress screen: weight over time against the goal, calories per day, and
 * body measurements.
 *
 * Charts plot only what was actually recorded — a missing weigh-in leaves a gap
 * rather than a straight line between two weeks. Interpolating body weight is
 * how a tracker ends up lying to someone about a plateau.
 */
import { dateRange, shiftDate, normalizeEntry, dayTotals } from '@nutrilens/diary';
import { lineChart } from '@nutrilens/charts';
import {
  $, el, fill, fmt, openSheet, closeSheet, toast, emit, on, cssVar, meter,
  WU, HU, toWeightUnit, fromWeightUnit, toHeightUnit, fromHeightUnit,
} from './ui.js';
import { listMeasurements, setMeasurement, getMeasurement, listMealsBetween, dateKey, patchDay } from './db.js';
import { getProfile, setProfile, dailyGoal, weightProgress } from './goals.js';

const RANGES = [[30, '30 days'], [90, '90 days'], [365, 'Year']];
const state = { days: 30 };

export const MEASURES = [
  ['weightKg', 'Weight', 'kg'],
  ['waistCm', 'Waist', 'cm'],
  ['hipsCm', 'Hips', 'cm'],
  ['chestCm', 'Chest', 'cm'],
  ['armCm', 'Arm', 'cm'],
  ['bodyFatPct', 'Body fat', '%'],
];

export async function renderProgress() {
  const profile = getProfile();
  const goal = dailyGoal(profile);
  const measurements = await listMeasurements();
  const byDate = new Map(measurements.map((m) => [m.date, m]));
  const range = dateRange(dateKey(), state.days);
  const entries = (await listMealsBetween(range[0], dateKey())).map(normalizeEntry);

  const kcalByDate = new Map();
  for (const e of entries) kcalByDate.set(e.date, (kcalByDate.get(e.date) ?? 0) + (e.kcal ?? 0));

  const progress = weightProgress(profile);
  const w = (kg) => Math.round(toWeightUnit(kg) * 10) / 10;
  const weightPoints = range.map((d) => ({ label: shortLabel(d), value: byDate.get(d)?.weightKg != null ? w(byDate.get(d).weightKg) : null }));
  const kcalPoints = range.map((d) => ({ label: shortLabel(d), value: kcalByDate.has(d) ? kcalByDate.get(d) : null }));
  const latest = [...measurements].filter((m) => m.weightKg > 0).sort((a, b) => a.date.localeCompare(b.date)).at(-1);

  const shownWeight = latest?.weightKg ?? profile.weightKg;
  const logged = kcalPoints.filter((p) => p.value != null).length;
  fill($('progress-root'),
    el('div.span-row', null,
      el('div.seg.range-seg', { role: 'group', 'aria-label': 'Range' }, RANGES.map(([days, label]) => el('button', {
        class: days === state.days ? 'active' : null,
        onclick: () => { state.days = days; renderProgress(); },
      }, label)))),
    el('div', null,
      el('div.big-figure', null, w(shownWeight)),
      el('p.figure-note', null, latest ? `${WU()}, weighed ${fmt.date(latest.date)}` : `${WU()}, from your settings`),
      weightPoints.some((p) => p.value != null) && el('div.chart-wrap', { id: 'weight-chart', style: 'margin-top:18px', html: lineChart({
        points: weightPoints, width: 340, height: 170, color: cssVar('--ink'), area: false,
        goal: profile.goalWeightKg != null ? w(profile.goalWeightKg) : undefined, title: 'Weight trend',
      }) }),
      progress
        ? el('div.meters', { id: 'weight-summary', style: 'margin-top:14px' }, meter({
          label: `From ${fmt.weight(progress.startWeightKg)} to ${fmt.weight(progress.goalWeightKg)}`,
          value: progress.doneKg, goal: progress.totalKg,
          text: progress.remainingKg > 0 ? `${fmt.weight(progress.remainingKg)} to go` : 'goal reached',
        }))
        : el('p.muted', { style: 'margin-top:14px' }, 'Set a goal weight in settings to see how far along you are.'),
      el('button.primary.wide', { id: 'log-weight', style: 'margin-top:22px', onclick: () => openWeightSheet() }, 'Log weight')),

    el('div', null,
      el('div.card-head', null, el('h3', null, 'Eaten each day'), el('span.tag', null, `${logged} of ${state.days} days logged`)),
      el('div.chart-wrap', { id: 'kcal-chart', html: lineChart({
        points: kcalPoints, width: 340, height: 170, color: cssVar('--ink'),
        goal: goal.kcal, title: 'Calories per day', area: false,
      }) })),

    el('div', null,
      el('div.card-head', null, el('h3', null, 'Measurements'),
        el('button.link', { onclick: () => openMeasureSheet() }, 'Add')),
      measurementTable(measurements)));
}

const shortLabel = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function measurementTable(measurements) {
  const recent = [...measurements].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
  if (!recent.length) return el('p.muted', null, 'Nothing recorded yet.');
  const cols = MEASURES.filter(([key]) => recent.some((m) => m[key] != null));
  // One column per measurement the user actually records, so this table has no
  // fixed width — it scrolls in its own card rather than widening the page.
  return el('div.table-scroll', null,
    el('table.nutrient-table.measure-table', null,
      el('thead', null, el('tr', null, el('th', { scope: 'col' }, 'Date'),
        cols.map(([, label, unit]) => el('th', { scope: 'col' }, `${label} (${shownUnit(unit)})`)))),
      el('tbody', null, recent.map((m) => el('tr', null,
        el('th', { scope: 'row' }, fmt.date(m.date)),
        cols.map(([key, , unit]) => el('td', null, m[key] != null ? String(toShown(m[key], unit)) : '—')))))));
}

/** Log today's weight — the one measurement people take often. */
export function openWeightSheet() {
  const profile = getProfile();
  const input = el('input', {
    type: 'number', min: '20', max: '900', step: '0.1', id: 'weight-input',
    value: profile.weightKg != null ? String(Math.round(toWeightUnit(profile.weightKg) * 10) / 10) : '', inputmode: 'decimal',
  });
  const dateInput = el('input', { type: 'date', value: dateKey(), id: 'weight-date' });
  const save = async () => {
    const weightKg = Math.round(fromWeightUnit(Number(input.value)) * 100) / 100;
    if (!(weightKg > 0)) { toast('Enter a weight'); return; }
    const date = dateInput.value || dateKey();
    await setMeasurement({ ...(await currentMeasure(date)), date, weightKg });
    await patchDay(date, { weightKg });
    // The profile weight drives BMR, so today's weigh-in updates the goal.
    if (date === dateKey()) setProfile({ weightKg, startWeightKg: profile.startWeightKg ?? weightKg });
    emit('day', { date });
    emit('profile');
    toast('Weight logged');
    closeSheet({ all: true });
    if (!$('view-progress').hidden) renderProgress();
  };
  openSheet({
    title: 'Log weight',
    body: el('div.stack', null,
      el('label', { for: 'weight-input' }, `Weight (${WU()})`), input,
      el('label', { for: 'weight-date' }, 'Date'), dateInput,
      el('button.primary.wide', { onclick: save }, 'Save')),
  });
}

/** Body measurements — waist and hips move when the scale refuses to. */
export function openMeasureSheet() {
  const dateInput = el('input', { type: 'date', value: dateKey() });
  const inputs = Object.fromEntries(MEASURES.map(([key, , unit]) => [key, el('input', {
    type: 'number', min: '0', step: '0.1', inputmode: 'decimal', placeholder: shownUnit(unit),
  })]));
  const save = async () => {
    const date = dateInput.value || dateKey();
    const rec = { ...(await currentMeasure(date)), date };
    let any = false;
    for (const [key] of MEASURES) {
      const v = Number(inputs[key].value);
      if (v > 0) { rec[key] = fromShown(v, MEASURES.find(([k]) => k === key)[2]); any = true; }
    }
    if (!any) { toast('Enter at least one measurement'); return; }
    await setMeasurement(rec);
    if (rec.weightKg && date === dateKey()) setProfile({ weightKg: rec.weightKg });
    emit('profile');
    toast('Measurements saved');
    closeSheet({ all: true });
    if (!$('view-progress').hidden) renderProgress();
  };
  openSheet({
    title: 'Add measurements',
    body: el('div.stack', null,
      el('label', null, 'Date', dateInput),
      el('div.label-grid', null, MEASURES.map(([key, label, unit]) => el('label', null, `${label} (${shownUnit(unit)})`, inputs[key]))),
      el('button.primary.wide', { onclick: save }, 'Save')),
  });
}

const currentMeasure = async (date) => (await getMeasurement(date)) ?? {};

/** Stored measures are kg and cm; show and read them in the user's units. */
const shownUnit = (unit) => (unit === 'kg' ? WU() : unit === 'cm' ? HU() : unit);
const toShown = (v, unit) => Math.round((unit === 'kg' ? toWeightUnit(v) : unit === 'cm' ? toHeightUnit(v) : v) * 10) / 10;
const fromShown = (v, unit) => Math.round((unit === 'kg' ? fromWeightUnit(v) : unit === 'cm' ? fromHeightUnit(v) : v) * 100) / 100;

on('profile', () => { if (!$('view-progress').hidden) renderProgress(); });
on('day', () => { if (!$('view-progress').hidden) renderProgress(); });
