// Liest den Text eines ILS-Alarmfax (z. B. per "Text scannen" auf dem iPad erfasst)
// und verteilt ihn auf die Einsatzfelder. Läuft komplett lokal.
(function (root) {
  const SECTIONS = [
    ['ende', /ENDE\s*FAX/i],
    ['mitteiler', /MITTEILER/i],
    ['ort', /EINSATZ\s*ORT/i],
    ['grund', /EINSATZ\s*GRUND/i],
    ['mittel', /EINSATZ\s*MITTEL/i],
    ['bemerkung', /BEMERKUNG/i],
    ['fax', /(^|[-–—\s])FAX([-–—\s]|$)/i],
  ];
  // Bezeichnungen auf dem Fax (tolerant gegenüber Lesefehlern)
  const LABELS = [
    ['absender', /^absender/i],
    ['faxnr', /^fax\b/i],
    ['nr', /^einsatz\s*-?\s*n[ur]m+er|^einsatz\s*nr/i],
    ['name', /^name\b/i],
    ['ruf', /^ruf\s*-?\s*nu?m+er|^telefon/i],
    ['strasse', /^stra(ß|ss|b)e/i],
    ['abschnitt', /^abschnitt/i],
    ['ortname', /^ort\b/i],
    ['plan', /^einsatz\s*plan/i],
    ['station', /^station/i],
    ['schlagwort', /^schlag\s*wort/i],
    ['stichwort', /^stich\s*wort/i],
    ['geraete', /^gef\.?\s*ger/i],
  ];
  const clean = s => s.replace(/\s+/g, ' ').trim();

  function sectionOf(line) {
    const dashy = /[-–—_]{3,}/.test(line);
    const bare = line.replace(/[-–—_\s]/g, '');
    for (const [k, re] of SECTIONS) {
      if (!re.test(line)) continue;
      if (dashy || bare.length <= 14) return k;
    }
    return null;
  }

  function parseFax(text) {
    const out = { nr: '', schlagwort: '', stichwort: '', strasse: '', ort: '', objekt: '', mitteiler: '', einsatzmittel: '', bemerkung: '' };
    const sec = {};
    let cur = 'fax';
    for (let raw of String(text || '').split(/\r?\n/)) {
      const line = clean(raw);
      if (!line) continue;
      const s = sectionOf(line);
      if (s) { cur = s; continue; }
      if (/^[-–—_=\s]+$/.test(line)) continue;
      (sec[cur] = sec[cur] || []).push(line);
    }

    // Pro Abschnitt: "Bezeichnung: Wert" in einer Zeile, oder Bezeichnungen und Werte getrennt (Spalten)
    function fields(lines) {
      const got = [], values = [];
      for (const line of lines || []) {
        let hit = null;
        let m = null;
        for (const [k, re] of LABELS) { m = line.match(re); if (m) { hit = k; break; } }
        if (hit) {
          const rest = line.slice(m[0].length).replace(/^\S*?[.:]+|^[^\s:.]*/, '').replace(/^[\s.:]+/, '');
          got.push([hit, clean(rest)]);
        } else values.push(line);
      }
      return { got, values };
    }
    const take = (got, k) => got.filter(g => g[0] === k).map(g => g[1]).filter(Boolean);

    // FAX-Kopf: Einsatznummer
    { const { got, values } = fields(sec.fax);
      out.nr = take(got, 'nr')[0] || values.find(v => /^[A-Z]{1,3}\s?\d[\d.]*\s+\d{4,}/.test(v)) || ''; }
    // Mitteiler
    { const { got, values } = fields(sec.mitteiler);
      let name = take(got, 'name')[0] || '', ruf = take(got, 'ruf')[0] || '';
      for (const v of values) { if (!ruf && /^[+\d][\d\s/()-]{5,}$/.test(v)) ruf = v; else if (!name) name = v; }
      out.mitteiler = [name, ruf].filter(Boolean).join(', '); }
    // Einsatzort
    { const { got, values } = fields(sec.ort);
      let str = take(got, 'strasse')[0] || '', ort = take(got, 'ortname')[0] || '';
      const extra = [...take(got, 'abschnitt'), ...take(got, 'plan').map(v => 'Plan ' + v), ...take(got, 'station').map(v => 'Station ' + v)];
      for (const v of values) { if (!ort && /^\d{5}\b/.test(v)) ort = v; else if (!str) str = v; else extra.push(v); }
      out.strasse = str; out.ort = ort; out.objekt = extra.join(', '); }
    // Einsatzgrund
    { const { got, values } = fields(sec.grund);
      let sw = take(got, 'schlagwort')[0] || '', st = take(got, 'stichwort')[0] || '';
      for (const v of values) { if (!st && /^[A-Z]{1,4}\s?\d{1,2}\b.{0,12}$/.test(v) && !v.includes('#')) st = v; else if (!sw) sw = v; }
      out.schlagwort = sw; out.stichwort = st; }
    // Einsatzmittel: alle "Name:"-Werte (bzw. Funkrufnamen)
    { const { got, values } = fields(sec.mittel);
      const names = take(got, 'name');
      for (const v of values) if (/\d+\/\d+(\/\d+)?/.test(v) && !/gruppe|staffel|trupp|dispo/i.test(v)) names.push(v);
      out.einsatzmittel = [...new Set(names)].join(', '); }
    // Bemerkung
    out.bemerkung = (sec.bemerkung || []).join(' ');
    return out;
  }
  root.parseFax = parseFax;
  if (typeof module !== 'undefined') module.exports = parseFax;
})(typeof window !== 'undefined' ? window : globalThis);
