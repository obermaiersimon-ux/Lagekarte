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
];
const DT = /\d{1,2}[.,]\d{1,2}[.,]\d{2,4}\s+\d{1,2}[:.]\d{2}/;
function sectionOf(line) {
  if (/:\s/.test(line) && !/[-–—_=]{4,}/.test(line)) return null;
  // Überschrift: ein langes Wort in Großbuchstaben, umgeben von Strichen (die oft als m, +, e … gelesen werden)
  const words = (line.match(/[A-ZÄÖÜ]{2,}(?:\s?[A-ZÄÖÜ]{2,})?/g) || []).map(norm).filter(w => w.length >= 6 && w.length <= 15);
  const rest = line.replace(/[A-ZÄÖÜ]{2,}/g, '').replace(/[^a-zäöüß]/g, '');
  if (!words.length) return null;
  let best = null, bs = 0;
  for (const w of words) for (const [k, v] of Object.entries(SECTIONS)) { const s = sim(w, k); if (s > bs) { bs = s; best = v; } }
  return bs >= (rest.length > 6 ? 0.8 : 0.62) ? best : null;
}
// "Bezeichnung : Wert" – Trennzeichen wird oft als ı, 1, |, ! oder ; gelesen
function splitLabel(line) {
  const m = line.match(/^([A-Za-zÄÖÜäöüß.\- /]{3,18}?)\s*[:;|ı!1]\s+(.*)$/) || line.match(/^([A-Za-zÄÖÜäöüß.\-]{3,16})\s{2,}(.*)$/);
  if (!m) return null;
  const key = norm(m[1]); let best = null, bs = 0;
  for (const [k, l] of LABELS) { const s = Math.max(sim(key, l), key.length >= 4 && l.startsWith(key) ? 0.9 : 0); if (s > bs) { bs = s; best = k; } }
  return bs >= 0.6 ? [best, m[2].trim()] : null;
}
const clean = s => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:;|ı.,-]+|[\s:;|ı,-]+$/g, '').trim();

export function parseAlarmFax(text) {
  const out = { nr: '', schlagwort: '', stichwort: '', strasse: '', ort: '', objekt: '', mitteiler: '', einsatzmittel: '', bemerkung: '', prio: '' };
  let sec = 'kopf', mittel = [], bem = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, ''); if (!line.trim()) continue;
    const s = sectionOf(line.trim()); if (s) { sec = s; continue; }
    // Einsatzmittel: Zeilen mit Funkrufname und Alarmierungszeit (auch wenn die Überschrift nicht erkannt wurde)
    const dt = line.match(DT);
    if (dt && (sec === 'mittel' || /\d{1,3}\s*\/\s*\d{1,2}/.test(line) || /^[A-ZÄÖÜ0-9]{1,3}\s?-\s?[A-ZÄÖÜ]{1,2}\s/.test(line.trim())) && !/termin/i.test(line)) {
      const name = clean(line.slice(0, dt.index).replace(/[:;|ı]\s*$/, ''));
      if (name && !/^name\b/i.test(name)) { mittel.push(name.replace(/\s*\/\s*/g, '/')); continue; }
    }
    const kv = splitLabel(line.trim());
    if (sec === 'bemerkung' && !kv) { bem.push(line.trim()); continue; }
    if (!kv) continue;
    const [k, v0] = kv; let v = clean(v0);
    if (k === 'nr' && !/wird vom|erzeugt/i.test(v)) out.nr ||= v;
    else if (k === 'strasse') {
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
    else if (k === 'name' && (sec === 'mitteiler' || (sec === 'kopf' && /ruf/i.test(v)))) { const r = v.split(/\s+Ruf\S*\s*[:;|ı!]?\s*/i); out.mitteiler ||= clean(r.join(', ')); }
    else if (k === 'ruf' && sec === 'mitteiler' && out.mitteiler && !/\d{4}/.test(out.mitteiler)) out.mitteiler += ', ' + v;
  }
  // Stichwort aus dem Schlagwort (#B1710#… → B 3 lässt sich nicht ableiten; Kurzform „B 3“ steht oft vorne)
  if (!out.stichwort) { const m = out.schlagwort.match(/^([A-Z]{1,4}\s?\d{1,2})\b/); if (m) out.stichwort = m[1]; }
  out.einsatzmittel = [...new Set(mittel)].join(', ');
  out.bemerkung = bem.join(' ');
  return out;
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
async function prepare(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(async () => {
    const url = URL.createObjectURL(file);
    try { return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }); } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  });
  const W0 = bmp.width, H0 = bmp.height, k = Math.min(3, 2200 / W0);
  const cv = document.createElement('canvas'); cv.width = Math.round(W0 * k); cv.height = Math.round(H0 * k);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high'; cx.drawImage(bmp, 0, 0, cv.width, cv.height);
  const id = cx.getImageData(0, 0, cv.width, cv.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2], v = Math.max(0, Math.min(255, (l - 60) * 1.45)); d[i] = d[i + 1] = d[i + 2] = v; }
  cx.putImageData(id, 0, 0);
  return cv;
}
export async function readFaxImage(file, progress) {
  busy = true;
  try {
    const [w, cv] = await Promise.all([getWorker(progress), prepare(file)]);
    const r = await w.recognize(cv);
    return r.data.text;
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
