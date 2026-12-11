// Wetterdaten am Einsatzort: Deutscher Wetterdienst über Bright Sky (frei, ohne Schlüssel),
import { logWeather } from './afspdf.js';
// Ersatz Open-Meteo. Letzter Stand liegt im Einsatz (e.weather) und wird mit allen Tablets geteilt.
import { S, commit, persist, emit, prefs, savePrefs } from './state.js';
import { $, uid, esc, toast, fmtTime, fmtDateTime } from './util.js';

const BS = 'https://api.brightsky.dev';
const DIRS = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const dirName = d => (d == null ? '–' : DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16]);
export const bft = k => (k == null ? null : [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118].findIndex(x => k < x) + 1 || 12);
const ICONS = { 'clear-day': 'klar', 'clear-night': 'klar', 'partly-cloudy-day': 'teils bewölkt', 'partly-cloudy-night': 'teils bewölkt', cloudy: 'bewölkt', fog: 'Nebel', wind: 'windig', rain: 'Regen', sleet: 'Schneeregen', snow: 'Schnee', hail: 'Hagel', thunderstorm: 'Gewitter' };
const SEV = { minor: ['Wetterwarnung', '#ffd500'], moderate: ['Markante Wetterwarnung', '#ff9500'], severe: ['Unwetterwarnung', '#c8102e'], extreme: ['Extremes Unwetter', '#8b008b'] };
const r1 = v => (v == null ? null : Math.round(v * 10) / 10);
const r0 = v => (v == null ? null : Math.round(v));

async function getJSON(url) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 12000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(to); }
}

export function wxPlace(e = S.e) {
  const m = e?.map; if (!m) return null;
  if (m.center) return m.center;
  if (m.image) { const b = m.image.bounds; return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2]; }
  const o = m.objects.find(x => x.ll); return o ? o.ll : null;
}

