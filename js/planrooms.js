// Raumerkennung auf einem Feuerwehrplan (Bild als Grundriss-Hintergrund):
// Von der angetippten Stelle aus wird bis zu den dunklen Linien des Plans geflutet,
// kleine Lücken (Türanschläge, Linienenden) werden überbrückt, der Umriss wird als Vieleck zurückgegeben.
import { loadImage, rdp } from './util.js';

const cache = new Map();   // src -> { W, H, dark }
async function raster(bg) {
  if (cache.has(bg.src)) return cache.get(bg.src);
  const img = await loadImage(bg.src);
  const W = img.naturalWidth, H = img.naturalHeight;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.drawImage(img, 0, 0);
  const d = cx.getImageData(0, 0, W, H).data, dark = new Uint8Array(W * H);
  for (let i = 0, j = 0; j < dark.length; i += 4, j++) {
    const r = d[i], g = d[i + 1], b = d[i + 2], lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // Linien: dunkel; farbige Flächen (Grau, Orange, Gelb …) sind kein Hindernis
    dark[j] = lum < 120 || (lum < 150 && Math.max(r, g, b) - Math.min(r, g, b) < 40) ? 1 : 0;
  }
  const res = { W, H, dark, grown: new Map() };
  if (cache.size > 4) cache.delete(cache.keys().next().value);
  cache.set(bg.src, res);
  return res;
}
// Quadratische Dilatation (getrennt nach Zeilen/Spalten)
function dilate(src, W, H, r) {
  if (r < 1) return src;
  const tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let cnt = 0; const o = y * W;
    for (let x = 0; x < Math.min(r, W); x++) cnt += src[o + x];
    for (let x = 0; x < W; x++) {
      if (x + r < W) cnt += src[o + x + r];
      if (x - r - 1 >= 0) cnt -= src[o + x - r - 1];
      tmp[o + x] = cnt > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < W; x++) {
    let cnt = 0;
    for (let y = 0; y < Math.min(r, H); y++) cnt += tmp[y * W + x];
    for (let y = 0; y < H; y++) {
      if (y + r < H) cnt += tmp[(y + r) * W + x];
      if (y - r - 1 >= 0) cnt -= tmp[(y - r - 1) * W + x];
      out[y * W + x] = cnt > 0 ? 1 : 0;
    }
  }
  return out;
}
// Äußerer Umriss einer Pixelmenge (Moore-Nachbarschaft)
const D8 = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
function trace(M, W, H, s) {
  const inM = (x, y) => x >= 0 && y >= 0 && x < W && y < H && M[y * W + x];
  const sx = s % W, sy = (s / W) | 0, pts = [[sx, sy]];
  let x = sx, y = sy, b = 4;
  for (let n = 0; n < 4 * (W + H) * 8; n++) {
    let found = -1;
    for (let k = 1; k <= 8; k++) { const d = (b + k) % 8; if (inM(x + D8[d][0], y + D8[d][1])) { found = d; break; } }
    if (found < 0) break;
    const px = x + D8[(found + 7) % 8][0], py = y + D8[(found + 7) % 8][1];
    x += D8[found][0]; y += D8[found][1];
    b = D8.findIndex(v => v[0] === px - x && v[1] === py - y); if (b < 0) b = (found + 4) % 8;
    if (x === sx && y === sy) break;
    pts.push([x, y]);
  }
  return pts;
}

export async function detectRoom(bg, wx, wy) {
  const R = await raster(bg), { W, H } = R;
  const pxm = W / bg.w;                                   // Pixel je Meter
  const px = Math.round((wx - bg.x) * pxm), py = Math.round((wy - bg.y) * H / bg.h);
  if (px < 0 || py < 0 || px >= W || py >= H) return { error: 'Außerhalb des Plans' };
  const r = Math.max(1, Math.min(6, Math.round(0.18 * pxm)));   // Lücken bis ca. 0,35 m schließen
  let bar = R.grown.get(r); if (!bar) { bar = dilate(R.dark, W, H, r); R.grown.set(r, bar); }
  let s = py * W + px;
  if (bar[s]) { // auf einer Linie getippt: nächstes freies Pixel
    s = -1;
    for (let k = 1; k < 4 * r && s < 0; k++) for (const [dx, dy] of D8) { const x = px + dx * k, y = py + dy * k; if (x >= 0 && y >= 0 && x < W && y < H && !bar[y * W + x]) { s = y * W + x; break; } }
    if (s < 0) return { error: 'Bitte in den Raum tippen, nicht auf eine Linie' };
  }
  const seen = new Uint8Array(W * H), q = new Int32Array(W * H); let qh = 0, qt = 0, n = 0;
  const limit = W * H * 0.25;
  seen[s] = 1; q[qt++] = s;
  while (qh < qt) {
    const i = q[qh++], x = i % W; n++;
    if (x === 0 || x === W - 1 || i < W || i >= W * (H - 1) || n > limit) return { error: 'Raum ist nicht geschlossen (Linien im Plan haben Lücken) – Rechteck über den Raum ziehen' };
    for (const j of [i - 1, i + 1, i - W, i + W]) if (!bar[j] && !seen[j]) { seen[j] = 1; q[qt++] = j; }
  }
  if (n / (pxm * pxm) < 0.5) return { error: 'Fläche zu klein – bitte weiter in die Raummitte tippen' };
  const M = dilate(seen, W, H, r);                        // wieder bis an die Linie erweitern
  let first = -1; for (let i = 0; i < M.length; i++) if (M[i]) { first = i; break; }
  const outline = rdp(trace(M, W, H, first), 1.6);
  if (outline.length < 3) return { error: 'Umriss nicht erkannt' };
  const poly = outline.map(([x, y]) => [+(bg.x + x / pxm).toFixed(3), +(bg.y + y * bg.h / H).toFixed(3)]);
  return { poly };
}
