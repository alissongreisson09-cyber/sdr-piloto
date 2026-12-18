// Versão web da ponte do Painel: lê e grava no Supabase (cada usuário só vê as próprias ligações;
// gestor/admin veem as da empresa, pela RLS). Upload de gravação: o áudio é preparado no navegador
// (lib/audio.js), vai para o Storage em `${user_id}/${id}` e a Edge Function coach-ligacao transcreve e gera o feedback.
import { sb, uid } from './sb.js';
import { BUCKET, SUPABASE_URL, SUPABASE_KEY } from './conf.js';
import { closerText, agendouDe, CHECK } from './copilot.js';
import { prepararAudio, validarArquivo, ErroAudio } from './audio.js';
export const ETAPAS = { decodificando: 'Preparando o áudio…', enviando: 'Enviando…', transcrevendo: 'Transcrevendo…', feedback: 'Gerando feedback…' };
export const FUNCAO = 'coach-ligacao';
const ls = new Set(), lsProg = new Set();
export const emit = () => ls.forEach(f => { try { f(); } catch {} });
const progresso = (id, etapa, pct) => lsProg.forEach(f => { try { f(id, etapa, pct); } catch {} });
let cache = new Map();
const locais = new Map(); // id → { etapa, pct } enquanto este navegador prepara/envia o arquivo
const PARADA_MS = 12 * 60000; // "processando" sem mudança há mais que isso = análise interrompida
const SO_EXT = 'Isso por enquanto só funciona na extensão.';
export const donoDe = id => (cache.get(id) || {})._uid;

async function get(id) {
  const { data, error } = await sb.from('calls').select('dados').eq('id', id).single();
  if (error || !data) throw new Error('Ligação não encontrada.'); return data.dados;
}
async function salvar(id, mudar) {
  const d = await get(id); mudar(d);
  const { error } = await sb.from('calls').update({ dados: d, atualizado: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error(error.message); return d;
}
async function del(ids) {
  const u = await uid();
  await sb.storage.from(BUCKET).remove(ids.map(id => `${donoDe(id) || u}/${id}`));
  const { error } = await sb.from('calls').delete().in('id', ids); if (error) throw new Error(error.message);
}
function baixar(blob, nome) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
// randomUUID só existe em página segura (https); o fallback gera um UUID v4 igual
const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));
const nomeArq = s => String(s || 'ligacao').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'ligacao';

// ---------- Edge Function ----------
async function invocar(body) {
  const { data, error } = await sb.functions.invoke(FUNCAO, { body });
  if (!error) return data;
  let msg = '';
  const ctx = error.context;
  if (ctx && typeof ctx.json === 'function') {
    const st = ctx.status;
    let j = null; try { j = await ctx.clone().json(); } catch {}
    msg = (j && j.erro) || ''; // "erro" = mensagem humana da própria coach-ligacao
    if (!msg && st === 404) msg = 'A análise de gravações no site ainda não foi ativada no servidor. Avise o administrador.';
    if (!msg && st === 401) msg = 'Sessão expirada. Entre de novo.';
    if (!msg && st === 546) msg = 'O servidor de análise ficou sem memória com este arquivo. Tente uma gravação menor.';
  }
  if (!msg && /FunctionsFetchError|Failed to send|fetch/i.test(String(error.name) + ' ' + String(error.message))) msg = 'Não consegui falar com o servidor de análise. Confira sua internet e tente de novo.';
  throw new Error(msg || 'O servidor de análise não respondeu. Tente de novo em instantes.');
}
async function aguardar(id, limiteMs = 4 * 60000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim) {
    await new Promise(r => setTimeout(r, 3000));
    const d = await get(id).catch(() => null);
    if (d && d.status !== 'processando') { if (d.status === 'erro') throw new Error(d.erro || 'Não consegui analisar.'); return d; }
  }
  throw new Error('Está demorando mais que o normal. O resultado aparece aqui quando ficar pronto.');
}

