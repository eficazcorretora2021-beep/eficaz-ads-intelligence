// Roteador único da API do Eficaz Ads Intelligence.
import { sign, verify, parseCookies, cookie, randomId, sha256 } from '../lib/security.js';
import { graph, graphAll, oauthUrl, trocarCodigo, metaConfigurada, explicarErro, MetaError, GRAPH_VERSION, SCOPES } from '../lib/meta.js';
import { descobrir } from '../lib/discovery.js';
import { getJSON, putJSON } from '../lib/store.js';
import {
  listarEmpresas, salvarEmpresas, sanitizarEmpresa, slug, salvarConexao, obterConexao, tokenMeta,
  obterAcesso, salvarAcesso, chavesApi, salvarChaves, validarChave, dadosConta, gravarHistorico, lerHistorico, periodo, somar, comCache,
} from '../lib/data.js';
import { insights, normalizar, derivar, resultado, categoria, CATEGORIAS, PRESETS } from '../lib/metrics.js';
import { metricasInstagram } from '../lib/instagram.js';
import { registrarSeguidores, lerSeguidores, variacaoPeriodo, gravarTodos } from '../lib/seguidores.js';
import { analisarCampanha, analisarAnuncios, referenciasDaCategoria, CRITERIOS_PADRAO } from '../lib/ai.js';

const SESSAO = 'eai_sessao';
const ESTADO = 'eai_estado';

function erroHttp(status, message, extra = {}) { return Object.assign(new Error(message), { status, ...extra }); }

function send(res, status, data, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(data));
}
function redirect(res, url, cookies = []) {
  res.statusCode = 302;
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.setHeader('Location', url);
  res.end();
}
async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}
function baseUrl(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return `${proto}://${host}`;
}
const redirectUri = (req) => `${baseUrl(req)}/api/auth/callback`;

async function sessao(req) {
  const s = verify(parseCookies(req)[SESSAO]);
  if (!s) return null;
  const acesso = await obterAcesso();
  const papel = s.uid === acesso.proprietarioId ? 'proprietario' : acesso.usuarios.find((u) => u.id === s.uid)?.papel;
  if (!papel) return null;
  return { ...s, papel };
}
async function exigir(req, admin = false) {
  const s = await sessao(req);
  if (!s) throw erroHttp(401, 'Faça login com a Meta para continuar.');
  if (admin && !['proprietario', 'admin'].includes(s.papel)) throw erroHttp(403, 'Apenas administradores podem realizar esta ação.');
  return s;
}

// ---------- Escopo (isolamento por empresa) ----------
async function resolverEscopo(q) {
  const empresas = await listarEmpresas();
  const empresaId = q.empresa || empresas[0]?.id;
  let selecionadas = empresaId === 'todas' ? empresas : empresas.filter((e) => e.id === empresaId);
  if (!selecionadas.length) throw erroHttp(404, 'Empresa não encontrada.');
  const descoberta = await getJSON('descoberta.json');
  const contasPorEmpresa = selecionadas.map((e) => {
    let contas = e.contas;
    if (q.escopo === 'bm' && q.alvo) {
      contas = contas.filter((c) => {
        const d = descoberta?.contas?.find((x) => x.id === c);
        return d && (d.proprietario?.id === q.alvo || d.origens.some((o) => o.businessId === q.alvo));
      });
    } else if (q.escopo === 'conta' && q.alvo) {
      contas = contas.filter((c) => c === q.alvo);
    }
    return { empresa: e, contas };
  });
  // Contas atribuídas a mais de uma empresa (evita contar em dobro no consolidado).
  const vistos = new Map(); const duplicadas = [];
  for (const { empresa, contas } of contasPorEmpresa) {
    for (const c of contas) {
      if (vistos.has(c)) duplicadas.push({ conta: c, empresas: [vistos.get(c), empresa.nome] });
      else vistos.set(c, empresa.nome);
    }
  }
  return { empresas, empresaId, selecionadas: contasPorEmpresa, duplicadas, descoberta };
}

function metaErroResposta(e) {
  if (e instanceof MetaError) return explicarErro(e);
  return { motivo: e.message };
}

