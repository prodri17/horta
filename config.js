/* Configuração da app Horta (não contém segredos: o ID de cliente Google é público por natureza). */
const CFG = {
  clientId: '303995185032-985qlq6uutf5ftvvgcpu5neffivr2msn.apps.googleusercontent.com',                              // preenchido na configuração da Google Cloud
  loginHint: 'pedrorodrigues17@hotmail.com', // conta sugerida no login
  plano: 'horta.json',                       // ficheiro do plano no Google Drive
  planoApp: 'horta-plano.json',              // cópia editável do plano (criada pela app)
  telemovel: 'horta-telemovel.json',         // tarefas, listas e notas (criado pela app)
  horaTarefa: 9,                             // hora dos lembretes no Calendário
  lat: 38.5714, lon: -7.9135,                // Évora (chuva real: Open-Meteo)
  idLocal: 1070500,                          // Évora (IPMA)
  area: 'EVR'                                // avisos do IPMA: distrito de Évora
};
