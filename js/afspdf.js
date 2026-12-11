// AFS-Lage: Berichte als PDF (pdf-lib aus doku/vendor) – Gesamtbericht mit Unterschrift Leiter AFS,
// Kurzberichte je Einsatzstelle einzeln, Einsatzliste; alles zusammen als Berichtsmappe (ZIP)
import { S, commit } from './state.js';
import { esc, sheet, toast, shareOrDownload, safeName, fmtTime, fmtDateTime } from './util.js';

let hooks = {};
export const initAfsPdf = h => { hooks = h; };

let libP = null;
function lib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  return libP ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'doku/vendor/pdf-lib.min.js';
    s.onload = () => window.PDFLib ? res(window.PDFLib) : rej(new Error('pdf-lib fehlt'));
    s.onerror = () => { libP = null; rej(new Error('PDF-Baustein konnte nicht geladen werden')); };
    document.head.append(s);
  });
}

// Standardschrift kann nur WinAnsi – alles andere ersetzen
const WIN = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const safe = s => String(s ?? '').replace(/[\u2028\u2029\t\r]/g, ' ').replace(/./gsu, ch => { const c = ch.codePointAt(0); return c === 10 || (c >= 32 && c < 127) || (c >= 160 && c <= 255) || WIN.includes(ch) ? ch : (ch === '→' ? '->' : ''); });
const nr3 = n => String(n || 0).padStart(3, '0');
const hm = t => t ? fmtTime(t) : '–';
const dt = t => t ? fmtDateTime(t) : '–';
const PRIO = { 1: 'Sofort', 2: 'Dringend', 3: 'Normal' };
const prioOf = j => j?.prio === 'dringend' ? 2 : PRIO[+j?.prio] ? +j.prio : 3;
const TOOLS = { ms: 'Motorsäge', ws: 'Wassersauger', tp: 'Tauchpumpe' };
const STAT = { offen: 'offen', zugewiesen: 'zugewiesen', uebernommen: 'übernommen', vorort: 'an Einsatzstelle', erledigt: 'erledigt' };
const DIRS = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const dirName = d => d == null ? '–' : DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];

