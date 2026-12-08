// Einheit: feste Gruppe von Tablets (z. B. alle Fahrzeuge einer Feuerwehr).
// - Alle Tablets der Einheit sind dauerhaft verbunden, solange die App offen ist.
// - Startet ein Tablet einen Einsatz und läuft noch keiner, werden alle anderen automatisch eingebucht.
// - Das startende Tablet ist Host; die Rolle kann übergeben oder übernommen werden.
// Speicherung: eine Zeile „active“ in lk_items (Raum = geheimer Einheits-Code), live per Broadcast.
import { S, prefs, savePrefs, saveEinsatz, commit } from './state.js';
import { uid, toast, sheet, esc, $, confirmDlg, promptDlg } from './util.js';
import { configured, setupDlg, lib, client, newRoom, connect as syncConnect, join as syncJoin } from './sync.js';
import { symbolById } from './symbols.js';

let sbU = null, chU = null, active = null, activeU = 0, devices = [], ustate = 'off', app = { open: () => {}, home: () => {} };
let following = null;

if (!prefs.devId) { prefs.devId = uid() + uid(); savePrefs(); }
const devId = prefs.devId;
export const unitReady = () => !!(prefs.unit?.code && configured());
export const isHost = () => !!active && active.host === devId;
export const activeEinsatz = () => active;
function myName() {
  const v = prefs.myVeh;
  if (v) return v.label || v.text || symbolById(v.sym)?.name || 'Fahrzeug';
  return prefs.devName || 'Tablet ' + devId.slice(0, 4).toUpperCase();
}
const hhmm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

