// ============================================================
// app.js — state + orchestration.
// Wires data (data.js) through components (components.js) and
// charts (charts.js) into the DOM. One delegated click handler
// and one delegated change handler cover every interaction.
// ============================================================

import { C, GOALS, RORDER, RCOLORS, NEGATIVE_R } from './config.js?v=5';
import * as SRC from '../../js/data.js';
const { MONTHS, DATA, OPS_DATA, BACKLOG } = SRC;
// OPS_EXTRA is written by n8n after the first run with the new metrics;
// until then every new panel falls back to an empty state.
const EXTRA = SRC.OPS_EXTRA || { months: {}, aging: [], csat90: {}, finCsat: {} };
// The month-end backlog and the age check come from two nightly runs at
// different times, so they can differ by a case. When both exist for the
// last day, every panel uses the age check (read straight from Intercom).
for (const k of Object.keys(BACKLOG)) {
  const daily = (BACKLOG[k] && BACKLOG[k].daily) || [];
  const end = daily.reduce((a, b) => (!a || b.date > a.date ? b : a), null);
  const ag = end && (EXTRA.aging || []).find(a => a.date === end.date);
  if (ag && ag.total != null) Object.assign(end, { open: ag.open, snoozed: ag.snoozed, total: ag.total });
}
// Reopen rate: reopened conversations as a share of the month's workload
// (new cases + reopened), so what is counted sits inside what it is divided by.
OPS_DATA.metrics.reopenRate = OPS_DATA.metrics.reopened.map((r, i) => {
  const n = OPS_DATA.metrics.newCases[i];
  return r == null || n == null || r + n === 0 ? null : Math.round(r / (r + n) * 1000) / 10;
});
import {
  isFin, tally, splitDetractors, csatColor, fmtMinutes, fmtHours,
  delta, deltaAs, fmtMinSec, fmtHoursShort, monthVerdict, whenChart, esc, fmtDay, backlogView
} from './utils.js?v=5';
import * as ui from './components.js?v=6';
import * as charts from './charts.js?v=9';

// ---------------- state ----------------
const state = {
  monthIdx: MONTHS.length - 1,
  tab: 'overview',
  remarksPage: 0,
  remarksPerPage: 4,
  remarksAgent: 'all',
  backlog: null,
  reasonsView: 'issue'
};

const el = id => document.getElementById(id);
const currentMonth = () => MONTHS[state.monthIdx];
const currentData = () => DATA[currentMonth().key];
const prevData = () => (state.monthIdx > 0 ? DATA[MONTHS[state.monthIdx - 1].key] : null);
const extraFor = key => (EXTRA.months && EXTRA.months[key]) || null;
const fmtDur = h => (h == null ? '—' : h >= 48 ? (h / 24).toFixed(1) + ' days' : fmtHours(h));
// P90 first response can run to hours, where 179:47 reads badly: say 3h 0m.
const fmtWait = m => (m == null ? '—' : m < 60 ? Math.round(m) + ' min' : fmtHours(m / 60));
const shortMonth = key => new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString('en-US', { month: 'short' });

/**
 * For the month in progress, counts are compared with the same days of
 * the previous month (Ops Raw writes those as prevMtd). Returns null for
 * closed months, which keep the full-month comparison.
 */
function sameWindow(key) {
  const x = extraFor(key);
  if (!x || !x.prevMtd || x.periodDays == null) return null;
  const [y, m] = key.split('-').map(Number);
  const full = new Date(y, m, 0).getDate();
  if (x.periodDays >= full - 0.05) return null;
  const pk = new Date(y, m - 2, 1);
  const prevKey = `${pk.getFullYear()}-${String(pk.getMonth() + 1).padStart(2, '0')}`;
  const days = Math.max(1, Math.round(x.periodDays));
  return { ...x.prevMtd, days, label: `vs ${shortMonth(prevKey)} 1–${days}` };
}

// The month still filling in (null once the latest month has closed).
const MTD_KEY = (() => {
  const k = OPS_DATA.months[OPS_DATA.months.length - 1];
  return sameWindow(k) ? k : null;
})();

