// Coach-SDR 2.0 Premium · plataforma web (SDR, gestor e administrador) — rodada P0.
// • Papéis reais (sdr/gestor/admin) vindos de membros.papel; a autorização de verdade é a RLS do banco
//   (supabase/migracao-papeis.sql). A interface só organiza e explica.
// • Modo de trabalho separado do papel: Minha operação / Gestão da equipe / Administração.
// • Rotas por hash com histórico (Voltar funciona), guarda de rota com mensagem, contexto preservado por módulo.
// • Copiloto (extensão/app de PC) e Discagem Infinita independentes; nenhuma chamada começa sozinha.
import { sb } from './lib/sb.js';
import * as E from './lib/estat.js';
import * as A from './lib/acesso.js';
import { $, esc, toast, erroHumano, traduzErro, abrirPainel, fecharPainel, fecharPainelAoNavegar, confirmar, configurarComandos, iniciarComandos, abrirComandos } from './lib/ui.js';
import { configurarContexto, ctx, persistirCampos, ultimaRota, areaAtual, sessao, preferencia, barraRecolhida, haQuanto } from './lib/contexto.js';
import { detectarCopiloto, estadoCopiloto, aoMudarCopiloto, textoCopiloto, pedirAbrirCopiloto, DOWNLOADS, estadoMicrofone } from './lib/ponte-copiloto.js';

// telefone para exibição (mesma regra de lib/importacao.js, sem carregar o módulo de importação na abertura)
const formatarTel = t => { const d = E.telNorm(t); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d; };
const pct = (x, d = 1) => x == null || isNaN(x) ? '–' : (x * 100).toFixed(d).replace('.', ',') + '%';
const brl = x => x == null || isNaN(x) ? '–' : x.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const nf = x => Number(x || 0).toLocaleString('pt-BR');
const TZ = { timeZone: 'America/Sao_Paulo' };
const dataBR = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', TZ) : '–';
const horaBR = iso => iso ? new Date(iso).toLocaleTimeString('pt-BR', { ...TZ, hour: '2-digit', minute: '2-digit' }) : '';
const hojeBR = () => new Date().toLocaleDateString('pt-BR', TZ);
const SELO = { demo: '<span class="selo demo">Demonstração</span>', pend: '<span class="selo pend">Integração pendente</span>', ilu: '<span class="selo ilu">Dados de exemplo (ilustrativo)</span>', piloto: '<span class="selo pend">Piloto</span>' };

const S = { eu: null, mem: null, papel: 'sdr', time: [], emp: null, area: 'op', mod: null, d: {}, mig: null, online: navigator.onLine, DIAL: null };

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
const gestao = () => S.area !== 'op';
// responsável do lead: responsavel_id (após a migração) ou, antes dela, quem importou (user_id)
const dono = c => c.responsavel_id !== undefined ? c.responsavel_id : c.user_id;
const meus = arr => gestao() ? arr : arr.filter(r => r.user_id === S.eu.id);
const meusLeads = () => gestao() ? S.d.C : S.d.C.filter(c => dono(c) === S.eu.id);
const listaDe = c => c.lista || c.origem || 'Sem lista';
const nomeSdr = id => { const m = S.time.find(t => t.user_id === id); return m ? (m.nome || (m.email || '').split('@')[0] || 'SDR') : (id ? 'Fora do time' : 'Sem responsável'); };
const primeiroNome = () => { const m = S.time.find(t => t.user_id === S.eu.id); return (m?.nome || S.eu.user_metadata?.nome || S.eu.email.split('@')[0]).split(' ')[0]; };
const temSint = arr => arr.some(r => r.sintetico);
const regras = () => ({ horaIni: 8, horaFim: 18, maxDia: 1, intervaloH: 4, maxTent: 8, ...(S.emp?.perfil?.regras || {}) });
const metas = () => ({ ligacoesDia: null, reunioesDia: null, ...(S.emp?.perfil?.metas || {}) });
const papelTxt = p => A.PAPEIS[A.normPapel(p)];

// ---------------- navegação ----------------
const rotaDoHash = () => decodeURIComponent(location.hash.slice(1)).split('?')[0];
function ir(k) {
  const r = A.ROTA[k]; if (r && r.href) { location.href = r.href; return; }
  if (rotaDoHash() === k) render(k); else location.hash = k;
}
window.addEventListener('hashchange', () => { if (S.mem) render(rotaDoHash()); });
function irParaArea(area) {
  if (!A.areasDe(S.papel).includes(area)) return;
  const ult = ultimaRota.ler(area); ir(ult && A.podeRota(S.papel, ult) && A.ROTA[ult].area === area ? ult : A.INICIO_DA_AREA[area]);
}
function aviso(html) { const a = $('aviso'); a.innerHTML = html || ''; a.classList.toggle('hidden', !html); }
const quemAcessa = r => r.papeis.includes('gestor') ? 'Esta área é do gestor e do administrador.' : 'Esta área é só do administrador.';

async function render(k) {
  fecharPainelAoNavegar();
  if (S.mod) ctx.salvar(S.mod, { rolagem: scrollY });
  let msg = '';
  if (!k) k = A.INICIO_DA_AREA[S.area];
  let r = A.ROTA[k];
  if (!r || r.href) { msg = r ? '' : 'Página não encontrada. Voltamos para o início.'; k = A.INICIO_DA_AREA[S.area]; r = A.ROTA[k]; history.replaceState(history.state, '', '#' + k); }
  if (!A.podeRota(S.papel, k)) {
    msg = `Você não tem acesso a <b>${esc(r.t)}</b> com o papel ${esc(papelTxt(S.papel))}. ${quemAcessa(r)} Se precisar, fale com seu gestor.`;
    k = 'inicio'; r = A.ROTA[k]; history.replaceState(history.state, '', '#' + k);
  }
  if (r.area !== S.area) { S.area = r.area; areaAtual.salvar(S.area); }
  ultimaRota.salvar(S.area, k);
  S.mod = k; menu(); areasUI(); aviso(msg); faixa();
  $('titulo').textContent = r.t; $('sub').textContent = r.sub || ''; if (!S.DIAL?.st?.emConversa) document.title = `${r.t} · Coach-SDR`;
  $('nav').classList.remove('aberto'); $('bMenu').setAttribute('aria-expanded', 'false');
  const main = $('conteudo'); main.innerHTML = '<div class="grid g3"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
  try { await VIEWS[k](main); }
  catch (e) { main.innerHTML = erroHumano({ oque: 'Não consegui abrir esta tela.', afetado: r.t, continua: 'os outros módulos e a barra de operação', resolver: traduzErro(e), tecnico: e.message, tentar: true }); main.querySelector('[data-tentar]')?.addEventListener('click', () => render(k)); }
  if (S.mod !== k) return; // outra navegação aconteceu durante o carregamento
  persistirCampos(main, k);
  const rol = ctx.ler(k).rolagem || 0; requestAnimationFrame(() => scrollTo(0, rol));
  if (S.jaNavegou) main.focus({ preventScroll: true }); // na abertura não rouba o foco (o 1º Tab é o "Pular para o conteúdo")
  S.jaNavegou = true;
  barra();
}
const GRP_K = 'coach:menu:abertos';
function menu() {
  const areas = A.areasDe(S.papel), abertos = JSON.parse(sessionStorage.getItem(GRP_K) || '{}');
  $('menu').innerHTML = areas.map(ar => {
    const aberto = areas.length === 1 || ar === S.area || abertos[ar];
    return `<button type="button" class="grp" data-grp="${ar}" aria-expanded="${aberto}" aria-controls="g-${ar}" ${areas.length === 1 ? 'disabled' : ''}>${A.AREAS[ar]}${areas.length > 1 ? `<span class="chev" aria-hidden="true">${aberto ? '▾' : '▸'}</span>` : ''}</button>
      <div id="g-${ar}" class="grpItens" ${aberto ? '' : 'hidden'}>` + A.rotasDaArea(S.papel, ar).map(r => r.href
      ? `<a class="ext" href="${r.href}">${esc(r.t)}</a>`
      : `<button type="button" data-m="${r.k}" class="${S.mod === r.k ? 'on' : ''}" ${S.mod === r.k ? 'aria-current="page"' : ''}>${esc(r.t)}${r.tag ? `<span class="rt">${esc(r.tag)}</span>` : ''}</button>`).join('') + '</div>';
  }).join('');
}
function areasUI() {
  const areas = A.areasDe(S.papel), el = $('areas');
  el.classList.toggle('hidden', areas.length < 2);
  el.innerHTML = areas.map(a => `<button type="button" data-area="${a}" aria-pressed="${S.area === a}">${A.AREAS[a]}</button>`).join('');
}
document.addEventListener('click', e => {
  const b = e.target.closest('#menu button[data-m]'); if (b) return ir(b.dataset.m);
  const gr = e.target.closest('#menu [data-grp]'); if (gr) { const ab = JSON.parse(sessionStorage.getItem(GRP_K) || '{}'); ab[gr.dataset.grp] = gr.getAttribute('aria-expanded') !== 'true'; sessionStorage.setItem(GRP_K, JSON.stringify(ab)); return menu(); }
  const a = e.target.closest('[data-area]'); if (a) return irParaArea(a.dataset.area);
  const g = e.target.closest('[data-ir]'); if (g) return ir(g.dataset.ir);
  const lead = e.target.closest('[data-lead]'); if (lead && !e.target.closest('input,button,a,select')) return abrirLead(lead.dataset.lead, lead);
  const sdr = e.target.closest('[data-sdr]'); if (sdr && !e.target.closest('input,button,a,select')) return abrirSdr(sdr.dataset.sdr, sdr);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const row = e.target.closest && e.target.closest('tr[data-lead],tr[data-sdr]'); if (!row || e.target !== row) return;
  e.preventDefault(); row.dataset.lead ? abrirLead(row.dataset.lead, row) : abrirSdr(row.dataset.sdr, row);
});
$('bMenu').onclick = () => { const on = $('nav').classList.toggle('aberto'); $('bMenu').setAttribute('aria-expanded', String(on)); };
$('bSair').onclick = async () => { if (S.DIAL?.st?.rodando || S.DIAL?.st?.emConversa) { if (!await confirmar({ titulo: 'Sair durante a operação?', texto: 'A discagem está ativa. Sair encerra as linhas que estão tocando e a conversa atual.', ok: 'Sair mesmo assim', perigo: true })) return; S.DIAL.sair(); } await sb.auth.signOut(); location.reload(); };
$('bCmd').onclick = () => abrirComandos();
function faixa() {
  const f = $('faixa'); const partes = [];
  if (gestao() && (temSint(S.d.T || []) || temSint(S.d.C || []))) partes.push('Esta empresa tem <b>dados sintéticos de demonstração</b> (marcados como ilustrativos). Importe seus dados reais em <a href="#importar">Importar lista</a> para substituir.');
  if (S.mig === false && A.normPapel(S.papel) !== 'sdr') partes.push('A <b>migração de papéis (P0) ainda não foi aplicada</b> no banco: convites por papel e importação guiada ficam indisponíveis, e a separação de dados entre SDRs ainda depende das regras antigas. Rode <code>supabase/migracao-papeis.sql</code>.');
  f.innerHTML = partes.join(' '); f.classList.toggle('hidden', !partes.length);
}
window.addEventListener('online', () => { S.online = true; barra(); toast('Conexão de volta.'); });
window.addEventListener('offline', () => { S.online = false; barra(); toast('Sem internet: o que está na tela continua aqui; ações que salvam vão falhar até a conexão voltar.', 6000); });

// ---------------- helpers visuais ----------------
const kpi = (l, v, s, def) => `<div class="card kpi"${def ? ` title="${esc(def)}"` : ''}><div class="l">${l}</div><div class="v">${v}</div><small>${s || ''}</small></div>`;
const vazio = (t, s, acoes = '') => `<div class="vazio"><b>${t}</b>${s}${acoes ? `<div class="row mt" style="justify-content:center">${acoes}</div>` : ''}</div>`;
const atalho = (m, t, s) => `<button class="card lnk" data-ir="${m}" style="text-align:left"><h3>${t}</h3><span class="mut peq">${s}</span></button>`;

