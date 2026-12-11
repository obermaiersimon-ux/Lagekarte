// Hydranten und Löschwasserentnahmestellen aus OpenStreetMap (Overpass-API, kostenlos, ohne Schlüssel).
// Abgefragte Gebiete werden auf dem Gerät gespeichert und sind danach auch offline sichtbar.
const KEY = 'lk:hyd', CELL = 0.02, MAX_AGE = 30 * 864e5;
// Hauptserver und kostenloser Spiegel (Rückfall, wenn der Hauptserver ausgelastet ist oder zu lange braucht)
const APIS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const SEL = 'node["emergency"~"^(fire_hydrant|suction_point|water_tank|fire_water_pond)$"]';
async function query(q, ms) {
  for (const url of APIS) {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ac.signal });
      if (r.ok) return (await r.json()).elements || [];
    } catch { /* nächster Server */ } finally { clearTimeout(to); }
  }
  return null;
}
let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(localStorage.getItem(KEY)) || { cells: {} }; } catch { db = { cells: {} }; }
  return db;
}
function save() {
  const d = load(), keys = Object.keys(d.cells);
  // nicht unbegrenzt wachsen lassen: älteste Gebiete zuerst verwerfen
  if (keys.length > 400) keys.sort((a, b) => d.cells[a].t - d.cells[b].t).slice(0, keys.length - 400).forEach(k => delete d.cells[k]);
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* Speicher voll: nur im Speicher behalten */ }
}
const ck = (i, j) => `${i},${j}`;
function cellsOf(s, w, n, e) {
  const out = [];
  for (let i = Math.floor(s / CELL); i <= Math.floor(n / CELL); i++) for (let j = Math.floor(w / CELL); j <= Math.floor(e / CELL); j++) out.push([i, j]);
  return out;
}
const KIND = t => t.emergency === 'fire_hydrant' ? ({ underground: 'uh', pillar: 'ueh', wall: 'wh', pipe: 'rohr' }[t['fire_hydrant:type']] || 'h')
  : t.emergency === 'suction_point' ? 'saug' : t.emergency === 'water_tank' ? 'tank' : t.emergency === 'fire_water_pond' ? 'teich' : 'h';
function pack(el) {
  const t = el.tags || {};
  return [el.id, +el.lat.toFixed(6), +el.lon.toFixed(6), KIND(t), t['fire_hydrant:diameter'] || t.diameter || '', t.ref || t['fire_hydrant:ref'] || '',
    [t['fire_hydrant:pressure'] && 'Druck ' + t['fire_hydrant:pressure'], t.flow_rate && 'Leistung ' + t.flow_rate, t['water_tank:volume'] || t.volume ? 'Volumen ' + (t['water_tank:volume'] || t.volume) : '',
      t.couplings && 'Kupplungen ' + t.couplings + (t['couplings:type'] ? ' ' + t['couplings:type'] : ''), t.water_source && 'Quelle ' + t.water_source, t.operator, t.note || t.description].filter(Boolean).join(' · ')];
}

// Fehlende Gebiete nachladen; liefert true, wenn neue Daten da sind
let busy = false;
export async function ensure(b) {
  if (busy || navigator.onLine === false) return false;
  const d = load(), now = Date.now();
  const miss = cellsOf(b.s, b.w, b.n, b.e).filter(([i, j]) => !d.cells[ck(i, j)] || now - d.cells[ck(i, j)].t > MAX_AGE);
  if (!miss.length || miss.length > 64) return false;   // zu großer Ausschnitt: erst näher heranzoomen
  const s = Math.min(...miss.map(c => c[0])) * CELL, n = (Math.max(...miss.map(c => c[0])) + 1) * CELL;
  const w = Math.min(...miss.map(c => c[1])) * CELL, e = (Math.max(...miss.map(c => c[1])) + 1) * CELL;
  const q = `[out:json][timeout:25];${SEL}(${s.toFixed(4)},${w.toFixed(4)},${n.toFixed(4)},${e.toFixed(4)});out body;`;
  busy = true;
  try {
    const els = await query(q, 20000);
    if (!els) return false;
    for (const [i, j] of cellsOf(s + 1e-9, w + 1e-9, n - 1e-9, e - 1e-9)) d.cells[ck(i, j)] = { t: now, h: [] };
    for (const el of els) { if (el.lat == null) continue; const c = d.cells[ck(Math.floor(el.lat / CELL), Math.floor(el.lon / CELL))]; if (c) c.h.push(pack(el)); }
    save();
    return true;
  } catch { return false; } finally { busy = false; }
}
// Schnellabfrage nur im Nahbereich des Einsatzorts (kleine Anfrage = schnelle Antwort), läuft vor dem großen Gebiet
// Position auf ca. 200 m gerundet (der Dienst erfährt nicht die genaue Einsatzadresse), Radius entsprechend größer
const NEAR_R = 350, NEAR_GRID = 0.002, nearBusy = new Set();
export async function near(ll) {
  if (!ll || navigator.onLine === false) return false;
  const d = load(); d.near ||= {};
  ll = [Math.round(ll[0] / NEAR_GRID) * NEAR_GRID, Math.round(ll[1] / NEAR_GRID) * NEAR_GRID];
  const k = `${ll[0].toFixed(3)},${ll[1].toFixed(3)}`;
  if (nearBusy.has(k) || (d.near[k] && Date.now() - d.near[k].t < MAX_AGE)) return false;
  const c = d.cells[ck(Math.floor(ll[0] / CELL), Math.floor(ll[1] / CELL))];
  if (c && Date.now() - c.t < MAX_AGE) return false;   // Gebiet schon vollständig da
  nearBusy.add(k);
  try {
    const els = await query(`[out:json][timeout:10];${SEL}(around:${NEAR_R},${ll[0].toFixed(3)},${ll[1].toFixed(3)});out body;`, 8000);
    if (!els) return false;
    d.near[k] = { t: Date.now(), h: els.filter(el => el.lat != null).map(pack) };
    const ks = Object.keys(d.near); if (ks.length > 50) ks.sort((a, b) => d.near[a].t - d.near[b].t).slice(0, ks.length - 50).forEach(x => delete d.near[x]);
    save();
    return true;
  } finally { nearBusy.delete(k); }
}
export function within(b) {
  const d = load(), out = [], seen = new Set();
  const add = h => { if (!seen.has(h[0]) && h[1] >= b.s && h[1] <= b.n && h[2] >= b.w && h[2] <= b.e) { seen.add(h[0]); out.push(h); } };
  for (const [i, j] of cellsOf(b.s, b.w, b.n, b.e)) (d.cells[ck(i, j)]?.h || []).forEach(add);
  for (const v of Object.values(d.near || {})) v.h.forEach(add);
  return out;
}
export const KIND_NAME = { uh: 'Unterflurhydrant', ueh: 'Überflurhydrant', wh: 'Wandhydrant', rohr: 'Steigrohr/Saugrohr', h: 'Hydrant', saug: 'Saugstelle', tank: 'Löschwasserbehälter', teich: 'Löschteich' };
