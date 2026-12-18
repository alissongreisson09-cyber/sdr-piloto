// Coach-SDR · Edge Function "coach-ligacao"
// Analisa uma gravação enviada pelo Painel web: baixa o áudio do Storage e pede ao Google Gemini, numa única
// chamada, a transcrição com SDR × Cliente + resumo + anotações SPIN + checklist + feedback por etapa. Grava em
// calls.dados no MESMO formato que o painel.js já renderiza (falas, resumo, anotacoes, checklist, agendou, feedback).
// Mesmo padrão da coach-ia: MODELOS com fallback, x-goog-api-key, responseMimeType JSON, CORS e erro {erro}.
//
// Corpo aceito (POST, JSON, com Authorization: Bearer <access_token do usuário>):
//   { call_id, path }                        → transcreve + analisa (em segundo plano; responde 202)
//   { call_id, modo: "regenerar" }           → refaz resumo + feedback a partir das falas já salvas (202)
//   { call_id, modo: "perguntar", pergunta } → responde uma pergunta sobre a ligação (síncrono, 200)
//
// Áudio até ~14 MB vai inline (base64; o pedido inteiro ao Gemini tem limite de 20 MB). Acima disso vai pela
// File API do Gemini (upload resumable), e o arquivo é apagado de lá no fim.
//
// Segurança: o JWT do usuário é validado em /auth/v1/user; a linha calls precisa ter user_id = usuário e o path
// precisa ser exatamente `${user_id}/${call_id}`. Banco/Storage são acessados com a service role (só no servidor).
//
// Secrets: GEMINI_KEY (obrigatória; a mesma da coach-ia). SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e
// SUPABASE_ANON_KEY já vêm prontas no runtime do Supabase. Opcional: COACH_BUCKET (padrão "gravacoes").
export type Env = (k: string) => string | undefined;
export interface Deps { fetch: typeof fetch; env: Env; waitUntil: (p: Promise<unknown>) => void; now?: () => Date; limiteInline?: number; esperaArquivoMs?: number }

export const ETAPAS_SPIN = ['Abertura', 'Investigação', 'Demonstração de Capacidade', 'Obtenção de Compromisso'] as const;
export const CRITERIOS = [
  'Abertura e permissão', 'Rapport e tom', 'Perguntas de Situação', 'Perguntas de Problema', 'Perguntas de Implicação',
  'Perguntas de Necessidade de solução', 'Escuta ativa', 'Tratamento de objeções', 'Clareza da proposta de valor',
  'Pedido de compromisso / próximo passo', 'Controle do tempo e da conversa'
] as const;
export const MODELOS = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']; // mesma lista da coach-ia
const GEMINI = 'https://generativelanguage.googleapis.com';
const LIMITE_INLINE = 14 * 1024 * 1024; // base64 cresce 4/3: 14 MB viram ~19 MB, abaixo dos 20 MB do pedido

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export class Humano extends Error { constructor(msg: string, public status = 400) { super(msg); } }

function cfg(env: Env) {
  const url = (env('SUPABASE_URL') || '').replace(/\/$/, '');
  const service = env('SUPABASE_SERVICE_ROLE_KEY') || '';
  return { url, service, anon: env('SUPABASE_ANON_KEY') || service, key: env('GEMINI_KEY') || '', bucket: env('COACH_BUCKET') || 'gravacoes' };
}
type Cfg = ReturnType<typeof cfg>;

