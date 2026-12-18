import { dartLabel, checkoutRoute, isCheckable, replayLeg } from './core.js';
import * as store from './store.js';
import { analyze, aggregate, headline, fmtPct, fmtNum, MODE_NAMES, ATC_TARGETS, BOB_TARGETS, CRICKET_NUMS, bobValue, dayKey, HALVE_ROUNDS, halvePoints } from './stats.js';
import { lineChart } from './chart.js';
import { heatmap } from './board.js';
import { BOT_LEVELS, sigmaFor } from './bot.js';
import * as plan from './plan.js';

const app = document.getElementById('app');
let actions = {};
let mod = 'S'; // dart pad modifier: S / D / T
let wakeLock = null;
let inPlay = false;
let routineCtx = null; // today's routine run, when the open session is its current step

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

/** Current visit (or the last finished one, dimmed) for drills that go in threes. */
function visitOf(darts) {
  const len = darts.length;
  const inVisit = len % 3;
  const cur = darts.slice(len - inVisit, len);
  const last = !inVisit && len ? darts.slice(len - 3, len) : null;
  return { cur, last, shown: cur.length ? cur : last || [], dim: !cur.length && !!last };
}

const scoreOf = (code) => (code === 'M' ? 0 : Number(code.slice(1)) * (code[0] === 'T' ? 3 : code[0] === 'D' ? 2 : 1));
const dblName = (t) => (t === 25 ? 'Bull' : 'D' + t);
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
  mod = 'S';
  inPlay = false;
  routineCtx = null;
  releaseWake();
  window.scrollTo(0, 0);
  if (!a) return home();
  if (a === 'stats') return statsView();
  if (a === 'routine') return routineView();
  if (a === 'goals') return goalsView();
  if (a === 'session' && b) return sessionView(b);
  if (MODES[a]) return b === 'play' ? playView(a) : setupView(a);
  home();
}

// ---------- modes & setup ----------

const MODES = {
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
    title: '121 Ladder', short: 'Climb one finish at a time', icon: '🪜', group: 'finish',
    blurb: 'Start at 121 with 9 darts to check out. Make it and the target goes up by one; miss and it drops by one (never below where you started).',
    options: [
      { key: 'from', label: 'Start at', values: [[81, '81'], [101, '101'], [121, '121']], def: 121, summary: (v) => `from ${v}` },
      { key: 'count', label: 'Attempts', values: [[10, '10'], [20, '20']], def: 10, summary: (v) => `${v} attempts` },
    ],
  },
};

const GROUPS = [['match', 'Match play'], ['drills', 'Drills'], ['finish', 'Finishing']];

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
    Object.assign(s, { level: vals.level, start: vals.start, firstTo: vals.firstTo, sigma: sigmaFor(vals.level), seed: Math.floor(Math.random() * 2 ** 31), bot: [] });
  }
  if (mode === 'treble') { s.target = vals.target; s.visits = vals.visits; }
  if (mode === 'checkout') { s.range = vals.range; s.targets = makeTargets(vals.range, vals.count); }
  if (mode === 'ladder') { s.from = vals.from; s.count = vals.count; }
  if (mode === 'dragon') s.variant = vals.variant;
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

function padHTML(locked, quick = []) {
  const dis = locked ? 'disabled' : '';
  const prefix = mod === 'S' ? '' : mod;
  const nums = Array.from({ length: 20 }, (_, i) => i + 1)
    .map((n) => `<button class="k num" data-act="num" data-n="${n}" ${dis}>${prefix}${n}</button>`)
    .join('');
  const q = quick.length
    ? `<div class="quick q${quick.length}">${quick.map((b) => `<button class="k q ${b.cls || ''}" data-act="dart" data-code="${b.code}" ${dis}>${b.label}</button>`).join('')}</div>`
    : '';
  return `<div class="pad mod-${mod}">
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

// ---------- routine flow ----------

function startRoutineStep(run) {
  const steps = plan.getRoutine();
  const step = steps[run.idx];
  const active = store.getActive(step.mode);
  if (active) closeSession(step.mode, active);
  const s = createSession(step.mode, fillValues(step.mode, step.vals));
  run.ids[run.idx] = s.id;
  plan.saveRun(run);
  go(`#/${step.mode}/play`);
}