/** "Updated Dec 22, 7:01 AM UTC · data through Dec 21". Shown in UTC: readers are in many time zones. */
function updateStamp() {
  const at = EXTRA.generatedAt ? new Date(EXTRA.generatedAt) : null;
  if (!at || isNaN(at)) return 'Updated nightly';
  const when = at.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
  const last = OPS_DATA.months[OPS_DATA.months.length - 1];
  const x = extraFor(last);
  let through = '';
  if (x && x.periodDays != null) {
    const [y, m] = last.split('-').map(Number);
    const day = Math.min(new Date(y, m, 0).getDate(), Math.max(1, Math.floor(x.periodDays)));
    through = ' · data through ' + new Date(y, m - 1, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return 'Updated ' + when + through;
}

// ---------------- init ----------------
function init() {
  const sel = el('monthSelect');
  MONTHS.forEach(m => {
    const o = document.createElement('option');
    o.value = m.key;
    o.textContent = m.label;
    sel.appendChild(o);
  });
  sel.value = currentMonth().key;

  document.body.addEventListener('click', onClick);
  document.body.addEventListener('change', onChange);

  el('footerTs').textContent = 'Source: Intercom';
  el('liveText').textContent = updateStamp();
  el('liveBadge').title = 'The dashboard refreshes once a night. Times are in UTC.';
  charts.setMtd(MTD_KEY);
  const mtdName = MTD_KEY ? OPS_DATA.labels[OPS_DATA.months.indexOf(MTD_KEY)].split(' ')[0] : '';
  el('csatTrendNote').textContent = `${MONTHS.length} months` + (MTD_KEY ? ` · ${mtdName} is month to date` : '');
  el('frtTrendNote').textContent = `minutes · ${OPS_DATA.months.length} months` + (MTD_KEY ? ` · ${mtdName} MTD` : '');

  renderAll();
  whenChart(renderCharts);
}

function onClick(e) {
  // Touch screens have no hover, so the (i) help opens on tap.
  const lab = e.target.closest('.tile__label[title]');
  if (lab) {
    const open = lab.parentElement.querySelector('.tile__tip');
    if (open) open.remove();
    else lab.insertAdjacentHTML('afterend', `<div class="tile__tip">${esc(lab.title)}</div>`);
    return;
  }
  const t = e.target.closest('[data-act]');
  if (!t || t.disabled) return;
  const act = t.dataset.act;
  if (act === 'prev') return step(-1);
  if (act === 'next') return step(1);
  if (act === 'tab-overview') return switchTab('overview');
  if (act === 'tab-csat') return switchTab('csat');
  if (act === 'tab-ops') return switchTab('ops');
  if (act === 'tab-trends') return switchTab('trends');
  if (act === 'rprev') return turnPage(-1);
  if (act === 'rnext') return turnPage(1);
  if (act === 'rview-issue' || act === 'rview-area') { state.reasonsView = act.slice(6); return renderReasons(state.reasonsKey, state.reasonsX); }
}

function onChange(e) {
  const id = e.target.id;
  if (id === 'monthSelect') return selectMonth(e.target.value);
  if (id === 'remarksAgent') { state.remarksAgent = e.target.value; state.remarksPage = 0; return renderRemarks(currentData()); }
}

function resetRemarks() {
  state.remarksPage = 0;
  state.remarksAgent = 'all';
}

function step(dir) {
  const n = state.monthIdx + dir;
  if (n < 0 || n >= MONTHS.length) return;
  state.monthIdx = n;
  resetRemarks();
  renderAll();
  whenChart(renderCharts);
}

function selectMonth(key) {
  state.monthIdx = MONTHS.findIndex(m => m.key === key);
  resetRemarks();
  renderAll();
  whenChart(renderCharts);
}

function switchTab(tab) {
  state.tab = tab;
  el('tabOverviewBtn').classList.toggle('tab--active', tab === 'overview');
  el('overviewPanel').style.display = tab === 'overview' ? 'flex' : 'none';
  el('ovPeriod').style.display = tab === 'overview' ? '' : 'none';
  el('tabCsatBtn').classList.toggle('tab--active', tab === 'csat');
  el('tabOpsBtn').classList.toggle('tab--active', tab === 'ops');
  el('tabTrendsBtn').classList.toggle('tab--active', tab === 'trends');
  el('csatPanel').style.display = tab === 'csat' ? 'flex' : 'none';
  el('opsPanel').style.display = tab === 'ops' ? 'flex' : 'none';
  el('trendsPanel').style.display = tab === 'trends' ? 'flex' : 'none';
  whenChart(renderCharts);
}

// ---------------- render orchestration ----------------
function renderAll() {
  const isLast = state.monthIdx === MONTHS.length - 1;
  el('monthSelect').value = currentMonth().key;
  el('wipNote').classList.toggle('note--on', isLast);

  renderCsat();
  renderOps();
  renderOverview();
}

function renderCharts() {
  if (state.tab === 'csat') {
    charts.buildTrendChart(el('trendChart'), MONTHS, DATA, state.monthIdx);
  } else if (state.tab === 'ops') {
    // FRT trend, daily backlog and reasons by month are hidden for now.
    renderBacklogMonthChart();
  } else if (state.tab === 'trends') {
    renderTrends();
  }
}

// ---------------- 1. how are we doing ----------------
/** One KPI card, same markup as the Overview cards. */
function kcard({ label, show, st = null, sub = '', sub2 = '', chg = '', vs = '', spk = '', color = null, info = '' }) {
  return `
    <article class="okpi${st ? ' okpi--' + st : ''}">
      <div class="okpi__top"><span class="okpi__label">${label}${info ? ` <i class="okpi__info" tabindex="0" title="${esc(info)}" aria-label="${esc(info)}">i</i>` : ''}</span>${st ? `<span class="okpi__st">${ST_LABEL[st]}</span>` : ''}</div>
      <div class="okpi__val"${color ? ` style="color:${color}"` : ''}>${show}</div>
      ${sub ? `<div class="okpi__sub">${sub}</div>` : ''}
      ${sub2 ? `<div class="okpi__sub">${sub2}</div>` : ''}
      ${chg || spk ? `<div class="okpi__foot">${chg ? `<div class="okpi__chg">${chg}<span>${vs}</span></div>` : '<span></span>'}${spk}</div>` : ''}
    </article>`;
}

function renderHero(d, prev) {
  const t = tally(d);
  const negRate = d.total > 0 ? t.neg / d.total * 100 : 0;
  const T = GOALS.trends;

  // first response comes from the ops sheet, which can lag the CSAT export
  const opsIdx = OPS_DATA.months.indexOf(currentMonth().key);
  const useOps = opsIdx !== -1 ? opsIdx : OPS_DATA.months.length - 1;
  const frt = OPS_DATA.metrics.frt[useOps];
  // Same comparison as the Operations tab: the same days of last month while
  // the month is in progress, the full month once it has closed.
  const swH = sameWindow(OPS_DATA.months[useOps]);
  const pFrt = swH && swH.frt != null ? swH.frt : useOps > 0 ? OPS_DATA.metrics.frt[useOps - 1] : null;
  const frtVs = swH && swH.frt != null ? swH.label : useOps > 0 ? 'vs ' + OPS_DATA.labels[useOps - 1].split(' ')[0] : '';
  const rr = OPS_DATA.metrics.responseRate[useOps];
  const c90 = EXTRA.csat90 && EXTRA.csat90[currentMonth().key];
  // The month's CSAT stays large, as before; the other figures go in cards.
  el('csatKicker').textContent = 'CSAT · ' + d.label;
  el('csatBig').textContent = d.csat + '%';
  el('csatBig').style.color = csatColor(d.csat);
  el('csatMeta').innerHTML =
    `<span>${t.pos} of ${d.total} rating${d.total === 1 ? '' : 's'} positive</span>` +
    (prev ? statusDelta(d.csat, prev.csat, v => v.toFixed(1) + ' pts', 'vs ' + prev.label.split(' ')[0], kpiStatus(d.csat, GOALS.csat, 'ge')) : '') +
    `<span>Goal ${GOALS.csat}%</span>` +
    (c90 && c90.csat != null
      ? `<span title="Rolling 90 days, ${fmtDay(c90.from)} – ${fmtDay(c90.to)}">90-day CSAT <b style="color:${csatColor(c90.csat)}">${c90.csat}%</b> · ${c90.rated} ratings</span>`
      : '');
  el('csatVerdict').textContent = monthVerdict(d, t);
  el('csatKpis').innerHTML =
    kcard({ label: 'Conversations rated', show: d.total, sub: `${t.pos} positive · ${t.neu} neutral · ${t.neg} negative` }) +
    kcard({ label: 'Average rating', show: d.avg, st: kpiStatus(d.avg, GOALS.avgRating, 'ge'), sub: `out of 5.0 · goal ${GOALS.avgRating}` }) +
    kcard({
      label: 'Negative rate', show: negRate.toFixed(1) + '%', st: kpiStatus(negRate, GOALS.negRate, 'le'),
      sub: t.neg ? `${t.neg} detractor${t.neg > 1 ? 's' : ''} · goal ≤ ${GOALS.negRate}%` : `no detractors · goal ≤ ${GOALS.negRate}%`
    }) +
    kcard({
      label: 'First response', show: frt != null ? fmtMinutes(frt) : '—', st: kpiStatus(frt, T.frtMinutes, 'le'),
      sub: opsIdx === -1 ? `${OPS_DATA.labels[useOps]} · ops sheet lags` : `Median · target ≤ ${T.frtMinutes} min`,
      chg: opsIdx !== -1 && pFrt != null ? chipPct(frt, pFrt, fmtMinSec, { status: kpiStatus(frt, T.frtMinutes, 'le') }) : '', vs: frtVs
    }) +
    (() => {
      // Survey coverage lives here now (moved from Operations): the response
      // rate with its target, the surveys behind it and the change.
      const sv = OPS_DATA.metrics.surveysSent[useOps], cr = OPS_DATA.metrics.convRated[useOps];
      const prr = useOps > 0 ? OPS_DATA.metrics.responseRate[useOps - 1] : null;
      return kcard({ label: 'Response rate', show: rr != null ? rr + '%' : '—', st: kpiStatus(rr, T.surveyResponse, 'ge'),
        sub: (cr != null && sv != null ? `${cr} of ${sv} surveys answered · ` : '') + `target ≥ ${T.surveyResponse}%`,
        chg: prr != null ? chip(rr, prr, v => v.toFixed(1) + ' pts', { status: kpiStatus(rr, T.surveyResponse, 'ge') }) : '', vs: useOps > 0 ? 'vs ' + OPS_DATA.labels[useOps - 1].split(' ')[0] : '' });
    })();
}

// ---------------- 2. who is driving the results ----------------
function renderAgents(d) {
  const agents = [...d.agents].sort((a, b) => b.total - a.total);
  const max = Math.max(1, ...agents.map(a => a.total));
  el('agentBars').innerHTML = ui.agentHead() + agents.map(a => ui.agentBar(a, max)).join('');

  renderFin(currentMonth().key, d);
}

/**
 * Fin AI: always visible, each figure in its own card. Participation and
 * outcomes come from Intercom (Ops Raw); Fin CSAT comes from the ratings export.
 */
function renderFin(key, d) {
  const x = extraFor(key);
  const fc = EXTRA.finCsat && EXTRA.finCsat[key];
  const finRated = d.agents.find(a => isFin(a.name));
  const csat = fc && fc.csat != null ? fc.csat : finRated ? finRated.csat : null;
  const rated = fc ? fc.rated : finRated ? finRated.total : 0;
  const pct = (n, of) => (n != null && of ? Math.round(n / of * 100) + '%' : '—');
  const head = note => `<div class="panel__head"><h2 class="panel__title">Fin AI</h2>${note ? `<span class="panel__note">${note}</span>` : ''}</div>`;
  if (!x || !x.finParticipated) {
    el('finPanel').innerHTML = head('') + '<p class="remarks-empty">Fin activity for this month is not available yet.</p>';
    return;
  }
  const n = x.finParticipated, solo = x.finResolvedNoHuman ?? x.finOnlyClosed ?? 0;
  const split = x.finResolvedNoHuman != null && x.finHumanReplied != null;
  const cs = v => (v == null ? '—' : `${v}<small>case${v === 1 ? '' : 's'}</small>`);
  const human = x.finHumanReplied, esc = x.finEscalated;
  const cards = split
    ? kcard({ label: 'Resolved, no teammate reply', show: cs(solo), sub: `${pct(solo, n)} of ${n} Fin cases` }) +
      kcard({ label: 'A teammate replied', show: cs(human), sub: `${pct(human, n)} of ${n} Fin cases` })
    : kcard({ label: 'Marked resolved by Intercom', show: cs(x.finResolved), sub: `of ${n} Fin cases` }) +
      kcard({ label: 'Closed with no human reply', show: cs(solo), sub: `of ${n} Fin cases` });
  // Resolved + replied cover every Fin case; the escalations sit inside "replied".
  const nested = split && solo + human === n && esc != null && esc <= human;
  el('finPanel').innerHTML = head(`in ${pct(n, x.newCases)} of new cases · ${n} Fin cases`) + `
    <div class="okpis okpis--fin">
      ${cards}
      ${kcard({ label: 'Handed to the team (Intercom escalation)', show: cs(esc), sub: `${pct(esc, n)} of ${n} Fin cases${nested ? ` · part of the ${human} replied` : ''}` })}
      ${kcard({ label: 'Fin CSAT', show: csat != null ? csat + '%' : '—', color: csat != null ? csatColor(csat) : null, sub: `${rated} rating${rated === 1 ? '' : 's'}` })}
    </div>
    <p class="panel__foot">Resolved means Intercom marks the case resolved (Assumed or Confirmed) and no teammate replied. This is the number to quote.${nested ? ` ${solo} + ${human} = ${n} Fin cases; the ${esc} handed to the team are part of the ${human}, so don't add them.` : ''}</p>`;
}

// ---------------- 3. rating mix ----------------
/** Donut with a legend: items = [{ name, n, c }]; the centre shows the total. */
function donutHtml(items, unit, aria) {
  const total = items.reduce((t, i) => t + i.n, 0);
  const R = 52, CIRC = 2 * Math.PI * R;
  let off = 0;
  const arcs = items.map(i => {
    const len = i.n / total * CIRC;
    const gap = items.length > 1 ? Math.min(2, len / 3) : 0;
    const a = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${i.c}" stroke-width="18" stroke-dasharray="${(len - gap).toFixed(2)} ${(CIRC - len + gap).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 70 70)"/>`;
    off += len;
    return a;
  }).join('');
  return `
    <svg class="donut__svg" viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="${aria}: ${items.map(i => `${i.name} ${i.n}`).join(', ')}">
      <circle r="${R}" cx="70" cy="70" fill="none" stroke="var(--hairline)" stroke-width="18"/>
      ${arcs}
      <text x="70" y="68" text-anchor="middle" class="donut__n">${total}</text>
      <text x="70" y="86" text-anchor="middle" class="donut__l">${unit}</text>
    </svg>
    <ul class="donut__legend">
      ${items.map(i => `<li><i style="background:${i.c}"></i><span>${i.name}</span><b>${i.n}</b><em>${Math.round(i.n / total * 100)}%</em></li>`).join('')}
    </ul>`;
}

function renderMix(d) {
  el('mixNote').textContent = `${d.total} rating${d.total === 1 ? '' : 's'}`;
  const items = RORDER.filter(r => (d.ratings[r] || 0) > 0).map(r => ({ name: r, n: d.ratings[r], c: RCOLORS[r] }));
  if (!items.length) { el('ratingMix').innerHTML = '<p class="remarks-empty">No ratings this month.</p>'; return; }
  el('ratingMix').innerHTML = donutHtml(items, 'ratings', 'Rating mix');
}

// ---------------- 4. attention needed ----------------
/**
 * Detractor follow-up: each negative or neutral rating of the month, with
 * the team's review from the Sheet tab "Detractor follow-up" when there is
 * one. A rating with no review shows as Pending review. The rating itself
 * never changes here: it stays in Intercom and in the official CSAT.
 */
const SCORE = { Terrible: 1, Bad: 2, Neutral: 3, Ok: 3, Great: 4, Amazing: 5 };
const normName = v => String(v || '').trim().toLowerCase();
const fullDay = iso => {
  const [y, m, dd] = String(iso || '').split('-').map(Number);
  return y ? new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
};
function renderAttention(d) {
  const sd = splitDetractors(d);
  const items = [...sd.bad, ...sd.neu];
  const pool = (EXTRA.followups || []).filter(f => f.month === currentMonth().key);
  const used = new Set();
  const rows = items.map(r => {
    const i = pool.findIndex((f, j) => !used.has(j) && normName(f.customer) === normName(r.customer) && normName(f.agent) === normName(r.agent));
    if (i !== -1) used.add(i);
    return { r, f: i !== -1 ? pool[i] : null };
  });
  const reviewed = rows.filter(x => x.f).length;
  const bits = [];
  if (sd.bad.length) bits.push(`${sd.bad.length} negative rating${sd.bad.length > 1 ? 's' : ''}`);
  if (sd.neu.length) bits.push(`${sd.neu.length} neutral`);
  if (items.length) bits.push(`${reviewed} reviewed`);
  el('attnNote').textContent = bits.join(' · ');

  const check = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  el('attnList').innerHTML = rows.length ? rows.map(({ r, f }) => {
    const bad = NEGATIVE_R.has(r.rating);
    const score = f && f.score != null ? f.score : SCORE[r.rating];
    const done = f && /^completed$/i.test(f.status || '');
    const tag = f ? (f.label || f.status || 'Reviewed') : 'Pending review';
    const who = [r.customer, r.company].filter(Boolean).map(esc).join(' · ') || '—';
    const meta = [f && f.date ? fullDay(f.date) : '', r.agent ? `Rated agent: ${esc(r.agent)}` : ''].filter(Boolean).join(' · ');
    const remark = (r.remark || '').trim();
    const status = f ? [f.status, f.note].filter(Boolean).map(esc).join(' · ') : 'Pending review';
    return `
      <article class="dfu">
        <div class="dfu__top">
          <span class="dfu__score dfu__score--${bad ? 'bad' : 'warn'}">${score != null ? `${score}/5 · ` : ''}${esc(r.rating)}</span>
          <span class="dfu__tag dfu__tag--${done ? 'ok' : 'warn'}">${esc(tag)}</span>
        </div>
        <div class="dfu__who">${who}</div>
        ${meta ? `<div class="dfu__meta">${meta}</div>` : ''}
        ${remark ? `<div class="dfu__quote">“${esc(remark)}”</div>` : ''}
        <div class="dfu__body">
          ${f && f.outcome ? `<h3 class="dfu__h">Investigation outcome</h3><p class="dfu__p">${esc(f.outcome)}</p>` : ''}
          <h3 class="dfu__h">Follow-up status</h3>
          <p class="dfu__status dfu__status--${done ? 'ok' : 'warn'}">${done ? check : ''}${status}</p>
        </div>
        ${f ? `<p class="dfu__foot">The original rating remains unchanged in Intercom and is included in the official CSAT of ${d.csat}%.</p>` : ''}
      </article>`;
  }).join('') : '<div class="attn attn--clear">No negative or neutral ratings this month.</div>';
}

// ---------------- 5. customer remarks ----------------
function remarkAgents(d) {
  return [...new Set((d.remarks || []).map(r => r.agent))].sort();
}

function renderRemarks(d) {
  const all = d.remarks || [];
  const list = state.remarksAgent === 'all' ? all : all.filter(r => r.agent === state.remarksAgent);
  const per = state.remarksPerPage;
  const totalPages = Math.max(1, Math.ceil(list.length / per));
  if (state.remarksPage > totalPages - 1) state.remarksPage = totalPages - 1;
  const start = state.remarksPage * per;
  const page = list.slice(start, start + per);

  el('remarksNote').textContent =
    `${all.length} customer remark${all.length === 1 ? '' : 's'} · ${per} per page`;

  el('remarksToolbar').innerHTML =
    ui.select('remarksAgent', 'Agent', [
      { value: 'all', label: `All agents (${all.length})` },
      ...remarkAgents(d).map(a => ({
        value: a,
        label: `${a} (${all.filter(r => r.agent === a).length})`
      }))
    ], state.remarksAgent) +
    `<span class="toolbar__count">${list.length} shown</span>`;

  el('remarksList').innerHTML = page.length
    ? page.map(ui.remarkItem).join('')
    : '<p class="remarks-empty">No remarks for this filter.</p>';

  el('remarksPager').innerHTML = totalPages > 1 ? ui.pager(state.remarksPage, totalPages) : '';
}

function turnPage(dir) {
  state.remarksPage = Math.max(0, state.remarksPage + dir);
  renderRemarks(currentData());
}

// ---------------- satisfaction tab ----------------
function renderCsat() {
  const d = currentData();
  renderHero(d, prevData());
  renderAgents(d);
  renderMix(d);
  renderAttention(d);
  renderRemarks(d);
}

// ---------------- operations tab ----------------
function renderOps() {
  const mk = currentMonth().key;
  const idx = OPS_DATA.months.indexOf(mk);
  const note = el('opsNote');
  note.classList.toggle('note--on', idx === -1);
  if (idx === -1) {
    note.textContent = `Operations data for ${DATA[mk].label} is not in the sheet yet — it updates with a slight lag. Showing the most recent available month.`;
  }

  const i = idx !== -1 ? idx : OPS_DATA.months.length - 1;
  const p = i - 1, m = OPS_DATA.metrics;
  const vs = p >= 0 ? 'vs ' + OPS_DATA.labels[p].split(' ')[0] : 'vs prev';
  const get = (k, j) => (j >= 0 ? m[k][j] : null);
  const dd = (k, su = '', lo = false, dec = 1) => delta(get(k, i), get(k, p), su, lo, dec);

  const opsKey = OPS_DATA.months[i];
  const sw = sameWindow(opsKey);           // month in progress → same days last month
  const vsN = sw ? sw.label : vs;
  const nc = get('newCases', i);
  const pnc = sw ? sw.newCases : get('newCases', p);

  // Backlog follows the SELECTED month, not the ops sheet's lagged index.
  const bl = backlogView(
    BACKLOG, mk, DATA[mk]?.label ?? mk,
    state.monthIdx > 0 ? MONTHS[state.monthIdx - 1].key : null,
    state.monthIdx > 0 ? MONTHS[state.monthIdx - 1].label : null
  );
  state.backlog = bl;
  renderBacklog(bl);

  const frt = get('frt', i), pfrt = sw && sw.frt != null ? sw.frt : get('frt', p);
  const res = get('resTime', i), pres = sw && sw.resTime != null ? sw.resTime : get('resTime', p);
  const cc = get('closedConv', i), pcc = sw ? sw.closed : get('closedConv', p);

  const pct = k => (get(k, i) != null ? get(k, i) + '%' : '—');

  // The sheet's resRate column is pre-rounded to one decimal (1.1), so the
  // ratio is computed from the raw counts instead: closed ÷ new. 1.08 means
  // we closed 1.08 cases for every one that came in. Reopens deliberately
  // stay out of it — the question is whether the queue is draining.
  const ratio = (cc != null && nc) ? cc / nc : null;
  const ro = get('reopened', i), pro = get('reopened', p);
  const wl = get('workload', i), pwl = get('workload', p);
  const rr = get('reopenRate', i), prr = get('reopenRate', p);
  const whole = n => n.toFixed(0);
  const x = extraFor(opsKey);
  const px = p >= 0 ? extraFor(OPS_DATA.months[p]) : null;

  const T = GOALS.trends;
  const whole2 = n => String(Math.round(n));
  // New cases is the large figure above; these six sit in a 3 x 2 grid.
  // P90 cards are left out for the December edition (back in January).
  const onList = (x && x.onairList) || [];
  const onMet = onList.filter(c => c.met).length;
  el('opsTiles').innerHTML =
    kcard({ label: 'New cases', show: nc ?? '—',
      info: 'New incoming cases this month. Demand, not performance. Total workload adds the reopened conversations.',
      sub: wl != null && ro != null ? `Total workload ${wl} · ${ro} reopened` : '',
      chg: chip(nc, pnc, whole2, { neutral: true }), vs: vsN }) +
    kcard({ label: 'Closed', show: cc ?? '—',
      chg: chip(cc, pcc, whole2, { neutral: true }), vs: vsN,
      sub: ratio != null ? `${ratio.toFixed(2)} closed for every new case` : '' }) +
    kcard({ label: 'Reopened', show: ro ?? '—',
      info: 'Reopen rate: reopened ÷ (new cases + reopened). Reopens may include follow-ups or new issues reported through an existing live chat conversation, not failed resolutions.',
      st: kpiStatus(rr, T.reopenRate, 'le'),
      sub: rr != null ? `${rr.toFixed(1)}% of workload · target ≤ ${T.reopenRate}%` : '',
      chg: chip(rr, prr, v => v.toFixed(1) + ' pts', { status: kpiStatus(rr, T.reopenRate, 'le') }), vs: 'rate ' + vs }) +
    kcard({ label: 'First response', show: fmtMinutes(frt),
      info: 'Median: the typical case. Half of the cases got a first reply faster than this and half slower.',
      st: kpiStatus(frt, T.frtMinutes, 'le'), sub: `Median · target ≤ ${T.frtMinutes} min`,
      chg: chip(frt, pfrt, fmtMinSec, { status: kpiStatus(frt, T.frtMinutes, 'le') }), vs: vsN }) +
    kcard({ label: 'Resolution time', show: fmtHours(res),
      info: 'Median: the typical case. Half of the closed cases were resolved faster than this and half slower.',
      st: kpiStatus(res, T.resolutionHours, 'le'), sub: `Median · target ≤ ${T.resolutionHours}h`,
      chg: chip(res, pres, fmtHoursShort, { status: kpiStatus(res, T.resolutionHours, 'le') }), vs: vsN }) +
    kcard({ label: 'On-air cases', show: x && x.onairCases != null ? x.onairCases : '—',
      info: 'Conversations tagged On-air in Intercom: live broadcasts.',
      sub: onList.length ? `${onMet} of ${onList.length} answered within 5 min` : 'Cases tagged On-air in Intercom',
      sub2: x && x.onairFrt != null ? `First response ${fmtMinutes(x.onairFrt)} median` : '' });

  renderInsights({ key: opsKey, bl, frt, res, rr, onList, onMet, prevLabel: p >= 0 ? OPS_DATA.labels[p].split(' ')[0] : null, pres, pfrt, sw });

  // Channel mix for the month: a donut, like the rating mix.
  const chat = get('chat', i), email = get('email', i);
  const chItems = [{ name: 'Chat', n: chat || 0, c: C.accent }, { name: 'Email', n: email || 0, c: C.n400 }].filter(z => z.n > 0);
  const pcp = get('chatPct', p);
  el('chanNote').textContent = get('chatPct', i) != null
    ? `chat ${Math.round(get('chatPct', i))}%` + (pcp != null ? ` · ${OPS_DATA.labels[p].split(' ')[0]} ${Math.round(pcp)}%` : '') : '';
  el('chanDonut').innerHTML = chItems.length ? donutHtml(chItems, 'new cases', 'New cases by channel')
    : '<p class="remarks-empty">No channel data for this month yet.</p>';

  // KB views and active users are filled by hand when a month closes, so
  // a month in progress shows the last closed month, named, not a dash.
  const lastFilled = k => { for (let j = i; j >= 0; j--) if (m[k][j] != null) return j; return -1; };
  const selfCard = (label, k) => {
    const j = lastFilled(k);
    if (j === -1) return kcard({ label, show: '—', sub: 'not filled in yet' });
    return kcard({ label, show: m[k][j].toLocaleString(),
      sub: j !== i ? `${OPS_DATA.labels[j]} · added when a month closes` : OPS_DATA.labels[j],
      chg: j > 0 ? chip(m[k][j], m[k][j - 1], n => Math.round(n).toLocaleString(), { neutral: true }) : '',
      vs: j > 0 ? 'vs ' + OPS_DATA.labels[j - 1].split(' ')[0] : '' });
  };
  el('selfCards').innerHTML = selfCard('Knowledge Base views', 'kbViews') + selfCard('Active users', 'activeUsers');
  const kbJ = lastFilled('kbViews');
  el('selfNote').textContent = kbJ !== -1 && kbJ !== i ? `${OPS_DATA.labels[kbJ].split(' ')[0]} figures` : '';

  renderAgentLoad(opsKey, x, cc, nc);
  renderReasons(opsKey, x);
}

// ---------------- workload by agent ----------------
// One row per teammate. Replied comes from Ops Raw (filled back to Nov 2026);
// Pending comes from the nightly backlog check, from January 2027. A month
// without the figure shows it as not recorded. Response has no colour: there is no per-agent target, and the
// teammates cover different shifts.
const WL_FROM = '2027-01';
function renderAgentLoad(key, x, closedTotal, newTotal) {
  const agents = (x && x.agents) || [];
  const csatBy = {};
  for (const a of (DATA[key]?.agents || [])) csatBy[a.name.toLowerCase()] = a;
  el('agentLoadNote').textContent = OPS_DATA.labels[OPS_DATA.months.indexOf(key)] || '';
  const hasReplied = agents.some(a => a.replied != null);
  const hasPending = agents.some(a => a.pending != null) || !!(x && x.pendingAsOf);
  const na = '<span class="wtable__na" title="Recorded from January 2027">—</span>';
  const repCell = v => (v != null ? v : (hasReplied || key >= WL_FROM ? '—' : na));
  const penCell = v => (v != null ? v : (hasPending || key >= WL_FROM ? '—' : na));
  const missing = [!hasReplied && key < WL_FROM ? 'Replied' : '', !hasPending && key < WL_FROM ? 'Pending' : ''].filter(Boolean);
  // What no current teammate closed or was assigned: closed by Fin, by a
  // rule or by someone who has left; new cases left with Fin, a team inbox
  // or nobody. Shown so each column adds up to the totals above.
  const sumC = agents.reduce((t, a) => t + a.closed, 0);
  const sumA = agents.reduce((t, a) => t + a.assigned, 0);
  const restC = closedTotal != null ? Math.max(0, closedTotal - sumC) : null;
  const restA = newTotal != null ? Math.max(0, newTotal - sumA) : null;
  const rest = (restC || restA)
    ? `<tr class="wtable__rest"><td>Fin, rules, unassigned</td><td>${restA ?? '—'}</td><td>${restC ?? '—'}</td><td></td><td></td><td></td><td></td></tr>` : '';
  const total = (closedTotal != null && newTotal != null)
    ? `<tr class="wtable__total"><td>Total</td><td>${newTotal}</td><td>${closedTotal}</td><td></td><td></td><td></td><td></td></tr>` : '';
  el('agentLoad').innerHTML = agents.length ? `
    <div class="wtable__wrap"><table class="wtable wtable--agents">
      <thead><tr><th>Agent</th><th>Assigned</th><th>Closed</th><th title="Conversations the teammate replied to this month">Replied</th><th title="Open and snoozed cases assigned to the teammate at the end of the period">Pending</th><th title="Median first response on their assigned cases">Response</th><th>CSAT</th></tr></thead>
      <tbody>${agents.map(a => {
        const c = csatBy[String(a.name).toLowerCase()];
        const pd = a.pendingDetail;
        const pend = a.pending != null && pd
          ? `<span class="wtable__tip" title="${pd.open} open · ${pd.snoozed} snoozed · ${pd.over7} older than 7 days · ${pd.jira} linked to Jira">${a.pending}</span>`
          : penCell(a.pending);
        return `<tr><td>${esc(a.name)}</td><td>${a.assigned}</td><td>${a.closed}</td><td>${repCell(a.replied)}</td><td>${pend}</td>
          <td>${a.frtMin != null ? fmtMinutes(a.frtMin) : '—'}</td>
          <td>${c ? `<span>${c.csat}%</span> <span class="wtable__n">· ${c.total}</span>` : '—'}</td></tr>`;
      }).join('')}${rest}${total}</tbody>
    </table></div>
    ${missing.length ? `<p class="wtable__note">${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} recorded from January 2027.</p>` : ''}
    ${x && x.pendingAsOf ? `<p class="wtable__note">Pending as of the end of ${fmtDay(x.pendingAsOf)}${x.pendingUnassigned ? ` · ${x.pendingUnassigned} pending case${x.pendingUnassigned > 1 ? 's have' : ' has'} no assigned teammate` : ''}${(x.pendingOther || 0) + (x.pendingNotListed || 0) ? ` · ${(x.pendingOther || 0) + (x.pendingNotListed || 0)} sit with someone not in this table` : ''}.</p>` : ''}` : '<p class="remarks-empty">No workload data for this month yet.</p>';
}

// ---------------- contact reasons ----------------
// Two buckets are states, not reasons: a case that is still open has no
// reason yet (the team sets it on closing), and Fin can close a case
// without one. They are counted apart from the reasons.
const NOT_A_REASON = ['Sin clasificar (abierto)', 'Resuelto por Fin', 'Sin clasificar', 'Not Applicable', 'Spam'];
const REASON_LABEL = r => (r === 'Resuelto por Fin' ? 'Resolved by Fin' : r === 'Sin clasificar (abierto)' ? 'Still open (no reason yet)' : r === 'Sin clasificar' ? 'No reason set' : r);

// Product Area is set on closing too, and only from October 2026 on.
// "Not a Support Case" plays the part that Spam plays for Issue Type.
const NOT_AN_AREA = ['Sin clasificar (abierto)', 'Resuelto por Fin', 'Sin clasificar', 'Not a Support Case'];
const PA_FROM = '2026-10';
const REASON_VIEWS = {
  issue: { field: 'reasons', skip: NOT_A_REASON, noun: 'a reason', notCases: r => (r['Not Applicable'] || 0) + (r['Spam'] || 0),
    foot: 'New cases by Issue Type Support, which the team sets when it closes a case. Shares are of the cases that have a reason.' },
  area: { field: 'productAreas', skip: NOT_AN_AREA, noun: 'a product area', notCases: r => r['Not a Support Case'] || 0,
    foot: 'New cases by Product Area, which the team sets when it closes a case, so open cases have none yet. Shares are of the cases that have one.' }
};

function renderReasons(key, x) {
  state.reasonsKey = key; state.reasonsX = x;
  const view = state.reasonsView === 'area' ? 'area' : 'issue';
  document.querySelectorAll('[data-act^="rview-"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.act === 'rview-' + view)));
  const V = REASON_VIEWS[view];
  el('reasonsFoot').textContent = V.foot;
  el('causeUnknownFoot').hidden = view !== 'issue';
  const r = (x && x[V.field]) || null;
  const empty = msg => {
    el('reasonsNote').textContent = '';
    el('reasonsList').innerHTML = `<p class="remarks-empty">${msg}</p>`;
    el('reasonsRest').textContent = '';
  };
  if (view === 'area' && key < PA_FROM) return empty('Product Area is recorded from October 2026.');
  if (!r) return empty(view === 'area' ? 'No product areas for this month yet.' : 'No contact reasons for this month yet.');
  const all = Object.values(r).reduce((s, n) => s + n, 0);
  const rows = Object.entries(r).filter(([name]) => !V.skip.includes(name))
    .map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  const total = rows.reduce((s, z) => s + z.n, 0);
  const max = rows.reduce((mx, z) => Math.max(mx, z.n), 1);
  el('reasonsNote').textContent = `${total} of ${all} new cases have ${V.noun}`;
  el('reasonsList').innerHTML = rows.length ? rows.map(z => `
    <div class="bcat">
      <span class="bcat__name" title="${esc(z.name)}">${esc(z.name)}</span>
      <span class="bcat__track"><span class="bcat__open" style="width:${(z.n / max * 100).toFixed(1)}%"></span></span>
      <span class="bcat__n">${z.n}</span>
      <span class="bcat__pct">${(z.n / total * 100).toFixed(1)}%</span>
      <span class="bcat__split"></span>
    </div>`).join('') : `<p class="remarks-empty">No case has ${V.noun} yet this month.</p>`;
  const open = r['Sin clasificar (abierto)'] || 0, fin = r['Resuelto por Fin'] || 0, none = r['Sin clasificar'] || 0;
  const bits = [];
  if (open) bits.push(`${open} still open (it is set on closing)`);
  if (fin) bits.push(`${fin} closed by Fin without one`);
  if (none) bits.push(`${none} closed without one`);
  const notCases = V.notCases(r);
  if (notCases) bits.push(`${notCases} not support cases (spam, tests, duplicates)`);
  el('reasonsRest').textContent = bits.length ? `Without ${V.noun}: ` + bits.join(' · ') + '.' : '';
}

function renderReasonsChart() {
  // Issue Type Support came into use in autumn 2026; months where most
  // closed cases carry no reason would only draw one grey bar.
  const months = OPS_DATA.months.filter(k => {
    const r = extraFor(k) && extraFor(k).reasons;
    if (!r) return false;
    const tot = Object.values(r).reduce((a, b) => a + b, 0);
    return tot > 0 && (r['Sin clasificar'] || 0) / tot < 0.2;
  });
  if (!months.length) return;
  const real = k => Object.entries(extraFor(k).reasons).filter(([n]) => !NOT_A_REASON.includes(n));
  const totals = {};
  for (const k of months) for (const [name, n] of real(k)) totals[name] = (totals[name] || 0) + n;
  const top = Object.entries(totals).filter(([n]) => n !== 'Spam')
    .sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n]) => n);
  const stacks = top.map(name => ({ label: REASON_LABEL(name), data: months.map(k => extraFor(k).reasons[name] || 0) }));
  stacks.push({ label: 'Other', data: months.map(k => real(k).filter(([n]) => !top.includes(n)).reduce((s, [, n]) => s + n, 0)) });
  const labels = months.map(k => OPS_DATA.labels[OPS_DATA.months.indexOf(k)]);
  charts.buildReasonsChart(el('reasonsChart'), labels, stacks, months);
}

