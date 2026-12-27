// Descoberta automática de portfólios empresariais, contas, páginas e Instagram.
import { graph, graphAll, explicarErro } from './meta.js';

const AD_FIELDS = 'id,account_id,name,account_status,currency,timezone_name,business{id,name}';
const PAGE_FIELDS = 'id,name,picture{url},instagram_business_account{id,username,name,profile_picture_url,followers_count}';
const PAGE_FIELDS_BASE = 'id,name,picture{url}';

// Sem permissões de Instagram a Meta pode recusar o campo do perfil vinculado: tenta de novo sem ele.
function paginas_(path, token, extra = '') {
  return graphAll(path, { fields: PAGE_FIELDS + extra }, token)
    .catch(() => graphAll(path, { fields: PAGE_FIELDS_BASE + extra }, token));
}

const STATUS_CONTA = {
  1: 'Ativa', 2: 'Desativada', 3: 'Pendência de pagamento', 7: 'Em análise de risco',
  8: 'Pendente de liquidação', 9: 'Em período de carência', 100: 'Encerramento pendente',
  101: 'Encerrada', 201: 'Ativa (qualquer)', 202: 'Encerrada (qualquer)',
};

const TAREFAS = {
  MANAGE: 'Gerenciar', ADVERTISE: 'Anunciar', ANALYZE: 'Analisar', DRAFT: 'Rascunho',
  CREATE_CONTENT: 'Criar conteúdo', MODERATE: 'Moderar', MESSAGING: 'Mensagens', AGGREGATE: 'Agregar',
  VIEW_MONETIZATION_INSIGHTS: 'Ver monetização', PROFILE_PLUS_FULL_CONTROL: 'Controle total',
};

function traduzTarefas(t) {
  if (!Array.isArray(t) || !t.length) return null;
  return t.map((x) => TAREFAS[x] || x);
}

async function tentar(lista, recurso, permissao, fn) {
  try {
    return await fn();
  } catch (e) {
    lista.push({ recurso, ...explicarErro(e, permissao) });
    return null;
  }
}

function normConta(a, origem, businessId) {
  return {
    id: a.id,
    accountId: a.account_id,
    nome: a.name,
    status: STATUS_CONTA[a.account_status] || `Código ${a.account_status}`,
    moeda: a.currency,
    fuso: a.timezone_name,
    proprietario: a.business ? { id: a.business.id, nome: a.business.name } : null,
    origens: [{ tipo: origem, businessId: businessId || null }],
    acesso: traduzTarefas(a.user_tasks),
  };
}

function normPagina(p, origem, businessId) {
  const ig = p.instagram_business_account;
  return {
    id: p.id,
    nome: p.name,
    foto: p.picture?.data?.url || null,
    instagramId: ig?.id || null,
    origens: [{ tipo: origem, businessId: businessId || null }],
    acesso: traduzTarefas(p.tasks),
    _ig: ig || null,
  };
}

function mesclar(mapa, item) {
  const ex = mapa.get(item.id);
  if (!ex) { mapa.set(item.id, item); return; }
  for (const o of item.origens) {
    if (!ex.origens.some((x) => x.tipo === o.tipo && x.businessId === o.businessId)) ex.origens.push(o);
  }
  if (!ex.acesso && item.acesso) ex.acesso = item.acesso;
  if (!ex._ig && item._ig) { ex._ig = item._ig; ex.instagramId = item._ig.id; }
}

