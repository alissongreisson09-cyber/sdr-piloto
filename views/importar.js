// Coach-SDR 2.0 · Importação guiada em 4 etapas (só gestor/admin): Importar → Validar → Distribuir → Confirmar.
// O trabalho fica salvo nesta aba (sessionStorage): dá para sair, consultar outra tela e voltar sem perder nada.
// A gravação é feita pela RPC importar_lista (atômica por lote, idempotente e revalidada no servidor).
import * as I from '../lib/importacao.js';
import { $, esc, toast, traduzErro, erroHumano, confirmar } from '../lib/ui.js';
import { ctx } from '../lib/contexto.js';

const XLSX_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
const PASSOS = ['Importar', 'Validar', 'Distribuir', 'Confirmar'];
const NOVO = () => ({ passo: 0, arquivo: '', texto: '', matriz: null, cab: [], linhas: [], mapa: null, lista: '', dist: { modo: 'igual', sdrs: [], sdr: '', pcts: {}, fallback: 'nenhum' }, id: I.uuid(), resultado: null, filtroPrev: 'todos' });
let st = null, A = null;
const salvar = () => { try { ctx.salvar('importar', { estado: st }); } catch { /* arquivo grande demais para guardar na aba: segue só em memória */ } };

export async function vImportar(m, app) {
  A = app; st = ctx.ler('importar').estado || st || NOVO();
  m.innerHTML = `<ol class="passos" aria-label="Etapas da importação">${PASSOS.map((p, i) => `<li class="${i === st.passo && !st.resultado ? 'on' : i < st.passo || st.resultado ? 'feito' : ''}" ${i === st.passo ? 'aria-current="step"' : ''}>${p}</li>`).join('')}</ol>
    <div id="iCorpo"></div>
    <div class="card mt"><div class="row"><h2 class="mb0">Histórico de importações</h2><span class="ml mut peq">só gestão e administração veem</span></div><div id="iHist" class="mt"><div class="skel" style="min-height:60px"></div></div></div>
    <details class="mt"><summary><b>Avançado:</b> importar histórico de tentativas (CRM)</summary>${app.cardTentativas()}</details>`;
  app.ligarTentativas();
  desenhar(); historico();
}
const corpo = () => $('iCorpo');
function irPasso(n) { st.passo = n; salvar(); A.render('importar'); }
const time = () => A.S.time.map(t => ({ user_id: t.user_id, email: (t.email || '').toLowerCase(), nome: A.nomeSdr(t.user_id), papel: t.papel }));
const carteira = uid => A.S.d.C.filter(c => A.dono(c) === uid).length;

function desenhar() {
  if (st.resultado) return final();
  [p1, p2, p3, p4][st.passo]();
}

