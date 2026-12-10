/**
 * HORTA ÉVORA - alertas por email + app para o telemóvel (Google Apps Script)
 *
 * Este ficheiro substitui o anterior "alertas-meteo-evora.gs": inclui os mesmos alertas por email
 * e acrescenta a app para o telemóvel (que lê o teu plano no Google Drive).
 *
 * INSTALAÇÃO (uma vez):
 *  1. Em script.google.com abre o teu projeto (ou cria um) e cola este ficheiro em "Código.gs".
 *  2. Cria um ficheiro HTML chamado "Index" (Ficheiro > Novo > HTML) e cola lá o conteúdo de Index.html.
 *  3. No PC, grava o plano com o nome "horta.json" numa pasta do Google Drive (ver MOVEL.plano).
 *  4. Executa "testar" (autoriza o acesso ao Drive, Calendário, Gmail e IPMA) e depois "instalar".
 *  5. Implementar > Nova implementação > Tipo: App Web > Executar como: Eu > Quem tem acesso: Só eu.
 *     Abre o endereço no telemóvel e escolhe "Adicionar ao ecrã principal".
 */
const CFG = {
  email: '',        // vazio = a conta Google que corre o script
  tmax: 35,         // avisa se a máxima prevista for >= (°C)
  tmin: 3,          // avisa se a mínima prevista for <= (°C); usa -3 se era isso que querias
  chuva: 50,        // avisa se a probabilidade de chuva for >= (%)
  secoDias: 10,     // avisa com MAIS do que este número de dias seguidos sem chuva
  secoLimiar: 25,   // dia "sem chuva" = probabilidade de chuva < a este valor (%)
  secoLembrar: 5,   // enquanto a seca continuar, repete o aviso de 5 em 5 dias
  ultimaChuva: '',  // opcional, ex.: '2026-11-20' (para a contagem de dias secos começar logo)
  hora: 7,          // hora da verificação diária
  idLocal: 1070500, // Évora (IPMA)
  area: 'EVR'       // avisos do IPMA: distrito de Évora
};
const MOVEL = {
  plano: 'horta.json',              // ficheiro gravado pelo planeador no PC (Google Drive)
  telemovel: 'horta-telemovel.json', // criado pela app: tarefas, listas, notas e limites dos alertas
  horaTarefa: 9                     // hora dos lembretes no Calendário
};

const IPMA = 'https://api.ipma.pt/open-data/';
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const dia = d => DIAS[new Date(d + 'T12:00:00').getDay()] + ' ' + d.slice(8, 10) + '/' + d.slice(5, 7);
const destino = () => CFG.email || Session.getEffectiveUser().getEmail();
const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const FONTE = '\n\nFonte: IPMA - https://www.ipma.pt/pt/otempo/prev-sam/?p=';

/* ---------- Drive: ficheiros do plano e do telemóvel ---------- */
function ficheiro_(nome) {
  const it = DriveApp.getFilesByName(nome);
  let melhor = null;
  while (it.hasNext()) { const f = it.next(); if (!melhor || f.getLastUpdated() > melhor.getLastUpdated()) melhor = f; }
  return melhor;
}
const texto_ = f => f.getBlob().getDataAsString('UTF-8');

// Limites definidos no telemóvel passam a valer também para os emails.
function aplicarCfgTelemovel() {
  try {
    const f = ficheiro_(MOVEL.telemovel);
    if (!f) return;
    const c = JSON.parse(texto_(f)).cfg || {};
    ['tmax', 'tmin', 'chuva', 'secoDias', 'secoLimiar'].forEach(k => { if (typeof c[k] === 'number' && !isNaN(c[k])) CFG[k] = c[k]; });
  } catch (e) { /* usa os valores por defeito */ }
}

