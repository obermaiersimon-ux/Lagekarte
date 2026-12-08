// Taktische Zeichen – vereinfachte, eigene Darstellung angelehnt an DV 102 / FwDV.
// Jedes Zeichen wird als SVG (viewBox 0 0 64 64) erzeugt.

export const ORG = {
  fw:   { fill: '#e30613', text: '#ffffff', name: 'Feuerwehr' },
  rd:   { fill: '#ffffff', text: '#e30613', name: 'Rettungsdienst' },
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
  <path d="M32 4 C36 16 50 22 50 40 C50 52 42 60 32 60 C22 60 14 52 14 40 C14 30 20 26 22 18 C26 24 26 28 28 30 C30 22 30 12 32 4 Z" fill="#e30613" stroke="#111" stroke-width="2.5" stroke-linejoin="round"/>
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
  // Fahrzeuge Feuerwehr
  ...['ELW', 'HLF', 'LF', 'TLF', 'DLK', 'RW', 'GW', 'MTW', 'WLF', 'SW'].map(l => ({ id: 'fw-' + l.toLowerCase(), cat: 'fzg', name: l, svg: vehicle('fw', l), editableText: true })),
  ...['RTW', 'NEF', 'KTW', 'NAW'].map(l => ({ id: 'rd-' + l.toLowerCase(), cat: 'fzg', name: l, svg: vehicle('rd', l), editableText: true })),
  { id: 'pol-fzg', cat: 'fzg', name: 'Polizei', svg: vehicle('pol', 'POL'), editableText: true },
  { id: 'thw-fzg', cat: 'fzg', name: 'THW', svg: vehicle('thw', 'THW'), editableText: true },
  { id: 'sonst-fzg', cat: 'fzg', name: 'Fahrzeug', svg: vehicle('sonst', 'Fzg'), editableText: true },

  // Einheiten & Führung
  { id: 'el', cat: 'einh', name: 'Einsatzleitung', svg: lead('EL'), editableText: true },
  { id: 'ea', cat: 'einh', name: 'Einsatzabschnitt', svg: lead('EA'), editableText: true },
  { id: 'fw-trupp', cat: 'einh', name: 'Trupp', svg: unit('fw', 'Tr', 'trupp'), editableText: true },
  { id: 'fw-staffel', cat: 'einh', name: 'Staffel', svg: unit('fw', 'St', 'staffel'), editableText: true },
  { id: 'fw-gruppe', cat: 'einh', name: 'Gruppe', svg: unit('fw', 'Gr', 'gruppe'), editableText: true },
  { id: 'fw-zug', cat: 'einh', name: 'Zug', svg: unit('fw', 'Zug', 'zug'), editableText: true },
  { id: 'fw-verband', cat: 'einh', name: 'Verband', svg: unit('fw', 'Vb', 'verband'), editableText: true },
  { id: 'at-trupp', cat: 'einh', name: 'Atemschutztrupp', svg: unit('fw', 'AGT', 'trupp'), editableText: true },
  { id: 'rd-einheit', cat: 'einh', name: 'San-Einheit', svg: unit('rd', 'San', 'gruppe'), editableText: true },
  { id: 'thw-einheit', cat: 'einh', name: 'THW-Einheit', svg: unit('thw', 'THW', 'zug'), editableText: true },

  // Gefahren & Schaden
  { id: 'brand', cat: 'gef', name: 'Brand', svg: flame },
  { id: 'rauch', cat: 'gef', name: 'Rauch', svg: smoke },
  { id: 'gefahr', cat: 'gef', name: 'Gefahr', svg: danger('!') },
  { id: 'gef-a', cat: 'gef', name: 'Atomar (A)', svg: danger('A') },
  { id: 'gef-b', cat: 'gef', name: 'Biologisch (B)', svg: danger('B') },
  { id: 'gef-c', cat: 'gef', name: 'Chemisch (C)', svg: danger('C') },
  { id: 'gef-ex', cat: 'gef', name: 'Explosion', svg: danger('Ex') },
  { id: 'gef-strom', cat: 'gef', name: 'Elektrizität', svg: bolt('#ffd500') },
  { id: 'gef-gas', cat: 'gef', name: 'Gas', svg: danger('Gas') },
  { id: 'gef-einsturz', cat: 'gef', name: 'Einsturz', svg: danger('Ein', `<path d="M14 52 L24 36 L30 44 L38 30 L50 52 Z" fill="#111"/>`) },
  { id: 'wasser', cat: 'gef', name: 'Wasser/Überflutung', svg: water },
  { id: 'vu', cat: 'gef', name: 'Verkehrsunfall', svg: boxed('#fff', '#111', 'VU') },

  // Personen
  { id: 'person', cat: 'pers', name: 'Person', svg: person('') },
  { id: 'p-verletzt', cat: 'pers', name: 'Verletzt', svg: person(`<circle cx="48" cy="16" r="12" fill="#fff" stroke="#e30613" stroke-width="2"/><path d="M48 8 V24 M40 16 H56" stroke="#e30613" stroke-width="5"/>`) },
  { id: 'p-vermisst', cat: 'pers', name: 'Vermisst', svg: person(`<circle cx="48" cy="16" r="12" fill="#ffd500" stroke="#111" stroke-width="2"/><text x="48" y="17" text-anchor="middle" dominant-baseline="central" font-size="17" ${font}>?</text>`) },
  { id: 'p-eingeschl', cat: 'pers', name: 'Eingeschlossen', svg: () => `<rect x="4" y="4" width="56" height="56" fill="none" stroke="#e30613" stroke-width="4"/>` + person('')().replace(/cx="27"/, 'cx="32"').replace('M13 60 L17 31 Q27 24 37 31 L41 60', 'M18 56 L22 31 Q32 24 42 31 L46 56') },
  { id: 'p-tot', cat: 'pers', name: 'Tot', svg: person(`<circle cx="48" cy="16" r="12" fill="#fff" stroke="#111" stroke-width="2"/><path d="M48 7 V26 M42 13 H54" stroke="#111" stroke-width="3.5"/>`) },
  { id: 'p-gerettet', cat: 'pers', name: 'Gerettet', svg: person(`<circle cx="48" cy="16" r="12" fill="#009640" stroke="#111" stroke-width="2"/><path d="M42 16 L46 21 L54 11" fill="none" stroke="#fff" stroke-width="3.5"/>`) },

  // Stellen & Maßnahmen
  { id: 'bereitst', cat: 'stelle', name: 'Bereitstellungsraum', svg: place('#fff', '#111', 'BR'), editableText: true },
  { id: 'sammel', cat: 'stelle', name: 'Sammelplatz', svg: place('#fff', '#111', 'SP'), editableText: true },
  { id: 'pa', cat: 'stelle', name: 'Patientenablage', svg: place('#fff', '#e30613', 'PA'), editableText: true },
  { id: 'bhp', cat: 'stelle', name: 'Behandlungsplatz', svg: place('#fff', '#e30613', 'BHP'), editableText: true },
  { id: 'as', cat: 'stelle', name: 'Atemschutz-Sammelplatz', svg: place('#e30613', '#fff', 'AS'), editableText: true },
  { id: 'dekon', cat: 'stelle', name: 'Dekon-Platz', svg: place('#ffd500', '#111', 'Dekon'), editableText: true },
  { id: 'hydrant-ue', cat: 'stelle', name: 'Überflurhydrant', svg: hydrant('ÜH'), editableText: true },
  { id: 'hydrant-u', cat: 'stelle', name: 'Unterflurhydrant', svg: hydrant('UH'), editableText: true },
  { id: 'wasser-offen', cat: 'stelle', name: 'Offene Wasserentnahme', svg: place('#0057b8', '#fff', 'W'), editableText: true },
  { id: 'verteiler', cat: 'stelle', name: 'Verteiler', svg: place(ORG.fw.fill, '#fff', 'V') },
  { id: 'c-rohr', cat: 'stelle', name: 'C-Rohr', svg: nozzle('C'), editableText: true },
  { id: 'b-rohr', cat: 'stelle', name: 'B-Rohr', svg: nozzle('B'), editableText: true },
  { id: 'wenderohr', cat: 'stelle', name: 'Wenderohr', svg: nozzle('W'), editableText: true },
  { id: 'schaum', cat: 'stelle', name: 'Schaumrohr', svg: nozzle('S'), editableText: true },
  { id: 'pin-rot', cat: 'stelle', name: 'Markierung', svg: marker('#e30613') },
  { id: 'pin-blau', cat: 'stelle', name: 'Markierung blau', svg: marker('#0057b8') },

  // Gebäude
  { id: 'bmz', cat: 'geb', name: 'Brandmeldezentrale', svg: boxed('#e30613', '#fff', 'BMZ') },
  { id: 'fsd', cat: 'geb', name: 'Schlüsseldepot', svg: boxed('#e30613', '#fff', 'FSD') },
  { id: 'fat', cat: 'geb', name: 'Feuerwehr-Anzeigetableau', svg: boxed('#e30613', '#fff', 'FAT') },
  { id: 'fbf', cat: 'geb', name: 'Feuerwehr-Bedienfeld', svg: boxed('#e30613', '#fff', 'FBF') },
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
