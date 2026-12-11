// Gemeinsames Bearbeiten über Supabase.
// Sparsam: Es werden nur geänderte Einzelteile (Zeichen, Einträge, Geschosse) übertragen,
// live per Broadcast an die anderen Geräte und dauerhaft in einer einzigen Tabelle.
import { logWeather } from './afspdf.js';
import { S, saveEinsatz, emit, prefs, savePrefs, blankFloor, hooks } from './state.js';
import { uid, toast, sheet, esc, $ } from './util.js';
import * as E2E from './e2e.js';
import { showQR, scanQR } from './qr.js';

export const SQL = `-- Lagekarte: einmalig im Supabase SQL Editor ausführen
-- Geräte melden sich anonym an; Zugriff nur für freigegebene Geräte einer Einheit.
create table if not exists public.lk_units (
  id text primary key, name text not null,
  fixed_key text not null, guest_key text not null,
  created timestamptz not null default now());
create table if not exists public.lk_members (
  unit text not null references public.lk_units(id) on delete cascade,
  uid uuid not null, name text not null default '',
  role text not null default 'guest' check (role in ('fixed', 'guest')),
  status text not null default 'pending' check (status in ('pending', 'ok', 'blocked')),
  updated timestamptz not null default now(),
  primary key (unit, uid));
create table if not exists public.lk_items (
  unit text not null references public.lk_units(id) on delete cascade,
  room text not null, id text not null, kind text not null, data jsonb,
  u bigint not null, deleted boolean not null default false,
  primary key (unit, room, id));
create index if not exists lk_items_unit on public.lk_items(unit);
alter table public.lk_units enable row level security;
alter table public.lk_members enable row level security;
alter table public.lk_items enable row level security;

create or replace function public.lk_ok(p_unit text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from lk_members where unit = p_unit and uid = auth.uid() and status = 'ok') $$;
create or replace function public.lk_fixed(p_unit text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from lk_members where unit = p_unit and uid = auth.uid() and status = 'ok' and role = 'fixed') $$;
create or replace function public.lk_key() returns text language sql volatile as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') $$;

drop policy if exists "lk items" on public.lk_items;
create policy "lk items" on public.lk_items for all to authenticated
  using (public.lk_ok(unit)) with check (public.lk_ok(unit));
drop policy if exists "lk members" on public.lk_members;
create policy "lk members" on public.lk_members for select to authenticated
  using (uid = auth.uid() or public.lk_ok(unit));

create or replace function public.lk_create_unit(p_name text, p_dev text) returns json
language plpgsql security definer set search_path = public as $$
declare v_id text := substr(lk_key(), 1, 12); v_f text := lk_key(); v_g text := lk_key();
begin
  if auth.uid() is null then raise exception 'nicht angemeldet'; end if;
  -- Nur die erste Einheit darf jeder anlegen, weitere nur ein Stammgerät (verhindert Missbrauch des Projekts)
  if exists (select 1 from lk_units) and not exists (select 1 from lk_members where uid = auth.uid() and role = 'fixed' and status = 'ok')
    then raise exception 'Neue Einheiten kann nur ein Stammgerät anlegen'; end if;
  insert into lk_units (id, name, fixed_key, guest_key) values (v_id, p_name, v_f, v_g);
  insert into lk_members (unit, uid, name, role, status) values (v_id, auth.uid(), p_dev, 'fixed', 'ok');
  return json_build_object('id', v_id, 'name', p_name, 'fixed_key', v_f, 'guest_key', v_g);
end $$;

create or replace function public.lk_join(p_unit text, p_key text, p_dev text) returns json
language plpgsql security definer set search_path = public as $$
declare un lk_units; m lk_members; v_role text;
begin
  if auth.uid() is null then raise exception 'nicht angemeldet'; end if;
  select * into un from lk_units where id = p_unit;
  if not found then raise exception 'Einheit unbekannt'; end if;
  select * into m from lk_members where unit = p_unit and uid = auth.uid();
  if p_key = un.fixed_key then v_role := 'fixed';
  elsif p_key = un.guest_key then
    -- Gast-Links gelten nur, solange ein Einsatz läuft (und werden beim Einsatzende erneuert)
    if not exists (select 1 from lk_items where unit = p_unit and room = p_unit || ':unit' and id = 'active' and not deleted)
      then raise exception 'Gast-Link ungültig: kein laufender Einsatz'; end if;
    v_role := 'guest';
  elsif found and m.status = 'ok' then v_role := m.role;   -- schon freigegeben: erneuerte Links trennen das Gerät nicht
  else raise exception 'Link ungültig oder erneuert'; end if;
  if not found then
    insert into lk_members (unit, uid, name, role, status)
    values (p_unit, auth.uid(), p_dev, v_role, case when v_role = 'fixed' then 'ok' else 'pending' end);
  elsif m.status <> 'blocked' then
    update lk_members set name = p_dev, updated = now(),
      role = case when v_role = 'fixed' then 'fixed' else role end,
      status = case when v_role = 'fixed' then 'ok' else status end
    where unit = p_unit and uid = auth.uid();
  end if;
  select * into m from lk_members where unit = p_unit and uid = auth.uid();
  return json_build_object('name', un.name, 'role', m.role, 'status', m.status);
end $$;

create or replace function public.lk_set_member(p_unit text, p_uid uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not lk_fixed(p_unit) then raise exception 'Nur Stammgeräte dürfen freigeben'; end if;
  if p_status not in ('ok', 'pending', 'blocked') then raise exception 'Status ungültig'; end if;
  if p_uid = auth.uid() then raise exception 'Eigenes Gerät nicht änderbar'; end if;
  update lk_members set status = p_status, updated = now() where unit = p_unit and uid = p_uid;
end $$;

create or replace function public.lk_end_guests(p_unit text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not lk_fixed(p_unit) then raise exception 'Nur Stammgeräte'; end if;
  -- Gäste gehören nur zu einem Einsatz: komplett aus der Einheit entfernen und Gast-Link erneuern
  delete from lk_members where unit = p_unit and role = 'guest';
  update lk_units set guest_key = lk_key() where id = p_unit;
end $$;

create or replace function public.lk_remove_member(p_unit text, p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not lk_fixed(p_unit) then raise exception 'Nur Stammgeräte'; end if;
  if p_uid = auth.uid() then raise exception 'Eigenes Gerät: bitte „Einheit verlassen“'; end if;
  delete from lk_members where unit = p_unit and uid = p_uid;
end $$;

-- Eigenes Gerät abmelden (Einheit verlassen)
create or replace function public.lk_leave(p_unit text) returns void
language sql security definer set search_path = public as $$
  delete from lk_members where unit = p_unit and uid = auth.uid() and status <> 'blocked' $$;

create or replace function public.lk_keys(p_unit text, p_renew boolean default false) returns json
language plpgsql security definer set search_path = public as $$
declare un lk_units;
begin
  if not lk_fixed(p_unit) then raise exception 'Nur Stammgeräte'; end if;
  if p_renew then update lk_units set fixed_key = lk_key(), guest_key = lk_key() where id = p_unit; end if;
  select * into un from lk_units where id = p_unit;
  return json_build_object('fixed_key', un.fixed_key, 'guest_key', un.guest_key);
end $$;

revoke all on public.lk_units, public.lk_members, public.lk_items from anon;
grant select, insert, update, delete on public.lk_items to authenticated;
grant select on public.lk_members to authenticated;
revoke execute on function public.lk_create_unit(text, text), public.lk_join(text, text, text),
  public.lk_set_member(text, uuid, text), public.lk_end_guests(text), public.lk_keys(text, boolean),
  public.lk_remove_member(text, uuid), public.lk_leave(text) from public, anon;
grant execute on function public.lk_create_unit(text, text), public.lk_join(text, text, text),
  public.lk_set_member(text, uuid, text), public.lk_end_guests(text), public.lk_keys(text, boolean),
  public.lk_remove_member(text, uuid), public.lk_leave(text) to authenticated;

-- Live-Kanäle (Kanalname lk:<Einheit>:<…>) nur für freigegebene Geräte
drop policy if exists "lk rt read" on realtime.messages;
create policy "lk rt read" on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence') and public.lk_ok(split_part(realtime.topic(), ':', 2)));
drop policy if exists "lk rt write" on realtime.messages;
create policy "lk rt write" on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence') and public.lk_ok(split_part(realtime.topic(), ':', 2)));`;

