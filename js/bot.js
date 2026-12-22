// Bot opponent: throws simulated darts at a real board geometry.
// Each level has two spreads (sigma, in mm): one for scoring at trebles and one
// for the careful darts at singles and doubles. They are calibrated together so
// the 501 match average is the level's number and the first 9 darts are only a
// little better than that, like a real player.
import { BOARD_ORDER, dartScore, checkoutRoute, replayLeg, mergeDbl } from './core.js';

export const BOT_LEVELS = [40, 45, 50, 55, 60, 65, 70, 75];

// Board radii in mm (regulation board).
const R = { bull: 6.35, outerBull: 15.9, trebleIn: 99, trebleOut: 107, doubleIn: 162, doubleOut: 170 };

export function segmentAt(x, y) {
  const r = Math.hypot(x, y);
  if (r <= R.bull) return 'D25';
  if (r <= R.outerBull) return 'S25';
  if (r > R.doubleOut) return 'M';
  const deg = ((Math.atan2(x, y) * 180) / Math.PI + 360 + 9) % 360; // 0 = top, clockwise
  const n = BOARD_ORDER[Math.floor(deg / 18) % 20];
  if (r >= R.doubleIn) return 'D' + n;
  if (r >= R.trebleIn && r <= R.trebleOut) return 'T' + n;
  return 'S' + n;
}

function aimPoint(code) {
  if (code === 'D25' || code === 'S25') return [0, 0];
  const n = Number(code.slice(1));
  const a = (BOARD_ORDER.indexOf(n) * 18 * Math.PI) / 180;
  const r = code[0] === 'T' ? 103 : code[0] === 'D' ? 166 : 134;
  return [r * Math.sin(a), r * Math.cos(a)];
}

export function rng32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function throwAt(code, sigma, rng) {
  const [x, y] = aimPoint(code);
  return segmentAt(x + gauss(rng) * sigma, y + gauss(rng) * sigma);
}

// Where the bot aims with `left` darts in hand.
function chooseAim(rem, left) {
  if (rem <= 170) {
    const route = checkoutRoute(rem, left);
    if (route) return route[0];
  }
  if (rem > 100) return 'T20';
  // No finish this visit: leave a good double.
  for (const leave of [32, 40, 16, 24, 36, 20, 8, 12, 4, 2]) {
    const x = rem - leave;
    if (x >= 1 && x <= 20) return 'S' + x;
  }
  for (const leave of [32, 40, 16, 24, 36, 20, 8]) {
    const x = rem - leave;
    if (x > 0 && x % 3 === 0 && x / 3 <= 20) return 'T' + x / 3;
  }
  return rem > 60 ? 'T20' : 'S' + Math.min(20, rem - 2);
}

/** One bot visit from `rem`, with bust and double-out rules. */
export function botVisit(rem, skill, rng) {
  const start = rem;
  const darts = [];
  let cur = rem;
  for (let i = 0; i < 3; i++) {
    const aim = chooseAim(cur, 3 - i);
    const d = throwAt(aim, aim[0] === 'T' ? skill.score : skill.finish, rng);
    darts.push(d);
    const after = cur - dartScore(d);
    if (after === 0 && d[0] === 'D') return { start, darts, scored: start, checkout: true, bust: false, remaining: 0 };
    if (after <= 1) return { start, darts, scored: 0, checkout: false, bust: true, remaining: start };
    cur = after;
  }
  return { start, darts, scored: start - cur, checkout: false, bust: false, remaining: cur };
}

/** Plays practice legs of 501: { avg, first9 }. */
function simulate(skill, legs) {
  const rng = rng32(987654);
  let darts = 0, f9Points = 0, f9Darts = 0;
  for (let i = 0; i < legs; i++) {
    let rem = 501;
    for (let v = 0; v < 80 && rem > 0; v++) {
      const visit = botVisit(rem, skill, rng);
      darts += visit.darts.length;
      if (v < 3) { f9Points += visit.scored; f9Darts += visit.darts.length; }
      rem = visit.remaining;
    }
  }
  return { avg: (legs * 501 * 3) / darts, first9: (f9Points / f9Darts) * 3 };
}

