// ============================================================
// app.js — state + orchestration.
// Wires data (data.js) through components (components.js) and
// charts (charts.js) into the DOM. One delegated click handler
// and one delegated change handler cover every interaction.
// ============================================================

import { C, GOALS, RORDER, RCOLORS } from './config.js?v=5';
import * as SRC from '../../js/data.js';
const { MONTHS, DATA, OPS_DATA, BACKLOG } = SRC;
// OPS_EXTRA is written by n8n after the first run with the new metrics;
// until then every new panel falls back to an empty state.
const EXTRA = SRC.OPS_EXTRA || { months: {}, aging: [], csat90: {}, finCsat: {} };
import {
  isFin, tally, splitDetractors, csatColor, fmtMinutes, fmtHours,
  delta, deltaAs, fmtMinSec, fmtHoursShort, monthVerdict, whenChart, esc, fmtDay, backlogView
} from './utils.js?v=5';
import * as ui from './components.js?v=5';
import * as charts from './charts.js?v=5';

// ---------------- state ----------------
const state = {
  monthIdx: MONTHS.length - 1,
  tab: 'csat',
  remarksPage: 0,
  remarksPerPage: 4,
  remarksAgent: 'all',
  backlog: null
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

  el('footerTs').textContent = 'Source: Intercom CSAT export · ' +
    new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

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
  if (act === 'tab-csat') return switchTab('csat');
  if (act === 'tab-ops') return switchTab('ops');
  if (act === 'tab-trends') return switchTab('trends');
  if (act === 'rprev') return turnPage(-1);
  if (act === 'rnext') return turnPage(1);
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
  el('liveBadge').classList.toggle('live--on', isLast);
  el('wipNote').classList.toggle('note--on', isLast);

  renderCsat();
  renderOps();
}

function renderCharts() {
  if (state.tab === 'csat') {
    charts.buildTrendChart(el('trendChart'), MONTHS, DATA, state.monthIdx);
  } else if (state.tab === 'ops') {
    charts.buildOpsTrendChart(el('opsTrendChart'), OPS_DATA);
    if (state.backlog && state.backlog.hasTrend) charts.buildBacklogChart(el('backlogChart'), state.backlog);
    renderReasonsChart();
  } else {
    renderTrends();
  }
}

// ---------------- 1. how are we doing ----------------
function renderHero(d, prev) {
  const t = tally(d);
  const negRate = d.total > 0 ? t.neg / d.total * 100 : 0;

  // first response comes from the ops sheet, which can lag the CSAT export
  const opsIdx = OPS_DATA.months.indexOf(currentMonth().key);
  const useOps = opsIdx !== -1 ? opsIdx : OPS_DATA.months.length - 1;
  const frt = OPS_DATA.metrics.frt[useOps];
  const pFrt = useOps > 0 ? OPS_DATA.metrics.frt[useOps - 1] : null;
  const rr = OPS_DATA.metrics.responseRate[useOps];

  el('csatKicker').textContent = 'CSAT · ' + d.label;
  el('csatBig').textContent = d.csat + '%';
  el('csatBig').style.color = csatColor(d.csat);
  const c90 = EXTRA.csat90 && EXTRA.csat90[currentMonth().key];
  el('csatMeta').innerHTML =
    (prev ? delta(d.csat, prev.csat, ' pts', false, 1, 'vs ' + prev.label.split(' ')[0]) : '') +
    `<span>Goal ${GOALS.csat}%</span>` +
    (c90 && c90.csat != null
      ? `<span title="Rolling 90 days, ${fmtDay(c90.from)} – ${fmtDay(c90.to)}">90-day CSAT <b style="color:${csatColor(c90.csat)}">${c90.csat}%</b> · ${c90.rated} ratings</span>`
      : '');
  el('csatVerdict').textContent = monthVerdict(d, t);

  el('csatFacts').innerHTML =
    ui.fact({
      label: 'Conversations rated',
      value: d.total,
      sub: `${t.pos} positive · ${t.neu} neutral · ${t.neg} negative`
    }) +
    ui.fact({
      label: 'Average rating',
      value: d.avg,
      sub: `out of 5.0 · goal ${GOALS.avgRating}`,
      color: d.avg >= GOALS.avgRating ? C.ok : C.warn
    }) +
    ui.fact({
      label: 'Negative rate',
      value: negRate.toFixed(1) + '%',
      sub: t.neg ? `${t.neg} detractor${t.neg > 1 ? 's' : ''}` : `no detractors · goal ≤${GOALS.negRate}%`,
      color: negRate === 0 ? C.ok : negRate <= GOALS.negRate ? C.warn : C.bad
    }) +
    ui.fact({
      label: 'First response',
      value: frt != null ? fmtMinutes(frt) : '—',
      sub: opsIdx === -1
        ? `${OPS_DATA.labels[useOps]} · ops sheet lags`
        : (pFrt != null
            ? deltaAs(frt, pFrt, fmtMinSec, {
                lowerIsBetter: true,
                label: 'vs ' + OPS_DATA.labels[useOps - 1].split(' ')[0]
              })
            : 'minutes · avg')
    }) +
    ui.fact({
      label: 'Response rate',
      value: rr != null ? rr + '%' : '—',
      sub: 'surveys answered'
    });
}

