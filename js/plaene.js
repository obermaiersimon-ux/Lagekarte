// Feuerwehrpläne: Objektbibliothek der Einheit (PDF nach DIN 14095 oder Bilder), offline in IndexedDB.
// Betrachter mit Zoom, FwP-Zeichen auf der Lagekarte, Hinweis bei Einsätzen in der Nähe, Übersichtsplan als Kartenbild.
import { S, commit, prefs, savePrefs } from './state.js';
import { $, uid, esc, sheet, toast, confirmDlg, shareOrDownload } from './util.js';
import { attachGestures } from './gestures.js';

const DB = 'lagekarte-plaene', ST = 'plans', NEAR_M = 300;
let dbp = null, cache = null;
const changed = () => window.dispatchEvent(new CustomEvent('lk:plans'));

function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(ST, mode), req = fn(t.objectStore(ST));
    t.oncomplete = () => res(req?.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
export async function loadPlans() {
  try { cache = ((await tx('readonly', s => s.getAll())) || []).sort((a, b) => a.name.localeCompare(b.name, 'de')); }
  catch { cache = []; }
  changed();
  return cache;
}
export const plans = () => cache || [];
async function savePlan(p) { await tx('readwrite', s => s.put(p)); await loadPlans(); }
async function deletePlan(id) { await tx('readwrite', s => s.delete(id)); await loadPlans(); }
loadPlans();

// ---------------------------------------------------------------- Geometrie
export function distM(a, b) {
  const R = 6371000, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function einsatzPos(e = S.e) {
  const m = e?.map; if (!m) return null;
  if (m.center) return m.center;
  if (m.image) { const b = m.image.bounds; return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2]; }
  return null;
}
export function nearPlans(e = S.e, r = NEAR_M) {
  const at = einsatzPos(e); if (!at) return [];
  return plans().filter(p => p.ll && distM(at, p.ll) <= r).sort((a, b) => distM(at, a.ll) - distM(at, b.ll));
}

// ---------------------------------------------------------------- PDF
let pdfjs = null;
async function lib() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}
const docs = new Map();
async function openDoc(p) {
  if (docs.has(p.id)) return docs.get(p.id);
  const d = (await lib()).getDocument({ data: new Uint8Array(await p.file.arrayBuffer()), isEvalSupported: false }).promise;
  docs.set(p.id, d);
  return d;
}
async function blobImage(blob) {
  const url = URL.createObjectURL(blob);
  try { return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
// Seite als Canvas, längste Seite = maxPx
export async function renderPage(p, n, maxPx) {
  const cv = document.createElement('canvas');
  if (p.kind === 'pdf') {
    const page = await (await openDoc(p)).getPage(n);
    const v0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: maxPx / Math.max(v0.width, v0.height) });
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
  } else {
    const img = await blobImage(p.file), k = Math.min(1, maxPx / Math.max(img.width, img.height));
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  }
  return cv;
}

// ---------------------------------------------------------------- Inhalte aus dem PDF lesen (DIN 14095)
const PAGE_KINDS = [[/objektinformation|allgemeine gebäudedaten/i, 'Objektinformation'], [/planersteller|tragende bauteile/i, 'Objektinformation 2'],
  [/übersichtsplan/i, 'Übersichtsplan'], [/geschossplan/i, 'Geschossplan'], [/wasserplan/i, 'Wasserplan'],
  [/umgebungsplan/i, 'Umgebungsplan'], [/sonderplan|detailplan/i, 'Sonderplan']];