// ---------------------------------------------------------------- kleiner Seitensatz
async function makeDoc(title, { landscape = false } = {}) {
  const { PDFDocument, StandardFonts, rgb } = await lib();
  const doc = await PDFDocument.create();
  doc.setTitle(safe(title)); doc.setCreator('Führungsassistent'); doc.setProducer('Führungsassistent');
  const R = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const C = { ink: rgb(.06, .11, .18), mut: rgb(.38, .43, .5), line: rgb(.82, .85, .89), navy: rgb(27 / 255, 51 / 255, 96 / 255), red: rgb(200 / 255, 16 / 255, 46 / 255), zebra: rgb(.96, .97, .98), white: rgb(1, 1, 1) };
  const PW = landscape ? 841.89 : 595.28, PH = landscape ? 595.28 : 841.89, ML = 36, MR = 36, CW = PW - ML - MR, TOP = PH - 70, BOT = 46;
  const e = S.e;
  const D = { doc, R, B, C, PW, PH, ML, CW, page: null, y: 0, pages: [] };
  D.newPage = () => {
    D.page = doc.addPage([PW, PH]); D.pages.push(D.page);
    D.page.drawRectangle({ x: 0, y: PH - 6, width: PW, height: 6, color: C.red });
    D.page.drawText(safe(title), { x: ML, y: PH - 34, size: 15, font: B, color: C.navy });
    D.page.drawText(safe(`${e.title || ''}${e.ort ? ' · ' + e.ort : ''}`), { x: ML, y: PH - 50, size: 9.5, font: R, color: C.mut });
    D.page.drawLine({ start: { x: ML, y: PH - 58 }, end: { x: PW - MR, y: PH - 58 }, thickness: .7, color: C.line });
    D.y = TOP;
  };
  D.need = h => { if (D.y - h < BOT) D.newPage(); };
  D.wrap = (text, font, size, width) => {
    const out = [];
    for (const para of safe(text).split('\n')) {
      let line = '';
      for (const w of para.split(' ')) {
        const t = line ? line + ' ' + w : w;
        if (font.widthOfTextAtSize(t, size) <= width) { line = t; continue; }
        if (line) out.push(line);
        line = w;
        while (font.widthOfTextAtSize(line, size) > width && line.length > 1) { let k = line.length; while (k > 1 && font.widthOfTextAtSize(line.slice(0, k), size) > width) k--; out.push(line.slice(0, k)); line = line.slice(k); }
      }
      out.push(line);
    }
    return out;
  };
  D.h = text => { D.need(30); D.y -= 8; D.page.drawText(safe(text), { x: ML, y: D.y - 12, size: 12, font: B, color: C.navy }); D.y -= 20; };
  D.p = (text, { size = 9.5, font = R, color = C.ink, gap = 3 } = {}) => {
    for (const l of D.wrap(text, font, size, CW)) { D.need(size + gap); D.page.drawText(l, { x: ML, y: D.y - size, size, font, color }); D.y -= size + gap; }
  };
  D.kv = (rows, kw = 130) => {
    for (const [k, v] of rows) {
      const lines = D.wrap(v || '–', R, 9.5, CW - kw); D.need(lines.length * 12.5 + 2);
      D.page.drawText(safe(k), { x: ML, y: D.y - 9.5, size: 9.5, font: B, color: C.mut });
      lines.forEach((l, i) => D.page.drawText(l, { x: ML + kw, y: D.y - 9.5 - i * 12.5, size: 9.5, font: R, color: C.ink }));
      D.y -= lines.length * 12.5 + 3;
    }
  };
  // Tabelle: cols [{ t: 'Kopf', w: Anteil }]
  D.table = (cols, rows, { size = 8.5 } = {}) => {
    const tot = cols.reduce((a, c) => a + c.w, 0), ws = cols.map(c => c.w / tot * CW), pad = 3, lh = size + 2.5;
    const head = () => {
      const hl = cols.map((c, i) => D.wrap(c.t, B, size, ws[i] - 2 * pad)), hh = Math.max(...hl.map(l => l.length)) * lh + 2 * pad;
      D.need(hh + lh + 2 * pad);
      D.page.drawRectangle({ x: ML, y: D.y - hh, width: CW, height: hh, color: C.navy });
      let x = ML; hl.forEach((ls, i) => { ls.forEach((l, k) => D.page.drawText(l, { x: x + pad, y: D.y - pad - size - k * lh + 1, size, font: B, color: C.white })); x += ws[i]; });
      D.y -= hh;
    };
    head();
    rows.forEach((r, ri) => {
      const cl = r.map((v, i) => D.wrap(v ?? '', i === 0 ? B : R, size, ws[i] - 2 * pad)), rh = Math.max(1, ...cl.map(l => l.length)) * lh + 2 * pad;
      if (D.y - rh < BOT) { D.newPage(); head(); }
      if (ri % 2) D.page.drawRectangle({ x: ML, y: D.y - rh, width: CW, height: rh, color: C.zebra });
      let x = ML; cl.forEach((ls, i) => { ls.forEach((l, k) => D.page.drawText(l, { x: x + pad, y: D.y - pad - size - k * lh + 1, size, font: i === 0 ? B : R, color: C.ink })); x += ws[i]; });
      D.page.drawLine({ start: { x: ML, y: D.y - rh }, end: { x: ML + CW, y: D.y - rh }, thickness: .4, color: C.line });
      D.y -= rh;
    });
    D.y -= 6;
  };
  D.image = async (dataUrl, maxH = 300) => {
    try {
      const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));
      const img = /^data:image\/png/.test(dataUrl) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const s = Math.min(CW / img.width, maxH / img.height, 1), w = img.width * s, h = img.height * s;
      D.need(h + 8); D.page.drawImage(img, { x: ML, y: D.y - h, width: w, height: h }); D.y -= h + 8;
    } catch {}
  };
  D.finish = async () => {
    const n = D.pages.length;
    D.pages.forEach((p, i) => {
      p.drawText(safe(`Erstellt ${fmtDateTime(Date.now())} · Führungsassistent`), { x: ML, y: 24, size: 8, font: R, color: C.mut });
      const s = `Seite ${i + 1} von ${n}`; p.drawText(s, { x: PW - MR - R.widthOfTextAtSize(s, 8), y: 24, size: 8, font: R, color: C.mut });
    });
    return new Blob([await doc.save()], { type: 'application/pdf' });
  };
  D.newPage();
  return D;
}