// ---------------- barra persistente de operação ----------------
const RES_TXT = { tocando: 'tocando…', analisando: 'atendeu · analisando', conectado: 'conectado com você', humano: 'humano', caixa_postal: 'caixa postal', ocupado: 'ocupado', invalido: 'número inválido', sem_resposta: 'sem resposta' };
let MIC = 'desconhecido';
async function barra() {
  const el = $('barra'); if (!S.mem) return;
  el.classList.remove('hidden');
  const rec = barraRecolhida.ler(); el.classList.toggle('recolhida', rec); document.body.classList.toggle('com-barra-recolhida', rec);
  const cp = estadoCopiloto(), D = S.DIAL, st = D?.st;
  const dTxt = !D ? 'Desligada' : st.emConversa ? 'Em conversa' : st.rodando ? `Discando · ${st.linhas.length} linha(s)` : st.registrado ? 'Pausada' : 'Parada';
  const dPt = !D ? '' : st.emConversa || st.rodando ? 'ok' : st.registrado ? 'warn' : '';
  const conv = st?.emConversa, prox = st?.rodando ? st.fila[0] : null;
  const micTxt = { granted: 'Permitido', denied: 'Bloqueado', prompt: 'Não pedido', desconhecido: 'Não pedido' }[MIC] || 'Não pedido';
  el.innerHTML = `
    <div class="seg"><span class="rot">Copiloto</span><span class="est"><i class="pt ${cp.ativo ? 'ok' : cp.detectada ? 'on' : ''}"></i><span class="val" title="${esc(textoCopiloto(cp))}">${cp.ativo ? 'Ativo' : cp.detectada ? 'Extensão detectada' : 'Extensão não detectada'}</span></span><button class="btn s" type="button" data-b="copiloto">${cp.detectada ? 'Abrir' : 'Como usar'}</button></div>
    <div class="seg"><span class="rot">Discagem</span><span class="est"><i class="pt ${dPt}"></i><span class="val">${esc(dTxt)}</span></span>${st?.rodando ? '<button class="btn s" type="button" data-b="pausar">Pausar</button>' : '<button class="btn s" type="button" data-b="discagem">Abrir</button>'}</div>
    <div class="seg"><span class="rot">Chamada</span><span class="val">${conv ? `${esc(conv.lead.c.nome || conv.lead.c.empresa_nome || 'Em conversa')} · ${tempo(conv.atendeuEm)}` : 'Nenhuma'}</span>${conv ? '<button class="btn s d" type="button" data-b="desligar">Desligar</button>' : ''}</div>
    ${st?.rodando ? `<div class="seg"><span class="rot">Próximo</span><span class="val">${prox ? esc(prox.c.nome || prox.c.empresa_nome || 'lead') : 'Aguardando próximo lead'}</span></div>` : ''}
    <div class="seg"><span class="rot">Microfone</span><span class="val" title="Consultamos só a permissão do navegador; o microfone é pedido apenas quando uma ferramenta precisa dele.">${micTxt}</span></div>
    <div class="seg"><span class="rot">Conexão</span><span class="est"><i class="pt ${S.online ? 'ok' : 'err'}"></i><span class="val">${S.online ? 'Online' : 'Sem internet'}</span></span></div>
    <span class="mini"><i class="pt ${cp.ativo ? 'ok' : cp.detectada ? 'on' : ''}" title="Copiloto"></i><i class="pt ${dPt}" title="Discagem"></i><span class="peq">${conv ? 'Em conversa' : st?.rodando ? 'Discando' : 'Operação'}</span></span>
    <button class="btn s recolher" type="button" data-b="recolher" aria-expanded="${!rec}">${rec ? 'Mostrar barra' : 'Recolher'}</button>`;
}
const tempo = t0 => { if (!t0) return '00:00'; const s = Math.round((Date.now() - t0) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
$('barra').addEventListener('click', e => {
  const b = e.target.closest('[data-b]'); if (!b) return;
  const a = b.dataset.b;
  if (a === 'recolher') { barraRecolhida.salvar(!barraRecolhida.ler()); barra(); }
  else if (a === 'copiloto') { if (!pedirAbrirCopiloto()) ir('copiloto'); else toast('Pedimos para a extensão abrir o Copiloto.'); }
  else if (a === 'discagem') ir('discador');
  else if (a === 'pausar') S.DIAL?.parar('Discagem pausada. A conversa atual, se houver, continua.');
  else if (a === 'desligar') S.DIAL?.desligar();
});
setInterval(() => { if (S.DIAL?.st?.emConversa || S.DIAL?.st?.rodando) barra(); }, 1000);
setInterval(async () => { const m = await estadoMicrofone(); if (m !== MIC) { MIC = m; barra(); } }, 5000);
aoMudarCopiloto(c => { barra(); const el = $('hCopEst'); if (el) el.innerHTML = `<i class="pt ${c.ativo ? 'ok' : c.detectada ? 'on' : ''}"></i>${esc(textoCopiloto(c))}`; });

// ---------------- painel lateral: lead e SDR ----------------
function motivoBloqueio(c, ts) {
  const R = regras(), agora = new Date();
  const opt = new Set(S.d.O.map(o => E.telNorm(o.telefone)).filter(Boolean)), optE = new Set(S.d.O.map(o => (o.email || '').toLowerCase()).filter(Boolean));
  return opt.has(E.telNorm(c.telefone)) || (c.email && optE.has(c.email.toLowerCase())) ? 'Opt-out: pediu para não ser contatado'
    : ts.some(t => t.agendou) ? 'Já agendou' : ts.length >= R.maxTent ? `Limite de ${R.maxTent} tentativas`
    : ts.filter(t => dataBR(t.quando) === dataBR(agora.toISOString())).length >= R.maxDia ? `Já tentado hoje (máx. ${R.maxDia}/dia)`
    : ts[0] && (agora - new Date(ts[0].quando)) / 36e5 < R.intervaloH ? `Intervalo mínimo de ${R.intervaloH} h` : '';
}
function abrirLead(id, origem) {
  const c = S.d.C.find(x => String(x.id) === String(id)); if (!c) return toast('Lead não encontrado (pode ter sido redistribuído).');
  const ts = S.d.T.filter(t => t.contato_id === c.id).sort((a, b) => new Date(b.quando) - new Date(a.quando));
  const bloq = motivoBloqueio(c, ts), rk = `coach:nota:${S.eu.id}:${c.id}`;
  abrirPainel({ titulo: c.nome || c.empresa_nome || 'Lead', origem, html: `
    <p class="mut peq">${esc(c.empresa_nome || 'Empresa não informada')}${c.cargo ? ' · ' + esc(c.cargo) : ''}</p>
    ${bloq ? `<div class="dica mb8"><b>Fora da fila agora:</b> ${esc(bloq)}</div>` : ''}
    <dl><dt>Telefone</dt><dd>${esc(formatarTel(c.telefone || '') || '—')}</dd><dt>E-mail</dt><dd>${esc(c.email || '—')}</dd>
      <dt>Lista</dt><dd>${esc(listaDe(c))}</dd><dt>Origem</dt><dd>${esc(c.origem || '—')}</dd><dt>Segmento</dt><dd>${esc(c.segmento || '—')}</dd>
      <dt>Entrada na base</dt><dd>${c.entrada_base ? dataBR(c.entrada_base + 'T12:00:00') : '—'}</dd>${gestao() ? `<dt>Responsável</dt><dd>${esc(nomeSdr(dono(c)))}</dd>` : ''}</dl>
    <h3 class="mt">Histórico (${ts.length})</h3>
    ${ts.length ? `<ul class="peq">${ts.slice(0, 12).map(t => `<li>${dataBR(t.quando)} ${horaBR(t.quando)} · ${esc(RES_TXT[t.resultado] || t.resultado)}${t.agendou ? ' · <b>agendou</b>' : ''}${t.sal ? ' · SAL' : ''}${gestao() ? ' · ' + esc(nomeSdr(t.user_id)) : ''}</li>`).join('')}</ul>` : '<p class="mut peq">Nenhuma tentativa registrada para este lead.</p>'}
    <label for="pNota">Anotação rápida</label><textarea id="pNota" style="min-height:80px" placeholder="Rascunho salvo neste navegador (não vai para o CRM)">${esc(sessionStorage.getItem(rk) || '')}</textarea>
    <p class="peq mut">Rascunho local: fica aqui se você trocar de tela, até fechar o navegador.</p>
    <div class="row mt"><button class="btn" type="button" id="pRadar">Pesquisar empresa no Radar</button>${c.telefone ? `<button class="btn s" type="button" id="pCop">Copiar telefone</button>` : ''}</div>`,
    aoAbrir: corpo => {
      corpo.querySelector('#pNota').addEventListener('input', e => sessionStorage.setItem(rk, e.target.value));
      corpo.querySelector('#pRadar').onclick = () => { ctx.salvar('radar', { campos: { ...(ctx.ler('radar').campos || {}), rA: c.empresa_nome || '', rP: [c.nome, c.cargo].filter(Boolean).join(', ') } }); ir('radar'); };
      const cp = corpo.querySelector('#pCop'); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(c.telefone); toast('Telefone copiado.'); } catch { toast('Não consegui copiar; selecione o número.'); } };
    }
  });
}
function statsSdr(uid, dias = 14) {
  const desde = Date.now() - dias * 864e5, T = S.d.T.filter(t => t.user_id === uid && new Date(t.quando) >= desde);
  const c = T.filter(t => t.resultado === 'humano').length, s = T.filter(t => t.sal).length, ag = T.filter(t => t.agendou).length;
  const hoje = S.d.T.filter(t => t.user_id === uid && dataBR(t.quando) === hojeBR()).length;
  const carteira = S.d.C.filter(x => dono(x) === uid).length;
  return { T, n: T.length, c, s, ag, hoje, carteira };
}
function abrirSdr(uid, origem) {
  const m = S.time.find(t => t.user_id === uid); const st = statsSdr(uid), Q = S.d.Q.filter(q => q.user_id === uid);
  const ic = E.wilson(st.c, st.n);
  abrirPainel({ titulo: nomeSdr(uid), origem, html: `
    <p class="mut peq">${esc(m?.email || '')} · ${esc(papelTxt(m?.papel))}</p>
    <div class="grid g2 mt">${kpi('Tentativas (14 dias)', nf(st.n), `${nf(st.hoje)} hoje`)}${kpi('Conexão humana', st.n ? pct(st.c / st.n) : '—', st.n ? `n=${st.n} · IC95% ${pct(ic[0], 0)}–${pct(ic[1], 0)}` : 'sem dados')}
      ${kpi('Agendamentos', nf(st.ag), `${nf(st.s)} SAL(s)`)}${kpi('Leads na carteira', nf(st.carteira), 'atribuídos agora')}</div>
    ${st.n < 20 ? '<p class="dica mt">Amostra pequena (menos de 20 tentativas em 14 dias): use como pista, não como conclusão.</p>' : ''}
    <h3 class="mt">Treinos na Academy</h3><p class="peq">${Q.length ? `${Q.length} treino(s); última nota ${esc(Q[Q.length - 1].nota ?? '–')}/10.` : 'Nenhum treino registrado.'}</p>
    <div class="row mt"><a class="btn" href="painel.html">Ver ligações e feedbacks no Painel ↗</a><button class="btn" type="button" id="pRed">Ver leads deste SDR</button></div>
    <p class="peq mut mt">Transcrições, gravações e feedback por etapa SPIN ficam no Painel (filtro por SDR). Comentários do gestor e plano de desenvolvimento: próxima rodada (P1).</p>`,
    aoAbrir: corpo => { corpo.querySelector('#pRed').onclick = () => { ctx.salvar('base', { campos: { ...(ctx.ler('base').campos || {}), bResp: uid } }); ir('base'); }; }
  });
}

