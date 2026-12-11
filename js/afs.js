// AFS-Modus (Abschnittsführungsstelle): eine Lage mit vielen kleinen Einsatzstellen.
// AFS-Seite: Einsatzstellen im gemeinsamen Einsatz (e.jobs, synchronisiert über 'j:'), Aufträge an Fahrzeuge,
// Kurzberichte mit Fotos, Fahrzeugpositionen. Fahrzeug-Seite (Handy oder Tablet): nur der eigene Auftrag,
// Navigation, Status, Kurzbericht – auf dem Fahrzeuggerät wird nichts dauerhaft gespeichert (nur ein
// verschlüsselter Postausgang, bis der Server den Bericht angenommen hat).
//
// Austausch (alles Ende-zu-Ende-verschlüsselt) im Raum <room>:x der Tabelle lk_items:
//   v:<uid>  Fahrzeug angemeldet {uid,label,typ,sym,gf,t}         (schreibt das Fahrzeug, löscht Fahrzeug oder AFS)
//   a:<job>  Auftrag {id,nr,title,adr,ll,prio,hint,veh,t}           (schreibt die AFS)
//   st:<job> Status {id,status,t,uid}                                (schreibt das Fahrzeug)
//   r:<job>  Kurzbericht {id,beginn,ende,mass,text,kraefte,gf,photos,t,uid}
//   p:<id>   Foto {id,job,data}
// Live-Hinweise: lk:<room>:x (AFS → Fahrzeuge), lk:<room>:in (Fahrzeuge → AFS), lk:<room>:gps (nur an die AFS).
import { S, prefs, savePrefs, commit } from './state.js';
import { uid, toast, sheet, esc, $, $$, confirmDlg, fmtTime, fmtDateTime, shareOrDownload, safeName } from './util.js';
import { api } from './sync.js';
import * as E2E from './e2e.js';
import * as PDF from './afspdf.js';

export const STATUS = {
  offen: { name: 'offen', c: '#c8102e' },
  zugewiesen: { name: 'zugewiesen', c: '#f5a623' },
  uebernommen: { name: 'übernommen', c: '#0a84ff' },
  vorort: { name: 'an Einsatzstelle', c: '#5b21b6' },
  erledigt: { name: 'erledigt', c: '#34c759' },
};
// Fahrzeugstatus wie die Funkstatus (FMS) – vom Fahrzeug per Tipp gesetzt, an der AFS sichtbar
export const FMS = { 1: { name: 'Einsatzbereit Funk', c: '#f5c400', tc: '#7a5d00', on: '#1b1b1b' }, 2: { name: 'Auf Wache', c: '#2e9e4f' }, 3: { name: 'Einsatz übernommen', c: '#f08c00' }, 4: { name: 'Einsatzstelle an', c: '#c8102e' },
  5: { name: 'Sprechwunsch', c: '#0a84ff' }, 6: { name: 'Außer Dienst', c: '#5f6368' } };
// Werkzeuge, die bei der Anmeldung angegeben und in der Einsatzdepesche angefordert werden
export const TOOLS = { ms: 'Motorsäge', ws: 'Wassersauger', tp: 'Tauchpumpe' };
const toolTags = (t = []) => t.filter(k => TOOLS[k]).map(k => `<span class="tool-tag">${TOOLS[k]}</span>`).join('');
const fmsTag = (n, sm = '') => FMS[n] ? `<span class="fms-tag ${sm}" style="--c:${FMS[n].c};--on:${FMS[n].on || '#fff'}"><b>${n}</b>${FMS[n].name}</span>` : '';
// Priorität: 1 Sofort (rot), 2 Dringend (orange), 3 Normal (grün); alt: 'dringend' = 2
export const PRIO = { 1: { name: 'Sofort', c: '#c8102e' }, 2: { name: 'Dringend', c: '#f08c00' }, 3: { name: 'Normal', c: '#2e9e4f' } };
export const prioOf = j => j?.prio === 'dringend' ? 2 : PRIO[+j?.prio] ? +j.prio : 3;
const prioTag = j => { const p = prioOf(j); return `<span class="prio-tag p${p}" style="--pc:${PRIO[p].c}">${PRIO[p].name}</span>`; };
const MASS = ['Erkundung ohne Befund', 'Baum/Äste beseitigt', 'Wasser abgepumpt', 'Keller ausgepumpt', 'Sandsäcke verbaut', 'Straße gesperrt', 'Verkehrsabsicherung',
  'Dach/Gebäude gesichert', 'Gefahrenstelle abgesperrt', 'Ölspur abgestreut', 'Personen betreut', 'Übergabe an Bauhof/Gemeinde', 'Nachforderung nötig'];
const GPS_MOVE = 50, GPS_MAX = 60e3;     // senden bei > 50 m Bewegung oder spätestens jede Minute
const nr3 = n => String(n).padStart(3, '0');
const hhmm = t => t ? fmtTime(t) : '–';
const XR = room => room + ':x';

