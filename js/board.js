// Dartboard heatmap: every bed is shaded by how many darts landed in it.
import { BOARD_ORDER, dartLabel } from './core.js';

const RINGS = { bull: 6.35, outerBull: 15.9, trebleIn: 99, trebleOut: 107, doubleIn: 162, doubleOut: 170 };
const EMPTY = [34, 38, 50];   // #222632
const HOT = [242, 201, 76];   // #f2c94c

const lerp = (t) => `rgb(${EMPTY.map((c, i) => Math.round(c + (HOT[i] - c) * t)).join(',')})`;

function sector(r1, r2, a1, a2) {
  const p = (r, a) => `${(r * Math.sin(a)).toFixed(2)},${(-r * Math.cos(a)).toFixed(2)}`;
  return `M${p(r1, a1)} L${p(r2, a1)} A${r2},${r2} 0 0 1 ${p(r2, a2)} L${p(r1, a2)} A${r1},${r1} 0 0 0 ${p(r1, a1)} Z`;
}

export function heatmap(container, counts) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const onBoard = Object.entries(counts).filter(([k]) => k !== 'M');
  const max = Math.max(1, ...onBoard.map(([, v]) => v));
  const shade = (code) => lerp(Math.sqrt((counts[code] || 0) / max)); // sqrt so small counts stay visible

  let beds = '';
  BOARD_ORDER.forEach((n, i) => {
    const a1 = ((i * 18 - 9) * Math.PI) / 180;
    const a2 = ((i * 18 + 9) * Math.PI) / 180;
    beds += `<path d="${sector(RINGS.doubleIn, RINGS.doubleOut, a1, a2)}" fill="${shade('D' + n)}" data-code="D${n}"/>`;
    beds += `<path d="${sector(RINGS.trebleOut, RINGS.doubleIn, a1, a2)}" fill="${shade('S' + n)}" data-code="S${n}"/>`;
    beds += `<path d="${sector(RINGS.trebleIn, RINGS.trebleOut, a1, a2)}" fill="${shade('T' + n)}" data-code="T${n}"/>`;
    beds += `<path d="${sector(RINGS.outerBull, RINGS.trebleIn, a1, a2)}" fill="${shade('S' + n)}" data-code="S${n}"/>`;
    const la = (i * 18 * Math.PI) / 180;
    beds += `<text x="${(186 * Math.sin(la)).toFixed(1)}" y="${(-186 * Math.cos(la) + 5).toFixed(1)}" class="bnum">${n}</text>`;
  });
  beds += `<circle r="${RINGS.outerBull}" fill="${shade('S25')}" data-code="S25"/>`;
  beds += `<circle r="${RINGS.bull}" fill="${shade('D25')}" data-code="D25"/>`;

  const misses = counts.M || 0;
  container.innerHTML = total
    ? `<svg viewBox="-200 -200 400 400" class="board" role="img" aria-label="Heatmap of where your darts landed">${beds}</svg>
       <div class="heat-legend"><span>fewer</span><i></i><span>more darts</span></div>
       <p class="heat-cap small center" aria-live="polite">Tap a bed to see the count · Misses: ${misses} (${Math.round((misses / total) * 100)}%)</p>`
    : '<p class="muted center">No darts in this period yet.</p>';

  const cap = container.querySelector('.heat-cap');
  container.querySelector('svg')?.addEventListener('click', (e) => {
    const code = e.target.dataset?.code;
    if (!code) return;
    container.querySelectorAll('.sel').forEach((el) => el.classList.remove('sel'));
    container.querySelectorAll(`[data-code="${code}"]`).forEach((el) => el.classList.add('sel'));
    const c = counts[code] || 0;
    cap.textContent = `${dartLabel(code) === code.slice(1) ? 'Single ' + code.slice(1) : dartLabel(code)}: ${c} dart${c === 1 ? '' : 's'} (${((c / total) * 100).toFixed(1)}% of all)`;
  });
}