// ---------------- 2. who is driving the results ----------------
function renderAgents(d) {
  const agents = [...d.agents].sort((a, b) => b.total - a.total);
  const max = Math.max(1, ...agents.map(a => a.total));
  el('agentBars').innerHTML = ui.agentHead() + agents.map(a => ui.agentBar(a, max)).join('');

  renderFin(currentMonth().key, d);
}

/**
 * Fin AI: always visible. Participation and outcomes come from Intercom
 * (Ops Raw); Fin CSAT comes from the ratings export.
 */
function renderFin(key, d) {
  const x = extraFor(key);
  const fc = EXTRA.finCsat && EXTRA.finCsat[key];
  const finRated = d.agents.find(a => isFin(a.name));
  const csat = fc && fc.csat != null ? fc.csat : finRated ? finRated.csat : null;
  const rated = fc ? fc.rated : finRated ? finRated.total : 0;
  const pct = (n, of) => (n != null && of ? Math.round(n / of * 100) + '%' : '—');
  el('finPanel').innerHTML = `
    <div class="panel__head">
      <h2 class="panel__title">Fin AI</h2>
      <span class="panel__note">${x && x.newCases ? `in ${pct(x.finParticipated, x.newCases)} of new cases` : ''}</span>
    </div>
    ${x ? `<div class="fin__grid">
      <div>${ui.stat('Handled', x.finParticipated ?? '—')}<div class="fin__sub">conversations Fin took part in</div></div>
      <div>${ui.stat('Resolved', x.finResolved ?? '—')}<div class="fin__sub">${pct(x.finResolved, x.finParticipated)} of Fin conversations</div></div>
      <div>${ui.stat('Escalated', x.finEscalated ?? '—')}<div class="fin__sub">${pct(x.finEscalated, x.finParticipated)} handed to the team</div></div>
      <div>${ui.stat('Closed with no human', x.finOnlyClosed ?? '—')}<div class="fin__sub">no teammate reply</div></div>
      <div>${ui.stat('Fin CSAT', csat != null ? `<span style="color:${csatColor(csat)}">${csat}%</span>` : '—')}<div class="fin__sub">${rated} rating${rated === 1 ? '' : 's'}</div></div>
    </div>` : `<p class="remarks-empty">Fin activity for this month is not available yet.</p>`}`;
}

// ---------------- 3. rating mix ----------------
function renderMix(d) {
  const rmax = Math.max(1, ...Object.values(d.ratings));
  el('mixNote').textContent = `${d.total} ratings`;
  el('ratingBars').innerHTML = RORDER
    .filter(r => (d.ratings[r] || 0) > 0)
    .map(r => ui.distributionBar(r, d.ratings[r], rmax, RCOLORS[r]))
    .join('');
}

