// ============================================================
// config.js — design tokens, goals, and rating taxonomy.
// Palette: Vizrt brand guide 2026. Viz Orange is the highlight.
// Semantic colours (ok / warn / bad) are used sparingly and only
// where the colour carries meaning. Mirror any change in
// css/styles.css (:root) — Chart.js needs the values in JS.
// ============================================================

export const C = {
  bg: '#212020', surface: '#2b2a29', surface2: '#353433', border: '#444342',

  // Viz Orange highlights; its soft and dark steps carry second series
  accent: '#ff5701',
  accent300: '#ffbf93', accent400: '#ff8a4c', accent700: '#b33d00', accent900: '#3d2416',

  // brand neutrals (charcoal tints)
  n200: '#eeedeb', n300: '#d6d4d1', n400: '#b0aeab', n600: '#8a8a8a', n700: '#555454', n800: '#444342',

  // secondary palette, for categories only
  blue: '#0283ff', midBlue: '#85beff', pink: '#fe4eae', green: '#00d928',

  text: '#eeedeb',
  text2: 'rgba(238,237,235,.68)',
  text3: 'rgba(238,237,235,.55)',
  grid: 'rgba(238,237,235,.07)',
  axis: 'rgba(238,237,235,.16)',

  // semantic — meaning only, never decoration
  ok: '#01cc3b',      // clearly good: at or above goal, zero detractors
  warn: '#ffbf93',    // neutral / needs a look
  bad: '#ff6b6b',     // detractors, missed goals
  target: '#85beff',  // dashed target lines
  flat: 'rgba(238,237,235,.55)',

  font: "'Pretendard Std', 'Pretendard', system-ui, sans-serif"
};

export const GOALS = {
  csat: 95,             // % target
  negRate: 5,           // max % negative
  avgRating: 4.5,       // out of 5
  finCsatDropAlert: 15, // pts month-over-month drop that triggers alert
  finPanelShare: 15,    // % of rated volume Fin AI must reach to earn its own panel
  topAgentMinRated: 5,  // min ratings to qualify as top performer

  // Backlog only earns a "What moved" bullet when the shift is material.
  // The percentage gate carries an absolute floor so 10 → 12 (+20%) does
  // not read as a leadership signal.
  backlogMoveAbs: 5,
  backlogMovePct: 15,
  backlogMovePctFloor: 3,

  // Workload is activity, so it only earns narration on a real swing.
  workloadMoveAbs: 20,
  workloadMovePct: 10,

  // Trends tab targets
  trends: { frtMinutes: 5, resolutionHours: 8, reopenRate: 20, surveyResponse: 35, backlog: 20 }
};

export const REMARKS_PER_PAGE = [6, 10, 20];

export const POSITIVE_R = new Set(['Amazing', 'Great']);
export const NEUTRAL_R  = new Set(['Neutral', 'Ok']);
export const NEGATIVE_R = new Set(['Bad', 'Terrible']);

export const RORDER = ['Amazing', 'Great', 'Neutral', 'Ok', 'Bad', 'Terrible'];

// Positives in Viz Orange, neutrals in charcoal tints, negatives red.
export const RCOLORS = {
  Amazing: '#ff5701', Great: '#ffbf93', Neutral: '#8a8a8a',
  Ok: '#555454', Bad: '#ff6b6b', Terrible: '#d94848'
};

export const BADGE = {
  Amazing:  { bg: 'rgba(255,87,1,.18)',    fg: '#ffbf93' },
  Great:    { bg: 'rgba(255,87,1,.10)',    fg: '#ffbf93' },
  Neutral:  { bg: 'rgba(238,237,235,.10)', fg: '#d6d4d1' },
  Ok:       { bg: 'rgba(238,237,235,.07)', fg: '#d6d4d1' },
  Bad:      { bg: 'rgba(255,107,107,.14)', fg: '#ff6b6b' },
  Terrible: { bg: 'rgba(255,107,107,.20)', fg: '#ff6b6b' }
};

export const ME_NAMES  = ['andres barraza', 'andrés barraza'];
export const FIN_NAMES = ['fin ai agent'];