/* ---------- IPMA ---------- */
function previsao() {
  return JSON.parse(UrlFetchApp.fetch(IPMA + 'forecast/meteorology/cities/daily/' + CFG.idLocal + '.json').getContentText());
}
function avisosEVR() {
  return JSON.parse(UrlFetchApp.fetch(IPMA + 'forecast/warnings/warnings_www.json').getContentText())
    .filter(w => (w.idAreaAviso || w.warningIdArea) === CFG.area && w.awarenessLevelID && w.awarenessLevelID !== 'green');
}
function alertas(prev) {
  let avisos = [];
  try { avisos = avisosEVR(); } catch (e) { /* os avisos são opcionais */ }
  const linhas = [];
  prev.data.forEach(d => {
    const f = [], tx = parseFloat(d.tMax), tn = parseFloat(d.tMin), pr = parseFloat((d.precipitaProb ?? d.precipaProb));
    if (tx >= CFG.tmax) f.push('máxima ' + tx + ' °C');
    if (tn <= CFG.tmin) f.push('mínima ' + tn + ' °C');
    if (pr >= CFG.chuva) f.push('chuva ' + pr + ' %');
    if (f.length) linhas.push(dia(d.forecastDate) + ': ' + f.join(', '));
  });
  avisos.forEach(w => linhas.push('Aviso IPMA: ' + w.awarenessTypeName + ' (' + w.awarenessLevelID + ')' + (w.text ? ' - ' + w.text : '')));
  return linhas;
}
function historico(prev) {
  const P = PropertiesService.getScriptProperties();
  let h = {};
  try { h = JSON.parse(P.getProperty('hist') || '{}'); } catch (e) { h = {}; }
  prev.data.forEach(d => { h[d.forecastDate] = parseFloat((d.precipitaProb ?? d.precipaProb)); });
  const ks = Object.keys(h).sort();
  ks.slice(0, Math.max(0, ks.length - 45)).forEach(k => delete h[k]);
  P.setProperty('hist', JSON.stringify(h));
  return h;
}
/* Chuva realmente caída (mm/dia) nos últimos 60 dias, Open-Meteo (sem chave). Évora. */
function chuvaReal_() {
  try {
    const j = JSON.parse(UrlFetchApp.fetch('https://api.open-meteo.com/v1/forecast?latitude=38.5714&longitude=-7.9135&daily=precipitation_sum&past_days=60&forecast_days=1&timezone=Europe%2FLisbon').getContentText()), o = {};
    j.daily.time.forEach((d, i) => { if (j.daily.precipitation_sum[i] != null) o[d] = j.daily.precipitation_sum[i]; });
    return o;
  } catch (e) { return {}; }
}
function seca(prev, h) {
  const hoje = prev.data[0].forecastDate, mm = chuvaReal_();
  let passados = 0, previstos = 0;
  for (let d = somaDias(hoje, -1); passados < 400; d = somaDias(d, -1)) {
    const seco = mm[d] !== undefined ? mm[d] < 1 : h[d] !== undefined ? h[d] < CFG.secoLimiar : !!(CFG.ultimaChuva && d > CFG.ultimaChuva);
    if (!seco) break;
    passados++;
  }
  for (const x of prev.data) { if (parseFloat((x.precipitaProb ?? x.precipaProb)) < CFG.secoLimiar) previstos++; else break; }
  return { passados, previstos, total: previstos ? passados + previstos : 0 };
}
function verificarSeca(prev) {
  const s = seca(prev, historico(prev)), P = PropertiesService.getScriptProperties();
  if (s.total <= CFG.secoDias) { P.deleteProperty('seca'); return; }
  const fase = String(Math.floor((s.total - CFG.secoDias - 1) / CFG.secoLembrar));
  if (P.getProperty('seca') === fase) return;
  P.setProperty('seca', fase);
  MailApp.sendEmail(destino(), '☀ Horta Évora: ' + s.total + ' dias seguidos sem chuva',
    'Há ' + s.total + ' dias seguidos sem chuva significativa (menos de 1 mm por dia; previsão: probabilidade abaixo de ' + CFG.secoLimiar + ' %) (' +
    s.passados + ' já passados + ' + s.previstos + ' previstos).\nConvém verificar a rega.' + FONTE + CFG.area);
}
function verificar() {
  aplicarCfgTelemovel();
  const prev = previsao();
  verificarSeca(prev);
  const linhas = alertas(prev), P = PropertiesService.getScriptProperties(), sig = linhas.join('|');
  if (!linhas.length) { P.deleteProperty('ultimo'); return; }
  if (P.getProperty('ultimo') === sig) return;
  P.setProperty('ultimo', sig);
  MailApp.sendEmail(destino(), '⚠ Horta Évora: ' + linhas.length + ' alerta(s) meteorológico(s)', linhas.join('\n') + FONTE + CFG.area);
}
function testar() {
  aplicarCfgTelemovel();
  const prev = previsao(), linhas = alertas(prev), s = seca(prev, historico(prev));
  MailApp.sendEmail(destino(), 'Teste: alertas da horta de Évora',
    'O envio por email funciona.\n\nAlertas neste momento: ' + (linhas.length ? '\n' + linhas.join('\n') : 'nenhum.') +
    '\n\nDias seguidos sem chuva (probabilidade < ' + CFG.secoLimiar + ' %): ' + s.total + ' (' + s.passados + ' passados + ' + s.previstos +
    ' previstos). Avisa quando passar de ' + CFG.secoDias + '.' +
    '\n\nLimites: máxima >= ' + CFG.tmax + ' °C, mínima <= ' + CFG.tmin + ' °C, chuva >= ' + CFG.chuva + ' %.');
}
function instalar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('verificar').timeBased().everyDays(1).atHour(CFG.hora).create();
}

