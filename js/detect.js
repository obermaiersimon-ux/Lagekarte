// Dachfläche innerhalb eines Lassos im Luftbild erkennen.
// Eingabe: RGBA-Pixel (w×h) und Lasso-Maske. Ausgabe: Umriss als Punktliste (Pixel) oder null.

export function detectRoof(rgba, inside, w, h) {
  const N = w * h;
  // Abstand zum Lasso-Rand (Chamfer-Distanztransformation) -> "zentrale" Pixel
  const dist = new Float32Array(N);
  for (let i = 0; i < N; i++) dist[i] = inside[i] ? 1e9 : 0;
  chamfer(dist, w, h);
  let maxD = 0;
  for (let i = 0; i < N; i++) if (dist[i] > maxD) maxD = dist[i];
  if (maxD < 4) return null;

  // Farbmerkmale (vereinfachtes Lab: Helligkeit + zwei Gegenfarben)
  const F = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    F[i * 3] = 0.299 * r + 0.587 * g + 0.114 * b;
    F[i * 3 + 1] = (r - g) * 1.2;
    F[i * 3 + 2] = ((r + g) / 2 - b) * 1.2;
  }
  // schwach geglättete Kopie für die Kantenverfeinerung
  const F1 = F.slice(); blurFeatures(F1, w, h, 1);
  const tex = localStd(F, w, h, 2); // Struktur (z. B. Modulraster von PV-Anlagen)
  // leichte Glättung gegen Dachziegel-Textur
  blurFeatures(F, w, h, 2);

  // k-means (k=4) auf Pixeln im Lasso
  const K = 4, idx = [];
  for (let i = 0; i < N; i += 2) if (inside[i]) idx.push(i);
  if (idx.length < 50) return null;
  const C = [];
  // Startzentren: zentralster Pixel + gleichmäßig verteilte Stichproben
  let ci = 0; for (let i = 0; i < N; i++) if (dist[i] > dist[ci]) ci = i;
  C.push([F[ci * 3], F[ci * 3 + 1], F[ci * 3 + 2]]);
  for (let k = 1; k < K; k++) { const j = idx[Math.floor((k / K) * idx.length)]; C.push([F[j * 3], F[j * 3 + 1], F[j * 3 + 2]]); }
  const lab = new Int8Array(N).fill(-1);
  for (let it = 0; it < 10; it++) {
    const S = C.map(() => [0, 0, 0, 0]);
    for (const i of idx) {
      let bk = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const d = (F[i * 3] - C[k][0]) ** 2 + (F[i * 3 + 1] - C[k][1]) ** 2 + (F[i * 3 + 2] - C[k][2]) ** 2; if (d < bd) { bd = d; bk = k; } }
      lab[i] = bk; const s = S[bk]; s[0] += F[i * 3]; s[1] += F[i * 3 + 1]; s[2] += F[i * 3 + 2]; s[3]++;
    }
    for (let k = 0; k < K; k++) if (S[k][3]) C[k] = [S[k][0] / S[k][3], S[k][1] / S[k][3], S[k][2] / S[k][3]];
  }
  // alle Pixel zuordnen
  for (let i = 0; i < N; i++) {
    if (!inside[i]) continue;
    let bk = 0, bd = Infinity;
    for (let k = 0; k < K; k++) { const d = (F[i * 3] - C[k][0]) ** 2 + (F[i * 3 + 1] - C[k][1]) ** 2 + (F[i * 3 + 2] - C[k][2]) ** 2; if (d < bd) { bd = d; bk = k; } }
    lab[i] = bk;
  }
  // Dach = Gruppe, die im inneren Bereich (Abstand > 45 % des Maximums) am häufigsten vorkommt,
  // bezogen auf ihre Größe am Rand (Umgebung liegt eher am Lasso-Rand)
  const core = new Float64Array(K), rim = new Float64Array(K);
  for (let i = 0; i < N; i++) {
    if (lab[i] < 0) continue;
    if (dist[i] > maxD * 0.45) core[lab[i]]++;
    else if (dist[i] < maxD * 0.15) rim[lab[i]]++;
  }
  let roof = 0, bs = -1;
  for (let k = 0; k < K; k++) { const s = core[k] / (1 + rim[k] * 0.35); if (s > bs) { bs = s; roof = k; } }

  let B = new Uint8Array(N);
  const coreTot = core.reduce((x, y) => x + y, 0) || 1;
  const use = new Uint8Array(K); use[roof] = 1;
  for (let k = 0; k < K; k++) {
    if (k === roof) continue;
    // ähnliche Dachfarbe (Licht-/Schattenseite) oder Gruppe, die klar im Inneren des Lassos liegt
    const d = Math.hypot(C[k][1] - C[roof][1], C[k][2] - C[roof][2]);
    if ((d < 18 && core[k] > rim[k] * 1.5) || (core[k] / coreTot > 0.12 && core[k] > rim[k] * 1.2)) use[k] = 1;
  }
  // Pixel, die nur mangels besserer Gruppe einer Dachgruppe zugeordnet wurden (z. B. Schlagschatten), nicht übernehmen
  const far = (i, c) => (F[i * 3] - c[0]) ** 2 + (F[i * 3 + 1] - c[1]) ** 2 + (F[i * 3 + 2] - c[2]) ** 2 > 32 * 32;
  // dunkle Nebengruppen (Schatten oder schwarze PV) nur über die PV-Erkennung (Modulraster) übernehmen
  for (let k = 0; k < K; k++) if (k !== roof && C[k][0] < 70 && !(C[roof][0] < 95 && C[roof][0] - C[k][0] < 30) && !sameHue(C[k], C[roof])) use[k] = 0;
  for (let i = 0; i < N; i++) B[i] = lab[i] >= 0 && use[lab[i]] && !far(i, C[lab[i]]) ? 1 : 0;
  // PV-Module (dunkel, blaustichig) gehören zum Dach, auch wenn sie eine eigene Farbgruppe bilden
  let pv = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (inside[i] && (isPV(F, i) || (F[i * 3] < 70 && Math.abs(F[i * 3 + 1]) < 12 && F[i * 3 + 2] < 8 && F[i * 3 + 2] > -14 && tex[i] > 14))) pv[i] = 1;
  // nur flächige Modulfelder, keine schmalen Säume an Schattenkanten
  pv = dilate(erode(pv, w, h, 2), w, h, 2);
  if (!isPVc(C[roof])) for (let i = 0; i < N; i++) if (pv[i]) B[i] = 1;
  const r = Math.max(2, Math.round(Math.sqrt(idx.length * 2) / 60));
  B = erode(dilate(B, w, h, r), w, h, r);        // Schließen: Lücken füllen
  const ro = Math.max(2, Math.round(r * 1.5));
  B = dilate(erode(B, w, h, ro), w, h, ro);      // Öffnen: angrenzende Autos, Krümel, dünne Anhängsel weg
  for (let i = 0; i < N; i++) if (!inside[i]) B[i] = 0;

  // größte Komponente, die zentrale Pixel enthält
  const comp = new Int32Array(N).fill(-1);
  let best = -1, bestScore = 0, nc = 0;
  const q = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (!B[s] || comp[s] >= 0) continue;
    let qh = 0, qt = 0, cnt = 0, sc = 0;
    q[qt++] = s; comp[s] = nc;
    while (qh < qt) {
      const i = q[qh++]; cnt++; sc += dist[i];
      const x = i % w, y = (i / w) | 0;
      if (x > 0 && B[i - 1] && comp[i - 1] < 0) { comp[i - 1] = nc; q[qt++] = i - 1; }
      if (x < w - 1 && B[i + 1] && comp[i + 1] < 0) { comp[i + 1] = nc; q[qt++] = i + 1; }
      if (y > 0 && B[i - w] && comp[i - w] < 0) { comp[i - w] = nc; q[qt++] = i - w; }
      if (y < h - 1 && B[i + w] && comp[i + w] < 0) { comp[i + w] = nc; q[qt++] = i + w; }
    }
    if (sc > bestScore) { bestScore = sc; best = nc; }
    nc++;
  }
  if (best < 0) return null;
  const M = new Uint8Array(N);
  let area = 0;
  for (let i = 0; i < N; i++) if (comp[i] === best) { M[i] = 1; area++; }
  // Löcher füllen
  const out = new Uint8Array(N); let qh = 0, qt = 0;
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const i = y * w + x; if (!M[i] && !out[i]) { out[i] = 1; q[qt++] = i; } }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const i = y * w + x; if (!M[i] && !out[i]) { out[i] = 1; q[qt++] = i; } }
  while (qh < qt) {
    const i = q[qh++], x = i % w, y = (i / w) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && !M[j] && !out[j]) { out[j] = 1; q[qt++] = j; }
  }
  for (let i = 0; i < N; i++) if (!out[i] && !M[i]) { M[i] = 1; area++; }
  refineEdge(M, F1, inside, w, h, pv, C.filter((c, k) => !use[k] && !isPVc(c)));
  keepLargest(M, w, h);
  area = 0; for (let i = 0; i < N; i++) area += M[i];

  // Deckt das Ergebnis den Kern des Lassos ab? (sonst fehlt z. B. ein Gebäudeflügel)
  let cTot = 0, cHit = 0;
  for (let i = 0; i < N; i++) if (dist[i] > maxD * 0.5) { cTot++; if (M[i]) cHit++; }
  if (cTot && cHit / cTot < 0.6) return null;
  let lassoArea = 0; for (let i = 0; i < N; i++) if (inside[i]) lassoArea++;
  const ratio = area / lassoArea;
  if (ratio < 0.08 || ratio > 0.97) return null;
  const contour = trace(M, w, h);
  return contour && contour.length > 8 ? { pts: contour, ratio } : null;
}