// ---------------- Início do SDR (Minha operação) ----------------
function hojeDe(T) { const h = hojeBR(); return T.filter(t => dataBR(t.quando) === h); }
function listasDoSdr() {
  const g = new Map(); for (const c of meusLeads()) { const k = listaDe(c); g.set(k, (g.get(k) || 0) + 1); }
  return [...g.entries()].sort((a, b) => b[1] - a[1]);
}
const LISTA_K = () => `coach:dial:lista:${S.eu.id}`;
const COMCOP_K = () => `coach:dial:copiloto:${S.eu.id}`;
function listaSelecionada() { const l = localStorage.getItem(LISTA_K()), ls = listasDoSdr(); return ls.find(x => x[0] === l) ? l : (ls[0] ? ls[0][0] : null); }
const MODO_TXT = { copiloto: 'Copiloto IA', discagem: 'Discagem Infinita', ambos: 'Discagem com Copiloto' };
function iniciarModo(modo, lista) {
  if ($('hPref')?.checked) { preferencia.salvar(modo); toast('Preferência salva: ' + MODO_TXT[modo] + '.'); }
  if (modo === 'copiloto') { sessao.salvar({ modo, lista: null }); if (!pedirAbrirCopiloto()) ir('copiloto'); else toast('Pedimos para a extensão abrir o Copiloto.'); return; }
  if (lista) localStorage.setItem(LISTA_K(), lista);
  localStorage.setItem(COMCOP_K(), modo === 'ambos' ? '1' : '0');
  sessao.salvar({ modo, lista: lista || listaSelecionada() });
  ir('discador'); // abre a tela da discagem; nenhuma chamada começa sem a pessoa clicar em Iniciar lá
}
async function vInicio(m) {
  const T = meus(S.d.T), tH = hojeDe(T), f = fila(), cp = estadoCopiloto(), ses = sessao.ler(), pref = preferencia.ler();
  const lista = listaSelecionada(), nLista = lista ? f.lista.filter(x => listaDe(x.c) === lista).length : 0, totalMeus = meusLeads().length;
  const conex = tH.filter(t => t.resultado === 'humano').length, ag = tH.filter(t => t.agendou).length, sal = tH.filter(t => t.sal).length;
  const ret = meus(S.d.R).filter(o => ['reagendado', 'em contato'].includes(o.status)).length, me = metas();
  const h = Number(new Date().toLocaleString('en-US', { ...TZ, hour: 'numeric', hour12: false })) % 24;
  const D = S.DIAL?.st, dEst = !D ? 'Parada' : D.emConversa ? 'Em conversa' : D.rodando ? 'Discando' : D.registrado ? 'Pausada (ramal conectado)' : 'Parada';
  const prox = f.lista[0];
  m.innerHTML = `
  <div class="saud"><h2>${h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}, ${esc(primeiroNome())}</h2><span class="mut">${new Date().toLocaleDateString('pt-BR', { ...TZ, weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
  ${ses ? `<div class="continuar" role="region" aria-label="Continuar de onde parei"><div><span class="mut peq">Continuar de onde parei</span><br><b>${esc(MODO_TXT[ses.modo] || 'Sessão')}${ses.lista ? ` · lista “${esc(ses.lista)}”` : ''}</b> <span class="mut peq">· ${haQuanto(ses.quando)}</span></div>
     <button class="btn p ml" type="button" id="hCont">Continuar</button><button class="btn s" type="button" id="hDesc">Descartar</button></div>` : ''}
  <h2>Como você quer trabalhar hoje?</h2>
  <div class="grid g3">
    <div class="card ferr ${pref === 'copiloto' ? 'padrao' : ''}"><div class="row"><h3>Copiloto IA</h3>${pref === 'copiloto' ? '<span class="chip">seu padrão</span>' : ''}</div>
      <p class="peq mut">Orientação durante a ligação no GS Engage, WhatsApp, Meet ou softphone. Não precisa de leads nem de fila.</p>
      <span class="est" id="hCopEst"><i class="pt ${cp.ativo ? 'ok' : cp.detectada ? 'on' : ''}"></i>${esc(textoCopiloto(cp))}</span>
      <button class="btn p" type="button" data-modo="copiloto">Iniciar Copiloto</button></div>
    <div class="card ferr ${pref === 'discagem' ? 'padrao' : ''}"><div class="row"><h3>Discagem Infinita</h3>${SELO.piloto}${pref === 'discagem' ? '<span class="chip">seu padrão</span>' : ''}</div>
      ${totalMeus ? `<p class="peq mut">Sem IA: só discagem e registro do resultado.</p>
      <dl class="peq" style="display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0"><dt class="mut">Lista</dt><dd style="margin:0"><b>${esc(lista || '—')}</b></dd><dt class="mut">Disponíveis agora</dt><dd style="margin:0">${nf(nLista)} de ${nf(totalMeus)} lead(s)</dd><dt class="mut">Estado</dt><dd style="margin:0">${esc(dEst)}</dd></dl>
      <button class="btn p" type="button" data-modo="discagem">Iniciar discagem</button>`
      : `<p class="peq"><b>Você ainda não recebeu uma lista.</b> Enquanto isso, pode utilizar o Copiloto ou treinar.</p><button class="btn" type="button" data-ir="academy">Treinar na Academy</button>`}</div>
    <div class="card ferr ${pref === 'ambos' ? 'padrao' : ''}"><div class="row"><h3>Discagem com Copiloto</h3>${pref === 'ambos' ? '<span class="chip">seu padrão</span>' : ''}</div>
      <p class="peq mut">O discador cuida das chamadas; o Copiloto, da orientação. Ligue e desligue cada um quando quiser: desligar o Copiloto não encerra a chamada.</p>
      ${totalMeus ? '<button class="btn" type="button" data-modo="ambos">Iniciar discagem com Copiloto</button>' : '<p class="peq mut">Disponível quando você receber uma lista.</p>'}</div>
  </div>
  <label class="peq mt8" style="text-transform:none;letter-spacing:0;display:flex;gap:8px;align-items:center"><input type="checkbox" id="hPref" class="chk"> Lembrar minha escolha como modo padrão</label>
  ${pref ? `<button class="lnk peq" type="button" id="hPrefX">Esquecer meu modo padrão (${esc(MODO_TXT[pref])})</button>` : ''}
  <h2 class="mt">Seu dia</h2>
  <div class="kpis">
    ${kpi('Meta diária', me.ligacoesDia ? `${nf(tH.length)}/${nf(me.ligacoesDia)}` : '—', me.ligacoesDia ? `<div class="progresso mt8"><i style="width:${Math.min(100, tH.length / me.ligacoesDia * 100)}%"></i></div>` : 'Sem meta definida (o gestor define em Critérios, regras e metas)', 'Ligações registradas hoje sobre a meta diária de ligações da empresa.')}
    ${kpi('Ligações hoje', nf(tH.length), tH.length ? 'tentativas registradas' : '<span class="semdados" style="font-size:12.5px;margin:0">Sem dados hoje</span>', 'Tentativas registradas hoje (discador ou importação).')}
    ${kpi('Conexões humanas', nf(conex), tH.length ? `taxa ${pct(conex / tH.length)} · n=${tH.length}` : 'taxa: sem dados (0 ligações)', 'Ligações em que uma pessoa atendeu. A taxa só aparece com ligações registradas.')}
    ${kpi('Reuniões agendadas', nf(ag), me.reunioesDia ? `meta ${nf(me.reunioesDia)}/dia` : 'hoje', 'Tentativas marcadas como "agendou". Reunião realizada e SAL são contados à parte.')}
    ${kpi('SALs', nf(sal), 'hoje', 'Reuniões que cumpriram os critérios de qualificação da empresa.')}
    ${kpi('Retornos pendentes', nf(ret), 'no Recovery (em contato/reagendado)', 'Oportunidades do Recovery com status "em contato" ou "reagendado".')}
  </div>
  <div class="grid g2 mt">
    <div class="card dest"><h2>Sua próxima prioridade</h2>
      ${prox ? `<div class="prox"><div><b>${esc(prox.c.nome || '—')}</b><div class="mut peq">${esc(prox.c.empresa_nome || '')} · lista ${esc(listaDe(prox.c))}</div></div>
        <span class="ml">${f.mod.semDados ? '<span class="mut peq">chance: sem histórico ainda</span>' : `chance agora <b>${pct(prox.pr.p)}</b>`}</span><button class="btn s" type="button" data-lead="${esc(prox.c.id)}">Ver lead</button></div>
        ${f.foraHorario ? `<p class="dica mt">Fora do horário de contato (${f.R.horaIni}h–${f.R.horaFim}h, dias úteis). Prepare a lista; ligue no próximo bloco.</p>` : ''}
        <div class="row mt"><button class="btn" type="button" data-ir="fila">Ver todos os meus leads</button></div>`
      : totalMeus ? vazio('Nenhum lead liberado agora', `Seus ${nf(totalMeus)} lead(s) estão bloqueados por horário, intervalo, limite de tentativas ou opt-out. Veja os motivos em Meus leads.`, '<button class="btn" data-ir="fila">Ver motivos</button>')
      : vazio('Você ainda não recebeu uma lista', 'Enquanto isso, pode utilizar o Copiloto ou treinar.', '<button class="btn" data-ir="copiloto">Abrir Copiloto</button><button class="btn" data-ir="academy">Treinar 5 minutos</button>')}</div>
    <div class="card"><h2>Atalhos</h2><div class="grid g2">
      ${atalho('radar', 'Pesquisar um lead', 'Briefing com fontes antes de ligar')}${atalho('recovery', 'Resgatar perdidos', 'Perdidos, no-shows e sem resposta')}
      ${atalho('academy', 'Treinar 5 minutos', 'Roleplay por voz com seus erros reais')}${atalho('evolucao', 'Minha evolução', 'Funil e horários, com amostra')}</div>
      <p class="peq mut mt">Dica: <kbd>Ctrl</kbd> + <kbd>K</kbd> abre a busca de leads, ferramentas e ações de qualquer tela.</p></div>
  </div>`;
  m.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => iniciarModo(b.dataset.modo, b.dataset.modo === 'copiloto' ? null : lista));
  if ($('hCont')) $('hCont').onclick = () => iniciarModo(ses.modo, ses.lista);
  if ($('hDesc')) $('hDesc').onclick = () => { sessao.limpar(); render('inicio'); };
  if ($('hPrefX')) $('hPrefX').onclick = () => { preferencia.limpar(); render('inicio'); };
  if (!cp.verificado) detectarCopiloto().then(c => { const el = $('hCopEst'); if (el && S.mod === 'inicio') el.innerHTML = `<i class="pt ${c.ativo ? 'ok' : c.detectada ? 'on' : ''}"></i>${esc(textoCopiloto(c))}`; });
}