// ---------------- trends tab ----------------
function renderTrends() {
  const T = GOALS.trends;
  const L = OPS_DATA.labels, K = OPS_DATA.months, m = OPS_DATA.metrics;
  const ex = (f) => K.map(k => { const x = extraFor(k); return x ? f(x) : null; });
  const pctF = v => v + '%';
  const minF = v => fmtMinutes(v);
  const hrsF = v => Math.round(v) + 'h';
  const daysF = v => (Math.round(v * 10) / 10) + 'd';
  const keys = K;

  // Hollow points: months with fewer than 30 ratings, where one rating moves the score a lot.
  const LOW_N = 30;
  // The axis starts at 90%; it only goes lower if a month drops below that.
  const csatMin = Math.min(90, ...m.csatScore.filter(v => v != null).map(v => Math.floor(v / 5) * 5));
  charts.buildTrendLine('tCsat', el('tCsat'), L, [
    { label: 'Monthly', data: m.csatScore, pointFill: m.convRated.map(n => (n != null && n < LOW_N ? C.bg : C.accent)), n: m.convRated },
    { label: '90-day', data: K.map(k => EXTRA.csat90?.[k]?.csat ?? null), color: C.accent400, dash: [3, 3] }
  ], { target: GOALS.csat, fmt: pctF, min: csatMin, max: 100, keys });
  el('tnCsat').textContent = `target ${GOALS.csat}% · hollow point = under ${LOW_N} ratings`;

  const SHOW_HIDDEN = false; // backlog, survey rate and on-air are hidden for December
  const endBacklog = K.map(k => { const b = BACKLOG[k]; if (!b || !b.daily || !b.daily.length) return null; return [...b.daily].sort((a, z) => a.date.localeCompare(z.date)).pop().total; });
  if (SHOW_HIDDEN) charts.buildTrendLine('tBacklog', el('tBacklog'), L, [{ label: 'Month-end backlog', data: endBacklog }], { target: T.backlog, fmt: v => v, keys });
  el('tnBacklog').textContent = `target ≤ ${T.backlog} · snapshots since Jul 2026`;

  // Median (hours) and P90 (days) differ by an order of magnitude, so each
  // gets its own panel and scale.
  charts.buildTrendLine('tRes', el('tRes'), L, [{ label: 'Median', data: m.resTime }],
    { target: T.resolutionHours, fmt: hrsF, keys });
  el('tnRes').textContent = `hours · target ≤ ${T.resolutionHours}h`;
  // Resolution P90 is hidden for the December edition; new cases by channel takes its place.
  charts.buildStackBars('tChan', el('tChan'), L, [
    { label: 'Chat', data: m.chat, color: C.accent },
    { label: 'Email', data: m.email, color: C.n400 }
  ], { keys, totals: K.map((k, j) => (m.chat[j] ?? 0) + (m.email[j] ?? 0)), compact: true });
  el('tnChan').textContent = 'new cases per month';

  charts.buildTrendLine('tFrt', el('tFrt'), L, [{ label: 'Median', data: m.frt }], { target: T.frtMinutes, fmt: minF, keys });
  el('tnFrt').textContent = `median target ≤ ${T.frtMinutes} min`;

  charts.buildTrendLine('tReopen', el('tReopen'), L, [{ label: 'Reopen rate', data: m.reopenRate }], { target: T.reopenRate, fmt: v => Math.round(v) + '%', keys });
  el('tnReopen').textContent = `% of workload (new + reopened) · target ≤ ${T.reopenRate}%`;

  if (SHOW_HIDDEN) charts.buildTrendLine('tSurvey', el('tSurvey'), L, [{ label: 'Response rate', data: m.responseRate }], { target: T.surveyResponse, fmt: v => Math.round(v) + '%', keys });
  el('tnSurvey').textContent = `target ≥ ${T.surveyResponse}%`;

  // Rates, not counts, so a quiet month does not read as Fin doing worse.
  const rate = (a, b) => (a == null || !b ? null : Math.round(a / b * 1000) / 10);
  charts.buildTrendLine('tFin', el('tFin'), L, [
    { label: 'In new cases', data: K.map((k, j) => { const x = extraFor(k); return x ? rate(x.finParticipated, m.newCases[j]) : null; }), color: C.n300 },
    { label: 'Resolved with no human', data: ex(x => rate(x.finResolvedNoHuman ?? x.finOnlyClosed, x.finParticipated)), color: C.ok },
    { label: 'Handed to the team', data: ex(x => rate(x.finEscalated, x.finParticipated)), color: C.accent }
  ], { fmt: v => Math.round(v) + '%', max: 100, keys });
  el('tnFin').textContent = '% · resolved and handed over are shares of Fin conversations';

  // The On-air tag exists since Nov 2026: the chart starts there.
  const onair = ex(x => x.onairCases);
  const firstOn = onair.findIndex(v => v > 0);
  if (!SHOW_HIDDEN) {
    // hidden for December
  } else if (firstOn === -1) {
    el('tnOnair').textContent = 'no On-air tags yet';
  } else {
    charts.buildTrendLine('tOnair', el('tOnair'), L.slice(firstOn), [
      { label: 'On-air cases', data: onair.slice(firstOn) },
      { label: 'First response (min)', data: ex(x => x.onairFrt).slice(firstOn), color: C.n300, dash: [4, 3] }
    ], { fmt: v => v, keys: K.slice(firstOn) });
    el('tnOnair').textContent = `tag in use since ${L[firstOn]}`;
  }
}

