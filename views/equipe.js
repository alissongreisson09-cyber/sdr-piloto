// Coach-SDR 2.0 · Gestão do time (convites com papel, alterar papel, remover) e Leads e distribuição.
// Toda escrita passa por RPCs SECURITY DEFINER ou pela RLS: a tela só mostra o que o papel permite fazer.
import { $, esc, toast, traduzErro, erroHumano, confirmar } from '../lib/ui.js';
import { ctx } from '../lib/contexto.js';
import { papeisConvidaveis, PAPEIS, normPapel } from '../lib/acesso.js';
import { formatarTel } from '../lib/importacao.js';

async function recarregarTime(A) {
  const { data, error } = await A.sb.from('membros').select('*').eq('empresa_id', A.S.mem.empresa_id);
  if (!error && data) A.S.time = data;
}
let ultimo = null; // último convite criado: continua visível depois de atualizar a lista
const linkConvite = token => `${location.origin}${location.pathname}?convite=${encodeURIComponent(token)}`;
const QUEM = { sdr: 'opera: Copiloto, discagem das listas atribuídas, seus feedbacks e métricas.', gestor: 'opera e gerencia o time: importa listas, distribui leads, vê métricas e ligações de todos.', admin: 'tudo do gestor, mais administração da organização e de outros administradores.' };

