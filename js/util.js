export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtTime = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
export const fmtDate = t => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
export const fmtDateTime = t => fmtDate(t) + ' ' + fmtTime(t);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function toLocalInput(t) {
  const d = new Date(t), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Ramer-Douglas-Peucker
export function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = -1, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], a, b);
    if (d > max) { max = d; idx = i; }
  }
  if (max > eps) {
    const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps);
    return l.slice(0, -1).concat(r);
  }
  return [a, b];
}
export function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  if (!l2) return dist(p, a);
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1);
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
export function segProj(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  if (!l2) return { t: 0, pt: a.slice(), d: dist(p, a) };
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  const tc = clamp(t, 0, 1), pt = [a[0] + tc * dx, a[1] + tc * dy];
  return { t, tc, pt, d: dist(p, pt) };
}
export function pathLen(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]); return l; }

// ---------- UI: Toast ----------
let toastTimer;
export function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------- UI: Sheet / Dialog ----------
export function sheet({ title, body = '', buttons = [], onOpen, wide = false }) {
  const root = $('#sheets');
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog">
    <div class="sheet-head"><h2>${esc(title || '')}</h2><button class="icon-btn close" aria-label="Schließen">✕</button></div>
    <div class="sheet-body"></div><div class="sheet-foot"></div></div>`;
  const bodyEl = wrap.querySelector('.sheet-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.append(body);
  const foot = wrap.querySelector('.sheet-foot');
  let closed = false;
  const api = {
    el: wrap, body: bodyEl,
    close() { if (closed) return; closed = true; wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 200); api.onClose?.(); },
  };
  for (const b of buttons) {
    const btn = document.createElement('button');
    btn.className = 'btn ' + (b.cls || '');
    btn.textContent = b.label;
    btn.onclick = async () => { const r = await b.onClick?.(api); if (r !== false) api.close(); };
    foot.append(btn);
  }
  if (!buttons.length) foot.remove();
  wrap.querySelector('.close').onclick = () => api.close();
  wrap.addEventListener('pointerdown', e => { if (e.target === wrap) api.close(); });
  root.append(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  onOpen?.(api);
  return api;
}

export function confirmDlg(msg, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    const s = sheet({
      title: msg, body: '',
      buttons: [
        { label: 'Abbrechen', onClick: () => res(false) },
        { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: () => { res(true); } },
      ],
    });
    s.onClose = () => res(false);
  });
}

export function promptDlg(title, value = '', placeholder = '', multiline = false) {
  return new Promise(res => {
    const input = multiline
      ? `<textarea class="input" rows="3" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input class="input" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">`;
    const s = sheet({
      title, body: input,
      buttons: [
        { label: 'Abbrechen', onClick: () => res(null) },
        { label: 'OK', cls: 'primary', onClick: api => res(api.body.querySelector('.input').value.trim()) },
      ],
      onOpen: api => {
        const i = api.body.querySelector('.input');
        setTimeout(() => i.focus(), 50);
        if (!multiline) i.addEventListener('keydown', e => { if (e.key === 'Enter') { res(i.value.trim()); api.close(); } });
      },
    });
    s.onClose = () => res(null);
  });
}

// ---------- Teilen / Download ----------
function inFrame() { try { return window.self !== window.top; } catch { return true; } }
export async function shareOrDownload(blob, filename) {
  if (inFrame() && blob.type.startsWith('image/')) {
    // Vorschau (z. B. eingebettet): Download ist dort gesperrt -> Bild anzeigen
    const url = URL.createObjectURL(blob);
    sheet({ title: filename, wide: true, body: `<img src="${url}" alt="" style="width:100%;border:1px solid #ddd;border-radius:8px;-webkit-touch-callout:default;user-select:auto"><div class="hint">In der Vorschau ist kein Download möglich. Bild gedrückt halten (iPad) oder Rechtsklick, um es zu sichern. In der installierten App öffnet sich hier das Teilen-Menü.</div>` });
    return;
  }
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function loadImage(src, cors = false) {
  return new Promise((res, rej) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => res(img); img.onerror = rej; img.src = src;
  });
}
// Als Bild geladene SVGs sehen die Schriften der Seite nicht: Schrift der taktischen Zeichen einbetten
let tzFont = null;
export async function preloadTzFont() {
  if (tzFont) return;
  try { const b = new Uint8Array(await (await fetch(new URL('../vendor/taktische-zeichen/RobotoSlab-Bold.woff', import.meta.url))).arrayBuffer()); let s = ''; for (const c of b) s += String.fromCharCode(c); tzFont = `<style>@font-face{font-family:"Roboto Slab";font-weight:bold;src:url(data:font/woff;base64,${btoa(s)}) format("woff")}</style>`; } catch {}
}
preloadTzFont();
export const svgDataUrl = svg => {
  if (tzFont && svg.includes('Roboto Slab')) svg = svg.replace(/<svg\b[^>]*>/, m => m + tzFont);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
};

export function safeName(s) { return String(s || 'Lagekarte').replace(/[^\wäöüÄÖÜß\- ]+/g, '').trim().replace(/\s+/g, '_') || 'Lagekarte'; }
