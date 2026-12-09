// Räume als wiederverwendbare Variablen.
// Jeder Raum ist ein Element im Grundriss: { id, type: 'room', x, y, nr, name }.
// Die ID bleibt dauerhaft gleich (auch über Mehrgeräte-Sync), Nummer und Name sind änderbar.
// Spätere Anwendungen (z. B. Atemschutzüberwachung, Messprotokoll) lesen die Räume über listRooms()
// oder setzen sie mit resolveRoomVars() in Texte ein: {raum:1.02} -> "1.02 Küche", {raum:1.02.name} -> "Küche".

// Geschoss-Ebene relativ zum EG (EG = 0, 1. OG = 1, KG = -1 …)
export function floorLevel(e, fl) {
  const n = String(fl.name).trim().toUpperCase();
  let m;
  if (n === 'EG') return 0;
  if ((m = n.match(/^(\d+)\.?\s*OG$/))) return +m[1];
  if ((m = n.match(/^(\d+)\.?\s*UG$/))) return -m[1];
  if (n === 'KG' || n === 'UG') return -1;
  const eg = e.floors.findIndex(f => String(f.name).trim().toUpperCase() === 'EG');
  return e.floors.indexOf(fl) - (eg >= 0 ? eg : 0);
}
export function nextRoomNr(e, fl) {
  const lv = floorLevel(e, fl);
  let max = 0;
  for (const it of fl.items) if (it.type === 'room') { const m = String(it.nr).match(/\.(\d+)$/); if (m) max = Math.max(max, +m[1]); }
  return `${lv}.${String(max + 1).padStart(2, '0')}`;
}
export const roomLabel = r => [r.nr, r.name].filter(Boolean).join(' ');

// Alle Räume eines Einsatzes (für andere Anwendungen)
export function listRooms(e, areaFn) {
  const out = [];
  for (const fl of e.floors) for (const it of fl.items) if (it.type === 'room') {
    out.push({ id: it.id, nr: it.nr || '', name: it.name || '', label: roomLabel(it), floor: fl.name, floorId: fl.id,
      level: floorLevel(e, fl), area: areaFn ? areaFn(fl, it) : null, x: it.x, y: it.y,
      search: it.search?.n || 0, searchTimes: it.search?.t || [] });
  }
  return out.sort((a, b) => a.level - b.level || String(a.nr).localeCompare(String(b.nr), 'de', { numeric: true }));
}
// Platzhalter in Texten ersetzen: {raum:<nr oder id>} bzw. {raum:<nr>.name|nr|geschoss|flaeche}
export function resolveRoomVars(text, e, areaFn) {
  const rooms = listRooms(e, areaFn);
  return String(text).replace(/\{raum:([^}]+)\}/g, (all, ref) => {
    const m = ref.match(/^(.*?)(?:\.(name|nr|geschoss|flaeche|label|status))?$/);
    const key = m[1], field = m[2] || 'label';
    const r = rooms.find(x => x.nr === key || x.id === key) || rooms.find(x => x.name.toLowerCase() === key.toLowerCase());
    if (!r) return all;
    return { name: r.name, nr: r.nr, geschoss: r.floor, flaeche: r.area != null ? r.area.toFixed(1).replace('.', ',') + ' m²' : '', label: r.label, status: ['nicht durchsucht', '1× durchsucht', '2× durchsucht'][r.search] }[field];
  });
}

// ---------------------------------------------------------------- Geometrie (Raster)
// Wände werden auf ein 10-cm-Raster gelegt (Türen zählen als geschlossen, kleine Lücken werden überbrückt).
const RES = 0.1, EXTRA = 0.15;
const cache = new WeakMap();
function grid(fl, wallW = 0.24) {
  const sig = JSON.stringify(fl.walls.map(w => [w.a, w.b]));
  const c = cache.get(fl);
  if (c && c.sig === sig) return c;
  const xs = fl.walls.flatMap(w => [w.a[0], w.b[0]]), ys = fl.walls.flatMap(w => [w.a[1], w.b[1]]);
  if (!xs.length) return null;
  const x0 = Math.min(...xs) - 1.5, y0 = Math.min(...ys) - 1.5, x1 = Math.max(...xs) + 1.5, y1 = Math.max(...ys) + 1.5;
  const W = Math.ceil((x1 - x0) / RES), H = Math.ceil((y1 - y0) / RES);
  if (W * H > 4e6) return null;
  const G = new Uint8Array(W * H);
  const r = Math.round((wallW / 2 + EXTRA) / RES);      // Wandhälfte + Spalt-Überbrückung (~0,3 m Lücken)
  for (const w of fl.walls) {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), n = Math.max(1, Math.ceil(L / (RES / 2)));
    for (let k = 0; k <= n; k++) {
      const cx = Math.round((w.a[0] + (w.b[0] - w.a[0]) * k / n - x0) / RES), cy = Math.round((w.a[1] + (w.b[1] - w.a[1]) * k / n - y0) / RES);
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = cx + dx, y = cy + dy; if (x >= 0 && y >= 0 && x < W && y < H) G[y * W + x] = 1;
      }
    }
  }
  // Außenbereich fluten
  const out = new Uint8Array(W * H), q = new Int32Array(W * H); let qh = 0, qt = 0;
  const push = i => { if (!G[i] && !out[i]) { out[i] = 1; q[qt++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (qh < qt) { const i = q[qh++], x = i % W; if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < W * (H - 1)) push(i + W); }
  const res = { sig, x0, y0, W, H, G, out, r, wallW, areas: new Map() };
  cache.set(fl, res);
  return res;
}
const cell = (g, x, y) => { const cx = Math.round((x - g.x0) / RES), cy = Math.round((y - g.y0) / RES); return cx >= 0 && cy >= 0 && cx < g.W && cy < g.H ? cy * g.W + cx : -1; };

// Außenwände: auf mindestens einer Seite liegt der Außenbereich
export function outerWallIds(fl) {
  const g = grid(fl); if (!g) return new Set();
  const ids = new Set();
  for (const w of fl.walls) {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); if (L < 0.05) continue;
    const u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L], n = [-u[1], u[0]];
    let hits = 0, tot = 0;
    for (let t = 0.1; t <= 0.9; t += 0.1) {
      const p = [w.a[0] + u[0] * L * t, w.a[1] + u[1] * L * t];
      for (const s of [1, -1]) {
        const i = cell(g, p[0] + n[0] * s * 0.5, p[1] + n[1] * s * 0.5);
        tot++; if (i < 0 || g.out[i]) { hits++; break; }
      }
    }
    if (hits >= 5) ids.add(w.id);
  }
  return ids;
}

