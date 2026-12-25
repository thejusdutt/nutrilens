/**
 * Insights, the food half: one page, read top to bottom, for a day or a week.
 * How much, from which meals, the macros, the foods behind them, and every
 * nutrient folded at the end.
 *
 * The week answers what a single day cannot: whether the average is where you
 * want it. Averages are over days that have entries; dividing a week's sodium by
 * seven when you logged three days would flatter you.
 */
import { dayTotals, gaps, normalizeEntry, dateRange, SLOTS } from '@nutrilens/diary';
import { stackedColumns } from '@nutrilens/charts';
import { $, el, fill, fmt, EU, SLOT_COLORS, meter, on } from './ui.js';
import { listMealsByDate, listMealsBetween, dateKey } from './db.js';
import { getProfile, dailyGoal, nutrientGoal, SLOT_LABEL, shownCarbs, carbsLabel } from './goals.js';
import { nutrientMeta } from './foods.js';
import { nutrientGoalTable } from './nutrients-ui.js';
import { diaryDate } from './today.js';

const state = { span: 'day', rank: 'kcal', nutrients: false };

export async function renderNutrition() {
  const date = diaryDate();
  const profile = getProfile();
  const goal = dailyGoal(profile, date);
  const isDay = state.span === 'day';
  const week = dateRange(date, 7);
  const entries = (await (isDay ? listMealsByDate(date) : listMealsBetween(week[0], date))).map(normalizeEntry);
  const byDate = groupByDate(entries);
  // A day counts once something is logged on it.
  const days = Math.max(1, byDate.size);
  const totals = dayTotals(entries);
  const kcal = totals.kcal / days;
  const when = date === dateKey() ? 'today' : fmt.date(date);

  fill($('nutrition-root'),
    el('div.span-row', null,
      el('div.seg', { role: 'group', 'aria-label': 'Time span' }, ['day', 'week'].map((s) => el('button', {
        class: s === state.span ? 'active' : null, dataset: { span: s },
        onclick: () => { state.span = s; renderNutrition(); },
      }, s === 'day' ? 'Day' : 'Week')))),
    el('div', null,
      el('div.big-figure', { id: 'span-kcal' }, fmt.kcal(kcal)),
      el('p.figure-note', null, isDay
        ? `${EU()} eaten ${when}, of ${fmt.kcal(goal.kcal)}`
        : `${EU()} a day, over ${byDate.size} ${byDate.size === 1 ? 'day' : 'days'} logged. Goal ${fmt.kcal(goal.kcal)}`),
      isDay ? mealSplit(totals) : weekColumns(week, byDate, goal)),
    macros({ totals, days, goal, isDay }),
    foods({ entries }),
    nutrients({ entries, totals: totals.nutrients, profile, isDay }),
    el('button.link', {
      id: 'btn-print-report',
      onclick: () => printReport({ date, profile, entries, days: isDay ? [date] : week }),
    }, 'Print a report'));
}

/** Where the day's energy came from: one bar, cut by meal. */
function mealSplit(totals) {
  const meals = SLOTS.map((slot, i) => ({ label: SLOT_LABEL[slot], kcal: totals.bySlot[slot].kcal, color: SLOT_COLORS[i] })).filter((m) => m.kcal > 0);
  if (!meals.length) return null;
  return el('div', { id: 'meal-split' },
    el('div.split', { 'aria-hidden': 'true' }, meals.map((m) => el('span', { style: `flex:${m.kcal};background:${m.color}` }))),
    el('div.legend', null, meals.map((m) => el('div.legend-row', null,
      el('span.swatch', { style: `background:${m.color}` }), el('span', null, m.label), el('span.muted', null, fmt.kcal(m.kcal))))));
}

function weekColumns(week, byDate, goal) {
  const columns = week.map((d) => {
    const { bySlot } = dayTotals(byDate.get(d) ?? []);
    return {
      label: fmt.dayShort(d),
      segments: SLOTS.map((slot, i) => ({ label: `${SLOT_LABEL[slot]} ${fmt.date(d)}`, value: bySlot[slot].kcal, color: SLOT_COLORS[i] })),
    };
  });
  return el('div', null,
    el('div.chart-wrap', { id: 'cal-week', style: 'margin-top:22px', html: stackedColumns({ columns, width: 340, height: 180, goal: goal.kcal, title: 'Calories per day this week' }) }),
    el('div.legend.inline', null, SLOTS.map((slot, i) => el('div.legend-row', null,
      el('span.swatch', { style: `background:${SLOT_COLORS[i]}` }), el('span', null, SLOT_LABEL[slot])))));
}

function macros({ totals, days, goal, isDay }) {
  const amount = (k) => (k === 'carbs' ? shownCarbs(totals.nutrients) : totals.nutrients[k] ?? 0) / days;
  return el('div', null,
    el('div.card-head', null, el('h3', null, 'Macros'), !isDay && el('span.tag', null, 'average a day')),
    el('div.meters', { id: 'macro-meters' }, ['carbs', 'protein', 'fat', 'fiber'].filter((k) => goal.macros[k]).map((k) => meter({
      label: k === 'carbs' ? carbsLabel() : k[0].toUpperCase() + k.slice(1),
      value: amount(k), goal: goal.macros[k], text: `${Math.round(amount(k))} of ${goal.macros[k]} g`,
    }))));
}

