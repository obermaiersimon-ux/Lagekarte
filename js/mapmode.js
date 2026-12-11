/* global L */
import { drawAfs } from './afs.js';
import { S, commit, snapshot, persist, emit, prefs, savePrefs } from './state.js';
import { SYMBOLS, CATEGORIES, symbolSVG, symbolById } from './symbols.js';
import { recordDlg } from './record.js';
import { sectionsOf, editSection, unplacedForces, linkForce, forceSym, forceLabel } from './kraefte.js';
import { windBadge } from './wetter.js';
import { plans, objCardHTML, bindObjCard, openViewer } from './plaene.js';
import { ICON } from './icons.js';
import { attachGestures } from './gestures.js';
import * as HYD from './hydranten.js';
import { detectRoof } from './detect.js';
import { strokeToWalls, importOutline, outlineTarget } from './floormode.js';
import {
  $, $$, uid, esc, fmtTime, fmtDateTime, toLocalInput, rdp, sheet, promptDlg, confirmDlg, toast,
  shareOrDownload, loadImage, svgDataUrl, safeName, clamp,
} from './util.js';

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
export const BASES = {
  hybrid: {
    name: 'Satellit + Straßen', layers: [
      { url: ESRI + '/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 19, cors: true, attr: 'Luftbild © Esri, Maxar, Earthstar Geographics' },
      { url: ESRI + '/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 18, cors: true, attr: '' },
      { url: ESRI + '/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 18, cors: true, attr: '' },
    ],
  },
  sat: { name: 'Satellit', layers: [{ url: ESRI + '/World_Imagery/MapServer/tile/{z}/{y}/{x}', maxNativeZoom: 19, cors: true, attr: 'Luftbild © Esri, Maxar, Earthstar Geographics' }] },
  osm: { name: 'Straßenkarte (OSM)', layers: [{ url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxNativeZoom: 19, cors: true, attr: '© OpenStreetMap-Mitwirkende' }] },
  none: { name: 'Ohne Kartenhintergrund', layers: [] },
  basemap: { name: 'basemap.de (amtlich)', layers: [{ url: 'https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_farbe/default/GLOBAL_WEBMERCATOR/{z}/{y}/{x}.png', maxNativeZoom: 18, cors: false, attr: '© basemap.de / BKG' }] },
};

export const COLORS = [
  ['#c8102e', 'Rot'], ['#0057b8', 'Blau'], ['#ffd500', 'Gelb'], ['#009640', 'Grün'],
  ['#ff7f00', 'Orange'], ['#7a1fa2', 'Violett'], ['#111111', 'Schwarz'], ['#ffffff', 'Weiß'],
];
const TOOLS = [
  { id: 'select', icon: 'hand', label: 'Bewegen' },
  { id: 'symbol', icon: 'symbol', label: 'Zeichen' },
  { id: 'arrow', icon: 'arrow', label: 'Pfeil' },
  { id: 'line', icon: 'line', label: 'Linie' },
  { id: 'barrier', icon: 'barrier', label: 'Absperrung' },
  { id: 'area', icon: 'area', label: 'Bereich' },
  { id: 'free', icon: 'free', label: 'Freihand' },
  { id: 'building', icon: 'wall', label: 'Gebäude' },
  { id: 'text', icon: 'text', label: 'Text' },
];
const KIND_NAME = { arrow: 'Pfeil', line: 'Linie', barrier: 'Absperrung', area: 'Bereich', free: 'Skizze', text: 'Text' };
const WEIGHT = { arrow: 6, line: 5, barrier: 7, free: 4, area: 3 };
const SYM_PX = { s: 34, m: 46, l: 64 };

let map, objLayer, baseLayers = [], locLayer, planLayer, hydLayer, afsLayer, imgLayer = null;
let inited = false, tool = 'select', placingSym = null, placingForce = null;
let stroke = null;

const find = id => S.e.map.objects.find(o => o.id === id);
// Bei angezeigter Aufzeichnung (S.view) deren Stand, sonst die aktuelle Lage
const OBJ = () => S.view?.objects || S.e.map.objects;
// Bereich, der einem Einsatzabschnitt zugeordnet ist: Farbe und Name des Abschnitts
function eff(o) {
  if (o.kind !== 'area' || !o.sec) return o;
  const s = sectionsOf(S.e).find(x => x.id === o.sec);
  return s ? { ...o, color: s.color, label: s.name + (o.label ? ' – ' + o.label : '') } : o;
}

// ---------------------------------------------------------------- Init
export function openMap() {
  if (!inited) init();
  const m = S.e.map;
  // Gespeicherten Ausschnitt VOR invalidateSize merken: das löst bei geänderter Fenstergröße ein moveend aus,
  // das sonst den Ausschnitt des vorigen Einsatzes in den neuen speichern würde
  const c0 = m.center ? [...m.center] : null, z0 = m.zoom;
  skipSave = true;
  map.invalidateSize();   // Karte war evtl. ausgeblendet – sonst landet der Mittelpunkt versetzt
  m.center = c0; m.zoom = z0;
  skipSave = !c0 && !m.image && !m.objects.length;
  if (c0) { const c = c0, z = z0 ?? 17; map.setView(c, z, { animate: false }); setTimeout(() => { map.invalidateSize(); if (S.e?.map === m) map.setView(c, z, { animate: false }); }, 60); }
  else if (m.image) { map.invalidateSize(); map.fitBounds(m.image.bounds, { animate: false, padding: [10, 10] }); }
  else if (m.objects.length) {
    const b = L.latLngBounds(m.objects.flatMap(o => (o.ll ? [o.ll] : o.pts)));
    map.invalidateSize(); map.fitBounds(b, { animate: false, padding: [60, 60], maxZoom: 18 });
  }
  else map.setView([51.16, 10.45], 6, { animate: false });
  setBase(m.base || 'hybrid');
  if (imgLayer) { map.removeLayer(imgLayer); imgLayer = null; }
  setTool('select');
  setTimeout(() => map.invalidateSize(), 50);
  render();
  preloadHyd(S.e.ziel || (S.e.map.center && (S.e.map.zoom ?? 0) >= 15 ? S.e.map.center : null));
  hydSoon();
}
export function resizeMap() { if (inited) map.invalidateSize(); }

function init() {
  inited = true;
  map = L.map('map', {
    zoomControl: false, zoomSnap: 0, zoomDelta: 0.5, wheelPxPerZoomLevel: 90,
    maxZoom: 21, minZoom: 3, tap: false, boxZoom: false,
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  L.control.scale({ imperial: false, position: 'bottomright', maxWidth: 160 }).addTo(map);
  map.createPane('bgimg').style.zIndex = 250;
  objLayer = L.layerGroup().addTo(map);
  locLayer = L.layerGroup().addTo(map);
  planLayer = L.layerGroup().addTo(map);
  map.createPane('hyd').style.zIndex = 380;   // unter den eigenen Zeichen (markerPane 600)
  hydLayer = L.layerGroup().addTo(map);
  afsLayer = L.layerGroup().addTo(map);
  window.addEventListener('lk:afs', () => { if (inited) drawAfs(L, afsLayer); });
  map.on('moveend', hydSoon);
  window.addEventListener('lk:plans', () => { if (S.e) render(); });
  bindObjCard($('#planHint'));
  $('#placeBox').addEventListener('click', () => {
    const up = unplacedForces(); if (!up.length) return;
    const sh = sheet({ title: 'Einheit auf der Karte platzieren', body: `<div class="list">${up.map(f => `<button class="list-btn" data-f="${f.id}"><span class="chip-sym">${symbolSVG(forceSym(f), { text: f.typ })}</span> ${esc(forceLabel(f))}</button>`).join('')}</div><p class="hint">Auswählen, dann auf die Karte tippen. Name und Typ bleiben mit Kräfteübersicht und Funkskizze verknüpft.</p>` });
    sh.body.addEventListener('click', ev => { const id = ev.target.closest('[data-f]')?.dataset.f; if (!id) return; sh.close(); const f = up.find(x => x.id === id); placingSym = forceSym(f); placingForce = id; setTool('symbol'); });
  });
  map.on('moveend', () => {
    if (!S.e || skipSave) return;
    // nur speichern, solange die Karte sichtbar ist (sonst könnte der Ausschnitt eines anderen Einsatzes hineinrutschen)
    if (!['map', 'present'].includes(document.body.dataset.mode) || document.body.dataset.screen !== 'editor') return;   // Übersicht Deutschland nicht als Einsatzort speichern
    const c = map.getCenter();
    S.e.map.center = [c.lat, c.lng]; S.e.map.zoom = map.getZoom();
    persist();
  });
  buildToolbar();
  buildControls();
  bindOverlay();
  buildLog();
}

let tileErrors = 0, tileNoticeShown = false;
function tileFail() {
  if (++tileErrors < 6 || tileNoticeShown) return;
  tileNoticeShown = true;
  toast('Kartenhintergrund nicht verfügbar (offline oder Vorschau). Zeichnen funktioniert trotzdem.', 5000);
}
function setBase(key) {
  if (!BASES[key]) key = 'hybrid';
  for (const l of baseLayers) map.removeLayer(l);
  baseLayers = BASES[key].layers.map((d, i) => L.tileLayer(d.url, {
    maxNativeZoom: d.maxNativeZoom, maxZoom: 21, attribution: d.attr, crossOrigin: d.cors ? 'anonymous' : undefined,
    keepBuffer: 4, zIndex: i,
  }).on('tileerror', tileFail).addTo(map));
  S.e.map.base = key;
}

// ---------------------------------------------------------------- Toolbar
function buildToolbar() {
  const tb = $('#mapTools');
  tb.innerHTML = TOOLS.map(t => `<button class="tool" data-tool="${t.id}" title="${t.label}">${ICON[t.icon]}<span>${t.label}</span></button>`).join('')
    + `<div class="swatches">${COLORS.map(([c, n]) => `<button class="sw" data-color="${c}" title="${n}" style="--c:${c}"></button>`).join('')}</div>`;
  tb.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tool === 'symbol') return openPalette(id => { placingSym = id; setTool('symbol'); });
    if (b.dataset.tool) setTool(b.dataset.tool);
    if (b.dataset.color) { prefs.color = b.dataset.color; savePrefs(); markColor(); if (tool === 'select' || tool === 'symbol') setTool('line'); }
  });
  markColor();
}
function markColor() { $$('#mapTools .sw').forEach(b => b.classList.toggle('on', b.dataset.color === prefs.color)); }

function setTool(t) {
  tool = t;
  if (t !== 'symbol') { placingSym = null; placingForce = null; }
  $$('#mapTools .tool').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  $('#mapDraw').classList.toggle('active', t !== 'select');
  const chip = $('#mapChip');
  const hint = {
    symbol: placingSym ? `<span class="chip-sym">${symbolSVG(placingSym)}</span> ${esc(placingForce ? forceLabel(S.e.forces.find(f => f.id === placingForce) || {}) : symbolById(placingSym).name)}: auf die Karte tippen` : '',
    arrow: 'Pfeil zeichnen (Vormarsch, Angriffsweg)', line: 'Linie zeichnen (z. B. Schlauchleitung)',
    barrier: 'Absperrung zeichnen', area: 'Bereich umfahren (z. B. Gefahrenbereich)', building: 'Gebäude mit dem Lasso umfahren', free: 'Freihand zeichnen',
    text: 'Tippen, um Text zu setzen',
  }[t];
  const autoBtn = t === 'building' ? `<button class="chip-opt ${prefs.autoDetect !== false ? 'on' : ''}" data-auto>Erkennung ${prefs.autoDetect !== false ? 'an' : 'aus'}</button>` : '';
  chip.innerHTML = hint ? `${hint} ${autoBtn}<button class="chip-x" aria-label="Beenden">✕</button>` : '';
  chip.classList.toggle('hidden', !hint);
  chip.querySelector('.chip-x')?.addEventListener('click', () => setTool('select'));
  chip.querySelector('[data-auto]')?.addEventListener('click', () => {
    prefs.autoDetect = prefs.autoDetect === false; savePrefs(); setTool('building');
    toast(prefs.autoDetect ? 'Dach wird im Luftbild erkannt' : 'Lasso-Linie wird direkt als Umriss verwendet');
  });
  render();
}

// ---------------------------------------------------------------- Palette
export function openPalette(onPick) {
  const cats = CATEGORIES.map(c => `<button class="seg-btn ${c.id === prefs.lastCat ? 'on' : ''}" data-cat="${c.id}">${c.name}</button>`).join('');
  const body = document.createElement('div');
  body.innerHTML = `<div class="seg-row">${cats}</div><div class="palette"></div>`;
  const pal = body.querySelector('.palette');
  const show = cat => {
    prefs.lastCat = cat; savePrefs();
    $$('.seg-btn', body).forEach(b => b.classList.toggle('on', b.dataset.cat === cat));
    pal.innerHTML = SYMBOLS.filter(s => s.cat === cat).map(s => `<button class="pal-item" data-id="${s.id}">${symbolSVG(s.id)}<span>${esc(s.name)}</span></button>`).join('');
  };
  const sh = sheet({ title: 'Taktisches Zeichen wählen', body, wide: true });
  body.addEventListener('click', e => {
    const c = e.target.closest('[data-cat]'); if (c) return show(c.dataset.cat);
    const it = e.target.closest('.pal-item'); if (it) { sh.close(); onPick(it.dataset.id); }
  });
  show(prefs.lastCat || 'fzg');
}

// ---------------------------------------------------------------- Zeichnen (Overlay)
function bindOverlay() {
  const ov = $('#mapDraw');
  const svg = $('#mapPreview');
  let anchor = null, z0 = 0;
  const toLL = p => map.containerPointToLatLng(L.point(p[0], p[1]));
  attachGestures(ov, {
    penOnly: () => prefs.penOnly,
    onNavStart(c) { map.stop(); anchor = toLL(c); z0 = map.getZoom(); },
    onNav({ c, scale }) {
      const z = clamp(z0 + Math.log2(scale), map.getMinZoom(), map.getMaxZoom());
      const centerPx = map.project(anchor, z).subtract(L.point(c[0], c[1])).add(map.getSize().divideBy(2));
      map.setView(map.unproject(centerPx, z), z, { animate: false });
    },
    onWheel(p, e) { map.setZoomAround(L.point(p[0], p[1]), map.getZoom() - e.deltaY / 250, { animate: false }); },
    onStrokeStart(p) {
      stroke = [p];
      if (tool === 'building') {
        svg.innerHTML = `<polyline fill="rgba(255,255,255,.25)" stroke="#111" stroke-width="3" stroke-dasharray="6 4" stroke-linecap="round" stroke-linejoin="round"/>`;
      } else if (['arrow', 'line', 'barrier', 'area', 'free'].includes(tool)) {
        svg.innerHTML = `<polyline fill="${tool === 'area' ? prefs.color + '33' : 'none'}" stroke="${prefs.color}" stroke-width="${WEIGHT[tool]}" stroke-linecap="round" stroke-linejoin="round" ${tool === 'barrier' ? 'stroke-dasharray="12 12"' : ''}/>`;
      }
    },
    onStrokeMove(p) {
      if (!stroke) return;
      stroke.push(p);
      const pl = svg.firstChild;
      if (pl) pl.setAttribute('points', stroke.map(q => q.join(',')).join(' '));
    },
    onStrokeCancel() { stroke = null; svg.innerHTML = ''; },
    onStrokeEnd(p, isTap) {
      const pts = stroke; stroke = null; svg.innerHTML = '';
      if (!pts) return;
      if (tool === 'symbol' && placingSym && placingForce) {   // Einheit aus Kräfteübersicht/Funkskizze platzieren
        const f = S.e.forces.find(x => x.id === placingForce), fid = placingForce, oid = uid();
        const sd = symbolById(placingSym);
        commit(e => { e.map.objects.push({ id: oid, t: Date.now(), kind: 'symbol', sym: placingSym, ll: llArr(toLL(pts[0])), size: prefs.symSize, label: f?.name || '', text: sd.editableText ? (f?.typ || '') : '' }); linkForce(fid, oid); });
        setTool('select'); return;
      }
      if (tool === 'symbol' && placingSym) return addObj({ kind: 'symbol', sym: placingSym, ll: llArr(toLL(pts[0])), size: prefs.symSize, label: '', text: '' });
      if (tool === 'text') {
        const ll = llArr(toLL(pts[0]));
        return promptDlg('Text auf der Karte', '', 'z. B. Abschnitt Nord').then(t => { if (t) addObj({ kind: 'text', ll, label: t, color: prefs.color, size: 'm' }); });
      }
      if (isTap || pts.length < 3) return;
      if (tool === 'building') return takeBuildingAuto(pts);
      const eps = tool === 'free' ? 1.5 : 4;
      let simp = rdp(pts, eps);
      if (tool === 'area' && simp.length < 3) return;
      if (simp.length < 2) return;
      addObj({ kind: tool, pts: simp.map(q => llArr(toLL(q))), color: prefs.color, label: '' });
    },
  });
}
// Lasso -> Dach im Luftbild erkennen -> Umriss
async function takeBuildingAuto(lasso) {
  if (prefs.autoDetect === false) return takeBuilding(lasso, true);
  const sz = map.getSize(), W = sz.x, H = sz.y;
  let res = null, x0 = 0, y0 = 0;
  try {
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const tiles = await renderTiles(W, H, 1);
    if (tiles) ctx.drawImage(tiles, 0, 0, W, H);
    const im = S.e.map.image;
    if (im) {
      const bi = await loadImage(im.src), b = L.latLngBounds(im.bounds);
      const p1 = map.latLngToContainerPoint(b.getNorthWest()), p2 = map.latLngToContainerPoint(b.getSouthEast());
      ctx.globalAlpha = im.opacity ?? 1; ctx.drawImage(bi, p1.x, p1.y, p2.x - p1.x, p2.y - p1.y); ctx.globalAlpha = 1;
    }
    if (tiles || im) {
      const xs = lasso.map(p => p[0]), ys = lasso.map(p => p[1]);
      x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2); y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
      const x1 = Math.min(W, Math.ceil(Math.max(...xs)) + 2), y1 = Math.min(H, Math.ceil(Math.max(...ys)) + 2);
      const w = x1 - x0, h = y1 - y0;
      const px = ctx.getImageData(x0, y0, w, h).data;
      const mc = document.createElement('canvas'); mc.width = w; mc.height = h;
      const mx = mc.getContext('2d'); mx.fillStyle = '#000'; mx.beginPath();
      lasso.forEach((p, i) => (i ? mx.lineTo(p[0] - x0, p[1] - y0) : mx.moveTo(p[0] - x0, p[1] - y0))); mx.closePath(); mx.fill();
      const ma = mx.getImageData(0, 0, w, h).data, inside = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) inside[i] = ma[i * 4 + 3] > 127 ? 1 : 0;
      res = detectRoof(px, inside, w, h);
    }
  } catch (err) { console.warn('Erkennung fehlgeschlagen', err); }
  if (res) {
    toast('Gebäudeumriss im Luftbild erkannt');
    return takeBuilding(res.pts.map(p => [p[0] + x0, p[1] + y0]), true);
  }
  toast('Dach nicht sicher erkannt – Lasso-Umriss wird verwendet', 3500);
  takeBuilding(lasso, true);
}

