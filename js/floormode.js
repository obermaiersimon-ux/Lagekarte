// Grundriss-Modus: Skizze -> gerade Wände, Türen, Fenster, Treppen, Zeichen, mehrere Geschosse.
import { S, commit, snapshot, persist, emit, prefs, savePrefs, blankFloor } from './state.js';
import { symbolSVG, symbolInner, symbolById } from './symbols.js';
import { ICON } from './icons.js';
import { attachGestures } from './gestures.js';
import { openPalette, wireRadios } from './mapmode.js';
import { detectRoom } from './planrooms.js';
import { outerWallIds, roomArea, roomRegion, roomAt, nextRoomNr, listRooms, roomLabel, SEARCH } from './rooms.js';
import {
  $, $$, uid, esc, rdp, segDist, segProj, pathLen, dist, clamp, sheet, promptDlg, confirmDlg, toast,
  shareOrDownload, loadImage, svgDataUrl, safeName, fmtDateTime,
} from './util.js';

const WALL = 0.24;          // Wandstärke in m
const GRID = 0.25;          // Fangraster in m
const TOOLS = [
  { id: 'hand', icon: 'hand', label: 'Bewegen' },
  { id: 'sketch', icon: 'sketch', label: 'Skizze' },
  { id: 'wall', icon: 'wall', label: 'Wand' },
  { id: 'door', icon: 'door', label: 'Tür' },
  { id: 'window', icon: 'window', label: 'Fenster' },
  { id: 'stairs', icon: 'stairs', label: 'Treppe' },
  { id: 'room', icon: 'room', label: 'Raum' },
  { id: 'search', icon: 'search', label: 'Durchsucht' },
  { id: 'text', icon: 'text', label: 'Text' },
  { id: 'symbol', icon: 'symbol', label: 'Zeichen' },
  { id: 'eraser', icon: 'eraser', label: 'Radierer' },
];
const OPEN_NAME = { door: 'Tür', window: 'Fenster', gate: 'Tor', opening: 'Öffnung' };

let inited = false, tool = 'wall', placingSym = null;
let floorId = null;
const V = { s: 40, ox: 0, oy: 0 };
let drag = null, preview = null;

// Bei angezeigter Aufzeichnung (S.view) wird deren Stand gezeigt, sonst der aktuelle
const FL = () => S.view?.floors || S.e.floors;
const NORTH = () => (S.view ? S.view.north : S.e?.north) || 0;
const F = () => FL().find(f => f.id === floorId) || FL()[0];
const BG = fl => S.e?.floorBg?.[fl.id] || null;     // Feuerwehrplan als Hintergrund des Geschosses
const PT_M = 0.0254 / 72;                             // PDF-Punkt in Meter (bei Maßstab 1:1)
const toW = p => [(p[0] - V.ox) / V.s, (p[1] - V.oy) / V.s];
const snapG = v => Math.round(v / GRID) * GRID;

// ---------------------------------------------------------------- Init
export function openFloor() {
  if (!inited) init();
  if (!S.e.floors.length) S.e.floors.push(blankFloor('EG'));
  if (!FL().some(f => f.id === floorId)) floorId = (FL().find(f => f.name === 'EG') || FL()[0]).id;
  setTool(F().walls.length ? 'hand' : 'wall');
  requestAnimationFrame(() => { fit(); render(); });
}

const presenting = () => document.body.dataset.mode === 'present';

function init() {
  inited = true;
  const tb = $('#floorTools');
  tb.innerHTML = TOOLS.map(t => `<button class="tool" data-tool="${t.id}" title="${t.label}">${ICON[t.icon]}<span>${t.label}</span></button>`).join('')
    + `<div class="tool-sep"></div>
      <button class="tool act" data-act="convert" title="Skizze in Grundriss umwandeln">${ICON.magic}<span>Umwandeln</span></button>
      <button class="tool act" data-act="dims" title="Maße ein/aus">${ICON.ruler}<span>Maße</span></button>
      <button class="tool act" data-act="rooms" title="Raumliste">${ICON.list}<span>Räume</span></button>
      <button class="tool act" data-act="ghost" title="Geschoss darunter einblenden">${ICON.ghost}<span>Darunter</span></button>
      <button class="tool act" data-act="fit" title="Alles zeigen">${ICON.fit}<span>Einpassen</span></button>`;
  tb.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tool === 'symbol') return openPalette(id => { placingSym = id; setTool('symbol'); });
    if (b.dataset.tool) return setTool(b.dataset.tool);
    const a = b.dataset.act;
    if (a === 'convert') convertSketch();
    if (a === 'dims') { prefs.dims = !prefs.dims; savePrefs(); render(); }
    if (a === 'ghost') { prefs.ghost = !prefs.ghost; savePrefs(); render(); }
    if (a === 'fit') { fit(); render(); }
    if (a === 'rooms') roomListDlg();
  });
  $('#floorCompass').addEventListener('click', () => { if (!presenting()) compassDlg(); });
  $('#floorTabs').addEventListener('click', e => {
    const t = e.target.closest('[data-floor]');
    if (t) {
      if (t.dataset.floor === floorId) return presenting() ? (fit(), render()) : floorMenu();
      if (presenting()) { floorId = t.dataset.floor; fit(); render(); return; }
      floorId = t.dataset.floor; render(); return;
    }
    if (e.target.closest('[data-act=addfloor]')) addFloorDlg();
  });
  bindGestures();
  new ResizeObserver(() => { if (presenting()) fit(); render(); }).observe($('#floorSvg'));
  new ResizeObserver(() => { if (presenting()) renderPresFloors(); }).observe($('#presFloors'));
}

function setTool(t) {
  tool = t;
  if (t !== 'symbol') placingSym = null;
  $$('#floorTools .tool[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  const hint = {
    sketch: 'Grundriss frei skizzieren – danach „Umwandeln“',
    wall: 'Wände zeichnen – Striche werden automatisch begradigt',
    door: 'Auf eine Wand tippen, um eine Tür zu setzen',
    window: 'Auf eine Wand tippen, um ein Fenster zu setzen',
    stairs: 'Tippen, um eine Treppe zu setzen',
    room: 'In einen Raum tippen – oder auf dem Plan ein Rechteck über den Raum ziehen',
    search: 'Raum antippen: nicht → 1× → 2× durchsucht (nochmal tippen setzt zurück)',
    text: 'Tippen, um einen Text zu setzen',
    symbol: placingSym ? `<span class="chip-sym">${symbolSVG(placingSym)}</span> ${esc(symbolById(placingSym).name)}: tippen zum Setzen` : '',
    eraser: 'Über Elemente wischen, um sie zu löschen',
    bgmove: 'Plan mit dem Finger verschieben',
    calib: 'Eine bekannte Strecke auf dem Plan nachziehen (z. B. Gebäudelänge)',
  }[t];
  const chip = $('#floorChip');
  chip.innerHTML = hint ? `${hint} <button class="chip-x" aria-label="Beenden">✕</button>` : '';
  chip.classList.toggle('hidden', !hint);
  chip.querySelector('.chip-x')?.addEventListener('click', () => setTool('hand'));
}

