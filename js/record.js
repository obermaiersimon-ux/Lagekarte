// Automatische Aufzeichnung: Lagekarte + Grundriss werden in festen Abständen (Standard 15 min)
// als Stand gesichert. Gespeichert in IndexedDB auf dem Gerät, unveränderte Stände werden übersprungen.
import { S, prefs, savePrefs } from './state.js';
import { $, esc, sheet, toast, fmtDateTime } from './util.js';

const DB = 'lagekarte', ST = 'snaps';
const INTERVALS = [0, 5, 10, 15, 30, 60];
if (prefs.recMin == null) prefs.recMin = 15;

let dbp = null, cache = { eid: null, list: [] }, busy = false;
export const recState = { onView: null };   // von app.js gesetzt: (snap|null) => Ansicht wechseln

function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'id' }).createIndex('eid', 'eid');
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
export async function listSnaps(eid) {
  if (cache.eid === eid) return cache.list;
  const list = ((await tx('readonly', s => s.index('eid').getAll(eid))) || []).sort((a, b) => a.t - b.t);
  cache = { eid, list };
  return list;
}
export async function deleteSnaps(eid) {
  const list = await listSnaps(eid).catch(() => []);
  await tx('readwrite', s => { for (const x of list) s.delete(x.id); }).catch(() => {});
  if (cache.eid === eid) cache = { eid: null, list: [] };
}
// Für Datei-Export/-Import
export async function exportSnaps(eid) { return (await listSnaps(eid).catch(() => [])).map(({ id, eid: _e, ...r }) => r); }
export async function importSnaps(eid, snaps) {
  if (!Array.isArray(snaps) || !snaps.length) return;
  await tx('readwrite', s => { for (const r of snaps) if (r && r.t) s.put({ ...r, id: eid + ':' + r.t, eid }); });
  cache = { eid: null, list: [] };
}

function hash(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = (h * 33 ^ str.charCodeAt(i)) >>> 0; return h.toString(36) + str.length; }
function stats(objects, floors, forces = []) {
  const rooms = floors.flatMap(f => f.items.filter(i => i.type === 'room'));
  return {
    zeichen: objects.length,
    geschosse: floors.length,
    waende: floors.reduce((s, f) => s + f.walls.length, 0),
    raeume: rooms.length,
    durchsucht: rooms.filter(r => (r.search?.n || 0) > 0).length,
    kraefte: forces.filter(f => f.status !== 'ab' && f.status !== 'anfahrt').reduce((a, f) => a + (f.staerke || []).reduce((x, y) => x + (+y || 0), 0), 0),
  };
}

// Stand sichern. manual = immer speichern, auch ohne Änderung.
export async function capture(manual = false) {
  const e = S.e; if (!e || busy) return null;
  busy = true;
  try {
    const json = JSON.stringify({ objects: e.map.objects, floors: e.floors, north: e.north || 0, forces: e.forces || [], sections: e.sections || [], el: e.el || {} });
    const h = hash(json), list = await listSnaps(e.id), last = list[list.length - 1], t = Date.now();
    if (!manual && last && last.h === h) { lastCheck[e.id] = t; return null; }
    const snap = { id: e.id + ':' + t, eid: e.id, t, h, auto: !manual, ...JSON.parse(json) };
    snap.stats = stats(snap.objects, snap.floors, snap.forces);
    await tx('readwrite', s => s.put(snap));
    list.push(snap);
    lastCheck[e.id] = t;
    return snap;
  } catch (err) {
    if (manual) toast('Aufzeichnen fehlgeschlagen: ' + (err?.message || err), 4000);
    return null;
  } finally { busy = false; }
}

