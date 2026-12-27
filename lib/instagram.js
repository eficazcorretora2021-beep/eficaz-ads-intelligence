// Métricas do perfil profissional do Instagram (Instagram Graph API via Facebook Login).
import { graph, explicarErro } from './meta.js';

function janelas(since, until) {
  // A API aceita intervalos de até 30 dias por chamada.
  const out = [];
  let a = new Date(`${since}T03:00:00Z`);
  const fim = new Date(`${until}T03:00:00Z`);
  fim.setUTCDate(fim.getUTCDate() + 1);
  while (a < fim) {
    const b = new Date(Math.min(a.getTime() + 30 * 86400000, fim.getTime()));
    out.push([Math.floor(a.getTime() / 1000), Math.floor(b.getTime() / 1000)]);
    a = b;
  }
  return out;
}

async function metricaTotal(igId, metric, range, token, breakdown) {
  let total = 0;
  const partes = janelas(range.since, range.until);
  for (const [s, u] of partes) {
    const j = await graph(`${igId}/insights`, {
      metric, period: 'day', metric_type: 'total_value', since: s, until: u, breakdown,
    }, token);
    const d = (j.data || [])[0];
    if (!d) continue;
    if (breakdown) {
      const res = d.total_value?.breakdowns?.[0]?.results || [];
      total += res.filter((r) => (r.dimension_values || []).includes('FOLLOWER')).reduce((x, r) => x + Number(r.value || 0), 0);
    } else total += Number(d.total_value?.value || 0);
  }
  return { valor: total, somadoEmJanelas: partes.length > 1 };
}

export async function metricasInstagram(igId, range, token) {
  const indisponivel = {};
  const out = { id: igId, usuario: null, seguidoresAtuais: null, novosSeguidores: null, crescimentoPercentual: null,
    visitasPerfil: null, alcance: null, visualizacoes: null, interacoes: null, contasEngajadas: null, indisponivel };
  try {
    const p = await graph(igId, { fields: 'username,name,followers_count,media_count,profile_picture_url' }, token);
    out.usuario = p.username; out.nome = p.name; out.foto = p.profile_picture_url || null;
    out.seguidoresAtuais = p.followers_count ?? null; out.publicacoes = p.media_count ?? null;
  } catch (e) {
    indisponivel.perfil = explicarErro(e, 'instagram_basic');
    return out;
  }
  const tarefas = [
    ['visitasPerfil', 'profile_views'],
    ['alcance', 'reach'],
    ['visualizacoes', 'views'],
    ['interacoes', 'total_interactions'],
    ['contasEngajadas', 'accounts_engaged'],
  ];
  await Promise.all(tarefas.map(async ([k, metric]) => {
    try {
      const r = await metricaTotal(igId, metric, range, token);
      out[k] = r.valor;
      if (r.somadoEmJanelas && ['alcance', 'contasEngajadas'].includes(k)) out[`${k}Somado`] = true;
    } catch (e) {
      indisponivel[k] = explicarErro(e, 'instagram_manage_insights');
    }
  }));
  try {
    const r = await metricaTotal(igId, 'follows_and_unfollows', range, token, 'follow_type');
    out.novosSeguidores = r.valor;
    out.fonteSeguidores = 'api';
  } catch (e) {
    indisponivel.novosSeguidores = { ...explicarErro(e, 'instagram_manage_insights'),
      observacao: 'A Meta não retorna este dado para perfis com menos de 100 seguidores.' };
  }
  if (out.novosSeguidores !== null && out.seguidoresAtuais) {
    const base = out.seguidoresAtuais - out.novosSeguidores;
    out.seguidoresInicio = base;
    out.crescimentoPercentual = base > 0 ? (out.novosSeguidores / base) * 100 : null;
  }
  return out;
}