// ---------------------------------------------------------------- kleiner IndexedDB-Speicher (Fotos der AFS, Postausgang)
let dbP = null;
function db() {
  return dbP ||= new Promise((res, rej) => {
    const r = indexedDB.open('lagekarte-afs', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('p'); r.result.createObjectStore('out'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const tx = d.transaction(store, mode), st = tx.objectStore(store); const r = fn(st); tx.oncomplete = () => res(r?.result); tx.onerror = () => rej(tx.error); });
}
const idbGet = (s, k) => idb(s, 'readonly', st => st.get(k));
const idbPut = (s, k, v) => idb(s, 'readwrite', st => st.put(v, k));
const idbDel = (s, k) => idb(s, 'readwrite', st => st.delete(k));
const idbAll = s => idb(s, 'readonly', st => st.getAll());
export const photo = id => idbGet('p', id).catch(() => null);

// Gemeinsame Kanäle
let sb = null;
async function client() { return sb ||= await api(); }
function chan(topic) { return sb.channel(topic, { config: { private: true, broadcast: { self: false } } }); }
async function notify(topic, payload) {
  const c = chan(topic);
  try { const r = await c.httpSend('m', payload); if (r && r.success === false) throw new Error(r.error); }
  catch { try { await c.send({ type: 'broadcast', event: 'm', payload }); } catch {} }
  finally { try { sb.removeChannel(c); } catch {} }
}
async function putRows(room, rows) {
  const sealed = [];
  for (const r of rows) sealed.push({ unit: prefs.unit.id, room, id: r.id, kind: 'afs', data: await E2E.seal(r.data), u: Date.now(), deleted: false });
  const { error } = await sb.from('lk_items').upsert(sealed);
  if (error) throw error;
}
async function getRows(room, q = x => x) {
  const { data, error } = await q(sb.from('lk_items').select('id,data,u,deleted').eq('room', room));
  if (error) throw error;
  const out = [];
  for (const r of data || []) { if (r.deleted) continue; try { out.push({ id: r.id, u: r.u, data: await E2E.open(r.data) }); } catch {} }
  return out;
}

// ================================================================= AFS-Seite
let A = null;   // { room, chIn, chGps, veh: Map, lastU, timer }
let hooks = { isHost: () => false, readFax: null, approve: null, pending: () => 0 };
PDF.initAfsPdf({ vehicles: () => vehicles(), photo: id => photo(id), csv: e => csvBlob(e) });
export function initAfs(h) { hooks = { ...hooks, ...h }; }
const redraw = () => window.dispatchEvent(new Event('lk:afs'));
// Angemeldete Fahrzeuge, nach Status sortiert (1, 2, 3, 4), dann Name
export const fmsOf = v => FMS[v?.fms] && +v.fms !== 5 ? +v.fms : 1;
// Sprechwunsch (5) steht, bis die AFS quittiert (Zeile q:<uid>); der eigentliche Status bleibt dahinter erhalten
export const swOn = v => !!(v?.sw && !(A?.q.get(v.uid) >= v.sw));
export const dispFms = v => swOn(v) ? 5 : fmsOf(v);
export const vehicles = () => A ? [...A.veh.values()].sort((a, b) => dispFms(a) - dispFms(b) || String(a.label).localeCompare(String(b.label), 'de')) : [];
export const vehOf = vuid => A?.veh.get(vuid) || null;
// Einsatzaufträge nur an Fahrzeuge auf Status 1 oder 2
export const canTake = v => fmsOf(v) <= 2;
const lacks = (v, tools = []) => tools.filter(k => !(v.tools || []).includes(k));
// Auswahl: nur Status 1/2 und mit allen angeforderten Werkzeugen; andere ausgeblendet (zugewiesenes bleibt sichtbar)
const vehOpts = (vs, j, tools = j.tools || []) => vs.filter(v => v.uid === j.veh || (canTake(v) && !lacks(v, tools).length))
  .map(v => `<option value="${esc(v.uid)}" ${v.uid === j.veh ? 'selected' : ''}>${dispFms(v)} · ${esc(v.label)}${v.typ ? ' · ' + esc(v.typ) : ''}${busy(v.uid, j.id) ? ' (hat Auftrag)' : ''}</option>`).join('');
const hidden = (vs, j, tools = j.tools || []) => { const n = vs.filter(v => v.uid !== j.veh && !(canTake(v) && !lacks(v, tools).length)).length; return n ? `${n} Fahrzeug${n > 1 ? 'e' : ''} ausgeblendet (Status 3–6${tools.length ? ' oder Werkzeug fehlt' : ''})` : ''; };
export const afsOn = (e = S.e) => !!e?.afs;

export async function startAfs(e) {
  stopAfs();
  if (!e?.afs || !e.sync?.room) return;
  const room = e.sync.room;
  A = { room, veh: new Map(), q: new Map(), sw: new Map(), lastU: 0, timer: null };
  try { await client(); } catch { return; }
  if (!A || A.room !== room) return;
  A.chIn = chan(`lk:${room}:in`).on('broadcast', { event: 'm' }, () => pullAfs()).subscribe();
  A.chGps = chan(`lk:${room}:gps`).on('broadcast', { event: 'm' }, ({ payload }) => onPos(payload)).subscribe();
  A.timer = setInterval(pullAfs, 30e3);
  await pullAfs(true);
}
export function stopAfs() {
  if (!A) return;
  for (const sh of A.sw.values()) try { sh.close(); } catch {}
  clearInterval(A.timer);
  for (const c of [A.chIn, A.chGps]) try { sb?.removeChannel(c); } catch {}
  A = null; redraw();
}
async function onPos(p) {
  if (!A) return;
  try {
    const d = await E2E.open(p.d);
    const v = A.veh.get(d.uid); if (!v) return;
    v.pos = { ll: d.ll, acc: d.acc, t: d.t };
    redraw();
  } catch {}
}
let pulling = false;
async function pullAfs(full = false) {
  if (!A || pulling) return; pulling = true;
  try {
    const room = A.room;
    const rows = await getRows(XR(room), q => (full ? q : q.gt('u', A.lastU - 5000)).not('id', 'like', 'p:%'));
    if (!A || A.room !== room) return;
    // Fahrzeugliste immer vollständig abgleichen (Abmeldungen erkennen)
    const vRows = full ? rows.filter(r => r.id.startsWith('v:')) : await getRows(XR(room), q => q.like('id', 'v:%'));
    const seen = new Set(), chg = [];
    for (const r of rows) if (r.id.startsWith('q:')) A.q.set(r.id.slice(2), r.data.t);
    for (const r of vRows) { const old = A.veh.get(r.data.uid);
      if (r.data.sw && r.data.sw !== old?.sw && !(A.q.get(r.data.uid) >= r.data.sw)) chg.push({ t: r.data.sw, text: `${r.data.label}: Status 5 – Sprechwunsch` });
      if (old && r.data.fms && old.fms !== r.data.fms) chg.push({ t: r.data.fmsT || Date.now(), text: `${r.data.label}: Status ${r.data.fms} – ${FMS[r.data.fms]?.name || ''}` });
      seen.add(r.data.uid); A.veh.set(r.data.uid, { ...r.data, pos: old?.pos || null }); }
    if (chg.length && hooks.isHost() && S.e?.afs) commit(e => { for (const c of chg) e.log.push({ id: uid(), ...c }); });
    for (const id of [...A.veh.keys()]) if (!seen.has(id)) A.veh.delete(id);
    swPopups();
    for (const r of rows) A.lastU = Math.max(A.lastU, r.u);
    ingest(rows);
    ensureForces();
    redraw();
  } catch {} finally { pulling = false; }
}
// Sprechwunsch: auf jedem AFS-Gerät ein Fenster, bis eines quittiert
function swPopups() {
  if (!A) return;
  for (const [id, sh] of A.sw) if (!swOn(A.veh.get(id))) { A.sw.delete(id); try { sh.close(); } catch {} }
  for (const v of A.veh.values()) {
    if (!swOn(v) || A.sw.has(v.uid)) continue;
    const j = (S.e?.jobs || []).find(x => x.veh === v.uid && ['zugewiesen', 'uebernommen', 'vorort'].includes(x.status));
    const sh = sheet({ title: 'Sprechwunsch', body: `<div class="sw-pop"><span class="fms-tag" style="--c:${FMS[5].c}"><b>5</b>Sprechwunsch</span>
        <div class="sw-name">${esc(v.label)}</div><div class="hint">${esc([v.typ, v.gf ? 'GF ' + v.gf : ''].filter(Boolean).join(' · '))}</div>
        <div>seit ${fmtTime(v.sw)} · Status dahinter: ${fmsOf(v)} ${FMS[fmsOf(v)].name}${j ? ` · ESt ${nr3(j.nr)} ${esc(j.title || '')}` : ''}</div>
        <div class="hint">Fahrzeug über Funk ansprechen, dann quittieren.</div></div>`,
      buttons: [{ label: 'Später' }, { label: 'Quittieren', cls: 'primary', onClick: () => { quitSw(v); } }] });
    sh.el.classList.add('sw-alert');
    A.sw.set(v.uid, sh);
    const close = sh.onClose; sh.onClose = () => { if (A?.sw.get(v.uid) === sh && !swOn(A.veh.get(v.uid))) A.sw.delete(v.uid); close?.(); };
  }
}
export async function quitSw(v) {
  if (!A) return;
  const t = Date.now(); A.q.set(v.uid, t);
  try { await putRows(XR(A.room), [{ id: 'q:' + v.uid, data: { uid: v.uid, t } }]); notify(`lk:${A.room}:x`, { type: 'q', uid: v.uid }); } catch (err) { toast('Quittung nicht gesendet: ' + err.message, 4000); }
  if (hooks.isHost()) commit(e => { e.log.push({ id: uid(), t, text: `${v.label}: Sprechwunsch quittiert` }); });
  redraw();
}
// Status und Kurzberichte der Fahrzeuge in die Einsatzstellen übernehmen
function ingest(rows) {
  const e = S.e; if (!e?.afs) return;
  const changes = [];
  for (const r of rows) {
    const [p, id] = [r.id.slice(0, r.id.indexOf(':')), r.id.slice(r.id.indexOf(':') + 1)];
    const j = (e.jobs || []).find(x => x.id === id); if (!j) continue;
    if (p === 'st' && (j.ts?.[r.data.status] || 0) < r.data.t && j.veh === r.data.uid) changes.push(['st', j.id, r.data]);
    if (p === 'r' && (!j.report || j.report.t < r.data.t)) changes.push(['r', j.id, r.data]);
  }
  if (!changes.length) return;
  const host = hooks.isHost();
  commit(e => {
    for (const [k, id, d] of changes) {
      const j = e.jobs.find(x => x.id === id); if (!j) continue;
      j.ts ||= {};
      if (k === 'st') {
        j.ts[d.status] = d.t;
        for (const [k, t] of Object.entries(d.ts || {})) if (STATUS[k] && !j.ts[k]) j.ts[k] = t;   // Zwischenstände, die die AFS nicht einzeln gesehen hat
        if (ORDER.indexOf(d.status) > ORDER.indexOf(j.status)) j.status = d.status;
        if (host) e.log.push({ id: uid(), t: d.t, text: `ESt ${nr3(j.nr)}: ${j.vehName || 'Fahrzeug'} – ${STATUS[d.status].name}` });
      } else {
        j.report = d; j.status = 'erledigt'; j.ts.erledigt ||= d.t;
        if (host) e.log.push({ id: uid(), t: d.t, text: `ESt ${nr3(j.nr)} erledigt – Kurzbericht von ${j.vehName || 'Fahrzeug'}${d.photos?.length ? ` (${d.photos.length} Foto${d.photos.length > 1 ? 's' : ''})` : ''}` });
      }
    }
  });
  for (const [k, , d] of changes) if (k === 'r') fetchPhotos(d.photos || []);
}
const ORDER = ['offen', 'zugewiesen', 'uebernommen', 'vorort', 'erledigt'];
async function fetchPhotos(ids) {
  if (!A) return;
  for (const pid of ids) {
    if (await photo(pid)) continue;
    try { const [r] = await getRows(XR(A.room), q => q.eq('id', 'p:' + pid)); if (r) await idbPut('p', pid, r.data.data); } catch {}
  }
  redraw();
}
// Angemeldete Fahrzeuge in der Kräfteübersicht (ohne Gruppenführer)
function ensureForces() {
  const e = S.e; if (!e?.afs || !hooks.isHost()) return;
  // Mannstärke aus der Anmeldung: 1 Unterführer (GF) + Rest Mannschaft
  const st = v => { const n = Math.max(0, +v.staerke || 0); return n ? [0, 1, n - 1] : [0, 1, 8]; };
  const key = v => JSON.stringify([v.label, v.typ, v.gf, v.staerke, v.tools]);
  const reg = vehicles().filter(v => key(v) !== key(e.afsUnits?.[v.uid] || {}));
  if (reg.length) commit(e => { e.afsUnits ||= {}; for (const v of reg) e.afsUnits[v.uid] = { label: v.label, typ: v.typ || '', gf: v.gf || '', staerke: +v.staerke || 0, tools: v.tools || [], t: e.afsUnits[v.uid]?.t || v.t || Date.now() }; });
  const add = vehicles().filter(v => !(e.forces || []).some(f => f.afsUid === v.uid));
  const upd = vehicles().filter(v => +v.staerke && (e.forces || []).some(f => f.afsUid === v.uid && String(f.staerke) !== String(st(v))));
  if (!add.length && !upd.length) return;
  commit(e => { e.forces ||= [];
    for (const v of upd) { const f = e.forces.find(x => x.afsUid === v.uid); if (f) f.staerke = st(v); }
    for (const v of add) {
    e.forces.push({ id: uid(), t: Date.now(), typ: v.typ || '', name: v.label, org: 'fw', staerke: st(v), pa: 0, status: 'vorort', sec: null, funk: '', auftrag: '', afsUid: v.uid });
    e.log.push({ id: uid(), t: Date.now(), text: `Fahrzeug angemeldet: ${v.label}${v.typ ? ' (' + v.typ + ')' : ''}` });
  } });
}
// Vor dem Beenden: alle Fotos sichern, danach den Austauschraum löschen
export async function beforeEnd(room) {
  if (!S.e?.afs) return;
  try {
    await client();
    const photos = (S.e.jobs || []).flatMap(j => j.report?.photos || []);
    await fetchPhotos(photos);
    await sb.from('lk_items').delete().eq('unit', prefs.unit.id).eq('room', XR(room));
  } catch {}
}

// ---------------------------------------------------------------- Einsatzstellen anlegen / zuweisen
async function sendJob(j) {
  if (!A) return;
  await putRows(XR(A.room), [{ id: 'a:' + j.id, data: { id: j.id, nr: j.nr, title: j.title, adr: j.adr, ll: j.ll || null, prio: prioOf(j), hint: j.hint || '', tools: j.tools || [], veh: j.veh || null, t: Date.now() } }]);
  notify(`lk:${A.room}:x`, { type: 'job' });
}
export function jobDlg(j0 = null, geocode = null) {
  const e = S.e; if (!e?.afs) return;
  const j = j0 || {};
  const vs = vehicles();
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = ev => ev.preventDefault();
  body.innerHTML = `${!j0 && hooks.readFax ? `<div class="row"><label class="btn">📷 Fax fotografieren<input type="file" accept="image/*" capture="environment" hidden data-fax></label><label class="btn">🖼 Bild wählen<input type="file" accept="image/*" hidden data-fax></label><span class="hint fax-st"></span></div>` : ''}
    <label>Stichwort / Meldebild<input class="input" name="title" value="${esc(j.title || '')}" placeholder="z. B. THL Baum auf Straße" autocomplete="off"></label>
    <label>Adresse<input class="input" name="adr" value="${esc(j.adr || '')}" placeholder="Straße Hausnummer, Ort" autocomplete="off"></label>
    <label>Hinweis an das Fahrzeug<textarea class="input" name="hint" rows="2" placeholder="z. B. Anrufer wartet vor Ort, Tel. über AFS">${esc(j.hint || '')}</textarea></label>
    <div class="lv-pick"><span class="lv-pick-t">Priorität</span><div class="seg-row prio-pick">${[1, 2, 3].map(p => `<label class="seg-btn${prioOf(j) === p ? ' on' : ''}" style="--pc:${PRIO[p].c}"><input type="radio" name="prio" value="${p}" ${prioOf(j) === p ? 'checked' : ''}>${PRIO[p].name}</label>`).join('')}</div></div>
    <div class="lv-pick"><span class="lv-pick-t">Benötigtes Gerät</span><div class="tool-pick">${Object.entries(TOOLS).map(([k, n]) => `<label class="check"><input type="checkbox" name="tools" value="${k}" ${(j.tools || []).includes(k) ? 'checked' : ''}> ${n}</label>`).join('')}</div></div>
    <label>Fahrzeug<select class="input" name="veh"><option value="">– noch nicht zuweisen –</option>${vehOpts(vs, j)}</select></label>
    <div class="hint veh-hid">${hidden(vs, j)}</div><div class="hint">Aufträge gehen nur an Fahrzeuge auf Status 1 oder 2, die das benötigte Gerät haben.</div>`;
  let faxNr = j.lnr || '';
  body.addEventListener('change', ev => {
    if (ev.target.name === 'tools') { const tl = new FormData(body).getAll('tools'), sel = body.elements.veh, cur = sel.value;
      sel.innerHTML = `<option value="">– noch nicht zuweisen –</option>${vehOpts(vs, { ...j, veh: cur || j.veh }, tl)}`; if (![...sel.options].some(o => o.value === cur && cur && !lacks(vs.find(v => v.uid === cur) || {}, tl).length)) sel.value = '';
      body.querySelector('.veh-hid').textContent = hidden(vs, { ...j, veh: sel.value || null }, tl); }
    if (ev.target.name === 'prio') body.querySelectorAll('.prio-pick .seg-btn').forEach(l => l.classList.toggle('on', l.querySelector('input').checked)); });
  body.querySelectorAll('[data-fax]').forEach(inp => inp.addEventListener('change', async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    const st = body.querySelector('.fax-st'); st.textContent = 'Fax wird gelesen…';
    try {
      const r = await hooks.readFax(f, t => { st.textContent = t; });
      if (!r || r._unreadable) { st.textContent = 'Fax nicht sicher lesbar – bitte von Hand eintragen.'; return; }
      const sw = String(r.schlagwort || '').replace(/^#?[A-Z]{1,3}\d{3,5}#/, '').replace(/#/g, ' ').trim();
      body.elements.title.value = [r.stichwort, sw].filter(Boolean).join(' – ') || body.elements.title.value;
      body.elements.adr.value = [r.strasse, r.ort].filter(Boolean).join(', ') || body.elements.adr.value;
      if (r.bemerkung && !body.elements.hint.value) body.elements.hint.value = r.bemerkung.slice(0, 300);
      faxNr = r.nr || faxNr;
      if (r.koord) j.ll = [+r.koord.lat.toFixed(6), +r.koord.lng.toFixed(6)];
      st.textContent = 'Übernommen – bitte prüfen';
    } catch (err) { st.textContent = 'Texterkennung fehlgeschlagen: ' + err.message; }
  }));
  sheet({ title: j0 ? `Einsatzstelle ${nr3(j.nr)}` : 'Neue Einsatzstelle', body, wide: true, buttons: [
    ...(j0 ? [{ label: 'Löschen', cls: 'danger', onClick: async () => {
      if (!await confirmDlg(`Einsatzstelle ${nr3(j.nr)} löschen?`, 'Löschen', true)) return false;
      commit(e => { e.jobs = e.jobs.filter(x => x.id !== j.id); e.log.push({ id: uid(), t: Date.now(), text: `ESt ${nr3(j.nr)} gelöscht` }); });
      if (A) { await sb.from('lk_items').delete().eq('unit', prefs.unit.id).eq('room', XR(A.room)).eq('id', 'a:' + j.id); notify(`lk:${A.room}:x`, { type: 'job' }); }
    } }] : []),
    { label: 'Abbrechen' },
    { label: j0 ? 'Speichern' : 'Anlegen', cls: 'primary', onClick: () => {
      const f = new FormData(body), title = f.get('title').trim(), adr = f.get('adr').trim(), veh = f.get('veh') || null;
      if (!title && !adr) { toast('Bitte Stichwort oder Adresse eintragen', 3000); return false; }
      const v = vs.find(x => x.uid === veh);
      if (v && veh !== (j.veh || null) && !canTake(v)) { toast(`${v.label} ist auf Status ${dispFms(v)} – Aufträge nur an Fahrzeuge auf Status 1 oder 2`, 4500); return false; }
      if (v && veh !== (j.veh || null) && lacks(v, f.getAll('tools')).length) { toast(`${v.label} hat kein(e) ${lacks(v, f.getAll('tools')).map(k => TOOLS[k]).join(', ')}`, 4500); return false; }
      let id = j.id, nr = j.nr;
      commit(e => {
        e.jobs ||= [];
        let x = e.jobs.find(y => y.id === id);
        if (!x) {
          nr = Math.max(0, ...e.jobs.map(y => y.nr || 0)) + 1; id = uid();
          x = { id, nr, t: Date.now(), status: 'offen', ts: {}, ll: j.ll || null };
          e.jobs.push(x);
          e.log.push({ id: uid(), t: Date.now(), text: `ESt ${nr3(nr)} angelegt: ${[title, adr].filter(Boolean).join(' – ')}` });
        }
        const adrChanged = x.adr !== adr;
        Object.assign(x, { title, adr, hint: f.get('hint').trim(), prio: +f.get('prio') || 3, tools: f.getAll('tools'), lnr: faxNr || x.lnr || '' });
        if (adrChanged && !j.ll) x.ll = null;
        if (veh !== (x.veh || null)) {
          x.veh = veh; x.vehName = v ? v.label : ''; x.gf = v?.gf || '';
          if (veh) { x.status = 'zugewiesen'; x.ts.zugewiesen = Date.now(); e.log.push({ id: uid(), t: Date.now(), text: `ESt ${nr3(x.nr)} an ${v.label}` }); }
          else if (x.status !== 'erledigt') x.status = 'offen';
        }
      });
      const done = () => { const x = S.e.jobs.find(y => y.id === id); if (x && (x.veh || j0?.veh)) sendJob(x).catch(err => toast('Auftrag nicht gesendet: ' + err.message, 5000)); };
      const x = S.e.jobs.find(y => y.id === id);
      if (x && !x.ll && x.adr && geocode) geocode(x.adr).then(ll => { if (ll) commit(e => { const y = e.jobs.find(z => z.id === id); if (y) y.ll = ll; }); done(); }, done);
      else done();
    } },
  ] });
}
export function assign(jobId, vehUid) {
  const v = vehicles().find(x => x.uid === vehUid);
  const j0 = S.e.jobs.find(y => y.id === jobId);
  if (v && j0?.veh !== vehUid && !canTake(v)) { toast(`${v.label} ist auf Status ${dispFms(v)} – Aufträge nur an Fahrzeuge auf Status 1 oder 2`, 4500); redraw(); return; }
  if (v && j0?.veh !== vehUid && lacks(v, j0?.tools).length) { toast(`${v.label} hat kein(e) ${lacks(v, j0.tools).map(k => TOOLS[k]).join(', ')}`, 4500); redraw(); return; }
  commit(e => {
    const x = e.jobs.find(y => y.id === jobId); if (!x) return;
    x.veh = vehUid || null; x.vehName = v?.label || ''; x.gf = v?.gf || '';
    if (vehUid) { x.status = 'zugewiesen'; (x.ts ||= {}).zugewiesen = Date.now(); e.log.push({ id: uid(), t: Date.now(), text: `ESt ${nr3(x.nr)} an ${v?.label || 'Fahrzeug'}` }); }
    else if (x.status !== 'erledigt') x.status = 'offen';
  });
  const x = S.e.jobs.find(y => y.id === jobId);
  if (x) sendJob(x).catch(err => toast('Auftrag nicht gesendet: ' + err.message, 5000));
}
const busy = (vuid, except) => (S.e?.jobs || []).some(j => j.veh === vuid && j.id !== except && ['zugewiesen', 'uebernommen', 'vorort'].includes(j.status));
export async function kick(v) {
  if (!A || !await confirmDlg(`${v.label} aus der Lage ausbuchen? Die Ortung auf dem Gerät endet sofort, offene Aufträge werden wieder frei.`, 'Ausbuchen', true)) return;
  await sb.from('lk_items').delete().eq('unit', prefs.unit.id).eq('room', XR(A.room)).eq('id', 'v:' + v.uid);
  notify(`lk:${A.room}:x`, { type: 'kick', uid: v.uid });
  commit(e => {
    for (const j of e.jobs || []) if (j.veh === v.uid && j.status !== 'erledigt') { j.veh = null; j.vehName = ''; j.status = 'offen'; }
    e.log.push({ id: uid(), t: Date.now(), text: `${v.label} ausgebucht (AFS)` });
  });
  A.veh.delete(v.uid); redraw();
  for (const j of S.e.jobs || []) if (!j.veh && j.status === 'offen') sendJob(j).catch(() => {});
}

// ---------------------------------------------------------------- AFS-Ansicht
const ACTIVE = ['zugewiesen', 'uebernommen', 'vorort'];
const byPrio = (a, b) => prioOf(a) - prioOf(b) || a.nr - b.nr;
export const jobCounts = (e = S.e) => { const j = e?.jobs || []; return { open: j.filter(x => x.status === 'offen').length, run: j.filter(x => ACTIVE.includes(x.status)).length, done: j.filter(x => x.status === 'erledigt').length, all: j.length }; };
export const crewTotal = (e = S.e) => { const vs = vehicles(), sum = a => a.reduce((x, y) => x + (+y || 0), 0);
  const fBy = new Map((e?.forces || []).filter(f => f.afsUid).map(f => [f.afsUid, f]));
  return sum(vs.map(v => +v.staerke || sum(fBy.get(v.uid)?.staerke || []))) + sum((e?.forces || []).filter(f => (!f.afsUid || !vs.some(v => v.uid === f.afsUid)) && f.status !== 'ab').map(f => sum(f.staerke || []))); };
const jobCard = (j, vs) => `<div class="afs-job ${j.status}" data-job="${j.id}" style="--c:${STATUS[j.status].c}">
    <div class="afs-jh"><b class="afs-nr">${nr3(j.nr)}</b><b>${esc(j.title || 'Einsatzstelle')}</b>${prioTag(j)}${toolTags(j.tools)}<span class="afs-st">${STATUS[j.status].name}</span></div>
    <div class="afs-adr">${esc(j.adr || '')}${j.ll ? '' : j.adr ? ' <small class="warn">(Adresse nicht gefunden)</small>' : ''}</div>
    <div class="afs-jf"><select class="input small" data-assign><option value="">– Fahrzeug –</option>${vehOpts(vs, j)}${j.veh && !vs.some(v => v.uid === j.veh) ? `<option value="${esc(j.veh)}" selected>${esc(j.vehName)} (abgemeldet)</option>` : ''}</select>
      <small>${j.ts?.zugewiesen ? 'zugew. ' + hhmm(j.ts.zugewiesen) : 'eingegangen ' + hhmm(j.t)}${j.ts?.vorort ? ' · vor Ort ' + hhmm(j.ts.vorort) : ''}</small></div></div>`;
export function renderAfs() {
  const el = $('#afsView'); const e = S.e; if (!el || !e?.afs) return;
  const all = e.jobs || [], open = all.filter(j => j.status === 'offen').sort(byPrio), run = all.filter(j => ACTIVE.includes(j.status)).sort(byPrio);
  const vs = vehicles(), pend = hooks.pending(), c = jobCounts(e);
  const age = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'gerade' : `vor ${m} min`; };
  el.innerHTML = `<div class="page afs-page">
    <div class="afs-bar"><button class="btn primary" data-afs="new">+ Einsatzstelle</button>
      ${pend ? `<button class="btn warn-btn" data-afs="approve">${pend} Freigabe${pend > 1 ? 'n' : ''} offen</button>` : ''}
      <span class="afs-sum"><span class="st-dot" style="--c:${STATUS.offen.c}"></span>${c.open} nicht bearbeitet · <span class="st-dot" style="--c:${STATUS.uebernommen.c}"></span>${c.run} laufend · <span class="st-dot" style="--c:${STATUS.erledigt.c}"></span>${c.done} abgeschlossen</span></div>
    <div class="afs-cols"><div class="afs-jobs">
      <h4 class="sub">Nicht bearbeitet (${open.length}) <small>nach Priorität</small></h4>${open.map(j => jobCard(j, vs)).join('') || '<div class="hint">Keine offenen Einsatzstellen. Mit „+ Einsatzstelle“ anlegen (auch per Fax-Foto).</div>'}
      <h4 class="sub">Laufend (${run.length})</h4>${run.map(j => jobCard(j, vs)).join('') || '<div class="hint">Kein Fahrzeug im Auftrag.</div>'}
      ${c.done ? `<button class="btn afs-done-link" data-afs="done">${c.done} abgeschlossene Einsätze ansehen</button>` : ''}</div>
      <aside class="afs-veh"><h4 class="sub">Fahrzeuge (${vs.length})</h4>${vs.map(v => { const j = all.find(x => x.veh === v.uid && ACTIVE.includes(x.status));
        return `<div class="afs-v ${j ? 'busy' : 'free'}"><div><b>${esc(v.label)}</b><small>${esc([v.typ, v.gf ? 'GF ' + v.gf : '', +v.staerke ? v.staerke + ' Kräfte' : ''].filter(Boolean).join(' · '))}</small>${v.tools?.length ? `<span>${toolTags(v.tools)}</span>` : ''}
          ${fmsTag(dispFms(v), 'sm')}${swOn(v) ? `<button class="btn small sw-btn" data-sw="${esc(v.uid)}">Sprechwunsch quittieren</button>` : ''}${j ? `<span class="av-stat sm" style="--c:${STATUS[j.status].c}">ESt ${nr3(j.nr)} · ${STATUS[j.status].name}</span>` : ''}<small>${v.pos ? '📍 ' + age(v.pos.t) : 'kein Standort'}</small></div><button class="btn small" data-kick="${esc(v.uid)}">Ausbuchen</button></div>`; }).join('') || '<div class="hint">Noch kein Fahrzeug angemeldet. Fahrzeuge treten mit dem Gast-Link (QR-Code unter „Einheit“) bei und melden sich als Fahrzeug mit Gruppenführer an.</div>'}</aside></div></div>`;
}
// Reiter „Abgeschlossen“: erledigte Einsatzstellen mit Kurzberichten
export function renderAfsDone() {
  const el = $('#afsDoneView'); const e = S.e; if (!el || !e?.afs) return;
  const done = (e.jobs || []).filter(j => j.status === 'erledigt').sort((a, b) => (b.ts?.erledigt || 0) - (a.ts?.erledigt || 0) || b.nr - a.nr);
  el.innerHTML = `<div class="page afs-page">
    <div class="afs-bar"><h2>Abgeschlossene Einsätze (${done.length})</h2><span class="spacer"></span><button class="btn primary" data-afs="total">Gesamtbericht (PDF)</button><button class="btn" data-afs="listpdf">Einsatzliste (PDF)</button><button class="btn" data-afs="csv">Liste Landkreis (CSV)</button><button class="btn" data-afs="folder">Berichtsmappe (ZIP)</button></div>
    <p class="hint">Gesamtbericht mit Wetterverlauf, allen Einsatzstellen und Zeiten, Fahrzeugen mit Gruppenführer und Unterschrift Leiter AFS. Die Berichtsmappe enthält zusätzlich jeden Kurzbericht als eigene PDF-Datei und die Einsatzliste.${S.e.afsSign ? ` Unterschrieben von ${esc(S.e.afsSign.name)} um ${hhmm(S.e.afsSign.t)}.` : ''}</p>
    ${done.length ? `<div class="tbl-wrap"><table class="ftable afs-done"><thead><tr><th>Nr.</th><th>Stichwort</th><th>Einsatzort</th><th>Prio</th><th>Fahrzeug</th><th>Gruppenführer</th><th>Zugewiesen</th><th>Erledigt</th><th>Bericht</th></tr></thead><tbody>
      ${done.map(j => `<tr data-rep="${j.id}"><td class="num"><b>${nr3(j.nr)}</b></td><td>${esc(j.title || '')}${toolTags(j.tools)}</td><td>${esc(j.adr || '')}</td><td>${prioTag(j)}</td><td>${esc(j.vehName || '')}</td><td>${esc(j.report?.gf || j.gf || '')}</td>
        <td class="num">${hhmm(j.ts?.zugewiesen)}</td><td class="num">${hhmm(j.ts?.erledigt)}</td><td>${j.report ? `<button class="btn small" data-rep="${j.id}">Bericht${j.report.photos?.length ? ` · ${j.report.photos.length} 📷` : ''}</button> <button class="btn small" data-rpdf="${j.id}">PDF</button>` : '–'}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty-state"><p>Noch keine abgeschlossenen Einsätze.</p><p class="hint">Sobald ein Fahrzeug seinen Kurzbericht schickt, erscheint die Einsatzstelle hier.</p></div>'}
  </div>`;
}
export function wireAfs(geocode) {
  for (const el of [$('#afsView'), $('#afsDoneView')]) {
  if (!el || el._wired) continue; el._wired = true;
  el.addEventListener('click', ev => {
    const a = ev.target.closest('[data-afs]')?.dataset.afs;
    if (a === 'new') return jobDlg(null, geocode);
    if (a === 'approve') return hooks.approve?.();
    if (a === 'csv') return exportCsv();
    if (a === 'print') return printReports();
    if (a === 'total') return PDF.exportTotal();
    if (a === 'listpdf') return PDF.exportList();
    if (a === 'folder') return PDF.exportFolder();
    const rp = ev.target.closest('[data-rpdf]'); if (rp) { const j = S.e.jobs.find(x => x.id === rp.dataset.rpdf); if (j) PDF.exportReport(j); return; }
    if (a === 'done') return window.dispatchEvent(new CustomEvent('lk:mode', { detail: 'afsdone' }));
    const sw = ev.target.closest('[data-sw]'); if (sw) { const v = vehOf(sw.dataset.sw); if (v) quitSw(v); return; }
    const rep = ev.target.closest('[data-rep]'); if (rep) return reportDlg(rep.dataset.rep);
    const k = ev.target.closest('[data-kick]'); if (k) { const v = vehicles().find(x => x.uid === k.dataset.kick); if (v) kick(v); return; }
    if (ev.target.closest('select,button')) return;
    const jb = ev.target.closest('[data-job]'); if (jb) jobDlg(S.e.jobs.find(x => x.id === jb.dataset.job), geocode);
  });
  el.addEventListener('change', ev => {
    const s = ev.target.closest('[data-assign]'); if (!s) return;
    assign(s.closest('[data-job]').dataset.job, s.value || null);
  });
  }
}
async function reportDlg(id) {
  const j = S.e.jobs.find(x => x.id === id); if (!j?.report) return;
  const r = j.report;
  const imgs = await Promise.all((r.photos || []).map(photo));
  sheet({ title: `Kurzbericht ESt ${nr3(j.nr)}`, wide: true, body: `<div class="afs-kv">
    <div><b>Einsatzstelle</b><span>${esc(j.title)} · ${esc(j.adr)}</span></div>
    <div><b>Fahrzeug</b><span>${esc(j.vehName || '')}</span></div><div><b>Gruppenführer</b><span>${esc(r.gf || '')}</span></div>
    <div><b>Zeit</b><span>${esc(r.beginn || '')} – ${esc(r.ende || '')}</span></div><div><b>Einsatzkräfte</b><span>${esc(r.kraefte || '')}</span></div>
    <div><b>Maßnahmen</b><span>${esc((r.mass || []).join(', '))}</span></div><div><b>Bemerkung</b><span>${esc(r.text || '')}</span></div></div>
    <div class="afs-photos">${imgs.map(s => s ? `<img src="${s}" alt="">` : '<div class="hint">Foto wird geladen…</div>').join('')}</div>`,
    buttons: [{ label: 'Schließen' }, { label: 'Als PDF', cls: 'primary', onClick: () => { PDF.exportReport(j); } }] });
}

// ---------------------------------------------------------------- Liste für den Landkreis / Berichte
// Vorläufiges Format (Semikolon-CSV für Excel) – wird an die Vorlage des Landkreises angepasst
export function exportCsv(e = S.e) { shareOrDownload(csvBlob(e), safeName(e.title) + '_Einsatzliste.csv'); }
export function csvBlob(e = S.e) {
  const cols = ['Lfd. Nr.', 'Datum', 'Eingang', 'Leitstellen-Nr.', 'Stichwort', 'Einsatzort', 'Fahrzeug', 'Gruppenführer', 'Zugewiesen', 'Übernommen', 'An Einsatzstelle', 'Erledigt', 'Beginn', 'Ende', 'Einsatzkräfte', 'Maßnahmen', 'Bemerkung', 'Fotos', 'Status'];
  const q = v => { v = String(v ?? ''); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = (e.jobs || []).slice().sort((a, b) => a.nr - b.nr).map(j => [nr3(j.nr), new Date(j.t).toLocaleDateString('de-DE'), hhmm(j.t), j.lnr || '', j.title, j.adr, j.vehName || '', j.report?.gf || j.gf || '',
    hhmm(j.ts?.zugewiesen), hhmm(j.ts?.uebernommen), hhmm(j.ts?.vorort), hhmm(j.ts?.erledigt), j.report?.beginn || '', j.report?.ende || '', j.report?.kraefte || '', (j.report?.mass || []).join(', '), j.report?.text || '', j.report?.photos?.length || 0, STATUS[j.status].name]);
  const csv = '﻿' + [cols, ...rows].map(r => r.map(q).join(';')).join('\r\n');
  return new Blob([csv], { type: 'text/csv;charset=utf-8' });
}
export async function printReports(e = S.e) {
  const jobs = (e.jobs || []).slice().sort((a, b) => a.nr - b.nr);
  const parts = [];
  for (const j of jobs) {
    const r = j.report || {};
    const imgs = (await Promise.all((r.photos || []).map(photo))).filter(Boolean);
    parts.push(`<section class="pr-job"><h3>ESt ${nr3(j.nr)} – ${esc(j.title)}</h3>
      <table><tr><th>Einsatzort</th><td>${esc(j.adr)}</td><th>Status</th><td>${STATUS[j.status].name}</td></tr>
      <tr><th>Fahrzeug</th><td>${esc(j.vehName || '')}</td><th>Gruppenführer</th><td>${esc(r.gf || j.gf || '')}</td></tr>
      <tr><th>Eingang</th><td>${hhmm(j.t)}</td><th>Zeit vor Ort</th><td>${esc(r.beginn || hhmm(j.ts?.vorort))} – ${esc(r.ende || hhmm(j.ts?.erledigt))}</td></tr>
      <tr><th>Maßnahmen</th><td colspan="3">${esc((r.mass || []).join(', '))}</td></tr><tr><th>Bemerkung</th><td colspan="3">${esc(r.text || '')}</td></tr></table>
      ${imgs.length ? `<div class="pr-img">${imgs.map(s => `<img src="${s}">`).join('')}</div>` : ''}</section>`);
  }
  let pa = $('#printArea'); if (!pa) { pa = document.createElement('div'); pa.id = 'printArea'; document.body.append(pa); }
  pa.innerHTML = `<h2>${esc(e.title)} – Einsatzstellen (${jobs.length})</h2><p>Stand ${fmtDateTime(Date.now())}</p>${parts.join('')}`;
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => { window.print(); setTimeout(done, 1500); }, 300);
}

// ---------------------------------------------------------------- Karte der AFS
export function drawAfs(L, layer) {
  layer.clearLayers();
  const e = S.e; if (!e?.afs) return;
  for (const j of e.jobs || []) {
    if (!j.ll) continue;
    const ic = L.divIcon({ className: 'afs-pin', html: `<span class="p${prioOf(j)}" style="--c:${STATUS[j.status].c};--pc:${PRIO[prioOf(j)].c}">${nr3(j.nr)}</span>`, iconSize: [40, 24], iconAnchor: [20, 12] });
    L.marker(j.ll, { icon: ic, pane: 'hyd' }).bindPopup(`<b>ESt ${nr3(j.nr)}</b> ${esc(j.title)}<br>${esc(j.adr)}<br>${STATUS[j.status].name}${j.vehName ? ' · ' + esc(j.vehName) : ''}`).addTo(layer);
  }
  for (const v of vehicles()) {
    if (!v.pos) continue;
    const old = Date.now() - v.pos.t > 5 * 60e3;
    const ic = L.divIcon({ className: 'afs-car' + (old ? ' old' : ''), html: `<span>${(n => `<i class="fms-n" style="--c:${FMS[n].c};--on:${FMS[n].on || '#fff'}">${n}</i>`)(dispFms(v))} ${esc(v.label.replace(/^(Florian|FL)\s+/i, ''))}</span>`, iconSize: [150, 22], iconAnchor: [10, 11] });
    L.marker(v.pos.ll, { icon: ic, pane: 'hyd' }).bindPopup(`<b>${esc(v.label)}</b><br>${esc(v.typ || '')}<br>Status ${dispFms(v)} – ${FMS[dispFms(v)].name}${v.gf ? '<br>GF ' + esc(v.gf) : ''}<br>Standort ${fmtTime(v.pos.t)} (± ${Math.round(v.pos.acc)} m)`).addTo(layer);
  }
}

// ================================================================= Fahrzeug-Seite
let V = null;   // { room, title, me, reg, jobs: Map, chX, watch, pos, sent, sentT, wake, timer, onEnd }
export const vehicleActive = () => !!V;
export async function openVehicle({ room, title, as, myUid, onEnd, onWork }) {
  if (V?.room === room) return showVeh();
  stopVehicle();
  V = { room, title, as, myUid, onEnd, onWork, jobs: new Map(), done: new Set(), maps: [], reg: null, pos: null, sent: null, sentT: 0 };
  document.body.dataset.screen = 'afsveh';
  renderVeh('Verbinde mit der AFS…');
  try { await client(); } catch (err) { renderVeh('Keine Verbindung: ' + err.message); return; }
  if (!V) return;
  V.chX = chan(`lk:${room}:x`).on('broadcast', { event: 'm' }, ({ payload }) => {
    if (payload?.type === 'kick' && payload.uid === V?.myUid) return ended('Die AFS hat dieses Fahrzeug aus der Lage ausgebucht.');
    pullVeh();
  }).subscribe();
  // Schon angemeldet (z. B. nach Neuladen)? Dann direkt weiter, die Angaben liegen verschlüsselt auf dem Server
  try { const [r] = await getRows(XR(room), q => q.eq('id', 'v:' + myUid)); if (r) V.reg = r.data; } catch {}
  if (V.reg) startGps();
  V.timer = setInterval(() => { pullVeh(); flushOut(); }, 30e3);
  await pullVeh(); flushOut();
  showVeh();
}
function showVeh() { if (V) { document.body.dataset.screen = 'afsveh'; renderVeh(); } }
export function stopVehicle(msg) {
  if (!V) return;
  stopGps(); clearInterval(V.timer);
  try { sb?.removeChannel(V.chX); } catch {}
  const onEnd = V.onEnd; V = null;
  $('#afsVeh') && ($('#afsVeh').innerHTML = '');
  if (msg) { toast(msg, 6000); onEnd?.(); }
}
function ended(msg) { stopVehicle(msg); }
async function pullVeh() {
  if (!V) return;
  try {
    const rows = await getRows(XR(V.room), q => q.or(`id.like."a:%",id.eq."v:${V.myUid}",id.eq."q:${V.myUid}"`));
    if (!V) return;
    const me = rows.find(r => r.id === 'v:' + V.myUid);
    if (V.reg && !me) return ended('Dieses Fahrzeug wurde aus der Lage ausgebucht.');
    // Sprechwunsch von der AFS quittiert?
    const qt = rows.find(r => r.id === 'q:' + V.myUid)?.data.t || 0;
    if (V.reg?.sw && qt >= V.reg.sw) { V.reg = { ...V.reg, sw: 0 }; signal.ok(); toast('Sprechwunsch von der AFS quittiert', 4000); }
    // Aufträge mit Kurzbericht sind für das Fahrzeug erledigt und verschwinden (auch nach Neuladen)
    const { data: reps } = await sb.from('lk_items').select('id').eq('room', XR(V.room)).like('id', 'r:%');
    for (const r of reps || []) V.done.add(r.id.slice(2));
    const mine = rows.filter(r => r.id.startsWith('a:') && r.data.veh === V.myUid && !V.done.has(r.data.id)).map(r => r.data);
    const fresh = mine.filter(j => !V.jobs.has(j.id));
    for (const [id, j] of V.jobs) if (!mine.some(m => m.id === id) && !j.done) V.jobs.delete(id);   // entzogen
    for (const j of mine) V.jobs.set(j.id, { ...V.jobs.get(j.id), ...j });
    renderVeh();
    if (fresh.length && V.reg) for (const j of fresh) popJob(V.jobs.get(j.id));
  } catch {}
}
// Mannstärke und Gerät (Anmeldung und „Angaben ändern“)
const crewFields = (r = {}) => `<label>Mannstärke (Einsatzkräfte inkl. Gruppenführer)<input class="input" type="number" inputmode="numeric" min="1" max="60" name="staerke" value="${+r.staerke || ''}" placeholder="z. B. 9"></label>
  <div class="lv-pick"><span class="lv-pick-t">Gerät an Bord</span><div class="tool-pick">${Object.entries(TOOLS).map(([k, n]) => `<label class="check"><input type="checkbox" name="tools" value="${k}" ${(r.tools || []).includes(k) ? 'checked' : ''}> ${n}</label>`).join('')}</div></div>`;
function editCrew() {
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = ev => ev.preventDefault();
  body.innerHTML = `<label>Gruppenführer<input class="input" name="gf" value="${esc(V.reg.gf || '')}"></label>${crewFields(V.reg)}`;
  sheet({ title: 'Angaben ändern', body, buttons: [{ label: 'Abbrechen' }, { label: 'Senden', cls: 'primary', onClick: async () => {
    const fd = new FormData(body), gf = fd.get('gf').trim(), staerke = +fd.get('staerke') || 0;
    if (!gf || !staerke) { toast('Gruppenführer und Mannstärke angeben', 3000); return false; }
    const reg = { ...V.reg, gf, staerke, tools: fd.getAll('tools') };
    try { await putRows(XR(V.room), [{ id: 'v:' + V.myUid, data: reg }]); } catch (err) { signal.err(); toast('Nicht gesendet: ' + err.message, 4000); return false; }
    V.reg = reg; notify(`lk:${V.room}:in`, { type: 'v' }); signal.ok(); renderVeh();
  } }] });
}
function renderVeh(msg = '') {
  const el = $('#afsVeh'); if (!el || !V) return;
  const gps = !!V.watch;
  const head = `<header class="av-head"><div><b>AFS-Lage: ${esc(V.title)}</b><small>${esc(V.as?.label || 'Fahrzeug')}${V.reg?.gf ? ' · GF ' + esc(V.reg.gf) : ''}</small></div>
    ${gps ? `<span class="gps-on" title="Standort wird an die AFS übertragen">📍 Ortung aktiv</span>` : ''}</header>`;
  if (msg) { el.innerHTML = head + `<div class="av-body"><div class="hint">${esc(msg)}</div></div>`; return; }
  if (!V.reg) {
    el.innerHTML = head + `<div class="av-body"><form class="form av-reg"><div class="hint">Anmeldung bei der Abschnittsführungsstelle. Fahrzeug: <b>${esc(V.as?.label || '')}</b>${V.as?.typ ? ' · ' + esc(V.as.typ) : ''}</div>
      <label>Name des Gruppenführers<input class="input" name="gf" autocomplete="name" placeholder="Vor- und Nachname"></label>
      ${crewFields()}
      <div class="hint">Dieses Gerät ist als <b>Fahrzeug</b> eingetragen und sieht in der AFS-Lage nur seine Aufträge. Für einen AFS-Arbeitsplatz (Lagekarte, Kräfte, Funkskizze) vorher unter Einheit › „Anmeldung dieses Tablets“ auf Person oder „Nur mitarbeiten“ umstellen.</div>
      <div class="hint">Nach der Anmeldung wird der Standort dieses Geräts an die AFS übertragen (📍 oben), bis ihr euch ausbucht oder die AFS die Lage beendet. App dafür geöffnet lassen, Gerät am Ladekabel. Auf diesem Gerät wird nichts dauerhaft gespeichert.</div>
      <button class="btn primary big" type="submit">Bei der AFS anmelden</button>
      ${V.onWork ? '<button class="btn" type="button" data-v="work">Stattdessen als AFS-Arbeitsplatz öffnen</button>' : ''}</form></div>`;
    el.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target), gf = fd.get('gf').trim(), staerke = +fd.get('staerke') || 0;
      if (!gf) return toast('Bitte den Namen des Gruppenführers eintragen', 3500);
      if (!staerke) return toast('Bitte die Mannstärke (Anzahl Einsatzkräfte inkl. GF) eintragen', 3500);
      const reg = { uid: V.myUid, label: V.as?.label || 'Fahrzeug', typ: V.as?.typ || '', sym: V.as?.sym || '', gf, staerke, tools: fd.getAll('tools'), t: Date.now(), fms: 1, fmsT: Date.now() };
      try { await putRows(XR(V.room), [{ id: 'v:' + V.myUid, data: reg }]); } catch (err) { return toast('Anmeldung fehlgeschlagen: ' + err.message, 5000); }
      V.reg = reg; notify(`lk:${V.room}:in`, { type: 'v' }); startGps(); renderVeh(); toast('Bei der AFS angemeldet');
    };
    el.querySelector('[data-v=work]')?.addEventListener('click', () => { const w = V.onWork; stopVehicle(); w(); });
    return;
  }
  const jobs = [...V.jobs.values()].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || prioOf(a) - prioOf(b) || b.t - a.t);
  const step = j => j.status || 'zugewiesen';
  for (const m of V.maps) try { m.remove(); } catch {}
  V.maps = [];
  const fms = V.reg.fms || 1, sw = !!V.reg.sw;
  el.innerHTML = head + `<div class="av-fms">${Object.keys(FMS).map(n => `<button type="button" class="${+n === fms || (+n === 5 && sw) ? 'on' : ''}${+n === 5 && sw ? ' blink' : ''}" data-fms="${n}" style="--c:${FMS[n].c};--tc:${FMS[n].tc || FMS[n].c};--on:${FMS[n].on || '#fff'}"><b>${n}</b><span>${FMS[n].name}</span></button>`).join('')}</div>
    <div class="av-body">${jobs.map(j => { const st = step(j), p = prioOf(j);
    return `<div class="av-job ${j.done ? 'done' : ''}" data-j="${esc(j.id)}" style="--c:${STATUS[st].c};--pc:${PRIO[p].c}">
      <div class="av-prio p${p}">${p === 1 ? '🚨 ' : ''}Priorität: ${PRIO[p].name}</div>
      <div class="av-jh"><b class="afs-nr">${nr3(j.nr)}</b><b>${esc(j.title || 'Einsatzstelle')}</b></div>${j.tools?.length ? `<div class="av-tools">Benötigt: ${toolTags(j.tools)}</div>` : ''}
      <div class="av-adr">${esc(j.adr || '')}</div>${j.hint ? `<div class="av-hint">${esc(j.hint)}</div>` : ''}
      ${j.ll && !j.done ? `<div class="av-map" data-a="nav" data-ll="${j.ll.join(',')}"></div>` : ''}
      ${j.done ? `<div class="hint">📤 Kurzbericht im Postausgang – wird gesendet, sobald Netz da ist</div>` : `
      <div class="av-track">${['uebernommen', 'vorort', 'erledigt'].map(k => `<span class="${ORDER.indexOf(st) >= ORDER.indexOf(k) ? 'on' : ''}" style="--c:${STATUS[k].c}">${STATUS[k].name}</span>`).join('')}</div>
      ${st === 'zugewiesen' ? '<div class="hint">Übernehmen mit <b>Status 3</b> oben, bei Ankunft <b>Status 4</b>.</div>' : st === 'uebernommen' ? '<div class="hint">Bei Ankunft an der Einsatzstelle <b>Status 4</b> drücken.</div>' : ''}
      <div class="av-btns">${st === 'vorort' ? `<button class="btn big av-next" data-st="erledigt" style="--c:${STATUS.erledigt.c}">Erledigt – Kurzbericht schreiben</button>` : ''}<button class="btn big" data-a="nav">🧭 Navigation</button></div>`}</div>`; }).join('')
    || '<div class="av-wait"><b>Bereit – warte auf Auftrag</b><span>Neue Aufträge der AFS erscheinen hier automatisch.</span></div>'}
    <div class="av-crew">${+V.reg.staerke || '?'} Einsatzkräfte${V.reg.tools?.length ? ' · ' + toolTags(V.reg.tools) : ''} <button class="btn small" data-a="crew">Angaben ändern</button></div>
    <button class="btn av-out" data-a="out">Aus der Lage ausbuchen</button></div>`;
  for (const d of $$('.av-map', el)) { const m = miniMap(d, d.dataset.ll.split(',').map(Number)); if (m) V.maps.push(m); }
  el.onclick = async ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a, jb = ev.target.closest('[data-j]'), j = jb && V.jobs.get(jb.dataset.j);
    if (a === 'out') return checkout();
    if (a === 'crew') return editCrew();
    const n = ev.target.closest('[data-fms]')?.dataset.fms;
    if (n) { haptic(); return pressFms(+n); }
    if (a === 'nav' && j) return navTo(j);
    const st = ev.target.closest('[data-st]')?.dataset.st;
    if (st && j) { if (st === 'erledigt') return reportForm(j); setStatus(j, st); }
  };
}
// Kleiner Kartenausschnitt mit dem Einsatzziel (nur Anzeige; Tippen öffnet die Navigation)
function miniMap(el, ll) {
  if (!window.L || !ll || ll.some(isNaN)) return null;
  const m = L.map(el, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, attributionControl: true }).setView(ll, 16);
  m.attributionControl.setPrefix('');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  L.circleMarker(ll, { radius: 10, color: '#fff', weight: 3, fillColor: '#c8102e', fillOpacity: 1, interactive: false }).addTo(m);
  setTimeout(() => { if (m._container?.isConnected) try { m.invalidateSize(); } catch {} }, 60);
  return m;
}
// ---------------------------------------------------------------- Töne und Vibration
// iOS: Ton erst, nachdem ein Tipp den Audiokanal freigeschaltet hat; ohne „playback“ bleibt er beim Stummschalter still.
// Vibration: Android über navigator.vibrate; iPhone (ab iOS 18) nur per Schalter-Trick und nur direkt beim Tippen.
let AC = null;
function audio() {
  try { AC ||= new (window.AudioContext || window.webkitAudioContext)(); if (AC.state !== 'running') AC.resume().catch(() => {}); } catch { AC = null; }
  return AC;
}
function unlockAudio() {
  try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch {}
  const ac = audio(); if (!ac) return;
  try { const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start(0); } catch {}
}
for (const t of ['pointerdown', 'touchend', 'click']) document.addEventListener(t, unlockAudio, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && AC) AC.resume().catch(() => {}); });
function tones(list, vol = 0.35) {
  const ac = audio(); if (!ac) return;
  try {
    const t = ac.currentTime + 0.03;
    for (const [f, t0, d] of list) { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'square'; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t + t0); g.gain.exponentialRampToValueAtTime(vol, t + t0 + 0.01); g.gain.setValueAtTime(vol, t + t0 + d - 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + t0 + d);
      o.start(t + t0); o.stop(t + t0 + d + 0.02); }
  } catch {}
}
let hapEl = null;
function haptic(pattern = 40) {
  try { if (navigator.vibrate) { navigator.vibrate(pattern); return; } } catch {}
  try {   // iOS 18+: Umschalten eines <input switch> löst eine kurze Haptik aus (nur innerhalb eines Tipps)
    if (!hapEl) { hapEl = document.createElement('label'); hapEl.setAttribute('aria-hidden', 'true'); hapEl.style.cssText = 'position:fixed;left:-99px;top:0;width:1px;height:1px;overflow:hidden;opacity:0';
      hapEl.innerHTML = '<input type="checkbox" switch>'; document.body.appendChild(hapEl); }
    hapEl.click();
  } catch {}
}
export const signal = {
  job: () => { tones([[880, 0, 0.25], [660, 0.3, 0.25], [880, 0.6, 0.25], [660, 0.9, 0.25]]); try { navigator.vibrate?.([300, 150, 300]); } catch {} },
  ok: () => tones([[1200, 0, 0.09], [1600, 0.12, 0.12]]),       // Quittung: Status bei der AFS angekommen
  err: () => { tones([[300, 0, 0.22], [300, 0.3, 0.22]]); try { navigator.vibrate?.([200, 100, 200]); } catch {} },
};
function popJob(j) {
  if (!j || !V) return;
  signal.job();
  const p = prioOf(j);
  let mm = null;
  const sh = sheet({ title: 'Neuer Einsatzauftrag', body: `<div class="av-pop" style="--pc:${PRIO[p].c}">
      <div class="av-prio p${p}">${p === 1 ? '🚨 ' : ''}Priorität: ${PRIO[p].name}</div>
      <div class="av-jh"><b class="afs-nr">${nr3(j.nr)}</b><b>${esc(j.title || 'Einsatzstelle')}</b></div>${j.tools?.length ? `<div class="av-tools">Benötigt: ${toolTags(j.tools)}</div>` : ''}
      <div class="av-adr">${esc(j.adr || '')}</div>${j.hint ? `<div class="av-hint">${esc(j.hint)}</div>` : ''}
      ${j.ll ? '<div class="av-map big"></div>' : '<div class="hint">Kein Kartenausschnitt (Adresse nicht verortet).</div>'}</div>`,
    buttons: [{ label: '🧭 Navigation', onClick: () => { navTo(j); } }, { label: 'Auftrag übernehmen', cls: 'primary', onClick: () => { if (V?.jobs.has(j.id) && (j.status || 'zugewiesen') === 'zugewiesen') setStatus(V.jobs.get(j.id), 'uebernommen'); } }] });
  sh.el.classList.add('av-alert');
  if (j.ll) setTimeout(() => { mm = miniMap(sh.body.querySelector('.av-map'), j.ll); }, 50);
  const close = sh.onClose; sh.onClose = () => { try { mm?.remove(); } catch {} close?.(); };
}
function navTo(j) {
  const dest = j.ll ? `${j.ll[0]},${j.ll[1]}` : j.adr;
  if (!dest) return toast('Keine Adresse');
  sheet({ title: 'Navigation', body: `<div class="hint">${esc(j.adr || '')}</div><div class="list nav-list">
    <a class="list-btn" href="https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=d" target="_blank" rel="noopener">Apple Karten</a>
    <a class="list-btn" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving" target="_blank" rel="noopener">Google Maps</a></div>` });
}
// Offener Auftrag mit höchster Priorität (wie in der Liste oben)
const curJob = () => [...V.jobs.values()].filter(j => !j.done).sort((a, b) => prioOf(a) - prioOf(b) || b.t - a.t)[0];
async function pressFms(n) {
  if (!V?.reg) return;
  if (n === 5) return sendSw();
  const j = curJob(), st = j && (j.status || 'zugewiesen');
  if (n === 3 && j && st === 'zugewiesen') return setStatus(j, 'uebernommen');
  if (n === 4 && j && (st === 'zugewiesen' || st === 'uebernommen')) return setStatus(j, 'vorort');
  if ((n === 1 || n === 2 || n === 6) && j && !await confirmDlg(`Auftrag ESt ${nr3(j.nr)} ist noch offen (Kurzbericht fehlt). Trotzdem Status ${n} „${FMS[n].name}“ setzen?`, `Status ${n}`)) return;
  setFms(n);
}
// Status 5: Sprechwunsch an die AFS (bleibt angezeigt, bis die AFS quittiert); der Fahrzeugstatus bleibt erhalten
async function sendSw() {
  const reg = { ...V.reg, sw: Date.now() };
  try { await putRows(XR(V.room), [{ id: 'v:' + V.myUid, data: reg }]); V.reg = reg; notify(`lk:${V.room}:in`, { type: 'v' }); signal.ok(); renderVeh(); }
  catch { signal.err(); toast('Sprechwunsch nicht gesendet (kein Netz?) – bitte erneut drücken', 4000); }
}
async function setFms(n) {
  if (!V?.reg) return;
  if (V.reg.fms === n) return signal.ok();
  V.reg = { ...V.reg, fms: n, fmsT: Date.now() }; renderVeh();
  try { await putRows(XR(V.room), [{ id: 'v:' + V.myUid, data: V.reg }]); notify(`lk:${V.room}:in`, { type: 'v' }); signal.ok(); }
  catch { signal.err(); toast('Status konnte nicht gesendet werden (kein Netz?) – bitte erneut drücken', 4000); }
}
async function setStatus(j, status) {
  j.status = status; if (status === 'vorort') j.vorortT = Date.now(); (j.tsv ||= {})[status] = Date.now(); renderVeh();
  if (status === 'uebernommen' && (V.reg?.fms || 1) !== 4) setFms(3);
  if (status === 'vorort') setFms(4);
  await queue([{ id: 'st:' + j.id, data: { id: j.id, status, t: Date.now(), uid: V.myUid, ts: { ...j.tsv } } }]);
}
async function checkout() {
  if (!V || !await confirmDlg('Aus der AFS-Lage ausbuchen? Die Ortung endet, offene Aufträge gehen an die AFS zurück.', 'Ausbuchen', true)) return;
  stopGps();
  await flushOut();
  try { await sb.from('lk_items').delete().eq('unit', prefs.unit.id).eq('room', XR(V.room)).eq('id', 'v:' + V.myUid); notify(`lk:${V.room}:in`, { type: 'v' }); } catch {}
  ended('Aus der Lage ausgebucht');
}