// ---------------------------------------------------------------- Ansicht
function contentBounds(fl) {
  const xs = [], ys = [];
  const add = p => { xs.push(p[0]); ys.push(p[1]); };
  for (const w of fl.walls) { add(w.a); add(w.b); }
  for (const s of fl.sketch) s.pts.forEach(add);
  for (const it of fl.items) add([it.x, it.y]);
  const bg = BG(fl); if (bg) { add([bg.x, bg.y]); add([bg.x + bg.w, bg.y + bg.h]); }
  if (!xs.length) return null;
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function fit() {
  const svg = $('#floorSvg'); const r = svg.getBoundingClientRect();
  if (!r.width) return;
  const b = contentBounds(F()) || [0, 0, 20, 14];
  const pad = Math.max(2, 0.1 * Math.max(b[2] - b[0], b[3] - b[1])), w = b[2] - b[0] + pad * 2, h = b[3] - b[1] + pad * 2;
  V.s = clamp(Math.min(r.width / w, r.height / h), 2, 200);
  V.ox = r.width / 2 - ((b[0] + b[2]) / 2) * V.s;
  V.oy = r.height / 2 - ((b[1] + b[3]) / 2) * V.s;
  if (presenting()) { // Platz für Geschoss-Leiste unten lassen
    const k = Math.min(1, (r.height - 60) / r.height); V.s *= k;
    V.ox = r.width / 2 - ((b[0] + b[2]) / 2) * V.s; V.oy = (r.height - 60) / 2 - ((b[1] + b[3]) / 2) * V.s;
  }
}

// ---------------------------------------------------------------- Rendern
export function render() {
  if (!inited || !S.e || !['floor', 'present'].includes(document.body.dataset.mode)) return;
  if (presenting()) return renderPresFloors();
  const svg = $('#floorSvg');
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const fl = F();
  const idx = FL().indexOf(fl);
  const below = idx > 0 ? FL()[idx - 1] : null;
  const x0 = -V.ox / V.s, y0 = -V.oy / V.s, x1 = x0 + r.width / V.s, y1 = y0 + r.height / V.s;
  const minor = V.s >= 14;
  svg.innerHTML = `
    <defs>
      <pattern id="gMin" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#dfe5ec" stroke-width="${1 / V.s}"/></pattern>
      <pattern id="gMaj" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" fill="none" stroke="#c3ccd6" stroke-width="${1.4 / V.s}"/></pattern>
    </defs>
    <g transform="matrix(${V.s},0,0,${V.s},${V.ox},${V.oy})">
      ${minor ? `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="url(#gMin)"/>` : ''}
      <rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="url(#gMaj)"/>
      ${prefs.ghost && below ? `<g class="ghost" opacity=".35">${wallsSVG(below, { ghost: true })}</g>` : ''}
      ${floorSVG(fl, { dims: prefs.dims, sel: drag?.sel })}
    </g>
    <g id="fPreview"></g>`;
  renderTabs();
  renderCompass();
  const rms = fl.items.filter(i => i.type === 'room'), cap = $('#floorView .pres-cap');
  if (cap) cap.innerHTML = `Innenansicht ${esc(fl.name)}${rms.length ? ` · <span class="srch s0">${rms.filter(r => !r.search?.n).length} offen</span> <span class="srch s1">${rms.filter(r => r.search?.n === 1).length} einmal</span> <span class="srch s2">${rms.filter(r => r.search?.n === 2).length} zweimal</span>` : ''}`;
  $$('#floorTools [data-act=dims]').forEach(b => b.classList.toggle('on', prefs.dims));
  $$('#floorTools [data-act=ghost]').forEach(b => b.classList.toggle('on', prefs.ghost));
  $('#floorTools [data-act=convert]').classList.toggle('pulse', fl.sketch.length > 0);
  $('#floorTools [data-act=convert]').disabled = !fl.sketch.length;
}

// Präsentation: alle Geschosse nebeneinander, ohne Bedienelemente; Durchsuchung nur als Raumfarbe + Zeichen
let LABK = 1;
function renderPresFloors() {
  const box = $('#presFloors'); if (!box) return;
  const fls = FL().filter(f => contentBounds(f));
  if (!fls.length) { box.innerHTML = '<div class="pf-empty">Noch kein Grundriss gezeichnet.</div>'; return; }
  const s0 = V.s; V.s = 40; LABK = 1.35;   // Raumbeschriftungen in der Übersicht etwas größer   // Strichstärken der Skizze unabhängig vom Editor-Zoom
  // Spaltenzahl so wählen, dass die Grundrisse möglichst groß werden (breite Gebäude eher untereinander)
  const bb = fls.map(contentBounds), pad = 0.6;
  const gw = Math.max(...bb.map(b => b[2] - b[0])) + pad * 2, gh = Math.max(...bb.map(b => b[3] - b[1])) + pad * 2 + 0.9;
  const R = box.getBoundingClientRect(), n = fls.length; let best = 1, bs = 0;
  for (let c = 1; c <= n; c++) { const rows = Math.ceil(n / c), k = Math.min((R.width - 8 * (c + 1)) / c / gw, (R.height - 8 * (rows + 1)) / rows / gh); if (k > bs) { bs = k; best = c; } }
  box.style.gridTemplateColumns = `repeat(${best}, minmax(0, 1fr))`;
  box.innerHTML = fls.map((f0, i) => {
    const f = f0;
    const b = bb[i], w = b[2] - b[0] + pad * 2, h = b[3] - b[1] + pad * 2;
    const rms = f.items.filter(i => i.type === 'room'), done = rms.filter(r => (r.search?.n || 0) > 0).length;
    return `<figure class="pf"><svg viewBox="${f3(b[0] - pad)} ${f3(b[1] - pad)} ${f3(w)} ${f3(h)}" preserveAspectRatio="xMidYMid meet">${floorSVG(f, { dims: false })}</svg>
      <figcaption><b>${esc(f.name)}</b>${rms.length ? `<span>${done}/${rms.length} durchsucht</span>` : ''}</figcaption></figure>`;
  }).join('');
  V.s = s0; LABK = 1;
  const north = NORTH();
  $('#presFloorsN').innerHTML = north ? `<svg viewBox="-34 -40 68 74" width="40" height="44">${compassSVG(0, 0, 26)}</svg>` : '';
}

function renderTabs() {
  const tabs = FL().slice().reverse().map(f => `<button class="ftab ${f.id === floorId ? 'on' : ''}" data-floor="${f.id}">${esc(f.name)}${f.id === floorId ? ' <span class="more">⋯</span>' : ''}</button>`).join('');
  $('#floorTabs').innerHTML = `<button class="ftab add" data-act="addfloor">${ICON.plus}<span>Geschoss</span></button>${tabs}`;
}

// Wand-Geometrie
function wallInfo(w) {
  const L = dist(w.a, w.b) || 1e-9;
  const u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
  return { L, u, n: [-u[1], u[0]], deg: Math.atan2(u[1], u[0]) * 180 / Math.PI };
}
const at = (w, inf, d) => [w.a[0] + inf.u[0] * d, w.a[1] + inf.u[1] * d];
const f3 = v => +v.toFixed(3);

function wallsSVG(fl, { ghost = false, sel } = {}) {
  let out = '';
  const col = ghost ? '#3d7bd9' : '#1b1d21';
  for (const w of fl.walls) {
    const inf = wallInfo(w);
    const ops = fl.openings.filter(o => o.wall === w.id).sort((a, b) => a.pos - b.pos);
    let cur = 0;
    const segs = [];
    for (const o of ops) {
      const s0 = clamp(o.pos - o.w / 2, 0, inf.L), s1 = clamp(o.pos + o.w / 2, 0, inf.L);
      if (s0 > cur) segs.push([cur, s0]);
      cur = Math.max(cur, s1);
    }
    if (cur < inf.L) segs.push([cur, inf.L]);
    const isSel = sel && sel.type === 'wall' && sel.id === w.id;
    for (const [s0, s1] of segs) {
      const p = at(w, inf, s0), q = at(w, inf, s1);
      out += `<line x1="${f3(p[0])}" y1="${f3(p[1])}" x2="${f3(q[0])}" y2="${f3(q[1])}" stroke="${isSel ? '#c8102e' : col}" stroke-width="${WALL}" stroke-linecap="butt"/>`;
    }
    for (const p of [w.a, w.b]) out += `<rect x="${-WALL / 2}" y="${-WALL / 2}" width="${WALL}" height="${WALL}" fill="${isSel ? '#c8102e' : col}" transform="translate(${f3(p[0])} ${f3(p[1])}) rotate(${f3(inf.deg)})"/>`;
    if (ghost) continue;
    for (const o of ops) out += openingSVG(w, inf, o, sel && sel.type === 'opening' && sel.id === o.id);
  }
  return out;
}

function openingSVG(w, inf, o, isSel) {
  const s0 = clamp(o.pos - o.w / 2, 0, inf.L), s1 = clamp(o.pos + o.w / 2, 0, inf.L);
  const A = at(w, inf, s0), B = at(w, inf, s1);
  const col = isSel ? '#c8102e' : '#1b1d21';
  const n = inf.n.map(v => v * (o.side || 1));
  const P = p => `${f3(p[0])} ${f3(p[1])}`;
  const h = WALL / 2;
  const jamb = (p) => `<line x1="${f3(p[0] - inf.n[0] * h)}" y1="${f3(p[1] - inf.n[1] * h)}" x2="${f3(p[0] + inf.n[0] * h)}" y2="${f3(p[1] + inf.n[1] * h)}" stroke="${col}" stroke-width="0.03"/>`;
  if (o.type === 'window') {
    const c = [A, B, B, A].map((p, i) => [p[0] + inf.n[0] * h * (i < 2 ? 1 : -1), p[1] + inf.n[1] * h * (i < 2 ? 1 : -1)]);
    return `<polygon points="${c.map(P).join(' ')}" fill="#fff" stroke="${col}" stroke-width="0.03"/>
      <line x1="${f3(A[0])}" y1="${f3(A[1])}" x2="${f3(B[0])}" y2="${f3(B[1])}" stroke="${isSel ? '#c8102e' : '#3d7bd9'}" stroke-width="0.05"/>`;
  }
  if (o.type === 'gate' || o.type === 'opening') {
    return jamb(A) + jamb(B) + (o.type === 'gate' ? `<line x1="${f3(A[0])}" y1="${f3(A[1])}" x2="${f3(B[0])}" y2="${f3(B[1])}" stroke="${col}" stroke-width="0.05" stroke-dasharray="0.2 0.12"/>` : '');
  }
  // Tür
  const H = o.flip ? B : A, E = o.flip ? A : B;
  const r = dist(A, B);
  const leaf = [H[0] + n[0] * r, H[1] + n[1] * r];
  const v1 = [leaf[0] - H[0], leaf[1] - H[1]], v2 = [E[0] - H[0], E[1] - H[1]];
  const sweep = v1[0] * v2[1] - v1[1] * v2[0] > 0 ? 1 : 0;
  return jamb(A) + jamb(B) + `<line x1="${P(H).split(' ')[0]}" y1="${P(H).split(' ')[1]}" x2="${f3(leaf[0])}" y2="${f3(leaf[1])}" stroke="${col}" stroke-width="0.06"/>
    <path d="M${P(leaf)} A${f3(r)} ${f3(r)} 0 0 ${sweep} ${P(E)}" fill="none" stroke="${col}" stroke-width="0.025"/>`;
}

function itemSVG(it, isSel, fl) {
  const selC = isSel ? 'stroke="#c8102e" stroke-width="0.06"' : '';
  if (it.type === 'symbol') {
    const s = it.size || 1.2;
    return `<g>${isSel ? `<rect x="${it.x - s / 2 - 0.08}" y="${it.y - s / 2 - 0.08}" width="${s + 0.16}" height="${s + 0.16}" fill="none" ${selC}/>` : ''}
      <svg x="${it.x - s / 2}" y="${it.y - s / 2}" width="${s}" height="${s}" viewBox="0 0 64 64">${symbolInner(it.sym, { text: it.text })}</svg>
      ${it.label ? `<text x="${it.x}" y="${it.y + s / 2 + 0.32}" font-size="0.3" text-anchor="middle" class="halo" font-weight="700">${esc(it.label)}</text>` : ''}</g>`;
  }
  if (it.type === 'text') {
    return `<text x="${it.x}" y="${it.y}" font-size="${it.size || 0.45}" text-anchor="middle" dominant-baseline="central" class="halo" font-weight="${it.bold === false ? 400 : 700}" fill="${isSel ? '#c8102e' : '#1b1d21'}">${esc(it.text)}</text>`;
  }
  if (it.type === 'room') {
    const fs = (it.size || 0.45) * LABK, a = fl && prefs.dims ? roomArea(fl, it) : null, col = isSel ? '#c8102e' : '#1b1d21';
    const lines = [it.name ? [it.name, fs, 700] : null, [it.nr, fs * (it.name ? 0.72 : 1), it.name ? 600 : 700], a ? [a.toFixed(1).replace('.', ',') + ' m²', fs * 0.62, 400] : null].filter(Boolean);
    const lh = lines.map(l => l[1] * 1.2), tot = lh.reduce((s, v) => s + v, 0);
    let y = it.y - tot / 2;
    const sn = it.search?.n || 0, st = SEARCH[sn], bw = Math.max(String(it.name || '').length, String(it.nr || '').length) * fs * 0.3 + fs * 0.9;
    const badge = sn ? `<g transform="translate(${f3(it.x + bw)} ${f3(it.y - tot / 2 + lh[0] / 2)})"><circle r="${f3(fs * 0.62)}" fill="${st.fill}"/><text font-size="${f3(fs * 0.85)}" font-weight="800" fill="#fff" text-anchor="middle" dominant-baseline="central">${st.mark}</text></g>` : '';
    return `<g>${badge}${lines.map((l, i) => { const yy = y + lh[i] / 2; y += lh[i]; return `<text x="${it.x}" y="${f3(yy)}" font-size="${f3(l[1])}" text-anchor="middle" dominant-baseline="central" class="halo" font-weight="${l[2]}" fill="${i === 0 || l[2] > 600 ? col : '#4b5563'}">${esc(l[0])}</text>`; }).join('')}</g>`;
  }
  if (it.type === 'stairs') {
    const w = it.w || 1.2, l = it.l || 3, n = Math.max(2, Math.round(l / 0.28));
    let steps = '';
    for (let i = 1; i < n; i++) { const y = -l / 2 + (l / n) * i; steps += `<line x1="${-w / 2}" y1="${f3(y)}" x2="${w / 2}" y2="${f3(y)}" stroke-width="0.025"/>`; }
    return `<g transform="translate(${it.x} ${it.y}) rotate(${it.rot || 0})" stroke="${isSel ? '#c8102e' : '#1b1d21'}">
      <rect x="${-w / 2}" y="${-l / 2}" width="${w}" height="${l}" fill="#fff" stroke-width="0.05"/>${steps}
      <path d="M0 ${l / 2 - 0.15} V${-l / 2 + 0.2} M-0.18 ${-l / 2 + 0.45} L0 ${-l / 2 + 0.2} L0.18 ${-l / 2 + 0.45}" fill="none" stroke-width="0.05"/></g>`;
  }
  return '';
}

function dimsSVG(fl) {
  let out = '';
  const fs = +Math.max(0.28, 11 / V.s).toFixed(3);
  for (const w of fl.walls) {
    const inf = wallInfo(w);
    if (inf.L < 0.6) continue;
    let deg = inf.deg; let n = inf.n;
    if (deg > 90 || deg <= -90) { deg += 180; n = n.map(v => -v); }
    let m = [(w.a[0] + w.b[0]) / 2 - n[0] * (fs + 0.12), (w.a[1] + w.b[1]) / 2 - n[1] * (fs + 0.12)];
    // Beschriftung nicht auf einmündende Wände legen
    const busy = q => fl.walls.some(x => x !== w && (segDist(q, x.a, x.b) < 0.45));
    for (const sh of [0, 1, -1, 2, -2]) {
      const q = [m[0] + inf.u[0] * sh * 0.9, m[1] + inf.u[1] * sh * 0.9];
      if (Math.abs(sh * 0.9) > inf.L / 2 - 0.4) continue;
      if (!busy(q)) { m = q; break; }
    }
    out += `<text x="${f3(m[0])}" y="${f3(m[1])}" font-size="${fs}" text-anchor="middle" dominant-baseline="central" fill="#3d7bd9" class="halo" transform="rotate(${f3(deg)} ${f3(m[0])} ${f3(m[1])})">${inf.L.toFixed(2).replace('.', ',')} m</text>`;
  }
  return out;
}

function floorSVG(fl, { dims = false, sel } = {}) {
  const sk = fl.sketch.map(s => `<polyline points="${s.pts.map(p => p.map(f3).join(',')).join(' ')}" fill="none" stroke="#7d8894" stroke-width="${Math.max(0.05, 2.2 / V.s)}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
  const items = fl.items.filter(i => i.type === 'stairs').map(i => itemSVG(i, sel?.id === i.id)).join('');
  const items2 = fl.items.filter(i => i.type !== 'stairs').map(i => itemSVG(i, sel?.id === i.id, fl)).join('');
  const fills = fl.items.filter(i => i.type === 'room').map(i => { const r = roomRegion(fl, i), st = SEARCH[i.search?.n || 0]; return r ? `<path d="${r.path}" fill="${st.fill}" fill-opacity="${st.op}"/>` : ''; }).join('');
  const bg = BG(fl), bgs = bg ? `<image href="${bg.src}" x="${f3(bg.x)}" y="${f3(bg.y)}" width="${f3(bg.w)}" height="${f3(bg.h)}" opacity="${bg.op ?? 0.7}" preserveAspectRatio="none"/>` : '';
  return `${bgs}${fills}${sk}${items}${wallsSVG(fl, { sel })}${dims ? dimsSVG(fl) : ''}${items2}`;
}

// ---------------------------------------------------------------- Treffer
function hitTest(w) {
  const fl = F(), tol = Math.max(0.25, 14 / V.s);
  for (const it of [...fl.items].reverse()) {
    if (it.type === 'symbol') { const s = (it.size || 1.2) / 2 + 0.1; if (Math.abs(w[0] - it.x) < s && Math.abs(w[1] - it.y) < s) return { type: 'item', id: it.id, it }; }
    if (it.type === 'room') { const fs = it.size || 0.45, hw = Math.max(String(it.name || '').length, String(it.nr || '').length, 4) * fs * 0.32 + 0.2; if (Math.abs(w[0] - it.x) < hw && Math.abs(w[1] - it.y) < fs * 1.4) return { type: 'item', id: it.id, it }; }
    if (it.type === 'text') { const fs = it.size || 0.45, hw = String(it.text).length * fs * 0.32 + 0.15; if (Math.abs(w[0] - it.x) < hw && Math.abs(w[1] - it.y) < fs * 0.7) return { type: 'item', id: it.id, it }; }
  }
  for (const o of fl.openings) {
    const wall = fl.walls.find(x => x.id === o.wall); if (!wall) continue;
    const inf = wallInfo(wall), c = at(wall, inf, o.pos);
    if (dist(w, c) < o.w / 2 + 0.1) return { type: 'opening', id: o.id, o };
  }
  for (const it of [...fl.items].reverse()) {
    if (it.type !== 'stairs') continue;
    const a = -(it.rot || 0) * Math.PI / 180, dx = w[0] - it.x, dy = w[1] - it.y;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    if (Math.abs(lx) < (it.w || 1.2) / 2 + 0.05 && Math.abs(ly) < (it.l || 3) / 2 + 0.05) return { type: 'item', id: it.id, it };
  }
  let best = null, bd = tol;
  for (const wall of fl.walls) { const d = segDist(w, wall.a, wall.b); if (d < bd) { bd = d; best = { type: 'wall', id: wall.id, wall }; } }
  if (best) return best;
  for (const s of fl.sketch) for (let i = 1; i < s.pts.length; i++) if (segDist(w, s.pts[i - 1], s.pts[i]) < tol) return { type: 'sketch', id: s.id };
  return null;
}
function endpointAt(w) {
  const tol = Math.max(0.3, 18 / V.s);
  let best = null, bd = tol;
  for (const wall of F().walls) for (const p of [wall.a, wall.b]) { const d = dist(w, p); if (d < bd) { bd = d; best = p.slice(); } }
  return best;
}

// ---------------------------------------------------------------- Gesten
function bindGestures() {
  const svg = $('#floorSvg');
  let nav0 = null;
  attachGestures(svg, {
    penOnly: () => prefs.penOnly,
    navFirst: p => presenting() || tool === 'hand' && !hitTest(toW(p)) && !endpointAt(toW(p)),
    onNavStart(c) { nav0 = { s: V.s, w: toW(c) }; },
    onNav({ c, scale }) {
      V.s = clamp(nav0.s * scale, 2, 400);
      V.ox = c[0] - nav0.w[0] * V.s; V.oy = c[1] - nav0.w[1] * V.s;
      render();
    },
    onWheel(p, e) {
      const w = toW(p); V.s = clamp(V.s * Math.pow(1.0018, -e.deltaY), 2, 400);
      V.ox = p[0] - w[0] * V.s; V.oy = p[1] - w[1] * V.s; render();
    },
    onStrokeStart(p) {
      if (presenting()) return;
      const w = toW(p);
      if (tool === 'hand') {
        const ep = endpointAt(w);
        const hit = hitTest(w);
        if (hit && hit.type !== 'wall' && hit.type !== 'sketch') drag = { kind: 'move', hit, start: w, sel: hit, snap: false };
        else if (ep) drag = { kind: 'vertex', p: ep, start: w, snap: false };
        else drag = { kind: 'tap', hit, sel: hit };
        render();
        return;
      }
      if (tool === 'eraser') { drag = { kind: 'erase', snap: false }; eraseAt(w); return; }
      if (tool === 'bgmove') { const bg = BG(F()); if (bg) drag = { kind: 'bg', start: w, orig: [bg.x, bg.y], snap: false }; return; }
      if (tool === 'calib' || tool === 'room') { preview = [p]; $('#fPreview').innerHTML = tool === 'room' ? '<rect fill="rgba(227,6,19,.12)" stroke="#c8102e" stroke-width="2" stroke-dasharray="6 4"/>' : '<line stroke="#3d7bd9" stroke-width="3" stroke-linecap="round"/>'; return; }
      if (tool === 'sketch' || tool === 'wall') {
        preview = [p];
        $('#fPreview').innerHTML = `<polyline fill="none" stroke="${tool === 'wall' ? '#1b1d21' : '#7d8894'}" stroke-width="${tool === 'wall' ? 3 : 2.2}" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
    },
    onStrokeMove(p) {
      const w = toW(p);
      if (drag) {
        if (drag.kind === 'erase') return eraseAt(w);
        if (drag.kind === 'tap') return;
        if (!drag.snap) { snapshot(); drag.snap = true; }
        const fl = F();
        if (drag.kind === 'vertex') {
          let np = [snapG(w[0]), snapG(w[1])];
          for (const wall of fl.walls) for (const k of ['a', 'b']) if (dist(wall[k], drag.p) < 1e-6) wall[k] = np.slice();
          drag.p = np;
        } else if (drag.kind === 'bg') {
          const bg = BG(fl); bg.x = f3(drag.orig[0] + w[0] - drag.start[0]); bg.y = f3(drag.orig[1] + w[1] - drag.start[1]);
        } else if (drag.kind === 'move') {
          const h = drag.hit;
          if (h.type === 'item') {
            const it = fl.items.find(i => i.id === h.id);
            const dx = w[0] - drag.start[0], dy = w[1] - drag.start[1];
            drag.orig ||= [it.x, it.y];
            it.x = drag.orig[0] + dx; it.y = drag.orig[1] + dy;
            if (it.poly) { drag.origPoly ||= it.poly.map(q => q.slice()); it.poly = drag.origPoly.map(q => [f3(q[0] + dx), f3(q[1] + dy)]); }
            if (it.type === 'stairs') { it.x = snapG(it.x); it.y = snapG(it.y); }
          } else if (h.type === 'opening') {
            const o = fl.openings.find(x => x.id === h.id), wall = fl.walls.find(x => x.id === o.wall);
            const inf = wallInfo(wall), pr = segProj(w, wall.a, wall.b);
            o.pos = clamp(Math.round(pr.tc * inf.L / 0.05) * 0.05, o.w / 2, inf.L - o.w / 2);
          }
        }
        render();
        return;
      }
      if (preview) {
        preview.push(p);
        const a = preview[0];
        if (tool === 'room') { const r = $('#fPreview rect'); r?.setAttribute('x', Math.min(a[0], p[0])); r?.setAttribute('y', Math.min(a[1], p[1])); r?.setAttribute('width', Math.abs(p[0] - a[0])); r?.setAttribute('height', Math.abs(p[1] - a[1])); }
        else if (tool === 'calib') { const l = $('#fPreview line'); l?.setAttribute('x1', a[0]); l?.setAttribute('y1', a[1]); l?.setAttribute('x2', p[0]); l?.setAttribute('y2', p[1]); }
        else $('#fPreview polyline')?.setAttribute('points', preview.map(q => q.join(',')).join(' '));
      }
    },
    onStrokeCancel() { if (drag?.snap) { persist(); emit(); } drag = null; preview = null; render(); },
    onStrokeEnd(p, isTap) {
      const w = toW(p);
      if (drag) {
        const d = drag; drag = null;
        if (d.snap) { cleanupWalls(F()); persist(); emit(); return; }
        render();
        if (d.kind === 'tap' || d.kind === 'move') { if (d.sel) editHit(d.sel); }
        return;
      }
      if (preview && (tool === 'room' || tool === 'calib')) {
        const a = toW(preview[0]); preview = null; $('#fPreview').innerHTML = '';
        if (tool === 'calib') { if (!isTap && dist(a, w) > 0.2) calibrate(a, w); return; }
        if (!isTap && Math.abs(w[0] - a[0]) > 0.6 && Math.abs(w[1] - a[1]) > 0.6) {
          const x0 = f3(Math.min(a[0], w[0])), y0 = f3(Math.min(a[1], w[1])), x1 = f3(Math.max(a[0], w[0])), y1 = f3(Math.max(a[1], w[1]));
          return roomDlg(null, [(x0 + x1) / 2, (y0 + y1) / 2], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
        }
        if (isTap) return planRoomAt(w).then(poly => roomDlg(null, w, poly || undefined));
        return;
      }
      if (preview) {
        const pts = preview.map(toW); preview = null; $('#fPreview').innerHTML = '';
        if (isTap || pathLen(pts) < 0.3) return;
        if (tool === 'sketch') return commit(() => F().sketch.push({ id: uid(), pts: rdp(pts, 1.2 / V.s).map(q => q.map(f3)) }));
        const probe = strokeToWalls(pts, F().walls);
        if (probe.length) commit(() => addStrokeToFloor(F(), pts));
        return;
      }
      if (!isTap) return;
      if (tool === 'door' || tool === 'window') return addOpening(w, tool);
      if (tool === 'stairs') return commit(() => F().items.push({ id: uid(), type: 'stairs', x: snapG(w[0]), y: snapG(w[1]), w: 1.2, l: 3, rot: 0 }));
      if (tool === 'search') { const rm = roomAt(F(), w[0], w[1]) || (hitTest(w)?.it?.type === 'room' ? hitTest(w).it : null); if (rm) return setSearch(rm, ((rm.search?.n || 0) + 1) % 3);
        if (!BG(F())) return toast('Hier ist kein nummerierter Raum – zuerst mit „Raum“ anlegen');
        // auf dem Feuerwehrplan: Raum erkennen, automatisch nummerieren und als 1× durchsucht markieren
        return planRoomAt(w, true).then(poly => { if (!poly) return; const it = { id: uid(), type: 'room', x: f3(w[0]), y: f3(w[1]), nr: nextRoomNr(S.e, F()), name: '', size: roomSize(poly), poly }; commit(() => F().items.push(it)); setSearch(F().items.find(x => x.id === it.id), 1); }); }
      if (tool === 'text') return promptDlg('Text', '', 'z. B. Whg. Müller, Gasabsperrung').then(t => { if (t) commit(() => F().items.push({ id: uid(), type: 'text', x: w[0], y: w[1], text: t, size: 0.45 })); });
      if (tool === 'symbol' && placingSym) return commit(() => F().items.push({ id: uid(), type: 'symbol', sym: placingSym, x: w[0], y: w[1], size: 1.2, label: '' }));
    },
  });
}

