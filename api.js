/* Camada de dados da app Horta: login Google, Drive, Calendário e IPMA. Corre só no browser. */
const SCOPES = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar.events';
const G = { tok: null, exp: 0, client: null };
const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* cheio ou bloqueado */ } }
};
const online = () => navigator.onLine !== false;

/* ---------- Login Google (Google Identity Services, token em memória/1 hora) ---------- */
function gisReady() {
  return new Promise(ok => {
    const has = () => window.google && google.accounts && google.accounts.oauth2;
    if (has()) return ok(true);
    const t0 = Date.now(), iv = setInterval(() => { if (has() || Date.now() - t0 > 8000) { clearInterval(iv); ok(!!has()); } }, 150);
  });
}
function getToken(interactive) {
  return new Promise(async (ok, ko) => {
    if (G.tok && Date.now() < G.exp - 60000) return ok(G.tok);
    const saved = LS.get('horta-tok');
    if (!interactive && saved && Date.now() < saved.e - 60000) { G.tok = saved.t; G.exp = saved.e; return ok(G.tok); }
    if (!CFG.clientId) return ko(new Error('SETUP'));
    if (!online()) return ko(new Error('OFFLINE'));
    if (!(await gisReady())) return ko(new Error('OFFLINE'));
    if (!G.client) G.client = google.accounts.oauth2.initTokenClient({ client_id: CFG.clientId, scope: SCOPES, callback: () => {} });
    G.client.callback = r => {
      if (r.error) return ko(new Error('LOGIN'));
      G.tok = r.access_token; G.exp = Date.now() + (r.expires_in || 3600) * 1000;
      LS.set('horta-tok', { t: G.tok, e: G.exp });
      ok(G.tok);
    };
    G.client.error_callback = () => ko(new Error('LOGIN'));
    G.client.requestAccessToken({ prompt: interactive ? 'select_account' : '', login_hint: CFG.loginHint || '' });
  });
}
async function gfetch(url, opt = {}, retry = true) {
  const t = await getToken(false);
  let r;
  try { r = await fetch(url, Object.assign({}, opt, { headers: Object.assign({ Authorization: 'Bearer ' + t }, opt.headers || {}) })); }
  catch (e) { throw new Error('OFFLINE'); }
  if (r.status === 401 && retry) { G.tok = null; G.exp = 0; LS.set('horta-tok', null); return gfetch(url, opt, false); }
  if (!r.ok) { let m = ''; try { m = (await r.json()).error.message; } catch (e) { /* sem corpo */ } throw new Error('Google ' + r.status + (m ? ': ' + m : '')); }
  return r;
}

/* ---------- Drive ---------- */
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
async function acharFicheiro(nome) {
  const q = encodeURIComponent("name='" + nome.replace(/'/g, "\\'") + "' and trashed=false");
  const r = await gfetch(DRIVE + '?q=' + q + '&orderBy=modifiedTime%20desc&pageSize=1&fields=files(id,modifiedTime)');
  return (await r.json()).files[0] || null;
}
async function planoMovel() {
  try {
    const f = await acharFicheiro(CFG.plano);
    if (!f) throw new Error('Não encontrei "' + CFG.plano + '" no teu Google Drive. No PC, grava o plano com esse nome e carrega-o em drive.google.com.');
    const texto = await (await gfetch(DRIVE + '/' + f.id + '?alt=media')).text();
    JSON.parse(texto);
    const p = { texto, atualizado: f.modifiedTime };
    LS.set('horta-plano', p);
    return p;
  } catch (e) {
    const c = LS.get('horta-plano');
    if ((e.message === 'OFFLINE' || /^Google 5/.test(e.message) || e instanceof TypeError) && c) { c.offline = true; return c; }
    throw e;
  }
}
async function lerTelemovel() {
  const cache = LS.get('horta-m');
  try {
    if (cache && cache.dirty) { await guardarTelemovel(cache.txt); return cache.txt; }
    const f = await acharFicheiro(CFG.telemovel);
    if (!f) return cache ? cache.txt : '';
    LS.set('horta-mid', f.id);
    const txt = await (await gfetch(DRIVE + '/' + f.id + '?alt=media')).text();
    LS.set('horta-m', { txt, dirty: false });
    return txt;
  } catch (e) {
    if (cache && (e.message === 'OFFLINE' || e instanceof TypeError)) return cache.txt;
    throw e;
  }
}
async function guardarTelemovel(txt) {
  JSON.parse(txt);
  LS.set('horta-m', { txt, dirty: true });
  try {
    let id = LS.get('horta-mid');
    if (!id) { const f = await acharFicheiro(CFG.telemovel); id = f && f.id; }
    if (id) {
      await gfetch('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: txt });
    } else {
      const b = '-----horta' + Date.now(), meta = JSON.stringify({ name: CFG.telemovel, mimeType: 'application/json' });
      const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta + '\r\n--' + b + '\r\nContent-Type: application/json\r\n\r\n' + txt + '\r\n--' + b + '--';
      const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
      id = (await r.json()).id;
    }
    LS.set('horta-mid', id);
    LS.set('horta-m', { txt, dirty: false });
    return new Date().toISOString();
  } catch (e) {
    if (e.message === 'OFFLINE') throw new Error('Sem ligação: guardado só neste aparelho, sincroniza quando voltar a rede.');
    throw e;
  }
}

/* ---------- Calendário ---------- */
async function agendar(t) {
  const ini = t.data + 'T' + String(CFG.horaTarefa).padStart(2, '0') + ':00:00', fim = t.data + 'T' + String(CFG.horaTarefa).padStart(2, '0') + ':30:00';
  const r = await gfetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ summary: '🌱 ' + t.titulo, description: 'Tarefa da horta', start: { dateTime: ini, timeZone: 'Europe/Lisbon' }, end: { dateTime: fim, timeZone: 'Europe/Lisbon' }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] } })
  });
  return (await r.json()).id;
}
async function desagendar(id) {
  try { await gfetch('https://www.googleapis.com/calendar/v3/calendars/primary/events/' + encodeURIComponent(id), { method: 'DELETE' }); } catch (e) { /* já não existe */ }
}

