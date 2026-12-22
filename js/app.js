import { dartLabel, dartScore, checkoutRoute, isCheckable, replayLeg, isTyped } from './core.js';
import { getInputMode, setInputMode, readScore, bustVisit, checkoutVisit, popEntry } from './input.js';
import * as store from './store.js';
import { BLOCKS, STEPS, LEVELS, WARMUP_CYCLE, survivalRating, bullSetup, blockElapsed, analyzeHour, compareHour } from './hour.js';
import { analyze, aggregate, headline, fmtPct, fmtNum, MODE_NAMES, ATC_TARGETS, BOB_TARGETS, CRICKET_NUMS, bobValue, HALVE_ROUNDS, halvePoints } from './stats.js';
import { lineChart } from './chart.js';
import { heatmap } from './board.js';
import { BOT_LEVELS } from './bot.js';

const app = document.getElementById('app');
let actions = {};
let mod = 'S'; // dart pad modifier: S / D / T
let typed = ''; // score being typed on the score pad
let askDarts = null; // { score, options } while asking how many darts a checkout took
let wakeLock = null;
let inPlay = false;
let cleanup = null; // runs when leaving a screen (the 1-hour session pauses its timer)

// ---------- small helpers ----------

app.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t || t.disabled) return;
  const fn = actions[t.dataset.act];
  if (fn) fn(t.dataset, t);
});

const go = (hash) => {
  if (location.hash === hash) route();
  else location.hash = hash;
};
const haptic = (ms = 12) => navigator.vibrate?.(ms);

function toast(text, kind = '') {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = 'toast show ' + kind;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.className = 'toast'; }, 1800);
}

async function requestWake() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* not allowed, ignore */ }
}
function releaseWake() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && inPlay) requestWake();
});

const bar = (title, right = '', back = '#/') =>
  `<header class="bar"><a class="icon" href="${back}" aria-label="Back">‹</a><h1>${title}</h1><div class="bar-right">${right}</div></header>`;

const stat = (label, value, sub = '') =>
  `<div class="stat"><div class="stat-v">${value}</div><div class="stat-l">${label}</div>${sub ? `<div class="stat-s">${sub}</div>` : ''}</div>`;

const chip = (code) => `<span class="chip ${code[0] === 'D' ? 'chip-d' : code[0] === 'T' ? 'chip-t' : ''}">${dartLabel(code)}</span>`;

function slots(darts, dim = false) {
  const cells = [0, 1, 2].map((i) => {
    const d = darts[i];
    return `<div class="slot ${d ? 'filled' : ''} ${d && d[0] === 'D' ? 'is-d' : ''} ${d && d[0] === 'T' ? 'is-t' : ''}">${d ? dartLabel(d) : ''}</div>`;
  });
  return `<div class="slots ${dim ? 'dim' : ''}">${cells.join('')}</div>`;
}

/** Dart slots, or a plain label when the visit was typed as a score. */
function visitSlots(darts, dim = false) {
  if (darts.some(isTyped)) return '<span class="muted small">Last visit</span>';
  if (!darts.length && getInputMode() === 'score') return '';
  return slots(darts, dim);
}

/** Current visit (or the last finished one, dimmed) for drills that go in threes. */
function visitOf(darts) {
  const len = darts.length;
  const inVisit = len % 3;
  const cur = darts.slice(len - inVisit, len);
  const last = !inVisit && len ? darts.slice(len - 3, len) : null;
  return { cur, last, shown: cur.length ? cur : last || [], dim: !cur.length && !!last };
}

const scoreOf = dartScore;
const dblName = (t) => (t === 25 ? 'Bull' : 'D' + t);
const fmtClock = (ms) => {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};
const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function allAggregates() {
  const all = store.loadSessions();
  const now = Date.now();
  return { all, month: aggregate(all, now - 30 * 864e5), week: aggregate(all, now - 7 * 864e5), ever: aggregate(all) };
}

// ---------- routing ----------

window.addEventListener('hashchange', route);

function route() {
  const [a, b] = location.hash.replace(/^#\/?/, '').split('/');
  actions = {};
  resetInput();
  inPlay = false;
  if (cleanup) { cleanup(); cleanup = null; }
  releaseWake();
  window.scrollTo(0, 0);
  if (!a) return home();
  if (a === 'stats') return statsView();
  if (a === 'session' && b) return sessionView(b);
  if (a === 'compare' && b) return compareView(b);
  if (MODES[a]) return b === 'play' ? (a === 'hour' ? hourView() : playView(a)) : setupView(a);
  home();
}

// ---------- modes & setup ----------

const MODES = {
  hour: {
    title: '1-hour practice', short: 'Warm-up · scoring · singles · checkouts · bull', icon: '⏱️', group: 'session',
    blurb: `A guided hour, one block after another, each with its own timer:<br>
      <b>15 min</b> warm-up (20, 6, 3, 11, bull)<br>
      <b>15 min</b> scoring: 20s survival, 20·19·18 survival, 65+ visits<br>
      <b>10 min</b> singles ladders: 1→20, 20→1, odds then evens<br>
      <b>10 min</b> checkouts 41→60 with 3 darts<br>
      <b>10 min</b> bullseye: bull finishes from 81, then bull-up practice`,
    options: [
      { key: 'level', label: 'Your level (singles: hits needed out of 3)', values: LEVELS.map(([v, l]) => [v, l]), def: 'amateur' },
      { key: 's65mode', label: '65+ drill', values: [['10', '10 visits'], ['time', 'Until time is up']], def: '10' },
    ],
  },
  x01: {
    title: 'X01 Practice', short: 'Solo legs with checkout routes', icon: '🎯', group: 'match',
    blurb: 'Play 501 legs to a double finish. Shows the checkout route once you can finish.',
    options: [{ key: 'start', label: 'Starting score', values: [[301, '301'], [501, '501'], [701, '701']], def: 501 }],
  },
  bot: {
    title: 'Vs Bot', short: 'Match play, levels 40–75', icon: '🤖', group: 'match',
    blurb: 'Play a match against a computer opponent. The level is the bot\'s 3-dart average. You throw first in odd legs, the bot in even legs.',
    options: [
      { key: 'level', label: 'Bot level (its average)', values: BOT_LEVELS.map((l) => [l, String(l)]), def: 55, summary: (v) => `Level ${v}` },
      { key: 'start', label: 'Game', values: [[301, '301'], [501, '501']], def: 501 },
      { key: 'firstTo', label: 'Match length', values: [[1, '1 leg'], [2, 'Best of 3'], [3, 'Best of 5']], def: 2 },
    ],
  },
  treble: {
    title: 'Treble Drill', short: 'Grouping on one treble', icon: '🔥', group: 'drills',
    blurb: 'Aim every dart at one treble. Builds your scoring and grouping.',
    options: [
      { key: 'target', label: 'Target', values: [[20, 'T20'], [19, 'T19'], [18, 'T18'], [17, 'T17']], def: 20 },
      { key: 'visits', label: 'Length', values: [[10, '10 visits'], [20, '20 visits']], def: 10 },
    ],
  },
  atc: {
    title: 'Doubles Round the Clock', short: 'D1 → D20 → Bull', icon: '⭕', group: 'drills',
    blurb: 'Hit D1, D2 … D20, then the Bull. You stay on a double until you hit it. Fewer darts is better.',
    options: [],
  },
  bobs: {
    title: "Bob's 27", short: 'Doubles under pressure', icon: '💯', group: 'drills',
    blurb: "Start on 27 points. Three darts at each double: D1 to D20, then the Bull. Every hit adds the double's value; a round with no hits takes it off. Drop to zero or below and it's game over.",
    options: [],
  },
  cricket: {
    title: 'Cricket Practice', short: 'Close 15–20 and Bull', icon: '🏏', group: 'drills',
    blurb: 'Close 20, 19, 18, 17, 16, 15 and the Bull with three marks each (single = 1, double = 2, treble = 3). Fewest darts wins. MPR = marks per round of 3 darts.',
    options: [],
  },
  dragon: {
    title: 'Chase the Dragon', short: 'T10 → T20 → Bull', icon: '🐉', group: 'drills',
    blurb: 'Hit T10, T11 … T20 in order, then the outer bull and the bull. You stay on a target until you hit it (the bull also counts when you need the outer bull). Fewer darts is better.',
    options: [{ key: 'variant', label: 'Trebles', values: [['classic', 'Classic: T10–T20'], ['full', 'Full: T1–T20']], def: 'classic' }],
  },
  halve: {
    title: 'Halve-It', short: 'Miss a round, lose half', icon: '✂️', group: 'drills',
    blurb: "8 rounds of 3 darts: 20, 16, any double, 17, any treble, 18, 19, Bull. Score the points you hit on the round's target. Miss with all three and your score is halved. You start on 40.",
    options: [],
  },
  checkout: {
    title: 'Checkout Practice', short: 'Random finishes, 9 darts', icon: '✅', group: 'finish',
    blurb: 'You get a random finish and 3 visits (9 darts) to check out. Bust rules apply.',
    options: [
      { key: 'range', label: 'Finishes', values: [['41-80', '41–80'], ['41-100', '41–100'], ['61-120', '61–120'], ['101-170', '101–170']], def: '41-100' },
      { key: 'count', label: 'Attempts', values: [[5, '5'], [10, '10'], [20, '20']], def: 10 },
    ],
  },
  ladder: {
    title: '121 Ladder', short: 'Climb one finish at a time', icon: '⬆️', group: 'finish',
    blurb: 'Start at 121 with 9 darts to check out. Make it and the target goes up by one; miss and it drops by one (never below where you started).',
    options: [
      { key: 'from', label: 'Start at', values: [[81, '81'], [101, '101'], [121, '121']], def: 121, summary: (v) => `from ${v}` },
      { key: 'count', label: 'Attempts', values: [[10, '10'], [20, '20']], def: 10, summary: (v) => `${v} attempts` },
    ],
  },
};

const GROUPS = [['session', 'Practice session'], ['match', 'Match play'], ['drills', 'Drills'], ['finish', 'Finishing']];

const SETUP_KEY = 'dt.setup.v1';
function setupValues(mode) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETUP_KEY))?.[mode] || {}; } catch { /* ignore */ }
  return fillValues(mode, saved);
}
function fillValues(mode, given) {
  const vals = {};
  for (const o of MODES[mode].options) {
    vals[o.key] = o.values.some(([v]) => v === given[o.key]) ? given[o.key] : o.def;
  }
  return vals;
}
function saveSetup(mode, vals) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(SETUP_KEY)) || {}; } catch { /* ignore */ }
  all[mode] = vals;
  localStorage.setItem(SETUP_KEY, JSON.stringify(all));
}

function summarize(mode, vals) {
  return MODES[mode].options.map((o) => {
    const v = vals[o.key];
    if (o.summary) return o.summary(v);
    return (o.values.find(([x]) => x === v) || [null, ''])[1];
  }).filter(Boolean).join(' · ');
}

function optionsHTML(mode, vals, act = 'opt') {
  return MODES[mode].options.map((o) => `
    <div class="field"><div class="field-l">${o.label}</div><div class="seg ${o.values.length > 4 ? 'wrap' : ''}">
      ${o.values.map(([v, l]) => `<button class="seg-b ${vals[o.key] === v ? 'on' : ''}" data-act="${act}" data-key="${o.key}" data-val="${v}">${l}</button>`).join('')}
    </div></div>`).join('');
}