// ---------------- Copiloto IA (estado honesto + como usar) ----------------
async function vCopiloto(m) {
  const cp = estadoCopiloto();
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Estado do Copiloto</h2>
      <p class="est" style="font-size:16px"><i class="pt ${cp.ativo ? 'ok' : cp.detectada ? 'on' : ''}"></i><b>${esc(textoCopiloto(cp))}</b>${cp.versao ? ` <span class="mut peq">versão ${esc(cp.versao)}</span>` : ''}</p>
      ${cp.detectada ? '<p class="peq">A extensão respondeu nesta página. Clique para pedir que ela abra o painel do Copiloto.</p><button class="btn p" type="button" id="cAbrir">Abrir Copiloto na extensão</button>'
      : `<p class="peq">O Copiloto roda <b>na extensão do Chrome</b> ou <b>no app de PC</b>, não dentro desta página. Esta página ainda não consegue confirmar se a extensão está instalada (a versão atual da extensão não responde a esta verificação). Se você já instalou, abra a extensão pelo ícone do Chrome na aba da ligação.</p>
         <div class="row"><button class="btn" type="button" id="cVer">Verificar de novo</button></div>`}
      <h3 class="mt">Funciona sem leads</h3>
      <p class="peq">Use com GS Engage, WhatsApp, Google Meet, softphones ou discadores externos. Não depende de fila, campanha, nem da Discagem Infinita. Se a telefonia interna cair, o Copiloto segue nas ferramentas externas.</p>
      <p class="peq mut">O microfone só é pedido quando o Copiloto começa a ouvir uma ligação, na extensão ou no app.</p></div>
    <div class="card"><h2>Instalar</h2>
      <h3>Extensão do Chrome (2.0 Premium)</h3><p class="peq mut">Copiloto ao vivo nas ligações do navegador.</p><button class="btn p" type="button" id="cExt">Baixar extensão</button> <span id="cExtR" class="peq"></span>
      <details class="mt peq"><summary>Como instalar a extensão</summary><ol><li>Descompacte o arquivo numa pasta fixa (não apague depois).</li><li>No Chrome, abra chrome://extensions e ligue o Modo do desenvolvedor.</li><li>Clique em "Carregar sem compactação" e escolha a pasta.</li><li>Abra a extensão, clique em "Conectar ao Painel" e entre com o mesmo e-mail e senha daqui.</li></ol></details>
      <h3 class="mt">App de PC</h3><p class="peq mut">Para qualquer ligação no computador, com análise de voz.</p>
      <div class="row"><a class="btn" href="${DOWNLOADS.windows}">Windows</a><a class="btn" href="${DOWNLOADS.macArm}">Mac (M1–M4)</a><a class="btn" href="${DOWNLOADS.macIntel}">Mac Intel</a></div>
      <h3 class="mt">Depois da ligação</h3><p class="peq">Resumo, feedback e evidências aparecem em <a href="painel.html">Ligações e feedbacks</a>.</p></div>
  </div>`;
  if ($('cAbrir')) $('cAbrir').onclick = () => { pedirAbrirCopiloto(); sessao.salvar({ modo: 'copiloto', lista: null }); toast('Pedimos para a extensão abrir o Copiloto.'); };
  if ($('cVer')) $('cVer').onclick = async () => { $('cVer').disabled = true; await detectarCopiloto(1200); render('copiloto'); };
  $('cExt').onclick = async () => {
    $('cExtR').textContent = 'Gerando link…';
    const { data, error } = await sb.storage.from('downloads').createSignedUrl(DOWNLOADS.extensao, 300, { download: true });
    if (error || !data) { $('cExtR').innerHTML = '<span class="err-t">A extensão não está disponível para download agora. O Copiloto pelo app de PC continua funcionando.</span>'; return; }
    $('cExtR').textContent = ''; location.href = data.signedUrl;
  };
  // a verificação inicial roda ao abrir o app; se ainda não terminou, atualiza só quando muda de "não detectada" para "detectada"
  if (!cp.verificado) detectarCopiloto().then(c => { if (S.mod === 'copiloto' && c.detectada) render('copiloto'); });
}

// ---------------- Meus leads (Connect) ----------------
function fila(limite = 200, leads = meusLeads()) {
  const T = S.d.T, C = leads, R = regras(), mod = E.modeloConexao(T);
  const agora = new Date(), h = E.horaSP(agora.toISOString()), dow = new Date(agora.toLocaleString('en-US', TZ)).getDay();
  const foraHorario = dow === 0 || dow === 6 || h < R.horaIni || h >= R.horaFim;
  const porC = new Map(); for (const t of T) if (t.contato_id) { const a = porC.get(t.contato_id) || []; a.push(t); porC.set(t.contato_id, a); }
  const taxas = E.taxasFunil(T);
  let bloqueados = 0; const lista = [], motivos = {}, bloq = [];
  for (const c of C) {
    const ts = (porC.get(c.id) || []).sort((a, b) => new Date(b.quando) - new Date(a.quando));
    const motivoB = motivoBloqueio(c, ts);
    if (motivoB) { bloqueados++; motivos[motivoB] = (motivos[motivoB] || 0) + 1; bloq.push({ c, motivo: motivoB, ts: ts.length }); continue; }
    const idade = c.entrada_base ? Math.round((agora - new Date(c.entrada_base)) / 864e5) : null;
    const pr = mod.prever({ hora: h, origem: c.origem, idade });
    const fH = mod.H.get(h), fO = mod.O.get(c.origem || '—'), fI = mod.I.get(E.faixaIdade(idade));
    const pq = [];
    if (mod.semDados) pq.push('sem histórico de ligações: ainda não há como estimar');
    else if (pr.semHist) pq.push(`sem histórico próprio: taxa agregada ${pct(mod.p0)}`);
    if (fH) pq.push(`${E.faixaHora(h)}: ${pct(fH.p)} (n=${fH.n})`);
    if (fO) pq.push(`origem ${c.origem}: ${pct(fO.p)} (n=${fO.n})`);
    if (fI) pq.push(`base ${E.faixaIdade(idade)}: ${pct(fI.p)} (n=${fI.n})`);
    pq.push(`${ts.length} tentativa(s) antes`);
    const eR = taxas.eT ? E.er(pr.p, taxas.pS.p, taxas.pV.p, taxas.eT) : null;
    lista.push({ c, pr, pq, eR, ts: ts.length });
  }
  lista.sort((a, b) => b.pr.p - a.pr.p);
  return { lista: lista.slice(0, limite), total: lista.length, bloqueados, bloq, motivos, foraHorario, mod, R };
}
function tabelaFila(L, curta, semDados) {
  return `<div class="tbl"><table><thead><tr><th>Lead</th><th>Chance de atendimento agora</th>${curta ? '' : `<th>Por quê</th>${gestao() ? '<th>Responsável</th>' : ''}<th>E(R)/tentativa <span class="selo ilu">heurística</span></th>`}</tr></thead><tbody>
  ${L.map(({ c, pr, pq, eR }) => `<tr class="clic" tabindex="0" data-lead="${esc(c.id)}" aria-label="Abrir ${esc(c.nome || 'lead')}"><td><b>${esc(c.nome || '—')}</b><div class="mut peq">${esc(c.empresa_nome || '')}${c.cargo ? ' · ' + esc(c.cargo) : ''} · ${esc(listaDe(c))}</div></td>
  <td style="min-width:150px">${semDados ? '<span class="mut peq">sem histórico ainda</span>' : `<div class="row"><b>${pct(pr.p)}</b><div class="barra" style="flex:1"><i style="width:${Math.min(100, pr.p * 400)}%"></i></div></div><div class="ic95">faixa ${pct(pr.lo)}–${pct(pr.hi)} · n≈${nf(pr.nRef)}${pr.semHist ? ' · taxa agregada' : ''}</div>`}</td>
  ${curta ? '' : `<td class="peq mut">${pq.map(esc).join(' · ')}</td>${gestao() ? `<td class="peq">${esc(nomeSdr(dono(c)))}</td>` : ''}<td>${eR == null || semDados ? '<span class="mut peq">sem vendas no histórico</span>' : brl(eR)}</td>`}</tr>`).join('')}</tbody></table></div>`;
}
function vFila(m) {
  const todos = meusLeads(), ls = listasDoSdr(), cx = ctx.ler('fila').campos || {};
  if (!todos.length) {
    m.innerHTML = A.pode(S.papel, 'importarLista')
      ? vazio('Você ainda não tem leads atribuídos', 'Como gestor, você pode importar uma lista e distribuir para você mesmo ou para o time.', '<button class="btn p" data-ir="importar">Importar lista</button><button class="btn" data-ir="base">Ver leads da equipe</button>')
      : vazio('Você ainda não recebeu uma lista', 'Quando o gestor distribuir leads para você, eles aparecem aqui. Enquanto isso, pode utilizar o Copiloto ou treinar.', '<button class="btn" data-ir="copiloto">Abrir Copiloto</button><button class="btn" data-ir="academy">Treinar</button>');
    return;
  }
  m.innerHTML = `<div class="filtros">
      <div><label for="fQ">Buscar</label><input id="fQ" data-persist="fQ" placeholder="Nome, empresa, cargo…"></div>
      <div><label for="fL">Lista</label><select id="fL" data-persist="fL"><option value="">Todas (${nf(todos.length)})</option>${ls.map(([k, n]) => `<option value="${esc(k)}">${esc(k)} (${nf(n)})</option>`).join('')}</select></div>
      <div><label for="fV">Mostrar</label><select id="fV" data-persist="fV"><option value="livres">Liberados agora</option><option value="bloq">Bloqueados e por quê</option></select></div>
      ${A.pode(S.papel, 'importarLista') ? '<button class="btn s ml" data-ir="importar">Importar lista</button>' : ''}
    </div><div id="fOut"></div>`;
  ['fQ', 'fL', 'fV'].forEach(id => { if (cx[id] != null) $(id).value = cx[id]; $(id).addEventListener('input', desenhaFila); });
  desenhaFila();
}
function desenhaFila() {
  const q = ($('fQ').value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), l = $('fL').value, v = $('fV').value;
  const ok = c => (!l || listaDe(c) === l) && (!q || [c.nome, c.empresa_nome, c.cargo, c.email].join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q));
  const f = fila(5000, meusLeads().filter(ok)), sem = f.mod.semDados;
  $('fOut').innerHTML = `
  ${f.foraHorario ? `<div class="faixa" style="margin:0 0 14px">Fora do horário de contato configurado (${f.R.horaIni}h–${f.R.horaFim}h, dias úteis). A lista mostra a ordem para o próximo bloco; não ligue agora.</div>` : ''}
  <div class="grid g3">
    ${kpi('Liberados agora', nf(f.total), `${nf(f.bloqueados)} bloqueados (opt-out, frequência, limite)`)}
    ${kpi('Taxa de conexão de referência', sem ? '—' : pct(f.mod.p0), sem ? 'sem histórico de ligações: ainda não dá para calcular' : `n = ${nf(f.mod.n)} tentativas ${gestao() ? 'da empresa' : 'suas'}`, 'Proporção de tentativas atendidas por uma pessoa no histórico visível para você.')}
    ${kpi('Regras ativas', `${f.R.maxDia}/dia`, `intervalo ${f.R.intervaloH} h · máx. ${f.R.maxTent} tentativas · ${f.R.horaIni}h–${f.R.horaFim}h`)}
  </div>
  <div class="card mt">${v === 'bloq'
    ? `<h2>Bloqueados (${nf(f.bloqueados)})</h2>${f.bloq.length ? `<div class="bloq">${Object.entries(f.motivos).map(([k, n]) => `<span class="chip">${esc(k)}: ${n}</span>`).join('')}</div><div class="tbl mt"><table><thead><tr><th>Lead</th><th>Motivo</th><th>Tentativas</th></tr></thead><tbody>${f.bloq.slice(0, 200).map(b => `<tr class="clic" tabindex="0" data-lead="${esc(b.c.id)}"><td><b>${esc(b.c.nome || '—')}</b><div class="mut peq">${esc(b.c.empresa_nome || '')}</div></td><td class="peq">${esc(b.motivo)}</td><td>${b.ts}</td></tr>`).join('')}</tbody></table></div>` : vazio('Nenhum bloqueado', 'Todos os leads deste filtro estão liberados.')}`
    : `<div class="row"><h2 class="mb0">Na ordem de agora</h2>${temSint(S.d.T) ? SELO.ilu : ''}<span class="mut peq ml">${sem ? 'Sem histórico de ligações: a ordem é a da lista, sem estimativa.' : 'Ordenada pela chance estimada de atendimento humano (frequências suavizadas). Ranking heurístico.'}</span></div>
      <div class="mt">${f.lista.length ? tabelaFila(f.lista.slice(0, 60), false, sem) : vazio('Nenhum lead liberado neste filtro', 'Troque a lista, limpe a busca ou veja os bloqueados.')}</div>`}</div>`;
}

// ---------------- Coach Radar ----------------
const chave = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function vRadar(m) {
  const cache = S.d.Y.slice().reverse();
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Pesquisar lead</h2>
      <label for="rA">Empresa do lead</label><input id="rA" data-persist="rA" placeholder="Ex.: nome da empresa">
      <div class="grid g2"><div><label for="rS">Site (opcional)</label><input id="rS" data-persist="rS" placeholder="https://"></div><div><label for="rP">Contato (opcional)</label><input id="rP" data-persist="rP" placeholder="Nome e cargo"></div></div>
      <label for="rCrm">Contexto do CRM (opcional, colado)</label><textarea id="rCrm" data-persist="rCrm" style="min-height:70px" placeholder="Anotações, histórico, motivo da perda…"></textarea>
      <div class="row mt"><button class="btn p" id="rB">Gerar briefing</button><label class="peq" style="text-transform:none;margin:0"><input type="checkbox" id="rF" style="width:auto"> ignorar cache</label></div>
      <p class="mut peq">Busca grátis (Google Notícias, Wikipédia, DuckDuckGo e Bing) + Gemini no servidor. Cada busca usa 1 chamada de Edge Function e 1 da cota do Gemini; o cache por empresa evita repetir.</p></div>
    <div class="card"><h2>Briefings salvos da empresa</h2>${cache.length ? `<div class="chips">${cache.slice(0, 30).map(r => `<button class="chip" data-rad="${r.id}">${esc(r.alvo)} · ${dataBR(r.criado)}</button>`).join('')}</div>` : vazio('Nenhum briefing ainda', 'O primeiro briefing de cada empresa fica salvo para todo o time.')}</div>
  </div>
  <div id="rOut" class="mt"></div>`;
  $('rB').onclick = radar;
  m.querySelectorAll('[data-rad]').forEach(b => b.onclick = async () => { const r = S.d.Y.find(x => String(x.id) === b.dataset.rad); const { data } = await sb.from('evidencias').select('*').eq('radar_id', r.id); mostrarRadar(r.briefing, r, data || []); });
}
async function radar() {
  const alvo = $('rA').value.trim(); if (!alvo) { toast('Digite a empresa do lead.'); $('rA').focus(); return; }
  const k = chave(alvo) + (($('rP').value || '').trim() ? '|' + chave($('rP').value) : '');
  const out = $('rOut');
  const cache = S.d.Y.find(r => r.chave === k);
  if (cache && !$('rF').checked) { const { data } = await sb.from('evidencias').select('*').eq('radar_id', cache.id); mostrarRadar(cache.briefing, cache, data || []); toast('Do cache da empresa (sem custo de IA).'); return; }
  out.innerHTML = '<div class="card carreg">Pesquisando fontes públicas e montando o briefing… (10 a 30 s). Pode trocar de tela: os campos ficam salvos.</div>'; $('rB').disabled = true;
  try {
    const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'radar', alvo, site: $('rS').value.trim(), contato: $('rP').value.trim(), crm: $('rCrm').value.trim(), perfil: S.emp?.perfil || {} } });
    if (error || data?.erro) throw new Error(data?.erro || error.message);
    if (cache) await sb.from('radar').delete().eq('id', cache.id);
    const { data: rad, error: e2 } = await sb.from('radar').insert({ alvo, chave: k, briefing: data }).select().single(); if (e2) throw e2;
    const ev = (data.evidencias || []).map(x => { const f = (data.fontes || []).find(f => f.n === Number(x.fonte)); return { radar_id: rad.id, url: f?.url || null, titulo: f?.titulo || null, data_fonte: f?.data || null, trecho: x.trecho || f?.trecho || null, tipo: x.natureza === 'fato' && f ? 'fato' : 'hipotese', confianca: Math.max(0, Math.min(1, Number(x.confianca) || 0)), categoria: x.categoria || null, afirmacao: x.afirmacao }; });
    let evs = []; if (ev.length) { const r = await sb.from('evidencias').insert(ev).select(); evs = r.data || []; }
    S.d.Y.push(rad); if ($('rOut')) mostrarRadar(data, rad, evs);
  } catch (e) { if ($('rOut')) $('rOut').innerHTML = erroHumano({ oque: 'Não consegui gerar o briefing.', afetado: 'a pesquisa do Radar (IA)', continua: 'briefings salvos, discagem, Copiloto e o resto da plataforma', resolver: 'tente de novo em alguns minutos; se a cota diária da IA acabou, ela volta amanhã. Os campos ficaram preenchidos.', tecnico: e.message }); }
  finally { if ($('rB')) $('rB').disabled = false; }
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
  <div class="card dest"><h2>Analisar leads para resgate</h2>
    <p class="mut peq">CSV ou colagem. Colunas: nome; empresa; tipo (perdido, no_show, sem_resposta, material, entrada, antigo); historico (anotações do CRM, motivo da perda, o que foi dito). Fica na sua central de resgate (não entra na lista de discagem).</p>
    <textarea id="recT" data-persist="recT" placeholder="nome;empresa;tipo;historico"></textarea>
    <div class="row mt"><input type="file" id="recF" accept=".csv,text/csv" style="max-width:260px"><button class="btn p" id="recB">Analisar com IA</button><button class="btn s" id="recM">Baixar modelo</button><span class="mut peq">Até 12 por vez · 1 chamada de IA por lote</span></div><p id="recR" class="peq"></p></div>
  <div class="card mt"><h2>Central de resgate (${R.length})</h2>${R.length ? R.map(cardRec).join('') : vazio('Nenhum lead em resgate', 'Cole perdidos, no-shows e leads sem resposta acima.')}</div>`;
  $('recF').onchange = async e => { const f = e.target.files[0]; if (f) { $('recT').value = await f.text(); $('recT').dispatchEvent(new Event('input')); } };
  $('recM').onclick = () => E.baixarCSV('modelo-resgate.csv', [{ nome: 'Fulano (exemplo)', empresa: 'Empresa Exemplo', tipo: 'perdido', historico: 'Perdido em 08/2026 por orçamento; dor: reentregas; disse que voltaria a olhar no 1º semestre.' }]);
  $('recB').onclick = recovery;
  m.querySelectorAll('[data-st]').forEach(s => s.onchange = async () => { const { error } = await sb.from('oportunidades').update({ status: s.value }).eq('id', s.dataset.st); if (error) return toast('Não salvei: ' + traduzErro(error)); const o = S.d.R.find(x => String(x.id) === s.dataset.st); if (o) o.status = s.value; toast('Status atualizado.'); });
}
function cardRec(o) {
  const a = o.analise || {};
  return `<div class="evid ${a.prioridade === 'alta' ? 'fato' : 'hipotese'}"><div class="row"><b>${esc(o.nome)}</b><span class="mut">${esc(o.empresa_nome || '')}</span><span class="chip">${TIPOS[o.tipo] || esc(o.tipo)}</span>${o.sintetico ? SELO.ilu : ''}${gestao() ? `<span class="chip">${esc(nomeSdr(o.user_id))}</span>` : ''}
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
    ctx.salvar('recovery', { campos: {} });
    await carregar(); toast(`${reg.length} lead(s) analisado(s).`); render('recovery');
  } catch (e) { out.innerHTML = erroHumano({ oque: 'Não consegui analisar o lote.', afetado: 'a análise do Recovery (IA)', continua: 'sua central de resgate, discagem e Copiloto', resolver: 'o texto colado continua no campo; tente de novo em alguns minutos.', tecnico: e.message }); $('recB').disabled = false; }
}

