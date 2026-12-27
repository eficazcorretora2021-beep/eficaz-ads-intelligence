// Camada de dados: empresas, conexão Meta, cache e histórico.
import { getJSON, putJSON } from './store.js';
import { encrypt, decrypt, randomId, sha256 } from './security.js';
import { insights, normalizar, somar, derivar, campanhasDaConta, periodo } from './metrics.js';

export const EMPRESA_INICIAL = {
  id: 'optica-eficaz',
  nome: 'ÓPTICA EFICAZ',
  cor: '#0f62fe',
  logo: null,
  portfolios: ['1069170528024816'],
  contas: ['act_1486866748669648'],
  paginas: [],
  instagrams: [],
  metas: {},
  criterios: {},
};

export async function listarEmpresas() {
  let e = await getJSON('empresas.json');
  if (!e) {
    e = [{ ...EMPRESA_INICIAL, criadaEm: new Date().toISOString() }];
    await putJSON('empresas.json', e);
  }
  return e;
}

export async function salvarEmpresas(lista) {
  await putJSON('empresas.json', lista);
}

export function slug(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || randomId(6);
}

export const NICHOS = ['otica', 'beleza', 'seguros', 'imoveis', 'outro'];
const NUMS = ['custoMaxResultado', 'ctrMin', 'cpcMax', 'cpmMax', 'frequenciaMax'];
const CRIT = ['minImpressoes', 'minResultados', 'minDias', 'variacaoRelevante', 'multiplicadorSemResultado'];

export function sanitizarEmpresa(input, existente = {}) {
  const idsAct = (arr) => [...new Set((arr || []).map(String).map((x) => x.trim()).filter(Boolean)
    .map((x) => (x.startsWith('act_') ? x : `act_${x.replace(/\D/g, '')}`)).filter((x) => /^act_\d+$/.test(x)))];
  const ids = (arr) => [...new Set((arr || []).map(String).map((x) => x.replace(/\D/g, '')).filter(Boolean))];
  const metas = {};
  for (const [cat, v] of Object.entries(input.metas || {})) {
    const o = {};
    for (const k of NUMS) { const x = Number(v?.[k]); if (v?.[k] !== '' && v?.[k] !== null && Number.isFinite(x) && x > 0) o[k] = x; }
    if (Object.keys(o).length) metas[cat] = o;
  }
  const criterios = {};
  for (const k of CRIT) { const x = Number(input.criterios?.[k]); if (input.criterios?.[k] !== '' && input.criterios?.[k] != null && Number.isFinite(x) && x >= 0) criterios[k] = x; }
  let logo = input.logo ?? existente.logo ?? null;
  if (logo && !/^(https:\/\/|data:image\/(png|jpeg|webp|svg\+xml);base64,)/.test(logo)) logo = null;
  if (logo && logo.length > 300000) throw Object.assign(new Error('Logotipo muito grande (máx. ~200 KB).'), { status: 400 });
  return {
    ...existente,
    nome: String(input.nome || existente.nome || '').trim().slice(0, 80),
    cor: /^#[0-9a-fA-F]{6}$/.test(input.cor || '') ? input.cor : existente.cor || '#0f62fe',
    logo,
    portfolios: ids(input.portfolios ?? existente.portfolios),
    contas: idsAct(input.contas ?? existente.contas),
    paginas: ids(input.paginas ?? existente.paginas),
    instagrams: ids(input.instagrams ?? existente.instagrams),
    metas: input.metas ? metas : existente.metas || {},
    criterios: input.criterios ? criterios : existente.criterios || {},
    nicho: input.nicho === undefined ? existente.nicho ?? null : NICHOS.includes(input.nicho) ? input.nicho : null,
  };
}

// ---------- Conexão Meta ----------
export async function salvarConexao({ usuarioId, nome, token, expiresIn, escopos }) {
  await putJSON('config/conexao.json', {
    usuarioId, nome, token: encrypt(token), conectadoEm: new Date().toISOString(),
    expiraEm: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null, escopos: escopos || [],
  });
}

export async function obterConexao() {
  const c = await getJSON('config/conexao.json');
  if (!c) return null;
  return { ...c, token: decrypt(c.token) };
}