// Gebäudeumriss aus dem Luftbild -> Außenwände im Grundriss
function takeBuilding(pts, auto = false) {
  const mpp = 40075016.686 * Math.cos(map.getCenter().lat * Math.PI / 180) / (256 * Math.pow(2, map.getZoom()));
  let m = pts.map(p => [p[0] * mpp, p[1] * mpp]);
  const total = m.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - m[i - 1][0], p[1] - m[i - 1][1]) : 0), 0);
  if (total < 4) return toast('Bitte das ganze Gebäude umfahren');
  if (Math.hypot(m[0][0] - m[m.length - 1][0], m[0][1] - m[m.length - 1][1]) < total * 0.25) m.push(m[0].slice());
  // Ausrichtung: längste Kante waagrecht legen (Drehung höchstens ±45°)
  // Hauptrichtung: Histogramm der Kantenwinkel (mod 90°), gewichtet nach Länge
  const simp = rdp(m, Math.max(0.3, (auto ? 2.5 : 5) * mpp));
  const hist = new Float64Array(90);
  for (let i = 1; i < simp.length; i++) {
    const dx = simp[i][0] - simp[i - 1][0], dy = simp[i][1] - simp[i - 1][1], l = Math.hypot(dx, dy);
    const deg = ((Math.atan2(dy, dx) * 180 / Math.PI) % 90 + 90) % 90;
    for (let k = -3; k <= 3; k++) hist[(Math.round(deg) + k + 90) % 90] += l * (4 - Math.abs(k));
  }
  let bi = 0; for (let k = 1; k < 90; k++) if (hist[k] > hist[bi]) bi = k;
  let ang = (bi > 45 ? bi - 90 : bi) * Math.PI / 180;
  const ca = Math.cos(-ang), sa = Math.sin(-ang);
  m = m.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca]);
  const minX = Math.min(...m.map(p => p[0])), minY = Math.min(...m.map(p => p[1]));
  m = m.map(([x, y]) => [x - minX + 1, y - minY + 1]);
  const walls = strokeToWalls(m, [], 1 / mpp, auto ? { eps: Math.max(0.6, 6 * mpp), minL: Math.max(1, 10 * mpp), ortho: true, strict: true, jog: Math.max(3, 18 * mpp) } : { eps: Math.max(0.4, 5 * mpp), minL: Math.max(0.6, 8 * mpp) });
  if (walls.length < 3) return toast('Umriss nicht erkannt – bitte langsamer und geschlossen umfahren', 4000);
  const finish = replace => {
    importOutline(walls, replace, ((-ang * 180 / Math.PI) % 360 + 360) % 360);
    setTool('select');
    window.dispatchEvent(new CustomEvent('lk:mode', { detail: 'floor' }));
    toast(`${walls.length} Außenwände übernommen${Math.abs(ang) > 0.02 ? ' (Plan gerade ausgerichtet)' : ''}`, 3500);
  };
  const target = outlineTarget();
  if (!target.walls.length) return finish(false);
  sheet({
    title: `Geschoss ${target.name} enthält schon Wände`, body: '<div class="hint">Soll der Gebäudeumriss ergänzt werden oder die vorhandenen Wände ersetzen?</div>',
    buttons: [{ label: 'Abbrechen' }, { label: 'Ersetzen', cls: 'danger', onClick: () => finish(true) }, { label: 'Hinzufügen', cls: 'primary', onClick: () => finish(false) }],
  });
}
const llArr = ll => [+ll.lat.toFixed(7), +ll.lng.toFixed(7)];