// ---------------- Supabase (REST direto, sem dependências) ----------------
const sH = (c: Cfg) => ({ apikey: c.service, Authorization: `Bearer ${c.service}` });
async function usuario(d: Deps, c: Cfg, auth: string | null): Promise<string> {
  const tok = (auth || '').replace(/^Bearer\s+/i, '').trim();
  if (!tok) throw new Humano('Sessão expirada. Entre de novo.', 401);
  const r = await d.fetch(`${c.url}/auth/v1/user`, { headers: { apikey: c.anon, Authorization: `Bearer ${tok}` } });
  if (!r.ok) throw new Humano('Sessão expirada. Entre de novo.', 401);
  const u = await r.json(); if (!u?.id) throw new Humano('Sessão expirada. Entre de novo.', 401);
  return u.id as string;
}
async function lerLinha(d: Deps, c: Cfg, id: string): Promise<{ user_id: string; dados: any } | null> {
  const r = await d.fetch(`${c.url}/rest/v1/calls?id=eq.${encodeURIComponent(id)}&select=user_id,dados`, { headers: sH(c) });
  if (!r.ok) throw new Error('rest select ' + r.status + ' ' + await r.text());
  const a = await r.json(); return a[0] || null;
}
// Lê de novo antes de gravar para não apagar o que o painel mudou no meio (ex.: "agendou" corrigido à mão).
async function patch(d: Deps, c: Cfg, id: string, mudar: (x: any) => void) {
  const l = await lerLinha(d, c, id); if (!l) throw new Humano('Ligação não encontrada.', 404);
  const dados = l.dados || {}; mudar(dados);
  const r = await d.fetch(`${c.url}/rest/v1/calls?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { ...sH(c), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ dados, atualizado: (d.now ? d.now() : new Date()).toISOString() })
  });
  if (!r.ok) throw new Error('rest update ' + r.status + ' ' + await r.text());
  return dados;
}
async function baixarAudio(d: Deps, c: Cfg, path: string): Promise<Uint8Array> {
  const r = await d.fetch(`${c.url}/storage/v1/object/${c.bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, { headers: sH(c) });
  if (r.status === 404 || r.status === 400) throw new Humano('A gravação não está no servidor. Envie o arquivo de novo.');
  if (!r.ok) throw new Error('storage ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
async function perfilEmpresa(d: Deps, c: Cfg, uid: string): Promise<string> {
  try {
    const r = await d.fetch(`${c.url}/rest/v1/membros?user_id=eq.${uid}&select=empresas(nome,perfil)&limit=1`, { headers: sH(c) });
    if (!r.ok) return '';
    const e = (await r.json())[0]?.empresas; if (!e) return '';
    return JSON.stringify({ empresa: e.nome, perfil: e.perfil || {} }).slice(0, 4000);
  } catch { return ''; }
}

// ---------------- Gemini ----------------
export function base64(b: Uint8Array) {
  let bin = ''; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}
/** Sobe o áudio pela File API (upload resumable) e espera ficar ACTIVE. Devolve { uri, name }. */
async function subirArquivoGemini(d: Deps, c: Cfg, audio: Uint8Array, mime: string) {
  const ini = await d.fetch(`${GEMINI}/upload/v1beta/files`, {
    method: 'POST',
    headers: { 'x-goog-api-key': c.key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(audio.length), 'X-Goog-Upload-Header-Content-Type': mime, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: { display_name: 'coach-ligacao' } })
  });
  const up = ini.headers.get('x-goog-upload-url');
  if (!ini.ok || !up) throw erroGemini(ini.status, await ini.text().catch(() => ''), 'envio do áudio');
  const r = await d.fetch(up, { method: 'POST', headers: { 'Content-Length': String(audio.length), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body: audio as Uint8Array<ArrayBuffer> });
  if (!r.ok) throw erroGemini(r.status, await r.text().catch(() => ''), 'envio do áudio');
  let f = (await r.json())?.file;
  const fim = Date.now() + (d.esperaArquivoMs ?? 60000);
  while (f && f.state === 'PROCESSING' && Date.now() < fim) {
    await new Promise(res => setTimeout(res, 2000));
    const g = await d.fetch(`${GEMINI}/v1beta/${f.name}`, { headers: { 'x-goog-api-key': c.key } }); if (g.ok) f = await g.json();
  }
  if (!f?.uri || (f.state && f.state !== 'ACTIVE')) throw new Humano('O Gemini não conseguiu processar o áudio. Tente de novo.', 502);
  return { uri: f.uri as string, name: f.name as string };
}
async function apagarArquivoGemini(d: Deps, c: Cfg, name: string) {
  try { await d.fetch(`${GEMINI}/v1beta/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': c.key } }); } catch { /* expira sozinho em 48 h */ }
}
function erroGemini(status: number, corpo: string, onde: string) {
  console.error(`gemini ${onde} ${status}: ${corpo.slice(0, 500)}`);
  if (status === 401 || status === 403) return new Humano('A chave da IA no servidor está inválida. Avise o administrador.', 500);
  if (status === 429) return new Humano('A IA está ocupada ou sem cota agora (pode ser a cota grátis do dia). Tente de novo em alguns minutos.', 503);
  if (status === 413) return new Humano('O áudio ficou grande demais para a IA.', 413);
  return new Humano(`A IA não respondeu (${onde}). Tente de novo.`, 502);
}
/** generateContent com fallback entre MODELOS (mesmo padrão da coach-ia). Devolve o JSON da resposta. */
export async function gemini(d: Deps, c: Cfg, parts: unknown[], max: number, onde: string): Promise<any> {
  let ultimo = 0, corpo = '', invalido = false;
  for (const m of MODELOS) {
    try {
      const r = await d.fetch(`${GEMINI}/v1beta/models/${m}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: max } })
      });
      if (!r.ok) { ultimo = r.status; corpo = await r.text().catch(() => ''); console.error(`gemini ${m} ${r.status}: ${corpo.slice(0, 300)}`); if (r.status === 401 || r.status === 403) break; continue; }
      const j = await r.json(), t: string = j.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '';
      const a = t.indexOf('{'), b = t.lastIndexOf('}');
      try { return JSON.parse(t.slice(a, b + 1)); } catch { invalido = true; console.error(`gemini ${m}: JSON inválido (${j.candidates?.[0]?.finishReason || '?'})`); continue; }
    } catch (e) { console.error(`gemini ${m}: ${String(e).slice(0, 120)}`); }
  }
  if (ultimo === 400 && onde === 'transcrição') throw new Humano('A IA não conseguiu ler o áudio deste arquivo. Tente outro formato (MP3, M4A, WAV).', 400);
  if (ultimo) throw erroGemini(ultimo, corpo, onde);
  if (invalido) throw new Humano(`A IA devolveu uma resposta incompleta (${onde}). Tente de novo; se a ligação for muito longa, corte em partes.`, 502);
  throw new Humano(`A IA não respondeu (${onde}). Tente de novo.`, 502);
}