function keepLargest(M, w, h) {
  const N = w * h, comp = new Int32Array(N).fill(-1), q = new Int32Array(N), size = [];
  for (let s = 0; s < N; s++) {
    if (!M[s] || comp[s] >= 0) continue;
    const c = size.length; let qh = 0, qt = 0; q[qt++] = s; comp[s] = c;
    while (qh < qt) {
      const i = q[qh++], x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < N && M[j] && comp[j] < 0) { comp[j] = c; q[qt++] = j; }
    }
    size.push(qt);
  }
  if (size.length < 2) return;
  const best = size.indexOf(Math.max(...size));
  for (let i = 0; i < N; i++) if (M[i] && comp[i] !== best) M[i] = 0;
}

// Randpixel neu zuordnen: die starke Glättung lässt Mischpixel am Dachrand oft
// in eine eigene Gruppe fallen -> Umriss wäre 1-3 px zu klein.
function localStd(F, w, h, r) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, q = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const v = F[(yy * w + xx) * 3]; s += v; q += v * v; n++;
    }
    out[y * w + x] = Math.sqrt(Math.max(0, q / n - (s / n) ** 2));
  }
  return out;
}
// gleicher Farbton (z. B. Schattenseite eines Ziegeldachs) – nur bei farbigen Dächern aussagekräftig
function sameHue(a, b) {
  const ca = Math.hypot(a[1], a[2]), cb = Math.hypot(b[1], b[2]);
  if (ca < 6 || cb < 10) return false;
  let d = Math.abs(Math.atan2(a[2], a[1]) - Math.atan2(b[2], b[1])); if (d > Math.PI) d = 2 * Math.PI - d;
  return d < 0.6;
}
const isPVc = c => c[0] < 95 && c[2] < -14;
const isPV = (F, i) => F[i * 3] < 95 && F[i * 3 + 2] < -14;