async function coletar(escopo, per, token, forcar) {
  const resultados = []; const erros = []; const contadas = new Set();
  await Promise.all(escopo.selecionadas.flatMap(({ empresa, contas }) => contas.map(async (c) => {
    try {
      const d = await dadosConta(c, per, token, { forcar });
      resultados.push({ empresa, dados: d, duplicada: contadas.has(c) });
      contadas.add(c);
      gravarHistorico(empresa.id, c, d.diario).catch(() => {});
    } catch (e) {
      erros.push({ empresa: empresa.nome, conta: c, ...metaErroResposta(e) });
    }
  })));
  return { resultados, erros };
}

function nomeConta(descoberta, id) {
  return descoberta?.contas?.find((x) => x.id === id)?.nome || id;
}

// ---------- Handlers ----------
async function painel(q, forcar) {
  const per = periodo(q.preset, q.since, q.until);
  const token = await tokenMeta();
  const escopo = await resolverEscopo(q);
  const { resultados, erros } = await coletar(escopo, per, token, forcar);
  const unicos = resultados.filter((r) => !r.duplicada);
  const totAtual = somar(unicos.map((r) => r.dados.totalAtual), { alcanceUnico: unicos.length === 1 });
  const totAnt = somar(unicos.map((r) => r.dados.totalAnterior), { alcanceUnico: unicos.length === 1 });
  const diaMap = new Map();
  for (const r of unicos) for (const d of r.dados.diario) {
    if (!diaMap.has(d.data)) diaMap.set(d.data, []);
    diaMap.get(d.data).push(d);
  }
  const diario = [...diaMap.entries()].sort().map(([data, l]) => ({ data, ...somar(l) }));
  const campanhas = unicos.flatMap((r) => r.dados.campanhas.map((c) => ({
    ...c, empresa: r.empresa.nome, empresaId: r.empresa.id, contaNome: nomeConta(escopo.descoberta, c.contaId),
    resultado: resultado(c.categoria, c.atual),
  }))).filter((c) => c.atual.investimento > 0 || c.status === 'ativa')
    .sort((a, b) => b.atual.investimento - a.atual.investimento);

  // Instagram das empresas selecionadas
  const igIds = [...new Set(escopo.selecionadas.flatMap(({ empresa }) => empresa.instagrams || []))];
  const instagram = await Promise.all(igIds.map((id) => comCache(`ig:${id}:${per.since}:${per.until}`, async () => {
    const [atual, anterior] = await Promise.all([metricasInstagram(id, per, token), metricasInstagram(id, per.anterior, token)]);
    return { atual, anterior };
  }, { forcar }).catch((e) => ({ atual: { id, indisponivel: { perfil: metaErroResposta(e) } }, anterior: null }))));
  await Promise.all(instagram.map((ig, i) => complementarSeguidores(igIds[i], ig, per)));

  const moedas = [...new Set(escopo.descoberta?.contas?.filter((c) => unicos.some((u) => u.dados.contaId === c.id)).map((c) => c.moeda) || [])];
  const atualizadoEm = resultados.map((r) => r.dados._atualizadoEm).sort()[0] || new Date().toISOString();
  return {
    periodo: per, atualizadoEm, moedas,
    escopo: { empresa: escopo.empresaId, escopo: q.escopo || 'empresa', alvo: q.alvo || null,
      contas: unicos.map((r) => ({ id: r.dados.contaId, nome: nomeConta(escopo.descoberta, r.dados.contaId), empresa: r.empresa.nome })) },
    totais: { atual: totAtual, anterior: totAnt }, diario, campanhas, instagram, erros, duplicadas: escopo.duplicadas,
  };
}