// ---------------------------------------------------------------- Kurzbericht
function reportForm(j) {
  const now = new Date(), t = d => d.toTimeString().slice(0, 5);
  const photos = [];
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = ev => ev.preventDefault();
  body.innerHTML = `<div class="hint"><b>${nr3(j.nr)} ${esc(j.title)}</b> · ${esc(j.adr || '')}</div>
    <div class="row"><label>Beginn<input class="input" type="time" name="beginn" value="${j.vorortT ? t(new Date(j.vorortT)) : ''}"></label><label>Ende<input class="input" type="time" name="ende" value="${t(now)}"></label><label>Einsatzkräfte<input class="input" type="number" min="0" max="99" name="kraefte" value="" style="width:6em"></label></div>
    <div class="mass">${MASS.map(m => `<label class="check"><input type="checkbox" name="mass" value="${esc(m)}"> ${esc(m)}</label>`).join('')}</div>
    <label>Weitere Maßnahmen / Bemerkung<textarea class="input" name="text" rows="3"></textarea></label>
    <label>Gruppenführer<input class="input" name="gf" value="${esc(V.reg?.gf || '')}"></label>
    <div class="row"><label class="btn">📷 Foto aufnehmen<input type="file" accept="image/*" capture="environment" hidden data-ph></label><span class="hint">Fotos gehen nur an die AFS und werden nicht in der Fotomediathek gespeichert.</span></div>
    <div class="av-thumbs"></div>`;
  const thumbs = body.querySelector('.av-thumbs');
  const drawThumbs = () => { thumbs.innerHTML = photos.map((p, i) => `<span><img src="${p}"><button type="button" class="icon-btn" data-rm="${i}">✕</button></span>`).join(''); };
  body.querySelector('[data-ph]').addEventListener('change', async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    try { photos.push(await shrink(f)); drawThumbs(); } catch { toast('Foto konnte nicht gelesen werden'); }
  });
  thumbs.addEventListener('click', ev => { const i = ev.target.closest('[data-rm]')?.dataset.rm; if (i != null) { photos.splice(+i, 1); drawThumbs(); } });
  sheet({ title: 'Kurzbericht', body, wide: true, buttons: [{ label: 'Abbrechen' }, { label: 'An AFS senden', cls: 'primary', onClick: async () => {
    const f = new FormData(body);
    const mass = f.getAll('mass');
    if (!mass.length && !f.get('text').trim()) { toast('Bitte Maßnahmen ankreuzen oder eine Bemerkung schreiben', 3500); return false; }
    if (!f.get('gf').trim()) { toast('Bitte den Gruppenführer eintragen', 3000); return false; }
    const ids = photos.map(() => uid());
    const rep = { id: j.id, beginn: f.get('beginn'), ende: f.get('ende'), kraefte: f.get('kraefte'), mass, text: f.get('text').trim(), gf: f.get('gf').trim(), photos: ids, t: Date.now(), uid: V.myUid };
    // Fotos zuerst, Bericht zuletzt (die AFS übernimmt erst den vollständigen Bericht)
    await queue([...photos.map((d, i) => ({ id: 'p:' + ids[i], data: { id: ids[i], job: j.id, data: d } })), { id: 'r:' + j.id, data: rep }], j.id);
    j.done = true; j.status = 'erledigt'; photos.length = 0; renderVeh();
    if (!curJob()) setFms(1);   // kein weiterer Auftrag → wieder einsatzbereit
  } }] });
}
// Foto auf max. 1600 px (lange Seite) und ~200 KB verkleinern
async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  const img = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  const w = img.width, h = img.height, s = Math.min(1, 1600 / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  let q = 0.72, d = c.toDataURL('image/jpeg', q);
  while (d.length > 270000 && q > 0.4) { q -= 0.08; d = c.toDataURL('image/jpeg', q); }
  return d;
}