// ---------------- operational insights ----------------
/**
 * Fact-only statements that put two figures side by side. Fixed rules on
 * the data: no recommendations and no cause and effect between measures
 * the dashboard does not link. Most pressing first, four at most.
 */
const INS_ICON = {
  off: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 2.2 14.2 13H1.8z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.5v3M8 11.3v.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.8V8l2.2 1.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  ok: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 8.2l2 2 4-4.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};
function renderInsights({ key, frt, res, rr, onList, onMet, prevLabel, pres, sw }) {
  const T = GOALS.trends;
  const list = [];
  const e = backlogEnd(key);
  if (e && e.aged && e.total) {
    const within = e.total <= T.backlog;
    const st = worstOf(kpiStatus(e.total, T.backlog, 'le'), agingStatus(e));
    list.push({ st, title: 'Backlog size and age',
      text: `${e.over7} of ${e.total} pending cases are older than 7 days, while backlog volume is ${within ? 'within' : 'above'} the target of ${T.backlog}.` +
        (e.jira ? ` ${e.jira} of the ${e.total} are linked to Jira.` : '') });
  }
  if (frt != null && res != null) {
    const fSt = kpiStatus(frt, T.frtMinutes, 'le'), rSt = kpiStatus(res, T.resolutionHours, 'le');
    const was = pres != null && prevLabel && !sw ? ` (${prevLabel}: ${fmtHours(pres)})` : '';
    list.push({ st: worstOf(fSt, rSt), title: 'First response and resolution',
      text: `Median first response was ${fmtMinutes(frt)}, against a target of ${T.frtMinutes} minutes. Median resolution time was ${fmtHours(res)}${was}, against a target of ${T.resolutionHours} hours.` });
  }
  if (onList && onList.length) {
    const all = onMet === onList.length;
    list.push({ st: all ? 'ok' : 'off', title: 'Live broadcasts',
      text: all ? `All ${onList.length} on-air case${onList.length > 1 ? 's' : ''} got a teammate reply within 5 minutes.`
        : `${onMet} of ${onList.length} on-air cases got a teammate reply within 5 minutes.` });
  }
  if (rr != null) {
    list.push({ st: kpiStatus(rr, T.reopenRate, 'le'), title: 'Reopen rate',
      text: `${rr.toFixed(1)}% of the month's workload was reopened conversations, against a target of ${T.reopenRate}% or less.` });
  }
  const order = { off: 0, close: 1, ok: 2 };
  list.sort((a, b) => (order[a.st] ?? 3) - (order[b.st] ?? 3));
  el('opsInsights').innerHTML = list.length ? list.slice(0, 4).map(x => `
    <div class="ins ins--${x.st || 'ok'}">
      <span class="ins__icon">${INS_ICON[x.st] || INS_ICON.ok}</span>
      <div><div class="ins__title">${x.title}</div><p class="ins__text">${x.text}</p></div>
    </div>`).join('') : '<p class="remarks-empty">No data for this month yet.</p>';
}

// ---------------- backlog health ----------------
/** Percentage in prose: 40% rather than 40.0%, one decimal when it earns it. */
const pctText = n => (Math.abs(n - Math.round(n)) < 0.05 ? Math.round(n) : n.toFixed(1)) + '%';

/**
 * Backlog earns a "What moved" line only when the shift is material:
 * a big enough absolute move, or a big enough percentage move that also
 * clears an absolute floor. Without the floor, 10 → 12 would read as a
 * 20% swing and crowd out something that matters.
 */
function backlogBullet(bl) {
  if (!bl || !bl.prevEnding) return null;
  const now = bl.ending.total, was = bl.prevEnding.total;
  const d = now - was, abs = Math.abs(d);
  const pct = was ? abs / was * 100 : 0;
  const material = abs >= GOALS.backlogMoveAbs ||
    (pct >= GOALS.backlogMovePct && abs >= GOALS.backlogMovePctFloor);
  if (!material) return null;

  const prev = bl.prevMonthFull || (bl.prevMonthLabel || '').split(' ')[0];
  let s = `Backlog ${d < 0 ? 'decreased' : 'increased'} to ${now} cases, ` +
    `${d < 0 ? 'down' : 'up'} ${abs} from ${prev}`;

  // Name the concentration only when one category really dominates.
  const top = bl.categories[0];
  if (top && top.pct >= 30) {
    s += `, with ${esc(top.name)} accounting for ${pctText(top.pct)} of the remaining backlog`;
  }
  return s + '.';
}

function renderBacklog(bl) {
  const sec = el('backlogSection');
  sec.style.display = bl ? '' : 'none';
  if (!bl) return;

  const e = bl.ending, pe = bl.prevEnding;
  const share = n => (e.total ? (n / e.total * 100).toFixed(1) + '% of backlog' : '—');

  // Lower is better here — the inverse of every other tile on this tab.
  el('backlogTiles').innerHTML =
    ui.tile('Backlog', e.total,
      pe ? delta(e.total, pe.total, '', true, 0, 'vs ' + (bl.prevMonthLabel || '').split(' ')[0]) : '',
      pe ? '' : 'no prior month on file') +
    ui.tile('Open', e.open, '', share(e.open)) +
    ui.tile('Snoozed', e.snoozed, '', share(e.snoozed));

  renderAging(bl.monthKey, bl.ending);
  renderBacklogCards(bl);
  el('backlogTrendNote').textContent = `Daily snapshots · ${bl.monthLabel}`;

  // One snapshot is a valid month-end figure but not a trend: an average
  // and a peak over a single day would read as analysis it isn't. The
  // missing-day logic is untouched — those days stay absent, never zero.
  const n = bl.snapshots;
  el('backlogMicro').style.display = bl.hasTrend ? '' : 'none';
  el('backlogChartbox').style.display = bl.hasTrend ? '' : 'none';
  el('backlogTrendEmpty').style.display = bl.hasTrend ? 'none' : '';

  if (bl.hasTrend) {
    el('backlogMicro').innerHTML =
      ui.micro('Avg. daily backlog', bl.avg, `across ${n} snapshots`) +
      ui.micro('Peak backlog', bl.peak, bl.peakDay ? fmtDay(bl.peakDay.date) : '');
    el('backlogCoverage').textContent = `Based on ${n} daily snapshots.`;
  } else {
    charts.destroyChart('backlog');
    el('backlogMicro').innerHTML = '';
    el('backlogTrendEmpty').textContent =
      'Daily backlog trend unavailable — only one snapshot is available for this month.';
    el('backlogCoverage').textContent = '';
  }

  el('backlogCatNote').textContent = bl.catDate
    ? `Snapshot of ${fmtDay(bl.catDate)} · ${bl.catTotal} cases`
    : 'No category snapshot';

  const max = bl.categories.reduce((m, c) => Math.max(m, c.total), 1);
  el('backlogCats').innerHTML = bl.categories.length
    ? ui.backlogCategoryHead() + bl.categories.map(c => ui.backlogCategoryBar(c, max)).join('')
    : `<p class="remarks-empty">No category snapshot for this month.</p>`;
}

