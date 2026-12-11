import { uid } from './util.js';

const IDX = 'lk:index', PRE = 'lk:e:', PREFS = 'lk:prefs';

export function blankFloor(name) { return { id: uid(), name, walls: [], openings: [], items: [], sketch: [] }; }

export function listEinsaetze() {
  try { return JSON.parse(localStorage.getItem(IDX)) || []; } catch { return []; }
}
function writeIndex(list) { localStorage.setItem(IDX, JSON.stringify(list)); }

export function loadEinsatz(id) {
  try { return migrate(JSON.parse(localStorage.getItem(PRE + id))); } catch { return null; }
}
function migrate(e) {
  if (!e) return e;
  e.map ||= { center: null, zoom: null, base: 'hybrid', objects: [] };
  e.log ||= [];
  e.floors ||= [blankFloor('EG')];
  e.forces ||= []; e.sections ||= []; e.el ||= {};
  return e;
}
export function saveEinsatz(e) {
  e.updated = Date.now();
  try {
    localStorage.setItem(PRE + e.id, JSON.stringify(e));
  } catch (err) {
    alert('Speichern fehlgeschlagen – Speicher voll? Bitte alte Einsätze exportieren und löschen.');
    throw err;
  }
  const list = listEinsaetze().filter(x => x.id !== e.id);
  list.unshift({ id: e.id, title: e.title, ort: e.ort, created: e.created, updated: e.updated, closed: e.closed || null, level: e.level || 'gross' });
  writeIndex(list);
}
export function deleteEinsatz(id) {
  localStorage.removeItem(PRE + id); localStorage.removeItem('lk:sync:' + id);
  writeIndex(listEinsaetze().filter(x => x.id !== id));
}
export function createEinsatz({ title, ort = '', stichwort = '', level = 'karte' }) {
  const now = Date.now();
  const e = {
    v: 1, id: uid(), title: title || 'Einsatz ' + new Date(now).toLocaleString('de-DE'),
    ort, stichwort, created: now, updated: now, level,
    map: { center: null, zoom: null, base: 'hybrid', objects: [] },
    log: [{ id: uid(), t: now, text: 'Einsatz angelegt' + (stichwort ? ' – ' + stichwort : '') }],
    floors: [blankFloor('EG')],
    forces: [], sections: [], el: {},
  };
  saveEinsatz(e);
  return e;
}
export function importEinsatz(obj) {
  if (!obj || !obj.map || !obj.floors) throw new Error('Keine gültige Lagekarten-Datei');
  const exists = loadEinsatz(obj.id);
  if (exists) obj.id = uid();
  saveEinsatz(migrate(obj));
  return obj;
}

// ---------- aktueller Einsatz + Undo ----------
export const S = { e: null, view: null, undo: [], redo: [], listeners: new Set() };   // view: angezeigte Aufzeichnung (nur Ansicht)

export function setCurrent(e) { S.e = e; S.undo = []; S.redo = []; emit(); }
export function onChange(fn) { S.listeners.add(fn); }
export function emit() { for (const fn of S.listeners) fn(); }

export function snapshot() {
  S.undo.push(JSON.stringify(S.e));
  if (S.undo.length > 80) S.undo.shift();
  S.redo = [];
}
export const hooks = { afterPersist: null, reconcile: null };
export function persist() { saveEinsatz(S.e); hooks.afterPersist?.(); }
export function commit(fn) { snapshot(); fn(S.e); hooks.reconcile?.(S.e); persist(); emit(); }
export function undo() {
  if (!S.undo.length) return false;
  S.redo.push(JSON.stringify(S.e)); S.e = JSON.parse(S.undo.pop()); persist(); emit(); return true;
}
export function redo() {
  if (!S.redo.length) return false;
  S.undo.push(JSON.stringify(S.e)); S.e = JSON.parse(S.redo.pop()); persist(); emit(); return true;
}

// ---------- Einstellungen ----------
export const prefs = Object.assign(
  { penOnly: false, showTimes: true, showLabels: true, color: '#c8102e', symSize: 'm', dims: true, ghost: true, lastCat: 'fzg', recMin: 15 },
  (() => { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } })(),
);
export function savePrefs() { localStorage.setItem(PREFS, JSON.stringify(prefs)); }