// ---------------- Falas ----------------
/** "75", 75, "01:15" ou "00:01:15" → segundos */
export function segundos(v: unknown): number {
  if (typeof v === 'number' && isFinite(v)) return Math.max(0, v);
  const p = String(v ?? '').trim().replace(/[\[\]]/g, '').split(':').map(Number);
  if (!p.length || p.some(isNaN)) return 0;
  return Math.max(0, p.reduce((acc, x) => acc * 60 + x, 0));
}
export function normalizarFalas(v: unknown) {
  const f = (Array.isArray(v) ? v : []).map((x: any) => ({
    t: Math.round(segundos(x?.t ?? x?.tempo ?? x?.inicio) * 10) / 10,
    quem: /^c/i.test(String(x?.quem ?? x?.falante ?? '')) ? 'Cliente' : 'SDR',
    texto: String(x?.texto ?? x?.text ?? '').trim()
  })).filter(x => x.texto);
  return juntarFalas(f);
}
export function juntarFalas(f: { t: number; quem: string; texto: string }[]) {
  const out: typeof f = [];
  for (const x of f) { const u = out[out.length - 1]; if (u && u.quem === x.quem && (u.texto.length + x.texto.length) < 600) u.texto += ' ' + x.texto; else out.push({ ...x }); }
  return out;
}