function addObj(o) {
  o.id = uid(); o.t = Date.now();
  commit(e => e.map.objects.push(o));
}

// ---------------------------------------------------------------- Rendern
export function render() {
  if (!inited || !S.e) return;
  objLayer.clearLayers();
  renderImage();
  const order = { area: 0, free: 1, line: 1, barrier: 1, arrow: 2, text: 3, symbol: 4 };
  const objs = OBJ().slice().sort((a, b) => order[a.kind] - order[b.kind]);
  for (const o of objs) drawObj(eff(o));
  drawAfs(L, afsLayer);
  planLayer.clearLayers();
  for (const p of plans()) if (p.ll) {
    L.marker(p.ll, { icon: L.divIcon({ className: 'fwp-icon', iconSize: [34, 24], iconAnchor: [17, 12], html: `<div class="fwp" title="${esc(p.name)}">FwP</div>` }), keyboard: false, zIndexOffset: -100 })
      .on('click', () => openViewer(p.id)).addTo(planLayer);
  }
  $('#planHint').innerHTML = objCardHTML();
  const up = presenting() || S.view ? [] : unplacedForces();
  $('#placeBox').innerHTML = up.length ? `<button class="plan-hint" data-a="place"><b>${up.length}</b>&nbsp;Einheit${up.length === 1 ? '' : 'en'} noch nicht auf der Karte</button>` : '';
  const wb = $('#windBox');
  if (wb) wb.innerHTML = windBadge(S.e.weather);
  renderLog();
}

// ---------------------------------------------------------------- Eigenes Kartenbild
function renderImage() {
  const im = S.e.map.image;
  if (imgLayer && (!im || imgLayer._lkSrc !== im.src)) { map.removeLayer(imgLayer); imgLayer = null; }
  if (!im) return;
  if (!imgLayer) {
    imgLayer = L.imageOverlay(im.src, im.bounds, { pane: 'bgimg', opacity: im.opacity ?? 1, interactive: false });
    imgLayer._lkSrc = im.src; imgLayer.addTo(map);
  }
  imgLayer.setBounds(L.latLngBounds(im.bounds)); imgLayer.setOpacity(im.opacity ?? 1);
}
function fitBoundsFor(w, h) {
  // Bild mittig in 90 % des aktuellen Ausschnitts einpassen (Seitenverhältnis bleibt)
  const sz = map.getSize(), k = Math.min(sz.x * 0.9 / w, sz.y * 0.9 / h);
  const c = sz.divideBy(2), hw = w * k / 2, hh = h * k / 2;
  const nw = map.containerPointToLatLng([c.x - hw, c.y - hh]), se = map.containerPointToLatLng([c.x + hw, c.y + hh]);
  return [[+se.lat.toFixed(7), +nw.lng.toFixed(7)], [+nw.lat.toFixed(7), +se.lng.toFixed(7)]];
}
function loadImageFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    toast('Bild wird geladen…');
    try {
      const url = URL.createObjectURL(f);
      const img = await loadImage(url);
      URL.revokeObjectURL(url);
      const k = Math.min(1, 2400 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const src = cv.toDataURL('image/jpeg', 0.82);
      commit(e => {
        e.map.image = { src, w: cv.width, h: cv.height, bounds: fitBoundsFor(cv.width, cv.height), opacity: 1, name: f.name };
        if (tileNoticeShown && e.map.base !== 'none') { e.map.base = 'none'; setBase('none'); }
      });
      toast('Kartenbild geladen');
    } catch { toast('Bild konnte nicht geladen werden', 4000); }
  };
  inp.click();
}

