// Alarmfax per Foto: Texterkennung (Tesseract, läuft komplett offline auf dem Gerät) und Auswertung
// des Leitstellen-Faxlayouts (FoxWare/ELDIS, z. B. ILS Würzburg/Erding). Bild und Text werden nicht gespeichert.

// ---------------------------------------------------------------- Auswertung (auch ohne DOM testbar)
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
function sim(a, b) {   // Ähnlichkeit 0..1 (Levenshtein), tolerant gegenüber Lesefehlern
  if (!a || !b) return 0;
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - d[m][n] / Math.max(m, n);
}
const SECTIONS = { MITTEILER: 'mitteiler', EINSATZORT: 'ort', EINSATZGRUND: 'grund', EINSATZMITTEL: 'mittel', BEMERKUNG: 'bemerkung', TEXTBAUSTEINE: 'text', ENDEFAX: 'ende' };
const LABELS = [
  ['absender', 'ABSENDER'], ['fax', 'FAX'], ['termin', 'TERMIN'], ['nr', 'EINSATZNUMMER'], ['name', 'NAME'], ['ruf', 'RUFNUMMER'],
  ['strasse', 'STRASSE'], ['abschnitt', 'ABSCHNITT'], ['ort', 'ORT'], ['objekt', 'OBJEKT'], ['station', 'STATION'],
  ['schlagwort', 'SCHLAGW'], ['stichwort', 'STICHWORT'], ['prio', 'PRIO'],
  ['koord', 'KOORDINATEN'], ['hausnr', 'HAUSNR'], ['einsatz', 'EINSATZ'], ['alarmiert', 'ALARMIERT'],
];
const DT = /\d{1,2}[.,]\d{1,2}[.,]\d{2,4}\s+\d{1,2}[:.]\d{2}/;
function sectionOf(line) {
  if (/:\s/.test(line) && !/[-–—_=]{4,}/.test(line)) return null;
  // Überschrift: ein langes Wort in Großbuchstaben, umgeben von Strichen (die oft als m, +, e … gelesen werden)
  const words = [...(line.match(/[A-ZÄÖÜ]{2,}(?:\s?[A-ZÄÖÜ]{2,})?/g) || []), ...(line.match(/[A-ZÄÖÜ]{2,}/g) || [])].map(norm).filter(w => w.length >= 6 && w.length <= 15);
  const rest = line.replace(/[A-ZÄÖÜ]{2,}/g, '').replace(/[^a-zäöüß]/g, '');
  if (!words.length) return null;
  let best = null, bs = 0;
  for (const w of words) for (const [k, v] of Object.entries(SECTIONS)) { const s = sim(w, k); if (s > bs) { bs = s; best = v; } }
  return bs >= (rest.length > 6 ? 0.8 : 0.62) ? best : null;
}
// "Bezeichnung : Wert" – Trennzeichen wird oft als ı, 1, |, ! oder ; gelesen
function splitLabel(line) {
  // Lesefehler in der Bezeichnung: „0rt“, „Stra8e“, „5traße“ – nur im vorderen Teil vor dem Trenner korrigieren
  const c = line.match(/^([0-9A-Za-zÄÖÜäöüß.\- ]{2,18}?)(\s*[:;|ı!]|\s*[.,](?=\s{2,}))/);
  if (c && /\d/.test(c[1]) && /[A-Za-z]{2}/.test(c[1])) line = c[1].replace(/0/g, 'O').replace(/8/g, 'ß').replace(/5/g, 'S').replace(/1/g, 'l') + ':' + line.slice(c[0].length);
  else if (c && /[.,]$/.test(c[2])) line = c[1] + ':' + line.slice(c[0].length);
  const m = line.match(/^([A-Za-zÄÖÜäöüß.\- /]{3,18}?)(?:\s*[:;|ı!1]|\s+3)\s+(.*)$/) || line.match(/^([A-Za-zÄÖÜäöüß.\- ]{2,18}?)\s*[:;]()$/) || line.match(/^([A-Za-zÄÖÜäöüß.\-]{3,16})\s{2,}(.*)$/);
  if (!m) return null;
  const key = norm(m[1]); let best = null, bs = 0;
  for (const [k, l] of LABELS) { const s = Math.max(sim(key, l), key.length >= 4 && l.startsWith(key) ? 0.9 : 0); if (s > bs) { bs = s; best = k; } }
  return bs >= 0.6 ? [best, m[2].trim()] : null;
}
// Leeres Feld: als Wert wurde nur die nächste Bezeichnung gelesen (z. B. „Straße:   Haus-Nr.:“)
const onlyLabel = v => /^[A-Za-zÄÖÜäöüß.\- ]{3,16}[:;|ı!]?$/.test(v.trim()) && LABELS.some(([, l]) => sim(norm(v), l) >= 0.75 || (norm(v).length >= 4 && l.startsWith(norm(v))));
// Zeilen, die nicht zum Fax gehören (Browser-/Statusleiste auf Handy-Screenshots, Fax-Rauschen)
const junk = l => { const t = l.replace(/\s/g, ''); return !t || /(www\.|https?:|\.(de|com|bayern|net)\b)/i.test(l) || (t.match(/[A-Za-zÄÖÜäöüß0-9]/g) || []).length / t.length < 0.7; };
const clean = s => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:;|ı.,-]+|[\s:;|ı,-]+$/g, '').trim();