const BROADCAST_MAX = 120000;   // größere Teile (z. B. Kartenbild) nur als Hinweis senden, Daten aus der Tabelle holen
let sb = null, chan = null, room = null, unit = null, eid = null, hashes = {}, timer = null, retry = null, peers = 0, state = 'off';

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
// Ein gemeinsamer Client; jedes Gerät meldet sich einmalig anonym an (eigene, dauerhafte Geräte-ID)
let shared = null, authP = null;
// Verständliche Fehlermeldung für die Einrichtung
export function sbError(err) {
  const m = String(err?.message || err || '');
  if (/anonymous sign-ins are disabled/i.test(m)) return 'Anonyme Anmeldungen sind in Supabase aus (Authentication › Sign In / Providers › „Allow anonymous sign-ins“ einschalten und speichern).';
  if (/invalid api key|no api key|apikey|jwt|401/i.test(m)) return 'Der Key passt nicht – bitte den „publishable“ Key (sb_publishable_…) neu kopieren.';
  if (/load failed|failed to fetch|networkerror|network request failed|content security/i.test(m) || !m)
    return navigator.onLine === false ? 'Keine Internetverbindung.' : 'Supabase nicht erreichbar – bitte die Project URL prüfen (Form https://xxxx.supabase.co).';
  if (/rate limit|too many/i.test(m)) return 'Zu viele Anmeldungen in kurzer Zeit – bitte in einer Stunde erneut versuchen.';
  return m;
}
// Project URL aus verschiedenen Eingaben ableiten (Dashboard-Link, Projekt-ID, URL mit Pfad)
export function normUrl(v) {
  v = String(v || '').trim();
  const ref = v.match(/dashboard\/project\/([a-z0-9]{15,30})/i)?.[1] || v.match(/^https?:\/\/([a-z0-9]{15,30})\.supabase\.co/i)?.[1] || v.match(/^([a-z0-9]{15,30})$/i)?.[1];
  return ref ? `https://${ref.toLowerCase()}.supabase.co` : null;
}
// Zugangsdaten als Link/QR-Code (#sb=…): nur Project URL + publishable Key, beides ist öffentlich unbedenklich
export const setupLink = (url, key) => `${location.origin + location.pathname}#sb=${encodeURIComponent(btoa(url + '|' + key))}`;
export function parseSetup(text) {
  const m = String(text || '').match(/[#&?]sb=([^&\s]+)/); if (!m) return null;
  try { const [u, key] = atob(decodeURIComponent(m[1])).split('|'); const url = normUrl(u); return url && key ? { url, key } : null; } catch { return null; }
}
export async function api() {
  await lib();
  const cfg = prefs.sb.url + '|' + prefs.sb.key;
  if (!shared || shared._cfg !== cfg) {
    shared = window.supabase.createClient(prefs.sb.url, prefs.sb.key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'lk-auth' },
      realtime: { params: { eventsPerSecond: 10 } },
    });
    shared._cfg = cfg; authP = null;
  }
  if (!authP) authP = (async () => {
    let s = (await shared.auth.getSession()).data?.session;
    if (!s) { const r = await shared.auth.signInAnonymously(); if (r.error) throw r.error; s = r.data.session; }
    try { await shared.realtime.setAuth(s.access_token); } catch {}
    shared.auth.onAuthStateChange((_e, ss) => { if (ss) try { shared.realtime.setAuth(ss.access_token); } catch {} });
    return s.user.id;
  })().catch(e => { authP = null; throw e; });
  shared._uid = await authP;
  return shared;
}
export function newRoom() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(24));
  return [...b].map(x => a[x % a.length]).join('').replace(/(.{6})(?=.)/g, '$1-');
}