// ---------------- backlog health cards + backlog by month ----------------
/**
 * One source and one cut-off for every backlog figure on the tab: the
 * nightly age check (read straight from Intercom) when the month has one,
 * otherwise the month-end backlog snapshot.
 */
function backlogEnd(key) {
  const ag = (EXTRA.aging || []).filter(a => a.date.slice(0, 7) === key).pop();
  if (ag && ag.total != null) return { ...ag, aged: true };
  const daily = BACKLOG[key]?.daily;
  if (!daily || !daily.length) return null;
  const end = [...daily].sort((a, z) => a.date.localeCompare(z.date)).pop();
  return { date: end.date, total: end.total, open: end.open, snoozed: end.snoozed, over7: null, over30: null, jira: null, aged: false };
}
/** Share of the backlog older than 7 days: ok up to 35%, close up to 50%, off above. */
function agingStatus(e) {
  if (!e || !e.aged || !e.total || e.over7 == null) return null;
  const r = e.over7 / e.total;
  return r > 0.5 ? 'off' : r > 0.35 ? 'close' : 'ok';
}
const WORST = ['ok', 'close', 'off'];
const worstOf = (...st) => st.filter(Boolean).reduce((a, b) => (WORST.indexOf(b) > WORST.indexOf(a) ? b : a), null);

/** Six cards in a 3 x 2 grid: size of the backlog, then its age. */
function renderBacklogCards(bl) {
  const T = GOALS.trends;
  const e = backlogEnd(bl.monthKey) || bl.ending;
  const pe = MONTHS[state.monthIdx - 1] ? backlogEnd(MONTHS[state.monthIdx - 1].key) : null;
  const share = n => (e.total && n != null ? `${Math.round(n / e.total * 100)}% of ${e.total} cases` : '');
  const prevL = (bl.prevMonthLabel || '').split(' ')[0];
  const countSt = kpiStatus(e.total, T.backlog, 'le');
  const ageSt = agingStatus(e);
  el('backlogAsOf').textContent = 'Snapshot · end of ' + fmtDay(e.date);
  el('backlogCards').innerHTML =
    kcard({ label: 'Backlog', show: e.total, st: worstOf(countSt, ageSt),
      info: 'The status looks at both size and age: the backlog is on target only when it is at or under the target and no more than 35% of it is older than 7 days.',
      sub: `open + snoozed · target ≤ ${T.backlog}` + (e.aged && e.over7 != null ? ` · ${Math.round(e.over7 / e.total * 100)}% older than 7 days` : ''),
      chg: pe ? chip(e.total, pe.total, n => String(n), { neutral: true }) : '', vs: pe ? 'vs ' + prevL + ' end' : '' }) +
    kcard({ label: 'Open', show: e.open ?? '—', sub: share(e.open) }) +
    kcard({ label: 'Snoozed', show: e.snoozed ?? '—', sub: share(e.snoozed) }) +
    kcard({ label: 'Older than 7 days', show: e.aged ? e.over7 ?? '—' : '—', st: ageSt, sub: e.aged ? share(e.over7) : 'tracked from Dec 20, 2026' }) +
    kcard({ label: 'Older than 30 days', show: e.aged ? e.over30 ?? '—' : '—', sub: e.aged ? share(e.over30) : 'tracked from Dec 20, 2026' }) +
    kcard({ label: 'Linked to Jira', show: e.aged ? e.jira ?? '—' : '—', sub: e.aged ? share(e.jira) : 'tracked from Dec 20, 2026',
      info: 'Open or snoozed cases with a link in the Jira ticket field. The dashboard cannot read the ticket status in Jira, so this does not mean the case is blocked by R&D.' });
}

/**
 * Month-end backlog, one bar per month, split into cases waiting on R&D
 * (a Jira ticket) and the rest, with the total on top. The split comes
 * from the nightly age check, which starts Dec 20, 2026; months before
 * that show the total alone.
 */
function backlogByMonth() {
  const keys = Object.keys(BACKLOG).filter(k => BACKLOG[k]?.daily?.length).sort();
  const rows = keys.map(k => {
    const e = backlogEnd(k);
    return { key: k, total: e.total, date: e.date, jira: e.aged && e.jira != null ? Math.min(e.jira, e.total) : null };
  });
  return rows;
}

function renderBacklogMonthChart() {
  const rows = backlogByMonth();
  if (!rows.length) return;
  const label = k => shortMonth(k);
  const split = rows.some(r => r.jira != null);
  const stacks = [
    { label: 'No Jira link', data: rows.map(r => (r.jira != null ? r.total - r.jira : null)), color: C.accent },
    { label: 'Linked to Jira', data: rows.map(r => r.jira), color: C.accent300 },
    { label: 'Total (Jira link not recorded)', data: rows.map(r => (r.jira == null ? r.total : null)), color: C.n700 }
  ].filter(st => st.data.some(v => v != null));
  charts.buildStackBars('blMonth', el('blMonthChart'), rows.map(r => label(r.key)), stacks,
    { keys: rows.map(r => r.key), totals: rows.map(r => r.total) });
  const last = rows[rows.length - 1];
  el('blMonthNote').textContent = `cases at month end · ${label(rows[0].key)}–${label(last.key)}`;
  el('blMonthFoot').textContent = (split
    ? 'Open and snoozed cases at the end of each month. The Jira split comes from the nightly age check, which starts Dec 20, 2026, so earlier months show the total only. A Jira link does not say whether the ticket is still open in Jira.'
    : 'Open and snoozed cases on the last day of each month.') +
    (last.date.slice(8) !== String(new Date(+last.key.slice(0, 4), +last.key.slice(5, 7), 0).getDate())
      ? ` ${label(last.key)} is as of ${fmtDay(last.date)}.` : '');
}

// ---------------- backlog age ----------------
function renderAging(key, ending) {
  const snaps = (EXTRA.aging || []).filter(a => a.date.slice(0, 7) === key);
  const a = snaps[snaps.length - 1];
  if (!a) {
    el('agingTiles').innerHTML = '';
    el('agingNote').textContent = (EXTRA.aging || []).length
      ? 'Backlog age is tracked from Dec 20, 2026.'
      : 'Backlog age tracking starts with the next nightly run.';
    return;
  }
  const share = n => (a.total ? `${Math.round(n / a.total * 100)}% of ${a.total} cases` : '');
  el('agingTiles').innerHTML =
    ui.tile('Older than 7 days', a.over7 ?? '—', '', share(a.over7)) +
    ui.tile('Older than 30 days', a.over30 ?? '—', '', share(a.over30)) +
    ui.tile('Linked to Jira', a.jira ?? '—', '', 'Jira status not checked', 'Open or snoozed cases with a link in the Jira ticket field.');
  // The age check and the backlog snapshot come from two nightly runs at
  // different times, so a case can open or close in between.
  el('agingNote').textContent = `Every figure here comes from one check of Intercom at the end of ${fmtDay(a.date)}: ${a.total} open and snoozed cases, median age ${a.medianAge} days.`;
}

// ---------------- overview ----------------
/**
 * One row per KPI with its target and a status. Close means within 15%
 * of the target; further away is off target. Rows without an agreed
 * target show the figure and no status.
 */
function kpiStatus(v, target, dir) {
  if (v == null || target == null) return null;
  if (dir === 'le') return v <= target ? 'ok' : v <= target * 1.15 ? 'close' : 'off';
  return v >= target ? 'ok' : v >= target * 0.85 ? 'close' : 'off';
}
const STATUS = {
  ok: { text: 'On target', color: () => C.ok },
  close: { text: 'Close', color: () => C.warn },
  off: { text: 'Off target', color: () => C.bad }
};