export async function vEquipe(m, A) {
  const S = A.S, eu = normPapel(S.papel), podeConv = papeisConvidaveis(eu);
  const { data: conv, error: eConv } = await A.sb.from('convites').select('*').order('criado', { ascending: false });
  if (A.S.mod !== 'equipe') return;
  const semMig = !!eConv;
  const admins = S.time.filter(t => normPapel(t.papel) === 'admin').length;
  const podeMexer = t => t.user_id !== S.eu.id && (eu === 'admin' || normPapel(t.papel) !== 'admin');
  const opcoesPapel = t => (eu === 'admin' ? ['sdr', 'gestor', 'admin'] : normPapel(t.papel) === 'admin' ? ['admin'] : ['sdr', 'gestor']);
  const pend = (conv || []).filter(c => !c.aceito && !c.revogado);
  m.innerHTML = `
  ${semMig ? erroHumano({ oque: 'Convites por papel ainda não estão disponíveis.', afetado: 'convites por e-mail, troca de papel e remoção pelo servidor', continua: 'o código da empresa (entra como SDR) e o resto da plataforma', resolver: 'o administrador precisa rodar supabase/migracao-papeis.sql no Supabase.' }) : ''}
  <div class="grid g2${semMig ? ' mt' : ''}">
    <div class="card dest"><h2>Convidar pessoa</h2>
      <p class="peq mut">A pessoa recebe um link que vale por 7 dias e só funciona com o e-mail convidado.</p>
      <div class="grid" style="grid-template-columns:1.6fr 1fr;gap:10px"><div><label for="cvE">E-mail</label><input id="cvE" type="email" data-persist="cvE" placeholder="nome@empresa.com.br" autocomplete="off"></div>
      <div><label for="cvP">Papel</label><select id="cvP" data-persist="cvP">${podeConv.map(p => `<option value="${p}">${PAPEIS[p]}</option>`).join('')}</select></div></div>
      <p class="peq mt8" id="cvQ"></p>
      <div class="row mt"><button class="btn p" type="button" id="cvB" ${semMig ? 'disabled' : ''}>Gerar convite</button></div>
      <div id="cvOut" class="mt" role="status" aria-live="polite"></div>
      <p class="peq mut mt">O Coach-SDR não envia e-mail sozinho: copie o link ou use “Abrir no meu e-mail”. Também dá para entrar com o código da empresa <b class="chip">${esc(S.emp?.codigo || '—')}</b>, que entra sempre como SDR.</p></div>
    <div class="card"><h2>Convites pendentes (${pend.length})</h2>
      ${pend.length ? `<div class="tbl"><table><thead><tr><th>Convidado</th><th class="sr">Ações</th></tr></thead><tbody>${pend.map(c => { const venc = new Date(c.expira) < new Date(); return `<tr><td>${esc(c.email)}<div class="peq mut">${esc(PAPEIS[c.papel] || c.papel)} · <span class="${venc ? 'err-t' : ''}">${venc ? 'expirado' : 'vale até ' + A.dataBR(c.expira)}</span></div></td><td style="text-align:right;white-space:nowrap">${venc ? '' : `<button class="btn s" type="button" data-copia="${esc(c.token)}">Copiar link</button> `}<button class="btn s d" type="button" data-revoga="${esc(c.id)}" aria-label="Cancelar convite de ${esc(c.email)}">Cancelar</button></td></tr>`; }).join('')}</tbody></table></div>`
      : A.vazio('Nenhum convite pendente', 'Convites aceitos viram membros do time na lista abaixo.')}</div>
  </div>
  <div class="card mt"><div class="row"><h2 class="mb0">Time (${S.time.length})</h2><span class="ml mut peq">Trocar papel muda o acesso no servidor na hora.</span></div>
    <div class="tbl mt"><table><thead><tr><th>Pessoa</th><th>E-mail</th><th>Papel</th><th>Leads atribuídos</th><th>Entrou</th><th></th></tr></thead><tbody>
    ${S.time.map(t => `<tr><td><b>${esc(A.nomeSdr(t.user_id))}</b>${t.user_id === S.eu.id ? ' <span class="mut peq">(você)</span>' : ''}</td><td class="peq">${esc(t.email || '')}</td>
      <td>${podeMexer(t) && !semMig ? `<select data-papel="${esc(t.user_id)}" aria-label="Papel de ${esc(A.nomeSdr(t.user_id))}" style="width:auto">${opcoesPapel(t).map(p => `<option value="${p}" ${normPapel(t.papel) === p ? 'selected' : ''}>${PAPEIS[p]}</option>`).join('')}</select>` : esc(A.papelTxt(t.papel))}</td>
      <td>${A.nf(A.S.d.C.filter(c => A.dono(c) === t.user_id).length)}</td><td class="peq">${A.dataBR(t.entrou)}</td>
      <td>${podeMexer(t) && !semMig ? `<button class="btn s d" type="button" data-remove="${esc(t.user_id)}">Remover</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    ${eu === 'admin' && admins === 1 ? '<p class="peq mut">Você é o único administrador: para deixar de ser admin, promova outra pessoa antes.</p>' : ''}</div>`;
  const q = () => { $('cvQ').innerHTML = `<b>${PAPEIS[$('cvP').value]}</b> ${QUEM[$('cvP').value]}`; };
  $('cvP').addEventListener('change', q); setTimeout(q, 0);
  $('cvB').onclick = async () => {
    const email = $('cvE').value.trim(), papel = $('cvP').value;
    if (!/^\S+@\S+\.\S+$/.test(email)) { toast('Digite um e-mail válido.'); $('cvE').focus(); return; }
    $('cvB').disabled = true;
    const { data, error } = await A.sb.rpc('criar_convite', { p_email: email, p_papel: papel });
    $('cvB').disabled = false;
    if (error) { $('cvOut').innerHTML = `<p class="err-t">${esc(traduzErro(error))}</p>`; return; }
    ultimo = { ...data, link: linkConvite(data.token) };
    ctx.salvar('equipe', { campos: { ...(ctx.ler('equipe').campos || {}), cvE: '' } });
    A.render('equipe');
  };
  if (ultimo) mostrarUltimo(S, A);
  m.querySelectorAll('[data-copia]').forEach(b => b.onclick = () => copiar(linkConvite(b.dataset.copia)));
  m.querySelectorAll('[data-revoga]').forEach(b => b.onclick = async () => {
    if (!await confirmar({ titulo: 'Cancelar convite?', texto: 'O link deixa de funcionar. Você pode convidar a pessoa de novo depois.', ok: 'Cancelar convite', perigo: true })) return;
    const { error } = await A.sb.rpc('revogar_convite', { p_id: b.dataset.revoga }); if (error) return toast(traduzErro(error));
    toast('Convite cancelado.'); A.render('equipe');
  });
  m.querySelectorAll('[data-papel]').forEach(s => s.onchange = async () => {
    const uid = s.dataset.papel, t = S.time.find(x => x.user_id === uid), novo = s.value;
    const ok = await confirmar({ titulo: `Mudar ${A.nomeSdr(uid)} para ${PAPEIS[novo]}?`, texto: `${PAPEIS[novo]} ${esc(QUEM[novo])}` });
    if (!ok) { s.value = normPapel(t.papel); return; }
    const { error } = await A.sb.rpc('alterar_papel', { p_user: uid, p_papel: novo });
    if (error) { toast(traduzErro(error)); s.value = normPapel(t.papel); return; }
    await recarregarTime(A); toast('Papel atualizado.'); A.render('equipe');
  });
  m.querySelectorAll('[data-remove]').forEach(b => b.onclick = async () => {
    const uid = b.dataset.remove, n = A.S.d.C.filter(c => A.dono(c) === uid).length;
    if (!await confirmar({ titulo: `Remover ${A.nomeSdr(uid)} do time?`, texto: `A pessoa perde o acesso aos dados da empresa na hora.${n ? ` Os <b>${n} lead(s)</b> atribuídos a ela ficam sem responsável para você redistribuir.` : ''} As ligações dela continuam guardadas.`, ok: 'Remover', perigo: true })) return;
    const { data, error } = await A.sb.rpc('remover_membro', { p_user: uid }); if (error) return toast(traduzErro(error));
    await recarregarTime(A); await A.carregar(); toast(`Pessoa removida.${data?.leads_liberados ? ` ${data.leads_liberados} lead(s) sem responsável.` : ''}`); A.render('equipe');
  });
}
function mostrarUltimo(S, A) {
  const d = ultimo, corpoMail = encodeURIComponent(`Olá! Você foi convidado para o Coach-SDR da ${S.emp?.nome || 'empresa'} como ${PAPEIS[d.papel]}.\n\nCrie sua conta (ou entre) com este e-mail pelo link:\n${d.link}\n\nO link vale até ${A.dataBR(d.expira)}.`);
  $('cvOut').innerHTML = `<div class="dica"><b>Convite criado para ${esc(d.email)} (${esc(PAPEIS[d.papel])}).</b><input class="mt8" readonly value="${esc(d.link)}" aria-label="Link do convite" id="cvL">
    <div class="row mt8"><button class="btn s p" type="button" id="cvC">Copiar link</button><a class="btn s" href="mailto:${encodeURIComponent(d.email)}?subject=${encodeURIComponent('Convite para o Coach-SDR')}&body=${corpoMail}">Abrir no meu e-mail</a><button class="btn s" type="button" id="cvX">Ocultar</button></div></div>`;
  $('cvC').onclick = () => copiar(d.link); $('cvX').onclick = () => { ultimo = null; $('cvOut').innerHTML = ''; };
}
async function copiar(t) { try { await navigator.clipboard.writeText(t); toast('Link copiado.'); } catch { toast('Não consegui copiar automaticamente; selecione o link e copie.'); } }

// ---------------- Leads e distribuição ----------------
export function vBase(m, A) {
  const S = A.S, C = S.d.C, semMig = C.length > 0 && !('responsavel_id' in C[0]);
  const listas = [...new Set(C.map(A.listaDe))].sort();
  if (!C.length) { m.innerHTML = A.vazio('Nenhum lead na base ainda', 'Importe a primeira lista e distribua para o time.', '<button class="btn p" data-ir="importar">Importar lista</button>'); return; }
  m.innerHTML = `${semMig ? erroHumano({ oque: 'A distribuição por responsável ainda não está disponível.', afetado: 'atribuir e redistribuir leads', continua: 'a importação antiga e a operação', resolver: 'rode supabase/migracao-papeis.sql (cria a coluna responsavel_id).' }) : ''}
  <div class="filtros mt">
    <div><label for="bQ">Buscar</label><input id="bQ" data-persist="bQ" placeholder="Nome, empresa, telefone…"></div>
    <div><label for="bLista">Lista</label><select id="bLista" data-persist="bLista"><option value="">Todas</option>${listas.map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join('')}</select></div>
    <div><label for="bResp">Responsável</label><select id="bResp" data-persist="bResp"><option value="">Todos</option><option value="__sem">Sem responsável</option>${S.time.map(t => `<option value="${esc(t.user_id)}">${esc(A.nomeSdr(t.user_id))}</option>`).join('')}</select></div>
    <button class="btn s ml" data-ir="importar">Importar lista</button>
  </div>
  <div class="card"><div class="row"><b id="bN"></b>
    <span class="ml row"><label for="bPara" class="mb0" style="margin:0">Atribuir selecionados a</label><select id="bPara" style="width:auto"><option value="">Escolha…</option><option value="__igual">Dividir igualmente entre os SDRs</option>${S.time.map(t => `<option value="${esc(t.user_id)}">${esc(A.nomeSdr(t.user_id))}</option>`).join('')}<option value="__sem">Ninguém (sem responsável)</option></select><button class="btn p s" type="button" id="bApl" ${semMig ? 'disabled' : ''}>Aplicar</button></span></div>
    <div class="tbl mt"><table><thead><tr><th><input type="checkbox" class="chk" id="bTodos" aria-label="Selecionar todos os exibidos"></th><th>Lead</th><th>Telefone</th><th>Lista</th><th>Responsável</th></tr></thead><tbody id="bCorpo"></tbody></table></div>
    <p class="peq mut" id="bMais"></p></div>`;
  ['bQ', 'bLista', 'bResp'].forEach(id => $(id).addEventListener('input', () => desenha()));
  const cx = ctx.ler('base').campos || {}; ['bQ', 'bLista', 'bResp'].forEach(id => { if (cx[id] != null) $(id).value = cx[id]; });
  let vis = [];
  function desenha() {
    const q = $('bQ').value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), l = $('bLista').value, r = $('bResp').value;
    vis = C.filter(c => (!l || A.listaDe(c) === l) && (!r || (r === '__sem' ? !A.dono(c) || !S.time.some(t => t.user_id === A.dono(c)) : A.dono(c) === r))
      && (!q || [c.nome, c.empresa_nome, c.telefone, c.email].join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q)));
    $('bN').textContent = `${A.nf(vis.length)} lead(s) no filtro`;
    $('bCorpo').innerHTML = vis.slice(0, 300).map(c => `<tr class="clic" tabindex="0" data-lead="${esc(c.id)}"><td><input type="checkbox" class="chk" data-sel="${esc(c.id)}" aria-label="Selecionar ${esc(c.nome || 'lead')}"></td><td><b>${esc(c.nome || '—')}</b><div class="mut peq">${esc(c.empresa_nome || '')}</div></td><td>${esc(formatarTel(c.telefone || ''))}</td><td class="peq">${esc(A.listaDe(c))}</td><td class="peq">${esc(A.nomeSdr(A.dono(c)))}</td></tr>`).join('') || '<tr><td colspan="5" class="mut">Nenhum lead neste filtro.</td></tr>';
    $('bMais').textContent = vis.length > 300 ? `Mostrando 300 de ${A.nf(vis.length)}. “Selecionar todos” vale para os ${A.nf(vis.length)} do filtro.` : '';
    $('bTodos').checked = false;
  }
  desenha();
  $('bTodos').onchange = e => m.querySelectorAll('[data-sel]').forEach(x => x.checked = e.target.checked);
  $('bApl').onclick = async () => {
    const para = $('bPara').value; if (!para) { toast('Escolha para quem atribuir.'); $('bPara').focus(); return; }
    const ids = $('bTodos').checked ? vis.map(c => c.id) : [...m.querySelectorAll('[data-sel]:checked')].map(x => x.dataset.sel);
    if (!ids.length) { toast('Selecione pelo menos um lead.'); return; }
    const sdrs = S.time.filter(t => normPapel(t.papel) === 'sdr').map(t => t.user_id);
    if (para === '__igual' && !sdrs.length) return toast('Não há SDRs no time para dividir.');
    const alvo = para === '__igual' ? `igualmente entre ${sdrs.length} SDR(s)` : para === '__sem' ? 'ninguém (sem responsável)' : A.nomeSdr(para);
    if (!await confirmar({ titulo: `Atribuir ${A.nf(ids.length)} lead(s)?`, texto: `Os leads vão para <b>${esc(alvo)}</b>. Quem perder leads deixa de vê-los na hora.` })) return;
    $('bApl').disabled = true;
    try {
      const grupos = new Map(); ids.forEach((id, i) => { const u = para === '__igual' ? sdrs[i % sdrs.length] : para === '__sem' ? null : para; const g = grupos.get(u) || []; g.push(id); grupos.set(u, g); });
      let feitos = 0;
      for (const [u, g] of grupos) for (let i = 0; i < g.length; i += 200) {
        const { error } = await A.sb.from('contatos').update({ responsavel_id: u }).in('id', g.slice(i, i + 200)); if (error) throw error; feitos += Math.min(200, g.length - i);
      }
      await A.carregar(); toast(`${A.nf(feitos)} lead(s) atribuído(s).`); A.render('base');
    } catch (e) { toast('Não salvei: ' + traduzErro(e)); $('bApl').disabled = false; }
  };
}
