// Einheitliche Gestenbehandlung: 1 Zeiger = Zeichnen/Werkzeug, 2 Zeiger = Verschieben/Zoomen.
// Mit penOnly() === true navigieren Finger immer, nur der Stift zeichnet.
export function attachGestures(el, h) {
  const pts = new Map();
  let mode = null, start = null, moved = false, nav0 = null, strokeId = null;
  const pos = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const navState = () => {
    const arr = [...pts.values()];
    if (arr.length === 1) return { c: arr[0], d: 1 };
    const [a, b] = arr;
    return { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 };
  };
  const startNav = () => { mode = 'nav'; nav0 = navState(); h.onNavStart?.(nav0.c); };

  el.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    const p = pos(e);
    pts.set(e.pointerId, p);
    if (pts.size >= 2) {
      if (mode === 'stroke') h.onStrokeCancel?.();
      else if (mode === 'nav') h.onNavEnd?.();
      startNav(); return;
    }
    if ((h.penOnly?.() && e.pointerType === 'touch') || h.navFirst?.(p, e)) { startNav(); return; }
    mode = 'stroke'; strokeId = e.pointerId; start = p; moved = false;
    h.onStrokeStart?.(p, e);
  });
  el.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) { h.onHover?.(pos(e), e); return; }
    const p = pos(e);
    pts.set(e.pointerId, p);
    if (mode === 'stroke' && e.pointerId === strokeId) {
      if (!moved && Math.hypot(p[0] - start[0], p[1] - start[1]) > 6) moved = true;
      const evs = e.getCoalescedEvents?.() || [];
      if (evs.length > 1) for (const ce of evs) h.onStrokeMove?.(pos(ce), e);
      else h.onStrokeMove?.(p, e);
    } else if (mode === 'nav') {
      const s = navState();
      h.onNav?.({ c0: nav0.c, c: s.c, scale: s.d / nav0.d });
    }
  });
  const end = (e, cancel) => {
    if (!pts.has(e.pointerId)) return;
    const p = pos(e);
    pts.delete(e.pointerId);
    if (mode === 'stroke' && e.pointerId === strokeId) {
      mode = null;
      if (cancel) h.onStrokeCancel?.(); else h.onStrokeEnd?.(p, !moved, e);
    } else if (mode === 'nav') {
      h.onNavEnd?.();
      if (pts.size) startNav(); else mode = null;
    }
  };
  el.addEventListener('pointerup', e => end(e, false));
  el.addEventListener('pointercancel', e => end(e, true));
  el.addEventListener('wheel', e => { e.preventDefault(); h.onWheel?.(pos(e), e); }, { passive: false });
  el.addEventListener('contextmenu', e => e.preventDefault());
}
