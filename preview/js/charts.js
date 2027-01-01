// ============================================================
// charts.js — the two Chart.js instances that earn a canvas.
// Everything else (agent bars, rating mix, channel volume) is
// plain CSS in components.js — faster and easier to style.
// Each builder destroys the previous instance for its slot.
// ============================================================

import { C } from './config.js?v=5';

const charts = {};

/**
 * The canvas is sized from its container. If the stylesheet has not been
 * applied yet the container measures 0 and Chart.js sizes the canvas to
 * 0×0 — and its own resize detection may never fire — so poll briefly
 * until the container has a real height, then size the chart once.
 */
function settle(chart, canvas, tries = 0) {
  const box = canvas.parentElement;
  if (!chart || !box) return;
  if (box.clientHeight > 0 && box.clientWidth > 0) {
    chart.resize();
    if (canvas.height > 0) return;
  }
  if (tries < 40) setTimeout(() => settle(chart, canvas, tries + 1), 25);
}

function mount(key, canvas, cfg) {
  if (charts[key]) charts[key].destroy();
  charts[key] = new Chart(canvas, cfg);
  settle(charts[key], canvas);
  return charts[key];
}

/** Tear down a slot so a hidden chart never lingers behind a new month. */
export function destroyChart(key) {
  if (charts[key]) {
    charts[key].destroy();
    delete charts[key];
  }
}

const resizeAll = () => Object.values(charts).forEach(c => c && c.resize());
window.addEventListener('resize', resizeAll);
window.addEventListener('load', resizeAll);

// ---- month in progress ----
// The latest month is still filling in. Charts mark it "MTD" and draw it
// lighter (outlined bar, dashed last line segment) so a short month does
// not read as a drop.
let MTD = null;
export function setMtd(key) { MTD = key; }
const mtdLabel = (label, key) => (key && key === MTD ? label + ' MTD' : label);
const mtdSegment = keys => {
  const i = keys ? keys.indexOf(MTD) : -1;
  return i < 1 ? undefined : { borderDash: ctx => (ctx.p1DataIndex === i ? [4, 4] : undefined) };
};

// ---- shared style fragments ----
// Axis and legend text one step larger and lighter than the base palette (Jan 2027).
const AXIS_TEXT = 'rgba(238,237,235,.74)';
const LEGEND_TEXT = 'rgba(238,237,235,.84)';
const ticks = () => ({ font: { size: 12, family: C.font }, color: AXIS_TEXT });
const grid = () => ({ color: C.grid, drawTicks: false });
const tooltip = () => ({
  backgroundColor: C.surface,
  borderColor: C.border,
  borderWidth: 1,
  titleColor: C.text,
  bodyColor: C.text2,
  padding: 10,
  displayColors: false,
  titleFont: { family: C.font, size: 12, weight: '500' },
  bodyFont: { family: C.font, size: 12 }
});
const legend = () => ({
  labels: {
    font: { size: 12, family: C.font },
    color: LEGEND_TEXT,
    boxWidth: 10,
    boxHeight: 10,
    usePointStyle: false
  }
});

