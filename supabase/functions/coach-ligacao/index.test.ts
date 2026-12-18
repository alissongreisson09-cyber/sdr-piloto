// Testes locais da coach-ligacao, sem rede: Supabase (auth/rest/storage) e OpenAI simulados por um fetch falso.
// Rodar: deno test supabase/functions/coach-ligacao/index.test.ts
import { handler, normalizarAnalise, normalizarFalas, juntarFalas, segundos, base64, mimeGemini, MODELOS, ETAPAS_SPIN, CRITERIOS } from './index.ts';

const eq = (a: unknown, b: unknown, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n esperado ${JSON.stringify(b)}\n veio     ${JSON.stringify(a)}`); };
const ok = (v: unknown, m = '') => { if (!v) throw new Error('falhou: ' + m); };

function wav(seg: number, taxa = 8000) { const n = seg * taxa * 2, b = new Uint8Array(44 + n); b.set(new TextEncoder().encode('RIFF'), 0); return b; }

Deno.test('segundos, falas e base64', () => {
  eq([segundos(75), segundos('01:15'), segundos('[00:01:15]'), segundos('x')], [75, 75, 75, 0]);
  eq(normalizarFalas([{ t: '00:03', quem: 'cliente', texto: 'Oi' }, { t: 5, quem: 'SDR', texto: '' }, { t: 6, quem: 'sdr', texto: 'Olá' }]), [{ t: 3, quem: 'Cliente', texto: 'Oi' }, { t: 6, quem: 'SDR', texto: 'Olá' }]);
  eq(base64(new Uint8Array([1, 2, 3, 250])), btoa(String.fromCharCode(1, 2, 3, 250)));
  const big = new Uint8Array(200000).map((_, i) => i % 256); ok(atob(base64(big)).length === 200000, 'base64 em blocos');
  eq([mimeGemini('mp3', 'audio/mpeg'), mimeGemini('wav', ''), mimeGemini('xyz', 'audio/x')], ['audio/mp3', 'audio/wav', 'audio/x']);
  eq(MODELOS, ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']);
});

Deno.test('normalizarAnalise sempre entrega 4 etapas SPIN e 11 critérios', () => {
  const n = normalizarAnalise({ resumo: 'x', feedback: { nota_geral: '7.3', etapas: [{ etapa: 'investigacao', nota: 6 }, { etapa: 'Abertura', nota: 11 }], erros: [{ falei: 'a' }, {}] } });
  eq(n.feedback.etapas.map(e => e.etapa), [...ETAPAS_SPIN]);
  eq(n.feedback.etapas.map(e => e.nota), [10, 6, null, null]);
  eq(n.feedback.etapas[3].aconteceu, false);
  eq(n.feedback.criterios.length, CRITERIOS.length);
  eq(n.feedback.erros.length, 1); eq(n.feedback.nota_geral, 7.5); eq(n.agendou, null);
  eq(Object.keys(n.anotacoes).length, 8);
});

Deno.test('juntarFalas une trechos seguidos da mesma pessoa', () => {
  eq(juntarFalas([{ t: 0, quem: 'SDR', texto: 'Oi' }, { t: 1, quem: 'SDR', texto: 'tudo bem?' }, { t: 2, quem: 'Cliente', texto: 'Sim' }]).length, 2);
});

// ---------- fluxo completo com fetch falso ----------
const URL_ = 'https://x.supabase.co', UID = 'u-1', OUTRO = 'u-2';
function ambiente(dadosIni: any, dono = UID, opts: { semChave?: boolean; cota?: boolean; falhaPrimeiro?: boolean; semArquivo?: boolean; limiteInline?: number } = {}) {
  const db: any = { 'c1': { user_id: dono, dados: dadosIni } }, chamadas: string[] = [], pend: Promise<unknown>[] = [];
  const a: any = { modelos: [] };
  const f = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const u = String(input), m = init.method || 'GET'; chamadas.push(m + ' ' + u.replace(URL_, '').split('?')[0]);
    const J = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
    if (u.endsWith('/auth/v1/user')) return (init.headers as any).Authorization === 'Bearer tok-ok' ? J(200, { id: UID }) : J(401, {});
    if (u.includes('/rest/v1/membros')) return J(200, [{ empresas: { nome: 'Growth', perfil: { produto: 'CRM' } } }]);
    if (u.includes('/rest/v1/calls')) {
      const id = decodeURIComponent(/id=eq\.([^&]+)/.exec(u)![1]);
      if (m === 'GET') return J(200, db[id] ? [db[id]] : []);
      if (m === 'PATCH') { db[id].dados = JSON.parse(String(init.body)).dados; return new Response(null, { status: 204 }); }
    }
    if (u.includes('/storage/v1/object/gravacoes/')) return opts.semArquivo ? J(400, { error: 'not_found' }) : new Response(wav(30));
    if (u.includes('generativelanguage.googleapis.com/upload/v1beta/files')) {
      ok((init.headers as any)['x-goog-api-key'] === 'gk-test', 'chave no header');
      return new Response('{}', { status: 200, headers: { 'x-goog-upload-url': 'https://upload.gemini.test/sessao-1' } });
    }
    if (u === 'https://upload.gemini.test/sessao-1') { a.uploadBytes = (init.body as Uint8Array).length; return J(200, { file: { name: 'files/abc', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc', state: 'PROCESSING' } }); }
    if (u.endsWith('/v1beta/files/abc')) { if (m === 'DELETE') { a.apagou = true; return J(200, {}); } return J(200, { name: 'files/abc', uri: 'https://generativelanguage.googleapis.com/v1beta/files/abc', state: 'ACTIVE' }); }
    if (u.includes(':generateContent')) {
      const modelo = /models\/([^:]+):/.exec(u)![1]; a.modelos.push(modelo);
      if (opts.falhaPrimeiro && modelo === MODELOS[0]) return J(503, { error: 'overloaded' });
      if (opts.cota) return J(429, { error: 'quota' });
      const body = JSON.parse(String(init.body)), parts = body.contents[0].parts, txt = parts.map((p: any) => p.text || '').join('');
      ok(body.generationConfig.responseMimeType === 'application/json', 'JSON mode');
      const R = (o: unknown) => J(200, { candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(o) + '\n```' }] } }] });
      if (txt.includes('{"resposta"')) return R({ resposta: 'Pergunte a implicação: “Quanto isso custa por mês?”' });
      const analise = { resumo: 'Ligação curta.', agendou: false, checklist: { cargo: 'Diretor' }, feedback: { nota_geral: 6, prioridade: 'Investigar a dor', etapas: [{ etapa: 'Abertura', nota: 8, aconteceu: true }], erros: [{ tempo: '00:06', falei: 'Hoje vocês usam planilha?', onde: 'Investigação', deveria: 'Como vocês controlam hoje?' }] } };
      const audio = parts.find((p: any) => p.inline_data || p.file_data);
      if (audio) { a.audio = audio.inline_data ? { inline: audio.inline_data.mime_type, bytes: atob(audio.inline_data.data).length } : { file: audio.file_data.file_uri, mime: audio.file_data.mime_type };
        return R({ falas: [{ t: 0, quem: 'SDR', texto: 'Oi, aqui é o Ana da Growth.' }, { t: '00:03', quem: 'Cliente', texto: 'Oi, pode falar.' }, { t: 6, quem: 'SDR', texto: 'Hoje vocês usam planilha?' }], duracao_seg: 30, ...analise }); }
      return R(analise);
    }
    return J(404, {});
  };
  const env: Record<string, string> = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: 'svc', SUPABASE_ANON_KEY: 'anon' };
  if (!opts.semChave) env.GEMINI_KEY = 'gk-test';
  const deps = { fetch: f as typeof fetch, env: (k: string) => env[k], waitUntil: (p: Promise<unknown>) => { pend.push(p); }, limiteInline: opts.limiteInline, esperaArquivoMs: 5000 };
  const pedir = (body: unknown, tok = 'tok-ok') => handler(new Request('http://f', { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) }), deps);
  return { db, chamadas, pend, pedir, env, deps, a };
}

