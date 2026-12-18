// Conta por empresa: criar/entrar com código, perfil da empresa (usado pela IA) e time do gestor.
import { sb } from './lib/sb.js';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const CAMPOS = [
  ['produto', 'O que a empresa vende', 'Produto ou serviço, para quem e qual resultado entrega.'],
  ['icp', 'Cliente ideal (ICP)', 'Segmento, porte, faturamento, cargo do decisor.'],
  ['dores', 'Dores que resolvemos', 'Problemas mais comuns que o lead tem.'],
  ['sal', 'Critérios para agendar (SAL)', 'O que precisa estar confirmado para a reunião valer.'],
  ['provas', 'Provas e cases', 'Números, clientes, resultados para demonstrar capacidade.'],
  ['objecoes', 'Objeções comuns e como responder', 'Ex.: "já tenho agência" → ...'],
  ['origens', 'Origens de lead', 'De onde vêm os leads (inbound, indicação, evento, lista fria...) e como abordar cada uma.'],
  ['concorrentes', 'Concorrentes e diferenciais', ''],
  ['extra', 'Outras orientações para o copiloto', 'Tom de voz, palavras a evitar, próximos passos padrão.']
];
let eu = null, mem = null, emp = null, time = [];
const GESTAO = ['gestor', 'admin']; // admin tem tudo do gestor (migração P0)
const PAPEL = { sdr: 'SDR', gestor: 'gestor', admin: 'administrador' };
const abrir = () => $('emp').classList.remove('hidden');
const fechar = () => $('emp').classList.add('hidden');
$('emp').addEventListener('click', e => { if (e.target.id === 'emp' && mem) fechar(); });

async function carregar() {
  const { data: s } = await sb.auth.getSession(); eu = s.session.user;
  const { data: m } = await sb.from('membros').select('*').eq('user_id', eu.id).maybeSingle();
  mem = m; emp = null; time = [];
  if (mem) {
    emp = (await sb.from('empresas').select('*').eq('id', mem.empresa_id).single()).data;
    time = (await sb.from('membros').select('*').eq('empresa_id', mem.empresa_id).order('entrou')).data || [];
  }
  window.nomesSdr = Object.fromEntries(time.map(t => [t.user_id, t.nome || (t.email || '').split('@')[0]]));
  $('bEmp').textContent = emp ? emp.nome : 'Empresa';
  const f = $('fSdr'), gestor = mem && GESTAO.includes(mem.papel);
  f.classList.toggle('hidden', !gestor || time.length < 2);
  if (gestor) f.innerHTML = '<option value="">Todo o time</option>' + time.map(t => `<option value="${t.user_id}">${esc(t.user_id === eu.id ? 'Minhas ligações' : window.nomesSdr[t.user_id])}</option>`).join('');
}

function telaSemEmpresa(erro) {
  const cod = localStorage.getItem('convite') || '';
  $('eT').textContent = 'Sua empresa';
  $('eB').innerHTML = `<p class="sub">Cada empresa tem seu espaço. O gestor cria e convida o time; o SDR entra com o código.</p>
    <label>Seu nome</label><input id="eNome" placeholder="Como o gestor vai te ver" value="${esc(eu.user_metadata?.nome || '')}">
    <label>Tenho um código de empresa</label>
    <div class="row"><input id="eCod" placeholder="Ex.: 7F3A9C21" value="${esc(cod)}" style="flex:1;text-transform:uppercase"><button class="btn p" id="eEntrar">Entrar no time</button></div>
    <div class="sep"></div>
    <label>Ou crie a empresa (você será o gestor; quem entra pelo código entra como SDR)</label>
    <div class="row"><input id="eNova" placeholder="Nome da empresa" style="flex:1"><button class="btn" id="eCriar">Criar empresa</button></div>
    <div class="er" id="eEr">${esc(erro || '')}</div>`;
  $('eEntrar').onclick = () => agir(async () => {
    const { error } = await sb.rpc('entrar_empresa', { p_codigo: $('eCod').value, p_nome: $('eNome').value.trim() || null });
    if (error) throw error; localStorage.removeItem('convite');
  });
  $('eCriar').onclick = () => agir(async () => {
    const n = $('eNova').value.trim(); if (!n) throw new Error('Digite o nome da empresa.');
    const { error } = await sb.rpc('criar_empresa', { p_nome: n }); if (error) throw error;
    if ($('eNome').value.trim()) await sb.from('membros').update({ nome: $('eNome').value.trim() }).eq('user_id', eu.id);
  });
  abrir();
}
async function agir(fn) {
  try { await fn(); await carregar(); telaEmpresa(); window.recarregar && window.recarregar(); }
  catch (e) { const x = $('eEr'); if (x) x.textContent = e.message; }
}

