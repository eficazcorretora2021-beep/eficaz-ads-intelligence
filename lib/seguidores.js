// Histórico próprio de seguidores do Instagram.
// A Meta não libera "novos seguidores" sem a permissão instagram_manage_insights, então o sistema
// grava o número de seguidores (followers_count) de cada perfil uma vez por dia e calcula a
// variação a partir desses registros reais. Nada é estimado: sem registro, o dado fica indisponível.
import { getJSON, putJSON } from './store.js';
import { graph } from './meta.js';
import { TZ } from './metrics.js';

const caminho = (igId) => `seguidores/${igId}.json`;
const fDia = (d) => d.split('-').reverse().join('/');

export function hojeSP(agora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
}

function diaAnterior(dia) {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function lerSeguidores(igId) {
  return (await getJSON(caminho(igId))) || { inicio: null, dias: {} };
}

// Grava o valor do dia (o último valor lido no dia prevalece = fechamento do dia).
export async function registrarSeguidores(igId, valor, { usuario, agora } = {}) {
  if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) return null;
  const dia = hojeSP(agora);
  const h = await lerSeguidores(igId);
  const v = Number(valor);
  if (h.dias[dia] === v) return h;
  h.dias[dia] = v;
  if (!h.inicio || dia < h.inicio) h.inicio = dia;
  if (usuario) h.usuario = usuario;
  h.atualizadoEm = new Date().toISOString();
  await putJSON(caminho(igId), h);
  return h;
}

// Saldo de seguidores no período = seguidores no fim do último dia − seguidores no fim do dia anterior ao início.
export function variacaoPeriodo(h, range, hoje = hojeSP()) {
  const desde = h?.inicio || null;
  const base = diaAnterior(range.since);
  const fimDia = range.until > hoje ? hoje : range.until;
  const vBase = h?.dias?.[base];
  const vFim = h?.dias?.[fimDia];
  if (vBase === undefined || vFim === undefined) {
    let motivo;
    if (!desde) motivo = 'O sistema ainda não gravou nenhum registro de seguidores deste perfil. O primeiro registro é feito na próxima atualização do painel ou na gravação diária automática.';
    else if (vBase === undefined) motivo = `O sistema grava os seguidores desde ${fDia(desde)}. Para calcular este período é preciso o registro de ${fDia(base)} (dia anterior ao início), que não existe.`;
    else motivo = `Não há registro de seguidores em ${fDia(fimDia)} (último dia do período).`;
    return { disponivel: false, desde, motivo };
  }
  const novos = vFim - vBase;
  return {
    disponivel: true, desde, novos, seguidoresInicio: vBase, seguidoresFim: vFim,
    crescimentoPercentual: vBase > 0 ? (novos / vBase) * 100 : null,
  };
}

// Gravação diária automática (Vercel Cron) para todos os perfis vinculados às empresas.
export async function gravarTodos(igIds, token) {
  const out = [];
  for (const id of igIds) {
    try {
      const p = await graph(id, { fields: 'username,followers_count' }, token);
      await registrarSeguidores(id, p.followers_count, { usuario: p.username });
      out.push({ id, usuario: p.username, seguidores: p.followers_count ?? null });
    } catch (e) {
      out.push({ id, erro: e.message });
    }
  }
  return out;
}
