// Einheit: feste Gruppe von Tablets (z. B. alle Fahrzeuge einer Feuerwehr).
// - Stammgeräte (per Stammgerät-Link) sind automatisch freigegeben und dauerhaft verbunden.
// - Gäste (per Gast-Link) warten, bis ein Stammgerät sie freigibt; nach Einsatzende ist die Freigabe wieder weg.
// - Jedes Gerät kann gesperrt werden. Daten und Live-Kanäle sind serverseitig nur für freigegebene Geräte lesbar.
// - Startet ein Tablet einen Einsatz und läuft noch keiner, werden alle anderen automatisch eingebucht.
// - Das startende Tablet ist Host; die Rolle kann (unter Stammgeräten) übergeben oder übernommen werden.
import { S, prefs, savePrefs, saveEinsatz, commit, onChange } from './state.js';
import { uid, toast, sheet, esc, $, confirmDlg, promptDlg } from './util.js';
import { configured, setupDlg, api, sbError, newRoom, connect as syncConnect, join as syncJoin } from './sync.js';
import { symbolById } from './symbols.js';
import { TYPES, matchForce } from './kraefte.js';
import * as E2E from './e2e.js';
import { showQR, scanQR } from './qr.js';

let sb = null, chU = null, active = null, activeU = 0, online = [], members = [], ustate = 'off';
let app = { open: () => {}, home: () => {} }, following = null, poll = null;

