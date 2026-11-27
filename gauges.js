// gauges.js - pure UI, no OBD knowledge, no dependencies.
// Colours come only from CSS vars --fg --bg --muted --line --accent --warn --bad (defined by the page).
// set(undefined|null) shows '—'. set() only touches text/attributes, never rebuilds the DOM.

const NS = 'http://www.w3.org/2000/svg';
const DASH = '—';
const A0 = -120, SWEEP = 240; // needle angle: 0 = straight up, -120..+120

const CSS = `
.g-dial,.g-bar,.g-hud{color:var(--fg);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.g-dial svg{display:block;width:100%;height:auto}
.g-dial .track{fill:none;stroke:var(--line)}
.g-dial .zone{fill:none}
.g-dial .zone.warn{stroke:var(--warn)}.g-dial .zone.bad{stroke:var(--bad)}
.g-dial .tick{stroke:var(--muted);stroke-width:1}
.g-dial .tick.major{stroke:var(--fg);stroke-width:1.5}
.g-dial .tl{fill:var(--muted);font-size:10px;text-anchor:middle;dominant-baseline:middle}
.g-dial .needle{transform-origin:100px 100px;transition:transform .3s ease-out}
.g-dial .needle line{stroke:var(--accent);stroke-width:3;stroke-linecap:round}
.g-dial .hub{fill:var(--accent)}
.g-dial .val{fill:var(--fg);font-size:28px;font-weight:700;text-anchor:middle;font-variant-numeric:tabular-nums}
.g-dial .lbl{fill:var(--muted);font-size:11px;text-anchor:middle}
.g-dial .val.warn{fill:var(--warn)}.g-dial .val.bad{fill:var(--bad)}
.g-bar{padding:2px 0}
.g-bar .row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:14px}
.g-bar .lbl{color:var(--muted)}
.g-bar .val{font-weight:700;font-variant-numeric:tabular-nums}
.g-bar .val.warn{color:var(--warn)}.g-bar .val.bad{color:var(--bad)}
.g-bar .unit{color:var(--muted);font-weight:400;margin-left:.25em}
.g-bar .trk{position:relative;height:10px;margin-top:4px;border-radius:5px;background:var(--line);overflow:hidden}
.g-bar .zn{position:absolute;top:0;bottom:0;opacity:.45}
.g-bar .zn.warn{background:var(--warn)}.g-bar .zn.bad{background:var(--bad)}
.g-bar .fill{position:absolute;inset:0;background:var(--accent);transform-origin:0 50%;transform:scaleX(0);transition:transform .3s ease-out}
.g-bar .fill.warn{background:var(--warn)}.g-bar .fill.bad{background:var(--bad)}
.g-hud{container-type:size;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;height:100%;min-height:80px;text-align:center}
.g-hud .num{font-size:20vw;font-size:clamp(1.5rem,min(58cqh,40cqw),40rem);font-weight:800;line-height:1;font-variant-numeric:tabular-nums}
.g-hud .lbl{color:var(--muted);font-size:clamp(.7rem,min(10cqh,8cqw),3rem);text-transform:uppercase;letter-spacing:.06em}
@media (prefers-reduced-motion:reduce){.g-dial .needle,.g-bar .fill{transition:none}}
`;