Deno.test('analisa upload (inline): uma chamada ao Gemini com áudio → falas + feedback em calls.dados', async () => {
  const a = ambiente({ id: 'c1', titulo: 'ligacao', origem: 'upload', status: 'processando', etapa: 'transcrevendo', gravacaoExt: 'wav', gravacaoMime: 'audio/wav', agendouManual: true });
  const r = await a.pedir({ call_id: 'c1', path: `${UID}/c1` });
  eq(r.status, 202); await Promise.all(a.pend);
  const d = a.db.c1.dados;
  eq(d.status, 'concluida'); eq(d.etapa, undefined); eq(d.gravacaoNuvem, true); eq(d.agendouManual, true, 'preserva correção manual');
  eq(d.falas.map((x: any) => x.quem), ['SDR', 'Cliente', 'SDR']);
  eq(d.feedback.etapas.length, 4); eq(d.feedback.erros[0].deveria, 'Como vocês controlam hoje?'); eq(d.checklist.cargo, 'Diretor'); eq(d.agendou, false);
  ok(d.transcricao.includes('[00:03] Cliente: Oi, pode falar.'), 'transcrição em texto');
  eq(a.a.audio, { inline: 'audio/wav', bytes: 44 + 30 * 8000 * 2 }); eq(a.a.modelos, [MODELOS[0]]);
  ok(!a.chamadas.some(x => x.includes('upload')), 'inline não usa File API');
});