// ---------- 1. Importar ----------
function p1() {
  const sug = `Lista ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }).slice(0, 5)}`;
  corpo().innerHTML = `<div class="grid g2">
    <div class="card dest"><h2>1. De onde vêm os leads?</h2>
      <label for="iLista">Nome da lista (é o nome que o SDR escolhe na discagem)</label><input id="iLista" value="${esc(st.lista || '')}" placeholder="${esc(sug)}" maxlength="80">
      <label for="iArq">Arquivo CSV, TXT ou Excel (XLSX)</label><input id="iArq" type="file" accept=".csv,.txt,.tsv,.xlsx,.xls,text/csv">
      <p class="peq mut" id="iArqR">${st.arquivo ? `Arquivo carregado: <b>${esc(st.arquivo)}</b>` : ''}</p>
      <label for="iTxt">…ou cole da planilha (Excel, Google Sheets, CRM)</label><textarea id="iTxt" placeholder="nome;empresa;cargo;telefone;email;origem&#10;Maria Souza;Transportes Alfa;Diretora;(11) 98888-7777;maria@alfa.com;Evento">${esc(st.matriz && st.arquivo ? '' : st.texto)}</textarea>
      <div class="acoes-passo"><button class="btn s" type="button" id="iMod">Baixar modelo</button><button class="btn p" type="button" id="iProx">Validar →</button></div>
      <p id="iErr" class="peq err-t" role="alert"></p></div>
    <div class="card"><h2>Como funciona</h2><ol class="peq"><li>Você sobe a lista e dá um nome a ela.</li><li>O Coach acha as colunas sozinho, normaliza os telefones e separa inválidos, duplicados e opt-outs.</li><li>Você escolhe para quem vai cada lead: um SDR, vários em partes iguais, por percentual ou pela coluna “responsável”.</li><li>Confere o resumo e confirma. Só os leads válidos entram; o resto vai para um arquivo de erros que dá para corrigir e reimportar.</li></ol>
      <p class="peq">O SDR vê só os leads atribuídos a ele e escolhe a lista pelo nome na Discagem Infinita.</p>
      <p class="peq"><b>Integração direta com CRM:</b> <span class="selo pend">Integração pendente</span></p></div></div>`;
  $('iArq').onchange = async e => {
    const f = e.target.files[0]; if (!f) return; $('iErr').textContent = ''; $('iArqR').textContent = 'Lendo arquivo…';
    try {
      if (/\.xlsx?$/i.test(f.name)) {
        let X; try { X = await import(XLSX_URL); } catch { throw new Error('Não consegui carregar o leitor de Excel (sem internet?). Salve a planilha como CSV e tente de novo.'); }
        const wb = X.read(await f.arrayBuffer(), { cellDates: true }), ws = wb.Sheets[wb.SheetNames[0]];
        st.matriz = I.deXlsx(X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }));
        st.texto = '';
      } else { st.texto = await f.text(); st.matriz = null; $('iTxt').value = ''; }
      st.arquivo = f.name; salvar(); $('iArqR').innerHTML = `Arquivo carregado: <b>${esc(f.name)}</b>`;
      if (!$('iLista').value.trim()) $('iLista').value = f.name.replace(/\.[^.]+$/, '').slice(0, 80);
    } catch (err) { $('iArqR').textContent = ''; $('iErr').textContent = err.message; }
  };
  $('iTxt').oninput = e => { st.texto = e.target.value; st.matriz = null; st.arquivo = ''; $('iArqR').textContent = ''; salvar(); };
  $('iLista').oninput = e => { st.lista = e.target.value; salvar(); };
  $('iMod').onclick = () => A.E.baixarCSV('modelo-lista.csv', [{ nome: 'Maria Souza (exemplo)', empresa: 'Transportes Alfa (exemplo)', cargo: 'Diretora', telefone: '(11) 98888-7777', email: 'maria@exemplo.com', segmento: 'Logística', origem: 'Evento', entrada_base: '2026-12-01', responsavel: 'email.do.sdr@empresa.com' }]);
  $('iProx').onclick = () => {
    st.lista = $('iLista').value.trim();
    if (!st.lista) { $('iErr').textContent = 'Dê um nome à lista: é por ele que o SDR vai encontrá-la.'; $('iLista').focus(); return; }
    const mat = st.matriz || I.lerMatriz(st.texto);
    if (!mat.length) { $('iErr').textContent = 'Nada para importar: escolha um arquivo ou cole as linhas.'; return; }
    const t = I.tabela(mat); if (!t.linhas.length) { $('iErr').textContent = 'Só encontrei o cabeçalho, sem linhas de dados.'; return; }
    st.cab = t.cab; st.linhas = t.linhas; st.semCab = t.semCabecalho; st.mapa = I.autoMapear(t.cab, t.linhas);
    irPasso(1);
  };
}

