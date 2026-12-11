// Taktische Zeichen. Einsatzkräfte, Fahrzeuge, Gefahren, Personen und Stellen nach DV 102
// (Bibliothek @taktische-zeichen/core, MIT, vendor/taktische-zeichen). Hydranten, Rohre und
// Gebäudeeinrichtungen (Feuerwehrplan-Zeichen) bleiben eigene Darstellung.
// Jedes Zeichen wird als SVG-Inhalt für viewBox 0 0 64 64 erzeugt.
import { erzeugeTaktischesZeichen } from '../vendor/taktische-zeichen/taktisches-zeichen.js';

export const ORG = {
  fw:   { fill: '#c8102e', text: '#ffffff', name: 'Feuerwehr' },
  rd:   { fill: '#ffffff', text: '#c8102e', name: 'Rettungsdienst' },
  thw:  { fill: '#0057b8', text: '#ffffff', name: 'THW' },
  pol:  { fill: '#009640', text: '#ffffff', name: 'Polizei' },
  fue:  { fill: '#ffd500', text: '#111111', name: 'Führung' },
  sonst:{ fill: '#ff7f00', text: '#111111', name: 'Sonstige' },
};

const STROKE = '#111';
const font = 'font-family="Helvetica, Arial, sans-serif" font-weight="700"';

function fitText(label, maxW = 48, base = 22) {
  const n = Math.max(1, String(label).length);
  return Math.max(8, Math.min(base, (maxW / n) * 1.7));
}
function txt(label, x, y, color, maxW, base) {
  const fs = fitText(label, maxW, base);
  return `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-size="${fs.toFixed(1)}" ${font} fill="${color}">${esc(label)}</text>`;
}
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------- Grundformen ----------
const vehicle = (org, label) => o => {
  const c = ORG[org];
  return `<rect x="4" y="12" width="56" height="32" rx="2" fill="${c.fill}" stroke="${STROKE}" stroke-width="2.5"/>
    <circle cx="17" cy="51" r="5" fill="#fff" stroke="${STROKE}" stroke-width="2.5"/>
    <circle cx="47" cy="51" r="5" fill="#fff" stroke="${STROKE}" stroke-width="2.5"/>
    ${txt(o.text || label, 32, 28, c.text, 50)}`;
};
const unitDots = { trupp: 1, staffel: 2, gruppe: 3 };
const unit = (org, label, size) => o => {
  const c = ORG[org];
  let ind = '';
  if (unitDots[size]) {
    const n = unitDots[size];
    for (let i = 0; i < n; i++) ind += `<circle cx="${32 + (i - (n - 1) / 2) * 10}" cy="8" r="3.4" fill="${STROKE}"/>`;
  } else {
    const n = size === 'zug' ? 1 : 2;
    for (let i = 0; i < n; i++) ind += `<line x1="${32 + (i - (n - 1) / 2) * 8}" y1="2" x2="${32 + (i - (n - 1) / 2) * 8}" y2="13" stroke="${STROKE}" stroke-width="3"/>`;
  }
  return `${ind}<rect x="4" y="17" width="56" height="38" rx="2" fill="${c.fill}" stroke="${STROKE}" stroke-width="2.5"/>
    ${txt(o.text || label, 32, 36, c.text, 50)}`;
};
const lead = (label) => o => `
    <line x1="8" y1="60" x2="8" y2="4" stroke="${STROKE}" stroke-width="3"/>
    <path d="M8 4 L30 4 L30 18 L8 18 Z" fill="${ORG.fue.fill}" stroke="${STROKE}" stroke-width="2"/>
    <rect x="14" y="24" width="46" height="32" rx="2" fill="${ORG.fue.fill}" stroke="${STROKE}" stroke-width="2.5"/>
    ${txt(o.text || label, 37, 40, '#111', 40)}`;
const place = (fill, color, label) => o => `
    <circle cx="32" cy="32" r="27" fill="${fill}" stroke="${STROKE}" stroke-width="2.5"/>
    ${txt(o.text || label, 32, 33, color, 40)}`;