// ---------------- Performance (equipe) e Minha evolução (SDR) ----------------
function funil(T) {
  const C = T.filter(t => t.resultado === 'humano');
  const et = [['Tentativas', T.length], ['Conexões humanas', C.length], ['Conversas úteis', T.filter(t => t.conversa_util).length], ['Agendamentos', T.filter(t => t.agendou).length], ['SALs', T.filter(t => t.sal).length], ['Comparecimentos', T.filter(t => t.compareceu === true).length], ['Vendas', T.filter(t => t.venda === true).length]];
  const max = Math.max(1, et[0][1]);
  return `<div class="funil">${et.map(([l, v], i) => `<div class="f"><span>${l}</span><div><div class="b" style="width:${Math.max(0.6, Math.sqrt(v / max) * 100)}%"></div></div><span><b>${nf(v)}</b> ${i ? `<span class="mut peq">${et[i - 1][1] ? pct(v / et[i - 1][1]) : '—'}</span>` : ''}</span></div>`).join('')}</div>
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
  const cx = ks.map(k => g.get(k).c / g.get(k).n);
  const mC = Math.max(...cx, 0.01) * 1.2, mS = Math.max(...ks.map(k => g.get(k).s / g.get(k).n * 100), 0.1) * 1.2;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução mensal de conexão e SAL por 100 tentativas" style="width:100%;height:auto">
    <polyline fill="none" stroke="#1F6BFF" stroke-width="3" points="${serie(o => o.c / o.n, mC)}"/>
    <polyline fill="none" stroke="#CFE0FF" stroke-width="2" stroke-dasharray="5 4" points="${serie(o => o.s / o.n * 100, mS)}"/>
    ${ks.map((k, i) => `<text x="${xs(i)}" y="${H - 10}" text-anchor="middle">${k.slice(5)}/${k.slice(2, 4)} (n=${g.get(k).n})</text><text x="${xs(i)}" y="${H - P - cx[i] / mC * (H - 2 * P) - 8}" text-anchor="middle" style="fill:#3D8BFF">${pct(cx[i], 1)}</text>`).join('')}
  </svg><p class="peq mut"><b style="color:#1F6BFF">━</b> conexão humana · <b style="color:#CFE0FF">┅</b> SAL por 100 tentativas</p>`;
}
function alertas(T) {
  const Al = [], porS = new Map(); for (const t of T) { const a = porS.get(t.user_id) || []; a.push(t); porS.set(t.user_id, a); }
  const tot = T.filter(t => t.resultado === 'humano').length / Math.max(1, T.length), salC = T.filter(t => t.sal).length / Math.max(1, T.filter(t => t.resultado === 'humano').length);
  for (const [u, a] of porS) {
    const c = a.filter(t => t.resultado === 'humano'), s = c.filter(t => t.sal), ic = E.wilson(s.length, c.length);
    if (c.length >= 20 && ic[1] < salC) Al.push({ u, tipo: 'execucao', txt: `<b>${esc(nomeSdr(u))}</b> converte conexões em SAL abaixo do time: ${pct(s.length / c.length)} (IC95% ${pct(ic[0], 0)}–${pct(ic[1], 0)}, n=${c.length}) contra ${pct(salC)}. Ação: revisar as ligações conectadas e treinar Implicação e Compromisso na Academy.` });
    const ic2 = E.wilson(c.length, a.length);
    if (a.length >= 50 && ic2[1] < tot) Al.push({ u, tipo: 'base', txt: `<b>${esc(nomeSdr(u))}</b> conecta menos que o time (${pct(c.length / a.length)}, n=${a.length}). Antes de cobrar volume, compare origem e idade da base: pode ser lista, não esforço.` });
  }
  const H = E.porFator(T, t => E.horaSP(t.quando), tot).filter(h => h.n >= 40).sort((a, b) => b.p - a.p);
  if (H.length >= 3) Al.push({ tipo: 'horario', txt: `Melhor horário medido: <b>${E.faixaHora(H[0].k)}</b> (${pct(H[0].p)}, n=${H[0].n}); pior: ${E.faixaHora(H[H.length - 1].k)} (${pct(H[H.length - 1].p)}, n=${H[H.length - 1].n}). Correlação, não causa: confirme com teste A/B de horário.` });
  const vel = T.filter(t => (t.idade_base_dias ?? 0) >= 180), nova = T.filter(t => t.idade_base_dias != null && t.idade_base_dias < 15);
  if (vel.length >= 30 && nova.length >= 30) Al.push({ tipo: 'base', txt: `Base com 180+ dias conecta ${pct(vel.filter(t => t.resultado === 'humano').length / vel.length)} (n=${vel.length}) contra ${pct(nova.filter(t => t.resultado === 'humano').length / nova.length)} na base com até 14 dias (n=${nova.length}). Priorize leads novos ou renove a base.` });
  return Al;
}
function vPerformance(m, proprio = false) {
  const T = proprio ? S.d.T.filter(t => t.user_id === S.eu.id) : S.d.T, X = proprio ? S.d.X.filter(x => !x.user_id || x.user_id === S.eu.id) : S.d.X;
  if (!T.length) { m.innerHTML = vazio(proprio ? 'Ainda não existem informações suficientes' : 'Sem tentativas registradas', proprio ? 'Faça ligações pela Discagem Infinita (ou peça ao gestor para importar seu histórico) e sua evolução aparece aqui, sempre com o tamanho da amostra.' : 'Importe o histórico de tentativas em Importar lista para ver o funil.', proprio ? '<button class="btn" data-ir="academy">Treinar enquanto isso</button>' : '<button class="btn p" data-ir="importar">Importar</button>'); return; }
  const Al = proprio ? [] : alertas(T);
  const lab = new Map(); for (const x of X) { const k = x.objecao + '|' + (x.estrategia || '—'); const o = lab.get(k) || { objecao: x.objecao, estrategia: x.estrategia || '—', n: 0, av: 0 }; o.n++; if (x.resultado === 'avancou') o.av++; lab.set(k, o); }
  const LB = [...lab.values()].sort((a, b) => a.objecao.localeCompare(b.objecao) || b.av / b.n - a.av / a.n);
  m.innerHTML = `
  <div class="row" style="margin-bottom:12px">${temSint(T) ? SELO.ilu : ''}<span class="mut peq">Período: ${dataBR(T[0].quando)} a ${dataBR(T[T.length - 1].quando)} · ${nf(T.length)} tentativas${proprio ? ' suas' : ` · ${S.time.length} pessoa(s) no time`}</span></div>
  <div class="grid g2"><div class="card dest"><h2>${proprio ? 'Seu funil' : 'Funil da empresa'}</h2>${funil(T)}</div><div class="card"><h2>Evolução por mês</h2>${linhaMes(T)}</div></div>
  ${proprio ? '' : `<div class="card mt"><h2>Alertas com evidência</h2>${Al.length ? `<ul>${Al.map(a => `<li style="margin:6px 0">${a.txt} <span class="chip">${a.tipo === 'execucao' ? 'execução comercial' : a.tipo === 'base' ? 'qualidade da base' : 'horário'}</span></li>`).join('')}</ul>` : '<p class="mut">Nenhum alerta com evidência suficiente (as diferenças estão dentro da incerteza).</p>'}</div>`}
  <div class="grid g2 mt">
    ${proprio ? '' : quebra(T, 'Por SDR', t => nomeSdr(t.user_id))}
    ${quebra(T, 'Por origem', t => t.origem || 'sem origem')}
    ${quebra(T, 'Por horário', t => E.faixaHora(E.horaSP(t.quando)), (a, b) => a.localeCompare(b))}
    ${quebra(T, 'Por idade da base', t => E.faixaIdade(t.idade_base_dias), (a, b) => ['até 14 dias', '15–59 dias', '60–179 dias', '180+ dias', 'sem data'].indexOf(a) - ['até 14 dias', '15–59 dias', '60–179 dias', '180+ dias', 'sem data'].indexOf(b))}
  </div>
  <div class="card mt"><div class="row"><h2 class="mb0">Laboratório de objeções</h2>${temSint(X) ? SELO.ilu : ''}</div><p class="mut peq">Objeção × estratégia × resultado. Comparação observacional (não controlada): use para levantar hipóteses e testar.</p>
    ${LB.length ? `<div class="tbl"><table><thead><tr><th>Objeção</th><th>Estratégia</th><th>n</th><th>Avançou</th></tr></thead><tbody>${LB.map(o => { const ic = E.wilson(o.av, o.n); return `<tr><td>${esc(o.objecao)}</td><td>${esc(o.estrategia)}</td><td>${o.n}${o.n < 10 ? ' <span class="selo hip">n&lt;10</span>' : ''}</td><td><b>${pct(o.av / o.n, 0)}</b> <span class="ic95">(${pct(ic[0], 0)}–${pct(ic[1], 0)})</span></td></tr>`; }).join('')}</tbody></table></div>` : vazio('Sem objeções registradas', 'Registre objeção, estratégia e resultado.')}
    <div class="grid g4 mt"><input id="oO" placeholder="Objeção" aria-label="Objeção"><input id="oE" placeholder="Estratégia usada" aria-label="Estratégia"><select id="oR" aria-label="Resultado"><option value="avancou">Avançou</option><option value="neutro">Neutro</option><option value="perdeu">Perdeu</option></select><button class="btn p" id="oB">Registrar objeção</button></div></div>`;
  $('oB').onclick = async () => { const o = $('oO').value.trim(); if (!o) return toast('Escreva a objeção.'); const { error } = await sb.from('objecoes').insert({ objecao: o, estrategia: $('oE').value.trim() || null, resultado: $('oR').value }); if (error) return toast('Não salvei: ' + traduzErro(error)); await carregar(); render(S.mod); };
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
      <label for="aF">Foco</label><select id="aF" data-persist="aF"><option value="">Meu erro mais recorrente (das minhas ligações)</option><option>Aprofundar a implicação financeira</option><option>Contornar "me manda por e-mail"</option><option>Demonstração de capacidade sem pitch genérico</option><option>Obter compromisso real com a reunião</option><option>Abertura com motivo legítimo</option></select>
      <div class="row mt"><button class="btn p" id="aN">Montar exercício</button><span id="aE" class="mut peq"></span></div>
      <p class="dica mt">Voz: ${temVoz ? 'reconhecimento de fala do navegador (Chrome/Edge) e voz sintética grátis do sistema.' : 'seu navegador não tem reconhecimento de fala; use o campo de texto.'}${temTTS ? '' : ' Sem voz sintética neste navegador.'} Nada é gravado; só o texto da conversa fica salvo no seu histórico. O microfone só é pedido quando você toca no botão de falar.</p></div>
    <div class="card"><h2>Medição da evolução</h2>${Q.length ? `${evolucao(Q)}<div class="tbl mt"><table><thead><tr><th>Data</th><th>Exercício</th><th>Nota</th></tr></thead><tbody>${Q.slice(0, 8).map(q => `<tr><td>${dataBR(q.criado)}</td><td>${esc(q.cenario?.titulo || '—')}</td><td><b>${q.nota ?? '–'}</b></td></tr>`).join('')}</tbody></table></div>` : vazio('Nenhum treino ainda', 'Cada exercício avaliado entra aqui com a nota, para medir a evolução.')}</div>
  </div>
  <div id="aOut" class="mt"></div>`;
  if (AC.cen) roleplay(); // volta para o roleplay em andamento ao retornar à tela
  $('aN').onclick = async () => {
    $('aN').disabled = true; $('aE').textContent = 'Lendo seus erros e montando o comprador…';
    try {
      const erros = $('aF').value ? [] : await errosReais();
      if (!$('aF').value && !erros.length) $('aE').textContent = 'Sem feedback de ligações ainda: usando o foco "implicação financeira".';
      const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'cenario', erros, foco: $('aF').value || (erros.length ? '' : 'Aprofundar a implicação financeira'), perfil: S.emp?.perfil || {} } });
      if (error || data?.erro) throw new Error(data?.erro || error.message);
      AC = { cen: data, hist: [{ quem: 'comprador', texto: data.abertura_comprador || 'Alô?' }], origem: erros.length ? 'erros reais' : 'foco escolhido' };
      $('aE').textContent = ''; roleplay();
    } catch (e) { $('aE').innerHTML = `<span class="err-t">Não consegui montar o exercício (${esc(traduzErro(e))}). O resto da plataforma segue funcionando.</span>`; }
    if ($('aN')) $('aN').disabled = false;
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
  desenhaChat(); if (AC.hist.length === 1) falar(AC.hist[0].texto);
  $('aEnv').onclick = () => enviarFala($('aTx').value); $('aTx').onkeydown = e => { if (e.key === 'Enter') enviarFala($('aTx').value); };
  $('aAv').onclick = avaliar;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('aMic').disabled = true; $('aMic').title = 'Reconhecimento de fala indisponível neste navegador'; return; }
  $('aMic').onclick = () => {
    if (AC.ouvindo) { AC.rec?.stop(); return; }
    const r = new SR(); r.lang = 'pt-BR'; r.interimResults = true; r.continuous = false; AC.rec = r; let fin = '';
    r.onresult = e => { let t = ''; for (const x of e.results) t += x[0].transcript; $('aTx').value = t; if (e.results[e.results.length - 1].isFinal) fin = t; };
    r.onend = () => { AC.ouvindo = false; $('aMic')?.classList.remove('on'); if (fin) enviarFala(fin); };
    r.onerror = e => { if ($('aSt')) $('aSt').textContent = e.error === 'not-allowed' ? 'Permita o microfone no navegador.' : 'Não entendi; tente de novo ou digite.'; };
    AC.ouvindo = true; $('aMic').classList.add('on'); speechSynthesis?.cancel?.(); r.start();
  };
}
function desenhaChat() { const c = $('chat'); if (!c) return; c.innerHTML = AC.hist.map(h => `<div class="b ${h.quem}">${esc(h.texto)}</div>`).join(''); c.scrollTop = c.scrollHeight; }
async function enviarFala(t) {
  t = String(t || '').trim(); if (!t) return; $('aTx').value = ''; AC.hist.push({ quem: 'sdr', texto: t }); desenhaChat(); $('aSt').textContent = 'Comprador pensando…';
  try {
    const { data, error } = await sb.functions.invoke('coach-ia', { body: { modo: 'turno', cenario: AC.cen, historico: AC.hist } });
    if (error || data?.erro) throw new Error(data?.erro || error.message);
    AC.hist.push({ quem: 'comprador', texto: data.fala || '…' }); desenhaChat(); falar(data.fala || '');
    if ($('aSt')) $('aSt').textContent = data.aceitou_reuniao ? 'O comprador aceitou a reunião. Encerre e avalie.' : data.encerrar ? 'O comprador encerrou a ligação. Avalie.' : '';
  } catch (e) { if ($('aSt')) $('aSt').innerHTML = `<span class="err-t">${esc(traduzErro(e))} Sua fala ficou registrada; tente enviar a próxima.</span>`; }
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
    $('aSt').textContent = 'Salvo no seu histórico.'; AC.cen = null;
  } catch (e) { $('aSt').innerHTML = `<span class="err-t">${esc(traduzErro(e))} A conversa continua aqui; tente avaliar de novo.</span>`; }
  if ($('aAv')) $('aAv').disabled = false;
}

// ---------------- Coach Revenue ----------------
function vRevenue(m) {
  const T = S.d.T, tx = E.taxasFunil(T), v = E.validar(T);
  const ini = { pC: +(tx.pC.p * 100).toFixed(1), pS: +(tx.pS.p * 100).toFixed(1), pV: +(tx.pV.p * 100).toFixed(1), eT: tx.eT ? Math.round(tx.eT) : 20000 };
  m.innerHTML = `
  ${!T.length ? '<div class="dica mb8"><b>Sem tentativas registradas:</b> os valores abaixo são de exemplo (ilustrativos), não da sua operação.</div>' : ''}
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
      <p class="mt">${v.calibrado ? '<span class="selo ok">Probabilidade calibrada</span> O modelo de frequências suavizadas prevê melhor que a taxa única no período de teste.' : '<span class="selo hip">Só ranking heurístico</span> No período de teste o modelo não ganhou o suficiente da taxa única. Use a fila para ordenar, não como probabilidade.'}</p>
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
  const f = fila(15, S.d.C), tx = E.taxasFunil(S.d.T);
  if (!tx.eT) return vazio('Sem vendas com receita no histórico', 'O ranking por receita precisa de pelo menos uma venda com valor.');
  const L = f.lista.map(x => ({ ...x, eR: E.er(x.pr.p, tx.pS.p, tx.pV.p, tx.eT) })).sort((a, b) => b.eR - a.eR).slice(0, 10);
  return `<div class="tbl"><table><thead><tr><th>Lead</th><th>P(C) agora</th><th>E(R)</th></tr></thead><tbody>${L.map(x => `<tr class="clic" tabindex="0" data-lead="${esc(x.c.id)}"><td>${esc(x.c.nome)}<div class="mut peq">${esc(x.c.origem || '')}</div></td><td>${pct(x.pr.p)}</td><td><b>${brl(x.eR)}</b></td></tr>`).join('')}</tbody></table></div><p class="peq mut">P(S|C) ${pct(tx.pS.p)} e P(V|S,C) ${pct(tx.pV.p)} da empresa (sem segmentação por lead ainda). Ordena; não promete receita.</p>`;
}