/* ---------- App para o telemóvel ---------- */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index').setTitle('Horta')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function planoMovel() {
  const f = ficheiro_(MOVEL.plano);
  if (!f) throw new Error('Não encontrei "' + MOVEL.plano + '" no teu Google Drive. No PC, usa «Guardar como…» no planeador e escolhe uma pasta do Google Drive.');
  return { texto: texto_(f), atualizado: f.getLastUpdated().toISOString() };
}
function lerTelemovel() {
  const f = ficheiro_(MOVEL.telemovel);
  return f ? texto_(f) : '';
}
function guardarTelemovel(txt) {
  JSON.parse(txt); // recusa lixo
  let f = ficheiro_(MOVEL.telemovel);
  if (f) { f.setContent(txt); return new Date().toISOString(); }
  f = DriveApp.createFile(MOVEL.telemovel, txt, 'application/json');
  const p = ficheiro_(MOVEL.plano);
  if (p) { try { p.getParents().next().addFile(f); DriveApp.getRootFolder().removeFile(f); } catch (e) { /* fica na raiz */ } }
  return new Date().toISOString();
}
function meteoMovel() {
  aplicarCfgTelemovel();
  const prev = previsao(), s = seca(prev, historico(prev));
  let avisos = [];
  try { avisos = avisosEVR(); } catch (e) { /* opcional */ }
  return {
    prev: prev.data, atualizado: prev.dataUpdate, avisos: avisos, seca: s,
    cfg: { tmax: CFG.tmax, tmin: CFG.tmin, chuva: CFG.chuva, secoDias: CFG.secoDias, secoLimiar: CFG.secoLimiar }
  };
}
// Lembretes das tarefas: eventos no Google Calendar (a app do Calendário avisa no telemóvel).
function agendar(t) {
  const p = t.data.split('-').map(Number);
  const ini = new Date(p[0], p[1] - 1, p[2], MOVEL.horaTarefa, 0), fim = new Date(p[0], p[1] - 1, p[2], MOVEL.horaTarefa, 30);
  const ev = CalendarApp.getDefaultCalendar().createEvent('🌱 ' + t.titulo, ini, fim, { description: 'Tarefa da horta' });
  ev.removeAllReminders();
  ev.addPopupReminder(0);
  return ev.getId();
}
function desagendar(id) {
  try { const ev = CalendarApp.getEventById(id); if (ev) ev.deleteEvent(); } catch (e) { /* já não existe */ }
}