// ---------------------------------------------------------------- Inhalte
const jobsOf = e => (e.jobs || []).slice().sort((a, b) => a.nr - b.nr);
const gfOf = j => j.report?.gf || j.gf || '';
// Fahrzeuge mit Gruppenführer: aus der Anmeldeliste (auch schon abgemeldete) und aus den Aufträgen
function unitsOf(e) {
  const m = new Map();
  for (const u of Object.values(e.afsUnits || {})) m.set(u.label, { ...u, gfs: new Set(u.gf ? [u.gf] : []) });
  for (const v of hooks.vehicles?.() || []) { const x = m.get(v.label) || { ...v, gfs: new Set() }; if (v.gf) x.gfs.add(v.gf); Object.assign(x, { typ: v.typ, staerke: v.staerke, tools: v.tools }); m.set(v.label, x); }
  for (const j of e.jobs || []) if (j.vehName) { const x = m.get(j.vehName) || { label: j.vehName, gfs: new Set() }; if (gfOf(j)) x.gfs.add(gfOf(j)); m.set(j.vehName, x); }
  return [...m.values()].sort((a, b) => String(a.label).localeCompare(String(b.label), 'de'));
}
const jobRow = j => [nr3(j.nr), [j.title, j.lnr ? 'Leitst.-Nr. ' + j.lnr : ''].filter(Boolean).join('\n'), j.adr || '', PRIO[prioOf(j)], hm(j.t), hm(j.ts?.zugewiesen), hm(j.ts?.uebernommen), hm(j.ts?.vorort), hm(j.ts?.erledigt), j.vehName || '', gfOf(j), STAT[j.status] || j.status];
const JOB_COLS = [{ t: 'Nr.', w: 4 }, { t: 'Stichwort', w: 15 }, { t: 'Einsatzort', w: 16 }, { t: 'Prio', w: 6 }, { t: 'Meldung', w: 5.5 }, { t: 'Zugew.', w: 5.5 }, { t: 'Übern. (3)', w: 5.5 }, { t: 'An ESt (4)', w: 5.5 }, { t: 'Erledigt', w: 5.5 }, { t: 'Fahrzeug', w: 12 }, { t: 'Gruppenführer', w: 11 }, { t: 'Status', w: 7 }];

async function reportPages(D, j) {
  const r = j.report || {};
  D.h(`Einsatzstelle ${nr3(j.nr)} – ${j.title || ''}`);
  D.kv([
    ['Einsatzort', j.adr], ['Priorität', PRIO[prioOf(j)]], ['Benötigtes Gerät', (j.tools || []).map(k => TOOLS[k]).join(', ')], ['Leitstellen-Nr.', j.lnr],
    ['Fahrzeug', j.vehName], ['Gruppenführer', gfOf(j)], ['Einsatzkräfte', r.kraefte],
    ['Meldung', dt(j.t)], ['Zugewiesen', dt(j.ts?.zugewiesen)], ['Übernommen (3)', dt(j.ts?.uebernommen)], ['An Einsatzstelle (4)', dt(j.ts?.vorort)], ['Erledigt', dt(j.ts?.erledigt)],
    ['Tätigkeit vor Ort', [r.beginn, r.ende].filter(Boolean).join(' – ')], ['Maßnahmen', (r.mass || []).join(', ')], ['Bemerkung', r.text], ['Hinweis der AFS', j.hint],
  ].filter(([, v]) => v));
  const photos = (await Promise.all((r.photos || []).map(id => hooks.photo?.(id)))).filter(Boolean);
  if (photos.length) { D.h(`Fotos (${photos.length})`); for (const p of photos) await D.image(p, 330); }
}