// Quando a Meta não entrega "novos seguidores", usa o histórico diário gravado pelo próprio sistema.
async function complementarSeguidores(id, ig, per) {
  try {
    if (ig.atual?.seguidoresAtuais !== null && ig.atual?.seguidoresAtuais !== undefined) {
      await registrarSeguidores(id, ig.atual.seguidoresAtuais, { usuario: ig.atual.usuario });
    }
    const h = await lerSeguidores(id);
    ig.historicoSeguidoresDesde = h.inicio || null;
    for (const [fonte, range] of [['atual', per], ['anterior', per.anterior]]) {
      const m = ig[fonte];
      if (!m || (m.novosSeguidores !== null && m.novosSeguidores !== undefined)) continue;
      const v = variacaoPeriodo(h, range);
      m.indisponivel = { ...(m.indisponivel || {}) };
      m.notas = { ...(m.notas || {}) };
      if (v.disponivel) {
        m.novosSeguidores = v.novos;
        m.seguidoresInicio = v.seguidoresInicio;
        m.crescimentoPercentual = v.crescimentoPercentual;
        m.fonteSeguidores = 'historico';
        delete m.indisponivel.novosSeguidores;
        m.notas.novosSeguidores = `Calculado pelo histórico de seguidores gravado pelo sistema (desde ${v.desde.split('-').reverse().join('/')}). É o saldo do período: quem começou a seguir menos quem deixou de seguir.`;
      } else {
        m.indisponivel.novosSeguidores = { motivo: v.motivo };
      }
    }
  } catch (e) {
    console.error('historico seguidores', id, e.message);
  }
}

async function recomendacoes(q, forcar) {
  const p = await painel(q, forcar);
  const empresas = await listarEmpresas();
  const porEmpresa = new Map();
  for (const c of p.campanhas) {
    if (!porEmpresa.has(c.empresaId)) porEmpresa.set(c.empresaId, []);
    porEmpresa.get(c.empresaId).push(c);
  }
  const lista = [];
  for (const [eid, camps] of porEmpresa) {
    const e = empresas.find((x) => x.id === eid) || {};
    const ref = referenciasDaCategoria(camps);
    for (const c of camps) {
      const r = analisarCampanha(c, { metas: e.metas || {}, criterios: e.criterios || {}, refCategoria: ref });
      lista.push({ ...r, empresa: e.nome, empresaId: eid, contaId: c.contaId });
    }
  }
  const ordemP = { alta: 0, média: 1, baixa: 2 };
  lista.sort((a, b) => ordemP[a.prioridade] - ordemP[b.prioridade]);
  const resumo = {};
  for (const r of lista) resumo[r.classificacao] = (resumo[r.classificacao] || 0) + 1;
  return { periodo: p.periodo, atualizadoEm: p.atualizadoEm, resumo, recomendacoes: lista, erros: p.erros, criteriosPadrao: CRITERIOS_PADRAO };
}

async function detalheCampanha(id, q, forcar) {
  if (!/^\d+$/.test(id)) throw erroHttp(400, 'ID de campanha inválido.');
  const per = periodo(q.preset, q.since, q.until);
  const token = await tokenMeta();
  const camp = await graph(id, { fields: 'id,name,objective,status,effective_status,account_id,daily_budget,lifetime_budget,start_time,stop_time' }, token);
  const contaId = `act_${camp.account_id}`;
  const empresas = await listarEmpresas();
  const empresa = empresas.find((e) => e.contas.includes(contaId));
  if (!empresa) throw erroHttp(403, 'Esta campanha não pertence a nenhuma conta cadastrada nas suas empresas.');
  return comCache(`camp:${id}:${per.since}:${per.until}`, async () => {
    const [adsets, ads, insAd, insSet] = await Promise.all([
      graphAll(`${id}/adsets`, { fields: 'id,name,status,effective_status,daily_budget,lifetime_budget,optimization_goal,bid_strategy,targeting,destination_type' }, token),
      graphAll(`${id}/ads`, { fields: 'id,name,status,effective_status,adset_id,creative{id,name,title,body,thumbnail_url,image_url,object_type,call_to_action_type,video_id}' }, token),
      insights(id, per, token, { level: 'ad', extraFields: 'ad_id' }),
      insights(id, per, token, { level: 'adset', extraFields: 'adset_id' }),
    ]);
    const metas = adsets.map((s) => s.optimization_goal);
    const cat = categoria(camp.objective, metas);
    const mAd = new Map(insAd.map((r) => [r.ad_id, derivar(normalizar(r))]));
    const mSet = new Map(insSet.map((r) => [r.adset_id, derivar(normalizar(r))]));
    const vazio = derivar(normalizar({}));
    const anuncios = ads.map((a) => ({
      id: a.id, nome: a.name, status: a.effective_status, conjuntoId: a.adset_id,
      criativo: a.creative ? {
        id: a.creative.id, nome: a.creative.name, titulo: a.creative.title || null, texto: a.creative.body || null,
        miniatura: a.creative.thumbnail_url || a.creative.image_url || null, tipo: a.creative.object_type || null,
        cta: a.creative.call_to_action_type || null, video: !!a.creative.video_id,
      } : null,
      metricas: mAd.get(a.id) || vazio,
    }));
    const analise = analisarAnuncios(anuncios, cat);
    const conjuntos = adsets.map((s) => ({
      id: s.id, nome: s.name, status: s.effective_status, metaOtimizacao: s.optimization_goal, estrategiaLance: s.bid_strategy || null,
      orcamento: s.daily_budget ? { tipo: 'diario', valor: Number(s.daily_budget) / 100 } : s.lifetime_budget ? { tipo: 'total', valor: Number(s.lifetime_budget) / 100 } : null,
      publico: resumoPublico(s.targeting), destino: s.destination_type || null,
      metricas: mSet.get(s.id) || vazio, resultado: resultado(cat, mSet.get(s.id) || vazio),
    }));
    return {
      campanha: { id: camp.id, nome: camp.name, objetivo: camp.objective, categoria: cat, categoriaNome: CATEGORIAS[cat], status: camp.effective_status, contaId, empresa: empresa.nome },
      periodo: per, conjuntos, anuncios, custoMedioResultado: analise.custoMedio,
    };
  }, { forcar });
}

