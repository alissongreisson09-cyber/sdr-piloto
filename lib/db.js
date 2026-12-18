// Versão web: gravações vêm do Storage do Supabase.
import { sb, uid } from './sb.js';
import { BUCKET } from './conf.js';
import { emit, donoDe } from './api.js';
// gestor/admin ouvindo a ligação de um SDR: a gravação está na pasta do dono, não na de quem está vendo
const path = async id => `${donoDe(id) || await uid()}/${id}`;
export const rec = {
  blob: async (id, type = 'audio/webm') => { const { data, error } = await sb.storage.from(BUCKET).download(await path(id)); if (error) throw new Error('Não consegui abrir a gravação.'); return new Blob([data], { type }); },
  clear: async id => {
    await sb.storage.from(BUCKET).remove([await path(id)]);
    const { data } = await sb.from('calls').select('dados').eq('id', id).single();
    if (data) { const d = data.dados; d.gravacaoNuvem = false; await sb.from('calls').update({ dados: d, atualizado: new Date().toISOString() }).eq('id', id); }
    emit();
  }
};
export const calls = {};