const FLOOR_RX = /(kellergeschoss|untergeschoss|erdgeschoss|obergeschoss|dachgeschoss|\b[0-9]\.\s?OG\b|\bEG\b|\bKG\b|\bUG\b|\bDG\b)/i;
async function extractMeta(p) {
  const out = { titles: [], fields: {} };
  if (p.kind !== 'pdf') return out;
  const doc = await openDoc(p);
  for (let n = 1; n <= doc.numPages; n++) {
    const items = (await (await doc.getPage(n)).getTextContent()).items.filter(i => i.str.trim()).map(i => ({ x: i.transform[4], y: i.transform[5], s: i.str.trim() }));
    const text = items.map(i => i.s).join(' ');
    let title = (PAGE_KINDS.find(([rx]) => rx.test(text)) || [null, 'Seite ' + n])[1];
    if (title === 'Geschossplan') { const f = text.match(FLOOR_RX); if (f) title = 'Geschossplan ' + f[1]; }
    out.titles.push(title);
    // Felder der Objektinformation: Wert steht rechts neben der Beschriftung in derselben Zeile
    const val = rx => {
      const l = items.find(i => rx.test(i.s)); if (!l) return '';
      const row = items.filter(i => i !== l && Math.abs(i.y - l.y) <= 3 && i.x > l.x + 30).sort((a, b) => a.x - b.x);
      return row.map(i => i.s).join(' ').replace(/\s+/g, ' ').trim();
    };
    const f = out.fields;
    f.nr ||= val(/^Gebäude-?Nr/i); f.name ||= val(/^Bezeichnung/i); f.str ||= val(/^Straße/i); f.ort ||= val(/^Postleitzahl/i);
    f.bma ||= val(/^Brandmeldeanlage-?Nr/i); f.bmz ||= val(/^Lage Brandmeldezentrale/i); f.nutzung ||= val(/^Nutzung/i) || (l => l ? items.filter(i => i.y < l.y - 4 && i.y > l.y - 20).map(i => i.s).join(' ') : '')(items.find(i => /^Nutzung:?$/i.test(i.s)));
    f.fsd ||= val(/schlüsseldepot|^FSD/i); f.gefahr ||= val(/^Gefahrenstoffe|^Gefahrstoffe/i);
    if (!f.kontakt) {
      const h = items.find(i => /^Ansprechpartner$/i.test(i.s));
      if (h) f.kontakt = items.filter(i => i.y < h.y - 4 && i.y > h.y - 24).sort((a, b) => a.x - b.x).map(i => i.s).join(' · ');
    }
  }
  return out;
}

async function addFiles(files) {
  let n = 0;
  for (const f of files) {
    const kind = f.type === 'application/pdf' || /\.pdf$/i.test(f.name) ? 'pdf' : f.type.startsWith('image/') ? 'img' : null;
    if (!kind) { toast(`${f.name}: nur PDF oder Bild möglich`, 3500); continue; }
    try {
      const p = { id: uid(), t: Date.now(), name: f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' '), kind, file: f, fname: f.name, size: f.size, info: {} };
      p.pages = kind === 'pdf' ? (await openDoc(p)).numPages : 1;
      p.thumb = (await renderPage(p, 1, 360)).toDataURL('image/jpeg', 0.75);
      // Objektdaten und Seitentitel aus dem PDF übernehmen (Formular nach DIN 14095)
      try {
        const m = await extractMeta(p), f = m.fields;
        p.titles = m.titles;
        const ov = m.titles.findIndex(t => t === 'Übersichtsplan'); if (ov >= 0) { p.overview = ov + 1; p.thumb = (await renderPage(p, ov + 1, 360)).toDataURL('image/jpeg', 0.75); }
        if (f.name) p.name = f.name + (f.nr ? ` (${f.nr})` : '');
        if (f.str) p.adresse = [f.str, f.ort].filter(Boolean).join(', ');
        p.info = { bma: [f.bma, f.bmz && 'BMZ: ' + f.bmz].filter(Boolean).join(' · '), fsd: f.fsd || '', zufahrt: '', kontakt: f.kontakt || '',
          notiz: [f.nutzung, f.gefahr && 'Gefahrstoffe: ' + f.gefahr].filter(Boolean).join(' · ') };
        if (p.adresse && navigator.onLine !== false) p.ll = await geocode(p.adresse).catch(() => null);
      } catch {}
      // Gespeichert wird eine Kopie als Blob (iPad: File-Objekte aus der Dateien-App sind sonst später ggf. nicht mehr lesbar)
      p.file = new Blob([await f.arrayBuffer()], { type: kind === 'pdf' ? 'application/pdf' : f.type });
      docs.delete(p.id);
      await savePlan(p); n++;
    } catch (err) { toast(`${f.name} konnte nicht gelesen werden`, 4000); }
  }
  if (n) toast(`${n} Plan${n === 1 ? '' : 'e'} hinzugefügt – Objektdaten bitte kurz prüfen`, 3500);
}