const danger = (label, extra = '') => o => `
    <path d="M32 4 L61 58 L3 58 Z" fill="#ffd500" stroke="${STROKE}" stroke-width="3" stroke-linejoin="round"/>
    ${extra || txt(o.text || label, 32, 42, '#111', 28, 20)}`;
const boxed = (fill, color, label) => o => `
    <rect x="4" y="12" width="56" height="40" rx="4" fill="${fill}" stroke="${STROKE}" stroke-width="2.5"/>
    ${txt(o.text || label, 32, 32, color, 50)}`;
const person = (badge) => () => `
    <circle cx="27" cy="14" r="8" fill="#111"/>
    <path d="M13 60 L17 31 Q27 24 37 31 L41 60 Z" fill="#111"/>
    ${badge}`;

const flame = () => `
  <path d="M32 4 C36 16 50 22 50 40 C50 52 42 60 32 60 C22 60 14 52 14 40 C14 30 20 26 22 18 C26 24 26 28 28 30 C30 22 30 12 32 4 Z" fill="#c8102e" stroke="#111" stroke-width="2.5" stroke-linejoin="round"/>
  <path d="M32 30 C34 38 42 42 40 50 C39 55 35 58 32 58 C28 58 24 55 24 50 C24 44 30 42 32 30 Z" fill="#ffd500"/>`;
const smoke = () => `
  <path d="M14 46 C6 46 6 34 14 34 C14 24 28 22 30 30 C34 20 50 22 50 34 C60 34 60 46 50 46 Z" fill="#8a8f98" stroke="#111" stroke-width="2.5"/>
  <path d="M20 54 L44 54" stroke="#8a8f98" stroke-width="4" stroke-linecap="round"/>`;
const water = () => `
  <rect x="4" y="8" width="56" height="48" rx="4" fill="#d7ecff" stroke="#111" stroke-width="2.5"/>
  <path d="M10 26 q6 -6 11 0 t11 0 t11 0 t11 0 M10 38 q6 -6 11 0 t11 0 t11 0 t11 0" fill="none" stroke="#0057b8" stroke-width="3.5"/>`;
const nozzle = (label) => o => `
  <path d="M4 26 L34 26 L60 20 L60 44 L34 38 L4 38 Z" fill="${ORG.fw.fill}" stroke="#111" stroke-width="2.5" stroke-linejoin="round"/>
  ${txt(o.text || label, 22, 32, '#fff', 26, 16)}`;
const hydrant = (label) => o => `
  <circle cx="32" cy="32" r="26" fill="#0057b8" stroke="#111" stroke-width="2.5"/>
  <circle cx="32" cy="32" r="9" fill="#fff"/>
  ${txt(o.text || label, 32, 52, '#fff', 30, 11)}`;
const marker = (fill) => () => `
  <path d="M32 60 C20 42 12 34 12 24 A20 20 0 0 1 52 24 C52 34 44 42 32 60 Z" fill="${fill}" stroke="#111" stroke-width="2.5"/>
  <circle cx="32" cy="24" r="7" fill="#fff"/>`;
const stairs = () => `
  <rect x="4" y="4" width="56" height="56" rx="3" fill="#fff" stroke="#111" stroke-width="2.5"/>
  <path d="M12 52 L12 42 L22 42 L22 32 L32 32 L32 22 L42 22 L42 12 L52 12" fill="none" stroke="#111" stroke-width="3.5"/>`;
const lift = () => `
  <rect x="4" y="4" width="56" height="56" rx="3" fill="#fff" stroke="#111" stroke-width="2.5"/>
  <path d="M24 26 L32 12 L40 26 Z M24 38 L32 52 L40 38 Z" fill="#111"/>`;
const bolt = (bg) => () => `
  <path d="M32 4 L61 58 L3 58 Z" fill="${bg}" stroke="#111" stroke-width="3" stroke-linejoin="round"/>
  <path d="M35 20 L24 41 L32 41 L28 54 L41 32 L33 32 Z" fill="#111"/>`;

