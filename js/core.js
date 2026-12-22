// Core darts logic: dart codes, scoring, leg replay and checkout routes.
// A dart is stored as a short code: "S20", "D16", "T19", "S25" (outer bull),
// "D25" (bullseye, counts as a double) or "M" (miss).
// Codes starting with "P" come from a typed visit score, see input.js.

/** Part of a visit typed as one score, so the separate darts are unknown. */
export const isTyped = (code) => code[0] === 'P';

export function dartScore(code) {
  if (code === 'M' || code === 'P-' || code === 'PB') return 0;
  if (code.startsWith('PC')) return Number(code.slice(2));
  const n = Number(code.slice(1));
  const mult = code[0] === 'T' ? 3 : code[0] === 'D' ? 2 : 1;
  return n * mult;
}

export function dartLabel(code) {
  if (code === 'M') return 'Miss';
  if (code === 'S25') return '25';
  if (code === 'D25') return 'Bull';
  if (code[0] === 'S') return code.slice(1);
  return code;
}

export const isDouble = (code) => code[0] === 'D';

/** Numbers clockwise from the top of the board. */
export const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

/** Cricket marks for a dart on a given number (S=1, D=2, T=3). */
export function marksOn(code, n) {
  if (code === 'M' || Number(code.slice(1)) !== n) return 0;
  return code[0] === 'T' ? 3 : code[0] === 'D' ? 2 : 1;
}

/** Which double (code) a dart is "at" when this score is left, or null. */
export function doubleFor(remaining) {
  if (remaining === 50) return 'D25';
  if (remaining >= 2 && remaining <= 40 && remaining % 2 === 0) return 'D' + remaining / 2;
  return null;
}

/**
 * Replays the darts of one leg (double-out). Busts reset the score to the
 * start of the visit and end the visit. Stops at checkout or after maxVisits.
 */
export function replayLeg(start, darts, maxVisits = Infinity) {
  let remaining = start;
  let current = null;
  let finished = false;
  let used = 0;
  const visits = [];
  const dbl = {}; // { D16: { a: attempts, h: hits } }

  for (const d of darts) {
    if (finished || visits.length >= maxVisits) break;
    if (!current) current = { start: remaining, darts: [], bust: false, checkout: false };

    const target = isTyped(d) ? null : doubleFor(remaining); // unknown darts don't count at doubles
    if (target) {
      const rec = (dbl[target] ||= { a: 0, h: 0 });
      rec.a++;
      if (d === target) rec.h++;
    }

    current.darts.push(d);
    used++;
    const after = remaining - dartScore(d);
    if (after === 0 && (isDouble(d) || d.startsWith('PC'))) {
      remaining = 0;
      finished = true;
      current.checkout = true;
    } else if (after <= 1 || d === 'PB') {
      current.bust = true;
      remaining = current.start;
    } else {
      remaining = after;
    }

    if (finished || current.bust || current.darts.length === 3) {
      current.scored = current.bust ? 0 : current.start - remaining;
      visits.push(current);
      current = null;
    }
  }

  const out = !finished && visits.length >= maxVisits;
  return { start, remaining, visits, current, finished, out, used, dbl };
}

export function mergeDbl(target, src) {
  for (const [k, v] of Object.entries(src)) {
    const t = (target[k] ||= { a: 0, h: 0 });
    t.a += v.a;
    t.h += v.h;
  }
  return target;
}

// ---------- Checkout routes ----------

const SEGMENTS = [];
for (let n = 1; n <= 20; n++) {
  SEGMENTS.push('S' + n, 'D' + n, 'T' + n);
}
SEGMENTS.push('S25', 'D25');

// Preferred finishing doubles, best first.
const DOUBLE_ORDER = [20, 16, 8, 18, 12, 10, 4, 14, 6, 2, 25, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1];
const doubleCost = (code) => DOUBLE_ORDER.indexOf(Number(code.slice(1))) * 3;

// How hard a set-up dart is to hit (lower is easier / more standard).
function setupCost(code) {
  const n = Number(code.slice(1));
  if (code === 'S25') return 6;
  if (code === 'D25') return 30;
  if (code[0] === 'S') return 1;
  if (code[0] === 'T') return 2 + (20 - n) * 0.8;
  return 30; // doubles as set-up darts: only when nothing else works
}

const FINISHES = SEGMENTS.filter(isDouble);
const memo = new Map();

/** Best checkout route for `remaining` using at most `dartsLeft` darts, or null. */
export function checkoutRoute(remaining, dartsLeft = 3) {
  if (remaining < 2 || remaining > 170 || dartsLeft < 1) return null;
  const key = remaining + ':' + dartsLeft;
  if (memo.has(key)) return memo.get(key);

  let best = null;
  const consider = (route, cost) => {
    if (!best || route.length < best.route.length || (route.length === best.route.length && cost < best.cost)) {
      best = { route, cost };
    }
  };

  for (const f of FINISHES) {
    if (dartScore(f) === remaining) consider([f], doubleCost(f));
  }
  if (!best && dartsLeft >= 2) {
    for (const a of SEGMENTS) {
      const rest = remaining - dartScore(a);
      for (const f of FINISHES) {
        if (dartScore(f) === rest) consider([a, f], setupCost(a) + doubleCost(f));
      }
    }
  }
  if (!best && dartsLeft >= 3) {
    for (let i = 0; i < SEGMENTS.length; i++) {
      for (let j = i; j < SEGMENTS.length; j++) {
        const a = SEGMENTS[i];
        const b = SEGMENTS[j];
        const rest = remaining - dartScore(a) - dartScore(b);
        if (rest < 2) continue;
        for (const f of FINISHES) {
          if (dartScore(f) !== rest) continue;
          const setup = [a, b].sort((x, y) => dartScore(y) - dartScore(x));
          consider([...setup, f], setupCost(a) + setupCost(b) + doubleCost(f));
        }
      }
    }
  }

  const result = best ? best.route : null;
  memo.set(key, result);
  return result;
}

/** Scores from 2-170 that can be finished in three darts. */
export function isCheckable(score) {
  return checkoutRoute(score, 3) !== null;
}
