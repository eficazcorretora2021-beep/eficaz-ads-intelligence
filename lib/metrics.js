// Períodos, coleta de insights e normalização de métricas.
import { graph, graphAll } from './meta.js';

export const TZ = 'America/Sao_Paulo';

function hojeBR() {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(`${s}T00:00:00Z`);
}
const fmt = (d) => d.toISOString().slice(0, 10);
const addDias = (d, n) => new Date(d.getTime() + n * 86400000);
const diasEntre = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000) + 1;

export const PRESETS = {
  hoje: 'Hoje', ontem: 'Ontem', '7d': 'Últimos 7 dias', '14d': 'Últimos 14 dias', '30d': 'Últimos 30 dias',
  este_mes: 'Este mês', mes_anterior: 'Mês anterior', '90d': 'Últimos 90 dias', personalizado: 'Período personalizado',
};

export function periodo(preset = '7d', since, until) {
  const h = hojeBR();
  let a; let b;
  switch (preset) {
    case 'hoje': a = h; b = h; break;
    case 'ontem': a = addDias(h, -1); b = a; break;
    case '14d': a = addDias(h, -14); b = addDias(h, -1); break;
    case '30d': a = addDias(h, -30); b = addDias(h, -1); break;
    case '90d': a = addDias(h, -90); b = addDias(h, -1); break;
    case 'este_mes': a = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), 1)); b = h; break;
    case 'mes_anterior': {
      a = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth() - 1, 1));
      b = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), 0));
      break;
    }
    case 'personalizado': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(since || '') || !/^\d{4}-\d{2}-\d{2}$/.test(until || '')) {
        throw Object.assign(new Error('Informe datas válidas para o período personalizado.'), { status: 400 });
      }
      a = new Date(`${since}T00:00:00Z`); b = new Date(`${until}T00:00:00Z`);
      if (b < a) [a, b] = [b, a];
      if (b > h) b = h;
      break;
    }
    default: preset = '7d'; a = addDias(h, -7); b = addDias(h, -1);
  }
  const since1 = fmt(a); const until1 = fmt(b);
  const n = diasEntre(since1, until1);
  let pa; let pb;
  if (preset === 'mes_anterior' || preset === 'este_mes') {
    // Mesmo intervalo no mês anterior.
    pa = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - 1, 1));
    pb = addDias(pa, n - 1);
    const fimMes = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 0));
    if (pb > fimMes) pb = fimMes;
  } else {
    pb = addDias(a, -1); pa = addDias(pb, -(n - 1));
  }
  return {
    preset, rotulo: PRESETS[preset], since: since1, until: until1, dias: n,
    anterior: { since: fmt(pa), until: fmt(pb), dias: diasEntre(fmt(pa), fmt(pb)) },
  };
}

const INS_FIELDS = 'spend,reach,impressions,frequency,clicks,inline_link_clicks,ctr,cpc,cpm,actions,action_values';

export async function insights(objId, range, token, { level, increment, extraFields = '', filtering } = {}) {
  const params = {
    fields: [INS_FIELDS, extraFields].filter(Boolean).join(','),
    time_range: { since: range.since, until: range.until },
    level,
    time_increment: increment,
    filtering,
    action_report_time: 'impression',
  };
  return graphAll(`${objId}/insights`, params, token, { max: 5000, recurso: `Insights ${objId}` });
}

const n = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
function acao(arr, tipos) {
  if (!Array.isArray(arr)) return 0;
  for (const t of tipos) {
    const f = arr.find((x) => x.action_type === t);
    if (f) return n(f.value);
  }
  return 0;
}
function acaoSoma(arr, tipos) {
  if (!Array.isArray(arr)) return 0;
  return arr.filter((x) => tipos.includes(x.action_type)).reduce((s, x) => s + n(x.value), 0);
}