// ---------- DV 102 ----------
const tzCache = new Map();
// spec: Optionen für erzeugeTaktischesZeichen; text: Standardtext (durch o.text ersetzbar, '' = keiner)
const dv = (spec, text = '') => o => {
  const t = (o && o.text != null && o.text !== '' ? o.text : text) || undefined;
  const key = JSON.stringify(spec) + '|' + (t || '');
  let out = tzCache.get(key);
  if (!out) {
    try {
      // Mit Text keine Fachaufgabe/kein Symbol im Zeichen, sonst überlagern sie sich (Ausnahme: Gefahr-Zeichen)
      const sp = t && spec.grundzeichen && !spec.grundzeichen.startsWith('gefahr') ? { ...spec, fachaufgabe: undefined, symbol: undefined } : spec;
      const img = erzeugeTaktischesZeichen({ ...sp, text: t, skipFontRegistration: true });
      const [w, h] = img.size, sc = 60 / Math.max(w, h);
      const uidn = tzCache.size;   // IDs je Zeichen eindeutig (clipPath-Kollisionen im selben Dokument)
      out = img.toString().replace(/^<\?xml[^>]*>/, '').replace(/tz_([\w-]+)/g, (m, g) => `tz${uidn}_${g}`)
        .replace('<svg ', `<svg x="${(32 - w * sc / 2).toFixed(2)}" y="${(32 - h * sc / 2).toFixed(2)}" width="${(w * sc).toFixed(2)}" height="${(h * sc).toFixed(2)}" overflow="visible" `);
    } catch (e) { out = `<circle cx="32" cy="32" r="20" fill="#ccc"/>`; }
    tzCache.set(key, out);
  }
  return out;
};
const KFZ = 'kraftfahrzeug-landgebunden';
const fwKfz = (fachaufgabe, text) => dv({ grundzeichen: KFZ, organisation: 'feuerwehr', fachaufgabe }, text);
const fwEinheit = (einheit, text, fachaufgabe = 'brandbekaempfung') => dv({ grundzeichen: 'taktische-formation', organisation: 'feuerwehr', fachaufgabe, einheit }, text);
const gefahr = (extra, text) => dv({ grundzeichen: 'gefahr', ...extra }, text);
const stelle = (extra, text) => dv({ grundzeichen: 'stelle', ...extra }, text);
const sym = id => dv({ symbol: id });

// ---------- Katalog ----------
export const CATEGORIES = [
  { id: 'fzg', name: 'Fahrzeuge' },
  { id: 'einh', name: 'Einheiten & Führung' },
  { id: 'gef', name: 'Gefahren & Schaden' },
  { id: 'pers', name: 'Personen' },
  { id: 'stelle', name: 'Stellen & Maßnahmen' },
  { id: 'geb', name: 'Gebäude' },
];

