// Ende-zu-Ende-Verschlüsselung für die Geräteverbindung.
// Der Schlüssel entsteht beim Anlegen der Einheit auf dem Tablet und wird nur im Einladungslink
// (hinter dem #, wird nie an einen Server geschickt) weitergegeben. Supabase sieht nur verschlüsselte Daten.
import { prefs } from './state.js';
const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
let cache = { raw: null, key: null };
export const newKey = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const hasKey = () => !!prefs.unit?.ek;
async function key() {
  const raw = prefs.unit?.ek;
  if (!raw) throw new Error('Kein Schlüssel für die Einheit – bitte über einen aktuellen Einladungslink neu beitreten');
  if (cache.raw !== raw) cache = { raw, key: await crypto.subtle.importKey('raw', unb64(raw), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  return cache.key;
}
// Große Datenmengen in Stücken umwandeln (btoa mit Spread stößt sonst an Grenzen)
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
export async function seal(data) {
  if (data == null) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(JSON.stringify(data)));
  return { e2e: 1, iv: toB64(iv), c: toB64(new Uint8Array(c)) };
}
export async function open(d) {
  if (!d || d.e2e !== 1) return d;   // nichts zu entschlüsseln (z. B. gelöschte Teile)
  const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(d.iv) }, await key(), fromB64(d.c));
  return JSON.parse(new TextDecoder().decode(p));
}
// Zeilen entschlüsseln; nicht lesbare Zeilen (falscher Schlüssel) werden ausgelassen
export async function openRows(rows) {
  const out = [];
  let bad = 0;
  for (const r of rows || []) {
    if (r.ref || r.data == null) { out.push(r); continue; }
    try { out.push({ ...r, data: await open(r.data) }); } catch { bad++; }
  }
  return { rows: out, bad };
}