// ---------------- 4. attention needed ----------------
function renderAttention(d) {
  const sd = splitDetractors(d);
  const items = [...sd.bad, ...sd.neu];
  const bits = [];
  if (sd.bad.length) bits.push(`${sd.bad.length} detractor${sd.bad.length > 1 ? 's' : ''}`);
  if (sd.neu.length) bits.push(`${sd.neu.length} neutral`);
  el('attnNote').textContent = bits.join(' · ');

  el('attnList').innerHTML = items.length
    ? items.map(ui.attentionItem).join('')
    : `<div class="attn attn--clear">No issues requiring attention this month.</div>`;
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
  el('opsKicker').textContent = 'Case volume · ' + OPS_DATA.labels[i];
  el('opsBig').textContent = nc ?? '—';
  // Demand, not performance: the hero delta stays neutral so it agrees
  // with the New cases tile a few rows below it.
  el('opsMeta').innerHTML = (nc != null && pnc != null)
    ? deltaAs(nc / pnc * 100, 100, n => n.toFixed(0) + '%', { neutral: true, label: vsN }) +
      `<span>${pnc} → ${nc}</span>`
    : '';

  // Backlog follows the SELECTED month, not the ops sheet's lagged index.
  const bl = backlogView(
    BACKLOG, mk, DATA[mk]?.label ?? mk,
    state.monthIdx > 0 ? MONTHS[state.monthIdx - 1].key : null,
    state.monthIdx > 0 ? MONTHS[state.monthIdx - 1].label : null
  );
  state.backlog = bl;
  renderBacklog(bl);

  const bullets = [];
  const frt = get('frt', i), pfrt = sw && sw.frt != null ? sw.frt : get('frt', p);
  const res = get('resTime', i), pres = sw && sw.resTime != null ? sw.resTime : get('resTime', p);
  if (frt != null && pfrt != null) {
    const dir = frt < pfrt ? 'improved to' : frt > pfrt ? 'increased to' : 'held at';
    const rs = (res != null && pres != null)
      ? ` Resolution time ${res < pres ? 'improved' : res > pres ? 'grew' : 'held'} to ${fmtHours(res)}.` : '';
    bullets.push(`First response time ${dir} ${fmtMinutes(frt)} (was ${fmtMinutes(pfrt)}${sw ? ` on ${sw.label.slice(3)}` : ''}).${rs}`);
  }
  const kb = get('kbViews', i), pkb = get('kbViews', p);
  if (kb != null && pkb != null) {
    bullets.push(`Knowledge Base views ${kb >= pkb ? 'grew' : 'dropped'} to ${kb.toLocaleString()} (was ${pkb.toLocaleString()}).`);
  }
  const cc = get('closedConv', i), pcc = sw ? sw.closed : get('closedConv', p);
  if (cc != null && pcc != null) {
    bullets.push(`${cc} conversations closed, ${Math.abs(cc - pcc)} ${cc >= pcc ? 'more' : 'fewer'} than ${sw ? 'the same days of last month' : 'last month'}.`);
  }

  // Workload is activity, not performance — the bullet states the move and
  // its composition, and draws no conclusion from it. It only earns a line
  // when the shift is large enough to change how the month felt.
  const wlNow = get('workload', i), wlPrev = get('workload', p);
  if (!sw && wlNow != null && wlPrev != null) {
    const dw = wlNow - wlPrev, aw = Math.abs(dw);
    const pw = wlPrev ? aw / wlPrev * 100 : 0;
    if (aw >= GOALS.workloadMoveAbs && pw >= GOALS.workloadMovePct) {
      const roNow = get('reopened', i);
      const pKey = OPS_DATA.months[p];
      const pFull = new Date(+pKey.slice(0, 4), +pKey.slice(5, 7) - 1, 1)
        .toLocaleDateString('en-US', { month: 'long' });
      bullets.splice(1, 0,
        `Total support workload ${dw > 0 ? 'increased' : 'decreased'} to ${wlNow}, ` +
        `${dw > 0 ? 'up' : 'down'} ${aw} from ${pFull}` +
        (roNow != null && nc != null
          ? `, driven by ${nc} new cases and ${roNow} reopened conversations.` : '.'));
    }
  }

  const blBullet = backlogBullet(bl);
  if (blBullet) bullets.unshift(blBullet);

  el('opsBullets').innerHTML = bullets.length
    ? bullets.slice(0, 4).map(b => `<li><span>${b}</span></li>`).join('')
    : `<li><span>${OPS_DATA.labels[i]} is the earliest month on record — nothing to compare it against yet.</span></li>`;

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

  el('opsTiles').innerHTML =
    // Demand: neutral. More cases arriving is not a win or a loss.
    ui.tile('New cases', nc ?? '—',
      deltaAs(nc, pnc, whole, { neutral: true, label: vsN })) +
    ui.tile('Closed', cc ?? '—',
      deltaAs(cc, pcc, whole, { label: vsN }),
      ratio != null ? `${ratio.toFixed(2)}× vs new` : '') +
    // The share explains what 53 means; the monthly change is secondary,
    // so it sits under it and drops a step in weight.
    ui.tile('Reopened', ro ?? '—',
      sw ? deltaAs(rr, prr, n => n.toFixed(1) + ' pts', { dim: true, label: 'rate ' + vs })
         : deltaAs(ro, pro, whole, { dim: true, label: vs }),
      rr != null ? `${rr.toFixed(1)}% of new cases` : '',
      'Reopen activity rate. Reopens may include follow-ups or new issues reported through an existing live chat conversation — not failed resolutions.',
      true) +
    ui.tile('Total workload', wl ?? '—',
      sw ? '' : deltaAs(wl, pwl, whole, { neutral: true, label: vs }), sw ? 'month in progress' : '',
      'New incoming cases + reopened conversations. Activity, not unique conversations.') +
    // Speed: direction has a clear meaning, so it keeps the colour.
    ui.tile('First response', fmtMinutes(frt),
      deltaAs(frt, pfrt, fmtMinSec, { lowerIsBetter: true, label: vsN }), 'median',
      'Median: the typical case. Half of the cases got a first reply faster than this and half slower.') +
    ui.tile('Resolution time', fmtHours(res),
      deltaAs(res, pres, fmtHoursShort, { lowerIsBetter: true, label: vsN }), 'median',
      'Median: the typical case. Half of the closed cases were resolved faster than this and half slower.') +
    // The slow tail and on-air: what the medians hide.
    ui.tile('First response · P90', x && x.frtP90 != null ? fmtWait(x.frtP90) : '—',
      px ? deltaAs(x?.frtP90, px.frtP90, fmtWait, { lowerIsBetter: true, label: vs }) : '',
      '9 in 10 cases got a first reply faster than this',
      'P90: line up all cases from fastest to slowest; this is the time of the case at the 90% mark. 9 in 10 were faster, 1 in 10 slower. It shows how long the slowest cases wait, which the median hides.') +
    ui.tile('Resolution · P90', x && x.resP90 != null ? fmtDur(x.resP90) : '—',
      px ? deltaAs(x?.resP90, px.resP90, fmtDur, { lowerIsBetter: true, label: vs }) : '',
      '9 in 10 closed cases were resolved faster than this',
      'P90: line up all closed cases from fastest to slowest; this is the time of the case at the 90% mark. 9 in 10 were faster, 1 in 10 slower. A high P90 with a normal median means a few cases are taking far longer than the rest.') +
    ui.tile('On-air cases', x && x.onairCases != null ? x.onairCases : '—',
      x && x.onairFrt != null ? `<span class="delta" style="color:${C.text2}">first response ${fmtMinutes(x.onairFrt)} median</span>` : '',
      'Cases tagged On-air in Intercom', 'Conversations tagged On-air: live broadcasts.');

  el('chanShare').textContent = get('chatPct', i) != null
    ? `Chat share ${get('chatPct', i)}%` : '';

  const totals = m.chat.map((c, j) => c + m.email[j]);
  const cmax = Math.max(...totals) * 1.08;
  el('chanChart').innerHTML =
    `<div class="chan">${OPS_DATA.labels.map((l, j) =>
      ui.channelBar(l, m.chat[j], m.email[j], cmax, j === i)).join('')}</div>` +
    `<div class="chan__labels">${OPS_DATA.labels.map(l =>
      `<span class="chan__label">${l.split(' ')[0]}</span>`).join('')}</div>`;

  el('qaLines').innerHTML =
    ui.statLine('Surveys sent', get('surveysSent', i) ?? '—',
      sw && sw.surveys != null ? delta(get('surveysSent', i), sw.surveys, '', false, 0, sw.label) : dd('surveysSent', '', false, 0)) +
    ui.statLine('Conversations rated', get('convRated', i) ?? '—', sw ? '' : dd('convRated', '', false, 0)) +
    ui.statLine('Response rate', pct('responseRate'), dd('responseRate', ' pts')) +
    ui.statLine('CSAT score', pct('csatScore'), dd('csatScore', ' pts'));

  // KB views and active users are filled by hand when a month closes, so
  // a month in progress shows the last closed month, named, not a dash.
  const lastFilled = k => { for (let j = i; j >= 0; j--) if (m[k][j] != null) return j; return -1; };
  const selfLine = (label, k) => {
    const j = lastFilled(k);
    if (j === -1) return ui.statLine(label, '—', '');
    const v = m[k][j].toLocaleString() + (j !== i ? ` <span class="fact__sub">${OPS_DATA.labels[j].split(' ')[0]}</span>` : '');
    const dlt = j > 0 && m[k][j - 1] != null ? delta(m[k][j], m[k][j - 1], '', false, 0, 'vs ' + OPS_DATA.labels[j - 1].split(' ')[0]) : '';
    return ui.statLine(label, v, dlt);
  };
  el('selfLines').innerHTML = selfLine('Knowledge Base views', 'kbViews') + selfLine('Active users', 'activeUsers');

  renderAgentLoad(opsKey, x);
  renderReasons(opsKey, x);
}