// ---------- 2. Validar ----------
function validacao() {
  const C = A.S.d.C, O = A.S.d.O;
  return I.validar({ cab: st.cab, linhas: st.linhas, mapa: st.mapa, baseTels: new Set(C.map(c => I.canonTel(c.telefone)).filter(Boolean)),
    optTels: new Set(O.map(o => I.canonTel(o.telefone)).filter(Boolean)), optEmails: new Set(O.map(o => (o.email || '').toLowerCase()).filter(Boolean)), time: time() });
}
const STATUS = { ok: ['válido', 'ok-t'], invalido: ['inválido', 'err-t'], dup_arquivo: ['duplicado no arquivo', 'warn-t'], dup_base: ['já na base', 'warn-t'], optout: ['bloqueado (opt-out)', 'err-t'] };
function p2() {
  const v = validacao(), k = v.cont, ex = j => esc((st.linhas.find(l => l[j]) || [])[j] || '');
  const filtro = st.filtroPrev || 'todos', prev = v.itens.filter(it => filtro === 'todos' || (filtro === 'problemas' ? it.status !== 'ok' : it.status === filtro)).slice(0, 10);
  corpo().innerHTML = `<div class="card dest"><h2>2. Confira as colunas e a qualidade da lista</h2>
    <p class="peq mut">${st.semCab ? 'Não encontrei cabeçalho: identifiquei as colunas pelo conteúdo. ' : ''}Mapeamento automático: ajuste se algo estiver errado. ${esc(String(st.linhas.length))} linha(s) em “${esc(st.lista)}”.</p>
    <div class="mapa">${I.CAMPOS.map(c => `<div><label for="map-${c.k}">${esc(c.t)}${c.obrig ? ' *' : ''}</label><select id="map-${c.k}" data-campo="${c.k}"><option value="">— não usar —</option>${st.cab.map((h, j) => `<option value="${j}" ${st.mapa[c.k] === j ? 'selected' : ''}>${esc(h)}${ex(j) ? ` (ex.: ${ex(j).slice(0, 24)})` : ''}</option>`).join('')}</select></div>`).join('')}</div>
    ${st.mapa.telefone == null ? '<p class="erro mt">Escolha a coluna do <b>telefone</b>: sem ela não dá para discar.</p>' : ''}
    <div class="conta mt">
      ${A.kpi('Válidos', `<span class="ok-t">${A.nf(k.ok)}</span>`, 'vão ser importados')}${A.kpi('Inválidos', `<span class="${k.invalidos ? 'err-t' : ''}">${A.nf(k.invalidos)}</span>`, 'telefone vazio, curto ou errado')}
      ${A.kpi('Duplicados no arquivo', A.nf(k.dup_arquivo), 'mesmo telefone repetido')}${A.kpi('Já na base', A.nf(k.dup_base), 'telefone já cadastrado')}${A.kpi('Bloqueados', A.nf(k.bloqueados), 'opt-out da empresa')}
    </div>
    ${st.mapa.responsavel != null ? `<p class="peq mt">Coluna de responsável: <b>${k.resp_encontrado}</b> encontrado(s) no time${k.resp_nao_encontrado ? `, <span class="warn-t">${k.resp_nao_encontrado} não encontrado(s)</span> (ficam para a regra de distribuição)` : ''}.</p>` : ''}
    <div class="row mt"><h3 class="mb0">Prévia</h3><select id="iFil" style="width:auto" aria-label="Filtrar prévia">${[['todos', 'Todas'], ['problemas', 'Só problemas'], ['ok', 'Válidos'], ['invalido', 'Inválidos'], ['dup_arquivo', 'Duplicados no arquivo'], ['dup_base', 'Já na base'], ['optout', 'Bloqueados']].map(([v, t]) => `<option value="${v}" ${filtro === v ? 'selected' : ''}>${t}</option>`).join('')}</select><span class="mut peq">primeiras 10 linhas do filtro</span></div>
    <div class="tbl mt"><table><thead><tr><th>Linha</th><th>Situação</th><th>Nome</th><th>Empresa</th><th>Telefone</th><th>E-mail</th><th>Motivo</th></tr></thead><tbody>
      ${prev.map(it => `<tr><td>${it.i + 2 - (st.semCab ? 1 : 0)}</td><td class="${STATUS[it.status][1]}">${STATUS[it.status][0]}</td><td>${esc(it.dados.nome || '—')}</td><td>${esc(it.dados.empresa_nome || '—')}</td><td>${esc(it.status === 'invalido' ? (st.mapa.telefone != null ? it.linha[st.mapa.telefone] : '') : I.formatarTel(it.dados.telefone))}</td><td>${esc(it.dados.email || '')}</td><td class="peq mut">${esc(it.motivo)}</td></tr>`).join('') || '<tr><td colspan="7" class="mut">Nenhuma linha neste filtro.</td></tr>'}
    </tbody></table></div>
    <div class="acoes-passo"><button class="btn" type="button" id="iVolta">← Voltar</button><span class="row">${k.total - k.ok ? '<button class="btn s" type="button" id="iErrCsv">Baixar problemas (CSV)</button>' : ''}<button class="btn p" type="button" id="iProx" ${k.ok && st.mapa.telefone != null ? '' : 'disabled'}>Distribuir ${A.nf(k.ok)} lead(s) →</button></span></div></div>`;
  corpo().querySelectorAll('[data-campo]').forEach(s => s.onchange = () => { const j = s.value === '' ? null : +s.value; for (const c in st.mapa) if (st.mapa[c] === j && c !== s.dataset.campo) st.mapa[c] = null; st.mapa[s.dataset.campo] = j; salvar(); p2(); });
  $('iFil').onchange = e => { st.filtroPrev = e.target.value; salvar(); p2(); };
  $('iVolta').onclick = () => irPasso(0);
  if ($('iErrCsv')) $('iErrCsv').onclick = () => A.E.baixarCSV(`problemas-${st.lista}.csv`, I.linhasDeErro(st.cab, v.itens));
  $('iProx').onclick = () => irPasso(2);
}

