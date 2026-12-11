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
import * as AFS from './afs.js';

let sb = null, chU = null, active = null, activeU = 0, online = [], members = [], ustate = 'off';
let app = { open: () => {}, home: () => {} }, following = null, poll = null;

if (!prefs.devId) { prefs.devId = uid() + uid(); savePrefs(); }
const U = () => prefs.unit;                          // { id, name, key, role }
const ROOM = () => U().id + ':unit';                 // Raum für den Einheitsstatus
export const unitReady = () => !!(U()?.id && configured() && ustate === 'ok');
const myUid = () => sb?._uid;
export const isHost = () => !!active && !!myUid() && active.host === myUid();
// Gemeinsamer Einsatz der Einheit, dieses Tablet ist nicht Host: Abschließen/Beenden nur beim Host
export const pendingCount = () => isFixed() ? members.filter(m => m.status === 'pending').length : 0;
export const notHost = () => !!active && S.e?.sync?.room === active.room && !isHost();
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
  // Von einem Stammgerät entfernt? Dann NICHT mit dem gespeicherten Link automatisch wieder beitreten
  if (U().uid && U().uid === sb._uid) {
    const { data: me, error: e0 } = await sb.from('lk_members').select('status').eq('unit', U().id).eq('uid', sb._uid);
    if (!e0 && !me?.length) { removed(); return; }
  }
  // Beitritt bestätigen (legt das Gerät an bzw. aktualisiert Namen); Ergebnis: Rolle + Freigabe
  const { data, error } = await sb.rpc('lk_join', { p_unit: U().id, p_key: U().key, p_dev: myName() });
  if (error) {
    // Gast nach Einsatzende entfernt: Verbindung komplett lösen (Schlüssel und Zugangsdaten der Einheit vergessen)
    if (/ungültig|unbekannt/i.test(error.message) && U().role === 'guest') { guestDone(); return; }
    ustate = /ungültig|unbekannt/i.test(error.message) ? 'invalid' : 'err'; render(); return;
  }
  prefs.unit = { ...U(), name: data.name, role: data.role, uid: sb._uid }; savePrefs();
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
  pullAs();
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
  pullAs();
  if (isFixed()) loadMembers();
}
function guestDone() {
  const n = U()?.name || 'Einheit';
  if (AFS.vehicleActive()) AFS.stopVehicle();
  if (S.e?.sync?.unit === U()?.id) app.home();
  leave(true);
  toast(`Gastzugang bei „${n}“ beendet – die Verbindung wurde getrennt`, 6000);
}
function removed() {
  const n = U()?.name || 'Einheit';
  if (AFS.vehicleActive()) AFS.stopVehicle();
  if (S.e?.sync?.unit === U()?.id) app.home();
  leave(U()?.role === 'guest');
  toast(`Dieses Tablet wurde aus der Einheit „${n}“ entfernt. Zum erneuten Beitritt wird ein Einladungslink gebraucht.`, 7000);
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
  if (data) { members = data; render(); window.dispatchEvent(new Event('lk:afs')); }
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
  if (p?.type === 'as' && p.uid === myUid()) pullAs();
}
function setActive(a, u) {
  if (u < activeU) return;
  const prev = active;
  active = a; activeU = u;
  prefs.unitActive = { a, u }; savePrefs();
  render(); track(); window.dispatchEvent(new Event('lk:unit'));
  if (!a && AFS.vehicleActive()) { AFS.stopVehicle(`Die AFS-Lage „${prev?.title || ''}“ wurde beendet`); return; }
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
async function follow(force = false, forceFull = false) {
  if (ustate !== 'ok' || !active?.room || S.e?.sync?.room === active.room || following === active.room) return;
  if (!force && prefs.unitFollowed === active.room) return;
  // AFS-Lage: Fahrzeuge bekommen nur ihre Aufträge (Fahrzeug-Ansicht), nicht den ganzen Einsatz
  if (active.afs && prefs.guestAs?.kind === 'veh' && !forceFull) {
    prefs.unitFollowed = active.room; savePrefs();
    // Fahrzeuggeräte sehen nur ihre Aufträge – Lagekarte, Kräfte, Funkskizze, Präsentation bleiben der AFS vorbehalten
    return AFS.openVehicle({ room: active.room, title: active.title, as: prefs.guestAs, myUid: myUid(), onEnd: () => app.home() });
  }
  following = active.room;
  prefs.unitFollowed = active.room; savePrefs();
  toast(`Eingebucht in Einsatz „${active.title}“`, 4000);
  try { await syncJoin(active.room, U().id, id => { app.open(id); addAsForce(); }); } finally { following = null; }
}
// Anmeldung eines Tablets: als Fahrzeug, als Person/Führungskraft oder nur mitarbeiten (ohne Eintrag in den Kräften)
// prefs.guestAs = { kind: 'veh'|'person'|'work', typ, label, key, sym } – bei Stammgeräten dauerhaft, bei Gästen bis Einsatzende
const ROLES = ['KBR', 'KBI', 'KBM', 'Kommandant (KDT)', 'stv. Kommandant', 'Einsatzleiter', 'Verbandsführer', 'Zugführer', 'Gruppenführer', 'Fachberater', 'Örtl. Einsatzleiter (ÖEL)', 'Pressesprecher', 'Sonstige'];
const WORK = ['Lagekartenführer', 'Melder', 'Führungsassistent', 'Führungsgehilfe', 'Dokumentation', 'Sachgebiet (S1–S6)', 'Sonstige'];
const AS_KIND = { veh: 'Fahrzeug', person: 'Person', work: 'Nur mitarbeiten' };
export const asText = g => g ? `${AS_KIND[g.kind] || ''}: ${[g.label, g.typ].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' · ')}` : 'nicht eingetragen';
// opt.guest: Pflicht (Abbrechen = kein Beitritt); opt.cur: bisherige Anmeldung; opt.assign: für ein anderes Tablet (nichts lokal speichern); opt.who: Name des Tablets
function asDlg(opt = {}) {
  return new Promise(res => {
    let done = false;
    const cur = opt.cur || {};
    const sh = sheet({ title: opt.assign ? `${opt.who || 'Tablet'} zuordnen` : 'Als Einheit eintragen', body: `<div class="hint">${opt.assign ? 'Das Tablet übernimmt die Zuordnung, sobald es online ist, auch dauerhaft für künftige Einsätze.'
        : opt.guest ? '<b>Gast-Tablet:</b> Bitte zuerst eintragen, wer sich anmeldet. Damit wirst du in der Kräfteübersicht des Einsatzes geführt und kannst freigegeben werden.'
        : 'Wofür wird dieses Tablet genutzt? Die Angabe gilt dauerhaft und lässt sich unter <b>Einheit</b> ändern.'}</div>
      <div class="list"><button class="list-btn" data-k="veh">🚒 Als Fahrzeug (Fahrzeugtyp und Funkrufname)</button>
      <button class="list-btn" data-k="person">👤 Als Person / Führungskraft (z. B. KBM, Kommandant)</button>
      <button class="list-btn" data-k="work">🗂️ Nur mitarbeiten (z. B. Lagekartenführer, Melder) – kein Eintrag in den Kräften</button></div>` });
    sh.onClose = () => { if (!done) res(null); };
    sh.body.addEventListener('click', ev => {
      const k = ev.target.closest('[data-k]')?.dataset.k; if (!k) return;
      done = true; sh.close();
      const key = cur.key || Math.random().toString(36).slice(2, 10);
      if (k === 'veh') {
        const value = opt.assign ? (cur.kind === 'veh' ? { sym: cur.sym, text: cur.typ, label: cur.label, key } : { key }) : null;
        app.vehicle?.(v => {
          if (!v) return res(null);
          if (v === true) v = prefs.myVeh;
          res(v?.label ? { kind: 'veh', typ: v.text || '', label: v.label, key: v.key || key, sym: v.sym } : null);
        }, { required: true, title: opt.assign ? `${opt.who || 'Tablet'}: Fahrzeug` : 'Als Fahrzeug eintragen', ok: 'Weiter', hint: 'Fahrzeug und Funkrufnamen mit Ort eintragen (z. B. Florian Taufkirchen 40/1).',
          ...(opt.assign ? { value, onSave: o => o } : {}) });
      } else formDlg(k, cur.kind === k ? cur : {}, key, res);
    });
  });
}
function formDlg(kind, p, key, res) {
  const list = kind === 'person' ? ROLES : WORK;
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  body.innerHTML = `<label>Funktion<select class="input" name="typ">${list.map(r => `<option ${r === p.typ ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></label>
    <label>Name bzw. Funkrufname${kind === 'work' ? ' (freiwillig)' : ''}<input class="input" name="label" value="${esc(p.label && p.label !== p.typ ? p.label : '')}" placeholder="${kind === 'person' ? 'z. B. Kater Erding 1/1 oder KBM Müller' : 'z. B. Max Mustermann'}"></label>`;
  let done = false;
  const sh = sheet({ title: kind === 'person' ? 'Als Person eintragen' : 'Nur mitarbeiten', body, buttons: [
    { label: 'Abbrechen' },
    { label: 'Weiter', cls: 'primary', onClick: () => {
      const f = new FormData(body), label = f.get('label').trim(), typ = f.get('typ');
      if (!label && kind === 'person') { toast('Bitte Name oder Funkrufnamen eintragen', 3500); return false; }
      done = true; res({ kind, typ, label: label || typ, key });
    } }] });
  sh.onClose = () => { if (!done) res(null); };
}
// Anmeldung auf diesem Tablet übernehmen (Gerätename, Fahrzeug)
function applyAs(as, u = Date.now()) {
  prefs.guestAs = as; prefs.asU = u;
  prefs.devName = [as.label, as.typ].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' · ');
  if (as.kind === 'veh') prefs.myVeh = { key: prefs.myVeh?.key || as.key, sym: as.sym || prefs.myVeh?.sym || 'fw-hlf', text: as.typ || '', label: as.label };
  else delete prefs.myVeh;
  savePrefs();
}
async function announceName() {
  if (sb && U()?.id && ustate === 'ok') await sb.rpc('lk_join', { p_unit: U().id, p_key: U().key, p_dev: myName() }).then(() => {}, () => {});
  track(); notifyMembers();
}
// „Mein Fahrzeug“ aus den Einstellungen: Anmeldung als Fahrzeug übernehmen
export function vehAsSaved() {
  const v = prefs.myVeh; if (!v?.label) return;
  applyAs({ kind: 'veh', typ: v.text || '', label: v.label, key: v.key, sym: v.sym }); announceName();
}
async function changeAs() {
  const as = await asDlg({ cur: prefs.guestAs }); if (!as) return;
  applyAs(as); await announceName(); toast(`Dieses Tablet: ${asText(as)}`, 3500);
  if (S.e) { delete (prefs.asIn ||= {})[S.e.id]; savePrefs(); addAsForce(); }
}
// Zentrale Zuordnung (z. B. vom Host-iPad): verschlüsselt im Einheits-Raum, das Tablet übernimmt sie selbst
async function assignAs(m) {
  const cur = m.uid === myUid() ? prefs.guestAs : await fetchAs(m.uid);
  const as = await asDlg({ assign: true, cur, who: m.name }); if (!as) return;
  if (m.uid === myUid()) { applyAs(as); await announceName(); return toast(`Dieses Tablet: ${asText(as)}`); }
  let enc; try { enc = await E2E.seal(as); } catch (err) { return toast(err.message, 6000); }
  const { error } = await sb.from('lk_items').upsert([{ unit: U().id, room: ROOM(), id: 'as:' + m.uid, kind: 'unit', data: enc, u: Date.now(), deleted: false }]);
  if (error) return toast(sbError(error), 5000);
  chU?.send({ type: 'broadcast', event: 'unit', payload: { type: 'as', uid: m.uid } }).catch(() => {});
  toast(`${m.name}: ${asText(as)} – wird übernommen, sobald das Tablet online ist`, 4500);
}
async function fetchAs(id) {
  const { data } = await sb.from('lk_items').select('data,u,deleted').eq('room', ROOM()).eq('id', 'as:' + id);
  const r = data?.[0]; if (!r || r.deleted) return null;
  try { return { ...(await E2E.open(r.data)), _u: r.u }; } catch { return null; }
}
async function pullAs() {
  if (!sb || ustate !== 'ok') return;
  const as = await fetchAs(myUid());
  if (!as || as._u <= (prefs.asU || 0)) return;
  const { _u, ...a } = as;
  applyAs(a, _u); await announceName();
  toast(`Dieses Tablet wurde zugeordnet: ${asText(a)}`, 5000);
  if (S.e) addAsForce();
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
onChange(() => { clearTimeout(linkT); linkT = setTimeout(() => { linkMyVeh(); addAsForce(); }, 400); });
// Einmal je Einsatz in die Kräfteübersicht: Gast-Fahrzeug, Personen (Gast oder Stammgerät). „Nur mitarbeiten“ nie.
function addAsForce() {
  const g = prefs.guestAs, e = S.e, guest = U()?.role === 'guest';
  if (!g?.label || !e || e.closed || !e.sync?.room || g.kind === 'work') return;
  if (g.kind === 'veh' && !guest) return;            // Stammgerät-Fahrzeug: nur Verknüpfung mit der Dispo (linkMyVeh)
  if ((prefs.asIn ||= {})[e.id] || (e.forces || []).some(f => f.guestKey === g.key)) return;
  prefs.asIn[e.id] = Date.now();
  const ids = Object.keys(prefs.asIn); if (ids.length > 30) delete prefs.asIn[ids.sort((a, b) => prefs.asIn[a] - prefs.asIn[b])[0]];
  savePrefs();
  const d = g.kind === 'person' ? [1, 0, 0, 0] : TYPES[g.typ] || [0, 1, 2, 0];
  const txt = `${guest ? 'Gast eingebucht' : 'Eingebucht'}: ${g.label}${g.typ && g.typ !== g.label ? ' (' + g.typ + ')' : ''}`;
  const f0 = g.kind === 'veh' && matchForce(e, g.label);
  if (f0) return commit(e => { const f = e.forces.find(x => x.id === f0.id); if (!f) return;
    Object.assign(f, { guestKey: g.key, name: g.label, ...(g.typ ? { typ: g.typ } : {}) });
    e.log.push({ id: uid(), t: Date.now(), text: txt + ' – alarmierte Einheit übernommen' }); });
  commit(e => { e.forces ||= []; e.forces.push({ id: uid(), t: Date.now(), typ: g.typ || '', name: g.label, org: 'fw', staerke: d.slice(0, 3), pa: d[3], status: 'anfahrt', sec: null, funk: '', auftrag: '', guestKey: g.key, ...(g.kind === 'person' ? { person: true, sym: 'fw-fk' } : {}) });
    e.log.push({ id: uid(), t: Date.now(), text: txt }); });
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
  const ok = await writeActive({ room: e.sync.room, title: e.title, ort: e.ort || '', started: Date.now(), host: myUid(), hostName: myName(), ...(e.afs ? { afs: true } : {}) });
  if (ok) toast('Einsatz für die Einheit gestartet – alle Tablets werden eingebucht', 4000);
  setTimeout(fetchActive, 2500);   // zwei Tablets gleichzeitig? Die zuletzt geschriebene Zeile gilt für alle.
}
export async function endForAll() {
  if (!active) return;
  if (!await confirmDlg(`Einsatz „${active.title}“ für alle Tablets beenden? Die Daten bleiben auf allen Geräten gespeichert, die Kopie auf dem Server wird gelöscht. Gast-Tablets werden komplett getrennt.`, 'Beenden', true)) return;
  const t = active.title, room = active.room;
  if (S.e?.sync?.room === active.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `Einsatz beendet (${myName()})` }));
  await new Promise(r => setTimeout(r, 800));   // Eintrag noch übertragen
  await AFS.beforeEnd(room);   // AFS: Fotos sichern, Austauschraum löschen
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
  if (guest || !prefs.guestAs) {
    const as = await asDlg({ guest, cur: guest ? null : prefs.guestAs });
    if (as) applyAs(as);
    else if (guest) return toast('Beitritt abgebrochen', 3000);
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
        : m.status === 'ok' ? '<button class="btn small" data-m="blocked">Sperren</button>' : '<button class="btn small" data-m="ok">Entsperren</button>') + '<button class="btn small danger" data-m="remove">Entfernen</button>' : ''}${fixed && m.status === 'ok' ? '<button class="btn small" data-m="as">Zuordnen</button>' : ''}</span></div>`;
  const hostCands = list.filter(m => m.role === 'fixed' && m.status === 'ok' && m.uid !== myUid() && onl.has(m.uid));
  const body = `<div class="hint">Einheit <b>${esc(U().name)}</b> · ${st} · dieses Tablet: ${U().role === 'fixed' ? 'Stammgerät' : 'Gast'}</div>
    ${active ? `<div class="unit-active"><b>${esc(active.title)}</b><span>seit ${hhmm(active.started)} · Host: ${esc(active.hostName)}${host ? ' (dieses Tablet)' : ''}</span></div>` : '<div class="hint">Kein Einsatz offen. Der nächste „Neuer Einsatz“ wird für alle Tablets gestartet.</div>'}
    <h4 class="sub">${fixed ? 'Tablets der Einheit' : 'Tablets online'}</h4>${fixed && list.filter(m => m.status === 'pending').length > 1 ? `<button class="btn primary" data-a="okall">Alle ${list.filter(m => m.status === 'pending').length} wartenden Geräte freigeben</button>` : ''}${list.map(row).join('') || '<div class="hint">Keine Tablets.</div>'}
    ${active && host && hostCands.length ? `<h4 class="sub">Host übergeben an</h4><div class="row wrap">${hostCands.map(d => `<button class="btn" data-host="${esc(d.uid)}">${esc(d.name)}</button>`).join('')}</div>` : ''}
    <div class="list">
      ${active && S.e?.sync?.room !== active.room ? '<button class="list-btn" data-a="open">Zum laufenden Einsatz</button>' : ''}
      ${active && !host && fixed ? '<button class="list-btn" data-a="take">Host-Rolle übernehmen</button>' : ''}
      ${active && host ? '<button class="list-btn danger" data-a="end">Einsatz für alle beenden</button>' : ''}
      ${fixed ? '<button class="list-btn" data-a="inv-fixed">Stammgerät hinzufügen (Link teilen – ohne Freigabe)</button>' : ''}
      ${fixed && active ? '<button class="list-btn" data-a="inv-guest">Gast-Tablet für diesen Einsatz einladen (Freigabe nötig)</button>' : ''}
      <button class="list-btn" data-a="as">Anmeldung dieses Tablets: ${esc(asText(prefs.guestAs))}</button>
      <button class="list-btn" data-a="name">Name dieses Tablets: ${esc(myName())}</button>
      ${fixed ? '<button class="list-btn" data-a="renew">Einladungslinks erneuern (alte Links ungültig)</button>' : ''}
      <button class="list-btn danger" data-a="leave">Einheit auf diesem Tablet verlassen</button>
    </div>`;
  const sh = sheet({ title: 'Einheit', body, wide: true });
  sh.body.addEventListener('click', async ev => {
    const mb = ev.target.closest('[data-m]');
    if (mb) {
      const m = list.find(x => x.uid === mb.closest('[data-uid]').dataset.uid); if (!m) return;
      if (mb.dataset.m === 'as') { sh.close(); await assignAs(m); return; }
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
    if (a === 'okall') {
      for (const m of list.filter(x => x.status === 'pending')) await sb.rpc('lk_set_member', { p_unit: U().id, p_uid: m.uid, p_status: 'ok' });
      if (S.e?.sync?.room && active?.room === S.e.sync.room) commit(e => e.log.push({ id: uid(), t: Date.now(), text: `${list.filter(x => x.status === 'pending').length} Tablets freigegeben` }));
      notifyMembers(); await loadMembers(); unitDlg(); return;
    }
    if (a === 'open') follow(true);
    if (a === 'take') takeover();
    if (a === 'end') endForAll();
    if (a === 'name') nameDlg();
    if (a === 'as') changeAs();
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