function eraseAt(w) {
  const hit = hitTest(w); if (!hit) return;
  if (!drag.snap) { snapshot(); drag.snap = true; }
  const fl = F();
  if (hit.type === 'wall') { fl.walls = fl.walls.filter(x => x.id !== hit.id); fl.openings = fl.openings.filter(o => o.wall !== hit.id); }
  if (hit.type === 'opening') fl.openings = fl.openings.filter(o => o.id !== hit.id);
  if (hit.type === 'item') fl.items = fl.items.filter(i => i.id !== hit.id);
  if (hit.type === 'sketch') fl.sketch = fl.sketch.filter(s => s.id !== hit.id);
  render();
}

function addOpening(w, type) {
  const fl = F();
  let best = null, bd = Math.max(0.6, 24 / V.s);
  for (const wall of fl.walls) { const d = segDist(w, wall.a, wall.b); if (d < bd) { bd = d; best = wall; } }
  if (!best) return toast('Bitte direkt auf eine Wand tippen');
  const inf = wallInfo(best);
  const width = Math.min(type === 'door' ? 0.9 : 1.2, inf.L - 0.1);
  if (width < 0.4) return toast('Wand zu kurz');
  const pr = segProj(w, best.a, best.b);
  const pos = clamp(Math.round(pr.tc * inf.L / 0.05) * 0.05, width / 2, inf.L - width / 2);
  const side = ((w[0] - pr.pt[0]) * inf.n[0] + (w[1] - pr.pt[1]) * inf.n[1]) >= 0 ? 1 : -1;
  commit(() => F().openings.push({ id: uid(), wall: best.id, pos, w: width, type, side, flip: false }));
}

