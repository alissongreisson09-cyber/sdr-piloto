// Coach-SDR 2.0 · estatística simples e honesta (sem bibliotecas): frequências suavizadas, intervalos,
// ranking heurístico × probabilidade calibrada (validação temporal), receita esperada e discagem paralela.

/** Intervalo de Wilson 95% para x sucessos em n. */
export function wilson(x, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = x / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}

/** Taxa suavizada: puxa para a taxa base p0 com força a (pseudo-tentativas). */
export function suav(x, n, p0, a = 20) {
  const p = (x + a * p0) / (n + a);
  // intervalo aproximado pela Beta posterior (normal), limitado a [0,1]
  const A = x + a * p0, B = n - x + a * (1 - p0), v = (A * B) / ((A + B) ** 2 * (A + B + 1));
  const s = Math.sqrt(v) * 1.96;
  return { p, lo: Math.max(0, p - s), hi: Math.min(1, p + s), n, x };
}

export const faixaIdade = d => d == null ? 'sem data' : d < 15 ? 'até 14 dias' : d < 60 ? '15–59 dias' : d < 180 ? '60–179 dias' : '180+ dias';
export const faixaHora = h => `${String(h).padStart(2, '0')}h`;
const horaSP = iso => Number(new Date(iso).toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false })) % 24;
const diaSP = iso => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).replace('.', '');
export { horaSP, diaSP };

/** Agrupa tentativas por uma chave e devolve taxas de conexão humana (bruta e suavizada). */
export function porFator(T, chave, p0) {
  const g = new Map();
  for (const t of T) { const k = chave(t); if (k == null) continue; const o = g.get(k) || { x: 0, n: 0 }; o.n++; if (t.resultado === 'humano') o.x++; g.set(k, o); }
  return [...g.entries()].map(([k, o]) => ({ k, ...suav(o.x, o.n, p0), bruta: o.x / o.n, ic: wilson(o.x, o.n) }));
}

/** Modelo de conexão: produto de ajustes por hora, origem e idade da base sobre a taxa agregada. */
export function modeloConexao(T) {
  const n = T.length, x = T.filter(t => t.resultado === 'humano').length;
  const p0 = n ? x / n : 0.06; // 6% só quando não há nada, e a tela avisa
  const mk = f => new Map(porFator(T, f, p0).map(r => [r.k, r]));
  const H = mk(t => horaSP(t.quando)), O = mk(t => t.origem || '—'), I = mk(t => faixaIdade(t.idade_base_dias));
  function prever({ hora, origem, idade }) {
    const fs = [H.get(hora), O.get(origem || '—'), I.get(faixaIdade(idade))];
    let p = p0, nMin = Infinity, usados = [];
    for (const f of fs) if (f && p0 > 0) { p *= f.p / p0; nMin = Math.min(nMin, f.n); usados.push(f); }
    p = Math.min(0.95, Math.max(0.001, p));
    const semHist = !usados.length;
    const nRef = semHist ? n : nMin;
    const ic = semHist ? wilson(x, n) : [Math.max(0, p - 1.96 * Math.sqrt(p * (1 - p) / Math.max(1, nRef))), Math.min(1, p + 1.96 * Math.sqrt(p * (1 - p) / Math.max(1, nRef)))];
    return { p, lo: ic[0], hi: ic[1], nRef, semHist, p0 };
  }
  return { p0, n, x, H, O, I, prever, semDados: !n };
}

/** Validação temporal: treina nos 80% mais antigos, mede nos 20% mais recentes (sem vazar futuro). */
export function validar(T) {
  if (T.length < 200) return { ok: false, motivo: `Amostra pequena (${T.length} tentativas; mínimo 200 para medir calibração).` };
  const S = [...T].sort((a, b) => new Date(a.quando) - new Date(b.quando));
  const corte = Math.floor(S.length * 0.8), treino = S.slice(0, corte), teste = S.slice(corte);
  const m = modeloConexao(treino);
  let brier = 0, brierBase = 0; const bins = Array.from({ length: 5 }, () => ({ s: 0, y: 0, n: 0 }));
  for (const t of teste) {
    const p = m.prever({ hora: horaSP(t.quando), origem: t.origem, idade: t.idade_base_dias }).p, y = t.resultado === 'humano' ? 1 : 0;
    brier += (p - y) ** 2; brierBase += (m.p0 - y) ** 2;
    const b = bins[Math.min(4, Math.floor(p / 0.06))]; b.s += p; b.y += y; b.n++;
  }
  brier /= teste.length; brierBase /= teste.length;
  const melhora = 1 - brier / brierBase;
  return { ok: true, nTreino: treino.length, nTeste: teste.length, brier, brierBase, melhora, calibrado: melhora > 0.02 && bins.every(b => b.n < 30 || Math.abs(b.s / b.n - b.y / b.n) < 0.05),
    bins: bins.map((b, i) => ({ ...b, i })).filter(b => b.n).map(b => ({ faixa: `${b.i * 6}–${b.i === 4 ? 100 : (b.i + 1) * 6}%`, previsto: b.s / b.n, real: b.y / b.n, n: b.n })) };
}

/** Taxas condicionais do funil (suavizadas) para receita esperada. */
export function taxasFunil(T) {
  const C = T.filter(t => t.resultado === 'humano'), S = C.filter(t => t.sal), V = S.filter(t => t.venda === true);
  const receitas = V.map(t => Number(t.receita)).filter(x => x > 0);
  return {
    pC: suav(C.length, T.length, 0.06, 5), pS: suav(S.length, C.length, 0.15, 5), pV: suav(V.length, S.length, 0.15, 5),
    eT: receitas.length ? receitas.reduce((a, b) => a + b, 0) / receitas.length : null, nV: receitas.length
  };
}
export const er = (pC, pS, pV, eT) => pC * pS * pV * eT;
/** Discagem paralela sob independência: P(≥1) e P(≥2) conexões em n linhas. */
export function paralela(p, n) {
  const p0 = (1 - p) ** n, p1 = n * p * (1 - p) ** (n - 1);
  return { pelomenos1: 1 - p0, doisOuMais: Math.max(0, 1 - p0 - p1), esperado: n * p };
}

// ---------- CSV ----------
export function lerCSV(txt) {
  txt = String(txt || '').replace(/^\uFEFF/, '').trim(); if (!txt) return [];
  const primeira = txt.split(/\r?\n/)[0];
  const sep = (primeira.match(/;/g) || []).length > (primeira.match(/,/g) || []).length ? ';' : (primeira.includes('\t') ? '\t' : ',');
  const linhas = []; let campo = '', linha = [], aspas = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (aspas) { if (c === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += c; }
    else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
    else campo += c;
  }
  linha.push(campo); linhas.push(linha);
  const norm = s => String(s).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const cab = linhas.shift().map(norm);
  return linhas.filter(l => l.some(x => String(x).trim())).map(l => Object.fromEntries(cab.map((k, i) => [k, String(l[i] ?? '').trim()])));
}
export function baixarCSV(nome, linhas) {
  const cab = Object.keys(linhas[0]);
  const q = v => /[;"\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  const txt = '\uFEFF' + [cab.join(';'), ...linhas.map(l => cab.map(k => q(l[k] ?? '')).join(';'))].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export const sim = v => /^(1|s|sim|true|x|yes|y|verdadeiro)$/i.test(String(v || '').trim());
export const telNorm = t => { let d = String(t || "").replace(/\D/g, "").replace(/^0+/, ""); if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2); return d; }; // mesma regra de coach_tel_norm (SQL) e lib/importacao.js