function symIcon(o) {
  const px = SYM_PX[o.size] || SYM_PX.m;
  const lab = (prefs.showLabels && o.label) || prefs.showTimes
    ? `<div class="sym-label">${prefs.showLabels && o.label ? `<b>${esc(o.label)}</b>` : ''}${prefs.showTimes ? `<i>${fmtTime(o.t)}</i>` : ''}</div>` : '';
  return L.divIcon({
    className: 'sym-icon', iconSize: [px, px], iconAnchor: [px / 2, px / 2],
    html: `<div class="sym" style="width:${px}px;height:${px}px">${symbolSVG(o.sym, { text: o.text })}${lab}</div>`,
  });
}
function textIcon(o) {
  const fs = { s: 13, m: 17, l: 24 }[o.size || 'm'];
  const dark = ['#ffffff', '#ffd500'].includes(o.color);
  return L.divIcon({
    className: 'txt-icon', iconSize: [0, 0],
    html: `<div class="map-text" style="font-size:${fs}px;color:${o.color};background:${dark ? 'rgba(0,0,0,.75)' : 'rgba(255,255,255,.9)'}">${esc(o.label)}</div>`,
  });
}
function headIcon(o, deg) {
  return L.divIcon({
    className: 'head-icon', iconSize: [30, 28], iconAnchor: [26, 14],
    html: `<svg width="30" height="28" viewBox="-26 -14 30 28" style="transform:rotate(${deg}deg);transform-origin:26px 14px"><path d="M2 0 L-22 -12 L-16 0 L-22 12 Z" fill="${o.color}" stroke="rgba(0,0,0,.6)" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
  });
}
function arrowAngle(pts) {
  // Richtung über die letzten ~25 px (zoomunabhängig in Web-Mercator)
  const z = map.getZoom();
  const P = pts.map(p => map.project(L.latLng(p), z));
  const end = P[P.length - 1];
  let i = P.length - 2;
  while (i > 0 && end.distanceTo(P[i]) < 25) i--;
  const a = P[i];
  return Math.atan2(end.y - a.y, end.x - a.x) * 180 / Math.PI;
}

const presenting = () => document.body.dataset.mode === 'present';
function drawObj(o) {
  const sel = tool === 'select' && !presenting();
  if (o.kind === 'symbol' || o.kind === 'text') {
    const mk = L.marker(o.ll, { icon: o.kind === 'symbol' ? symIcon(o) : textIcon(o), draggable: sel, keyboard: false, autoPan: false });
    mk.on('click', () => { if (sel) editObj(o.id); });
    mk.on('dragstart', () => snapshot());
    mk.on('dragend', ev => { const ll = ev.target.getLatLng(); const obj = find(o.id); if (obj) { obj.ll = llArr(ll); persist(); emit(); } });
    mk.addTo(objLayer);
    return;
  }
  const base = { color: o.color, weight: WEIGHT[o.kind], opacity: 0.95, lineCap: 'round', lineJoin: 'round', interactive: false };
  if (o.kind === 'area') {
    L.polygon(o.pts, { ...base, fillColor: o.color, fillOpacity: 0.22, dashArray: '10 7' }).addTo(objLayer);
  } else if (o.kind === 'barrier') {
    L.polyline(o.pts, { ...base, color: '#ffffff' }).addTo(objLayer);
    L.polyline(o.pts, { ...base, dashArray: '14 14', lineCap: 'butt' }).addTo(objLayer);
  } else {
    L.polyline(o.pts, { ...base, color: 'rgba(0,0,0,.35)', weight: base.weight + 3 }).addTo(objLayer);
    L.polyline(o.pts, base).addTo(objLayer);
  }
  if (o.kind === 'arrow' && o.pts.length > 1) {
    L.marker(o.pts[o.pts.length - 1], { icon: headIcon(o, arrowAngle(o.pts)), interactive: false, keyboard: false }).addTo(objLayer);
  }
  const hit = (o.kind === 'area' ? L.polygon : L.polyline)(o.pts, { opacity: 0, fillOpacity: o.kind === 'area' ? 0.001 : 0, weight: 26, interactive: sel });
  hit.on('click', () => { if (sel) editObj(o.id); });
  hit.addTo(objLayer);
  if (o.label && prefs.showLabels) {
    const at = o.kind === 'area' ? L.polygon(o.pts).getBounds().getCenter() : o.pts[Math.floor(o.pts.length / 2)];
    L.marker(at, { icon: L.divIcon({ className: 'txt-icon', iconSize: [0, 0], html: `<div class="map-text small" style="color:#111">${esc(o.label)}</div>` }), interactive: false }).addTo(objLayer);
  }
}

// ---------------------------------------------------------------- Bearbeiten
function colorRow(cur) {
  return `<div class="swatches inline">${COLORS.map(([c, n]) => `<label class="sw ${c === cur ? 'on' : ''}" style="--c:${c}" title="${n}"><input type="radio" name="color" value="${c}" ${c === cur ? 'checked' : ''}></label>`).join('')}</div>`;
}
function sizeRow(cur) {
  return `<div class="seg-row">${[['s', 'Klein'], ['m', 'Mittel'], ['l', 'Groß']].map(([v, n]) => `<label class="seg-btn ${v === (cur || 'm') ? 'on' : ''}"><input type="radio" name="size" value="${v}" ${v === (cur || 'm') ? 'checked' : ''}>${n}</label>`).join('')}</div>`;
}
export function wireRadios(root) {
  root.addEventListener('change', e => {
    if (e.target.type !== 'radio') return;
    $$(`input[name="${e.target.name}"]`, root).forEach(i => i.parentElement.classList.toggle('on', i.checked));
  });
}

function editObj(id) {
  const o = find(id); if (!o) return;
  const isSym = o.kind === 'symbol';
  const sdef = isSym ? symbolById(o.sym) : null;
  const body = document.createElement('form');
  body.className = 'form';
  body.onsubmit = e => e.preventDefault();
  body.innerHTML = `
    ${isSym ? `<div class="edit-head">${symbolSVG(o.sym, { text: o.text })}<b>${esc(sdef.name)}</b><button type="button" class="btn small" data-act="change">Zeichen ändern</button></div>` : ''}
    ${isSym && sdef.editableText ? `<label>Text im Zeichen<input class="input" name="text" value="${esc(o.text || '')}" placeholder="z. B. HLF 20"></label>` : ''}
    <label>${o.kind === 'text' ? 'Text' : 'Beschriftung'}<input class="input" name="label" value="${esc(o.label || '')}" placeholder="${isSym ? 'z. B. Florian Musterstadt 1/46-1' : ''}"></label>
    ${isSym || o.kind === 'text' ? `<label>Größe${sizeRow(o.size)}</label>` : ''}
    ${o.kind === 'area' ? `<label>Einsatzabschnitt<select class="input" name="sec"><option value="">– kein Abschnitt –</option>${(S.e.sections || []).map(s => `<option value="${s.id}" ${s.id === o.sec ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}<option value="__new">+ Neuer Abschnitt…</option></select></label>` : ''}
    ${!isSym ? `<label>Farbe${colorRow(o.color)}</label>` : ''}
    <label>Zeitpunkt<input class="input" type="datetime-local" name="t" value="${toLocalInput(o.t)}"></label>
    <label>Notiz<textarea class="input" name="note" rows="2">${esc(o.note || '')}</textarea></label>`;
  wireRadios(body);
  let newSym = null;
  body.querySelector('[data-act="change"]')?.addEventListener('click', () => openPalette(sid => {
    newSym = sid; body.querySelector('.edit-head svg').outerHTML = symbolSVG(sid);
    body.querySelector('.edit-head b').textContent = symbolById(sid).name;
  }));
  sheet({
    title: isSym ? 'Zeichen bearbeiten' : (KIND_NAME[o.kind] || 'Objekt') + ' bearbeiten', body,
    buttons: [
      { label: 'Löschen', cls: 'danger', onClick: () => commit(e => { e.map.objects = e.map.objects.filter(x => x.id !== id); }) },
      { label: 'Duplizieren', onClick: () => commit(e => {
        const c = JSON.parse(JSON.stringify(find(id))); c.id = uid(); c.t = Date.now();
        const off = 20 / Math.pow(2, map.getZoom() - 17) * 0.0001;
        if (c.ll) c.ll = [c.ll[0] - off, c.ll[1] + off]; else c.pts = c.pts.map(p => [p[0] - off, p[1] + off]);
        e.map.objects.push(c);
      }) },
      { label: 'Fertig', cls: 'primary', onClick: () => {
        const f = new FormData(body);
        commit(() => {
          const x = find(id); if (!x) return;
          x.label = (f.get('label') || '').trim();
          if (f.has('text')) x.text = (f.get('text') || '').trim();
          if (f.get('size')) x.size = f.get('size');
          if (f.get('color')) x.color = f.get('color');
          if (f.get('t') !== toLocalInput(x.t)) { const t = new Date(f.get('t')).getTime(); if (!isNaN(t)) x.t = t; }
          x.note = (f.get('note') || '').trim();
          if (newSym) x.sym = newSym;
          if (f.has('sec') && f.get('sec') !== '__new') { if (f.get('sec')) x.sec = f.get('sec'); else delete x.sec; }
        });
        if (f.get('sec') === '__new') editSection(null, nid => commit(() => { const x = find(id); if (x) x.sec = nid; }));
      } },
    ],
  });
}

// ---------------------------------------------------------------- Bedienelemente
function buildControls() {
  const c = $('#mapCtl');
  c.innerHTML = `
    <button class="fab" data-act="search" title="Adresse suchen">${ICON.search}</button>
    <button class="fab" data-act="layers" title="Kartenansicht">${ICON.layers}</button>
    <button class="fab" data-act="nav" title="Navigation zum Einsatzort">${ICON.nav}</button>
    <button class="fab" data-act="locate" title="Mein Standort">${ICON.locate}</button>
    <button class="fab" data-act="park" title="Fahrzeug hier abstellen">${ICON.park}</button>
    <button class="fab" data-act="rec" title="Aufzeichnungen (alle 15 min)">${ICON.rec}</button>
    <button class="fab" data-act="log" title="Einsatzverlauf">${ICON.list}</button>`;
  c.addEventListener('click', e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'search') searchDlg();
    if (a === 'layers') layerDlg();
    if (a === 'locate') locate();
    if (a === 'nav') navDlg();
    if (a === 'park') parkVehicle();
    if (a === 'rec') recordDlg();
    if (a === 'log') { document.body.classList.toggle('log-open'); setTimeout(() => map.invalidateSize(), 260); }
  });
}
function layerDlg() {
  const body = Object.entries(BASES).map(([k, b]) => `<button class="list-btn ${k === S.e.map.base ? 'on' : ''}" data-k="${k}">${esc(b.name)}</button>`).join('')
    + `<div class="hint">Kartenbereiche, die online angesehen wurden, bleiben offline verfügbar.</div>`
    + `<h4 class="sub">Eigenes Kartenbild</h4><div class="hint">Luftbild, Screenshot oder Feuerwehrplan (JPG/PNG) über den aktuellen Ausschnitt legen – funktioniert auch ohne Internet.</div>`
    + (S.e.map.image
      ? `<div class="row"><button class="btn" data-img="load">Anderes Bild…</button><button class="btn" data-img="fit">An Ausschnitt anpassen</button><button class="btn danger" data-img="del">Entfernen</button></div>
         <label class="check">Deckkraft <input type="range" name="opacity" min="0.2" max="1" step="0.05" value="${S.e.map.image.opacity ?? 1}" style="flex:1"></label>`
      : `<button class="btn primary" data-img="load">Bild laden…</button>`)
    + `<label class="check"><input type="checkbox" name="labels" ${prefs.showLabels ? 'checked' : ''}> Beschriftungen anzeigen</label>`
    + `<label class="check"><input type="checkbox" name="times" ${prefs.showTimes ? 'checked' : ''}> Uhrzeiten an Zeichen anzeigen</label>`
    + `<label class="check"><input type="checkbox" name="hydrants" ${prefs.hydrants !== false ? 'checked' : ''}> Hydranten aus OpenStreetMap anzeigen</label>`
    + `<div class="hint">Hydranten erscheinen ab Straßenebene. Einmal geladene Gebiete bleiben offline verfügbar. Daten ohne Gewähr.</div>`;
  const sh = sheet({ title: 'Kartenansicht', body });
  sh.body.addEventListener('click', e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k) { setBase(k); persist(); sh.close(); }
    const a = e.target.closest('[data-img]')?.dataset.img;
    if (a) sh.close();
    if (a === 'load') loadImageFile();
    if (a === 'fit') commit(ev => { ev.map.image.bounds = fitBoundsFor(ev.map.image.w, ev.map.image.h); });
    if (a === 'del') commit(ev => { delete ev.map.image; });
  });
  sh.body.addEventListener('change', e => {
    if (e.target.name === 'labels') prefs.showLabels = e.target.checked;
    if (e.target.name === 'times') prefs.showTimes = e.target.checked;
    if (e.target.name === 'hydrants') { prefs.hydrants = e.target.checked; savePrefs(); drawHyd(); return; }
    if (e.target.name === 'opacity') { commit(ev => { ev.map.image.opacity = +e.target.value; }); return; }
    savePrefs(); render();
  });
}
let skipSave = false;