// ---------------- Discagem Infinita (piloto real via ramal SIP/WSS; carregado sob demanda) ----------------
const TRAVA_K = 'coach:dial:trava', ABA = Math.random().toString(36).slice(2);
const travaDeOutraAba = () => { try { const t = JSON.parse(localStorage.getItem(TRAVA_K) || 'null'); return t && t.aba !== ABA && Date.now() - t.em < 8000 ? t : null; } catch { return null; } };
setInterval(() => { if (S.DIAL?.st?.rodando || S.DIAL?.st?.emConversa) localStorage.setItem(TRAVA_K, JSON.stringify({ aba: ABA, em: Date.now() })); }, 3000);
window.addEventListener('beforeunload', e => { if (S.DIAL?.st?.rodando || S.DIAL?.st?.emConversa) { e.preventDefault(); e.returnValue = ''; } });
async function garantirDiscador() {
  if (S.DIAL) return S.DIAL;
  const { criarDiscador } = await import('./discador.js');
  const leads = () => {
    const f = fila(5000); if (f.foraHorario) throw new Error(`Fora do horário de contato (${f.R.horaIni}h às ${f.R.horaFim}h, dias úteis). Nada foi discado.`);
    const lista = listaSelecionada(); return f.lista.filter(x => x.c.telefone && (!lista || listaDe(x.c) === lista));
  };
  S.DIAL = criarDiscador({ sb, proximos: leads, toast, aoRegistrar: r => S.d.T.push({ ...r, user_id: S.eu?.id }), aoMudar: () => { if (S.mod === 'discador') desenhaDial(); barra(); } });
  return S.DIAL;
}
async function vDiscador(m) {
  const DIAL = await garantirDiscador(); if (S.mod !== 'discador') return;
  const ls = listasDoSdr(), lista = listaSelecionada(), f = fila(5000), c = DIAL.cfg(), comCop = localStorage.getItem(COMCOP_K()) === '1', cp = estadoCopiloto();
  const elegiveis = l => f.lista.filter(x => listaDe(x.c) === l && x.c.telefone).length;
  m.innerHTML = `
  <div class="card dest"><div class="row"><h2 class="mb0">Discagem Infinita</h2>${SELO.piloto}<span class="mut peq">Liga de verdade, pelo seu ramal SIP. Ainda não validado em ligação real. Nenhuma chamada começa sem você clicar em Iniciar.</span></div>
    ${!ls.length ? vazio('Você ainda não recebeu uma lista', A.pode(S.papel, 'importarLista') ? 'Importe uma lista e distribua para você (ou para o time) para começar.' : 'Quando o gestor distribuir uma lista para você, ela aparece aqui pelo nome. Enquanto isso, pode utilizar o Copiloto ou treinar.', A.pode(S.papel, 'importarLista') ? '<button class="btn p" data-ir="importar">Importar lista</button>' : '<button class="btn" data-ir="copiloto">Abrir Copiloto</button><button class="btn" data-ir="academy">Treinar</button>') : `
    <div class="grid g3 mt">
      <div><label for="dLista">Lista (campanha)</label><select id="dLista">${ls.map(([k, n]) => `<option value="${esc(k)}" ${k === lista ? 'selected' : ''}>${esc(k)} · ${nf(elegiveis(k))} liberado(s) de ${nf(n)}</option>`).join('')}</select></div>
      <div><label>Modo</label><p class="mb0" style="margin-top:8px">${c.linhas > 1 ? `<b>Paralela</b>: ${c.linhas} linhas ao mesmo tempo; passa para você só quem atendeu.` : '<b>Contínua</b>: uma linha por vez, a próxima só depois da anterior.'}</p></div>
      <div><label>Copiloto junto (opcional)</label><label style="text-transform:none;letter-spacing:0;display:flex;gap:8px;align-items:center;color:var(--c-txt);font-size:14px;margin-top:8px"><input id="dCop" type="checkbox" class="chk" ${comCop ? 'checked' : ''}> Usar Copiloto nesta sessão</label>
        <span class="peq mut">${comCop ? (cp.detectada ? 'A extensão foi detectada.' : 'Abra a extensão do Copiloto na aba da ligação; esta página não controla o áudio dela.') : 'Sem IA: nenhuma transcrição nem custo de IA aqui.'}</span></div>
    </div>`}
    <details class="mt"${c.ramal ? '' : ' open'}><summary><b>Configurar discagem</b> <span class="mut peq">(linhas, teto, toque, caixa postal)</span></summary>
      <div class="grid g4 mt">
        <div><label for="dLn">Linhas simultâneas</label><input id="dLn" type="number" min="1" max="20" value="${c.linhas}"></div>
        <div><label for="dTt">Teto diário neste número</label><input id="dTt" type="number" min="1" max="999" value="${c.teto}"></div>
        <div><label for="dTq">Toque máximo (s)</label><input id="dTq" type="number" min="10" max="45" value="${c.toque}"></div>
        <div style="align-self:end"><label style="text-transform:none;margin:0"><input id="dAmd" type="checkbox" style="width:auto" ${c.amd ? 'checked' : ''}> Detectar caixa postal (heurística)</label></div>
      </div></details>
    <div id="dAviso" class="mt"></div>
    <label class="mt" style="text-transform:none"><input id="dOk" type="checkbox" style="width:auto"> Confirmo que a lista tem base legal, respeita o Não Me Perturbe e que eu mesmo inicio cada sessão.</label>
    <div class="row mt"><button class="btn p" id="dIni">Iniciar discagem</button><button class="btn" id="dPar">Pausar</button><button class="btn s d" id="dDes">Desligar conversa</button></div>
    <div id="dSt" class="mt peq" role="status"></div>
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
  if ($('dLista')) $('dLista').onchange = e => { localStorage.setItem(LISTA_K(), e.target.value); sessao.salvar({ lista: e.target.value }); desenhaDial(); };
  if ($('dCop')) $('dCop').onchange = e => { localStorage.setItem(COMCOP_K(), e.target.checked ? '1' : '0'); sessao.salvar({ modo: e.target.checked ? 'ambos' : 'discagem' }); if (e.target.checked) pedirAbrirCopiloto(); render('discador'); };
  $('sSal').onclick = async () => { DIAL.salvarCfg({ ramal: $('sR').value.trim(), senha: $('sS').value, wss: $('sW').value.trim(), dominio: $('sD').value.trim(), prefixo: $('sP').value.trim() }); try { await DIAL.registrar(); toast('Ramal conectado.'); } catch (e) { toast(e.message); } desenhaDial(); };
  $('sSair').onclick = () => DIAL.sair();
  $('dIni').onclick = async () => {
    if ($('dIni').dataset.ocupado) return; // clique duplo
    if (!ls.length) return toast('Nenhuma lista atribuída a você.');
    if (!$('dOk').checked) { toast('Marque a confirmação antes de iniciar.'); $('dOk').focus(); return; }
    const outra = travaDeOutraAba(); if (outra) return toast('Já existe uma discagem ativa em outra aba deste navegador. Use aquela aba para não ligar duas vezes.');
    if (DIAL.st.rodando) return toast('A discagem já está rodando.');
    $('dIni').dataset.ocupado = '1'; $('dIni').disabled = true; salvaParams();
    try { await DIAL.iniciar(); localStorage.setItem(TRAVA_K, JSON.stringify({ aba: ABA, em: Date.now() })); sessao.salvar({ modo: localStorage.getItem(COMCOP_K()) === '1' ? 'ambos' : 'discagem', lista: listaSelecionada() }); }
    catch (e) { toast(e.message); }
    finally { delete $('dIni')?.dataset.ocupado; if ($('dIni')) $('dIni').disabled = false; desenhaDial(); }
  };
  $('dPar').onclick = () => DIAL.parar('Discagem pausada. A conversa atual, se houver, continua.');
  $('dDes').onclick = () => DIAL.desligar();
  desenhaDial();
}
function telBR(t) { return esc(formatarTel(t || '') || t || ''); }
function desenhaDial() {
  if (!$('dSt') || !S.DIAL) return;
  const DIAL = S.DIAL, st = DIAL.st, c = DIAL.cfg(), k = DIAL.cont(), pc = k.total ? k.curtas / k.total : 0;
  $('dSt').innerHTML = `${st.registrado ? '<span class="selo ok">Ramal conectado</span>' : '<span class="selo pend">Ramal desconectado</span>'} ${st.rodando ? '<b>Discando</b>' : 'Parado'} · fila: ${st.fila.length} lead(s)${st.erro ? ` <span class="err-t">${esc(st.erro)}</span>` : ''}${!c.ramal ? ' · <b>Configure seu ramal SIP no quadro abaixo antes de iniciar.</b>' : ''}`;
  $('dAviso').innerHTML = c.linhas > 5 ? `<div class="dica">Com ${c.linhas} linhas, quando duas pessoas atendem juntas uma delas cai (abandono). Comece com 3 a 5 e suba olhando a taxa de atendimento.</div>` : '';
  $('dLin').innerHTML = st.linhas.map(l => `<div class="linha"><b>${esc(l.lead.c.nome || l.num)}</b><div class="st ${l.estado === 'conectado' ? 'humano' : l.estado}">${RES_TXT[l.estado] || l.estado}</div></div>`).join('') || '<span class="mut peq">Nenhuma linha ativa.</span>';
  const v = st.emConversa;
  $('dConv').innerHTML = v ? `<div class="atendeu" role="status" aria-live="assertive"><div class="peq" style="letter-spacing:.08em;text-transform:uppercase;color:#7CFFB2">Atendeu · em conversa com você</div>
    <div style="font:700 34px/1.15 'Barlow Condensed',sans-serif;margin-top:6px">${esc(v.lead.c.empresa_nome || 'Empresa não informada')}</div>
    <div style="font-size:20px;margin-top:4px">${esc(v.lead.c.nome || 'Contato sem nome')}${v.lead.c.cargo ? ' · ' + esc(v.lead.c.cargo) : ''}</div>
    <div style="font:600 26px/1.2 'Barlow',sans-serif;margin-top:6px;color:#9CC0FF">${telBR(v.lead.c.telefone)}</div></div>` : '';
  if (v && desenhaDial.ult !== v) { desenhaDial.ult = v; $('dConv').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); } if (!v) desenhaDial.ult = null;
  document.title = v ? `☎ ${v.lead.c.empresa_nome || v.lead.c.nome || 'Atendeu'} · Coach-SDR` : 'Discagem Infinita · Coach-SDR';
  $('dCont').innerHTML = `<table><tbody><tr><th>Discagens</th><td>${nf(k.total)} de ${nf(c.teto)} (teto)</td></tr><tr><th>Atendidas por humano</th><td>${nf(k.humanos)}</td></tr><tr><th>Curtas</th><td>${pct(pc)} ${pc >= 0.85 && k.total >= 50 ? '<span class="err-t">perto do critério de abuso</span>' : ''}</td></tr><tr><th>Abandonos</th><td>${nf(k.abandonos)}</td></tr></tbody></table>`;
  $('dLog').innerHTML = st.log.map(x => `<div>${x.quando.toLocaleTimeString('pt-BR', TZ).slice(0, 5)} · ${esc(x.nome)} · ${RES_TXT[x.resultado] || x.resultado}${x.abandono ? ' · abandono' : ''}</div>`).join('') || '<span class="mut">Nada ainda.</span>';
}

// ---------------- Gestão da equipe: visão ----------------
async function vEquipeInicio(m) {
  const sdrs = S.time, desde14 = Date.now() - 14 * 864e5, T14 = S.d.T.filter(t => new Date(t.quando) >= desde14);
  const semResp = S.d.C.filter(c => !dono(c) || !S.time.some(t => t.user_id === dono(c))).length;
  let convPend = null; { const { data, error } = await sb.from('convites').select('id,aceito,revogado,expira'); if (!error) convPend = (data || []).filter(c => !c.aceito && !c.revogado && new Date(c.expira) > new Date()).length; }
  if (S.mod !== 'equipe-inicio') return;
  if (sdrs.length < 2) {
    m.innerHTML = `${vazio('Convide seu primeiro SDR para começar a acompanhar a operação', 'Envie um convite por e-mail com o papel certo. Quando a pessoa aceitar, ela aparece aqui com as métricas dela.', '<button class="btn p" data-ir="equipe">Convidar pessoa</button><button class="btn" data-ir="importar">Importar primeira lista</button>')}`;
    return;
  }
  const c14 = T14.filter(t => t.resultado === 'humano').length, s14 = T14.filter(t => t.sal).length, tot = c14 / Math.max(1, T14.length), salC = s14 / Math.max(1, c14);
  const linhas = sdrs.map(t => { const st = statsSdr(t.user_id); let sit = '', cls = '';
    if (!st.n) { sit = 'Sem ligações em 14 dias'; cls = 'warn-t'; }
    else if (st.n < 20) { sit = `Amostra pequena (n=${st.n})`; cls = 'mut'; }
    else { const icS = E.wilson(st.s, st.c), icC = E.wilson(st.c, st.n);
      if (st.c >= 20 && icS[1] < salC) { sit = 'Precisa de ajuda: SAL por conexão abaixo do time'; cls = 'err-t'; }
      else if (st.n >= 50 && icC[1] < tot) { sit = 'Conecta menos que o time (ver base/origem)'; cls = 'warn-t'; }
      else { sit = 'Dentro do esperado'; cls = 'ok-t'; } }
    if (!st.carteira && A.normPapel(t.papel) === 'sdr') sit += ' · sem leads na carteira';
    return { t, st, sit, cls }; });
  const Al = alertas(S.d.T);
  const dec = [];
  if (semResp) dec.push(`<li><div><b>${nf(semResp)} lead(s) sem responsável.</b> Ninguém liga para eles até você distribuir.</div><button class="btn s ml" data-ir="base">Distribuir</button></li>`);
  const semLeads = linhas.filter(l => !l.st.carteira && A.normPapel(l.t.papel) === 'sdr'); if (semLeads.length) dec.push(`<li><div><b>${semLeads.length} SDR(s) sem leads:</b> ${semLeads.map(l => esc(nomeSdr(l.t.user_id))).join(', ')}.</div><button class="btn s ml" data-ir="importar">Importar e distribuir</button></li>`);
  if (convPend) dec.push(`<li><div><b>${convPend} convite(s) pendente(s)</b> aguardando a pessoa aceitar.</div><button class="btn s ml" data-ir="equipe">Ver convites</button></li>`);
  const ajuda = linhas.filter(l => l.cls === 'err-t'); if (ajuda.length) dec.push(`<li><div><b>Revisar ligações de ${ajuda.map(l => esc(nomeSdr(l.t.user_id))).join(', ')}</b> e recomendar treino de Implicação/Compromisso na Academy.</div></li>`);
  m.innerHTML = `
  <div class="grid g4">
    ${kpi('Tentativas (14 dias)', nf(T14.length), `${nf(hojeDe(S.d.T).length)} hoje · ${sdrs.length} pessoa(s)`)}
    ${kpi('Conexão humana', T14.length ? pct(tot) : '—', T14.length ? `n=${nf(T14.length)}` : 'sem dados', 'Tentativas atendidas por uma pessoa / tentativas, últimos 14 dias.')}
    ${kpi('SALs (14 dias)', nf(s14), c14 ? `${pct(salC)} das conexões` : 'sem conexões', 'Reuniões que cumpriram os critérios de qualificação.')}
    ${kpi('Leads sem responsável', nf(semResp), semResp ? 'aguardando distribuição' : 'tudo distribuído')}
  </div>
  <div class="grid g2 mt">
    <div class="card dest"><h2>Decisões agora</h2>${dec.length ? `<ul class="check">${dec.join('')}</ul>` : '<p class="mut">Nada pendente que dependa de você agora.</p>'}</div>
    <div class="card"><h2>Gargalos e padrões</h2>${Al.length ? `<ul>${Al.slice(0, 5).map(a => `<li style="margin:6px 0">${a.txt} <span class="chip">${a.tipo === 'execucao' ? 'execução comercial' : a.tipo === 'base' ? 'qualidade da base' : 'horário'}</span></li>`).join('')}</ul>` : '<p class="mut">Nenhum gargalo com evidência suficiente (diferenças dentro da incerteza ou amostra pequena).</p>'}</div>
  </div>
  <div class="card mt"><div class="row"><h2 class="mb0">Quem está performando e quem precisa de ajuda</h2><span class="mut peq ml">Últimos 14 dias. Clique na pessoa para ver o detalhe.</span></div>
    <div class="tbl mt"><table><thead><tr><th>Pessoa</th><th>Papel</th><th>Hoje</th><th>Tentativas</th><th>Conexão</th><th>SAL/conexão</th><th>Carteira</th><th>Situação</th></tr></thead><tbody>
    ${linhas.map(({ t, st, sit, cls }) => `<tr class="clic" tabindex="0" data-sdr="${esc(t.user_id)}"><td><b>${esc(nomeSdr(t.user_id))}</b>${t.user_id === S.eu.id ? ' <span class="mut peq">(você)</span>' : ''}</td><td>${esc(papelTxt(t.papel))}</td><td>${nf(st.hoje)}</td><td>${nf(st.n)}${st.n && st.n < 30 ? ' <span class="selo hip">n&lt;30</span>' : ''}</td><td>${st.n ? pct(st.c / st.n) : '—'}</td><td>${st.c ? pct(st.s / st.c) : '—'}</td><td>${nf(st.carteira)}</td><td class="peq ${cls}">${esc(sit)}</td></tr>`).join('')}
    </tbody></table></div><p class="peq mut">Comparações levam em conta o tamanho da amostra (intervalo de 95%). Diferença de conexão costuma ser base (origem, idade); diferença de SAL por conexão costuma ser execução.</p></div>`;
}

// ---------------- Gestão: critérios, regras, metas e opt-out ----------------
function vRegras(m) {
  const p = S.emp?.perfil || {}, cr = Array.isArray(p.criterios) ? p.criterios : [], R = regras(), me = metas();
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><h2>Critérios de qualificação (SAL)</h2><p class="mut peq">O copiloto ao vivo (app e extensão) marca cada critério como confirmado, negado ou pendente durante a ligação.</p>
      <div id="crit">${(cr.length ? cr : [{ nome: '', pergunta: '', obrigatorio: true }]).map(linhaCrit).join('')}</div>
      <div class="row mt"><button class="btn s" id="cAdd">+ Critério</button><button class="btn p" id="cSalvar">Salvar critérios</button></div></div>
    <div class="card"><h2>Regras de contato</h2>
      <div class="grid g3"><div><label for="gI">Início (h)</label><input id="gI" type="number" value="${R.horaIni}"></div><div><label for="gF">Fim (h)</label><input id="gF" type="number" value="${R.horaFim}"></div><div><label for="gD">Máx. por dia</label><input id="gD" type="number" value="${R.maxDia}"></div><div><label for="gH">Intervalo (h)</label><input id="gH" type="number" value="${R.intervaloH}"></div><div><label for="gM">Máx. tentativas</label><input id="gM" type="number" value="${R.maxTent}"></div></div>
      <div class="row mt"><button class="btn p" id="gSalvar">Salvar regras</button></div>
      <h2 class="mt">Metas diárias por SDR</h2><p class="mut peq">Aparecem na página inicial de cada SDR. Deixe vazio para não exibir meta.</p>
      <div class="grid g2"><div><label for="mL">Ligações por dia</label><input id="mL" type="number" min="0" value="${me.ligacoesDia ?? ''}"></div><div><label for="mR">Reuniões por dia</label><input id="mR" type="number" min="0" value="${me.reunioesDia ?? ''}"></div></div>
      <div class="row mt"><button class="btn p" id="mSalvar">Salvar metas</button></div></div>
  </div>
  <div class="card mt"><h2>Opt-out (${S.d.O.length})</h2><p class="mut peq">Quem pediu para não ser contatado sai da fila de todo o time.</p>
    <div class="grid g3"><input id="oT" placeholder="Telefone" aria-label="Telefone"><input id="oEm" placeholder="E-mail" aria-label="E-mail"><button class="btn p" id="oAdd">Adicionar</button></div>
    <div class="tbl mt"><table><tbody>${S.d.O.map(o => `<tr><td>${esc(o.telefone || '')} ${esc(o.email || '')}</td><td class="mut peq">${esc(o.motivo || '')}</td><td>${dataBR(o.criado)}</td></tr>`).join('') || '<tr><td class="mut">Nenhum.</td></tr>'}</tbody></table></div></div>`;
  $('cAdd').onclick = () => $('crit').insertAdjacentHTML('beforeend', linhaCrit({ nome: '', pergunta: '', obrigatorio: false }));
  $('cSalvar').onclick = async () => {
    const lista = [...document.querySelectorAll('#crit .cr')].map(d => ({ nome: d.querySelector('[data-c=n]').value.trim(), pergunta: d.querySelector('[data-c=p]').value.trim(), obrigatorio: d.querySelector('[data-c=o]').checked })).filter(x => x.nome);
    await salvarPerfil({ criterios: lista }, 'Critérios salvos. O copiloto usa na próxima ligação.');
  };
  $('gSalvar').onclick = () => salvarPerfil({ regras: { horaIni: +$('gI').value, horaFim: +$('gF').value, maxDia: +$('gD').value, intervaloH: +$('gH').value, maxTent: +$('gM').value } }, 'Regras salvas.');
  $('mSalvar').onclick = () => salvarPerfil({ metas: { ligacoesDia: +$('mL').value || null, reunioesDia: +$('mR').value || null } }, 'Metas salvas.');
  $('oAdd').onclick = async () => { const t = $('oT').value.trim(), e = $('oEm').value.trim(); if (!t && !e) return toast('Digite telefone ou e-mail.'); const { error } = await sb.from('optout').insert({ telefone: t || null, email: e || null, motivo: 'Adicionado pela gestão' }); if (error) return toast('Não salvei: ' + traduzErro(error)); await carregar(); render('regras'); toast('Opt-out registrado.'); };
}
const linhaCrit = c => `<div class="cr grid" style="grid-template-columns:1.1fr 1.4fr auto;gap:8px;margin-top:8px"><input data-c="n" placeholder="Critério (ex.: decisor envolvido)" value="${esc(c.nome)}" aria-label="Critério"><input data-c="p" placeholder="Pergunta sugerida" value="${esc(c.pergunta)}" aria-label="Pergunta sugerida"><label style="margin:0;align-self:center;text-transform:none"><input data-c="o" type="checkbox" style="width:auto" ${c.obrigatorio ? 'checked' : ''}> obrigatório</label></div>`;
async function salvarPerfil(parcial, ok) {
  const perfil = { ...(S.emp.perfil || {}), ...parcial };
  const { data, error } = await sb.from('empresas').update({ perfil }).eq('id', S.emp.id).select();
  if (error) return toast('Não salvei: ' + traduzErro(error));
  if (Array.isArray(data) && !data.length) return toast('Não salvei: seu papel não pode editar a empresa.');
  S.emp.perfil = perfil; localStorage.setItem('sp:perfil', JSON.stringify({ nome: S.emp.nome, perfil, papel: S.mem.papel, em: Date.now() })); toast(ok);
}