// ---------------------------------------------------------------- Skizze -> Wände
function snapAngle(a) {
  const q = Math.PI / 2, e = Math.PI / 4;
  const k90 = Math.round(a / q) * q;
  if (Math.abs(a - k90) < 20 * Math.PI / 180) return k90;
  const k45 = Math.round(a / e) * e;
  if (Math.abs(a - k45) < 12 * Math.PI / 180) return k45;
  return a;
}
function sameDir(a, b) {
  let d = Math.abs(a - b) % Math.PI; d = Math.min(d, Math.PI - d);
  return d < 1e-3;
}
function intersect(p, d, q, e) {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-6) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return [p[0] + d[0] * t, p[1] + d[1] * t];
}
function projLine(pt, p, d) { const t = (pt[0] - p[0]) * d[0] + (pt[1] - p[1]) * d[1]; return [p[0] + d[0] * t, p[1] + d[1] * t]; }

export function strokeToWalls(pts, existing, scale = V.s, opt = {}) {
  const total = pathLen(pts);
  if (total < 0.3) return [];
  const eps = opt.eps ?? Math.max(0.18, 9 / scale, Math.min(total * 0.035, 0.45));
  let simp = rdp(pts, eps);
  if (simp.length < 2) return [];
  let closed = simp.length >= 4 && dist(simp[0], simp[simp.length - 1]) < Math.max(0.5, total * 0.12);
  if (closed) simp[simp.length - 1] = simp[0];

  // Segmente mit gefangenen Winkeln
  let segs = [];
  for (let i = 1; i < simp.length; i++) {
    const a = simp[i - 1], b = simp[i], L = dist(a, b);
    if (L < 1e-6) continue;
    const raw = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const k90 = Math.round(raw / (Math.PI / 2)) * (Math.PI / 2);
    const ang = opt.ortho ? (opt.strict || Math.abs(raw - k90) < 22 * Math.PI / 180 ? k90 : raw) : snapAngle(raw);
    segs.push({ a, b, L, ang, mx: (a[0] + b[0]) / 2 * L, my: (a[1] + b[1]) / 2 * L });
  }
  // kurze Stücke weglassen, gleichgerichtete zusammenfassen
  const minL = opt.minL ?? Math.max(0.2, Math.min(total * 0.04, 0.7));
  if (segs.length > 1) segs = segs.filter(s => s.L >= minL);
  // kurze schräge Haken zwischen zwei achsparallelen Kanten (Überschwinger an Ecken) entfernen
  const isAxis = a => Math.abs(Math.sin(2 * a)) < 1e-6;
  if (!opt.keepHooks) segs = segs.filter((sg, i) => {
    if (isAxis(sg.ang) || sg.L > 1.2) return true;
    const pv = segs[i - 1] || (closed ? segs[segs.length - 1] : null), nx = segs[i + 1] || (closed ? segs[0] : null);
    return !(pv && nx && isAxis(pv.ang) && isAxis(nx.ang));
  });
  const merged = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && sameDir(last.ang, s.ang)) { last.b = s.b; last.mx += s.mx; last.my += s.my; last.L += s.L; }
    else merged.push({ ...s });
  }
  if (closed && merged.length > 2 && sameDir(merged[0].ang, merged[merged.length - 1].ang)) {
    const l = merged.pop(); merged[0].a = l.a; merged[0].mx += l.mx; merged[0].my += l.my; merged[0].L += l.L;
  }
  if (!merged.length) return [];
  if (closed && merged.length < 3) closed = false;
  let lines = merged.map(s => ({ p: [s.mx / s.L, s.my / s.L], d: [Math.cos(s.ang), Math.sin(s.ang)], s, L: s.L }));
  // Kleine Versätze ("Treppchen") entfernen: kurzes Stück zwischen zwei parallelen Kanten
  if (opt.jog && closed) {
    for (let guard = 0; guard < 200 && lines.length > 4; guard++) {
      const n = lines.length;
      let pick = -1, minLen = opt.jog;
      for (let i = 0; i < n; i++) {
        const A = lines[(i - 1 + n) % n], B = lines[(i + 1) % n];
        if (Math.abs(A.d[0] * B.d[1] - A.d[1] * B.d[0]) < 1e-6 && A.d[0] * B.d[0] + A.d[1] * B.d[1] > 0) {
          // tatsächlicher Versatz zwischen den beiden parallelen Kanten
          const off = Math.abs((B.p[0] - A.p[0]) * -A.d[1] + (B.p[1] - A.p[1]) * A.d[0]);
          // an einer Gebäudeecke ausgesparte kleine Fläche (beide Schenkel kurz, z. B. verschattete Dachecke)
          const notch = off < opt.jog * 1.6 && lines[i].L < opt.jog * 1.6 && Math.min(A.L, B.L) < opt.jog * 1.6;
          const eff = notch ? off / 1.6 : off;
          if (eff < minLen) { minLen = eff; pick = i; }
        }
      }
      if (pick < 0) {
        // kleine Ausbuchtung/Einbuchtung (Gaube, Auto, Nische): drei kurze Kanten zwischen zwei gleichgerichteten
        let bump = -1, bestL = Infinity;
        for (let i = 0; i < n && n > 6; i++) {
          const a = lines[(i - 1 + n) % n], b = lines[i], c = lines[(i + 1) % n], A0 = lines[(i - 2 + n) % n], C0 = lines[(i + 2) % n];
          const par = (u, v) => Math.abs(u.d[0] * v.d[1] - u.d[1] * v.d[0]) < 1e-6 && u.d[0] * v.d[0] + u.d[1] * v.d[1] > 0;
          const depth = Math.abs((b.p[0] - A0.p[0]) * -A0.d[1] + (b.p[1] - A0.p[1]) * A0.d[0]);
          const wid = Math.abs((c.p[0] - a.p[0]) * -a.d[1] + (c.p[1] - a.p[1]) * a.d[0]);
          if (depth < opt.jog && wid < opt.jog * 3 && par(A0, C0) && par(A0, b) && a.d[0] * c.d[0] + a.d[1] * c.d[1] < 0) {
            const tot = depth * wid; if (tot < bestL) { bestL = tot; bump = i; }
          }
        }
        if (bump < 0) break;
        const i0 = (bump - 2 + n) % n, i1 = (bump - 1 + n) % n, i3 = (bump + 1) % n, i4 = (bump + 2) % n;
        const A = lines[i0], B = lines[i4], W = A.L + B.L;
        const nl = { p: [(A.p[0] * A.L + B.p[0] * B.L) / W, (A.p[1] * A.L + B.p[1] * B.L) / W], d: A.d, s: A.s, L: W + lines[bump].L };
        const out = [];
        for (let k = 0; k < n; k++) { if ([i1, bump, i3, i4].includes(k)) continue; out.push(k === i0 ? nl : lines[k]); }
        lines = out;
        continue;
      }
      const ia = (pick - 1 + n) % n, ib = (pick + 1) % n, A = lines[ia], B = lines[ib], W = A.L + B.L;
      const nl = { p: [(A.p[0] * A.L + B.p[0] * B.L) / W, (A.p[1] * A.L + B.p[1] * B.L) / W], d: A.d, s: A.s, L: W + lines[pick].L };
      const out = [];
      for (let k = 0; k < n; k++) { if (k === pick || k === ib) continue; out.push(k === ia ? nl : lines[k]); }
      lines = out;
      // benachbarte parallele Kanten zusammenführen
      for (let i = 0; i < lines.length && lines.length > 3; i++) {
        const j = (i + 1) % lines.length, A2 = lines[i], B2 = lines[j];
        if (Math.abs(A2.d[0] * B2.d[1] - A2.d[1] * B2.d[0]) < 1e-6 && A2.d[0] * B2.d[0] + A2.d[1] * B2.d[1] > 0) {
          const W2 = A2.L + B2.L;
          lines[i] = { p: [(A2.p[0] * A2.L + B2.p[0] * B2.L) / W2, (A2.p[1] * A2.L + B2.p[1] * B2.L) / W2], d: A2.d, s: A2.s, L: W2 };
          lines.splice(j, 1); i--;
        }
      }
    }
  }

  // Kanten an parallele Bestandswände in der Nähe anlegen (gleiche Flucht), Winkel bleiben erhalten
  const snapR0 = Math.max(0.35, 16 / scale);
  for (const ln of lines) {
    const n0 = [-ln.d[1], ln.d[0]];
    const ext = [ln.s.a, ln.s.b].map(q => (q[0] - ln.p[0]) * ln.d[0] + (q[1] - ln.p[1]) * ln.d[1]);
    const e0 = Math.min(...ext), e1 = Math.max(...ext);
    let best = null;
    for (const x of existing) {
      const ux = unit(x);
      if (Math.abs(cross(ln.d, ux)) > 0.02) continue;
      const off = (x.a[0] - ln.p[0]) * n0[0] + (x.a[1] - ln.p[1]) * n0[1];
      if (Math.abs(off) > snapR0) continue;
      const xs = [x.a, x.b].map(q => (q[0] - ln.p[0]) * ln.d[0] + (q[1] - ln.p[1]) * ln.d[1]);
      const gap = Math.max(Math.min(...xs) - e1, e0 - Math.max(...xs), 0);
      if (gap > 3) continue;
      if (best == null || Math.abs(off) < Math.abs(best)) best = off;
    }
    if (best != null) { ln.p = [ln.p[0] + n0[0] * best, ln.p[1] + n0[1] * best]; ln.locked = true; }
  }

  // Eckpunkte
  const verts = [];
  const n = lines.length;
  if (!closed) verts.push(projLine(lines[0].s.a, lines[0].p, lines[0].d));
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const A = lines[i], B = lines[(i + 1) % n];
    verts.push(intersect(A.p, A.d, B.p, B.d) || [(A.s.b[0] + B.s.a[0]) / 2, (A.s.b[1] + B.s.a[1]) / 2]);
  }
  if (!closed) verts.push(projLine(lines[n - 1].s.b, lines[n - 1].p, lines[n - 1].d));

  // Rasterfang + Fang an bestehende Wände
  const snapR = Math.max(0.35, 16 / scale);
  const ends = existing.flatMap(w => [w.a, w.b]);
  const snapped = verts.map((v, vi) => {
    // offene Strich-Enden werden später entlang der eigenen Richtung an Wände angeschlossen
    if (!closed && (vi === 0 || vi === verts.length - 1) && !opt.snapEnds) return [snapG(v[0]), snapG(v[1])];
    let best = null, bd = closed ? 0.2 : snapR;
    for (const e of ends) { const d = dist(v, e); if (d < bd) { bd = d; best = e; } }
    if (best) return best.slice();
    for (const w of existing) {
      const pr = segProj(v, w.a, w.b);
      if (pr.d < snapR * 0.8 && pr.t > 0.02 && pr.t < 0.98) {
        const inf = wallInfo(w);
        if (Math.abs(inf.u[0]) < 1e-6) return [w.a[0], snapG(pr.pt[1])];
        if (Math.abs(inf.u[1]) < 1e-6) return [snapG(pr.pt[0]), w.a[1]];
        return pr.pt;
      }
    }
    return [snapG(v[0]), snapG(v[1])];
  });

  const out = [];
  const loop = closed ? [...snapped, snapped[0]] : snapped;
  for (let i = 1; i < loop.length; i++) {
    const a = loop[i - 1].map(f3), b = loop[i].map(f3);
    if (dist(a, b) >= 0.2) out.push({ id: uid(), a, b });
  }
  return out;
}

