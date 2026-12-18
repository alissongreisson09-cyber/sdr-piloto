// Coach-SDR 2.0 · importação guiada: leitura, mapeamento automático, validação e distribuição.
// Funções puras (sem DOM, sem rede) para poder testar em Node: node --test teste/unit/

const semAcento = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const normCab = s => semAcento(s).trim().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export const CAMPOS = [
  { k: 'nome', t: 'Nome do contato', alias: ['nome', 'contato', 'nome_contato', 'nome_do_contato', 'lead', 'name', 'first_name', 'nome_completo'] },
  { k: 'empresa_nome', t: 'Empresa', alias: ['empresa', 'empresa_nome', 'nome_empresa', 'razao_social', 'companhia', 'conta', 'company', 'organizacao'] },
  { k: 'cargo', t: 'Cargo', alias: ['cargo', 'funcao', 'title', 'job_title', 'posicao'] },
  { k: 'telefone', t: 'Telefone', obrig: true, alias: ['telefone', 'tel', 'fone', 'celular', 'cel', 'numero', 'whatsapp', 'whats', 'phone', 'mobile', 'telefone_1', 'telefone1', 'telefone_principal', 'phone_number'] },
  { k: 'email', t: 'E-mail', alias: ['email', 'e_mail', 'mail', 'email_contato'] },
  { k: 'segmento', t: 'Segmento', alias: ['segmento', 'setor', 'industria', 'industry', 'vertical'] },
  { k: 'origem', t: 'Origem', alias: ['origem', 'fonte', 'source', 'canal', 'origem_lead'] },
  { k: 'entrada_base', t: 'Entrada na base (data)', alias: ['entrada_base', 'data_entrada', 'data_de_entrada', 'criado', 'created_at', 'data_cadastro', 'data'] },
  { k: 'responsavel', t: 'Responsável (e-mail ou nome do SDR)', alias: ['responsavel', 'sdr', 'dono', 'owner', 'vendedor', 'responsavel_email', 'email_sdr'] }
];

