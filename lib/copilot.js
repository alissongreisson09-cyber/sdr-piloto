// Versão web: só o que o Painel precisa (sem IA no navegador).
export const CHECK = [['cargo', 'Cargo'], ['faturamento', 'Faturamento'], ['dor', 'Dor']];
function agendouDe(c) { return c && typeof c.agendouManual === 'boolean' ? c.agendouManual : (c && typeof c.agendou === 'boolean' ? c.agendou : null); }
function closerText(c) {
  const a = c.anotacoes || {}, cl = c.checklist || {};
  const val = v => { const x = Array.isArray(v) ? v.filter(y => y && !/^n[aã]o mencionado$/i.test(String(y))).join('; ') : String(v || ''); return x && !/^n[aã]o mencionado$/i.test(x.trim()) ? x : 'não mencionado'; };
  const a0 = agendouDe(c), ag = typeof a0 === 'boolean' ? (a0 ? 'sim' : 'não') : 'não informado';
  return [`Resumo pro closer · ${c.titulo || 'ligação'}`,
    `Empresa/contato: ${val(a.cliente)}`,
    `Cargo: ${cl.cargo || 'não mencionado'}`,
    `Faturamento: ${cl.faturamento || 'não mencionado'}`,
    `Dor: ${cl.dor || val(a.problemas)}`,
    `Impacto: ${val(a.implicacoes)}`,
    `Combinado: ${val(a.reuniao_agendada)} (reunião com especialista agendada: ${ag})`,
    `Próximo passo: ${val(a.proximos_passos)}`].join('\n');
}
export { agendouDe, closerText };