// ---------------- workload by agent ----------------
function renderAgentLoad(key, x) {
  const agents = (x && x.agents) || [];
  const csatBy = {};
  for (const a of (DATA[key]?.agents || [])) csatBy[a.name.toLowerCase()] = a;
  el('agentLoadNote').textContent = OPS_DATA.labels[OPS_DATA.months.indexOf(key)] || '';
  el('agentLoad').innerHTML = agents.length ? `
    <table class="wtable">
      <thead><tr><th>Agent</th><th>Closed</th><th>Assigned</th><th>First response</th><th>CSAT</th></tr></thead>
      <tbody>${agents.map(a => {
        const c = csatBy[String(a.name).toLowerCase()];
        return `<tr><td>${esc(a.name)}</td><td>${a.closed}</td><td>${a.assigned}</td><td>${a.frtMin != null ? fmtMinutes(a.frtMin) : '—'}</td>
          <td>${c ? `<span style="color:${csatColor(c.csat)}">${c.csat}%</span> <span class="fact__sub">(${c.total})</span>` : '—'}</td></tr>`;
      }).join('')}</tbody>
    </table>` : '<p class="remarks-empty">No workload data for this month yet.</p>';
}

// ---------------- contact reasons ----------------
const REASON_LABEL = r => (r === 'Resuelto por Fin' ? 'Resolved by Fin' : r === 'Sin clasificar (abierto)' ? 'Still open (no reason yet)' : r === 'Sin clasificar' ? 'No reason set' : r);

