// Turns a stored session (a flat list of darts plus settings) into numbers.
import { replayLeg, dartScore, mergeDbl, marksOn } from './core.js';
import { replayMatch } from './bot.js';

export const ATC_TARGETS = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];
export const BOB_TARGETS = ATC_TARGETS;
export const CRICKET_NUMS = [20, 19, 18, 17, 16, 15, 25];

export const MODE_NAMES = {
  x01: 'X01',
  bot: 'Vs bot',
  treble: 'Treble drill',
  atc: 'Doubles round the clock',
  bobs: "Bob's 27",
  cricket: 'Cricket',
  checkout: 'Checkout practice',
  ladder: '121 ladder',
};

function sum(dbl, key) {
  return Object.values(dbl).reduce((n, v) => n + v[key], 0);
}
function withDbl(dbl) {
  const dblA = sum(dbl, 'a'), dblH = sum(dbl, 'h');
  return { dbl, dblA, dblH, dblPct: dblA ? (dblH / dblA) * 100 : null };
}

// ---------- X01 ----------

export function x01Legs(session) {
  // Always ends with the leg in progress (empty if the last leg was just won).
  const legs = [];
  let pos = 0;
  for (;;) {
    const leg = replayLeg(session.start, session.darts.slice(pos));
    legs.push(leg);
    pos += leg.used;
    if (!leg.finished) break;
  }
  return legs;
}

/** Scoring stats over a list of legs, each { start, visits, current, finished, dbl }. */
function scoring(legs) {
  let points = 0, darts = 0, f9Points = 0, f9Darts = 0, t100 = 0, t140 = 0, t180 = 0, high = 0, best = null;
  const dbl = {};
  const legInfo = legs.map((leg) => {
    const d = leg.visits.reduce((n, v) => n + v.darts.length, 0);
    const p = leg.visits.reduce((n, v) => n + v.scored, 0);
    points += p;
    darts += d;
    leg.visits.slice(0, 3).forEach((v) => { f9Points += v.scored; f9Darts += v.darts.length; });
    for (const v of leg.visits) {
      if (v.partial) continue;
      if (v.scored === 180) t180++;
      else if (v.scored >= 140) t140++;
      else if (v.scored >= 100) t100++;
      if (v.checkout) high = Math.max(high, v.start);
    }
    if (leg.finished && (best === null || d < best)) best = d;
    mergeDbl(dbl, leg.dbl);
    return { darts: d, points: p, finished: leg.finished, avg: d ? (p / d) * 3 : 0 };
  });
  return {
    legInfo, points, darts,
    avg3: darts ? (points / darts) * 3 : null,
    first9: f9Darts ? (f9Points / f9Darts) * 3 : null,
    bestLeg: best, t100, t140, t180, highCheckout: high,
    ...withDbl(dbl),
  };
}

function analyzeX01(s) {
  const allLegs = x01Legs(s);
  const legs = allLegs.filter((l) => l.used > 0);
  // Count the visit in progress towards points/darts so the live average moves.
  const sc = scoring(legs.map((l) => ({ ...l, visits: l.current ? [...l.visits, { ...l.current, scored: l.current.start - l.remaining, partial: true }] : l.visits })));
  return { allLegs, legs, legsWon: legs.filter((l) => l.finished).length, ...sc };
}

// ---------- Vs bot ----------

function analyzeBot(s) {
  const match = replayMatch(s);
  const userLegs = match.legs.map((leg) => ({
    visits: leg.events.filter((e) => e.who === 'user'),
    finished: leg.winner === 'user',
    dbl: leg.dbl,
  }));
  return {
    match, ...scoring(userLegs),
    legsWon: match.userWins, legsLost: match.botWins,
    finished: match.over, won: match.over && match.userWins > match.botWins,
    botAvg: match.botAvg,
  };
}

// ---------- Drills ----------

function analyzeTreble(s) {
  const n = s.target;
  const total = s.visits * 3;
  const darts = s.darts.slice(0, total);
  const trebles = darts.filter((d) => d === 'T' + n).length;
  const number = darts.filter((d) => d !== 'M' && Number(d.slice(1)) === n).length;
  const score = darts.reduce((a, d) => a + dartScore(d), 0);
  return {
    darts: darts.length, total, trebles, number, score,
    finished: darts.length >= total,
    treblePct: darts.length ? (trebles / darts.length) * 100 : null,
    numberPct: darts.length ? (number / darts.length) * 100 : null,
    avg3: darts.length ? (score / darts.length) * 3 : null,
  };
}

function analyzeAtc(s) {
  let idx = 0;
  const dbl = {};
  for (const d of s.darts) {
    if (idx >= ATC_TARGETS.length) break;
    const code = 'D' + ATC_TARGETS[idx];
    const rec = (dbl[code] ||= { a: 0, h: 0 });
    rec.a++;
    if (d === code) { rec.h++; idx++; }
  }
  return { idx, darts: s.darts.length, finished: idx >= ATC_TARGETS.length, target: ATC_TARGETS[idx] ?? null, ...withDbl(dbl) };
}