export async function descobrir(token) {
  const erros = [];
  const contas = new Map();
  const paginas = new Map();
  const instagrams = new Map();
  const portfolios = [];

  const me = await graph('me', { fields: 'id,name' }, token);
  const perms = await tentar(erros, 'Permissões concedidas', null, () => graphAll('me/permissions', {}, token));
  const permissoes = {
    concedidas: (perms || []).filter((p) => p.status === 'granted').map((p) => p.permission),
    recusadas: (perms || []).filter((p) => p.status !== 'granted').map((p) => p.permission),
  };

  // 1) Portfólios empresariais (Business Managers) em que o usuário tem função.
  let businesses = await tentar(erros, 'Portfólios empresariais (me/businesses)', 'business_management', () =>
    graphAll('me/businesses', { fields: 'id,name,profile_picture_uri,verification_status,created_time,permitted_tasks' }, token)
      .catch(() => graphAll('me/businesses', { fields: 'id,name,profile_picture_uri,verification_status,created_time' }, token)));
  businesses = businesses || [];

  for (const b of businesses) {
    const port = {
      id: b.id,
      nome: b.name,
      logo: b.profile_picture_uri || null,
      verificacao: b.verification_status || null,
      acesso: traduzTarefas(b.permitted_tasks),
      contas: [], paginas: [], instagrams: [], negociosFilhos: [], errosAtivos: [],
    };
    const errosB = port.errosAtivos;

    const owned = await tentar(errosB, 'Contas de anúncios próprias', 'business_management, ads_read', () =>
      graphAll(`${b.id}/owned_ad_accounts`, { fields: AD_FIELDS }, token));
    const client = await tentar(errosB, 'Contas de anúncios de clientes/compartilhadas', 'business_management, ads_read', () =>
      graphAll(`${b.id}/client_ad_accounts`, { fields: AD_FIELDS }, token));
    for (const a of owned || []) { mesclar(contas, normConta(a, 'propria', b.id)); port.contas.push({ id: a.id, origem: 'propria' }); }
    for (const a of client || []) { mesclar(contas, normConta(a, 'cliente', b.id)); port.contas.push({ id: a.id, origem: 'cliente' }); }

    const op = await tentar(errosB, 'Páginas próprias', 'business_management, pages_show_list', () =>
      paginas_(`${b.id}/owned_pages`, token));
    const cp = await tentar(errosB, 'Páginas de clientes/compartilhadas', 'business_management, pages_show_list', () =>
      paginas_(`${b.id}/client_pages`, token));
    for (const p of op || []) { mesclar(paginas, normPagina(p, 'propria', b.id)); port.paginas.push({ id: p.id, origem: 'propria' }); }
    for (const p of cp || []) { mesclar(paginas, normPagina(p, 'cliente', b.id)); port.paginas.push({ id: p.id, origem: 'cliente' }); }

    const igs = await tentar(errosB, 'Contas do Instagram do portfólio', 'business_management, instagram_basic', () =>
      graphAll(`${b.id}/instagram_accounts`, { fields: 'id,username,profile_pic' }, token));
    for (const ig of igs || []) {
      if (!instagrams.has(ig.id)) instagrams.set(ig.id, { id: ig.id, usuario: ig.username, foto: ig.profile_pic || null, origens: [] });
      instagrams.get(ig.id).origens.push({ tipo: 'portfolio', businessId: b.id });
      port.instagrams.push({ id: ig.id });
    }

    const filhos = await tentar(errosB, 'Portfólios vinculados (agência)', 'business_management', () =>
      graphAll(`${b.id}/owned_businesses`, { fields: 'id,name' }, token));
    port.negociosFilhos = (filhos || []).map((x) => ({ id: x.id, nome: x.name }));
    portfolios.push(port);
  }

  // 2) Contas de anúncios acessadas diretamente pelo usuário (inclui contas fora de portfólios).
  const diretas = await tentar(erros, 'Contas de anúncios do usuário (me/adaccounts)', 'ads_read', () =>
    graphAll('me/adaccounts', { fields: `${AD_FIELDS},user_tasks` }, token)
      .catch(() => graphAll('me/adaccounts', { fields: AD_FIELDS }, token)));
  for (const a of diretas || []) mesclar(contas, normConta(a, 'usuario', a.business?.id));

  // 3) Páginas acessadas diretamente pelo usuário (com o nível de acesso "tasks").
  const pgs = await tentar(erros, 'Páginas do usuário (me/accounts)', 'pages_show_list', () =>
    paginas_('me/accounts', token, ',tasks'));
  for (const p of pgs || []) mesclar(paginas, normPagina(p, 'usuario', null));

  // 4) Instagram profissional ligado às páginas.
  for (const p of paginas.values()) {
    if (p._ig) {
      const ig = p._ig;
      const ex = instagrams.get(ig.id) || { id: ig.id, origens: [] };
      Object.assign(ex, {
        usuario: ig.username || ex.usuario, nome: ig.name || ex.nome,
        foto: ig.profile_picture_url || ex.foto || null,
        seguidores: ig.followers_count ?? ex.seguidores ?? null,
        paginaId: p.id, paginaNome: p.nome,
      });
      ex.origens.push({ tipo: 'pagina', businessId: null, paginaId: p.id });
      instagrams.set(ig.id, ex);
    }
    delete p._ig;
  }

  // 5) Contas não associadas a nenhum portfólio acessível.
  for (const c of contas.values()) {
    const bids = new Set(c.origens.map((o) => o.businessId).filter(Boolean));
    c.compartilhada = c.origens.some((o) => o.tipo === 'cliente') || bids.size > 1;
    if (c.proprietario && !portfolios.some((p) => p.id === c.proprietario.id)) {
      c.proprietarioForaDoAcesso = true;
    }
  }

  // Contas visíveis via me/adaccounts cujo BM não apareceu em me/businesses.
  const bmsExtras = new Map();
  for (const c of contas.values()) {
    if (c.proprietario && c.proprietarioForaDoAcesso) {
      if (!bmsExtras.has(c.proprietario.id)) bmsExtras.set(c.proprietario.id, { ...c.proprietario, contas: [] });
      bmsExtras.get(c.proprietario.id).contas.push(c.id);
    }
  }

  if (!permissoes.concedidas.includes('business_management')) {
    erros.push({
      recurso: 'Descoberta de portfólios', codigo: null,
      motivo: 'A permissão business_management não foi concedida; portfólios empresariais não podem ser listados.',
      detalheMeta: null, permissaoNecessaria: 'business_management',
    });
  }

  return {
    atualizadoEm: new Date().toISOString(),
    usuario: { id: me.id, nome: me.name },
    permissoes,
    portfolios,
    portfoliosSemAcessoDireto: [...bmsExtras.values()],
    contas: [...contas.values()],
    paginas: [...paginas.values()],
    instagrams: [...instagrams.values()],
    erros,
  };
}
