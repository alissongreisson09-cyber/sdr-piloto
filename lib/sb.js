import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_KEY } from './conf.js';
export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
export async function uid() { const { data } = await sb.auth.getSession(); if (!data.session) throw new Error('Sessão expirada. Entre de novo.'); return data.session.user.id; }
