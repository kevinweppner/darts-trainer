// Turns a stored session (a flat list of darts plus settings) into numbers.
import { replayLeg, dartScore, mergeDbl } from './core.js';

export const ATC_TARGETS = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];

export const MODE_NAMES = {
  x01: 'X01',
  treble: 'Treble drill',
  atc: 'Doubles round the clock',
  checkout: 'Checkout practice',
};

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

function legDarts(leg) {
  return leg.visits.reduce((n, v) => n + v.darts.length, 0) + (leg.current ? leg.current.darts.length : 0);
}

function analyzeX01(s) {
  const allLegs = x01Legs(s);
  const legs = allLegs.filter((l) => l.used > 0);
  let points = 0, darts = 0, f9Points = 0, f9Darts = 0, t100 = 0, t140 = 0, t180 = 0, high = 0, best = null;
  const dbl = {};
  const legInfo = legs.map((leg) => {
    const d = legDarts(leg);
    const p = leg.start - leg.remaining;
    points += p;
    darts += d;
    let fp = 0, fd = 0;
    leg.visits.slice(0, 3).forEach((v) => { fp += v.scored; fd += v.darts.length; });
    f9Points += fp;
    f9Darts += fd;
    for (const v of leg.visits) {
      if (v.scored === 180) t180++;
      else if (v.scored >= 140) t140++;
      else if (v.scored >= 100) t100++;
      if (v.checkout) high = Math.max(high, v.start);
    }
    if (leg.finished && (best === null || d < best)) best = d;
    mergeDbl(dbl, leg.dbl);
    return { darts: d, points: p, finished: leg.finished, avg: d ? (p / d) * 3 : 0 };
  });
  const dblA = sum(dbl, 'a'), dblH = sum(dbl, 'h');
  return {
    allLegs, legs, legInfo, points, darts,
    avg3: darts ? (points / darts) * 3 : null,
    first9: f9Darts ? (f9Points / f9Darts) * 3 : null,
    legsWon: legs.filter((l) => l.finished).length,
    bestLeg: best, t100, t140, t180, highCheckout: high,
    dbl, dblA, dblH, dblPct: dblA ? (dblH / dblA) * 100 : null,
  };
}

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
  const dblA = sum(dbl, 'a'), dblH = sum(dbl, 'h');
  return {
    idx, darts: s.darts.length, finished: idx >= ATC_TARGETS.length,
    target: ATC_TARGETS[idx] ?? null,
    dbl, dblA, dblH, dblPct: dblA ? (dblH / dblA) * 100 : null,
  };
}

function analyzeCheckout(s) {
  const attempts = [];
  const dbl = {};
  let pos = 0;
  let current = null;
  for (const target of s.targets) {
    const r = replayLeg(target, s.darts.slice(pos), 3);
    if (r.finished || r.out) {
      attempts.push({ target, success: r.finished, darts: r.used, replay: r });
      mergeDbl(dbl, r.dbl);
      pos += r.used;
    } else {
      current = r;
      mergeDbl(dbl, r.dbl);
      break;
    }
  }
  const success = attempts.filter((a) => a.success).length;
  const dblA = sum(dbl, 'a'), dblH = sum(dbl, 'h');
  return {
    attempts, current, success,
    finished: attempts.length >= s.targets.length,
    successPct: attempts.length ? (success / attempts.length) * 100 : null,
    highCheckout: Math.max(0, ...attempts.filter((a) => a.success).map((a) => a.target)),
    darts: s.darts.length,
    dbl, dblA, dblH, dblPct: dblA ? (dblH / dblA) * 100 : null,
  };
}

function sum(dbl, key) {
  return Object.values(dbl).reduce((n, v) => n + v[key], 0);
}

export function analyze(s) {
  const base = { id: s.id, type: s.type, date: s.date, session: s };
  if (s.type === 'x01') return { ...base, ...analyzeX01(s) };
  if (s.type === 'treble') return { ...base, ...analyzeTreble(s) };
  if (s.type === 'atc') return { ...base, ...analyzeAtc(s) };
  if (s.type === 'checkout') return { ...base, ...analyzeCheckout(s) };
  return { ...base, darts: s.darts.length };
}

/** A short "headline" number for history lists. */
export function headline(a) {
  if (a.type === 'x01') return a.avg3 != null ? `${a.avg3.toFixed(1)} avg · ${a.legsWon} leg${a.legsWon === 1 ? '' : 's'}` : 'No darts';
  if (a.type === 'treble') return `${a.score} pts · ${fmtPct(a.treblePct)} T${a.session.target}`;
  if (a.type === 'atc') return a.finished ? `Done in ${a.darts} darts` : `Reached D${a.target === 25 ? 'Bull' : a.target} · ${a.darts} darts`;
  if (a.type === 'checkout') return `${a.success}/${a.attempts.length} checkouts`;
  return '';
}

export function fmtPct(v) {
  return v == null ? '–' : `${Math.round(v)}%`;
}

export function fmtNum(v, digits = 1) {
  return v == null || Number.isNaN(v) ? '–' : v.toFixed(digits);
}

/** Aggregates across all sessions for the stats page and home screen. */
export function aggregate(sessions, sinceMs = 0) {
  const list = sessions
    .filter((s) => s.darts && s.darts.length && new Date(s.date).getTime() >= sinceMs)
    .map(analyze)
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  const dbl = {};
  let xPoints = 0, xDarts = 0, t180 = 0, t140 = 0, t100 = 0, high = 0, totalDarts = 0;
  let bestAvg = null, bestLeg = null, bestTreble = null, bestAtc = null, bestCheckoutPct = null;
  for (const a of list) {
    totalDarts += a.session.darts.length;
    if (a.dbl) mergeDbl(dbl, a.dbl);
    if (a.type === 'x01') {
      xPoints += a.points;
      xDarts += a.darts;
      t180 += a.t180; t140 += a.t140; t100 += a.t100;
      high = Math.max(high, a.highCheckout);
      if (a.darts >= 9 && (bestAvg === null || a.avg3 > bestAvg)) bestAvg = a.avg3;
      if (a.bestLeg && (bestLeg === null || a.bestLeg < bestLeg)) bestLeg = a.bestLeg;
    }
    if (a.type === 'treble' && a.finished && (bestTreble === null || a.score > bestTreble.score)) bestTreble = a;
    if (a.type === 'atc' && a.finished && (bestAtc === null || a.darts < bestAtc)) bestAtc = a.darts;
    if (a.type === 'checkout') {
      high = Math.max(high, a.highCheckout);
      if (a.finished && (bestCheckoutPct === null || a.successPct > bestCheckoutPct)) bestCheckoutPct = a.successPct;
    }
  }
  const dblA = sum(dbl, 'a'), dblH = sum(dbl, 'h');
  return {
    list, dbl, totalDarts,
    avg3: xDarts ? (xPoints / xDarts) * 3 : null,
    dblPct: dblA ? (dblH / dblA) * 100 : null, dblA, dblH,
    t180, t140, t100, highCheckout: high,
    bestAvg, bestLeg, bestTreble, bestAtc, bestCheckoutPct,
  };
}