function parseOpt(mode, key, raw) {
  const o = MODES[mode].options.find((x) => x.key === key);
  return typeof o.def === 'number' ? Number(raw) : raw;
}

function makeTargets(range, count) {
  const [lo, hi] = range.split('-').map(Number);
  const pool = [];
  for (let i = lo; i <= hi; i++) if (isCheckable(i)) pool.push(i);
  return Array.from({ length: count }, () => pool[Math.floor(Math.random() * pool.length)]);
}

function createSession(mode, vals) {
  const s = { id: store.newId(), type: mode, date: new Date().toISOString(), darts: [], done: false };
  if (mode === 'x01') s.start = vals.start;
  if (mode === 'bot') {
    Object.assign(s, { level: vals.level, start: vals.start, firstTo: vals.firstTo, seed: Math.floor(Math.random() * 2 ** 31), bot: [] });
  }
  if (mode === 'treble') { s.target = vals.target; s.visits = vals.visits; }
  if (mode === 'checkout') { s.range = vals.range; s.targets = makeTargets(vals.range, vals.count); }
  if (mode === 'ladder') { s.from = vals.from; s.count = vals.count; }
  if (mode === 'dragon') s.variant = vals.variant;
  if (mode === 'hour') Object.assign(s, { level: vals.level, s65mode: vals.s65mode, step: 0, parts: {}, timers: {}, ack: {}, timeUp: {} });
  // Bot opens even legs instantly, so make sure its stored visits are in sync.
  if (mode === 'bot') s.bot = analyze(s).match.bots;
  store.saveSession(s);
  store.setActive(mode, s.id);
  return s;
}

function closeSession(mode, s) {
  if (s.darts.length === 0) store.deleteSession(s.id);
  else { s.done = true; store.saveSession(s); }
  store.setActive(mode, null);
}

function setupView(mode) {
  const m = MODES[mode];
  const vals = setupValues(mode);
  const active = store.getActive(mode);

  const render = () => {
    const resume = active && active.darts.length
      ? `<button class="btn primary" data-act="resume">Continue unfinished session</button>
         <p class="muted small center">Started ${fmtDate(active.date)} · ${active.darts.length} darts</p>
         <button class="btn" data-act="start">Start a new one</button>`
      : `<button class="btn primary" data-act="start">Start</button>`;
    app.innerHTML = `${bar(m.title)}
      <main class="page">
        <div class="card"><p>${m.blurb}</p></div>
        ${optionsHTML(mode, vals)}
        <div class="actions">${resume}</div>
      </main>`;
  };

  actions = {
    opt: (d) => { vals[d.key] = parseOpt(mode, d.key, d.val); render(); },
    resume: () => go(`#/${mode}/play`),
    start: () => {
      if (active) closeSession(mode, active);
      saveSetup(mode, vals);
      createSession(mode, vals);
      go(`#/${mode}/play`);
    },
  };
  render();
}

// ---------- dart pad ----------

function padHTML(locked, quick = [], top = '') {
  const dis = locked ? 'disabled' : '';
  const prefix = mod === 'S' ? '' : mod;
  const nums = Array.from({ length: 20 }, (_, i) => i + 1)
    .map((n) => `<button class="k num" data-act="num" data-n="${n}" ${dis}>${prefix}${n}</button>`)
    .join('');
  const q = quick.length
    ? `<div class="quick q${quick.length}">${quick.map((b) => `<button class="k q ${b.cls || ''}" data-act="dart" data-code="${b.code}" ${dis}>${b.label}</button>`).join('')}</div>`
    : '';
  return `<div class="pad mod-${mod}">
    ${top}
    ${q}
    <div class="mods">
      <button class="k mod mod-d ${mod === 'D' ? 'on' : ''}" data-act="mod" data-m="D" ${dis}>Double</button>
      <button class="k mod mod-t ${mod === 'T' ? 'on' : ''}" data-act="mod" data-m="T" ${dis}>Treble</button>
      <button class="k undo" data-act="undo" ${dis}>⌫ Undo</button>
    </div>
    <div class="nums">${nums}</div>
    <div class="row3">
      <button class="k" data-act="dart" data-code="S25" ${locked || mod !== 'S' ? 'disabled' : ''}>25</button>
      <button class="k bull" data-act="dart" data-code="D25" ${locked || mod === 'T' ? 'disabled' : ''}>Bull</button>
      <button class="k miss" data-act="dart" data-code="M" ${dis}>Miss</button>
    </div>
  </div>`;
}

// ---------- score pad ----------

const QUICK_SCORES = [26, 41, 45, 60, 85, 100];

function resetInput() {
  mod = 'S';
  typed = '';
  askDarts = null;
}

/**
 * The pad for screens where a whole visit can be typed.
 * entry = { left: score still needed or null, mid: visit already started dart by dart }
 */
function entryPad(entry, locked, quick = []) {
  if (!entry) return padHTML(locked, quick);
  const score = getInputMode() === 'score' && !entry.mid;
  const dis = locked ? 'disabled' : '';
  const toggle = `<div class="seg in-mode">
    <button class="seg-b ${score ? 'on' : ''}" data-act="inMode" data-m="score" ${dis}>Score</button>
    <button class="seg-b ${score ? '' : 'on'}" data-act="inMode" data-m="darts" ${dis}>Dart by dart</button>
  </div>`;
  if (!score) return padHTML(locked, quick, toggle);
  if (askDarts) {
    return `<div class="pad">
      <div class="ask">Checked out ${askDarts.score}! With how many darts?</div>
      <div class="quick q${askDarts.options.length}">${askDarts.options.map((n) => `<button class="k q big q-hit" data-act="fin" data-n="${n}">${n}</button>`).join('')}</div>
      <button class="k undo" data-act="finCancel">Cancel</button>
    </div>`;
  }
  const key = (n) => `<button class="k" data-act="key" data-n="${n}" ${dis}>${n}</button>`;
  return `<div class="pad">
    ${toggle}
    <div class="typed-row">
      <div class="typed ${typed ? '' : 'empty'}" aria-live="polite">${typed || 'Visit score'}</div>
      <button class="k undo" data-act="undo" ${dis}>Undo</button>
    </div>
    <div class="quick q6">${QUICK_SCORES.map((n) => `<button class="k q-s" data-act="quickScore" data-n="${n}" ${dis}>${n}</button>`).join('')}</div>
    <div class="keys">
      ${[1, 2, 3].map(key).join('')}<button class="k undo" data-act="back" aria-label="Delete digit" ${dis}>⌫</button>
      ${[4, 5, 6].map(key).join('')}<button class="k miss" data-act="bust" ${locked || entry.left == null ? 'disabled' : ''}>Bust</button>
      ${[7, 8, 9].map(key).join('')}<button class="k enter" data-act="enter" ${dis}>OK</button>
      <button class="k zero" data-act="key" data-n="0" ${dis}>0</button>
    </div>
  </div>`;
}

/** Button handlers for entryPad. `add` stores dart codes and re-renders. */
function entryActions(getEntry, add, render) {
  const submit = (score) => {
    const entry = getEntry();
    if (!entry || entry.mid) return;
    const r = readScore(score, entry.left);
    if (r.error) { typed = ''; toast(r.error, 'bad'); return render(); }
    if (r.codes) return add(r.codes);
    if (r.finish.length === 1) return add(checkoutVisit(score, r.finish[0]));
    askDarts = { score, options: r.finish };
    render();
  };
  return {
    inMode: (d) => {
      if (d.m === 'score' && getEntry()?.mid) return toast('Finish this visit first');
      setInputMode(d.m);
      resetInput();
      render();
    },
    key: (d) => {
      const next = String(Number(typed + d.n));
      if (Number(next) > 180) return toast('The most you can score is 180', 'bad');
      typed = next;
      haptic(6);
      render();
    },
    back: () => { typed = typed.slice(0, -1); render(); },
    enter: () => (typed === '' ? toast('Type your score first') : submit(Number(typed))),
    quickScore: (d) => submit(Number(d.n)),
    bust: () => add(bustVisit()),
    fin: (d) => add(checkoutVisit(askDarts.score, Number(d.n))),
    finCancel: () => { askDarts = null; typed = ''; render(); },
  };
}

// ---------- play screens ----------

function playView(mode) {
  const s = store.getActive(mode);
  if (!s) {
    history.replaceState(null, '', `#/${mode}`);
    return setupView(mode);
  }
  inPlay = true;
  requestWake();
  const P = PLAY[mode];

  const render = () => {
    const a = analyze(s);
    const v = P.view(s, a);
    app.innerHTML = `<div class="play">
      ${bar(v.title, `<button class="text-btn" data-act="end">End</button>`)}
      <main class="play-main">
        ${v.body}
      </main>
      ${entryPad(v.entry, !!v.overlay, v.quick)}
      ${v.overlay ? `<div class="overlay"><div class="sheet">${v.overlay}</div></div>` : ''}
    </div>`;
  };

  const throwDart = (code) => addDarts([code]);
  const addDarts = (codes) => {
    const before = analyze(s);
    if (P.view(s, before).overlay) return;
    s.darts.push(...codes);
    resetInput();
    const after = analyze(s);
    P.sync?.(s, after);
    store.saveSession(s);
    haptic();
    P.after?.(s, before, after);
    render();
  };

  const finish = () => {
    closeSession(mode, s);
    go(s.darts.length ? `#/session/${s.id}` : '#/');
  };

  actions = {
    mod: (d) => { mod = mod === d.m ? 'S' : d.m; render(); },
    num: (d) => throwDart(mod + d.n),
    dart: (d) => throwDart(d.code),
    undo: () => {
      if (!s.darts.length) return;
      popEntry(s.darts);
      resetInput();
      P.undo?.(s, analyze(s));
      store.saveSession(s);
      haptic(6);
      render();
    },
    end: () => {
      const finished = analyze(s).finished;
      if (s.darts.length && !finished && !confirm('End this session? Your darts so far are saved.')) return;
      finish();
    },
    done: finish,
    again: () => {
      closeSession(mode, s);
      createSession(mode, setupValues(mode));
      route();
    },
    ...entryActions(() => P.view(s, analyze(s)).entry, addDarts, render),
    ...(P.actions ? P.actions(s, render) : {}),
  };
  render();
}

function finishedOverlay(title, statsHtml, extra = '') {
  const buttons = `<button class="btn primary" data-act="again">Play again</button><button class="btn" data-act="done">Done</button>`;
  return `<h2>${title}</h2>
    <div class="stats">${statsHtml}</div>
    ${extra}
    <div class="actions">${buttons}<button class="btn ghost" data-act="undo">⌫ Undo last entry</button></div>`;
}

function previousBest(s, pick, better) {
  let best = null;
  for (const x of store.loadSessions()) {
    if (x.type !== s.type || x.id === s.id || !x.darts.length) continue;
    const v = pick(analyze(x), x);
    if (v != null && (best === null || better(v, best))) best = v;
  }
  return best;
}