// ---------------------------------------------------------------- Einsatz <-> Einzelteile
function items(e) {
  const m = new Map();
  m.set('meta', { kind: 'meta', data: { title: e.title, ort: e.ort || '', stichwort: e.stichwort || '', created: e.created, base: e.map.base, floors: e.floors.map(f => f.id), north: e.north || 0, objPlan: e.objPlan || null, level: e.level || 'gross', ziel: e.ziel || null, afs: !!e.afs } });
  for (const j of e.jobs || []) m.set('j:' + j.id, { kind: 'job', data: j });
  for (const f of e.forces || []) m.set('k:' + f.id, { kind: 'force', data: f });
  for (const s of e.sections || []) m.set('s:' + s.id, { kind: 'section', data: s });
  if (e.el && Object.keys(e.el).length) m.set('el', { kind: 'el', data: e.el });
  if (e.weather) m.set('wx', { kind: 'wx', data: e.weather });
  for (const o of e.map.objects) m.set('o:' + o.id, { kind: 'obj', data: o });
  for (const l of e.log) m.set('l:' + l.id, { kind: 'log', data: l });
  for (const f of e.floors) m.set('f:' + f.id, { kind: 'floor', data: f });
  if (e.map.image) m.set('img', { kind: 'img', data: e.map.image });
  for (const [fid, bg] of Object.entries(e.floorBg || {})) m.set('fb:' + fid, { kind: 'fbg', data: bg });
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
    if (d.north != null) e.north = d.north;
    if (d.objPlan !== undefined) e.objPlan = d.objPlan;
    if (d.level) e.level = d.level;
    if (d.ziel) e.ziel = d.ziel;
    if (d.afs) e.afs = true;
  } else if (p === 'o') put(e.map.objects, id, r);
  else if (p === 'l') put(e.log, id, r);
  else if (p === 'f') put(e.floors, id, r);
  else if (p === 'k') put(e.forces ||= [], id, r);
  else if (p === 'j') put(e.jobs ||= [], id, r);
  else if (p === 's') put(e.sections ||= [], id, r);
  else if (p === 'el') e.el = r.deleted ? {} : r.data;
  else if (p === 'wx') { if (r.deleted) delete e.weather; else { e.weather = r.data; logWeather(e, r.data); } }
  else if (p === 'fb') { e.floorBg ||= {}; if (r.deleted) delete e.floorBg[id]; else e.floorBg[id] = r.data; }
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
  if (!e?.sync?.room || !e.sync.unit || !configured()) return setState('off');
  eid = e.id; room = e.sync.room; unit = e.sync.unit; hashes = loadHashes(eid);
  setState('busy');
  try { sb = await api(); } catch (err) { return setState('err', sbError(err)); }
  if (eid !== e.id) return;
  chan = sb.channel(`lk:${unit}:${room}`, { config: { private: true, broadcast: { self: false }, presence: { key: uid() } } });
  chan.on('broadcast', { event: 'rows' }, ({ payload }) => receiveSealed(payload.rows));
  chan.on('presence', { event: 'sync' }, () => { peers = Object.keys(chan.presenceState()).length; badge(); });
  chan.subscribe(st => { if (st === 'SUBSCRIBED') chan.track({ t: Date.now() }).catch(() => {}); });
  await pull();
  await push();
}
export function disconnect() {
  clearTimeout(timer); clearTimeout(retry);
  if (sb && chan) { try { sb.removeChannel(chan); } catch {} }
  sb = chan = room = unit = eid = null; peers = 0; setState('off');
}