// ---------- leitura ----------
function separador(primeira) {
  const n = c => (primeira.match(new RegExp('\\' + c, 'g')) || []).length;
  const tab = n('\t'), pv = n(';'), vg = n(',');
  return tab > pv && tab > vg ? '\t' : pv >= vg && pv > 0 ? ';' : ',';
}
/** Lê CSV / TSV / colagem do Excel. Devolve linhas cruas (matriz de strings). */
export function lerMatriz(txt) {
  txt = String(txt || '').replace(/^\uFEFF/, '').replace(/\s+$/, '');
  if (!txt.trim()) return [];
  const sep = separador(txt.split(/\r?\n/)[0]);
  const out = []; let campo = '', linha = [], aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (aspas) { if (c === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += c; }
    else if (c === '"' && campo === '') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; linha.push(campo); out.push(linha); linha = []; campo = ''; }
    else campo += c;
  }
  linha.push(campo); out.push(linha);
  return out.map(l => l.map(x => String(x).trim())).filter(l => l.some(x => x));
}
const pareceCab = cel => CAMPOS.some(c => c.alias.includes(normCab(cel)));
/** Separa cabeçalho e linhas. Sem cabeçalho reconhecível, cria "Coluna 1…n". */
export function tabela(matriz) {
  if (!matriz.length) return { cab: [], linhas: [], semCabecalho: false };
  const larg = Math.max(...matriz.map(l => l.length));
  const pad = l => Array.from({ length: larg }, (_, i) => l[i] ?? '');
  const temCab = matriz[0].some(pareceCab) && !matriz[0].some(x => soDigitos(x).length >= 10);
  if (temCab) return { cab: pad(matriz[0]).map((c, i) => c || `Coluna ${i + 1}`), linhas: matriz.slice(1).map(pad), semCabecalho: false };
  return { cab: Array.from({ length: larg }, (_, i) => `Coluna ${i + 1}`), linhas: matriz.map(pad), semCabecalho: true };
}
/** Matriz vinda do XLSX (SheetJS sheet_to_json com header:1). */
export const deXlsx = rows => rows.map(r => r.map(v => v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').trim())).filter(l => l.some(x => x));

// ---------- telefone ----------
export const soDigitos = t => String(t ?? '').replace(/\D/g, '');
/** Canônico BR: DDD + número (10 ou 11 dígitos), sem zeros à esquerda e sem DDI 55. Mesma regra do SQL coach_tel_norm. */
export function canonTel(t) {
  let d = soDigitos(t).replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}
/** Valida: 10/11 dígitos, DDD 11–99, celular (11 dígitos) começa com 9. Devolve {ok, tel, motivo}. */
export function validarTel(t) {
  const bruto = String(t ?? '').trim();
  if (!bruto) return { ok: false, tel: '', motivo: 'Telefone vazio' };
  const d = canonTel(bruto);
  if (d.length < 10) return { ok: false, tel: d, motivo: 'Telefone curto (faltam DDD ou dígitos)' };
  if (d.length > 11) return { ok: false, tel: d, motivo: 'Telefone longo demais' };
  if (Number(d.slice(0, 2)) < 11) return { ok: false, tel: d, motivo: 'DDD inválido' };
  if (d.length === 11 && d[2] !== '9') return { ok: false, tel: d, motivo: 'Celular com 11 dígitos precisa começar com 9 depois do DDD' };
  if (/^(\d)\1+$/.test(d.slice(2))) return { ok: false, tel: d, motivo: 'Número repetido (ex.: 99999-9999)' };
  return { ok: true, tel: d, motivo: '' };
}
export function formatarTel(d) {
  d = canonTel(d);
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : d;
}
const emailOk = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
function dataISO(v) {
  v = String(v || '').trim(); if (!v) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(v);
  if (m) { const a = m[3].length === 2 ? '20' + m[3] : m[3]; const dd = m[1].padStart(2, '0'), mm = m[2].padStart(2, '0'); if (+mm >= 1 && +mm <= 12 && +dd >= 1 && +dd <= 31) return `${a}-${mm}-${dd}`; }
  return null;
}

// ---------- mapeamento automático ----------
/** Devolve { campo: índice da coluna | null }. Primeiro pelo nome do cabeçalho, depois pelo conteúdo. */
export function autoMapear(cab, linhas) {
  const mapa = Object.fromEntries(CAMPOS.map(c => [c.k, null])), usados = new Set();
  const nc = cab.map(normCab);
  for (const c of CAMPOS) { const i = nc.findIndex((h, j) => !usados.has(j) && c.alias.includes(h)); if (i >= 0) { mapa[c.k] = i; usados.add(i); } }
  for (const c of CAMPOS) {
    if (mapa[c.k] != null) continue;
    const i = nc.findIndex((h, j) => !usados.has(j) && c.alias.some(a => a.length > 3 && h.includes(a)));
    if (i >= 0) { mapa[c.k] = i; usados.add(i); }
  }
  const amostra = linhas.slice(0, 50), taxa = (j, f) => amostra.length ? amostra.filter(l => f(l[j] || '')).length / amostra.length : 0;
  const livres = () => cab.map((_, j) => j).filter(j => !usados.has(j));
  if (mapa.telefone == null) { const j = livres().sort((a, b) => taxa(b, v => soDigitos(v).length >= 10) - taxa(a, v => soDigitos(v).length >= 10))[0]; if (j != null && taxa(j, v => soDigitos(v).length >= 10) >= 0.5) { mapa.telefone = j; usados.add(j); } }
  if (mapa.email == null) { const j = livres().find(j => taxa(j, v => v.includes('@')) >= 0.5); if (j != null) { mapa.email = j; usados.add(j); } }
  if (mapa.nome == null) { const j = livres().find(j => taxa(j, v => /[a-zà-ú]{2,}/i.test(v) && !v.includes('@') && soDigitos(v).length < 6) >= 0.5); if (j != null) { mapa.nome = j; usados.add(j); } }
  if (mapa.empresa_nome == null) { const j = livres().find(j => taxa(j, v => /[a-zà-ú]{2,}/i.test(v) && !v.includes('@') && soDigitos(v).length < 6) >= 0.5); if (j != null) { mapa.empresa_nome = j; usados.add(j); } }
  return mapa;
}

// ---------- validação ----------
/**
 * @param {{cab:string[], linhas:string[][], mapa:Object, baseTels:Set<string>, optTels:Set<string>, optEmails:Set<string>, time:{user_id,email,nome}[]}} p
 * @returns {{itens:Array, cont:Object}}
 * status: ok | invalido | dup_arquivo | dup_base | optout
 */
export function validar({ cab, linhas, mapa, baseTels = new Set(), optTels = new Set(), optEmails = new Set(), time = [] }) {
  const pega = (l, k) => mapa[k] == null ? '' : String(l[mapa[k]] ?? '').trim();
  const porEmail = new Map(time.filter(t => t.email).map(t => [t.email.toLowerCase(), t]));
  const porNome = new Map(time.filter(t => t.nome).map(t => [semAcento(t.nome).trim(), t]));
  const vistos = new Map(), itens = [];
  const cont = { total: linhas.length, ok: 0, invalidos: 0, dup_arquivo: 0, dup_base: 0, bloqueados: 0, resp_informado: 0, resp_encontrado: 0, resp_nao_encontrado: 0 };
  linhas.forEach((l, i) => {
    const vt = validarTel(pega(l, 'telefone')), email = pega(l, 'email').toLowerCase();
    const dados = { nome: pega(l, 'nome') || null, empresa_nome: pega(l, 'empresa_nome') || null, cargo: pega(l, 'cargo') || null, telefone: vt.tel || null,
      email: email && emailOk(email) ? email : null, segmento: pega(l, 'segmento') || null, origem: pega(l, 'origem') || null, entrada_base: dataISO(pega(l, 'entrada_base')) };
    const respTxt = pega(l, 'responsavel');
    let resp = null;
    if (respTxt) { cont.resp_informado++; resp = porEmail.get(respTxt.toLowerCase()) || porNome.get(semAcento(respTxt).trim()) || null; if (resp) cont.resp_encontrado++; else cont.resp_nao_encontrado++; }
    let status = 'ok', motivo = '';
    if (!vt.ok) { status = 'invalido'; motivo = vt.motivo; }
    else if (vistos.has(vt.tel)) { status = 'dup_arquivo'; motivo = `Repetido no arquivo (igual à linha ${vistos.get(vt.tel) + 2})`; }
    else if (baseTels.has(vt.tel)) { status = 'dup_base'; motivo = 'Telefone já está na base da empresa'; }
    else if (optTels.has(vt.tel) || (email && optEmails.has(email))) { status = 'optout'; motivo = 'Opt-out: pediu para não ser contatado'; }
    if (vt.ok && !vistos.has(vt.tel)) vistos.set(vt.tel, i);
    if (email && !emailOk(email) && status === 'ok') motivo = 'E-mail inválido (ignorado; o lead entra sem e-mail)';
    const c = { ok: 'ok', invalido: 'invalidos', dup_arquivo: 'dup_arquivo', dup_base: 'dup_base', optout: 'bloqueados' }[status]; cont[c]++;
    itens.push({ i, linha: l, dados, status, motivo, respTxt, respId: resp ? resp.user_id : null });
  });
  return { itens, cont };
}

// ---------- distribuição ----------
/**
 * cfg.modo: 'um' {sdr} · 'igual' {sdrs[]} · 'percentual' {pcts:{uid:%}} · 'manual' (coluna Responsável; sem match → fallback)
 *           · 'nenhum' (fica sem responsável). cfg.fallback (manual): 'nenhum' | 'igual' (usa cfg.sdrs).
 * Devolve { atrib: Map(indiceItem → uid|null), porResp: {uid:n}, semResp, erro }
 */
export function distribuir(itensOk, cfg) {
  const atrib = new Map(), porResp = {}; let semResp = 0, erro = '';
  const set = (it, uid) => { atrib.set(it.i, uid || null); if (uid) porResp[uid] = (porResp[uid] || 0) + 1; else semResp++; };
  const rodizio = (lista, sdrs) => lista.forEach((it, j) => set(it, sdrs[j % sdrs.length]));
  const m = cfg?.modo || 'nenhum';
  if (m === 'um') { if (!cfg.sdr) erro = 'Escolha o SDR.'; else itensOk.forEach(it => set(it, cfg.sdr)); }
  else if (m === 'igual') { const s = (cfg.sdrs || []).filter(Boolean); if (!s.length) erro = 'Escolha pelo menos um SDR.'; else rodizio(itensOk, s); }
  else if (m === 'percentual') {
    const ent = Object.entries(cfg.pcts || {}).map(([u, p]) => [u, Math.max(0, Number(p) || 0)]).filter(([, p]) => p > 0);
    const soma = ent.reduce((a, [, p]) => a + p, 0);
    if (!ent.length) erro = 'Defina o percentual de pelo menos um SDR.';
    else if (Math.abs(soma - 100) > 0.01) erro = `Os percentuais somam ${String(Math.round(soma * 10) / 10).replace('.', ',')}%. Ajuste para 100%.`;
    else {
      const n = itensOk.length, base = ent.map(([u, p]) => ({ u, q: Math.floor(n * p / 100), r: (n * p / 100) % 1 }));
      let falta = n - base.reduce((a, b) => a + b.q, 0);
      [...base].sort((a, b) => b.r - a.r).forEach(b => { if (falta > 0) { b.q++; falta--; } });
      const fila = base.flatMap(b => Array(b.q).fill(b.u));
      // intercala para não dar um bloco seguido para cada SDR (ordem da lista importa)
      const ordem = []; const restos = base.map(b => ({ u: b.u, q: b.q }));
      while (ordem.length < fila.length) for (const r of restos) if (r.q > 0) { ordem.push(r.u); r.q--; }
      itensOk.forEach((it, j) => set(it, ordem[j]));
    }
  } else if (m === 'manual') {
    const s = (cfg.sdrs || []).filter(Boolean), sem = [];
    itensOk.forEach(it => it.respId ? set(it, it.respId) : sem.push(it));
    if (cfg.fallback === 'igual' && s.length) rodizio(sem, s); else sem.forEach(it => set(it, null));
  } else itensOk.forEach(it => set(it, null));
  return { atrib, porResp, semResp, erro };
}

/** Linhas para o "arquivo de erros": colunas originais + status + motivo. */
export function linhasDeErro(cab, itens) {
  const NOME = { invalido: 'inválido', dup_arquivo: 'duplicado no arquivo', dup_base: 'já na base', optout: 'bloqueado (opt-out)' };
  return itens.filter(it => it.status !== 'ok').map(it => ({ linha_original: it.i + 2, situacao: NOME[it.status] || it.status, motivo: it.motivo, ...Object.fromEntries(cab.map((c, j) => [c, it.linha[j] ?? ''])) }));
}
/** Texto separado por ; para recolar só os registros problemáticos e corrigir. */
export function textoParaCorrigir(cab, itens, status = ['invalido']) {
  const q = v => /[;"\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  const L = itens.filter(it => status.includes(it.status));
  return [cab.map(q).join(';'), ...L.map(it => cab.map((_, j) => q(it.linha[j] ?? '')).join(';'))].join('\n');
}
/** Divide em lotes para a RPC (máx. 5.000 por envio; usamos 1.000). */
export const lotes = (arr, n = 1000) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
export const uuid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