/** CSAT % line over volume bars, current month highlighted. */
export function buildTrendChart(canvas, months, data, currentIdx) {
  const keys = months.map(m => m.key);
  const labels = months.map(m => mtdLabel(m.label.replace(' 20', " '"), m.key));
  const full = months.map(m => mtdLabel(m.label, m.key));
  const csat = months.map(m => data[m.key]?.csat ?? null);
  const vol = months.map(m => data[m.key]?.total ?? null);

  mount('trend', canvas, {
    data: {
      labels,
      datasets: [
        {
          type: 'bar', label: 'Rated volume', data: vol,
          backgroundColor: months.map((m, i) =>
            m.key === MTD ? 'transparent' : i === currentIdx ? C.axis : C.grid),
          borderColor: C.axis, borderDash: [3, 3],
          borderWidth: months.map(m => (m.key === MTD ? 1 : 0)), borderRadius: 2, barPercentage: .55, yAxisID: 'y2', order: 2
        },
        {
          type: 'line', label: 'CSAT %', data: csat,
          borderColor: C.accent, borderWidth: 2.25, tension: .3, fill: false,
          pointRadius: months.map((_, i) => (i === currentIdx ? 5 : 2.5)),
          pointBackgroundColor: C.bg,
          pointBorderColor: C.accent,
          pointBorderWidth: 1.5,
          segment: mtdSegment(keys),
          yAxisID: 'y1', order: 1
        }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legend(),
        tooltip: {
          ...tooltip(),
          callbacks: {
            title: items => full[items[0].dataIndex],
            label: ctx => ctx.dataset.label === 'CSAT %'
              ? ` CSAT ${ctx.parsed.y?.toFixed(1)}%`
              : ` ${ctx.parsed.y} rated conversations`
          }
        }
      },
      scales: {
        y1: { position: 'left', min: 85, max: 100, ticks: { callback: v => v + '%', ...ticks() }, grid: grid(), border: { display: false } },
        y2: { position: 'right', min: 0, ticks: ticks(), grid: { display: false }, border: { display: false } },
        x: { ticks: ticks(), grid: { display: false }, border: { color: C.axis } }
      }
    }
  });
}

/**
 * Daily backlog: total, open and snoozed across the selected month.
 *
 * The x axis is every calendar day of the month, not just the days that
 * have data, so days the snapshot was never calculated show as a break
 * in the line (spanGaps stays off) instead of quietly closing up.
 */
