// Painel de ligações: lista (com "Analisar gravação" e o resumo da semana) + detalhe de uma ligação
// (agendou, o que treinar, checklist, etapas, feedback detalhado e chat sobre a ligação).
import { api, ETAPAS } from './lib/api.js';
import { CHECK, agendouDe } from './lib/copilot.js';
import { rec as recDB, calls as callsDB } from './lib/db.js';
let recUrl = null; // URL do áudio em reprodução (liberada ao trocar de ligação)
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => { s = Math.max(0, Math.round(s || 0)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const TZ = { timeZone: 'America/Sao_Paulo' };
const dia = iso => new Date(iso).toLocaleDateString('pt-BR', { ...TZ, day: '2-digit', month: '2-digit' });
const data = iso => new Date(iso).toLocaleDateString('pt-BR', TZ);
const hora = iso => new Date(iso).toLocaleTimeString('pt-BR', { ...TZ, hour: '2-digit', minute: '2-digit' });
const num = n => n == null || n === '' || isNaN(Number(n)) ? null : Number(n);
const br = n => String(Math.round(n * 10) / 10).replace('.', ',');
function toast(m, ms = 3500) { const t = $('toast'); t.textContent = m; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms); }

// Ícones em SVG (não dependem da fonte de emoji do Windows/Linux).
const svg = d => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  lixo: svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>'),
  clipe: svg('<path d="M21 11.5l-8.6 8.6a5 5 0 01-7.1-7.1l8.6-8.6a3.4 3.4 0 014.8 4.8l-8.6 8.6a1.7 1.7 0 01-2.4-2.4l7.9-7.9"/>'),
  copiar: svg('<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a2 2 0 012 2v12a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2h2"/>'),
  baixar: svg('<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>')
};
const ETAPA_CURTA = { 'Abertura': 'Abertura', 'Investigação': 'Investigação', 'Demonstração de Capacidade': 'Demonstração', 'Obtenção de Compromisso': 'Compromisso' };
const ORDEM = Object.keys(ETAPA_CURTA);
const MIN_S = 20;

let all = [], mostrarOcultas = false, renderedId = null, renderedSig = '';
let current = new URLSearchParams(location.search).get('id') || decodeURIComponent(location.hash.slice(1)) || null;
let anexarEm = null; // "Tentar de novo" de uma gravação que precisa do arquivo de novo

const emProcesso = c => c.status === 'processando' || c.status === 'erro' || c.status === 'ao_vivo' || c.status === 'finalizando';
const vazia = c => !emProcesso(c) && (!(c.falas || []).length || (c.duracao || 0) < MIN_S);

function haystack(c) {
  const a = c.anotacoes || {}, f = c.feedback || {};
  return norm([c.titulo, c.arquivo, c.resumo, Object.values(c.checklist || {}).join(' '), JSON.stringify(a), f.resumo, f.prioridade,
    (c.falas || []).map(x => x.texto).join(' '), (c.chatIA || []).map(x => x.pergunta + ' ' + x.resposta).join(' ')].join(' '));
}

async function load() {
  window.recarregar = () => load();
  try { all = await api.call('calls:all'); } catch (e) { all = []; toast('Não consegui ler as ligações: ' + e.message); }
  render();
}

// ---------- Coluna da esquerda ----------
function week() {
  const desde = Date.now() - 7 * 864e5;
  const sem = all.filter(c => c.status === 'concluida' && !vazia(c) && new Date(c.inicio).getTime() >= desde);
  if (!sem.length) return `<div class="l">Esta semana</div><div class="big">0 ligações</div><div class="vz">Analise uma gravação ou faça uma ligação para ver seu resumo da semana.</div>`;
  const ag = sem.filter(c => agendouDe(c) === true).length;
  const fb = sem.filter(c => c.feedback);
  const notas = fb.map(c => num(c.feedback.nota_geral)).filter(n => n != null);
  let trava = '—';
  if (fb.length) {
    const m = ORDEM.map(et => {
      const v = fb.map(c => { const e = (c.feedback.etapas || []).find(x => x.etapa === et); return e && e.aconteceu !== false ? (num(e.nota) ?? 0) : 0; });
      return [et, v.reduce((a, b) => a + b, 0) / v.length];
    }).sort((a, b) => a[1] - b[1]);
    trava = m[0][0];
  }
  return `<div class="l">Esta semana</div><div class="big">${ag} de ${sem.length} agend${sem.length === 1 ? 'ou' : 'aram'}</div>
    <div class="row"><span>Onde mais trava</span><span class="warn">${esc(trava)}</span></div>
    <div class="row"><span>Nota média</span><span>${notas.length ? br(notas.reduce((a, b) => a + b, 0) / notas.length) : '—'}</span></div>`;
}