// Taktgeber: zu jeder vollen Viertelstunde (bzw. gewähltem Abstand) einmal prüfen und ggf. sichern
const lastCheck = {};
const slot = t => Math.floor(t / (prefs.recMin * 60000));
async function tick() {
  const e = S.e; if (!e || !prefs.recMin || S.view) return;
  try {
    const list = await listSnaps(e.id);
    const prev = Math.max(lastCheck[e.id] || 0, list.length ? list[list.length - 1].t : 0);
    if (!prev || slot(Date.now()) > slot(prev)) await capture(false);
  } catch {}
}
setInterval(tick, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
export function startRecording() { setTimeout(tick, 1500); }

// ---------------------------------------------------------------- Bedienung
const hm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
function statText(s) {
  if (!s) return '';
  return [`${s.zeichen} Zeichen`, `${s.geschosse} Geschoss${s.geschosse === 1 ? '' : 'e'}`, `${s.waende} ${s.waende === 1 ? 'Wand' : 'Wände'}`,
    s.raeume ? `${s.durchsucht}/${s.raeume} Räume durchsucht` : '', s.kraefte ? `${s.kraefte} Einsatzkräfte` : ''].filter(Boolean).join(' · ');
}
export async function recordDlg() {
  if (!S.e) return;
  const eid = S.e.id;
  const body = document.createElement('div');
  const sh = sheet({ title: 'Aufzeichnungen', body: '', wide: true });
  sh.body.append(body);
  const draw = async () => {
    const list = (await listSnaps(eid).catch(() => [])).slice().reverse();
    let lastDay = '';
    body.innerHTML = `<div class="rec-head">
        <label>Automatisch aufzeichnen
          <select class="input" name="rec">${INTERVALS.map(m => `<option value="${m}" ${m === prefs.recMin ? 'selected' : ''}>${m ? `alle ${m} Minuten` : 'aus'}</option>`).join('')}</select></label>
        <button class="btn primary" data-a="now">Jetzt aufzeichnen</button></div>
      <div class="hint">Gesichert werden Lagekarte, Grundriss (alle Geschosse, Räume, Durchsuchungsstand), Kräfteübersicht und Einsatzabschnitte auf diesem Gerät. Unveränderte Stände werden nicht doppelt gespeichert. Die Aufzeichnung läuft, solange der Einsatz in der App geöffnet ist. Antippen zeigt den Stand in der Präsentation; von dort lässt er sich als Bild exportieren.</div>
      <div class="list rec-list">${list.map(s => {
        const day = new Date(s.t).toDateString();
        const head = day !== lastDay ? `<div class="log-day">${new Date(s.t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</div>` : '';
        lastDay = day;
        return `${head}<button class="list-btn rec-row" data-t="${s.t}"><b>${hm(s.t)}</b><span>${esc(statText(s.stats))}</span>${s.auto ? '' : '<i>manuell</i>'}</button>`;
      }).join('') || '<div class="hint">Noch keine Aufzeichnung.</div>'}</div>`;
  };
  body.addEventListener('change', e => {
    if (e.target.name !== 'rec') return;
    prefs.recMin = +e.target.value; savePrefs();
    toast(prefs.recMin ? `Aufzeichnung alle ${prefs.recMin} Minuten` : 'Automatische Aufzeichnung aus');
    tick();
  });
  body.addEventListener('click', async e => {
    if (e.target.closest('[data-a=now]')) { const s = await capture(true); if (s) toast('Stand ' + hm(s.t) + ' gesichert'); draw(); return; }
    const r = e.target.closest('[data-t]'); if (!r) return;
    const s = (await listSnaps(eid)).find(x => x.t === +r.dataset.t);
    if (s) { sh.close(); showSnap(s); }
  });
  draw();
}

export function showSnap(snap) { S.view = snap; recState.onView?.(snap); }
export function leaveSnap() { if (!S.view) return; S.view = null; recState.onView?.(null); }
export async function stepSnap(dir) {
  if (!S.view || !S.e) return;
  const list = await listSnaps(S.e.id);
  const i = list.findIndex(x => x.t === S.view.t) + dir;
  if (i >= 0 && i < list.length) showSnap(list[i]);
  else if (dir > 0) leaveSnap();
}
export function viewBar() {
  const s = S.view; if (!s) return '';
  return `<span class="rec-tag">● Aufzeichnung ${esc(fmtDateTime(s.t))}</span>
    <button class="btn small" data-rec="prev">◀ früher</button><button class="btn small" data-rec="next">später ▶</button>
    <button class="btn small" data-rec="list">Alle</button><button class="btn small primary" data-rec="live">Zur aktuellen Lage</button>`;
}
export function bindViewBar(el) {
  el.addEventListener('click', e => {
    const a = e.target.closest('[data-rec]')?.dataset.rec; if (!a) return;
    if (a === 'prev') stepSnap(-1);
    if (a === 'next') stepSnap(1);
    if (a === 'list') recordDlg();
    if (a === 'live') leaveSnap();
  });
}