/** Shared body for checkout-style modes (one finish, 3 visits). */
function finishBody(cur, top) {
  const curDarts = cur.current ? cur.current.darts : [];
  const last = !cur.current && cur.visits.length ? cur.visits[cur.visits.length - 1] : null;
  const left = 3 - curDarts.length;
  const route = checkoutRoute(cur.remaining, left);
  return `
    <div class="hero">
      <div class="hero-s">${top} · visit ${Math.min(cur.visits.length + 1, 3)} of 3</div>
      <div class="hero-v">${cur.remaining}</div>
      <div class="route">${route ? `<span class="route-l">Route</span>${route.map(chip).join('')}` : `<span class="muted small">No checkout with ${left} dart${left === 1 ? '' : 's'}</span>`}</div>
    </div>
    <div class="visit">
      ${visitSlots(curDarts.length ? curDarts : last ? last.darts : [], !curDarts.length && !!last)}
      <div class="visit-total">${last && !curDarts.length ? (last.bust ? 'Bust' : last.darts.some(isTyped) ? last.scored : '') : ''}</div>
    </div>`;
}

function resultDots(attempts, total, labels) {
  return `<div class="dots">${Array.from({ length: total }, (_, i) => {
    const r = attempts[i];
    return `<span class="dotx ${r ? (r.success ? 'ok' : 'no') : i === attempts.length ? 'now' : ''}" title="${labels ? labels[i] : ''}">${r ? (r.success ? '✓' : '✗') : ''}</span>`;
  }).join('')}</div>`;
}