function refineEdge(M, F, inside, w, h, pv, extraBg = []) {
  const N = w * h, inner = erode(M, w, h, 4), outer = dilate(M, w, h, 4);
  const mi = [0, 0, 0, 0], mo = [0, 0, 0, 0];
  for (let i = 0; i < N; i++) {
    const t = inner[i] ? mi : (!outer[i] && inside[i]) ? mo : null;
    if (t) { t[0] += F[i * 3]; t[1] += F[i * 3 + 1]; t[2] += F[i * 3 + 2]; t[3]++; }
  }
  if (mi[3] < 20 || mo[3] < 20) return;
  // Hintergrund nahe am Dach getrennt mitteln (Wiese, Straße, Schatten können verschieden sein)
  const band = dilate(M, w, h, 7), mb = [0, 0, 0, 0];
  for (let i = 0; i < N; i++) if (band[i] && !outer[i] && inside[i]) { mb[0] += F[i * 3]; mb[1] += F[i * 3 + 1]; mb[2] += F[i * 3 + 2]; mb[3]++; }
  const ci = mi.slice(0, 3).map(v => v / mi[3]);
  const bgs = [mo.slice(0, 3).map(v => v / mo[3])];
  if (mb[3] > 20) bgs.push(mb.slice(0, 3).map(v => v / mb[3]));
  // dunkle Gruppen (Schlagschatten) als eigener Hintergrund, Mischfarben am Rand nicht
  const minL = Math.min(ci[0], ...bgs.map(c => c[0])) - 20;
  bgs.push(...extraBg.filter(c => c[0] < minL));
  const d2 = (i, c) => (F[i * 3] - c[0]) ** 2 + (F[i * 3 + 1] - c[1]) ** 2 + (F[i * 3 + 2] - c[2]) ** 2;
  const R = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (inner[i]) { R[i] = 1; continue; }
    if (!outer[i] || !inside[i]) continue;
    const dr = d2(i, ci), db = Math.min(...bgs.map(c => d2(i, c)));
    R[i] = dr < db || (pv && pv[i]) ? 1 : 0;
  }
  // Ausreißer glätten (Mehrheit im 3×3-Fenster), nur im Randband
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (inner[i] || !outer[i]) { M[i] = R[i]; continue; }
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += R[i + dy * w + dx];
    // dunkle Pixel (verschattete Dachseiten) nicht wegnehmen, nur helle/farbige Fremdkörper wie Autos
    M[i] = s >= 5 || (M[i] && F[i * 3] < 75) ? 1 : 0;
  }
}

