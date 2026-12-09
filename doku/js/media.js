// Bilder: Verkleinern, Wasserzeichen, Metadaten (EXIF) schreiben; Einsatztagebuch als PDF
(function () {
  const C = window.ED, M = C.Media = {};
  const { p2, p3, fD, fT, fDT } = C;

  async function bitmap(blob) {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) {}
    try { return await createImageBitmap(blob); } catch (e) {}
    const u = URL.createObjectURL(blob); const i = new Image(); i.src = u;
    try { await i.decode(); } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); }
    return i;
  }
  M.bitmap = bitmap;
  const canvasBlob = (c, type, q) => new Promise((r, j) => c.toBlob(b => b ? r(b) : j(new Error('toBlob')), type, q));
  function scaled(b, max) {
    const w = b.width || b.naturalWidth, h = b.height || b.naturalHeight, s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); return c;
  }
  // Neu kodieren entfernt alle Original-Metadaten (z. B. GPS) schon bei der Aufnahme
  M.prepare = async file => {
    const b = await bitmap(file);
    const full = await canvasBlob(scaled(b, 3000), 'image/jpeg', .9);
    const thumb = await canvasBlob(scaled(b, 520), 'image/jpeg', .78);
    if (b.close) b.close();
    return { full, thumb };
  };
  M.toPng = async (file, max) => canvasBlob(scaled(await bitmap(file), max), 'image/png');

  /* ---------- Wasserzeichen ---------- */
  function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
  function defLogo(x, a, b, s) {
    const k = s / 100; x.save(); x.translate(a, b); x.scale(k, k);
    x.strokeStyle = '#fff'; x.lineWidth = 5; x.beginPath(); x.moveTo(50, 14); x.lineTo(80, 26); x.lineTo(80, 50); x.bezierCurveTo(80, 68, 67, 81, 50, 86); x.bezierCurveTo(33, 81, 20, 68, 20, 50); x.lineTo(20, 26); x.closePath(); x.stroke();
    x.fillStyle = '#fff'; x.font = '700 24px Helvetica, Arial'; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillText('FF', 50, 61); x.restore();
  }
  M.defLogo = defLogo;
  M.watermark = async (blob, info, logoImg, max = 2560, q = .88) => {
    const b = await bitmap(blob); const c = scaled(b, max); if (b.close) b.close();
    const x = c.getContext('2d'), W = c.width, H = c.height;
    const u = Math.max(W, H) / 100, pad = u * 1.2;
    const t1 = `${info.uebung ? 'ÜBUNG  ·  ' : ''}Einsatz ${info.nr || 'ohne Nr.'}`, t2 = `Foto ${p3(info.fotoNr)}  ·  ${fDT(info.ts)}${info.fahrzeug ? '  ·  ' + info.fahrzeug : ''}`;
    const F1 = `700 ${u * 2.3}px -apple-system, Helvetica, Arial`, F2 = `500 ${u * 1.55}px -apple-system, Helvetica, Arial`;
    x.font = F1; const w1 = x.measureText(t1).width; x.font = F2; const w2 = x.measureText(t2).width;
    const lh = u * 3.6, lw = logoImg ? lh * (logoImg.naturalWidth || logoImg.width) / (logoImg.naturalHeight || logoImg.height) : 0;
    const tw = Math.max(w1, w2, lw), bw = tw + pad * 2, bh = pad * 2 + (logoImg ? lh + u * 1.1 : 0) + u * 2.6 + u * 2.1, bx = W - bw - pad, by = H - bh - pad;
    x.fillStyle = 'rgba(0,2,31,.78)'; rr(x, bx, by, bw, bh, u * .8); x.fill();
    let ty = by + pad;
    if (logoImg) { x.drawImage(logoImg, bx + pad, ty, lw, lh); ty += lh + u * .7; x.fillStyle = '#c8102e'; x.fillRect(bx + pad, ty, tw, u * .22); ty += u * .4; }
    x.fillStyle = '#fff'; x.textAlign = 'left'; x.textBaseline = 'top';
    x.font = F1; x.fillText(t1, bx + pad, ty); x.font = F2; x.fillText(t2, bx + pad, ty + u * 2.6);
    return canvasBlob(c, 'image/jpeg', q);
  };

  /* ---------- EXIF schreiben (eigene Umsetzung, ohne Fremdbibliothek) ---------- */
  const utf8 = s => new TextEncoder().encode(s);
  const ascii = s => { const b = utf8(s); const o = new Uint8Array(b.length + 1); o.set(b); return o; };
  const ucs2le = s => { const o = new Uint8Array(s.length * 2 + 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[i * 2] = c & 255; o[i * 2 + 1] = c >> 8; } return o; };
  const ucs2be = s => { const o = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); o[i * 2] = c >> 8; o[i * 2 + 1] = c & 255; } return o; };
  const exDate = t => { const d = new Date(t); return `${d.getFullYear()}:${p2(d.getMonth() + 1)}:${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
  function tiff(ifd0, exif) {
    // Einträge: [tag, typ, bytes]; typ 1=BYTE 2=ASCII 4=LONG 7=UNDEFINED
    const all = [];
    const layout = (entries, start) => { let data = start + 2 + entries.length * 12 + 4; const pos = []; for (const e of entries) { if (e[2].length > 4) { pos.push(data); data += e[2].length + (e[2].length & 1); } else pos.push(-1); } return { pos, end: data }; };
    ifd0 = [...ifd0, [0x8769, 4, new Uint8Array(4)]].sort((a, b) => a[0] - b[0]);
    exif = exif.sort((a, b) => a[0] - b[0]);
    const l0 = layout(ifd0, 8), lE = layout(exif, l0.end);
    const buf = new Uint8Array(lE.end), dv = new DataView(buf.buffer);
    buf.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]);
    const write = (entries, start, lay) => {
      dv.setUint16(start, entries.length);
      entries.forEach((e, i) => {
        const o = start + 2 + i * 12, [tag, type] = e; let bytes = e[2];
        if (tag === 0x8769) { bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, l0.end); }
        dv.setUint16(o, tag); dv.setUint16(o + 2, type); dv.setUint32(o + 4, type === 4 ? bytes.length / 4 : bytes.length);
        if (lay.pos[i] < 0) buf.set(bytes, o + 8); else { dv.setUint32(o + 8, lay.pos[i]); buf.set(bytes, lay.pos[i]); }
      });
      dv.setUint32(start + 2 + entries.length * 12, 0);
    };
    write(ifd0, 8, l0); write(exif, l0.end, lE);
    return buf;
  }
  M.withExif = async (jpeg, info) => {
    const k = info.kommentar || '';
    const t = tiff([
      [0x010E, 2, ascii(k)], [0x0131, 2, ascii('Einsatzdoku')], [0x0132, 2, ascii(exDate(info.ts))], [0x013B, 2, ascii(info.fahrzeug || '')],
      [0x9C9B, 1, ucs2le(`Einsatz ${info.nr || ''} – Foto ${p3(info.fotoNr)}`)], [0x9C9C, 1, ucs2le(k)],
    ], [
      [0x9003, 2, ascii(exDate(info.ts))],
      [0x9286, 7, new Uint8Array([...utf8('UNICODE\0'), ...ucs2be(k)])],
    ]);
    const src = new Uint8Array(await jpeg.arrayBuffer());
    let rest = 2; // nach SOI; vorhandenen JFIF-APP0 ersetzen
    if (src[2] === 0xFF && src[3] === 0xE0) rest = 4 + ((src[4] << 8) | src[5]);
    const seg = new Uint8Array(4 + 6 + t.length);
    seg.set([0xFF, 0xE1, (seg.length - 2) >> 8, (seg.length - 2) & 255]); seg.set(utf8('Exif\0\0'), 4); seg.set(t, 10);
    return new Blob([src.subarray(0, 2), seg, src.subarray(rest)], { type: 'image/jpeg' });
  };

  /* ---------- ZIP (ohne Kompression – Fotos und PDFs sind schon komprimiert) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  M.zip = async files => {
    const parts = [], central = []; let off = 0;
    const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
    for (const f of files) {
      const name = new TextEncoder().encode(f.name), data = new Uint8Array(await f.blob.arrayBuffer()), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
      h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(h.buffer, name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      central.push(c.buffer, name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((s, b) => s + b.byteLength, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  };

  /* ---------- PDF-Bericht ---------- */
  const WIN = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
  const safe = s => String(s ?? '').replace(/[\u2028\u2029\t]/g, ' ').replace(/./gsu, ch => { const c = ch.codePointAt(0); return c === 10 || (c >= 32 && c < 127) || (c >= 160 && c <= 255) || WIN.includes(ch) ? ch : (ch === '\u2192' ? '->' : '?'); });
  M.report = async ({ e, fotos, notes, settings, logoPng, images, mode = 'etb' }) => {
    const MESS = mode === 'mess', DOCN = MESS ? 'Messprotokoll' : 'Einsatztagebuch';
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const doc = await PDFDocument.create();
    doc.setTitle(safe(`${e.uebung ? 'Übung – ' : ''}${DOCN} ${e.nr || fD(e.start)}`)); doc.setAuthor(safe(settings.wehr || '')); doc.setCreator('Einsatzdoku'); doc.setProducer('Einsatzdoku');
    const R = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold), I = await doc.embedFont(StandardFonts.HelveticaOblique);
    const NAVY = rgb(0, 2 / 255, 31 / 255), RED = rgb(200 / 255, 16 / 255, 46 / 255), INK = rgb(.06, .11, .18), MUT = rgb(.35, .41, .47), LINE = rgb(.84, .87, .9);
    const logo = logoPng ? await doc.embedPng(logoPng) : null;
    const PW = 595.28, PH = 841.89, ML = 42, MR = 42, CW = PW - ML - MR, TOP = PH - 96, BOT = 56;
    let page, y; const pages = [];
    const wrap = (text, font, size, width) => {
      const out = [];
      for (const para of safe(text).split('\n')) {
        let line = '';
        for (const word of para.split(/ +/)) {
          let w = word;
          while (font.widthOfTextAtSize(w, size) > width) { let i = w.length; while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > width) i--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, i)); w = w.slice(i); }
          const t = line ? line + ' ' + w : w;
          if (font.widthOfTextAtSize(t, size) <= width) line = t; else { out.push(line); line = w; }
        }
        out.push(line);
      }
      return out;
    };
    const newPage = () => {
      page = doc.addPage([PW, PH]); pages.push(page); y = TOP;
      page.drawRectangle({ x: 0, y: PH - 78, width: PW, height: 78, color: NAVY });
      page.drawRectangle({ x: 0, y: PH - 82, width: PW, height: 4, color: RED });
      if (logo) { const s = 46 / logo.height; page.drawImage(logo, { x: ML, y: PH - 62, width: logo.width * s, height: 46 }); }
      const t1 = e.uebung ? DOCN + ' – ÜBUNG' : DOCN, t2 = MESS ? 'Mehrgasmessgerät' : 'mit Fotodokumentation';
      page.drawText(t1, { x: PW - MR - B.widthOfTextAtSize(t1, 18), y: PH - 40, size: 18, font: B, color: rgb(1, 1, 1) });
      page.drawText(t2, { x: PW - MR - R.widthOfTextAtSize(t2, 11), y: PH - 57, size: 11, font: R, color: rgb(.85, .89, .94) });
    };
    const need = h => { if (y - h < BOT) newPage(); };
    const heading = (t, keep = 0) => { need(40 + keep); y -= 14; page.drawText(safe(t), { x: ML, y: y - 14, size: 14.5, font: B, color: NAVY }); y -= 20; page.drawLine({ start: { x: ML, y }, end: { x: PW - MR, y }, thickness: .8, color: LINE }); y -= 10; };
    newPage();
    // Titelzeile
    const title = e.stichwort || e.schlagwort || 'Einsatz';
    for (const l of wrap(title, B, 22, CW)) { need(28); page.drawText(l, { x: ML, y: y - 22, size: 22, font: B, color: INK }); y -= 27; }
    page.drawText(safe([e.nr && 'Einsatznummer ' + e.nr, fD(e.start), settings.fahrzeug].filter(Boolean).join('  ·  ')), { x: ML, y: y - 12, size: 11, font: R, color: MUT }); y -= 22;
    // Einsatzdaten
    heading('Einsatzdaten');
    const rows = [['Einsatznummer', e.nr], ['Alarmzeit', e.alarm], ['Schlagwort', e.schlagwort], ['Stichwort', e.stichwort], ['Einsatzort', [e.strasse, e.ort].filter(Boolean).join(', ')], ['Abschnitt / Objekt', e.objekt], ['Mitteiler', e.mitteiler], ['Einsatzmittel', e.einsatzmittel], ['Bemerkung', e.bemerkung], ['Art', e.uebung ? 'Übung' : ''], ['Fahrzeug', settings.fahrzeug], ['Dokumentation', `${fDT(e.start)} – ${e.ende ? fT(e.ende) : 'läuft'} Uhr`]].filter(r => r[1]);
    for (const [k, v] of rows) {
      const lines = wrap(v, R, 10.5, CW - 130); const h = lines.length * 14 + 6; need(h);
      page.drawText(k, { x: ML, y: y - 11, size: 10, font: R, color: MUT });
      lines.forEach((l, i) => page.drawText(l, { x: ML + 130, y: y - 11 - i * 14, size: 10.5, font: R, color: INK }));
      y -= h; page.drawLine({ start: { x: ML, y: y + 3 }, end: { x: PW - MR, y: y + 3 }, thickness: .4, color: LINE });
    }
    if (!MESS) {
    // Einsatztagebuch als Tabelle: Lfd. Nr. | Datum / Uhrzeit | Eintrag | Bemerkung
    heading('Einsatztagebuch');
    const rows2 = [
      { ts: e.start, t: 'Einsatzbeginn – Dokumentation gestartet', b: '', f: B },
      ...notes.map(n => ({ ts: n.ts, t: n.text, b: [n.bemerkung, n.erfasst && `nachgetragen, erfasst ${new Date(n.erfasst).toDateString() === new Date(n.ts).toDateString() ? fT(n.erfasst) : fDT(n.erfasst)} Uhr`].filter(Boolean).join(' · '), f: R })),
      ...fotos.map(f => ({ ts: f.ts, t: `Foto ${p3(f.nr)} aufgenommen`, b: f.kommentar || '', f: R })),
      ...(e.ende ? [{ ts: e.ende + 1, t: 'Einsatz abgeschlossen', b: '', f: B }] : []),
    ].sort((a, b) => a.ts - b.ts);
    const COL = [38, 74, CW - 38 - 74 - 150, 150], X = [ML, ML + COL[0], ML + COL[0] + COL[1], ML + COL[0] + COL[1] + COL[2], ML + CW];
    const FS = 9.5, LH = 12.5, YEL = rgb(0, 2 / 255, 31 / 255);
    const head = () => {
      page.drawRectangle({ x: ML, y: y - 20, width: CW, height: 20, color: YEL });
      ['Lfd. Nr.', 'Datum / Uhrzeit', 'Eintrag', 'Bemerkung'].forEach((t, k) => page.drawText(t, { x: X[k] + 5, y: y - 14, size: 9, font: B, color: rgb(1, 1, 1) }));
      y -= 20;
    };
    need(54); head();
    rows2.forEach((r, n) => {
      const lt = wrap(r.t, r.f, FS, COL[2] - 10), lb = r.b ? wrap(r.b, R, FS, COL[3] - 10) : [];
      const h = Math.max(2, lt.length, lb.length) * LH + 8;
      if (y - h < BOT) { newPage(); head(); }
      const top = y;
      page.drawText(String(n + 1), { x: X[0] + 5, y: top - 13, size: FS, font: B, color: INK });
      page.drawText(fD(r.ts), { x: X[1] + 5, y: top - 13, size: FS, font: R, color: INK });
      page.drawText(fT(r.ts) + ' Uhr', { x: X[1] + 5, y: top - 13 - LH, size: FS, font: B, color: INK });
      lt.forEach((l, k) => page.drawText(l, { x: X[2] + 5, y: top - 13 - k * LH, size: FS, font: r.f, color: INK }));
      lb.forEach((l, k) => page.drawText(l, { x: X[3] + 5, y: top - 13 - k * LH, size: FS, font: R, color: MUT }));
      y -= h;
      page.drawLine({ start: { x: ML, y }, end: { x: ML + CW, y }, thickness: .5, color: LINE });
      X.forEach(x => page.drawLine({ start: { x, y: top }, end: { x, y }, thickness: .5, color: LINE }));
    });
    }
    // Messprotokoll Mehrgasmessgerät (eigene Datei)
    if (MESS && e.mess) {
      const G = settings.gase || [], L = settings.lim || {}, Mx = e.mess;
      const fmt = v => v == null ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: 2 });
      const lv = (k, v) => { if (v == null) return 0; if (k === 'o2') return (L.o2min != null && v < L.o2min) || (L.o2max != null && v > L.o2max) ? 2 : 0; return L[k + 'A2'] != null && v >= L[k + 'A2'] ? 2 : L[k + 'A1'] != null && v >= L[k + 'A1'] ? 1 : 0; };
      heading('Messungen', 120);
      const info = [['Gerät', Mx.geraet], ['Gerätenummer', Mx.nr], ['Anzeigetest', Mx.test], ['Messender', Mx.messender]].filter(r => r[1]);
      for (const [k, v] of info) { need(16); page.drawText(k, { x: ML, y: y - 11, size: 9.5, font: R, color: MUT }); page.drawText(safe(v), { x: ML + 100, y: y - 11, size: 9.5, font: R, color: INK }); y -= 15; }
      const lt = `Alarmschwellen: O2 < ${fmt(L.o2min)} / > ${fmt(L.o2max)} Vol-%  ·  CO A1 ${fmt(L.coA1)} / A2 ${fmt(L.coA2)} ppm  ·  H2S A1 ${fmt(L.h2sA1)} / A2 ${fmt(L.h2sA2)} ppm  ·  Ex A1 ${fmt(L.exA1)} / A2 ${fmt(L.exA2)} %UEG`;
      for (const l of wrap(lt, I, 8.5, CW)) { need(13); page.drawText(l, { x: ML, y: y - 10, size: 8.5, font: I, color: MUT }); y -= 12; }
      y -= 6;
      const MC = [24, 56, 0, ...G.map(() => 50), 104]; MC[2] = CW - MC.reduce((a, b) => a + b, 0);
      const MX = MC.reduce((a, w, i) => (a.push(a[i] + w), a), [ML]);
      const mhead = () => {
        page.drawRectangle({ x: ML, y: y - 26, width: CW, height: 26, color: NAVY });
        const hs = [['Nr.'], ['Zeit'], ['Messort'], ...G.map(g => [g.n, g.u]), ['Bemerkung']];
        hs.forEach((h, k) => { page.drawText(safe(h[0]), { x: MX[k] + 4, y: y - 11, size: 8.5, font: B, color: rgb(1, 1, 1) }); if (h[1]) page.drawText(safe(h[1]), { x: MX[k] + 4, y: y - 21, size: 7.5, font: R, color: rgb(.85, .89, .94) }); });
        y -= 26;
      };
      need(60); mhead();
      const AL1 = rgb(1, .945, .72), AL2 = rgb(1, .82, .84);
      Mx.list.forEach((r, n) => {
        const lo = wrap(r.ort, R, 9, MC[2] - 8), lb = r.bem ? wrap(r.bem, R, 8.5, MC[MC.length - 1] - 8) : [];
        const h = Math.max(2, lo.length, lb.length) * 11.5 + 8;
        if (y - h < BOT) { newPage(); mhead(); }
        const top = y;
        G.forEach((g, k) => { const l = lv(g.k, r.v[g.k]); if (l) page.drawRectangle({ x: MX[3 + k], y: top - h, width: MC[3 + k], height: h, color: l === 2 ? AL2 : AL1 }); });
        page.drawText(String(n + 1), { x: MX[0] + 4, y: top - 12, size: 9, font: B, color: INK });
        page.drawText(fT(r.ts), { x: MX[1] + 4, y: top - 12, size: 9, font: B, color: INK });
        page.drawText(fD(r.ts), { x: MX[1] + 4, y: top - 23.5, size: 7.5, font: R, color: MUT });
        lo.forEach((l, k) => page.drawText(l, { x: MX[2] + 4, y: top - 12 - k * 11.5, size: 9, font: R, color: INK }));
        G.forEach((g, k) => { const v = r.v[g.k], l = lv(g.k, v), t = fmt(v) + (l === 1 ? ' A1' : l === 2 && g.k !== 'o2' ? ' A2' : l === 2 ? ' !' : ''); const f = l ? B : R; page.drawText(t, { x: MX[4 + k] - 4 - f.widthOfTextAtSize(t, 9), y: top - 12, size: 9, font: f, color: l === 2 ? RED : INK }); });
        lb.forEach((l, k) => page.drawText(l, { x: MX[MX.length - 2] + 4, y: top - 12 - k * 11.5, size: 8.5, font: R, color: MUT }));
        y -= h;
        page.drawLine({ start: { x: ML, y }, end: { x: ML + CW, y }, thickness: .5, color: LINE });
        MX.forEach(x => page.drawLine({ start: { x, y: top }, end: { x, y }, thickness: .5, color: LINE }));
      });
    }
    // Lage aus der Lagekarte: Stärkemeldung, Wetter, Lagekarte, Grundriss, Funkskizze
    if (!MESS && e.lage) {
      const Lg = e.lage, st = Lg.staerke;
      if (st && st.rows && st.rows.length) {
        heading('Stärkemeldung', 60);
        const SC = [CW - 110 - 90 - 70 - 34, 110, 90, 70, 34], SX = SC.reduce((a, w, i) => (a.push(a[i] + w), a), [ML]);
        const sh = () => { page.drawRectangle({ x: ML, y: y - 18, width: CW, height: 18, color: NAVY }); ['Einheit', 'Abschnitt', 'Status', 'Stärke', 'PA'].forEach((t, k) => page.drawText(t, { x: SX[k] + 4, y: y - 13, size: 8.5, font: B, color: rgb(1, 1, 1) })); y -= 18; };
        need(40); sh();
        for (const r of st.rows) {
          const l0 = wrap(r[0], R, 9, SC[0] - 8), h = l0.length * 11.5 + 6;
          if (y - h < BOT) { newPage(); sh(); }
          l0.forEach((l, k) => page.drawText(l, { x: SX[0] + 4, y: y - 11 - k * 11.5, size: 9, font: R, color: INK }));
          r.slice(1).forEach((v, k) => page.drawText(safe(v).slice(0, 22), { x: SX[k + 1] + 4, y: y - 11, size: 9, font: R, color: INK }));
          y -= h; page.drawLine({ start: { x: ML, y }, end: { x: ML + CW, y }, thickness: .4, color: LINE });
        }
        need(18); page.drawText(safe('Gesamt vor Ort: ' + st.total), { x: ML, y: y - 13, size: 9.5, font: B, color: INK }); y -= 20;
      }
      if (Lg.wetter && Lg.wetter.length) {
        heading('Wetter am Einsatzort');
        for (const [k, v] of Lg.wetter) { const ls = wrap(v, R, 9.5, CW - 100), h = ls.length * 12.5 + 4; need(h); page.drawText(safe(k), { x: ML, y: y - 11, size: 9.5, font: R, color: MUT }); ls.forEach((l, i) => page.drawText(l, { x: ML + 100, y: y - 11 - i * 12.5, size: 9.5, font: R, color: INK })); y -= h; }
      }
      for (const p of Lg.pages || []) {
        try {
          const img = await doc.embedJpg(p.data);
          newPage(); heading(p.title + (Lg.at ? ` (Stand ${fT(Lg.at)} Uhr)` : ''));
          const avail = y - BOT, sc = Math.min(CW / img.width, avail / img.height), scR = Math.min(CW / img.height, avail / img.width);
          if (scR > sc * 1.25) {   // Querformat gedreht, damit die Karte die Seite füllt
            const w = img.width * scR, h = img.height * scR;
            page.drawImage(img, { x: ML + (CW + h) / 2, y: y - w, width: w, height: h, rotate: PDFLib.degrees(90) });
            y -= w + 10;
          } else {
            page.drawImage(img, { x: ML + (CW - img.width * sc) / 2, y: y - img.height * sc, width: img.width * sc, height: img.height * sc });
            y -= img.height * sc + 10;
          }
        } catch (err) {}
      }
    }
    if (!MESS) {
    // Unterschriften (Einsatzleiter, Tagebuchführer)
    y -= 16; need(118);
    page.drawText('Am Ende des Einsatzes unterschreiben der Einsatzleiter und der Tagebuchführer das Dokument auf Richtigkeit.', { x: ML, y: y - 10, size: 8.5, font: I, color: MUT }); y -= 20;
    const SW = (CW - 30) / 2, sigs = e.sig || {};
    for (const [k, l, i] of [['el', 'Einsatzleiter', 0], ['etb', 'Tagebuchführer', 1]]) {
      const x0 = ML + i * (SW + 30), sg = sigs[k] || {};
      if (sg.png) { try { const img = await doc.embedPng(sg.png); const sc = Math.min(SW / img.width, 58 / img.height); page.drawImage(img, { x: x0, y: y - 64, width: img.width * sc, height: img.height * sc }); } catch (err) {} }
      page.drawLine({ start: { x: x0, y: y - 66 }, end: { x: x0 + SW, y: y - 66 }, thickness: .8, color: INK });
      page.drawText(safe(sg.name ? `${sg.name} (${l})` : l), { x: x0, y: y - 79, size: 9.5, font: R, color: MUT });
    }
    y -= 92;
    // Fotos
    heading(`Fotos (${fotos.length})`, fotos.length ? 280 : 0);
    for (const f of fotos) {
      const img = await doc.embedJpg(await images[f.id].arrayBuffer());
      const iw = 300, ih = Math.min(260, img.height * iw / img.width), w2 = ih < img.height * iw / img.width ? img.width * ih / img.height : iw;
      const lines = wrap(f.kommentar || 'ohne Kommentar', f.kommentar ? R : I, 10.5, CW - iw - 18);
      const h = Math.max(ih, 40 + lines.length * 14) + 16; need(h);
      page.drawImage(img, { x: ML, y: y - ih, width: w2, height: ih });
      const tx = ML + iw + 18;
      page.drawText(`Foto ${p3(f.nr)}`, { x: tx, y: y - 15, size: 14, font: B, color: NAVY });
      page.drawText(fDT(f.ts) + ' Uhr', { x: tx, y: y - 31, size: 9.5, font: R, color: MUT });
      lines.forEach((l, i) => page.drawText(l, { x: tx, y: y - 49 - i * 14, size: 10.5, font: f.kommentar ? R : I, color: f.kommentar ? INK : MUT }));
      y -= h;
    }
    }
    pages.forEach((p, i) => {
      p.drawText(safe(`Erstellt am ${fDT(Date.now())} Uhr mit Einsatzdoku${settings.fahrzeug ? ' · ' + settings.fahrzeug : ''}`), { x: ML, y: 28, size: 8.5, font: R, color: MUT });
      const t = `Seite ${i + 1} von ${pages.length}`; p.drawText(t, { x: PW - MR - R.widthOfTextAtSize(t, 8.5), y: 28, size: 8.5, font: R, color: MUT });
    });
    return new Blob([await doc.save()], { type: 'application/pdf' });
  };
})();
