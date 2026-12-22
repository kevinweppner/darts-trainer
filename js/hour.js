// The 1-hour practice session: timed blocks, each with one or more drills.
import { dartScore, replayLeg, mergeDbl } from './core.js';

export const BLOCKS = [
  { key: 'warm', title: 'Warm-up', min: 15 },
  { key: 'scoring', title: 'Scoring', min: 15 },
  { key: 'singles', title: 'Singles', min: 10 },
  { key: 'checkout', title: 'Checkouts', min: 10 },
  { key: 'bull', title: 'Bullseye', min: 10 },
];

const range = (a, b) => (a <= b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : Array.from({ length: a - b + 1 }, (_, i) => a - i));

export const STEPS = [
  { key: 'warm', block: 'warm', title: 'Warm-up' },
  { key: 's20', block: 'scoring', title: '20s survival' },
  { key: 's201918', block: 'scoring', title: '20 · 19 · 18 survival' },
  { key: 's65', block: 'scoring', title: '65+ every visit' },
  { key: 'singlesUp', block: 'singles', title: 'Singles 1 → 20', seq: range(1, 20) },
  { key: 'singlesDown', block: 'singles', title: 'Singles 20 → 1', seq: range(20, 1) },
  { key: 'singlesOddEven', block: 'singles', title: 'Singles: odds, then evens', seq: [...range(1, 20).filter((n) => n % 2), ...range(1, 20).filter((n) => n % 2 === 0)] },
  { key: 'co41', block: 'checkout', title: 'Checkouts 41 → 60' },
  { key: 'bullCo', block: 'bull', title: 'Bull finishes from 81' },
  { key: 'bullUp', block: 'bull', title: 'Bull-up (one dart)' },
];

export const LEVELS = [['amateur', 'Amateur'], ['high', 'High amateur'], ['elite', 'Elite']];
export const SINGLES_NEED = { amateur: 1, high: 2, elite: 3 };
export const WARMUP_CYCLE = ['20', '6', '3', '11', 'Bull'];

/** Rating for the survival drills (points scored before the first miss). */
export function survivalRating(p) {
  if (p >= 50) return 'Pro';
  if (p > 30) return 'Between high amateur and pro';
  if (p >= 15) return 'High amateur';
  if (p >= 5) return 'Amateur';
  return 'Keep practising';
}

// ---------- drill analyzers (all work from the stored darts) ----------

/** Survival: score on the target number until the first miss. */
export function survival(darts, targetFor) {
  const attempts = [];
  let cur = { darts: [], points: 0 };
  for (const d of darts) {
    const n = targetFor(cur.darts.length);
    cur.darts.push(d);
    if (d !== 'M' && Number(d.slice(1)) === n) {
      cur.points += d[0] === 'T' ? 3 : d[0] === 'D' ? 2 : 1;
    } else {
      attempts.push(cur);
      cur = { darts: [], points: 0 };
    }
  }
  const all = [...attempts.map((a) => a.points), cur.points];
  return { attempts, current: cur, best: Math.max(0, ...all), target: targetFor(cur.darts.length) };
}
export const target20 = () => 20;
export const target201918 = (i) => [20, 19, 18][i % 3];

/** 65+: every visit of 3 darts should score 65 or more. */
export function visits65(darts, limit) {
  const visits = [];
  for (let i = 0; i + 3 <= darts.length; i += 3) {
    const ds = darts.slice(i, i + 3);
    const score = ds.reduce((a, d) => a + dartScore(d), 0);
    visits.push({ darts: ds, score, ok: score >= 65 });
  }
  const used = limit ? Math.min(visits.length, limit) : visits.length;
  const counted = visits.slice(0, used);
  return {
    visits: counted,
    current: darts.slice(counted.length * 3, counted.length * 3 + 3),
    ok: counted.filter((v) => v.ok).length,
    finished: !!limit && counted.length >= limit,
    limit,
  };
}

/** Singles ladder: 3 darts per number, only the big single counts. */
export function singles(seq, darts, need) {
  let idx = 0;
  let best = 0;
  const rounds = [];
  let current = [];
  for (let i = 0; i < darts.length && idx < seq.length; i += 3) {
    const ds = darts.slice(i, i + 3);
    if (ds.length < 3) { current = ds; break; }
    const t = seq[idx];
    const hits = ds.filter((d) => d === 'S' + t).length;
    const pass = hits >= need;
    rounds.push({ target: t, hits, pass });
    idx = pass ? idx + 1 : Math.max(0, idx - 1);
    best = Math.max(best, idx);
  }
  return { idx, best, rounds, current, target: seq[idx] ?? null, finished: idx >= seq.length, total: seq.length };
}