// ---------------- Análise: resumo + anotações + feedback SPIN ----------------
const PAPEL = 'Você é um coach sênior de pré-vendas (SDR) que usa a metodologia SPIN Selling.';
const FORMA = `{
 "resumo": "3 a 6 frases: quem é o cliente, o que foi conversado, dores, objeções e como terminou",
 "anotacoes": {"cliente":[],"situacao":[],"problemas":[],"implicacoes":[],"necessidades":[],"objecoes":[],"proximos_passos":[],"reuniao_agendada":[]},
 "checklist": {"cargo":"", "faturamento":"", "dor":""},
 "agendou": true | false | null,
 "feedback": {
  "nota_geral": 0-10,
  "resumo": "visão geral do desempenho do SDR em 2 a 4 frases",
  "prioridade": "UMA coisa concreta para treinar na próxima ligação",
  "etapas": [ {"etapa":"Abertura"|"Investigação"|"Demonstração de Capacidade"|"Obtenção de Compromisso", "aconteceu": true|false, "nota": 0-10 ou null, "curta": "até 4 palavras", "ponto_forte":"", "melhorar":"", "fala_sugerida":"frase exata que o SDR poderia ter dito"} ],
  "erros": [ {"tempo":"mm:ss", "falei":"trecho literal que o SDR falou", "onde":"etapa SPIN e o que deu errado", "impacto":"impacto comercial", "deveria":"frase exata que deveria ter falado", "melhorar":"como executar melhor"} ],
  "criterios": [ {"criterio":"nome", "nota": 0-10 ou null, "avaliacao":"1 a 2 frases com evidência"} ],
  "encurtar": "como a ligação poderia ter sido mais curta sem perder resultado"
 }
}`;
const REGRAS = `Regras:
- "etapas": exatamente as 4 etapas SPIN, nesta ordem: ${ETAPAS_SPIN.join(', ')}. Se uma etapa não aconteceu, "aconteceu": false e "nota": null.
- "criterios": exatamente estes 11, nesta ordem: ${CRITERIOS.join('; ')}. Use null quando o critério não se aplicou.
- "erros": de 0 a 5, só erros que custaram resultado, sempre com trecho literal da transcrição e o tempo [mm:ss] da fala.
- "checklist": cargo, faturamento e dor do cliente como foram ditos; string vazia se não foi perguntado/mencionado.
- "anotacoes": listas de frases curtas; lista vazia quando não houve. "reuniao_agendada": o que foi combinado (data/hora/participantes) ou vazio.
- "agendou": true só se ficou marcada uma reunião com especialista/closer; false se não; null se não dá para saber.
- Seja específico, cite o que foi dito, não invente fatos que não estão na transcrição. Notas de 0 a 10 (pode usar meio ponto).`;
const PROMPT_TEXTO = `${PAPEL} Analise a transcrição de uma ligação de prospecção em português do Brasil e devolva SOMENTE um JSON válido, sem texto fora dele, com exatamente esta forma:\n${FORMA}\n${REGRAS}`;
const PROMPT_AUDIO = `${PAPEL} Você recebe o ÁUDIO de uma ligação de prospecção em português do Brasil entre um SDR (pré-vendedor, quem ligou/conduz) e um cliente/prospect.
1) Transcreva a ligação inteira, fiel ao que foi dito, em falas na ordem, dizendo quem falou (SDR ou Cliente) e o segundo em que cada fala começa.
2) Analise a ligação.
Devolva SOMENTE um JSON válido, sem texto fora dele, com esta forma (os mesmos campos do exemplo, mais "falas" e "duracao_seg"):
{"falas":[{"t": 0, "quem": "SDR" | "Cliente", "texto": "..."}], "duracao_seg": 0, ...demais campos abaixo}
${FORMA}
${REGRAS}
- "falas": uma fala por turno de conversa; "t" em segundos desde o início do áudio (número). Se o áudio não tiver conversa, "falas": [] e o restante vazio.`;

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export function textoFalas(falas: { t: number; quem: string; texto: string }[]) { return falas.map(f => `[${mmss(f.t)}] ${f.quem}: ${f.texto}`).join('\n'); }

