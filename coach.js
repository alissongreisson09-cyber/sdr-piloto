// Coach-SDR 2.0 Premium · plataforma web (SDR, gestor e administrador).
// Módulos: Fila (Connect), Radar, Recovery, Performance, Academy, Revenue, Discador (piloto via ramal SIP) e Administração.
// Dados no Supabase com RLS por empresa; IA pela Edge Function "coach-ia" (chave só no servidor).
import { sb } from './lib/sb.js';
import * as E from './lib/estat.js';
import { criarDiscador } from './discador.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 1) => x == null || isNaN(x) ? '–' : (x * 100).toFixed(d).replace('.', ',') + '%';
const brl = x => x == null || isNaN(x) ? '–' : x.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const nf = x => Number(x || 0).toLocaleString('pt-BR');
const TZ = { timeZone: 'America/Sao_Paulo' };
const dataBR = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', TZ) : '–';
function toast(m, ms = 3500) { const t = $('toast'); t.textContent = m; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); }
const SELO = { demo: '<span class="selo demo">Demonstração</span>', pend: '<span class="selo pend">Integração pendente</span>', ilu: '<span class="selo ilu">Dados de exemplo (ilustrativo)</span>' };

const S = { eu: null, mem: null, time: [], emp: null, visao: 'sdr', mod: 'inicio', d: {} };
const MODS = [
  ['inicio', 'Início', 'grp:Operação'], ['fila', 'Fila inteligente', '', 'Connect'], ['radar', 'Coach Radar', ''], ['recovery', 'Coach Recovery', ''],
  ['discador', 'Smart Dialer', '', 'Piloto'], ['academy', 'Coach Academy', 'grp:Desenvolvimento'], ['performance', 'Coach Performance', 'grp:Gestão'],
  ['revenue', 'Coach Revenue', ''], ['admin', 'Administração', 'grp:Conta']
];
const SUB = {
  inicio: 'Seu dia em um lugar: fila, briefing, resgate e treino.', fila: 'Importe leads e tentativas; a fila ordena pela chance de atendimento, com justificativa e regras.',
  radar: 'Briefing do lead com evidências: URL, data, trecho e confiança. Fato separado de hipótese.', recovery: 'Perdidos, no-shows e sem resposta: dor em aberto, impedimento e como retomar.',
  discador: 'Discador paralelo pelo seu ramal SIP: passa para você só quem atendeu, com freio da Anatel. Piloto, ainda não testado em ligação real.', academy: 'Roleplay por voz com comprador simulado, montado a partir dos seus erros reais.',
  performance: 'Funil por SDR, origem, horário e idade da base, sempre com o tamanho da amostra.', revenue: 'Receita esperada por tentativa e discagem paralela, separando heurística de probabilidade calibrada.',
  admin: 'Critérios de qualificação, regras de contato, opt-out e limites do plano grátis.'
};

// ---------------- dados ----------------
async function tudo(tab, sel = '*', ord = 'criado') {
  const out = []; for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from(tab).select(sel).order(ord, { ascending: true }).range(i, i + 999);
    if (error) throw error; out.push(...data); if (data.length < 1000) break;
  } return out;
}
async function carregar() {
  const [T, C, O, X, R, Q, Y] = await Promise.all([tudo('tentativas', '*', 'quando'), tudo('contatos'), tudo('optout'), tudo('objecoes', '*', 'quando'), tudo('oportunidades'), tudo('exercicios'), tudo('radar')]);
  Object.assign(S.d, { T, C, O, X, R, Q, Y });
}
const meus = arr => S.visao === 'sdr' ? arr.filter(r => r.user_id === S.eu.id) : arr;
const nomeSdr = id => { const m = S.time.find(t => t.user_id === id); return m ? (m.nome || m.email || 'SDR') : 'SDR'; };
const temSint = arr => arr.some(r => r.sintetico);
const regras = () => ({ horaIni: 8, horaFim: 18, maxDia: 1, intervaloH: 4, maxTent: 8, ...(S.emp?.perfil?.regras || {}) });

// ---------------- navegação ----------------
function menu() {
  const g = S.mem?.papel === 'gestor';
  $('menu').innerHTML = MODS.map(([k, t, grp, rt]) => {
    if (k === 'performance' && S.visao === 'sdr') return '';
    if ((k === 'admin' || k === 'discador') && S.visao !== 'admin') return '';
    const h = grp && grp.startsWith('grp:') ? `<div class="grp">${grp.slice(4)}</div>` : '';
    return h + `<button type="button" data-m="${k}" class="${S.mod === k ? 'on' : ''}" ${S.mod === k ? 'aria-current="page"' : ''}>${t}${rt ? `<span class="rt ${rt === 'demo' ? 'demo' : ''}">${rt === 'demo' ? 'Demo' : rt}</span>` : ''}</button>`;
  }).join('');
  document.querySelectorAll('.papel button').forEach(b => { b.classList.toggle('on', b.dataset.v === S.visao); b.disabled = !g && b.dataset.v !== 'sdr'; b.title = b.disabled ? 'Só o gestor da empresa' : ''; });
}
function ir(m) {
  if (m === 'performance' && S.visao === 'sdr') m = 'inicio';
  if ((m === 'admin' || m === 'discador') && S.visao !== 'admin') m = 'inicio';
  S.mod = m; history.replaceState(null, '', '#' + m); menu();
  $('titulo').textContent = MODS.find(x => x[0] === m)[1]; $('sub').textContent = SUB[m];
  $('nav').classList.remove('aberto');
  const main = $('conteudo'); main.innerHTML = '<div class="carreg">Carregando…</div>';
  try { VIEWS[m](main); } catch (e) { main.innerHTML = `<div class="erro">Não consegui abrir este módulo: ${esc(e.message)}</div>`; }
  main.focus({ preventScroll: true });
}
document.addEventListener('click', e => { const b = e.target.closest('#menu button'); if (b) ir(b.dataset.m); });
document.querySelectorAll('.papel button').forEach(b => b.onclick = () => { if (b.disabled) return; S.visao = b.dataset.v; localStorage.setItem('coach:visao', S.visao); faixa(); ir(S.mod); });
$('bMenu').onclick = () => $('nav').classList.toggle('aberto');
$('bSair').onclick = async () => { await sb.auth.signOut(); location.reload(); };
function faixa() {
  const T = meus(S.d.T || []);
  const f = $('faixa'); const partes = [];
  if (temSint(T) || temSint(S.d.C || [])) partes.push('Esta empresa tem <b>dados sintéticos de demonstração</b> (marcados como ilustrativos). Importe seus dados reais em Fila inteligente para substituir.');
  if (S.visao !== 'sdr') partes.push(`Visão de <b>${S.visao === 'gestor' ? 'gestor' : 'administrador'}</b>: você vê o time inteiro da empresa.`);
  f.innerHTML = partes.join(' '); f.classList.toggle('hidden', !partes.length);
}

// ---------------- Início ----------------
function vInicio(m) {
  const T = meus(S.d.T), mod = E.modeloConexao(T), f = fila();
  const hoje = new Date().toLocaleDateString('pt-BR', TZ), tHoje = T.filter(t => dataBR(t.quando) === hoje);
  const conex = T.filter(t => t.resultado === 'humano').length, sal = T.filter(t => t.sal).length;
  m.innerHTML = `
  <div class="grid g4">
    ${kpi('Tentativas registradas', nf(T.length), `${nf(tHoje.length)} hoje`)}
    ${kpi('Conexão humana', pct(mod.p0), `n = ${nf(T.length)} · IC95% ${pct(E.wilson(conex, T.length)[0])}–${pct(E.wilson(conex, T.length)[1])}`)}
    ${kpi('SALs', nf(sal), `${pct(sal / Math.max(1, conex))} das conexões`)}
    ${kpi('Na fila agora', nf(f.lista.length), `${nf(f.bloqueados)} bloqueados por regra/opt-out`)}
  </div>
  <div class="grid g2 mt">
    <div class="card dest"><h2>Próximas ligações</h2>${f.lista.length ? tabelaFila(f.lista.slice(0, 6), true) : vazio('Fila vazia', 'Importe contatos em Fila inteligente.')}
      <div class="row mt"><button class="btn p" data-ir="fila">Abrir fila completa</button></div></div>
    <div class="card"><h2>Atalhos</h2>
      <div class="grid g2">
        ${atalho('radar', 'Pesquisar um lead', 'Briefing com fontes antes de ligar')}
        ${atalho('recovery', 'Resgatar perdidos', 'Cole a lista de perdidos e no-shows')}
        ${atalho('academy', 'Treinar 5 minutos', 'Roleplay por voz com seus erros reais')}
        ${atalho('revenue', 'Calcular receita esperada', 'E(R) por tentativa e discagem paralela')}
      </div>
      <p class="dica mt">Na ligação, o copiloto ao vivo continua no <b>app de PC</b> e na <b>extensão</b>: agora com a etapa Demonstração de Capacidade, uma única próxima ação, campo único de objeção, seus critérios de qualificação e comportamento observável (sempre como hipótese).</p>
    </div>
  </div>`;
}
const kpi = (l, v, s) => `<div class="card kpi"><div class="l">${l}</div><div class="v">${v}</div><small>${s || ''}</small></div>`;
const vazio = (t, s) => `<div class="vazio"><b>${t}</b>${s}</div>`;
const atalho = (m, t, s) => `<button class="card lnk" data-ir="${m}" style="text-align:left"><h3>${t}</h3><span class="mut peq">${s}</span></button>`;
document.addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if (b) ir(b.dataset.ir); });

