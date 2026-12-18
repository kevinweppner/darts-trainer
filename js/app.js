import { dartLabel, checkoutRoute, isCheckable, replayLeg } from './core.js';
import * as store from './store.js';
import { analyze, aggregate, headline, fmtPct, fmtNum, MODE_NAMES, ATC_TARGETS } from './stats.js';
import { lineChart } from './chart.js';

const app = document.getElementById('app');
let actions = {};
let mod = 'S'; // dart pad modifier: S / D / T
let wakeLock = null;
let inPlay = false;

// ---------- small helpers ----------

app.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t || t.disabled) return;
  const fn = actions[t.dataset.act];
  if (fn) fn(t.dataset, t);
});

const go = (hash) => { location.hash = hash; };
const haptic = (ms = 12) => navigator.vibrate?.(ms);

function toast(text, kind = '') {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = 'toast show ' + kind;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.className = 'toast'; }, 1600);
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

const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- routing ----------

window.addEventListener('hashchange', route);

function route() {
  const [a, b] = location.hash.replace(/^#\/?/, '').split('/');
  actions = {};
  mod = 'S';
  inPlay = false;
  releaseWake();
  window.scrollTo(0, 0);
  if (!a) return home();
  if (a === 'stats') return statsView();
  if (a === 'session' && b) return sessionView(b);
  if (MODES[a]) return b === 'play' ? playView(a) : setupView(a);
  home();
}

// ---------- modes & setup ----------

const MODES = {
  x01: {
    title: 'X01 Practice',
    icon: '🎯',
    blurb: 'Play 501 legs to a double finish. Shows the checkout route once you can finish.',
    options: [{ key: 'start', label: 'Starting score', values: [[301, '301'], [501, '501'], [701, '701']], def: 501 }],
  },
  treble: {
    title: 'Treble Drill',
    icon: '🔥',
    blurb: 'Aim every dart at one treble. Builds your scoring and grouping.',
    options: [
      { key: 'target', label: 'Target', values: [[20, 'T20'], [19, 'T19'], [18, 'T18'], [17, 'T17']], def: 20 },
      { key: 'visits', label: 'Length', values: [[10, '10 visits'], [20, '20 visits']], def: 10 },
    ],
  },
  atc: {
    title: 'Doubles Round the Clock',
    icon: '⭕',
    blurb: 'Hit D1, D2 … D20, then the Bull. You stay on a double until you hit it. Fewer darts is better.',
    options: [],
  },
  checkout: {
    title: 'Checkout Practice',
    icon: '✅',
    blurb: 'You get a random finish and 3 visits (9 darts) to check out. Bust rules apply.',
    options: [
      { key: 'range', label: 'Finishes', values: [['41-80', '41–80'], ['41-100', '41–100'], ['61-120', '61–120'], ['101-170', '101–170']], def: '41-100' },
      { key: 'count', label: 'Attempts', values: [[5, '5'], [10, '10'], [20, '20']], def: 10 },
    ],
  },
};

const SETUP_KEY = 'dt.setup.v1';
function setupValues(mode) {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETUP_KEY))?.[mode] || {}; } catch { /* ignore */ }
  const vals = {};
  for (const o of MODES[mode].options) {
    vals[o.key] = o.values.some(([v]) => v === saved[o.key]) ? saved[o.key] : o.def;
  }
  return vals;
}
function saveSetup(mode, vals) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(SETUP_KEY)) || {}; } catch { /* ignore */ }
  all[mode] = vals;
  localStorage.setItem(SETUP_KEY, JSON.stringify(all));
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
  if (mode === 'treble') { s.target = vals.target; s.visits = vals.visits; }
  if (mode === 'checkout') { s.range = vals.range; s.targets = makeTargets(vals.range, vals.count); }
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
    const opts = m.options.map((o) => `
      <div class="field"><div class="field-l">${o.label}</div><div class="seg">
        ${o.values.map(([v, l]) => `<button class="seg-b ${vals[o.key] === v ? 'on' : ''}" data-act="opt" data-key="${o.key}" data-val="${v}">${l}</button>`).join('')}
      </div></div>`).join('');
    const resume = active && active.darts.length
      ? `<button class="btn primary" data-act="resume">Continue unfinished session</button>
         <p class="muted small center">Started ${fmtDate(active.date)} · ${active.darts.length} darts</p>
         <button class="btn" data-act="start">Start a new one</button>`
      : `<button class="btn primary" data-act="start">Start</button>`;
    app.innerHTML = `${bar(m.title)}
      <main class="page">
        <div class="card"><p>${m.blurb}</p></div>
        ${opts}
        <div class="actions">${resume}</div>
      </main>`;
  };

  actions = {
    opt: (d) => {
      const o = m.options.find((x) => x.key === d.key);
      vals[d.key] = typeof o.def === 'number' ? Number(d.val) : d.val;
      render();
    },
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
    ? `<div class="quick">${quick.map((b) => `<button class="k q ${b.cls || ''}" data-act="dart" data-code="${b.code}" ${dis}>${b.label}</button>`).join('')}</div>`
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
      <main class="play-main">${v.body}</main>
      ${padHTML(!!v.overlay, v.quick || [])}
      ${v.overlay ? `<div class="overlay"><div class="sheet">${v.overlay}</div></div>` : ''}
    </div>`;
  };

  const throwDart = (code) => {
    const before = analyze(s);
    if (P.view(s, before).overlay) return;
    s.darts.push(code);
    mod = 'S';
    store.saveSession(s);
    haptic();
    P.after?.(s, before, analyze(s));
    render();
  };

  actions = {
    mod: (d) => { mod = mod === d.m ? 'S' : d.m; render(); },
    num: (d) => throwDart(mod + d.n),
    dart: (d) => throwDart(d.code),
    undo: () => {
      if (!s.darts.length) return;
      s.darts.pop();
      P.undo?.(s);
      store.saveSession(s);
      haptic(6);
      render();
    },
    end: () => {
      const finished = analyze(s).finished;
      if (s.darts.length && !finished && !confirm('End this session? Your darts so far are saved.')) return;
      closeSession(mode, s);
      go(s.darts.length ? `#/session/${s.id}` : '#/');
    },
    done: () => { closeSession(mode, s); go(`#/session/${s.id}`); },
    again: () => {
      closeSession(mode, s);
      const vals = setupValues(mode);
      createSession(mode, vals);
      route();
    },
    ...(P.actions ? P.actions(s, render) : {}),
  };
  render();
}