async function pull(ids) {
  if (!sb) return;
  let q = sb.from('lk_items').select('id,kind,data,u,deleted').eq('room', room);
  if (ids) q = q.in('id', ids);
  const { data, error } = await q;
  if (error) { setState('err', error.message); scheduleRetry(); return; }
  await receiveSealed(data, true);
}
async function receiveSealed(rows, fromDb = false) {
  const { rows: plain, bad } = await E2E.openRows(rows);
  if (bad) setState('err', 'Daten nicht lesbar – Schlüssel der Einheit passt nicht');
  receive(plain, fromDb);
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
    if (!hashes[k] || hashes[k][0] !== h) rows.push({ unit, room, id: k, kind: v.kind, data: v.data, u: now, deleted: false, _h: h });
  }
  for (const k of Object.keys(hashes)) if (!its.has(k) && hashes[k][0] !== 'x') rows.push({ unit, room, id: k, kind: 'del', data: null, u: now, deleted: true, _h: 'x' });
  if (!rows.length) return setState('ok');
  let sealed;
  try { sealed = await Promise.all(rows.map(async ({ _h, ...r }) => ({ ...r, data: await E2E.seal(r.data) }))); }
  catch (err) { setState('err', err.message); return; }
  const { error } = await sb.from('lk_items').upsert(sealed);
  if (error) { setState(navigator.onLine === false ? 'offline' : 'err', error.message); scheduleRetry(); return; }
  for (const r of rows) hashes[r.id] = [r._h, r.u];
  saveHashes();
  // Live an die anderen Geräte – große Teile nur als Hinweis
  const live = sealed.map(({ room: _r, unit: _u, ...r }) => (JSON.stringify(r.data || '').length > BROADCAST_MAX ? { id: r.id, u: r.u, ref: true } : r));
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
export function setupDlg(after) {
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = e => e.preventDefault();
  body.innerHTML = `
    <div class="hint">Einmalig, nur auf dem ersten Tablet – alle weiteren bekommen die Verbindung mit dem Einladungslink.<br>
      1. Supabase-Projekt anlegen (Region Frankfurt).<br>
      2. <b>Authentication › Sign In / Providers</b>: „Allow anonymous sign-ins“ einschalten.<br>
      3. <b>Realtime › Settings</b>: „Allow public access“ ausschalten.<br>
      4. Das SQL unten im <b>SQL Editor</b> ausführen.<br>
      5. Unter <b>Project Settings › API</b> Project URL und „anon“/„publishable“ Key hier eintragen.</div>
    <label>Project URL<input class="input" name="url" placeholder="https://xxxx.supabase.co" value="${esc(prefs.sb?.url || '')}" autocomplete="off"></label>
    <label>Anon / Publishable Key<input class="input" name="key" placeholder="eyJ… oder sb_publishable_…" value="${esc(prefs.sb?.key || '')}" autocomplete="off"></label>
    <label>Tabelle anlegen (einmalig im SQL Editor ausführen)<textarea class="input mono" rows="7" readonly>${esc(SQL)}</textarea></label>
    <button type="button" class="btn" data-copy>SQL kopieren</button>`;
  body.insertAdjacentHTML('afterbegin', `<div class="row qr-row"><button type="button" class="btn primary" data-scan>📷 Zugangsdaten per QR-Code übernehmen</button><button type="button" class="btn" data-show>QR-Code zeigen</button></div>
    <div class="hint">Hat ein anderes Gerät die Zugangsdaten schon, dort „QR-Code zeigen“ antippen und hier scannen – kein Abtippen nötig.</div>`);
  body.querySelector('[data-scan]').onclick = async () => {
    const t = await scanQR('Zugangsdaten scannen', x => !!parseSetup(x)); const d = parseSetup(t); if (!d) return;
    body.querySelector('[name=url]').value = d.url; body.querySelector('[name=key]').value = d.key; toast('Zugangsdaten übernommen – jetzt „Speichern“');
  };
  body.querySelector('[data-show]').onclick = () => {
    const url = normUrl(body.querySelector('[name=url]').value), key = body.querySelector('[name=key]').value.trim().replace(/\s+/g, '');
    if (!url || key.length < 20 || /^sb_secret_/.test(key)) return toast('Erst Project URL und publishable Key eintragen', 4000);
    showQR('Zugangsdaten', setupLink(url, key), 'Auf dem anderen Gerät unter „Einheit einrichten“ → „Zugangsdaten per QR-Code übernehmen“ scannen. Enthält nur Project URL und publishable Key, keinen Zugang zu Einsatzdaten.');
  };
  body.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(SQL).then(() => toast('SQL kopiert'), () => toast('Kopieren nicht möglich – bitte markieren'));
  sheet({
    title: 'Supabase verbinden', body, wide: true, buttons: [
      { label: 'Abbrechen' },
      { label: 'Speichern', cls: 'primary', onClick: () => {
        const f = new FormData(body), url = normUrl(f.get('url')), key = f.get('key').trim().replace(/\s+/g, '');
        if (!url) { toast('Project URL nicht erkannt – Form https://xxxx.supabase.co (Project Settings › Data API)', 6000); return false; }
        if (/^sb_secret_/.test(key)) { toast('Das ist der geheime Key – bitte den „publishable“ Key (sb_publishable_…) verwenden', 6000); return false; }
        if (key.length < 20) { toast('Key zu kurz – bitte vollständig kopieren', 4000); return false; }
        prefs.sb = { url, key }; savePrefs(); toast('Supabase gespeichert'); after?.();
      } },
    ],
  });
}