// ---------------------------------------------------------------- Postausgang (verschlüsselt, bis der Server angenommen hat)
async function queue(rows, jobId = null) {
  const item = { k: uid(), room: XR(V.room), inRoom: V.room, jobId, rows: [] };
  for (const r of rows) item.rows.push({ id: r.id, data: await E2E.seal(r.data) });
  try { await idbPut('out', item.k, item); } catch {}
  await flushOut();
}
let flushing = false;
async function flushOut() {
  if (flushing || !prefs.unit?.id) return; flushing = true;
  try {
    const items = await idbAll('out').catch(() => []);
    if (!items.length) return;
    await client();
    for (const it of items) {
      let ok = true;
      for (const r of it.rows) {
        const { error } = await sb.from('lk_items').upsert([{ unit: prefs.unit.id, room: it.room, id: r.id, kind: 'afs', data: r.data, u: Date.now(), deleted: false }]);
        if (error) { ok = false; break; }
      }
      if (!ok) break;
      await idbDel('out', it.k);
      notify(`lk:${it.inRoom}:in`, { type: 'st' });
      if (it.jobId && V) { V.done.add(it.jobId); if (V.jobs.delete(it.jobId)) { toast('Kurzbericht übertragen – Auftrag abgeschlossen', 4000); renderVeh(); } }
    }
  } catch {} finally { flushing = false; }
}
window.addEventListener('online', () => flushOut());