function renderReasons(key, x) {
  const r = (x && x.reasons) || null;
  if (!r) {
    el('reasonsNote').textContent = '';
    el('reasonsList').innerHTML = '<p class="remarks-empty">No contact reasons for this month yet.</p>';
    return;
  }
  const rows = Object.entries(r).map(([name, n]) => ({ name: REASON_LABEL(name), n })).sort((a, b) => b.n - a.n);
  const total = rows.reduce((s, z) => s + z.n, 0);
  const max = rows.reduce((mx, z) => Math.max(mx, z.n), 1);
  el('reasonsNote').textContent = `${total} new cases`;
  el('reasonsList').innerHTML = rows.map(z => `
    <div class="bcat">
      <span class="bcat__name" title="${esc(z.name)}">${esc(z.name)}</span>
      <span class="bcat__track"><span class="bcat__open" style="width:${(z.n / max * 100).toFixed(1)}%"></span></span>
      <span class="bcat__n">${z.n}</span>
      <span class="bcat__pct">${(z.n / total * 100).toFixed(1)}%</span>
      <span class="bcat__split"></span>
    </div>`).join('');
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
  const totals = {};
  for (const k of months) for (const [name, n] of Object.entries(extraFor(k).reasons)) totals[name] = (totals[name] || 0) + n;
  const top = Object.entries(totals).filter(([n]) => n !== 'Sin clasificar (abierto)' && n !== 'Spam')
    .sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n]) => n);
  const stacks = top.map(name => ({ label: REASON_LABEL(name), data: months.map(k => extraFor(k).reasons[name] || 0) }));
  stacks.push({ label: 'Other', data: months.map(k => Object.entries(extraFor(k).reasons).filter(([n]) => !top.includes(n)).reduce((s, [, n]) => s + n, 0)) });
  const labels = months.map(k => OPS_DATA.labels[OPS_DATA.months.indexOf(k)]);
  charts.buildReasonsChart(el('reasonsChart'), labels, stacks);
}