export async function reportPdf(j) {
  const D = await makeDoc(`Kurzbericht ESt ${nr3(j.nr)}`);
  await reportPages(D, j);
  return D.finish();
}
export async function listPdf(e = S.e) {
  const D = await makeDoc('Einsatzliste', { landscape: true });
  const js = jobsOf(e);
  D.p(`${js.length} Einsatzstellen · Stand ${fmtDateTime(Date.now())}`, { color: D.C.mut });
  D.table(JOB_COLS, js.map(jobRow));
  return D.finish();
}
export async function totalPdf(e = S.e) {
  const D = await makeDoc('Gesamtbericht Abschnittsführungsstelle', { landscape: true });
  const js = jobsOf(e), done = js.filter(j => j.status === 'erledigt'), units = unitsOf(e);
  const crew = units.reduce((a, u) => a + (+u.staerke || 0), 0);
  D.h('Lage');
  D.kv([['Bezeichnung', e.title], ['Stichwort', e.stichwort], ['Bereich / Ort', e.ort], ['Beginn', dt(e.created)], ['Ende', dt(e.closed || e.afsSign?.t || Date.now())],
    ['Einsatzstellen', `${js.length} gesamt · ${done.length} abgeschlossen · ${js.length - done.length} offen`], ['Fahrzeuge', `${units.length}${crew ? ` · ${crew} Einsatzkräfte` : ''}`]], 150);
  D.h('Wetter im Verlauf');
  const wl = (e.wxlog || []).slice();
  if (!wl.length && e.weather?.cur) wl.push({ t: e.weather.obs || e.weather.t, ...e.weather.cur });
  if (wl.length) D.table([{ t: 'Zeit', w: 9 }, { t: 'Wind', w: 12 }, { t: 'Böen', w: 8 }, { t: 'Temperatur', w: 9 }, { t: 'Niederschlag', w: 10 }, { t: 'Wetter', w: 18 }, { t: 'Warnungen', w: 34 }],
    wl.map(w => [dt(w.t), `${dirName(w.wdir)} ${w.wspd ?? '–'} km/h`, w.gust != null ? w.gust + ' km/h' : '–', w.temp != null ? String(w.temp).replace('.', ',') + ' °C' : '–', w.prec != null ? String(w.prec).replace('.', ',') + ' mm' : '–', w.cond || '', (w.alerts || []).join('; ')]));
  else D.p('Keine Wetterdaten aufgezeichnet.', { color: D.C.mut });
  D.h('Einsatzstellen (Zeiten)');
  D.table(JOB_COLS, js.map(jobRow));
  D.h('Fahrzeuge und Gruppenführer');
  D.table([{ t: 'Fahrzeug', w: 18 }, { t: 'Typ', w: 9 }, { t: 'Gruppenführer', w: 22 }, { t: 'Stärke', w: 7 }, { t: 'Gerät', w: 20 }, { t: 'Einsatzstellen', w: 24 }],
    units.map(u => [u.label, u.typ || '', [...u.gfs].join(', '), u.staerke ? String(u.staerke) : '', (u.tools || []).map(k => TOOLS[k]).join(', '), js.filter(j => j.vehName === u.label).map(j => nr3(j.nr)).join(', ')]));
  // Unterschrift
  const sg = e.afsSign;
  D.need(130); D.y -= 14;
  D.page.drawText(safe('Leiter Abschnittsführungsstelle'), { x: D.ML, y: D.y - 10, size: 10, font: D.B, color: D.C.navy }); D.y -= 18;
  if (sg?.png) await D.image(sg.png, 70); else D.y -= 50;
  D.page.drawLine({ start: { x: D.ML, y: D.y }, end: { x: D.ML + 260, y: D.y }, thickness: .8, color: D.C.ink });
  D.page.drawText(safe(`${sg?.name || 'Name'} · ${sg?.t ? fmtDateTime(sg.t) : 'Datum, Uhrzeit'}`), { x: D.ML, y: D.y - 12, size: 9, font: D.R, color: D.C.mut });
  D.y -= 20;
  return D.finish();
}