function advanceRoutine() {
  const run = plan.getRun();
  const steps = plan.getRoutine();
  if (!run) return go('#/routine');
  run.idx++;
  if (run.idx >= steps.length) {
    run.completed = true;
    plan.saveRun(run);
    toast('Routine complete! 💪', 'good');
    return go('#/routine');
  }
  plan.saveRun(run);
  startRoutineStep(run);
}

function nextStepLabel() {
  if (!routineCtx) return '';
  const steps = plan.getRoutine();
  const next = steps[routineCtx.idx + 1];
  return next ? `Next: ${MODES[next.mode].title}` : 'Finish routine';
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
  const run = plan.getRun();
  routineCtx = run && !run.completed && run.ids[run.idx] === s.id ? run : null;
  const P = PLAY[mode];

  const render = () => {
    const a = analyze(s);
    const v = P.view(s, a);
    const steps = routineCtx ? plan.getRoutine().length : 0;
    app.innerHTML = `<div class="play">
      ${bar(v.title, `<button class="text-btn" data-act="end">End</button>`)}
      <main class="play-main">
        ${routineCtx ? `<div class="routine-chip">Routine · step ${routineCtx.idx + 1} of ${steps}</div>` : ''}
        ${v.body}
      </main>
      ${padHTML(!!v.overlay, v.quick || [])}
      ${v.overlay ? `<div class="overlay"><div class="sheet">${v.overlay}</div></div>` : ''}
    </div>`;
  };

  const throwDart = (code) => {
    const before = analyze(s);
    if (P.view(s, before).overlay) return;
    s.darts.push(code);
    mod = 'S';
    const after = analyze(s);
    P.sync?.(s, after);
    store.saveSession(s);
    haptic();
    P.after?.(s, before, after);
    render();
  };

  const finish = () => {
    closeSession(mode, s);
    if (routineCtx) advanceRoutine();
    else go(s.darts.length ? `#/session/${s.id}` : '#/');
  };

  actions = {
    mod: (d) => { mod = mod === d.m ? 'S' : d.m; render(); },
    num: (d) => throwDart(mod + d.n),
    dart: (d) => throwDart(d.code),
    undo: () => {
      if (!s.darts.length) return;
      s.darts.pop();
      P.undo?.(s, analyze(s));
      store.saveSession(s);
      haptic(6);
      render();
    },
    end: () => {
      const finished = analyze(s).finished;
      if (s.darts.length && !finished && !confirm(routineCtx ? 'End this step and move on? Your darts are saved.' : 'End this session? Your darts so far are saved.')) return;
      finish();
    },
    done: finish,
    again: () => {
      closeSession(mode, s);
      createSession(mode, setupValues(mode));
      route();
    },
    ...(P.actions ? P.actions(s, render) : {}),
  };
  render();
}