// ---------------- trends tab ----------------
function renderTrends() {
  const T = GOALS.trends;
  const L = OPS_DATA.labels, K = OPS_DATA.months, m = OPS_DATA.metrics;
  const ex = (f) => K.map(k => { const x = extraFor(k); return x ? f(x) : null; });
  const pctF = v => v + '%';
  const minF = v => fmtMinutes(v);
  const hrsF = v => (v >= 48 ? (v / 24).toFixed(1) + 'd' : Math.round(v) + 'h');

  charts.buildTrendLine('tCsat', el('tCsat'), L, [
    { label: 'Monthly', data: m.csatScore },
    { label: '90-day', data: K.map(k => EXTRA.csat90?.[k]?.csat ?? null), color: C.accent400, dash: [3, 3] }
  ], { target: GOALS.csat, fmt: pctF, min: 85, max: 100 });
  el('tnCsat').textContent = `target ${GOALS.csat}%`;

  const endBacklog = K.map(k => { const b = BACKLOG[k]; if (!b || !b.daily || !b.daily.length) return null; return [...b.daily].sort((a, z) => a.date.localeCompare(z.date)).pop().total; });
  charts.buildTrendLine('tBacklog', el('tBacklog'), L, [{ label: 'Month-end backlog', data: endBacklog }], { target: T.backlog, fmt: v => v });
  el('tnBacklog').textContent = `target ≤ ${T.backlog} · snapshots since Jul 2026`;

  charts.buildTrendLine('tRes', el('tRes'), L, [
    { label: 'Median', data: m.resTime },
    { label: 'P90', data: ex(x => x.resP90), color: C.n300, dash: [4, 3] }
  ], { target: T.resolutionHours, targetLabel: 'Median target', fmt: hrsF });
  el('tnRes').textContent = `median target ≤ ${T.resolutionHours}h · P90: 9 in 10 cases faster`;

  charts.buildTrendLine('tFrt', el('tFrt'), L, [{ label: 'Median', data: m.frt }], { target: T.frtMinutes, fmt: minF });
  el('tnFrt').textContent = `median target ≤ ${T.frtMinutes} min`;

  charts.buildTrendLine('tReopen', el('tReopen'), L, [{ label: 'Reopen rate', data: m.reopenRate }], { target: T.reopenRate, fmt: v => Math.round(v) + '%' });
  el('tnReopen').textContent = `% of new cases · target ≤ ${T.reopenRate}%`;

  charts.buildTrendLine('tSurvey', el('tSurvey'), L, [{ label: 'Response rate', data: m.responseRate }], { target: T.surveyResponse, fmt: v => Math.round(v) + '%' });
  el('tnSurvey').textContent = `target ≥ ${T.surveyResponse}%`;

  charts.buildTrendLine('tFin', el('tFin'), L, [
    { label: 'Handled', data: ex(x => x.finParticipated) },
    { label: 'Resolved', data: ex(x => x.finResolved), color: C.ok },
    { label: 'Escalated', data: ex(x => x.finEscalated), color: C.n300, dash: [4, 3] }
  ], { fmt: v => v });
  el('tnFin').textContent = 'conversations per month';

  // The On-air tag exists since Nov 2026: earlier months show as gaps, not zeros.
  const onair = ex(x => x.onairCases);
  const firstOn = onair.findIndex(v => v > 0);
  charts.buildTrendLine('tOnair', el('tOnair'), L, [
    { label: 'On-air cases', data: onair.map((v, j) => (firstOn === -1 || j < firstOn ? null : v)) },
    { label: 'First response (min)', data: ex(x => x.onairFrt).map((v, j) => (firstOn === -1 || j < firstOn ? null : v)), color: C.n300, dash: [4, 3] }
  ], { fmt: v => v });
  el('tnOnair').textContent = firstOn === -1 ? 'no On-air tags yet' : `tag in use since ${L[firstOn]}`;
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

  el('backlogAsOf').textContent = 'Ending snapshot · ' + fmtDay(e.date);
  renderAging(bl.monthKey);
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

// ---------------- backlog age ----------------
function renderAging(key) {
  const snaps = (EXTRA.aging || []).filter(a => a.date.slice(0, 7) === key);
  const a = snaps[snaps.length - 1];
  if (!a) {
    el('agingTiles').innerHTML = '';
    el('agingNote').textContent = (EXTRA.aging || []).length
      ? 'Backlog age is tracked from Dec 20, 2026.'
      : 'Backlog age tracking starts with the next nightly run.';
    return;
  }
  const share = n => (a.total ? Math.round(n / a.total * 100) + '% of open cases' : '');
  el('agingTiles').innerHTML =
    ui.tile('Older than 7 days', a.over7 ?? '—', '', share(a.over7)) +
    ui.tile('Older than 30 days', a.over30 ?? '—', '', share(a.over30)) +
    ui.tile('With a Jira ticket', a.jira ?? '—', '', 'likely waiting on R&D', 'Open or snoozed cases with a DEV ticket link in the Jira ticket field.');
  el('agingNote').textContent = `Age of open and snoozed cases in Intercom on ${fmtDay(a.date)} (${a.total} cases, median ${a.medianAge} days).`;
}

// ---------------- go ----------------
init();