function meta(c) {
  if (c.status === 'processando') return `${c.arquivo ? `${IC.clipe}<span class="fn">${esc(c.arquivo)}</span> · ` : ''}<span class="prog">${esc(ETAPAS[c.etapa] || 'Enviando…')}${c.etapa === 'enviando' && c._pct != null ? ' ' + c._pct + '%' : ''}</span>`;
  if (c.status === 'ao_vivo' || c.status === 'finalizando') return `${dia(c.inicio)} · ${hora(c.inicio)} · <span class="prog">${c.status === 'ao_vivo' ? 'em andamento' : 'finalizando…'}</span>`;
  const a = agendouDe(c);
  const tag = c.status === 'concluida' && typeof a === 'boolean' ? `<span class="tag ${a ? 'ag' : 'na'}">${a ? 'agendou' : 'não agendou'}</span>` : '';
  const base = c.origem === 'upload' ? `${IC.clipe}<span class="fn">${esc(c.arquivo || 'gravação')}</span> · ${hora(c.inicio)}` : `${dia(c.inicio)} · ${hora(c.inicio)} · ${fmt(c.duracao)}`;
  return base + ' ' + tag;
}

function item(c) {
  const erro = c.status === 'erro' ? `<div class="err">${esc(c.erro || 'Não consegui analisar.')}</div><button class="retry" data-retry="${esc(c.id)}">Tentar de novo</button>` : '';
  return `<div class="it ${c.id === current ? 'on' : ''}" data-id="${esc(c.id)}">
    <div class="t">${c.exemplo ? '<span class="ex">EXEMPLO</span>' : ''}${esc(c.titulo)}</div><div class="m">${c._sdr ? `<b class="sdr">${esc(c._sdr)}</b> · ` : ''}${meta(c)}</div>${erro}
    <button class="trash" data-del="${esc(c.id)}" title="Excluir">${IC.lixo}</button></div>`;
}

function render() {
  const q = norm($('q').value.trim());
  const match = c => !q || q.split(/\s+/).every(w => haystack(c).includes(w));
  const ocultas = all.filter(vazia);
  const vis = all.filter(c => match(c) && (mostrarOcultas || !vazia(c)));
  $('week').innerHTML = week();
  $('list').innerHTML = vis.map(item).join('') || `<div class="empty">${all.length ? (q ? 'Nada encontrado com essa busca.' : 'Nenhuma ligação com conversa ainda.') : 'Nenhuma ligação ainda. Analise uma gravação ou use o painel lateral durante uma ligação.'}</div>`;
  $('hidden').innerHTML = ocultas.length ? `${ocultas.length} ligaç${ocultas.length === 1 ? 'ão vazia ou curta oculta' : 'ões vazias ou curtas ocultas'} · <u id="hShow">${mostrarOcultas ? 'ocultar' : 'mostrar'}</u> · <u id="hDel">excluir todas</u>` : '';
  if ($('hShow')) $('hShow').onclick = () => { mostrarOcultas = !mostrarOcultas; render(); };
  if ($('hDel')) $('hDel').onclick = () => confirmar(`Excluir ${ocultas.length} ligaç${ocultas.length === 1 ? 'ão' : 'ões'}?`, `São ligações sem fala ou com menos de ${MIN_S} segundos. A transcrição e a gravação guardadas no painel serão apagadas. Isso não pode ser desfeito.`, async () => {
    const n = await api.call('calls:deleteMany', ocultas.map(c => c.id)); toast(`${n} ligaç${n === 1 ? 'ão excluída' : 'ões excluídas'}.`);
    if (ocultas.some(c => c.id === current)) current = null; await load();
  });
  $('list').querySelectorAll('.it').forEach(el => el.onclick = ev => {
    if (ev.target.closest('[data-del],[data-retry]')) return;
    current = el.dataset.id; history.replaceState(null, '', '?id=' + encodeURIComponent(current)); render();
  });
  $('list').querySelectorAll('[data-del]').forEach(b => b.onclick = () => excluir(b.dataset.del));
  $('list').querySelectorAll('[data-retry]').forEach(b => b.onclick = () => retry(b.dataset.retry));
  let c = all.find(x => x.id === current);
  if (!c) { c = vis[0] || null; current = c && c.id; if (c) $('list').querySelector(`.it[data-id="${CSS.escape(c.id)}"]`)?.classList.add('on'); }
  detail(c);
}