/** Checkouts 41 → 60 with one visit each; a miss sends you back to 41. */
export function checkout41(darts) {
  let target = 41;
  let pos = 0;
  let best = 0;
  let completions = 0;
  const results = [];
  const dbl = {};
  let current = null;
  for (;;) {
    const r = replayLeg(target, darts.slice(pos), 1);
    if (!r.visits.length) { current = r; break; }
    pos += r.used;
    mergeDbl(dbl, r.dbl);
    results.push({ target, ok: r.finished });
    if (r.finished) {
      best = Math.max(best, target);
      if (target === 60) { completions++; target = 41; } else target++;
    } else target = 41;
  }
  return { target, best, completions, results, current, dbl, made: results.filter((x) => x.ok).length };
}

/** Bull finishes: 3 darts, the third must be the bull and finish the score exactly. */
export function bullFinish(darts) {
  let target = 81;
  let best = 0;
  const results = [];
  let current = [];
  for (let i = 0; i < darts.length; i += 3) {
    const ds = darts.slice(i, i + 3);
    if (ds.length < 3) { current = ds; break; }
    const ok = ds[2] === 'D25' && ds.reduce((a, d) => a + dartScore(d), 0) === target;
    results.push({ target, ok, darts: ds });
    if (ok) {
      best = Math.max(best, target);
      if (target < 170) do target++; while (!bullSetup(target)); // skip numbers you can't finish on the bull
    } else if (target > 81) do target--; while (!bullSetup(target));
  }
  const bulls = results.filter((r) => r.darts[2] === 'D25').length + (current[2] === 'D25' ? 1 : 0);
  return { target, best, results, current, made: results.filter((r) => r.ok).length, bulls };
}

/** Two set-up darts that leave exactly 50 for the bull. */
export function bullSetup(target) {
  const rem = target - 50;
  const segs = [];
  for (let n = 20; n >= 1; n--) segs.push({ c: 'S' + n, v: n, cost: 1 + (20 - n) * 0.02 });
  segs.push({ c: 'S25', v: 25, cost: 3 });
  for (let n = 20; n >= 1; n--) segs.push({ c: 'T' + n, v: 3 * n, cost: 2.5 + (20 - n) * 0.3 });
  for (let n = 20; n >= 1; n--) segs.push({ c: 'D' + n, v: 2 * n, cost: 12 + (20 - n) * 0.3 }); // last resort
  let best = null;
  for (const a of segs) for (const b of segs) {
    if (a.v + b.v !== rem) continue;
    const cost = a.cost + b.cost;
    if (!best || cost < best.cost) best = { cost, route: a.v >= b.v ? [a.c, b.c] : [b.c, a.c] };
  }
  return best ? [...best.route, 'D25'] : null;
}

/** Bull-up: one dart at a time at the bull. */
export function bullUp(darts) {
  const bull = darts.filter((d) => d === 'D25').length;
  const outer = darts.filter((d) => d === 'S25').length;
  return { throws: darts.length, bull, outer, bullPct: darts.length ? (bull / darts.length) * 100 : null, anyPct: darts.length ? ((bull + outer) / darts.length) * 100 : null };
}

// ---------- timers ----------

export function blockElapsed(t) {
  if (!t) return 0;
  return t.elapsed + (t.since ? Date.now() - t.since : 0);
}

// ---------- whole session ----------

export function analyzeHour(s) {
  const p = (k) => (s.parts && s.parts[k]) || [];
  const need = SINGLES_NEED[s.level] || 1;
  const steps = {
    s20: survival(p('s20'), target20),
    s201918: survival(p('s201918'), target201918),
    s65: visits65(p('s65'), s.s65mode === 'time' ? 0 : 10),
    singlesUp: singles(STEPS[4].seq, p('singlesUp'), need),
    singlesDown: singles(STEPS[5].seq, p('singlesDown'), need),
    singlesOddEven: singles(STEPS[6].seq, p('singlesOddEven'), need),
    co41: checkout41(p('co41')),
    bullCo: bullFinish(p('bullCo')),
    bullUp: bullUp(p('bullUp')),
  };
  const totalMs = BLOCKS.reduce((a, b) => a + blockElapsed(s.timers?.[b.key]), 0);
  return {
    steps, need, totalMs,
    dbl: steps.co41.dbl, // checkout doubles count towards your doubles stats
    step: s.step || 0,
    darts: s.darts.length,
    finished: !!s.done || (s.step || 0) >= STEPS.length,
  };
}