/* ---------- IPMA (dados abertos, sem login) ---------- */
const IPMA = 'https://api.ipma.pt/open-data/';
const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const pchuva = d => parseFloat(d.precipitaProb ?? d.precipaProb);
function secaCalc(prev, h, c, mm) {
  const hoje = prev[0].forecastDate;
  let passados = 0, previstos = 0;
  for (let d = somaDias(hoje, -1); passados < 400; d = somaDias(d, -1)) {
    const seco = (mm && mm[d] !== undefined) ? mm[d] < (c.secoMm || 1) : h[d] !== undefined ? h[d] < c.secoLimiar : !!(c.ultimaChuva && d > c.ultimaChuva);
    if (!seco) break;
    passados++;
  }
  for (const x of prev) { if (pchuva(x) < c.secoLimiar) previstos++; else break; }
  return { passados, previstos, total: previstos ? passados + previstos : 0 };
}
/* Chuva realmente caída (mm por dia) nos últimos 60 dias, Open-Meteo (sem chave, sem registo). */
async function chuvaReal() {
  try {
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + CFG.lat + '&longitude=' + CFG.lon + '&daily=precipitation_sum&past_days=60&forecast_days=1&timezone=Europe%2FLisbon';
    const j = await (await fetch(u)).json(), o = {};
    j.daily.time.forEach((d, i) => { if (j.daily.precipitation_sum[i] != null) o[d] = j.daily.precipitation_sum[i]; });
    LS.set('horta-mm', o);
    return o;
  } catch (e) { return LS.get('horta-mm') || {}; }
}
async function meteoMovel(M) {
  const c = Object.assign({ tmax: 35, tmin: 3, chuva: 50, secoDias: 10, secoLimiar: 25 }, M.cfg || {});
  try {
    const prev = (await (await fetch(IPMA + 'forecast/meteorology/cities/daily/' + CFG.idLocal + '.json')).json());
    let avisos = [];
    try { avisos = (await (await fetch(IPMA + 'forecast/warnings/warnings_www.json')).json()).filter(w => (w.idAreaAviso || w.warningIdArea) === CFG.area && w.awarenessLevelID && w.awarenessLevelID !== 'green'); } catch (e) { /* opcional */ }
    M.hist = M.hist || {};
    const mm = await chuvaReal();
    prev.data.forEach(d => { M.hist[d.forecastDate] = pchuva(d); });
    const ks = Object.keys(M.hist).sort();
    ks.slice(0, Math.max(0, ks.length - 45)).forEach(k => delete M.hist[k]);
    const W = { prev: prev.data, atualizado: prev.dataUpdate, avisos, seca: secaCalc(prev.data, M.hist, c, mm), cfg: c };
    LS.set('horta-w', W);
    return W;
  } catch (e) {
    const w = LS.get('horta-w');
    if (w) { w.offline = true; return w; }
    throw e;
  }
}


/* ---------- Plano editável (planeador) ---------- */
async function lerPlano() {
  try {
    const f = await acharFicheiro(CFG.planoApp);
    if (f) {
      LS.set('horta-pid', f.id);
      return { texto: await (await gfetch(DRIVE + '/' + f.id + '?alt=media')).text(), app: true };
    }
    const p = await planoMovel();
    return { texto: p.texto, app: false };
  } catch (e) { if (e.message === 'OFFLINE') throw e; throw e; }
}
async function guardarPlano(txt) {
  JSON.parse(txt);
  let id = LS.get('horta-pid');
  try {
    if (!id) { const f = await acharFicheiro(CFG.planoApp); id = f && f.id; }
    if (id) {
      await gfetch('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: txt });
    } else {
      const b = '-----horta' + Date.now(), meta = JSON.stringify({ name: CFG.planoApp, mimeType: 'application/json' });
      const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta + '\r\n--' + b + '\r\nContent-Type: application/json\r\n\r\n' + txt + '\r\n--' + b + '--';
      const r = await gfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body });
      id = (await r.json()).id;
    }
    LS.set('horta-pid', id);
  } catch (e) { throw e; }
}
window.HA = { lerPlano, guardarPlano };

/* ---------- ponte usada pela interface ---------- */
const API = { planoMovel, lerTelemovel, guardarTelemovel, meteoMovel, agendar, desagendar };
const run = (fn, ...a) => API[fn](...a);