export function normalizar(r) {
  const a = r.actions;
  const leadsDireto = acao(a, ['lead']);
  return {
    investimento: n(r.spend),
    alcance: n(r.reach),
    impressoes: n(r.impressions),
    cliques: n(r.clicks),
    cliquesLink: n(r.inline_link_clicks),
    conversas: acao(a, ['onsite_conversion.messaging_conversation_started_7d']),
    leads: leadsDireto || acaoSoma(a, ['onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_web_lead']),
    compras: acao(a, ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase']),
    valorCompras: acao(r.action_values, ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase']),
    visualizacoesVideo: acao(a, ['video_view']),
    interacoes: acao(a, ['post_engagement']),
    instalacoes: acao(a, ['omni_app_install', 'mobile_app_install']),
    visitasPerfil: null,
  };
}

const SOMAVEIS = ['investimento', 'alcance', 'impressoes', 'cliques', 'cliquesLink', 'conversas', 'leads', 'compras',
  'valorCompras', 'visualizacoesVideo', 'interacoes', 'instalacoes'];

// Soma métricas. O alcance de várias entidades não é deduplicável pela API: marcado como "somado".
export function somar(lista, { alcanceUnico = false } = {}) {
  const t = Object.fromEntries(SOMAVEIS.map((k) => [k, 0]));
  for (const m of lista) for (const k of SOMAVEIS) t[k] += n(m[k]);
  return derivar(t, { alcanceSomado: !alcanceUnico && lista.length > 1 });
}

export function derivar(m, { alcanceSomado = false } = {}) {
  const d = (a, b, mult = 1) => (b > 0 ? (a / b) * mult : null);
  return {
    ...m,
    frequencia: d(m.impressoes, m.alcance),
    ctr: d(m.cliques, m.impressoes, 100),
    ctrLink: d(m.cliquesLink, m.impressoes, 100),
    cpc: d(m.investimento, m.cliques),
    cpcLink: d(m.investimento, m.cliquesLink),
    cpm: d(m.investimento, m.impressoes, 1000),
    custoConversa: d(m.investimento, m.conversas),
    custoLead: d(m.investimento, m.leads),
    custoCompra: d(m.investimento, m.compras),
    roas: d(m.valorCompras, m.investimento),
    alcanceSomado,
  };
}

// ---------- Categoria / objetivo ----------
export const CATEGORIAS = {
  reconhecimento: 'Reconhecimento', trafego: 'Tráfego', engajamento: 'Engajamento', video: 'Visualizações de vídeo',
  mensagens: 'Mensagens', leads: 'Leads (cadastros)', vendas: 'Vendas', app: 'Promoção de app', outros: 'Outros',
};

const OBJETIVOS = {
  OUTCOME_AWARENESS: 'Reconhecimento', OUTCOME_TRAFFIC: 'Tráfego', OUTCOME_ENGAGEMENT: 'Engajamento',
  OUTCOME_LEADS: 'Leads', OUTCOME_SALES: 'Vendas', OUTCOME_APP_PROMOTION: 'Promoção de app',
  BRAND_AWARENESS: 'Reconhecimento da marca', REACH: 'Alcance', LINK_CLICKS: 'Tráfego', POST_ENGAGEMENT: 'Engajamento',
  VIDEO_VIEWS: 'Visualizações de vídeo', MESSAGES: 'Mensagens', LEAD_GENERATION: 'Geração de leads',
  CONVERSIONS: 'Conversões', PRODUCT_CATALOG_SALES: 'Vendas do catálogo', APP_INSTALLS: 'Instalações do app',
  PAGE_LIKES: 'Curtidas na página', STORE_VISITS: 'Visitas ao estabelecimento',
};
export const nomeObjetivo = (o) => OBJETIVOS[o] || o || 'Indisponível';

export function categoria(objetivo, metas = []) {
  const g = new Set(metas.filter(Boolean));
  if (g.has('CONVERSATIONS') || g.has('REPLIES') || objetivo === 'MESSAGES') return 'mensagens';
  if (g.has('LEAD_GENERATION') || g.has('QUALITY_LEAD') || g.has('QUALITY_CALL') || objetivo === 'LEAD_GENERATION') return 'leads';
  if (objetivo === 'OUTCOME_LEADS') return 'leads';
  if (objetivo === 'OUTCOME_SALES' || objetivo === 'CONVERSIONS' || objetivo === 'PRODUCT_CATALOG_SALES') return 'vendas';
  if (objetivo === 'OUTCOME_APP_PROMOTION' || objetivo === 'APP_INSTALLS') return 'app';
  if (g.has('THRUPLAY') || objetivo === 'VIDEO_VIEWS') return 'video';
  if (objetivo === 'OUTCOME_TRAFFIC' || objetivo === 'LINK_CLICKS' || g.has('LINK_CLICKS') || g.has('LANDING_PAGE_VIEWS')) return 'trafego';
  if (['OUTCOME_AWARENESS', 'BRAND_AWARENESS', 'REACH'].includes(objetivo) || g.has('REACH') || g.has('AD_RECALL_LIFT')) return 'reconhecimento';
  if (objetivo === 'OUTCOME_ENGAGEMENT' || objetivo === 'POST_ENGAGEMENT' || objetivo === 'PAGE_LIKES') return 'engajamento';
  return 'outros';
}

// Resultado principal conforme a categoria da campanha.
export function resultado(cat, m) {
  switch (cat) {
    case 'mensagens': return { nome: 'Conversas iniciadas', valor: m.conversas, custo: m.custoConversa, rotuloCusto: 'Custo por conversa' };
    case 'leads': return { nome: 'Leads', valor: m.leads, custo: m.custoLead, rotuloCusto: 'Custo por lead' };
    case 'vendas': return { nome: 'Compras', valor: m.compras, custo: m.custoCompra, rotuloCusto: 'Custo por compra' };
    case 'trafego': return { nome: 'Cliques no link', valor: m.cliquesLink, custo: m.cpcLink, rotuloCusto: 'CPC (link)' };
    case 'reconhecimento': return {
      nome: 'Alcance', valor: m.alcance, custo: m.alcance > 0 ? (m.investimento / m.alcance) * 1000 : null,
      rotuloCusto: 'Custo por mil pessoas alcançadas',
    };
    case 'video': return { nome: 'Visualizações de vídeo', valor: m.visualizacoesVideo, custo: m.visualizacoesVideo > 0 ? m.investimento / m.visualizacoesVideo : null, rotuloCusto: 'Custo por visualização' };
    case 'engajamento': return { nome: 'Interações', valor: m.interacoes, custo: m.interacoes > 0 ? m.investimento / m.interacoes : null, rotuloCusto: 'Custo por interação' };
    case 'app': return { nome: 'Instalações', valor: m.instalacoes, custo: m.instalacoes > 0 ? m.investimento / m.instalacoes : null, rotuloCusto: 'Custo por instalação' };
    default: return { nome: 'Cliques', valor: m.cliques, custo: m.cpc, rotuloCusto: 'CPC' };
  }
}

export function statusCampanha(c) {
  const eff = c.effective_status || c.status;
  if (c.stop_time && new Date(c.stop_time) < new Date()) return 'encerrada';
  if (['ARCHIVED', 'DELETED', 'COMPLETED'].includes(eff)) return 'encerrada';
  if (eff === 'ACTIVE') return 'ativa';
  if (['PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED'].includes(eff)) return 'pausada';
  if (['IN_PROCESS', 'PENDING_REVIEW', 'PREAPPROVED', 'PENDING_BILLING_INFO'].includes(eff)) return 'em_analise';
  if (['DISAPPROVED', 'WITH_ISSUES'].includes(eff)) return 'com_problemas';
  return 'pausada';
}

export async function campanhasDaConta(contaId, token) {
  const [camps, adsets] = await Promise.all([
    graphAll(`${contaId}/campaigns`, {
      fields: 'id,name,objective,status,effective_status,daily_budget,lifetime_budget,budget_remaining,start_time,stop_time,created_time,buying_type',
    }, token, { max: 3000, recurso: `Campanhas ${contaId}` }),
    graphAll(`${contaId}/adsets`, {
      fields: 'id,campaign_id,optimization_goal,daily_budget,lifetime_budget,effective_status,destination_type',
    }, token, { max: 5000, recurso: `Conjuntos ${contaId}` }).catch(() => []),
  ]);
  const porCamp = new Map();
  for (const s of adsets) {
    if (!porCamp.has(s.campaign_id)) porCamp.set(s.campaign_id, []);
    porCamp.get(s.campaign_id).push(s);
  }
  return camps.map((c) => {
    const sets = porCamp.get(c.id) || [];
    const metas = sets.map((s) => s.optimization_goal);
    let orc = null;
    if (c.daily_budget) orc = { tipo: 'diario', valor: n(c.daily_budget) / 100, nivel: 'campanha' };
    else if (c.lifetime_budget) orc = { tipo: 'total', valor: n(c.lifetime_budget) / 100, nivel: 'campanha' };
    else {
      const ativos = sets.filter((s) => s.effective_status === 'ACTIVE');
      const base = ativos.length ? ativos : sets;
      const dia = base.reduce((s, x) => s + n(x.daily_budget), 0);
      const tot = base.reduce((s, x) => s + n(x.lifetime_budget), 0);
      if (dia) orc = { tipo: 'diario', valor: dia / 100, nivel: 'conjuntos' };
      else if (tot) orc = { tipo: 'total', valor: tot / 100, nivel: 'conjuntos' };
    }
    return {
      id: c.id, nome: c.name, contaId, objetivo: c.objective, objetivoNome: nomeObjetivo(c.objective),
      categoria: categoria(c.objective, metas), metasOtimizacao: [...new Set(metas.filter(Boolean))],
      statusMeta: c.effective_status, status: statusCampanha(c), orcamento: orc,
      inicio: c.start_time || null, fim: c.stop_time || null,
    };
  });
}

export async function infoConta(contaId, token) {
  return graph(contaId, { fields: 'id,name,currency,timezone_name,account_status' }, token);
}
