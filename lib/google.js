// Google Search Console: entrada com OAuth (sem senha) e leitura das buscas que mostraram o site.
// O acesso fica guardado criptografado em config/google.json. Só leitura (webmasters.readonly).
import { getJSON, putJSON } from './store.js';
import { encrypt, decrypt, sign, verify, randomId } from './security.js';

const ESCOPO = 'https://www.googleapis.com/auth/webmasters.readonly';
export const GSC_SITE = process.env.GSC_SITE || 'sc-domain:oticaeficaz.com.br';
const erro = (msg, status = 409, codigo) => Object.assign(new Error(msg), { status, codigo });

// Cliente OAuth: vem das variáveis de ambiente ou do cadastro feito pela administradora (criptografado).
let cacheCliente = null;
async function cliente() {
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) return { id: process.env.GOOGLE_CLIENT_ID, secreto: process.env.GOOGLE_CLIENT_SECRET };
  if (cacheCliente) return cacheCliente;
  const c = await getJSON('config/google_cliente.json');
  if (!c?.id || !c?.secreto) return null;
  try { cacheCliente = { id: c.id, secreto: decrypt(c.secreto) }; } catch { return null; }
  return cacheCliente;
}
export const googlePronto = async () => !!(await cliente());

export async function salvarClienteGoogle({ id, secreto }) {
  id = String(id || '').trim(); secreto = String(secreto || '').trim();
  if (!/^[0-9]+-[a-z0-9]+[.]apps[.]googleusercontent[.]com$/.test(id)) throw erro('O ID do cliente deve terminar em .apps.googleusercontent.com. Copie de novo.', 400);
  if (secreto.length < 20 || /[ ]/.test(secreto)) throw erro('A chave secreta parece incompleta. Copie de novo (ela costuma começar com GOCSPX-).', 400);
  await putJSON('config/google_cliente.json', { id, secreto: encrypt(secreto), salvoEm: new Date().toISOString() });
  cacheCliente = null;
  return { ok: true };
}

export async function urlEntrada(base) {
  const cl = await cliente();
  if (!cl) throw erro('O acesso do portal na conta Google ainda não foi criado.', 409, 'SEM_CLIENTE_GOOGLE');
  const estado = randomId(12);
  const p = new URLSearchParams({
    client_id: cl.id, redirect_uri: `${base}/api/google/callback`, response_type: 'code',
    scope: ESCOPO, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: estado,
  });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${p}`, cookie: sign({ estado, exp: Date.now() + 600000 }) };
}

async function token(params) {
  const cl = await cliente();
  if (!cl) throw erro('O acesso do portal na conta Google ainda não foi criado.', 409, 'SEM_CLIENTE_GOOGLE');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cl.id, client_secret: cl.secreto, ...params }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw erro(j.error_description || j.error || `O Google recusou (${r.status}).`, r.status === 400 ? 409 : 502, j.error);
  return j;
}

export async function concluirEntrada({ code, state, cookieEstado, base }) {
  const c = verify(cookieEstado);
  if (!c || c.estado !== state) throw erro('A entrada com o Google expirou. Tente de novo.', 400);
  const t = await token({ code, grant_type: 'authorization_code', redirect_uri: `${base}/api/google/callback` });
  if (!t.refresh_token) throw erro('O Google não devolveu o acesso permanente. Tente de novo.', 502);
  if (!String(t.scope || '').includes('webmasters')) throw erro('A permissão do Search Console não foi marcada na tela do Google. Tente de novo e marque a caixa.', 409);
  await putJSON('config/google.json', { refresh: encrypt(t.refresh_token), escopos: t.scope, conectadoEm: new Date().toISOString() });
  return true;
}

async function acesso() {
  const c = await getJSON('config/google.json');
  if (!c?.refresh) throw erro('O Search Console ainda não foi ligado ao portal.', 409, 'SEM_GOOGLE');
  const t = await token({ refresh_token: decrypt(c.refresh), grant_type: 'refresh_token' }).catch((e) => {
    if (e.codigo === 'invalid_grant') throw erro('A autorização do Google foi retirada ou venceu. Ligue de novo em Conexões e cópias.', 409, 'GOOGLE_VENCEU');
    throw e;
  });
  return { token: t.access_token, conectadoEm: c.conectadoEm };
}

async function api(caminho, tk, corpo) {
  const r = await fetch(`https://www.googleapis.com/webmasters/v3/${caminho}`, {
    method: corpo ? 'POST' : 'GET', headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 403) throw erro('A conta Google ligada não tem acesso a este site no Search Console.', 409, 'GSC_SEM_ACESSO');
  if (!r.ok) throw erro(j.error?.message || `Search Console respondeu com erro ${r.status}.`, 502);
  return j;
}

export async function estadoGsc() {
  if (!(await googlePronto())) return { estado: 'sem_cliente' };
  const c = await getJSON('config/google.json');
  if (!c?.refresh) return { estado: 'nao_ligado' };
  const { token: tk, conectadoEm } = await acesso();
  const sites = (await api('sites', tk)).siteEntry || [];
  const tem = sites.find((s) => s.siteUrl === GSC_SITE);
  return { estado: tem ? 'ok' : 'sem_site', conectadoEm, sites: sites.map((s) => s.siteUrl) };
}

export async function buscasGsc({ desde, ate }) {
  const { token: tk } = await acesso();
  const site = encodeURIComponent(GSC_SITE);
  const base = { startDate: desde, endDate: ate, dataState: 'all' };
  const [consultas, paginas, dias] = await Promise.all([
    api(`sites/${site}/searchAnalytics/query`, tk, { ...base, dimensions: ['query'], rowLimit: 500 }),
    api(`sites/${site}/searchAnalytics/query`, tk, { ...base, dimensions: ['page'], rowLimit: 100 }),
    api(`sites/${site}/searchAnalytics/query`, tk, { ...base, dimensions: ['date'], rowLimit: 500 }),
  ]);
  const lin = (j, k) => (j.rows || []).map((r) => ({ [k]: r.keys[0], cliques: r.clicks, impressoes: r.impressions, ctr: r.ctr, posicao: r.position }));
  return { site: GSC_SITE, periodo: { desde, ate }, consultas: lin(consultas, 'consulta'), paginas: lin(paginas, 'pagina'), dias: lin(dias, 'dia'), geradoEm: new Date().toISOString() };
}