Deno.test('áudio grande vai pela File API (resumable) e é apagado depois', async () => {
  const a = ambiente({ id: 'c1', status: 'processando', gravacaoExt: 'wav' }, UID, { limiteInline: 1000 });
  await a.pedir({ call_id: 'c1', path: `${UID}/c1` }); await Promise.all(a.pend);
  eq(a.db.c1.dados.status, 'concluida'); eq(a.a.uploadBytes, 44 + 30 * 8000 * 2);
  eq(a.a.audio, { file: 'https://generativelanguage.googleapis.com/v1beta/files/abc', mime: 'audio/wav' }); eq(a.a.apagou, true);
});

Deno.test('fallback de modelo: o primeiro falha, o segundo responde', async () => {
  const a = ambiente({ id: 'c1', status: 'processando' }, UID, { falhaPrimeiro: true });
  await a.pedir({ call_id: 'c1', path: `${UID}/c1` }); await Promise.all(a.pend);
  eq(a.db.c1.dados.status, 'concluida'); eq(a.a.modelos, MODELOS.slice(0, 2));
});

Deno.test('recusa JWT inválido, path de outro usuário e ligação de outro SDR', async () => {
  const a = ambiente({ id: 'c1' });
  eq((await a.pedir({ call_id: 'c1', path: `${UID}/c1` }, 'tok-ruim')).status, 401);
  eq((await a.pedir({ call_id: 'c1', path: `${OUTRO}/c1` })).status, 403);
  eq((await a.pedir({ call_id: 'c1', path: `${UID}/c2` })).status, 403);
  const b = ambiente({ id: 'c1' }, OUTRO);
  const r = await b.pedir({ call_id: 'c1', path: `${OUTRO}/c1` }); eq(r.status, 403);
  ok(!b.chamadas.some(x => x.includes('storage')), 'não tocou no storage');
});

Deno.test('sem chave da IA: erro humano 503 e nada é gravado', async () => {
  const a = ambiente({ id: 'c1' }, UID, { semChave: true });
  const r = await a.pedir({ call_id: 'c1', path: `${UID}/c1` }); eq(r.status, 503);
  ok((await r.json()).erro.includes('GEMINI_KEY'), 'cita a secret');
  ok(!a.chamadas.some(x => x.includes('storage') || x.includes('generativelanguage')), 'nada foi baixado nem enviado');
});

Deno.test('IA sem cota vira status erro com mensagem humana', async () => {
  const a = ambiente({ id: 'c1', status: 'processando' }, UID, { cota: true });
  await a.pedir({ call_id: 'c1', path: `${UID}/c1` }); await Promise.all(a.pend);
  eq(a.db.c1.dados.status, 'erro'); ok(/ocupada|cota/.test(a.db.c1.dados.erro), a.db.c1.dados.erro); eq(a.a.modelos, MODELOS, 'tentou os 3 modelos');
});

Deno.test('arquivo sumiu do storage → precisaArquivo', async () => {
  const a = ambiente({ id: 'c1', status: 'processando' }, UID, { semArquivo: true });
  await a.pedir({ call_id: 'c1', path: `${UID}/c1` }); await Promise.all(a.pend);
  eq(a.db.c1.dados.precisaArquivo, true); eq(a.db.c1.dados.status, 'erro');
});

Deno.test('regenerar e perguntar usam as falas salvas', async () => {
  const falas = [{ t: 0, quem: 'SDR', texto: 'Oi' }, { t: 2, quem: 'Cliente', texto: 'Oi' }];
  const a = ambiente({ id: 'c1', status: 'concluida', falas });
  eq((await a.pedir({ call_id: 'c1', modo: 'regenerar' })).status, 202); await Promise.all(a.pend);
  eq(a.db.c1.dados.status, 'concluida'); eq(a.db.c1.dados.feedback.prioridade, 'Investigar a dor');
  ok(!a.a.audio, 'não manda o áudio de novo');
  const r = await a.pedir({ call_id: 'c1', modo: 'perguntar', pergunta: 'O que melhorar?' }); eq(r.status, 200);
  const j = await r.json(); ok(j.resposta.includes('“'), 'resposta'); eq(a.db.c1.dados.chatIA.length, 1);
  const b = ambiente({ id: 'c1', status: 'concluida' });
  eq((await b.pedir({ call_id: 'c1', modo: 'regenerar' })).status, 400, 'sem falas');
});
