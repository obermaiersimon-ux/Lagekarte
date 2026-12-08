// Gemeinsames Bearbeiten über Supabase.
// Sparsam: Es werden nur geänderte Einzelteile (Zeichen, Einträge, Geschosse) übertragen,
// live per Broadcast an die anderen Geräte und dauerhaft in einer einzigen Tabelle.
import { S, saveEinsatz, emit, prefs, savePrefs, blankFloor, hooks } from './state.js';
import { uid, toast, sheet, esc, $ } from './util.js';

export const SQL = `-- Lagekarte: Tabelle für gemeinsames Bearbeiten (einmalig im SQL Editor ausführen)
create table if not exists public.lk_items (
  room    text   not null check (length(room) >= 20),
  id      text   not null,
  kind    text   not null,
  data    jsonb,
  u       bigint not null,
  deleted boolean not null default false,
  primary key (room, id)
);
alter table public.lk_items enable row level security;
-- Zugriff nur mit dem geheimen Einsatz-Code (wird als Header mitgeschickt)
drop policy if exists "lk room" on public.lk_items;
create policy "lk room" on public.lk_items for all to anon
  using  (room = (current_setting('request.headers', true)::json ->> 'x-lk-room'))
  with check (room = (current_setting('request.headers', true)::json ->> 'x-lk-room'));
grant select, insert, update, delete on public.lk_items to anon;`;

const BROADCAST_MAX = 120000;   // größere Teile (z. B. Kartenbild) nur als Hinweis senden, Daten aus der Tabelle holen
let sb = null, chan = null, room = null, eid = null, hashes = {}, timer = null, retry = null, peers = 0, state = 'off';

// ---------------------------------------------------------------- Hilfen
function cyrb(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
const H = d => cyrb(JSON.stringify(d));
const loadHashes = id => { try { return JSON.parse(localStorage.getItem('lk:sync:' + id)) || {}; } catch { return {}; } };
const saveHashes = () => { if (eid) localStorage.setItem('lk:sync:' + eid, JSON.stringify(hashes)); };
export const configured = () => !!(prefs.sb && prefs.sb.url && prefs.sb.key);

export async function lib() {
  if (window.supabase?.createClient) return window.supabase;
  await new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/supabase/supabase.js'; s.onload = res; s.onerror = rej; document.head.append(s);
  });
  return window.supabase;
}
export function client(r) {
  return window.supabase.createClient(prefs.sb.url, prefs.sb.key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'x-lk-room': r } },
    realtime: { params: { eventsPerSecond: 10 } },
  });
}
export function newRoom() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(24));
  return [...b].map(x => a[x % a.length]).join('').replace(/(.{6})(?=.)/g, '$1-');
}

// ---------------------------------------------------------------- Einsatz <-> Einzelteile
function items(e) {
  const m = new Map();
  m.set('meta', { kind: 'meta', data: { title: e.title, ort: e.ort || '', stichwort: e.stichwort || '', created: e.created, base: e.map.base, floors: e.floors.map(f => f.id) } });
  for (const o of e.map.objects) m.set('o:' + o.id, { kind: 'obj', data: o });
  for (const l of e.log) m.set('l:' + l.id, { kind: 'log', data: l });
  for (const f of e.floors) m.set('f:' + f.id, { kind: 'floor', data: f });
  if (e.map.image) m.set('img', { kind: 'img', data: e.map.image });
  return m;
}
function put(arr, id, r) {
  const i = arr.findIndex(x => x.id === id);
  if (r.deleted) { if (i >= 0) arr.splice(i, 1); }
  else if (i >= 0) arr[i] = r.data; else arr.push(r.data);
}
function applyRow(e, r) {
  const c = r.id.indexOf(':'), p = c < 0 ? r.id : r.id.slice(0, c), id = c < 0 ? null : r.id.slice(c + 1);
  if (p === 'meta' && !r.deleted) {
    const d = r.data;
    Object.assign(e, { title: d.title, ort: d.ort, stichwort: d.stichwort, created: d.created });
    e.map.base = d.base || e.map.base; e._order = d.floors;
  } else if (p === 'o') put(e.map.objects, id, r);
  else if (p === 'l') put(e.log, id, r);
  else if (p === 'f') put(e.floors, id, r);
  else if (p === 'img') { if (r.deleted) delete e.map.image; else e.map.image = r.data; }
}
function finish(e) {
  const o = e._order; delete e._order;
  if (o) e.floors.sort((a, b) => (o.indexOf(a.id) + 1 || 999) - (o.indexOf(b.id) + 1 || 999));
  if (!e.floors.length) e.floors.push(blankFloor('EG'));
}

