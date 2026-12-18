// Minimal single-series line chart (SVG) with a tap/hover crosshair + tooltip.
const NS = 'http://www.w3.org/2000/svg';

export function lineChart(container, points, { format = (v) => v.toFixed(1), unit = '', yMin = null, yMax = null } = {}) {
  container.innerHTML = '';
  container.classList.add('chart');
  if (points.length === 0) {
    container.innerHTML = '<p class="muted center">No data yet — play a few sessions.</p>';
    return;
  }

  const W = Math.max(280, container.clientWidth || 320);
  const H = 190;
  const pad = { l: 36, r: 14, t: 14, b: 26 };
  const ys = points.map((p) => p.y);
  let lo = yMin ?? Math.floor(Math.min(...ys) / 5) * 5 - 5;
  let hi = yMax ?? Math.ceil(Math.max(...ys) / 5) * 5 + 5;
  if (yMin == null) lo = Math.max(0, lo);
  if (hi - lo < 10) hi = lo + 10;

  const x = (i) => (points.length === 1 ? (pad.l + W - pad.r) / 2 : pad.l + (i / (points.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Line chart, ${points.length} sessions`);

  const add = (tag, attrs, parent = svg) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    parent.appendChild(el);
    return el;
  };

  // Recessive grid: 4 horizontal lines with labels.
  for (let i = 0; i <= 3; i++) {
    const v = lo + ((hi - lo) * i) / 3;
    add('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: 'grid' });
    const t = add('text', { x: pad.l - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' });
    t.textContent = Math.round(v) + unit;
  }
  // First / last date labels.
  const dateLbl = (i, anchor) => {
    const t = add('text', { x: x(i), y: H - 6, class: 'axis', 'text-anchor': anchor });
    t.textContent = shortDate(points[i].date);
  };
  dateLbl(0, points.length === 1 ? 'middle' : 'start');
  if (points.length > 1) dateLbl(points.length - 1, 'end');

  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
  add('path', { d, class: 'line' });
  const showDots = points.length <= 30;
  if (showDots) points.forEach((p, i) => add('circle', { cx: x(i), cy: y(p.y), r: 4, class: 'dot' }));

  const cross = add('line', { y1: pad.t, y2: H - pad.b, class: 'cross', visibility: 'hidden' });
  const focus = add('circle', { r: 6, class: 'dot focus', visibility: 'hidden' });

  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  container.append(svg, tip);

  const show = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(x(i) - sx) < Math.abs(x(best) - sx)) best = i; });
    const p = points[best];
    cross.setAttribute('x1', x(best));
    cross.setAttribute('x2', x(best));
    cross.setAttribute('visibility', 'visible');
    focus.setAttribute('cx', x(best));
    focus.setAttribute('cy', y(p.y));
    focus.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${format(p.y)}${unit}</b><span>${longDate(p.date)}</span>${p.note ? `<span>${p.note}</span>` : ''}`;
    tip.hidden = false;
    const px = (x(best) / W) * rect.width;
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(0, px - tw / 2), rect.width - tw) + 'px';
  };
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') {
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
      focus.setAttribute('visibility', 'hidden');
    }
  });
}

function shortDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
function longDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