function resumoPublico(t) {
  if (!t) return null;
  const g = { 1: 'Homens', 2: 'Mulheres' };
  const geo = t.geo_locations || {};
  const locais = [
    ...(geo.countries || []),
    ...(geo.regions || []).map((r) => r.name),
    ...(geo.cities || []).map((c) => `${c.name}${c.radius ? ` (+${c.radius} ${c.distance_unit === 'kilometer' ? 'km' : 'mi'})` : ''}`),
    ...(geo.custom_locations || []).map((c) => `${c.name || 'Raio'} ${c.radius || ''}${c.distance_unit === 'kilometer' ? 'km' : ''}`.trim()),
  ];
  const interesses = (t.flexible_spec || []).flatMap((f) => [...(f.interests || []), ...(f.behaviors || [])].map((i) => i.name));
  return {
    idade: t.age_min || t.age_max ? `${t.age_min || 18}–${t.age_max || '65+'}` : null,
    generos: t.genders?.length ? t.genders.map((x) => g[x]).join(', ') : 'Todos',
    locais,
    interesses,
    publicosPersonalizados: (t.custom_audiences || []).map((a) => a.name),
    exclusoes: (t.excluded_custom_audiences || []).map((a) => a.name),
    advantage: t.targeting_automation?.advantage_audience === 1,
    posicionamentos: t.publisher_platforms || ['Automático (Advantage+)'],
  };
}

async function comparar(q, forcar) {
  const empresas = await listarEmpresas();
  const linhas = [];
  for (const e of empresas) {
    try {
      const p = await painel({ ...q, empresa: e.id, escopo: 'empresa', alvo: null }, forcar);
      linhas.push({ empresa: e.nome, empresaId: e.id, cor: e.cor, contas: p.escopo.contas.length, atual: p.totais.atual, anterior: p.totais.anterior, erros: p.erros });
    } catch (err) {
      linhas.push({ empresa: e.nome, empresaId: e.id, cor: e.cor, erro: err.message });
    }
  }
  return { periodo: periodo(q.preset, q.since, q.until), linhas };
}