// ---------------------------------------------------------------- Verbindung
export async function connect(e) {
  disconnect();
  if (!e?.sync?.room || !configured()) return setState('off');
  eid = e.id; room = e.sync.room; hashes = loadHashes(eid);
  setState('busy');
  try { await lib(); } catch { return setState('err', 'Bibliothek nicht geladen'); }
  sb = client(room);
  chan = sb.channel('lk-' + room, { config: { broadcast: { self: false }, presence: { key: uid() } } });
  chan.on('broadcast', { event: 'rows' }, ({ payload }) => receive(payload.rows));
  chan.on('presence', { event: 'sync' }, () => { peers = Object.keys(chan.presenceState()).length; badge(); });
  chan.subscribe(st => { if (st === 'SUBSCRIBED') chan.track({ t: Date.now() }).catch(() => {}); });
  await pull();
  await push();
}
export function disconnect() {
  clearTimeout(timer); clearTimeout(retry);
  if (sb) { try { sb.removeAllChannels(); } catch {} }
  sb = chan = room = eid = null; peers = 0; setState('off');
}

async function pull(ids) {
  if (!sb) return;
  let q = sb.from('lk_items').select('id,kind,data,u,deleted').eq('room', room);
  if (ids) q = q.in('id', ids);
  const { data, error } = await q;
  if (error) { setState('err', error.message); scheduleRetry(); return; }
  receive(data, true);
}

function receive(rows, fromDb = false) {
  if (!S.e || S.e.id !== eid || !rows?.length) return;
  const refs = [];
  let changed = false;
  const applied = [];
  for (const r of rows) {
    if (r.ref && !fromDb) { if (!hashes[r.id] || hashes[r.id][1] < r.u) refs.push(r.id); continue; }
    const k = hashes[r.id];
    if (k && k[1] >= r.u) continue;
    applyRow(S.e, r);
    applied.push(r);
    hashes[r.id] = [r.deleted ? 'x' : H(r.data), r.u];
    changed = true;
  }
  // Rückgängig-Verlauf auf den neuen Stand heben, damit "Rückgängig" keine fremden Änderungen löscht
  if (applied.length) {
    const rebase = list => list.slice(-30).map(str => { const x = JSON.parse(str); for (const r of applied) applyRow(x, r); finish(x); return JSON.stringify(x); });
    S.undo = rebase(S.undo); S.redo = rebase(S.redo);
  }
  if (refs.length) pull(refs);
  if (!changed) return;
  finish(S.e);
  saveHashes();
  saveEinsatz(S.e);   // nur lokal, kein erneutes Hochladen
  emit();
}

export function schedule() {
  if (!sb) return;
  clearTimeout(timer);
  timer = setTimeout(push, 500);
  setState('busy');
}