const n10 = (v: unknown) => { const x = Number(v); return v === null || v === undefined || v === '' || isNaN(x) ? null : Math.max(0, Math.min(10, Math.round(x * 2) / 2)); };
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();
const lista = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map(str).filter(Boolean);
/** Garante o formato que o painel.js espera, mesmo se a IA variar um pouco. */
export function normalizarAnalise(a: any) {
  const f = a?.feedback || {};
  const etapas = ETAPAS_SPIN.map(nome => {
    const e = (Array.isArray(f.etapas) ? f.etapas : []).find((x: any) => str(x?.etapa).toLowerCase().slice(0, 6) === nome.toLowerCase().slice(0, 6)) || {};
    const nota = n10(e.nota), ac = e.aconteceu === false || nota === null ? false : true;
    return { etapa: nome, aconteceu: ac, nota: ac ? nota : null, curta: str(e.curta), ponto_forte: str(e.ponto_forte), melhorar: str(e.melhorar), fala_sugerida: str(e.fala_sugerida) };
  });
  const an = a?.anotacoes || {};
  const anotacoes: Record<string, string[]> = {};
  for (const k of ['cliente', 'situacao', 'problemas', 'implicacoes', 'necessidades', 'objecoes', 'proximos_passos', 'reuniao_agendada']) anotacoes[k] = lista(an[k]);
  const ck = a?.checklist || {};
  const notaGeral = n10(f.nota_geral);
  return {
    resumo: str(a?.resumo),
    anotacoes,
    checklist: { cargo: str(ck.cargo), faturamento: str(ck.faturamento), dor: str(ck.dor) },
    agendou: typeof a?.agendou === 'boolean' ? a.agendou : null,
    feedback: {
      nota_geral: notaGeral, resumo: str(f.resumo), prioridade: str(f.prioridade), etapas,
      erros: (Array.isArray(f.erros) ? f.erros : []).slice(0, 5).map((x: any) => ({ tempo: str(x?.tempo), falei: str(x?.falei), onde: str(x?.onde), impacto: str(x?.impacto), deveria: str(x?.deveria), melhorar: str(x?.melhorar) })).filter((x: any) => x.falei || x.onde),
      criterios: CRITERIOS.map(nome => { const k = (Array.isArray(f.criterios) ? f.criterios : []).find((x: any) => str(x?.criterio).toLowerCase() === nome.toLowerCase()) || {}; return { criterio: nome, nota: n10(k.nota), avaliacao: str(k.avaliacao) }; }),
      encurtar: str(f.encurtar)
    }
  };
}
async function analisar(d: Deps, c: Cfg, falas: any[], contexto: string) {
  const bruto = await gemini(d, c, [{ text: PROMPT_TEXTO + '\n\n' + (contexto ? `Contexto da empresa do SDR (use para julgar ICP e proposta de valor):\n${contexto}\n\n` : '') + `Transcrição:\n${textoFalas(falas).slice(0, 300000)}` }], 12000, 'feedback');
  return normalizarAnalise(bruto);
}
/** Uma chamada só: áudio → falas + análise. Inline até ~14 MB; acima, File API. */
async function transcreverEAnalisar(d: Deps, c: Cfg, audio: Uint8Array, mime: string, contexto: string) {
  const texto = { text: PROMPT_AUDIO + (contexto ? '\n\nContexto da empresa do SDR (use para julgar ICP e proposta de valor):\n' + contexto : '') };
  let arquivo: { uri: string; name: string } | null = null;
  try {
    let parte: unknown;
    if (audio.length <= (d.limiteInline ?? LIMITE_INLINE)) parte = { inline_data: { mime_type: mime, data: base64(audio) } };
    else { arquivo = await subirArquivoGemini(d, c, audio, mime); parte = { file_data: { mime_type: mime, file_uri: arquivo.uri } }; }
    const bruto = await gemini(d, c, [parte, texto], 65000, 'transcrição');
    return { falas: normalizarFalas(bruto?.falas), duracao: segundos(bruto?.duracao_seg), analise: normalizarAnalise(bruto) };
  } finally { if (arquivo) await apagarArquivoGemini(d, c, arquivo.name); }
}
function aplicarAnalise(x: any, an: ReturnType<typeof normalizarAnalise>) {
  x.resumo = an.resumo; x.anotacoes = an.anotacoes; x.checklist = an.checklist; x.feedback = an.feedback;
  if (an.agendou !== null) x.agendou = an.agendou; else delete x.agendou;
  delete x.erroResumo;
}

