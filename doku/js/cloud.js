// OneDrive (Microsoft 365) – Anmeldung per OAuth 2.0 Code-Flow mit PKCE, Upload über Microsoft Graph.
// Keine Fremdbibliothek. Das Aktualisierungs-Token wird verschlüsselt im Tresor abgelegt.
(function () {
  const C = window.ED, CL = C.Cloud = {};
  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const SCOPE = 'openid profile offline_access Files.ReadWrite';
  let cfg = {}, at = null; // at = {token, exp}
  CL.configure = c => { cfg = c; };
  CL.ready = () => !!(cfg.tenant && cfg.clientId);
  const base = () => `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0`;
  const redirect = () => location.origin + location.pathname;

  CL.login = async () => {
    const verifier = rand(48), state = rand(16);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    localStorage.setItem('ed-pkce', JSON.stringify({ verifier, state, t: Date.now() }));
    const q = new URLSearchParams({ client_id: cfg.clientId, response_type: 'code', redirect_uri: redirect(), response_mode: 'query', scope: SCOPE, code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account' });
    // In der Lagekarte eingebettet: Microsoft-Anmeldung lässt sich nicht im Rahmen anzeigen -> ganzes Fenster
    (window.top !== window ? window.top : window).location.assign(base() + '/authorize?' + q);
  };
  // Rückkehr von der Anmeldeseite: Code aus der Adresse holen und Adresse sofort bereinigen
  CL.takeRedirect = () => {
    const u = new URL(location.href), code = u.searchParams.get('code'), state = u.searchParams.get('state'), err = u.searchParams.get('error_description');
    if (!code && !err) return null;
    history.replaceState(null, '', location.pathname);
    if (err) return { error: err };
    let p = null; try { p = JSON.parse(localStorage.getItem('ed-pkce')); } catch (e) {}
    localStorage.removeItem('ed-pkce');
    if (!p || p.state !== state || Date.now() - p.t > 15 * 60e3) return { error: 'Anmeldung abgelaufen – bitte erneut anmelden.' };
    return { code, verifier: p.verifier };
  };
  async function token(params) {
    const r = await fetch(base() + '/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: cfg.clientId, scope: SCOPE, ...params }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error_description || 'Anmeldung fehlgeschlagen'), { auth: true });
    at = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
    const auth = (await getAuth()) || {};
    let name = auth.name;
    try { const idt = JSON.parse(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); name = idt.preferred_username || idt.name || name; } catch (e) {}
    await C.DB.put('kv', await C.seal({ rt: j.refresh_token, name, since: params.grant_type === 'authorization_code' ? Date.now() : auth.since }), 'auth');
  }
  async function getAuth() { const s = await C.DB.get('kv', 'auth'); return s ? C.unseal(s) : null; }
  CL.redeem = (code, verifier) => token({ grant_type: 'authorization_code', code, redirect_uri: redirect(), code_verifier: verifier });
  CL.status = async () => {
    const a = await getAuth(); if (!a || !a.rt) return { in: false };
    const until = (a.since || 0) + 24 * 3600e3; // Microsoft: Aktualisierungs-Token für Web-Apps gelten 24 Stunden
    return { in: Date.now() < until, name: a.name, until };
  };
  CL.logout = async () => { at = null; await C.DB.del('kv', 'auth'); };
  async function access() {
    if (at && Date.now() < at.exp) return at.token;
    const a = await getAuth(); if (!a || !a.rt) throw Object.assign(new Error('Nicht angemeldet'), { auth: true });
    await token({ grant_type: 'refresh_token', refresh_token: a.rt });
    return at.token;
  }
  const path = p => p.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  async function graph(p, opt = {}, retry = 2) {
    const r = await fetch('https://graph.microsoft.com/v1.0' + p, { ...opt, headers: { Authorization: 'Bearer ' + (await access()), ...(opt.headers || {}) } });
    if (r.status === 401 && retry) { at = null; return graph(p, opt, retry - 1); }
    if ((r.status === 429 || r.status >= 500) && retry) { await new Promise(s => setTimeout(s, (+(r.headers.get('Retry-After')) || 3) * 1000)); return graph(p, opt, retry - 1); }
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j.error && j.error.message) || 'OneDrive-Fehler ' + r.status); }
    return r.status === 204 ? null : r.json();
  }
  CL.upload = async (folder, name, blob) => {
    const p = path(`${cfg.folder || 'Einsatzdoku'}/${folder}/${name}`);
    if (blob.size <= 3.5e6) return graph(`/me/drive/root:/${p}:/content?@microsoft.graph.conflictBehavior=replace`, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } });
    const s = await graph(`/me/drive/root:/${p}:/createUploadSession`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) });
    const CH = 320 * 1024 * 10; let res;
    for (let o = 0; o < blob.size; o += CH) {
      const end = Math.min(o + CH, blob.size);
      const r = await fetch(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${o}-${end - 1}/${blob.size}` }, body: blob.slice(o, end) });
      if (!r.ok && r.status !== 202) throw new Error('Upload unterbrochen (' + r.status + ')');
      res = await r.json().catch(() => null);
    }
    return res;
  };
  // Prüfen, was tatsächlich in OneDrive liegt (Name -> Größe)
  CL.list = async folder => {
    const out = {}; let next = `/me/drive/root:/${path(`${cfg.folder || 'Einsatzdoku'}/${folder}`)}:/children?$select=name,size,folder&$top=200`;
    while (next) { const j = await graph(next.replace('https://graph.microsoft.com/v1.0', '')); for (const it of j.value) out[it.name] = it.folder ? -1 : it.size; next = j['@odata.nextLink']; }
    return out;
  };
})();