// ---------------------------------------------------------------- GPS (nur an die AFS, nur bei Bewegung)
function startGps() {
  if (!V || V.watch || !navigator.geolocation) return;
  V.watch = navigator.geolocation.watchPosition(p => {
    if (!V) return;
    V.pos = { ll: [+p.coords.latitude.toFixed(6), +p.coords.longitude.toFixed(6)], acc: Math.round(p.coords.accuracy), t: Date.now() };
    maybeSend();
  }, err => { if (err.code === 1) toast('Standortzugriff verweigert – die AFS sieht dieses Fahrzeug nicht auf der Karte', 6000); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 60000 });
  V.gpsT = setInterval(() => maybeSend(true), GPS_MAX);
  wake();
  document.addEventListener('visibilitychange', wake);
  renderVeh();
}
function stopGps() {
  if (!V) return;
  if (V.watch != null) navigator.geolocation.clearWatch(V.watch);
  V.watch = null; clearInterval(V.gpsT);
  try { V.wake?.release(); } catch {} V.wake = null;
  document.removeEventListener('visibilitychange', wake);
}
async function wake() {
  if (!V?.watch || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try { V.wake = await navigator.wakeLock.request('screen'); } catch {}
}
function meters(a, b) { const k = 111320; return Math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * k * Math.cos(a[0] * Math.PI / 180)); }
async function maybeSend(tick = false) {
  if (!V?.pos || !V.reg) return;
  const now = Date.now();
  if (V.sent && meters(V.sent, V.pos.ll) < GPS_MOVE && now - V.sentT < GPS_MAX - 2000) return;
  if (tick && now - V.pos.t > 5 * 60e3) return;     // kein frischer Standort
  V.sent = V.pos.ll; V.sentT = now;
  try { notify(`lk:${V.room}:gps`, { d: await E2E.seal({ uid: V.myUid, ...V.pos }) }); } catch {}
}
// Zum Testen
export const _t = { meters, shrink, exportCsv, ingest, pullAfs, pullVeh, onPos, vstate: () => V, astate: () => A };