// ---------------- Fila inteligente (Connect) ----------------
function fila(limite = 200) {
  const T = S.d.T, C = meus(S.d.C), R = regras(), mod = E.modeloConexao(T);
  const opt = new Set(S.d.O.map(o => E.telNorm(o.telefone)).filter(Boolean)), optE = new Set(S.d.O.map(o => (o.email || '').toLowerCase()).filter(Boolean));
  const agora = new Date(), h = E.horaSP(agora.toISOString()), dow = new Date(agora.toLocaleString('en-US', TZ)).getDay();
  const foraHorario = dow === 0 || dow === 6 || h < R.horaIni || h >= R.horaFim;
  const porC = new Map(); for (const t of T) if (t.contato_id) { const a = porC.get(t.contato_id) || []; a.push(t); porC.set(t.contato_id, a); }
  const taxas = E.taxasFunil(T);
  let bloqueados = 0; const lista = [], motivos = {};
  for (const c of C) {
    const ts = (porC.get(c.id) || []).sort((a, b) => new Date(b.quando) - new Date(a.quando));
    const motivoB = opt.has(E.telNorm(c.telefone)) || (c.email && optE.has(c.email.toLowerCase())) ? 'Opt-out: pediu para não ser contatado'
      : ts.some(t => t.agendou) ? 'Já agendou' : ts.length >= R.maxTent ? `Limite de ${R.maxTent} tentativas`
      : ts.filter(t => dataBR(t.quando) === dataBR(agora.toISOString())).length >= R.maxDia ? `Já tentado hoje (máx. ${R.maxDia}/dia)`
      : ts[0] && (agora - new Date(ts[0].quando)) / 36e5 < R.intervaloH ? `Intervalo mínimo de ${R.intervaloH} h` : '';
    if (motivoB) { bloqueados++; const mk = motivoB; motivos[mk] = (motivos[mk] || 0) + 1; continue; }
    const idade = c.entrada_base ? Math.round((agora - new Date(c.entrada_base)) / 864e5) : null;
    const pr = mod.prever({ hora: h, origem: c.origem, idade });
    const fH = mod.H.get(h), fO = mod.O.get(c.origem || '—'), fI = mod.I.get(E.faixaIdade(idade));
    const pq = [];
    if (pr.semHist) pq.push(`sem histórico próprio: taxa agregada ${pct(mod.p0)}`);
    if (fH) pq.push(`${E.faixaHora(h)}: ${pct(fH.p)} (n=${fH.n})`);
    if (fO) pq.push(`origem ${c.origem}: ${pct(fO.p)} (n=${fO.n})`);
    if (fI) pq.push(`base ${E.faixaIdade(idade)}: ${pct(fI.p)} (n=${fI.n})`);
    pq.push(`${ts.length} tentativa(s) antes`);
    const eR = taxas.eT ? E.er(pr.p, taxas.pS.p, taxas.pV.p, taxas.eT) : null;
    lista.push({ c, pr, pq, eR, ts: ts.length });
  }
  lista.sort((a, b) => b.pr.p - a.pr.p);
  return { lista: lista.slice(0, limite), bloqueados, motivos, foraHorario, mod, R };
}
function tabelaFila(L, curta) {
  return `<div class="tbl"><table><thead><tr><th>Lead</th><th>Chance de atendimento agora</th>${curta ? '' : '<th>Por quê</th><th>E(R)/tentativa <span class="selo ilu">heurística</span></th>'}</tr></thead><tbody>
  ${L.map(({ c, pr, pq, eR }) => `<tr><td><b>${esc(c.nome || '—')}</b><div class="mut peq">${esc(c.empresa_nome || '')}${c.cargo ? ' · ' + esc(c.cargo) : ''}${c.origem ? ' · ' + esc(c.origem) : ''}</div></td>
  <td style="min-width:150px"><div class="row"><b>${pct(pr.p)}</b><div class="barra" style="flex:1"><i style="width:${Math.min(100, pr.p * 400)}%"></i></div></div><div class="ic95">faixa ${pct(pr.lo)}–${pct(pr.hi)} · n≈${nf(pr.nRef)}${pr.semHist ? ' · taxa agregada' : ''}</div></td>
  ${curta ? '' : `<td class="peq mut">${pq.map(esc).join(' · ')}</td><td>${eR == null ? '<span class="mut peq">sem vendas no histórico</span>' : brl(eR)}</td>`}</tr>`).join('')}</tbody></table></div>`;
}
function vFila(m) {
  const f = fila();
  m.innerHTML = `
  ${f.foraHorario ? `<div class="faixa" style="margin:0 0 14px">Fora do horário de contato configurado (${f.R.horaIni}h–${f.R.horaFim}h, dias úteis). A fila mostra a ordem para o próximo bloco; não ligue agora.</div>` : ''}
  <div class="grid g3">
    ${kpi('Leads na fila', nf(f.lista.length), `${nf(f.bloqueados)} bloqueados (opt-out, frequência, limite)`)}
    ${kpi('Taxa agregada de conexão', pct(f.mod.p0), f.mod.semDados ? 'sem histórico: valor de referência, não medido' : `n = ${nf(f.mod.n)} tentativas da empresa`)}
    ${kpi('Regras ativas', `${f.R.maxDia}/dia`, `intervalo ${f.R.intervaloH} h · máx. ${f.R.maxTent} tentativas · ${f.R.horaIni}h–${f.R.horaFim}h`)}
  </div>
  <div class="card mt"><div class="row"><h2 class="mb0">Fila de agora</h2>${temSint(S.d.T) ? SELO.ilu : ''}<span class="mut peq" style="margin-left:auto">Ordenada pela chance estimada de atendimento humano (frequências suavizadas). É um ranking heurístico; a calibração está em Coach Revenue.</span></div>
    ${f.bloqueados ? `<div class="bloq">${Object.entries(f.motivos).map(([k, v]) => `<span class="chip">${esc(k)}: ${v}</span>`).join('')}</div>` : ''}<div class="mt">${f.lista.length ? tabelaFila(f.lista.slice(0, 40)) : vazio('Nenhum lead disponível', 'Importe contatos abaixo ou ajuste as regras em Administração.')}</div></div>
  <div class="grid g2 mt">
    <div class="card"><h2>Importar leads</h2><p class="mut peq">CSV ou colagem do CRM. Colunas: nome; empresa; cargo; telefone; email; segmento; origem; entrada_base (AAAA-MM-DD).</p>
      <textarea id="csvC" placeholder="nome;empresa;cargo;telefone;email;segmento;origem;entrada_base"></textarea>
      <div class="row mt"><input type="file" id="fC" accept=".csv,text/csv" style="max-width:260px"><button class="btn p" id="bC">Importar leads</button><button class="btn s" id="mC">Baixar modelo</button></div><p id="rC" class="peq mut"></p></div>
    <div class="card"><h2>Importar tentativas</h2><p class="mut peq">Colunas: telefone (ou email); quando (AAAA-MM-DD HH:MM); resultado (humano, caixa_postal, ura, assistente, ocupado, invalido, sem_resposta); conversa_util; agendou; sal; compareceu; venda; receita; origem.</p>
      <textarea id="csvT" placeholder="telefone;quando;resultado;conversa_util;agendou;sal;compareceu;venda;receita;origem"></textarea>
      <div class="row mt"><input type="file" id="fT" accept=".csv,text/csv" style="max-width:260px"><button class="btn p" id="bT">Importar tentativas</button><button class="btn s" id="mT">Baixar modelo</button></div><p id="rT" class="peq mut"></p></div>
  </div>`;
  const arq = (inp, ta) => $(inp).onchange = async e => { const f = e.target.files[0]; if (f) $(ta).value = await f.text(); };
  arq('fC', 'csvC'); arq('fT', 'csvT');
  $('mC').onclick = () => E.baixarCSV('modelo-leads.csv', [{ nome: 'Fulano (exemplo)', empresa: 'Empresa Exemplo', cargo: 'Diretor', telefone: '(11) 90000-0000', email: 'fulano@exemplo.com', segmento: 'Distribuição', origem: 'Lista fria', entrada_base: '2026-11-01' }]);
  $('mT').onclick = () => E.baixarCSV('modelo-tentativas.csv', [{ telefone: '(11) 90000-0000', quando: '2026-12-01 10:30', resultado: 'humano', conversa_util: 'sim', agendou: 'nao', sal: 'nao', compareceu: '', venda: '', receita: '', origem: 'Lista fria' }]);
  $('bC').onclick = () => importar('C');
  $('bT').onclick = () => importar('T');
}
async function importar(tipo) {
  const out = $(tipo === 'C' ? 'rC' : 'rT'), linhas = E.lerCSV($(tipo === 'C' ? 'csvC' : 'csvT').value);
  if (!linhas.length) { out.textContent = 'Nada para importar: cole o CSV ou escolha o arquivo.'; return; }
  try {
    if (tipo === 'C') {
      const reg = linhas.map(l => ({ nome: l.nome || l.contato || null, empresa_nome: l.empresa || l.empresa_nome || null, cargo: l.cargo || null, telefone: l.telefone || l.celular || null, email: l.email || null, segmento: l.segmento || null, origem: l.origem || null, entrada_base: /^\d{4}-\d{2}-\d{2}/.test(l.entrada_base || l.data_entrada || '') ? (l.entrada_base || l.data_entrada).slice(0, 10) : null }));
      const { error } = await sb.from('contatos').insert(reg); if (error) throw error;
      out.textContent = `${reg.length} lead(s) importado(s).`;
    } else {
      const C = S.d.C, porTel = new Map(C.map(c => [E.telNorm(c.telefone), c])), porEm = new Map(C.map(c => [(c.email || '').toLowerCase(), c]));
      const OK = ['humano', 'caixa_postal', 'ura', 'assistente', 'ocupado', 'invalido', 'sem_resposta'];
      let ign = 0; const reg = [];
      for (const l of linhas) {
        const r = String(l.resultado || '').toLowerCase().replace(/\s+/g, '_'); const q = new Date((l.quando || l.data || '').replace(' ', 'T') + (/[zZ+-]\d*$/.test(l.quando || '') ? '' : '-03:00'));
        if (!OK.includes(r) || isNaN(q)) { ign++; continue; }
        const c = porTel.get(E.telNorm(l.telefone)) || porEm.get((l.email || '').toLowerCase());
        const idade = c && c.entrada_base ? Math.max(0, Math.round((q - new Date(c.entrada_base)) / 864e5)) : null;
        reg.push({ contato_id: c ? c.id : null, quando: q.toISOString(), resultado: r, origem: l.origem || c?.origem || null, segmento: c?.segmento || null, idade_base_dias: idade, conversa_util: E.sim(l.conversa_util), agendou: E.sim(l.agendou), sal: E.sim(l.sal), compareceu: l.compareceu ? E.sim(l.compareceu) : null, venda: l.venda ? E.sim(l.venda) : null, receita: Number(String(l.receita || '').replace(/\./g, '').replace(',', '.')) || null });
      }
      if (reg.length) { const { error } = await sb.from('tentativas').insert(reg); if (error) throw error; }
      out.textContent = `${reg.length} tentativa(s) importada(s)${ign ? `; ${ign} ignorada(s) por resultado ou data inválidos` : ''}.`;
    }
    await carregar(); toast('Importação concluída.'); setTimeout(() => ir('fila'), 600);
  } catch (e) { out.innerHTML = `<span class="erro">Erro: ${esc(e.message)}</span>`; }
}

