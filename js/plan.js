// Daily routine, goals and practice streaks (all stored on the device).
import { dayKey } from './stats.js';

const ROUTINE = 'dt.routine.v1';
const RUN = 'dt.run.v1';
const GOALS = 'dt.goals.v1';

const read = (k, fallback) => {
  try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

// ---------- routine ----------

export const DEFAULT_ROUTINE = [
  { mode: 'treble', vals: { target: 20, visits: 10 } },
  { mode: 'atc', vals: {} },
  { mode: 'checkout', vals: { range: '41-100', count: 10 } },
  { mode: 'x01', vals: { start: 501 } },
];

export const getRoutine = () => read(ROUTINE, DEFAULT_ROUTINE);
export const saveRoutine = (steps) => write(ROUTINE, steps);

/** Today's routine run: { date, idx, ids, completed } or null. */
export function getRun() {
  const r = read(RUN, null);
  return r && r.date === dayKey(new Date()) ? r : null;
}
export const saveRun = (r) => write(RUN, r);
export const clearRun = () => localStorage.removeItem(RUN);

// ---------- goals ----------

export const GOAL_METRICS = {
  avg: { label: '3-dart average (X01 + bot, 30 days)', short: '3-dart avg', unit: '', digits: 1 },
  dbl: { label: 'Doubles hit rate (30 days)', short: 'Doubles', unit: '%', digits: 0 },
  treble: { label: 'Treble drill hit rate (30 days)', short: 'Treble %', unit: '%', digits: 0 },
  checkout: { label: 'Checkout success (30 days)', short: 'Checkouts', unit: '%', digits: 0 },
  weekDarts: { label: 'Darts thrown (last 7 days)', short: 'Darts/week', unit: '', digits: 0 },
  streak: { label: 'Practice streak (days)', short: 'Streak', unit: ' d', digits: 0 },
  bobs: { label: "Bob's 27 best score", short: "Bob's 27", unit: '', digits: 0 },
  bot: { label: 'Beat the bot at level', short: 'Bot level', unit: '', digits: 0 },
};

export const getGoals = () => read(GOALS, []);
export const saveGoals = (g) => write(GOALS, g);

/** Current value of every goal metric. */
export function metricValues({ month, week, ever }) {
  const st = streaks(ever.days);
  return {
    avg: month.avg3,
    dbl: month.dblPct,
    treble: month.treblePct,
    checkout: month.checkoutPct,
    weekDarts: week.totalDarts,
    streak: st.current,
    bobs: ever.bestBobs,
    bot: ever.botBeaten,
  };
}

export function goalProgress(goal, current) {
  const cur = current ?? 0;
  const done = current != null && cur >= goal.target;
  let pct;
  if (done) pct = 1;
  else if (goal.target <= goal.base) pct = 0;
  else pct = Math.max(0, Math.min(1, (cur - goal.base) / (goal.target - goal.base)));
  return { pct, done };
}

// ---------- streaks ----------

export function streaks(days) {
  const has = (d) => days.has(dayKey(d));
  const day = new Date();
  // Today without practice yet doesn't break the streak.
  if (!has(day)) day.setDate(day.getDate() - 1);
  let current = 0;
  while (has(day)) { current++; day.setDate(day.getDate() - 1); }

  const sorted = [...days].sort();
  let best = 0, run = 0, prev = null;
  for (const k of sorted) {
    const t = new Date(k + 'T12:00:00');
    run = prev && Math.round((t - prev) / 864e5) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return { current, best, practicedToday: days.has(dayKey(new Date())) };
}

/** Last `n` days (oldest first) as { key, label, on }. */
export function recentDays(days, n = 28) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    out.push({ key: dayKey(d), label: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), on: days.has(dayKey(d)), today: i === 0 });
  }
  return out;
}
