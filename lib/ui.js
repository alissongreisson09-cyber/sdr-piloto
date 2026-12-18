// Coach-SDR 2.0 · peças de interface reutilizáveis: toast, painel lateral, confirmação e central de comandos.
export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FOCAVEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export const digitando = el => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function toast(m, ms = 3500) {
  const t = $('toast'); if (!t) return;
  t.textContent = m; t.classList.remove('hidden'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), ms);
}

/** Erro em linguagem humana: o que aconteceu, o que foi afetado, o que continua funcionando e como resolver. */
export function erroHumano({ oque, afetado, continua, resolver, tecnico, tentar }) {
  return `<div class="erro" role="alert"><b>${esc(oque)}</b>
    ${afetado ? `<p class="peq">Afetado: ${esc(afetado)}.</p>` : ''}${continua ? `<p class="peq">Continua funcionando: ${esc(continua)}.</p>` : ''}
    ${resolver ? `<p class="peq">Como resolver: ${esc(resolver)}</p>` : ''}${tecnico ? `<details class="peq"><summary>Detalhe técnico</summary><code>${esc(tecnico)}</code></details>` : ''}
    ${tentar ? `<button class="btn s mt8" type="button" data-tentar>Tentar de novo</button>` : ''}</div>`;
}
/** Traduz erros comuns do Supabase/PostgREST. */
export function traduzErro(e) {
  const m = String(e?.message || e || '');
  if (/Could not find the function|PGRST202|function .* does not exist/i.test(m)) return 'A atualização de papéis do banco ainda não foi aplicada (migração P0). Peça ao administrador para rodar o SQL.';
  if (/row-level security|permission denied|42501/i.test(m)) return 'Seu papel não tem permissão para esta ação.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sem conexão com o servidor. Verifique a internet; nada foi perdido nesta tela.';
  if (/JWT|expired|Sessão expirada/i.test(m)) return 'Sua sessão expirou. Entre de novo.';
  return m || 'Erro desconhecido.';
}

// ---------------- painel lateral (um só por vez, fecha com Esc, devolve o foco) ----------------
const D = { aberto: false, origem: null, aoFechar: null, hist: false };
export function abrirPainel({ titulo, html, origem, aoAbrir, aoFechar, largo }) {
  const el = $('painel'), corpo = $('painelCorpo');
  if (!D.aberto) { D.origem = origem || document.activeElement; history.pushState({ ...(history.state || {}), painel: true }, '', location.href); D.hist = true; }
  D.aoFechar = aoFechar || null;
  $('painelT').textContent = titulo || '';
  corpo.innerHTML = html; el.classList.toggle('largo', !!largo);
  el.classList.remove('hidden'); el.setAttribute('aria-hidden', 'false'); $('painelFundo').classList.remove('hidden');
  requestAnimationFrame(() => el.classList.add('on'));
  D.aberto = true; document.body.classList.add('com-painel');
  aoAbrir && aoAbrir(corpo);
  setTimeout(() => (corpo.querySelector('[autofocus]') || $('painelX')).focus(), 30);
}
function fecharDom() {
  if (!D.aberto) return; const el = $('painel');
  el.classList.remove('on'); el.setAttribute('aria-hidden', 'true'); $('painelFundo').classList.add('hidden');
  D.aberto = false; document.body.classList.remove('com-painel');
  setTimeout(() => { if (!D.aberto) el.classList.add('hidden'); }, 200);
  const f = D.aoFechar; D.aoFechar = null; f && f();
  const o = D.origem; D.origem = null; if (o && document.contains(o)) o.focus({ preventScroll: true });
}
export function fecharPainel() { if (!D.aberto) return; if (D.hist && history.state?.painel) history.back(); else fecharDom(); }
export const painelAberto = () => D.aberto;
/** Fecha sem mexer no histórico (usado quando a pessoa navega para outra tela com o painel aberto). */
export function fecharPainelAoNavegar() { if (D.aberto) { D.hist = false; fecharDom(); } }
window.addEventListener('popstate', () => { if (D.aberto) { D.hist = false; fecharDom(); } });
export function prenderFoco(e, raiz) {
  if (e.key !== 'Tab') return; const f = [...raiz.querySelectorAll(FOCAVEL)].filter(x => x.offsetParent !== null); if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
}

// ---------------- confirmação (substitui confirm() nativo; acessível) ----------------
export function confirmar({ titulo, texto, ok = 'Confirmar', perigo = false }) {
  return new Promise(res => {
    const d = $('dlg'), origem = document.activeElement;
    d.innerHTML = `<div class="dlgbox" role="alertdialog" aria-modal="true" aria-labelledby="dlgT" aria-describedby="dlgD"><h2 id="dlgT">${esc(titulo)}</h2><p id="dlgD">${texto}</p>
      <div class="row end mt"><button class="btn" type="button" data-r="0">Cancelar</button><button class="btn ${perigo ? 'd' : 'p'}" type="button" data-r="1">${esc(ok)}</button></div></div>`;
    d.classList.remove('hidden');
    const fim = v => { d.classList.add('hidden'); d.innerHTML = ''; document.removeEventListener('keydown', tecla, true); origem && origem.focus && origem.focus(); res(v); };
    const tecla = e => { if (e.key === 'Escape') { e.stopPropagation(); fim(false); } else prenderFoco(e, d); };
    d.querySelectorAll('[data-r]').forEach(b => b.onclick = () => fim(b.dataset.r === '1'));
    document.addEventListener('keydown', tecla, true);
    d.querySelector('[data-r="0"]').focus();
  });
}