// Raumbereich: von der Raum-Beschriftung aus bis zu den Wänden fluten.
// Ergebnis: Netto-Fläche (≈ Wandinnenseite), Zellmenge und SVG-Pfad zum Einfärben.
// Raum als gezeichnetes Rechteck/Vieleck (z. B. auf einem Feuerwehrplan ohne Wände): it.poly
const inPoly = (x, y, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
function polyRegion(it) {
  const P = it.poly; let a = 0;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) a += (P[j][0] + P[i][0]) * (P[j][1] - P[i][1]);
  return { area: Math.abs(a / 2), seen: null, path: 'M' + P.map(q => `${+q[0].toFixed(2)} ${+q[1].toFixed(2)}`).join('L') + 'Z' };
}
export function roomRegion(fl, it) {
  if (it.poly?.length > 2) return polyRegion(it);
  const g = grid(fl); if (!g) return null;
  const k = `${it.x.toFixed(2)},${it.y.toFixed(2)}`;
  if (g.areas.has(k)) return g.areas.get(k);
  let s = cell(g, it.x, it.y), res = null;
  if (s >= 0 && !g.out[s]) {
    if (g.G[s]) { // Beschriftung liegt auf einer Wand: nächstes freies Feld suchen
      s = -1;
      for (let r = 1; r < 6 && s < 0; r++) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) { const i = cell(g, it.x + dx * RES, it.y + dy * RES); if (i >= 0 && !g.G[i] && !g.out[i]) { s = i; break; } }
    }
    if (s >= 0) {
      const seen = new Uint8Array(g.W * g.H), q = [s]; seen[s] = 1; let n = 0, edge = 0, leak = false;
      while (q.length) {
        const i = q.pop(); n++;
        if (g.out[i]) { leak = true; break; }
        const x = i % g.W;
        let wallNb = false;
        for (const j of [x > 0 ? i - 1 : -1, x < g.W - 1 ? i + 1 : -1, i - g.W, i + g.W]) {
          if (j < 0 || j >= g.W * g.H) continue;
          if (g.G[j]) wallNb = true; else if (!seen[j]) { seen[j] = 1; q.push(j); }
        }
        if (wallNb) edge++;
      }
      if (!leak) {
        // Das Raster schließt zusätzlich einen Saum vor jeder Wand aus -> wieder addieren (Netto-Grundfläche)
        const area = n * RES * RES + edge * RES * (g.r * RES - g.wallW / 2 + RES / 2);
        // Zum Einfärben bis an die Wand erweitern (Wände werden darüber gezeichnet)
        const d = Math.max(1, g.r - 1), M = new Uint8Array(g.W * g.H);
        for (let i = 0; i < seen.length; i++) if (seen[i]) {
          const x = i % g.W, y = (i / g.W) | 0;
          for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < g.W && yy < g.H && !g.out[yy * g.W + xx]) M[yy * g.W + xx] = 1; }
        }
        let path = '';
        for (let y = 0; y < g.H; y++) {
          let x = 0;
          while (x < g.W) {
            if (!M[y * g.W + x]) { x++; continue; }
            const a = x; while (x < g.W && M[y * g.W + x]) x++;
            path += `M${+(g.x0 + (a - 0.5) * RES).toFixed(2)} ${+(g.y0 + (y - 0.5) * RES).toFixed(2)}h${+((x - a) * RES).toFixed(2)}v${RES + 0.005}h${-((x - a) * RES).toFixed(2)}z`;
          }
        }
        res = { area, seen, path };
      }
    }
  }
  g.areas.set(k, res);
  return res;
}
export const roomArea = (fl, it) => roomRegion(fl, it)?.area ?? null;
// Welcher Raum liegt an dieser Stelle?
export function roomAt(fl, x, y) {
  for (const it of fl.items) if (it.type === 'room' && it.poly?.length > 2 && inPoly(x, y, it.poly)) return it;
  const g = grid(fl); if (!g) return null;
  const i = cell(g, x, y); if (i < 0) return null;
  for (const it of fl.items) if (it.type === 'room' && !it.poly) { const r = roomRegion(fl, it); if (r && r.seen[i]) return it; }
  return null;
}
// Durchsuchung: 0 = nicht, 1 = einmal, 2 = zweimal durchsucht
export const SEARCH = [
  { n: 0, name: 'nicht durchsucht', short: 'offen', fill: '#e30613', op: 0.10, mark: '' },
  { n: 1, name: '1× durchsucht', short: '1×', fill: '#f59e0b', op: 0.22, mark: '/' },
  { n: 2, name: '2× durchsucht', short: '2×', fill: '#16a34a', op: 0.22, mark: 'X' },
];