// ---------------------------------------------------------------- Verbindung
export async function initUnit(hooks) {
  app = hooks;
  if (prefs.unitActive) { active = prefs.unitActive.a; activeU = prefs.unitActive.u || 0; }
  render();
  await connectUnit();
  follow(true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  window.addEventListener('online', refresh);
  setInterval(refresh, 120000);   // Absicherung, falls ein Live-Hinweis verloren ging (1 kleine Abfrage / 2 min)
}
async function connectUnit() {
  disconnectUnit();
  if (!unitReady()) return render();
  ustate = 'busy'; render();
  try { await lib(); } catch { ustate = 'err'; return render(); }
  sbU = client(prefs.unit.code);
  chU = sbU.channel('lku-' + prefs.unit.code, { config: { broadcast: { self: false }, presence: { key: devId } } });
  chU.on('broadcast', { event: 'unit' }, ({ payload }) => onMsg(payload));
  chU.on('presence', { event: 'sync' }, () => {
    const st = chU.presenceState();
    devices = Object.values(st).map(a => a[a.length - 1]).filter(Boolean);
    render();
  });
  chU.subscribe(s => {
    if (s === 'SUBSCRIBED') { ustate = 'ok'; track(); render(); }
    else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') { ustate = navigator.onLine === false ? 'offline' : 'err'; render(); }
  });
  await fetchActive();
}
function disconnectUnit() {
  if (sbU) { try { sbU.removeAllChannels(); } catch {} }
  sbU = chU = null; devices = []; ustate = 'off';
}
async function refresh() {
  if (!unitReady()) return;
  if (!sbU || ustate === 'err' || ustate === 'offline') return connectUnit();
  await fetchActive();
}
export function track() {
  if (!chU) return;
  chU.track({ dev: devId, name: myName(), room: S.e?.sync?.room || null, at: Date.now() }).catch(() => {});
}
async function fetchActive() {
  if (!sbU) return;
  const { data, error } = await sbU.from('lk_items').select('id,data,u,deleted').eq('room', prefs.unit.code).in('id', ['active']);
  if (error) { ustate = navigator.onLine === false ? 'offline' : 'err'; render(); return; }
  const r = data?.[0];
  if (r) setActive(r.deleted ? null : r.data, r.u); else setActive(null, 1);
}
function onMsg(p) {
  if (p?.type === 'active') setActive(p.data, p.u);
}
function setActive(a, u) {
  if (u < activeU) return;
  const prev = active;
  active = a; activeU = u;
  prefs.unitActive = { a, u }; savePrefs();
  render(); track();
  // Beendet?
  if (!a && prev?.room && S.e?.sync?.room === prev.room) {
    toast(`Einsatz „${prev.title}“ wurde vom Host beendet`, 5000);
    app.home();
    return;
  }
  if (a && prev && prev.room === a.room && prev.host !== a.host) {
    toast(a.host === devId ? 'Du bist jetzt Host dieses Einsatzes' : `Host ist jetzt ${a.hostName}`, 4000);
  }
  follow();
}
// Automatisch in den laufenden Einsatz einbuchen
// Automatisch nur bei einem neu gestarteten Einsatz oder beim App-Start – wer bewusst zur
// Startseite zurückgeht, wird nicht ständig wieder hineingezogen (Knopf auf der Startseite).
async function follow(force = false) {
  if (!active?.room || S.e?.sync?.room === active.room || following === active.room) return;
  if (!force && prefs.unitFollowed === active.room) return;
  following = active.room;
  prefs.unitFollowed = active.room; savePrefs();
  toast(`Eingebucht in Einsatz „${active.title}“`, 4000);
  try { await syncJoin(active.room, id => app.open(id)); } finally { following = null; }
}
async function writeActive(a) {
  const u = Date.now();
  const { error } = await sbU.from('lk_items').upsert([{ room: prefs.unit.code, id: 'active', kind: 'unit', data: a, u, deleted: !a }]);
  if (error) { toast('Einheit nicht erreichbar: ' + error.message, 5000); return false; }
  chU?.send({ type: 'broadcast', event: 'unit', payload: { type: 'active', data: a, u } }).catch(() => {});
  setActive(a, u);
  return true;
}

// ---------------------------------------------------------------- Einsatz starten / beenden
// Vor „Neuer Einsatz“: läuft schon einer? -> 'join' (erledigt), 'local' (nur dieses Gerät), 'new' (für die Einheit), null (abbrechen)
export async function beforeNew() {
  if (!unitReady()) return 'local';
  await fetchActive();
  if (!active) return 'new';
  return new Promise(res => sheet({
    title: 'Es läuft bereits ein Einsatz',
    body: `<div class="unit-active"><b>${esc(active.title)}</b>${active.ort ? `<span>${esc(active.ort)}</span>` : ''}<span>seit ${hhmm(active.started)} · Host: ${esc(active.hostName)}</span></div>
      <div class="hint">Solange dieser Einsatz offen ist, arbeiten alle Tablets der Einheit darin. Ein neuer Einsatz kann erst nach dem Beenden für alle gestartet werden.</div>`,
    buttons: [
      { label: 'Nur lokal (Übung)', onClick: () => res('local') },
      { label: 'Abbrechen', onClick: () => res(null) },
      { label: 'Beitreten', cls: 'primary', onClick: () => { res('join'); follow(true); } },
    ],
  }));
}
export async function startForUnit(e) {
  e.sync = { room: newRoom() }; saveEinsatz(e);
  prefs.unitFollowed = e.sync.room; savePrefs();
  localStorage.removeItem('lk:sync:' + e.id);
  await syncConnect(e);
  const ok = await writeActive({ room: e.sync.room, title: e.title, ort: e.ort || '', started: Date.now(), host: devId, hostName: myName() });
  if (ok) toast('Einsatz für die Einheit gestartet – alle Tablets werden eingebucht', 4000);
  // Haben zwei Tablets gleichzeitig gestartet? Die zuletzt geschriebene Zeile gilt für alle.
  setTimeout(fetchActive, 2500);
}
async function endForAll() {
  if (!active) return;
  if (!await confirmDlg(`Einsatz „${active.title}“ für alle Tablets beenden? Die Daten bleiben auf allen Geräten gespeichert.`, 'Beenden', true)) return;
  const t = active.title;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Einsatz beendet (${myName()})` }));
  await new Promise(r => setTimeout(r, 800));   // Eintrag noch übertragen
  if (await writeActive(null)) { toast(`Einsatz „${t}“ beendet`); app.home(); }
}
async function handover(d) {
  if (!active) return;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Host an ${d.name} übergeben` }));
  await writeActive({ ...active, host: d.dev, hostName: d.name });
}
async function takeover() {
  if (!active) return;
  if (!await confirmDlg(`Host-Rolle von ${active.hostName} übernehmen? (z. B. wenn das Host-Tablet ausgefallen ist)`, 'Übernehmen')) return;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Host übernommen von ${myName()}` }));
  await writeActive({ ...active, host: devId, hostName: myName() });
}

// ---------------------------------------------------------------- Einheit einrichten / beitreten
function unitLink() {
  const base = location.origin + location.pathname;
  return `${base}#unit=${encodeURIComponent(prefs.unit.code)}&n=${encodeURIComponent(prefs.unit.name)}&sb=${encodeURIComponent(btoa(prefs.sb.url + '|' + prefs.sb.key))}`;
}
export async function joinUnit(input) {
  const s = String(input || '').trim();
  const m = s.match(/unit=([^&\s]+)/), n = s.match(/[#&]n=([^&\s]+)/), sbm = s.match(/sb=([^&\s]+)/);
  const code = decodeURIComponent(m ? m[1] : s).toLowerCase();
  if (code.length < 20) return toast('Ungültiger Einheits-Code');
  if (sbm) { try { const [url, key] = atob(decodeURIComponent(sbm[1])).split('|'); if (url && key) { prefs.sb = { url, key }; } } catch {} }
  prefs.unit = { code, name: n ? decodeURIComponent(n[1]) : (prefs.unit?.name || 'Einheit') };
  delete prefs.unitActive; active = null; activeU = 0;
  savePrefs();
  if (!configured()) return setupDlg(() => connectUnit());
  toast(`Einheit „${prefs.unit.name}“ beigetreten – dieses Tablet ist jetzt dauerhaft verbunden`, 4000);
  await connectUnit();
}
async function createUnit() {
  if (!configured()) return setupDlg(createUnit);
  const name = await promptDlg('Neue Einheit', '', 'Name, z. B. FF Taufkirchen');
  if (!name) return;
  prefs.unit = { code: newRoom(), name }; delete prefs.unitActive; active = null; activeU = 0; savePrefs();
  await connectUnit();
  unitDlg();
}
function nameDlg() {
  promptDlg('Name dieses Tablets', prefs.devName || '', 'z. B. ELW 1 oder Gruppenführer HLF').then(v => {
    if (v == null) return; prefs.devName = v; savePrefs(); track(); render(); unitDlg();
  });
}

export function unitDlg() {
  if (!prefs.unit?.code) {
    const sh = sheet({ title: 'Einheit', body: `<div class="hint">Eine <b>Einheit</b> verbindet alle Tablets deiner Feuerwehr dauerhaft. Startet ein Tablet einen Einsatz, werden alle anderen automatisch eingebucht. Das startende Tablet ist Host; die Rolle kann während des Einsatzes wandern.</div>
      <div class="list"><button class="list-btn" data-a="new">Neue Einheit anlegen (einmalig, auf dem ersten Tablet)</button>
      <button class="list-btn" data-a="join">Einheit beitreten (Link oder Code)</button></div>` });
    sh.body.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
      sh.close();
      if (a === 'new') createUnit();
      if (a === 'join') { const c = await promptDlg('Einheit beitreten', '', 'Einladungslink oder Code'); if (c) joinUnit(c); }
    });
    return;
  }
  const host = isHost();
  const others = devices.filter(d => d.dev !== devId);
  const st = { ok: 'verbunden', busy: 'verbinde…', err: 'nicht erreichbar', offline: 'offline', off: 'nicht verbunden' }[ustate];
  const devRows = devices.length ? devices.map(d => `<div class="dev-row"><span class="sdot ${d.room && active && d.room === active.room ? 'in' : ''}"></span><b>${esc(d.name)}</b>${d.dev === devId ? ' <small>(dieses Tablet)</small>' : ''}${active && d.dev === active.host ? ' <span class="host-chip">Host</span>' : ''}<small>${d.room && active && d.room === active.room ? 'im Einsatz' : 'Startseite'}</small></div>`).join('') : '<div class="hint">Keine Tablets online.</div>';
  const body = `<div class="hint">Einheit <b>${esc(prefs.unit.name)}</b> · ${st}</div>
    ${active ? `<div class="unit-active"><b>${esc(active.title)}</b><span>seit ${hhmm(active.started)} · Host: ${esc(active.hostName)}${host ? ' (dieses Tablet)' : ''}</span></div>` : '<div class="hint">Kein Einsatz offen. Der nächste „Neuer Einsatz“ wird für alle Tablets gestartet.</div>'}
    <h4 class="sub">Tablets online (${devices.length})</h4>${devRows}
    ${active && host && others.length ? `<h4 class="sub">Host übergeben an</h4><div class="row wrap">${others.map(d => `<button class="btn" data-host="${esc(d.dev)}">${esc(d.name)}</button>`).join('')}</div>` : ''}
    <div class="list">
      ${active && !S.e?.sync?.room ? '<button class="list-btn" data-a="open">Zum laufenden Einsatz</button>' : ''}
      ${active && !host ? '<button class="list-btn" data-a="take">Host-Rolle übernehmen</button>' : ''}
      ${active && host ? '<button class="list-btn danger" data-a="end">Einsatz für alle beenden</button>' : ''}
      <button class="list-btn" data-a="invite">Weiteres Tablet einladen (Link kopieren)</button>
      <button class="list-btn" data-a="name">Name dieses Tablets: ${esc(myName())}</button>
      <button class="list-btn danger" data-a="leave">Einheit auf diesem Tablet verlassen</button>
    </div>`;
  const sh = sheet({ title: 'Einheit', body, wide: true });
  sh.body.addEventListener('click', async ev => {
    const hb = ev.target.closest('[data-host]');
    if (hb) { sh.close(); const d = devices.find(x => x.dev === hb.dataset.host); if (d) handover(d); return; }
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'invite') {
      const l = unitLink();
      if (navigator.share) navigator.share({ title: 'Lagekarte – Einheit ' + prefs.unit.name, url: l }).catch(() => {});
      else navigator.clipboard?.writeText(l).then(() => toast('Einladungslink kopiert'), () => toast(l, 8000));
      return;
    }
    sh.close();
    if (a === 'open') follow(true);
    if (a === 'take') takeover();
    if (a === 'end') endForAll();
    if (a === 'name') nameDlg();
    if (a === 'leave' && await confirmDlg(`Einheit „${prefs.unit.name}“ auf diesem Tablet verlassen?`, 'Verlassen', true)) {
      disconnectUnit(); delete prefs.unit; delete prefs.unitActive; active = null; savePrefs(); render(); toast('Einheit verlassen');
    }
  });
}

// ---------------------------------------------------------------- Anzeige (Startseite + Kopfzeile)
export function render() {
  const bar = $('#unitBar'), tag = $('#hostTag');
  if (bar) {
    if (!prefs.unit?.code) bar.innerHTML = '<button class="unit-chip" data-unit>Einheit einrichten – Tablets automatisch verbinden</button>';
    else bar.innerHTML = `<button class="unit-chip" data-unit><span class="sdot" data-state="${ustate}"></span>Einheit ${esc(prefs.unit.name)} · ${devices.length || 0} online</button>`
      + (active ? `<button class="btn primary unit-go" data-go>Laufender Einsatz: ${esc(active.title)} – öffnen</button>` : '');
  }
  if (tag) {
    const inUnit = active && S.e?.sync?.room === active.room;
    tag.hidden = !inUnit;
    tag.textContent = isHost() ? 'Host' : inUnit ? 'Einheit' : '';
    tag.classList.toggle('me', isHost());
  }
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-unit]') || e.target.closest('#hostTag')) unitDlg();
  if (e.target.closest('[data-go]')) follow(true);
});