function convertSketch() {
  const fl = F();
  if (!fl.sketch.length) return toast('Keine Skizze vorhanden – zuerst mit „Skizze“ zeichnen');
  commit(() => {
    const f = F();
    for (const s of f.sketch) addStrokeToFloor(f, s.pts);
    f.sketch = [];
  });
  toast('Skizze in Grundriss umgewandelt');
  if (tool === 'sketch') setTool('hand');
}

// Einen gezeichneten Strich als Wände in ein Geschoss übernehmen
export function addStrokeToFloor(fl, pts, scale = V.s) {
  const walls = integrate(fl.walls, strokeToWalls(pts, fl.walls, scale), scale);
  fl.walls.push(...walls);
  cleanupWalls(fl);
  return walls.length;
}

const unit = w => { const L = dist(w.a, w.b) || 1e-9; return [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L]; };
const cross = (u, v) => u[0] * v[1] - u[1] * v[0];
// Schnitt Gerade (p + s*u) mit Strecke a-b: liefert s oder null
function raySeg(p, u, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]], den = cross(u, d);
  if (Math.abs(den) < 1e-9) return null;
  const w = [a[0] - p[0], a[1] - p[1]];
  const s = cross(w, d) / den, t = cross(w, u) / den;
  return t >= -0.03 && t <= 1.03 ? s : null;
}

// Neue Wände mit dem Bestand verbinden: Enden verlängern/kürzen, Überlappungen entfernen
function integrate(existing, walls, scale) {
  const R = Math.max(0.9, 30 / scale);
  // 1) freie Enden entlang der eigenen Richtung bis zur nächsten Wand führen
  const shared = p => walls.filter(w => dist(w.a, p) < 1e-6 || dist(w.b, p) < 1e-6).length > 1;
  for (const w of walls) {
    for (const k of ['a', 'b']) {
      const e = w[k];
      if (shared(e)) continue;
      const other = k === 'a' ? w.b : w.a, u = k === 'a' ? unit({ a: w.b, b: w.a }) : unit(w);
      let best = null;
      for (const x of [...existing, ...walls]) {
        if (x === w) continue;
        if (Math.abs(cross(u, unit(x))) < 0.2) continue;   // nur quer liegende Wände
        const sHit = raySeg(e, u, x.a, x.b);
        if (sHit == null || Math.abs(sHit) > R) continue;
        if (dist(other, [e[0] + u[0] * sHit, e[1] + u[1] * sHit]) < 0.3) continue;
        if (!best || Math.abs(sHit) < Math.abs(best)) best = sHit;
      }
      if (best != null) w[k] = [f3(e[0] + u[0] * best), f3(e[1] + u[1] * best)];
    }
  }
  // 2) Stücke, die auf vorhandenen Wänden liegen, weglassen
  const out = [];
  for (const w of walls) {
    const u = unit(w), L = dist(w.a, w.b);
    let parts = [[0, L]];
    for (const x of existing) {
      if (Math.abs(cross(u, unit(x))) > 0.03) continue;
      if (segDist(x.a, w.a, w.b) > 0.2 && segDist(x.b, w.a, w.b) > 0.2 && segDist(w.a, x.a, x.b) > 0.2) continue;
      const off = Math.abs(cross([x.a[0] - w.a[0], x.a[1] - w.a[1]], u));
      if (off > 0.15) continue;
      const t1 = (x.a[0] - w.a[0]) * u[0] + (x.a[1] - w.a[1]) * u[1], t2 = (x.b[0] - w.a[0]) * u[0] + (x.b[1] - w.a[1]) * u[1];
      const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
      parts = parts.flatMap(([p0, p1]) => (hi <= p0 || lo >= p1 ? [[p0, p1]] : [[p0, lo], [hi, p1]].filter(([q0, q1]) => q1 - q0 > 0.25)));
    }
    for (const [p0, p1] of parts) {
      const a = p0 < 0.01 ? w.a : [f3(w.a[0] + u[0] * p0), f3(w.a[1] + u[1] * p0)];
      const b = p1 > L - 0.01 ? w.b : [f3(w.a[0] + u[0] * p1), f3(w.a[1] + u[1] * p1)];
      out.push({ id: parts.length === 1 ? w.id : uid(), a, b });
    }
  }
  return out;
}

