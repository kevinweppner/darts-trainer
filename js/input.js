// Typing a whole visit score instead of three separate darts.
// A typed visit is stored as one token per dart, so dart counts stay right:
// fillers "P-", then "P60" (scored 60), "PC40" (checked out 40) or "PB" (bust).
import { checkoutRoute, isTyped } from './core.js';

const KEY = 'dt.input.v1';
export const getInputMode = () => (localStorage.getItem(KEY) === 'darts' ? 'darts' : 'score');
export const setInputMode = (m) => localStorage.setItem(KEY, m === 'darts' ? 'darts' : 'score');

const IMPOSSIBLE = [163, 166, 169, 172, 173, 175, 176, 178, 179];

const visit = (last, darts = 3) => [...Array(darts - 1).fill('P-'), last];
export const bustVisit = () => visit('PB');
export const checkoutVisit = (score, darts) => visit('PC' + score, darts);

/**
 * Checks a typed score. `left` is the score still needed (null = just scoring).
 * Returns { error }, { codes } or { finish: [possible dart counts] }.
 */
export function readScore(score, left) {
  if (score > 180 || IMPOSSIBLE.includes(score)) return { error: `${score} isn't possible with 3 darts` };
  if (left == null) return { codes: visit('P' + score) };
  if (score === left) {
    const finish = [1, 2, 3].filter((n) => checkoutRoute(left, n));
    return finish.length ? { finish } : { error: `${left} can't be checked out in one visit` };
  }
  if (score > left) return { error: `You only have ${left} left. Tap Bust if you went over` };
  if (left - score === 1) return { error: 'That leaves 1. Tap Bust' };
  return { codes: visit('P' + score) };
}

/** Removes the last dart, or the whole visit if it was typed as a score. */
export function popEntry(darts) {
  const d = darts.pop();
  if (d && isTyped(d)) while (darts[darts.length - 1] === 'P-') darts.pop();
}
