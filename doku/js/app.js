// Oberfläche und Abläufe
(function () {
  const C = window.ED, { esc, p2, p3, fD, fT, fDT, Repo, DB, Media, Cloud } = C;
  const $ = s => document.querySelector(s), app = $('#app');
  const CFG = Object.assign({ tenant: '', clientId: '', folder: 'Einsatzdoku' }, window.EINSATZDOKU_CONFIG || {});
  // Foto-Empfehlung: was an jeder Einsatzstelle fotografiert werden sollte
  const SHOTS = [
    { k: 'id', t: 'Kennzeichen / Einsatzort', h: 'Kennzeichen der beteiligten Fahrzeuge oder Hausnummer des Einsatzorts', req: true },
  ];
  // Piktogramm: Hausnummernschild + Kfz-Kennzeichen
  const PICTO = '<svg viewBox="0 0 120 92" aria-hidden="true" focusable="false"><rect x="32" y="4" width="56" height="38" rx="6" fill="#1f4fa3"/><rect x="36" y="8" width="48" height="30" rx="4" fill="none" stroke="#fff" stroke-width="2"/><text x="60" y="32" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="22" fill="#fff">12</text><rect x="4" y="52" width="112" height="34" rx="5" fill="#fff" stroke="#111" stroke-width="2.5"/><rect x="5.25" y="53.25" width="16" height="31.5" rx="4" fill="#0a3c9c"/><text x="13.3" y="80" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="9" fill="#fff">D</text><text x="69" y="77" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-weight="700" font-size="21" fill="#111">ED F 112</text></svg>';
  const FIELDS = [['nr', 'Einsatznummer'], ['alarm', 'Alarmzeit'], ['schlagwort', 'Schlagwort'], ['stichwort', 'Stichwort'], ['strasse', 'Straße'], ['ort', 'Ort'], ['objekt', 'Abschnitt / Objekt'], ['mitteiler', 'Mitteiler'], ['einsatzmittel', 'Einsatzmittel', 'w'], ['bemerkung', 'Bemerkung', 'w']];
  // Logo und Name der Feuerwehr sind fest eingebaut
  const LOGO = 'icons/logo.png', WEHR = 'Freiwillige Feuerwehr Taufkirchen (Vils)';
  // Alarmschwellen fürs Messprotokoll: CO nach Dräger-Empfehlung für BOS (A1 20 / A2 200 ppm); O2 üblicher Bereich.
  // H2S und Ex bitte mit den Einstellungen des eigenen Geräts füllen.
  const GASE = [{ k: 'o2', n: 'O2', u: 'Vol-%' }, { k: 'co', n: 'CO', u: 'ppm' }, { k: 'h2s', n: 'H2S', u: 'ppm' }, { k: 'ex', n: 'Ex', u: '%UEG' }];
  const DEF_LIM = { o2min: 19, o2max: 23, coA1: 20, coA2: 200, h2sA1: null, h2sA2: null, exA1: null, exA2: null };
  let st = { fahrzeug: '', tenant: '', clientId: '', folder: '', lockMin: 5, keepDays: 0, lim: { ...DEF_LIM }, messGeraet: '', messNr: '' };
  let logoImg = null, view = { name: 'home' }, cur = null, urls = [], pending = null, hiddenAt = 0, busy = {};

  const cfg = () => ({ tenant: st.tenant || CFG.tenant, clientId: st.clientId || CFG.clientId, folder: st.folder || CFG.folder || 'Einsatzdoku' });
  const toast = (t, ms = 3800) => { const d = document.createElement('div'); d.className = 'toast'; d.setAttribute('role', 'status'); d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), ms); };
  function modal(html, cls = '') {
    const w = document.createElement('div'); w.className = 'ov';
    w.innerHTML = `<div class="dlg ${cls}" role="dialog" aria-modal="true">${html}</div>`;
    document.body.append(w); w.addEventListener('click', ev => { if (ev.target === w || ev.target.closest('[data-x]')) w.remove(); }); return w;
  }
  const ask = (text, ok, sub = '') => new Promise(r => {
    const m = modal(`<h2>${esc(text)}</h2>${sub ? `<p class="m0 mut">${esc(sub)}</p>` : ''}<div class="row end"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="ok">${esc(ok)}</button></div>`);
    m.querySelector('#ok').onclick = () => { m.remove(); r(true); };
    m.addEventListener('click', ev => { if (ev.target === m || ev.target.closest('[data-x]')) r(false); });
  });
  const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  const clean = s => String(s).replace(/[^\w\-äöüÄÖÜß]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  // Ein Ordner pro Einsatz (Datum + Einsatznummer), darin ein Unterordner pro Fahrzeug; Übungen getrennt
  const einsatzOrdner = e => { const d = new Date(e.start); return clean(`${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${e.nr || p2(d.getHours()) + p2(d.getMinutes()) + '_ohne_Nr'}`); };
  const fzName = () => clean(st.fahrzeug || 'Fahrzeug');
  // Dateinamen: Einsatznummer – Datum – Fahrzeug, z. B. B_1_1_1234567_2026-12-06_HLF_20_Foto_001.jpg
  const filePrefix = e => { const d = new Date(e.start), day = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; return clean(e.nr ? `${e.nr}_${day}_${fzName()}` : `ohne_Nr_${day}_${p2(d.getHours())}${p2(d.getMinutes())}_${fzName()}`); };
  const folderName = e => `${e.uebung ? 'Übungen/' : ''}${einsatzOrdner(e)}/${fzName()}`;
  // Einbindung in die Lagekarte (gleiche Adresse): Einsatzdaten und Räume aus dem Grundriss
  const LK = (() => { try { return window.parent !== window && window.parent.Lagekarte ? window.parent.Lagekarte : null; } catch (e) { return null; } })();
  const lkId = (location.hash.match(/lk=([\w-]+)/) || [])[1] || null;
  const title = e => e.stichwort || e.schlagwort || `Einsatz ab ${fT(e.start)} Uhr`;
  const statusPill = e => (e.uebung ? '<span class="pill uebung">Übung</span> ' : '') + statusPill0(e);
  const statusPill0 = e => e.status === 'offen' ? '<span class="pill">läuft</span>' : e.status === 'hochgeladen' ? '<span class="pill done">in OneDrive</span>' : '<span class="pill wait">wartet auf Upload</span>';

  /* ---------- Einstellungen laden (nicht vertraulich, unverschlüsselt) ---------- */
  async function loadSettings() { try { const s = await DB.get('kv', 'settings'); if (s) { delete s.logo; delete s.wehr; st = { ...st, ...s }; } } catch (e) {} Cloud.configure(cfg()); await loadLogo(); }
  async function saveSettings() { if (LK && LK.setVehicle && st.fahrzeug) LK.setVehicle(st.fahrzeug); await DB.put('kv', st, 'settings'); Cloud.configure(cfg()); }
  async function loadLogo() {
    if (logoImg) return;
    const i = new Image(); i.src = LOGO; try { await i.decode(); logoImg = i; } catch (e) {}
  }

  /* ---------- Sperre ---------- */
  async function showLock() {
    stopViews();
    $('#appwrap').hidden = true; $('#lock').hidden = false;
    $('#ltitle').textContent = 'Willkommen';
    $('#ltext').textContent = 'Lege eine 4-stellige PIN fest. Im Einsatz brauchst du sie nicht – nur für die Einstellungen und für Einsätze, die schon in OneDrive liegen.';
    $('#pin2').hidden = false; $('#lreset').hidden = true; $('#lok').textContent = 'PIN festlegen';
    $('#pin').value = ''; $('#pin2').value = ''; $('#lerr').textContent = ''; $('#pin').focus();
  }
  let unlocking = false;
  async function doUnlock() {
    if (unlocking) return; unlocking = true;
    try { await doUnlock2(); } finally { unlocking = false; }
  }
  async function doUnlock2() {
    const pin = $('#pin').value.trim(), err = $('#lerr'), btn = $('#lok');
    if (!/^\d{4}$/.test(pin)) { err.textContent = 'Bitte eine 4-stellige PIN eingeben.'; return; }
    btn.disabled = true; err.textContent = 'Einen Moment …';
    try {
      if (pin !== $('#pin2').value.trim()) { err.textContent = 'Die beiden PINs stimmen nicht überein.'; return; }
      await C.createVault(pin); C.lock();
      try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
      err.textContent = ''; $('#lock').hidden = true; $('#appwrap').hidden = false;
      await startApp();
    } catch (e) {
      $('#pin').value = '';
      err.textContent = e.wait ? `Zu viele Fehlversuche. Bitte ${Math.ceil(e.wait / 60000)} Min. warten.` : e.message === 'pin' ? `Falsche PIN (${e.fails}. Versuch).` : 'Fehler: ' + e.message;
    } finally { btn.disabled = false; }
  }
  $('#lok').onclick = doUnlock;
  $('#pin').addEventListener('keydown', ev => { if (ev.key === 'Enter') { if (!$('#pin2').hidden) $('#pin2').focus(); else doUnlock(); } });
  $('#pin').addEventListener('input', () => { if (!$('#pin2').hidden && $('#pin').value.length === 4) $('#pin2').focus(); });
  $('#pin2').addEventListener('input', () => { if ($('#pin2').value.length === 4) doUnlock(); });
  $('#pin2').addEventListener('keydown', ev => { if (ev.key === 'Enter') doUnlock(); });
  $('#lreset').onclick = async () => {
    if (!(await ask('Alle Daten auf diesem iPad löschen?', 'Alles löschen', 'Nicht hochgeladene Einsätze gehen verloren. Danach legst du eine neue PIN fest.'))) return;
    await DB.wipe(); localStorage.clear(); location.reload();
  };
  // PIN nur bei Bedarf: Einstellungen, bereits hochgeladene Einsätze, Löschen
  function requirePin(why) {
    if (C.unlocked()) return Promise.resolve(true);
    return new Promise(res => {
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      const m = modal(`<h2>PIN eingeben</h2><p class="m0 mut">${esc(why)}</p>
        <input type="password" id="rp" inputmode="numeric" maxlength="4" autocomplete="off" class="pinin" aria-label="PIN">
        <div class="status err" id="rpe"></div>
        <div class="row between"><button class="btn g sm" id="rpf">PIN vergessen?</button><span class="row"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="rpok">Entsperren</button></span></div>`);
      const inp = m.querySelector('#rp'), er = m.querySelector('#rpe');
      const go = async () => {
        if (!/^\d{4,12}$/.test(inp.value)) return er.textContent = 'Bitte die PIN eingeben.';
        er.textContent = 'Einen Moment …';
        try { await C.unlock(inp.value); m.remove(); updLock(); fin(true); }
        catch (e) { inp.value = ''; er.textContent = e.wait ? `Zu viele Fehlversuche. Bitte ${Math.ceil(e.wait / 60000)} Min. warten.` : e.message === 'pin' ? `Falsche PIN (${e.fails}. Versuch).` : 'Fehler: ' + e.message; }
      };
      m.querySelector('#rpok').onclick = go;
      inp.addEventListener('input', () => { if (inp.value.length === 4) go(); });
      m.querySelector('#rpf').onclick = async () => { m.remove(); fin(await resetPinDialog()); };
      new MutationObserver((_, o) => { if (!m.isConnected) { o.disconnect(); fin(false); } }).observe(document.body, { childList: true });
      setTimeout(() => inp.focus(), 50);
    });
  }
  function resetPinDialog() {
    return new Promise(res => {
      const m = modal(`<h2>Neue PIN festlegen</h2><p class="m0">Laufende Einsätze und Einsätze, die noch auf den Upload warten, bleiben erhalten. Einsätze, die schon in OneDrive liegen, werden vom iPad entfernt – sie sind in OneDrive weiterhin vorhanden.</p>
        <div class="fg"><label>Neue PIN<input type="password" inputmode="numeric" maxlength="4" id="n1"></label><label>Wiederholen<input type="password" inputmode="numeric" maxlength="4" id="n2"></label></div>
        <div class="status err" id="ne"></div><div class="row end"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="nok">PIN festlegen</button></div>`);
      let ok = false;
      new MutationObserver((_, o) => { if (!m.isConnected) { o.disconnect(); res(ok); } }).observe(document.body, { childList: true });
      m.querySelector('#nok').onclick = async () => {
        const a = m.querySelector('#n1').value, b = m.querySelector('#n2').value, ne = m.querySelector('#ne');
        if (!/^\d{4}$/.test(a)) return ne.textContent = 'Die PIN muss genau 4 Ziffern haben.'; if (a !== b) return ne.textContent = 'Die PINs stimmen nicht überein.';
        ne.textContent = 'Einen Moment …'; await C.resetPin(a); ok = true; m.remove(); updLock(); toast('Neue PIN festgelegt.');
      };
    });
  }
  const updLock = () => { $('#lockb').hidden = !C.unlocked(); };
  $('#lockb').onclick = () => { C.lock(); updLock(); if (view.name === 'einsatz' && cur && cur.e.status === 'hochgeladen') view = { name: 'home' }; render(); toast('PIN-Bereich gesperrt.'); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (C.unlocked() && hiddenAt && Date.now() - hiddenAt > (st.lockMin || 5) * 60e3 && !Object.keys(busy).length) $('#lockb').click();
  });

  async function startApp() {
    updLock();
    if (pending) {
      const p = pending; pending = null;
      if (p.error) toast('Anmeldung: ' + p.error, 6000);
      else { try { await Cloud.redeem(p.code, p.verifier); toast('Bei OneDrive angemeldet.'); } catch (e) { toast('Anmeldung fehlgeschlagen: ' + e.message, 6000); } }
    }
    await housekeeping();
    if (LK && lkId) await openLinked();
    await render();
    runQueue();
    // Schnittstelle für die Lagekarte: Einstellungen, Abschließen und ZIP aus dem Menü der Gesamt-App
    if (LK) {
      window.EDEmbed = {
        settings: async () => { if (await requirePin('Die Einstellungen der Dokumentation sind mit der PIN geschützt.')) settings(); },
        close: async () => {
          if (lkId && (view.name !== 'einsatz')) { await openLinked(); await render(); }
          const b = document.querySelector('#close');
          if (b) { b.click(); return true; }
          // Schon in der Doku abgeschlossen: Lagekarte trotzdem als abgeschlossen markieren
          if (LK.onClosed) LK.onClosed(lkId);
          return false;
        },
        zip: async () => { if (lkId && view.name !== 'einsatz') { await openLinked(); await render(); } if (view.name === 'einsatz') return zipEinsatz(view.id); },
        status: async () => { const e = view.name === 'einsatz' ? await Repo.einsatz(view.id) : null; return { status: e?.status, cloud: Cloud.ready() ? (await Cloud.status()).in : null }; },
      };
      LK.dokuReady && LK.dokuReady();
    }
  }
  // Zum Einsatz der Lagekarte gehörenden Doku-Einsatz öffnen bzw. anlegen (Daten aus Lagekarte und Alarmfax)
  async function openLinked() {
    let e = (await Repo.einsaetze()).find(x => x.lk === lkId && !x.locked);
    // Abgeschlossener und bereits in OneDrive versiegelter Einsatz: keinen neuen anlegen
    if (!e && LK.einsatz && LK.einsatz()?.closed) { view = { name: 'home' }; return; }
    if (!e) {
      const info = (LK.einsatz && LK.einsatz()) || {}, fax = (LK.takeFax && LK.takeFax(lkId)) || {};
      e = { id: C.uid(), start: info.created || Date.now(), status: 'offen', lk: lkId };
      for (const [k] of FIELDS) { const v = fax[k] || info[k]; if (v) e[k] = v; }
      if (!e.alarm) e.alarm = fDT(e.start);
      await Repo.saveEinsatz(e);
    }
    view = { name: 'einsatz', id: e.id };
  }
  // Hochgeladene Einsätze nach eingestellter Frist vom iPad löschen
  async function housekeeping() {
    for (const e of await Repo.einsaetze()) if (e.status === 'hochgeladen' && e.upload && Date.now() - e.upload.at >= (st.keepDays || 0) * 864e5) await Repo.deleteEinsatz(e.id);
  }

  /* ---------- Ansichten ---------- */
  function stopViews() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; document.querySelectorAll('.ov').forEach(o => o.remove()); }
  // Fahrzeug dieses iPads: gemeinsam mit der Lagekarte (dort „Mein Fahrzeug“)
  function syncVehicle() {
    try {
      const lk = LK && LK.vehicle ? LK.vehicle() : (JSON.parse(localStorage.getItem('lk:prefs') || '{}').myVeh || {}).text;
      if (lk && lk !== st.fahrzeug) st.fahrzeug = lk;
      else if (!lk && st.fahrzeug && LK && LK.setVehicle) LK.setVehicle(st.fahrzeug);
    } catch (e) {}
  }
  async function render() {
    syncVehicle();
    urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
    $('#back').hidden = view.name === 'home';
    $('#hsub').textContent = st.fahrzeug ? 'Fahrzeug: ' + st.fahrzeug : 'Fahrzeug in den Einstellungen festlegen';
    await cloudChip();
    if (view.name === 'home') await renderHome(); else await renderEinsatz(view.id);
  }
  async function cloudChip() {
    const c = $('#cloud'); if (!Cloud.ready()) { c.hidden = true; return; }
    const s = await Cloud.status(); c.hidden = false;
    c.className = 'chip ' + (s.in ? 'ok' : 'no'); c.textContent = s.in ? `OneDrive bis ${new Date(s.until).toDateString() === new Date().toDateString() ? '' : 'morgen '}${fT(s.until)}` : 'OneDrive abgemeldet';
  }

  async function renderHome() {
    const list = (await Repo.einsaetze()).sort((a, b) => (a.status === 'offen' ? 0 : 1) - (b.status === 'offen' ? 0 : 1) || b.start - a.start);
    const cnt = await Promise.all(list.map(e => Repo.counts(e.id)));
    const waiting = list.filter(e => e.status === 'abgeschlossen').length;
    app.innerHTML = `${st.fahrzeug ? '' : '<div class="note"><b>Fahrzeugname fehlt.</b> Bitte unter Einstellungen festlegen – er steht im Ordnernamen.</div>'}
    ${Cloud.ready() ? '' : '<div class="note"><b>OneDrive ist noch nicht eingerichtet.</b> Einsätze bleiben verschlüsselt auf dem iPad, bis der Upload eingerichtet ist.</div>'}
    ${waiting ? `<div class="note"><b>${waiting} Einsatz${waiting > 1 ? 'e warten' : ' wartet'} auf den Upload.</b> ${(await Cloud.status()).in ? 'Wird hochgeladen, sobald Internet da ist.' : 'Bitte bei OneDrive anmelden.'}</div>` : ''}
    <div class="hero"><div><h2>Neuer Einsatz</h2><p>Ein Tipp legt den Einsatzordner an. Fotos und Tagebucheinträge werden sofort verschlüsselt gespeichert, die Einsatzdaten kommen beim Abschließen aus dem Alarmfax.</p></div><div class="row"><button class="btn p xl" id="neu">+ Neuer Einsatz</button><button class="btn g" id="neuu">+ Übung</button></div></div>
    <h3>Einsätze auf diesem iPad</h3>
    ${list.length ? `<ul class="list">${list.map((e, i) => `<li><button data-open="${esc(e.id)}" data-locked="${e.locked ? 1 : ''}"><span>${statusPill(e)}</span><span class="c">${cnt[i][0]} Fotos<br>${cnt[i][1]} Einträge</span><b>${e.locked ? '🔒 Einsatz vom ' + fD(e.start) : esc(title(e))}</b><span class="mut">${fDT(e.start)} Uhr${e.locked ? ' · nur mit PIN' : (e.ort ? ' · ' + esc(e.ort) : '') + (e.nr ? ' · Nr. ' + esc(e.nr) : '')}</span></button></li>`).join('')}</ul>`
      : '<div class="empty">Keine Einsätze auf diesem iPad. Hochgeladene Einsätze werden automatisch entfernt.</div>'}`;
    $('#neuu').onclick = async () => { const e = { id: C.uid(), start: Date.now(), status: 'offen', uebung: true }; await Repo.saveEinsatz(e); view = { name: 'einsatz', id: e.id }; render(); };
    $('#neu').onclick = async () => { const e = { id: C.uid(), start: Date.now(), status: 'offen' }; await Repo.saveEinsatz(e); view = { name: 'einsatz', id: e.id }; render(); };
    app.querySelectorAll('[data-open]').forEach(b => b.onclick = async () => { if (b.dataset.locked && !(await requirePin('Dieser Einsatz liegt bereits in OneDrive. Zum Öffnen auf dem iPad brauchst du die PIN.'))) return; view = { name: 'einsatz', id: b.dataset.open }; render(); });
  }

  async function renderEinsatz(id) {
    const e = await Repo.einsatz(id); if (!e) { view = { name: 'home' }; return renderHome(); }
    const fotos = await Repo.fotos(id), notes = await Repo.notizen(id);
    cur = { e, fotos, notes }; const open = e.status === 'offen';
    const data = FIELDS.filter(([k]) => e[k]);
    app.innerHTML = `<div class="ehead"><div>${statusPill(e)}<h2>${esc(title(e))}</h2><div class="mut">Beginn ${fDT(e.start)} Uhr${e.ende ? ' · Ende ' + fT(e.ende) + ' Uhr' : ''}<br>Ordner: ${esc(folderName(e))}</div></div>
      <div class="row">${open ? '<button class="btn p" id="close">Einsatz abschließen</button>' : ''}<button class="btn g" id="del">Löschen</button></div></div>
    <div class="cols"><div class="lcol"><section class="card"><div class="cardh"><h3>Fotos (${fotos.length})</h3>
      <label class="btn n">Foto aufnehmen<input type="file" accept="image/*" capture="environment" hidden id="cam"></label></div>
      <div class="grid" id="grid"></div></section></div>
    <aside>
      <section class="card"><h3>Einsatztagebuch</h3>
        <textarea id="nt" rows="3" class="mt" placeholder="Eintrag: Lagemeldung, Maßnahme, Funkspruch … tippen oder diktieren"></textarea>
        <input type="text" id="nb" class="mt" placeholder="Bemerkung (optional)" autocomplete="off">
        <p class="small mut m0 mt">Diktieren: Mikrofon-Taste auf der iPad-Tastatur.</p>
        <div class="row mt"><button class="btn n" id="nsave">Mit Uhrzeit speichern</button></div>
        <ol class="tl" id="tl"></ol></section>
      <section class="card"><div class="cardh m0"><h3>Einsatzdaten</h3><button class="btn sm" id="edit">Bearbeiten</button></div>
        ${data.length ? `<dl>${data.map(([k, l]) => `<dt>${l}</dt><dd>${esc(e[k])}</dd>`).join('')}</dl>` : '<p class="mut">Noch leer – wird beim Abschließen aus dem Alarmfax übernommen.</p>'}</section>
      <section class="card" id="upcard"></section>
    </aside></div>
    <section class="card mt" id="messcard"></section>`;
    renderGrid(); renderTL(); renderMess(); renderUpload();
    const take = async (ev, shot) => {
      const files = [...ev.target.files]; ev.target.value = ''; if (!files.length) return;
      busy.cam = 1; toast('Foto wird gespeichert …', 1500);
      try { let nr = (await Repo.fotos(id)).reduce((m, f) => Math.max(m, f.nr), 0); for (const file of files) { const { full, thumb } = await Media.prepare(file); await Repo.addFoto(id, ++nr, Date.now(), full, thumb, shot ? shot.k : '', shot ? shot.t : ''); } }
      catch (err) { toast('Foto konnte nicht gespeichert werden: ' + err.message, 6000); }
      delete busy.cam; render();
    };
    $('#cam').onchange = ev => take(ev, null);
    app.querySelectorAll('[data-shot]').forEach(i => i.onchange = ev => take(ev, SHOTS.find(s => s.k === i.dataset.shot)));
    $('#nsave').onclick = async () => { const t = $('#nt').value.trim(); if (!t) return toast('Erst einen Eintrag eingeben oder diktieren.'); cur.notes.push(await Repo.addNotiz(id, t, $('#nb').value.trim())); $('#nt').value = ''; $('#nb').value = ''; renderTL(); };
    $('#edit').onclick = () => dataDialog(false);
    if (open) $('#close').onclick = async () => {
      const miss = SHOTS.filter(s => s.req && !cur.fotos.some(f => f.tag === s.k));
      if (miss.length && !(await ask('Pflichtfoto fehlt', 'Trotzdem abschließen', `Es gibt noch kein Foto: ${miss.map(s => s.t).join(', ')}.`))) return;
      dataDialog(true);
    };
    $('#del').onclick = async () => {
      const sub = e.status === 'hochgeladen' ? 'Der Einsatz liegt bereits in OneDrive.' : 'Achtung: Dieser Einsatz ist noch nicht in OneDrive!';
      if (!(await ask('Einsatz vom iPad löschen?', 'Endgültig löschen', sub))) return;
      if (!(await requirePin('Zum Löschen eines Einsatzes brauchst du die PIN.'))) return;
      await Repo.deleteEinsatz(id); view = { name: 'home' }; render();
    };
  }

  async function renderGrid() {
    const g = $('#grid'), sh = SHOTS[0], has = cur.fotos.some(f => f.tag === sh.k);
    g.innerHTML = (has ? '' : `<label class="ph shotph"><input type="file" accept="image/*" capture="environment" hidden data-shot="${sh.k}"><span class="pic">${PICTO}</span><span class="pm"><b>${esc(sh.t)} fotografieren</b> <span class="pill">Pflicht</span><span class="small mut">${esc(sh.h)}</span></span></label>`)
      + cur.fotos.map(f => `<article class="ph" data-id="${esc(f.id)}"><button class="thumb" data-a="big" aria-label="Foto ${f.nr} groß anzeigen"><img alt=""><span class="nr">${p3(f.nr)}</span>${f.tag === sh.k ? `<span class="tagb" title="${esc(sh.t)}">${PICTO}</span>` : ''}</button>
      <div class="pm"><small class="mut">${fDT(f.ts)} Uhr</small><textarea rows="2" placeholder="Kommentar zum Foto …">${esc(f.kommentar)}</textarea><div class="row"><button class="btn sm g" data-a="delf">Löschen</button></div></div></article>`).join('');
    for (const el of g.querySelectorAll('article.ph')) {
      const f = cur.fotos.find(x => x.id === el.dataset.id), ta = el.querySelector('textarea'); let tm;
      ta.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { f.kommentar = ta.value; Repo.saveFotoMeta(f); }, 400); });
      el.querySelector('[data-a=big]').onclick = async () => modal(`<img src="${url(await Repo.full(f.id))}" alt="Foto ${f.nr}"><div class="row between"><b>Foto ${p3(f.nr)} · ${fDT(f.ts)} Uhr</b><button class="btn" data-x>Schließen</button></div>${f.kommentar ? `<p class="m0">${esc(f.kommentar)}</p>` : ''}`, 'big');
      el.querySelector('[data-a=delf]').onclick = async () => { if (!(await ask(`Foto ${p3(f.nr)} löschen?`, 'Löschen'))) return; await DB.del('fotos', f.id); render(); };
    }
    for (const el of g.querySelectorAll('article.ph')) { try { el.querySelector('img').src = url(await Repo.thumb(el.dataset.id)); } catch (e) {} }
  }
  function renderTL() {
    const tl = $('#tl');
    cur.notes.sort((a, b) => a.ts - b.ts);
    tl.innerHTML = cur.notes.length ? cur.notes.slice().reverse().map(n => `<li><time>${fT(n.ts)}</time><p>${esc(n.text)}${n.bemerkung ? `<br><span class="small mut">Bemerkung: ${esc(n.bemerkung)}</span>` : ''}${n.erfasst ? `<br><span class="small mut">nachgetragen, erfasst ${fT(n.erfasst)} Uhr</span>` : ''}<br><button class="lnk" data-t="${esc(n.id)}">Uhrzeit ändern</button></p><button class="x" data-n="${esc(n.id)}" aria-label="Eintrag löschen">✕</button></li>`).join('') : '<li class="mut">Noch keine Einträge. Jeder Eintrag bekommt beim Speichern Datum und Uhrzeit.</li>';
    tl.querySelectorAll('[data-t]').forEach(b => b.onclick = () => timeDialog(cur.notes.find(n => n.id === b.dataset.t)));
    tl.querySelectorAll('[data-n]').forEach(b => b.onclick = async () => { if (!(await ask('Eintrag löschen?', 'Löschen'))) return; await DB.del('notizen', b.dataset.n); cur.notes = cur.notes.filter(n => n.id !== b.dataset.n); renderTL(); });
  }

  /* ---------- Messprotokoll Mehrgasmessgerät ---------- */
  const num = v => { const x = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(x) ? x : null; };
  const fmtN = v => v == null ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: 2 });
  const lim = () => ({ ...DEF_LIM, ...(st.lim || {}) });
  const level = (k, v) => { const L = lim(); if (v == null) return 0; if (k === 'o2') return (L.o2min != null && v < L.o2min) || (L.o2max != null && v > L.o2max) ? 2 : 0; return L[k + 'A2'] != null && v >= L[k + 'A2'] ? 2 : L[k + 'A1'] != null && v >= L[k + 'A1'] ? 1 : 0; };
  const alarmText = v => GASE.map(g => { const l = level(g.k, v[g.k]); return l ? `${g.n} ${g.k === 'o2' ? 'außerhalb Grenzwert' : 'A' + l}` : ''; }).filter(Boolean).join(', ');
  // Im Einsatztagebuch steht nur ein Eintrag „Letzte Messung“, der mit jeder Messung mitwandert
  async function syncLastNote() {
    const e = cur.e, M = e.mess, last = M.list[M.list.length - 1];
    let n = M.lastNote && cur.notes.find(x => x.id === M.lastNote);
    if (!last) { if (M.lastNote) { await DB.del('notizen', M.lastNote); cur.notes = cur.notes.filter(x => x.id !== M.lastNote); M.lastNote = null; } return; }
    if (!n) { n = await Repo.addNotiz(e.id, ''); cur.notes.push(n); M.lastNote = n.id; }
    n.ts = last.ts; n.text = `Letzte Messung (Messprotokoll Mehrgasmessgerät): ${last.ort}`; n.bemerkung = `${M.list.length} Messung${M.list.length > 1 ? 'en' : ''} – Werte im separaten Messprotokoll`;
    await Repo.saveNotiz(e.id, n);
  }
  async function renderMess() {
    const c = $('#messcard'), e = cur.e; if (!c) return;
    if (!e.mess) {
      c.innerHTML = `<div class="cardh m0"><h3>Messprotokoll</h3><button class="btn n" id="mnew">Messprotokoll anlegen</button></div><p class="small mut m0 mt">Für Messungen mit dem Mehrgasmessgerät (O2, CO, H2S, Ex). Wird als eigene PDF-Datei abgelegt.</p>`;
      $('#mnew').onclick = async () => {
        const n = await Repo.addNotiz(e.id, 'Messprotokoll Mehrgasmessgerät begonnen', 'Messwerte im separaten Messprotokoll'); cur.notes.push(n);
        e.mess = { geraet: st.messGeraet || '', nr: st.messNr || '', test: '', messender: '', list: [], startNote: n.id, lastNote: null }; await Repo.saveEinsatz(e); renderTL(); renderMess();
      };
      return;
    }
    const M = e.mess, L = lim(), orte = [...new Set(M.list.slice().reverse().map(r => r.ort))];
    // Räume aus dem Grundriss der Lagekarte (nur wenn die Doku dort geöffnet ist)
    let rooms = []; try { rooms = (LK && LK.rooms ? LK.rooms() : []).map(r => ({ ort: `${r.label || r.nr} (${r.floor})`, search: r.search })); } catch (err) {}
    c.innerHTML = `<div class="cardh"><h3>Messprotokoll</h3><span class="small mut">Mehrgasmessgerät</span></div>
      <div class="fg">
        <label>Gerät<input type="text" id="mg" value="${esc(M.geraet)}" placeholder="z. B. Dräger X-am 2500"></label>
        <label>Gerätenummer<input type="text" id="mn" value="${esc(M.nr)}"></label>
        <label>Anzeigetest (Bump-Test)<input type="text" id="mt" value="${esc(M.test)}" placeholder="z. B. heute 21:05, bestanden"></label>
        <label>Messender<input type="text" id="mm" value="${esc(M.messender)}" placeholder="Name"></label>
      </div>
      <div class="step mt"><b>Messung erfassen</b>
        <div class="fg">${orte.length ? `<label class="w">Bereits gemessen an<select id="mos"><option value="">– Messort wählen –</option>${orte.map(o => `<option>${esc(o)}</option>`).join('')}</select></label>` : ''}
        ${rooms.length ? `<label class="w">Raum aus dem Grundriss<select id="mraum"><option value="">– Raum wählen –</option>${rooms.map(r => `<option value="${esc(r.ort)}">${esc(r.ort)}${r.search ? ' · ' + ['', '1× durchsucht', '2× durchsucht'][r.search] : ''}</option>`).join('')}</select></label>` : ''}
        <label class="w">Messort<input type="text" id="mo" list="mol" autocomplete="off" placeholder="z. B. Keller, Treppenraum EG, Eingang"><datalist id="mol">${[...new Set([...orte, ...rooms.map(r => r.ort)])].map(o => `<option value="${esc(o)}">`).join('')}</datalist></label>
        <div class="gasrow">${GASE.map(g => `<label><span>${g.n} <span class="mut small">${g.u}</span></span><input type="text" inputmode="decimal" id="mv_${g.k}" autocomplete="off"></label>`).join('')}</div>
        <label class="w">Bemerkung<input type="text" id="mb" placeholder="optional"></label></div>
        <div class="row"><button class="btn n" id="msave">Messung mit Uhrzeit speichern</button><span class="small mut">Ins Einsatztagebuch kommen nur Beginn und letzte Messung.</span></div></div>
      ${M.list.length ? `<div class="scroll mt"><table class="mtab"><thead><tr><th>Nr.</th><th>Zeit</th><th>Messort</th>${GASE.map(g => `<th>${g.n}<br><span class="mut">${g.u}</span></th>`).join('')}<th>Bemerkung</th><th></th></tr></thead><tbody>
        ${M.list.map((r, i) => `<tr><td>${i + 1}</td><td>${fT(r.ts)}</td><td>${esc(r.ort)}</td>${GASE.map(g => `<td class="lv${level(g.k, r.v[g.k])}">${fmtN(r.v[g.k])}</td>`).join('')}<td>${esc(r.bem)}</td><td><button class="x" data-m="${esc(r.id)}" aria-label="Messung löschen">✕</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="small mut">Noch keine Messungen.</p>'}
      <p class="small mut m0 mt">Alarmschwellen: O2 &lt; ${fmtN(L.o2min)} bzw. &gt; ${fmtN(L.o2max)} Vol-% · CO A1 ${fmtN(L.coA1)} / A2 ${fmtN(L.coA2)} ppm · H2S A1 ${fmtN(L.h2sA1)} / A2 ${fmtN(L.h2sA2)} ppm · Ex A1 ${fmtN(L.exA1)} / A2 ${fmtN(L.exA2)} %UEG (Einstellungen). Gelb = A1, Rot = A2.</p>`;
    if ($('#mraum')) $('#mraum').onchange = ev => { if (ev.target.value) { $('#mo').value = ev.target.value; $('#mv_o2').focus(); } };
    if ($('#mos')) $('#mos').onchange = ev => { if (ev.target.value) { $('#mo').value = ev.target.value; $('#mv_o2').focus(); } };
    for (const [id, k] of [['#mg', 'geraet'], ['#mn', 'nr'], ['#mt', 'test'], ['#mm', 'messender']]) $(id).onchange = async ev => { M[k] = ev.target.value.trim(); await Repo.saveEinsatz(e); };
    $('#msave').onclick = async () => {
      const v = {}; let any = false; for (const g of GASE) { v[g.k] = num($('#mv_' + g.k).value); if (v[g.k] != null) any = true; }
      const ort = $('#mo').value.trim(); if (!any) return toast('Bitte mindestens einen Messwert eintragen.'); if (!ort) return toast('Bitte den Messort angeben.');
      const bem = $('#mb').value.trim(), al = alarmText(v);
      const txt = `Messung ${ort}: ` + GASE.filter(g => v[g.k] != null).map(g => `${g.n} ${fmtN(v[g.k])} ${g.u}`).join(' · ');
      M.list.push({ id: C.uid(), ts: Date.now(), ort, v, bem }); await syncLastNote(); await Repo.saveEinsatz(e);
      renderTL(); renderMess(); if (al) toast('Achtung: ' + al, 6000);
    };
    c.querySelectorAll('[data-m]').forEach(b => b.onclick = async () => {
      if (!(await ask('Messung löschen?', 'Löschen'))) return;
      M.list = M.list.filter(x => x.id !== b.dataset.m);
      await syncLastNote(); await Repo.saveEinsatz(e); renderTL(); renderMess();
    });
  }

  const localInput = t => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  function timeDialog(n) {
    const m = modal(`<h2>Uhrzeit ändern</h2><p class="m0">${esc(n.text)}</p>
      <div class="fg"><label class="w">Tatsächlicher Zeitpunkt<input type="datetime-local" id="tts" value="${localInput(n.ts)}"></label></div>
      <p class="small mut m0">Der Eintrag wird im Einsatztagebuch als „nachgetragen“ gekennzeichnet. Die ursprüngliche Erfassungszeit (${fT(n.erfasst || n.ts)} Uhr) bleibt vermerkt.</p>
      <div class="status err" id="tte"></div><div class="row end"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="tok">Übernehmen</button></div>`);
    m.querySelector('#tok').onclick = async () => {
      const v = m.querySelector('#tts').value, t = v ? new Date(v).getTime() : NaN;
      if (!isFinite(t)) return m.querySelector('#tte').textContent = 'Bitte Datum und Uhrzeit angeben.';
      if (t > Date.now() + 60e3) return m.querySelector('#tte').textContent = 'Der Zeitpunkt darf nicht in der Zukunft liegen.';
      if (!n.erfasst) n.erfasst = n.ts;
      n.ts = t; await Repo.saveNotiz(cur.e.id, n); m.remove(); renderTL();
    };
  }

  /* ---------- Unterschrift ---------- */
  function signPad(cv) {
    const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const x = cv.getContext('2d'); x.scale(dpr, dpr); x.lineWidth = 2.4; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#0f1c2e';
    let draw = false, ink = false, last = null;
    const pos = ev => { const b = cv.getBoundingClientRect(); return [ev.clientX - b.left, ev.clientY - b.top]; };
    cv.addEventListener('pointerdown', ev => { draw = true; last = pos(ev); cv.setPointerCapture(ev.pointerId); ev.preventDefault(); });
    cv.addEventListener('pointermove', ev => { if (!draw) return; const p = pos(ev); x.beginPath(); x.moveTo(...last); x.lineTo(...p); x.stroke(); last = p; ink = true; ev.preventDefault(); });
    const up = () => { draw = false; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    return { clear: () => { x.clearRect(0, 0, cv.width, cv.height); ink = false; }, png: () => ink ? cv.toDataURL('image/png') : null };
  }

  /* ---------- Einsatzdaten + Alarmfax (lokal per „Text scannen“) ---------- */
  function dataDialog(closing) {
    const e = cur.e;
    const m = modal(`<h2>${closing ? 'Einsatz abschließen' : 'Einsatzdaten'}</h2>
      ${closing ? `<div class="step"><b>1. Alarmfax einlesen</b>
        <p class="small m0"><b>Weg A:</b> Ins Feld tippen → „Text scannen“ → Kamera aufs Fax → „Einfügen“.<br><b>Weg B</b> (falls sich die Kamera nicht öffnet): „Fax fotografieren“ → im Foto lange auf den Text drücken → „Alles auswählen“ → „Kopieren“ → ins Feld tippen → „Einfügen“.</p>
        <div class="row"><label class="btn">Fax fotografieren<input type="file" accept="image/*" capture="environment" hidden id="faxcam"></label><button class="btn g sm" id="faxclr" hidden>Foto entfernen</button></div>
        <img id="faximg" alt="Alarmfax – lange auf den Text drücken zum Kopieren" hidden>
        <textarea id="faxt" rows="4" placeholder="Hier den Faxtext scannen …" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
        <div class="row"><button class="btn n" id="faxgo">Daten übernehmen</button><span class="small mut" id="faxst">Der Text wird nur auf diesem iPad ausgewertet und nicht gespeichert.</span></div></div>
        <b>2. Daten prüfen</b>` : ''}
      <form class="fg" id="ef">${FIELDS.map(([k, l, w]) => `<label class="${w || ''}">${l}${k === 'bemerkung' ? `<textarea name="${k}" rows="3">${esc(e[k])}</textarea>` : `<input type="text" name="${k}" value="${esc(e[k])}" autocomplete="off">`}</label>`).join('')}</form>
      ${closing ? `<b>3. Unterschriften</b><p class="small mut m0">Einsatzleiter und Tagebuchführer bestätigen das Einsatztagebuch auf Richtigkeit. Mit dem Finger unterschreiben.</p>
      <div class="sigs">${[['el', 'Einsatzleiter'], ['etb', 'Tagebuchführer']].map(([k, l]) => `<div class="sig"><label class="small"><b>${l}</b><input type="text" id="sn_${k}" placeholder="Name" autocomplete="off"></label><canvas id="sc_${k}" aria-label="Unterschrift ${l}"></canvas><button class="btn g sm" data-clr="${k}">Unterschrift löschen</button></div>`).join('')}</div>` : ''}
      <div class="row end"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="ok">${closing ? 'Abschließen und hochladen' : 'Speichern'}</button></div>`);
    const pads = {};
    if (closing) requestAnimationFrame(() => { for (const k of ['el', 'etb']) { pads[k] = signPad(m.querySelector('#sc_' + k)); m.querySelector(`[data-clr=${k}]`).onclick = () => pads[k].clear(); } });
    const form = m.querySelector('#ef');
    form.addEventListener('submit', ev => ev.preventDefault());
    // Fax-Foto nur zur Anzeige (Live Text), wird nicht gespeichert
    let faxUrl = null;
    const clearFax = () => { if (faxUrl) URL.revokeObjectURL(faxUrl); faxUrl = null; const i = m.querySelector('#faximg'); if (i) { i.removeAttribute('src'); i.hidden = true; m.querySelector('#faxclr').hidden = true; } };
    new MutationObserver((_, o) => { if (!m.isConnected) { clearFax(); o.disconnect(); } }).observe(document.body, { childList: true });
    if (closing) {
      m.querySelector('#faxcam').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; clearFax();
        // In der Lagekarte: Fax direkt per Texterkennung auslesen (offline, auf dem iPad)
        if (LK && LK.readFax) {
          const stx = m.querySelector('#faxst'); stx.textContent = 'Fax wird gelesen…';
          try { const r = await LK.readFax(f); let n = 0; for (const [k] of FIELDS) if (r[k]) { form.elements[k].value = r[k]; n++; } if (!form.elements.alarm.value) form.elements.alarm.value = fDT(e.start); stx.textContent = n ? `${n} Felder aus dem Foto übernommen – bitte prüfen.` : 'Nichts erkannt – Fax gerade und formatfüllend fotografieren.'; if (n) return; }
          catch (err) { stx.textContent = 'Texterkennung fehlgeschlagen: ' + err.message; }
        } faxUrl = URL.createObjectURL(f); const i = m.querySelector('#faximg'); i.src = faxUrl; i.hidden = false; m.querySelector('#faxclr').hidden = false; };
      m.querySelector('#faxclr').onclick = clearFax;
    }
    if (closing) m.querySelector('#faxgo').onclick = () => {
      const r = parseFax(m.querySelector('#faxt').value); let n = 0;
      for (const [k] of FIELDS) if (r[k]) { form.elements[k].value = r[k]; n++; }
      if (!form.elements.alarm.value) form.elements.alarm.value = fDT(e.start);
      m.querySelector('#faxt').value = ''; if (n) clearFax();
      m.querySelector('#faxst').textContent = n ? `${n} Felder übernommen – bitte prüfen.` : 'Nichts erkannt – bitte erneut scannen oder von Hand ausfüllen.';
    };
    m.querySelector('#ok').onclick = async () => {
      for (const [k] of FIELDS) e[k] = form.elements[k].value.trim();
      if (closing) {
        const sig = {}; for (const k of ['el', 'etb']) { const png = pads[k] && pads[k].png(), name = m.querySelector('#sn_' + k).value.trim(); if (png || name) sig[k] = { name, png }; }
        if (!sig.el || !sig.etb) { if (!(await ask('Unterschriften unvollständig', 'Trotzdem abschließen', 'Im Einsatztagebuch bleibt dann ein leeres Unterschriftenfeld zum späteren Unterschreiben auf Papier.'))) return; }
        e.sig = sig; e.status = 'abgeschlossen'; e.ende = Date.now();
        // Lage aus der Lagekarte ins Einsatztagebuch übernehmen (Lagekarte, Grundriss, Funkskizze, Stärke, Wetter)
        if (LK && LK.report && e.lk) { const okb = m.querySelector('#ok'); okb.disabled = true; okb.textContent = 'Lage wird übernommen …'; try { e.lage = await LK.report(); } catch (err) { toast('Lagekarte konnte nicht übernommen werden: ' + err.message, 5000); } }
      }
      await Repo.saveEinsatz(e); m.remove(); await render();
      if (closing && LK && LK.onClosed && e.lk) LK.onClosed(e.lk);
      if (closing) runQueue();
    };
  }

  /* ---------- Upload ---------- */
  async function renderUpload() {
    const c = $('#upcard'); if (!c) return; const e = cur.e, s = await Cloud.status();
    let body;
    if (e.status === 'offen') body = '<p class="mut m0">Nach dem Abschließen wird der Einsatzordner automatisch in OneDrive hochgeladen: Fotos mit Wasserzeichen und Kommentar, Einsatztagebuch als PDF.</p>';
    else if (e.status === 'hochgeladen') body = `<p class="m0"><b>In OneDrive gespeichert</b> am ${fDT(e.upload.at)} Uhr.</p><p class="mut small">Ordner: ${esc(cfg().folder)}/${esc(folderName(e))}</p><button class="btn" id="dellocal">Jetzt vom iPad löschen</button>`;
    else if (!Cloud.ready()) body = '<p class="m0">OneDrive ist noch nicht eingerichtet (Einstellungen).</p>';
    else if (!s.in) body = '<p class="m0">Für den Upload bitte bei OneDrive anmelden.</p><button class="btn p mt" id="login">Bei OneDrive anmelden</button>';
    else body = `<p class="m0 mut">Ziel: ${esc(cfg().folder)}/${esc(folderName(e))}</p><button class="btn p mt" id="upnow" ${busy[e.id] ? 'disabled' : ''}>Jetzt hochladen</button>`;
    if (!e.locked) body += `<div class="row mt"><button class="btn" id="zipnow" ${busy['zip' + e.id] ? 'disabled' : ''}>${e.status === 'offen' ? 'Zwischenstand als ZIP speichern' : 'Einsatzordner als ZIP speichern'}</button></div><p class="small mut m0">Gleicher Ordner wie in OneDrive (Fotos mit Wasserzeichen, Einsatztagebuch, Messprotokoll) – zum Speichern auf dem iPad, z. B. in „Dateien“.</p>`;
    c.innerHTML = `<h3>OneDrive</h3><div class="mt">${body}</div><div class="bar" ${busy[e.id] ? '' : 'hidden'}><i id="upbar"></i></div><div class="status" id="upst"></div>${e.upload && e.upload.error && e.status !== 'hochgeladen' ? `<div class="status err">Letzter Versuch: ${esc(e.upload.error)}</div>` : ''}`;
    if ($('#login')) $('#login').onclick = () => Cloud.login();
    if ($('#upnow')) $('#upnow').onclick = () => uploadEinsatz(e.id);
    if ($('#zipnow')) $('#zipnow').onclick = () => zipEinsatz(e.id);
    if ($('#dellocal')) $('#dellocal').onclick = async () => { await Repo.deleteEinsatz(e.id); view = { name: 'home' }; render(); };
  }
  const prog = (id, txt, frac) => { if (!cur || cur.e.id !== id) return; const s = $('#upst'), b = $('#upbar'); if (s) s.textContent = txt; if (b) { b.parentNode.hidden = false; b.style.width = Math.round(frac * 100) + '%'; } };
  async function runQueue() {
    if (!Cloud.ready() || !navigator.onLine) return;
    if (!(await Cloud.status()).in) return;
    for (const e of await Repo.einsaetze()) if (e.status === 'abgeschlossen' && !busy[e.id]) await uploadEinsatz(e.id);
  }
  window.addEventListener('online', runQueue);

  // Einsatzordner als ZIP auf dem Gerät speichern (Inhalt wie beim OneDrive-Upload)
  async function zipEinsatz(id) {
    const key = 'zip' + id; if (busy[key]) return; busy[key] = 1;
    try {
      const e = await Repo.einsatz(id), fotos = await Repo.fotos(id), notes = await Repo.notizen(id);
      if (cur && cur.e.id === id && e.status === 'offen' && e.lk && LK && LK.report) { prog(id, 'Lage aus der Lagekarte wird übernommen …', 0); try { e.lage = await LK.report(); } catch (err) {} }
      const root = folderName(e), files = [], pdfImgs = {}, total = fotos.length + 2; let step = 0;
      for (const f of fotos) {
        prog(id, `Foto ${f.nr} von ${fotos.length} wird vorbereitet …`, step++ / total);
        const info = { nr: e.nr, fotoNr: f.nr, ts: f.ts, kommentar: f.kommentar, fahrzeug: st.fahrzeug, uebung: e.uebung }, full = await Repo.full(f.id);
        pdfImgs[f.id] = await Media.watermark(full, info, logoImg, 1400, .78);
        files.push({ name: `${root}/Fotos/${filePrefix(e)}_Foto_${p3(f.nr)}.jpg`, blob: await Media.withExif(await Media.watermark(full, info, logoImg), info) });
      }
      prog(id, 'Einsatztagebuch (PDF) wird erstellt …', step++ / total);
      const settings = { ...st, wehr: WEHR, lim: lim(), gase: GASE }, logoPng = await (await fetch(LOGO)).arrayBuffer();
      files.push({ name: `${root}/${filePrefix(e)}_Einsatztagebuch.pdf`, blob: await Media.report({ e, fotos, notes, settings, logoPng, images: pdfImgs }) });
      if (e.mess && e.mess.list.length) files.push({ name: `${root}/${filePrefix(e)}_Messprotokoll.pdf`, blob: await Media.report({ e, fotos: [], notes: [], settings, logoPng, images: {}, mode: 'mess' }) });
      prog(id, 'ZIP wird erstellt …', step / total);
      const zip = await Media.zip(files), fname = `${clean(root.split('/').filter(Boolean).slice(-2).join('_'))}.zip`;
      const file = new File([zip], fname, { type: 'application/zip' });
      prog(id, 'Fertig.', 1);
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: fname }); } catch (err) { if (err.name !== 'AbortError') throw err; } }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = fname; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    } catch (err) { toast('ZIP konnte nicht erstellt werden: ' + err.message, 6000); }
    finally { delete busy[key]; if (cur && cur.e.id === id) renderUpload(); }
  }

  async function uploadEinsatz(id) {
    if (busy[id]) return; busy[id] = 1;
    let e = await Repo.einsatz(id);
    try {
      if (cur && cur.e.id === id) renderUpload();
      const folder = folderName(e), fotos = await Repo.fotos(id), notes = await Repo.notizen(id);
      e.upload = { ...(e.upload || {}), done: (e.upload && e.upload.done) || {} }; delete e.upload.error;
      const total = fotos.length * 2 + 1; let step = 0;
      const pdfImgs = {};
      for (const f of fotos) {
        const name = `Fotos/${filePrefix(e)}_Foto_${p3(f.nr)}.jpg`, info = { nr: e.nr, fotoNr: f.nr, ts: f.ts, kommentar: f.kommentar, fahrzeug: st.fahrzeug, uebung: e.uebung };
        const full = await Repo.full(f.id);
        prog(id, `Foto ${f.nr} von ${fotos.length} wird vorbereitet …`, step++ / total);
        pdfImgs[f.id] = await Media.watermark(full, info, logoImg, 1400, .78);
        if (!e.upload.done[name]) {
          const jpg = await Media.withExif(await Media.watermark(full, info, logoImg), info);
          prog(id, `Foto ${f.nr} von ${fotos.length} wird hochgeladen …`, step / total);
          await Cloud.upload(folder, name, jpg); e.upload.done[name] = jpg.size; await Repo.saveEinsatz(e);
        }
        step++;
      }
      prog(id, 'Einsatztagebuch (PDF) wird erstellt …', step++ / total);
      const pdf = await Media.report({ e, fotos, notes, settings: { ...st, wehr: WEHR, lim: lim(), gase: GASE }, logoPng: await (await fetch(LOGO)).arrayBuffer(), images: pdfImgs });
      const pdfName = `${filePrefix(e)}_Einsatztagebuch.pdf`;
      await Cloud.upload(folder, pdfName, pdf); e.upload.done[pdfName] = pdf.size;
      if (e.mess && e.mess.list.length) {
        const mp = await Media.report({ e, fotos: [], notes: [], settings: { ...st, wehr: WEHR, lim: lim(), gase: GASE }, logoPng: await (await fetch(LOGO)).arrayBuffer(), images: {}, mode: 'mess' });
        const mpName = `${filePrefix(e)}_Messprotokoll.pdf`; await Cloud.upload(folder, mpName, mp); e.upload.done[mpName] = mp.size;
      }
      // Gegenprüfung: Liegt alles vollständig in OneDrive?
      prog(id, 'Upload wird geprüft …', step / total);
      const top = await Cloud.list(folder), pics = fotos.length ? await Cloud.list(folder + '/Fotos') : {};
      const missing = Object.entries(e.upload.done).filter(([n, size]) => { const got = n.startsWith('Fotos/') ? pics[n.slice(6)] : top[n]; return got !== size; });
      if (missing.length) throw new Error(`${missing.length} Datei(en) nicht vollständig in OneDrive`);
      e.status = 'hochgeladen'; e.upload.at = Date.now();
      await Repo.saveEinsatz(e); prog(id, 'Fertig.', 1);
      if (!st.keepDays) { await Repo.deleteEinsatz(id); toast('Einsatz liegt vollständig in OneDrive und wurde vom iPad gelöscht.', 6000); if (cur && cur.e.id === id) view = { name: 'home' }; }
      else { await Repo.sealAway(id); toast('Einsatz liegt vollständig in OneDrive. Auf dem iPad ist er ab jetzt nur noch mit PIN zu öffnen.', 6000); if (cur && cur.e.id === id && !C.unlocked()) view = { name: 'home' }; }
    } catch (err) {
      console.error(err); e.upload = { ...(e.upload || {}), error: err.auth ? 'Anmeldung abgelaufen – bitte neu anmelden.' : err.message };
      try { await Repo.saveEinsatz(e); } catch (x) {}
      toast('Upload nicht abgeschlossen: ' + e.upload.error, 6000);
    } finally { delete busy[id]; render(); }
  }

  /* ---------- Einstellungen ---------- */
  async function settings() {
    const s = await Cloud.status(), c = cfg();
    const m = modal(`<h2>Einstellungen</h2>
      <div class="fg"><label class="w">Fahrzeug (Name dieses iPads)<input type="text" id="sfz" value="${esc(st.fahrzeug)}" placeholder="z. B. HLF 20"></label></div>
      <div class="step"><b>OneDrive</b>
        ${s.in ? `<span>Angemeldet als <b>${esc(s.name || '')}</b>, gültig bis ${fDT(s.until)} Uhr.</span>` : '<span class="mut">Nicht angemeldet.</span>'}
        <div class="fg"><label>Mandant (Tenant-ID oder Domain)<input type="text" id="sten" value="${esc(st.tenant)}" placeholder="${esc(CFG.tenant || 'z. B. ff-taufkirchen.de')}"></label>
        <label>Anwendungs-ID (Client-ID)<input type="text" id="scid" value="${esc(st.clientId)}" placeholder="${esc(CFG.clientId || '00000000-0000-…')}"></label>
        <label class="w">Zielordner in OneDrive<input type="text" id="sfo" value="${esc(st.folder)}" placeholder="${esc(CFG.folder || 'Einsatzdoku')}"></label></div>
        <div class="row">${s.in ? '<button class="btn" id="slogout">Abmelden</button>' : ''}<button class="btn n" id="slogin" ${c.tenant && c.clientId ? '' : 'disabled'}>${s.in ? 'Neu anmelden' : 'Anmelden'}</button></div></div>
      <div class="step"><b>Messprotokoll</b>
        <div class="fg"><label>Standard-Messgerät<input type="text" id="smg" value="${esc(st.messGeraet)}" placeholder="z. B. Dräger X-am 2500"></label><label>Gerätenummer<input type="text" id="smn" value="${esc(st.messNr)}"></label></div>
        <span class="small"><b>Alarmschwellen</b> – bitte mit den Einstellungen eures Geräts abgleichen. Leere Felder = keine Markierung.</span>
        <div class="fg lims">${[['o2min', 'O2 unten (Vol-%)'], ['o2max', 'O2 oben (Vol-%)'], ['coA1', 'CO A1 (ppm)'], ['coA2', 'CO A2 (ppm)'], ['h2sA1', 'H2S A1 (ppm)'], ['h2sA2', 'H2S A2 (ppm)'], ['exA1', 'Ex A1 (%UEG)'], ['exA2', 'Ex A2 (%UEG)']].map(([k, l]) => `<label>${l}<input type="text" inputmode="decimal" id="sl_${k}" value="${lim()[k] == null ? '' : String(lim()[k]).replace('.', ',')}"></label>`).join('')}</div></div>
      <div class="step"><b>Datenschutz</b>
        <div class="fg"><label>PIN-Bereich wieder sperren nach<select id="slk">${[2, 5, 10, 15].map(v => `<option value="${v}" ${st.lockMin == v ? 'selected' : ''}>${v} Min. im Hintergrund</option>`).join('')}</select></label>
        <label>Nach dem Upload vom iPad löschen<select id="skd">${[[0, 'sofort'], [1, 'nach 1 Tag'], [3, 'nach 3 Tagen'], [7, 'nach 7 Tagen']].map(([v, l]) => `<option value="${v}" ${st.keepDays == v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
        <div class="row"><button class="btn" id="spin">PIN ändern</button><button class="btn g" id="swipe">Alle Daten auf diesem iPad löschen</button></div></div>
      <div class="row end"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="ssv">Speichern</button></div>`);
    const q = s => m.querySelector(s);
    const collect = () => { Object.assign(st, { fahrzeug: q('#sfz').value.trim(), tenant: q('#sten').value.trim(), clientId: q('#scid').value.trim(), folder: q('#sfo').value.trim().replace(/^\/+|\/+$/g, ''), lockMin: +q('#slk').value, keepDays: +q('#skd').value, messGeraet: q('#smg').value.trim(), messNr: q('#smn').value.trim(), lim: Object.fromEntries(Object.keys(DEF_LIM).map(k => [k, num(q('#sl_' + k).value)])) }); };
    q('#ssv').onclick = async () => { collect(); await saveSettings(); m.remove(); render(); };
    q('#slogin').onclick = async () => { collect(); await saveSettings(); Cloud.login(); };
    if (q('#slogout')) q('#slogout').onclick = async () => { await Cloud.logout(); m.remove(); render(); };
    q('#spin').onclick = () => pinDialog();
    q('#swipe').onclick = async () => { if (!(await ask('Alle Daten auf diesem iPad löschen?', 'Alles löschen', 'Auch nicht hochgeladene Einsätze und die Anmeldung werden gelöscht.'))) return; await DB.wipe(); localStorage.clear(); location.reload(); };
  }
  function pinDialog() {
    const m = modal(`<h2>PIN ändern</h2><div class="fg"><label class="w">Aktuelle PIN<input type="password" inputmode="numeric" id="p0"></label><label>Neue PIN (4 Ziffern)<input type="password" inputmode="numeric" maxlength="4" id="p1"></label><label>Neue PIN wiederholen<input type="password" inputmode="numeric" maxlength="4" id="p2"></label></div><div class="status err" id="pe"></div><div class="row end"><button class="btn g" data-x>Abbrechen</button><button class="btn p" id="pok">Ändern</button></div>`);
    m.querySelector('#pok').onclick = async () => {
      const [a, b, c] = ['#p0', '#p1', '#p2'].map(s => m.querySelector(s).value.trim()), pe = m.querySelector('#pe');
      if (!/^\d{4}$/.test(b)) return pe.textContent = 'Die neue PIN muss genau 4 Ziffern haben.'; if (b !== c) return pe.textContent = 'Die neuen PINs stimmen nicht überein.';
      try { await C.changePin(a, b); m.remove(); toast('PIN geändert.'); } catch (e) { pe.textContent = 'Aktuelle PIN ist falsch.'; }
    };
  }
  $('#setb').onclick = async () => { if (await requirePin('Die Einstellungen sind mit der PIN geschützt.')) settings(); };
  $('#back').onclick = () => { view = { name: 'home' }; render(); };

  /* ---------- Start ---------- */
  // Offline-Fähigkeit übernimmt der Service Worker der Lagekarte (eine gemeinsame App)
  if (!LK) { const b = document.createElement('a'); b.className = 'btn'; b.href = '../'; b.textContent = '‹ Führungsassistent'; document.querySelector('header.top').prepend(b); }
  else document.body.classList.add('in-lk');
  (async () => {
    pending = Cloud.takeRedirect();
    await loadSettings();
    if (!(await C.hasVault())) await showLock();
    else { $('#lock').hidden = true; $('#appwrap').hidden = false; await startApp(); }
  })();
})();