if (!prefs.devId) { prefs.devId = uid() + uid(); savePrefs(); }
const U = () => prefs.unit;                          // { id, name, key, role }
const ROOM = () => U().id + ':unit';                 // Raum für den Einheitsstatus
export const unitReady = () => !!(U()?.id && configured() && ustate === 'ok');
const myUid = () => sb?._uid;
export const isHost = () => !!active && !!myUid() && active.host === myUid();
const isFixed = () => U()?.role === 'fixed' && ustate === 'ok';
function myName() {
  const v = prefs.myVeh;
  if (prefs.devName) return prefs.devName;
  if (v) return v.label || v.text || symbolById(v.sym)?.name || 'Fahrzeug';
  return 'Tablet ' + prefs.devId.slice(0, 4).toUpperCase();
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
  setInterval(() => { if (isFixed()) loadMembers(); }, 30000);   // neue Beitrittsanfragen von Gästen
}
async function connectUnit() {
  disconnectUnit();
  if (!U()?.id || !configured()) return render();
  ustate = 'busy'; render();
  try { sb = await api(); } catch (err) { ustate = navigator.onLine === false ? 'offline' : 'err'; render(); return; }
  // Beitritt bestätigen (legt das Gerät an bzw. aktualisiert Namen); Ergebnis: Rolle + Freigabe
  const { data, error } = await sb.rpc('lk_join', { p_unit: U().id, p_key: U().key, p_dev: myName() });
  if (error) {
    // Gast nach Einsatzende entfernt: Verbindung komplett lösen (Schlüssel und Zugangsdaten der Einheit vergessen)
    if (/ungültig|unbekannt/i.test(error.message) && U().role === 'guest') { guestDone(); return; }
    ustate = /ungültig|unbekannt/i.test(error.message) ? 'invalid' : 'err'; render(); return;
  }
  prefs.unit = { ...U(), name: data.name, role: data.role }; savePrefs();
  if (data.status === 'pending') { ustate = 'pending'; render(); clearInterval(poll); poll = setInterval(checkPending, 5000); return; }
  if (data.status === 'blocked') { ustate = 'blocked'; render(); return; }
  clearInterval(poll);
  chU = sb.channel(`lk:${U().id}:u`, { config: { private: true, broadcast: { self: false }, presence: { key: myUid() } } });
  chU.on('broadcast', { event: 'unit' }, ({ payload }) => onMsg(payload));
  chU.on('presence', { event: 'sync' }, () => {
    online = Object.values(chU.presenceState()).map(a => a[a.length - 1]).filter(Boolean);
    render();
  });
  chU.subscribe(s => {
    if (s === 'SUBSCRIBED') { ustate = 'ok'; track(); render(); }
    else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') { ustate = navigator.onLine === false ? 'offline' : 'err'; render(); }
  });
  ustate = 'ok';
  await fetchActive();
  if (isFixed()) loadMembers();
}
async function checkPending() {
  if (!sb || ustate !== 'pending') return clearInterval(poll);
  const { data } = await sb.from('lk_members').select('status,role').eq('unit', U().id).eq('uid', myUid());
  const st = data?.[0]?.status;
  if (st === 'ok') { clearInterval(poll); toast('Freigegeben – dieses Tablet ist jetzt mit der Einheit verbunden', 4000); await connectUnit(); follow(true); }
  if (st === 'blocked') { clearInterval(poll); ustate = 'blocked'; render(); }
  if (!st && U().role === 'guest') { clearInterval(poll); guestDone(); }
}
function disconnectUnit() {
  clearInterval(poll);
  if (sb && chU) { try { sb.removeChannel(chU); } catch {} }
  chU = null; online = []; ustate = 'off';
}
async function refresh() {
  if (!U()?.id || !configured()) return;
  if (ustate !== 'ok') return connectUnit();
  // Freigabe noch gültig? (gesperrt oder Gast nach Einsatzende)
  const { data } = await sb.from('lk_members').select('status').eq('unit', U().id).eq('uid', myUid());
  if (!data?.[0] || data[0].status !== 'ok') { lostAccess(); return connectUnit(); }
  await fetchActive();
  if (isFixed()) loadMembers();
}
function guestDone() {
  const n = U()?.name || 'Einheit';
  if (S.e?.sync?.unit === U()?.id) app.home();
  leave(true);
  toast(`Gastzugang bei „${n}“ beendet – die Verbindung wurde getrennt`, 6000);
}
function lostAccess() {
  if (S.e?.sync?.unit === U()?.id) { toast('Zugriff auf die Einheit wurde beendet', 5000); app.home(); }
}
export function track() {
  if (!chU || ustate !== 'ok') return;
  chU.track({ uid: myUid(), name: myName(), role: U().role, room: S.e?.sync?.room || null, at: Date.now() }).catch(() => {});
}
async function loadMembers() {
  const { data } = await sb.from('lk_members').select('uid,name,role,status,updated').eq('unit', U().id);
  if (data) { members = data; render(); }
}
async function fetchActive() {
  if (!sb || ustate !== 'ok') return;
  const { data, error } = await sb.from('lk_items').select('id,data,u,deleted').eq('room', ROOM()).in('id', ['active']);
  if (error) return;
  const r = data?.[0];
  if (r) setActive(r.deleted ? null : await E2E.open(r.data).catch(() => null), r.u); else setActive(null, 1);
}
function onMsg(p) {
  if (p?.type === 'active') E2E.open(p.data).then(d => setActive(d, p.u), () => {});
  if (p?.type === 'members') refresh();
}
function setActive(a, u) {
  if (u < activeU) return;
  const prev = active;
  active = a; activeU = u;
  prefs.unitActive = { a, u }; savePrefs();
  render(); track();
  if (!a && prev?.room && S.e?.sync?.room === prev.room) {
    toast(`Einsatz „${prev.title}“ wurde vom Host beendet`, 5000);
    app.home();
    return;
  }
  if (a && prev && prev.room === a.room && prev.host !== a.host) {
    toast(a.host === myUid() ? 'Du bist jetzt Host dieses Einsatzes' : `Host ist jetzt ${a.hostName}`, 4000);
  }
  follow();
}
// Automatisch nur bei einem neu gestarteten Einsatz oder beim App-Start – wer bewusst zur
// Startseite zurückgeht, wird nicht ständig wieder hineingezogen (Knopf auf der Startseite).
async function follow(force = false) {
  if (ustate !== 'ok' || !active?.room || S.e?.sync?.room === active.room || following === active.room) return;
  if (!force && prefs.unitFollowed === active.room) return;
  following = active.room;
  prefs.unitFollowed = active.room; savePrefs();
  toast(`Eingebucht in Einsatz „${active.title}“`, 4000);
  try { await syncJoin(active.room, U().id, id => { app.open(id); addGuestForce(); }); } finally { following = null; }
}
// Gast meldet sich als Fahrzeug (Zeichen, Typ, Funkrufname) oder als Person/Führungskraft (Funktion, Name/Funkrufname)
const ROLES = ['KBR', 'KBI', 'KBM', 'Kommandant (KDT)', 'stv. Kommandant', 'Einsatzleiter', 'Verbandsführer', 'Zugführer', 'Gruppenführer', 'Fachberater', 'Örtl. Einsatzleiter (ÖEL)', 'Pressesprecher', 'Sonstige'];
function guestAsDlg() {
  return new Promise(res => {
    let done = false;
    const sh = sheet({ title: 'Als Einheit eintragen', body: `<div class="hint"><b>Gast-Tablet:</b> Bitte zuerst eintragen, wer sich anmeldet. Damit wirst du in der Kräfteübersicht des Einsatzes geführt und kannst freigegeben werden.</div>
      <div class="list"><button class="list-btn" data-k="veh">🚒 Als Fahrzeug (Fahrzeugtyp und Funkrufname)</button>
      <button class="list-btn" data-k="person">👤 Als Person / Führungskraft (z. B. KBM, Kommandant)</button></div>` });
    sh.onClose = () => { if (!done) res(null); };
    sh.body.addEventListener('click', ev => {
      const k = ev.target.closest('[data-k]')?.dataset.k; if (!k) return;
      done = true; sh.close();
      if (k === 'veh') app.vehicle?.(ok => {
        const v = prefs.myVeh;
        res(ok && v?.label ? { kind: 'veh', typ: v.text || '', label: v.label, key: v.key, sym: v.sym } : null);
      }, { required: true, title: 'Als Fahrzeug eintragen', ok: 'Weiter', hint: 'Fahrzeug und Funkrufnamen eintragen.' });
      else personDlg(res);
    });
  });
}
function personDlg(res) {
  const p = prefs.guestAs?.kind === 'person' ? prefs.guestAs : {};
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  body.innerHTML = `<label>Funktion<select class="input" name="typ">${ROLES.map(r => `<option ${r === p.typ ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
    <label>Name bzw. Funkrufname<input class="input" name="label" value="${esc(p.label || '')}" placeholder="z. B. Kater Erding 1/1 oder KBM Müller"></label>`;
  let done = false;
  const sh = sheet({ title: 'Als Person eintragen', body, buttons: [
    { label: 'Abbrechen' },
    { label: 'Weiter', cls: 'primary', onClick: () => {
      const f = new FormData(body), label = f.get('label').trim();
      if (!label) { toast('Bitte Name oder Funkrufnamen eintragen', 3500); return false; }
      done = true; res({ kind: 'person', typ: f.get('typ'), label, key: p.key || Math.random().toString(36).slice(2, 10) });
    } }] });
  sh.onClose = () => { if (!done) res(null); };
}
// Stammgerät mit festem Fahrzeug: im Einsatz automatisch mit dem alarmierten Fahrzeug der Dispo verknüpfen
let linkT = null;
function linkMyVeh() {
  const v = prefs.myVeh, e = S.e;
  if (!v?.label || !e?.forces?.length || e.closed || U()?.role === 'guest') return;
  if (e.forces.some(f => f.vehKey === v.key)) return;
  const f0 = matchForce(e, v.label); if (!f0) return;
  commit(e => { const f = e.forces.find(x => x.id === f0.id); if (!f || f.vehKey) return;
    f.vehKey = v.key; f.name = v.label; if (v.text) f.typ = v.text;
    e.log.push({ id: uid(), t: Date.now(), text: `${v.label}: Tablet eingebucht` }); });
}
onChange(() => { clearTimeout(linkT); linkT = setTimeout(linkMyVeh, 400); });
// Gast-Fahrzeug einmalig in die Kräfteübersicht des Einsatzes eintragen (Status Anfahrt, noch nicht auf der Karte)
function addGuestForce() {
  const g = prefs.guestAs;
  if (U()?.role !== 'guest' || !g?.label || !S.e) return;
  if ((S.e.forces || []).some(f => f.guestKey === g.key)) return;
  const d = g.kind === 'person' ? [1, 0, 0, 0] : TYPES[g.typ] || [0, 1, 2, 0];
  const f0 = g.kind !== 'person' && matchForce(S.e, g.label);
  if (f0) return commit(e => { const f = e.forces.find(x => x.id === f0.id); if (!f) return;
    Object.assign(f, { guestKey: g.key, name: g.label, ...(g.typ ? { typ: g.typ } : {}) });
    e.log.push({ id: uid(), t: Date.now(), text: `Gast eingebucht: ${g.label}${g.typ ? ' (' + g.typ + ')' : ''} – alarmierte Einheit übernommen` }); });
  commit(e => { e.forces ||= []; e.forces.push({ id: uid(), t: Date.now(), typ: g.typ || '', name: g.label, org: 'fw', staerke: d.slice(0, 3), pa: d[3], status: 'anfahrt', sec: null, funk: '', auftrag: '', guestKey: g.key, ...(g.kind === 'person' ? { person: true, sym: 'fw-fk' } : {}) });
    e.log.push({ id: uid(), t: Date.now(), text: `Gast eingebucht: ${g.label}${g.typ ? ' (' + g.typ + ')' : ''}` }); });
}
async function writeActive(a) {
  const u = Date.now();
  let enc;
  try { enc = await E2E.seal(a); } catch (err) { toast(err.message, 6000); return false; }
  const { error } = await sb.from('lk_items').upsert([{ unit: U().id, room: ROOM(), id: 'active', kind: 'unit', data: enc, u, deleted: !a }]);
  if (error) { toast('Einheit nicht erreichbar: ' + error.message, 5000); return false; }
  chU?.send({ type: 'broadcast', event: 'unit', payload: { type: 'active', data: enc, u } }).catch(() => {});
  setActive(a, u);
  return true;
}
const notifyMembers = () => chU?.send({ type: 'broadcast', event: 'unit', payload: { type: 'members' } }).catch(() => {});

// ---------------------------------------------------------------- Einsatz starten / beenden
// Vor „Neuer Einsatz“: 'join' (erledigt), 'local' (nur dieses Gerät), 'new' (für die Einheit), null (abbrechen)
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
  e.sync = { room: U().id + ':' + newRoom(), unit: U().id }; saveEinsatz(e);
  prefs.unitFollowed = e.sync.room; savePrefs();
  localStorage.removeItem('lk:sync:' + e.id);
  await syncConnect(e);
  const ok = await writeActive({ room: e.sync.room, title: e.title, ort: e.ort || '', started: Date.now(), host: myUid(), hostName: myName() });
  if (ok) toast('Einsatz für die Einheit gestartet – alle Tablets werden eingebucht', 4000);
  setTimeout(fetchActive, 2500);   // zwei Tablets gleichzeitig? Die zuletzt geschriebene Zeile gilt für alle.
}
export async function endForAll() {
  if (!active) return;
  if (!await confirmDlg(`Einsatz „${active.title}“ für alle Tablets beenden? Die Daten bleiben auf allen Geräten gespeichert, die Kopie auf dem Server wird gelöscht. Gast-Tablets werden komplett getrennt.`, 'Beenden', true)) return;
  const t = active.title, room = active.room;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Einsatz beendet (${myName()})` }));
  await new Promise(r => setTimeout(r, 800));   // Eintrag noch übertragen
  if (await writeActive(null)) {
    if (isFixed()) await sb.rpc('lk_end_guests', { p_unit: U().id });
    // Serverkopie des Einsatzes löschen: alle Tablets haben ihre eigene Kopie, auf dem Server bleibt nichts liegen
    await sb.from('lk_items').delete().eq('unit', U().id).eq('room', room);
    notifyMembers();
    toast(`Einsatz „${t}“ beendet`); app.home();
  }
}
async function handover(d) {
  if (!active) return;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Host an ${d.name} übergeben` }));
  await writeActive({ ...active, host: d.uid, hostName: d.name });
}
async function takeover() {
  if (!active) return;
  if (!await confirmDlg(`Host-Rolle von ${active.hostName} übernehmen? (z. B. wenn das Host-Tablet ausgefallen ist)`, 'Übernehmen')) return;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Host übernommen von ${myName()}` }));
  await writeActive({ ...active, host: myUid(), hostName: myName() });
}
async function setMember(m, status) {
  const { error } = await sb.rpc('lk_set_member', { p_unit: U().id, p_uid: m.uid, p_status: status });
  if (error) return toast(error.message, 4000);
  const txt = { ok: 'freigegeben', blocked: 'gesperrt', pending: 'Freigabe entzogen' }[status];
  if (S.e?.sync?.room && active?.room === S.e.sync.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Tablet ${m.name} ${txt}` }));
  notifyMembers(); await loadMembers();
  toast(`${m.name}: ${txt}`);
}

// ---------------------------------------------------------------- Einheit einrichten / beitreten
async function inviteLink(kind) {
  const { data, error } = await sb.rpc('lk_keys', { p_unit: U().id, p_renew: false });
  if (error) { toast(error.message, 4000); return null; }
  const key = kind === 'fixed' ? data.fixed_key : data.guest_key;
  return `${location.origin + location.pathname}#unit=${encodeURIComponent(U().id)}&k=${key}&n=${encodeURIComponent(U().name)}&e=${U().ek}${kind === 'guest' ? '&g=1' : ''}&sb=${encodeURIComponent(btoa(prefs.sb.url + '|' + prefs.sb.key))}`;
}
export async function joinUnit(input) {
  const s = String(input || '').trim();
  const m = s.match(/unit=([^&\s]+)/), k = s.match(/[#&]k=([^&\s]+)/), n = s.match(/[#&]n=([^&\s]+)/), sbm = s.match(/sb=([^&\s]+)/), ek = s.match(/[#&]e=([A-Za-z0-9_-]{40,})/);
  if (!m || !k || !ek) return toast('Bitte den vollständigen, aktuellen Einladungslink einfügen', 4000);
  // Gäste tragen sich zuerst als Einheit ein (Fahrzeug + Funkrufname) – so sehen Freigabe und Kräfteübersicht, wer kommt
  const guest = /[#&]g=1/.test(s);
  if (guest) {
    const as = await guestAsDlg();
    if (!as) return toast('Beitritt abgebrochen', 3000);
    prefs.guestAs = as; prefs.devName = [as.label, as.typ].filter(Boolean).join(' · '); savePrefs();
  }
  if (sbm) { try { const [url, key] = atob(decodeURIComponent(sbm[1])).split('|'); if (url && key) prefs.sb = { url, key }; } catch {} }
  prefs.unit = { id: decodeURIComponent(m[1]), key: k[1], ek: ek[1], name: n ? decodeURIComponent(n[1]) : 'Einheit', role: null };
  delete prefs.unitActive; delete prefs.unitFollowed; active = null; activeU = 0;
  savePrefs();
  if (!configured()) return setupDlg(() => connectUnit());
  await connectUnit();
  if (ustate === 'ok') { toast(`Einheit „${U().name}“: dieses Tablet ist als ${U().role === 'fixed' ? 'Stammgerät' : 'Gast'} verbunden`, 4000); follow(true); }
  else if (ustate === 'pending') toast('Beitritt angefragt – ein Stammgerät der Einheit muss dieses Tablet freigeben', 5000);
  else if (ustate === 'invalid') toast('Einladungslink ungültig oder erneuert', 5000);
}
async function createUnit() {
  if (!configured()) return setupDlg(createUnit);
  const name = await promptDlg('Neue Einheit', '', 'Name, z. B. FF Taufkirchen');
  if (!name) return;
  try { sb = await api(); } catch (err) { return toast('Anmeldung fehlgeschlagen: ' + sbError(err), 9000); }
  const { data, error } = await sb.rpc('lk_create_unit', { p_name: name, p_dev: myName() });
  if (error) return toast('Fehler: ' + error.message, 6000);
  prefs.unit = { id: data.id, key: data.fixed_key, ek: E2E.newKey(), name, role: 'fixed' };
  delete prefs.unitActive; active = null; activeU = 0; savePrefs();
  await connectUnit();
  unitDlg();
}
function nameDlg() {
  promptDlg('Name dieses Tablets', prefs.devName || myName(), 'z. B. ELW 1 oder Gruppenführer HLF').then(async v => {
    if (v == null) return; prefs.devName = v; savePrefs();
    if (sb && U()) await sb.rpc('lk_join', { p_unit: U().id, p_key: U().key, p_dev: myName() });
    track(); notifyMembers(); unitDlg();
  });
}
function leave(guest = false) {
  if (!guest && sb && U()?.id) sb.rpc('lk_leave', { p_unit: U().id }).then(() => {}, () => {});
  if (guest || U()?.role === 'guest') { delete prefs.sb; delete prefs.guestAs; }   // Gäste behalten keine Zugangsdaten der fremden Einheit
  disconnectUnit(); delete prefs.unit; delete prefs.unitActive; delete prefs.unitFollowed; active = null; members = []; savePrefs(); render();
}

export async function unitDlg() {
  if (!U()?.id) {
    const sh = sheet({ title: 'Einheit', body: `<div class="hint">Eine <b>Einheit</b> verbindet die Tablets deiner Feuerwehr. <b>Stammgeräte</b> sind automatisch freigegeben und immer verbunden. <b>Gast-Tablets</b> (z. B. Nachbarwehr, Kreisbrandmeister) müssen von einem Stammgerät freigegeben werden. Startet ein Tablet einen Einsatz, werden alle anderen automatisch eingebucht.</div>
      <div class="list"><button class="list-btn" data-a="new">Neue Einheit anlegen (einmalig, auf dem ersten Tablet)</button>
      <button class="list-btn" data-a="scan">📷 Einheit beitreten: Einladungs-QR-Code scannen</button>
      <button class="list-btn" data-a="join">Einheit beitreten (Einladungslink einfügen)</button></div>` });
    sh.body.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
      sh.close();
      if (a === 'new') createUnit();
      if (a === 'scan') { const t = await scanQR('Einladung scannen', x => /[#&]unit=/.test(x)); if (t) joinUnit(t); }
      if (a === 'join') { const c = await promptDlg('Einheit beitreten', '', 'Einladungslink einfügen'); if (c) joinUnit(c); }
    });
    return;
  }
  if (ustate === 'pending' || ustate === 'blocked' || ustate === 'invalid') {
    const msg = { pending: `Dieses Tablet (<b>${esc(myName())}</b>) wartet auf Freigabe. Ein Stammgerät der Einheit kann es unter <b>Einheit</b> freigeben.`,
      blocked: 'Dieses Tablet wurde für die Einheit gesperrt.', invalid: 'Der Einladungslink ist ungültig oder wurde erneuert. Bitte einen neuen Link anfordern.' }[ustate];
    const sh = sheet({ title: 'Einheit ' + U().name, body: `<div class="hint">${msg}</div><div class="list"><button class="list-btn" data-a="retry">Erneut prüfen</button><button class="list-btn" data-a="name">Name dieses Tablets: ${esc(myName())}</button><button class="list-btn danger" data-a="leave">Einheit auf diesem Tablet verlassen</button></div>` });
    sh.body.addEventListener('click', async ev => {
      const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
      sh.close();
      if (a === 'retry') { await connectUnit(); follow(true); }
      if (a === 'name') nameDlg();
      if (a === 'leave') leave();
    });
    return;
  }
  if (isFixed()) await loadMembers();
  const host = isHost(), fixed = isFixed();
  const onl = new Set(online.map(o => o.uid));
  const inE = new Set(online.filter(o => active && o.room === active.room).map(o => o.uid));
  const list = fixed ? members.slice() : online.map(o => ({ uid: o.uid, name: o.name, role: o.role, status: 'ok' }));
  const order = { pending: 0, ok: 1, blocked: 2 };
  list.sort((a, b) => order[a.status] - order[b.status] || (onl.has(b.uid) - onl.has(a.uid)) || String(a.name).localeCompare(b.name));
  const st = { ok: 'verbunden', busy: 'verbinde…', err: 'nicht erreichbar', offline: 'offline', off: 'nicht verbunden' }[ustate];
  const row = m => `<div class="dev-row ${m.status}" data-uid="${esc(m.uid)}"><span class="sdot ${onl.has(m.uid) ? (inE.has(m.uid) ? 'in' : 'on') : ''}"></span>
      <b>${esc(m.name || 'Tablet')}</b>${m.uid === myUid() ? ' <small>(dieses Tablet)</small>' : ''}
      ${active && m.uid === active.host ? '<span class="host-chip">Host</span>' : ''}
      <span class="role-chip ${m.role}">${m.role === 'fixed' ? 'Stammgerät' : 'Gast'}</span>
      <span class="dev-act">${m.status === 'pending' ? '<small class="warn">wartet auf Freigabe</small>' : m.status === 'blocked' ? '<small>gesperrt</small>' : `<small>${onl.has(m.uid) ? (inE.has(m.uid) ? 'im Einsatz' : 'online') : 'offline'}</small>`}
      ${fixed && m.uid !== myUid() ? (m.status === 'pending' ? '<button class="btn small primary" data-m="ok">Freigeben</button><button class="btn small" data-m="blocked">Ablehnen</button>'
        : m.status === 'ok' ? '<button class="btn small" data-m="blocked">Sperren</button>' : '<button class="btn small" data-m="ok">Entsperren</button>') + '<button class="btn small danger" data-m="remove">Entfernen</button>' : ''}</span></div>`;
  const hostCands = list.filter(m => m.role === 'fixed' && m.status === 'ok' && m.uid !== myUid() && onl.has(m.uid));
  const body = `<div class="hint">Einheit <b>${esc(U().name)}</b> · ${st} · dieses Tablet: ${U().role === 'fixed' ? 'Stammgerät' : 'Gast'}</div>
    ${active ? `<div class="unit-active"><b>${esc(active.title)}</b><span>seit ${hhmm(active.started)} · Host: ${esc(active.hostName)}${host ? ' (dieses Tablet)' : ''}</span></div>` : '<div class="hint">Kein Einsatz offen. Der nächste „Neuer Einsatz“ wird für alle Tablets gestartet.</div>'}
    <h4 class="sub">${fixed ? 'Tablets der Einheit' : 'Tablets online'}</h4>${list.map(row).join('') || '<div class="hint">Keine Tablets.</div>'}
    ${active && host && hostCands.length ? `<h4 class="sub">Host übergeben an</h4><div class="row wrap">${hostCands.map(d => `<button class="btn" data-host="${esc(d.uid)}">${esc(d.name)}</button>`).join('')}</div>` : ''}
    <div class="list">
      ${active && S.e?.sync?.room !== active.room ? '<button class="list-btn" data-a="open">Zum laufenden Einsatz</button>' : ''}
      ${active && !host && fixed ? '<button class="list-btn" data-a="take">Host-Rolle übernehmen</button>' : ''}
      ${active && host ? '<button class="list-btn danger" data-a="end">Einsatz für alle beenden</button>' : ''}
      ${fixed ? '<button class="list-btn" data-a="inv-fixed">Stammgerät hinzufügen (Link teilen – ohne Freigabe)</button>' : ''}
      ${fixed && active ? '<button class="list-btn" data-a="inv-guest">Gast-Tablet für diesen Einsatz einladen (Freigabe nötig)</button>' : ''}
      <button class="list-btn" data-a="name">Name dieses Tablets: ${esc(myName())}</button>
      ${fixed ? '<button class="list-btn" data-a="renew">Einladungslinks erneuern (alte Links ungültig)</button>' : ''}
      <button class="list-btn danger" data-a="leave">Einheit auf diesem Tablet verlassen</button>
    </div>`;
  const sh = sheet({ title: 'Einheit', body, wide: true });
  sh.body.addEventListener('click', async ev => {
    const mb = ev.target.closest('[data-m]');
    if (mb) {
      const m = list.find(x => x.uid === mb.closest('[data-uid]').dataset.uid); if (!m) return;
      if (mb.dataset.m === 'remove') {
        if (!await confirmDlg(`${m.name} aus der Einheit entfernen? ${m.role === 'fixed' ? 'Mit einem gültigen Stammgerät-Link kann es wieder beitreten – soll das verhindert werden, vorher „Sperren“ oder danach Links erneuern.' : 'Das Gast-Tablet wird getrennt.'}`, 'Entfernen', true)) return;
        const { error } = await sb.rpc('lk_remove_member', { p_unit: U().id, p_uid: m.uid });
        if (error) return toast(sbError(error), 5000);
        if (S.e?.sync?.room && active?.room === S.e.sync.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Tablet ${m.name} entfernt` }));
        notifyMembers(); sh.close(); await loadMembers(); unitDlg(); return;
      }
      if (mb.dataset.m === 'blocked' && m.status === 'ok' && !await confirmDlg(`${m.name} sperren? Das Tablet verliert sofort den Zugriff auf Einheit und Einsätze.`, 'Sperren', true)) return;
      sh.close(); await setMember(m, mb.dataset.m); unitDlg(); return;
    }
    const hb = ev.target.closest('[data-host]');
    if (hb) { sh.close(); const d = list.find(x => x.uid === hb.dataset.host); if (d) handover(d); return; }
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'inv-fixed' || a === 'inv-guest') {
      const l = await inviteLink(a === 'inv-fixed' ? 'fixed' : 'guest'); if (!l) return;
      const title = a === 'inv-fixed' ? `Lagekarte – Stammgerät ${U().name}` : `Lagekarte – Gast bei ${U().name}`;
      window.__lastInvite = l;
      showQR(a === 'inv-fixed' ? 'Stammgerät hinzufügen' : 'Gast-Tablet einladen', l,
        `Auf dem neuen Tablet in der App: „Einheit einrichten“ → „Einladungs-QR-Code scannen“. ${a === 'inv-fixed' ? 'Der Code gibt vollen Zugriff – nicht fotografieren oder weitergeben.' : 'Das Gast-Tablet muss danach hier freigegeben werden. Der Gastzugang endet automatisch mit dem Einsatz.'}`,
        [{ label: 'Link teilen…', onClick: () => { if (navigator.share) navigator.share({ title, url: l }).catch(() => {}); else navigator.clipboard?.writeText(l).then(() => toast('Link kopiert'), () => toast(l, 8000)); return false; } },
         { label: 'Fertig', cls: 'primary' }]);
      return;
    }
    sh.close();
    if (a === 'open') follow(true);
    if (a === 'take') takeover();
    if (a === 'end') endForAll();
    if (a === 'name') nameDlg();
    if (a === 'renew' && await confirmDlg('Neue Einladungslinks erzeugen? Bisherige Links funktionieren dann nicht mehr. Bereits verbundene Tablets bleiben verbunden.', 'Erneuern')) {
      const { data, error } = await sb.rpc('lk_keys', { p_unit: U().id, p_renew: true });
      if (error) return toast(error.message, 4000);
      prefs.unit = { ...U(), key: data.fixed_key }; savePrefs(); toast('Einladungslinks erneuert');
    }
    if (a === 'leave' && await confirmDlg(`Einheit „${U().name}“ auf diesem Tablet verlassen?`, 'Verlassen', true)) { leave(); toast('Einheit verlassen'); }
  });
}

// ---------------------------------------------------------------- Anzeige (Startseite + Kopfzeile)
export function render() {
  const bar = $('#unitBar'), tag = $('#hostTag');
  const pending = isFixed() ? members.filter(m => m.status === 'pending').length : 0;
  if (bar) {
    if (!U()?.id) bar.innerHTML = '<button class="unit-chip" data-unit>Einheit einrichten – Tablets automatisch verbinden</button>';
    else {
      const label = { pending: 'wartet auf Freigabe', blocked: 'gesperrt', invalid: 'Link ungültig', err: 'nicht erreichbar', offline: 'offline', busy: 'verbinde…' }[ustate] || `${online.length} online`;
      bar.innerHTML = `<button class="unit-chip" data-unit><span class="sdot" data-state="${ustate}"></span>Einheit ${esc(U().name)} · ${label}${pending ? ` · <b class="warn">${pending} Freigabe${pending > 1 ? 'n' : ''} offen</b>` : ''}</button>`
        + (active && ustate === 'ok' ? `<button class="btn primary unit-go" data-go>Laufender Einsatz: ${esc(active.title)} – öffnen</button>` : '');
    }
  }
  if (tag) {
    const inUnit = active && S.e?.sync?.room === active.room;
    tag.hidden = !inUnit;
    tag.textContent = (isHost() ? 'Host' : 'Einheit') + (pending ? ` · ${pending} ⚠` : '');
    tag.classList.toggle('me', isHost());
  }
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-unit]') || e.target.closest('#hostTag')) unitDlg();
  if (e.target.closest('[data-go]')) follow(true);
});