// ---------- 3. Distribuir ----------
function calcDist(v) { return I.distribuir(v.itens.filter(it => it.status === 'ok'), st.dist); }
function p3() {
  const v = validacao(), T = time(), d = st.dist, temResp = st.mapa.responsavel != null;
  if (!d.sdrs.length && T.length) { d.sdrs = T.filter(t => t.papel === 'sdr').map(t => t.user_id); salvar(); } // sugestão inicial: todos os SDRs
  const r = calcDist(v);
  const op = (modo, titulo, desc, extra = '') => `<label class="op"><input type="radio" name="dMod" value="${modo}" ${d.modo === modo ? 'checked' : ''}><span><b>${titulo}</b><br><span class="peq mut">${desc}</span>${d.modo === modo ? extra : ''}</span></label>`;
  const cartTxt = uid => `<span class="mut peq">carteira atual: ${A.nf(carteira(uid))}</span>`;
  corpo().innerHTML = `<div class="grid g2"><div class="card dest"><h2>3. Para quem vão os ${A.nf(v.cont.ok)} lead(s)?</h2>
    <div class="dist" role="radiogroup" aria-label="Forma de distribuição">
      ${op('um', 'Um SDR', 'Toda a lista para uma pessoa.', `<div class="mt8"><select id="dUm" aria-label="SDR">${'<option value="">Escolha…</option>' + T.map(t => `<option value="${t.user_id}" ${d.sdr === t.user_id ? 'selected' : ''}>${esc(t.nome)} (${esc(A.papelTxt(t.papel))}) · carteira ${A.nf(carteira(t.user_id))}</option>`).join('')}</select></div>`)}
      ${op('igual', 'Vários SDRs, em partes iguais', 'Distribuição em rodízio, na ordem da lista.', `<div class="sdrs">${T.map(t => `<label><input type="checkbox" class="chk" data-s="${t.user_id}" ${d.sdrs.includes(t.user_id) ? 'checked' : ''}> ${esc(t.nome)} ${cartTxt(t.user_id)}</label>`).join('')}</div>`)}
      ${op('percentual', 'Por percentual', 'Ex.: 60% para quem tem mais capacidade. Precisa somar 100%.', `<div class="sdrs">${T.map(t => `<label>${esc(t.nome)} <input type="number" min="0" max="100" step="1" data-p="${t.user_id}" value="${d.pcts[t.user_id] ?? ''}" aria-label="Percentual de ${esc(t.nome)}">% ${cartTxt(t.user_id)}</label>`).join('')}</div><p class="peq mt8">Soma: <b id="dSoma">${Object.values(d.pcts).reduce((a, b) => a + (Number(b) || 0), 0)}%</b></p>`)}
      ${temResp ? op('manual', 'Manual, pela coluna “responsável” do arquivo', 'Cada linha vai para o SDR indicado (e-mail ou nome).', `<div class="mt8"><label style="text-transform:none;letter-spacing:0">Quem não tiver responsável reconhecido: <select id="dFb" style="width:auto"><option value="nenhum" ${d.fallback === 'nenhum' ? 'selected' : ''}>fica sem responsável</option><option value="igual" ${d.fallback === 'igual' ? 'selected' : ''}>divide igualmente entre os SDRs marcados em “partes iguais”</option></select></label></div>`) : ''}
      ${op('nenhum', 'Deixar sem responsável por enquanto', 'Ninguém liga para esses leads até você distribuir em Leads e distribuição.')}
    </div>
    ${r.erro ? `<p class="erro mt" role="alert">${esc(r.erro)}</p>` : ''}
    <div class="acoes-passo"><button class="btn" type="button" id="iVolta">← Voltar</button><button class="btn p" type="button" id="iProx" ${r.erro ? 'disabled' : ''}>Revisar e confirmar →</button></div></div>
    <div class="card"><h2>Resultado da distribuição</h2>${tabelaResp(r)}<p class="peq mut">Capacidade: o Coach mostra a carteira atual de cada pessoa (leads já atribuídos). Limite de capacidade por SDR: próxima rodada.</p></div></div>`;
  corpo().querySelectorAll('[name=dMod]').forEach(x => x.onchange = () => { d.modo = x.value; salvar(); p3(); });
  if ($('dUm')) $('dUm').onchange = e => { d.sdr = e.target.value; salvar(); p3(); };
  corpo().querySelectorAll('[data-s]').forEach(x => x.onchange = () => { d.sdrs = [...corpo().querySelectorAll('[data-s]:checked')].map(y => y.dataset.s); salvar(); p3(); });
  corpo().querySelectorAll('[data-p]').forEach(x => x.onchange = () => { d.pcts[x.dataset.p] = x.value === '' ? undefined : +x.value; salvar(); p3(); });
  if ($('dFb')) $('dFb').onchange = e => { d.fallback = e.target.value; salvar(); p3(); };
  $('iVolta').onclick = () => irPasso(1);
  $('iProx').onclick = () => irPasso(3);
}
function tabelaResp(r) {
  const L = Object.entries(r.porResp).sort((a, b) => b[1] - a[1]);
  return `<table><tbody>${L.map(([u, n]) => `<tr><td>${esc(A.nomeSdr(u))}</td><td><b>${A.nf(n)}</b></td></tr>`).join('')}${r.semResp ? `<tr><td class="mut">Sem responsável</td><td><b>${A.nf(r.semResp)}</b></td></tr>` : ''}${!L.length && !r.semResp ? '<tr><td class="mut">Defina a distribuição.</td></tr>' : ''}</tbody></table>`;
}