export function parseAlarmFax(text) {
  const out = { nr: '', schlagwort: '', stichwort: '', strasse: '', ort: '', objekt: '', mitteiler: '', einsatzmittel: '', bemerkung: '', prio: '' };
  let sec = 'kopf', mittel = [], bem = [], koord = [], kNext = false, fbOrt = '', fbStr = '';
  let pending = [], hnr = '';
  const phone = t => /^[+\d][\d\s/()-]{5,}$/.test(t);
  const fits = (k, t) => ({
    fax: phone(t), ruf: phone(t), nr: /^[A-Z]{1,3}\s?\d/.test(t) && !phone(t), einsatz: /^[A-Z]{1,3}\s?\d/.test(t) && !phone(t),
    termin: /\d{1,2}\.\d{1,2}\.\d{2,4}/.test(t), ort: /\b\d{5}\b/.test(t), prio: /^\D{0,2}[1-3]\b/.test(t) && t.length < 8,
    hausnr: /^\d{1,4}\s?[a-z]?(\s?[-/]\s?\d{1,4})?$/i.test(t), strasse: !/\b\d{5}\b/.test(t) && !phone(t), name: !phone(t),
    koord: /\d{5}/.test(t), schlagwort: !phone(t),
  })[k] ?? true;
  function assign(k, v) {
    if (k === 'koord') { koord.push(v); kNext = true; }
    else if ((k === 'nr' || k === 'einsatz') && !/wird vom|erzeugt/i.test(v)) out.nr ||= v;
    else if (k === 'hausnr') hnr ||= v;
    else if (k === 'name' && (sec === 'mittel' || (sec !== 'mitteiler' && /\d{1,3}\s*\/\s*\d{1,2}/.test(v)))) mittel.push(clean(v).replace(/\s*\/\s*/g, '/'));
    else if (k === 'strasse') {
      v = v.replace(/\s+Haus[-\s]?N\S*\s*$/i, '');   // leere Haus-Nr.
      const h = v.match(/^(.*?)\s+Haus[^:;|ı!]*[:;|ı!]\s*(.*)$/i) || v.match(/^(.*?)\s+Haus\S*\s+(.*)$/i);
      out.strasse ||= h ? clean(h[1] + ' ' + h[2]) : v;
    } else if (k === 'ort') {
      const m = v.match(/(\d{5})\s+(.+)/); let o = m ? m[1] + ' ' + m[2] : v;
      const p = o.split(/\s+[-–]\s+/); if (p.length === 2 && sim(norm(p[0].replace(/^\d+/, '')), norm(p[1])) > 0.7) o = p[0];
      out.ort ||= clean(o);
    } else if (k === 'objekt') out.objekt ||= v;
    else if (k === 'schlagwort') out.schlagwort ||= v.includes('#') ? v.slice(v.indexOf('#')) : v;
    else if (k === 'stichwort') out.stichwort ||= v;
    else if (k === 'prio') out.prio ||= (v.match(/^\D{0,2}?([123])\b/) || ['', ''])[1];
    else if (k === 'name' && (sec === 'mitteiler' || (sec === 'kopf' && /ruf/i.test(v)))) { const r = v.split(/\s*Ruf\S*\s*[:;|ı!]?\s*/i).map(clean).filter(Boolean); out.mitteiler ||= r.join(', '); }
    else if (k === 'ruf' && sec === 'mitteiler' && out.mitteiler && !/\d{4}/.test(out.mitteiler)) out.mitteiler += ', ' + v;
  }
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, ''); if (!line.trim()) continue;
    const s = sectionOf(line.trim()); if (s) { sec = s; kNext = false; pending = []; continue; }
    // Koordinaten können in der nächsten Zeile weitergehen (z. B. „Y: 5.356.301,24“)
    if (kNext) { kNext = false; if (/^\s*[XYRHNE]?\s*[:;]?\s*[\d.,\s]{6,}$/i.test(line) || /^\s*(Y|H|N|Hochwert|Nord)/i.test(line)) { koord.push(line.trim()); continue; } }
    // Einsatzmittel: Zeilen mit Funkrufname und Alarmierungszeit (auch wenn die Überschrift nicht erkannt wurde)
    const dt = line.match(DT);
    if (dt && (sec === 'mittel' || /\d{1,3}\s*\/\s*\d{1,2}/.test(line) || /^[A-ZÄÖÜ0-9]{1,3}\s?-\s?[A-ZÄÖÜ]{1,2}\s/.test(line.trim())) && !/termin/i.test(line)) {
      const name = clean(line.slice(0, dt.index).replace(/[:;|ı]\s*$/, ''));
      if (name && !/^(name|alarm|gef|ger)/i.test(name)) { mittel.push(name.replace(/\s*\/\s*/g, '/')); continue; }
    }
    const kv = splitLabel(line.trim());
    // Ort ohne lesbare Bezeichnung: Postleitzahl + Ortsname (nicht im Kopf/Mitteiler, keine Telefonnummer)
    const plz = !kv && sec !== 'kopf' && sec !== 'mitteiler' && line.match(/\b([0-9]{5})\s+([A-ZÄÖÜ][a-zäöüß]{2,}[^,;]*)/);
    if (plz && !fbOrt) fbOrt = clean(plz[1] + ' ' + plz[2].split(/\s+[-–]\s+/)[0]);
    if (!kv && sec === 'ort' && !fbStr && /(stra(ß|ss|b)e|str\.|weg|platz|gasse|ring|allee|\bSt\s?\d)/i.test(line) && !plz) fbStr = clean(line.replace(/^\S{0,9}\s*[:;.,]?\s+/, '').replace(/\s+Haus\S*\s*[:;|ı!.,]?\s*/i, ' '));
    if (sec === 'bemerkung' && !kv) { if (!junk(line)) bem.push(line.trim()); continue; }
    if (!kv) {
      const t = clean(line);
      // Wert ohne Bezeichnung: gehört zu einer leeren Bezeichnung darüber (Bezeichnungen und Werte als getrennte Spalten gelesen)
      if (pending.length && t && !junk(line) && !/^[:;]/.test(t)) {
        const i = pending.findIndex(k => fits(k, t));
        if (i >= 0) { assign(pending.splice(i, 1)[0], t); continue; }
      }
      // Einsatzmittel ohne Uhrzeit in derselben Zeile (Zeit steht darunter)
      if (sec === 'mittel' && /[A-Za-zÄÖÜäöü]{2}/.test(t) && !/^[:;]/.test(t) && (/\d{1,3}\s*\/\s*\d{1,2}/.test(t) || /^[A-ZÄÖÜ0-9]{1,3}\s?-\s?[A-ZÄÖÜ]/.test(t)))
        mittel.push(clean(t.replace(/\s*[:;]\s*\d.*$/, '')).replace(/\s*\/\s*/g, '/'));
      continue;
    }
    const [k, v0] = kv; const v = clean(v0);
    if (!v || onlyLabel(v)) { if (!['alarmiert', 'abschnitt', 'station'].includes(k)) pending.push(k); continue; }
    assign(k, v);
  }
  // Stichwort aus dem Schlagwort (#B1710#… → B 3 lässt sich nicht ableiten; Kurzform „B 3“ steht oft vorne)
  if (!out.stichwort) { const m = out.schlagwort.match(/^([A-Z]{1,4}\s?\d{1,2})\b/); if (m) out.stichwort = m[1]; }
  out.einsatzmittel = [...new Set(mittel)].join(', ');
  out.bemerkung = bem.join(' ');
  out.ort ||= fbOrt; out.strasse ||= fbStr;
  if (hnr && out.strasse && !/\d/.test(out.strasse)) out.strasse += ' ' + hnr;
  if (koord.length) { out.koordText = clean(koord.join(' ')); out.koord = parseKoord(out.koordText); }
  return out;
}

