/**
 * Nutrient rendering shared by every screen that shows food numbers: the photo
 * analysis card, the food detail sheet, the meal card and the nutrition page.
 *
 * The exact display rules live here once — calories rounded to whole numbers,
 * macros to one decimal, micronutrients to whole numbers at 10 or more and two
 * decimals below — because those strings are the app's contract with the user
 * and are asserted digit-for-digit by eval/nutrition-e2e.mjs.
 */
import { el, fill, fmt, EU, toEnergyUnit } from './ui.js';
import { MACRO_COLORS } from './ui.js';

/** Macro bars, in the order people read them. */
export const MACRO_ORDER = ['protein', 'carbs', 'fat', 'fiber', 'sugars'];
const MACRO_SET = new Set(['kcal', ...MACRO_ORDER]);

/** Marks a total some foods had no figure for: the real amount is at least this. */
const atLeast = (partial) => (partial ? '≥ ' : '');

const pctText = (n, suffix) => (n.pctDV != null ? ` · ${Math.round(n.pctDV)}%${suffix}` : '');

/** One macro row: label, proportional bar, value with %DV. */
export function macroRow(n, color) {
  const pct = n.pctDV != null ? Math.min(100, n.pctDV) : Math.min(100, n.value);
  return el('div.macro-row', null,
    el('span', null, n.name),
    el('span.bar', null, el('span.fill', { style: `width:${pct}%;background:${color}` })),
    el('span.val', null, `${atLeast(n.partial)}${n.value.toFixed(1)} ${n.unit}${pctText(n, ' DV')}`));
}

/** One micronutrient row. */
export function microRow(n) {
  const val = n.value >= 10 ? n.value.toFixed(0) : n.value.toFixed(2);
  return el('div.micro-row', null,
    el('span', null, n.name),
    el('span.dv', null, `${atLeast(n.partial)}${val} ${n.unit}${pctText(n, ' DV')}`));
}

/**
 * Fill a nutrition card: calories hero, macro bars, micronutrient table.
 * @param {Object} nodes  { card, tag, kcal, range, macros, micros }
 * @param {Record<string, {value:number, unit:string, name:string, pctDV:number|null}>} nutrients
 * @param {{kcalRange?:string, confText?:string, confWarn?:boolean}} [opts]
 */
export function fillNutritionCard(nodes, nutrients, {
  kcalRange = '', confText, confWarn = false, hero = true,
} = {}) {
  nodes.card.hidden = false;
  if (nodes.tag) {
    nodes.tag.textContent = confText ?? '';
    nodes.tag.className = confWarn ? 'tag warn' : 'tag';
  }
  const kcal = nutrients.kcal;
  // The photo flow already shows the total at the top of the plate card;
  // repeating it here just makes the reader check whether they match.
  if (nodes.hero) nodes.hero.hidden = !hero;
  nodes.kcal.textContent = kcal ? String(Math.round(toEnergyUnit(kcal.value))) : '–';
  // The unit beside the figure is static markup; keep it in step with the setting.
  const unit = nodes.kcal.parentElement?.querySelector('.kcal-unit');
  if (unit) unit.textContent = EU();
  if (nodes.range) nodes.range.textContent = kcalRange;

  fill(nodes.macros, MACRO_ORDER.filter((k) => nutrients[k]).map((k) => macroRow(nutrients[k], MACRO_COLORS[k])));
  fill(nodes.micros, Object.entries(nutrients).filter(([k]) => !MACRO_SET.has(k)).map(([, n]) => microRow(n)));
}

/** Every vitamin and mineral of a food, folded away under its macros. */
export function microDetails(nutrients, { open = false } = {}) {
  const rows = Object.entries(nutrients).filter(([k]) => !MACRO_SET.has(k)).map(([, n]) => microRow(n));
  return el('details.micro-details', { open },
    el('summary', null, 'Vitamins and minerals'),
    rows.length > 3 ? rows : [...rows, el('p.muted.tiny', null, 'No source lists the vitamins and minerals of this food.')]);
}

/** Compact "289 kcal · P 12 · C 33 · F 12 g" line for list rows. */
export function macroSummary(nutrients) {
  const g = (k) => Math.round(nutrients?.[k]?.value ?? nutrients?.[k] ?? 0);
  return `P ${g('protein')} · C ${g('carbs')} · F ${g('fat')} g`;
}

/**
 * Day/week nutrient table with goals — the Nutrients tab.
 * @param {Record<string,number>} totals  absolute amounts
 * @param {Record<string,{name:string,unit:string,rdi:number|null}>} meta
 * @param {(key:string, meta:object)=>number|null} goalFor
 * @param {{days?:number, partial?:Set<string>}} [opts] days > 1 multiplies the
 *   daily goal; partial: nutrients some logged food had no figure for
 */
export function nutrientGoalTable(totals, meta, goalFor, { days = 1, partial = new Set() } = {}) {
  const rows = [];
  for (const [key, m] of Object.entries(meta)) {
    const total = totals[key] ?? 0;
    const goal = goalFor(key, m);
    const target = goal != null ? goal * days : null;
    const pct = target ? total / target * 100 : null;
    rows.push(el('tr', { class: pct != null && pct >= 100 ? 'hit' : null },
      el('th', { scope: 'row' }, m.name),
      el('td', null, `${atLeast(partial.has(key))}${fmt.amount(total)} ${m.unit}`),
      el('td', null, target ? `${fmt.amount(target)} ${m.unit}` : '—'),
      el('td.pct', null, pct != null ? `${Math.round(pct)}%` : '—'),
      el('td.meter', null, el('span.meter-track', null,
        el('span.meter-fill', {
          // `--good` never existed, so a meter that reached its target rendered with
          // no fill at all — the one state worth showing was the one that vanished.
          style: `width:${Math.min(100, pct ?? 0)}%;background:${pct >= 100 ? 'var(--m-fiber)' : 'var(--accent)'}`,
        })))));
  }
  // Wrapped so the table scrolls inside its own card rather than dragging the
  // whole page sideways. Four columns of nutrient names and figures do not fit
  // a 320px screen, and clipping the % column silently is the worst outcome.
  return el('div.table-scroll', null,
    el('table.nutrient-table', null,
      el('thead', null, el('tr', null,
        el('th', { scope: 'col' }, 'Nutrient'),
        el('th', { scope: 'col' }, 'Total'),
        el('th', { scope: 'col' }, 'Goal'),
        el('th', { scope: 'col' }, '%'),
        el('th', { scope: 'col' }, ''))),
      el('tbody', null, rows)));
}