function chamfer(d, w, h) {
  const a = 1, b = 1.414;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + a);
    if (y > 0) { v = Math.min(v, d[i - w] + a); if (x > 0) v = Math.min(v, d[i - w - 1] + b); if (x < w - 1) v = Math.min(v, d[i - w + 1] + b); }
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) v = Math.min(v, 1);
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + a);
    if (y < h - 1) { v = Math.min(v, d[i + w] + a); if (x < w - 1) v = Math.min(v, d[i + w + 1] + b); if (x > 0) v = Math.min(v, d[i + w - 1] + b); }
    d[i] = v;
  }
}

function blurFeatures(F, w, h, r) {
  const tmp = new Float32Array(F.length);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass ? tmp : F, dst = pass ? F : tmp;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0, n = 0;
        for (let k = -r; k <= r; k++) {
          const xx = pass ? x : x + k, yy = pass ? y + k : y;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s += src[(yy * w + xx) * 3 + c]; n++;
        }
        dst[(y * w + x) * 3 + c] = s / n;
      }
    }
  }
}

function morph(B, w, h, r, isDilate) {
  // separabler Rechteck-Filter
  const T = new Uint8Array(B.length), O = new Uint8Array(B.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = isDilate ? 0 : 1;
    for (let k = -r; k <= r; k++) { const xx = x + k; const b = xx < 0 || xx >= w ? 0 : B[y * w + xx]; if (isDilate ? b : !b) { v = isDilate ? 1 : 0; break; } }
    T[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = isDilate ? 0 : 1;
    for (let k = -r; k <= r; k++) { const yy = y + k; const b = yy < 0 || yy >= h ? 0 : T[yy * w + x]; if (isDilate ? b : !b) { v = isDilate ? 1 : 0; break; } }
    O[y * w + x] = v;
  }
  return O;
}
const dilate = (B, w, h, r) => morph(B, w, h, r, true);
const erode = (B, w, h, r) => morph(B, w, h, r, false);

// Moore-Nachbarschaft-Konturverfolgung
function trace(M, w, h) {
  let s = -1;
  for (let i = 0; i < M.length; i++) if (M[i]) { s = i; break; }
  if (s < 0) return null;
  const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && M[y * w + x];
  let x = s % w, y = (s / w) | 0, d = 7;
  const sx = x, sy = y, pts = [];
  for (let n = 0; n < 200000; n++) {
    pts.push([x + 0.5, y + 0.5]);
    let found = false;
    for (let k = 0; k < 8; k++) {
      const dd = (d + 6 + k) % 8, nx = x + dirs[dd][0], ny = y + dirs[dd][1];
      if (at(nx, ny)) { x = nx; y = ny; d = dd; found = true; break; }
    }
    if (!found || (x === sx && y === sy && pts.length > 2)) break;
  }
  return pts;
}