function finishedOverlay(title, statsHtml, extra = '') {
  return `<h2>${title}</h2>
    <div class="stats">${statsHtml}</div>
    ${extra}
    <div class="actions">
      <button class="btn primary" data-act="again">Play again</button>
      <button class="btn" data-act="done">Done</button>
      <button class="btn ghost" data-act="undo">⌫ Undo last dart</button>
    </div>`;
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
          <div class="stats">
            ${stat('Darts', won.darts ?? '–')}
            ${stat('Leg avg', fmtNum(won.avg))}
            ${stat('Checkout', co ? co.start : '–')}
          </div>
          <div class="stats">
            ${stat('Session avg', fmtNum(a.avg3))}
            ${stat('Legs won', a.legsWon)}
            ${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}
          </div>
          <div class="actions">
            <button class="btn primary" data-act="nextLeg">Next leg</button>
            <button class="btn" data-act="done">Finish session</button>
            <button class="btn ghost" data-act="undo">⌫ Undo last dart</button>
          </div>`;
      }

      return {
        title: `${s.start} · Leg ${pending ? legs.length - 1 : legs.length}`,
        overlay,
        body: `
          <div class="hero">
            <div class="hero-v">${leg.remaining}</div>
            ${routeHtml}
          </div>
          <div class="visit">
            ${slots(cur.length ? cur : last ? last.darts : [], !cur.length && !!last)}
            <div class="visit-total">${visitTotal == null ? '' : last && !cur.length && last.bust ? 'Bust' : visitTotal}</div>
          </div>
          <div class="stats">
            ${stat('Avg', fmtNum(a.avg3))}
            ${stat('Leg avg', fmtNum(legAvg))}
            ${stat('First 9', fmtNum(a.first9))}
            ${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}
          </div>
          <div class="recent">${recent}</div>`,
      };
    },
    after(s, before, a) {
      const leg = a.legs[a.legs.length - 1];
      if (!leg || leg.current) return;
      const v = leg.visits[leg.visits.length - 1];
      if (v.checkout) { haptic([30, 40, 30]); return; }
      if (v.bust) { toast('Bust!', 'bad'); haptic([40, 30, 40]); }
      else if (v.scored === 180) toast('ONE HUNDRED AND EIGHTY!', 'good');
      else if (v.scored >= 140) toast(`Ton-${v.scored - 100}!`, 'good');
      else if (v.scored >= 100) toast(`Ton${v.scored > 100 ? '-' + (v.scored - 100) : ''}!`, 'good');
    },
    undo(s) {
      s.ack = Math.min(s.ack || 0, analyze(s).legsWon);
    },
    actions(s, render) {
      return {
        nextLeg: () => { s.ack = analyze(s).legsWon; store.saveSession(s); render(); },
      };
    },
  },

  treble: {
    view(s, a) {
      const n = s.target;
      const len = a.darts;
      const inVisit = len % 3;
      const visitStart = len - inVisit;
      const cur = s.darts.slice(visitStart, len);
      const last = !inVisit && len ? s.darts.slice(len - 3, len) : null;
      const visitNo = Math.min(Math.floor(len / 3) + 1, s.visits);
      let overlay = '';
      if (a.finished) {
        const prevBest = Math.max(0, ...store.loadSessions().filter((x) => x.type === 'treble' && x.id !== s.id && x.target === n && x.visits === s.visits).map((x) => analyze(x)).filter((x) => x.finished).map((x) => x.score));
        const isBest = a.score > prevBest;
        overlay = finishedOverlay(`T${n} drill done${isBest && prevBest ? ' — new best! 🏆' : ''}`,
          `${stat('Score', a.score)}${stat(`T${n} hits`, a.trebles, fmtPct(a.treblePct))}${stat(`${n}s hit`, fmtPct(a.numberPct))}${stat('3-dart avg', fmtNum(a.avg3))}`,
          prevBest ? `<p class="muted center small">Previous best: ${prevBest}</p>` : '');
      }
      return {
        title: `T${n} drill`,
        overlay,
        quick: [
          { code: 'S' + n, label: String(n) },
          { code: 'T' + n, label: 'T' + n, cls: 'q-t' },
          { code: 'D' + n, label: 'D' + n, cls: 'q-d' },
        ],
        body: `
          <div class="hero">
            <div class="hero-v">T${n}</div>
            <div class="hero-s">Visit ${visitNo} / ${s.visits}</div>
          </div>
          <div class="visit">
            ${slots(cur.length ? cur : last || [], !cur.length && !!last)}
            <div class="visit-total">${cur.length ? cur.reduce((x, d) => x + scoreOf(d), 0) : last ? last.reduce((x, d) => x + scoreOf(d), 0) : ''}</div>
          </div>
          <div class="stats">
            ${stat('Score', a.score)}
            ${stat(`T${n}`, a.trebles, fmtPct(a.treblePct))}
            ${stat(`${n}s`, fmtPct(a.numberPct))}
            ${stat('Avg', fmtNum(a.avg3))}
          </div>`,
      };
    },
  },

  atc: {
    view(s, a) {
      const t = a.target;
      const label = t === 25 ? 'Bull' : 'D' + t;
      const len = a.darts;
      const inVisit = len % 3;
      const cur = s.darts.slice(len - inVisit, len);
      const last = !inVisit && len ? s.darts.slice(len - 3, len) : null;
      let overlay = '';
      if (a.finished) {
        const prevBest = Math.min(Infinity, ...store.loadSessions().filter((x) => x.type === 'atc' && x.id !== s.id).map((x) => analyze(x)).filter((x) => x.finished).map((x) => x.darts));
        overlay = finishedOverlay(`Round the clock done${a.darts < prevBest && prevBest !== Infinity ? ' — new best! 🏆' : ''}`,
          `${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.dblPct))}${stat('Visits', Math.ceil(a.darts / 3))}`,
          prevBest !== Infinity ? `<p class="muted center small">Previous best: ${prevBest} darts</p>` : '');
      }
      const progress = (a.idx / ATC_TARGETS.length) * 100;
      return {
        title: 'Doubles round the clock',
        overlay,
        quick: t == null ? [] : [
          { code: t === 25 ? 'D25' : 'D' + t, label: `✓ Hit ${label}`, cls: 'q-hit' },
          { code: 'M', label: '✗ Missed', cls: 'q-miss' },
        ],
        body: `
          <div class="hero">
            <div class="hero-v">${t == null ? '✓' : label}</div>
            <div class="hero-s">${a.idx} / ${ATC_TARGETS.length} doubles</div>
            <div class="progress"><div style="width:${progress}%"></div></div>
          </div>
          <div class="visit">
            ${slots(cur.length ? cur : last || [], !cur.length && !!last)}
            <div class="visit-total"></div>
          </div>
          <div class="stats">
            ${stat('Darts', a.darts)}
            ${stat('Hit rate', fmtPct(a.dblPct))}
            ${stat(`On ${label}`, a.dbl['D' + t]?.a ?? 0, 'darts')}
          </div>`,
      };
    },
  },

  checkout: {
    view(s, a) {
      const idx = a.attempts.length;
      const total = s.targets.length;
      let overlay = '';
      const dots = s.targets.map((tg, i) => {
        const r = a.attempts[i];
        return `<span class="dotx ${r ? (r.success ? 'ok' : 'no') : i === idx ? 'now' : ''}" title="${tg}">${r ? (r.success ? '✓' : '✗') : ''}</span>`;
      }).join('');
      if (a.finished) {
        overlay = finishedOverlay('Checkout practice done',
          `${stat('Checked out', `${a.success}/${total}`, fmtPct(a.successPct))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat('Best finish', a.highCheckout || '–')}`);
        return { title: 'Checkout practice', overlay, body: `<div class="dots">${dots}</div>` };
      }
      const target = s.targets[idx];
      const cur = a.current || replayLeg(target, [], 3);
      const curDarts = cur.current ? cur.current.darts : [];
      const last = !cur.current && cur.visits.length ? cur.visits[cur.visits.length - 1] : null;
      const left = 3 - curDarts.length;
      const route = checkoutRoute(cur.remaining, left);
      return {
        title: `Checkout ${idx + 1} / ${total}`,
        body: `
          <div class="hero">
            <div class="hero-s">Finish ${target} · visit ${Math.min(cur.visits.length + 1, 3)} of 3</div>
            <div class="hero-v">${cur.remaining}</div>
            <div class="route">${route ? `<span class="route-l">Route</span>${route.map(chip).join('')}` : `<span class="muted small">No checkout with ${left} dart${left === 1 ? '' : 's'}</span>`}</div>
          </div>
          <div class="visit">
            ${slots(curDarts.length ? curDarts : last ? last.darts : [], !curDarts.length && !!last)}
            <div class="visit-total">${last && !curDarts.length && last.bust ? 'Bust' : ''}</div>
          </div>
          <div class="stats">
            ${stat('Checked out', `${a.success}/${idx}`)}
            ${stat('Success', fmtPct(a.successPct))}
            ${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–')}
          </div>
          <div class="dots">${dots}</div>`,
      };
    },
    after(s, before, a) {
      if (a.attempts.length > before.attempts.length) {
        const r = a.attempts[a.attempts.length - 1];
        if (r.success) { toast(`✓ ${r.target} checked out in ${r.darts} darts`, 'good'); haptic([30, 40, 30]); }
        else toast(`✗ Missed ${r.target}`, 'bad');
      } else {
        const c = a.current;
        if (c && !c.current && c.visits.length && c.visits[c.visits.length - 1].bust) toast('Bust!', 'bad');
      }
    },
  },
};

function scoreOf(code) {
  if (code === 'M') return 0;
  const n = Number(code.slice(1));
  return n * (code[0] === 'T' ? 3 : code[0] === 'D' ? 2 : 1);
}

// ---------- home ----------

function home() {
  const all = store.loadSessions();
  const month = aggregate(all, Date.now() - 30 * 864e5);
  const week = aggregate(all, Date.now() - 7 * 864e5);
  const standalone = matchMedia('(display-mode: standalone)').matches;
  const tiles = Object.entries(MODES).map(([key, m]) => {
    const active = store.getActive(key);
    const resume = active && active.darts.length ? '<span class="badge">Resume</span>' : '';
    return `<a class="tile" href="#/${key}"><span class="tile-i">${m.icon}</span><span class="tile-t">${m.title}${resume}</span><span class="tile-d">${m.blurb}</span></a>`;
  }).join('');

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
      <div class="tiles">${tiles}
        <a class="tile tile-stats" href="#/stats"><span class="tile-i">📈</span><span class="tile-t">Stats & history</span><span class="tile-d">Progress charts, hit rate on every double, personal bests.</span></a>
      </div>
      ${standalone ? '' : '<p class="muted small center install">Tip: in Chrome tap ⋮ → <b>Install app</b> to put this on your home screen.</p>'}
    </main>`;
}