function telaEmpresa() {
  const g = GESTAO.includes(mem.papel), p = emp.perfil || {};
  const link = `${location.origin}${location.pathname}?criar=1&empresa=${emp.codigo}`;
  $('eT').textContent = emp.nome;
  $('eB').innerHTML = `<p class="sub">Você é <b>${PAPEL[mem.papel] || 'SDR'}</b> desta empresa.${g ? '' : ' Só o gestor ou o administrador edita o perfil.'}</p>
    ${g ? `<label>Convide o time</label>
    <p class="sub">Para convidar com o papel certo (SDR, gestor ou administrador), use <a href="coach.html#equipe">Time e convites</a> na plataforma. O código abaixo continua valendo, mas quem entra por ele entra sempre como SDR.</p>
    <div class="row"><span class="cod">${esc(emp.codigo)}</span><button class="btn" id="eCop">Copiar link com código (entra como SDR)</button></div>` : ''}
    <div class="sep"></div><b>Perfil da empresa</b><p class="sub">O copiloto e o feedback usam isso para falar da sua empresa.</p>
    ${g ? `<div class="ia"><b>Preencher com IA</b><p class="sub">Cole o site e conte a empresa do seu jeito (o que vende, para quem, como agenda, cases, objeções, de onde vêm os leads). A IA rascunha os campos e pergunta o que faltar. Revise e salve.</p>
    <input id="iaSite" placeholder="Site da empresa (opcional), ex.: https://suaempresa.com.br">
    <textarea id="iaTxt" placeholder="Conte sobre a empresa ou responda às perguntas da IA…"></textarea>
    <div class="row"><button class="btn p" id="iaGo">Preencher com IA</button><span class="sub" id="iaSt"></span></div>
    <ol id="iaQ" class="iaq"></ol></div>` : ''}
    ${CAMPOS.map(([k, t, ph]) => `<label>${t}</label><textarea data-k="${k}" placeholder="${esc(ph)}" ${g ? '' : 'readonly'}>${esc(p[k] || '')}</textarea>`).join('')}
    ${g ? `<div class="row"><button class="btn p" id="eSalvar">Salvar perfil</button></div>` : ''}
    <div class="er" id="eEr"></div>
    ${g ? `<div class="sep"></div><b>Time (${time.length})</b> <a class="sub" href="coach.html#equipe">mudar papéis e convites</a>${time.map(t => `<div class="tm"><span>${esc(window.nomesSdr[t.user_id])} <small>${esc(t.email || '')} · ${PAPEL[t.papel] || t.papel}</small></span>${t.user_id !== eu.id && (mem.papel === 'admin' || t.papel !== 'admin') ? `<button class="btn d" data-tira="${t.user_id}">Remover</button>` : ''}</div>`).join('')}` : ''}
    <div class="row"><button class="btn" id="eFechar">Fechar</button></div>`;
  $('eFechar').onclick = fechar;
  if (!g) return;
  $('iaGo').onclick = async () => {
    const b = $('iaGo'), st = $('iaSt'); b.disabled = true; st.textContent = 'A IA está escrevendo (até 1 min)…'; $('eEr').textContent = '';
    const atual = {}; document.querySelectorAll('#eB textarea[data-k]').forEach(t => atual[t.dataset.k] = t.value.trim());
    try {
      const { data, error } = await sb.functions.invoke('perfil-ia', { body: { nome: emp.nome, site: $('iaSite').value.trim(), texto: $('iaTxt').value.trim(), atual } });
      if (error || !data || data.erro) throw new Error((data && data.erro) || 'A IA não respondeu. Tente de novo.');
      document.querySelectorAll('#eB textarea[data-k]').forEach(t => { const v = data[t.dataset.k]; if (typeof v === 'string' && v.trim()) t.value = v.trim(); else if (Array.isArray(v) && v.length) t.value = v.map(x => '- ' + x).join('\n'); });
      $('iaQ').innerHTML = (data.perguntas || []).map(q => `<li>${esc(q)}</li>`).join('');
      st.textContent = (data.perguntas || []).length ? 'Pronto. Responda às perguntas na caixa e rode de novo, ou revise e salve.' : 'Pronto. Revise e clique em Salvar perfil.';
      $('iaTxt').value = ''; $('iaTxt').placeholder = 'Responda às perguntas da IA aqui…';
    } catch (e) { st.textContent = ''; $('eEr').textContent = e.message; } finally { b.disabled = false; }
  };
  $('eCop').onclick = async () => { await navigator.clipboard.writeText(link); $('eCop').textContent = 'Link copiado'; };
  $('eSalvar').onclick = () => agir(async () => {
    const perfil = { ...(emp.perfil || {}) }; document.querySelectorAll('#eB textarea[data-k]').forEach(t => perfil[t.dataset.k] = t.value.trim());
    const { error } = await sb.from('empresas').update({ perfil }).eq('id', emp.id); if (error) throw error;
    $('eEr').textContent = '';
  });
  document.querySelectorAll('[data-tira]').forEach(b => b.onclick = () => {
    if (!confirm('Remover esta pessoa do time? As ligações dela continuam com ela; os leads atribuídos ficam sem responsável.')) return;
    agir(async () => {
      const r = await sb.rpc('remover_membro', { p_user: b.dataset.tira });
      if (r.error && /Could not find the function|PGRST202/i.test(r.error.message)) { const { error } = await sb.from('membros').delete().eq('user_id', b.dataset.tira); if (error) throw error; return; } // antes da migração P0
      if (r.error) throw r.error;
    });
  });
}

$('bEmp').onclick = () => (mem ? telaEmpresa() : telaSemEmpresa(), abrir());
$('fSdr').onchange = e => { window.filtroSdr = e.target.value; window.recarregar && window.recarregar(); };
await carregar();
if (!mem) telaSemEmpresa();