// ---------------- Administração ----------------
async function vAdmin(m) {
  const p = S.emp?.perfil || {}, campos = ['produto', 'icp', 'dores', 'sal', 'provas', 'objecoes', 'origens', 'concorrentes', 'extra'], preench = campos.filter(k => String(p[k] || '').trim()).length;
  const [ci, cc] = await Promise.all([sb.from('importacoes').select('id', { count: 'exact', head: true }), sb.from('convites').select('id', { count: 'exact', head: true })]);
  if (S.mod !== 'admin') return;
  const migOk = !ci.error && !cc.error; S.mig = migOk;
  const passos = [
    ['Organização criada', !!S.emp, `“${esc(S.emp?.nome || '')}”`, ''],
    ['Perfil da empresa (usado pela IA)', preench >= 5, `${preench} de ${campos.length} campos preenchidos`, '<a class="btn s" href="painel.html">Editar no Painel ↗</a>'],
    ['Critérios de qualificação', (p.criterios || []).filter(x => x.nome).length > 0, `${(p.criterios || []).filter(x => x.nome).length} critério(s)`, '<button class="btn s" data-ir="regras">Configurar</button>'],
    ['Regras de contato salvas', !!p.regras, p.regras ? 'definidas pela empresa' : 'usando o padrão (8h–18h, 1/dia)', '<button class="btn s" data-ir="regras">Revisar</button>'],
    ['Migração de papéis no banco (P0)', migOk, migOk ? 'convites e importações disponíveis' : 'rode supabase/migracao-papeis.sql', ''],
    ['Equipe convidada', S.time.length > 1 || (cc.count || 0) > 0, `${S.time.length} pessoa(s) · ${cc.count || 0} convite(s)`, '<button class="btn s" data-ir="equipe">Convidar</button>'],
    ['Primeira lista importada', (ci.count || 0) > 0 || S.d.C.length > 0, `${nf(S.d.C.length)} lead(s) · ${ci.count || 0} importação(ões)`, '<button class="btn s" data-ir="importar">Importar</button>']
  ];
  const feitos = passos.filter(x => x[1]).length;
  m.innerHTML = `
  <div class="grid g2">
    <div class="card dest"><div class="row"><h2 class="mb0">Configuração da organização</h2><span class="ml mut peq">${feitos} de ${passos.length}</span></div>
      <div class="progresso mt8" role="progressbar" aria-valuemin="0" aria-valuemax="${passos.length}" aria-valuenow="${feitos}"><i style="width:${feitos / passos.length * 100}%"></i></div>
      <ul class="check mt">${passos.map(([t, ok, d, a]) => `<li><span class="${ok ? 'ok-t' : 'mut'}" aria-hidden="true">${ok ? '✓' : '○'}</span><div><b>${t}</b><div class="peq mut">${d}</div></div><span class="ml">${ok ? '' : a}</span></li>`).join('')}</ul>
      <p class="peq mut mt">Pode parar e voltar quando quiser: o progresso é calculado a partir do que já está configurado.</p></div>
    <div class="card"><h2>Infraestrutura e integrações</h2>
      <ul class="check">
        <li><i class="pt ok"></i><div><b>Banco e login (Supabase)</b><div class="peq mut">Conectado: os dados desta tela vieram de lá.</div></div></li>
        <li><i class="pt ${migOk ? 'ok' : 'err'}"></i><div><b>Autorização por papel (RLS P0)</b><div class="peq mut">${migOk ? 'Tabelas de convites e importações encontradas.' : 'Ainda não aplicada: SDRs podem ver dados do time pelas regras antigas.'}</div></div></li>
        <li><i class="pt"></i><div><b>IA (Edge Function coach-ia / Gemini)</b><div class="peq mut">Não testada daqui para não gastar cota. Se falhar, Radar/Recovery/Academy avisam e o resto segue.</div></div></li>
        <li><i class="pt warn"></i><div><b>Telefonia (Smart Dialer via SIP)</b> ${SELO.piloto}<div class="peq mut">Piloto: ramal por SDR, configurado em cada aparelho. Não validado em ligação real.</div></div></li>
        <li><i class="pt ${estadoCopiloto().detectada ? 'ok' : ''}"></i><div><b>Copiloto (extensão / app de PC)</b><div class="peq mut">${esc(textoCopiloto(estadoCopiloto()))}. Roda fora desta página.</div></div></li>
        <li><i class="pt"></i><div><b>Integração com CRM / importação automática</b> ${SELO.pend}<div class="peq mut">Hoje: CSV, XLSX ou colagem em Importar lista.</div></div></li>
      </ul>
      <p class="peq mut mt">Administração de várias empresas, planos, assinaturas, custos e auditoria: próximas rodadas (P1/P2). Hoje o administrador gerencia a própria organização.</p></div>
  </div>`;
}
function vPermissoes(m) {
  m.innerHTML = `<div class="card"><h2>O que cada papel acessa</h2><p class="peq mut">Isto é aplicado no servidor (políticas de acesso do banco). Trocar de tela ou de modo não libera dado restrito.</p>
    <div class="tbl"><table class="matriz"><thead><tr><th>Permissão</th><th>SDR</th><th>Gestor</th><th>Administrador</th></tr></thead><tbody>
    ${A.MATRIZ.map(([t, s, g, a]) => `<tr><td>${esc(t)}</td>${[s, g, a].map(v => `<td class="${v ? 'sim' : 'nao'}">${v ? '✓ <span class="sr">sim</span>' : '— <span class="sr">não</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <h3 class="mt">Papel × modo de trabalho</h3><p class="peq">O <b>papel</b> define o que a pessoa pode ver e fazer. O <b>modo de trabalho</b> (Minha operação, Gestão da equipe, Administração) só organiza a tela: o gestor trabalha como SDR com a própria identidade em “Minha operação” e volta para a gestão em um clique.</p>
    <div class="row mt"><button class="btn p" data-ir="equipe">Gerenciar pessoas e convites</button></div></div>`;
}
function vUso(m) {
  const n = { tentativas: S.d.T.length, contatos: S.d.C.length, radar: S.d.Y.length, oportunidades: S.d.R.length, exercicios: S.d.Q.length };
  m.innerHTML = `<div class="card"><h2>Plano grátis: uso e limites</h2>
    <table><tbody>
      <tr><th>Banco (registros desta empresa)</th><td>${Object.entries(n).map(([k, v]) => `${k}: ${nf(v)}`).join(' · ')}</td></tr>
      <tr><th>Supabase grátis</th><td>500 MB de banco · 1 GB de arquivos · 50 MB por arquivo · pausa após 7 dias sem uso</td></tr>
      <tr><th>Edge Functions</th><td>500 mil chamadas/mês. Cada briefing, lote de resgate, fala do roleplay ou avaliação = 1 chamada.</td></tr>
      <tr><th>Gemini (cota grátis)</th><td>Limite diário por modelo; quando acaba, a IA avisa e as telas continuam funcionando sem ela.</td></tr>
    </tbody></table><p class="peq mut">Os números acima são os registros visíveis para você. O uso total do projeto fica no painel do Supabase.</p>
    <div class="row mt"><button class="btn" id="xExp">Exportar tentativas (CSV)</button></div></div>`;
  $('xExp').onclick = () => S.d.T.length ? E.baixarCSV('tentativas.csv', S.d.T.map(t => ({ quando: t.quando, sdr: nomeSdr(t.user_id), resultado: t.resultado, origem: t.origem || '', idade_base_dias: t.idade_base_dias ?? '', conversa_util: t.conversa_util, agendou: t.agendou, sal: t.sal, compareceu: t.compareceu ?? '', venda: t.venda ?? '', receita: t.receita ?? '', sintetico: t.sintetico }))) : toast('Nada para exportar.');
}

// ---------------- importação de tentativas (histórico; gestão) ----------------
function cardTentativas() {
  return `<div class="card mt"><h2>Importar histórico de tentativas</h2><p class="mut peq">Para alimentar Performance e a ordem da fila com o histórico do CRM. Colunas: telefone (ou email); quando (AAAA-MM-DD HH:MM); resultado (humano, caixa_postal, ura, assistente, ocupado, invalido, sem_resposta); conversa_util; agendou; sal; compareceu; venda; receita; origem. As tentativas ficam registradas no seu nome.</p>
    <textarea id="csvT" data-persist="csvT" placeholder="telefone;quando;resultado;conversa_util;agendou;sal;compareceu;venda;receita;origem"></textarea>
    <div class="row mt"><input type="file" id="fT" accept=".csv,text/csv" style="max-width:260px"><button class="btn p" id="bT">Importar tentativas</button><button class="btn s" id="mT">Baixar modelo</button></div><p id="rT" class="peq mut"></p></div>`;
}
function ligarTentativas() {
  $('fT').onchange = async e => { const f = e.target.files[0]; if (f) { $('csvT').value = await f.text(); $('csvT').dispatchEvent(new Event('input')); } };
  $('mT').onclick = () => E.baixarCSV('modelo-tentativas.csv', [{ telefone: '(11) 90000-0000', quando: '2026-12-01 10:30', resultado: 'humano', conversa_util: 'sim', agendou: 'nao', sal: 'nao', compareceu: '', venda: '', receita: '', origem: 'Lista fria' }]);
  $('bT').onclick = async () => {
    const out = $('rT'), linhas = E.lerCSV($('csvT').value);
    if (!linhas.length) { out.textContent = 'Nada para importar: cole o CSV ou escolha o arquivo.'; return; }
    $('bT').disabled = true;
    try {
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
      ctx.salvar('importar', { campos: { ...(ctx.ler('importar').campos || {}), csvT: '' } }); $('csvT').value = '';
      await carregar(); toast('Tentativas importadas.');
    } catch (e) { out.innerHTML = `<span class="err-t">Não importei: ${esc(traduzErro(e))}. O texto continua no campo.</span>`; }
    finally { $('bT').disabled = false; }
  };
}

// ---------------- telas carregadas sob demanda ----------------
const app = { S, sb, E, A, ir, render: k => render(k), carregar, meusLeads, nomeSdr, dono, listaDe, kpi, vazio, gestao, abrirLead, cardTentativas, ligarTentativas, papelTxt, dataBR, nf, pct };
const lazy = (arq, fn) => async m => { const mod = await import(arq); return mod[fn](m, app); };
const VIEWS = {
  inicio: vInicio, copiloto: vCopiloto, discador: vDiscador, fila: vFila, radar: vRadar, recovery: vRecovery, academy: vAcademy,
  evolucao: m => vPerformance(m, true), performance: m => vPerformance(m, false), revenue: vRevenue, regras: vRegras,
  'equipe-inicio': vEquipeInicio, importar: lazy('./views/importar.js', 'vImportar'), equipe: lazy('./views/equipe.js', 'vEquipe'), base: lazy('./views/equipe.js', 'vBase'),
  admin: vAdmin, permissoes: vPermissoes, uso: vUso
};

// ---------------- central de comandos: itens permitidos pelo papel ----------------
configurarComandos(() => {
  const it = [];
  for (const ar of A.areasDe(S.papel)) for (const r of A.rotasDaArea(S.papel, ar)) it.push({ id: 'r:' + r.k, grupo: A.AREAS[ar], t: r.t, d: r.href ? 'abre o Painel' : '', fazer: () => ir(r.k) });
  if (A.areasDe(S.papel).length > 1) for (const ar of A.areasDe(S.papel)) if (ar !== S.area) it.push({ id: 'a:' + ar, grupo: 'Ações', t: `Alternar para ${A.AREAS[ar]}`, fazer: () => irParaArea(ar) });
  it.push({ id: 'x:copiloto', grupo: 'Ações', t: 'Iniciar Copiloto', d: 'extensão / app de PC', fazer: () => iniciarModo('copiloto') });
  it.push({ id: 'x:discar', grupo: 'Ações', t: 'Abrir Discagem Infinita', d: 'não liga sozinho', fazer: () => ir('discador') });
  if (A.pode(S.papel, 'importarLista')) it.push({ id: 'x:importar', grupo: 'Ações', t: 'Importar lista', fazer: () => ir('importar') });
  if (A.pode(S.papel, 'convidar')) it.push({ id: 'x:convidar', grupo: 'Ações', t: 'Convidar pessoa para o time', fazer: () => ir('equipe') });
  it.push({ id: 'x:barra', grupo: 'Ações', t: barraRecolhida.ler() ? 'Mostrar barra de operação' : 'Recolher barra de operação', fazer: () => { barraRecolhida.salvar(!barraRecolhida.ler()); barra(); } });
  for (const c of meusLeads().slice(0, 3000)) it.push({ id: 'l:' + c.id, grupo: 'Leads', t: c.nome || c.empresa_nome || 'Lead', d: [c.empresa_nome, listaDe(c)].filter(Boolean).join(' · '), k: c.cargo, fazer: () => abrirLead(c.id) });
  for (const r of S.d.Y || []) it.push({ id: 'y:' + r.id, grupo: 'Empresas (Radar)', t: r.alvo, d: 'briefing salvo', fazer: () => { ctx.salvar('radar', { campos: { ...(ctx.ler('radar').campos || {}), rA: r.alvo } }); ir('radar'); } });
  if (A.pode(S.papel, 'verTime')) for (const t of S.time) it.push({ id: 's:' + t.user_id, grupo: 'SDRs', t: nomeSdr(t.user_id), d: papelTxt(t.papel), k: t.email, fazer: () => { ir('equipe-inicio'); setTimeout(() => abrirSdr(t.user_id), 300); } });
  return it;
});
iniciarComandos();

// ---------------- convite (link com token) ----------------
{ const q = new URLSearchParams(location.search); if (q.get('convite')) { sessionStorage.setItem('coach:convite', q.get('convite')); q.delete('convite'); history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash); } }
const tokenConvite = () => sessionStorage.getItem('coach:convite');
async function infoConvite() { const t = tokenConvite(); if (!t) return null; const { data, error } = await sb.rpc('ver_convite', { p_token: t }); return error ? { valido: false, motivo: traduzErro(error) } : data; }
async function telaConvite(info) {
  const main = $('conteudo'); $('titulo').textContent = 'Convite'; $('sub').textContent = '';
  main.innerHTML = `<div class="card dest" style="max-width:560px"><h2>Você foi convidado</h2>
    ${info?.valido ? `<p>Entrar em <b>${esc(info.empresa)}</b> como <b>${esc(papelTxt(info.papel))}</b>. Convite enviado para ${esc(info.email)}.</p>
      <label for="cvN">Seu nome (como o time vai te ver)</label><input id="cvN" value="${esc(S.eu.user_metadata?.nome || '')}">
      <div class="row mt"><button class="btn p" id="cvOk">Aceitar convite</button><button class="btn" id="cvNao">Agora não</button></div><p id="cvE" class="peq err-t" role="alert"></p>`
    : `<p>${esc(info?.motivo || 'Convite inválido.')}</p><div class="row mt"><button class="btn" id="cvNao">Continuar sem o convite</button></div>`}</div>`;
  return new Promise(res => {
    $('cvNao').onclick = () => { sessionStorage.removeItem('coach:convite'); res(false); };
    if ($('cvOk')) $('cvOk').onclick = async () => {
      $('cvOk').disabled = true;
      const { error } = await sb.rpc('aceitar_convite', { p_token: tokenConvite(), p_nome: $('cvN').value.trim() || null });
      if (error) { $('cvE').textContent = traduzErro(error); $('cvOk').disabled = false; return; }
      sessionStorage.removeItem('coach:convite'); toast('Convite aceito. Bem-vindo ao time!'); res(true);
    };
  });
}

// ---------------- início da sessão ----------------
async function abrir(user) {
  S.eu = user; $('entrar').classList.add('hidden'); $('app').classList.remove('hidden');
  const main = $('conteudo'); main.innerHTML = '<div class="carreg">Carregando sua empresa…</div>';
  if (tokenConvite()) { const info = await infoConvite(); await telaConvite(info); main.innerHTML = '<div class="carreg">Carregando sua empresa…</div>'; }
  const { data: mem, error: eMem } = await sb.from('membros').select('*').eq('user_id', user.id).maybeSingle();
  if (eMem) { main.innerHTML = erroHumano({ oque: 'Não consegui ler sua empresa.', afetado: 'toda a plataforma web', continua: 'o Copiloto na extensão e no app de PC', resolver: traduzErro(eMem), tentar: true }); main.querySelector('[data-tentar]').onclick = () => abrir(user); return; }
  if (!mem) { main.innerHTML = vazio('Você ainda não está em uma empresa', 'Peça ao gestor um convite por e-mail, ou entre com o código da empresa / crie a sua no <a href="painel.html">Painel</a> (botão Empresa). Enquanto isso, o Copiloto pelo app de PC já funciona.'); return; }
  S.mem = mem; S.papel = A.normPapel(mem.papel);
  configurarContexto(user.id, mem.empresa_id);
  const [{ data: emp }, { data: time }] = await Promise.all([sb.from('empresas').select('*').eq('id', mem.empresa_id).single(), sb.from('membros').select('*').eq('empresa_id', mem.empresa_id)]);
  S.emp = emp; S.time = time || [];
  $('quem').innerHTML = `${esc(user.email)}<br><b>${esc(emp?.nome || '')}</b> · ${esc(papelTxt(S.papel))}`;
  try { await carregar(); } catch (e) { main.innerHTML = erroHumano({ oque: 'Não consegui ler os dados da operação.', afetado: 'leads, tentativas e métricas', continua: 'o Copiloto na extensão e no app de PC', resolver: traduzErro(e) + ' Se a mensagem fala de tabela inexistente, a migração ainda não foi aplicada.', tecnico: e.message, tentar: true }); main.querySelector('[data-tentar]').onclick = () => abrir(user); return; }
  if (S.papel !== 'sdr') { const { error } = await sb.from('convites').select('id', { head: true, count: 'exact' }); S.mig = !error; }
  const salva = areaAtual.ler(), areas = A.areasDe(S.papel);
  S.area = areas.includes(salva) ? salva : (S.papel === 'sdr' ? 'op' : 'gestao');
  detectarCopiloto(); MIC = await estadoMicrofone();
  const h = rotaDoHash();
  if (h && A.ROTA[h]) render(h); else irParaArea(S.area);
}

// login / criação de conta (necessária para quem chega por convite)
let criando = false;
function modoLogin(criar) {
  criando = criar; $('enT').textContent = criar ? 'Criar sua conta' : 'Entrar na plataforma'; $('eB').textContent = criar ? 'Criar conta e entrar' : 'Entrar';
  $('eP2').classList.toggle('hidden', !criar); $('eP2L').classList.toggle('hidden', !criar); $('eP2').required = criar;
  $('eP').autocomplete = criar ? 'new-password' : 'current-password'; $('eTxt').textContent = criar ? 'Já tem conta?' : 'Ainda não tem conta?'; $('eAlt').textContent = criar ? 'Entrar' : 'Criar conta';
}
$('eAlt').onclick = () => { $('eM').textContent = ''; modoLogin(!criando); };
$('eF').onsubmit = async e => {
  e.preventDefault(); $('eM').textContent = ''; $('eB').disabled = true;
  try {
    const email = $('eE').value.trim(), p = $('eP').value;
    if (criando) {
      if (p.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      if (p !== $('eP2').value) throw new Error('As senhas não são iguais.');
      const { data, error } = await sb.auth.signUp({ email, password: p });
      if (error) throw new Error(/registered|exists/i.test(error.message) ? 'Esse e-mail já tem conta. Clique em Entrar.' : error.message);
      if (!data.session) { modoLogin(false); $('eM').textContent = 'Conta criada. Agora entre com seu e-mail e senha.'; return; }
      return abrir(data.user);
    }
    const { data, error } = await sb.auth.signInWithPassword({ email, password: p });
    if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message);
    abrir(data.user);
  } catch (err) { $('eM').textContent = err.message; } finally { $('eB').disabled = false; }
};
const { data: ses } = await sb.auth.getSession();
if (ses.session) abrir(ses.session.user);
else {
  $('entrar').classList.remove('hidden');
  if (tokenConvite()) { modoLogin(true); infoConvite().then(i => { const b = $('eConv'); b.classList.remove('hidden'); b.innerHTML = i?.valido ? `Convite para <b>${esc(i.empresa)}</b> como <b>${esc(papelTxt(i.papel))}</b> (${esc(i.email)}). Crie sua conta com esse e-mail ou entre, se já tiver.` : esc(i?.motivo || 'Convite inválido.'); }); }
}