// ---------------- Fluxos ----------------
async function processar(d: Deps, c: Cfg, uid: string, id: string, path: string) {
  try {
    const l = await lerLinha(d, c, id); const mime = mimeGemini(String(l?.dados?.gravacaoExt || 'wav'), String(l?.dados?.gravacaoMime || ''));
    await patch(d, c, id, x => { x.status = 'processando'; x.etapa = 'transcrevendo'; delete x.erro; delete x.precisaArquivo; });
    const audio = await baixarAudio(d, c, path);
    await patch(d, c, id, x => { x.gravacaoNuvem = true; });
    const r = await transcreverEAnalisar(d, c, audio, mime, await perfilEmpresa(d, c, uid));
    await patch(d, c, id, x => {
      x.falas = r.falas; x.transcricao = textoFalas(r.falas);
      if (!x.duracao && r.duracao) x.duracao = Math.round(r.duracao);
      if (r.falas.length) aplicarAnalise(x, r.analise);
      x.status = 'concluida'; delete x.etapa; x.analisadoEm = new Date().toISOString();
    });
  } catch (e) { await falhou(d, c, id, e); }
}
const MIME: Record<string, string> = { wav: 'audio/wav', mp3: 'audio/mp3', mpeg: 'audio/mp3', mpga: 'audio/mp3', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', aiff: 'audio/aiff' };
export const mimeGemini = (ext: string, mime: string) => MIME[ext.toLowerCase()] || mime || 'audio/wav';
async function regenerar(d: Deps, c: Cfg, uid: string, id: string, falas: any[]) {
  try {
    const an = await analisar(d, c, falas, await perfilEmpresa(d, c, uid));
    await patch(d, c, id, x => { aplicarAnalise(x, an); if (x.status === 'processando' || x.status === 'erro') x.status = 'concluida'; delete x.etapa; delete x.erro; x.analisadoEm = new Date().toISOString(); });
  } catch (e) { await falhou(d, c, id, e); }
}
async function falhou(d: Deps, c: Cfg, id: string, e: unknown) {
  console.error('coach-ligacao', id, e);
  const msg = e instanceof Humano ? e.message : 'Não consegui analisar esta gravação agora. Tente de novo.';
  try { await patch(d, c, id, x => { x.status = 'erro'; x.erro = msg; delete x.etapa; if (/Envie o arquivo de novo/.test(msg)) { x.precisaArquivo = true; x.gravacaoNuvem = false; } }); } catch (e2) { console.error('não consegui gravar o erro', e2); }
}
async function perguntar(d: Deps, c: Cfg, id: string, dados: any, pergunta: string) {
  const falas = Array.isArray(dados.falas) ? dados.falas : [];
  if (!falas.length) throw new Humano('Esta ligação não tem transcrição para eu consultar.');
  const hist = (dados.chatIA || []).slice(-6).map((h: any) => `P: ${h.pergunta}\nR: ${h.resposta}`).join('\n');
  const r = await gemini(d, c, [{ text: 'Você é um coach de SDR. Responda em português do Brasil, direto e prático, com base SOMENTE na transcrição e no feedback da ligação. Quando sugerir uma fala, escreva entre aspas curvas “assim”. Responda só JSON: {"resposta":"..."}.\n\n' +
    `Transcrição:\n${textoFalas(falas).slice(0, 120000)}\n\nFeedback já gerado:\n${JSON.stringify(dados.feedback || {}).slice(0, 8000)}\n\n${hist ? 'Conversa anterior:\n' + hist + '\n\n' : ''}Pergunta: ${pergunta}` }], 2500, 'chat');
  const item = { pergunta, resposta: str(r?.resposta) || 'Não consegui responder agora.', fontes: [], em: new Date().toISOString() };
  await patch(d, c, id, x => { (x.chatIA = Array.isArray(x.chatIA) ? x.chatIA : []).push(item); });
  return item;
}

export async function handler(req: Request, d: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { erro: 'Use POST.' });
  const c = cfg(d.env);
  try {
    if (!c.url || !c.service) throw new Error('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes');
    const uid = await usuario(d, c, req.headers.get('Authorization'));
    let b: any; try { b = await req.json(); } catch { throw new Humano('Pedido inválido.'); }
    const id = str(b?.call_id), modo = str(b?.modo) || 'analisar';
    if (!id || id.includes('/')) throw new Humano('Pedido inválido: falta call_id.');
    const l = await lerLinha(d, c, id);
    if (!l) throw new Humano('Ligação não encontrada.', 404);
    if (l.user_id !== uid) throw new Humano('Só o SDR dono desta ligação pode analisá-la.', 403);
    if (!c.key) throw new Humano('A IA ainda não está configurada no servidor (secret GEMINI_KEY). Avise o administrador.', 503);
    if (modo === 'perguntar') {
      const p = str(b?.pergunta).slice(0, 2000); if (!p) throw new Humano('Escreva a pergunta.');
      return json(200, await perguntar(d, c, id, l.dados || {}, p));
    }
    if (modo === 'regenerar') {
      const falas = Array.isArray(l.dados?.falas) ? l.dados.falas : [];
      if (!falas.length) throw new Humano('Esta ligação não tem transcrição. Envie a gravação para analisar.');
      await patch(d, c, id, x => { x.status = 'processando'; x.etapa = 'feedback'; delete x.erro; });
      d.waitUntil(regenerar(d, c, uid, id, falas));
      return json(202, { ok: true, call_id: id });
    }
    const path = str(b?.path);
    if (path !== `${uid}/${id}`) throw new Humano('Este arquivo não pertence a você.', 403);
    d.waitUntil(processar(d, c, uid, id, path));
    return json(202, { ok: true, call_id: id });
  } catch (e) {
    if (e instanceof Humano) return json(e.status, { erro: e.message });
    console.error('coach-ligacao', e);
    return json(500, { erro: 'Erro interno ao iniciar a análise. Tente de novo.' });
  }
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
if (import.meta.main) {
  Deno.serve(req => handler(req, {
    fetch: (...a) => fetch(...a),
    env: k => Deno.env.get(k),
    waitUntil: p => { if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime) EdgeRuntime.waitUntil(p); else p.catch(console.error); }
  }));
}