// Pre-calibrated with calibrateSkill() below.
const SKILL = {
  40: { score: 25.56, finish: 15.59 },
  45: { score: 21.31, finish: 13.39 },
  50: { score: 18.34, finish: 12.66 },
  55: { score: 16.34, finish: 11.09 },
  60: { score: 14.77, finish: 10.08 },
  65: { score: 13.36, finish: 9.3 },
  70: { score: 12.11, finish: 8.6 },
  75: { score: 11.11, finish: 7.38 },
};

/** Spreads (mm) for a level: { score, finish }. */
export function skillFor(level) {
  return SKILL[level] ?? calibrateSkill(level);
}

/** Finds the spreads that give this match average and first-9 average. */
export function calibrateSkill(avg, first9 = avg * 1.1, legs = 4000) {
  const solve = (tooGood) => {
    let lo = 3, hi = 60;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (tooGood(mid)) lo = mid;
      else hi = mid;
    }
    return Math.round(((lo + hi) / 2) * 100) / 100;
  };
  const score = solve((x) => simulate({ score: x, finish: 12 }, legs).first9 > first9);
  const finish = solve((x) => simulate({ score, finish: x }, legs).avg > avg);
  return { score, finish };
}

/**
 * Replays a match against the bot. The player's darts are in s.darts; bot visits
 * already thrown are stored in s.bot (so history never changes), and new ones are
 * generated from s.seed. Legs alternate who throws first; the player starts leg 1.
 */
export function replayMatch(s) {
  const stored = s.bot || [];
  const skill = skillFor(s.level);
  const bots = [];
  let pos = 0;
  let userWins = 0, botWins = 0, botPoints = 0, botDarts = 0;
  const legs = [];

  const nextBot = (rem) => {
    const i = bots.length;
    let v;
    if (i < stored.length) {
      v = replayBotDarts(rem, stored[i]);
    } else {
      v = botVisit(rem, skill, rng32((s.seed + Math.imul(i + 1, 2654435761)) >>> 0));
    }
    bots.push(v.darts);
    return v;
  };

  for (let legNo = 0; ; legNo++) {
    const leg = { no: legNo, userStarts: legNo % 2 === 0, userRem: s.start, botRem: s.start, events: [], winner: null, current: [], dbl: {} };
    let turn = leg.userStarts ? 'user' : 'bot';
    while (!leg.winner) {
      if (turn === 'user') {
        const r = replayLeg(leg.userRem, s.darts.slice(pos), 1);
        mergeDbl(leg.dbl, r.dbl);
        if (!r.visits.length) {
          leg.current = r.current ? r.current.darts : [];
          leg.userLive = r.remaining; // includes darts of the visit in progress
          legs.push(leg);
          return done(false);
        }
        pos += r.used;
        leg.events.push({ who: 'user', ...r.visits[0] });
        leg.userRem = r.remaining;
        if (r.finished) leg.winner = 'user';
      } else {
        const v = nextBot(leg.botRem);
        leg.events.push({ who: 'bot', ...v });
        botPoints += v.scored;
        botDarts += v.darts.length;
        leg.botRem = v.remaining;
        if (v.checkout) leg.winner = 'bot';
      }
      turn = turn === 'user' ? 'bot' : 'user';
    }
    legs.push(leg);
    if (leg.winner === 'user') userWins++;
    else botWins++;
    if (userWins >= s.firstTo || botWins >= s.firstTo) return done(true);
  }

  function done(over) {
    return { legs, userWins, botWins, over, bots, botAvg: botDarts ? (botPoints / botDarts) * 3 : null };
  }
}

function replayBotDarts(rem, darts) {
  const r = replayLeg(rem, darts, 1);
  const v = r.visits[0] || { darts, bust: false, checkout: false };
  return { start: rem, darts, scored: v.bust ? 0 : rem - r.remaining, checkout: !!v.checkout, bust: !!v.bust, remaining: r.remaining };
}
