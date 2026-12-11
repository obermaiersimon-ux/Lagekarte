// Kräfteübersicht und Funkskizze / Einsatzabschnitte
// Daten im Einsatz: e.forces (Einheiten), e.sections (Einsatzabschnitte), e.el (Einsatzleitung)
import { S, commit, hooks } from './state.js';
import { FMS, fmsOf, vehOf, vehicles as afsVehicles, dispFms, TOOLS, quitSw, swOn } from './afs.js';
import { SYMBOLS, symbolById, symbolSVG } from './symbols.js';
import { $, uid, esc, sheet, toast, confirmDlg, shareOrDownload, safeName, fmtTime, fmtDateTime, toLocalInput, loadImage, svgDataUrl } from './util.js';

export const STATUS = {
  anfahrt: { name: 'Anfahrt', color: '#8a8f98' },
  vorort: { name: 'Am Einsatzort', color: '#0a84ff' },
  einsatz: { name: 'Im Einsatz', color: '#c8102e' },
  bereit: { name: 'Bereitstellung', color: '#f5a623' },
  ab: { name: 'Abgerückt', color: '#3a3d44' },
};
const ORDER = ['einsatz', 'vorort', 'bereit', 'anfahrt', 'ab'];
const ORGS = { fw: 'Feuerwehr', rd: 'Rettungsdienst', thw: 'THW', pol: 'Polizei', sonst: 'Sonstige' };
export const SEC_COLORS = ['#c8102e', '#0057b8', '#009640', '#ff7f00', '#7b2cbf', '#00a3a3', '#c2185b', '#6d4c41'];
// Übliche Fahrzeuge mit Standardbesatzung [Führer, Unterführer, Mannschaft] und Atemschutzgeräteträgern
export const TYPES = {
  'KdoW': [1, 0, 0, 0], 'ELW 1': [1, 0, 2, 0], 'ELW 2': [1, 1, 4, 0],
  'HLF 10': [0, 1, 8, 4], 'HLF 20': [0, 1, 8, 4], 'LF 10': [0, 1, 8, 4], 'LF 20': [0, 1, 8, 4], 'LF 20 KatS': [0, 1, 8, 4],
  'MLF': [0, 1, 5, 2], 'TSF': [0, 1, 5, 2], 'TSF-W': [0, 1, 5, 2], 'StLF 10': [0, 1, 5, 2],
  'TLF 3000': [0, 1, 2, 2], 'TLF 4000': [0, 1, 2, 2], 'DLK 23-12': [0, 1, 2, 0], 'RW': [0, 1, 2, 0],
  'GW-L': [0, 1, 2, 0], 'GW-G': [0, 1, 2, 0], 'GW-A': [0, 1, 2, 0], 'MTW': [0, 1, 8, 0], 'WLF': [0, 0, 1, 0],
  'RTW': [0, 0, 2, 0], 'NEF': [0, 0, 2, 0], 'KTW': [0, 0, 2, 0], 'NAW': [0, 0, 3, 0],
};

const E = () => S.e;
const forcesOf = e => (S.view && S.view.forces) || e.forces || [];
export const sectionsOf = e => (S.view && S.view.sections) || e.sections || [];
const sum = f => (f.staerke || [0, 0, 0]).reduce((a, b) => a + (+b || 0), 0);
export const stText = s => `${s[0]}/${s[1]}/${s[2]}/${s[0] + s[1] + s[2]}`;

export function totals(e = E()) {
  const act = forcesOf(e).filter(f => f.status !== 'ab' && f.status !== 'anfahrt');
  const s = [0, 1, 2].map(i => act.reduce((a, f) => a + (+(f.staerke || [])[i] || 0), 0));
  const by = {}; for (const f of forcesOf(e)) by[f.status] = (by[f.status] || 0) + 1;
  return { s, pa: act.reduce((a, f) => a + (+f.pa || 0), 0), n: act.length, by, all: forcesOf(e).length };
}
export function forceSym(f) {
  if (f.sym) return f.sym;
  const org = f.org || 'fw', typ = (f.typ || '').toUpperCase().replace(/[^A-Z]/g, '');
  const hit = SYMBOLS.filter(s => s.cat === 'fzg' && s.id.startsWith(org)).sort((a, b) => b.name.length - a.name.length).find(s => typ.startsWith(s.name));
  return hit?.id || { fw: 'sonst-fzg', rd: 'rd-rtw', thw: 'thw-fzg', pol: 'pol-fzg' }[org] || 'sonst-fzg';
}
const symText = f => (f.typ || '').replace(/\s.*$/, '') || undefined;
export const forceLabel = f => [f.typ, f.name].filter(Boolean).join(' · ') || 'Einheit';
const secName = id => (id === 'el' ? 'Einsatzleitung' : (E().sections || []).find(s => s.id === id)?.name || '');