export async function fetchWeather(lat, lon) {
  // Datensparsam: nur auf ca. 1 km genau an die Wetterdienste (für Wind/Temperatur ohne Bedeutung)
  lat = Math.round(lat * 100) / 100; lon = Math.round(lon * 100) / 100;
  const q = `lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&tz=Europe/Berlin`;
  const now = Date.now(), from = new Date(now - 3600e3).toISOString(), to = new Date(now + 13 * 3600e3).toISOString();
  const [cur, fc, al] = await Promise.allSettled([
    getJSON(`${BS}/current_weather?${q}`),
    getJSON(`${BS}/weather?${q}&date=${encodeURIComponent(from)}&last_date=${encodeURIComponent(to)}`),
    getJSON(`${BS}/alerts?${q}`),
  ]);
  const wx = { t: now, lat: +lat.toFixed(4), lon: +lon.toFixed(4), src: 'Deutscher Wetterdienst (Bright Sky)' };
  if (cur.status === 'fulfilled' && cur.value?.weather) {
    const w = cur.value.weather, st = (cur.value.sources || []).find(s => s.id === w.source_id) || (cur.value.sources || [])[0];
    wx.obs = Date.parse(w.timestamp) || now;
    wx.station = st ? `${st.station_name}${st.distance != null ? ` (${(st.distance / 1000).toFixed(1).replace('.', ',')} km)` : ''}` : '';
    wx.cur = { temp: r1(w.temperature), hum: r0(w.relative_humidity), dew: r1(w.dew_point), wdir: r0(w.wind_direction_10 ?? w.wind_direction_30 ?? w.wind_direction_60),
      wspd: r0(w.wind_speed_10 ?? w.wind_speed_30 ?? w.wind_speed_60), gust: r0(w.wind_gust_speed_10 ?? w.wind_gust_speed_30 ?? w.wind_gust_speed_60),
      prec: r1(w.precipitation_60 ?? w.precipitation_30 ?? w.precipitation_10), cloud: r0(w.cloud_cover), vis: w.visibility, press: r0(w.pressure_msl), cond: ICONS[w.icon] || w.condition || '' };
  }
  if (fc.status === 'fulfilled' && Array.isArray(fc.value?.weather)) {
    wx.hours = fc.value.weather.filter(h => Date.parse(h.timestamp) >= now - 1800e3).slice(0, 12).map(h => ({
      t: Date.parse(h.timestamp), temp: r1(h.temperature), wdir: r0(h.wind_direction), wspd: r0(h.wind_speed), gust: r0(h.wind_gust_speed),
      prec: r1(h.precipitation), pp: h.precipitation_probability, cond: ICONS[h.icon] || '' }));
  }
  if (al.status === 'fulfilled' && Array.isArray(al.value?.alerts)) {
    wx.alerts = al.value.alerts.filter(a => a.status !== 'test').map(a => ({ ev: a.event_de, head: a.headline_de, desc: a.description_de, instr: a.instruction_de, sev: a.severity,
      onset: Date.parse(a.onset) || null, expires: a.expires ? Date.parse(a.expires) : null }));
  }
  if (!wx.cur) {   // Ersatz: Open-Meteo (Modelldaten)
    const om = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=Europe%2FBerlin&wind_speed_unit=kmh&forecast_hours=12`
      + '&current=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m'
      + '&hourly=temperature_2m,precipitation,precipitation_probability,wind_speed_10m,wind_direction_10m,wind_gusts_10m');
    const c = om.current;
    wx.src = 'Open-Meteo (Modell, DWD-Station nicht erreichbar)'; wx.obs = Date.parse(c.time) || now; wx.station = '';
    wx.cur = { temp: r1(c.temperature_2m), hum: r0(c.relative_humidity_2m), dew: r1(c.dew_point_2m), wdir: r0(c.wind_direction_10m), wspd: r0(c.wind_speed_10m), gust: r0(c.wind_gusts_10m),
      prec: r1(c.precipitation), cloud: r0(c.cloud_cover), vis: null, press: r0(c.pressure_msl), cond: '' };
    if (!wx.hours) wx.hours = om.hourly.time.map((t, i) => ({ t: Date.parse(t), temp: r1(om.hourly.temperature_2m[i]), wdir: r0(om.hourly.wind_direction_10m[i]), wspd: r0(om.hourly.wind_speed_10m[i]),
      gust: r0(om.hourly.wind_gusts_10m[i]), prec: r1(om.hourly.precipitation[i]), pp: om.hourly.precipitation_probability[i], cond: '' }));
  }
  return wx;
}

let loading = false;
export async function refreshWeather(manual = false) {
  const e = S.e; if (!e || loading) return;
  const at = wxPlace(e);
  if (!at) { if (manual) toast('Kein Einsatzort – bitte zuerst auf der Lagekarte die Adresse suchen.', 4000); return; }
  loading = true; renderWeather();
  try {
    const wx = await fetchWeather(at[0], at[1]);
    if (S.e?.id !== e.id) return;
    { // ohne Rückgängig-Eintrag: Wetter ist kein Bearbeitungsschritt
      const ev = S.e, prev = ev.weather?.logged;
      wx.logged = prev || null;
      // Winddrehung um 45° oder mehr automatisch im Einsatzverlauf vermerken
      const c = wx.cur;
      if (c?.wdir != null && c.wspd >= 5 && (!prev || Math.abs(((c.wdir - prev.wdir + 540) % 360) - 180) >= 45)) {
        ev.log.push({ id: uid(), t: Date.now(), text: `${prev ? 'Winddrehung' : 'Wind'}: ${windText(wx)}` });
        wx.logged = { wdir: c.wdir, t: Date.now() };
      }
      ev.weather = wx;
      logWeather(ev, wx);
      persist(); emit();
    }
    if (manual) toast('Wetter aktualisiert');
  } catch (err) {
    if (manual) toast('Wetterdaten nicht erreichbar' + (navigator.onLine === false ? ' (offline)' : '') + ' – letzter Stand bleibt sichtbar.', 4000);
  } finally { loading = false; renderWeather(); }
}
// Alle 15 Minuten aktualisieren, solange ein Einsatz offen ist (nur wenn der geteilte Stand älter ist)
setInterval(() => { if (S.e && !S.view && navigator.onLine !== false && Date.now() - (S.e.weather?.t || 0) > 15 * 60e3 && wxPlace()) refreshWeather(false); }, 60e3);

export function windText(wx) {
  const c = wx?.cur; if (!c || c.wspd == null) return '';
  return `aus ${dirName(c.wdir)} (${c.wdir ?? '–'}°), ${c.wspd} km/h (Bft ${bft(c.wspd)})${c.gust ? `, Böen ${c.gust} km/h` : ''}`;
}
export function weatherLine(wx) {
  const c = wx?.cur; if (!c) return '';
  return [windText(wx) && 'Wind ' + windText(wx), c.temp != null && `${String(c.temp).replace('.', ',')} °C`, c.hum != null && `Feuchte ${c.hum} %`, c.prec ? `Niederschlag ${String(c.prec).replace('.', ',')} mm/h` : '', c.cond].filter(Boolean).join(', ');
}
// Pfeil zeigt, wohin der Wind weht (Rauch, Gefahrstoffe)
export function windArrow(size, dir, color = '#0057b8') {
  return `<svg viewBox="-50 -50 100 100" width="${size}" height="${size}"><circle r="46" fill="#fff" stroke="#1b1d21" stroke-width="3"/>
    <text y="-31" text-anchor="middle" font-size="15" font-weight="800" fill="#1b1d21">N</text>
    ${dir == null ? '' : `<g transform="rotate(${dir + 180})"><path d="M0 -36 L13 -6 L4 -9 L4 34 L-4 34 L-4 -9 L-13 -6 Z" fill="${color}" stroke="#fff" stroke-width="1.5"/></g>`}</svg>`;
}
export function windBadge(wx) {
  const c = wx?.cur; if (!c || c.wspd == null || prefs.windOnMap === false) return '';
  return `<div class="wind-badge" title="Wind – antippen für Wetter">${windArrow(46, c.wdir)}<div><b>${dirName(c.wdir)} ${c.wspd} km/h</b><small>${c.gust ? `Böen ${c.gust} · ` : ''}${fmtTime(wx.obs || wx.t)}</small></div></div>`;
}

// ---------------------------------------------------------------- Ansicht
let init = false;
export function renderWeather() {
  if (!S.e || document.body.dataset.mode !== 'weather') return;
  const v = $('#weatherView');
  if (!init) {
    init = true;
    v.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'refresh') refreshWeather(true);
      if (a === 'log') { const wx = S.e.weather; if (!wx?.cur) return; commit(ev => ev.log.push({ id: uid(), t: Date.now(), text: `Wetter (${fmtTime(wx.obs || wx.t)}): ${weatherLine(wx)}` })); toast('Im Einsatzverlauf eingetragen'); }
    });
    v.addEventListener('change', e => { if (e.target.name === 'windmap') { prefs.windOnMap = e.target.checked; savePrefs(); } });
  }
  const wx = S.e.weather, c = wx?.cur, at = wxPlace();
  const age = wx ? Math.round((Date.now() - wx.t) / 60000) : null;
  const card = (label, val, sub = '') => `<div class="kpi"><span>${label}</span><b>${val ?? '–'}</b><small>${sub}</small></div>`;
  const de = v2 => (v2 == null ? '–' : String(v2).replace('.', ','));
  v.innerHTML = `<div class="page">
    <div class="page-head"><h2>Wetter am Einsatzort</h2>
      <div class="row"><button class="btn" data-a="log" ${c ? '' : 'disabled'}>In Einsatzverlauf</button><button class="btn primary" data-a="refresh" ${loading ? 'disabled' : ''}>${loading ? 'Lädt…' : 'Aktualisieren'}</button></div></div>
    ${!at ? '<div class="empty-state"><p>Noch kein Einsatzort.</p><p class="hint">Auf der Lagekarte die Adresse suchen oder hinzoomen, dann hier aktualisieren.</p></div>' : ''}
    ${c ? `<div class="wx-main">
      <div class="wx-wind">${windArrow(170, c.wdir)}
        <div><span class="lbl">Wind</span><b class="big">${c.wspd ?? '–'} km/h</b><div>aus <b>${dirName(c.wdir)}</b> (${c.wdir ?? '–'}°) · Bft ${bft(c.wspd) ?? '–'}</div>
        <div>Böen <b>${c.gust ?? '–'} km/h</b></div><div class="hint">Pfeil zeigt, wohin Rauch und Gase ziehen.</div></div></div>
      <div class="kpis">
        ${card('Temperatur', `${de(c.temp)} °C`, `Taupunkt ${de(c.dew)} °C`)}
        ${card('Luftfeuchte', `${c.hum ?? '–'} %`)}
        ${card('Niederschlag', `${de(c.prec ?? 0)} mm`, 'letzte Stunde')}
        ${card('Bewölkung', `${c.cloud ?? '–'} %`, esc(c.cond || ''))}
        ${card('Sicht', c.vis != null ? (c.vis >= 10000 ? '> 10 km' : (c.vis / 1000).toFixed(1).replace('.', ',') + ' km') : '–')}
        ${card('Luftdruck', `${c.press ?? '–'} hPa`)}
      </div></div>` : (at ? `<div class="empty-state"><p>${loading ? 'Wetterdaten werden geladen…' : 'Noch keine Wetterdaten.'}</p></div>` : '')}
    ${wx?.alerts?.length ? `<h3 class="sub">Warnungen des DWD</h3>${wx.alerts.map(a => `<div class="wx-alert" style="--c:${(SEV[a.sev] || SEV.minor)[1]}"><b>${esc(a.head || a.ev)}</b>
      <small>${a.onset ? fmtDateTime(a.onset) : ''}${a.expires ? ' bis ' + fmtDateTime(a.expires) : ''}</small><p>${esc(a.desc || '')}</p>${a.instr ? `<p class="hint">${esc(a.instr)}</p>` : ''}</div>`).join('')}` : (wx && c ? '<p class="hint">Keine aktuellen DWD-Warnungen für diesen Ort.</p>' : '')}
    ${wx?.hours?.length ? `<h3 class="sub">Nächste Stunden</h3><div class="tbl-wrap"><table class="ftable wx-hours"><thead><tr><th>Zeit</th><th>Wind</th><th>Böen</th><th>Temp.</th><th>Niederschlag</th><th></th></tr></thead><tbody>
      ${wx.hours.map(h => `<tr><td class="num">${fmtTime(h.t)}</td><td><span class="mini-arrow" style="transform:rotate(${(h.wdir ?? 0) + 180}deg)">↑</span> ${dirName(h.wdir)} ${h.wspd ?? '–'} km/h</td><td class="num">${h.gust ?? '–'}</td><td class="num">${de(h.temp)} °C</td><td class="num">${de(h.prec ?? 0)} mm${h.pp != null ? ` (${h.pp} %)` : ''}</td><td>${esc(h.cond || '')}</td></tr>`).join('')}
    </tbody></table></div>` : ''}
    <label class="check"><input type="checkbox" name="windmap" ${prefs.windOnMap !== false ? 'checked' : ''}> Windpfeil auf der Lagekarte anzeigen</label>
    <p class="hint">${wx ? `Stand ${fmtDateTime(wx.obs || wx.t)}${wx.station ? ' · Station ' + esc(wx.station) : ''} · abgerufen vor ${age} min · Quelle: ${esc(wx.src)}. ` : ''}Wird alle 15 Minuten automatisch aktualisiert, solange Internet da ist; offline bleibt der letzte Stand sichtbar. Dreht der Wind um 45° oder mehr, wird das im Einsatzverlauf vermerkt.</p>
  </div>`;
}