async function geocode(q) {
  const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=de&accept-language=de&q=${encodeURIComponent(q)}`)).json();
  return r.length ? [+(+r[0].lat).toFixed(6), +(+r[0].lon).toFixed(6)] : null;
}

// ---------------------------------------------------------------- Bibliothek
let libSheet = null;
export function planLibDlg() {
  const body = document.createElement('div');
  libSheet = sheet({ title: 'Feuerwehrpläne', body, wide: true });
  const draw = () => {
    const at = einsatzPos(), list = plans().slice();
    if (at) list.sort((a, b) => (a.ll ? distM(at, a.ll) : 1e9) - (b.ll ? distM(at, b.ll) : 1e9));
    body.innerHTML = `<div class="row plan-actions">
        <button class="btn primary" data-a="add">+ Plan hinzufügen (PDF)</button>
        <button class="btn" data-a="export" ${list.length ? '' : 'disabled'}>Alle als Datei weitergeben</button>
        <button class="btn" data-a="import">Pläne-Datei laden</button></div>
      <div class="plan-list">${list.map(p => {
        const d = at && p.ll ? distM(at, p.ll) : null;
        return `<div class="plan-card" data-id="${p.id}">
          <img src="${p.thumb || ''}" alt="">
          <div class="pc-main"><b>${esc(p.name)}</b><span>${esc(p.adresse || '')}</span>
            <small>${p.pages} Seite${p.pages === 1 ? '' : 'n'} · ${(p.size / 1048576).toFixed(1).replace('.', ',')} MB${p.ll ? '' : ' · <em>keine Position</em>'}${d != null ? ` · ${d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(1).replace('.', ',') + ' km'} vom Einsatzort` : ''}</small></div>
          <button class="btn small" data-edit="${p.id}">Daten</button></div>`;
      }).join('') || '<div class="empty-state"><p>Noch keine Feuerwehrpläne.</p><p class="hint">PDFs aus der Dateien-App hinzufügen (mehrere auf einmal möglich), danach je Objekt die Adresse eintragen. Die Pläne liegen nur auf diesem Gerät und funktionieren offline. Mit „Alle als Datei weitergeben“ (AirDrop) kommen sie auf die anderen Tablets.</p></div>'}</div>`;
  };
  body.addEventListener('click', async e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'add' || a === 'import') {
      const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = a === 'add';
      inp.accept = a === 'add' ? 'application/pdf,.pdf,image/*' : '.lkplaene,application/octet-stream';
      inp.onchange = async () => { if (!inp.files.length) return; toast('Wird geladen…'); if (a === 'add') await addFiles([...inp.files]); else await importBundle(inp.files[0]); draw(); };
      inp.click(); return;
    }
    if (a === 'export') return exportBundle();
    const ed = e.target.closest('[data-edit]')?.dataset.edit; if (ed) return editPlan(ed, draw);
    const id = e.target.closest('[data-id]')?.dataset.id; if (id) { libSheet.close(); openViewer(id); }
  });
  draw();
  window.addEventListener('lk:plans', draw);
}

function editPlan(id, after) {
  const p = plans().find(x => x.id === id); if (!p) return;
  const i = p.info || {};
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = ev => ev.preventDefault();
  body.innerHTML = `
    <label>Objekt<input class="input" name="name" value="${esc(p.name)}"></label>
    <label>Adresse<div class="search-row"><input class="input" name="adresse" value="${esc(p.adresse || '')}" placeholder="Straße Nr, Ort"><button type="button" class="btn" data-a="geo">Position suchen</button></div></label>
    <div class="hint" data-pos>${p.ll ? `Position: ${p.ll[0].toFixed(5)}, ${p.ll[1].toFixed(5)}` : 'Noch keine Position – ohne Position erscheint der Plan nicht auf der Karte.'}</div>
    ${S.e?.map?.center ? '<button type="button" class="btn small" data-a="here">Position = aktuelle Kartenmitte</button>' : ''}
    <div class="grid2">
      <label>BMA / Meldergruppe<input class="input" name="bma" value="${esc(i.bma || '')}"></label>
      <label>Schlüsseldepot (FSD)<input class="input" name="fsd" value="${esc(i.fsd || '')}"></label>
    </div>
    <label>Zufahrt / Aufstellflächen<input class="input" name="zufahrt" value="${esc(i.zufahrt || '')}"></label>
    <label>Ansprechpartner<input class="input" name="kontakt" value="${esc(i.kontakt || '')}"></label>
    <label>Hinweise (Gefahren, Besonderheiten)<textarea class="input" name="notiz" rows="2">${esc(i.notiz || '')}</textarea></label>`;
  let ll = p.ll || null;
  const pos = body.querySelector('[data-pos]');
  body.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a;
    if (a === 'here') { ll = S.e.map.center.map(v => +v.toFixed(6)); pos.textContent = `Position: ${ll[0].toFixed(5)}, ${ll[1].toFixed(5)} (Kartenmitte)`; }
    if (a === 'geo') {
      const q = body.querySelector('[name=adresse]').value.trim(); if (!q) return;
      pos.textContent = 'Suche…';
      try {
        const r = await (await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=de&q=${encodeURIComponent(q)}`)).json();
        if (!r.length) { pos.textContent = 'Adresse nicht gefunden – „Position = Kartenmitte“ nutzen.'; return; }
        ll = [+(+r[0].lat).toFixed(6), +(+r[0].lon).toFixed(6)];
        pos.textContent = `Position: ${r[0].display_name}`;
      } catch { pos.textContent = 'Suche nicht möglich (offline?)'; }
    }
  });
  sheet({ title: 'Objektdaten', body, buttons: [
    { label: 'Löschen', cls: 'danger', onClick: async () => { if (await confirmDlg(`Plan „${p.name}“ von diesem Gerät löschen?`, 'Löschen', true)) { await deletePlan(id); after?.(); } } },
    { label: 'Speichern', cls: 'primary', onClick: async () => {
      const d = new FormData(body);
      Object.assign(p, { name: d.get('name').trim() || p.name, adresse: d.get('adresse').trim(), ll,
        info: { bma: d.get('bma').trim(), fsd: d.get('fsd').trim(), zufahrt: d.get('zufahrt').trim(), kontakt: d.get('kontakt').trim(), notiz: d.get('notiz').trim() } });
      await savePlan(p); after?.();
    } },
  ] });
}