// ---------------------------------------------------------------- Koordinaten aus dem Fax (Gauß-Krüger, UTM, Grad)
const RAD = Math.PI / 180;
// Inverse transversale Mercator-Projektion (Reihenentwicklung, cm-genau im Gebrauchsbereich)
function tmInv(E, N, a, f, lon0, k0, FE) {
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2), x = (E - FE) / k0;
  const M = N / k0, mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const C1 = ep2 * Math.cos(p1) ** 2, T1 = Math.tan(p1) ** 2, N1 = a / Math.sqrt(1 - e2 * Math.sin(p1) ** 2);
  const R1 = a * (1 - e2) / (1 - e2 * Math.sin(p1) ** 2) ** 1.5, D = x / N1;
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(p1);
  return [lat / RAD, lon0 + lon / RAD];
}
// DHDN (Bessel) → WGS84, 7-Parameter für Deutschland (EPSG 1777), Genauigkeit ca. 3 m
function dhdnToWgs([lat, lon]) {
  const a = 6377397.155, f = 1 / 299.1528128, e2 = f * (2 - f), p = lat * RAD, l = lon * RAD;
  const Nn = a / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const X = Nn * Math.cos(p) * Math.cos(l), Y = Nn * Math.cos(p) * Math.sin(l), Z = Nn * (1 - e2) * Math.sin(p);
  const s = 1 + 6.7e-6, as = RAD / 3600, rx = 0.202 * as, ry = 0.045 * as, rz = -2.455 * as;
  const X2 = 598.1 + s * (X - rz * Y + ry * Z), Y2 = 73.7 + s * (rz * X + Y - rx * Z), Z2 = 418.2 + s * (-ry * X + rx * Y + Z);
  const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), P = Math.hypot(X2, Y2);
  let la = Math.atan2(Z2, P * (1 - E2));
  for (let i = 0; i < 6; i++) { const n = A / Math.sqrt(1 - E2 * Math.sin(la) ** 2); la = Math.atan2(Z2 + E2 * n * Math.sin(la), P); }
  return [la / RAD, Math.atan2(Y2, X2) / RAD];
}
const inDE = ([la, lo]) => la > 47 && la < 55.2 && lo > 5.5 && lo < 15.5;
// Zahl aus OCR-Text: „4.509.745,59“, „4509745.59“, „48,34451“
function num(s) {
  s = s.replace(/[oO]/g, '0').replace(/[lI|]/g, '1').replace(/\s/g, '');
  if (/^\d{1,3}([.,]\d{3}){2,}([.,]\d{1,3})?$/.test(s)) { const m = s.match(/^(.*?)([.,]\d{1,3})?$/); const dec = m[2] && !/^[.,]\d{3}$/.test(m[2]) ? m[2] : ''; return parseFloat((dec ? s.slice(0, -dec.length) : s).replace(/[.,]/g, '') + (dec ? '.' + dec.slice(1) : '')); }
  return parseFloat(s.replace(',', '.'));
}
export function parseKoord(text) {
  const t = String(text || '');
  const nums = (t.match(/\d[\d.,]*\d|\d/g) || []).map(num).filter(n => isFinite(n));
  // Grad (Dezimal): Breite 47–55, Länge 5–15
  const dec = nums.filter(n => n % 1 !== 0 && n > 5 && n < 56);
  if (dec.length >= 2) {
    let [a, b] = dec; if (a < b) [a, b] = [b, a];
    if (inDE([a, b])) return { lat: a, lng: b, src: 'Grad' };
  }
  const big = nums.filter(n => n >= 100000);
  const r = big.find(n => n >= 2.5e6 && n < 5.9e6 && n < 5.2e6), h = big.find(n => n >= 5.2e6 && n < 6.2e6);
  // Gauß-Krüger: Rechtswert 7-stellig mit Streifenkennziffer (2–5), Hochwert 53…61 Mio.
  if (r && h) {
    const z = Math.floor(r / 1e6), g = dhdnToWgs(tmInv(r, h, 6377397.155, 1 / 299.1528128, z * 3, 1, z * 1e6 + 500000));
    if (inDE(g)) return { lat: g[0], lng: g[1], src: 'Gauß-Krüger' };
  }
  // UTM: Ostwert 6-stellig (ggf. mit Zone davor, z. B. 32U / 32 691234), Nordwert 7-stellig
  const e = big.find(n => n >= 160000 && n < 840000), nN = h;
  if (e && nN) {
    const zm = t.match(/\b(3[123])\s*[A-Z]?\b/) || t.match(/\b(3[123])(?=[UTV ])/);
    const zones = zm ? [+zm[1]] : [32, 33];
    for (const z of zones) { const g = tmInv(e, nN, 6378137, 1 / 298.257222101, z * 6 - 183, 0.9996, 500000); if (inDE(g)) return { lat: g[0], lng: g[1], src: 'UTM ' + z }; }
  }
  return null;
}