// Einsatz der Einheit laden (beim automatischen Einbuchen)
export async function join(code, unitId, openFn) {
  const { listEinsaetze, loadEinsatz } = await import('./state.js');
  for (const x of listEinsaetze()) { const ex = loadEinsatz(x.id); if (ex?.sync?.room === code) return openFn(ex.id); }
  let c;
  try { c = await api(); } catch (err) { return toast('Anmeldung fehlgeschlagen: ' + sbError(err), 7000); }
  const { data, error } = await c.from('lk_items').select('id,kind,data,u,deleted').eq('room', code);
  if (error) return toast('Fehler: ' + error.message, 5000);
  if (!data.length) return toast('Einsatz noch nicht verfügbar – bitte gleich erneut versuchen', 4000);
  const { rows: plain, bad } = await E2E.openRows(data);
  if (bad || !plain.length) return toast('Einsatzdaten nicht lesbar – bitte über einen aktuellen Einladungslink neu beitreten', 6000);
  const e = { v: 1, id: uid(), title: 'Einsatz', ort: '', stichwort: '', created: Date.now(), updated: Date.now(),
    map: { center: null, zoom: null, base: 'hybrid', objects: [] }, log: [], floors: [], sync: { room: code, unit: unitId } };
  const hs = {};
  for (const r of plain) { applyRow(e, r); hs[r.id] = [r.deleted ? 'x' : H(r.data), r.u]; }
  finish(e);
  saveEinsatz(e);
  localStorage.setItem('lk:sync:' + e.id, JSON.stringify(hs));
  openFn(e.id);
}