// ---------- stats ----------

let statsRange = '30';
let statsMetric = 'avg';

const METRICS = {
  avg: { label: 'Average', unit: '', pick: (a) => a.type === 'x01' && a.darts >= 3 ? { y: a.avg3, note: `${a.legsWon} legs won` } : null },
  dbl: { label: 'Doubles', unit: '%', pick: (a) => a.dblA >= 3 ? { y: a.dblPct, note: `${a.dblH}/${a.dblA} · ${MODE_NAMES[a.type]}` } : null, yMin: 0 },
  treble: { label: 'Trebles', unit: '%', pick: (a) => a.type === 'treble' && a.darts >= 3 ? { y: a.treblePct, note: `T${a.session.target} · ${a.score} pts` } : null, yMin: 0 },
  checkout: { label: 'Checkouts', unit: '%', pick: (a) => a.type === 'checkout' && a.attempts.length ? { y: a.successPct, note: `${a.success}/${a.attempts.length}` } : null, yMin: 0, yMax: 100 },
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
    const lbl = (n) => (n === 25 ? 'Bull' : 'D' + n);
    const bestWorst = ranked.length >= 2
      ? `<p class="small"><span class="muted">Best:</span> <b>${lbl(ranked[0].n)}</b> ${fmtPct(ranked[0].p * 100)} · <span class="muted">Needs work:</span> <b>${lbl(ranked[ranked.length - 1].n)}</b> ${fmtPct(ranked[ranked.length - 1].p * 100)}</p>`
      : '<p class="muted small">Throw at least 5 darts at a double to rank it.</p>';

    const grid = ATC_TARGETS.map((n) => {
      const r = agg.dbl['D' + n];
      const p = r && r.a ? r.h / r.a : null;
      return `<div class="dcell ${r && r.a >= 3 ? '' : 'empty'}" style="--p:${p ?? 0}" title="${r ? `${r.h}/${r.a}` : 'no darts'}">
        <span class="dcell-n">${lbl(n)}</span><span class="dcell-p">${r && r.a >= 3 ? fmtPct(p * 100) : '–'}</span><span class="dcell-a">${r ? r.a : 0}</span></div>`;
    }).join('');

    const history = agg.list.slice().reverse().filter((a) => a.session.darts.length).slice(0, 60).map((a) => `
      <a class="hist" href="#/session/${a.id}">
        <span class="hist-t">${MODE_NAMES[a.type]}${a.type === 'x01' ? ` ${a.session.start}` : a.type === 'treble' ? ` T${a.session.target}` : ''}</span>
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
        <div class="stats">
          ${stat('180s', agg.t180)}
          ${stat('140+', agg.t140)}
          ${stat('100+', agg.t100)}
        </div>

        <h2>Progress</h2>
        <div class="seg wide scroll">${metricSeg}</div>
        <div id="chart"></div>

        <h2>Doubles hit rate</h2>
        ${bestWorst}
        <div class="dgrid">${grid}</div>
        <p class="muted small">Counts every dart thrown at a double: when you could finish in one dart in X01 and checkouts, plus the round-the-clock drill. The small number is darts thrown.</p>

        <h2>Personal bests</h2>
        <div class="pbs">
          ${pb('Best X01 session avg', fmtNum(ever.bestAvg))}
          ${pb('Fewest darts in a leg', ever.bestLeg ?? '–')}
          ${pb('Highest checkout', ever.highCheckout || '–')}
          ${pb('Best treble drill', ever.bestTreble ? `${ever.bestTreble.score} pts (T${ever.bestTreble.session.target})` : '–')}
          ${pb('Round the clock', ever.bestAtc ? `${ever.bestAtc} darts` : '–')}
          ${pb('Best checkout session', fmtPct(ever.bestCheckoutPct))}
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
    lineChart(document.getElementById('chart'), pts, { unit: m.unit, yMin: m.yMin ?? null, yMax: m.yMax ?? null, format: (v) => v.toFixed(m.unit ? 0 : 1) });

    document.getElementById('importFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const n = store.importJSON(await f.text());
        toast(`Imported ${n} session${n === 1 ? '' : 's'}`, 'good');
        render();
      } catch (err) {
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
  let body = '';

  if (s.type === 'x01') {
    const rows = a.legInfo.map((l, i) => `<tr><td>${i + 1}</td><td>${l.darts}</td><td>${fmtNum(l.avg)}</td><td>${l.finished ? `✓ ${a.legs[i].visits[a.legs[i].visits.length - 1].start}` : '–'}</td></tr>`).join('');
    body = `
      <div class="stats">${stat('3-dart avg', fmtNum(a.avg3))}${stat('First 9', fmtNum(a.first9))}${stat('Legs won', a.legsWon)}</div>
      <div class="stats">${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat('Best leg', a.bestLeg ? `${a.bestLeg} darts` : '–')}${stat('180 / 140+ / 100+', `${a.t180}/${a.t140}/${a.t100}`)}</div>
      <h2>Legs</h2>
      <table class="tbl"><thead><tr><th>Leg</th><th>Darts</th><th>Avg</th><th>Checkout</th></tr></thead><tbody>${rows}</tbody></table>`;
  } else if (s.type === 'treble') {
    body = `<div class="stats">${stat('Score', a.score)}${stat(`T${s.target} hits`, a.trebles, fmtPct(a.treblePct))}${stat(`${s.target}s hit`, fmtPct(a.numberPct))}${stat('Avg', fmtNum(a.avg3))}</div>
      <p class="muted small">${a.darts} of ${a.total} darts thrown.</p>`;
  } else if (s.type === 'atc') {
    const rows = ATC_TARGETS.filter((n) => a.dbl['D' + n]).map((n) => {
      const r = a.dbl['D' + n];
      return `<tr><td>${n === 25 ? 'Bull' : 'D' + n}</td><td>${r.a}</td><td>${r.h ? '✓' : '–'}</td></tr>`;
    }).join('');
    body = `<div class="stats">${stat('Darts', a.darts)}${stat('Hit rate', fmtPct(a.dblPct))}${stat('Progress', `${a.idx}/${ATC_TARGETS.length}`)}</div>
      <h2>Darts per double</h2>
      <table class="tbl"><thead><tr><th>Double</th><th>Darts</th><th>Hit</th></tr></thead><tbody>${rows}</tbody></table>`;
  } else if (s.type === 'checkout') {
    const rows = a.attempts.map((r, i) => `<tr><td>${i + 1}</td><td>${r.target}</td><td>${r.success ? `✓ ${r.darts} darts` : '✗'}</td></tr>`).join('');
    body = `<div class="stats">${stat('Checked out', `${a.success}/${a.attempts.length}`, fmtPct(a.successPct))}${stat('Doubles', a.dblA ? `${a.dblH}/${a.dblA}` : '–', fmtPct(a.dblPct))}${stat('Best finish', a.highCheckout || '–')}</div>
      <h2>Attempts</h2>
      <table class="tbl"><thead><tr><th>#</th><th>Finish</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>`;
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
      if (store.getActive(s.type)?.id === s.id) store.setActive(s.type, null);
      go('#/stats');
    },
  };
}

// ---------- start ----------

route();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
