// Preview: live charts plus the two new builders (Trends tab, contact reasons).
export * from '../../js/charts.js';
import { C } from './config.js';

const charts = {};
function mount(key, canvas, cfg) {
  if (charts[key]) charts[key].destroy();
  charts[key] = new Chart(canvas, cfg);
  setTimeout(() => charts[key] && charts[key].resize(), 50);
  return charts[key];
}
window.addEventListener('resize', () => Object.values(charts).forEach(c => c && c.resize()));
const ticks = () => ({ font: { size: 11, family: 'Inter' }, color: C.text3 });
const grid = () => ({ color: 'rgba(233,233,237,.07)', drawTicks: false });
const tooltip = () => ({ backgroundColor: C.surface, borderColor: C.border, borderWidth: 1, titleColor: C.text, bodyColor: C.text2, padding: 10, displayColors: false, titleFont: { family: 'Inter', size: 12, weight: '500' }, bodyFont: { family: 'Inter', size: 12 } });
const legend = () => ({ labels: { font: { size: 11, family: 'Inter' }, color: C.text2, boxWidth: 10, boxHeight: 10, usePointStyle: false } });

/**
 * Generic monthly trend: one or more lines plus an optional dashed
 * target. `series` = [{ label, data, color, dash }]. Used by the Trends
 * tab; each chart gets its own slot key.
 */
export function buildTrendLine(key, canvas, labels, series, { target = null, targetLabel = 'Target', fmt = v => v, min = 0, max } = {}) {
  const datasets = series.map(s => ({
    label: s.label, data: s.data,
    borderColor: s.color || C.accent, borderWidth: s.width || 2, borderDash: s.dash || [],
    tension: .3, fill: false, spanGaps: true,
    pointRadius: 2.5, pointBackgroundColor: C.bg, pointBorderColor: s.color || C.accent, pointBorderWidth: 1.5
  }));
  if (target != null) {
    datasets.push({
      label: targetLabel, data: labels.map(() => target),
      borderColor: C.warn, borderWidth: 1.25, borderDash: [5, 4], pointRadius: 0, fill: false
    });
  }
  mount(key, canvas, {
    type: 'line',
    data: { labels: labels.map(l => l.replace(' 20', " '")), datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { ...legend(), display: datasets.length > 1 },
        tooltip: { ...tooltip(), displayColors: true, callbacks: { label: ctx => ` ${ctx.dataset.label} ${ctx.parsed.y == null ? '—' : fmt(ctx.parsed.y)}` } }
      },
      scales: {
        y: { min, ...(max != null ? { max } : {}), ticks: { callback: v => fmt(v), maxTicksLimit: 6, ...ticks() }, grid: grid(), border: { display: false } },
        x: { ticks: { autoSkip: true, maxTicksLimit: 9, maxRotation: 0, ...ticks() }, grid: { display: false }, border: { color: 'rgba(233,233,237,.16)' } }
      }
    }
  });
}

/** New cases by contact reason, stacked by month. */
export function buildReasonsChart(canvas, labels, stacks) {
  const ramp = [C.accent, C.accent400, C.accent700, C.n300, C.n600, C.accent300, C.warn, C.n800];
  mount('reasons', canvas, {
    type: 'bar',
    data: {
      labels: labels.map(l => l.replace(' 20', " '")),
      datasets: stacks.map((s, i) => ({
        label: s.label, data: s.data, backgroundColor: ramp[i % ramp.length],
        borderWidth: 0, barPercentage: .7, stack: 'r'
      }))
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: legend(), tooltip: { ...tooltip(), displayColors: true } },
      scales: {
        y: { stacked: true, min: 0, ticks: { precision: 0, ...ticks() }, grid: grid(), border: { display: false } },
        x: { stacked: true, ticks: { autoSkip: true, maxRotation: 0, ...ticks() }, grid: { display: false }, border: { color: 'rgba(233,233,237,.16)' } }
      }
    }
  });
}