export const bobValue = (t) => (t === 25 ? 50 : t * 2);

function analyzeBobs(s) {
  let score = 27;
  let round = 0;
  const rounds = [];
  const dbl = {};
  let current = [];
  for (let i = 0; i < s.darts.length && round < BOB_TARGETS.length && score > 0; i += 3) {
    const t = BOB_TARGETS[round];
    const code = 'D' + t;
    const ds = s.darts.slice(i, i + 3);
    const rec = (dbl[code] ||= { a: 0, h: 0 });
    rec.a += ds.length;
    const hits = ds.filter((d) => d === code).length;
    rec.h += hits;
    if (ds.length < 3) { current = ds; break; }
    const delta = hits ? hits * bobValue(t) : -bobValue(t);
    score += delta;
    rounds.push({ target: t, hits, delta, score, darts: ds });
    round++;
  }
  const over = score <= 0;
  return {
    score, round, rounds, current, darts: s.darts.length,
    target: BOB_TARGETS[round] ?? null,
    finished: over || round >= BOB_TARGETS.length,
    survived: !over && round >= BOB_TARGETS.length,
    outAt: over ? rounds[rounds.length - 1].target : null,
    ...withDbl(dbl),
  };
}

function analyzeCricket(s) {
  const marks = Object.fromEntries(CRICKET_NUMS.map((n) => [n, 0]));
  let effective = 0;
  let darts = 0;
  for (const d of s.darts) {
    if (CRICKET_NUMS.every((n) => marks[n] >= 3)) break;
    darts++;
    for (const n of CRICKET_NUMS) {
      const m = Math.min(marksOn(d, n), 3 - marks[n]);
      if (m > 0) { marks[n] += m; effective += m; }
    }
  }
  const closed = CRICKET_NUMS.filter((n) => marks[n] >= 3).length;
  return {
    marks, effective, darts, closed,
    finished: closed === CRICKET_NUMS.length,
    mpr: darts ? (effective / darts) * 3 : null,
    next: CRICKET_NUMS.find((n) => marks[n] < 3) ?? null,
  };
}

// ---------- Finishing ----------

function analyzeCheckout(s) {
  const attempts = [];
  const dbl = {};
  let pos = 0;
  let current = null;
  for (const target of s.targets) {
    const r = replayLeg(target, s.darts.slice(pos), 3);
    mergeDbl(dbl, r.dbl);
    if (r.finished || r.out) {
      attempts.push({ target, success: r.finished, darts: r.used, replay: r });
      pos += r.used;
    } else {
      current = r;
      break;
    }
  }
  const success = attempts.filter((a) => a.success).length;
  return {
    attempts, current, success,
    finished: attempts.length >= s.targets.length,
    successPct: attempts.length ? (success / attempts.length) * 100 : null,
    highCheckout: Math.max(0, ...attempts.filter((a) => a.success).map((a) => a.target)),
    darts: s.darts.length,
    ...withDbl(dbl),
  };
}

function analyzeLadder(s) {
  const attempts = [];
  const dbl = {};
  let pos = 0;
  let target = s.from;
  let current = null;
  while (attempts.length < s.count) {
    const r = replayLeg(target, s.darts.slice(pos), 3);
    mergeDbl(dbl, r.dbl);
    if (!(r.finished || r.out)) { current = r; break; }
    attempts.push({ target, success: r.finished, darts: r.used });
    pos += r.used;
    target = r.finished ? Math.min(170, target + 1) : Math.max(s.from, target - 1);
  }
  const success = attempts.filter((a) => a.success).length;
  return {
    attempts, current, target, success,
    finished: attempts.length >= s.count,
    successPct: attempts.length ? (success / attempts.length) * 100 : null,
    best: Math.max(0, ...attempts.filter((a) => a.success).map((a) => a.target)),
    highCheckout: Math.max(0, ...attempts.filter((a) => a.success).map((a) => a.target)),
    darts: s.darts.length,
    ...withDbl(dbl),
  };
}

const ANALYZERS = {
  x01: analyzeX01, bot: analyzeBot, treble: analyzeTreble, atc: analyzeAtc,
  bobs: analyzeBobs, cricket: analyzeCricket, checkout: analyzeCheckout, ladder: analyzeLadder,
};

export function analyze(s) {
  const base = { id: s.id, type: s.type, date: s.date, session: s };
  const fn = ANALYZERS[s.type];
  return fn ? { ...base, ...fn(s) } : { ...base, darts: s.darts.length };
}