const PLAY = {
  x01: {
    view(s, a) {
      const legs = a.allLegs;
      const leg = legs[legs.length - 1];
      const prev = legs.length > 1 ? legs[legs.length - 2] : null;
      const pending = prev && leg.used === 0 && (s.ack || 0) < legs.length - 1;
      const cur = leg.current ? leg.current.darts : [];
      const last = !leg.current && leg.visits.length ? leg.visits[leg.visits.length - 1] : null;
      const left = 3 - cur.length;
      const route = leg.remaining <= 170 ? checkoutRoute(leg.remaining, left) : null;
      const legDarts = leg.visits.reduce((n, v) => n + v.darts.length, 0) + cur.length;
      const legAvg = legDarts ? ((leg.start - leg.remaining) / legDarts) * 3 : null;
      const visitTotal = cur.length ? cur.reduce((n, d) => n + scoreOf(d), 0) : last ? last.scored : null;

      const routeHtml = route
        ? `<div class="route"><span class="route-l">Checkout</span>${route.map(chip).join('')}</div>`
        : leg.remaining <= 170 && leg.remaining > 1 ? `<div class="route"><span class="muted small">No checkout with ${left} dart${left === 1 ? '' : 's'}</span></div>` : '<div class="route"></div>';

      const recent = leg.visits.slice(-8).map((v) => `<span class="pill ${v.bust ? 'bust' : v.scored >= 100 ? 'ton' : ''}">${v.bust ? 'Bust' : v.scored}</span>`).join('');

      let overlay = '';
      if (pending) {
        const won = a.legInfo[a.legs.length - 1] || {};
        const co = prev.visits[prev.visits.length - 1];
        overlay = `<h2>Leg ${legs.length - 1} won 🎉</h2>
          <div class="stats">${stat('Darts', won.darts ?? '–')}${stat('Leg avg', fmtNum(won.avg))}${stat('Checkout', co ? co.start : '–')}</div>
          <div class="stats">${stat('Session avg', fmtNum(a.avg3))}${stat('Legs won', a.legsWon)}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}</div>
          <div class="actions">
            <button class="btn primary" data-act="nextLeg">Next leg</button>
            <button class="btn" data-act="done">Finish session</button>
            <button class="btn ghost" data-act="undo">⌫ Undo last entry</button>
          </div>`;
      }

      return {
        entry: { left: leg.remaining, mid: cur.length > 0 },
        title: `${s.start} · Leg ${pending ? legs.length - 1 : legs.length}`,
        overlay,
        body: `
          <div class="hero"><div class="hero-v">${leg.remaining}</div>${routeHtml}</div>
          <div class="visit">
            ${visitSlots(cur.length ? cur : last ? last.darts : [], !cur.length && !!last)}
            <div class="visit-total">${visitTotal == null ? '' : last && !cur.length && last.bust ? 'Bust' : visitTotal}</div>
          </div>
          <div class="stats">
            ${stat('Avg', fmtNum(a.avg3))}${stat('Leg avg', fmtNum(legAvg))}${stat('First 9', fmtNum(a.first9))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}
          </div>
          <div class="recent">${recent}</div>`,
      };
    },
    after(s, before, a) {
      const leg = a.legs[a.legs.length - 1];
      if (!leg || leg.current) return;
      visitToast(leg.visits[leg.visits.length - 1]);
    },
    undo(s, a) { s.ack = Math.min(s.ack || 0, a.legsWon); },
    actions(s, render) {
      return { nextLeg: () => { s.ack = analyze(s).legsWon; store.saveSession(s); render(); } };
    },
  },

  bot: {
    view(s, a) {
      const m = a.match;
      const legs = m.legs;
      const completed = legs.filter((l) => l.winner).length;
      const ack = s.ack || 0;
      let overlay = '';
      if (m.over) {
        overlay = finishedOverlay(a.won ? `You won ${m.userWins}–${m.botWins} 🏆` : `Bot won ${m.botWins}–${m.userWins}`,
          `${stat('Your avg', fmtNum(a.avg3))}${stat('Bot avg', fmtNum(a.botAvg))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}`,
          `<p class="muted small center">Level ${s.level} bot · ${s.start}</p>`);
      } else if (completed > ack) {
        const L = legs[ack];
        const mine = L.events.filter((e) => e.who === 'user');
        const d = mine.reduce((n, e) => n + e.darts.length, 0);
        const p = mine.reduce((n, e) => n + e.scored, 0);
        const fin = L.events[L.events.length - 1];
        const won = L.winner === 'user';
        const uw = legs.slice(0, ack + 1).filter((l) => l.winner === 'user').length;
        const bw = ack + 1 - uw;
        overlay = `<h2>${won ? `You won leg ${ack + 1} 🎉` : `Bot won leg ${ack + 1}`}</h2>
          <div class="stats">${stat('Your darts', d)}${stat('Your leg avg', fmtNum(d ? (p / d) * 3 : null))}${stat(won ? 'Your checkout' : 'Bot checkout', fin.start)}</div>
          <div class="score-line">You <b>${uw}</b> – <b>${bw}</b> Bot</div>
          <div class="actions"><button class="btn primary" data-act="ackLeg">Next leg</button><button class="btn ghost" data-act="undo">⌫ Undo last entry</button></div>`;
      }

      const leg = legs[legs.length - 1];
      const cur = leg.current || [];
      const lastUser = [...leg.events].reverse().find((e) => e.who === 'user');
      const lastBot = [...leg.events].reverse().find((e) => e.who === 'bot');
      const left = 3 - cur.length;
      const live = leg.userLive ?? leg.userRem;
      const route = !m.over && live <= 170 ? checkoutRoute(live, left) : null;
      return {
        entry: { left: live, mid: cur.length > 0 },
        title: `Vs bot ${s.level} · Leg ${legs.length}`,
        overlay,
        body: `
          <div class="duel">
            <div class="side on"><div class="side-l">You · legs ${m.userWins}</div><div class="side-v">${live}</div></div>
            <div class="side"><div class="side-l">Bot ${s.level} · legs ${m.botWins}</div><div class="side-v">${leg.botRem}</div></div>
          </div>
          <div class="route">${route ? `<span class="route-l">Checkout</span>${route.map(chip).join('')}` : ''}</div>
          <div class="botline">${lastBot ? `<span class="muted">Bot threw</span> ${lastBot.darts.map(chip).join('')} <b>${lastBot.bust ? 'Bust' : lastBot.scored}</b>` : `<span class="muted small">${leg.userStarts ? 'You throw first this leg' : ''}</span>`}</div>
          <div class="visit">
            ${visitSlots(cur.length ? cur : lastUser ? lastUser.darts : [], !cur.length && !!lastUser)}
            <div class="visit-total">${cur.length ? cur.reduce((n, d) => n + scoreOf(d), 0) : lastUser ? (lastUser.bust ? 'Bust' : lastUser.scored) : ''}</div>
          </div>
          <div class="stats">${stat('Your avg', fmtNum(a.avg3))}${stat('Bot avg', fmtNum(a.botAvg))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}</div>`,
      };
    },
    sync(s, a) { s.bot = a.match.bots; },
    after(s, before, a) {
      const count = (x) => x.match.legs.reduce((n, l) => n + l.events.filter((e) => e.who === 'user').length, 0);
      if (count(a) === count(before)) return;
      const legs = a.match.legs;
      for (let i = legs.length - 1; i >= 0; i--) {
        const ev = [...legs[i].events].reverse().find((e) => e.who === 'user');
        if (ev) { if (!ev.checkout) visitToast(ev); break; }
      }
    },
    undo(s, a) {
      s.bot = a.match.bots;
      s.ack = Math.min(s.ack || 0, a.match.legs.filter((l) => l.winner).length);
    },
    actions(s, render) {
      return { ackLeg: () => { s.ack = (s.ack || 0) + 1; store.saveSession(s); render(); } };
    },
  },

  treble: {
    view(s, a) {
      const n = s.target;
      const v = visitOf(s.darts.slice(0, a.total));
      const visitNo = Math.min(Math.floor(a.darts / 3) + 1, s.visits);
      let overlay = '';
      if (a.finished) {
        const prevBest = previousBest(s, (x, raw) => (raw.target === n && raw.visits === s.visits && x.finished ? x.score : null), (p, q) => p > q);
        overlay = finishedOverlay(`T${n} drill done${prevBest != null && a.score > prevBest ? ' — new best! 🏆' : ''}`,
          `${stat('Score', a.score)}${stat(`T${n} hits`, a.trebles, fmtPct(a.treblePct))}${stat(`${n}s hit`, fmtPct(a.numberPct))}${stat('3-dart avg', fmtNum(a.avg3))}`,
          prevBest != null ? `<p class="muted center small">Previous best: ${prevBest}</p>` : '');
      }
      return {
        title: `T${n} drill`,
        overlay,
        quick: [{ code: 'S' + n, label: String(n) }, { code: 'T' + n, label: 'T' + n, cls: 'q-t' }, { code: 'D' + n, label: 'D' + n, cls: 'q-d' }],
        body: `
          <div class="hero"><div class="hero-v">T${n}</div><div class="hero-s">Visit ${visitNo} / ${s.visits}</div></div>
          <div class="visit">${slots(v.shown, v.dim)}<div class="visit-total">${v.shown.length ? v.shown.reduce((x, d) => x + scoreOf(d), 0) : ''}</div></div>
          <div class="stats">${stat('Score', a.score)}${stat(`T${n}`, a.trebles, fmtPct(a.treblePct))}${stat(`${n}s`, fmtPct(a.numberPct))}${stat('Avg', fmtNum(a.avg3))}</div>`,
      };
    },
  },

  atc: {
    view(s, a) {
      const t = a.target;
      const label = t == null ? '✓' : dblName(t);
      const v = visitOf(s.darts);
      let overlay = '';
      if (a.finished) {
        const prevBest = previousBest(s, (x) => (x.finished ? x.darts : null), (p, q) => p < q);
        overlay = finishedOverlay(`Round the clock done${prevBest != null && a.darts < prevBest ? ' — new best! 🏆' : ''}`,
          `${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.dblPct))}${stat('Visits', Math.ceil(a.darts / 3))}`,
          prevBest != null ? `<p class="muted center small">Previous best: ${prevBest} darts</p>` : '');
      }
      return {
        title: 'Doubles round the clock',
        overlay,
        quick: t == null ? [] : [{ code: 'D' + t, label: `✓ Hit ${label}`, cls: 'q-hit' }, { code: 'M', label: '✗ Missed', cls: 'q-miss' }],
        body: `
          <div class="hero">
            <div class="hero-v">${label}</div>
            <div class="hero-s">${a.idx} / ${ATC_TARGETS.length} doubles</div>
            <div class="progress"><div style="width:${(a.idx / ATC_TARGETS.length) * 100}%"></div></div>
          </div>
          <div class="visit">${slots(v.shown, v.dim)}<div class="visit-total"></div></div>
          <div class="stats">${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.dblPct))}${stat(`On ${label}`, a.dbl['D' + t]?.a ?? 0, 'darts')}</div>`,
      };
    },
  },

  bobs: {
    view(s, a) {
      const t = a.target;
      const label = t == null ? '–' : dblName(t);
      const val = t == null ? 0 : bobValue(t);
      const last = a.rounds[a.rounds.length - 1];
      const prevBest = previousBest(s, (x) => (x.finished ? x.score : null), (p, q) => p > q);
      let overlay = '';
      if (a.finished) {
        overlay = finishedOverlay(a.survived ? `Bob's 27: ${a.score} points${prevBest != null && a.score > prevBest ? ' 🏆' : ''}` : `Game over at ${dblName(a.outAt)}`,
          `${stat('Score', a.score)}${stat('Doubles hit', `${a.dblH}/${a.dblA}`, fmtPct(a.dblPct))}${stat('Out at', a.survived ? '– (survived)' : dblName(a.outAt))}`,
          prevBest != null ? `<p class="muted center small">Best so far: ${prevBest}</p>` : '');
      }
      return {
        title: "Bob's 27",
        overlay,
        quick: t == null ? [] : [{ code: 'D' + t, label: `✓ Hit ${label}`, cls: 'q-hit' }, { code: 'M', label: '✗ Missed', cls: 'q-miss' }],
        body: `
          <div class="hero">
            <div class="hero-v">${label}</div>
            <div class="hero-s">Round ${Math.min(a.round + 1, 21)} / 21 · each hit +${val}, no hits −${val}</div>
            <div class="bigscore">Score <b>${a.score}</b></div>
          </div>
          <div class="visit">
            ${slots(a.current.length ? a.current : last ? last.darts : [], !a.current.length && !!last)}
            <div class="visit-total ${last && !a.current.length ? (last.delta > 0 ? 'up' : 'down') : ''}">${last && !a.current.length ? (last.delta > 0 ? '+' : '') + last.delta : ''}</div>
          </div>
          <div class="stats">${stat('Score', a.score)}${stat('Hit rate', fmtPct(a.dblPct))}${stat('Best', prevBest ?? '–')}</div>`,
      };
    },
  },

  cricket: {
    view(s, a) {
      const GLYPH = ['', '/', 'X', 'Ⓧ'];
      const v = visitOf(s.darts.slice(0, a.darts));
      const n = a.next;
      let overlay = '';
      if (a.finished) {
        const prevBest = previousBest(s, (x) => (x.finished ? x.darts : null), (p, q) => p < q);
        overlay = finishedOverlay(`All closed in ${a.darts} darts${prevBest != null && a.darts < prevBest ? ' 🏆' : ''}`,
          `${stat('Darts', a.darts)}${stat('MPR', fmtNum(a.mpr, 2))}${stat('Visits', Math.ceil(a.darts / 3))}`,
          prevBest != null ? `<p class="muted center small">Best so far: ${prevBest} darts</p>` : '');
      }
      const grid = CRICKET_NUMS.map((x) => `<div class="cr ${a.marks[x] >= 3 ? 'closed' : ''} ${x === n ? 'next' : ''}"><span class="cr-n">${x === 25 ? 'Bull' : x}</span><span class="cr-m">${GLYPH[a.marks[x]]}</span></div>`).join('');
      const quick = n == null ? [] : n === 25
        ? [{ code: 'S25', label: '25' }, { code: 'D25', label: 'Bull', cls: 'q-d' }]
        : [{ code: 'S' + n, label: String(n) }, { code: 'D' + n, label: 'D' + n, cls: 'q-d' }, { code: 'T' + n, label: 'T' + n, cls: 'q-t' }];
      return {
        title: 'Cricket practice',
        overlay,
        quick,
        body: `
          <div class="crgrid">${grid}</div>
          <div class="visit">${slots(v.shown, v.dim)}<div class="visit-total"></div></div>
          <div class="stats">${stat('Darts', a.darts)}${stat('MPR', fmtNum(a.mpr, 2))}${stat('Closed', `${a.closed}/7`)}</div>`,
      };
    },
  },

  checkout: {
    view(s, a) {
      const idx = a.attempts.length;
      const total = s.targets.length;
      const dots = resultDots(a.attempts, total, s.targets);
      if (a.finished) {
        return {
          title: 'Checkout practice',
          overlay: finishedOverlay('Checkout practice done',
            `${stat('Checked out', `${a.success}/${total}`, fmtPct(a.successPct))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat('Best finish', a.highCheckout || '–')}`),
          body: dots,
        };
      }
      const target = s.targets[idx];
      const cur = a.current || replayLeg(target, [], 3);
      return {
        entry: { left: cur.remaining, mid: !!cur.current },
        title: `Checkout ${idx + 1} / ${total}`,
        body: `${finishBody(cur, `Finish ${target}`)}
          <div class="stats">${stat('Checked out', `${a.success}/${idx}`)}${stat('Success', fmtPct(a.successPct))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}</div>
          ${dots}`,
      };
    },
    after(s, before, a) {
      if (a.attempts.length > before.attempts.length) {
        const r = a.attempts[a.attempts.length - 1];
        if (r.success) { toast(`✓ ${r.target} checked out in ${r.darts} darts`, 'good'); haptic([30, 40, 30]); }
        else toast(`✗ Missed ${r.target}`, 'bad');
      } else bustToast(a.current);
    },
  },

  ladder: {
    view(s, a) {
      const idx = a.attempts.length;
      const dots = resultDots(a.attempts, s.count, a.attempts.map((x) => x.target));
      if (a.finished) {
        return {
          title: '121 ladder',
          overlay: finishedOverlay(`Ladder done: reached ${a.target}`,
            `${stat('Checked out', `${a.success}/${s.count}`, fmtPct(a.successPct))}${stat('Highest finish', a.best || '–')}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}`),
          body: dots,
        };
      }
      const cur = a.current || replayLeg(a.target, [], 3);
      return {
        entry: { left: cur.remaining, mid: !!cur.current },
        title: `Ladder ${idx + 1} / ${s.count}`,
        body: `${finishBody(cur, `Target ${a.target}`)}
          <div class="stats">${stat('Target', a.target)}${stat('Best', a.best || '–')}${stat('Checked out', `${a.success}/${idx}`)}</div>
          ${dots}`,
      };
    },
    after(s, before, a) {
      if (a.attempts.length > before.attempts.length) {
        const r = a.attempts[a.attempts.length - 1];
        if (r.success) { toast(`✓ ${r.target}! Up to ${a.target}`, 'good'); haptic([30, 40, 30]); }
        else toast(`✗ Missed ${r.target}${a.target < r.target ? ` · down to ${a.target}` : ''}`, 'bad');
      } else bustToast(a.current);
    },
  },

  dragon: {
    view(s, a) {
      const t = a.target;
      const label = t == null ? '🐉' : dragonName(t);
      const v = visitOf(s.darts.slice(0, a.darts));
      let overlay = '';
      if (a.finished) {
        const prevBest = previousBest(s, (x, raw) => (x.finished && raw.variant === s.variant ? x.darts : null), (p, q) => p < q);
        overlay = finishedOverlay(`Dragon slain in ${a.darts} darts 🐉${prevBest != null && a.darts < prevBest ? ' 🏆' : ''}`,
          `${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.hitPct))}${stat('Visits', Math.ceil(a.darts / 3))}`,
          prevBest != null ? `<p class="muted center small">Best so far: ${prevBest} darts</p>` : '');
      }
      const trail = a.targets.map((x, i) => `<span class="tr ${i < a.idx ? 'done' : i === a.idx ? 'now' : ''}">${dragonName(x)}</span>`).join('');
      return {
        title: 'Chase the Dragon',
        overlay,
        quick: t == null ? [] : [{ code: t, label: `✓ Hit ${label}`, cls: 'q-hit' }, { code: 'M', label: '✗ Missed', cls: 'q-miss' }],
        body: `
          <div class="hero">
            <div class="hero-v">${label}</div>
            <div class="hero-s">${a.idx} / ${a.total} targets</div>
            <div class="progress"><div style="width:${(a.idx / a.total) * 100}%"></div></div>
          </div>
          <div class="trail">${trail}</div>
          <div class="visit">${slots(v.shown, v.dim)}<div class="visit-total"></div></div>
          <div class="stats">${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.hitPct))}${stat(`On ${label}`, a.perTarget[t] ?? 0, 'darts')}</div>`,
      };
    },
  },

  halve: {
    view(s, a) {
      const r = a.round;
      const last = a.rounds[a.rounds.length - 1];
      let overlay = '';
      if (a.finished) {
        const prevBest = previousBest(s, (x) => (x.finished ? x.score : null), (p, q) => p > q);
        overlay = finishedOverlay(`Halve-It: ${a.score} points${prevBest != null && a.score > prevBest ? ' 🏆' : ''}`,
          `${stat('Score', a.score)}${stat('Halved', `${a.halvings}×`)}${stat('Hit rate', fmtPct(a.hitPct))}`,
          prevBest != null ? `<p class="muted center small">Best so far: ${prevBest}</p>` : '');
      }
      const curPts = r ? a.current.reduce((x, d) => x + halvePoints(r, d), 0) : 0;
      const quick = r == null ? []
        : r.n ? [{ code: 'S' + r.n, label: String(r.n) }, { code: 'D' + r.n, label: 'D' + r.n, cls: 'q-d' }, { code: 'T' + r.n, label: 'T' + r.n, cls: 'q-t' }, { code: 'M', label: '✗', cls: 'q-miss' }]
          : r.key === 'B' ? [{ code: 'S25', label: '25' }, { code: 'D25', label: 'Bull', cls: 'q-d' }, { code: 'M', label: '✗ Missed', cls: 'q-miss' }]
            : [{ code: 'M', label: '✗ Missed', cls: 'q-miss' }];
      let total = '';
      let cls = '';
      if (a.current.length) { total = `+${curPts}`; cls = curPts ? 'up' : ''; }
      else if (last) { total = last.halved ? '½' : `+${last.gained}`; cls = last.halved ? 'down' : 'up'; }
      const strip = HALVE_ROUNDS.map((x, i) => {
        const done = a.rounds[i];
        return `<span class="tr ${done ? (done.halved ? 'half' : 'done') : i === a.roundNo ? 'now' : ''}">${x.n ?? (x.key === 'B' ? 'Bull' : x.key)}<small>${done ? (done.halved ? '½' : '+' + done.gained) : ''}</small></span>`;
      }).join('');
      return {
        title: 'Halve-It',
        overlay,
        quick,
        body: `
          <div class="hero">
            <div class="hero-v ${r && !r.n && r.key !== 'B' ? 'hero-words' : ''}">${r ? r.label : '✓'}</div>
            <div class="hero-s">Round ${Math.min(a.roundNo + 1, HALVE_ROUNDS.length)} / ${HALVE_ROUNDS.length}${r && !r.n && r.key !== 'B' ? ' · use Double/Treble on the pad' : ''}</div>
            <div class="bigscore">Score <b>${a.score}</b></div>
          </div>
          <div class="trail">${strip}</div>
          <div class="visit">
            ${slots(a.current.length ? a.current : last ? last.darts : [], !a.current.length && !!last)}
            <div class="visit-total ${cls}">${total}</div>
          </div>`,
      };
    },
    after(s, before, a) {
      if (a.rounds.length > before.rounds.length) {
        const r = a.rounds[a.rounds.length - 1];
        if (r.halved) { toast(`Halved! ${r.before} → ${r.score}`, 'bad'); haptic([40, 30, 40]); }
      }
    },
  },
};