// ---------- Hydranten aus OpenStreetMap (nur Anzeige, nicht Teil des Einsatzes) ----------
const HYD_MINZ = 15;
const HYD_SYM = { uh: 'UH', ueh: 'ÜH', wh: 'WH', rohr: 'SR', h: 'H', saug: 'S', tank: 'LB', teich: 'LT' };
// kompaktes eigenes Zeichen: Hydranten rund, Wandhydrant und offene Entnahmestellen eckig (an DIN 14034 angelehnt)
function hydIcon(kind, sz) {
  const lab = HYD_SYM[kind] || 'H', round = !['wh', 'saug', 'tank', 'teich'].includes(kind), fs = lab.length > 1 ? 25 : 32;
  const shape = round ? '<circle cx="32" cy="32" r="28" fill="#0057b8" stroke="#fff" stroke-width="5"/>'
    : `<rect x="5" y="5" width="54" height="54" rx="${kind === 'wh' ? 4 : 14}" fill="${kind === 'wh' ? '#0057b8' : '#2a9fd8'}" stroke="#fff" stroke-width="5"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${sz}" height="${sz}">${shape}<text x="32" y="${32 + fs * 0.36}" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="800" font-size="${fs}" fill="#fff">${lab}</text></svg>`;
}
let hydTimer = 0;
// Nahbereich um den Einsatzort sofort laden (auch schon beim Anlegen, bevor die Karte geöffnet ist)
export function preloadHyd(ll) {
  if (!ll || prefs.hydrants === false) return;
  HYD.near(ll).then(ok => { if (ok && inited && S.e) drawHyd(false); });
}
function hydSoon() { clearTimeout(hydTimer); hydTimer = setTimeout(drawHyd, 150); }
function hydBounds() {
  const b = map.getBounds().pad(0.15);
  return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() };
}
async function drawHyd(fetchMissing = true) {
  if (!inited) return;
  hydLayer.clearLayers();
  const HATTR = 'Hydranten © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  map.attributionControl.removeAttribution(HATTR);
  if (prefs.hydrants !== false && map.getZoom() >= HYD_MINZ) map.attributionControl.addAttribution(HATTR);
  if (prefs.hydrants === false || !S.e || map.getZoom() < HYD_MINZ) return;
  const b = hydBounds(), z = map.getZoom(), sz = z >= 18 ? 30 : z >= 17 ? 26 : 22;
  for (const h of HYD.within(b)) {
    const [id, lat, lon, kind, dn, ref, info] = h;
    const dnTxt = String(dn).replace(/^(DN|dn)\s*/, '');
    L.marker([lat, lon], {
      pane: 'hyd', keyboard: false,
      icon: L.divIcon({ className: 'hyd-icon', iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
        html: `${hydIcon(kind, sz)}${dnTxt && z >= 17 ? `<span class="hyd-dn">${esc(dnTxt)}</span>` : ''}` }),
    }).on('click', () => sheet({ title: HYD.KIND_NAME[kind] || 'Hydrant', body: `<div class="list">
        ${dn ? `<div class="kv"><b>Nennweite</b> DN ${esc(dnTxt)}</div>` : ''}${ref ? `<div class="kv"><b>Nummer</b> ${esc(ref)}</div>` : ''}
        ${info ? `<div class="kv">${esc(info)}</div>` : ''}<div class="kv"><b>Lage</b> ${lat.toFixed(5)}, ${lon.toFixed(5)}</div></div>
        <div class="hint">Daten: © OpenStreetMap-Mitwirkende, ohne Gewähr. Vor Ort prüfen – fehlende oder falsche Hydranten können auf openstreetmap.org ergänzt werden (Objekt-Nr. ${id}).</div>` }))
      .addTo(hydLayer);
  }
  if (fetchMissing && await HYD.ensure(b)) drawHyd(false);
}
// Navigation zum Einsatzort: öffnet Apple Karten bzw. Google Maps (kostenlos, keine eigene Routenberechnung)
export function navDlg(e = S.e) {
  if (!e) return;
  const ll = e.ziel, addr = e.ort || [e.alarm?.strasse || '', e.alarm?.ort || ''].filter(Boolean).join(', ');
  if (!ll && !addr) return toast('Kein Einsatzort bekannt – bitte unter „Einsatzdaten“ eintragen oder auf der Karte suchen.', 4500);
  const dest = ll ? `${ll[0]},${ll[1]}` : addr;
  const apple = `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=d`;
  const google = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`;
  sheet({ title: 'Navigation zum Einsatzort', body: `<div class="hint">${esc(addr || 'Einsatzort')}${ll ? ` · ${ll[0].toFixed(5)}, ${ll[1].toFixed(5)}` : ''}</div>
    <div class="list nav-list">
      <a class="list-btn" href="${apple}" target="_blank" rel="noopener">Apple Karten</a>
      <a class="list-btn" href="${google}" target="_blank" rel="noopener">Google Maps</a></div>
    <div class="hint">${ll ? 'Ziel sind die Koordinaten aus dem Alarmfax bzw. der gefundene Einsatzort.' : 'Ziel ist die Adresse (keine Koordinaten bekannt).'} Die Route berechnet die Karten-App.</div>` });
}

// Einsatzort automatisch anfahren (beim ersten Öffnen eines neuen Einsatzes mit Adresse)
export async function locateEinsatz(q) {
  if (!q || navigator.onLine === false) return false;
  for (const v of [...new Set(searchVariants(q))]) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=de&countrycodes=de&q=${encodeURIComponent(v)}`);
      const x = (await r.json())[0];
      if (x) {
        if (!S.e) return false;
        skipSave = false;
        const exact = v === q || v === searchVariants(q)[1];
        map.setView([+x.lat, +x.lon], exact ? 18 : 15, { animate: false });
        if (exact && !S.e.ziel) { S.e.ziel = [+(+x.lat).toFixed(6), +(+x.lon).toFixed(6)]; persist(); preloadHyd(S.e.ziel); }
        toast(exact ? 'Karte auf Einsatzort gestellt' : `Genaue Adresse nicht gefunden – Karte auf „${v}“ gestellt`, 3500);
        return true;
      }
    } catch { return false; }
    await new Promise(r => setTimeout(r, 1100));
  }
  return false;
}
// Adresse → Koordinaten (Nominatim, mit Rückfallstufen); null wenn nichts gefunden
export async function geocode(q) {
  if (!q || navigator.onLine === false) return null;
  for (const v of [...new Set(searchVariants(q))]) {
    try {
      const x = (await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=de&countrycodes=de&q=${encodeURIComponent(v)}`)).json())[0];
      if (x) return [+(+x.lat).toFixed(6), +(+x.lon).toFixed(6)];
    } catch { return null; }
  }
  return null;
}
function searchVariants(q) {
  const a = q.replace(/\s*\([^)]*\)/g, '').replace(/\s+[-–]\s+[^,]*$/, '').replace(/\s+/g, ' ').trim();
  const parts = a.split(/\s*,\s*/), street = parts[0] || '', place = parts.slice(1).join(', ');
  const noNr = street.replace(/\s+\d+\s*[a-z]?$/i, '');
  const ort = place.replace(/^\d{5}\s*/, '');
  return [q, a, place ? `${noNr}, ${place}` : a, place, ort].filter(Boolean);
}
function searchDlg() {
  const body = `<form class="search-row"><input class="input" name="q" placeholder="Adresse oder Ort" autocomplete="off" value="${esc(S.e.ort || '')}"><button class="btn primary">Suchen</button></form><div class="results"></div>`;
  const sh = sheet({ title: 'Adresse suchen', body });
  const res = sh.body.querySelector('.results');
  const input = sh.body.querySelector('input');
  setTimeout(() => input.focus(), 50);
  sh.body.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const q = input.value.trim(); if (!q) return;
    res.innerHTML = '<div class="hint">Suche…</div>';
    try {
      // Faxadressen wie „Hauptstraße 12, 84416 Taufkirchen (Vils) - Taufkirchen“ findet Nominatim oft nicht wörtlich:
      // nacheinander vereinfachen (Klammern/Ortsteil weg, ohne Hausnummer, nur Ort)
      const qs = [...new Set(searchVariants(q))];
      let list = [], used = q;
      for (const v of qs) {
        const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=de&countrycodes=de&q=${encodeURIComponent(v)}`);
        list = await r.json(); used = v;
        if (list.length) break;
        await new Promise(r => setTimeout(r, 1100));   // Nominatim: max. 1 Anfrage pro Sekunde
      }
      if (!list.length) { res.innerHTML = '<div class="hint">Nichts gefunden.</div>'; return; }
      res.innerHTML = (used !== q ? `<div class="hint">Genaue Adresse nicht gefunden – Treffer für „${esc(used)}“:</div>` : '') + list.map((x, i) => `<button class="list-btn" data-i="${i}">${esc(x.display_name)}</button>`).join('');
      res.onclick = ev => {
        const i = ev.target.closest('[data-i]')?.dataset.i; if (i == null) return;
        const x = list[i];
        map.setView([+x.lat, +x.lon], 18);
        if (!S.e.ziel) S.e.ziel = [+(+x.lat).toFixed(6), +(+x.lon).toFixed(6)];
        if (!S.e.ort) S.e.ort = q;
        persist();
        sh.close();
      };
    } catch { res.innerHTML = '<div class="hint">Suche nicht möglich (offline?).</div>'; }
  });
}
// ---------------------------------------------------------------- Eigenes Fahrzeug (GPS des Tablets)
// Jedes Tablet gehört zu einem Fahrzeug (Einstellung nur auf diesem Gerät). „Fahrzeug abstellen“
// fixiert den aktuellen GPS-Standort einmalig – danach darf das Tablet das Fahrzeug verlassen.
export function vehicleDlg(after, opt = {}) {
  const v = { sym: 'fw-hlf', text: '', label: '', ...(opt.value || prefs.myVeh || {}) };
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  const fz = SYMBOLS.filter(s => s.cat === 'fzg');
  body.innerHTML = `${opt.hint ? `<div class="hint"><b>${opt.hint}</b></div>` : ''}<div class="hint">Gilt dauerhaft für dieses Tablet. Bei jedem Einsatz wird das Tablet automatisch dem passenden Fahrzeug aus dem Alarmfax zugeordnet (gleicher Ort und gleiche Nummer im Funkrufnamen). Mit dem Knopf <b>Fahrzeug abstellen</b> wird das Fahrzeug am aktuellen GPS-Standort auf die Lagekarte gesetzt.</div>
    <div class="palette veh-pal">${fz.map(s => `<button type="button" class="pal-item ${s.id === v.sym ? 'on' : ''}" data-id="${s.id}">${symbolSVG(s.id)}<span>${esc(s.name)}</span></button>`).join('')}</div>
    <label>Text im Zeichen<input class="input" name="text" value="${esc(v.text || '')}" placeholder="z. B. HLF 20"></label>
    <label>Funkrufname<input class="input" name="label" value="${esc(v.label || '')}" placeholder="z. B. Florian Taufkirchen 40/1"></label>`;
  let sym = v.sym;
  body.querySelector('.veh-pal').addEventListener('click', e => {
    const it = e.target.closest('.pal-item'); if (!it) return;
    sym = it.dataset.id; $$('.veh-pal .pal-item', body).forEach(b => b.classList.toggle('on', b === it));
  });
  let saved = false;
  const sh = sheet({ title: opt.title || 'Mein Fahrzeug', body, wide: true, buttons: [
    ...(prefs.myVeh && !opt.required && !opt.onSave ? [{ label: 'Entfernen', cls: 'danger', onClick: () => { delete prefs.myVeh; savePrefs(); } }] : []),
    { label: 'Abbrechen' },
    { label: opt.ok || 'Speichern', cls: 'primary', onClick: () => {
      const f = new FormData(body);
      if (opt.required && !f.get('label').trim()) { toast('Bitte den Funkrufnamen eintragen', 3500); return false; }
      const nv = { key: v.key || Math.random().toString(36).slice(2, 10), sym, text: f.get('text').trim(), label: f.get('label').trim() };
      saved = true;
      if (opt.onSave) return after?.(opt.onSave(nv));
      prefs.myVeh = nv; savePrefs(); after?.(true);
    } },
  ] });
  if (opt.required) sh.onClose = () => { if (!saved) after?.(false); };
}
function vehName(v) { return v.text || symbolById(v.sym)?.name || 'Fahrzeug'; }
function parkVehicle() {
  if (!prefs.myVeh) return vehicleDlg(parkVehicle);
  if (!navigator.geolocation) return toast('Dieses Gerät liefert keinen Standort');
  const v = prefs.myVeh;
  let best = null, watch = null;
  const body = document.createElement('div');
  body.innerHTML = `<div class="edit-head">${symbolSVG(v.sym, { text: v.text })}<b>${esc(vehName(v))}${v.label ? ' – ' + esc(v.label) : ''}</b></div>
    <div class="gps-state">Standort wird ermittelt …</div>
    <div class="hint">Am besten im oder direkt am Fahrzeug stehen. Die Genauigkeit wird in den ersten Sekunden meist besser. <button type="button" class="btn small" data-act="veh">Fahrzeug ändern</button></div>`;
  const stop = () => { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; };
  const sh = sheet({ title: 'Fahrzeug abstellen', body, buttons: [
    { label: 'Abbrechen', onClick: stop },
    { label: 'Hier fixieren', cls: 'primary', onClick: () => { if (!best) { toast('Noch kein Standort – bitte kurz warten'); return false; } stop(); placeVehicle(v, best); } },
  ] });
  body.querySelector('[data-act=veh]').onclick = () => { stop(); sh.close(); vehicleDlg(parkVehicle); };
  const fixBtn = sh.el.querySelector('.sheet-foot .btn.primary'); if (fixBtn) fixBtn.disabled = true;
  const st = body.querySelector('.gps-state');
  watch = navigator.geolocation.watchPosition(p => {
    if (!best || p.coords.accuracy <= best.acc) best = { ll: [+p.coords.latitude.toFixed(7), +p.coords.longitude.toFixed(7)], acc: p.coords.accuracy };
    const a = Math.round(best.acc);
    st.innerHTML = `Standort gefunden: Genauigkeit <b>± ${a} m</b>${a > 30 ? ' <span class="warn">– noch ungenau, kurz warten</span>' : ' ✓'}`;
    if (fixBtn) fixBtn.disabled = false;
  }, err => {
    st.textContent = err.code === 1 ? 'Standortzugriff verweigert – bitte in den iPad-Einstellungen (Datenschutz › Ortungsdienste) erlauben.' : 'Standort konnte nicht ermittelt werden.';
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 });
  setTimeout(stop, 120000);
}
function placeVehicle(v, fix) {
  const old = S.e.map.objects.find(o => o.veh === v.key);
  const name = vehName(v);
  commit(e => {
    const now = Date.now();
    if (old) {
      const o = e.map.objects.find(x => x.id === old.id);
      Object.assign(o, { ll: fix.ll, sym: v.sym, text: v.text, label: v.label || o.label, acc: Math.round(fix.acc) });
      e.log.push({ id: uid(), t: now, text: `${name}: Standort neu fixiert` });
    } else {
      e.map.objects.push({ id: uid(), t: now, kind: 'symbol', sym: v.sym, text: v.text, label: v.label, ll: fix.ll, size: prefs.symSize, veh: v.key, acc: Math.round(fix.acc), note: 'Standort per GPS fixiert' });
    }
  });
  map.setView(fix.ll, Math.max(map.getZoom(), 18));
  toast(`${name} ${old ? 'versetzt' : 'auf der Lagekarte platziert'} (± ${Math.round(fix.acc)} m)`);
}