export async function tokenMeta() {
  const c = await obterConexao();
  if (!c) throw Object.assign(new Error('Nenhuma conta da Meta conectada. Clique em "Conectar com a Meta".'), { status: 409, codigo: 'SEM_CONEXAO' });
  if (c.expiraEm && new Date(c.expiraEm) < new Date()) {
    throw Object.assign(new Error('A autorização da Meta expirou. Conecte novamente.'), { status: 409, codigo: 'CONEXAO_EXPIRADA' });
  }
  return c.token;
}

// ---------- Acesso ----------
export async function obterAcesso() {
  return (await getJSON('config/acesso.json')) || { proprietarioId: null, usuarios: [] };
}
export async function salvarAcesso(a) { await putJSON('config/acesso.json', a); }

export async function chavesApi() { return (await getJSON('config/chaves.json')) || []; }
export async function salvarChaves(c) { await putJSON('config/chaves.json', c); }
export async function validarChave(chave) {
  if (!chave) return null;
  const h = sha256(chave);
  const lista = await chavesApi();
  const k = lista.find((x) => x.hash === h);
  return k || null;
}

// ---------- Cache ----------
const TTL = 10 * 60 * 1000;
export async function comCache(chave, fn, { forcar = false, ttl = TTL } = {}) {
  const p = `cache/${sha256(chave).slice(0, 40)}.json`;
  if (!forcar) {
    const c = await getJSON(p);
    if (c && Date.now() - new Date(c.em).getTime() < ttl) return { ...c.dados, _atualizadoEm: c.em, _doCache: true };
  }
  const dados = await fn();
  const em = new Date().toISOString();
  await putJSON(p, { em, dados }).catch(() => {});
  return { ...dados, _atualizadoEm: em, _doCache: false };
}

// ---------- Coleta por conta ----------
export async function dadosConta(contaId, per, token, { forcar = false } = {}) {
  return comCache(`conta:${contaId}:${per.since}:${per.until}:${per.anterior.since}`, async () => {
    const [camps, totAtual, totAnt, diario, campAtual, campAnt, campDiario] = await Promise.all([
      campanhasDaConta(contaId, token),
      insights(contaId, per, token, {}),
      insights(contaId, per.anterior, token, {}),
      insights(contaId, per, token, { increment: 1 }),
      insights(contaId, per, token, { level: 'campaign', extraFields: 'campaign_id' }),
      insights(contaId, per.anterior, token, { level: 'campaign', extraFields: 'campaign_id' }),
      insights(contaId, per, token, { level: 'campaign', increment: 1, extraFields: 'campaign_id' }),
    ]);
    const mapa = (rows) => new Map(rows.map((r) => [r.campaign_id, derivar(normalizar(r))]));
    const mA = mapa(campAtual); const mP = mapa(campAnt);
    const dias = new Map();
    for (const r of campDiario) if (Number(r.spend) > 0) dias.set(r.campaign_id, (dias.get(r.campaign_id) || 0) + 1);
    const vazio = derivar(normalizar({}));
    return {
      contaId,
      totalAtual: totAtual[0] ? derivar(normalizar(totAtual[0])) : vazio,
      totalAnterior: totAnt[0] ? derivar(normalizar(totAnt[0])) : vazio,
      diario: diario.map((r) => ({ data: r.date_start, ...derivar(normalizar(r)) })),
      campanhas: camps.map((c) => ({
        ...c, atual: mA.get(c.id) || vazio, anterior: mP.get(c.id) || null, diasComEntrega: dias.get(c.id) || 0,
      })),
    };
  }, { forcar });
}

// Histórico persistente: grava métricas diárias por conta (mescla com o que já existe).
export async function gravarHistorico(empresaId, contaId, diario) {
  if (!diario?.length) return;
  const p = `historico/${empresaId}/${contaId}.json`;
  const h = (await getJSON(p)) || { dias: {} };
  for (const d of diario) h.dias[d.data] = d;
  h.atualizadoEm = new Date().toISOString();
  await putJSON(p, h);
}

export async function lerHistorico(empresaId, contaId) {
  return (await getJSON(`historico/${empresaId}/${contaId}.json`)) || { dias: {} };
}

export { periodo, somar };