// ---------- comparing sessions ----------

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (n, of) => (of ? (n / of) * 100 : null);
const games = (r) => [...r.attempts, ...(r.current.darts.length ? [r.current] : [])].map((a) => a.points);
const bestGame = (r) => (games(r).length ? r.best : null);
// Share of darts in the big single, so sessions on different levels still compare fairly.
const singlesPct = (r) => pct(r.rounds.reduce((n, x) => n + x.hits, 0), r.rounds.length * 3);
const highest = (r) => (r.results.length ? r.best : null); // 0 = tried, none made

/** The numbers two sessions are compared on. Higher is better for all; null = not played. */
export const METRICS = [
  { block: 'scoring', label: '20s survival: best', get: (h) => bestGame(h.s20) },
  { block: 'scoring', label: '20s survival: average', dp: 1, get: (h) => mean(games(h.s20)) },
  { block: 'scoring', label: '20·19·18: best', get: (h) => bestGame(h.s201918) },
  { block: 'scoring', label: '20·19·18: average', dp: 1, get: (h) => mean(games(h.s201918)) },
  { block: 'scoring', label: '65+ visits', unit: '%', get: (h) => pct(h.s65.ok, h.s65.visits.length) },
  { block: 'singles', label: '1 → 20 hit rate', unit: '%', get: (h) => singlesPct(h.singlesUp) },
  { block: 'singles', label: '20 → 1 hit rate', unit: '%', get: (h) => singlesPct(h.singlesDown) },
  { block: 'singles', label: 'Odds/evens hit rate', unit: '%', get: (h) => singlesPct(h.singlesOddEven) },
  { block: 'checkout', label: 'Highest checkout', highest: true, get: (h) => highest(h.co41) },
  { block: 'checkout', label: 'Checkouts made', unit: '%', get: (h) => pct(h.co41.made, h.co41.results.length) },
  { block: 'bull', label: 'Highest bull finish', highest: true, get: (h) => highest(h.bullCo) },
  { block: 'bull', label: 'Bull finishes made', unit: '%', get: (h) => pct(h.bullCo.made, h.bullCo.results.length) },
  { block: 'bull', label: 'Bull-up: bull', unit: '%', get: (h) => h.bullUp.bullPct },
  { block: 'bull', label: 'Bull-up: 25 or bull', unit: '%', get: (h) => h.bullUp.anyPct },
];

const roundTo = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;

/** Compares on the rounded numbers shown on screen, so equal-looking values count as the same. */
function versus(now, ref, dp) {
  if (ref == null) return null;
  const value = roundTo(ref, dp);
  if (now == null) return { value, diff: null, result: null };
  const diff = roundTo(roundTo(now, dp) - value, dp);
  return { value, diff, result: diff > 0 ? 'better' : diff < 0 ? 'worse' : 'same' };
}

/** A session against the one before it and the average of all sessions before it. */
export function compareHour(s, sessions) {
  const earlier = sessions
    .filter((x) => x.type === 'hour' && x.id !== s.id && x.darts.length && x.date < s.date)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const now = analyzeHour(s).steps;
  const past = earlier.map((x) => analyzeHour(x).steps);
  const rows = METRICS.map((m) => {
    const dp = m.dp || 0;
    const value = m.get(now);
    const olds = past.map(m.get);
    let played = olds.filter((v) => v != null);
    // "None made" has no height, so it would drag an average of heights down to nonsense.
    if (m.highest && played.some((v) => v > 0)) played = played.filter((v) => v > 0);
    return {
      ...m,
      value: value == null ? null : roundTo(value, dp),
      prev: versus(value, olds.at(-1), dp),
      avg: versus(value, mean(played), m.unit ? 0 : 1),
    };
  });
  const tally = (k) => rows.reduce((t, r) => { if (r[k]?.result) t[r[k].result]++; return t; }, { better: 0, same: 0, worse: 0 });
  return { rows, count: earlier.length, previous: earlier.at(-1) || null, vsPrev: tally('prev'), vsAvg: tally('avg') };
}