const dragonName = (code) => (code === 'S25' ? '25' : code === 'D25' ? 'Bull' : code);

function visitToast(v) {
  if (!v || v.checkout) { if (v?.checkout) haptic([30, 40, 30]); return; }
  if (v.bust) { toast('Bust!', 'bad'); haptic([40, 30, 40]); }
  else if (v.scored === 180) toast('ONE HUNDRED AND EIGHTY!', 'good');
  else if (v.scored >= 100) toast(`Ton${v.scored > 100 ? '-' + (v.scored - 100) : ''}!`, 'good');
}

function bustToast(cur) {
  if (cur && !cur.current && cur.visits.length && cur.visits[cur.visits.length - 1].bust) toast('Bust!', 'bad');
}

// ---------- 1-hour practice session ----------

function startTimer(s, block) {
  const t = (s.timers[block] ||= { elapsed: 0, since: 0 });
  if (!t.since) t.since = Date.now();
}
function stopTimer(s, block) {
  const t = s.timers[block];
  if (t && t.since) { t.elapsed += Date.now() - t.since; t.since = 0; }
}

/** Custom button row for drills that only need a few answers. */
function miniPad(buttons, locked = false) {
  const dis = locked ? 'disabled' : '';
  return `<div class="pad">
    <div class="quick q${buttons.length}">${buttons.map((b) => `<button class="k q big ${b.cls || ''}" data-act="dart" data-code="${b.code}" ${dis}>${b.label}</button>`).join('')}</div>
    <button class="k undo" data-act="undo">⌫ Undo</button>
  </div>`;
}

function hourView() {
  const s = store.getActive('hour');
  if (!s) {
    history.replaceState(null, '', '#/hour');
    return setupView('hour');
  }
  s.parts ||= {}; s.timers ||= {}; s.timeUp ||= {};
  inPlay = true;
  requestWake();

  const step = () => STEPS[s.step] || STEPS[STEPS.length - 1];
  const block = () => BLOCKS.find((b) => b.key === step().block);
  const part = () => (s.parts[step().key] ||= []);
  const rebuild = () => { s.darts = STEPS.flatMap((st) => s.parts[st.key] || []); };

  // Drop time from an app that was closed for ages while the timer ran.
  for (const t of Object.values(s.timers)) if (t.since && Date.now() - t.since > 3 * 3600e3) t.since = 0;
  if (!s.paused) startTimer(s, block().key);
  store.saveSession(s);

  const remaining = () => block().min * 60000 - blockElapsed(s.timers[block().key]);

  const paintTimer = () => {
    const left = remaining();
    const txt = left >= 0 ? fmtClock(left) : '+' + fmtClock(-left);
    document.querySelectorAll('[data-timer]').forEach((el) => {
      el.textContent = txt;
      el.classList.toggle('over', left < 0);
    });
    return left;
  };
  const updateTimer = () => {
    const left = paintTimer();
    const b = block().key;
    if (left <= 0 && !s.timeUp[b]) {
      s.timeUp[b] = true;
      store.saveSession(s);
      navigator.vibrate?.([300, 150, 300, 150, 300]);
      render();
    }
  };
  const ticker = setInterval(updateTimer, 500);
  cleanup = () => {
    clearInterval(ticker);
    stopTimer(s, block().key);
    store.saveSession(s);
  };

  const render = () => {
    const a = analyzeHour(s);
    const st = step();
    const b = block();
    const inBlock = STEPS.filter((x) => x.block === b.key);
    const pos = inBlock.indexOf(st);
    const last = s.step >= STEPS.length - 1;
    const nextSt = STEPS[s.step + 1];
    const nextLabel = last ? 'Finish ✓' : nextSt.block !== b.key ? `Next: ${BLOCKS.find((x) => x.key === nextSt.block).title} ›` : 'Next drill ›';
    const left = remaining();
    const v = HOUR[st.key](s, a.steps[st.key], a);

    const strip = BLOCKS.map((x) => {
      const cls = x.key === b.key ? 'now' : BLOCKS.indexOf(x) < BLOCKS.indexOf(b) ? 'done' : '';
      return `<div class="hb ${cls}" style="flex:${x.min}"><span>${x.title}</span></div>`;
    }).join('');

    app.innerHTML = `<div class="play">
      ${bar('1-hour practice', `<button class="text-btn" data-act="end">End</button>`)}
      <div class="htop">
        <div class="hstrip">${strip}</div>
        <div class="hrow">
          <div class="hinfo">
            <div class="muted small">Block ${BLOCKS.indexOf(b) + 1} of ${BLOCKS.length}${inBlock.length > 1 ? ` · drill ${pos + 1} of ${inBlock.length}` : ''}</div>
            <div class="htitle">${st.title}</div>
          </div>
          <div class="hclock ${left < 0 ? 'over' : ''}" data-timer>${left >= 0 ? fmtClock(left) : '+' + fmtClock(-left)}</div>
          <button class="mini" data-act="pause" aria-label="${s.paused ? 'Resume timer' : 'Pause timer'}">${s.paused ? '▶' : '❚❚'}</button>
        </div>
        ${s.timeUp[b.key] ? `<div class="hdone">⏰ ${b.min} minutes of ${b.title.toLowerCase()} done. Move on when you're ready.</div>` : ''}
        <div class="hnav">
          <button class="text-btn" data-act="prev" ${s.step === 0 ? 'disabled' : ''}>‹ Back</button>
          <button class="text-btn ${s.timeUp[b.key] || v.finished ? 'go-on' : ''}" data-act="next">${nextLabel}</button>
        </div>
      </div>
      <main class="play-main">${v.body}</main>
      ${v.pad === 'full' ? entryPad(v.entry, !!v.finished, v.quick) : v.pad || ''}
    </div>`;
    paintTimer();
  };

  const goStep = (n) => {
    const oldBlock = block().key;
    if (n >= STEPS.length) return finish();
    s.step = Math.max(0, n);
    if (block().key !== oldBlock) {
      stopTimer(s, oldBlock);
      if (!s.paused) startTimer(s, block().key);
    }
    resetInput();
    store.saveSession(s);
    render();
    window.scrollTo(0, 0);
  };

  const finish = () => {
    stopTimer(s, block().key);
    s.step = STEPS.length - 1;
    closeSession('hour', s);
    go(s.darts.length ? `#/compare/${s.id}` : '#/');
  };

  const throwDart = (code) => addDarts([code]);
  const addDarts = (codes) => {
    const st = step();
    const before = analyzeHour(s).steps[st.key];
    if (HOUR[st.key](s, before).finished) return;
    part().push(...codes);
    rebuild();
    resetInput();
    store.saveSession(s);
    haptic();
    HOUR[st.key].after?.(before, analyzeHour(s).steps[st.key], s);
    render();
  };

  actions = {
    mod: (d) => { mod = mod === d.m ? 'S' : d.m; render(); },
    num: (d) => throwDart(mod + d.n),
    dart: (d) => throwDart(d.code),
    undo: () => {
      const p = part();
      if (!p.length) return;
      popEntry(p);
      resetInput();
      rebuild();
      store.saveSession(s);
      haptic(6);
      render();
    },
    ...entryActions(() => HOUR[step().key](s, analyzeHour(s).steps[step().key]).entry, addDarts, render),
    pause: () => {
      s.paused = !s.paused;
      if (s.paused) stopTimer(s, block().key); else startTimer(s, block().key);
      store.saveSession(s);
      render();
    },
    prev: () => goStep(s.step - 1),
    next: () => goStep(s.step + 1),
    end: () => {
      if (!confirm('End the 1-hour session? Everything so far is saved.')) return;
      finish();
    },
  };
  render();
}

const ratingLegend = `<p class="muted small center">Pro 50+ · High amateur 15–30 · Amateur 5–15</p>`;

function survivalView(r, names) {
  const cur = r.current;
  const lastGame = !cur.darts.length && r.attempts.length ? r.attempts[r.attempts.length - 1] : null;
  const dartNo = cur.darts.length % names.length;
  return `
    <div class="hero">
      <div class="hero-s">${names.length > 1 ? `Dart ${dartNo + 1}: aim at` : 'Aim at'}</div>
      <div class="hero-v">${r.target}</div>
      ${names.length > 1 ? `<div class="route">${names.map((n, i) => `<span class="chip ${i === dartNo ? 'chip-now' : ''}">${n}</span>`).join('')}</div>` : ''}
    </div>
    <div class="stats">${stat('Points', cur.points)}${stat('Best today', r.best)}${stat('Games', r.attempts.length + (cur.darts.length ? 1 : 0))}</div>
    ${lastGame ? `<div class="card center"><b>Game over: ${lastGame.points} pts</b> · ${survivalRating(lastGame.points)}<div class="muted small">Throw again for a new game, or tap Next.</div></div>`
      : `<p class="muted small center">Single 1 · Double 2 · Treble 3. Miss the number and it's game over.</p>`}
    ${ratingLegend}`;
}

function survivalPad(t) {
  return miniPad([
    { code: 'S' + t, label: `S${t}` },
    { code: 'D' + t, label: `D${t}`, cls: 'q-d' },
    { code: 'T' + t, label: `T${t}`, cls: 'q-t' },
    { code: 'M', label: 'Miss', cls: 'q-miss' },
  ]);
}

function survivalAfter(b, a) {
  if (a.attempts.length > b.attempts.length) {
    const g = a.attempts[a.attempts.length - 1];
    toast(`Game over · ${g.points} pts · ${survivalRating(g.points)}`, g.points >= 15 ? 'good' : 'bad');
  }
}

function singlesStep(stepKey) {
  return {
    view(s, r, a) {
      const need = (a || analyzeHour(s)).need;
      if (r.finished) {
        return {
          finished: true,
          body: `<div class="hero"><div class="hero-s">All 20 done</div><div class="hero-v">✓</div></div>
            <div class="card center">Finished in <b>${r.rounds.length}</b> rounds. Tap Next for the next drill.</div>`,
          pad: miniPad([{ code: 'M', label: 'Done' }], true),
        };
      }
      const cur = r.current;
      return {
        body: `
          <div class="hero">
            <div class="hero-s">Number ${r.idx + 1} of ${r.total} · big single only</div>
            <div class="hero-v">${r.target}</div>
          </div>
          <div class="visit">${slots(cur.map((d) => (d === 'M' ? 'M' : d)))}</div>
          <div class="progress"><div style="width:${(r.idx / r.total) * 100}%"></div></div>
          <p class="muted small center">Need ${need} of 3 in the big single to go up. Fail and you go back one. Doubles, trebles and the small single don't count.</p>`,
        pad: miniPad([
          { code: 'S' + r.target, label: `✓ Big ${r.target}`, cls: 'q-hit' },
          { code: 'M', label: '✗ Missed', cls: 'q-miss' },
        ]),
      };
    },
    after(b, a) {
      if (a.rounds.length > b.rounds.length) {
        const x = a.rounds[a.rounds.length - 1];
        if (a.finished) toast('✓ All 20 done!', 'good');
        else if (x.pass) toast(`✓ ${x.hits}/3 · up to ${a.target}`, 'good');
        else toast(`✗ ${x.hits}/3 · ${a.target === x.target ? `stay on ${a.target}` : `back to ${a.target}`}`, 'bad');
      }
    },
  };
}