// ---------------------------------------------------------------- Texterkennung
let worker = null;
const base = new URL('../vendor/tesseract/', import.meta.url).href;
async function getWorker(progress) {
  if (worker) return worker;
  const T = (await import('../vendor/tesseract/tesseract.esm.min.js')).default;
  worker = await T.createWorker('deu', 1, {
    workerPath: base + 'worker.min.js', corePath: base + 'core/', langPath: base + 'lang/', gzip: true,
    workerBlobURL: false, logger: m => progress?.(m),
  });
  await worker.setParameters({ preserve_interword_spaces: '1' });
  return worker;
}
// Foto aufbereiten: verkleinern/vergrößern auf ~2200 px Breite, Graustufen, Kontrast
// Papier im Foto finden: größte helle, farbarme Fläche; liefert Ausschnitt und Maske (Zeilenspannen) oder null
function findPaper(full) {
  const gw = 160, gh = Math.max(8, Math.round(full.height * gw / full.width));
  const c = document.createElement('canvas'); c.width = gw; c.height = gh;
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(full, 0, 0, gw, gh);
  const d = x.getImageData(0, 0, gw, gh).data, n = gw * gh, L = new Float32Array(n), Sa = new Float32Array(n);
  for (let i = 0; i < n; i++) { const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); L[i] = 0.299 * r + 0.587 * g + 0.114 * b; Sa[i] = mx ? (mx - mn) / mx : 0; }
  const sorted = Float32Array.from(L).sort(), top = sorted[Math.floor(n * 0.97)], thr = top * 0.72;
  const ok = new Uint8Array(n); for (let i = 0; i < n; i++) ok[i] = L[i] >= thr && Sa[i] < 0.28 ? 1 : 0;
  // Buchstaben im Papier sind bei dieser Auflösung nur graue Flecken: kleine Lücken schließen
  const lab = new Int32Array(n).fill(-1); let best = -1, bestN = 0, id = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (!ok[s0] || lab[s0] >= 0) continue;
    const st = [s0]; lab[s0] = id; let cnt = 0;
    while (st.length) { const p = st.pop(); cnt++; const px = p % gw, py = (p / gw) | 0;
      for (const q of [px > 0 ? p - 1 : -1, px < gw - 1 ? p + 1 : -1, py > 0 ? p - gw : -1, py < gh - 1 ? p + gw : -1]) if (q >= 0 && ok[q] && lab[q] < 0) { lab[q] = id; st.push(q); } }
    if (cnt > bestN) { bestN = cnt; best = id; } id++;
  }
  if (bestN < n * 0.08 || bestN > n * 0.9) return null;   // kein klares Blatt oder Blatt füllt ohnehin das Bild
  const L0 = new Int32Array(gh).fill(gw), R0 = new Int32Array(gh).fill(-1);
  let x0 = gw, x1 = -1, y0 = gh, y1 = -1;
  for (let i = 0; i < n; i++) if (lab[i] === best) { const px = i % gw, py = (i / gw) | 0; L0[py] = Math.min(L0[py], px); R0[py] = Math.max(R0[py], px); x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
  if ((x1 - x0) * (y1 - y0) > n * 0.92) return null;
  const sc = full.width / gw, m = 1;   // eine Rasterzelle Rand
  const R = { x: Math.max(0, (x0 - m) * sc), y: Math.max(0, (y0 - m) * sc) };
  R.w = Math.min(full.width, (x1 + 1 + m) * sc) - R.x; R.h = Math.min(full.height, (y1 + 1 + m) * sc) - R.y;
  R.inside = (fx, fy) => { const py = Math.min(gh - 1, Math.max(0, (fy / sc) | 0)), px = fx / sc;
    for (let j = Math.max(0, py - 1); j <= Math.min(gh - 1, py + 1); j++) if (R0[j] >= 0 && px >= L0[j] - 1 && px <= R0[j] + 2) return true; return false; };
  return R;
}
async function prepare(file, soft = false, rot = 0) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(async () => {
    const url = URL.createObjectURL(file);
    try { return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }); } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  });
  // rot: Bild drehen (falls die Kamera die Ausrichtung nicht mitliefert oder das Fax quer fotografiert wurde)
  const side = rot % 180 !== 0, k0 = Math.min(1, 4000 / Math.max(bmp.width, bmp.height));
  const full = document.createElement('canvas'); full.width = Math.round((side ? bmp.height : bmp.width) * k0); full.height = Math.round((side ? bmp.width : bmp.height) * k0);
  const fx = full.getContext('2d', { willReadFrequently: true }); fx.imageSmoothingQuality = 'high';
  fx.translate(full.width / 2, full.height / 2); fx.rotate(rot * Math.PI / 180);
  const dw = side ? full.height : full.width, dh = side ? full.width : full.height;
  fx.drawImage(bmp, -dw / 2, -dh / 2, dw, dh); fx.setTransform(1, 0, 0, 1, 0, 0);
  // Nur das Papier lesen: Tisch (Holzmaserung), Hülle, Hintergrund werden sonst als Buchstabensalat gelesen
  const pap = findPaper(full), R = pap || { x: 0, y: 0, w: full.width, h: full.height };
  const k = Math.min(3, (soft ? 1500 : 2200) / R.w);
  const cv = document.createElement('canvas'); cv.width = Math.round(R.w * k); cv.height = Math.round(R.h * k);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high'; cx.drawImage(full, R.x, R.y, R.w, R.h, 0, 0, cv.width, cv.height);
  // Schatten und ungleichmäßige Beleuchtung ausgleichen: Helligkeit durch den örtlichen Papierton teilen
  const bw = Math.max(8, Math.round(cv.width / 40)), bh = Math.max(8, Math.round(cv.height / 40));
  const sm = document.createElement('canvas'); sm.width = bw; sm.height = bh;
  const sx = sm.getContext('2d', { willReadFrequently: true }); sx.imageSmoothingQuality = 'high'; sx.drawImage(cv, 0, 0, bw, bh);
  const sd = sx.getImageData(0, 0, bw, bh).data, L = new Float32Array(bw * bh);
  for (let i = 0; i < L.length; i++) L[i] = 0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2];
  // Papierton = hellster Wert der Umgebung (Text dunkelt den Mittelwert nur leicht ab)
  const P = new Float32Array(L.length);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    let mx = 0; for (let j = Math.max(0, y - 1); j <= Math.min(bh - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(bw - 1, x + 1); i++) mx = Math.max(mx, L[j * bw + i]);
    P[y * bw + x] = Math.max(40, mx);
  }
  const id = cx.getImageData(0, 0, cv.width, cv.height), d = id.data, W = cv.width, H = cv.height;
  for (let y = 0; y < H; y++) {
    const fy = Math.min(bh - 1.001, Math.max(0, (y + 0.5) * bh / H - 0.5)), y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(bw - 1.001, Math.max(0, (x + 0.5) * bw / W - 0.5)), x0 = fx | 0, tx = fx - x0, o = y0 * bw + x0;
      const bg = (P[o] * (1 - tx) + P[o + 1] * tx) * (1 - ty) + (P[o + bw] * (1 - tx) + P[o + bw + 1] * tx) * ty;
      const i = (y * W + x) * 4, l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (pap && !pap.inside((x / W) * R.w + R.x, (y / H) * R.h + R.y)) { d[i] = d[i + 1] = d[i + 2] = 255; continue; }
      const v = soft ? Math.max(0, Math.min(255, (l / bg * 255 - 40) * 1.2)) : Math.max(0, Math.min(255, (l / bg * 255 - 70) * 1.5)); d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
  cx.putImageData(id, 0, 0);
  return cv;
}
export async function readFaxImage(file, progress) {
  busy = true;
  try {
    const [w, cv] = await Promise.all([getWorker(progress), prepare(file)]);
    let best = (await w.recognize(cv)).data.text, bq = faxQuality(best);
    if (faxReadable(bq)) return best;
    // Weitere Versuche: gedreht (Kamera liefert Ausrichtung nicht/Fax quer fotografiert), dann weichere Aufbereitung
    const tries = [[false, 90], [false, 270], [true, 0], [false, 180]];
    for (let i = 0; i < tries.length; i++) {
      progress?.({ status: 'recognizing text', progress: (i + 1) / (tries.length + 1), retry: true });
      const t = (await w.recognize(await prepare(file, ...tries[i]))).data.text, q = faxQuality(t);
      if (q.labels > bq.labels || (q.labels === bq.labels && q.junk < bq.junk)) { best = t; bq = q; }
      if (faxReadable(q)) break;
    }
    return best;
  } finally { busy = false; }
}
// Erkennung im Hintergrund vorbereiten (lädt einmalig ~5 MB, danach offline verfügbar)
export function warmUp() { getWorker().catch(() => { worker = null; }); }
// Einmal je Start im Hintergrund laden, damit die Dateien im Offline-Speicher liegen – danach Speicher freigeben
export async function preload() {
  if (worker || navigator.onLine === false) return;
  try { const w = await getWorker(); if (w === worker && !busy) { worker = null; await w.terminate(); } } catch { worker = null; }
}
let busy = false;

