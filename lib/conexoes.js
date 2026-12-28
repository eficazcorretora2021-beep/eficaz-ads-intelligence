// Estado real de cada fonte de dados do portal. Cada item é conferido na hora (quando possível);
// nada é marcado como "funcionando" só porque existe na tela.
import { graph, SCOPES } from './meta.js';
import { obterConexao, listarEmpresas } from './data.js';
import { lerSeguidores } from './seguidores.js';
import { estadoBackup } from './backup.js';
import { getJSON, putJSON } from './store.js';
import { encrypt, decrypt } from './security.js';
import { estadoGsc, googlePronto } from './google.js';

const DIA = 86400000;
export const SITE_URL = (process.env.SITE_URL || 'https://www.oticaeficaz.com.br').replace(/[/]$/, '');
export const AVISO_DIAS = 10;

const item = (id, nome, estado, detalhe, extra = {}) => ({ id, nome, estado, detalhe, ...extra });
const fData = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Recife' }) : '');

async function comTempo(p, ms = 6000) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Tempo esgotado.')), ms))]);
}

export function diasRestantes(expiraEm, agora = Date.now()) {
  if (!expiraEm) return null;
  return Math.floor((new Date(expiraEm).getTime() - agora) / DIA);
}

async function meta() {
  const c = await obterConexao().catch(() => null);
  if (!c) return { conexao: null, itens: [item('meta', 'Meta (anúncios)', 'nao_conectado', 'Nenhuma conta da Meta conectada.', { acao: 'conectar_meta' })] };
  let expiraEm = c.expiraEm; let dadosExpiram = null; let valido = null; let escopos = c.escopos || []; let erroTeste = null;
  try {
    const app = `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;
    const d = (await comTempo(graph('debug_token', { input_token: c.token }, app))).data || {};
    valido = !!d.is_valid;
    if (d.expires_at) expiraEm = new Date(d.expires_at * 1000).toISOString();
    else if (d.expires_at === 0) expiraEm = null;
    if (d.data_access_expires_at) dadosExpiram = new Date(d.data_access_expires_at * 1000).toISOString();
    if (Array.isArray(d.scopes)) escopos = d.scopes;
  } catch (e) { erroTeste = e.message; }
  // Vale o prazo que vencer primeiro: o token ou o acesso aos dados.
  const prazos = [expiraEm, dadosExpiram].filter(Boolean).sort();
  const vence = prazos[0] || null;
  const dias = diasRestantes(vence);
  let estado = 'ok'; let detalhe = `Conectado como ${c.nome} desde ${fData(c.conectadoEm)}.`;
  if (valido === false || (dias !== null && dias < 0)) { estado = 'erro'; detalhe += ' A autorização venceu ou foi retirada. Conecte de novo.'; }
  else if (dias !== null && dias <= AVISO_DIAS) { estado = 'atencao'; detalhe += ` A autorização vence em ${fData(vence)} (${dias} dia(s)). Renove agora.`; }
  else if (vence) detalhe += ` A autorização vale até ${fData(vence)}.`;
  else if (valido) detalhe += ' A Meta não informou data de vencimento.';
  if (erroTeste) { estado = estado === 'ok' ? 'atencao' : estado; detalhe += ` Não foi possível testar agora: ${erroTeste}`; }
  const tem = (p) => escopos.includes(p);
  const faltam = SCOPES.filter((p) => p !== 'public_profile' && !tem(p));
  const itens = [item('meta', 'Meta (anúncios)', estado, detalhe, { venceEm: vence, dias, testadoAgora: !erroTeste, acao: 'conectar_meta' })];
  itens.push(tem('instagram_manage_insights')
    ? item('ig_insights', 'Instagram: alcance, visualizações e visitas', 'ok', 'Permissão concedida.')
    : item('ig_insights', 'Instagram: alcance, visualizações e visitas', 'nao_conectado', 'Falta a permissão instagram_manage_insights no app da Meta. Enquanto isso o painel mostra "indisponível".', { quem: 'voce', passo: 'Adicionar a permissão no painel de desenvolvedor da Meta e entrar de novo aqui. Leva uns 10 minutos e eu guio tela a tela.' }));
  itens.push(tem('read_insights')
    ? item('fb_insights', 'Página do Facebook: insights', 'ok', 'Permissão concedida.')
    : item('fb_insights', 'Página do Facebook: insights', 'nao_conectado', 'Falta a permissão read_insights no app da Meta.', { quem: 'voce', passo: 'Mesmo caminho da permissão do Instagram, no mesmo momento.' }));
  return { conexao: { usuario: c.nome, venceEm: vence, dias, faltam }, itens };
}

async function seguidores() {
  const empresas = await listarEmpresas().catch(() => []);
  const ids = [...new Set(empresas.flatMap((e) => e.instagrams || []))];
  if (!ids.length) return item('ig_seguidores', 'Instagram: seguidores por dia', 'nao_conectado', 'Nenhum perfil do Instagram ligado a uma empresa.');
  const ultimos = await Promise.all(ids.map(async (id) => Object.keys((await lerSeguidores(id)).dias || {}).sort().pop() || null));
  const ultimo = ultimos.filter(Boolean).sort().pop();
  if (!ultimo) return item('ig_seguidores', 'Instagram: seguidores por dia', 'atencao', 'Ainda não há nenhum registro gravado.');
  const atraso = Math.floor((Date.now() - new Date(`${ultimo}T23:59:00-03:00`).getTime()) / DIA);
  return item('ig_seguidores', 'Instagram: seguidores por dia', atraso > 1 ? 'atencao' : 'ok',
    `${ids.length} perfil(is). Último registro: ${ultimo.split('-').reverse().join('/')}.${atraso > 1 ? ' A gravação diária parou: confira a conexão com a Meta.' : ''}`);
}

async function backup() {
  const b = await estadoBackup().catch(() => null);
  if (!b?.ultimo) return item('backup', 'Cópia de segurança dos dados', 'atencao', 'Nenhuma cópia feita ainda. A primeira sai na próxima rodada diária ou pelo botão abaixo.');
  const atraso = Math.floor((Date.now() - new Date(b.ultimo).getTime()) / DIA);
  return item('backup', 'Cópia de segurança dos dados', atraso > 1 || b.falhas ? 'atencao' : 'ok',
    `Última cópia em ${new Date(b.ultimo).toLocaleString('pt-BR', { timeZone: 'America/Recife' })}, ${b.total} arquivo(s), ${b.copias} cópia(s) guardada(s).${b.falhas ? ` ${b.falhas} arquivo(s) falharam.` : ''} As cópias ficam no mesmo armazenamento: baixe uma de vez em quando para ter uma cópia fora.`);
}

async function site() {
  const nome = `Site da ótica (${SITE_URL.replace(/^https?:[/][/]/, '')})`;
  try {
    const r = await comTempo(fetch(`${SITE_URL}/`, { headers: { 'User-Agent': 'EficazAdsIntelligence/1.0 (verificacao de etiquetas)' } }));
    const html = await r.text();
    const ini = html.indexOf('window.OE='); const fim = ini >= 0 ? html.indexOf('</script>', ini) : -1;
    const bruto = fim > ini ? html.slice(ini + 'window.OE='.length, fim).trim().replace(/;$/, '') : null;
    let tags = null;
    try { tags = bruto ? JSON.parse(bruto).tags || {} : null; } catch { tags = null; }
    const gtm = tags?.gtm || (html.match(/GTM-[A-Z0-9]+/) || [])[0] || '';
    const ga4 = tags?.ga4 || (html.match(/G-[A-Z0-9]{6,}/) || [])[0] || '';
    const pixel = tags?.pixel || '';
    const partes = [`Google Analytics 4: ${ga4 ? `instalado (${ga4})` : 'não instalado'}`, `Pixel da Meta: ${pixel ? 'instalado' : 'não instalado'}`, `Gerenciador de Tags: ${gtm ? `presente (${gtm})` : 'ausente'}`];
    return item('site', nome, ga4 ? 'ok' : 'atencao', `${partes.join(' · ')}. Conferido agora.`);
  } catch (e) {
    return item('site', nome, 'erro', `Não foi possível abrir o site agora: ${e.message}`);
  }
}


// ---------- Resumo do site (visitas, cliques e contatos; só números) ----------
export async function chaveSite() {
  const c = await getJSON('config/site.json');
  if (!c?.chave) return null;
  try { return decrypt(c.chave); } catch { return null; }
}

export async function buscarResumoSite({ desde, ate } = {}, chave) {
  chave = chave || await chaveSite();
  if (!chave) throw Object.assign(new Error('A chave do site ainda não foi cadastrada. Cadastre em Conexões e cópias.'), { status: 409, codigo: 'SEM_CHAVE_SITE' });
  const u = new URL(`${SITE_URL}/api/resumo.php`);
  if (desde) u.searchParams.set('desde', desde);
  if (ate) u.searchParams.set('ate', ate);
  const r = await comTempo(fetch(u, { headers: { Authorization: `Bearer ${chave}`, 'User-Agent': 'EficazAdsIntelligence/1.0' } }), 15000);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw Object.assign(new Error('O site recusou a chave. Copie de novo em Configurações > Integrações, no painel do site.'), { status: 409, codigo: 'CHAVE_SITE_INVALIDA' });
  if (r.status === 404) throw Object.assign(new Error('O site ainda não tem o resumo para o portal publicado.'), { status: 409, codigo: 'SITE_SEM_RESUMO' });
  if (!r.ok) throw Object.assign(new Error(j.erro || `O site respondeu com erro ${r.status}.`), { status: 502 });
  return j;
}

export async function salvarChaveSite(chave) {
  chave = String(chave || '').trim();
  if (!/^oe_[A-Za-z0-9_-]{20,80}$/.test(chave)) throw Object.assign(new Error('Chave em formato inválido. Ela começa com oe_.'), { status: 400 });
  await buscarResumoSite({}, chave); // só salva se o site aceitar
  await putJSON('config/site.json', { chave: encrypt(chave), salvaEm: new Date().toISOString() });
  return { ok: true };
}

async function gscItem() {
  const nome = 'Google Search Console';
  try {
    const g = await estadoGsc();
    if (g.estado === 'sem_cliente') return item('gsc', nome, 'nao_conectado', 'O site já está no Search Console. Falta cadastrar aqui o acesso criado no Google Cloud (modo pessoal, gratuito).', { quem: 'voce', passo: 'Colar abaixo o ID do cliente e a chave secreta que o Google mostrou.' });
    if (g.estado === 'nao_ligado') return item('gsc', nome, 'nao_conectado', 'O acesso do portal já existe. Falta entrar com a conta Google e permitir a leitura.', { quem: 'voce', passo: 'Clicar em "Ligar o Search Console" abaixo e permitir.', acao: 'conectar_google' });
    if (g.estado === 'sem_site') return item('gsc', nome, 'erro', `A conta Google ligada não vê o site oticaeficaz.com.br. Ela vê: ${g.sites.join(', ') || 'nenhum site'}.`, { quem: 'voce', passo: 'Ligar de novo usando a conta que abre o Search Console.', acao: 'conectar_google' });
    return item('gsc', nome, 'ok', `Ligado desde ${fData(g.conectadoEm)}. Lendo as buscas do site oticaeficaz.com.br.`, { acao: 'conectar_google' });
  } catch (e) {
    return item('gsc', nome, 'erro', e.message, { quem: 'voce', passo: 'Ligar de novo em "Ligar o Search Console" abaixo.', acao: 'conectar_google' });
  }
}

async function resumoSiteItem() {
  const nome = 'Site: visitas, cliques e contatos';
  const chave = await chaveSite();
  if (!chave) return item('site_resumo', nome, 'nao_conectado', 'Falta cadastrar a chave do site.', { quem: 'voce', passo: 'Copiar a chave em Configurações > Integrações, no painel do site, e colar no campo abaixo.' });
  try {
    const j = await buscarResumoSite({}, chave);
    const visitas = (j.visitasDia || []).reduce((s, d) => s + (d.visitas || 0), 0);
    return item('site_resumo', nome, 'ok', `Ligado. Últimos 30 dias: ${visitas} visita(s). Primeiro registro do site: ${j.primeiroRegistro?.visitas ? j.primeiroRegistro.visitas.slice(0, 10).split('-').reverse().join('/') : 'nenhum ainda'}.`);
  } catch (e) {
    return item('site_resumo', nome, 'erro', e.message);
  }
}

const google = [
  ['ga4', 'Google Analytics 4', 'Ainda não ligado. O site já mede visitas e cliques por conta própria (linha "Site: visitas, cliques e contatos"), então este item é complemento.', 'voce', 'Criar uma propriedade do GA4 na conta Google da ótica e me passar o código que começa com G-. Eu coloco no site.'],
  ['gbp', 'Perfil da Empresa no Google', 'Ainda não ligado. Traria ligações, pedidos de rota e buscas que mostraram a loja no Google Maps.', 'voce', 'O Google exige um pedido de acesso, feito com a conta que administra o perfil. Eu preparo o texto do pedido; a resposta do Google pode levar semanas.'],
  ['ads_kw', 'Google Ads: Planejador de palavras-chave', 'Ainda não ligado. Traria quantas buscas por mês cada frase tem em Recife. Enquanto isso, a página "O que as pessoas procuram" mostra as frases sem números.', 'voce', 'Ter uma conta no Google Ads (abrir não custa nada). A liberação pelo portal depende de aprovação do Google.'],
];

export async function resumoMeta() { return (await meta()).conexao; }

export async function estadoConexoes() {
  const [m, seg, bk, st, sr, gsc] = await Promise.all([meta(), seguidores(), backup(), site(), resumoSiteItem(), gscItem()]);
  const ia = (process.env.AI_GATEWAY_API_KEY)
    ? item('ia_texto', 'Parecer em texto por IA', 'ok', 'Chave configurada.')
    : item('ia_texto', 'Parecer em texto por IA', 'nao_conectado', 'Desligado. O Gestor IA por regras funciona normalmente sem isso.', { quem: 'voce', passo: 'Decidir se quer pagar pelo uso (cobrança por texto gerado). Só ligamos com o seu ok.' });
  return {
    conferidoEm: new Date().toISOString(),
    meta: m.conexao,
    googlePronto: await googlePronto(),
    itens: [...m.itens, seg, st, sr, gsc, bk, ia, ...google.map(([id, nome, d, quem, passo]) => item(id, nome, 'nao_conectado', d, { quem, passo }))],
  };
}
