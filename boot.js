// Login e cadastro aberto (Supabase Auth, sem confirmação de e-mail), criar senha pelo convite, boas-vindas com vídeo e downloads; depois carrega o painel.
import { sb } from './lib/sb.js';
const $ = id => document.getElementById(id);
const EXT_ARQ = 'SDR-Piloto-Extensao.zip';
{ const ce = /[?&]empresa=([A-Za-z0-9]+)/.exec(location.search); if (ce) localStorage.setItem('convite', ce[1].toUpperCase()); }
const tipoUrl = /type=(invite|recovery)/.exec(location.hash + location.search);
let modo = tipoUrl ? 'senha' : (/[?&]criar/.test(location.search) ? 'criar' : 'entrar'), painelOk = false;

function msg(t, ok) { $('aM').textContent = t || ''; $('aM').classList.toggle('ok', !!ok); }
function tela(m) {
  modo = m; $('auth').classList.remove('hidden'); $('app').classList.add('hidden');
  const senha = m === 'senha', criar = m === 'criar';
  $('aT').textContent = senha ? 'Crie sua senha' : criar ? 'Criar conta' : 'Entrar';
  $('aE').classList.toggle('hidden', senha); $('aP2').classList.toggle('hidden', !senha && !criar);
  $('aP').placeholder = senha || criar ? 'Senha (mín. 8 caracteres)' : 'Senha';
  $('aP').autocomplete = criar || senha ? 'new-password' : 'current-password';
  $('aB').textContent = senha ? 'Salvar senha e entrar' : criar ? 'Criar conta e entrar' : 'Entrar';
  $('aEsq').classList.toggle('hidden', senha || criar);
  $('aTroca').classList.toggle('hidden', senha);
  $('aTxt').textContent = criar ? 'Já tem conta?' : 'Ainda não tem conta?';
  $('aAlt').textContent = criar ? 'Entrar' : 'Criar conta grátis';
}
async function abrirPainel(user) {
  $('auth').classList.add('hidden'); $('app').classList.remove('hidden');
  $('who').textContent = user.email;
  if (location.hash.includes('access_token') || location.hash.includes('type=')) history.replaceState(null, '', location.pathname);
  if (!painelOk) { painelOk = true; await import('./painel.js'); await import('./empresa.js'); }
  const baixar = { ext10: 'Coach-SDR-1.0-Basica-Extensao-2.7.0.zip', ext20: 'Coach-SDR-2.0-Premium-Extensao-3.0.0.zip' }[new URLSearchParams(location.search).get('baixar')];
  if (baixar) { history.replaceState(null, '', location.pathname); const { data } = await sb.storage.from('downloads').createSignedUrl(baixar, 300, { download: true }); if (data) { location.href = data.signedUrl; return; } }
  if (!localStorage.getItem('bv:' + user.id) && !document.querySelector('#emp:not(.hidden)')) boasVindas(user);
}
function boasVindas(user) {
  $('bv').classList.remove('hidden');
  $('bvOk').onclick = () => { $('bv').classList.add('hidden'); if (user) localStorage.setItem('bv:' + user.id, '1'); const v = $('vid').querySelector('video'); if (v) v.pause(); };
}
document.addEventListener('click', e => { const it = e.target.closest && e.target.closest('#list .it'); if (it && !e.target.closest('.trash')) { document.body.classList.add('det'); scrollTo(0, 0); } });
$('bVoltar').onclick = () => document.body.classList.remove('det');
$('bBaixar').onclick = () => boasVindas(null);
$('aAlt').onclick = () => { msg(''); tela(modo === 'criar' ? 'entrar' : 'criar'); };
$('dlX').onclick = () => { $('dlbar').classList.add('hidden'); localStorage.setItem('dlbar:x', '1'); };
if (localStorage.getItem('dlbar:x')) $('dlbar').classList.add('hidden');
$('dExt2').onclick = () => $('dExt').click();
$('dExt').onclick = async () => {
  const { data, error } = await sb.storage.from('downloads').createSignedUrl(EXT_ARQ, 300, { download: true });
  if (error) { alert('A extensão ainda não está disponível para download.'); return; }
  location.href = data.signedUrl;
};
$('bSair').onclick = async () => { await sb.auth.signOut(); location.reload(); };
$('aEsq').onclick = async () => {
  const email = $('aE').value.trim(); if (!email) { msg('Digite seu e-mail primeiro.'); return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  msg(error ? 'Não consegui enviar: ' + error.message : 'Enviamos um link para criar uma nova senha no seu e-mail.', !error);
};
$('aF').onsubmit = async e => {
  e.preventDefault(); msg(''); $('aB').disabled = true;
  try {
    if (modo === 'senha') {
      const p = $('aP').value; if (p.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      if (p !== $('aP2').value) throw new Error('As senhas não são iguais.');
      const { data, error } = await sb.auth.updateUser({ password: p }); if (error) throw error;
      await abrirPainel(data.user);
    } else if (modo === 'criar') {
      const email = $('aE').value.trim(), p = $('aP').value;
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Digite um e-mail válido.');
      if (p.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
      if (p !== $('aP2').value) throw new Error('As senhas não são iguais.');
      const { data, error } = await sb.auth.signUp({ email, password: p });
      if (error) throw new Error(/registered|exists/i.test(error.message) ? 'Esse e-mail já tem conta. Clique em Entrar.' : error.message);
      if (!data.session) { tela('entrar'); msg('Conta criada. Agora entre com seu e-mail e senha.', true); return; }
      await abrirPainel(data.user);
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email: $('aE').value.trim(), password: $('aP').value });
      if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message);
      await abrirPainel(data.user);
    }
  } catch (err) { msg(err.message); } finally { $('aB').disabled = false; }
};
sb.auth.onAuthStateChange((ev, s) => { if (ev === 'PASSWORD_RECOVERY') tela('senha'); });
const { data } = await sb.auth.getSession();
if (data.session && modo !== 'senha') abrirPainel(data.session.user);
else if (data.session && modo === 'senha') tela('senha');
else {
  tela(modo === 'criar' ? 'criar' : 'entrar');
  const erro = /error_description=([^&]+)/.exec(location.hash + location.search);
  if (erro) { msg('Esse link de convite expirou ou já foi usado. Peça um convite novo.'); history.replaceState(null, '', location.pathname); }
  else if (modo !== 'criar') msg('');
}