function csv(linhas) {
  if (!linhas.length) return '';
  const cols = Object.keys(linhas[0]);
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${cols.join(';')}\n${linhas.map((l) => cols.map((c) => esc(l[c])).join(';')).join('\n')}`;
}

async function parecerIA(dados) {
  const key = process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN;
  if (!key) throw erroHttp(501, 'Parecer em linguagem natural não configurado (AI_GATEWAY_API_KEY).');
  const modelo = process.env.AI_MODEL || 'anthropic/claude-sonnet-5.5';
  const sistema = 'Você é um gestor de tráfego pago sênior. Escreva em português do Brasil, de forma objetiva, um parecer sobre a campanha com base APENAS nos dados fornecidos. Não invente números, benchmarks de mercado ou médias externas. Se um dado estiver indisponível, diga isso. Respeite a classificação calculada pelo sistema e explique-a. Máximo de 250 palavras.';
  const r = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelo, max_tokens: 900, messages: [{ role: 'system', content: sistema }, { role: 'user', content: JSON.stringify(dados) }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw erroHttp(502, `Falha no serviço de IA: ${j?.error?.message || r.status}`);
  return { texto: j.choices?.[0]?.message?.content || '', modelo };
}

// ---------- Rotas ----------
export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const rota = (url.searchParams.get('__path') || url.pathname.replace(/^\/api\/?/, '')).replace(/\/$/, '');
  const q = Object.fromEntries(url.searchParams.entries());
  delete q.__path;
  const forcar = q.atualizar === '1';
  const M = req.method;

  try {
    // --- Autenticação ---
    if (rota === 'auth/login') {
      if (!metaConfigurada()) return redirect(res, '/#/configurar');
      const estado = randomId();
      return redirect(res, oauthUrl(redirectUri(req), estado), [cookie(ESTADO, estado, { maxAge: 600 })]);
    }
    if (rota === 'auth/callback') {
      const ck = parseCookies(req);
      if (q.error) return redirect(res, `/#/login?erro=${encodeURIComponent(q.error_description || 'Autorização negada.')}`);
      if (!q.state || q.state !== ck[ESTADO]) return redirect(res, '/#/login?erro=Falha%20de%20seguran%C3%A7a%20(state).%20Tente%20novamente.');
      const { token, expiresIn } = await trocarCodigo(q.code, redirectUri(req));
      const me = await graph('me', { fields: 'id,name' }, token);
      const perms = await graphAll('me/permissions', {}, token).catch(() => []);
      const acesso = await obterAcesso();
      if (!acesso.proprietarioId) {
        acesso.proprietarioId = me.id; acesso.proprietarioNome = me.name; await salvarAcesso(acesso);
      }
      const ehProp = acesso.proprietarioId === me.id;
      const papel = ehProp ? 'proprietario' : acesso.usuarios.find((u) => u.id === me.id)?.papel;
      if (!papel) return redirect(res, `/#/login?erro=${encodeURIComponent(`Usuário ${me.name} (ID ${me.id}) não autorizado. Peça ao administrador para liberar seu acesso.`)}`, [cookie(ESTADO, '', { maxAge: 0 })]);
      if (ehProp || q.conexao === '1') {
        await salvarConexao({ usuarioId: me.id, nome: me.name, token, expiresIn, escopos: perms.filter((p) => p.status === 'granted').map((p) => p.permission) });
      }
      const s = sign({ uid: me.id, nome: me.name, exp: Date.now() + 7 * 86400000 });
      return redirect(res, ehProp ? '/#/portfolios?primeira=1' : '/#/painel', [cookie(SESSAO, s, { maxAge: 7 * 86400 }), cookie(ESTADO, '', { maxAge: 0 })]);
    }
    if (rota === 'auth/logout') {
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(SESSAO, '', { maxAge: 0 }) });
    }
    if (rota === 'sessao') {
      const s = await sessao(req);
      const conexao = s ? await obterConexao().catch(() => null) : null;
      return send(res, 200, {
        autenticado: !!s, usuario: s ? { id: s.uid, nome: s.nome, papel: s.papel } : null,
        metaConfigurada: metaConfigurada(), versaoGraph: GRAPH_VERSION, permissoesSolicitadas: SCOPES,
        urlRetorno: redirectUri(req), urlBase: baseUrl(req),
        conexao: conexao ? { usuario: conexao.nome, conectadoEm: conexao.conectadoEm, expiraEm: conexao.expiraEm, escopos: conexao.escopos } : null,
        iaTexto: !!(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN), presets: PRESETS, categorias: CATEGORIAS,
      });
    }

    // --- Gravação diária de seguidores (Vercel Cron) ---
    if (rota === 'cron/seguidores') {
      const segredo = process.env.CRON_SECRET;
      if (!segredo || req.headers.authorization !== `Bearer ${segredo}`) return send(res, 401, { erro: 'Não autorizado.' });
      const empresas = await listarEmpresas();
      const ids = [...new Set(empresas.flatMap((e) => e.instagrams || []))];
      const token = await tokenMeta();
      const resultado = await gravarTodos(ids, token);
      return send(res, 200, { ok: true, dia: new Date().toISOString(), perfis: resultado });
    }

    // --- API externa (integração com outros sistemas) ---
    if (rota.startsWith('v1/')) {
      const chave = req.headers['x-api-key'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const k = await validarChave(chave);
      if (!k) return send(res, 401, { erro: 'Chave de API inválida. Envie no cabeçalho X-API-Key.' });
      const sub = rota.slice(3);
      if (sub === 'empresas') return send(res, 200, { empresas: (await listarEmpresas()).map(({ id, nome, cor, contas, paginas, instagrams, portfolios }) => ({ id, nome, cor, contas, paginas, instagrams, portfolios })) });
      if (sub === 'painel') return send(res, 200, await painel(q, false));
      if (sub === 'campanhas') { const p = await painel(q, false); return send(res, 200, { periodo: p.periodo, atualizadoEm: p.atualizadoEm, campanhas: p.campanhas }); }
      if (sub === 'recomendacoes') return send(res, 200, await recomendacoes(q, false));
      if (sub === 'comparar') return send(res, 200, await comparar(q, false));
      return send(res, 404, { erro: 'Recurso não encontrado.' });
    }

    // --- Rotas autenticadas ---
    const s = await exigir(req);

    if (rota === 'descoberta' && M === 'GET') return send(res, 200, (await getJSON('descoberta.json')) || { vazio: true });
    if (rota === 'descoberta/atualizar' && M === 'POST') {
      await exigir(req, true);
      const d = await descobrir(await tokenMeta());
      await putJSON('descoberta.json', d);
      return send(res, 200, d);
    }

    if (rota === 'empresas' && M === 'GET') return send(res, 200, { empresas: await listarEmpresas() });
    if (rota === 'empresas' && M === 'POST') {
      await exigir(req, true);
      const b = await body(req);
      const lista = await listarEmpresas();
      const e = sanitizarEmpresa(b);
      if (!e.nome) throw erroHttp(400, 'Informe o nome da empresa.');
      let id = slug(e.nome); while (lista.some((x) => x.id === id)) id = `${id}-${randomId(3)}`;
      lista.push({ ...e, id, criadaEm: new Date().toISOString() });
      await salvarEmpresas(lista);
      return send(res, 201, { empresa: lista.at(-1) });
    }
    const mEmp = rota.match(/^empresas\/([a-z0-9-]+)$/);
    if (mEmp) {
      await exigir(req, true);
      const lista = await listarEmpresas();
      const i = lista.findIndex((x) => x.id === mEmp[1]);
      if (i < 0) throw erroHttp(404, 'Empresa não encontrada.');
      if (M === 'PUT') {
        lista[i] = sanitizarEmpresa(await body(req), lista[i]);
        await salvarEmpresas(lista);
        return send(res, 200, { empresa: lista[i] });
      }
      if (M === 'DELETE') {
        lista.splice(i, 1); await salvarEmpresas(lista);
        return send(res, 200, { ok: true });
      }
    }

    if (rota === 'painel') return send(res, 200, await painel(q, forcar));
    if (rota === 'recomendacoes') return send(res, 200, await recomendacoes(q, forcar));
    if (rota === 'comparar') return send(res, 200, await comparar(q, forcar));
    const mCamp = rota.match(/^campanha\/(\d+)$/);
    if (mCamp) return send(res, 200, await detalheCampanha(mCamp[1], q, forcar));

    if (rota === 'historico') {
      const escopo = await resolverEscopo(q);
      const dias = new Map();
      for (const { empresa, contas } of escopo.selecionadas) for (const c of contas) {
        const h = await lerHistorico(empresa.id, c);
        for (const [d, m] of Object.entries(h.dias)) {
          if (!dias.has(d)) dias.set(d, []);
          dias.get(d).push(m);
        }
      }
      return send(res, 200, { dias: [...dias.entries()].sort().map(([data, l]) => ({ data, ...somar(l) })) });
    }

    if (rota === 'ia/parecer' && M === 'POST') {
      const b = await body(req);
      return send(res, 200, await parecerIA(b.analise));
    }

    if (rota === 'exportar') {
      const tipo = q.tipo || 'campanhas';
      let linhas = [];
      if (tipo === 'campanhas') {
        const p = await painel(q, false);
        linhas = p.campanhas.map((c) => ({
          Empresa: c.empresa, Conta: c.contaNome, Campanha: c.nome, Objetivo: c.objetivoNome, Status: c.status,
          Investimento: c.atual.investimento, Alcance: c.atual.alcance, Impressoes: c.atual.impressoes, Frequencia: c.atual.frequencia,
          Cliques: c.atual.cliques, CTR: c.atual.ctr, CPC: c.atual.cpc, CPM: c.atual.cpm, Conversas: c.atual.conversas, Leads: c.atual.leads,
          Resultado: c.resultado.nome, Resultados: c.resultado.valor, CustoPorResultado: c.resultado.custo,
          VisualizacoesVideo: c.atual.visualizacoesVideo, Interacoes: c.atual.interacoes, Inicio: p.periodo.since, Fim: p.periodo.until,
        }));
      } else if (tipo === 'recomendacoes') {
        const r = await recomendacoes(q, false);
        linhas = r.recomendacoes.map((x) => ({ Empresa: x.empresa, Campanha: x.campanha, Categoria: x.categoria, Classificacao: x.classificacao,
          Prioridade: x.prioridade, Confianca: x.confianca, Identificado: x.identificado, Problema: x.problema, Acao: x.acao, Porque: x.porque }));
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="eficaz-${tipo}-${new Date().toISOString().slice(0, 10)}.csv"`);
      return res.end(csv(linhas));
    }

    // --- Administração ---
    if (rota === 'config/usuarios') {
      await exigir(req, true);
      const a = await obterAcesso();
      if (M === 'POST') {
        const b = await body(req);
        const id = String(b.id || '').replace(/\D/g, '');
        if (!id) throw erroHttp(400, 'Informe o ID do usuário do Facebook.');
        a.usuarios = a.usuarios.filter((u) => u.id !== id);
        a.usuarios.push({ id, nome: String(b.nome || '').slice(0, 60), papel: b.papel === 'admin' ? 'admin' : 'leitor' });
        await salvarAcesso(a);
      }
      if (M === 'DELETE') { a.usuarios = a.usuarios.filter((u) => u.id !== q.id); await salvarAcesso(a); }
      return send(res, 200, a);
    }
    if (rota === 'config/chaves') {
      await exigir(req, true);
      let lista = await chavesApi();
      if (M === 'POST') {
        const b = await body(req);
        const chave = `eai_${randomId(24)}`;
        lista.push({ id: randomId(6), nome: String(b.nome || 'Integração').slice(0, 60), hash: sha256(chave), prefixo: chave.slice(0, 8), criadaEm: new Date().toISOString() });
        await salvarChaves(lista);
        return send(res, 201, { chave, aviso: 'Copie a chave agora. Ela não será exibida novamente.', chaves: lista.map(({ hash, ...k }) => k) });
      }
      if (M === 'DELETE') { lista = lista.filter((k) => k.id !== q.id); await salvarChaves(lista); }
      return send(res, 200, { chaves: lista.map(({ hash, ...k }) => k) });
    }
    if (rota === 'config/desconectar' && M === 'POST') {
      await exigir(req, true);
      await putJSON('config/conexao.json', null);
      return send(res, 200, { ok: true });
    }

    return send(res, 404, { erro: 'Rota não encontrada.' });
  } catch (e) {
    const meta = e instanceof MetaError ? explicarErro(e) : null;
    const status = e.status && e.status < 600 && !(e instanceof MetaError) ? e.status : meta ? 502 : 500;
    if (status >= 500) console.error('[erro]', rota, e);
    if (rota === 'auth/callback') return redirect(res, `/#/login?erro=${encodeURIComponent(meta?.motivo || e.message)}`);
    return send(res, status, { erro: meta ? meta.motivo : e.message, codigo: e.codigo || meta?.codigo || null, detalhe: meta || null });
  }
}