// ---------------------------------------------------------------- Plausibilität
// Lesefehler-Müll erkennen („N AA BELLE AWUM X \ ag EN EU nn“): viele Kurzfragmente, kaum Feldbezeichnungen
const TOK = s => String(s || '').split(/\s+/).filter(Boolean);
const OK2 = /^(Nr\.?|am|an|im|in|zu|de|St\.?|VU|RD|NA|BMA|BMZ|THL|ABC|RTW|KTW|NEF|HLF|LF|TLF|DLK|ELW|MTW|RW|GW|KdoW|PKW|LKW|OG|EG|UG|DG|KG|ÜH|UH|WH)$/;
const shortJunk = (t, i, a) => /^[\\|_~^`´]+$/.test(t) || (/^\p{L}{1,2}\.?$/u.test(t) && !OK2.test(t) && !(/^\p{Lu}$/u.test(t) && /^\d/.test(a[i + 1] || '')));
export function junkShare(v) {
  const toks = TOK(v).filter(t => !/^[-–—\/,.:;()#]+$/.test(t)); if (!toks.length) return 0;
  return toks.filter(shortJunk).length / toks.length;
}
export function faxQuality(text) {
  const lines = String(text || '').split(/\n/).map(l => l.trim()).filter(Boolean);
  let labels = 0;
  for (const l of lines) if (sectionOf(l) || splitLabel(l)) labels++;
  return { labels, junk: junkShare(lines.join(' ')) };
}
export const faxReadable = q => q.labels >= 3 && q.junk < 0.35;
// Einzelne Felder: unplausible Werte verwerfen statt Müll einzutragen
export const fieldOk = v => !v || (junkShare(v) <= 0.25 && !/[\\|]/.test(v));