// Weitergabe an andere Tablets: eine Datei mit allen Plänen (Kopf als JSON + PDF-Daten)
async function exportBundle() {
  const list = plans(); if (!list.length) return;
  toast('Datei wird erstellt…');
  const head = list.map(({ file, ...m }) => ({ ...m, bytes: file.size, type: file.type }));
  const hb = new TextEncoder().encode(JSON.stringify({ v: 1, plans: head }));
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, hb.length);
  const blob = new Blob([new TextEncoder().encode('LKPL'), len, hb, ...list.map(p => p.file)], { type: 'application/octet-stream' });
  await shareOrDownload(blob, `Feuerwehrplaene_${new Date().toISOString().slice(0, 10)}.lkplaene`);
}
async function importBundle(f) {
  try {
    const buf = await f.arrayBuffer(), u8 = new Uint8Array(buf);
    if (new TextDecoder().decode(u8.slice(0, 4)) !== 'LKPL') throw new Error('Keine Pläne-Datei');
    const hl = new DataView(buf).getUint32(4), head = JSON.parse(new TextDecoder().decode(u8.slice(8, 8 + hl)));
    let off = 8 + hl, n = 0;
    for (const m of head.plans) {
      const file = new Blob([u8.slice(off, off + m.bytes)], { type: m.type }); off += m.bytes;
      const { bytes, type, ...rest } = m;
      const old = plans().find(x => x.id === m.id);
      if (old && old.t >= m.t && old.size === m.size) continue;
      await tx('readwrite', s => s.put({ ...rest, file })); docs.delete(m.id); n++;
    }
    await loadPlans();
    toast(n ? `${n} Plan${n === 1 ? '' : 'e'} übernommen` : 'Alle Pläne waren schon vorhanden', 3500);
  } catch (err) { toast('Pläne-Datei konnte nicht gelesen werden: ' + err.message, 4500); }
}