// doppelte/entartete Wände entfernen
export function cleanupWalls(fl) {
  // überstehende Enden (bis 0,5 m über eine Einmündung/Ecke hinaus) abschneiden
  for (const w of fl.walls) {
    for (const k of ['a', 'b']) {
      const e = w[k];
      if (fl.walls.some(x => x !== w && segDist(e, x.a, x.b) < 0.03)) continue;
      const u = k === 'a' ? unit(w) : unit({ a: w.b, b: w.a });   // vom Ende nach innen
      let best = null;
      for (const x of fl.walls) {
        if (x === w || Math.abs(cross(u, unit(x))) < 0.2) continue;
        const sHit = raySeg(e, u, x.a, x.b);
        if (sHit != null && sHit > 0.01 && sHit < 0.5 && (best == null || sHit < best)) best = sHit;
      }
      if (best != null && dist(w.a, w.b) - best > 0.3) {
        w[k] = [f3(e[0] + u[0] * best), f3(e[1] + u[1] * best)];
        if (k === 'a') for (const o of fl.openings) if (o.wall === w.id) o.pos = Math.max(o.w / 2, o.pos - best);
      }
    }
  }
  const seen = new Set();
  fl.walls = fl.walls.filter(w => {
    if (dist(w.a, w.b) < 0.1) return false;
    const k = [w.a.join(','), w.b.join(',')].sort().join('|');
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
  const ids = new Set(fl.walls.map(w => w.id));
  fl.openings = fl.openings.filter(o => ids.has(o.wall));
}

// ---------------------------------------------------------------- Umriss aus Karte
export function outlineTarget() { return S.e.floors.find(f => f.name === 'EG') || F(); }
export function importOutline(walls, replace, north = null) {
  const fl = outlineTarget();
  floorId = fl.id;
  commit(e => {
    if (north != null && (replace || e.north == null)) e.north = Math.round(north);
    if (replace) { fl.walls = []; fl.openings = []; }
    fl.walls.push(...walls); cleanupWalls(fl);
  });
}

// ---------------------------------------------------------------- Bearbeiten
function editHit(hit) {
  const fl = F();
  if (hit.type === 'wall') {
    const wall = fl.walls.find(w => w.id === hit.id); if (!wall) return;
    const L = wallInfo(wall).L;
    const body = `<form class="form"><label>Länge (m)<input class="input" name="len" type="number" step="0.05" min="0.2" value="${L.toFixed(2)}"></label>
      <label class="check"><input type="checkbox" name="scaleAll"> Ganzen Grundriss maßstäblich anpassen <small>(z. B. nach Übernahme aus dem Luftbild)</small></label>
      <div class="hint">Ohne Haken wird nur diese Wand vom Startpunkt aus verlängert/verkürzt.</div></form>`;
    return sheet({
      title: 'Wand', body, buttons: [
        { label: 'Löschen', cls: 'danger', onClick: () => commit(() => { const f = F(); f.walls = f.walls.filter(w => w.id !== hit.id); f.openings = f.openings.filter(o => o.wall !== hit.id); }) },
        { label: 'Tür einfügen', onClick: () => addOpening(at(wall, wallInfo(wall), L / 2), 'door') },
        { label: 'Fertig', cls: 'primary', onClick: api => {
          const nl = parseFloat(api.body.querySelector('[name=len]').value.replace(',', '.'));
          if (!(nl > 0.1) || Math.abs(nl - L) < 0.005) return;
          if (api.body.querySelector('[name=scaleAll]').checked) {
            const k = nl / L;
            return commit(() => {
              const f = F(), sc = p => [f3(p[0] * k), f3(p[1] * k)];
              f.walls.forEach(x => { x.a = sc(x.a); x.b = sc(x.b); });
              f.openings.forEach(o => { o.pos = f3(o.pos * k); });
              f.items.forEach(i => { i.x = f3(i.x * k); i.y = f3(i.y * k); });
              f.sketch.forEach(sk => { sk.pts = sk.pts.map(sc); });
            });
          }
          commit(() => {
            const f = F(), w = f.walls.find(x => x.id === hit.id), inf = wallInfo(w);
            const old = w.b.slice(), nb = [f3(w.a[0] + inf.u[0] * nl), f3(w.a[1] + inf.u[1] * nl)];
            for (const x of f.walls) for (const k of ['a', 'b']) if (dist(x[k], old) < 1e-6) x[k] = nb.slice();
          });
        } },
      ],
    });
  }
  if (hit.type === 'opening') {
    const o = fl.openings.find(x => x.id === hit.id); if (!o) return;
    const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
    body.innerHTML = `<label>Art<div class="seg-row">${Object.entries(OPEN_NAME).map(([k, n]) => `<label class="seg-btn ${k === o.type ? 'on' : ''}"><input type="radio" name="type" value="${k}" ${k === o.type ? 'checked' : ''}>${n}</label>`).join('')}</div></label>
      <label>Breite (m)<input class="input" type="number" name="w" step="0.05" min="0.4" value="${o.w}"></label>
      <div class="row"><button type="button" class="btn" data-act="flip">↔ Anschlag wechseln</button><button type="button" class="btn" data-act="side">↕ Aufschlagrichtung</button></div>`;
    wireRadios(body);
    const st = { flip: o.flip, side: o.side };
    body.addEventListener('click', e => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'flip') st.flip = !st.flip;
      if (a === 'side') st.side = -(st.side || 1);
      if (a) commit(() => { const x = F().openings.find(y => y.id === o.id); x.flip = st.flip; x.side = st.side; });
    });
    return sheet({
      title: OPEN_NAME[o.type], body, buttons: [
        { label: 'Löschen', cls: 'danger', onClick: () => commit(() => { const f = F(); f.openings = f.openings.filter(x => x.id !== o.id); }) },
        { label: 'Fertig', cls: 'primary', onClick: () => {
          const f = new FormData(body);
          commit(() => {
            const x = F().openings.find(y => y.id === o.id); if (!x) return;
            const wall = F().walls.find(w => w.id === x.wall), L = wallInfo(wall).L;
            x.type = f.get('type'); x.w = clamp(parseFloat(String(f.get('w')).replace(',', '.')) || x.w, 0.3, L);
            x.pos = clamp(x.pos, x.w / 2, L - x.w / 2);
          });
        } },
      ],
    });
  }
  if (hit.type === 'item') {
    const it = fl.items.find(i => i.id === hit.id); if (!it) return;
    if (it.type === 'room') return roomDlg(it);
    const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
    if (it.type === 'text') body.innerHTML = `<label>Text<input class="input" name="text" value="${esc(it.text)}"></label>
      <label>Schriftgröße<div class="seg-row">${[[0.3, 'Klein'], [0.45, 'Mittel'], [0.7, 'Groß']].map(([v, n]) => `<label class="seg-btn ${v === it.size ? 'on' : ''}"><input type="radio" name="size" value="${v}" ${v === it.size ? 'checked' : ''}>${n}</label>`).join('')}</div></label>`;
    if (it.type === 'symbol') body.innerHTML = `<div class="edit-head">${symbolSVG(it.sym, { text: it.text })}<b>${esc(symbolById(it.sym).name)}</b></div>
      ${symbolById(it.sym).editableText ? `<label>Text im Zeichen<input class="input" name="stext" value="${esc(it.text || '')}"></label>` : ''}
      <label>Beschriftung<input class="input" name="label" value="${esc(it.label || '')}"></label>
      <label>Größe<div class="seg-row">${[[0.8, 'Klein'], [1.2, 'Mittel'], [1.8, 'Groß']].map(([v, n]) => `<label class="seg-btn ${v === it.size ? 'on' : ''}"><input type="radio" name="size" value="${v}" ${v === it.size ? 'checked' : ''}>${n}</label>`).join('')}</div></label>`;
    if (it.type === 'stairs') body.innerHTML = `<label>Breite (m)<input class="input" type="number" step="0.1" name="w" value="${it.w}"></label>
      <label>Länge (m)<input class="input" type="number" step="0.1" name="l" value="${it.l}"></label>
      <button type="button" class="btn" data-act="rot">⟳ Um 90° drehen</button>`;
    wireRadios(body);
    body.querySelector('[data-act=rot]')?.addEventListener('click', () => commit(() => { const x = F().items.find(y => y.id === it.id); x.rot = ((x.rot || 0) + 90) % 360; }));
    return sheet({
      title: it.type === 'text' ? 'Text' : it.type === 'stairs' ? 'Treppe' : 'Zeichen', body, buttons: [
        { label: 'Löschen', cls: 'danger', onClick: () => commit(() => { const f = F(); f.items = f.items.filter(x => x.id !== it.id); }) },
        { label: 'Fertig', cls: 'primary', onClick: () => {
          const f = new FormData(body);
          commit(() => {
            const x = F().items.find(y => y.id === it.id); if (!x) return;
            if (f.has('text')) x.text = f.get('text').trim() || x.text;
            if (f.has('stext')) x.text = f.get('stext').trim();
            if (f.has('label')) x.label = f.get('label').trim();
            if (f.get('size')) x.size = +f.get('size');
            if (f.has('w')) x.w = clamp(+String(f.get('w')).replace(',', '.') || x.w, 0.5, 10);
            if (f.has('l')) x.l = clamp(+String(f.get('l')).replace(',', '.') || x.l, 0.5, 20);
          });
        } },
      ],
    });
  }
}

// ---------------------------------------------------------------- Geschosse
function suggestName(name, dir) {
  const n = String(name).trim().toUpperCase();
  const og = n.match(/^(\d+)\.?\s*OG$/), ug = n.match(/^(\d+)\.?\s*UG$/);
  if (dir > 0) {
    if (n === 'KG' || n === 'UG' || n === '1. UG') return 'EG';
    if (ug) return +ug[1] > 1 ? `${+ug[1] - 1}. UG` : 'EG';
    if (n === 'EG') return '1. OG';
    if (og) return `${+og[1] + 1}. OG`;
    if (n === 'DG') return 'Dach';
    return name + ' +1';
  }
  if (n === 'EG') return 'KG';
  if (og) return +og[1] > 1 ? `${+og[1] - 1}. OG` : 'EG';
  if (n === 'KG' || n === 'UG') return '2. UG';
  if (ug) return `${+ug[1] + 1}. UG`;
  return name + ' -1';
}

function addFloorDlg() {
  const cur = F();
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  body.innerHTML = `
    <label>Lage<div class="seg-row"><label class="seg-btn on"><input type="radio" name="dir" value="1" checked>Über ${esc(cur.name)}</label><label class="seg-btn"><input type="radio" name="dir" value="-1">Unter ${esc(cur.name)}</label></div></label>
    <label>Name<input class="input" name="name" value="${esc(suggestName(cur.name, 1))}"></label>
    <label>Inhalt<div class="radio-list">
      <label><input type="radio" name="copy" value="outer" checked> Außenwände und Treppen von ${esc(cur.name)} <small>(Standard)</small></label>
      <label><input type="radio" name="copy" value="struct"> Ganzer Grundriss <small>(alle Wände, Türen, Fenster, Treppen)</small></label>
      <label><input type="radio" name="copy" value="all"> Alles übernehmen <small>(inkl. Zeichen und Texte)</small></label>
      <label><input type="radio" name="copy" value="none"> Leeres Geschoss</label>
    </div></label>`;
  wireRadios(body);
  body.addEventListener('change', e => { if (e.target.name === 'dir') body.querySelector('[name=name]').value = suggestName(cur.name, +e.target.value); });
  sheet({
    title: 'Neues Geschoss', body, buttons: [
      { label: 'Abbrechen' },
      { label: 'Anlegen', cls: 'primary', onClick: () => {
        const f = new FormData(body);
        const nf = blankFloor(f.get('name').trim() || 'Geschoss');
        const mode = f.get('copy');
        if (mode !== 'none') {
          const src = JSON.parse(JSON.stringify(cur));
          const idMap = {};
          const outer = mode === 'outer' ? outerWallIds(cur) : null;
          nf.walls = src.walls.filter(w => !outer || outer.has(w.id)).map(w => { const id = uid(); idMap[w.id] = id; return { ...w, id }; });
          nf.openings = mode === 'outer' ? [] : src.openings.filter(o => idMap[o.wall]).map(o => ({ ...o, id: uid(), wall: idMap[o.wall] }));
          nf.items = src.items.filter(i => mode === 'all' || i.type === 'stairs').map(i => ({ ...i, id: uid() }));
        }
        commit(e => {
          const i = e.floors.findIndex(x => x.id === cur.id);
          e.floors.splice(+f.get('dir') > 0 ? i + 1 : i, 0, nf);
        });
        floorId = nf.id; render();
        toast(`${nf.name} angelegt`);
      } },
    ],
  });
}