// ---------------------------------------------------------------- Unterschrift Leiter AFS
function signDlg() {
  return new Promise(res => {
    const e = S.e, body = document.createElement('div');
    body.innerHTML = `<div class="form"><label>Name Leiter AFS<input class="input" name="n" value="${esc(e.afsSign?.name || '')}" placeholder="Vor- und Nachname"></label>
      <div class="sig-wrap"><canvas class="sig-pad" width="900" height="260"></canvas><span class="sig-hint">Hier mit Finger oder Stift unterschreiben</span></div>
      <div class="row"><button class="btn small" type="button" data-clr>Löschen</button><span class="hint">Die Unterschrift wird nur im Gesamtbericht verwendet.</span></div></div>`;
    const cv = body.querySelector('canvas'), cx = cv.getContext('2d'); let drawn = false, last = null;
    cx.lineWidth = 4; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#0b1f44';
    const pt = ev => { const b = cv.getBoundingClientRect(); return [(ev.clientX - b.left) * cv.width / b.width, (ev.clientY - b.top) * cv.height / b.height]; };
    cv.addEventListener('pointerdown', ev => { ev.preventDefault(); cv.setPointerCapture(ev.pointerId); last = pt(ev); drawn = true; body.querySelector('.sig-hint').style.display = 'none'; });
    cv.addEventListener('pointermove', ev => { if (!last) return; ev.preventDefault(); const p = pt(ev); cx.beginPath(); cx.moveTo(...last); cx.lineTo(...p); cx.stroke(); last = p; });
    const up = () => { last = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.style.touchAction = 'none';
    body.querySelector('[data-clr]').onclick = () => { cx.clearRect(0, 0, cv.width, cv.height); drawn = false; body.querySelector('.sig-hint').style.display = ''; };
    let ok = false;
    const sh = sheet({ title: 'Gesamtbericht unterschreiben', body, buttons: [{ label: 'Abbrechen' }, { label: 'Unterschreiben und erstellen', cls: 'primary', onClick: () => {
      const name = body.querySelector('[name=n]').value.trim();
      if (!name) { toast('Bitte den Namen des Leiters AFS eintragen', 3000); return false; }
      if (!drawn) { toast('Bitte unterschreiben', 3000); return false; }
      const sign = { name, png: cv.toDataURL('image/png'), t: Date.now() };
      commit(ev => { ev.afsSign = sign; ev.log.push({ id: Math.random().toString(36).slice(2), t: sign.t, text: `Gesamtbericht AFS unterschrieben (${name})` }); });
      ok = true;
    } }] });
    const close = sh.onClose; sh.onClose = () => { close?.(); res(ok); };
  });
}

// ---------------------------------------------------------------- Ablage
const fileBase = e => safeName(e.title || 'AFS');
async function busy(label, fn) {
  toast(label + ' …', 2500);
  try { return await fn(); } catch (err) { toast('PDF nicht erstellt: ' + err.message, 5000); }
}
export async function exportTotal() {
  if (!await signDlg()) return;
  await busy('Gesamtbericht wird erstellt', async () => shareOrDownload(await totalPdf(), fileBase(S.e) + '_Gesamtbericht.pdf'));
}
export const exportList = () => busy('Einsatzliste wird erstellt', async () => shareOrDownload(await listPdf(), fileBase(S.e) + '_Einsatzliste.pdf'));
export const exportReport = j => busy('Kurzbericht wird erstellt', async () => shareOrDownload(await reportPdf(j), `${fileBase(S.e)}_ESt_${nr3(j.nr)}_Kurzbericht.pdf`));
// Berichtsmappe: Gesamtbericht + jeder Kurzbericht einzeln + Einsatzliste (PDF und CSV) in einer ZIP-Datei
export async function exportFolder() {
  const e = S.e;
  if (!e.afsSign && !await signDlg()) return;
  await busy('Berichtsmappe wird erstellt', async () => {
    const b = fileBase(e), files = [{ name: `${b}_Gesamtbericht.pdf`, blob: await totalPdf(e) }, { name: `${b}_Einsatzliste.pdf`, blob: await listPdf(e) }];
    if (hooks.csv) files.push({ name: `${b}_Einsatzliste.csv`, blob: hooks.csv(e) });
    for (const j of jobsOf(e).filter(x => x.report)) files.push({ name: `Kurzberichte/ESt_${nr3(j.nr)}_${safeName(j.title || '').slice(0, 40)}.pdf`, blob: await reportPdf(j) });
    shareOrDownload(await zip(files), `${b}_Berichtsmappe.zip`);
  });
}
// Wetter zeitlich dokumentieren (vom Wetterabruf aufgerufen): alle 30 min oder bei deutlicher Änderung
export function logWeather(ev, wx) {
  const c = wx?.cur; if (!ev?.afs || !c) return;
  ev.wxlog ||= [];
  const last = ev.wxlog[ev.wxlog.length - 1], now = Date.now();
  const turn = last && c.wdir != null && last.wdir != null ? Math.abs(((c.wdir - last.wdir + 540) % 360) - 180) : 0;
  if (last && now - last.t < 30 * 60e3 && turn < 45 && Math.abs((c.wspd || 0) - (last.wspd || 0)) < 15 && (wx.alerts || []).length === (last.alerts || []).length) return;
  const h = (wx.hours || [])[0];
  ev.wxlog.push({ t: now, wdir: c.wdir, wspd: c.wspd, gust: c.gust, temp: c.temp, prec: c.prec ?? h?.prec ?? null, cond: c.cond || '', alerts: (wx.alerts || []).map(a => a.head || a.ev).filter(Boolean) });
}

// ZIP ohne Kompression (PDFs/Fotos sind schon komprimiert)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
async function zip(files) {
  const parts = [], central = []; let off = 0;
  const d = new Date(), tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dd = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), data = new Uint8Array(await f.blob.arrayBuffer()), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(10, tm, true); h.setUint16(12, dd, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(h.buffer, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(12, tm, true); c.setUint16(14, dd, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(c.buffer, name);
    off += 30 + name.length + data.length;
  }
  const cs = central.reduce((s, b) => s + b.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cs, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