// ---------------------------------------------------------------- Betrachter
export async function openViewer(id, pageNo = 1) {
  const p = plans().find(x => x.id === id); if (!p) return toast('Plan nicht gefunden');
  $('#planViewer')?.remove();
  const v = document.createElement('div'); v.id = 'planViewer'; v.className = 'plan-viewer';
  const i = p.info || {};
  const facts = [['BMA', i.bma], ['FSD', i.fsd], ['Zufahrt', i.zufahrt], ['Kontakt', i.kontakt], ['Hinweis', i.notiz]].filter(x => x[1]);
  v.innerHTML = `<header><button class="icon-btn" data-a="close" aria-label="Schließen">✕</button>
      <div class="pv-title"><b>${esc(p.name)}</b><span>${esc(p.adresse || '')}</span></div>
      <div class="pv-pages"><button class="btn small" data-a="prev">◀</button><span></span><button class="btn small" data-a="next">▶</button></div>
      ${S.e ? '<button class="btn small" data-a="floor">Auf Grundriss legen</button>' : ''}</header>
    ${p.titles?.length > 1 ? `<div class="pv-tabs">${p.titles.map((t, k) => `<button data-pg="${k + 1}">${esc(t)}</button>`).join('')}</div>` : ''}
    ${facts.length ? `<div class="pv-facts">${facts.map(([k, val]) => `<span><b>${k}:</b> ${esc(val)}</span>`).join('')}</div>` : ''}
    <div class="pv-stage"><canvas></canvas><div class="pv-busy">Plan wird geladen…</div></div>`;
  document.body.append(v);
  const stage = v.querySelector('.pv-stage'), cv = v.querySelector('canvas'), busy = v.querySelector('.pv-busy');
  let page = pageNo, T = { s: 1, x: 0, y: 0 }, base = null, fitS = 1;
  const apply = () => { cv.style.transform = `translate(${T.x}px, ${T.y}px) scale(${T.s})`; };
  const fit = () => {
    const r = stage.getBoundingClientRect(), w = cv.width / 2, h = cv.height / 2;   // Canvas mit doppelter Auflösung
    fitS = Math.min(r.width / w, r.height / h);
    T = { s: fitS, x: (r.width - w * fitS) / 2, y: (r.height - h * fitS) / 2 }; apply();
  };
  const show = async () => {
    v.querySelector('.pv-pages span').textContent = `Seite ${page} / ${p.pages}`;
    v.querySelectorAll('.pv-tabs [data-pg]').forEach(b => b.classList.toggle('on', +b.dataset.pg === page));
    busy.hidden = false;
    try {
      const c = await renderPage(p, page, 3000);
      cv.width = c.width; cv.height = c.height; cv.style.width = c.width / 2 + 'px'; cv.style.height = c.height / 2 + 'px';
      cv.getContext('2d').drawImage(c, 0, 0); fit();
    } catch (err) { toast('Seite konnte nicht angezeigt werden', 3500); }
    busy.hidden = true;
  };
  attachGestures(stage, {
    navFirst: () => true,
    onNavStart: () => { base = { ...T }; },
    onNav: ({ c0, c, scale }) => {
      const s = Math.max(fitS * 0.5, Math.min(fitS * 12, base.s * scale)), k = s / base.s;
      T = { s, x: c[0] - (c0[0] - base.x) * k, y: c[1] - (c0[1] - base.y) * k }; apply();
    },
    onWheel: (p0, e) => { const k = Math.exp(-e.deltaY / 300), s = Math.max(fitS * 0.5, Math.min(fitS * 12, T.s * k)), kk = s / T.s; T = { s, x: p0[0] - (p0[0] - T.x) * kk, y: p0[1] - (p0[1] - T.y) * kk }; apply(); },
  });
  let lastTap = 0;
  stage.addEventListener('pointerup', () => { const n = Date.now(); if (n - lastTap < 320) fit(); lastTap = n; });
  v.addEventListener('click', async e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    const pg = e.target.closest('.pv-tabs [data-pg]')?.dataset.pg; if (pg) { page = +pg; show(); return; }
    if (a === 'close') v.remove();
    if (a === 'prev' && page > 1) { page--; show(); }
    if (a === 'next' && page < p.pages) { page++; show(); }
    if (a === 'floor') {
      // aktuelle Seite, wenn sie ein Plan ist – sonst der Übersichtsplan
      const t = p.titles?.[page - 1] || '', pg = /Geschoss|Übersicht|Sonder|Seite/.test(t) ? page : (p.overview || page);
      toast('Plan wird vorbereitet…');
      try {
        const doc = await openDoc(p), pdfPage = await doc.getPage(pg), vp = pdfPage.getViewport({ scale: 1 });
        const txt = (await pdfPage.getTextContent()).items.map(i => i.str).join(' ');
        const m = txt.match(/(?:M|Maßstab|Massstab)\.?\s*1\s*:\s*(\d{2,4})/i) || txt.match(/\b1\s*:\s*(50|100|200|250|500|1000)\b/);
        const c = await renderPage(p, pg, 2000);
        const floorName = (p.titles?.[pg - 1] || '').match(/Geschossplan (.+)/)?.[1] || '';
        window.dispatchEvent(new CustomEvent('lk:floorbg', { detail: { src: c.toDataURL('image/jpeg', 0.72), wPt: vp.width, hPt: vp.height,
          name: `${p.name} – ${p.titles?.[pg - 1] || 'Seite ' + pg}`, plan: p.id, page: pg, scale: m ? +m[1] : null, floorName } }));
        v.remove();
      } catch (err) { toast('Seite konnte nicht übernommen werden: ' + err.message, 4000); }
    }
  });
  window.addEventListener('resize', fit, { once: true });
  show();
}