// ---------------------------------------------------------------- Kräfteübersicht
let forceInit = false;
export function renderForces() {
  if (!S.e || document.body.dataset.mode !== 'forces') return;
  const v = $('#forceView');
  if (!forceInit) {
    forceInit = true;
    v.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'add') return editForce(null);
      if (a === 'import') return importFromMap();
      if (a === 'csv') return exportForcesCSV();
      const sw = e.target.closest('[data-sw]'); if (sw) { const x = vehOf(sw.dataset.sw); if (x) quitSw(x); return; }
      const st = e.target.closest('[data-status]'); if (st) return statusDlg(st.dataset.status);
      const row = e.target.closest('[data-force]'); if (row) editForce(row.dataset.force);
    });
  }
  const e = E(), t = totals(e), open = unlinkedVehicles().length;
  if (e.afs) return renderAfsForces(v, e);
  // AFS-Lage: angemeldete Fahrzeuge zuerst, nach Funkstatus 1–4 sortiert
  const fv = f => e.afs && f.afsUid ? vehOf(f.afsUid) : null;
  const fk = f => { const v = fv(f); return v ? fmsOf(v) : 9; };
  const list = (e.forces || []).slice().sort((a, b) => fk(a) - fk(b) || ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.ankunft || a.t) - (b.ankunft || b.t));
  const fmsCnt = {}; for (const f of list) { const v = fv(f); if (v) fmsCnt[fmsOf(v)] = (fmsCnt[fmsOf(v)] || 0) + 1; }
  v.innerHTML = `<div class="page">
    <div class="page-head"><h2>Kräfteübersicht</h2>
      <div class="row"><button class="btn" data-a="csv">Liste exportieren</button><button class="btn" data-a="import">Von der Karte übernehmen${open ? ` <span class="badge">${open}</span>` : ''}</button><button class="btn primary" data-a="add">+ Einheit</button></div></div>
    <div class="kpis">
      <div class="kpi big"><span>Stärke vor Ort</span><b>${stText(t.s)}</b><small>Führer / Unterführer / Mannschaft / Gesamt</small></div>
      <div class="kpi"><span>Atemschutz</span><b>${t.pa}</b><small>Geräteträger</small></div>
      <div class="kpi"><span>Einheiten</span><b>${t.n}</b><small>vor Ort</small></div>
      <div class="kpi stat">${ORDER.map(k => `<span class="st-dot" style="--c:${STATUS[k].color}">${STATUS[k].name} <b>${t.by[k] || 0}</b></span>`).join('')}</div>
    </div>
    ${e.afs ? `<div class="fms-sum"><b>Fahrzeugstatus</b>${Object.keys(FMS).map(n => `<span class="fms-tag" style="--c:${FMS[n].c};--on:${FMS[n].on || '#fff'}"><b>${n}</b>${FMS[n].name}: ${fmsCnt[n] || 0}</span>`).join('')}</div>` : ''}
    ${list.length ? `<div class="tbl-wrap"><table class="ftable"><thead><tr>${e.afs ? '<th>Funk</th>' : ''}<th>Status</th><th>Einheit</th><th>Stärke</th><th>PA</th><th>Abschnitt</th><th>Ankunft</th><th>Auftrag</th></tr></thead><tbody>
      ${list.map(f => `<tr data-force="${f.id}" class="${f.status === 'ab' ? 'gone' : ''}">${e.afs ? `<td>${(v => v ? `<span class="fms-tag sm" style="--c:${FMS[fmsOf(v)].c};--on:${FMS[fmsOf(v)].on || '#fff'}"><b>${fmsOf(v)}</b>${FMS[fmsOf(v)].name}</span>` : '')(fv(f))}</td>` : ''}
        <td><button class="st-chip" data-status="${f.id}" style="--c:${STATUS[f.status]?.color || '#888'}">${STATUS[f.status]?.name || f.status}</button></td>
        <td class="unit">${symbolSVG(forceSym(f), { text: symText(f) }, 'width="34" height="34"')}<div><b>${esc(f.name || f.typ || 'Einheit')}</b><small>${esc([f.name ? f.typ : '', ORGS[f.org] && f.org !== 'fw' ? ORGS[f.org] : '', f.funk, f.vehKey || f.guestKey ? '📱 Tablet an Bord' : ''].filter(Boolean).join(' · '))}</small></div></td>
        <td class="num">${stText((f.staerke || [0, 0, 0]).map(x => +x || 0))}</td><td class="num">${+f.pa || ''}</td>
        <td>${secName(f.sec) ? `<span class="sec-tag" style="--c:${(e.sections || []).find(s => s.id === f.sec)?.color || '#ffd500'}">${esc(secName(f.sec))}</span>` : '<span class="muted">nicht zugeordnet</span>'}</td>
        <td class="num">${f.ankunft ? fmtTime(f.ankunft) : ''}</td><td>${esc(f.auftrag || '')}</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="empty-state"><p>Noch keine Einheiten erfasst.</p><p class="hint">Mit „+ Einheit“ anlegen oder Fahrzeuge, die schon auf der Lagekarte stehen, mit „Von der Karte übernehmen“ eintragen.</p></div>`}
    <p class="hint">Stärke zählt nur Einheiten am Einsatzort, im Einsatz oder in Bereitstellung. Statuswechsel werden mit Uhrzeit im Einsatzverlauf vermerkt.</p>
  </div>`;
}

// AFS-Lage: Fahrzeuge in 6 Spalten nach Funkstatus, Gesamtzahl der Einsatzkräfte (z. B. für die Verpflegung), Gerät
function renderAfsForces(v, e) {
  const vs = afsVehicles(), fBy = new Map((e.forces || []).filter(f => f.afsUid).map(f => [f.afsUid, f]));
  const sum = a => a.reduce((x, y) => x + y, 0);
  const crew = x => +x.staerke || sum((fBy.get(x.uid)?.staerke || []).map(z => +z || 0));
  const other = (e.forces || []).filter(f => !f.afsUid || !vs.some(x => x.uid === f.afsUid)).filter(f => f.status !== 'ab');
  const otherCrew = sum(other.map(f => sum((f.staerke || []).map(z => +z || 0))));
  const total = sum(vs.map(crew)) + otherCrew, avail = vs.filter(x => dispFms(x) <= 2);
  const job = x => (e.jobs || []).find(j => j.veh === x.uid && ['zugewiesen', 'uebernommen', 'vorort'].includes(j.status));
  const tool = k => vs.filter(x => (x.tools || []).includes(k));
  const card = x => { const f = fBy.get(x.uid), j = job(x);
    return `<div class="fc-card" ${f ? `data-force="${f.id}"` : ''}>${symbolSVG(f ? forceSym(f) : 'sonst-fzg', { text: f ? symText(f) : undefined }, 'width="30" height="30"')}
      <div><b>${esc(x.label)}</b><small>${esc([x.typ, crew(x) ? crew(x) + ' Kräfte' : ''].filter(Boolean).join(' · '))}</small>
      ${x.tools?.length ? `<span class="fc-tools">${x.tools.filter(k => TOOLS[k]).map(k => `<span class="tool-tag">${TOOLS[k]}</span>`).join('')}</span>` : ''}
      ${swOn(x) ? `<button class="btn small sw-btn" data-sw="${esc(x.uid)}">Quittieren</button>` : ''}
      ${j ? `<small class="fc-job">ESt ${String(j.nr).padStart(3, '0')} ${esc(j.title || '')}</small>` : ''}</div></div>`; };
  v.innerHTML = `<div class="page">
    <div class="page-head"><h2>Kräfteübersicht</h2>
      <div class="row"><button class="btn" data-a="csv">Liste exportieren</button><button class="btn primary" data-a="add">+ Einheit</button></div></div>
    <div class="kpis">
      <div class="kpi big"><span>Einsatzkräfte gesamt</span><b>${total}</b><small>alle angemeldeten Fahrzeuge${otherCrew ? ' + weitere Einheiten' : ''}, z. B. für die Verpflegung</small></div>
      <div class="kpi"><span>Fahrzeuge</span><b>${vs.length}</b><small>davon ${avail.length} verfügbar (Status 1/2)</small></div>
      ${Object.entries(TOOLS).map(([k, n]) => `<div class="kpi"><span>${n}</span><b>${tool(k).length}</b><small>${tool(k).filter(x => dispFms(x) <= 2).length} verfügbar</small></div>`).join('')}
    </div>
    <div class="fc-cols">${Object.keys(FMS).map(n => { const list = vs.filter(x => dispFms(x) === +n);
      return `<div class="fc-col" style="--c:${FMS[n].c};--on:${FMS[n].on || '#fff'}"><div class="fc-head"><b>${n}</b><span>${FMS[n].name}</span><i>${list.length}</i></div>${list.map(card).join('') || '<div class="fc-empty">–</div>'}</div>`; }).join('')}</div>
    ${other.length ? `<h4 class="sub">Weitere Einheiten (ohne Tablet)</h4><div class="fc-other">${other.map(f => `<div class="fc-card" data-force="${f.id}">${symbolSVG(forceSym(f), { text: symText(f) }, 'width="30" height="30"')}<div><b>${esc(f.name || f.typ || 'Einheit')}</b><small>${esc([f.name ? f.typ : '', sum((f.staerke || []).map(z => +z || 0)) + ' Kräfte', STATUS[f.status]?.name].filter(Boolean).join(' · '))}</small></div></div>`).join('')}</div>` : ''}
    <p class="hint">Den Status setzen die Fahrzeuge selbst über ihre Statustasten. Mannstärke und Gerät geben sie bei der Anmeldung an. Fahrzeug antippen zum Bearbeiten.</p>
  </div>`;
}

function statusDlg(id) {
  const f = E().forces.find(x => x.id === id); if (!f) return;
  const sh = sheet({ title: forceLabel(f), body: `<div class="list">${ORDER.map(k => `<button class="list-btn st-pick ${k === f.status ? 'on' : ''}" data-k="${k}"><span class="st-dot" style="--c:${STATUS[k].color}"></span>${STATUS[k].name}</button>`).join('')}</div>` });
  sh.body.addEventListener('click', ev => {
    const k = ev.target.closest('[data-k]')?.dataset.k; if (!k) return;
    sh.close(); setStatus(id, k);
  });
}
function setStatus(id, k) {
  commit(e => {
    const f = e.forces.find(x => x.id === id); if (!f || f.status === k) return;
    f.status = k;
    if (k !== 'anfahrt' && !f.ankunft) f.ankunft = Date.now();
    e.log.push({ id: uid(), t: Date.now(), text: `${forceLabel(f)}: ${STATUS[k].name}` });
  });
}

function editForce(id, preset = {}) {
  const e = E(), f = id ? e.forces.find(x => x.id === id) : { status: 'vorort', org: 'fw', staerke: [0, 1, 8], pa: 0, ...preset };
  if (!f) return;
  const s = (f.staerke || [0, 0, 0]);
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = ev => ev.preventDefault();
  body.innerHTML = `
    <div class="grid2">
      <label>Fahrzeug / Einheit<input class="input" name="typ" list="lkTypes" value="${esc(f.typ || '')}" placeholder="z. B. HLF 20" autocomplete="off"></label>
      <label>Funkrufname<input class="input" name="name" value="${esc(f.name || '')}" placeholder="z. B. Florian Musterstadt 40/1" autocomplete="off"></label>
    </div>
    <datalist id="lkTypes">${Object.keys(TYPES).map(k => `<option value="${k}">`).join('')}</datalist>
    <label>Organisation<select class="input" name="org">${Object.entries(ORGS).map(([k, n]) => `<option value="${k}" ${k === (f.org || 'fw') ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <div class="grid4">
      <label>Führer<input class="input" type="number" min="0" inputmode="numeric" name="s0" value="${+s[0] || 0}"></label>
      <label>Unterführer<input class="input" type="number" min="0" inputmode="numeric" name="s1" value="${+s[1] || 0}"></label>
      <label>Mannschaft<input class="input" type="number" min="0" inputmode="numeric" name="s2" value="${+s[2] || 0}"></label>
      <label>davon PA<input class="input" type="number" min="0" inputmode="numeric" name="pa" value="${+f.pa || 0}"></label>
    </div>
    <div class="grid2">
      <label>Status<select class="input" name="status">${ORDER.map(k => `<option value="${k}" ${k === f.status ? 'selected' : ''}>${STATUS[k].name}</option>`).join('')}</select></label>
      <label>Einsatzabschnitt<select class="input" name="sec"><option value="">– Alarmierte Mittel (nicht zugeordnet) –</option><option value="el" ${f.sec === 'el' ? 'selected' : ''}>Einsatzleitung (direkt)</option>${(e.sections || []).map(x => `<option value="${x.id}" ${x.id === f.sec ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    </div>
    <div class="grid2">
      <label>Ankunft<input class="input" type="datetime-local" name="ankunft" value="${f.ankunft ? toLocalInput(f.ankunft) : ''}"></label>
      <label>Funk (Gruppe / Kanal)<input class="input" name="funk" value="${esc(f.funk || '')}" placeholder="z. B. TMO 1234"></label>
    </div>
    <label>Auftrag<input class="input" name="auftrag" value="${esc(f.auftrag || '')}" placeholder="z. B. Menschenrettung 1. OG"></label>`;
  // Fahrzeugtyp gewählt -> Standardbesatzung eintragen (nur bei neuer Einheit oder unveränderter Vorbelegung)
  const typ = body.querySelector('[name=typ]');
  typ.addEventListener('change', () => {
    const d = TYPES[typ.value.trim()]; if (!d) return;
    ['s0', 's1', 's2', 'pa'].forEach((n, i) => { body.querySelector(`[name=${n}]`).value = d[i]; });
    const org = /^(RTW|NEF|KTW|NAW)/.test(typ.value) ? 'rd' : 'fw';
    body.querySelector('[name=org]').value = org;
  });
  const buttons = [{ label: 'Abbrechen' }, { label: id ? 'Speichern' : 'Anlegen', cls: 'primary', onClick: () => {
    const d = new FormData(body);
    commit(ev => {
      ev.forces ||= [];
      let x = id && ev.forces.find(y => y.id === id);
      const before = x?.status;
      if (!x) { x = { id: uid(), t: Date.now() }; ev.forces.push(x); }
      Object.assign(x, {
        typ: d.get('typ').trim(), name: d.get('name').trim(), org: d.get('org'),
        staerke: ['s0', 's1', 's2'].map(n => Math.max(0, +d.get(n) || 0)), pa: Math.max(0, +d.get('pa') || 0),
        status: d.get('status'), sec: d.get('sec') || null, funk: d.get('funk').trim(), auftrag: d.get('auftrag').trim(),
      });
      const an = d.get('ankunft') ? new Date(d.get('ankunft')).getTime() : null;
      x.ankunft = an && !isNaN(an) ? an : (x.status !== 'anfahrt' ? (x.ankunft || Date.now()) : null);
      if (!id) ev.log.push({ id: uid(), t: Date.now(), text: `${forceLabel(x)} erfasst (${STATUS[x.status].name}, ${stText(x.staerke)})` });
      else if (before !== x.status) ev.log.push({ id: uid(), t: Date.now(), text: `${forceLabel(x)}: ${STATUS[x.status].name}` });
    });
  } }];
  if (id) buttons.unshift({ label: 'Löschen', cls: 'danger', onClick: () => commit(ev => { const o = ev.forces.find(y => y.id === id)?.obj; ev.forces = ev.forces.filter(y => y.id !== id); if (o) ev.map.objects = ev.map.objects.filter(x => x.id !== o); }) });
  sheet({ title: id ? 'Einheit bearbeiten' : 'Einheit erfassen', body, buttons, wide: true });
}

// ---------------------------------------------------------------- Abgleich Lagekarte <-> Kräfte <-> Funkskizze
// Jedes Fahrzeug auf der Karte ist automatisch eine Einheit (mit Verknüpfung f.obj). Name und Typ werden in beide
// Richtungen übernommen: Was zuletzt geändert wurde, gilt (Vergleich mit dem zuletzt abgeglichenen Stand f._sync).
export const isVehicleObj = o => o.kind === 'symbol' && (symbolById(o.sym).cat === 'fzg' || (symbolById(o.sym).cat === 'einh' && !['el', 'ea'].includes(o.sym)));
export function reconcile(e) {
  if (!e) return;
  e.forces ||= [];
  const objs = new Map(e.map.objects.map(o => [o.id, o]));
  const linked = new Set();
  for (const f of e.forces) {
    if (!f.obj) continue;
    const o = objs.get(f.obj);
    if (!o) { delete f.obj; delete f._sync; continue; }      // Zeichen auf der Karte gelöscht: Einheit bleibt
    linked.add(o.id);
    const last = f._sync || { n: f.name || '', t: f.typ || '' };
    const oN = o.label || '', oT = o.text || '';
    if (oN !== last.n) f.name = oN; else if ((f.name || '') !== last.n) o.label = f.name || '';
    if (symbolById(o.sym).editableText) { if (oT !== last.t && oT) f.typ = oT; else if ((f.typ || '') !== last.t) o.text = f.typ || ''; }
    f._sync = { n: f.name || '', t: f.typ || '' };
  }
  for (const o of e.map.objects) if (!linked.has(o.id) && isVehicleObj(o)) {
    // Schon gemeldete Einheit (Gast-Anmeldung desselben Tablets oder Alarmfax) übernehmen statt doppelt anzulegen
    const f0 = (o.veh && e.forces.find(f => !f.obj && (f.guestKey === o.veh || f.vehKey === o.veh))) || matchForce(e, o.label || o.text);
    if (f0) {
      f0.obj = o.id; f0.sym = o.sym;
      if (o.label) f0.name = o.label;
      if (o.text && symbolById(o.sym).editableText) f0.typ = o.text;
      if (f0.status === 'anfahrt') { f0.status = 'vorort'; f0.ankunft = o.t; }
      f0._sync = { n: f0.name || '', t: f0.typ || '' };
      continue;
    }
    const id = forceFromObj(e, o); const f = e.forces.find(x => x.id === id); f._sync = { n: f.name || '', t: f.typ || '' };
  }
}
// Funkrufname vergleichbar machen: „ED-T FL Taufkirchen 40/1“ = „Florian Taufkirchen 40/1“ = „Taufkirchen 40 / 1“
export function funkKey(s) {
  const m = String(s || '').toLowerCase().match(/([a-zäöüß][a-zäöüß.-]*)?\s*(\d{1,3})\s*\/\s*(\d{1,2})\b/);
  if (!m) return null;
  const place = (m[1] || '').replace(/[.-]+$/, '');
  return { place: ['fl', 'florian', 'flo', 'rk', 'rotkreuz'].includes(place) ? '' : place, nr: `${+m[2]}/${+m[3]}` };
}
// Noch nicht angemeldete Einheit mit gleichem Funkrufnamen (z. B. aus dem Alarmfax)
export function matchForce(e, name) {
  // Nur mit Ortsnamen: „40/1“ allein gibt es in mehreren Orten
  const k = funkKey(name); if (!k?.place) return null;
  const same = (e.forces || []).filter(f => { if (f.obj || f.guestKey || f.vehKey || f.person || f.status === 'ab') return false;
    const fk = funkKey(f.name); return fk && fk.nr === k.nr && fk.place === k.place; });
  return same.length === 1 ? same[0] : null;
}
hooks.reconcile = reconcile;
// Einheiten ohne Zeichen auf der Karte (zum Platzieren auf der Lagekarte)
export const unplacedForces = (e = S.e) => (e?.forces || []).filter(f => !f.obj && f.status !== 'ab');
export function linkForce(fid, oid) { const f = S.e.forces.find(x => x.id === fid); if (f) { f.obj = oid; f._sync = { n: f.name || '', t: f.typ || '' }; } }

function unlinkedVehicles() {
  const e = E(), linked = new Set((e.forces || []).map(f => f.obj).filter(Boolean));
  return e.map.objects.filter(o => o.kind === 'symbol' && !linked.has(o.id) && (symbolById(o.sym).cat === 'fzg' || (symbolById(o.sym).cat === 'einh' && !['el', 'ea'].includes(o.sym))));
}
function importOne(objId) {
  const o = E().map.objects.find(x => x.id === objId); if (!o) return null;
  let nid = null;
  commit(e => { nid = forceFromObj(e, o); });
  return nid;
}
function forceFromObj(e, o) {
  e.forces ||= [];
  const sd = symbolById(o.sym), typ = (o.text || sd.name).trim();
  const d = TYPES[Object.keys(TYPES).find(k => k.toUpperCase() === typ.toUpperCase()) || ''] || TYPES[Object.keys(TYPES).find(k => k.split(' ')[0] === typ.toUpperCase()) || ''] || [0, 1, 2, 0];
  const org = o.sym.split('-')[0], id = uid();
  e.forces.push({ id, t: Date.now(), obj: o.id, sym: o.sym, typ, name: o.label || '', org: ORGS[org] ? org : 'sonst',
    staerke: d.slice(0, 3), pa: d[3], status: 'vorort', ankunft: o.t, sec: null, funk: '', auftrag: '' });
  return id;
}
function importFromMap() {
  const list = unlinkedVehicles();
  if (!list.length) return toast('Alle Fahrzeuge der Lagekarte sind schon in der Übersicht.');
  commit(e => {
    for (const o of list) forceFromObj(e, o);
  });
  toast(`${list.length} Einheit${list.length === 1 ? '' : 'en'} übernommen – Stärke bitte prüfen`, 3500);
}
function exportForcesCSV() {
  const e = E(), q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Status', 'Fahrzeug', 'Funkrufname', 'Organisation', 'Führer', 'Unterführer', 'Mannschaft', 'Gesamt', 'PA', 'Einsatzabschnitt', 'Ankunft', 'Funk', 'Auftrag']];
  for (const f of e.forces || []) {
    const s = (f.staerke || [0, 0, 0]).map(x => +x || 0);
    rows.push([STATUS[f.status]?.name, f.typ, f.name, ORGS[f.org], ...s, sum(f), f.pa || 0, secName(f.sec), f.ankunft ? fmtDateTime(f.ankunft) : '', f.funk, f.auftrag]);
  }
  const t = totals(e);
  rows.push([], ['Summe vor Ort', '', '', '', ...t.s, t.s[0] + t.s[1] + t.s[2], t.pa]);
  const csv = '﻿' + rows.map(r => r.map(q).join(';')).join('\r\n');
  shareOrDownload(new Blob([csv], { type: 'text/csv' }), `${safeName(e.title)}_Kraefte.csv`);
}

// ---------------------------------------------------------------- Funkskizze / Einsatzabschnitte
let radioInit = false, drag = null;
export function renderRadio() {
  if (!S.e || document.body.dataset.mode !== 'radio') return;
  const v = $('#radioView');
  if (!radioInit) {
    radioInit = true;
    v.addEventListener('click', e => {
      if (drag?.moved) return;
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'addsec') return editSection(null);
      if (a === 'png') return exportRadio();
      if (a === 'el') return editEL();
      if (a === 'addunit') return editForce(null, { status: 'anfahrt' });
      const g = e.target.closest('[data-k]'); if (!g) return;
      const [k, id] = g.dataset.k.split(':');
      if (k === 'el') editEL(); else if (k === 'sec') editSection(id); else if (k === 'force') editForce(id);
      else if (k === 'map') { const nid = importOne(id); if (nid) editForce(nid); }
    });
    bindDrag(v);
  }
  const e = E(), { svg } = radioSVG();
  const pool = poolItems();
  v.innerHTML = `<div class="page wide radio-page">
    <div class="page-head"><h2>Funkskizze &amp; Einsatzabschnitte</h2>
      <div class="row"><button class="btn" data-a="png">Als Bild</button><button class="btn" data-a="el">Einsatzleitung</button><button class="btn primary" data-a="addsec">+ Abschnitt</button></div></div>
    <div class="radio-grid">
      <aside class="pool" data-drop="pool:">
        <div class="pool-head"><b>Alarmierte Mittel</b><span class="badge">${pool.length}</span><button class="btn small" data-a="addunit">+ Fahrzeug</button></div>
        <div class="pool-list">${pool.map(p => `<div class="pool-card" data-drag="${p.k}" data-k="${p.k}">
            ${symbolSVG(p.sym, { text: p.symText }, 'width="36" height="36"')}
            <div><b>${esc(p.title)}</b><small>${esc(p.sub)}</small></div>
            <span class="st-dot" style="--c:${STATUS[p.status]?.color || '#888'}" title="${STATUS[p.status]?.name || ''}"></span></div>`).join('')
          || '<div class="hint">Alle Fahrzeuge sind verteilt. Neue Fahrzeuge (auch die auf der Lagekarte) landen zuerst hier.</div>'}</div>
      </aside>
      <div class="radio-wrap">${svg}</div>
    </div>
    <p class="hint">Fahrzeuge mit dem Finger aus „Alarmierte Mittel“ auf einen Abschnitt oder die Einsatzleitung ziehen. Zurückziehen in „Alarmierte Mittel“ hebt die Zuordnung auf. Antippen öffnet die Einheit, Abschnitte und Einsatzleitung zum Bearbeiten. Abschnitte lassen sich auf der Lagekarte als Bereich einzeichnen (Bereich antippen, Einsatzabschnitt wählen).</p>
  </div>`;
}

export const poolCount = () => (S.e ? poolItems().length : 0);
// Nicht zugeordnete Einheiten + Fahrzeuge der Lagekarte, die noch nicht erfasst sind
function poolItems() {
  const e = E(), ids = new Set(['el', ...(e.sections || []).map(s => s.id)]);
  const list = (e.forces || []).filter(f => f.status !== 'ab' && !ids.has(f.sec))
    .map(f => ({ k: 'force:' + f.id, sym: forceSym(f), symText: symText(f), title: f.name || f.typ || 'Einheit', sub: [f.name ? f.typ : '', stText((f.staerke || [0, 0, 0]).map(z => +z || 0)), STATUS[f.status]?.name].filter(Boolean).join(' · '), status: f.status, t: f.ankunft || f.t }));
  for (const o of unlinkedVehicles()) {
    const sd = symbolById(o.sym);
    list.push({ k: 'map:' + o.id, sym: o.sym, symText: o.text, title: o.label || o.text || sd.name, sub: [o.label ? (o.text || sd.name) : '', 'auf der Lagekarte'].filter(Boolean).join(' · '), status: 'vorort', t: o.t });
  }
  return list.sort((a, b) => (a.t || 0) - (b.t || 0));
}

// Ziehen mit Finger, Stift oder Maus (eigene Umsetzung, weil HTML-Drag&Drop auf dem iPad unzuverlässig ist)
function bindDrag(root) {
  root.addEventListener('pointerdown', ev => {
    const src = ev.target.closest('[data-drag]'); if (!src || ev.button > 0) return;
    drag = { k: src.dataset.drag, x: ev.clientX, y: ev.clientY, src, ghost: null, moved: false, over: null, id: ev.pointerId };
  });
  root.addEventListener('pointermove', ev => {
    if (!drag || ev.pointerId !== drag.id) return;
    if (!drag.moved) {
      if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 8) return;
      drag.moved = true;
      const g = document.createElement('div'); g.className = 'drag-ghost';
      g.innerHTML = drag.src.tagName === 'g' ? drag.src.querySelector('text')?.textContent || '' : drag.src.innerHTML;
      document.body.append(g); drag.ghost = g; drag.src.classList.add('dragging');
      try { root.setPointerCapture(ev.pointerId); } catch {}
    }
    ev.preventDefault();
    drag.ghost.style.transform = `translate(${ev.clientX - 30}px, ${ev.clientY - 28}px)`;
    drag.ghost.style.display = 'none';
    const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-drop]');
    drag.ghost.style.display = '';
    if (el !== drag.over) { drag.over?.classList.remove('drop-on'); el?.classList.add('drop-on'); drag.over = el; }
  });
  const end = ev => {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag;
    d.ghost?.remove(); d.src.classList.remove('dragging'); d.over?.classList.remove('drop-on');
    if (d.moved && d.over) assign(d.k, d.over.dataset.drop);
    setTimeout(() => { if (drag === d) drag = null; }, 0);   // Klick nach dem Ziehen ignorieren
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
}
function assign(key, target) {
  let [k, id] = key.split(':');
  const [t, tid] = target.split(':');
  const sec = t === 'pool' ? null : t === 'el' ? 'el' : tid;
  if (k === 'map') { if (!sec) return; id = importOne(id); k = 'force'; }
  commit(e => {
    const f = (e.forces || []).find(x => x.id === id); if (!f || (f.sec || null) === sec) return;
    f.sec = sec;
    e.log.push({ id: uid(), t: Date.now(), text: `${forceLabel(f)} → ${sec ? (sec === 'el' ? 'Einsatzleitung (direkt)' : (e.sections.find(s => s.id === sec)?.name || 'Abschnitt')) : 'Alarmierte Mittel (nicht zugeordnet)'}` });
  });
}

function wrapText(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
export function radioSVG(forExport = false) {
  const e = E(), el = e.el || {};
  const forces = forcesOf(e).filter(f => f.status !== 'ab');
  const secs = sectionsOf(e).map(s => ({ ...s, units: forces.filter(f => f.sec === s.id) }));
  const direct = forces.filter(f => f.sec === 'el');
  if (direct.length) secs.push({ id: 'el', name: 'Direkt unterstellt', color: '#8a8f98', units: direct, virtual: true });
  if (forExport) {
    const ids = new Set(['el', ...secs.map(s => s.id)]), rest = forces.filter(f => !ids.has(f.sec));
    if (rest.length) secs.push({ id: 'pool', name: 'Alarmierte Mittel', color: '#c5c9d0', units: rest, virtual: true, pool: true });
  }
  const CW = 236, GAP = 22, HH = 116, RH = 46, TOP = forExport ? 90 : 16;
  const n = Math.max(1, secs.length), W = Math.max(n * CW + (n - 1) * GAP + 40, 560);
  const elW = 320, elX = (W - elW) / 2, elH = 92, busY = TOP + elH + 48, colY = busY + 26;
  const maxU = Math.max(1, ...secs.map(s => s.units.length));
  const H = colY + HH + maxU * RH + 30;
  let g = '';
  // Einsatzleitung (Ablage: direkt unterstellt)
  g += `<g data-k="el:" data-drop="el:" class="tap"><rect x="${elX}" y="${TOP}" width="${elW}" height="${elH}" rx="10" fill="#ffd500" stroke="#1b1d21" stroke-width="2"/>
    <text x="${W / 2}" y="${TOP + 28}" text-anchor="middle" font-size="19" font-weight="800">Einsatzleitung</text>
    <text x="${W / 2}" y="${TOP + 52}" text-anchor="middle" font-size="14">${esc(wrapText(el.leiter || 'Einsatzleiter: –', 40))}</text>
    <text x="${W / 2}" y="${TOP + 74}" text-anchor="middle" font-size="13" fill="#333">${esc(wrapText([el.funk && '📻 ILS ' + el.funk, el.ort].filter(Boolean).join(' · ') || 'Standort / Funk zur Leitstelle: –', 44))}</text></g>`;
  if (secs.length) {
    const x0 = (W - (secs.length * CW + (secs.length - 1) * GAP)) / 2;
    const cx = i => x0 + i * (CW + GAP) + CW / 2;
    const linked = secs.filter(s => !s.pool), last = secs.indexOf(linked[linked.length - 1]);
    if (linked.length) {
      g += `<line x1="${W / 2}" y1="${TOP + elH}" x2="${W / 2}" y2="${busY}" stroke="#1b1d21" stroke-width="2.5"/>`;
      // Führungskanal zwischen Einsatzleitung und Abschnitten (Empfehlung ZA-ED)
      g += el.fk
        ? `<g data-k="el:" class="tap"><rect x="${W / 2 + 10}" y="${TOP + elH + 9}" width="${Math.min(260, 40 + el.fk.length * 8.5)}" height="26" rx="13" fill="#0057b8"/><text x="${W / 2 + 24}" y="${TOP + elH + 27}" font-size="13.5" font-weight="800" fill="#fff">📻 ${esc(wrapText(el.fk, 26))}</text></g>`
        : `<g data-k="el:" class="tap"><text x="${W / 2 + 12}" y="${TOP + elH + 27}" font-size="12.5" fill="#8a8f98">📻 Führungskanal: – (Empfehlung ZA-ED)</text></g>`;
    }
    if (linked.length > 1) g += `<line x1="${cx(0)}" y1="${busY}" x2="${cx(last)}" y2="${busY}" stroke="#1b1d21" stroke-width="2.5"/>`;
    secs.forEach((s, i) => {
      const x = x0 + i * (CW + GAP), c = cx(i);
      if (!s.pool) g += `<line x1="${c}" y1="${busY}" x2="${c}" y2="${colY}" stroke="#1b1d21" stroke-width="2.5" ${s.virtual ? 'stroke-dasharray="6 5"' : ''}/>`;
      g += `<g data-drop="${s.pool ? 'pool:' : s.virtual ? 'el:' : 'sec:' + s.id}" class="col"><rect x="${x - 4}" y="${colY - 4}" width="${CW + 8}" height="${H - colY - 10}" rx="12" fill="rgba(0,0,0,0)" class="drop-bg"/>
        <g data-k="${s.virtual ? 'el:' : 'sec:' + s.id}" class="tap"><rect x="${x}" y="${colY}" width="${CW}" height="${HH}" rx="10" fill="#fff" stroke="${s.color}" stroke-width="3" ${s.pool ? 'stroke-dasharray="6 5"' : ''}/>
        <rect x="${x}" y="${colY}" width="${CW}" height="10" rx="4" fill="${s.color}"/>
        <text x="${x + 12}" y="${colY + 32}" font-size="16" font-weight="800">${esc(wrapText(s.name, 24))}</text>
        <text x="${x + 12}" y="${colY + 53}" font-size="13">${esc(wrapText(s.virtual ? '' : 'EAL: ' + (s.leiter || '–'), 30))}</text>
        <text x="${x + 12}" y="${colY + 73}" font-size="12" fill="#555">${esc(wrapText([s.pool ? '' : stText([0, 1, 2].map(k => s.units.filter(f => f.status !== 'anfahrt').reduce((a, f) => a + (+(f.staerke || [])[k] || 0), 0))), s.auftrag].filter(Boolean).join(' · '), 34))}</text>
        ${s.pool ? '' : `<path d="M${x + 1.5} ${colY + 86} h${CW - 3} v${HH - 96} a8.5 8.5 0 0 1 -8.5 8.5 h${-(CW - 20)} a8.5 8.5 0 0 1 -8.5 -8.5 z" fill="${s.virtual ? '#f1f2f4' : '#e8f0fb'}"/>
        <text x="${x + 12}" y="${colY + 106}" font-size="13" font-weight="800" fill="${s.virtual || !s.funk ? '#8a8f98' : '#0057b8'}">📻 ${esc(wrapText(s.virtual ? 'über Führungskanal' + (el.fk ? ' ' + el.fk : '') : (s.funk || 'Kanal: –'), 28))}</text>`}</g>`;
      s.units.forEach((f, j) => {
        const y = colY + HH + 8 + j * RH, ab = f.status === 'anfahrt';
        g += `<g data-k="force:${f.id}" data-drag="force:${f.id}" class="tap unit"><rect x="${x + 8}" y="${y}" width="${CW - 16}" height="${RH - 6}" rx="7" fill="${ab ? '#fff' : '#f5f6f8'}" stroke="${ab ? '#8a8f98' : '#d5d8de'}" ${ab ? 'stroke-dasharray="5 4"' : ''}/>
          ${symbolSVG(forceSym(f), { text: symText(f) }, `x="${x + 12}" y="${y + 3}" width="34" height="34"`)}
          <text x="${x + 52}" y="${y + 17}" font-size="13" font-weight="700">${esc(wrapText(f.name || f.typ, 24))}</text>
          <text x="${x + 52}" y="${y + 33}" font-size="11.5" fill="#555">${esc(wrapText([f.name ? f.typ : '', stText((f.staerke || [0, 0, 0]).map(z => +z || 0)), ab ? 'Anfahrt' : '', f.funk && '📻 ' + f.funk].filter(Boolean).join(' · '), 32))}</text></g>`;
      });
      g += '</g>';
    });
  } else {
    g += `<text x="${W / 2}" y="${busY + 30}" text-anchor="middle" font-size="15" fill="#666">Noch keine Einsatzabschnitte – mit „+ Abschnitt“ anlegen.</text>`;
  }
  const head = forExport ? `<rect width="8" height="70" fill="#c8102e"/><text x="22" y="32" font-size="22" font-weight="800">${esc(e.title)} – Funkskizze</text>
    <text x="22" y="56" font-size="13" fill="#555">${esc([e.stichwort, e.ort].filter(Boolean).join(' · '))}</text>
    <text x="${W - 16}" y="32" font-size="13" text-anchor="end" fill="#555">Stand ${esc(fmtDateTime(S.view?.t ?? Date.now()))}</text>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif" class="radio-svg">${forExport ? '<rect width="100%" height="100%" fill="#fff"/>' : ''}${head}${g}</svg>`;
  return { svg, W, H };
}

function editEL() {
  const el = E().el || {};
  const body = `<form class="form">
    <label>Einsatzleiter (Name / Funkrufname)<input class="input" name="leiter" value="${esc(el.leiter || '')}" placeholder="z. B. Kdt. Huber, Florian Musterstadt 1"></label>
    <label>Führungskanal Einsatzleitung ↔ Abschnitte<input class="input" name="fk" list="lkFk" value="${esc(el.fk ?? 'ZA-ED')}" placeholder="ZA-ED"></label>
    <datalist id="lkFk"><option value="ZA-ED"></datalist>
    <div class="hint">Empfehlung: ZA-ED. Wird in der Funkskizze über den Abschnitten angezeigt.</div>
    <label>Funk zur Leitstelle<input class="input" name="funk" value="${esc(el.funk || '')}" placeholder="z. B. TMO-Gruppe der ILS"></label>
    <label>Standort Einsatzleitung<input class="input" name="ort" value="${esc(el.ort || '')}" placeholder="z. B. ELW am Marktplatz"></label></form>`;
  sheet({ title: 'Einsatzleitung', body, buttons: [{ label: 'Abbrechen' }, { label: 'Speichern', cls: 'primary', onClick: api => {
    const d = new FormData(api.body.querySelector('form'));
    commit(e => { e.el = { leiter: d.get('leiter').trim(), fk: d.get('fk').trim(), funk: d.get('funk').trim(), ort: d.get('ort').trim() }; });
  } }] });
}

export function editSection(id, after) {
  const e = E(), s = id ? (e.sections || []).find(x => x.id === id) : { color: SEC_COLORS[(e.sections || []).length % SEC_COLORS.length], name: `EA ${(e.sections || []).length + 1}` };
  if (!s) return;
  const body = document.createElement('form'); body.className = 'form'; body.onsubmit = ev => ev.preventDefault();
  body.innerHTML = `
    <label>Name des Abschnitts<input class="input" name="name" value="${esc(s.name || '')}" placeholder="z. B. EA 1 Brandbekämpfung Nord"></label>
    <label>Abschnittsleiter<input class="input" name="leiter" value="${esc(s.leiter || '')}" placeholder="Name / Funkrufname"></label>
    <label>Funkkanal im Abschnitt<input class="input" name="funk" value="${esc(s.funk || '')}" placeholder="z. B. DMO 307"></label>
    <label>Auftrag<input class="input" name="auftrag" value="${esc(s.auftrag || '')}"></label>
    <label>Farbe<div class="swatches inline">${SEC_COLORS.map(c => `<label class="sw ${c === s.color ? 'on' : ''}" style="--c:${c}"><input type="radio" name="color" value="${c}" ${c === s.color ? 'checked' : ''}></label>`).join('')}</div></label>`;
  body.addEventListener('change', ev => { if (ev.target.name === 'color') body.querySelectorAll('.sw').forEach(l => l.classList.toggle('on', l.querySelector('input').checked)); });
  const buttons = [{ label: 'Abbrechen' }, { label: id ? 'Speichern' : 'Anlegen', cls: 'primary', onClick: () => {
    const d = new FormData(body);
    let nid = id;
    commit(ev => {
      ev.sections ||= [];
      let x = id && ev.sections.find(y => y.id === id);
      if (!x) { x = { id: nid = uid(), t: Date.now() }; ev.sections.push(x); }
      Object.assign(x, { name: d.get('name').trim() || 'Abschnitt', leiter: d.get('leiter').trim(), funk: d.get('funk').trim(), auftrag: d.get('auftrag').trim(), color: d.get('color') || x.color || s.color });
      if (!id) ev.log.push({ id: uid(), t: Date.now(), text: `Einsatzabschnitt „${x.name}“ gebildet${x.leiter ? ' – EAL ' + x.leiter : ''}` });
    });
    after?.(nid);
  } }];
  if (id) buttons.unshift({ label: 'Löschen', cls: 'danger', onClick: async () => {
    if (!await confirmDlg(`Abschnitt „${s.name}“ löschen? Zugeordnete Einheiten werden direkt der Einsatzleitung unterstellt.`, 'Löschen', true)) return;
    commit(ev => {
      ev.sections = ev.sections.filter(y => y.id !== id);
      for (const f of ev.forces || []) if (f.sec === id) f.sec = null;
      for (const o of ev.map.objects) if (o.sec === id) delete o.sec;
    });
  } });
  sheet({ title: id ? 'Einsatzabschnitt' : 'Neuer Einsatzabschnitt', body, buttons });
}

export const radioReportBlob = () => exportRadio(true);
async function exportRadio(asBlob = false) {
  if (!asBlob) toast('Export wird erstellt…');
  const { svg, W, H } = radioSVG(true);
  const img = await loadImage(svgDataUrl(svg));
  const SC = 2, cv = document.createElement('canvas'); cv.width = W * SC; cv.height = H * SC;
  const ctx = cv.getContext('2d'); ctx.scale(SC, SC); ctx.drawImage(img, 0, 0, W, H);
  const blob = await new Promise(r => cv.toBlob(r, asBlob ? 'image/jpeg' : 'image/png', 0.85));
  if (asBlob) return blob;
  await shareOrDownload(blob, `${safeName(E().title)}_Funkskizze.png`);
}