async function push() {
  if (!sb || !S.e || S.e.id !== eid) return;
  const its = items(S.e), rows = [], now = Date.now();
  for (const [k, v] of its) {
    const h = H(v.data);
    if (!hashes[k] || hashes[k][0] !== h) rows.push({ room, id: k, kind: v.kind, data: v.data, u: now, deleted: false, _h: h });
  }
  for (const k of Object.keys(hashes)) if (!its.has(k) && hashes[k][0] !== 'x') rows.push({ room, id: k, kind: 'del', data: null, u: now, deleted: true, _h: 'x' });
  if (!rows.length) return setState('ok');
  const { error } = await sb.from('lk_items').upsert(rows.map(({ _h, ...r }) => r));
  if (error) { setState(navigator.onLine === false ? 'offline' : 'err', error.message); scheduleRetry(); return; }
  for (const r of rows) hashes[r.id] = [r._h, r.u];
  saveHashes();
  // Live an die anderen Geräte – große Teile nur als Hinweis
  const live = rows.map(({ _h, room: _r, ...r }) => (JSON.stringify(r.data || '').length > BROADCAST_MAX ? { id: r.id, u: r.u, ref: true } : r));
  for (let i = 0; i < live.length; i += 20) chan?.send({ type: 'broadcast', event: 'rows', payload: { rows: live.slice(i, i + 20) } }).catch(() => {});
  setState('ok');
}
function scheduleRetry() { clearTimeout(retry); retry = setTimeout(() => { pull().then(push); }, 15000); }
window.addEventListener('online', () => { if (sb) pull().then(push); });
hooks.afterPersist = schedule;

// ---------------------------------------------------------------- Anzeige
let stateMsg = '';
function setState(s, msg = '') { state = s; stateMsg = msg; badge(); }
function badge() {
  const b = $('#syncBadge'); if (!b) return;
  b.hidden = state === 'off';
  b.dataset.state = state;
  b.innerHTML = `<span class="sdot"></span>${peers > 1 ? peers : ''}`;
  b.title = { ok: 'Synchronisiert', busy: 'Wird übertragen…', err: 'Fehler: ' + stateMsg, offline: 'Offline – wird nachgeholt' }[state] || '';
}

// ---------------------------------------------------------------- Dialoge
function joinLink(r) {
  const base = location.origin + location.pathname;
  return `${base}#join=${encodeURIComponent(r)}&sb=${encodeURIComponent(btoa(prefs.sb.url + '|' + prefs.sb.key))}`;
}
export function setupDlg(after) {
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  body.innerHTML = `
    <div class="hint">Einmalig pro Gerät. Die Daten aus deinem Supabase-Projekt findest du unter <b>Project Settings → API</b> (Project URL und „anon“ bzw. „publishable“ Key). Wer einen Einsatz-Link bekommt, braucht das nicht einzutragen.</div>
    <label>Project URL<input class="input" name="url" placeholder="https://xxxx.supabase.co" value="${esc(prefs.sb?.url || '')}" autocomplete="off"></label>
    <label>Anon / Publishable Key<input class="input" name="key" placeholder="eyJ… oder sb_publishable_…" value="${esc(prefs.sb?.key || '')}" autocomplete="off"></label>
    <label>Tabelle anlegen (einmalig im SQL Editor ausführen)<textarea class="input mono" rows="7" readonly>${esc(SQL)}</textarea></label>
    <button type="button" class="btn" data-copy>SQL kopieren</button>`;
  body.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(SQL).then(() => toast('SQL kopiert'), () => toast('Kopieren nicht möglich – bitte markieren'));
  sheet({
    title: 'Supabase verbinden', body, wide: true, buttons: [
      { label: 'Abbrechen' },
      { label: 'Speichern', cls: 'primary', onClick: () => {
        const f = new FormData(body), url = f.get('url').trim().replace(/\/+$/, ''), key = f.get('key').trim();
        if (!/^https:\/\/.+/.test(url) || key.length < 20) { toast('Bitte URL und Key prüfen'); return false; }
        prefs.sb = { url, key }; savePrefs(); toast('Supabase gespeichert'); after?.();
      } },
    ],
  });
}