// ---------------------------------------------------------------- Hinweise für Karte und Startmenü
// Objektinfo-Karte auf der Lagekarte: verknüpfter Plan (e.objPlan) oder nächster Plan im Umkreis
export function objPlan(e = S.e) {
  return (e?.objPlan && plans().find(p => p.id === e.objPlan)) || nearPlans(e)[0] || null;
}
const hiddenCards = new Set();
export function objCardHTML(e = S.e) {
  const p = objPlan(e); if (!p) return '';
  const key = e.id + ':' + p.id;
  if (hiddenCards.has(key)) return `<button class="plan-hint" data-a="show"><span class="fwp">FwP</span><span>Objektinfo: <b>${esc(p.name)}</b></span></button>`;
  const i = p.info || {}, small = prefs.objCardSmall;
  const rows = [['Adresse', p.adresse], ['BMA', i.bma], ['FSD', i.fsd], ['Zufahrt', i.zufahrt], ['Kontakt', i.kontakt], ['Hinweis', i.notiz]].filter(x => x[1]);
  const others = nearPlans(e).filter(x => x.id !== p.id);
  return `<div class="obj-card ${small ? 'small' : ''}">
    <div class="oc-head" data-drag><span class="fwp">FwP</span><b>${esc(p.name)}</b>
      <button class="oc-btn" data-a="small" aria-label="${small ? 'Aufklappen' : 'Zuklappen'}">${small ? '▾' : '▴'}</button><button class="oc-btn" data-a="hide" aria-label="Ausblenden">✕</button></div>
    ${small ? '' : `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <div class="oc-foot"><button class="btn small" data-a="open">Plan öffnen</button>${others.length ? `<select class="input oc-sel" data-a="pick"><option value="">Anderes Objekt…</option>${others.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select>` : ''}</div>`}
  </div>`;
}
export function bindObjCard(box) {
  const place = () => { const c = prefs.objCard; if (c) { box.style.left = c.x + 'px'; box.style.top = c.y + 'px'; box.classList.add('placed'); } };
  place();
  box.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a, p = objPlan(); if (!a || !p) return;
    if (a === 'open') openViewer(p.id, p.overview || 1);
    if (a === 'hide') hiddenCards.add(S.e.id + ':' + p.id);
    if (a === 'show') hiddenCards.delete(S.e.id + ':' + p.id);
    if (a === 'small') { prefs.objCardSmall = !prefs.objCardSmall; savePrefs(); }
    if (a !== 'pick') box.innerHTML = objCardHTML();
  });
  box.addEventListener('change', e => { if (e.target.dataset.a === 'pick' && e.target.value) { const id = e.target.value; commit(ev => { ev.objPlan = id; }); } });
  // Verschieben am Kopf
  box.addEventListener('pointerdown', e => {
    if (!e.target.closest('[data-drag]') || e.target.closest('button')) return;
    const par = box.offsetParent.getBoundingClientRect(), r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    box.setPointerCapture(e.pointerId); e.preventDefault();
    const mv = ev => {
      const x = Math.max(0, Math.min(par.width - r.width, ev.clientX - par.left - dx)), y = Math.max(0, Math.min(par.height - 40, ev.clientY - par.top - dy));
      prefs.objCard = { x: Math.round(x), y: Math.round(y) }; place();
    };
    const up = () => { box.removeEventListener('pointermove', mv); savePrefs(); };
    box.addEventListener('pointermove', mv); box.addEventListener('pointerup', up, { once: true }); box.addEventListener('pointercancel', up, { once: true });
  });
}

export function planHint(e = S.e) {
  const near = nearPlans(e);
  if (!near.length) return '';
  return `<button class="plan-hint" data-plan="${near[0].id}"><span class="fwp">FwP</span><span>Feuerwehrplan: <b>${esc(near[0].name)}</b>${near.length > 1 ? ` (+${near.length - 1})` : ''}</span></button>`;
}