// ---------------- Coach Radar ----------------
const chave = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function vRadar(m) {
  const cache = S.d.Y.slice().reverse();
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Pesquisar lead</h2>
      <label for="rA">Empresa do lead</label><input id="rA" placeholder="Ex.: nome da empresa">
      <div class="grid g2"><div><label for="rS">Site (opcional)</label><input id="rS" placeholder="https://"></div><div><label for="rP">Contato (opcional)</label><input id="rP" placeholder="Nome e cargo"></div></div>
      <label for="rCrm">Contexto do CRM (opcional, colado)</label><textarea id="rCrm" style="min-height:70px" placeholder="Anotações, histórico, motivo da perda…"></textarea>
      <div class="row mt"><button class="btn p" id="rB">Gerar briefing</button><label class="peq" style="text-transform:none;margin:0"><input type="checkbox" id="rF" style="width:auto"> ignorar cache</label></div>
      <p class="mut peq">Busca grátis (Google Notícias, Wikipédia, DuckDuckGo e Bing) + Gemini no servidor. Cada busca usa 1 chamada de Edge Function e 1 da cota do Gemini; o cache por empresa evita repetir.</p></div>
    <div class="card"><h2>Briefings salvos da empresa</h2>${cache.length ? `<div class="chips">${cache.slice(0, 30).map(r => `<button class="chip" data-rad="${r.id}">${esc(r.alvo)} · ${dataBR(r.criado)}</button>`).join('')}</div>` : vazio('Nenhum briefing ainda', 'O primeiro briefing de cada empresa fica salvo para todo o time.')}</div>
  </div>
  <div id="rOut" class="mt"></div>`;
  $('rB').onclick = radar;
  m.querySelectorAll('[data-rad]').forEach(b => b.onclick = async () => { const r = S.d.Y.find(x => x.id === b.dataset.rad); const { data } = await sb.from('evidencias').select('*').eq('radar_id', r.id); mostrarRadar(r.briefing, r, data || []); });
}
async function radar() {
  const alvo = $('rA').value.trim(); if (!alvo) { toast('Digite a empresa do lead.'); return; }
  const k = chave(alvo) + (($('rP').value || '').trim() ? '|' + chave($('rP').value) : '');
  const out = $('rOut');
  const cache = S.d.Y.find(r => r.chave === k);
  if (cache && !$('rF').checked) { const { data } = await sb.from('evidencias').select('*').eq('radar_id', cache.id); mostrarRadar(cache.briefing, cache, data || []); toast('Do cache da empresa (sem custo de IA).'); return; }
  out.innerHTML = '<div class="card carreg">Pesquisando fontes públicas e montando o briefing… (10 a 30 s)</div>'; $('rB').disabled = true;
  try {
    const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'radar', alvo, site: $('rS').value.trim(), contato: $('rP').value.trim(), crm: $('rCrm').value.trim(), perfil: S.emp?.perfil || {} } });
    if (error || data?.erro) throw new Error(data?.erro || error.message);
    if (cache) await sb.from('radar').delete().eq('id', cache.id);
    const { data: rad, error: e2 } = await sb.from('radar').insert({ alvo, chave: k, briefing: data }).select().single(); if (e2) throw e2;
    const ev = (data.evidencias || []).map(x => { const f = (data.fontes || []).find(f => f.n === Number(x.fonte)); return { radar_id: rad.id, url: f?.url || null, titulo: f?.titulo || null, data_fonte: f?.data || null, trecho: x.trecho || f?.trecho || null, tipo: x.natureza === 'fato' && f ? 'fato' : 'hipotese', confianca: Math.max(0, Math.min(1, Number(x.confianca) || 0)), categoria: x.categoria || null, afirmacao: x.afirmacao }; });
    let evs = []; if (ev.length) { const r = await sb.from('evidencias').insert(ev).select(); evs = r.data || []; }
    S.d.Y.push(rad); mostrarRadar(data, rad, evs);
  } catch (e) { out.innerHTML = `<div class="erro">Não consegui gerar o briefing: ${esc(e.message)}</div>`; }
  finally { $('rB').disabled = false; }
}
function mostrarRadar(b, rad, evs) {
  const fatos = evs.filter(e => e.tipo === 'fato'), hips = evs.filter(e => e.tipo === 'hipotese');
  const ev = e => `<div class="evid ${e.tipo}"><span class="selo ${e.tipo === 'fato' ? 'fato' : 'hip'}">${e.tipo === 'fato' ? 'Fato' : 'Hipótese'}</span> <b>${esc(e.afirmacao)}</b>
    ${e.trecho ? `<q>${esc(e.trecho)}</q>` : ''}<div class="meta">Confiança ${pct(e.confianca, 0)}${e.categoria ? ' · ' + esc(e.categoria) : ''}${e.data_fonte ? ' · data da fonte: ' + esc(e.data_fonte) : ' · fonte sem data'}${e.url ? ` · <a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.titulo || e.url)}</a>` : ' · sem fonte (dedução)'}</div></div>`;
  $('rOut').innerHTML = `
  <div class="grid g2">
    <div class="card dest"><div class="row"><h2 class="mb0">${esc(rad.alvo)}</h2><span class="mut peq">gerado em ${dataBR(rad.criado)}</span></div>
      <p>${esc(b.resumo || '')}</p>
      <h3>Motivo legítimo de contato</h3><p class="formula" style="font-family:Barlow;font-weight:500;font-size:15px">${esc(b.motivo_contato || '—')}</p>
      <p class="mut peq">Verdadeiro e verificável: nada de fingir retorno, indicação, vínculo ou assunto interno.</p>
      <h3 class="mt">Perguntas de abertura</h3><ul>${(b.perguntas_abertura || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
      <h3>Hipóteses de dor <span class="selo hip">a validar</span></h3><ul>${(b.hipoteses_dor || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
      ${(b.alertas || []).length ? `<div class="dica"><b>Alertas:</b> ${(b.alertas).map(esc).join(' · ')}</div>` : ''}</div>
    <div class="card"><h2>Perfil</h2><table><tbody>${[['Modelo de negócio', b.modelo_negocio], ['Produtos', b.produtos], ['ICP', b.icp], ['Segmento', b.segmento], ['Concorrentes', b.concorrentes]].map(([k, v]) => `<tr><th style="width:140px">${k}</th><td>${esc(v || '—')}</td></tr>`).join('')}</tbody></table>
      <h3 class="mt">Fontes consultadas (${(b.fontes || []).length})</h3><ol class="peq">${(b.fontes || []).map(f => `<li><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.titulo)}</a> <span class="mut">${esc(f.data || 'sem data')}</span></li>`).join('')}</ol></div>
  </div>
  <div class="grid g2 mt"><div class="card"><h2>Fatos com fonte (${fatos.length})</h2>${fatos.map(ev).join('') || vazio('Nenhum fato confirmado', 'As fontes não trouxeram fatos verificáveis sobre esta empresa.')}</div>
  <div class="card"><h2>Hipóteses (${hips.length})</h2>${hips.map(ev).join('') || vazio('Sem hipóteses', '')}</div></div>`;
}

// ---------------- Coach Recovery ----------------
const TIPOS = { perdido: 'Perdido', no_show: 'No-show', sem_resposta: 'Sem resposta', material: 'Material', entrada: 'Produto de entrada', antigo: 'Negociação antiga' };
function vRecovery(m) {
  const R = meus(S.d.R).slice().reverse();
  m.innerHTML = `
  <div class="card dest"><h2>Importar leads para resgate</h2>
    <p class="mut peq">CSV ou colagem. Colunas: nome; empresa; tipo (perdido, no_show, sem_resposta, material, entrada, antigo); historico (anotações do CRM, motivo da perda, o que foi dito).</p>
    <textarea id="recT" placeholder="nome;empresa;tipo;historico"></textarea>
    <div class="row mt"><input type="file" id="recF" accept=".csv,text/csv" style="max-width:260px"><button class="btn p" id="recB">Analisar com IA</button><button class="btn s" id="recM">Baixar modelo</button><span class="mut peq">Até 12 por vez · 1 chamada de IA por lote</span></div><p id="recR" class="peq"></p></div>
  <div class="card mt"><h2>Central de resgate (${R.length})</h2>${R.length ? R.map(cardRec).join('') : vazio('Nenhum lead em resgate', 'Importe perdidos, no-shows e leads sem resposta acima.')}</div>`;
  $('recF').onchange = async e => { const f = e.target.files[0]; if (f) $('recT').value = await f.text(); };
  $('recM').onclick = () => E.baixarCSV('modelo-resgate.csv', [{ nome: 'Fulano (exemplo)', empresa: 'Empresa Exemplo', tipo: 'perdido', historico: 'Perdido em 08/2026 por orçamento; dor: reentregas; disse que voltaria a olhar no 1º semestre.' }]);
  $('recB').onclick = recovery;
  m.querySelectorAll('[data-st]').forEach(s => s.onchange = async () => { await sb.from('oportunidades').update({ status: s.value }).eq('id', s.dataset.st); const o = S.d.R.find(x => x.id === s.dataset.st); if (o) o.status = s.value; toast('Status atualizado.'); });
}
function cardRec(o) {
  const a = o.analise || {};
  return `<div class="evid ${a.prioridade === 'alta' ? 'fato' : 'hipotese'}"><div class="row"><b>${esc(o.nome)}</b><span class="mut">${esc(o.empresa_nome || '')}</span><span class="chip">${TIPOS[o.tipo] || o.tipo}</span>${o.sintetico ? SELO.ilu : ''}
    <span class="chip">prioridade ${esc(a.prioridade || '–')} · ${esc({ agora: 'retomar agora', depois: 'retomar depois', nao_retomar: 'não retomar' }[a.quando] || '')}</span>
    <select data-st="${o.id}" style="width:auto;margin-left:auto" aria-label="Status do resgate">${['aberto', 'em contato', 'reagendado', 'recuperado', 'descartado'].map(s => `<option ${o.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="grid g3 mt peq"><div><b>Dor em aberto</b><br>${esc(a.dor_aberta || '–')}</div><div><b>Impedimento anterior</b><br>${esc(a.impedimento || '–')}</div><div><b>Evidência de mudança</b><br>${esc(a.evidencias_mudanca || '–')}</div></div>
    <div class="grid g2 mt peq"><div><b>Abordagem</b><br>${esc(a.abordagem || '–')}<br><i>Primeira frase:</i> ${esc(a.primeira_frase || '–')}</div><div><b>Pergunta-chave</b><br>${esc(a.pergunta_chave || '–')}${a.cuidado ? `<br><b>Cuidado:</b> ${esc(a.cuidado)}` : ''}</div></div></div>`;
}
async function recovery() {
  const L = E.lerCSV($('recT').value).slice(0, 12), out = $('recR');
  if (!L.length) { out.textContent = 'Cole o CSV ou escolha o arquivo.'; return; }
  const itens = L.map(l => ({ nome: l.nome || l.contato || '—', empresa: l.empresa || '', tipo: (l.tipo || 'perdido').toLowerCase().replace('-', '_'), historico: l.historico || l.anotacoes || '' }));
  out.innerHTML = '<span class="carreg">Analisando o histórico de cada lead…</span>'; $('recB').disabled = true;
  try {
    const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'recovery', itens, perfil: S.emp?.perfil || {} } });
    if (error || data?.erro) throw new Error(data?.erro || error.message);
    const reg = itens.map((it, i) => ({ nome: it.nome, empresa_nome: it.empresa, tipo: TIPOS[it.tipo] ? it.tipo : 'perdido', historico: it.historico, analise: (data.leads || []).find(x => Number(x.i) === i) || (data.leads || [])[i] || {} }));
    const { error: e2 } = await sb.from('oportunidades').insert(reg); if (e2) throw e2;
    await carregar(); toast(`${reg.length} lead(s) analisado(s).`); ir('recovery');
  } catch (e) { out.innerHTML = `<span class="erro">Erro: ${esc(e.message)}</span>`; $('recB').disabled = false; }
}

// ---------------- Coach Performance ----------------
function funil(T) {
  const C = T.filter(t => t.resultado === 'humano');
  const et = [['Tentativas', T.length], ['Conexões humanas', C.length], ['Conversas úteis', T.filter(t => t.conversa_util).length], ['Agendamentos', T.filter(t => t.agendou).length], ['SALs', T.filter(t => t.sal).length], ['Comparecimentos', T.filter(t => t.compareceu === true).length], ['Vendas', T.filter(t => t.venda === true).length]];
  const max = Math.max(1, et[0][1]);
  return `<div class="funil">${et.map(([l, v], i) => `<div class="f"><span>${l}</span><div><div class="b" style="width:${Math.max(0.6, Math.sqrt(v / max) * 100)}%"></div></div><span><b>${nf(v)}</b> ${i ? `<span class="mut peq">${pct(v / Math.max(1, et[i - 1][1]))}</span>` : ''}</span></div>`).join('')}</div>
  <p class="mut peq">Barras em escala de raiz quadrada para mostrar as etapas pequenas. Percentual = em relação à etapa anterior.</p>`;
}
function quebra(T, titulo, fn, ordem) {
  const g = new Map(); for (const t of T) { const k = fn(t); const a = g.get(k) || []; a.push(t); g.set(k, a); }
  let ks = [...g.keys()]; ks = ordem ? ks.sort(ordem) : ks.sort((a, b) => g.get(b).length - g.get(a).length);
  return `<div class="card"><h3>${titulo}</h3><div class="tbl"><table><thead><tr><th></th><th>n</th><th>Conexão</th><th>SAL/conexão</th><th>SAL por 100 tentativas</th></tr></thead><tbody>${ks.map(k => {
    const a = g.get(k), c = a.filter(t => t.resultado === 'humano').length, s = a.filter(t => t.sal).length, ic = E.wilson(c, a.length);
    return `<tr><td>${esc(k)}</td><td>${nf(a.length)}${a.length < 30 ? ' <span class="selo hip" title="Amostra pequena">n&lt;30</span>' : ''}</td><td>${pct(c / a.length)} <span class="ic95">(${pct(ic[0], 0)}–${pct(ic[1], 0)})</span></td><td>${c ? pct(s / c) : '–'}</td><td>${(s / a.length * 100).toFixed(1).replace('.', ',')}</td></tr>`;
  }).join('')}</tbody></table></div></div>`;
}
function linhaMes(T) {
  const g = new Map(); for (const t of T) { const k = String(t.quando).slice(0, 7); const o = g.get(k) || { n: 0, c: 0, s: 0 }; o.n++; if (t.resultado === 'humano') o.c++; if (t.sal) o.s++; g.set(k, o); }
  const ks = [...g.keys()].sort(); if (!ks.length) return vazio('Sem histórico mensal', '');
  const W = 560, H = 200, P = 34, xs = i => P + i * (W - 2 * P) / Math.max(1, ks.length - 1);
  const serie = (f, max) => ks.map((k, i) => `${xs(i)},${H - P - f(g.get(k)) / max * (H - 2 * P)}`).join(' ');
  const cx = ks.map(k => g.get(k).c / g.get(k).n), sx = ks.map(k => g.get(k).s / g.get(k).n * 100);
  const mC = Math.max(...cx, 0.01) * 1.2, mS = Math.max(...sx, 0.1) * 1.2;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução mensal de conexão e SAL por 100 tentativas" style="width:100%;height:auto">
    <polyline fill="none" stroke="#1F6BFF" stroke-width="3" points="${serie(o => o.c / o.n, mC)}"/>
    <polyline fill="none" stroke="#CFE0FF" stroke-width="2" stroke-dasharray="5 4" points="${serie(o => o.s / o.n * 100, mS)}"/>
    ${ks.map((k, i) => `<text x="${xs(i)}" y="${H - 10}" text-anchor="middle">${k.slice(5)}/${k.slice(2, 4)} (n=${g.get(k).n})</text><text x="${xs(i)}" y="${H - P - cx[i] / mC * (H - 2 * P) - 8}" text-anchor="middle" style="fill:#3D8BFF">${pct(cx[i], 1)}</text>`).join('')}
  </svg><p class="peq mut"><b style="color:#1F6BFF">━</b> conexão humana · <b style="color:#CFE0FF">┅</b> SAL por 100 tentativas</p>`;
}
function alertas(T) {
  const A = [], porS = new Map(); for (const t of T) { const a = porS.get(t.user_id) || []; a.push(t); porS.set(t.user_id, a); }
  const tot = T.filter(t => t.resultado === 'humano').length / Math.max(1, T.length), salC = T.filter(t => t.sal).length / Math.max(1, T.filter(t => t.resultado === 'humano').length);
  for (const [u, a] of porS) {
    const c = a.filter(t => t.resultado === 'humano'), s = c.filter(t => t.sal), ic = E.wilson(s.length, c.length);
    if (c.length >= 20 && ic[1] < salC) A.push(`<b>${esc(nomeSdr(u))}</b> converte conexões em SAL abaixo do time: ${pct(s.length / c.length)} (IC95% ${pct(ic[0], 0)}–${pct(ic[1], 0)}, n=${c.length}) contra ${pct(salC)}. Ação: revisar as ligações conectadas e treinar Implicação e Compromisso na Academy.`);
    const ic2 = E.wilson(c.length, a.length);
    if (a.length >= 50 && ic2[1] < tot) A.push(`<b>${esc(nomeSdr(u))}</b> conecta menos que o time (${pct(c.length / a.length)}, n=${a.length}). Antes de cobrar volume, compare origem e idade da base: pode ser lista, não esforço.`);
  }
  const H = E.porFator(T, t => E.horaSP(t.quando), tot).filter(h => h.n >= 40).sort((a, b) => b.p - a.p);
  if (H.length >= 3) A.push(`Melhor horário medido: <b>${E.faixaHora(H[0].k)}</b> (${pct(H[0].p)}, n=${H[0].n}); pior: ${E.faixaHora(H[H.length - 1].k)} (${pct(H[H.length - 1].p)}, n=${H[H.length - 1].n}). Correlação, não causa: confirme com teste A/B de horário.`);
  const vel = T.filter(t => (t.idade_base_dias ?? 0) >= 180), nova = T.filter(t => t.idade_base_dias != null && t.idade_base_dias < 15);
  if (vel.length >= 30 && nova.length >= 30) A.push(`Base com 180+ dias conecta ${pct(vel.filter(t => t.resultado === 'humano').length / vel.length)} (n=${vel.length}) contra ${pct(nova.filter(t => t.resultado === 'humano').length / nova.length)} na base com até 14 dias (n=${nova.length}). Priorize leads novos ou renove a base.`);
  return A;
}
function vPerformance(m) {
  const T = S.d.T, X = S.d.X;
  if (!T.length) { m.innerHTML = vazio('Sem tentativas registradas', 'Importe tentativas em Fila inteligente para ver o funil.'); return; }
  const A = alertas(T);
  const lab = new Map(); for (const x of X) { const k = x.objecao + '|' + (x.estrategia || '—'); const o = lab.get(k) || { objecao: x.objecao, estrategia: x.estrategia || '—', n: 0, av: 0 }; o.n++; if (x.resultado === 'avancou') o.av++; lab.set(k, o); }
  const LB = [...lab.values()].sort((a, b) => a.objecao.localeCompare(b.objecao) || b.av / b.n - a.av / a.n);
  m.innerHTML = `
  <div class="row" style="margin-bottom:12px">${temSint(T) ? SELO.ilu : ''}<span class="mut peq">Período: ${dataBR(T[0].quando)} a ${dataBR(T[T.length - 1].quando)} · ${nf(T.length)} tentativas · ${S.time.length} pessoa(s) no time</span></div>
  <div class="grid g2"><div class="card dest"><h2>Funil da empresa</h2>${funil(T)}</div><div class="card"><h2>Evolução por mês</h2>${linhaMes(T)}</div></div>
  <div class="card mt"><h2>Alertas com evidência</h2>${A.length ? `<ul>${A.map(a => `<li style="margin:6px 0">${a}</li>`).join('')}</ul>` : '<p class="mut">Nenhum alerta com evidência suficiente (as diferenças estão dentro da incerteza).</p>'}</div>
  <div class="grid g2 mt">
    ${quebra(T, 'Por SDR', t => nomeSdr(t.user_id))}
    ${quebra(T, 'Por origem', t => t.origem || 'sem origem')}
    ${quebra(T, 'Por horário', t => E.faixaHora(E.horaSP(t.quando)), (a, b) => a.localeCompare(b))}
    ${quebra(T, 'Por idade da base', t => E.faixaIdade(t.idade_base_dias), (a, b) => ['até 14 dias', '15–59 dias', '60–179 dias', '180+ dias', 'sem data'].indexOf(a) - ['até 14 dias', '15–59 dias', '60–179 dias', '180+ dias', 'sem data'].indexOf(b))}
  </div>
  <div class="card mt"><div class="row"><h2 class="mb0">Laboratório de objeções</h2>${temSint(X) ? SELO.ilu : ''}</div><p class="mut peq">Objeção × estratégia × resultado. Comparação observacional (não controlada): use para levantar hipóteses e testar.</p>
    ${LB.length ? `<div class="tbl"><table><thead><tr><th>Objeção</th><th>Estratégia</th><th>n</th><th>Avançou</th></tr></thead><tbody>${LB.map(o => { const ic = E.wilson(o.av, o.n); return `<tr><td>${esc(o.objecao)}</td><td>${esc(o.estrategia)}</td><td>${o.n}${o.n < 10 ? ' <span class="selo hip">n&lt;10</span>' : ''}</td><td><b>${pct(o.av / o.n, 0)}</b> <span class="ic95">(${pct(ic[0], 0)}–${pct(ic[1], 0)})</span></td></tr>`; }).join('')}</tbody></table></div>` : vazio('Sem objeções registradas', 'Registre objeção, estratégia e resultado.')}
    <div class="grid g4 mt"><input id="oO" placeholder="Objeção" aria-label="Objeção"><input id="oE" placeholder="Estratégia usada" aria-label="Estratégia"><select id="oR" aria-label="Resultado"><option value="avancou">Avançou</option><option value="neutro">Neutro</option><option value="perdeu">Perdeu</option></select><button class="btn p" id="oB">Registrar objeção</button></div></div>`;
  $('oB').onclick = async () => { const o = $('oO').value.trim(); if (!o) return toast('Escreva a objeção.'); const { error } = await sb.from('objecoes').insert({ objecao: o, estrategia: $('oE').value.trim() || null, resultado: $('oR').value }); if (error) return toast('Erro: ' + error.message); await carregar(); ir('performance'); };
}

// ---------------- Coach Academy ----------------
let AC = { cen: null, hist: [], rec: null, ouvindo: false };
async function errosReais() {
  const { data } = await sb.from('calls').select('dados').eq('user_id', S.eu.id).order('inicio', { ascending: false }).limit(15);
  const er = [];
  for (const c of data || []) { const f = c.dados?.feedback; if (!f) continue; for (const e of f.erros || []) er.push({ onde: e.onde, falei: e.falei, deveria: e.deveria }); if (f.prioridade) er.push({ prioridade: f.prioridade }); }
  return er.slice(0, 12);
}
async function vAcademy(m) {
  const Q = S.d.Q.filter(q => q.user_id === S.eu.id).slice().reverse();
  const temVoz = !!(window.SpeechRecognition || window.webkitSpeechRecognition), temTTS = 'speechSynthesis' in window;
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Novo exercício</h2>
      <p class="mut peq">O cenário nasce dos erros apontados no feedback das suas ligações gravadas. Sem ligações analisadas, escolha um foco.</p>
      <label for="aF">Foco</label><select id="aF"><option value="">Meu erro mais recorrente (das minhas ligações)</option><option>Aprofundar a implicação financeira</option><option>Contornar "me manda por e-mail"</option><option>Demonstração de capacidade sem pitch genérico</option><option>Obter compromisso real com a reunião</option><option>Abertura com motivo legítimo</option></select>
      <div class="row mt"><button class="btn p" id="aN">Montar exercício</button><span id="aE" class="mut peq"></span></div>
      <p class="dica mt">Voz: ${temVoz ? 'reconhecimento de fala do navegador (Chrome/Edge) e voz sintética grátis do sistema.' : 'seu navegador não tem reconhecimento de fala; use o campo de texto.'}${temTTS ? '' : ' Sem voz sintética neste navegador.'} Nada é gravado; só o texto da conversa fica salvo no seu histórico.</p></div>
    <div class="card"><h2>Medição da evolução</h2>${Q.length ? `${evolucao(Q)}<div class="tbl mt"><table><thead><tr><th>Data</th><th>Exercício</th><th>Nota</th></tr></thead><tbody>${Q.slice(0, 8).map(q => `<tr><td>${dataBR(q.criado)}</td><td>${esc(q.cenario?.titulo || '—')}</td><td><b>${q.nota ?? '–'}</b></td></tr>`).join('')}</tbody></table></div>` : vazio('Nenhum treino ainda', 'Cada exercício avaliado entra aqui com a nota, para medir a evolução.')}</div>
  </div>
  <div id="aOut" class="mt"></div>`;
  $('aN').onclick = async () => {
    $('aN').disabled = true; $('aE').textContent = 'Lendo seus erros e montando o comprador…';
    try {
      const erros = $('aF').value ? [] : await errosReais();
      if (!$('aF').value && !erros.length) $('aE').textContent = 'Sem feedback de ligações ainda: usando o foco "implicação financeira".';
      const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'cenario', erros, foco: $('aF').value || (erros.length ? '' : 'Aprofundar a implicação financeira'), perfil: S.emp?.perfil || {} } });
      if (error || data?.erro) throw new Error(data?.erro || error.message);
      AC = { cen: data, hist: [{ quem: 'comprador', texto: data.abertura_comprador || 'Alô?' }], origem: erros.length ? 'erros reais' : 'foco escolhido' };
      $('aE').textContent = ''; roleplay();
    } catch (e) { $('aE').innerHTML = `<span class="erro">${esc(e.message)}</span>`; }
    $('aN').disabled = false;
  };
}
function evolucao(Q) {
  const ns = Q.slice().reverse().map(q => Number(q.nota)).filter(n => !isNaN(n)); if (ns.length < 2) return `<p>Nota do último treino: <b>${ns[0] ?? '–'}</b>/10. Faça mais um para ver a tendência.</p>`;
  const W = 420, H = 110, xs = i => 20 + i * (W - 40) / (ns.length - 1);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Notas dos treinos" style="width:100%;height:auto"><polyline fill="none" stroke="#1F6BFF" stroke-width="3" points="${ns.map((n, i) => `${xs(i)},${H - 15 - n / 10 * (H - 30)}`).join(' ')}"/>${ns.map((n, i) => `<text x="${xs(i)}" y="${H - 20 - n / 10 * (H - 30)}" text-anchor="middle">${n}</text>`).join('')}</svg><p class="peq mut">${ns.length} treinos · primeiro ${ns[0]} → último ${ns[ns.length - 1]}</p>`;
}
function falar(t) { try { if (!('speechSynthesis' in window)) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'pt-BR'; const v = speechSynthesis.getVoices().find(v => /pt(-|_)BR/i.test(v.lang)); if (v) u.voice = v; speechSynthesis.speak(u); } catch {} }
function roleplay() {
  const c = AC.cen, b = c.comprador || {};
  $('aOut').innerHTML = `<div class="grid g2">
    <div class="card"><div class="row"><h2 class="mb0">${esc(c.titulo || 'Roleplay')}</h2><span class="chip">baseado em ${esc(AC.origem)}</span></div>
      <p><b>${esc(b.nome || 'Comprador')}</b>, ${esc(b.cargo || '')} · ${esc(b.empresa || '')} <span class="selo ilu">fictício</span></p>
      <p class="peq">${esc(b.contexto || '')}</p><p class="peq"><b>Comportamento observável:</b> ${esc(b.comportamento || '')}</p>
      <p class="peq"><b>Seu objetivo:</b> ${esc(c.objetivo_sdr || '')}</p><p class="peq"><b>Erro que você está treinando:</b> ${esc(c.erro_alvo || '')}</p>
      <h3>Critérios de sucesso</h3><ul class="peq">${(c.criterios || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div class="card dest"><h2>Conversa</h2><div class="chat" id="chat" aria-live="polite"></div>
      <div class="row mt"><button class="mic" id="aMic" aria-label="Falar"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button><input id="aTx" placeholder="Ou digite sua fala e Enter" style="flex:1"><button class="btn" id="aEnv">Enviar</button></div>
      <div class="row mt"><button class="btn p" id="aAv">Encerrar e avaliar</button><span id="aSt" class="mut peq"></span></div></div></div>
    <div id="aAval" class="mt"></div>`;
  desenhaChat(); falar(AC.hist[0].texto);
  $('aEnv').onclick = () => enviarFala($('aTx').value); $('aTx').onkeydown = e => { if (e.key === 'Enter') enviarFala($('aTx').value); };
  $('aAv').onclick = avaliar;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('aMic').disabled = true; $('aMic').title = 'Reconhecimento de fala indisponível neste navegador'; return; }
  $('aMic').onclick = () => {
    if (AC.ouvindo) { AC.rec?.stop(); return; }
    const r = new SR(); r.lang = 'pt-BR'; r.interimResults = true; r.continuous = false; AC.rec = r; let fin = '';
    r.onresult = e => { let t = ''; for (const x of e.results) t += x[0].transcript; $('aTx').value = t; if (e.results[e.results.length - 1].isFinal) fin = t; };
    r.onend = () => { AC.ouvindo = false; $('aMic').classList.remove('on'); if (fin) enviarFala(fin); };
    r.onerror = e => { $('aSt').textContent = e.error === 'not-allowed' ? 'Permita o microfone no navegador.' : 'Não entendi; tente de novo ou digite.'; };
    AC.ouvindo = true; $('aMic').classList.add('on'); speechSynthesis?.cancel?.(); r.start();
  };
}
function desenhaChat() { const c = $('chat'); c.innerHTML = AC.hist.map(h => `<div class="b ${h.quem}">${esc(h.texto)}</div>`).join(''); c.scrollTop = c.scrollHeight; }
async function enviarFala(t) {
  t = String(t || '').trim(); if (!t) return; $('aTx').value = ''; AC.hist.push({ quem: 'sdr', texto: t }); desenhaChat(); $('aSt').textContent = 'Comprador pensando…';
  try {
    const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'turno', cenario: AC.cen, historico: AC.hist } });
    if (error || data?.erro) throw new Error(data?.erro || error.message);
    AC.hist.push({ quem: 'comprador', texto: data.fala || '…' }); desenhaChat(); falar(data.fala || '');
    $('aSt').textContent = data.aceitou_reuniao ? 'O comprador aceitou a reunião. Encerre e avalie.' : data.encerrar ? 'O comprador encerrou a ligação. Avalie.' : '';
  } catch (e) { $('aSt').innerHTML = `<span class="erro">${esc(e.message)}</span>`; }
}
async function avaliar() {
  if (AC.hist.filter(h => h.quem === 'sdr').length < 2) { toast('Fale pelo menos duas vezes antes de avaliar.'); return; }
  $('aAv').disabled = true; $('aSt').textContent = 'Avaliando…';
  try {
    const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'avaliar', cenario: AC.cen, historico: AC.hist } });
    if (error || data?.erro) throw new Error(data?.erro || error.message);
    await sb.from('exercicios').insert({ cenario: AC.cen, transcricao: AC.hist, avaliacao: data, nota: Number(data.nota) || null });
    S.d.Q = await tudo('exercicios');
    $('aAval').innerHTML = `<div class="card"><div class="row"><h2 class="mb0">Avaliação: ${esc(data.nota)}/10</h2></div>
      <div class="tbl mt"><table><thead><tr><th>Critério</th><th>Nota</th><th>Evidência</th></tr></thead><tbody>${(data.criterios || []).map(c => `<tr><td>${esc(c.criterio)}</td><td><b>${esc(c.nota)}</b></td><td class="peq">“${esc(c.evidencia)}”</td></tr>`).join('')}</tbody></table></div>
      <div class="grid g2 mt"><div><h3>Erros</h3>${(data.erros || []).map(e => `<div class="evid hipotese"><q>${esc(e.trecho)}</q><div class="peq">${esc(e.problema)}</div><div class="peq"><b>Melhor:</b> ${esc(e.melhor)}</div></div>`).join('') || '<p class="mut">Sem erro relevante.</p>'}</div>
      <div><h3>Plano individual</h3><ol>${(data.plano || []).map(p => `<li>${esc(p)}</li>`).join('')}</ol><p class="peq"><b>Próximo treino:</b> ${esc(data.proximo_treino || '')}</p></div></div></div>`;
    $('aSt').textContent = 'Salvo no seu histórico.';
  } catch (e) { $('aSt').innerHTML = `<span class="erro">${esc(e.message)}</span>`; }
  $('aAv').disabled = false;
}