// ---------- Upload ----------
function subir(path, blob, mime, onPct) {
  return new Promise(async (res, rej) => {
    let tok; try { tok = (await sb.auth.getSession()).data.session?.access_token; } catch {}
    if (!tok) { rej(new Error('Sessão expirada. Entre de novo.')); return; }
    const x = new XMLHttpRequest();
    x.open('POST', `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`);
    x.setRequestHeader('Authorization', 'Bearer ' + tok); x.setRequestHeader('apikey', SUPABASE_KEY);
    x.setRequestHeader('x-upsert', 'true'); x.setRequestHeader('Content-Type', mime || 'application/octet-stream'); x.setRequestHeader('cache-control', 'max-age=3600');
    x.upload.onprogress = e => { if (e.lengthComputable) onPct(Math.round(e.loaded / e.total * 100)); };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return res();
      let m = ''; try { const j = JSON.parse(x.responseText); m = j.message || j.error || ''; } catch {}
      if (x.status === 413 || /size|large|exceed/i.test(m)) return rej(new Error('O Storage recusou o arquivo por tamanho. Corte a gravação em partes menores e envie de novo.'));
      if (x.status === 401 || x.status === 403 || /policy|row-level|unauthor/i.test(m)) return rej(new Error('Sem permissão para guardar a gravação no servidor. Saia e entre de novo; se continuar, avise o administrador.'));
      rej(new Error('O envio falhou' + (m ? `: ${m}` : '') + '. Tente de novo.'));
    };
    x.onerror = () => rej(new Error('A conexão caiu durante o envio. Confira a internet e tente de novo.'));
    x.ontimeout = () => rej(new Error('O envio demorou demais. Tente de novo com uma conexão melhor.'));
    x.timeout = 15 * 60000; x.send(blob);
  });
}
function etapaLocal(id, etapa, pct = null) { locais.set(id, { etapa, pct }); progresso(id, etapa, pct); }

async function enviar(id, file, nova) {
  const u = await uid(), path = `${u}/${id}`;
  if (nova) {
    const agora = new Date().toISOString(), titulo = String(file.name || 'gravação').replace(/\.[^.]+$/, '') || 'gravação';
    const dados = { id, titulo, inicio: agora, duracao: 0, origem: 'upload', arquivo: file.name || 'gravação', status: 'processando', etapa: 'decodificando' };
    const { error } = await sb.from('calls').insert({ id, user_id: u, inicio: agora, dados, atualizado: agora });
    if (error) throw new Error('Não consegui criar a ligação no painel: ' + error.message);
  } else {
    await salvar(id, d => { d.status = 'processando'; d.etapa = 'decodificando'; d.arquivo = file.name || d.arquivo; delete d.erro; delete d.precisaArquivo; });
  }
  etapaLocal(id, 'decodificando'); emit();
  processarEnvio(id, file, path); // segue em segundo plano; a lista mostra as etapas
}
async function processarEnvio(id, file, path) {
  try {
    let a;
    try { a = await prepararAudio(file); } catch (e) { throw Object.assign(new Error(e.message), { arquivo: true }); }
    await salvar(id, d => { d.etapa = 'enviando'; if (a.duracao) d.duracao = a.duracao; d.gravacaoExt = a.ext; d.gravacaoMime = a.mime; });
    etapaLocal(id, 'enviando', 0); emit();
    try { await subir(path, a.blob, a.mime, p => etapaLocal(id, 'enviando', p)); } catch (e) { throw Object.assign(e, { arquivo: true }); }
    await salvar(id, d => { d.etapa = 'transcrevendo'; d.gravacaoNuvem = true; });
    locais.delete(id); emit();
    await invocar({ call_id: id, path });
  } catch (e) {
    locais.delete(id);
    await salvar(id, d => { d.status = 'erro'; d.erro = e.message; delete d.etapa; if (e.arquivo) { d.precisaArquivo = true; d.gravacaoNuvem = false; } }).catch(() => {});
    emit();
  }
}