const HOUR = {
  warm: () => ({
    body: `
      <div class="hero"><div class="hero-s">Warm-up timer</div><div class="hero-v" data-timer></div></div>
      <div class="route">${WARMUP_CYCLE.map((n) => `<span class="chip">${n}</span>`).join('<span class="muted">→</span>')}<span class="muted">↻</span></div>
      <div class="card">
        <p>Throw at the <b>20</b>, then <b>6</b>, <b>3</b>, <b>11</b> and the <b>bull</b>, then start again.</p>
        <p>Once you hit the number (single, double or treble), switch to the next target.</p>
        <p class="muted">Your score doesn't matter. This is just to warm up your arm and muscles and find your rhythm. Nothing to enter, just throw.</p>
      </div>`,
  }),
  s20: (s, r) => ({ body: survivalView(r, ['20']), pad: survivalPad(20) }),
  s201918: (s, r) => ({ body: survivalView(r, ['20', '19', '18']), pad: survivalPad(r.target) }),
  s65: (s, r) => {
    const cur = r.current;
    const total = cur.reduce((x, d) => x + scoreOf(d), 0);
    const recent = r.visits.slice(-12).map((v) => `<span class="pill ${v.ok ? 'ton' : 'bust'}">${v.score}</span>`).join('');
    if (r.finished) {
      return {
        finished: true,
        body: `<div class="hero"><div class="hero-s">10 visits done</div><div class="hero-v">${r.ok}/10</div></div>
          <div class="recent">${recent}</div>
          <div class="card center">${r.ok}/10 visits scored 65 or more.<br><button class="btn ghost" data-act="undo">⌫ Undo last entry</button></div>`,
        pad: 'full',
      };
    }
    return {
      body: `
        <div class="hero">
          <div class="hero-s">${r.limit ? `Visit ${r.visits.length + 1} of ${r.limit}` : `Visit ${r.visits.length + 1}`} · score 65+</div>
          <div class="hero-v">${cur.length ? total : r.visits.length ? r.visits[r.visits.length - 1].score : '–'}</div>
        </div>
        <div class="visit">${visitSlots(cur)}</div>
        <div class="stats">${stat('65+ visits', `${r.ok}/${r.visits.length}`)}${stat('Rate', fmtPct(r.visits.length ? (r.ok / r.visits.length) * 100 : null))}</div>
        <div class="recent">${recent}</div>`,
      pad: 'full',
      entry: { left: null, mid: cur.length > 0 },
      quick: [{ code: 'T20', label: 'T20', cls: 'q-t' }, { code: 'S20', label: 'S20' }, { code: 'S1', label: 'S1' }, { code: 'S5', label: 'S5' }],
    };
  },
  singlesUp: (s, r, a) => singlesStep('singlesUp').view(s, r, a),
  singlesDown: (s, r, a) => singlesStep('singlesDown').view(s, r, a),
  singlesOddEven: (s, r, a) => singlesStep('singlesOddEven').view(s, r, a),
  co41: (s, r) => {
    const live = r.current;
    const curDarts = live.current ? live.current.darts : [];
    const route = checkoutRoute(live.remaining, 3 - curDarts.length);
    const dots = r.results.slice(-15).map((x) => `<span class="dotx ${x.ok ? 'ok' : 'no'}">${x.ok ? '✓' : '✗'}</span>`).join('');
    return {
      body: `
        <div class="hero">
          <div class="hero-s">Checkout ${r.target} · 3 darts</div>
          <div class="hero-v">${live.remaining}</div>
          <div class="route">${route ? `<span class="route-l">Route</span>${route.map(chip).join('')}` : `<span class="muted small">No finish left</span>`}</div>
        </div>
        <div class="visit">${visitSlots(curDarts)}</div>
        <div class="stats">${stat('Highest', r.best || '–')}${stat('Made', `${r.made}/${r.results.length}`)}${stat('To go', 60 - r.target + 1)}</div>
        <div class="dots">${dots}</div>
        <p class="muted small center">41 → 60, one visit each. Miss and you start again at 41.</p>`,
      pad: 'full',
      entry: { left: live.remaining, mid: curDarts.length > 0 },
    };
  },
  bullCo: (s, r) => {
    const cur = r.current;
    const left = r.target - cur.reduce((x, d) => x + scoreOf(d), 0);
    const plan = bullSetup(r.target);
    const dartNo = cur.length;
    const hint = dartNo === 2
      ? (left === 50 ? 'Now the bull to finish!' : 'Set-up missed: throw dart 3 at the bull anyway.')
      : '';
    const dots = r.results.slice(-15).map((x) => `<span class="dotx ${x.ok ? 'ok' : 'no'}">${x.ok ? '✓' : '✗'}</span>`).join('');
    return {
      body: `
        <div class="hero">
          <div class="hero-s">Bull finish ${r.target} · dart ${Math.min(dartNo + 1, 3)} of 3</div>
          <div class="hero-v">${left}</div>
          <div class="route">${plan ? `<span class="route-l">Plan</span>${plan.map(chip).join('')}` : ''}</div>
        </div>
        <div class="visit">${slots(cur)}</div>
        ${hint ? `<p class="center"><b>${hint}</b></p>` : ''}
        <div class="stats">${stat('Highest', r.best || '–')}${stat('Made', `${r.made}/${r.results.length}`)}${stat('Bulls', r.bulls)}</div>
        <div class="dots">${dots}</div>
        <p class="muted small center">Hit and you go up 1, miss and you go down 1 (lowest 81). The last dart always goes at the bull.</p>`,
      pad: 'full',
    };
  },
  bullUp: (s, r) => ({
    body: `
      <div class="hero"><div class="hero-s">Bull-up · one dart in hand</div><div class="hero-v">${r.throws ? fmtPct(r.bullPct) : '–'}</div><div class="hero-s">bullseye</div></div>
      <div class="stats">${stat('Throws', r.throws)}${stat('Bull', r.bull)}${stat('25', r.outer)}${stat('25 or bull', fmtPct(r.anyPct))}</div>
      <div class="card"><p>Put two darts away. Throw one dart at the bull, fetch it, and throw again.</p><p class="muted">Practises the bull-up before a match: one dart, no second chance.</p></div>`,
    pad: miniPad([
      { code: 'D25', label: 'Bull', cls: 'q-d' },
      { code: 'S25', label: '25' },
      { code: 'M', label: 'Miss', cls: 'q-miss' },
    ]),
  }),
};
HOUR.s20.after = survivalAfter;
HOUR.s201918.after = survivalAfter;
HOUR.s65.after = (b, a) => {
  if (a.visits.length > b.visits.length) {
    const v = a.visits[a.visits.length - 1];
    toast(`${v.score} ${v.ok ? '✓ 65+' : '✗ under 65'}`, v.ok ? 'good' : 'bad');
  }
};
for (const k of ['singlesUp', 'singlesDown', 'singlesOddEven']) HOUR[k].after = singlesStep(k).after;
HOUR.co41.after = (b, a) => {
  if (a.results.length > b.results.length) {
    const x = a.results[a.results.length - 1];
    if (x.ok) toast(x.target === 60 ? '✓ 60 done! All the way: back to 41' : `✓ ${x.target} out · next ${a.target}`, 'good');
    else toast(`✗ ${x.target} missed · back to 41`, 'bad');
  }
};
HOUR.bullCo.after = (b, a) => {
  if (a.results.length > b.results.length) {
    const x = a.results[a.results.length - 1];
    if (x.ok) toast(`✓ ${x.target} on the bull · next ${a.target}`, 'good');
    else toast(`✗ ${x.target} missed · next ${a.target}`, 'bad');
  }
};

// ---------- 1-hour practice: comparison ----------

function compareView(id) {
  const s = store.getSession(id);
  if (!s || s.type !== 'hour') return sessionView(id);
  const c = compareHour(s, store.loadSessions());
  const show = (r, v) => (v == null ? '–' : r.highest && v === 0 ? 'none' : `${v}${r.unit || ''}`);
  const cell = (r, x) => {
    if (!x) return '<td class="cmp">–</td>';
    // The size of a jump from or to "none made" means nothing, so show only its direction.
    const by = r.highest && (!r.value || !x.value) ? '' : ` ${Math.abs(x.diff)}${r.unit || ''}`;
    const mark = { better: `▲${by}`, worse: `▼${by}`, same: 'same' }[x.result] || '–';
    return `<td class="cmp ${x.result || ''}">${mark}<small>${show(r, x.value)}</small></td>`;
  };
  const tally = (label, t) => `<div class="stat"><div class="stat-l">${label}</div>
    <div class="cmp-sum"><span class="cmp better">▲ ${t.better}</span><span class="cmp same">= ${t.same}</span><span class="cmp worse">▼ ${t.worse}</span></div></div>`;

  const rows = BLOCKS.map((b) => {
    const list = c.rows.filter((r) => r.block === b.key);
    if (!list.length) return '';
    return `<tr class="cmp-h"><th colspan="${c.count ? 4 : 2}">${b.title}</th></tr>` + list.map((r) =>
      `<tr><td>${r.label}</td><td class="cmp now">${show(r, r.value)}</td>${c.count ? cell(r, r.prev) + cell(r, r.avg) : ''}</tr>`).join('');
  }).join('');

  const intro = c.count
    ? `<div class="stats">${tally('vs previous', c.vsPrev)}${tally('vs average', c.vsAvg)}</div>
       <p class="muted small center"><span class="cmp better">▲ better</span> · <span class="cmp same">= same</span> · <span class="cmp worse">▼ worse</span><br>Small numbers are your earlier results</p>`
    : `<div class="card center">This is your first 1-hour practice. Next time you'll see here what got better.</div>`;
  const foot = c.count
    ? `<p class="muted small">Previous: ${fmtDate(c.previous.date)}. Average: ${c.count === 1 ? 'the 1 session' : `the ${c.count} sessions`} before this one. – means you didn't play that drill.</p>`
    : '';

  app.innerHTML = `${bar('Practice result')}
    <main class="page">
      <p class="muted">${fmtDate(s.date)} · ${s.darts.length} darts</p>
      ${intro}
      <table class="tbl cmp-tbl"><thead><tr><th>Drill</th><th>This</th>${c.count ? '<th>Previous</th><th>Average</th>' : ''}</tr></thead><tbody>${rows}</tbody></table>
      ${foot}
      <div class="actions">
        <button class="btn primary" data-act="done">Done</button>
        <button class="btn" data-act="details">Session details</button>
      </div>
    </main>`;
  actions = { done: () => go('#/'), details: () => go(`#/session/${s.id}`) };
}