function injectCss() {
  if (document.getElementById('gauges-css')) return;
  const s = document.createElement('style');
  s.id = 'gauges-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

function svgEl(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function html(tag, cls, text, parent) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp01 = (p) => Math.min(1, Math.max(0, p));
const pt = (a, r) => { const t = a * Math.PI / 180; return [100 + r * Math.sin(t), 100 - r * Math.cos(t)]; };
const f1 = (n) => +n.toFixed(2);

function arc(a0, a1, r) {
  const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r);
  return `M${f1(x0)} ${f1(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f1(x1)} ${f1(y1)}`;
}

// 'warn'|'bad'|'' for value v; last matching zone wins. Missing from/to = open-ended.
function zoneOf(zones, v, max) {
  let c = '';
  for (const z of zones) {
    const from = z.from ?? -Infinity, to = z.to ?? Infinity;
    if (v >= from && (v < to || to >= max)) c = z.cls;
  }
  return c;
}

function niceStep(span) {
  const raw = span / 5, p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function setZoneClass(el, base, cls) {
  el.setAttribute('class', cls ? `${base} ${cls}` : base);
}

export function dial(el, { min, max, unit = '', label = '', decimals = 0, zones = [] }) {
  injectCss();
  const span = max - min;
  const pct = (v) => clamp01((v - min) / span);
  const ang = (v) => A0 + SWEEP * pct(v);
  const fmt = (n) => String(Number(n.toFixed(decimals)));

  el.textContent = '';
  el.classList.add('g-dial');
  const svg = svgEl('svg', { viewBox: '0 0 200 160', role: 'meter', 'aria-label': label || unit,
    'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuetext': DASH }, el);

  svgEl('path', { class: 'track', d: arc(A0, A0 + SWEEP, 80), 'stroke-width': 7 }, svg);
  for (const z of zones) {
    const a = Math.max(min, z.from ?? min), b = Math.min(max, z.to ?? max);
    if (b > a) svgEl('path', { class: 'zone ' + z.cls, d: arc(ang(a), ang(b), 80), 'stroke-width': 7 }, svg);
  }

  const step = niceStep(span);
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + 1e-9; v += step) {
    const a = ang(v), [x0, y0] = pt(a, 66), [x1, y1] = pt(a, 74), [tx, ty] = pt(a, 54);
    svgEl('line', { class: 'tick major', x1: f1(x0), y1: f1(y0), x2: f1(x1), y2: f1(y1) }, svg);
    svgEl('text', { class: 'tl', x: f1(tx), y: f1(ty) }, svg).textContent = fmt(v);
    const m = v + step / 2;
    if (m < max) {
      const [mx0, my0] = pt(ang(m), 70);
      const [mx1, my1] = pt(ang(m), 74);
      svgEl('line', { class: 'tick', x1: f1(mx0), y1: f1(my0), x2: f1(mx1), y2: f1(my1) }, svg);
    }
  }

  const needle = svgEl('g', { class: 'needle' }, svg);
  needle.style.transform = `rotate(${A0}deg)`;
  svgEl('line', { x1: 100, y1: 100, x2: 100, y2: 32 }, needle);
  svgEl('circle', { class: 'hub', cx: 100, cy: 100, r: 5 }, svg);

  const val = svgEl('text', { class: 'val', x: 100, y: 134 }, svg);
  val.textContent = DASH;
  const lbl = svgEl('text', { class: 'lbl', x: 100, y: 153 }, svg);
  lbl.textContent = unit ? `${label} (${unit})` : label;

  return {
    set(v) {
      if (!isNum(v)) {
        val.textContent = DASH;
        setZoneClass(val, 'val', '');
        needle.style.transform = `rotate(${A0}deg)`;
        svg.removeAttribute('aria-valuenow');
        svg.setAttribute('aria-valuetext', DASH);
        return;
      }
      const s = v.toFixed(decimals);
      val.textContent = s;
      setZoneClass(val, 'val', zoneOf(zones, v, max));
      needle.style.transform = `rotate(${ang(v)}deg)`;
      svg.setAttribute('aria-valuenow', v);
      svg.setAttribute('aria-valuetext', unit ? `${s} ${unit}` : s);
    },
  };
}

export function bar(el, { min, max, unit = '', label = '', decimals = 0, zones = [] }) {
  injectCss();
  const span = max - min;
  const pct = (v) => clamp01((v - min) / span);

  el.textContent = '';
  el.classList.add('g-bar');
  el.setAttribute('role', 'meter');
  el.setAttribute('aria-label', label || unit);
  el.setAttribute('aria-valuemin', min);
  el.setAttribute('aria-valuemax', max);
  el.setAttribute('aria-valuetext', DASH);

  const row = html('div', 'row', null, el);
  html('span', 'lbl', label, row);
  const valWrap = html('span', null, null, row);
  const val = html('span', 'val', DASH, valWrap);
  html('span', 'unit', unit, valWrap);

  const trk = html('div', 'trk', null, el);
  for (const z of zones) {
    const a = Math.max(min, z.from ?? min), b = Math.min(max, z.to ?? max);
    if (b <= a) continue;
    const d = html('div', 'zn ' + z.cls, null, trk);
    d.style.left = pct(a) * 100 + '%';
    d.style.width = (pct(b) - pct(a)) * 100 + '%';
  }
  const fill = html('div', 'fill', null, trk);

  return {
    set(v) {
      if (!isNum(v)) {
        val.textContent = DASH;
        val.className = 'val';
        fill.className = 'fill';
        fill.style.transform = 'scaleX(0)';
        el.removeAttribute('aria-valuenow');
        el.setAttribute('aria-valuetext', DASH);
        return;
      }
      const s = v.toFixed(decimals), c = zoneOf(zones, v, max);
      val.textContent = s;
      val.className = c ? 'val ' + c : 'val';
      fill.className = c ? 'fill ' + c : 'fill';
      fill.style.transform = `scaleX(${pct(v)})`;
      el.setAttribute('aria-valuenow', v);
      el.setAttribute('aria-valuetext', unit ? `${s} ${unit}` : s);
    },
  };
}

export function hudTile(el, { label = '', unit = '', decimals = 0 }) {
  injectCss();
  el.textContent = '';
  el.classList.add('g-hud');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', label);
  const num = html('div', 'num', DASH, el);
  html('div', 'lbl', unit ? `${label} (${unit})` : label, el);
  return {
    set(v) { num.textContent = isNum(v) ? v.toFixed(decimals) : DASH; },
  };
}

// eq(actual, expected, label) throws on mismatch.
export function selfTest(eq) {
  const host = document.createElement('div');
  const d = dial(host, { min: 0, max: 100, unit: 'u', label: 'T', zones: [{ from: 80, to: 90, cls: 'warn' }, { from: 90, to: 100, cls: 'bad' }] });
  const val = host.querySelector('.val'), needle = host.querySelector('.needle'), svg = host.querySelector('svg');
  d.set(50);
  eq(val.textContent, '50', 'dial set(50) text');
  eq(needle.style.transform, 'rotate(0deg)', 'dial set(50) needle centred');
  eq(svg.getAttribute('aria-valuenow'), '50', 'dial aria-valuenow');
  eq(val.getAttribute('class'), 'val', 'dial no zone at 50');
  d.set(85);
  eq(val.getAttribute('class'), 'val warn', 'dial warn zone');
  d.set(95);
  eq(val.getAttribute('class'), 'val bad', 'dial bad zone');
  d.set(500);
  eq(val.textContent, '500', 'dial shows real number when over max');
  eq(needle.style.transform, 'rotate(120deg)', 'dial needle clamped to max');
  d.set(null);
  eq(val.textContent, DASH, 'dial set(null) text');
  eq(needle.style.transform, 'rotate(-120deg)', 'dial set(null) parks at min');
  eq(val.getAttribute('class'), 'val', 'dial set(null) clears zone');
  const kids = svg.childNodes.length;
  d.set(10);
  eq(svg.childNodes.length, kids, 'dial set() does not rebuild DOM');

  const b = bar(document.createElement('div'), { min: 0, max: 10, zones: [{ from: 8, cls: 'bad' }] });
  b.set(9); b.set(undefined);
  const h = hudTile(document.createElement('div'), { label: 'x', decimals: 1 });
  h.set(2); h.set(null);
}