function finishedOverlay(title, statsHtml, extra = '') {
  const buttons = routineCtx
    ? `<button class="btn primary" data-act="done">${nextStepLabel()}</button>`
    : `<button class="btn primary" data-act="again">Play again</button><button class="btn" data-act="done">Done</button>`;
  return `<h2>${title}</h2>
    <div class="stats">${statsHtml}</div>
    ${extra}
    <div class="actions">${buttons}<button class="btn ghost" data-act="undo">⌫ Undo last dart</button></div>`;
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
      ${slots(curDarts.length ? curDarts : last ? last.darts : [], !curDarts.length && !!last)}
      <div class="visit-total">${last && !curDarts.length && last.bust ? 'Bust' : ''}</div>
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
            <button class="btn" data-act="done">${routineCtx ? `Finish · ${nextStepLabel()}` : 'Finish session'}</button>
            <button class="btn ghost" data-act="undo">⌫ Undo last dart</button>
          </div>`;
      }

      return {
        title: `${s.start} · Leg ${pending ? legs.length - 1 : legs.length}`,
        overlay,
        body: `
          <div class="hero"><div class="hero-v">${leg.remaining}</div>${routeHtml}</div>
          <div class="visit">
            ${slots(cur.length ? cur : last ? last.darts : [], !cur.length && !!last)}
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
          <div class="actions"><button class="btn primary" data-act="ackLeg">Next leg</button><button class="btn ghost" data-act="undo">⌫ Undo last dart</button></div>`;
      }

      const leg = legs[legs.length - 1];
      const cur = leg.current || [];
      const lastUser = [...leg.events].reverse().find((e) => e.who === 'user');
      const lastBot = [...leg.events].reverse().find((e) => e.who === 'bot');
      const left = 3 - cur.length;
      const live = leg.userLive ?? leg.userRem;
      const route = !m.over && live <= 170 ? checkoutRoute(live, left) : null;
      return {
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
            ${slots(cur.length ? cur : lastUser ? lastUser.darts : [], !cur.length && !!lastUser)}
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

// ---------- home ----------

function home() {
  const { month, week, ever } = allAggregates();
  const st = plan.streaks(ever.days);
  const standalone = matchMedia('(display-mode: standalone)').matches;

  const run = plan.getRun();
  const steps = plan.getRoutine();
  const routineCard = `<a class="card link routine-card" href="#/routine">
    <div><div class="card-t">📋 Daily routine</div>
    <div class="muted small">${run?.completed ? 'Done for today ✓' : run ? `Step ${run.idx + 1} of ${steps.length}: ${MODES[steps[run.idx].mode].title}` : steps.map((x) => MODES[x.mode].title).join(' → ')}</div></div>
    <span class="go">${run?.completed ? '✓' : run ? 'Continue' : 'Start'}</span></a>`;

  const goals = plan.getGoals();
  const vals = plan.metricValues({ month, week, ever });
  const goalsCard = goals.length
    ? `<a class="card link" href="#/goals"><div class="card-t">🏁 Goals</div>${goals.slice(0, 3).map((g) => goalBar(g, vals[g.metric], true)).join('')}</a>`
    : `<a class="card link routine-card" href="#/goals"><div><div class="card-t">🏁 Goals</div><div class="muted small">Set a target, like a 60 average or 40% on doubles.</div></div><span class="go">Add</span></a>`;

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
        ${stat('Streak', `${st.current ? '🔥 ' : ''}${st.current}`, st.practicedToday ? 'days · today ✓' : 'days')}
      </div>
      ${routineCard}
      ${goalsCard}
      ${tiles}
      <h2 class="section-h">Progress</h2>
      <div class="tiles">
        <a class="tile" href="#/stats"><span class="tile-i">📈</span><span class="tile-t">Stats & history</span><span class="tile-d">Charts, heatmap, bests</span></a>
        <a class="tile" href="#/goals"><span class="tile-i">🏁</span><span class="tile-t">Goals & streak</span><span class="tile-d">${week.totalDarts} darts this week</span></a>
      </div>
      ${standalone ? '' : '<p class="muted small center install">Tip: in Chrome tap ⋮ → <b>Install app</b> to put this on your home screen.</p>'}
    </main>`;
}

function goalBar(g, current, compact = false) {
  const m = plan.GOAL_METRICS[g.metric];
  const { pct, done } = goalProgress(g, current);
  const fmt = (v) => (v == null ? '–' : `${Number(v).toFixed(m.digits)}${m.unit}`);
  return `<div class="goal ${done ? 'done' : ''}">
    <div class="goal-h"><span>${compact ? m.short : m.label}</span><span><b>${fmt(current)}</b> / ${fmt(g.target)}${done ? ' ✓' : ''}</span></div>
    <div class="progress wide"><div style="width:${Math.round(pct * 100)}%"></div></div>
  </div>`;
}
const goalProgress = plan.goalProgress;

// ---------- routine ----------