function locate() {
  if (!navigator.geolocation) return toast('Standort nicht verfügbar');
  toast('Standort wird ermittelt…');
  navigator.geolocation.getCurrentPosition(p => {
    const ll = [p.coords.latitude, p.coords.longitude];
    locLayer.clearLayers();
    L.circle(ll, { radius: p.coords.accuracy, color: '#0a84ff', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(locLayer);
    L.circleMarker(ll, { radius: 7, color: '#fff', weight: 3, fillColor: '#0a84ff', fillOpacity: 1, interactive: false }).addTo(locLayer);
    map.setView(ll, Math.max(map.getZoom(), 18));
  }, () => toast('Standort konnte nicht ermittelt werden'), { enableHighAccuracy: true, timeout: 15000 });
}

// ---------------------------------------------------------------- Einsatzverlauf
function objText(o) {
  if (o.kind === 'symbol') {
    const n = symbolById(o.sym).name;
    return n + (o.text && o.text !== n ? ' ' + o.text : '') + (o.label ? ' – ' + o.label : '');
  }
  return (KIND_NAME[o.kind] || o.kind) + (o.label ? ': ' + o.label : '');
}
function buildLog() {
  const p = $('#logPanel');
  p.innerHTML = `<div class="panel-head"><h3>Einsatzverlauf</h3><button class="icon-btn" data-act="close">✕</button></div>
    <div class="log-list"></div>
    <form class="log-add"><input class="input" placeholder="Lagemeldung / Maßnahme eintragen…" autocomplete="off"><button class="btn primary">+</button></form>`;
  p.querySelector('[data-act=close]').onclick = () => { document.body.classList.remove('log-open'); setTimeout(() => map.invalidateSize(), 260); };
  p.querySelector('form').addEventListener('submit', e => {
    e.preventDefault();
    const i = p.querySelector('form input'); const text = i.value.trim(); if (!text) return;
    i.value = '';
    commit(ev => ev.log.push({ id: uid(), t: Date.now(), text }));
  });
  p.querySelector('.log-list').addEventListener('click', e => {
    const row = e.target.closest('[data-id]'); if (!row) return;
    if (row.dataset.type === 'obj') {
      const o = find(row.dataset.id); if (!o) return;
      if (o.ll) map.setView(o.ll, Math.max(map.getZoom(), 17)); else map.fitBounds(L.polyline(o.pts).getBounds(), { maxZoom: 18, padding: [60, 60] });
      editObj(o.id);
    } else editLog(row.dataset.id);
  });
}
function editLog(id) {
  const l = S.e.log.find(x => x.id === id); if (!l) return;
  const body = `<form class="form"><label>Zeitpunkt<input class="input" type="datetime-local" name="t" value="${toLocalInput(l.t)}"></label>
    <label>Eintrag<textarea class="input" name="text" rows="3">${esc(l.text)}</textarea></label></form>`;
  sheet({
    title: 'Eintrag bearbeiten', body, buttons: [
      { label: 'Löschen', cls: 'danger', onClick: () => commit(e => { e.log = e.log.filter(x => x.id !== id); }) },
      { label: 'Fertig', cls: 'primary', onClick: api => {
        const f = new FormData(api.body.querySelector('form'));
        commit(e => { const x = e.log.find(y => y.id === id); x.text = f.get('text').trim(); if (f.get('t') !== toLocalInput(x.t)) { const t = new Date(f.get('t')).getTime(); if (!isNaN(t)) x.t = t; } });
      } },
    ],
  });
}
export function timelineEntries() {
  const lim = S.view?.t ?? Infinity;
  return [
    ...S.e.log.filter(l => l.t <= lim).map(l => ({ id: l.id, t: l.t, type: 'log', text: l.text })),
    ...OBJ().map(o => ({ id: o.id, t: o.t, type: 'obj', text: objText(o), o })),
  ].sort((a, b) => a.t - b.t);
}
function renderLog() {
  const list = $('#logPanel .log-list'); if (!list) return;
  const rows = timelineEntries();
  let lastDay = '';
  list.innerHTML = rows.map(r => {
    const day = new Date(r.t).toDateString();
    const dayHead = day !== lastDay ? `<div class="log-day">${new Date(r.t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</div>` : '';
    lastDay = day;
    const ic = r.type === 'obj'
      ? (r.o.kind === 'symbol' ? symbolSVG(r.o.sym, { text: r.o.text }) : `<span class="dot" style="background:${r.o.color}"></span>`)
      : '<span class="dot msg"></span>';
    return `${dayHead}<div class="log-row" data-id="${r.id}" data-type="${r.type}" data-t="${r.t}">
      <span class="log-time">${fmtTime(r.t)}</span><span class="log-ic">${ic}</span><span class="log-text">${esc(r.text)}</span></div>`;
  }).join('') || '<div class="hint">Noch keine Einträge.</div>';
  list.scrollTop = list.scrollHeight;
}

// ---------------------------------------------------------------- Export (PNG)
export async function exportMap(asBlob = false) {
  if (!asBlob) toast('Export wird erstellt…', 4000);
  const size = map.getSize(), W = size.x, H = size.y;
  const HEAD = 76, SIDE = Math.round(clamp(W * 0.34, 300, 420)), SC = 2;
  const cv = document.createElement('canvas');
  cv.width = (W + SIDE) * SC; cv.height = (H + HEAD) * SC;
  const ctx = cv.getContext('2d');
  ctx.scale(SC, SC);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W + SIDE, H + HEAD);

  // Kartenhintergrund
  const tiles = await renderTiles(W, H, SC);
  ctx.fillStyle = '#d9dde3'; ctx.fillRect(0, HEAD, W, H);
  if (tiles) ctx.drawImage(tiles, 0, HEAD, W, H);
  const im = S.e.map.image;
  if (im) {
    try {
      const bi = await loadImage(im.src);
      const b = L.latLngBounds(im.bounds), p1 = map.latLngToContainerPoint(b.getNorthWest()), p2 = map.latLngToContainerPoint(b.getSouthEast());
      ctx.save(); ctx.beginPath(); ctx.rect(0, HEAD, W, H); ctx.clip(); ctx.globalAlpha = im.opacity ?? 1;
      ctx.drawImage(bi, p1.x, HEAD + p1.y, p2.x - p1.x, p2.y - p1.y); ctx.restore();
    } catch {}
  }

  // Objekte
  ctx.save(); ctx.translate(0, HEAD); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  await drawObjectsCanvas(ctx);
  drawNorthAndScale(ctx, W, H);
  ctx.restore();

  // Kopf
  const stand = S.view?.t ?? Date.now();
  ctx.fillStyle = '#c8102e'; ctx.fillRect(0, 0, 8, HEAD);
  ctx.fillStyle = '#111'; ctx.font = '700 24px Helvetica, Arial, sans-serif';
  ctx.fillText(S.e.title || 'Lagekarte', 22, 34, W + SIDE - 260);
  ctx.font = '15px Helvetica, Arial, sans-serif'; ctx.fillStyle = '#444';
  ctx.fillText([S.e.stichwort, S.e.ort].filter(Boolean).join(' · ') || 'Lagekarte', 22, 58, W + SIDE - 260);
  ctx.textAlign = 'right'; ctx.font = '700 16px Helvetica, Arial, sans-serif'; ctx.fillStyle = '#111';
  ctx.fillText('Lage: ' + fmtDateTime(stand), W + SIDE - 18, 34);
  ctx.font = '13px Helvetica, Arial, sans-serif'; ctx.fillStyle = '#666';
  ctx.fillText('erstellt ' + fmtDateTime(Date.now()), W + SIDE - 18, 56);
  ctx.textAlign = 'left';
  ctx.strokeStyle = '#ccc'; ctx.beginPath(); ctx.moveTo(0, HEAD - 0.5); ctx.lineTo(W + SIDE, HEAD - 0.5); ctx.stroke();

  // Attribution
  const attr = [...new Set(BASES[S.e.map.base].layers.map(l => l.attr).filter(Boolean)), 'Zeichen angelehnt an DV 102'].join(' | ');
  ctx.font = '11px Helvetica, Arial, sans-serif';
  const aw = ctx.measureText(attr).width + 12;
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(W - aw, HEAD + H - 18, aw, 18);
  ctx.fillStyle = '#333'; ctx.fillText(attr, W - aw + 6, HEAD + H - 5);
  if (!tiles && !im && BASES[S.e.map.base].layers.length) { ctx.fillStyle = '#a00'; ctx.fillText('Kartenhintergrund offline nicht verfügbar', 10, HEAD + H - 5); }

  // Seitenleiste Einsatzverlauf
  drawSide(ctx, W, HEAD, SIDE, H, stand);

  const blob = await new Promise(r => cv.toBlob(r, asBlob ? 'image/jpeg' : 'image/png', 0.85));
  if (asBlob) return blob;
  const d = new Date(stand);
  await shareOrDownload(blob, `${safeName(S.e.title)}_Lage_${d.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`);
}

// Lagekarte als Bild für Berichte (z. B. Einsatztagebuch der Doku) – auch wenn die Karte gerade nicht sichtbar ist
export async function mapReportBlob() {
  const v = $('#mapView'), off = !['map', 'present'].includes(document.body.dataset.mode);
  if (off) v.classList.add('offscreen');
  const keep = inited ? { c: map.getCenter(), z: map.getZoom() } : null;
  try {
    if (!inited) openMap(); else map.invalidateSize();
    const m = S.e.map, pts = m.objects.flatMap(o => (o.ll ? [o.ll] : o.pts || []));
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { animate: false, padding: [70, 70], maxZoom: 19 });
    await new Promise(r => setTimeout(r, 400));
    return await exportMap(true);
  } finally {
    if (keep) map.setView(keep.c, keep.z, { animate: false });
    if (off) v.classList.remove('offscreen');
    setTimeout(() => inited && map.invalidateSize(), 50);
  }
}