// ---------- Feedback em arquivo (.md) ----------
export function feedbackMd(c) {
  const f = c.feedback || {}, a = c.anotacoes || {}, cl = c.checklist || {};
  const nota = v => v == null || v === '' || isNaN(Number(v)) ? 'não aconteceu' : String(v).replace('.', ',') + '/10';
  const lst = v => Array.isArray(v) ? v.filter(Boolean).join('; ') || '—' : (v || '—');
  const mm = s => { s = Math.max(0, Math.round(s || 0)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const dt = c.inicio ? new Date(c.inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';
  const ag = agendouDe(c);
  const L = [`# Feedback · ${c.titulo || 'ligação'}`, '', `- Data: ${dt}`, c.duracao ? `- Duração: ${mm(c.duracao)}` : '', c.arquivo ? `- Arquivo: ${c.arquivo}` : '',
    `- Nota geral: ${f.nota_geral == null ? '—' : nota(f.nota_geral)}`, `- Agendou reunião com especialista: ${ag === true ? 'sim' : ag === false ? 'não' : 'não informado'}`, ''].filter(x => x !== '');
  if (f.prioridade) L.push('', '## O que treinar na próxima ligação', f.prioridade);
  if (f.resumo) L.push('', '## Visão geral', f.resumo);
  const er = (f.erros || []).filter(x => x && (x.falei || x.onde));
  if (er.length) { L.push('', '## Erros que custaram resultado'); er.forEach((x, i) => L.push('', `### ${i + 1}. ${x.onde || 'Erro'}${x.tempo ? ` [${x.tempo}]` : ''}`, `- O que você falou: “${x.falei || ''}”`, `- Impacto comercial: ${x.impacto || '—'}`, `- O que deveria ter falado: “${x.deveria || ''}”`, `- Como executar melhor: ${x.melhorar || '—'}`)); }
  if ((f.etapas || []).length) { L.push('', '## Feedback por etapa (SPIN)'); f.etapas.forEach(e => { L.push('', `### ${e.etapa} · ${e.aconteceu === false ? 'não aconteceu' : nota(e.nota)}`); if (e.ponto_forte) L.push(`- Ponto forte: ${e.ponto_forte}`); if (e.melhorar) L.push(`- O que melhorar: ${e.melhorar}`); if (e.fala_sugerida) L.push(`- Como poderia ter dito: “${String(e.fala_sugerida).replace(/^["“]|["”]$/g, '')}”`); }); }
  if ((f.criterios || []).length) { L.push('', '## Critérios'); f.criterios.forEach(k => L.push(`- ${k.criterio}: ${k.nota == null ? 'não se aplicou' : nota(k.nota)}${k.avaliacao ? ' — ' + k.avaliacao : ''}`)); }
  if (f.encurtar) L.push('', '## Como encurtar a ligação', f.encurtar);
  L.push('', '## Checklist', ...CHECK.map(([k, l]) => `- ${l}: ${cl[k] || 'não perguntado'}`));
  L.push('', '## Resumo', c.resumo || 'Sem resumo.');
  if (c.anotacoes) L.push('', '## Anotações', `- Cliente: ${lst(a.cliente)}`, `- Situação: ${lst(a.situacao)}`, `- Problemas: ${lst(a.problemas)}`, `- Implicações: ${lst(a.implicacoes)}`, `- Necessidades: ${lst(a.necessidades)}`, `- Objeções: ${lst(a.objecoes)}`, `- Próximos passos: ${lst(a.proximos_passos)}`);
  L.push('', '## Resumo pro closer', '```', closerText(c), '```');
  L.push('', `## Transcrição (${(c.falas || []).length} falas)`, ...(c.falas || []).map(x => `[${mm(x.t)}] **${x.quem === 'SDR' ? 'SDR' : 'Cliente'}:** ${x.texto}`));
  return L.join('\n') + '\n';
}

export const api = {
  on(ch, f) { const s = ch === 'calls' ? ls : ch === 'progresso' ? lsProg : null; if (!s) return () => {}; s.add(f); return () => s.delete(f); },
  local: id => locais.get(id) || null,
  async call(t, ...a) {
    switch (t) {
      case 'calls:all': {
        const { data, error } = await sb.from('calls').select('dados,user_id,atualizado').order('inicio', { ascending: false });
        if (error) throw new Error(error.message);
        const eu = await uid(), f = window.filtroSdr || '';
        const out = data.filter(r => !f || r.user_id === f).map(r => {
          const d = r.dados; d._uid = r.user_id; d._sdr = r.user_id !== eu ? ((window.nomesSdr || {})[r.user_id] || 'SDR') : '';
          const loc = locais.get(d.id);
          if (loc && d.status === 'processando') { d.etapa = loc.etapa; d._pct = loc.pct; }
          else if (d.status === 'processando' && d.origem === 'upload' && r.atualizado && Date.now() - new Date(r.atualizado).getTime() > PARADA_MS) {
            d.status = 'erro'; d.erro = 'A análise parou no meio do caminho. Clique em Tentar de novo.'; // só na tela; o banco segue como estava
          }
          return d;
        });
        cache = new Map(out.map(c => [c.id, c]));
        if (out.some(c => c.status === 'processando' && !c._sdr)) { clearTimeout(api._poll); api._poll = setTimeout(emit, 4000); }
        return out;
      }
      case 'calls:agendou': {
        await salvar(a[0], d => { d.agendouManual = a[1]; }); emit(); return true;
      }
      case 'calls:delete': await del([a[0]]); return true;
      case 'calls:deleteMany': await del(a[0]); return a[0].length;
      case 'rec:has': { const c = cache.get(a[0]); return !!(c && c.gravacaoNuvem); }
      case 'rec:download': {
        const c = cache.get(a[0]) || {}; const ext = c.gravacaoExt || 'webm';
        const { data, error } = await sb.storage.from(BUCKET).download(`${c._uid || await uid()}/${a[0]}`);
        if (error) throw new Error('Não consegui baixar a gravação.');
        const nome = `${nomeArq(c.titulo)}.${ext}`; baixar(data, nome); return 'Downloads/' + nome;
      }
      case 'calls:closer': return closerText(await get(a[0]));
      // ----- gravação enviada pelo site -----
      case 'calls:upload': {
        const file = a[0];
        validarArquivo(file);
        const id = novoId();
        await enviar(id, file, true); return id;
      }
      case 'calls:attach': {
        const [id, file] = a;
        validarArquivo(file);
        const c = cache.get(id); if (c && c._sdr) throw new Error('Só o SDR dono desta ligação pode reenviar a gravação.');
        await enviar(id, file, false); return id;
      }
      case 'calls:retry': { // gravação enviada pelo site que falhou
        const d = await get(a[0]);
        if ((d.falas || []).length) { await salvar(a[0], x => { x.status = 'processando'; x.etapa = 'feedback'; delete x.erro; }); emit(); await invocar({ call_id: a[0], modo: 'regenerar' }); emit(); return true; }
        if (!d.gravacaoNuvem) { await salvar(a[0], x => { x.precisaArquivo = true; x.status = 'erro'; x.erro = 'Escolha o arquivo de novo para reenviar.'; }); emit(); throw new Error('A gravação não chegou ao servidor. Clique em Tentar de novo e escolha o arquivo.'); }
        await salvar(a[0], x => { x.status = 'processando'; x.etapa = 'transcrevendo'; delete x.erro; }); emit();
        try { await invocar({ call_id: a[0], path: `${await uid()}/${a[0]}` }); }
        catch (e) { await salvar(a[0], x => { x.status = 'erro'; x.erro = e.message; delete x.etapa; }); emit(); throw e; }
        emit(); return true;
      }
      case 'calls:regenerate': {
        await invocar({ call_id: a[0], modo: 'regenerar' }); emit();
        await aguardar(a[0]); emit(); return true;
      }
      case 'calls:feedbackFile': {
        let d = await get(a[0]);
        if (!d.feedback && (d.falas || []).length) { await invocar({ call_id: a[0], modo: 'regenerar' }); emit(); d = await aguardar(a[0]); }
        const nome = `${nomeArq(d.titulo)} - feedback.md`;
        baixar(new Blob([feedbackMd(d)], { type: 'text/markdown;charset=utf-8' }), nome); return 'Downloads/' + nome;
      }
      case 'calls:ask': return await invocar({ call_id: a[0], modo: 'perguntar', pergunta: a[1] });
      default: throw new Error(SO_EXT);
    }
  }
};
export { ErroAudio };
// atualiza sozinho quando a extensão sincroniza algo novo
setInterval(() => { if (document.visibilityState === 'visible') emit(); }, 60000);