// ---------------- central de comandos (Ctrl/Cmd + K) ----------------
const P = { itens: [], filtrados: [], sel: 0, origem: null, provedor: null };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function configurarComandos(provedor) { P.provedor = provedor; }
export function abrirComandos() {
  const d = $('cmd'); P.origem = document.activeElement; P.itens = P.provedor ? P.provedor() : [];
  d.classList.remove('hidden'); $('cmdQ').value = ''; filtrar(''); $('cmdQ').focus();
}
export function fecharComandos() { $('cmd').classList.add('hidden'); const o = P.origem; P.origem = null; if (o && document.contains(o)) o.focus(); }
function filtrar(q) {
  const n = norm(q).trim(), rec = JSON.parse(sessionStorage.getItem('coach:cmd:rec') || '[]');
  P.filtrados = (n ? P.itens.filter(i => norm(i.t + ' ' + (i.d || '') + ' ' + (i.k || '')).includes(n)) : P.itens.filter(i => i.grupo !== 'Leads' && i.grupo !== 'SDRs'))
    .sort((a, b) => (n ? 0 : (rec.indexOf(b.id) > -1 ? 1 : 0) - (rec.indexOf(a.id) > -1 ? 1 : 0)));
  if (!n && rec.length) { const r = rec.map(id => P.itens.find(i => i.id === id)).filter(Boolean).map(i => ({ ...i, grupo: 'Recentes' })); P.filtrados = [...r, ...P.filtrados.filter(i => !rec.includes(i.id))]; }
  P.filtrados = P.filtrados.slice(0, 60); P.sel = 0; desenhar();
}
function desenhar() {
  const L = $('cmdL'); let grupo = '';
  L.innerHTML = P.filtrados.length ? P.filtrados.map((i, j) => { const h = i.grupo !== grupo ? `<li class="cg" role="presentation">${esc(grupo = i.grupo)}</li>` : '';
    return h + `<li role="option" id="cmd-${j}" aria-selected="${j === P.sel}" class="${j === P.sel ? 'on' : ''}" data-j="${j}"><span>${esc(i.t)}</span>${i.d ? `<small>${esc(i.d)}</small>` : ''}</li>`; }).join('')
    : '<li class="cvazio">Nada encontrado. Tente o nome do lead, da empresa ou de uma ferramenta.</li>';
  $('cmdQ').setAttribute('aria-activedescendant', P.filtrados.length ? 'cmd-' + P.sel : '');
  const on = L.querySelector('.on'); on && on.scrollIntoView({ block: 'nearest' });
}
function executar(j) {
  const i = P.filtrados[j]; if (!i) return;
  const rec = JSON.parse(sessionStorage.getItem('coach:cmd:rec') || '[]').filter(x => x !== i.id);
  if (i.grupo !== 'Leads') { rec.unshift(i.id); sessionStorage.setItem('coach:cmd:rec', JSON.stringify(rec.slice(0, 5))); } // não guarda dados de lead
  fecharComandos(); setTimeout(() => i.fazer(), 0);
}
export function iniciarComandos() {
  $('cmdQ').addEventListener('input', e => filtrar(e.target.value));
  $('cmdQ').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); P.sel = Math.min(P.filtrados.length - 1, P.sel + 1); desenhar(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); P.sel = Math.max(0, P.sel - 1); desenhar(); }
    else if (e.key === 'Enter') { e.preventDefault(); executar(P.sel); }
    else if (e.key === 'Escape') { e.preventDefault(); fecharComandos(); }
    else if (e.key === 'Tab') e.preventDefault();
  });
  $('cmdL').addEventListener('click', e => { const li = e.target.closest('[data-j]'); if (li) executar(+li.dataset.j); });
  $('cmd').addEventListener('click', e => { if (e.target.id === 'cmd') fecharComandos(); });
  document.addEventListener('keydown', e => {
    const k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'k') {
      if (!$('cmd').classList.contains('hidden')) { e.preventDefault(); fecharComandos(); return; }
      if (digitando(e.target)) return; // não dispara enquanto a pessoa digita num campo
      e.preventDefault(); abrirComandos(); return;
    }
    if (e.key === 'Escape' && D.aberto && $('cmd').classList.contains('hidden') && $('dlg').classList.contains('hidden')) { e.preventDefault(); fecharPainel(); }
    if (D.aberto && e.key === 'Tab' && $('dlg').classList.contains('hidden')) prenderFoco(e, $('painel'));
  });
  $('painelX').onclick = fecharPainel; $('painelFundo').onclick = fecharPainel;
}