function nutrients({ entries, totals, profile, isDay }) {
  const meta = nutrientMeta();
  const { partial, foods: missing } = gaps(entries, Object.keys(meta));
  const named = missing.slice(0, 3).join(', ') + (missing.length > 3 ? ` and ${missing.length - 3} more` : '');
  return el('details.card', { open: state.nutrients, ontoggle: (e) => { state.nutrients = e.target.open; } },
    el('summary', null, el('h3', null, 'Every nutrient')),
    el('div.stack', null,
      nutrientGoalTable(totals, meta, (key, m) => nutrientGoal(key, m, profile), { days: isDay ? 1 : 7, partial }),
      partial.size ? el('p.muted.tiny', { id: 'nutrient-gaps' }, `≥ means at least: ${named} ${missing.length === 1 ? 'has' : 'have'} no figure for that nutrient, so the true total is higher.`) : null,
      el('p.muted.tiny', null, `${isDay ? '' : 'Totals for the week, against 7 days of goals. '}Goals are the ones you set; the rest are the FDA Daily Value.`)));
}

// ---------------------------------------------------------------------------
/**
 * Food analysis: which foods brought the most of one nutrient. Grouped by food
 * name across the span, because the same food logged on three days is one
 * habit, not three.
 */
const RANK_KEYS = [['kcal', 'Calories'], ['protein', 'Protein'], ['carbs', 'Carbs'], ['fat', 'Fat'],
  ['satFat', 'Saturated fat'], ['sugars', 'Sugars'], ['fiber', 'Fibre'], ['sodium', 'Sodium']];
function foods({ entries }) {
  const meta = nutrientMeta();
  const key = state.rank;
  const amount = (e) => (key === 'kcal' ? e.kcal ?? 0 : e.nutrients?.[key] ?? 0);
  const byFood = new Map();
  for (const e of entries) {
    const cur = byFood.get(e.foodName) ?? { name: e.foodName, value: 0, times: 0 };
    cur.value += amount(e);
    cur.times += 1;
    byFood.set(e.foodName, cur);
  }
  const top = [...byFood.values()].filter((f) => f.value > 0).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)).slice(0, 5);
  const unit = key === 'kcal' ? EU() : meta[key]?.unit ?? 'g';
  const show = (v) => (key === 'kcal' ? fmt.kcal(v) : fmt.g(v));
  return el('div', null,
    el('div.card-head', null, el('h3', null, 'Most of it from'),
      el('select.inline-select', {
        id: 'rank-by', 'aria-label': 'Rank foods by',
        onchange: (e) => { state.rank = e.target.value; renderNutrition(); },
      }, RANK_KEYS.map(([k, label]) => el('option', { value: k, selected: k === key }, label)))),
    top.length
      ? el('ol.top-foods', { id: 'top-foods' }, top.map((f) => el('li', null,
        el('b', null, f.name), el('span.muted', null, `${show(f.value)} ${unit}`))))
      : el('p.muted', null, 'Nothing logged yet.'));
}

/**
 * A printable report of the span on screen: every meal, the day's totals and
 * the goal. Built into #print-root and printed with the rest of the page
 * hidden, so it works offline and needs no PDF library.
 */
function printReport({ date, profile, entries, days }) {
  let rootEl = document.getElementById('print-root');
  if (!rootEl) { rootEl = el('div', { id: 'print-root' }); document.body.append(rootEl); }
  const byDate = groupByDate(entries);
  const cols = ['kcal', 'protein', 'carbs', 'fat'];
  const head = ['Meal', 'Food', 'Amount', EU(), 'Protein (g)', 'Carbs (g)', 'Fat (g)'];
  const cell = (e, k) => (k === 'kcal' ? fmt.kcal(e.kcal) : fmt.g(e.nutrients?.[k] ?? 0));
  fill(rootEl,
    el('h1', null, `NutriLens report · ${days.length === 1 ? fmt.date(days[0]) : `${fmt.date(days[0])} – ${fmt.date(days.at(-1))}`}`),
    days.map((d) => {
      const list = byDate.get(d) ?? [];
      const t = dayTotals(list);
      const goal = dailyGoal(profile, d);
      return el('section', { dataset: { date: d } },
        el('h2', null, `${fmt.date(d)} — ${fmt.energy(t.kcal)} of ${fmt.energy(goal.kcal)}`),
        list.length
          ? el('table', null,
            el('thead', null, el('tr', null, head.map((h, i) => el('th', { class: i > 2 ? 'num' : null }, h)))),
            el('tbody', null,
              list.map((e) => el('tr', null,
                el('td', null, SLOT_LABEL[e.slot]), el('td', null, e.foodName),
                el('td', null, e.servingGrams ? `${fmt.servings(e.servings)} × ${e.servingLabel}` : e.servingLabel),
                cols.map((k) => el('td.num', null, cell(e, k))))),
              el('tr.total', null, el('td', null, 'Total'), el('td'), el('td'),
                cols.map((k) => el('td.num', null, k === 'kcal' ? fmt.kcal(t.kcal) : fmt.g(t.nutrients[k] ?? 0))))))
          : el('p', null, 'Nothing logged.'));
    }),
    el('p', null, `Printed ${fmt.date(date)} from NutriLens, offline.`));
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  window.print();
}

// ---------------------------------------------------------------------------
function groupByDate(entries) {
  const byDate = new Map();
  for (const e of entries) {
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(e);
  }
  return byDate;
}

on('diary', () => { if (!$('view-nutrition').hidden) renderNutrition(); });
on('profile', () => { if (!$('view-nutrition').hidden) renderNutrition(); });