// ---------------- Coach Revenue ----------------
function vRevenue(m) {
  const T = S.d.T, tx = E.taxasFunil(T), v = E.validar(T);
  const ini = { pC: +(tx.pC.p * 100).toFixed(1), pS: +(tx.pS.p * 100).toFixed(1), pV: +(tx.pV.p * 100).toFixed(1), eT: tx.eT ? Math.round(tx.eT) : 20000 };
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Receita esperada por tentativa</h2>
      <div class="formula">E(R) = P(C) × P(S|C) × P(V|S,C) × E(T)</div>
      <p class="mut peq">C = conexão humana · S = SAL · V = venda atribuída · T = receita da venda. Comparecimento já está dentro de P(V|S,C): não conte duas vezes.</p>
      <div class="grid g4"><div><label for="xC">P(C) %</label><input id="xC" type="number" step="0.1" value="${ini.pC}"></div><div><label for="xS">P(S|C) %</label><input id="xS" type="number" step="0.1" value="${ini.pS}"></div><div><label for="xV">P(V|S,C) %</label><input id="xV" type="number" step="0.1" value="${ini.pV}"></div><div><label for="xT">E(T) R$</label><input id="xT" type="number" step="100" value="${ini.eT}"></div></div>
      <div class="grid g3 mt"><div class="kpi"><div class="l">E(R) por tentativa</div><div class="v" id="xR">–</div></div><div class="kpi"><div class="l">Por 100 tentativas</div><div class="v" id="xR100">–</div></div><div class="kpi"><div class="l">SAL por 100</div><div class="v" id="xSal">–</div></div></div>
      <p class="peq mut">Valores iniciais vêm do histórico da empresa (suavizados): P(C) n=${nf(T.length)}, P(S|C) n=${nf(tx.pS.n)}, P(V|S,C) n=${nf(tx.pV.n)}${tx.eT ? `, E(T) média de ${tx.nV} venda(s)` : '; E(T) sem vendas registradas: R$ 20.000 é só exemplo (ilustrativo)'}. Exemplo do briefing: 10% × 25% × 20% × R$ 20.000 = R$ 100 (ilustrativo).</p></div>
    <div class="card"><h2>Discagem paralela</h2>
      <div class="formula">P(≥1 conexão) = 1 − (1 − p)<sup>n</sup></div>
      <div class="grid g3"><div><label for="pp">p por linha %</label><input id="pp" type="number" step="0.1" value="${ini.pC}"></div><div><label for="pn">Linhas (n)</label><input id="pn" type="number" min="1" max="10" value="5"></div><div><label for="pa">SDRs livres</label><input id="pa" type="number" min="1" value="1"></div></div>
      <div class="grid g3 mt"><div class="kpi"><div class="l">≥1 conexão no lote</div><div class="v" id="p1">–</div></div><div class="kpi"><div class="l">2 ou mais ao mesmo tempo</div><div class="v" id="p2">–</div></div><div class="kpi"><div class="l">Conexões esperadas</div><div class="v" id="pe">–</div></div></div>
      <div id="pAv" class="mt"></div><p class="peq mut">Supõe independência entre linhas. É a chance por lote, não a taxa individual (que continua p). Com p=6% e 5 linhas: 26,6% e ≈3,2% (briefing).</p></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><h2>Heurístico × calibrado</h2>
      ${v.ok ? `<p>Validação temporal: treino nas ${nf(v.nTreino)} tentativas mais antigas, teste nas ${nf(v.nTeste)} mais recentes (sem usar dados do futuro).</p>
      <div class="grid g3"><div class="kpi"><div class="l">Brier do modelo</div><div class="v">${v.brier.toFixed(4).replace('.', ',')}</div></div><div class="kpi"><div class="l">Brier da taxa única</div><div class="v">${v.brierBase.toFixed(4).replace('.', ',')}</div></div><div class="kpi"><div class="l">Melhora</div><div class="v">${pct(v.melhora)}</div></div></div>
      <p class="mt">${v.calibrado ? '<span class="selo ok">Probabilidade calibrada</span> O modelo de frequências suavizadas prevê melhor que a taxa única no período de teste. As chances da fila podem ser lidas como probabilidade, dentro da faixa mostrada.' : '<span class="selo hip">Só ranking heurístico</span> No período de teste o modelo não ganhou o suficiente da taxa única (critério: melhora acima de 2% e faixas com n≥30 errando menos de 5 pontos). Use a fila para ordenar, não como probabilidade.'}</p>
      <div class="tbl"><table><thead><tr><th>Faixa prevista</th><th>Previsto</th><th>Real</th><th>n</th></tr></thead><tbody>${v.bins.map(b => `<tr><td>${b.faixa}</td><td>${pct(b.previsto)}</td><td>${pct(b.real)}</td><td>${b.n}</td></tr>`).join('')}</tbody></table></div>`
      : `<p><span class="selo hip">Só ranking heurístico</span> ${esc(v.motivo)} Até lá a fila ordena por frequências suavizadas e mostra a incerteza; não trate o número como probabilidade calibrada.</p>`}
      ${temSint(T) ? `<p class="mt">${SELO.ilu} Resultado sobre dados sintéticos: serve para ver o método, não como evidência.</p>` : ''}</div>
    <div class="card"><h2>Ranking por receita esperada <span class="selo ilu">heurística</span></h2>${rankingER()}</div>
  </div>`;
  const calc = () => {
    const pC = +$('xC').value / 100, pS = +$('xS').value / 100, pV = +$('xV').value / 100, eT = +$('xT').value, r = E.er(pC, pS, pV, eT);
    $('xR').textContent = brl(r); $('xR100').textContent = brl(r * 100); $('xSal').textContent = (pC * pS * 100).toFixed(1).replace('.', ',');
    const p = +$('pp').value / 100, n = Math.max(1, Math.min(10, +$('pn').value || 1)), a = Math.max(1, +$('pa').value || 1), q = E.paralela(p, n);
    $('p1').textContent = pct(q.pelomenos1); $('p2').textContent = pct(q.doisOuMais); $('pe').textContent = q.esperado.toFixed(2).replace('.', ',');
    $('pAv').innerHTML = q.doisOuMais > 0.02 && a < 2 ? `<div class="erro">Aviso de capacidade: em ${pct(q.doisOuMais)} dos lotes duas ou mais pessoas atendem e só há ${a} SDR livre. A segunda vira chamada abandonada (má experiência e risco regulatório). Reduza as linhas ou aumente quem atende.</div>` : `<span class="selo ok">Capacidade ok</span> <span class="peq">Chance de atender mais gente do que há SDRs livres: ${pct(q.doisOuMais)}.</span>`;
  };
  m.querySelectorAll('input').forEach(i => i.oninput = calc); calc();
}
function rankingER() {
  const f = fila(15), tx = E.taxasFunil(S.d.T);
  if (!tx.eT) return vazio('Sem vendas com receita no histórico', 'O ranking por receita precisa de pelo menos uma venda com valor.');
  const L = f.lista.map(x => ({ ...x, eR: E.er(x.pr.p, tx.pS.p, tx.pV.p, tx.eT) })).sort((a, b) => b.eR - a.eR).slice(0, 10);
  return `<div class="tbl"><table><thead><tr><th>Lead</th><th>P(C) agora</th><th>E(R)</th></tr></thead><tbody>${L.map(x => `<tr><td>${esc(x.c.nome)}<div class="mut peq">${esc(x.c.origem || '')}</div></td><td>${pct(x.pr.p)}</td><td><b>${brl(x.eR)}</b></td></tr>`).join('')}</tbody></table></div><p class="peq mut">P(S|C) ${pct(tx.pS.p)} e P(V|S,C) ${pct(tx.pV.p)} da empresa (sem segmentação por lead ainda). Ordena; não promete receita.</p>`;
}

// ---------------- Smart Dialer (piloto real via ramal SIP/WSS) ----------------
let DIAL = null;
const RES_TXT = { tocando: 'tocando…', analisando: 'atendeu · analisando', conectado: 'conectado com você', humano: 'humano', caixa_postal: 'caixa postal', ocupado: 'ocupado', invalido: 'número inválido', sem_resposta: 'sem resposta' };
function vDiscador(m) {
  const leads = () => { const f = fila(5000); if (f.foraHorario) throw new Error(`Fora do horário de contato (${f.R.horaIni}h às ${f.R.horaFim}h, dias úteis). Nada foi discado.`); const lista = localStorage.getItem(LISTA_K), so = lista && $('dSo') && $('dSo').checked; return f.lista.filter(x => x.c.telefone && (!so || x.c.origem === lista)); };
  DIAL ||= criarDiscador({ sb, proximos: leads, toast, aoRegistrar: r => S.d.T.push({ ...r, user_id: S.eu?.id }), aoMudar: () => { if (S.mod === 'discador') desenhaDial(); } });
  const lista = localStorage.getItem(LISTA_K), nLista = lista ? meus(S.d.C).filter(c => c.origem === lista).length : 0;
  const c = DIAL.cfg();
  m.innerHTML = `
  <div class="card dest"><div class="row"><h2 class="mb0">Smart Dialer</h2><span class="selo pend">Piloto</span><span class="mut peq">Liga de verdade, pelo seu ramal. Ainda não testado em ligação real.</span></div>
    <p class="peq">Disca várias linhas ao mesmo tempo na ordem da fila inteligente, detecta quem atendeu e conecta só essa pessoa com você. As outras linhas são encerradas e o lead volta para a fila. Opt-out, horário e limites de tentativas da empresa continuam valendo.</p>
    <div class="grid g4">
      <div><label for="dLn">Linhas simultâneas</label><input id="dLn" type="number" min="1" max="20" value="${c.linhas}"></div>
      <div><label for="dTt">Teto diário neste número</label><input id="dTt" type="number" min="1" max="999" value="${c.teto}"></div>
      <div><label for="dTq">Toque máximo (s)</label><input id="dTq" type="number" min="10" max="45" value="${c.toque}"></div>
      <div style="align-self:end"><label style="text-transform:none;margin:0"><input id="dAmd" type="checkbox" style="width:auto" ${c.amd ? 'checked' : ''}> Detectar caixa postal (heurística)</label></div>
    </div>
    <div class="card mt" style="background:transparent"><h3 class="mb0">Lista para discar</h3>
      <p class="peq mut">Suba um CSV (ou cole do Excel) com <b>nome, empresa e telefone</b>. A ordem das colunas não importa; sem cabeçalho, eu acho a coluna do telefone. Números repetidos ou que já estão na base são ignorados.</p>
      <textarea id="dCsv" placeholder="nome;empresa;telefone&#10;Maria Souza;Transportes Alfa;(11) 98888-7777"></textarea>
      <div class="row mt"><input type="file" id="dArq" accept=".csv,.txt,text/csv" style="max-width:260px"><button class="btn p" id="dImp">Importar lista</button><button class="btn s" id="dMod">Baixar modelo</button></div>
      <p id="dImpR" class="peq mut"></p>
      ${lista ? `<label style="text-transform:none"><input id="dSo" type="checkbox" style="width:auto" checked> Discar só a lista "${esc(lista)}" (${nLista} contato(s))</label>` : ''}
    </div>
    <div id="dAviso" class="mt"></div>
    <label class="mt" style="text-transform:none"><input id="dOk" type="checkbox" style="width:auto"> Confirmo que a lista tem base legal, respeita o Não Me Perturbe e que eu mesmo inicio cada sessão.</label>
    <div class="row mt"><button class="btn p" id="dIni">Iniciar discagem</button><button class="btn" id="dPar">Parar</button><button class="btn s" id="dDes">Desligar conversa</button></div>
    <div id="dSt" class="mt peq"></div>
    <div class="dial mt" id="dLin"></div>
    <div id="dConv" class="mt"></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><h2>Ramal SIP (WebSocket seguro)</h2>
      <p class="peq mut">Fica salvo só neste aparelho. Padrão: Nvoip. Use um ramal por SDR.</p>
      <div class="grid g2"><div><label for="sR">Ramal</label><input id="sR" value="${esc(c.ramal)}" autocomplete="username"></div><div><label for="sS">Senha SIP</label><input id="sS" type="password" value="${esc(c.senha)}" autocomplete="current-password"></div>
      <div><label for="sW">Servidor WSS</label><input id="sW" value="${esc(c.wss)}"></div><div><label for="sD">Domínio SIP</label><input id="sD" value="${esc(c.dominio)}"></div>
      <div><label for="sP">Prefixo de discagem (opcional)</label><input id="sP" value="${esc(c.prefixo)}" placeholder="vazio"></div></div>
      <div class="row mt"><button class="btn p" id="sSal">Salvar e conectar</button><button class="btn" id="sSair">Desconectar</button></div></div>
    <div class="card"><h2>Hoje neste número</h2><div id="dCont"></div>
      <p class="peq mut">Anatel (MP 1.396/2026): bloqueio de 15 dias quando um número passa de 1.000 ligações no dia com 85% ou mais curtas (não atendidas, caixa postal ou até 6 s). O discador para sozinho no teto. Ele nunca troca de número para contornar bloqueio.</p>
      <h2 class="mt">Últimas tentativas</h2><div id="dLog" class="peq"></div></div>
  </div>`;
  const salvaParams = () => DIAL.salvarCfg({ linhas: Math.max(1, Math.min(20, +$('dLn').value || 1)), teto: Math.max(1, Math.min(999, +$('dTt').value || 1)), toque: Math.max(10, Math.min(45, +$('dTq').value || 25)), amd: $('dAmd').checked });
  ['dLn', 'dTt', 'dTq', 'dAmd'].forEach(i => $(i).onchange = () => { salvaParams(); desenhaDial(); });
  $('sSal').onclick = async () => { DIAL.salvarCfg({ ramal: $('sR').value.trim(), senha: $('sS').value, wss: $('sW').value.trim(), dominio: $('sD').value.trim(), prefixo: $('sP').value.trim() }); try { await DIAL.registrar(); toast('Ramal conectado.'); } catch (e) { toast(e.message); } desenhaDial(); };
  $('sSair').onclick = () => DIAL.sair();
  $('dIni').onclick = async () => { if (!$('dOk').checked) return toast('Marque a confirmação antes de iniciar.'); salvaParams(); try { await DIAL.iniciar(); } catch (e) { toast(e.message); } };
  $('dPar').onclick = () => DIAL.parar('Discagem parada.');
  $('dArq').onchange = async e => { const f = e.target.files[0]; if (f) $('dCsv').value = await f.text(); };
  $('dMod').onclick = () => E.baixarCSV('modelo-lista-discador.csv', [{ nome: 'Maria Souza (exemplo)', empresa: 'Transportes Alfa (exemplo)', telefone: '(11) 98888-7777' }]);
  $('dImp').onclick = () => importarListaDial();
  if ($('dSo')) $('dSo').onchange = desenhaDial;
  $('dDes').onclick = () => DIAL.desligar();
  desenhaDial();
}
const LISTA_K = 'coach:dial:lista';
function telBR(t) { const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : esc(t || ''); }
async function importarListaDial() {
  const out = $('dImpR'), txt = $('dCsv').value.replace(/^\uFEFF/, '').trim();
  if (!txt) { out.textContent = 'Cole a lista ou escolha o arquivo.'; return; }
  let linhas = E.lerCSV(txt);
  const temCab = linhas.length && Object.keys(linhas[0]).some(k => /tel|fone|cel|numero|whats|nome|empresa|razao/.test(k));
  if (!temCab) { // sem cabeçalho: a coluna com 10+ dígitos é o telefone; das outras, a primeira é o nome e a segunda a empresa
    const brutas = E.lerCSV('a;b;c;d;e;f;g;h\n' + txt.replace(/,/g, txt.includes(';') ? ',' : ';')).map(o => Object.values(o));
    linhas = brutas.map(v => { const i = v.findIndex(x => String(x).replace(/\D/g, '').length >= 10); const resto = v.filter((x, j) => j !== i && String(x).trim()); return { nome: resto[0] || '', empresa: resto[1] || '', telefone: i >= 0 ? v[i] : '' }; });
  }
  const pega = (l, re) => { const k = Object.keys(l).find(k => re.test(k)); return k ? String(l[k]).trim() : ''; };
  const jaTem = new Set(S.d.C.map(c => E.telNorm(c.telefone)).filter(Boolean)), vistos = new Set();
  const agora = new Date(), nomeLista = `Lista ${agora.toLocaleDateString('pt-BR', TZ).slice(0, 5)} ${agora.toLocaleTimeString('pt-BR', TZ).slice(0, 5)}`;
  let semTel = 0, dup = 0; const reg = [];
  for (const l of linhas) {
    const tel = pega(l, /^(telefone|tel|fone|celular|cel|numero|whatsapp|whats|phone|telefone_\w+)$/) || pega(l, /tel|fone|cel|numero|whats|phone/);
    const d = String(tel).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').replace(/^0+/, '');
    if (d.length < 10 || d.length > 11) { semTel++; continue; }
    const n = E.telNorm(d); if (jaTem.has(n) || vistos.has(n)) { dup++; continue; } vistos.add(n);
    reg.push({ nome: pega(l, /^(nome|contato|nome_contato|responsavel|lead)$/) || pega(l, /nome|contato/) || null, empresa_nome: pega(l, /^(empresa|empresa_nome|razao_social|companhia|conta|nome_empresa)$/) || pega(l, /empresa|razao|company|conta/) || null, telefone: d, origem: nomeLista, entrada_base: agora.toISOString().slice(0, 10) });
  }
  if (!reg.length) { out.innerHTML = `<span class="erro">Nenhum número válido para importar.${semTel ? ` ${semTel} sem telefone válido.` : ''}${dup ? ` ${dup} repetido(s).` : ''}</span>`; return; }
  out.textContent = 'Importando…';
  for (let i = 0; i < reg.length; i += 500) { const { error } = await sb.from('contatos').insert(reg.slice(i, i + 500)); if (error) { out.innerHTML = `<span class="erro">Erro: ${esc(error.message)}</span>`; return; } }
  localStorage.setItem(LISTA_K, nomeLista);
  await carregar(); toast(`${reg.length} contato(s) na lista "${nomeLista}".`);
  ir('discador'); setTimeout(() => { if ($('dImpR')) $('dImpR').textContent = `${reg.length} importado(s)${semTel ? `; ${semTel} sem telefone válido` : ''}${dup ? `; ${dup} repetido(s) ignorado(s)` : ''}.`; }, 300);
}
function desenhaDial() {
  if (!$('dSt')) return;
  const st = DIAL.st, c = DIAL.cfg(), k = DIAL.cont(), pc = k.total ? k.curtas / k.total : 0;
  $('dSt').innerHTML = `${st.registrado ? '<span class="selo ok">Ramal conectado</span>' : '<span class="selo pend">Ramal desconectado</span>'} ${st.rodando ? '<b>Discando</b>' : 'Parado'} · fila: ${st.fila.length} lead(s)${st.erro ? ` <span class="erro" style="display:inline">${esc(st.erro)}</span>` : ''}`;
  $('dAviso').innerHTML = c.linhas > 5 ? `<div class="dica">Com ${c.linhas} linhas, quando duas pessoas atendem juntas uma delas cai (abandono). Comece com 3 a 5 e suba olhando a taxa de atendimento.</div>` : '';
  $('dLin').innerHTML = st.linhas.map(l => `<div class="linha"><b>${esc(l.lead.c.nome || l.num)}</b><div class="st ${l.estado === 'conectado' ? 'humano' : l.estado}">${RES_TXT[l.estado] || l.estado}</div></div>`).join('') || '<span class="mut peq">Nenhuma linha ativa.</span>';
  const v = st.emConversa;
  $('dConv').innerHTML = v ? `<div class="atendeu" role="status" aria-live="assertive"><div class="peq" style="letter-spacing:.08em;text-transform:uppercase;color:#7CFFB2">Atendeu · em conversa com você</div>
    <div style="font:700 34px/1.15 'Barlow Condensed',sans-serif;margin-top:6px">${esc(v.lead.c.empresa_nome || 'Empresa não informada')}</div>
    <div style="font-size:20px;margin-top:4px">${esc(v.lead.c.nome || 'Contato sem nome')}${v.lead.c.cargo ? ' · ' + esc(v.lead.c.cargo) : ''}</div>
    <div style="font:600 26px/1.2 'Barlow',sans-serif;margin-top:6px;color:#9CC0FF">${telBR(v.lead.c.telefone)}</div></div>` : '';
  if (v && desenhaDial.ult !== v) { desenhaDial.ult = v; $('dConv').scrollIntoView({ behavior: 'smooth', block: 'center' }); } if (!v) desenhaDial.ult = null;
  document.title = v ? `☎ ${v.lead.c.empresa_nome || v.lead.c.nome || 'Atendeu'} · Coach-SDR` : 'Coach-SDR 2.0 Premium';
  $('dCont').innerHTML = `<table><tbody><tr><th>Discagens</th><td>${nf(k.total)} de ${nf(c.teto)} (teto)</td></tr><tr><th>Atendidas por humano</th><td>${nf(k.humanos)}</td></tr><tr><th>Curtas</th><td>${pct(pc)} ${pc >= 0.85 && k.total >= 50 ? '<span class="erro" style="display:inline">perto do critério de abuso</span>' : ''}</td></tr><tr><th>Abandonos</th><td>${nf(k.abandonos)}</td></tr></tbody></table>`;
  $('dLog').innerHTML = st.log.map(x => `<div>${x.quando.toLocaleTimeString('pt-BR', TZ).slice(0, 5)} · ${esc(x.nome)} · ${RES_TXT[x.resultado] || x.resultado}${x.abandono ? ' · abandono' : ''}</div>`).join('') || '<span class="mut">Nada ainda.</span>';
}

// ---------------- Administração ----------------
function vAdmin(m) {
  const p = S.emp?.perfil || {}, cr = Array.isArray(p.criterios) ? p.criterios : [], R = regras();
  const n = { tentativas: S.d.T.length, contatos: S.d.C.length, radar: S.d.Y.length, oportunidades: S.d.R.length, exercicios: S.d.Q.length };
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Critérios de qualificação (SAL)</h2><p class="mut peq">O copiloto ao vivo (app e extensão) marca cada critério como confirmado, negado ou pendente durante a ligação.</p>
      <div id="crit">${(cr.length ? cr : [{ nome: '', pergunta: '', obrigatorio: true }]).map(linhaCrit).join('')}</div>
      <div class="row mt"><button class="btn s" id="cAdd">+ Critério</button><button class="btn p" id="cSalvar">Salvar critérios</button></div></div>
    <div class="card"><h2>Regras de contato</h2>
      <div class="grid g3"><div><label for="gI">Início (h)</label><input id="gI" type="number" value="${R.horaIni}"></div><div><label for="gF">Fim (h)</label><input id="gF" type="number" value="${R.horaFim}"></div><div><label for="gD">Máx. por dia</label><input id="gD" type="number" value="${R.maxDia}"></div><div><label for="gH">Intervalo (h)</label><input id="gH" type="number" value="${R.intervaloH}"></div><div><label for="gM">Máx. tentativas</label><input id="gM" type="number" value="${R.maxTent}"></div></div>
      <div class="row mt"><button class="btn p" id="gSalvar">Salvar regras</button></div></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><h2>Opt-out (${S.d.O.length})</h2><p class="mut peq">Quem pediu para não ser contatado sai da fila de todo o time.</p>
      <div class="grid g3"><input id="oT" placeholder="Telefone" aria-label="Telefone"><input id="oEm" placeholder="E-mail" aria-label="E-mail"><button class="btn p" id="oAdd">Adicionar</button></div>
      <div class="tbl mt"><table><tbody>${S.d.O.map(o => `<tr><td>${esc(o.telefone || '')} ${esc(o.email || '')}</td><td class="mut peq">${esc(o.motivo || '')}</td><td>${dataBR(o.criado)}</td></tr>`).join('') || '<tr><td class="mut">Nenhum.</td></tr>'}</tbody></table></div></div>
    <div class="card"><h2>Plano grátis: uso e limites</h2>
      <table><tbody>
        <tr><th>Banco (registros desta empresa)</th><td>${Object.entries(n).map(([k, v]) => `${k}: ${nf(v)}`).join(' · ')}</td></tr>
        <tr><th>Supabase grátis</th><td>500 MB de banco · 1 GB de arquivos · 50 MB por arquivo · pausa após 7 dias sem uso</td></tr>
        <tr><th>Edge Functions</th><td>500 mil chamadas/mês. Cada briefing, lote de resgate, fala do roleplay ou avaliação = 1 chamada.</td></tr>
        <tr><th>Gemini (cota grátis)</th><td>Limite diário por modelo; quando acaba, a IA avisa e as telas continuam funcionando sem ela.</td></tr>
      </tbody></table><p class="peq mut">Os números acima são os registros visíveis para você. O uso total do projeto fica no painel do Supabase.</p>
      <div class="row mt"><button class="btn" id="xExp">Exportar tentativas (CSV)</button></div></div>
  </div>`;
  $('cAdd').onclick = () => $('crit').insertAdjacentHTML('beforeend', linhaCrit({ nome: '', pergunta: '', obrigatorio: false }));
  $('cSalvar').onclick = async () => {
    const lista = [...document.querySelectorAll('#crit .cr')].map(d => ({ nome: d.querySelector('[data-c=n]').value.trim(), pergunta: d.querySelector('[data-c=p]').value.trim(), obrigatorio: d.querySelector('[data-c=o]').checked })).filter(x => x.nome);
    await salvarPerfil({ criterios: lista }, 'Critérios salvos. O copiloto usa na próxima ligação.');
  };
  $('gSalvar').onclick = () => salvarPerfil({ regras: { horaIni: +$('gI').value, horaFim: +$('gF').value, maxDia: +$('gD').value, intervaloH: +$('gH').value, maxTent: +$('gM').value } }, 'Regras salvas.');
  $('oAdd').onclick = async () => { const t = $('oT').value.trim(), e = $('oEm').value.trim(); if (!t && !e) return; const { error } = await sb.from('optout').insert({ telefone: t || null, email: e || null, motivo: 'Adicionado pelo administrador' }); if (error) return toast('Erro: ' + error.message); await carregar(); ir('admin'); };
  $('xExp').onclick = () => S.d.T.length ? E.baixarCSV('tentativas.csv', S.d.T.map(t => ({ quando: t.quando, sdr: nomeSdr(t.user_id), resultado: t.resultado, origem: t.origem || '', idade_base_dias: t.idade_base_dias ?? '', conversa_util: t.conversa_util, agendou: t.agendou, sal: t.sal, compareceu: t.compareceu ?? '', venda: t.venda ?? '', receita: t.receita ?? '', sintetico: t.sintetico }))) : toast('Nada para exportar.');
}
const linhaCrit = c => `<div class="cr grid" style="grid-template-columns:1.1fr 1.4fr auto;gap:8px;margin-top:8px"><input data-c="n" placeholder="Critério (ex.: decisor envolvido)" value="${esc(c.nome)}" aria-label="Critério"><input data-c="p" placeholder="Pergunta sugerida" value="${esc(c.pergunta)}" aria-label="Pergunta sugerida"><label style="margin:0;align-self:center;text-transform:none"><input data-c="o" type="checkbox" style="width:auto" ${c.obrigatorio ? 'checked' : ''}> obrigatório</label></div>`;
async function salvarPerfil(parcial, ok) {
  const perfil = { ...(S.emp.perfil || {}), ...parcial };
  const { error } = await sb.from('empresas').update({ perfil }).eq('id', S.emp.id);
  if (error) return toast('Erro: ' + error.message);
  S.emp.perfil = perfil; localStorage.setItem('sp:perfil', JSON.stringify({ nome: S.emp.nome, perfil, papel: S.mem.papel, em: Date.now() })); toast(ok);
}