// ---------- Detalhe ----------
function chatHtml(t) {
  // Falas sugeridas entre aspas “…” ficam em itálico, como no feedback.
  return esc(t).replace(/“([^”]+)”/g, '<i>“$1”</i>');
}
const bubbles = r => `<div class="mu">${esc(r.pergunta)}</div><div class="ma">${chatHtml(r.resposta)}${(r.fontes || []).length ? `<div class="src">${r.fontes.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener" title="${esc(f.url)}">[${f.n}] ${esc(f.titulo)}</a>`).join('')}</div>` : ''}</div>`;

// Análise de voz (app de PC): medida no áudio de cada canal (microfone = SDR, som do computador = cliente).
function vozHtml(c) {
  const v = c.voz; if (!v) return '';
  const n = x => x == null || x === '' || isNaN(Number(x)) ? null : Number(x);
  const mmss = s => { s = Math.round(s || 0); return s >= 60 ? `${Math.floor(s / 60)}min${String(s % 60).padStart(2, '0')}` : `${s} s`; };
  const sdr = n(v.talkRatioSdr), cli = n(v.talkRatioCliente);
  const fala = sdr == null ? '' : `<div class="vz-bar"><span class="vz-s" style="width:${Math.max(4, Math.min(96, sdr))}%">Você ${sdr}%</span><span class="vz-c">Cliente ${cli}%</span></div>`;
  const tile = (l, val, sub, cls = '') => `<div class="vz-t ${cls}"><div class="l">${l}</div><div class="v">${val}</div>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const mono = n(v.monologos), resp = n(v.respostaMediaSeg), ppm = n(v.ppm);
  const tiles = [
    tile('Interrupções', `${n(v.interrupcoesSdr) ?? '–'} <span>você</span> · ${n(v.interrupcoesCliente) ?? '–'} <span>cliente</span>`, 'falas por cima por mais de 0,5 s', n(v.interrupcoesSdr) > 3 ? 'warn' : ''),
    tile('Monólogos', mono == null ? '–' : String(mono), `você falando mais de 1 min seguido${n(v.maiorMonologoSeg) ? ' · maior: ' + mmss(v.maiorMonologoSeg) : ''}`, mono > 0 ? 'warn' : ''),
    tile('Tempo de resposta', resp == null ? '–' : String(resp).replace('.', ',') + ' s', 'média até você responder o cliente'),
    tile('Ritmo', ppm == null ? '–' : ppm + ' <span>palavras/min</span>', ppm == null ? 'fala insuficiente para medir' : ppm > 170 ? 'rápido: desacelere' : ppm < 110 ? 'lento' : 'ritmo confortável', ppm > 170 ? 'warn' : '')
  ].join('');
  const tom = v.tom ? `<div class="vz-tom"><div class="l">Comportamento vocal observado (hipótese da IA)</div><div class="tx">${esc(v.tom)}</div></div>` : v.tomErro ? `<div class="vz-tom"><div class="l">Comportamento vocal</div><div class="tx mut">${esc(v.tomErro)}</div></div>` : `<div class="vz-tom"><div class="l">Comportamento vocal</div><div class="tx mut">Avaliando o comportamento vocal…</div></div>`;
  return `<div class="voz"><div class="vz-h"><b>Análise de voz</b><small>medida no áudio de cada canal</small></div>
    <div class="vz-l">Quem falou mais</div>${fala || '<div class="tx mut">Sem fala detectada.</div>'}
    <div class="vz-g">${tiles}</div>${tom}</div>`;
}

function stageCards(f) {
  return `<div class="flow">${ORDEM.map(et => {
    const e = ((f && f.etapas) || []).find(x => x.etapa === et) || ((f && f.etapas) || []).find(x => norm(x.etapa).includes(norm(ETAPA_CURTA[et]).slice(0, 6)));
    const n = e ? num(e.nota) : null;
    const naoAconteceu = !e || e.aconteceu === false || n == null;
    const cls = naoAconteceu ? 'r' : n >= 7 ? 'g' : 'y';
    const nota = naoAconteceu ? '–' : br(n);
    const curta = naoAconteceu ? 'não aconteceu' : (e.curta || (n >= 7 ? 'ok' : 'pode melhorar'));
    return `<div class="st ${cls}"><div class="h"><span>${ETAPA_CURTA[et]}</span><span class="n">${nota}</span></div><small title="${esc(curta)}">${esc(curta)}</small></div>`;
  }).join('')}</div>`;
}

function treinar(f) {
  if (!f || !f.prioridade) return '';
  const cands = (f.etapas || []).filter(e => e.fala_sugerida).map(e => [e, e.aconteceu === false ? -1 : (num(e.nota) ?? -1)]).sort((a, b) => a[1] - b[1]);
  const fala = cands.length ? cands[0][0].fala_sugerida.replace(/^["“]|["”]$/g, '') : '';
  return `<div class="prio"><div class="l">O que treinar na próxima ligação</div><div class="v">${esc(f.prioridade)}</div>${fala ? `<div class="say">“${esc(fala)}”</div>` : ''}</div>`;
}

// Prompt-mestre: erros com trecho, impacto e correção; os 11 critérios; como encurtar.
function errosHtml(f) {
  const er = (f && Array.isArray(f.erros)) ? f.erros.filter(x => x && (x.falei || x.onde)) : [];
  if (!er.length) return '';
  return `<div class="erros"><div class="l">Erros que custaram resultado</div>${er.map(x => `<div class="er">
    <div class="lbl">O que você falou${x.tempo ? ' [' + esc(x.tempo) + ']' : ''}</div><div>“${esc(String(x.falei || '').replace(/^["“]|["”]$/g, ''))}”</div>
    <div class="lbl">Onde errou</div><div>${esc(x.onde || '')}</div>
    <div class="lbl">Impacto comercial</div><div>${esc(x.impacto || '')}</div>
    <div class="lbl">O que deveria ter falado</div><div class="say">“${esc(String(x.deveria || '').replace(/^["“]|["”]$/g, ''))}”</div>
    <div class="lbl">Como executar melhor</div><div>${esc(x.melhorar || '')}</div></div>`).join('')}</div>`;
}
function criteriosHtml(f) {
  const cr = (f && Array.isArray(f.criterios)) ? f.criterios : [];
  return (cr.length ? `<div class="sec">Os 11 critérios</div>${cr.map(k => `<div class="stg"><b>${esc(k.criterio || '')} · ${num(k.nota) == null ? 'não se aplicou' : br(num(k.nota)) + '/10'}</b><div>${esc(k.avaliacao || '')}</div></div>`).join('')}` : '')
    + (f && f.encurtar ? `<div class="sec">Como encurtar a ligação</div><div class="tx">${esc(f.encurtar)}</div>` : '');
}

function detalhado(c) {
  const f = c.feedback, a = c.anotacoes;
  const lst = v => Array.isArray(v) ? v.filter(Boolean).join('; ') || '—' : (v || '—');
  return `<details class="more" id="dMore"><summary>Feedback detalhado, resumo e transcrição <span></span></summary><div class="fd">
    ${f && f.resumo ? `<div class="sec">Visão geral</div><div class="tx">${esc(f.resumo)}</div>` : ''}
    ${criteriosHtml(f)}
    ${f ? `<div class="sec">Feedback por etapa</div>${(f.etapas || []).map(e => `<div class="stg"><b>${esc(e.etapa)} · ${e.aconteceu === false || num(e.nota) == null ? 'não aconteceu' : br(num(e.nota)) + '/10'}</b>
      ${e.ponto_forte ? `<div class="lbl">Ponto forte</div><div>${esc(e.ponto_forte)}</div>` : ''}${e.melhorar ? `<div class="lbl">O que melhorar</div><div>${esc(e.melhorar)}</div>` : ''}${e.fala_sugerida ? `<div class="lbl">Como poderia ter dito</div><div class="say">“${esc(e.fala_sugerida.replace(/^["“]|["”]$/g, ''))}”</div>` : ''}</div>`).join('')}` : ''}
    <div class="sec">Resumo</div><div class="tx">${esc(c.resumo || c.erroResumo || 'Sem resumo.')}</div>
    ${a ? `<div class="sec">Anotações</div><div class="tx">Cliente: ${esc(lst(a.cliente))}
Situação: ${esc(lst(a.situacao))}
Problemas: ${esc(lst(a.problemas))}
Implicações: ${esc(lst(a.implicacoes))}
Necessidades: ${esc(lst(a.necessidades))}
Objeções: ${esc(lst(a.objecoes))}
Próximos passos: ${esc(lst(a.proximos_passos))}</div>` : ''}
    <div class="sec">Transcrição (${(c.falas || []).length} falas)</div>
    ${(c.falas || []).map(x => `<div class="fala"><i>${fmt(x.t)}</i><b class="${x.quem === 'SDR' ? '' : 'cli'}">${x.quem === 'SDR' ? 'SDR' : 'Cliente'}:</b>${esc(x.texto)}</div>`).join('') || '<div class="tx">Nenhuma fala transcrita.</div>'}
  </div></details>`;
}

// Barra de etapas do upload pelo site: preparar áudio → enviar → transcrever → feedback.
const PASSOS = [['decodificando', 'Preparar áudio'], ['enviando', 'Enviar'], ['transcrevendo', 'Transcrever'], ['feedback', 'Feedback']];
function etapasHtml(c) {
  const i = Math.max(0, PASSOS.findIndex(p => p[0] === c.etapa)), pct = c._pct ?? (api.local(c.id) || {}).pct;
  const nota = i < 2 ? 'Deixe esta aba aberta até o envio terminar.' : 'O arquivo já está no servidor: pode fechar a aba, o feedback aparece aqui quando ficar pronto.';
  return `<div class="box2 etp" id="etp" data-id="${esc(c.id)}" role="status" aria-live="polite">
    <ol>${PASSOS.map(([k, l], j) => `<li class="${j < i ? 'ok' : j === i ? 'on' : ''}"><i></i><span>${l}${k === 'enviando' && j === i && pct != null ? ` <b id="etpPct">${pct}%</b>` : ''}</span></li>`).join('')}</ol>
    <div class="pbar${i === 1 && pct != null ? '' : ' ind'}"><b id="etpBar" style="width:${i === 1 && pct != null ? pct : Math.round((i + .5) / PASSOS.length * 100)}%"></b></div>
    <div class="etx"><span class="prog">${esc(ETAPAS[c.etapa] || 'Enviando…')}</span> Uma ligação de alguns minutos leva cerca de 1 a 2 minutos. ${nota}</div></div>`;
}
api.on('progresso', (id, etapa, pct) => {
  const c = all.find(x => x.id === id); if (c) { c.etapa = etapa; c._pct = pct; }
  const el = $('etp'); if (!el || el.dataset.id !== id || etapa !== 'enviando' || pct == null) return;
  if ($('etpPct')) $('etpPct').textContent = pct + '%'; else { renderedSig = ''; render(); return; }
  if ($('etpBar')) $('etpBar').style.width = pct + '%';
  const m = $('list').querySelector(`.it[data-id="${CSS.escape(id)}"] .prog`); if (m) m.textContent = `Enviando… ${pct}%`;
});

async function detail(c) {
  const sig = c ? JSON.stringify([c.status, c.etapa, c.erro, c.titulo, c.agendou, c.agendouManual, !!c.feedback, (c.chatIA || []).length, (c.falas || []).length, JSON.stringify(c.voz || null)]) : '';
  if (c && c.id === renderedId && sig === renderedSig) return;
  const mesma = c && c.id === renderedId;
  const keep = mesma ? { q: $('cIn') && $('cIn').value, open: $('dMore') && $('dMore').open, foco: document.activeElement && document.activeElement.id === 'cIn', scroll: $('det').scrollTop } : null;
  renderedId = c && c.id; renderedSig = sig;
  if (!c) { $('det').innerHTML = `<div class="empty">${all.length ? 'Escolha uma ligação na lista.' : ''}</div>`; return; }
  const f = c.feedback, nota = f ? num(f.nota_geral) : null;
  const sub = `${data(c.inicio)} às ${hora(c.inicio)}${c.duracao ? ' · ' + fmt(c.duracao) : ''}${nota != null ? ` · nota ${br(nota)}/10` : ''}`;
  const head = `<h1>${c.exemplo ? '<span class="ex">EXEMPLO</span>' : ''}${esc(c.titulo)}</h1><div class="sub">${c.origem === 'upload' ? IC.clipe + esc(c.arquivo || '') + ' · ' : ''}${sub}</div>`;
  if (c.status === 'processando' && c.origem === 'upload') { $('det').innerHTML = head + etapasHtml(c); return; }
  if (c.status === 'processando' || c.status === 'ao_vivo' || c.status === 'finalizando') {
    const txt = c.status === 'processando' ? `${ETAPAS[c.etapa] || 'Enviando…'} Uma ligação de alguns minutos leva cerca de 1 a 2 minutos. Pode deixar esta aba aberta e usar o Chrome normalmente.` : 'Ligação em andamento. O feedback aparece aqui quando ela terminar.';
    $('det').innerHTML = head + `<div class="box2"><span class="prog">${esc(txt)}</span></div>`; return;
  }
  const temRec = await api.call('rec:has', c.id).catch(() => false);
  if (c.id !== current) return;
  const ag = agendouDe(c), cl = c.checklist || {};
  const falhou = c.status === 'erro' || (c.status === 'concluida' && (c.falas || []).length && (!c.feedback || c.erroResumo));
  const erro = falhou ? `<div class="box2 e"><div>${esc(c.erro || (c.erroResumo ? 'A IA estava ocupada e não gerou o resumo desta ligação.' : 'A IA estava ocupada e não gerou o feedback desta ligação.'))}</div><button class="retry" data-retry="${esc(c.id)}">Tentar de novo</button></div>` : '';
  $('det').innerHTML = head + `
    <div class="acts">
      ${temRec ? `<button class="btn p" id="bRec">${IC.baixar}Baixar gravação</button>` : ''}
      ${(c.falas || []).length ? `<button class="btn ${temRec ? '' : 'p'}" id="bFb">${IC.baixar}Baixar feedback</button><button class="btn" id="bCl">${IC.copiar}Copiar resumo pro closer</button>` : ''}
      <button class="btn d" id="bDel">${IC.lixo}Excluir</button></div>
    ${temRec ? `<div class="player"><div class="l">Gravação da ligação</div><audio id="aud" controls preload="metadata"></audio><button class="lnk" id="bRecDel">Excluir só a gravação</button></div>` : ''}
    ${erro}
    ${(c.falas || []).length ? `
    <div class="res"><span class="q">Agendou reunião com especialista?</span><div class="seg"><button id="aS" class="${ag === true ? 'sim' : ''}">Sim</button><button id="aN" class="${ag === false ? 'nao' : ''}">Não</button></div><span class="q">a IA marca sozinha, você corrige se precisar</span></div>
    ${treinar(f)}
    ${errosHtml(f)}
    <div class="grid">${CHECK.map(([k, l]) => `<div class="ck ${cl[k] ? '' : 'p'}"><div class="l">${cl[k] ? '✓' : '○'} ${l}</div><div class="v">${esc(cl[k] || 'não perguntado')}</div></div>`).join('')}</div>
    ${f ? stageCards(f) : ''}
    ${vozHtml(c)}
    ${detalhado(c)}
    <div class="chat"><div class="l">Converse sobre essa ligação</div>
      <div class="msgs" id="msgs">${(c.chatIA || []).map(bubbles).join('')}</div>
      <form class="ask" id="cF"><input id="cIn" autocomplete="off" placeholder="Pergunte qualquer coisa sobre essa ligação…"><button class="btn p" id="cB" type="submit">Enviar</button></form></div>`
    : c.status === 'erro' ? '' : `<div class="box2">Nenhuma fala foi transcrita nesta ligação${c.duracao ? ` (${fmt(c.duracao)})` : ''}, então não há feedback. Você pode excluí-la.</div>`}`;
  const id = c.id;
  if (keep) { if (keep.q && $('cIn')) $('cIn').value = keep.q; if (keep.open && $('dMore')) $('dMore').open = true; if (keep.foco && $('cIn')) $('cIn').focus(); $('det').scrollTop = keep.scroll; }
  $('det').querySelectorAll('[data-retry]').forEach(b => b.onclick = () => retry(b.dataset.retry));
  $('bDel').onclick = () => excluir(id);
  if (temRec && $('aud')) {
    if (recUrl) { URL.revokeObjectURL(recUrl); recUrl = null; }
    const ext = c.gravacaoExt || (c.origem === 'upload' ? 'wav' : 'webm');
    recDB.blob(id, c.gravacaoMime || (ext === 'wav' ? 'audio/wav' : 'audio/webm')).then(b => {
      if (!b || !b.size || c.id !== current || !$('aud')) return;
      recUrl = URL.createObjectURL(b); const a = $('aud'); a.src = recUrl;
      // WEBM do MediaRecorder vem sem duração: força o navegador a calcular para a barra de tempo funcionar.
      a.onloadedmetadata = () => { if (a.duration === Infinity) { a.currentTime = 1e101; a.ontimeupdate = () => { a.ontimeupdate = null; a.currentTime = 0; }; } };
    }).catch(e => toast(e.message, 5000));
    $('bRecDel').onclick = () => confirmar('Excluir a gravação?', `O áudio de “${c.titulo}” será apagado. A transcrição, o feedback e a conversa com a IA continuam. Isso não pode ser desfeito.`, async () => {
      $('aud').pause(); if (recUrl) { URL.revokeObjectURL(recUrl); recUrl = null; }
      await recDB.clear(String(id)); toast('Gravação excluída.'); load();
    });
  }
  const busy = async (b, fn) => { const t = b.innerHTML; b.disabled = true; try { await fn(); } catch (e) { toast(e.message, 5000); } finally { b.disabled = false; b.innerHTML = t; } };
  if ($('bRec')) $('bRec').onclick = () => busy($('bRec'), async () => { const n = await api.call('rec:download', id); toast("Gravação baixada."); });
  if ($('bFb')) $('bFb').onclick = () => busy($('bFb'), async () => { if (!c.feedback) $('bFb').textContent = 'Gerando feedback…'; await api.call('calls:feedbackFile', id); toast('Feedback baixado (arquivo .md na pasta Downloads).'); if (!c.feedback) load(); });
  if ($('bCl')) $('bCl').onclick = () => busy($('bCl'), async () => { await navigator.clipboard.writeText(await api.call('calls:closer', id)); toast('Resumo copiado. É só colar no CRM ou mandar pro closer.'); });
  if ($('aS')) { $('aS').onclick = () => setAg(id, true); $('aN').onclick = () => setAg(id, false); }
  if ($('cF')) $('cF').onsubmit = async e => {
    e.preventDefault(); const q = $('cIn').value.trim(); if (!q) return;
    $('msgs').insertAdjacentHTML('beforeend', `<div class="mu">${esc(q)}</div><div class="ma wait" id="cWait">Pensando…</div>`);
    $('cIn').value = ''; $('cB').disabled = true; $('cWait').scrollIntoView({ block: 'nearest' });
    try {
      const r = await api.call('calls:ask', id, q);
      const cc = all.find(x => x.id === id); if (cc) { (cc.chatIA = cc.chatIA || []).push(r); if (renderedId === id) renderedSig = JSON.stringify([cc.status, cc.etapa, cc.erro, cc.titulo, cc.agendou, cc.agendouManual, !!cc.feedback, cc.chatIA.length, (cc.falas || []).length]); }
      const w = $('cWait'); if (w) { w.previousElementSibling.remove(); w.outerHTML = bubbles(r); }
    } catch (err) { const w = $('cWait'); if (w) { w.classList.remove('wait'); w.removeAttribute('id'); w.textContent = 'Não consegui responder agora: ' + err.message; } }
    if ($('cB')) $('cB').disabled = false;
    if ($('cIn')) $('cIn').focus();
  };
}

async function setAg(id, v) {
  try { await api.call('calls:agendou', id, v); const c = all.find(x => x.id === id); if (c) c.agendouManual = v; render(); }
  catch (e) { toast(e.message); }
}

// ---------- Excluir (confirmação dentro da página) ----------
function confirmar(titulo, texto, acao) {
  $('mT').textContent = titulo; $('mB').textContent = texto; $('modal').classList.remove('hidden');
  const fechar = () => $('modal').classList.add('hidden');
  $('mNo').onclick = fechar; $('modal').onclick = e => { if (e.target === $('modal')) fechar(); };
  $('mYes').onclick = async () => { $('mYes').disabled = true; try { await acao(); fechar(); } catch (e) { toast(e.message, 5000); } finally { $('mYes').disabled = false; } };
  $('mYes').focus();
}
function excluir(id) {
  const c = all.find(x => x.id === id); if (!c) return;
  confirmar('Excluir esta ligação?', `“${c.titulo}” será apagada: transcrição, feedback, conversa com a IA e a gravação guardada no painel. Isso não pode ser desfeito. Arquivos que você já baixou continuam na pasta Downloads.`, async () => {
    await api.call('calls:delete', id); toast('Ligação excluída.'); if (current === id) { current = null; history.replaceState(null, '', location.pathname); } await load();
  });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('modal').classList.add('hidden'); });

// ---------- Analisar gravação ----------
if ($('bUp')) $('bUp').onclick = () => { anexarEm = null; $('file').value = ''; $('file').click(); };
if ($('file')) $('file').onchange = () => enviarArquivo($('file').files[0]);
async function enviarArquivo(f) {
  if (!f) return;
  if ($('bUp')) $('bUp').disabled = true;
  try {
    if (anexarEm) { await api.call('calls:attach', anexarEm, f); current = anexarEm; }
    else { current = await api.call('calls:upload', f); }
    history.replaceState(null, '', '?id=' + encodeURIComponent(current)); await load();
  } catch (e) { toast(e.message, 6000); }
  anexarEm = null; if ($('bUp')) $('bUp').disabled = false;
}
// Arrastar e soltar a gravação na coluna da esquerda
if ($('side') && $('bUp')) {
  const side = $('side'); let n = 0;
  side.addEventListener('dragenter', e => { if (![...(e.dataTransfer?.types || [])].includes('Files')) return; e.preventDefault(); n++; side.classList.add('drop'); });
  side.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  side.addEventListener('dragleave', () => { if (--n <= 0) { n = 0; side.classList.remove('drop'); } });
  side.addEventListener('drop', e => { e.preventDefault(); n = 0; side.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (f) { anexarEm = null; enviarArquivo(f); } });
}
async function retry(id) {
  const c = all.find(x => x.id === id);
  if (c && (c.precisaArquivo || (c.origem === 'upload' && !c.gravacaoNuvem && !(c.falas || []).length))) { anexarEm = id; $('file').value = ''; $('file').click(); return; }
  if (c && c.origem !== 'upload') { // ligação ao vivo: gera resumo e feedback de novo a partir da transcrição
    toast('Gerando resumo e feedback de novo…', 60000);
    try { await api.call('calls:regenerate', id); toast(c.feedback ? 'Pronto.' : 'Pronto. Confira o feedback abaixo.'); } catch (e) { toast(e.message, 5000); }
    await load(); return;
  }
  try { await api.call('calls:retry', id); await load(); } catch (e) { toast(e.message, 5000); }
}

$('q').oninput = render;
window.addEventListener('hashchange', () => { current = decodeURIComponent(location.hash.slice(1)) || current; render(); });
let pend = null;
api.on('calls', () => { clearTimeout(pend); pend = setTimeout(load, 150); });
load();