function routineView() {
  let addMode = 'treble';
  let addVals = fillValues(addMode, {});

  const render = () => {
    const steps = plan.getRoutine();
    const run = plan.getRun();
    let status;
    if (run?.completed) status = `<div class="card"><div class="card-t">✓ Done for today</div><p class="muted small">Nice work. You can run it again if you like.</p><div class="actions"><button class="btn" data-act="startRun">Run it again</button></div></div>`;
    else if (run) status = `<div class="card"><div class="card-t">In progress: step ${run.idx + 1} of ${steps.length}</div><p class="muted small">${MODES[steps[run.idx]?.mode]?.title ?? ''}</p><div class="actions row"><button class="btn primary" data-act="continueRun">Continue</button><button class="btn" data-act="stopRun">Stop routine</button></div></div>`;
    else status = `<div class="card"><p>Run these drills in order. When one finishes, the next one starts.</p><div class="actions"><button class="btn primary" data-act="startRun" ${steps.length ? '' : 'disabled'}>Start routine</button></div></div>`;

    const list = steps.map((st, i) => `
      <div class="step ${run && !run.completed && i === run.idx ? 'now' : ''} ${run && (run.completed || i < run.idx) ? 'past' : ''}">
        <span class="step-n">${i + 1}</span>
        <span class="step-t"><b>${MODES[st.mode].title}</b><span class="muted small">${summarize(st.mode, fillValues(st.mode, st.vals)) || '&nbsp;'}</span></span>
        <button class="mini" data-act="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
        <button class="mini" data-act="down" data-i="${i}" ${i === steps.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
        <button class="mini" data-act="del" data-i="${i}" aria-label="Remove">✕</button>
      </div>`).join('') || '<p class="muted">No steps yet. Add one below.</p>';

    const modeSeg = Object.entries(MODES).map(([k, m]) => `<button class="seg-b ${addMode === k ? 'on' : ''}" data-act="addMode" data-v="${k}">${m.icon} ${m.title}</button>`).join('');

    app.innerHTML = `${bar('Daily routine')}
      <main class="page">
        ${status}
        <h2>Steps</h2>
        <div class="steps">${list}</div>
        <h2>Add a step</h2>
        <div class="seg wrap modes">${modeSeg}</div>
        ${optionsHTML(addMode, addVals, 'addOpt')}
        <div class="actions"><button class="btn" data-act="add">+ Add ${MODES[addMode].title}</button></div>
        <div class="actions"><button class="btn ghost" data-act="reset">Reset to the default routine</button></div>
      </main>`;
  };

  const edit = (fn) => { const steps = plan.getRoutine(); fn(steps); plan.saveRoutine(steps); render(); };
  actions = {
    startRun: () => startRun(),
    continueRun: () => {
      const run = plan.getRun();
      const step = plan.getRoutine()[run.idx];
      const active = store.getActive(step.mode);
      if (active && active.id === run.ids[run.idx]) go(`#/${step.mode}/play`);
      else startRoutineStep(run);
    },
    stopRun: () => { plan.clearRun(); render(); },
    up: (d) => edit((s) => { const i = +d.i; [s[i - 1], s[i]] = [s[i], s[i - 1]]; }),
    down: (d) => edit((s) => { const i = +d.i; [s[i + 1], s[i]] = [s[i], s[i + 1]]; }),
    del: (d) => edit((s) => s.splice(+d.i, 1)),
    addMode: (d) => { addMode = d.v; addVals = fillValues(addMode, {}); render(); },
    addOpt: (d) => { addVals[d.key] = parseOpt(addMode, d.key, d.val); render(); },
    add: () => { edit((s) => s.push({ mode: addMode, vals: { ...addVals } })); toast(`Added ${MODES[addMode].title}`); },
    reset: () => { if (confirm('Replace your routine with the default one?')) { plan.saveRoutine(plan.DEFAULT_ROUTINE); render(); } },
  };
  render();
}

function startRun() {
  const steps = plan.getRoutine();
  if (!steps.length) return;
  const run = { date: dayKey(new Date()), idx: 0, ids: [], completed: false };
  plan.saveRun(run);
  startRoutineStep(run);
}

// ---------- goals & streaks ----------