export const SYMBOLS = [
  // Fahrzeuge Feuerwehr (DV 102: Kraftfahrzeug, Feuerwehr-Rot, Fachaufgabe)
  { id: 'fw-elw', cat: 'fzg', name: 'ELW', svg: fwKfz('fuehrung', 'ELW'), editableText: true },
  ...['HLF', 'LF', 'TLF'].map(l => ({ id: 'fw-' + l.toLowerCase(), cat: 'fzg', name: l, svg: fwKfz(undefined, l), editableText: true })),
  { id: 'fw-dlk', cat: 'fzg', name: 'DLK', svg: dv({ grundzeichen: KFZ, organisation: 'feuerwehr', symbol: 'drehleiter' }, ''), editableText: true },
  { id: 'fw-rw', cat: 'fzg', name: 'RW', svg: fwKfz('technische-hilfeleistung', 'RW'), editableText: true },
  { id: 'fw-gw', cat: 'fzg', name: 'GW', svg: fwKfz('logistik', 'GW'), editableText: true },
  { id: 'fw-mtw', cat: 'fzg', name: 'MTW', svg: fwKfz('transport', 'MTW'), editableText: true },
  { id: 'fw-wlf', cat: 'fzg', name: 'WLF', svg: dv({ grundzeichen: 'wechsellader', organisation: 'feuerwehr' }, 'WLF'), editableText: true },
  { id: 'fw-sw', cat: 'fzg', name: 'SW', svg: fwKfz('wasserversorgung', 'SW'), editableText: true },
  ...['RTW', 'NEF', 'KTW', 'NAW'].map(l => ({ id: 'rd-' + l.toLowerCase(), cat: 'fzg', name: l, svg: dv({ grundzeichen: KFZ, organisation: 'hilfsorganisation', fachaufgabe: 'rettungswesen' }, l), editableText: true })),
  { id: 'pol-fzg', cat: 'fzg', name: 'Polizei', svg: dv({ grundzeichen: KFZ, organisation: 'polizei' }, 'POL'), editableText: true },
  { id: 'thw-fzg', cat: 'fzg', name: 'THW', svg: dv({ grundzeichen: KFZ, organisation: 'thw' }, 'THW'), editableText: true },
  { id: 'sonst-fzg', cat: 'fzg', name: 'Fahrzeug', svg: dv({ grundzeichen: KFZ, organisation: 'gefahrenabwehr' }, ''), editableText: true },

  // Einheiten & Führung
  { id: 'el', cat: 'einh', name: 'Einsatzleitung', svg: dv({ grundzeichen: 'befehlsstelle', organisation: 'fuehrung' }, 'EL'), editableText: true },
  { id: 'fw-fk', cat: 'einh', name: 'Führungskraft', svg: dv({ grundzeichen: 'person', organisation: 'feuerwehr', funktion: 'fuehrungskraft' }, ''), editableText: true },
  { id: 'ea', cat: 'einh', name: 'Einsatzabschnitt', svg: dv({ grundzeichen: 'befehlsstelle', organisation: 'fuehrung' }, 'EA'), editableText: true },
  { id: 'fw-trupp', cat: 'einh', name: 'Trupp', svg: fwEinheit('trupp', ''), editableText: true },
  { id: 'fw-staffel', cat: 'einh', name: 'Staffel', svg: fwEinheit('staffel', ''), editableText: true },
  { id: 'fw-gruppe', cat: 'einh', name: 'Gruppe', svg: fwEinheit('gruppe', ''), editableText: true },
  { id: 'fw-zug', cat: 'einh', name: 'Zug', svg: fwEinheit('zug', ''), editableText: true },
  { id: 'fw-verband', cat: 'einh', name: 'Verband', svg: fwEinheit('bereitschaft', ''), editableText: true },
  { id: 'at-trupp', cat: 'einh', name: 'Atemschutztrupp', svg: dv({ grundzeichen: 'taktische-formation', organisation: 'feuerwehr', einheit: 'trupp' }, 'AGT'), editableText: true },
  { id: 'rd-einheit', cat: 'einh', name: 'San-Einheit', svg: dv({ grundzeichen: 'taktische-formation', organisation: 'hilfsorganisation', fachaufgabe: 'rettungswesen', einheit: 'gruppe' }, ''), editableText: true },
  { id: 'thw-einheit', cat: 'einh', name: 'THW-Einheit', svg: dv({ grundzeichen: 'taktische-formation', organisation: 'thw', einheit: 'zug' }, 'THW'), editableText: true },

  // Schaden & Gefahren
  { id: 'schadenstelle', cat: 'gef', name: 'Schadenstelle / Ereignis', svg: dv({ grundzeichen: 'anlass' }, ''), editableText: true },
  { id: 'brand-entst', cat: 'gef', name: 'Entstehungsbrand', svg: sym('entstehungsbrand') },
  { id: 'brand', cat: 'gef', name: 'Fortentwickelter Brand', svg: sym('fortentwickelter-brand') },
  { id: 'brand-voll', cat: 'gef', name: 'Vollbrand', svg: sym('vollbrand') },
  { id: 'rauch', cat: 'gef', name: 'Rauch', svg: smoke },
  { id: 'gefahr', cat: 'gef', name: 'Gefahr', svg: gefahr({}, ''), editableText: true },
  { id: 'gefahr-verm', cat: 'gef', name: 'Gefahr vermutet', svg: dv({ grundzeichen: 'gefahr-vermutet' }) },
  { id: 'gefahr-akut', cat: 'gef', name: 'Gefahr akut', svg: dv({ grundzeichen: 'gefahr-akut' }) },
  { id: 'gef-a', cat: 'gef', name: 'Atomar (A)', svg: gefahr({}, 'A') },
  { id: 'gef-b', cat: 'gef', name: 'Biologisch (B)', svg: gefahr({}, 'B') },
  { id: 'gef-c', cat: 'gef', name: 'Chemisch (C)', svg: gefahr({}, 'C') },
  { id: 'gef-ex', cat: 'gef', name: 'Explosion', svg: gefahr({}, 'Ex') },
  { id: 'gef-strom', cat: 'gef', name: 'Elektrizität', svg: gefahr({ symbol: 'elektrizitaet' }) },
  { id: 'gef-gas', cat: 'gef', name: 'Gas', svg: gefahr({}, 'Gas') },
  { id: 'gef-einsturz', cat: 'gef', name: 'Einsturz', svg: gefahr({ symbol: 'teilzerstoert' }) },
  { id: 'wasser', cat: 'gef', name: 'Wasser/Überflutung', svg: gefahr({ symbol: 'wasser' }) },
  { id: 'vu', cat: 'gef', name: 'Verkehrsunfall', svg: dv({ grundzeichen: 'anlass' }, 'VU') },
  { id: 'beschaedigt', cat: 'gef', name: 'Beschädigt', svg: sym('beschaedigt') },
  { id: 'zerstoert', cat: 'gef', name: 'Zerstört', svg: sym('zerstoert') },
  { id: 'blockiert', cat: 'gef', name: 'Blockiert', svg: sym('blockiert') },

  // Personen (DV 102)
  { id: 'person', cat: 'pers', name: 'Person', svg: sym('person') },
  { id: 'p-verletzt', cat: 'pers', name: 'Verletzt', svg: sym('person-verletzt') },
  { id: 'p-vermisst', cat: 'pers', name: 'Vermisst', svg: sym('person-vermisst') },
  { id: 'p-eingeschl', cat: 'pers', name: 'Verschüttet/Eingeschlossen', svg: sym('person-verschuettet') },
  { id: 'p-tot', cat: 'pers', name: 'Tot', svg: sym('person-tot') },
  { id: 'p-gerettet', cat: 'pers', name: 'Gerettet', svg: sym('person-gerettet') },
  { id: 'p-transport', cat: 'pers', name: 'Zu transportieren', svg: sym('person-zu-transportieren') },

  // Stellen & Maßnahmen
  { id: 'bereitst', cat: 'stelle', name: 'Bereitstellungsraum', svg: stelle({ organisation: 'feuerwehr' }, 'BR'), editableText: true },
  { id: 'sammel', cat: 'stelle', name: 'Sammelplatz Betroffene', svg: stelle({ symbol: 'sammelplatz-betroffene' }) },
  { id: 'pa', cat: 'stelle', name: 'Patientenablage', svg: stelle({ organisation: 'hilfsorganisation', fachaufgabe: 'rettungswesen' }, 'PA'), editableText: true },
  { id: 'bhp', cat: 'stelle', name: 'Behandlungsplatz', svg: stelle({ organisation: 'hilfsorganisation', fachaufgabe: 'aerztliche-versorgung' }, 'BHP'), editableText: true },
  { id: 'as', cat: 'stelle', name: 'Atemschutz-Sammelplatz', svg: stelle({ organisation: 'feuerwehr' }, 'AS'), editableText: true },
  { id: 'dekon', cat: 'stelle', name: 'Dekon-Platz', svg: stelle({ organisation: 'feuerwehr', fachaufgabe: 'dekontamination' }) },
  { id: 'hydrant-ue', cat: 'stelle', name: 'Überflurhydrant', svg: hydrant('ÜH'), editableText: true },
  { id: 'hydrant-u', cat: 'stelle', name: 'Unterflurhydrant', svg: hydrant('UH'), editableText: true },
  { id: 'wasser-offen', cat: 'stelle', name: 'Offene Wasserentnahme', svg: stelle({ organisation: 'feuerwehr', fachaufgabe: 'wasserversorgung' }) },
  { id: 'verteiler', cat: 'stelle', name: 'Verteiler', svg: place(ORG.fw.fill, '#fff', 'V') },
  { id: 'c-rohr', cat: 'stelle', name: 'C-Rohr', svg: nozzle('C'), editableText: true },
  { id: 'b-rohr', cat: 'stelle', name: 'B-Rohr', svg: nozzle('B'), editableText: true },
  { id: 'wenderohr', cat: 'stelle', name: 'Wenderohr', svg: nozzle('W'), editableText: true },
  { id: 'schaum', cat: 'stelle', name: 'Schaumrohr', svg: nozzle('S'), editableText: true },
  { id: 'massnahme', cat: 'stelle', name: 'Maßnahme', svg: dv({ grundzeichen: 'massnahme' }, ''), editableText: true },
  { id: 'pin-rot', cat: 'stelle', name: 'Markierung', svg: marker('#c8102e') },
  { id: 'pin-blau', cat: 'stelle', name: 'Markierung blau', svg: marker('#0057b8') },

  // Gebäude
  { id: 'bmz', cat: 'geb', name: 'Brandmeldezentrale', svg: boxed('#c8102e', '#fff', 'BMZ') },
  { id: 'fsd', cat: 'geb', name: 'Schlüsseldepot', svg: boxed('#c8102e', '#fff', 'FSD') },
  { id: 'fat', cat: 'geb', name: 'Feuerwehr-Anzeigetableau', svg: boxed('#c8102e', '#fff', 'FAT') },
  { id: 'fbf', cat: 'geb', name: 'Feuerwehr-Bedienfeld', svg: boxed('#c8102e', '#fff', 'FBF') },
  { id: 'zugang', cat: 'geb', name: 'Zugang', svg: () => `<rect x="4" y="12" width="56" height="40" rx="4" fill="#009640" stroke="#111" stroke-width="2.5"/><path d="M12 32 H44 M34 22 L46 32 L34 42" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>` },
  { id: 'treppe', cat: 'geb', name: 'Treppenraum', svg: stairs },
  { id: 'aufzug', cat: 'geb', name: 'Aufzug', svg: lift },
  { id: 'steig-tr', cat: 'geb', name: 'Steigleitung trocken', svg: boxed('#0057b8', '#fff', 'St tr') },
  { id: 'steig-n', cat: 'geb', name: 'Steigleitung nass', svg: boxed('#0057b8', '#fff', 'St n') },
  { id: 'wandhydrant', cat: 'geb', name: 'Wandhydrant', svg: boxed('#0057b8', '#fff', 'WH') },
  { id: 'sprinkler', cat: 'geb', name: 'Sprinklerzentrale', svg: boxed('#0057b8', '#fff', 'SPZ') },
  { id: 'rwa', cat: 'geb', name: 'RWA-Bedienstelle', svg: boxed('#ff7f00', '#111', 'RWA') },
  { id: 'gas-abs', cat: 'geb', name: 'Gas-Absperrung', svg: boxed('#ffd500', '#111', 'Gas') },
  { id: 'strom-hs', cat: 'geb', name: 'Strom-Hauptschalter', svg: bolt('#fff') },
  { id: 'pv', cat: 'geb', name: 'PV-Anlage', svg: boxed('#ffd500', '#111', 'PV') },
  { id: 'gefahrstoff', cat: 'geb', name: 'Gefahrstofflager', svg: danger('GS') },
];

const byId = new Map(SYMBOLS.map(s => [s.id, s]));
export const symbolById = id => byId.get(id) || byId.get('pin-rot');

export function symbolInner(id, opts = {}) {
  return symbolById(id).svg(opts);
}
export function symbolSVG(id, opts = {}, attrs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" ${attrs}>${symbolInner(id, opts)}</svg>`;
}