async function renderTiles(W, H, SC) {
  const cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC;
  const ctx = cv.getContext('2d'); ctx.scale(SC, SC);
  const zoom = map.getZoom();
  let any = false;
  for (const def of BASES[S.e.map.base].layers) {
    const z = Math.min(Math.round(zoom), def.maxNativeZoom);
    const nw = map.project(map.containerPointToLatLng([0, 0]), z).divideBy(256).floor();
    const se = map.project(map.containerPointToLatLng([W, H]), z).divideBy(256).floor();
    const scale = map.getZoomScale(zoom, z) * 256;
    const jobs = [];
    for (let x = nw.x; x <= se.x; x++) for (let y = nw.y; y <= se.y; y++) {
      const url = def.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      const pt = map.latLngToContainerPoint(map.unproject([x * 256, y * 256], z));
      jobs.push(loadImage(url, true).then(img => { ctx.drawImage(img, pt.x, pt.y, scale + 0.6, scale + 0.6); any = true; }).catch(() => {}));
    }
    await Promise.all(jobs);
  }
  if (!any) return null;
  try { ctx.getImageData(0, 0, 1, 1); return cv; } catch { return null; }
}

async function drawObjectsCanvas(ctx) {
  const objs = OBJ().map(eff);
  const P = ll => { const p = map.latLngToContainerPoint(ll); return [p.x, p.y]; };
  const path = (pts, close) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); if (close) ctx.closePath(); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const order = { area: 0, free: 1, line: 1, barrier: 1, arrow: 2, text: 3, symbol: 4 };
  objs.sort((a, b) => order[a.kind] - order[b.kind]);
  const imgs = {};
  await Promise.all(objs.filter(o => o.kind === 'symbol').map(async o => {
    imgs[o.id] = await loadImage(svgDataUrl(symbolSVG(o.sym, { text: o.text }, 'width="128" height="128"'))).catch(() => null);
  }));
  for (const o of objs) {
    if (o.pts) {
      const pts = o.pts.map(P);
      ctx.setLineDash([]);
      if (o.kind === 'area') {
        path(pts, true); ctx.fillStyle = o.color + '38'; ctx.fill();
        ctx.setLineDash([10, 7]); ctx.strokeStyle = o.color; ctx.lineWidth = 3; ctx.stroke(); ctx.setLineDash([]);
      } else if (o.kind === 'barrier') {
        path(pts); ctx.strokeStyle = '#fff'; ctx.lineWidth = 7; ctx.stroke();
        ctx.lineCap = 'butt'; ctx.setLineDash([14, 14]); ctx.strokeStyle = o.color; ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = 'round';
      } else {
        path(pts); ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = WEIGHT[o.kind] + 3; ctx.stroke();
        ctx.strokeStyle = o.color; ctx.lineWidth = WEIGHT[o.kind]; ctx.stroke();
      }
      if (o.kind === 'arrow' && pts.length > 1) {
        const a = arrowAngle(o.pts) * Math.PI / 180, e = pts[pts.length - 1];
        ctx.save(); ctx.translate(e[0], e[1]); ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(2, 0); ctx.lineTo(-22, -12); ctx.lineTo(-16, 0); ctx.lineTo(-22, 12); ctx.closePath();
        ctx.fillStyle = o.color; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1.2; ctx.stroke(); ctx.restore();
      }
      if (o.label && prefs.showLabels) {
        const at = o.kind === 'area' ? P(L.polygon(o.pts).getBounds().getCenter()) : pts[Math.floor(pts.length / 2)];
        pill(ctx, o.label, at[0], at[1], 13, '#111', 'rgba(255,255,255,.9)');
      }
    } else if (o.kind === 'text') {
      const [x, y] = P(o.ll); const fs = { s: 13, m: 17, l: 24 }[o.size || 'm'];
      const dark = ['#ffffff', '#ffd500'].includes(o.color);
      pill(ctx, o.label, x, y, fs, o.color, dark ? 'rgba(0,0,0,.75)' : 'rgba(255,255,255,.9)');
    } else if (o.kind === 'symbol') {
      const [x, y] = P(o.ll); const px = SYM_PX[o.size] || SYM_PX.m;
      if (imgs[o.id]) ctx.drawImage(imgs[o.id], x - px / 2, y - px / 2, px, px);
      const parts = [prefs.showLabels && o.label, prefs.showTimes && fmtTime(o.t)].filter(Boolean);
      if (parts.length) pill(ctx, parts.join(' · '), x, y + px / 2 + 10, 11, '#111', 'rgba(255,255,255,.88)');
    }
  }
}
function pill(ctx, text, x, y, fs, color, bg) {
  ctx.font = `700 ${fs}px Helvetica, Arial, sans-serif`;
  const w = ctx.measureText(text).width + fs * 0.9, h = fs * 1.55;
  ctx.fillStyle = bg; roundRect(ctx, x - w / 2, y - h / 2, w, h, 5); ctx.fill();
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

function drawNorthAndScale(ctx, W, H) {
  // Nordpfeil
  ctx.save(); ctx.translate(W - 34, 40);
  ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(9, 10); ctx.lineTo(0, 4); ctx.lineTo(-9, 10); ctx.closePath(); ctx.fillStyle = '#111'; ctx.fill();
  ctx.font = '700 11px Helvetica, Arial'; ctx.textAlign = 'center'; ctx.fillText('N', 0, 21); ctx.restore();
  // Windpfeil (zeigt, wohin der Wind weht)
  const wc = S.e.weather?.cur;
  if (wc && wc.wdir != null && prefs.windOnMap !== false) {
    ctx.save(); ctx.translate(W - 34, 98);
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
    ctx.rotate((wc.wdir + 180) * Math.PI / 180);
    ctx.beginPath(); ctx.moveTo(0, -19); ctx.lineTo(7, -3); ctx.lineTo(2, -5); ctx.lineTo(2, 18); ctx.lineTo(-2, 18); ctx.lineTo(-2, -5); ctx.lineTo(-7, -3); ctx.closePath();
    ctx.fillStyle = '#0057b8'; ctx.fill(); ctx.restore();
    const dirs = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    pill(ctx, `Wind ${dirs[Math.round(wc.wdir / 22.5) % 16]} ${wc.wspd} km/h`, W - 64, 136, 11, '#111', 'rgba(255,255,255,.9)');
  }
  // Maßstab (nur bei echter Karte sinnvoll)
  if (!BASES[S.e.map.base].layers.length) return;
  const y = H / 2, m = map.distance(map.containerPointToLatLng([W / 2, y]), map.containerPointToLatLng([W / 2 + 100, y])) / 100;
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  const len = nice.reduce((best, n) => (n / m <= 160 ? n : best), nice[0]);
  const px = len / m;
  ctx.fillStyle = 'rgba(255,255,255,.88)'; ctx.fillRect(10, H - 46, px + 20, 26);
  ctx.fillStyle = '#111'; ctx.fillRect(20, H - 30, px, 4); ctx.fillRect(20, H - 36, 2, 10); ctx.fillRect(20 + px - 2, H - 36, 2, 10);
  ctx.font = '700 11px Helvetica, Arial'; ctx.fillText(len >= 1000 ? len / 1000 + ' km' : len + ' m', 26, H - 35);
}

function drawSide(ctx, W, top, SW, H, stand) {
  ctx.fillStyle = '#f5f6f8'; ctx.fillRect(W, top, SW, H);
  ctx.fillStyle = '#111'; ctx.font = '700 16px Helvetica, Arial'; ctx.fillText('Einsatzverlauf', W + 16, top + 26);
  let y = top + 50;
  const rows = timelineEntries().filter(r => r.t <= stand);
  ctx.font = '13px Helvetica, Arial';
  const lines = [];
  for (const r of rows) {
    const words = r.text.split(/\s+/); let line = ''; const out = [];
    for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > SW - 86) { out.push(line); line = w; } else line = t; }
    out.push(line);
    lines.push({ t: r.t, out, obj: r.type === 'obj' });
  }
  const maxY = top + H - 14;
  // Wenn zu viele, die neuesten zeigen
  let total = lines.reduce((s, l) => s + l.out.length * 17 + 6, 0), skip = 0;
  while (total > maxY - y && skip < lines.length) { total -= lines[skip].out.length * 17 + 6; skip++; }
  if (skip) { ctx.fillStyle = '#888'; ctx.fillText(`… ${skip} frühere Einträge`, W + 16, y); y += 22; }
  for (const l of lines.slice(skip)) {
    ctx.fillStyle = '#c8102e'; ctx.font = '700 13px Helvetica, Arial'; ctx.fillText(fmtTime(l.t), W + 16, y);
    ctx.fillStyle = l.obj ? '#555' : '#111'; ctx.font = (l.obj ? 'italic ' : '') + '13px Helvetica, Arial';
    l.out.forEach((s, i) => ctx.fillText(s, W + 66, y + i * 17));
    y += l.out.length * 17 + 6;
  }
}