function goalsView() {
  let metric = 'avg';
  const render = () => {
    const agg = allAggregates();
    const st = plan.streaks(agg.ever.days);
    const vals = plan.metricValues(agg);
    const goals = plan.getGoals();
    const cal = plan.recentDays(agg.ever.days, 28).map((d) => `<span class="cal-d ${d.on ? 'on' : ''} ${d.today ? 'today' : ''}" title="${d.label}"></span>`).join('');
    const m = plan.GOAL_METRICS[metric];
    const cur = vals[metric];

    app.innerHTML = `${bar('Goals & streak')}
      <main class="page">
        <div class="card">
          <div class="streak"><span class="streak-v">${st.current ? '🔥' : '🎯'} ${st.current}</span><span class="muted">day streak${st.practicedToday ? ' · practiced today ✓' : st.current ? ' · practice today to keep it' : ''}</span></div>
          <div class="muted small">Best streak: ${st.best} day${st.best === 1 ? '' : 's'}</div>
          <div class="cal">${cal}</div>
          <div class="muted small cal-l"><span>4 weeks ago</span><span>today</span></div>
        </div>

        <h2>Your goals</h2>
        ${goals.length ? goals.map((g) => `<div class="card goal-card">${goalBar(g, vals[g.metric])}<button class="mini del" data-act="delGoal" data-id="${g.id}" aria-label="Delete goal">✕</button></div>`).join('') : '<p class="muted">No goals yet.</p>'}

        <h2>Add a goal</h2>
        <div class="seg wrap">${Object.entries(plan.GOAL_METRICS).map(([k, x]) => `<button class="seg-b ${metric === k ? 'on' : ''}" data-act="metric" data-v="${k}">${x.short}</button>`).join('')}</div>
        <div class="field">
          <div class="field-l">${m.label} · now: <b>${cur == null ? '–' : Number(cur).toFixed(m.digits) + m.unit}</b></div>
          <input id="goalTarget" class="input" type="number" inputmode="decimal" step="any" placeholder="Target" value="${suggestTarget(metric, cur)}">
        </div>
        <div class="actions"><button class="btn primary" data-act="addGoal">Add goal</button></div>
      </main>`;
  };
  actions = {
    metric: (d) => { metric = d.v; render(); },
    addGoal: () => {
      const target = Number(document.getElementById('goalTarget').value);
      if (!target || target <= 0) return toast('Enter a target number', 'bad');
      const vals = plan.metricValues(allAggregates());
      const goals = plan.getGoals();
      goals.push({ id: store.newId(), metric, target, base: vals[metric] ?? 0, created: new Date().toISOString() });
      plan.saveGoals(goals);
      toast('Goal added', 'good');
      render();
    },
    delGoal: (d) => {
      if (!confirm('Delete this goal?')) return;
      plan.saveGoals(plan.getGoals().filter((g) => g.id !== d.id));
      render();
    },
  };
  render();
}

function suggestTarget(metric, cur) {
  const c = cur ?? 0;
  switch (metric) {
    case 'avg': return Math.max(60, Math.ceil((c + 5) / 5) * 5);
    case 'dbl': case 'treble': case 'checkout': return Math.min(100, Math.max(30, Math.ceil((c + 10) / 5) * 5));
    case 'weekDarts': return Math.max(500, Math.ceil((c + 200) / 100) * 100);
    case 'streak': return Math.max(7, c + 7);
    case 'bobs': return Math.max(100, Math.ceil((c + 50) / 50) * 50);
    case 'bot': return Math.min(75, Math.max(45, (c || 40) + 5));
    default: return '';
  }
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
        ${s.done ? '' : '<button class="btn primary" data-act="continue">Continue session</button>'}
        <button class="btn danger" data-act="delete">Delete session</button>
      </div>
    </main>`;

  actions = {
    continue: () => { store.setActive(s.type, s.id); go(`#/${s.type}/play`); },
    delete: () => {
      if (!confirm('Delete this session permanently? This cannot be undone.')) return;
      store.deleteSession(s.id);
      go('#/stats');
    },
  };
}

// ---------- start ----------

route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