function floorMenu() {
  const cur = F();
  const i = S.e.floors.indexOf(cur);
  const body = `<div class="list">
    <button class="list-btn" data-act="rename">Umbenennen</button>
    <button class="list-btn" data-act="dup">Duplizieren (darüber)</button>
    <button class="list-btn" data-act="up" ${i === S.e.floors.length - 1 ? 'disabled' : ''}>Nach oben verschieben</button>
    <button class="list-btn" data-act="down" ${i === 0 ? 'disabled' : ''}>Nach unten verschieben</button>
    ${BG(cur) ? '<button class="list-btn" data-act="bg">Feuerwehrplan anpassen…</button>' : ''}
    <button class="list-btn" data-act="clear">Inhalt leeren</button>
    <button class="list-btn danger" data-act="del" ${S.e.floors.length < 2 ? 'disabled' : ''}>Geschoss löschen</button></div>`;
  const sh = sheet({ title: 'Geschoss ' + cur.name, body });
  sh.body.addEventListener('click', async e => {
    const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
    sh.close();
    if (a === 'bg') bgDlg();
    if (a === 'rename') { const n = await promptDlg('Geschoss umbenennen', cur.name); if (n) commit(() => { F().name = n; }); }
    if (a === 'dup') {
      const c = JSON.parse(JSON.stringify(cur)); c.id = uid(); c.name = suggestName(cur.name, 1);
      const idMap = {}; c.walls.forEach(w => { const id = uid(); idMap[w.id] = id; w.id = id; });
      c.openings.forEach(o => { o.id = uid(); o.wall = idMap[o.wall]; }); c.items.forEach(x => { x.id = uid(); }); c.sketch.forEach(x => { x.id = uid(); });
      commit(ev => ev.floors.splice(i + 1, 0, c)); floorId = c.id; render();
    }
    if (a === 'up' || a === 'down') commit(ev => { const j = i + (a === 'up' ? 1 : -1); [ev.floors[i], ev.floors[j]] = [ev.floors[j], ev.floors[i]]; });
    if (a === 'clear' && await confirmDlg(`Inhalt von ${cur.name} wirklich leeren?`, 'Leeren', true)) commit(() => { const f = F(); f.walls = []; f.openings = []; f.items = []; f.sketch = []; });
    if (a === 'del' && await confirmDlg(`Geschoss ${cur.name} löschen?`, 'Löschen', true)) {
      commit(ev => { ev.floors = ev.floors.filter(f => f.id !== cur.id); if (ev.floorBg) delete ev.floorBg[cur.id]; });
      floorId = S.e.floors[Math.max(0, i - 1)].id; render();
    }
  });
}

// ---------------------------------------------------------------- Export
export function exportFloorDlg() {
  const sh = sheet({
    title: 'Grundriss exportieren', body: `<div class="list">
      <button class="list-btn" data-act="cur">Aktuelles Geschoss (${esc(F().name)})</button>
      <button class="list-btn" data-act="all">Alle Geschosse in einem Bild</button></div>`,
  });
  sh.body.addEventListener('click', e => {
    const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
    sh.close(); exportFloors(a === 'all' ? FL().slice().reverse() : [F()]);
  });
}

