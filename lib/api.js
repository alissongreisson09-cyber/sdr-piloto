// Versão web da ponte do Painel: lê e grava no Supabase (cada usuário só vê as próprias ligações).
import { sb, uid } from './sb.js';
import { BUCKET } from './conf.js';
import { closerText } from './copilot.js';
export const ETAPAS = { decodificando: 'Enviando…', enviando: 'Enviando…', transcrevendo: 'Transcrevendo…', feedback: 'Gerando feedback…' };
const ls = new Set();
export const emit = () => ls.forEach(f => { try { f(); } catch {} });
let cache = new Map();
const SO_EXT = 'Isso por enquanto só funciona na extensão.';
async function get(id) {
  const { data, error } = await sb.from('calls').select('dados').eq('id', id).single();
  if (error || !data) throw new Error('Ligação não encontrada.'); return data.dados;
}
async function del(ids) {
  const u = await uid();
  await sb.storage.from(BUCKET).remove(ids.map(id => `${u}/${id}`));
  const { error } = await sb.from('calls').delete().in('id', ids); if (error) throw new Error(error.message);
}
function baixar(blob, nome) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
export const api = {
  on(ch, f) { if (ch === 'calls') ls.add(f); return () => ls.delete(f); },
  async call(t, ...a) {
    switch (t) {
      case 'calls:all': {
        const { data, error } = await sb.from('calls').select('dados').order('inicio', { ascending: false });
        if (error) throw new Error(error.message);
        const out = data.map(r => r.dados); cache = new Map(out.map(c => [c.id, c])); return out;
      }
      case 'calls:agendou': {
        const d = await get(a[0]); d.agendouManual = a[1];
        const { error } = await sb.from('calls').update({ dados: d, atualizado: new Date().toISOString() }).eq('id', a[0]);
        if (error) throw new Error(error.message); emit(); return true;
      }
      case 'calls:delete': await del([a[0]]); return true;
      case 'calls:deleteMany': await del(a[0]); return a[0].length;
      case 'rec:has': { const c = cache.get(a[0]); return !!(c && c.gravacaoNuvem); }
      case 'rec:download': {
        const c = cache.get(a[0]) || {}; const ext = c.gravacaoExt || 'webm';
        const { data, error } = await sb.storage.from(BUCKET).download(`${await uid()}/${a[0]}`);
        if (error) throw new Error('Não consegui baixar a gravação.');
        const nome = `${String(c.titulo || 'ligacao').replace(/[\\/:*?"<>|]+/g, ' ').trim()}.${ext}`; baixar(data, nome); return 'Downloads/' + nome;
      }
      case 'calls:closer': return closerText(await get(a[0]));
      default: throw new Error(SO_EXT);
    }
  }
};
// atualiza sozinho quando a extensão sincroniza algo novo
setInterval(() => { if (document.visibilityState === 'visible') emit(); }, 60000);