const VIEWS = { inicio: vInicio, fila: vFila, radar: vRadar, recovery: vRecovery, performance: vPerformance, academy: vAcademy, revenue: vRevenue, discador: vDiscador, admin: vAdmin };

// ---------------- início da sessão ----------------
async function abrir(user) {
  S.eu = user; $('entrar').classList.add('hidden'); $('app').classList.remove('hidden');
  const main = $('conteudo'); main.innerHTML = '<div class="carreg">Carregando sua empresa…</div>';
  const { data: mem } = await sb.from('membros').select('*').eq('user_id', user.id).maybeSingle();
  if (!mem) { main.innerHTML = vazio('Você ainda não está em uma empresa', 'Crie a empresa ou entre com o código do gestor no <a href="painel.html">Painel</a> (botão Empresa). Depois volte aqui.'); return; }
  S.mem = mem;
  const [{ data: emp }, { data: time }] = await Promise.all([sb.from('empresas').select('*').eq('id', mem.empresa_id).single(), sb.from('membros').select('*').eq('empresa_id', mem.empresa_id)]);
  S.emp = emp; S.time = time || [];
  $('quem').innerHTML = `${esc(user.email)}<br><b>${esc(emp?.nome || '')}</b> · ${mem.papel === 'gestor' ? 'gestor' : 'SDR'}`;
  const v = localStorage.getItem('coach:visao'); S.visao = mem.papel === 'gestor' ? (v || 'gestor') : 'sdr';
  try { await carregar(); } catch (e) { main.innerHTML = `<div class="erro">Não consegui ler os dados: ${esc(e.message)}. Se a mensagem fala de tabela inexistente, a migração v2 ainda não foi aplicada.</div>`; return; }
  faixa(); const h = location.hash.slice(1); ir(VIEWS[h] ? h : 'inicio');
}
$('eF').onsubmit = async e => {
  e.preventDefault(); $('eM').textContent = '';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('eE').value.trim(), password: $('eP').value });
  if (error) { $('eM').textContent = /invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message; return; }
  abrir(data.user);
};
const { data: ses } = await sb.auth.getSession();
if (ses.session) abrir(ses.session.user); else $('entrar').classList.remove('hidden');