export function floorsReportBlob() { const fls = S.e.floors.filter(f => contentBounds(f)); return fls.length ? exportFloors(fls.slice().reverse(), true) : null; }
async function exportFloors(floors, asBlob = false) {
  if (!asBlob) toast('Export wird erstellt…');
  const PX = 50, PAD = 1.2, HEAD = 70, GAP = 50, WIDTH_MIN = 700;
  const parts = floors.map(fl => {
    const b = contentBounds(fl) || [0, 0, 10, 8];
    return { fl, b, w: (b[2] - b[0] + PAD * 2) * PX, h: (b[3] - b[1] + PAD * 2) * PX + 40 };
  });
  const W = Math.max(WIDTH_MIN, ...parts.map(p => p.w)), H = HEAD + parts.reduce((s, p) => s + p.h + GAP, 0);
  let y = HEAD;
  let body = '';
  for (const p of parts) {
    const { b, fl } = p;
    const tx = (W - p.w) / 2 + (PAD - b[0]) * PX, ty = y + 40 + (PAD - b[1]) * PX;
    body += `<text x="24" y="${y + 26}" font-size="22" font-weight="700" fill="#c8102e">${esc(fl.name)}</text>
      <g transform="matrix(${PX},0,0,${PX},${tx},${ty})">${floorSVG(fl, { dims: prefs.dims })}</g>`;
    y += p.h + GAP;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">
    <style>.halo{paint-order:stroke;stroke:#fff;stroke-width:0.08px;stroke-linejoin:round}</style>
    <rect width="100%" height="100%" fill="#fff"/>
    <rect width="8" height="${HEAD - 10}" fill="#c8102e"/>
    <text x="22" y="32" font-size="24" font-weight="700">${esc(S.e.title)} – Grundriss</text>
    <text x="22" y="54" font-size="14" fill="#555">${esc([S.e.stichwort, S.e.ort].filter(Boolean).join(' · '))}</text>
    <text x="${W - 18}" y="32" font-size="14" text-anchor="end" fill="#555">Stand ${esc(fmtDateTime(S.view?.t ?? Date.now()))}</text>
    <text x="${W - 18}" y="54" font-size="12" text-anchor="end" fill="#888">Raster 1 m · Skizze, nicht maßstabsgetreu</text>
    ${compassSVG(W - 60, HEAD + 40, 30)}
    ${body}</svg>`;
  const img = await loadImage(svgDataUrl(svg));
  const SC = Math.min(2, 8000 / Math.max(W, H));
  const cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC;
  const ctx = cv.getContext('2d'); ctx.scale(SC, SC); ctx.drawImage(img, 0, 0, W, H);
  const blob = await new Promise(r => cv.toBlob(r, asBlob ? 'image/jpeg' : 'image/png', 0.85));
  if (asBlob) return blob;
  await shareOrDownload(blob, `${safeName(S.e.title)}_Grundriss${floors.length === 1 ? '_' + safeName(floors[0].name) : ''}.png`);
}

// ---------------------------------------------------------------- Nordpfeil
// S.e.north: Richtung Norden im Plan, Grad im Uhrzeigersinn ab „oben“ (aus dem Luftbild übernommen oder von Hand gesetzt)
export function compassSVG(cx, cy, r, deg = NORTH()) {
  return `<g transform="translate(${cx} ${cy}) rotate(${deg})">
    <circle r="${r}" fill="rgba(255,255,255,.92)" stroke="#1b1d21" stroke-width="${r * 0.05}"/>
    <path d="M0 ${-r * 0.82} L${r * 0.26} 0 L${-r * 0.26} 0Z" fill="#c8102e"/>
    <path d="M0 ${r * 0.82} L${r * 0.26} 0 L${-r * 0.26} 0Z" fill="#fff" stroke="#1b1d21" stroke-width="${r * 0.04}"/>
    <text y="${-r * 0.98}" font-size="${r * 0.42}" font-weight="700" text-anchor="middle" dominant-baseline="auto" fill="#1b1d21" class="halo" transform="rotate(${-deg} 0 ${-r * 1.12})">N</text></g>`;
}
function renderCompass() {
  const c = $('#floorCompass'); if (!c) return;
  c.innerHTML = `<svg viewBox="-34 -40 68 74" width="68" height="74">${compassSVG(0, 0, 26)}</svg>`;
  c.title = `Norden: ${NORTH()}°`;
}
function compassDlg() {
  const cur = S.e.north || 0;
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  body.innerHTML = `<div class="compass-prev"><svg viewBox="-40 -46 80 86" width="120" height="129">${compassSVG(0, 0, 30, cur)}</svg></div>
    <label>Richtung Norden: <b data-v>${cur}°</b><input type="range" name="deg" min="0" max="359" step="1" value="${cur}"></label>
    <div class="row"><button type="button" class="btn" data-d="-15">−15°</button><button type="button" class="btn" data-d="-1">−1°</button><button type="button" class="btn" data-d="1">+1°</button><button type="button" class="btn" data-d="15">+15°</button><button type="button" class="btn" data-set="0">Norden oben</button></div>
    <div class="hint">Wird beim Übernehmen eines Gebäudes aus dem Luftbild automatisch gesetzt. Gilt für alle Geschosse.</div>`;
  const inp = body.querySelector('[name=deg]');
  const upd = v => { v = ((Math.round(v) % 360) + 360) % 360; inp.value = v; body.querySelector('[data-v]').textContent = v + '°'; body.querySelector('.compass-prev svg').innerHTML = compassSVG(0, 0, 30, v); };
  inp.addEventListener('input', () => upd(+inp.value));
  body.addEventListener('click', e => { const b = e.target.closest('[data-d],[data-set]'); if (!b) return; upd(b.dataset.set != null ? +b.dataset.set : +inp.value + +b.dataset.d); });
  sheet({ title: 'Nordpfeil', body, buttons: [{ label: 'Abbrechen' }, { label: 'Übernehmen', cls: 'primary', onClick: () => commit(e => { e.north = +inp.value; }) }] });
}

// ---------------------------------------------------------------- Räume
const ROOM_NAMES = ['Flur', 'Treppenraum', 'Wohnen', 'Küche', 'Schlafen', 'Kind', 'Bad', 'WC', 'Abstellraum', 'Büro', 'Keller', 'Heizung', 'Technik', 'Garage', 'Lager'];
// ---------------------------------------------------------------- Feuerwehrplan als Grundriss-Hintergrund
window.addEventListener('lk:floorbg', ev => {
  const d = ev.detail; if (!S.e) return;
  const fls = S.e.floors, guess = d.floorName && fls.find(f => f.name.toUpperCase() === d.floorName.toUpperCase());
  const body = document.createElement('form'); body.className = 'form';
  body.innerHTML = `<label>Geschoss<select class="input" name="fl">${fls.slice().reverse().map(f => `<option value="${f.id}" ${(guess ? guess.id === f.id : f.id === F()?.id) ? 'selected' : ''}>${esc(f.name)}${BG(f) ? ' (hat schon einen Plan)' : ''}</option>`).join('')}<option value="new">Neues Geschoss…</option></select></label>
    <label class="newfl" hidden>Name des neuen Geschosses<input class="input" name="nn" value="${esc(d.floorName || suggestName(F()?.name || 'EG', 1))}"></label>
    <label>Maßstab des Plans<div class="row"><span style="align-self:center;font-weight:700">1 :</span><input class="input" name="sc" type="number" min="10" max="5000" step="1" value="${d.scale || 200}"></div></label>
    <div class="hint">${d.scale ? 'Maßstab aus dem Plan gelesen.' : 'Kein Maßstab im Plan gefunden – Übersichtspläne meist 1:200 bis 1:500.'} Später genau einmessen: Geschoss antippen › „Feuerwehrplan anpassen“ › „Mit bekannter Strecke einmessen“.</div>`;
  body.addEventListener('change', e => { if (e.target.name === 'fl') body.querySelector('.newfl').hidden = e.target.value !== 'new'; });
  sheet({ title: 'Auf Grundriss legen', body, buttons: [{ label: 'Abbrechen' }, { label: 'Übernehmen', cls: 'primary', onClick: () => {
    const f = new FormData(body), sc = Math.max(10, +f.get('sc') || 200);
    let fid = f.get('fl'), nf = null;
    if (fid === 'new') { nf = blankFloor(String(f.get('nn')).trim() || 'Geschoss'); fid = nf.id; }
    const tgt = nf || fls.find(x => x.id === fid), cb = contentBounds(tgt);
    const w = d.wPt * PT_M * sc, h = d.hPt * PT_M * sc;
    const x = cb ? (cb[0] + cb[2]) / 2 - w / 2 : 0, y = cb ? (cb[1] + cb[3]) / 2 - h / 2 : 0;
    commit(e => {
      if (nf) e.floors.splice(e.floors.indexOf(e.floors.find(z => z.id === F()?.id)) + 1, 0, nf);
      e.floorBg ||= {}; e.floorBg[fid] = { src: d.src, wPt: d.wPt, hPt: d.hPt, scale: sc, x: f3(x), y: f3(y), w: f3(w), h: f3(h), op: 0.7, name: d.name, plan: d.plan, page: d.page };
      e.objPlan = d.plan;
    });
    floorId = fid;
    window.dispatchEvent(new CustomEvent('lk:mode', { detail: 'floor' }));
    setTimeout(() => { fit(); render(); }, 80);
    toast('Plan liegt im Grundriss. Räume: Werkzeug „Raum“, Rechteck über den Raum ziehen – dann „Durchsucht“ antippen.', 6000);
  } }] });
});

function bgDlg() {
  const fl = F(), bg = BG(fl); if (!bg) return;
  const body = document.createElement('form'); body.className = 'form';
  body.innerHTML = `<div class="hint">${esc(bg.name || 'Feuerwehrplan')}</div>
    <label>Deckkraft<input type="range" name="op" min="0.15" max="1" step="0.05" value="${bg.op ?? 0.7}"></label>
    <label>Maßstab<div class="row"><span style="align-self:center;font-weight:700">1 :</span><input class="input" name="sc" type="number" min="10" max="5000" step="1" value="${Math.round(bg.scale)}"></div></label>
    <div class="list">
      <button type="button" class="list-btn" data-act="calib">Mit bekannter Strecke einmessen</button>
      <button type="button" class="list-btn" data-act="move">Plan verschieben</button>
      <button type="button" class="list-btn danger" data-act="del">Plan aus dem Grundriss entfernen</button></div>`;
  let snap = false;
  body.addEventListener('input', e => {
    if (e.target.name !== 'op') return;
    if (!snap) { snapshot(); snap = true; }
    BG(F()).op = +e.target.value; render();
  });
  const sh = sheet({ title: 'Feuerwehrplan anpassen', body, buttons: [{ label: 'Fertig', cls: 'primary', onClick: () => {
    const sc = +new FormData(body).get('sc');
    if (sc && Math.abs(sc - bg.scale) > 0.5) commit(e => { const b = e.floorBg[fl.id], k = sc / b.scale; Object.assign(b, { scale: sc, w: f3(b.w * k), h: f3(b.h * k) }); });
    else if (snap) { persist(); emit(); }
  } }] });
  body.addEventListener('click', async e => {
    const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
    if (snap) { persist(); emit(); snap = false; }
    sh.close();
    if (a === 'calib') setTool('calib');
    if (a === 'move') setTool('bgmove');
    if (a === 'del' && await confirmDlg('Plan aus diesem Geschoss entfernen? Räume und Zeichnungen bleiben.', 'Entfernen', true)) commit(ev => { delete ev.floorBg[fl.id]; });
  });
}

async function calibrate(a, b) {
  const L = dist(a, b);
  const v = await promptDlg(`Gezogene Strecke: ${L.toFixed(2).replace('.', ',')} m im aktuellen Maßstab. Wie lang ist sie wirklich (m)?`, '', 'z. B. 42,5');
  const real = parseFloat(String(v || '').replace(',', '.'));
  setTool('hand');
  if (!(real > 0)) return;
  const k = real / L;
  commit(e => { const bg = e.floorBg[F().id]; Object.assign(bg, { x: f3(a[0] + (bg.x - a[0]) * k), y: f3(a[1] + (bg.y - a[1]) * k), w: f3(bg.w * k), h: f3(bg.h * k), scale: +(bg.scale * k).toFixed(1) }); });
  toast(`Plan eingemessen (Maßstab ca. 1:${Math.round(BG(F()).scale)})`);
}

const roomSize = poly => { const xs = poly.map(q => q[0]), ys = poly.map(q => q[1]); return f3(clamp(Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 7, 0.45, 4)); };
// Raum auf dem Plan-Hintergrund erkennen (nur wenn dort kein Raum aus Wänden entsteht)
async function planRoomAt(w, loud = false) {
  const fl = F(), bg = BG(fl); if (!bg) return null;
  if (fl.walls.length && roomArea(fl, { x: w[0], y: w[1] })) return null;
  const r = await detectRoom(bg, w[0], w[1]).catch(err => ({ error: err.message }));
  if (r.error) { toast(r.error, 4500); return null; }
  return r.poly;
}

function roomDlg(it, w, poly) {
  const fl = F();
  const nr = it ? it.nr : nextRoomNr(S.e, fl);
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  const a = it ? roomArea(fl, it) : (w ? roomArea(fl, { x: w[0], y: w[1], poly }) : null);
  body.innerHTML = `<div class="row"><label style="flex:0 0 120px">Nummer<input class="input" name="nr" value="${esc(nr)}" autocomplete="off"></label>
      <label style="flex:1">Name<input class="input" name="name" value="${esc(it?.name || '')}" placeholder="optional, z. B. Küche" autocomplete="off"></label></div>
    ${it ? `<label>Durchsuchung<div class="seg-row">${SEARCH.map(x => `<label class="seg-btn ${x.n === (it.search?.n || 0) ? 'on' : ''}"><input type="radio" name="search" value="${x.n}" ${x.n === (it.search?.n || 0) ? 'checked' : ''}>${x.name}</label>`).join('')}</div></label>` : ''}
    <div class="chips">${ROOM_NAMES.map(n => `<button type="button" class="name-chip" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</div>
    <div class="hint">${a ? `Fläche ca. ${a.toFixed(1).replace('.', ',')} m² · ` : ''}Geschoss ${esc(fl.name)} · Nummer und Name stehen später als Variable zur Verfügung, z. B. <code>{raum:${esc(nr)}}</code>.</div>`;
  body.addEventListener('click', e => { const c = e.target.closest('[data-n]'); if (c) body.querySelector('[name=name]').value = c.dataset.n; });
  wireRadios(body);
  const save = () => {
    const f = new FormData(body), n = String(f.get('nr')).trim() || nr, name = String(f.get('name')).trim();
    if (it && f.has('search') && +f.get('search') !== (it.search?.n || 0)) { commit(() => { const x = F().items.find(y => y.id === it.id); if (x) { x.nr = n; x.name = name; } }); setSearch(F().items.find(y => y.id === it.id), +f.get('search')); return; }
    if (fl.items.some(x => x.type === 'room' && x.nr === n && x.id !== it?.id)) { toast(`Nummer ${n} gibt es in ${fl.name} schon`); return false; }
    commit(() => {
      if (it) { const x = F().items.find(y => y.id === it.id); if (x) { x.nr = n; x.name = name; } }
      else F().items.push({ id: uid(), type: 'room', x: f3(w[0]), y: f3(w[1]), nr: n, name, size: poly ? roomSize(poly) : 0.45, ...(poly ? { poly } : {}) });
    });
  };
  sheet({ title: it ? `Raum ${it.nr}` : 'Neuer Raum', body, onOpen: api => setTimeout(() => api.body.querySelector('[name=name]').focus(), 60), buttons: [
    ...(it ? [{ label: 'Löschen', cls: 'danger', onClick: () => commit(() => { const f = F(); f.items = f.items.filter(x => x.id !== it.id); }) }] : [{ label: 'Abbrechen' }]),
    { label: it ? 'Fertig' : 'Anlegen', cls: 'primary', onClick: save },
  ] });
}
function roomListDlg() {
  const rooms = listRooms(S.e, roomArea);
  const hm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const rows = rooms.map(r => `<tr data-id="${r.id}" data-floor="${r.floorId}"><td>${esc(r.floor)}</td><td><b>${esc(r.nr)}</b></td><td>${esc(r.name)}</td><td class="num">${r.area ? r.area.toFixed(1).replace('.', ',') + ' m²' : '–'}</td>
    <td><span class="srch s${r.search}">${SEARCH[r.search].short}</span>${r.searchTimes.length ? ` <small>${r.searchTimes.map(hm).join(' / ')}</small>` : ''}</td></tr>`).join('');
  const cnt = [0, 1, 2].map(n => rooms.filter(r => r.search === n).length);
  const body = `${rooms.length ? `<div class="srch-sum"><span class="srch s0">${cnt[0]} offen</span><span class="srch s1">${cnt[1]} einmal</span><span class="srch s2">${cnt[2]} zweimal</span></div>
    <table class="room-table"><thead><tr><th>Geschoss</th><th>Nr.</th><th>Name</th><th class="num">Fläche</th><th>Durchsucht</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<div class="hint">Noch keine Räume. Mit dem Werkzeug <b>Raum</b> in einen Raum tippen.</div>'}
    <div class="hint">Die Raumliste ist Teil des Einsatzes (auch per Sync auf allen Tablets) und kann von späteren Funktionen wie Atemschutzüberwachung oder Messprotokoll genutzt werden.</div>
    <div class="row"><button class="btn" data-a="csv" ${rooms.length ? '' : 'disabled'}>Als Tabelle (CSV) teilen</button><button class="btn" data-a="json" ${rooms.length ? '' : 'disabled'}>Als Daten (JSON) teilen</button></div>`;
  const sh = sheet({ title: `Räume (${rooms.length})`, body, wide: true });
  sh.body.addEventListener('click', async e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) { sh.close(); floorId = tr.dataset.floor; fit(); render(); const it = F().items.find(x => x.id === tr.dataset.id); if (it) roomDlg(it); return; }
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    const name = `${safeName(S.e.title)}_Raeume`;
    if (a === 'csv') {
      const esc2 = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = '\ufeff' + ['Geschoss;Nr;Name;Fläche m²;Durchsucht;Zeiten;ID', ...rooms.map(r => [r.floor, r.nr, r.name, r.area ? r.area.toFixed(1).replace('.', ',') : '', SEARCH[r.search].name, r.searchTimes.map(hm).join(' / '), r.id].map(esc2).join(';'))].join('\r\n');
      await shareOrDownload(new Blob([csv], { type: 'text/csv' }), name + '.csv');
    }
    if (a === 'json') {
      const data = { einsatz: S.e.title, stand: new Date().toISOString(), raeume: rooms.map(({ x, y, ...r }) => ({ ...r, area: r.area ? +r.area.toFixed(1) : null })) };
      await shareOrDownload(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), name + '.json');
    }
  });
}

function setSearch(rm, n) {
  const fl = F(), label = roomLabel(rm) || 'Raum';
  commit(e => {
    const x = F().items.find(y => y.id === rm.id); if (!x) return;
    const t = (x.search?.t || []).slice(0, n);
    while (t.length < n) t.push(Date.now());
    x.search = n ? { n, t } : undefined;
    if (!n) delete x.search;
    e.log.push({ id: uid(), t: Date.now(), text: `${fl.name} ${label}: ${n ? SEARCH[n].name : 'Durchsuchung zurückgesetzt'}` });
  });
  toast(`${label}: ${SEARCH[n].name}`);
}
