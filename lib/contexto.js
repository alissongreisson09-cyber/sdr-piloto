// Coach-SDR 2.0 · continuidade: guarda o contexto de cada módulo (filtros, rolagem, rascunhos)
// e a última sessão de trabalho ("Continuar de onde parei"). Isolado por usuário e empresa.
let chaveBase = 'coach';
export function configurarContexto(userId, empresaId) { chaveBase = `coach:${userId || 'anon'}:${empresaId || '-'}`; }
const lerJ = (st, k, pad) => { try { return JSON.parse(st.getItem(k)) ?? pad; } catch { return pad; } };

// contexto por módulo: durante a sessão do navegador (sessionStorage)
export const ctx = {
  ler: (mod) => lerJ(sessionStorage, `${chaveBase}:ctx:${mod}`, {}),
  salvar: (mod, parcial) => { const k = `${chaveBase}:ctx:${mod}`; try { sessionStorage.setItem(k, JSON.stringify({ ...lerJ(sessionStorage, k, {}), ...parcial })); } catch { /* cota cheia: segue sem guardar */ } },
  limpar: (mod) => sessionStorage.removeItem(`${chaveBase}:ctx:${mod}`)
};

// campos com data-persist="nome" dentro da tela: salvam ao digitar e voltam ao reabrir o módulo
export function persistirCampos(raiz, mod) {
  const c = ctx.ler(mod).campos || {};
  raiz.querySelectorAll('[data-persist]').forEach(el => {
    const k = el.dataset.persist;
    if (k in c) { if (el.type === 'checkbox') el.checked = !!c[k]; else el.value = c[k]; }
    const salva = () => { const atual = ctx.ler(mod).campos || {}; atual[k] = el.type === 'checkbox' ? el.checked : el.value; ctx.salvar(mod, { campos: atual }); };
    el.addEventListener('input', salva); el.addEventListener('change', salva);
  });
}

// área → última rota visitada (alternar Minha operação ⇄ Gestão volta exatamente onde estava)
export const ultimaRota = {
  ler: area => lerJ(sessionStorage, `${chaveBase}:area:${area}`, null),
  salvar: (area, rota) => sessionStorage.setItem(`${chaveBase}:area:${area}`, JSON.stringify(rota))
};
export const areaAtual = {
  ler: () => lerJ(localStorage, `${chaveBase}:area`, null),
  salvar: a => localStorage.setItem(`${chaveBase}:area`, JSON.stringify(a))
};

// última sessão de trabalho (persistente): { modo: 'copiloto'|'discagem'|'ambos', lista, quando }
export const sessao = {
  ler: () => { const s = lerJ(localStorage, `${chaveBase}:sessao`, null); return s && Date.now() - s.quando < 7 * 864e5 ? s : null; },
  salvar: s => localStorage.setItem(`${chaveBase}:sessao`, JSON.stringify({ ...(lerJ(localStorage, `${chaveBase}:sessao`, {}) || {}), ...s, quando: Date.now() })),
  limpar: () => localStorage.removeItem(`${chaveBase}:sessao`)
};
// preferência de modo de trabalho (salva só quando a pessoa pede)
export const preferencia = {
  ler: () => lerJ(localStorage, `${chaveBase}:pref`, null),
  salvar: modo => localStorage.setItem(`${chaveBase}:pref`, JSON.stringify(modo)),
  limpar: () => localStorage.removeItem(`${chaveBase}:pref`)
};
export const barraRecolhida = {
  ler: () => localStorage.getItem('coach:barra:recolhida') === '1',
  salvar: v => localStorage.setItem('coach:barra:recolhida', v ? '1' : '0')
};
export function haQuanto(ms) {
  const m = Math.round((Date.now() - ms) / 6e4);
  return m < 1 ? 'agora há pouco' : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} dia(s)`;
}