// ---------- home ----------

function home() {
  const { month, week } = allAggregates();
  const standalone = matchMedia('(display-mode: standalone)').matches;

  const tiles = GROUPS.map(([g, label]) => `
    <h2 class="section-h">${label}</h2>
    <div class="tiles">${Object.entries(MODES).filter(([, m]) => m.group === g).map(([key, m]) => {
      const active = store.getActive(key);
      return `<a class="tile" href="#/${key}"><span class="tile-i">${m.icon}</span><span class="tile-t">${m.title}</span><span class="tile-d">${active && active.darts.length ? '<span class="badge">Resume</span>' : m.short}</span></a>`;
    }).join('')}</div>`).join('');

  app.innerHTML = `
    <header class="home-h">
      <img src="icons/icon-192.png" alt="" width="40" height="40">
      <div><h1>Darts Trainer</h1><p class="muted small">Last 30 days</p></div>
    </header>
    <main class="page">
      <div class="stats">
        ${stat('3-dart avg', fmtNum(month.avg3))}
        ${stat('Doubles', fmtPct(month.dblPct), month.dblA ? `${month.dblH}/${month.dblA}` : '')}
        ${stat('This week', week.totalDarts, 'darts')}
      </div>
      ${tiles}
      <h2 class="section-h">Progress</h2>
      <a class="card link row-card" href="#/stats">
        <div><div class="card-t">📈 Stats & history</div><div class="muted small">Progress charts, heatmap, doubles, personal bests</div></div>
        <span class="go">Open</span>
      </a>
      ${standalone ? '' : '<p class="muted small center install">Tip: in Chrome tap ⋮ → <b>Install app</b> to put this on your home screen.</p>'}
    </main>`;
}

// ---------- stats ----------

let statsRange = '30';
let statsMetric = 'avg';

const METRICS = {
  avg: { label: 'Average', unit: '', pick: (a) => (a.type === 'x01' || a.type === 'bot') && a.darts >= 3 ? { y: a.avg3, note: a.type === 'bot' ? `vs bot ${a.session.level}` : `${a.legsWon} legs won` } : null },
  dbl: { label: 'Doubles', unit: '%', pick: (a) => a.dblA >= 3 ? { y: a.dblPct, note: `${a.dblH}/${a.dblA} · ${MODE_NAMES[a.type]}` } : null, yMin: 0 },
  treble: { label: 'Trebles', unit: '%', pick: (a) => a.type === 'treble' && a.darts >= 3 ? { y: a.treblePct, note: `T${a.session.target} · ${a.score} pts` } : null, yMin: 0 },
  checkout: { label: 'Checkouts', unit: '%', pick: (a) => a.type === 'checkout' && a.attempts.length ? { y: a.successPct, note: `${a.success}/${a.attempts.length}` } : null, yMin: 0, yMax: 100 },
  bobs: { label: "Bob's 27", unit: '', pick: (a) => a.type === 'bobs' && a.finished ? { y: a.score, note: a.survived ? 'completed' : `out at ${dblName(a.outAt)}` } : null, digits: 0 },
  halve: { label: 'Halve-It', unit: '', pick: (a) => a.type === 'halve' && a.finished ? { y: a.score, note: `halved ${a.halvings}×` } : null, digits: 0, yMin: 0 },
  dragon: { label: 'Dragon darts', unit: '', pick: (a) => a.type === 'dragon' && a.finished && a.session.variant !== 'full' ? { y: a.darts, note: 'fewer is better' } : null, digits: 0 },
  mpr: { label: 'Cricket MPR', unit: '', pick: (a) => a.type === 'cricket' && a.darts >= 9 ? { y: a.mpr, note: a.finished ? `closed in ${a.darts}` : 'unfinished' } : null, digits: 2, yMin: 0 },
};