// Inline sparkline for a KPI card: the last 12 months, the month in
// progress drawn dashed, an optional dashed target line.
function spark(keys, vals, { target = null, w = 112, h = 36 } = {}) {
  const pts = keys.map((k, i) => ({ k, v: vals[i] })).slice(-12);
  const ok = pts.filter(p => p.v != null);
  if (ok.length < 2) return '';
  const all = ok.map(p => p.v).concat(target != null ? [target] : []);
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = 4;
  const X = i => pad + i * (w - 2 * pad) / (pts.length - 1);
  const Y = v => h - pad - (v - lo) / (hi - lo) * (h - 2 * pad);
  const seg = [];
  let prev = null;
  pts.forEach((p, i) => {
    if (p.v == null) { prev = null; return; }
    if (prev) seg.push(`<line x1="${X(prev.i).toFixed(1)}" y1="${Y(prev.v).toFixed(1)}" x2="${X(i).toFixed(1)}" y2="${Y(p.v).toFixed(1)}"${p.k === MTD_KEY ? ' stroke-dasharray="3 3"' : ''}/>`);
    prev = { i, v: p.v };
  });
  const last = pts.length - 1 - [...pts].reverse().findIndex(p => p.v != null);
  const tl = target != null ? `<line class="spark__t" x1="${pad}" x2="${w - pad}" y1="${Y(target).toFixed(1)}" y2="${Y(target).toFixed(1)}"/>` : '';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${tl}<g class="spark__l">${seg.join('')}</g><circle cx="${X(last).toFixed(1)}" cy="${Y(pts[last].v).toFixed(1)}" r="2.6"/></svg>`;
}

/**
 * Change chip: arrow and amount. The status badge on the card carries the
 * judgment, so the chip is grey unless the metric itself is off target (red)
 * or close to target (amber). Volume figures never pass a status.
 */
/** Inline change text with the same colour rule as the chip. */
function statusDelta(curr, prev, fmt, label, status) {
  if (curr == null || prev == null) return '';
  const d = curr - prev;
  const color = status === 'off' ? C.bad : status === 'close' ? C.warn : C.text2;
  return `<span class="delta" style="color:${color}">${Math.abs(d) < 1e-9 ? '→' : d > 0 ? '↑' : '↓'} ${fmt(Math.abs(d))} ${label}</span>`;
}
const chipClass = status => (status === 'off' ? 'chip--bad' : status === 'close' ? 'chip--warn' : 'chip--flat');
function chip(curr, prev, fmt, { neutral = false, status = null } = {}) {
  if (curr == null || prev == null) return '';
  const d = curr - prev;
  const flat = Math.abs(d) < 1e-9;
  const cls = flat || neutral ? 'chip--flat' : chipClass(status);
  return `<span class="chip ${cls}">${flat ? '→' : d > 0 ? '↑' : '↓'} ${fmt(Math.abs(d))}</span>`;
}

// Replaced by the layout below; removed when the preview is promoted.
function renderOverviewCards() {
  const T = GOALS.trends;
  const mk = currentMonth().key;
  const d = DATA[mk];
  const oi = OPS_DATA.months.indexOf(mk);
  const OK = OPS_DATA.months.slice(0, oi + 1);
  const om = OPS_DATA.metrics;
  const ops = k => (oi >= 0 ? om[k][oi] : null);
  const opsPrev = k => (oi > 0 ? om[k][oi - 1] : null);
  const opsSeries = k => om[k].slice(0, oi + 1);
  const exSeries = f => OK.map(k => { const z = extraFor(k); return z ? f(z) : null; });
  const x = extraFor(mk);
  const sw = sameWindow(mk);
  const prevName = oi > 0 ? OPS_DATA.labels[oi - 1].split(' ')[0] : '';
  const vsPrev = prevName ? 'vs ' + prevName : '';
  const vsWin = sw ? sw.label : vsPrev;
  const bl = state.backlog;
  const c90 = EXTRA.csat90 && EXTRA.csat90[mk];
  const prevD = state.monthIdx > 0 ? DATA[MONTHS[state.monthIdx - 1].key] : null;
  const csatKeys = MONTHS.slice(0, state.monthIdx + 1).map(m => m.key);
  const endBacklog = OK.map(k => { const b = BACKLOG[k]; if (!b || !b.daily || !b.daily.length) return null; return [...b.daily].sort((a, z) => a.date.localeCompare(z.date)).pop().total; });
  const pts1 = v => v.toFixed(1) + ' pts';

  el('ovMonth') && (el('ovMonth').textContent = d ? d.label : '');
  el('ovNote').textContent = mk === MTD_KEY && sw
    ? `${d.label.split(' ')[0]} is in progress: figures cover ${sw.label.slice(3).replace(/^\w+/, d.label.split(' ')[0])}, and changes compare them with the same days of ${prevName}. Small lines show the last 12 months.`
    : `Figures for the full month of ${d ? d.label : mk}. Small lines show the last 12 months.`;

  const cards = [
    { name: 'CSAT', v: d ? d.csat : null, show: d ? d.csat + '<small>%</small>' : '—',
      target: GOALS.csat, dir: 'ge', tgt: `target ≥ ${GOALS.csat}%`,
      sub: d ? `${d.total} ratings` + (c90 && c90.csat != null ? ` · 90-day ${c90.csat}%` : '') : '',
      chip: d && prevD ? chip(d.csat, prevD.csat, pts1) : '', vs: prevD ? 'vs ' + prevD.label.split(' ')[0] : '',
      spark: spark(csatKeys, csatKeys.map(k => DATA[k] ? DATA[k].csat : null), { target: GOALS.csat }) },
    { name: 'First response', v: ops('frt'), show: fmtMinutes(ops('frt')), target: T.frtMinutes, dir: 'le', tgt: `median · target ≤ ${T.frtMinutes} min`,
      chip: chip(ops('frt'), sw && sw.frt != null ? sw.frt : opsPrev('frt'), fmtMinSec, { lowerIsBetter: true }), vs: sw && sw.frt != null ? vsWin : vsPrev,
      spark: spark(OK, opsSeries('frt'), { target: T.frtMinutes }) },
    { name: 'Resolution time', v: ops('resTime'), show: fmtHours(ops('resTime')), target: T.resolutionHours, dir: 'le', tgt: `median · target ≤ ${T.resolutionHours}h`,
      chip: chip(ops('resTime'), sw && sw.resTime != null ? sw.resTime : opsPrev('resTime'), fmtHoursShort, { lowerIsBetter: true }), vs: sw && sw.resTime != null ? vsWin : vsPrev,
      spark: spark(OK, opsSeries('resTime'), { target: T.resolutionHours }) },
    { name: 'Backlog', v: bl ? bl.ending.total : null, show: bl ? String(bl.ending.total) : '—', target: T.backlog, dir: 'le', tgt: `open and snoozed · target ≤ ${T.backlog}`,
      chip: bl && bl.prevEnding ? chip(bl.ending.total, bl.prevEnding.total, v => String(v), { lowerIsBetter: true }) : '', vs: bl && bl.prevEnding ? 'vs end of ' + (bl.prevMonthLabel || '').split(' ')[0] : '',
      spark: spark(OK, endBacklog, { target: T.backlog }) },
    { name: 'Reopen rate', v: ops('reopenRate'), show: ops('reopenRate') != null ? ops('reopenRate').toFixed(1) + '<small>%</small>' : '—', target: T.reopenRate, dir: 'le', tgt: `of new cases · target ≤ ${T.reopenRate}%`,
      chip: chip(ops('reopenRate'), opsPrev('reopenRate'), pts1, { lowerIsBetter: true }), vs: vsPrev,
      spark: spark(OK, opsSeries('reopenRate'), { target: T.reopenRate }) },
    { name: 'Survey response', v: ops('responseRate'), show: ops('responseRate') != null ? ops('responseRate') + '<small>%</small>' : '—', target: T.surveyResponse, dir: 'ge', tgt: `surveys answered · target ≥ ${T.surveyResponse}%`,
      chip: chip(ops('responseRate'), opsPrev('responseRate'), pts1), vs: vsPrev,
      spark: spark(OK, opsSeries('responseRate'), { target: T.surveyResponse }) },
    { name: 'Resolution · P90', v: null, show: x && x.resP90 != null ? fmtDur(x.resP90) : '—', tgt: 'slow end: 9 in 10 closed cases were faster',
      chip: x && x.resP90 != null && oi > 0 && extraFor(OPS_DATA.months[oi - 1]) ? chip(x.resP90 / 24, extraFor(OPS_DATA.months[oi - 1]).resP90 / 24, v => (Math.round(v * 10) / 10) + 'd', { lowerIsBetter: true }) : '', vs: vsPrev,
      spark: spark(OK, exSeries(z => (z.resP90 == null ? null : z.resP90 / 24))) },
    { name: 'On-air first response', v: null, show: x && x.onairFrt != null ? fmtMinutes(x.onairFrt) : '—',
      tgt: x && x.onairCases != null ? `${x.onairCases} live-broadcast case${x.onairCases === 1 ? '' : 's'} · median` : 'live broadcasts',
      chip: '', vs: '', spark: '' }
  ];
  for (const c of cards) c.st = kpiStatus(c.v, c.target, c.dir);

  el('ovCards').innerHTML = cards.map(c => `
    <article class="kpi${c.st ? ' kpi--' + c.st : ''}">
      <div class="kpi__top">
        <span class="kpi__label">${c.name}</span>
        ${c.st ? `<span class="kpi__st"><i></i>${STATUS[c.st].text}</span>` : '<span class="kpi__st kpi__st--none">no target</span>'}
      </div>
      <div class="kpi__mid"><span class="kpi__val">${c.show}</span>${c.spark}</div>
      <div class="kpi__foot">${c.chip}${c.vs ? `<span class="kpi__vs">${c.vs}</span>` : ''}</div>
      <div class="kpi__tgt">${c.tgt}${c.sub ? ` · ${c.sub}` : ''}</div>
    </article>`).join('');

  // ---- Fin highlight ----
  if (x && x.finParticipated) {
    const n = x.finParticipated, solo = x.finOnlyClosed ?? 0, r = Math.round(solo / n * 100);
    const px = oi > 0 ? extraFor(OPS_DATA.months[oi - 1]) : null;
    const pr = px && px.finParticipated ? Math.round((px.finOnlyClosed ?? 0) / px.finParticipated * 100) : null;
    const move = pr == null ? '' : r === pr ? `Same as ${prevName}` : `${r > pr ? 'Up' : 'Down'} ${Math.abs(r - pr)} point${Math.abs(r - pr) === 1 ? '' : 's'} from ${prevName}`;
    const fcsat = EXTRA.finCsat && EXTRA.finCsat[mk];
    const dots = Array.from({ length: n }, (_, i) => `<i${i < solo ? ' class="on"' : ''}></i>`).join('');
    const split = x.finHumanReplied != null && x.finOpenNoHuman != null;
    el('ovFin').innerHTML = `
      <div class="ovfin__head"><span class="ovfin__title">Fin AI</span><span class="ovfin__in">in ${Math.round(n / ops('newCases') * 100)}% of new cases</span></div>
      <p class="ovfin__lead">${solo} of ${n} Fin conversations needed no teammate.</p>
      <div class="ovfin__big"><span>${r}<small>%</small></span><span class="ovfin__cap">resolved with no human${move ? `<br><em>${move}</em>` : ''}</span></div>
      <div class="ovfin__dots" aria-hidden="true">${dots}</div>
      <div class="ovfin__rows">
        ${split
          ? `<div><span>Closed with no teammate reply</span><b>${solo}</b></div>
             <div><span>A teammate replied</span><b>${x.finHumanReplied}</b></div>
             <div><span>Still open, no reply yet</span><b>${x.finOpenNoHuman}</b></div>`
          : `<div><span>Handed to the team (Intercom)</span><b>${x.finEscalated ?? '—'}</b></div>
             <div><span>Marked resolved by Intercom</span><b>${x.finResolved ?? '—'}</b></div>`}
        <div><span>Fin CSAT</span><b>${fcsat && fcsat.csat != null ? fcsat.csat + '%' : '—'} <small>${fcsat ? fcsat.rated : 0} rating${fcsat && fcsat.rated === 1 ? '' : 's'}</small></b></div>
      </div>
      ${split ? '' : `<p class="ovfin__note">Intercom's two labels overlap, so they don't add up to ${n}.</p>`}`;
  } else {
    el('ovFin').innerHTML = '<div class="ovfin__head"><span class="ovfin__title">Fin AI</span></div><p class="ovfin__lead">Fin activity for this month is not available yet.</p>';
  }

  // ---- case volume ----
  const nv = om.newCases, cl = om.closedConv;
  const vk = OK.slice(-12), vi0 = OK.length - vk.length;
  const vmax = Math.max(...vk.map((_, j) => Math.max(nv[vi0 + j] || 0, cl[vi0 + j] || 0)), 1);
  el('ovVolume').innerHTML = `
    <div class="panel__head"><h2 class="panel__title">Case volume</h2><span class="panel__note">new and closed · 12 months</span></div>
    <div class="ovvol__nums">
      <div><span class="ovvol__n">${ops('newCases') ?? '—'}</span><span class="ovvol__l">new</span>${chip(ops('newCases'), sw && sw.newCases != null ? sw.newCases : opsPrev('newCases'), v => String(v), { neutral: true })}</div>
      <div><span class="ovvol__n">${ops('closedConv') ?? '—'}</span><span class="ovvol__l">closed</span>${chip(ops('closedConv'), sw && sw.closed != null ? sw.closed : opsPrev('closedConv'), v => String(v), { neutral: true })}</div>
    </div>
    <div class="ovvol__bars">${vk.map((k, j) => {
      const a = nv[vi0 + j] || 0, b = cl[vi0 + j] || 0;
      return `<div class="ovvol__col${k === MTD_KEY ? ' ovvol__col--mtd' : ''}${k === mk ? ' ovvol__col--cur' : ''}" title="${OPS_DATA.labels[vi0 + j]}: ${a} new, ${b} closed">
        <i class="n" style="height:${(a / vmax * 100).toFixed(1)}%"></i><i class="c" style="height:${(b / vmax * 100).toFixed(1)}%"></i>
        <span>${OPS_DATA.labels[vi0 + j].slice(0, 1)}</span></div>`;
    }).join('')}</div>
    <div class="ovvol__key"><span><i class="n"></i>New</span><span><i class="c"></i>Closed</span>${sw ? `<span class="ovvol__mtd">${vsWin.replace('vs ', 'changes vs ')}</span>` : ''}</div>`;

  // ---- backlog age ----
  const ag = (EXTRA.aging || []).filter(a => a.date.slice(0, 7) === mk).pop();
  if (ag && ag.total) {
    const young = ag.total - ag.over7, mid = ag.over7 - ag.over30, old = ag.over30;
    const w = v => (v / ag.total * 100).toFixed(1) + '%';
    el('ovAge').innerHTML = `
      <div class="panel__head"><h2 class="panel__title">Backlog age</h2><span class="panel__note">${fmtDay(ag.date)}</span></div>
      <div class="ovage__big"><span>${ag.medianAge}<small> days</small></span><span class="ovage__cap">median age of ${ag.total} open and snoozed cases</span></div>
      <div class="ovage__bar"><i class="y" style="width:${w(young)}"></i><i class="m" style="width:${w(mid)}"></i><i class="o" style="width:${w(old)}"></i></div>
      <div class="ovage__rows">
        <div><span><i class="y"></i>Up to 7 days</span><b>${young}</b></div>
        <div><span><i class="m"></i>8 to 30 days</span><b>${mid}</b></div>
        <div><span><i class="o"></i>Older than 30 days</span><b>${old}</b></div>
        <div><span>Waiting on a Jira ticket</span><b>${ag.jira}</b></div>
      </div>`;
  } else {
    el('ovAge').innerHTML = '<div class="panel__head"><h2 class="panel__title">Backlog age</h2></div><p class="remarks-empty">Daily age checks started on Dec 20, 2026.</p>';
  }

  // ---- plain sentences from the same numbers ----
  const good = [], bad = [];
  const by = nm => cards.find(c => c.name === nm);
  const csat = by('CSAT'), frt = by('First response'), res = by('Resolution time'),
        blr = by('Backlog'), ro = by('Reopen rate'), sv = by('Survey response');
  const strip = s => String(s).replace(/<[^>]+>/g, '');
  if (csat.st === 'ok') good.push(`CSAT is ${strip(csat.show)} from ${d.total} ratings, above the ${GOALS.csat}% target` + (c90 && c90.csat != null ? `; the 90-day CSAT is ${c90.csat}%.` : '.'));
  else if (csat.st) bad.push(`CSAT is ${strip(csat.show)} from ${d.total} ratings, below the ${GOALS.csat}% target.`);
  if (frt.st === 'ok') good.push(`Median first response is ${frt.show}, under the ${T.frtMinutes}-minute target.`);
  else if (frt.st) bad.push(`Median first response is ${frt.show}, above the ${T.frtMinutes}-minute target.`);
  if (res.st === 'ok') good.push(`Median resolution time is ${res.show}, within the ${T.resolutionHours}-hour target.`);
  else if (res.st) bad.push(`Median resolution time is ${res.show}, over the ${T.resolutionHours}-hour target.`);
  if (blr.st === 'ok') good.push(`Backlog is ${blr.show} cases, within the target of ${T.backlog}.`);
  else if (blr.st) bad.push(`Backlog is ${blr.show} cases, ${blr.v - T.backlog} over the target of ${T.backlog}` +
    (bl && bl.prevEnding ? `, up from ${bl.prevEnding.total} at the end of ${(bl.prevMonthLabel || '').split(' ')[0]}.` : '.'));
  if (ro.st === 'ok') good.push(`Reopen rate is ${strip(ro.show)}, within the ${T.reopenRate}% target.`);
  else if (ro.st) bad.push(`Reopen rate is ${strip(ro.show)}, ${(ro.v - T.reopenRate).toFixed(1)} points over the ${T.reopenRate}% target.`);
  if (sv.st === 'ok') good.push(`${strip(sv.show)} of surveys were answered, above the ${T.surveyResponse}% target.`);
  else if (sv.st) bad.push(`${strip(sv.show)} of surveys were answered, ${(T.surveyResponse - sv.v).toFixed(1)} points under the ${T.surveyResponse}% target.`);
  if (x && x.onairCases) {
    const line = `${x.onairCases} on-air case${x.onairCases === 1 ? '' : 's'}, with a median first response of ${fmtMinutes(x.onairFrt)}.`;
    (x.onairFrt != null && x.onairFrt <= T.frtMinutes ? good : bad).push(line);
  }
  if (x && x.resP90 != null && x.resP90 > 7 * 24) bad.push(`P90 resolution is ${fmtDur(x.resP90)}: the slowest 1 in 10 closed cases took longer than that.`);
  if (ag && ag.over30) bad.push(`${ag.over30} open case${ag.over30 === 1 ? ' is' : 's are'} older than 30 days, and ${ag.jira} wait on a Jira ticket.`);

  el('ovGood').innerHTML = (good.length ? good : ['Nothing on target this month yet.']).map(t => `<li><span>${t}</span></li>`).join('');
  el('ovBad').innerHTML = (bad.length ? bad : ['Nothing off target this month.']).map(t => `<li><span>${t}</span></li>`).join('');
}

// Earlier layout; removed when the preview is promoted.
function renderOverviewV3() {
  const T = GOALS.trends;
  const mk = currentMonth().key;
  const d = DATA[mk];
  const oi = OPS_DATA.months.indexOf(mk);
  const om = OPS_DATA.metrics;
  const ops = k => (oi >= 0 ? om[k][oi] : null);
  const opsPrev = k => (oi > 0 ? om[k][oi - 1] : null);
  const x = extraFor(mk);
  const sw = sameWindow(mk);
  const prevName = oi > 0 ? OPS_DATA.labels[oi - 1].split(' ')[0] : '';
  const vsPrev = prevName ? 'vs ' + prevName : '';
  const bl = state.backlog;
  const c90 = EXTRA.csat90 && EXTRA.csat90[mk];
  const prevD = state.monthIdx > 0 ? DATA[MONTHS[state.monthIdx - 1].key] : null;
  const ag = (EXTRA.aging || []).filter(a => a.date.slice(0, 7) === mk).pop();
  const pts1 = v => v.toFixed(1) + ' pts';
  const pct0 = (a, b) => (a != null && b ? Math.round(a / b * 100) : null);
  const isMtd = mk === MTD_KEY && sw;

  el('ovPeriod').textContent = d ? d.label + (isMtd ? ' MTD' : '') : mk;

  // ---- four headline KPIs ----
  const kpis = [
    { key: 'csat', label: 'Customer satisfaction', v: d ? d.csat : null, show: d ? d.csat + '%' : '—', target: GOALS.csat, dir: 'ge',
      sub: (c90 && c90.csat != null ? `90-day CSAT: ${c90.csat}% (${c90.rated} ratings)` : '') + (d ? ` · this month: ${d.total} rating${d.total === 1 ? '' : 's'}` : ''),
      chg: d && prevD ? chip(d.csat, prevD.csat, pts1) : '', vs: prevD ? 'vs ' + prevD.label.split(' ')[0] : '' },
    { key: 'frt', label: 'First response', v: ops('frt'), show: fmtMinutes(ops('frt')), target: T.frtMinutes, dir: 'le',
      sub: `Median · target ≤ ${T.frtMinutes} min`,
      chg: chip(ops('frt'), sw && sw.frt != null ? sw.frt : opsPrev('frt'), fmtMinSec, { lowerIsBetter: true }), vs: sw && sw.frt != null ? sw.label : vsPrev },
    { key: 'res', label: 'Resolution time', v: ops('resTime'), show: fmtHours(ops('resTime')), target: T.resolutionHours, dir: 'le',
      sub: `Median · target ≤ ${T.resolutionHours}h`,
      chg: chip(ops('resTime'), sw && sw.resTime != null ? sw.resTime : opsPrev('resTime'), fmtHoursShort, { lowerIsBetter: true }), vs: sw && sw.resTime != null ? sw.label : vsPrev },
    { key: 'reopen', label: 'Reopen rate', v: ops('reopenRate'), show: ops('reopenRate') != null ? ops('reopenRate').toFixed(1) + '%' : '—', target: T.reopenRate, dir: 'le',
      sub: `Target ≤ ${T.reopenRate}% · definition to validate`,
      chg: chip(ops('reopenRate'), opsPrev('reopenRate'), pts1, { lowerIsBetter: true }), vs: vsPrev }
  ];
  for (const k of kpis) k.st = kpiStatus(k.v, k.target, k.dir);

  el('ovKpis').innerHTML = kpis.map(k => `
    <article class="okpi${k.st ? ' okpi--' + k.st : ''}">
      <div class="okpi__label">${k.label}</div>
      <div class="okpi__val">${k.show}</div>
      <div class="okpi__sub">${k.sub}</div>
      ${k.chg ? `<div class="okpi__chg">${k.chg}<span>${k.vs}</span></div>` : ''}
    </article>`).join('');

  // ---- overall status line ----
  const old7 = ag && ag.total ? ag.over7 / ag.total : null;
  const NAMES = { csat: 'customer satisfaction', frt: 'response speed', res: 'resolution time', reopen: 'the reopen rate' };
  const good = kpis.filter(k => k.st === 'ok').map(k => NAMES[k.key]);
  const bad = kpis.filter(k => k.st === 'off' || k.st === 'close').map(k => NAMES[k.key]);
  if (old7 != null && old7 > 0.5) bad.push('backlog aging');
  const anyOff = kpis.some(k => k.st === 'off') || (old7 != null && old7 > 0.5);
  const list = a => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const level = anyOff ? 'off' : bad.length ? 'close' : 'ok';
  const title = { off: 'Operational performance needs attention', close: 'Mostly on track, with items to watch', ok: 'Operational performance is on track' }[level];
  let line = '';
  if (good.length && bad.length) line = `${cap(list(good))} ${good.length > 1 ? 'remain' : 'remains'} within target, but ${list(bad)} ${bad.length > 1 ? 'need' : 'needs'} investigation.`;
  else if (good.length) line = `${cap(list(good))} ${good.length > 1 ? 'are' : 'is'} within target.`;
  else if (bad.length) line = `${cap(list(bad))} ${bad.length > 1 ? 'need' : 'needs'} investigation.`;
  el('ovStatus').className = 'ovs ovs--' + level;
  el('ovStatus').innerHTML = `<div class="ovs__title"><i aria-hidden="true">${level === 'ok' ? '✓' : '!'}</i>${title}</div><p class="ovs__line">${line}</p>`;

  // ---- live broadcast ----
  const onTracked = (EXTRA.months && Object.keys(EXTRA.months).some(k => k <= mk && (EXTRA.months[k].onairCases || 0) > 0));
  el('ovLive').innerHTML = `
    <div class="ovp__title ovp__title--accent">Live broadcast performance</div>
    <div class="ovgrid ovgrid--4">
      <div><span class="ovn">${x && x.onairCases != null ? x.onairCases : '—'}</span><span class="ovl">On-air incidents</span></div>
      <div><span class="ovn">${x && x.onairFrt != null ? fmtMinutes(x.onairFrt) : '—'}</span><span class="ovl">Median first response</span></div>
      <div class="ovmute"><span class="ovn">Not tracked</span><span class="ovl">Time to mitigation</span></div>
      <div class="ovmute"><span class="ovn">Not available</span><span class="ovl">Critical SLA compliance</span></div>
    </div>
    <p class="ovp__foot">${onTracked ? 'On-air incidents are conversations tagged On-air in Intercom (tag in use since Nov 2026).' : 'The On-air tag is in use since Nov 2026.'} Mitigation and SLA are not recorded in Intercom yet.</p>`;

  // ---- backlog health ----
  if (ag && ag.total) {
    const young = ag.total - ag.over7, mid = ag.over7 - ag.over30, older = ag.over30;
    const w = v => (v / ag.total * 100).toFixed(1) + '%';
    const volSt = bl ? kpiStatus(bl.ending.total, T.backlog, 'le') : null;
    el('ovBacklog').innerHTML = `
      <div class="ovp__title">Backlog health</div>
      <div class="ovgrid ovgrid--3">
        <div><span class="ovn">${ag.total}</span><span class="ovl">Pending cases</span></div>
        <div class="${old7 > 0.5 ? 'ovwarn' : ''}"><span class="ovn">${pct0(ag.over7, ag.total)}%</span><span class="ovl">Older than 7 days</span></div>
        <div class="${ag.jira / ag.total > 0.3 ? 'ovwarn' : ''}"><span class="ovn">${pct0(ag.jira, ag.total)}%</span><span class="ovl">With Jira ticket</span></div>
      </div>
      <div class="ovbar" aria-hidden="true"><i class="y" style="width:${w(young)}"></i><i class="m" style="width:${w(mid)}"></i><i class="o" style="width:${w(older)}"></i></div>
      <div class="ovkey"><span><i class="y"></i>0–7 days · ${young}</span><span><i class="m"></i>8–30 days · ${mid}</span><span><i class="o"></i>Over 30 days · ${older}</span></div>
      <p class="ovp__foot">Open and snoozed cases on ${fmtDay(ag.date)}, median age ${ag.medianAge} days.${bl ? ` Backlog volume ${bl.ending.total} against a target of ${T.backlog}${volSt ? ': ' + STATUS[volSt].text.toLowerCase() : ''}.` : ''}</p>`;
  } else {
    el('ovBacklog').innerHTML = `<div class="ovp__title">Backlog health</div>
      <p class="ovp__foot">Daily age checks start on Dec 20, 2026.${bl ? ` Month-end backlog: ${bl.ending.total} cases (target ≤ ${T.backlog}).` : ''}</p>`;
  }

  // ---- case throughput ----
  const finRes = x ? (x.finResolvedNoHuman ?? x.finOnlyClosed) : null;
  const finPct = x && x.finParticipated ? pct0(finRes, x.finParticipated) : null;
  const weeks = (EXTRA.finWeekly || []).filter(w => w.week.slice(0, 7) <= mk).slice(-8);
  const wmax = 100;
  el('ovThroughput').innerHTML = `
    <div class="ovp__title">Case throughput</div>
    <div class="ovgrid ovgrid--3">
      <div><span class="ovn">${ops('newCases') ?? '—'}</span><span class="ovl">New cases</span>${chip(ops('newCases'), sw && sw.newCases != null ? sw.newCases : opsPrev('newCases'), v => String(v), { neutral: true })}</div>
      <div><span class="ovn">${ops('closedConv') ?? '—'}</span><span class="ovl">Closed cases</span>${chip(ops('closedConv'), sw && sw.closed != null ? sw.closed : opsPrev('closedConv'), v => String(v), { neutral: true })}</div>
      <div><span class="ovn">${finPct != null ? finPct + '%' : '—'}</span><span class="ovl">Fin resolved without human reply</span>${x && x.finParticipated ? `<span class="ovs2">${finRes} of ${x.finParticipated} Fin conversations</span>` : ''}</div>
    </div>
    ${weeks.length ? `<div class="ovwk">
      <div class="ovwk__head">Fin resolved without human reply, by week</div>
      <div class="ovwk__bars">${weeks.map(w => {
        const p = w.n ? Math.round(w.resolved / w.n * 100) : 0;
        return `<div class="ovwk__col${w.complete ? '' : ' ovwk__col--open'}" title="Week of ${fmtDay(w.week)}: ${w.resolved} of ${w.n}${w.complete ? '' : ' (week in progress)'}">
          <b>${w.n ? p + '%' : '–'}</b><i style="height:${Math.max(2, p / wmax * 100)}%"></i><span>${fmtDay(w.week)}</span></div>`;
      }).join('')}</div>
    </div>` : ''}
    <p class="ovp__foot">${sw ? `Changes compare with ${sw.label.slice(3)}. ` : ''}Fin counts a conversation as resolved when Intercom marks it Assumed or Confirmed and no teammate replied.</p>`;

  // ---- management priorities (static for now) ----
  const PRIORITIES = [
    { level: 'high', text: 'Investigate resolution delays' },
    { level: 'risk', text: 'Review aging cases and R&D dependencies' },
    { level: 'risk', text: 'Audit reopened conversations' }
  ];
  el('ovPriorities').innerHTML = `<div class="ovp__title">Management priorities</div>
    <ol class="ovpri">${PRIORITIES.map((p, i) => `<li class="ovpri--${p.level}"><span>${String(i + 1).padStart(2, '0')}</span>${p.text}</li>`).join('')}</ol>`;

  // ---- footer ----
  el('ovFoot').textContent = updateStamp().replace(/^Updated (.*?) · data through (.*)$/, 'Data through $2 · Intercom · Updated nightly ($1)');
}

/** Change chip with the relative change in brackets: "↑ 3h 38m (+41%)". */
function chipPct(curr, prev, fmt, opts = {}) {
  const c = chip(curr, prev, fmt, opts);
  if (!c || !prev) return c;
  const p = Math.round((curr - prev) / Math.abs(prev) * 100);
  return c.replace(/<\/span>$/, ` <small>(${p > 0 ? '+' : ''}${p}%)</small></span>`);
}

const ST_LABEL = { ok: 'On target', close: 'Close to target', off: 'Off target' };

function renderOverview() {
  const T = GOALS.trends;
  const mk = currentMonth().key;
  const d = DATA[mk];
  const oi = OPS_DATA.months.indexOf(mk);
  const om = OPS_DATA.metrics;
  const ops = k => (oi >= 0 ? om[k][oi] : null);
  const opsPrev = k => (oi > 0 ? om[k][oi - 1] : null);
  const OK = OPS_DATA.months.slice(0, oi + 1);
  const opsSeries = k => om[k].slice(0, oi + 1);
  const CK = MONTHS.slice(0, state.monthIdx + 1).map(m => m.key);
  const x = extraFor(mk);
  const sw = sameWindow(mk);
  const prevName = oi > 0 ? OPS_DATA.labels[oi - 1].split(' ')[0] : '';
  const vsPrev = prevName ? 'vs ' + prevName : '';
  const bl = state.backlog;
  const c90 = EXTRA.csat90 && EXTRA.csat90[mk];
  const prevD = state.monthIdx > 0 ? DATA[MONTHS[state.monthIdx - 1].key] : null;
  const ag = (EXTRA.aging || []).filter(a => a.date.slice(0, 7) === mk).pop();
  const pts1 = v => v.toFixed(1) + ' pts';
  const pct0 = (a, b) => (a != null && b ? Math.round(a / b * 100) : null);
  const isMtd = mk === MTD_KEY && sw;
  const wl = ops('newCases') != null && ops('reopened') != null ? ops('newCases') + ops('reopened') : null;

  el('ovPeriod').textContent = d ? d.label + (isMtd ? ' · month to date' : '') : mk;

  // ---- four headline KPIs ----
  const kpis = [
    { key: 'csat', label: 'Customer satisfaction', v: d ? d.csat : null, show: d ? d.csat + '%' : '—', target: GOALS.csat, dir: 'ge',
      sub: `Target ≥ ${GOALS.csat}%${d ? ` · ${d.total} rating${d.total === 1 ? '' : 's'} this month` : ''}`,
      sub2: c90 && c90.csat != null ? `90-day CSAT ${c90.csat}% · ${c90.rated} ratings` : '',
      chg: d && prevD ? chip(d.csat, prevD.csat, pts1, { status: kpiStatus(d.csat, GOALS.csat, 'ge') }) : '', vs: prevD ? 'vs ' + prevD.label.split(' ')[0] : '',
      spark: spark(CK, CK.map(k => (DATA[k] ? DATA[k].csat : null)), { target: GOALS.csat }) },
    { key: 'frt', label: 'First response', v: ops('frt'), show: fmtMinutes(ops('frt')), target: T.frtMinutes, dir: 'le',
      sub: `Median · target ≤ ${T.frtMinutes} min`,
      chg: chipPct(ops('frt'), sw && sw.frt != null ? sw.frt : opsPrev('frt'), fmtMinSec, { status: kpiStatus(ops('frt'), T.frtMinutes, 'le') }), vs: sw && sw.frt != null ? sw.label : vsPrev,
      spark: spark(OK, opsSeries('frt'), { target: T.frtMinutes }) },
    { key: 'res', label: 'Resolution time', v: ops('resTime'), show: fmtHours(ops('resTime')), target: T.resolutionHours, dir: 'le',
      sub: `Median · target ≤ ${T.resolutionHours}h`,
      chg: chipPct(ops('resTime'), sw && sw.resTime != null ? sw.resTime : opsPrev('resTime'), fmtHoursShort, { status: kpiStatus(ops('resTime'), T.resolutionHours, 'le') }), vs: sw && sw.resTime != null ? sw.label : vsPrev,
      spark: spark(OK, opsSeries('resTime'), { target: T.resolutionHours }) },
    { key: 'reopen', label: 'Reopen rate', v: ops('reopenRate'), show: ops('reopenRate') != null ? ops('reopenRate').toFixed(1) + '%' : '—', target: T.reopenRate, dir: 'le',
      sub: `Target ≤ ${T.reopenRate}%${wl ? ` · ${ops('reopened')} of ${wl} conversations` : ''}`,
      info: 'Reopened conversations ÷ (new cases + reopened conversations) in the month. A reopen can also be a follow-up in an existing chat, not only a failed resolution.',
      chg: chip(ops('reopenRate'), opsPrev('reopenRate'), pts1, { status: kpiStatus(ops('reopenRate'), T.reopenRate, 'le') }), vs: vsPrev,
      spark: spark(OK, opsSeries('reopenRate'), { target: T.reopenRate }) }
  ];
  for (const k of kpis) k.st = kpiStatus(k.v, k.target, k.dir);

  el('ovKpis').innerHTML = kpis.map(k => `
    <article class="okpi${k.st ? ' okpi--' + k.st : ''}">
      <div class="okpi__top"><span class="okpi__label">${k.label}${k.info ? ` <i class="okpi__info" tabindex="0" title="${k.info}" aria-label="${k.info}">i</i>` : ''}</span>${k.st ? `<span class="okpi__st">${ST_LABEL[k.st]}</span>` : ''}</div>
      <div class="okpi__val">${k.show}</div>
      <div class="okpi__sub">${k.sub}</div>
      ${k.sub2 ? `<div class="okpi__sub">${k.sub2}</div>` : ''}
      <div class="okpi__foot">${k.chg ? `<div class="okpi__chg">${k.chg}<span>${k.vs}</span></div>` : '<span></span>'}${k.spark}</div>
    </article>`).join('');

  // ---- overall status line ----
  const old7 = ag && ag.total ? ag.over7 / ag.total : null;
  const NAMES = { csat: 'customer satisfaction', frt: 'response speed', res: 'resolution time', reopen: 'the reopen rate' };
  const good = kpis.filter(k => k.st === 'ok').map(k => NAMES[k.key]);
  const off = kpis.filter(k => k.st === 'off').map(k => NAMES[k.key]);
  const close = kpis.filter(k => k.st === 'close').map(k => NAMES[k.key]);
  if (old7 != null && old7 > 0.5) off.push('backlog aging');
  const list = a => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const level = off.length ? 'off' : close.length ? 'close' : 'ok';
  const title = { off: 'Operational performance needs attention', close: 'Mostly on track, with items to watch', ok: 'Operational performance is on track' }[level];
  const parts = [];
  if (good.length) parts.push(`${cap(list(good))} ${good.length > 1 ? 'are' : 'is'} within target.`);
  if (off.length) parts.push(`${cap(list(off))} ${off.length > 1 ? 'need' : 'needs'} investigation${close.length ? `, and ${list(close)} ${close.length > 1 ? 'are' : 'is'} close to the limit` : ''}.`);
  else if (close.length) parts.push(`${cap(list(close))} ${close.length > 1 ? 'are' : 'is'} close to the limit.`);
  el('ovStatus').className = 'ovs ovs--' + level;
  el('ovStatus').innerHTML = `<div class="ovs__title"><i aria-hidden="true">${level === 'ok' ? '✓' : '!'}</i>${title}</div><p class="ovs__line">${parts.join(' ')}</p>`;

  // ---- live broadcast ----
  const fmtSec = v => {
    if (v == null) return '—';
    const t = Math.round(v);
    if (t < 60) return t + 's';
    if (t < 3600) return Math.floor(t / 60) + 'm ' + String(t % 60).padStart(2, '0') + 's';
    return Math.floor(t / 3600) + 'h ' + Math.round((t % 3600) / 60) + 'm';
  };
  const onDay = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const onN = x && x.onairCases != null ? x.onairCases : null;
  const onList = x && Array.isArray(x.onairList) ? x.onairList : null;
  const onMet = onList ? onList.filter(c => c.met === true).length : null;
  const onCo = onList ? onList.some(c => c.company) : false;
  const onRows = onList && onList.length
    ? `<div class="ovtbl${onCo ? '' : ' ovtbl--noco'}" role="table" aria-label="On-air cases">
        <div class="ovtbl__row ovtbl__head" role="row"><span role="columnheader">Date</span>${onCo ? '<span role="columnheader">Company</span>' : ''}<span role="columnheader">First response</span><span role="columnheader">5-min target</span></div>
        ${onList.map(c => `<div class="ovtbl__row" role="row"><span role="cell" class="ovtbl__num">${onDay(c.created)}</span>${onCo ? `<span role="cell" class="ovtbl__co">${esc(c.company || 'No company')}</span>` : ''}<span role="cell" class="ovtbl__num">${fmtSec(c.frtSec)}</span><span role="cell">${c.met === true ? '<b class="ovtag ovtag--ok">Met</b>' : c.met === false ? '<b class="ovtag ovtag--bad">Missed</b>' : '<b class="ovtag">No reply</b>'}</span></div>`).join('')}
      </div>`
    : `<p class="ovtbl__empty">${onList ? 'No On-air cases this month.' : 'Case list available from Nov 2026.'}</p>`;
  el('ovLive').innerHTML = `
    <div class="ovp__title ovp__title--accent">Live broadcast performance</div>
    <div class="ovlive__top"><span class="ovn">${onN != null ? onN : '—'}</span><span class="ovl">On-air cases${onList && onList.length ? ` · ${onMet} of ${onList.length} answered within 5 min` : ''}</span></div>
    ${onRows}
    <p class="ovp__foot">Conversations tagged On-air in Intercom, including ones the team opened. The 5-minute target uses the time to the first teammate reply.${onCo ? " Company is the customer's company in Intercom." : ''}</p>`;

  // ---- backlog health ----
  if (ag && ag.total) {
    const young = ag.total - ag.over7, mid = ag.over7 - ag.over30, older = ag.over30;
    const w = v => (v / ag.total * 100).toFixed(1) + '%';
    const volSt = bl ? kpiStatus(bl.ending.total, T.backlog, 'le') : null;
    el('ovBacklog').innerHTML = `
      <div class="ovp__title">Backlog health</div>
      <div class="ovgrid ovgrid--3">
        <div><span class="ovn">${ag.total}</span><span class="ovl">Pending cases</span></div>
        <div class="${old7 > 0.5 ? 'ovwarn' : ''}"><span class="ovn">${pct0(ag.over7, ag.total)}%</span><span class="ovl">Older than 7 days (${ag.over7})</span></div>
        <div class="${ag.jira / ag.total > 0.3 ? 'ovwarn' : ''}"><span class="ovn">${pct0(ag.jira, ag.total)}%</span><span class="ovl">With Jira ticket (${ag.jira})</span></div>
      </div>
      <div class="ovbar" aria-hidden="true"><i class="y" style="width:${w(young)}"></i><i class="m" style="width:${w(mid)}"></i><i class="o" style="width:${w(older)}"></i></div>
      <div class="ovkey"><span><i class="y"></i>0–7 days · ${young}</span><span><i class="m"></i>8–30 days · ${mid}</span><span><i class="o"></i>Over 30 days · ${older}</span></div>
      <p class="ovp__foot">Open and snoozed cases on ${fmtDay(ag.date)}, median age ${ag.medianAge} days.${bl ? ` Backlog volume ${bl.ending.total} against a target of ${T.backlog}${volSt ? ': ' + ST_LABEL[volSt].toLowerCase() : ''}.` : ''}</p>`;
  } else {
    el('ovBacklog').innerHTML = `<div class="ovp__title">Backlog health</div>
      <p class="ovp__foot">Daily age checks start on Dec 20, 2026.${bl ? ` Month-end backlog: ${bl.ending.total} cases (target ≤ ${T.backlog}).` : ''}</p>`;
  }

  // ---- case throughput ----
  const finRes = x ? (x.finResolvedNoHuman ?? x.finOnlyClosed) : null;
  const finPct = x && x.finParticipated ? pct0(finRes, x.finParticipated) : null;
  const finUse = x && x.finParticipated && ops('newCases') ? pct0(x.finParticipated, ops('newCases')) : null;
  el('ovThroughput').innerHTML = `
    <div class="ovp__title">Case throughput</div>
    <div class="ovgrid ovgrid--4">
      <div><span class="ovn">${ops('newCases') ?? '—'}</span><span class="ovl">New cases</span>${chipPct(ops('newCases'), sw && sw.newCases != null ? sw.newCases : opsPrev('newCases'), v => String(v), { neutral: true })}</div>
      <div><span class="ovn">${ops('closedConv') ?? '—'}</span><span class="ovl">Closed cases</span>${chipPct(ops('closedConv'), sw && sw.closed != null ? sw.closed : opsPrev('closedConv'), v => String(v), { neutral: true })}</div>
      <div><span class="ovn">${finUse != null ? finUse + '%' : '—'}</span><span class="ovl">New cases where Fin took part</span>${x && x.finParticipated ? `<span class="ovs2">${x.finParticipated} of ${ops('newCases')}</span>` : ''}</div>
      <div><span class="ovn">${finPct != null ? finPct + '%' : '—'}</span><span class="ovl">Fin resolved without human reply</span>${x && x.finParticipated ? `<span class="ovs2">${finRes} of ${x.finParticipated} Fin conversations</span>` : ''}</div>
    </div>
    <p class="ovp__foot">${sw ? `Changes compare with ${sw.label.slice(3)}. ` : ''}Fin counts as resolved when Intercom marks the conversation Assumed or Confirmed and no teammate replied.</p>`;

  // ---- management priorities: fixed list, triggers from this month's data ----
  const kp = Object.fromEntries(kpis.map(k => [k.key, k]));
  const resOver = ops('resTime') != null ? Math.round((ops('resTime') / T.resolutionHours - 1) * 100) : null;
  const PRIORITIES = [
    { text: 'Investigate resolution delays', st: kp.res.st,
      trigger: ops('resTime') == null ? 'No resolution data this month.' : resOver > 0
        ? `median resolution ${fmtHours(ops('resTime'))}, ${resOver}% above the ${T.resolutionHours}h target.`
        : `median resolution ${fmtHours(ops('resTime'))}, within the ${T.resolutionHours}h target.` },
    { text: 'Review aging cases and R&D dependencies', st: !ag ? null : old7 > 0.5 ? 'off' : old7 > 0.35 ? 'close' : 'ok',
      trigger: ag ? `${ag.over7} of ${ag.total} pending cases are older than 7 days; ${ag.jira} have a Jira ticket.` : 'No backlog age check for this month.' },
    { text: 'Audit reopened conversations', st: kp.reopen.st,
      trigger: ops('reopenRate') == null ? 'No reopen data this month.' : `reopen rate ${ops('reopenRate').toFixed(1)}% (${ops('reopened')} of ${wl} conversations), target ≤ ${T.reopenRate}%.` }
  ];
  el('ovPriorities').innerHTML = `<div class="ovp__head"><div class="ovp__title">Management priorities</div><span class="ovp__note">Proposed actions</span></div>
    <ol class="ovpri">${PRIORITIES.map((p, i) => `<li class="ovpri--${p.st || 'none'}"><span class="ovpri__n">${String(i + 1).padStart(2, '0')}</span><div><div class="ovpri__t">${p.text}${p.st === 'ok' ? ' <small>· within target now</small>' : ''}</div><div class="ovpri__why">Trigger: ${p.trigger}</div></div></li>`).join('')}</ol>`;

  // ---- footer (the update time is already in the page header) ----
  el('ovFoot').textContent = updateStamp().replace(/^Updated .*? · data through (.*)$/, 'Data through $1 · Intercom · Updated nightly');
}

// ---------------- go ----------------
init();