/** A short "headline" for history lists. */
export function headline(a) {
  switch (a.type) {
    case 'x01': return a.avg3 != null ? `${a.avg3.toFixed(1)} avg · ${a.legsWon} leg${a.legsWon === 1 ? '' : 's'}` : 'No darts';
    case 'bot': return `${a.finished ? (a.won ? 'Won' : 'Lost') : 'Unfinished'} ${a.legsWon}–${a.legsLost} · ${fmtNum(a.avg3)} avg`;
    case 'treble': return `${a.score} pts · ${fmtPct(a.treblePct)} T${a.session.target}`;
    case 'atc': return a.finished ? `Done in ${a.darts} darts` : `Reached ${a.target === 25 ? 'Bull' : 'D' + a.target} · ${a.darts} darts`;
    case 'bobs': return a.survived ? `${a.score} pts` : a.finished ? `Out at ${a.outAt === 25 ? 'Bull' : 'D' + a.outAt}` : `${a.score} pts so far`;
    case 'cricket': return a.finished ? `Closed in ${a.darts} darts · ${fmtNum(a.mpr, 2)} MPR` : `${a.closed}/7 closed`;
    case 'checkout': return `${a.success}/${a.attempts.length} checkouts`;
    case 'ladder': return `Reached ${a.target} · ${a.success}/${a.attempts.length}`;
    default: return '';
  }
}

export function fmtPct(v) {
  return v == null || Number.isNaN(v) ? '–' : `${Math.round(v)}%`;
}

export function fmtNum(v, digits = 1) {
  return v == null || Number.isNaN(v) ? '–' : v.toFixed(digits);
}

export const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/** Aggregates across all sessions for the stats page, goals and home screen. */
export function aggregate(sessions, sinceMs = 0) {
  const list = sessions
    .filter((s) => s.darts && s.darts.length && new Date(s.date).getTime() >= sinceMs)
    .map(analyze)
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  const dbl = {};
  const heat = {};
  const days = new Set();
  const botRecord = {};
  let xPoints = 0, xDarts = 0, t180 = 0, t140 = 0, t100 = 0, high = 0, totalDarts = 0;
  let trebleHits = 0, trebleDarts = 0, coSuccess = 0, coAttempts = 0;
  let bestAvg = null, bestLeg = null, bestTreble = null, bestAtc = null, bestCheckoutPct = null;
  let bestBobs = null, bestLadder = null, bestCricket = null, bestMpr = null, botBeaten = null;

  for (const a of list) {
    const s = a.session;
    totalDarts += s.darts.length;
    days.add(dayKey(s.date));
    for (const d of s.darts) heat[d] = (heat[d] || 0) + 1;
    if (a.dbl) mergeDbl(dbl, a.dbl);

    if (a.type === 'x01' || a.type === 'bot') {
      xPoints += a.points;
      xDarts += a.darts;
      t180 += a.t180; t140 += a.t140; t100 += a.t100;
      high = Math.max(high, a.highCheckout);
      if (a.darts >= 9 && (bestAvg === null || a.avg3 > bestAvg)) bestAvg = a.avg3;
      if (a.bestLeg && (bestLeg === null || a.bestLeg < bestLeg)) bestLeg = a.bestLeg;
    }
    if (a.type === 'bot' && a.finished) {
      const r = (botRecord[s.level] ||= { w: 0, l: 0 });
      if (a.won) { r.w++; botBeaten = Math.max(botBeaten ?? 0, s.level); } else r.l++;
    }
    if (a.type === 'treble') {
      trebleHits += a.trebles;
      trebleDarts += a.darts;
      if (a.finished && (bestTreble === null || a.score > bestTreble.score)) bestTreble = a;
    }
    if (a.type === 'atc' && a.finished && (bestAtc === null || a.darts < bestAtc)) bestAtc = a.darts;
    if (a.type === 'checkout' || a.type === 'ladder') {
      high = Math.max(high, a.highCheckout);
      coSuccess += a.success;
      coAttempts += a.attempts.length;
    }
    if (a.type === 'checkout' && a.finished && (bestCheckoutPct === null || a.successPct > bestCheckoutPct)) bestCheckoutPct = a.successPct;
    if (a.type === 'ladder' && a.best && (bestLadder === null || a.best > bestLadder)) bestLadder = a.best;
    if (a.type === 'bobs' && a.finished && (bestBobs === null || a.score > bestBobs)) bestBobs = a.score;
    if (a.type === 'cricket' && a.finished) {
      if (bestCricket === null || a.darts < bestCricket) bestCricket = a.darts;
      if (bestMpr === null || a.mpr > bestMpr) bestMpr = a.mpr;
    }
  }
  return {
    list, heat, days, botRecord, totalDarts,
    avg3: xDarts ? (xPoints / xDarts) * 3 : null,
    ...withDbl(dbl),
    treblePct: trebleDarts ? (trebleHits / trebleDarts) * 100 : null,
    checkoutPct: coAttempts ? (coSuccess / coAttempts) * 100 : null,
    t180, t140, t100, highCheckout: high,
    bestAvg, bestLeg, bestTreble, bestAtc, bestCheckoutPct, bestBobs, bestLadder, bestCricket, bestMpr, botBeaten,
  };
}