export function buildBacklogChart(canvas, view) {
  const [y, mo] = view.monthKey.split('-').map(Number);
  const byDate = Object.fromEntries(view.daily.map(d => [d.date, d]));
  const labels = [], full = [], total = [], open = [], snoozed = [];

  for (let i = 1; i <= view.calendarDays; i++) {
    const key = `${y}-${String(mo).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
    const d = byDate[key];
    labels.push(String(i));
    full.push(view.monthLabel.split(' ')[0] + ' ' + i);
    total.push(d ? d.total : null);
    open.push(d ? d.open : null);
    snoozed.push(d ? d.snoozed : null);
  }

  // With only a handful of snapshots the line has nothing to draw, so the
  // points have to carry the reading themselves. The same is true of any
  // single day stranded between two gaps — Aug 24 is the month's peak and
  // has no neighbours to draw a segment to, so it gets a point on every
  // series rather than vanishing from the secondary ones.
  const sparse = view.snapshots <= 3;
  const isolated = i =>
    total[i] != null && (i === 0 || total[i - 1] == null) && (i === total.length - 1 || total[i + 1] == null);
  const radii = (base) => total.map((v, i) => (v == null ? 0 : isolated(i) ? Math.max(base, 2.75) : base));

  const line = (label, data, color, width, base, dash) => ({
    label, data,
    borderColor: color, borderWidth: width, borderDash: dash || [],
    tension: .3, fill: false, spanGaps: false,
    pointRadius: radii(base), pointHoverRadius: base + 2, pointHitRadius: 12,
    pointBackgroundColor: C.bg, pointBorderColor: color, pointBorderWidth: 1.5
  });

  mount('backlog', canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        // Total keeps the hierarchy through weight and saturation, so the two
        // components can sit at a readable lightness without competing:
        // open in the light accent step, snoozed neutral and dashed — a
        // paused state reading as a broken line.
        line('Total', total, C.accent, 2.5, sparse ? 4 : 2.5),
        line('Open', open, C.accent400, 1.5, sparse ? 3 : 0),
        line('Snoozed', snoozed, C.n300, 1.25, sparse ? 3 : 0, [4, 3])
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: legend(),
        tooltip: {
          ...tooltip(),
          displayColors: true,
          callbacks: {
            title: items => full[items[0].dataIndex],
            label: ctx => ` ${ctx.dataset.label} ${ctx.parsed.y}`
          }
        }
      },
      scales: {
        y: {
          min: 0,
          ticks: { precision: 0, maxTicksLimit: 6, ...ticks() },
          grid: grid(), border: { display: false }
        },
        x: {
          ticks: { autoSkip: true, maxTicksLimit: 11, maxRotation: 0, ...ticks() },
          grid: { display: false }, border: { color: C.axis }
        }
      }
    }
  });
}

/** First response time (minutes) across the 13 months. */
export function buildOpsTrendChart(canvas, opsData) {
  mount('opsTrend', canvas, {
    type: 'line',
    data: {
      labels: opsData.labels.map((l, i) => mtdLabel(l.replace(' 20', " '"), opsData.months[i])),
      datasets: [{
        label: 'First response (min)',
        data: opsData.metrics.frt,
        borderColor: C.accent, borderWidth: 1.75, tension: .3, fill: false,
        segment: mtdSegment(opsData.months),
        pointRadius: 3.5, pointBackgroundColor: C.bg, pointBorderColor: C.accent, pointBorderWidth: 1.5
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { ...tooltip(), callbacks: { label: ctx => ' ' + ctx.parsed.y + ' min' } }
      },
      scales: {
        y: { min: 0, ticks: { callback: v => v + 'm', ...ticks() }, grid: grid(), border: { display: false } },
        x: { ticks: ticks(), grid: { display: false }, border: { color: C.axis } }
      }
    }
  });
}

/**
 * Generic monthly trend: one or more lines plus an optional dashed
 * target. `series` = [{ label, data, color, dash }]. Used by the Trends
 * tab; each chart gets its own slot key.
 */
export function buildTrendLine(key, canvas, labels, series, { target = null, targetLabel = 'Target', fmt = v => v, min = 0, max, keys = null } = {}) {
  const datasets = series.map(s => ({
    label: s.label, data: s.data,
    borderColor: s.color || C.accent, borderWidth: s.width || 2, borderDash: s.dash || [],
    segment: s.dash ? undefined : mtdSegment(keys),
    tension: .3, fill: false, spanGaps: true,
    pointRadius: s.pointFill ? 3 : 2.5, pointBackgroundColor: s.pointFill || C.bg, pointBorderColor: s.color || C.accent, pointBorderWidth: 1.5,
    n: s.n || null
  }));
  if (target != null) {
    datasets.push({
      label: targetLabel, data: labels.map(() => target),
      borderColor: C.target, borderWidth: 1.25, borderDash: [5, 4], pointRadius: 0, fill: false
    });
  }
  mount(key, canvas, {
    type: 'line',
    data: { labels: labels.map((l, i) => mtdLabel(l.replace(' 20', " '"), keys && keys[i])), datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { ...legend(), display: datasets.length > 1 },
        tooltip: { ...tooltip(), displayColors: true, callbacks: { label: ctx => ` ${ctx.dataset.label} ${ctx.parsed.y == null ? '—' : fmt(ctx.parsed.y)}${ctx.dataset.n && ctx.dataset.n[ctx.dataIndex] != null ? ` · ${ctx.dataset.n[ctx.dataIndex]} ratings` : ''}` } }
      },
      scales: {
        y: { min, ...(max != null ? { max } : {}), ticks: { callback: v => fmt(v), maxTicksLimit: 6, ...ticks() }, grid: grid(), border: { display: false } },
        x: { ticks: { autoSkip: true, maxTicksLimit: 9, maxRotation: 0, ...ticks() }, grid: { display: false }, border: { color: C.axis } }
      }
    }
  });
}

/** New cases by contact reason, stacked by month. */
export function buildReasonsChart(canvas, labels, stacks, keys = null) {
  const ramp = [C.accent, C.accent300, C.blue, C.midBlue, C.pink, C.green, C.n400, C.n700];
  mount('reasons', canvas, {
    type: 'bar',
    data: {
      labels: labels.map((l, i) => mtdLabel(l.replace(' 20', " '"), keys && keys[i])),
      datasets: stacks.map((s, i) => ({
        label: s.label, data: s.data, backgroundColor: s.label === 'Other' ? C.n600 : ramp[i % ramp.length],
        borderWidth: 0, barPercentage: .7, stack: 'r'
      }))
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: legend(), tooltip: { ...tooltip(), displayColors: true } },
      scales: {
        y: { stacked: true, min: 0, ticks: { precision: 0, ...ticks() }, grid: grid(), border: { display: false } },
        x: { stacked: true, ticks: { autoSkip: true, maxRotation: 0, ...ticks() }, grid: { display: false }, border: { color: C.axis } }
      }
    }
  });
}

/**
 * Stacked monthly bars with the total written above each bar and each
 * segment's value inside it when there is room. `stacks` =
 * [{ label, data, color }]; `totals` = one number per bar. The month in
 * progress is marked MTD.
 */
export function buildStackBars(key, canvas, labels, stacks, { keys = null, totals = null, compact = false } = {}) {
  const valueLabels = {
    id: 'valueLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      ctx.save();
      ctx.textAlign = 'center';
      // segment values, inside the bar when it is tall enough
      if (!compact) {
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (meta.hidden) return;
          meta.data.forEach((bar, j) => {
            const v = ds.data[j];
            if (v == null || v === 0) return;
            const h = Math.abs(bar.base - bar.y);
            if (h < 16 || (totals && v === totals[j])) return;
            ctx.font = `500 11px ${C.font}`;
            ctx.fillStyle = ds.backgroundColor === C.accent300 ? C.bg : C.text;
            ctx.textBaseline = 'middle';
            ctx.fillText(String(v), bar.x, (bar.y + bar.base) / 2);
          });
        });
      }
      // totals above the bars
      if (totals) {
        ctx.font = `600 ${compact ? 11 : 13}px ${C.font}`;
        ctx.fillStyle = C.text;
        ctx.textBaseline = 'bottom';
        totals.forEach((t, j) => {
          if (t == null) return;
          let top = Infinity, x = null;
          chart.data.datasets.forEach((ds, di) => {
            const bar = chart.getDatasetMeta(di).data[j];
            if (bar && ds.data[j] != null) { top = Math.min(top, bar.y); x = bar.x; }
          });
          if (x != null) ctx.fillText(String(t), x, top - 4);
        });
      }
      ctx.restore();
    }
  };
  const max = totals ? Math.max(...totals.filter(v => v != null)) : undefined;
  mount(key, canvas, {
    type: 'bar',
    data: {
      labels: labels.map((l, i) => mtdLabel(l.replace(' 20', " '"), keys && keys[i])),
      datasets: stacks.map(s => ({
        label: s.label, data: s.data, backgroundColor: s.color,
        borderWidth: 0, borderRadius: 2, barPercentage: compact ? .6 : .55, stack: 's'
      }))
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      layout: { padding: { top: 18 } },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { ...legend(), display: stacks.length > 1 },
        tooltip: {
          ...tooltip(), displayColors: true,
          filter: item => item.parsed.y != null,
          callbacks: totals ? { footer: items => (items.length ? `Total ${totals[items[0].dataIndex]}` : '') } : {}
        }
      },
      scales: {
        y: { stacked: true, min: 0, suggestedMax: max ? Math.ceil(max * 1.12) : undefined, ticks: { precision: 0, maxTicksLimit: 5, ...ticks() }, grid: grid(), border: { display: false } },
        x: { stacked: true, ticks: { autoSkip: true, maxTicksLimit: compact ? 9 : 14, maxRotation: 0, ...ticks() }, grid: { display: false }, border: { color: C.axis } }
      }
    },
    plugins: [valueLabels]
  });
}