// ---------- 4. Confirmar ----------
function p4() {
  const v = validacao(), r = calcDist(v), k = v.cont;
  if (r.erro) return irPasso(2);
  corpo().innerHTML = `<div class="card dest"><h2>4. Confirme a importação</h2>
    <div class="grid g2"><div><table><tbody>
      <tr><th>Lista / campanha de destino</th><td><b>${esc(st.lista)}</b></td></tr>
      <tr><th>Arquivo</th><td>${esc(st.arquivo || 'colagem')}</td></tr>
      <tr><th>Linhas lidas</th><td>${A.nf(k.total)}</td></tr>
      <tr><th>Leads válidos (serão importados)</th><td class="ok-t"><b>${A.nf(k.ok)}</b></td></tr>
      <tr><th>Inválidos</th><td>${A.nf(k.invalidos)}</td></tr>
      <tr><th>Duplicados</th><td>${A.nf(k.dup_arquivo + k.dup_base)} <span class="mut peq">(${k.dup_arquivo} no arquivo · ${k.dup_base} já na base)</span></td></tr>
      <tr><th>Bloqueados (opt-out)</th><td>${A.nf(k.bloqueados)}</td></tr>
    </tbody></table></div><div><h3>Quantidade por responsável</h3>${tabelaResp(r)}</div></div>
    <p class="peq mut mt">Inválidos, duplicados e bloqueados não entram. Depois da importação você baixa o arquivo de erros e pode corrigir só esses registros. O servidor confere tudo de novo antes de gravar.</p>
    <div class="acoes-passo"><button class="btn" type="button" id="iVolta">← Voltar e ajustar</button><button class="btn p" type="button" id="iOk">Importar ${A.nf(k.ok)} lead(s)</button></div>
    <div id="iProg" class="mt" role="status" aria-live="polite"></div></div>`;
  $('iVolta').onclick = () => irPasso(2);
  $('iOk').onclick = () => gravar(v, r);
}
async function gravar(v, r) {
  const b = $('iOk'); if (b.dataset.ocupado) return; b.dataset.ocupado = '1'; b.disabled = true; $('iVolta').disabled = true;
  const ok = v.itens.filter(it => it.status === 'ok');
  const linhas = ok.map(it => ({ ...it.dados, responsavel_id: r.atrib.get(it.i) || null }));
  const lotes = I.lotes(linhas, 1000), k = v.cont;
  const resumo = { total: k.total, validos: k.ok, invalidos: k.invalidos, duplicados: k.dup_arquivo + k.dup_base, bloqueados: k.bloqueados, distribuicao: { modo: st.dist.modo, porResp: r.porResp, semResp: r.semResp } };
  let ins = 0, dupS = 0, invS = 0;
  try {
    for (let i = 0; i < lotes.length; i++) {
      $('iProg').innerHTML = `<div class="progresso"><i style="width:${i / lotes.length * 100}%"></i></div><p class="peq">Gravando lote ${i + 1} de ${lotes.length}…</p>`;
      const { data, error } = await A.sb.rpc('importar_lista', { p_importacao: st.id, p_lista: st.lista, p_arquivo: st.arquivo || 'colagem', p_linhas: lotes[i], p_resumo: resumo, p_final: i === lotes.length - 1 });
      if (error) throw error;
      ins += data.inseridos || 0; dupS += data.duplicados || 0; invS += data.invalidos || 0;
      if (data.ja_concluida) { ins = data.total_inseridos; break; }
    }
    st.resultado = { inseridos: ins, dupServidor: dupS, invServidor: invS, porResp: r.porResp, semResp: r.semResp, problemas: I.linhasDeErro(st.cab, v.itens), corrigir: I.textoParaCorrigir(st.cab, v.itens), nProb: v.itens.length - ok.length, lista: st.lista };
    salvar(); await A.carregar(); toast(`${A.nf(ins)} lead(s) importado(s) em “${st.lista}”.`); A.render('importar');
  } catch (e) {
    $('iProg').innerHTML = erroHumano({ oque: ins ? `A importação parou no meio: ${A.nf(ins)} lead(s) já foram gravados.` : 'Não consegui gravar a importação.', afetado: 'a gravação desta lista', continua: 'o mapeamento e a distribuição desta tela (nada se perdeu); a operação dos SDRs',
      resolver: traduzErro(e) + (ins ? ' Clique em Tentar de novo: o servidor ignora o que já entrou (mesmo identificador de importação e telefones já na base).' : ''), tecnico: e.message, tentar: true });
    $('iProg').querySelector('[data-tentar]').onclick = () => { delete b.dataset.ocupado; b.disabled = false; $('iVolta').disabled = false; gravar(v, r); };
  }
}
function final() {
  const R = st.resultado;
  corpo().innerHTML = `<div class="card dest"><h2>Importação concluída</h2>
    <div class="conta">${A.kpi('Importados', `<span class="ok-t">${A.nf(R.inseridos)}</span>`, `na lista “${esc(R.lista)}”`)}${A.kpi('Com problema', A.nf(R.nProb + R.dupServidor + R.invServidor), 'não entraram')}
      ${A.kpi('Recusados pelo servidor', A.nf(R.dupServidor + R.invServidor), 'duplicados criados por outra importação no meio tempo')}${A.kpi('Sem responsável', A.nf(R.semResp), R.semResp ? 'distribua em Leads e distribuição' : 'tudo distribuído')}</div>
    <h3 class="mt">Por responsável</h3>${tabelaResp({ porResp: R.porResp, semResp: R.semResp })}
    <div class="row mt">${R.nProb ? '<button class="btn" type="button" id="fErr">Baixar arquivo de erros</button><button class="btn" type="button" id="fCor">Corrigir só os inválidos</button>' : ''}<button class="btn" type="button" id="fVer">Ver leads da lista</button><button class="btn p" type="button" id="fNova">Nova importação</button></div></div>`;
  if ($('fErr')) $('fErr').onclick = () => A.E.baixarCSV(`erros-${R.lista}.csv`, R.problemas);
  if ($('fCor')) $('fCor').onclick = () => { const n = NOVO(); n.texto = R.corrigir; n.lista = R.lista; st = n; salvar(); toast('Os registros inválidos voltaram para a etapa 1. Corrija e valide de novo.'); A.render('importar'); };
  $('fVer').onclick = () => { ctx.salvar('base', { campos: { ...(ctx.ler('base').campos || {}), bLista: R.lista } }); A.ir('base'); };
  $('fNova').onclick = async () => { st = NOVO(); salvar(); A.render('importar'); };
}
async function historico() {
  const el = $('iHist'); if (!el) return;
  const { data, error } = await A.sb.from('importacoes').select('*').order('criado', { ascending: false }).limit(20);
  if (!$('iHist')) return;
  if (error) { el.innerHTML = `<p class="peq mut">${esc(traduzErro(error))}</p>`; return; }
  el.innerHTML = data?.length ? `<div class="tbl"><table><thead><tr><th>Quando</th><th>Lista</th><th>Arquivo</th><th>Por</th><th>Importados</th><th>Inválidos</th><th>Duplicados</th><th>Bloqueados</th><th>Situação</th></tr></thead><tbody>
    ${data.map(x => `<tr><td>${A.dataBR(x.criado)}</td><td><b>${esc(x.lista)}</b></td><td class="peq">${esc(x.arquivo || '')}</td><td>${esc(A.nomeSdr(x.criado_por))}</td><td>${A.nf(x.inseridos)}</td><td>${A.nf(x.invalidos)}</td><td>${A.nf(x.duplicados)}</td><td>${A.nf(x.bloqueados)}</td><td>${{ concluida: '<span class="selo ok">concluída</span>', em_andamento: '<span class="selo hip">incompleta</span>', parcial: '<span class="selo hip">parcial</span>', falhou: '<span class="selo pend">falhou</span>' }[x.status] || esc(x.status)}</td></tr>`).join('')}</tbody></table></div>`
    : A.vazio('Nenhuma importação ainda', 'A primeira lista importada aparece aqui com o resumo.');
}