export function shareDlg() {
  if (!configured()) return setupDlg(shareDlg);
  const e = S.e;
  if (!e.sync?.room) {
    return sheet({
      title: 'Gemeinsam bearbeiten', body: `<div class="hint">Der Einsatz wird in deinem Supabase-Projekt gespeichert. Andere Geräte treten per Link oder Code bei und sehen jede Änderung sofort. Übertragen werden nur geänderte Teile (meist unter 2 KB pro Änderung).</div>`,
      buttons: [{ label: 'Abbrechen' }, { label: 'Freigeben', cls: 'primary', onClick: async () => {
        e.sync = { room: newRoom() }; saveEinsatz(e);
        localStorage.removeItem('lk:sync:' + e.id);
        await connect(e); shareDlg();
      } }],
    });
  }
  const link = joinLink(e.sync.room);
  const body = `<div class="share-code">${esc(e.sync.room)}</div>
    <div class="hint">Status: ${esc({ ok: 'synchronisiert', busy: 'wird übertragen…', err: 'Fehler – ' + stateMsg, offline: 'offline, wird nachgeholt', off: 'nicht verbunden' }[state])}${peers > 1 ? ` · ${peers} Geräte verbunden` : ''}</div>
    <div class="row"><button class="btn primary" data-a="link">Link kopieren</button><button class="btn" data-a="share">Link teilen…</button><button class="btn" data-a="code">Code kopieren</button></div>
    <div class="hint">Wer den Link oder Code hat, kann den Einsatz sehen und bearbeiten. Nur an Einsatzkräfte weitergeben.</div>
    <div class="list"><button class="list-btn" data-a="sync">Jetzt synchronisieren</button><button class="list-btn danger" data-a="stop">Auf diesem Gerät nicht mehr teilen</button></div>`;
  const sh = sheet({ title: 'Gemeinsam bearbeiten', body });
  sh.body.addEventListener('click', async ev => {
    const a = ev.target.closest('[data-a]')?.dataset.a; if (!a) return;
    if (a === 'link') navigator.clipboard?.writeText(link).then(() => toast('Link kopiert'), () => toast(link, 8000));
    if (a === 'code') navigator.clipboard?.writeText(e.sync.room).then(() => toast('Code kopiert'), () => toast(e.sync.room, 8000));
    if (a === 'share') navigator.share?.({ title: e.title, text: 'Lagekarte: ' + e.title, url: link }).catch(() => {}) ?? toast('Teilen nicht verfügbar');
    if (a === 'sync') { sh.close(); await pull(); await push(); toast('Synchronisiert'); }
    if (a === 'stop') { sh.close(); delete e.sync; saveEinsatz(e); localStorage.removeItem('lk:sync:' + e.id); disconnect(); toast('Teilen beendet (Daten bleiben lokal)'); }
  });
}

// Beitreten: Code oder Link
export async function join(input, openFn) {
  let code = String(input || '').trim();
  const m = code.match(/join=([^&\s]+)/);
  if (m) {
    const sbm = code.match(/sb=([^&\s]+)/);
    if (sbm && !configured()) { try { const [url, key] = atob(decodeURIComponent(sbm[1])).split('|'); prefs.sb = { url, key }; savePrefs(); } catch {} }
    code = decodeURIComponent(m[1]);
  }
  code = code.toLowerCase();
  if (code.length < 20) return toast('Ungültiger Code');
  if (!configured()) return setupDlg(() => join(code, openFn));
  // schon vorhanden?
  const { listEinsaetze, loadEinsatz } = await import('./state.js');
  for (const x of listEinsaetze()) { const ex = loadEinsatz(x.id); if (ex?.sync?.room === code) return openFn(ex.id); }
  toast('Einsatz wird geladen…');
  try { await lib(); } catch { return toast('Supabase-Bibliothek nicht verfügbar'); }
  const c = client(code);
  const { data, error } = await c.from('lk_items').select('id,kind,data,u,deleted').eq('room', code);
  try { c.removeAllChannels(); } catch {}
  if (error) return toast('Fehler: ' + error.message, 5000);
  if (!data.length) return toast('Kein Einsatz mit diesem Code gefunden', 4000);
  const e = { v: 1, id: uid(), title: 'Einsatz', ort: '', stichwort: '', created: Date.now(), updated: Date.now(),
    map: { center: null, zoom: null, base: 'hybrid', objects: [] }, log: [], floors: [], sync: { room: code } };
  const hs = {};
  for (const r of data) { applyRow(e, r); hs[r.id] = [r.deleted ? 'x' : H(r.data), r.u]; }
  finish(e);
  saveEinsatz(e);
  localStorage.setItem('lk:sync:' + e.id, JSON.stringify(hs));
  openFn(e.id);
}
