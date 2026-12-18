// Coach-SDR 2.0 · papéis, áreas de trabalho e rotas.
// IMPORTANTE: isto só organiza a interface. A autorização de verdade está no servidor
// (RLS + funções SECURITY DEFINER em supabase/migracao-papeis.sql). Esconder um menu aqui
// nunca é a única barreira: se alguém forçar a rota, o banco devolve só o que o papel permite.

export const PAPEIS = { sdr: 'SDR', gestor: 'Gestor', admin: 'Administrador' };
export const normPapel = p => { const x = String(p || '').toLowerCase().trim(); return x === 'admin' || x === 'administrador' ? 'admin' : x === 'gestor' ? 'gestor' : 'sdr'; };

// Área = modo de trabalho (separado do papel). Gestor alterna entre "Minha operação" e "Gestão da equipe".
export const AREAS = { op: 'Minha operação', gestao: 'Gestão da equipe', admin: 'Administração' };
export const AREAS_DO_PAPEL = { sdr: ['op'], gestor: ['op', 'gestao'], admin: ['op', 'gestao', 'admin'] };
export const INICIO_DA_AREA = { op: 'inicio', gestao: 'equipe-inicio', admin: 'admin' };

const TODOS = ['sdr', 'gestor', 'admin'], GESTAO = ['gestor', 'admin'], ADMIN = ['admin'];

// k = rota (hash) · area · papeis · t = título · sub = subtítulo · href = abre outra página · tag = selo
export const ROTAS = [
  { k: 'inicio', area: 'op', papeis: TODOS, t: 'Início', sub: 'O que fazer agora, onde você parou e como está seu dia.' },
  { k: 'copiloto', area: 'op', papeis: TODOS, t: 'Copiloto IA', sub: 'Orientação durante a ligação. Funciona sem leads, sem fila e sem o discador.' },
  { k: 'discador', area: 'op', papeis: TODOS, t: 'Discagem Infinita', tag: 'Piloto', sub: 'Escolha a lista que recebeu e disque. Sem IA: não transcreve nem gera custo de IA.' },
  { k: 'fila', area: 'op', papeis: TODOS, t: 'Meus leads', sub: 'Leads atribuídos a você, na ordem de maior chance de atendimento agora.' },
  { k: 'radar', area: 'op', papeis: TODOS, t: 'Radar', sub: 'Briefing do lead com evidências: URL, data, trecho e confiança. Fato separado de hipótese.' },
  { k: 'recovery', area: 'op', papeis: TODOS, t: 'Recovery', sub: 'Perdidos, no-shows e sem resposta: dor em aberto, impedimento e como retomar.' },
  { k: 'academy', area: 'op', papeis: TODOS, t: 'Academy', sub: 'Roleplay por voz com comprador simulado, montado a partir dos seus erros reais.' },
  { k: 'evolucao', area: 'op', papeis: TODOS, t: 'Minha evolução', sub: 'Seu funil, horários e origens, sempre com o tamanho da amostra.' },
  { k: 'ligacoes', area: 'op', papeis: TODOS, t: 'Ligações e feedbacks', href: 'painel.html', sub: 'Abre o Painel de ligações (feedbacks do Copiloto).' },

  { k: 'equipe-inicio', area: 'gestao', papeis: GESTAO, t: 'Visão da equipe', sub: 'Quem está bem, quem precisa de ajuda e qual decisão tomar agora.' },
  { k: 'base', area: 'gestao', papeis: GESTAO, t: 'Leads e distribuição', sub: 'Toda a base da empresa por lista e responsável. Redistribua em massa.' },
  { k: 'importar', area: 'gestao', papeis: GESTAO, t: 'Importar lista', sub: 'Importar, validar, distribuir e confirmar: em 4 etapas.' },
  { k: 'equipe', area: 'gestao', papeis: GESTAO, t: 'Time e convites', sub: 'Convide por e-mail com o papel certo, altere papéis e remova pessoas.' },
  { k: 'performance', area: 'gestao', papeis: GESTAO, t: 'Performance', sub: 'Funil por SDR, origem, horário e idade da base, sempre com o tamanho da amostra.' },
  { k: 'revenue', area: 'gestao', papeis: GESTAO, t: 'Revenue', sub: 'Receita esperada por tentativa e discagem paralela, separando heurística de probabilidade calibrada.' },
  { k: 'regras', area: 'gestao', papeis: GESTAO, t: 'Critérios, regras e metas', sub: 'Critérios de qualificação, regras de contato, metas diárias e opt-out.' },
  { k: 'ligacoes-time', area: 'gestao', papeis: GESTAO, t: 'Ligações do time', href: 'painel.html', sub: 'Abre o Painel com o filtro por SDR.' },

  { k: 'admin', area: 'admin', papeis: ADMIN, t: 'Visão do administrador', sub: 'Configuração da organização, infraestrutura e progresso real.' },
  { k: 'permissoes', area: 'admin', papeis: ADMIN, t: 'Papéis e permissões', sub: 'O que cada papel acessa. A regra vale no servidor, não só na tela.' },
  { k: 'uso', area: 'admin', papeis: ADMIN, t: 'Uso e limites', sub: 'Registros, cotas do plano grátis e exportação.' }
];
export const ROTA = Object.fromEntries(ROTAS.map(r => [r.k, r]));

export const podeRota = (papel, k) => !!ROTA[k] && ROTA[k].papeis.includes(normPapel(papel));
export const areasDe = papel => AREAS_DO_PAPEL[normPapel(papel)];
export const rotasDaArea = (papel, area) => ROTAS.filter(r => r.area === area && r.papeis.includes(normPapel(papel)));

// Ações (o que aparece como botão/comando). Mesma regra das políticas do banco.
export const ACOES = {
  importarLista: GESTAO, distribuirLeads: GESTAO, convidar: GESTAO, convidarAdmin: ADMIN,
  alterarPapel: GESTAO, removerMembro: GESTAO, editarRegras: GESTAO, optout: GESTAO,
  verTime: GESTAO, importarTentativas: GESTAO, verUso: ADMIN
};
export const pode = (papel, acao) => (ACOES[acao] || []).includes(normPapel(papel));
export const papeisConvidaveis = papel => ({ admin: ['sdr', 'gestor', 'admin'], gestor: ['sdr', 'gestor'], sdr: [] })[normPapel(papel)];

// Matriz exibida em "Papéis e permissões" (espelha as políticas do SQL).
export const MATRIZ = [
  ['Copiloto IA (extensão / app de PC)', 1, 1, 1],
  ['Discagem Infinita com as listas atribuídas a você', 1, 1, 1],
  ['Ver os próprios leads, ligações, feedbacks e métricas', 1, 1, 1],
  ['Radar, Recovery e Academy', 1, 1, 1],
  ['Ver leads, ligações e métricas de todo o time', 0, 1, 1],
  ['Importar listas e distribuir leads', 0, 1, 1],
  ['Convidar SDR ou gestor', 0, 1, 1],
  ['Convidar administrador / mexer em administrador', 0, 0, 1],
  ['Alterar papel e remover pessoas do time', 0, 1, 1],
  ['Critérios de qualificação, regras de contato, metas e opt-out', 0, 1, 1],
  ['Apagar ligações e tentativas de outra pessoa', 0, 0, 1],
  ['Uso, limites e configuração da organização', 0, 0, 1]
];