function statsView() {
  const render = () => {
    const all = store.loadSessions();
    const since = statsRange === 'all' ? 0 : Date.now() - Number(statsRange) * 864e5;
    const agg = aggregate(all, since);
    const ever = aggregate(all);

    const rangeSeg = [['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All']]
      .map(([v, l]) => `<button class="seg-b ${statsRange === v ? 'on' : ''}" data-act="range" data-v="${v}">${l}</button>`).join('');
    const metricSeg = Object.entries(METRICS)
      .map(([k, m]) => `<button class="seg-b ${statsMetric === k ? 'on' : ''}" data-act="metric" data-v="${k}">${m.label}</button>`).join('');

    const ranked = ATC_TARGETS.map((n) => ({ n, r: agg.dbl['D' + n] })).filter((x) => x.r && x.r.a >= 5)
      .map((x) => ({ ...x, p: x.r.h / x.r.a })).sort((p, q) => q.p - p.p);
    const bestWorst = ranked.length >= 2
      ? `<p class="small"><span class="muted">Best:</span> <b>${dblName(ranked[0].n)}</b> ${fmtPct(ranked[0].p * 100)} · <span class="muted">Needs work:</span> <b>${dblName(ranked[ranked.length - 1].n)}</b> ${fmtPct(ranked[ranked.length - 1].p * 100)}</p>`
      : '<p class="muted small">Throw at least 5 darts at a double to rank it.</p>';

    const grid = ATC_TARGETS.map((n) => {
      const r = agg.dbl['D' + n];
      const p = r && r.a ? r.h / r.a : null;
      return `<div class="dcell ${r && r.a >= 3 ? '' : 'empty'}" style="--p:${p ?? 0}" title="${r ? `${r.h}/${r.a}` : 'no darts'}">
        <span class="dcell-n">${dblName(n)}</span><span class="dcell-p">${r && r.a >= 3 ? fmtPct(p * 100) : '–'}</span><span class="dcell-a">${r ? r.a : 0}</span></div>`;
    }).join('');

    const botRows = BOT_LEVELS.filter((l) => ever.botRecord[l]).map((l) => {
      const r = ever.botRecord[l];
      return `<tr><td>Level ${l}</td><td>${r.w}</td><td>${r.l}</td><td>${fmtPct((r.w / (r.w + r.l)) * 100)}</td></tr>`;
    }).join('');

    const history = agg.list.slice().reverse().slice(0, 60).map((a) => `
      <a class="hist" href="#/session/${a.id}">
        <span class="hist-t">${MODE_NAMES[a.type]}${a.type === 'x01' ? ` ${a.session.start}` : a.type === 'treble' ? ` T${a.session.target}` : a.type === 'bot' ? ` ${a.session.level}` : ''}</span>
        <span class="hist-h">${headline(a)}</span>
        <span class="hist-d muted small">${fmtDate(a.date)}</span>
      </a>`).join('') || '<p class="muted center">No sessions in this period.</p>';

    app.innerHTML = `${bar('Stats & history')}
      <main class="page">
        <div class="seg wide">${rangeSeg}</div>
        <div class="stats">
          ${stat('3-dart avg', fmtNum(agg.avg3))}
          ${stat('Doubles', fmtPct(agg.dblPct), agg.dblA ? `${agg.dblH}/${agg.dblA}` : '')}
          ${stat('Darts thrown', agg.totalDarts)}
        </div>
        <div class="stats">${stat('180s', agg.t180)}${stat('140+', agg.t140)}${stat('100+', agg.t100)}</div>

        <h2>Progress</h2>
        <div class="seg wide scroll">${metricSeg}</div>
        <div id="chart"></div>

        <h2>Where your darts land</h2>
        <div id="heat" class="heat"></div>

        <h2>Doubles hit rate</h2>
        ${bestWorst}
        <div class="dgrid">${grid}</div>
        <p class="muted small">Counts every dart thrown at a double: when one dart could finish (X01, bot, checkouts, ladder), plus the round-the-clock and Bob's 27 drills. The small number is darts thrown.</p>

        <h2>Vs bot record</h2>
        ${botRows ? `<table class="tbl"><thead><tr><th>Bot</th><th>Won</th><th>Lost</th><th>Win %</th></tr></thead><tbody>${botRows}</tbody></table>` : '<p class="muted small">No finished matches against the bot yet.</p>'}

        <h2>Personal bests</h2>
        <div class="pbs">
          ${pb('Best session average (X01/bot)', fmtNum(ever.bestAvg))}
          ${pb('Fewest darts in a leg', ever.bestLeg ?? '–')}
          ${pb('Highest checkout', ever.highCheckout || '–')}
          ${pb('Highest bot level beaten', ever.botBeaten ?? '–')}
          ${pb('Best treble drill', ever.bestTreble ? `${ever.bestTreble.score} pts (T${ever.bestTreble.session.target})` : '–')}
          ${pb('Round the clock', ever.bestAtc ? `${ever.bestAtc} darts` : '–')}
          ${pb("Bob's 27", ever.bestBobs ?? '–')}
          ${pb('Cricket', ever.bestCricket ? `${ever.bestCricket} darts · ${fmtNum(ever.bestMpr, 2)} MPR` : '–')}
          ${pb('Best checkout session', fmtPct(ever.bestCheckoutPct))}
          ${pb('Highest ladder finish', ever.bestLadder ?? '–')}
          ${pb('Chase the Dragon (classic)', ever.bestDragon ? `${ever.bestDragon} darts` : '–')}
          ${pb('Halve-It', ever.bestHalve ?? '–')}
          ${pb('20s survival', ever.best20 != null ? `${ever.best20} pts · ${survivalRating(ever.best20)}` : '–')}
          ${pb('20·19·18 survival', ever.best201918 != null ? `${ever.best201918} pts · ${survivalRating(ever.best201918)}` : '–')}
          ${pb('Checkouts 41→60 (highest)', ever.bestCo41 ?? '–')}
          ${pb('Bull finish (highest)', ever.bestBullCo ?? '–')}
          ${pb('Bull-up (bull %)', fmtPct(ever.bestBullUp))}
          ${pb('180s all time', ever.t180)}
        </div>

        <h2>History</h2>
        <div class="hists">${history}</div>

        <h2>Backup</h2>
        <p class="muted small">Everything is saved on this phone. Export a backup now and then, so a cleared browser or a new phone doesn't lose your history.</p>
        <div class="actions row">
          <button class="btn" data-act="export">Export backup</button>
          <button class="btn" data-act="import">Import backup</button>
        </div>
        <input type="file" id="importFile" accept="application/json,.json" hidden>
      </main>`;

    const m = METRICS[statsMetric];
    const pts = agg.list.map((a) => { const p = m.pick(a); return p ? { ...p, date: a.date } : null; }).filter(Boolean);
    const digits = m.digits ?? (m.unit ? 0 : 1);
    lineChart(document.getElementById('chart'), pts, { unit: m.unit, yMin: m.yMin ?? null, yMax: m.yMax ?? null, format: (v) => v.toFixed(digits) });
    heatmap(document.getElementById('heat'), agg.heat);

    document.getElementById('importFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const n = store.importJSON(await f.text());
        toast(`Imported ${n} session${n === 1 ? '' : 's'}`, 'good');
        render();
      } catch {
        toast('Could not read that file', 'bad');
      }
    });
  };

  actions = {
    range: (d) => { statsRange = d.v; render(); },
    metric: (d) => { statsMetric = d.v; render(); },
    export: () => {
      const blob = new Blob([store.exportJSON()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `darts-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    },
    import: () => document.getElementById('importFile').click(),
  };
  render();
}

const pb = (label, value) => `<div class="pb"><span>${label}</span><b>${value}</b></div>`;

// ---------- single session ----------

function sessionView(id) {
  const s = store.getSession(id);
  if (!s) { app.innerHTML = `${bar('Session', '', '#/stats')}<main class="page"><p class="muted">Session not found.</p></main>`; return; }
  const a = analyze(s);
  const table = (head, rows) => `<table class="tbl"><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  let body = '';

  if (s.type === 'x01') {
    const rows = a.legInfo.map((l, i) => `<tr><td>${i + 1}</td><td>${l.darts}</td><td>${fmtNum(l.avg)}</td><td>${l.finished ? `✓ ${a.legs[i].visits[a.legs[i].visits.length - 1].start}` : '–'}</td></tr>`).join('');
    body = `
      <div class="stats">${stat('3-dart avg', fmtNum(a.avg3))}${stat('First 9', fmtNum(a.first9))}${stat('Legs won', a.legsWon)}</div>
      <div class="stats">${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat('Best leg', a.bestLeg ? `${a.bestLeg} darts` : '–')}${stat('180 / 140+ / 100+', `${a.t180}/${a.t140}/${a.t100}`)}</div>
      <h2>Legs</h2>${table(['Leg', 'Darts', 'Avg', 'Checkout'], rows)}`;
  } else if (s.type === 'bot') {
    const rows = a.match.legs.map((L, i) => {
      const info = a.legInfo[i];
      return `<tr><td>${i + 1}</td><td>${L.winner ? (L.winner === 'user' ? '✓ You' : 'Bot') : '–'}</td><td>${info.darts}</td><td>${fmtNum(info.avg)}</td></tr>`;
    }).join('');
    body = `
      <div class="score-line big">You <b>${a.legsWon}</b> – <b>${a.legsLost}</b> Bot ${s.level}</div>
      <div class="stats">${stat('Your avg', fmtNum(a.avg3))}${stat('Bot avg', fmtNum(a.botAvg))}${stat('First 9', fmtNum(a.first9))}</div>
      <div class="stats">${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat('Best checkout', a.highCheckout || '–')}${stat('180 / 140+ / 100+', `${a.t180}/${a.t140}/${a.t100}`)}</div>
      <h2>Legs</h2>${table(['Leg', 'Winner', 'Your darts', 'Your avg'], rows)}`;
  } else if (s.type === 'treble') {
    body = `<div class="stats">${stat('Score', a.score)}${stat(`T${s.target} hits`, a.trebles, fmtPct(a.treblePct))}${stat(`${s.target}s hit`, fmtPct(a.numberPct))}${stat('Avg', fmtNum(a.avg3))}</div>
      <p class="muted small">${a.darts} of ${a.total} darts thrown.</p>`;
  } else if (s.type === 'atc') {
    const rows = ATC_TARGETS.filter((n) => a.dbl['D' + n]).map((n) => `<tr><td>${dblName(n)}</td><td>${a.dbl['D' + n].a}</td><td>${a.dbl['D' + n].h ? '✓' : '–'}</td></tr>`).join('');
    body = `<div class="stats">${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.dblPct))}${stat('Progress', `${a.idx}/${ATC_TARGETS.length}`)}</div>
      <h2>Darts per double</h2>${table(['Double', 'Darts', 'Hit'], rows)}`;
  } else if (s.type === 'bobs') {
    const rows = a.rounds.map((r) => `<tr><td>${dblName(r.target)}</td><td>${r.hits}</td><td class="${r.delta > 0 ? 'up' : 'down'}">${r.delta > 0 ? '+' : ''}${r.delta}</td><td>${r.score}</td></tr>`).join('');
    body = `<div class="stats">${stat('Score', a.score)}${stat('Doubles hit', `${a.dblH}/${a.dblA}`, fmtPct(a.dblPct))}${stat('Result', a.survived ? 'Completed' : a.finished ? `Out at ${dblName(a.outAt)}` : 'Unfinished')}</div>
      <h2>Rounds</h2>${table(['Double', 'Hits', '±', 'Score'], rows)}`;
  } else if (s.type === 'cricket') {
    const rows = CRICKET_NUMS.map((n) => `<tr><td>${n === 25 ? 'Bull' : n}</td><td>${a.marks[n]}/3</td></tr>`).join('');
    body = `<div class="stats">${stat('Darts', a.darts)}${stat('MPR', fmtNum(a.mpr, 2))}${stat('Closed', `${a.closed}/7`)}</div>
      <h2>Marks</h2>${table(['Number', 'Marks'], rows)}`;
  } else if (s.type === 'dragon') {
    const rows = a.targets.filter((t) => a.perTarget[t]).map((t, i) => `<tr><td>${dragonName(t)}</td><td>${a.perTarget[t]}</td><td>${i < a.idx ? '✓' : '–'}</td></tr>`).join('');
    body = `<div class="stats">${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.hitPct))}${stat('Progress', `${a.idx}/${a.total}`)}</div>
      <p class="muted small">${s.variant === 'full' ? 'Full: T1–T20' : 'Classic: T10–T20'}, then 25 and Bull.</p>
      <h2>Darts per target</h2>${table(['Target', 'Darts', 'Hit'], rows)}`;
  } else if (s.type === 'hour') {
    const h = a.steps;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const sing = (r, seq) => (r.finished ? `✓ all 20 in ${plural(r.rounds.length, 'round')}` : r.rounds.length ? `got to ${seq[Math.min(r.best, 19)]} · ${plural(r.rounds.length, 'round')}` : '–');
    const surv = (r) => (r.attempts.length || r.current.darts.length ? `best ${r.best} (${survivalRating(r.best)}) · ${plural(r.attempts.length + (r.current.darts.length ? 1 : 0), 'game')}` : '–');
    const rows = [
      ['20s survival', surv(h.s20)],
      ['20·19·18 survival', surv(h.s201918)],
      ['65+ visits', h.s65.visits.length ? `${h.s65.ok}/${h.s65.visits.length} visits` : '–'],
      ['Singles 1 → 20', sing(h.singlesUp, STEPS[4].seq)],
      ['Singles 20 → 1', sing(h.singlesDown, STEPS[5].seq)],
      ['Singles odds/evens', sing(h.singlesOddEven, STEPS[6].seq)],
      ['Checkouts 41 → 60', h.co41.results.length ? `highest ${h.co41.best || '–'} · ${h.co41.made}/${h.co41.results.length} made${h.co41.completions ? ` · ${h.co41.completions}× all the way` : ''}` : '–'],
      ['Bull finishes', h.bullCo.results.length ? `highest ${h.bullCo.best || '–'} · ${h.bullCo.made}/${h.bullCo.results.length} made` : '–'],
      ['Bull-up', h.bullUp.throws ? `${h.bullUp.bull}/${h.bullUp.throws} bulls (${fmtPct(h.bullUp.bullPct)}) · 25 or bull ${fmtPct(h.bullUp.anyPct)}` : '–'],
    ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    const blockRows = BLOCKS.map((b) => `<tr><td>${b.title}</td><td>${fmtClock(blockElapsed(s.timers?.[b.key]))} / ${b.min}:00</td></tr>`).join('');
    body = `<div class="stats">${stat('Time', `${Math.round(a.totalMs / 60000)} min`)}${stat('Darts', a.darts)}${stat('Level', (LEVELS.find(([v]) => v === s.level) || [, ''])[1])}</div>
      <h2>Drills</h2>${table(['Drill', 'Result'], rows)}
      <h2>Time per block</h2>${table(['Block', 'Time'], blockRows)}`;
  } else if (s.type === 'halve') {
    const rows = a.rounds.map((r) => `<tr><td>${r.round.label}</td><td>${r.darts.map(dartLabel).join(' ')}</td><td class="${r.halved ? 'down' : 'up'}">${r.halved ? '½' : '+' + r.gained}</td><td>${r.score}</td></tr>`).join('');
    body = `<div class="stats">${stat('Score', a.score)}${stat('Halved', `${a.halvings}×`)}${stat('Hit rate', fmtPct(a.hitPct))}</div>
      <h2>Rounds</h2>${table(['Round', 'Darts', '±', 'Score'], rows)}`;
  } else if (s.type === 'checkout' || s.type === 'ladder') {
    const rows = a.attempts.map((r, i) => `<tr><td>${i + 1}</td><td>${r.target}</td><td>${r.success ? `✓ ${r.darts} darts` : '✗'}</td></tr>`).join('');
    body = `<div class="stats">${stat('Checked out', `${a.success}/${a.attempts.length}`, fmtPct(a.successPct))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat(s.type === 'ladder' ? 'Reached' : 'Best finish', s.type === 'ladder' ? a.target : a.highCheckout || '–')}</div>
      <h2>Attempts</h2>${table(['#', 'Finish', 'Result'], rows)}`;
  }

  app.innerHTML = `${bar(MODE_NAMES[s.type], '', '#/stats')}
    <main class="page">
      <p class="muted">${fmtDate(s.date)} · ${s.darts.length} darts${s.done ? '' : ' · unfinished'}</p>
      ${body}
      <div class="actions">
        ${s.type === 'hour' && s.darts.length ? '<button class="btn" data-act="compare">Compare with earlier sessions</button>' : ''}
        ${s.done ? '' : '<button class="btn primary" data-act="continue">Continue session</button>'}
        <button class="btn danger" data-act="delete">Delete session</button>
      </div>
    </main>`;

  actions = {
    compare: () => go(`#/compare/${s.id}`),
    continue: () => { store.setActive(s.type, s.id); go(`#/${s.type}/play`); },
    delete: () => {
      if (!confirm('Delete this session permanently? This cannot be undone.')) return;
      store.deleteSession(s.id);
      go('#/stats');
    },
  };
}

// ---------- start ----------

// Routine and goals were removed: clear their old saved data.
['dt.routine.v1', 'dt.run.v1', 'dt.goals.v1'].forEach((k) => localStorage.removeItem(k));

route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // When an update takes over, reload once so the new version shows straight away.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading || inPlay) return; // never reload in the middle of a game
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => reg.update())
    .catch(() => {});
}
