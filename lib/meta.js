// Cliente da Graph API / Marketing API da Meta (somente APIs oficiais).
import { appSecretProof } from './security.js';

export const GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v25.0';
const BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

export const SCOPES = [
  'public_profile',
  'ads_read',
  'business_management',
  'pages_show_list',
  'pages_read_engagement',
  'read_insights',
  'instagram_basic',
  'instagram_manage_insights',
];

export class MetaError extends Error {
  constructor(err, recurso) {
    super(err?.message || 'Erro na API da Meta');
    this.code = err?.code;
    this.subcode = err?.error_subcode;
    this.type = err?.type;
    this.fbtrace = err?.fbtrace_id;
    this.recurso = recurso;
    this.status = err?.status;
  }
  explicar() {
    return explicarErro(this);
  }
}

// Tradução de erros da Meta para português com a permissão necessária.
export function explicarErro(e, permissaoSugerida) {
  const code = Number(e.code);
  const msg = e.message || '';
  let motivo = 'Erro retornado pela API da Meta.';
  let permissao = permissaoSugerida || null;
  if (code === 190) motivo = 'A autorização com a Meta expirou ou foi revogada. Conecte novamente.';
  else if (code === 10 || (code >= 200 && code < 300)) {
    motivo = 'Seu usuário ou o aplicativo não possui permissão para este ativo.';
  } else if (code === 100 && /nonexist|does not exist|Unsupported get/i.test(msg)) {
    motivo = 'O ativo não existe ou não está acessível para o usuário autenticado.';
  } else if (code === 100) motivo = 'Parâmetro ou campo não suportado nesta versão da API.';
  else if ([4, 17, 32, 613, 80000, 80003, 80004, 80014].includes(code)) {
    motivo = 'Limite de chamadas da Meta atingido. Aguarde alguns minutos e tente novamente.';
  } else if (code === 2 || code === 1) motivo = 'Instabilidade temporária na Meta. Tente novamente.';
  const m = msg.match(/\(#\d+\)\s*(.*)/);
  const pm = msg.match(/(ads_read|ads_management|business_management|pages_read_engagement|pages_show_list|instagram_basic|instagram_manage_insights|read_insights)/g);
  if (!permissao && pm) permissao = [...new Set(pm)].join(', ');
  return { codigo: code || null, motivo, detalheMeta: m ? m[1] : msg, permissaoNecessaria: permissao };
}

export async function graph(pathname, params = {}, token, { method = 'GET', recurso } = {}) {
  const url = new URL(pathname.startsWith('http') ? pathname : `${BASE}/${pathname.replace(/^\//, '')}`);
  const body = new URLSearchParams();
  const target = method === 'GET' ? url.searchParams : body;
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    target.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  if (token) {
    target.set('access_token', token);
    const proof = appSecretProof(token);
    if (proof) target.set('appsecret_proof', proof);
  }
  let lastErr;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const r = await fetch(url, method === 'GET' ? {} : { method, body });
    const j = await r.json().catch(() => ({ error: { message: `Resposta inválida (${r.status})` } }));
    if (!j.error) return j;
    lastErr = new MetaError({ ...j.error, status: r.status }, recurso || pathname);
    const transient = j.error.is_transient || [1, 2].includes(j.error.code);
    if (!transient) break;
    await new Promise((res) => setTimeout(res, 600 * (tentativa + 1)));
  }
  throw lastErr;
}

// Percorre todas as páginas de uma aresta.
export async function graphAll(pathname, params, token, { max = 2000, recurso } = {}) {
  const out = [];
  let j = await graph(pathname, { limit: 100, ...params }, token, { recurso });
  out.push(...(j.data || []));
  while (j.paging?.next && out.length < max) {
    j = await graph(j.paging.next, {}, null, { recurso });
    out.push(...(j.data || []));
  }
  return out;
}

export function oauthUrl(redirectUri, state) {
  const u = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  u.searchParams.set('client_id', process.env.META_APP_ID);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('state', state);
  u.searchParams.set('response_type', 'code');
  if (process.env.META_LOGIN_CONFIG_ID) {
    // Facebook Login for Business: permissões definidas na configuração do app.
    u.searchParams.set('config_id', process.env.META_LOGIN_CONFIG_ID);
  } else {
    u.searchParams.set('scope', SCOPES.join(','));
  }
  return u.toString();
}

export async function trocarCodigo(code, redirectUri) {
  const curto = await graph('oauth/access_token', {
    client_id: process.env.META_APP_ID,
    client_secret: process.env.META_APP_SECRET,
    redirect_uri: redirectUri,
    code,
  });
  // Troca por token de longa duração (cerca de 60 dias).
  try {
    const longo = await graph('oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: process.env.META_APP_ID,
      client_secret: process.env.META_APP_SECRET,
      fb_exchange_token: curto.access_token,
    });
    return { token: longo.access_token, expiresIn: longo.expires_in || null };
  } catch {
    return { token: curto.access_token, expiresIn: curto.expires_in || null };
  }
}

export function metaConfigurada() {
  return !!(process.env.META_APP_ID && process.env.META_APP_SECRET);
}
