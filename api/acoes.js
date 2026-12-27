// Diagnóstico: mostra, por campanha, todas as ações que a Meta registrou e como o portal conta cada uma.
// Usado pela página "Guia das métricas" para explicar a quantidade de leads e conversas.
import { verify, parseCookies } from '../lib/security.js';
import { listarEmpresas, obterAcesso, tokenMeta, comCache } from '../lib/data.js';
import { insights, normalizar, campanhasDaConta, periodo, CATEGORIAS } from '../lib/metrics.js';
import { MetaError, explicarErro } from '../lib/meta.js';

// Nomes em português das ações mais comuns (as demais aparecem com o código da Meta).
const NOMES = {
  lead: 'Lead (total da Meta)',
  'onsite_conversion.lead_grouped': 'Lead por formulário da Meta',
  'offsite_conversion.fb_pixel_lead': 'Lead no site (pixel)',
  onsite_web_lead: 'Lead no site',
  leadgen_grouped: 'Lead por formulário (agrupado)',
  'onsite_conversion.messaging_conversation_started_7d': 'Conversa iniciada',
  'onsite_conversion.messaging_first_reply': 'Primeira resposta na conversa',
  'onsite_conversion.messaging_user_depth_2_message_send': 'Conversa com 2+ mensagens do cliente',
  'onsite_conversion.messaging_user_depth_3_message_send': 'Conversa com 3+ mensagens do cliente',
  'onsite_conversion.messaging_block': 'Bloqueio na conversa',
  'onsite_conversion.total_messaging_connection': 'Conexões por mensagem',
  link_click: 'Clique no link',
  landing_page_view: 'Visualização da página de destino',
  post_engagement: 'Engajamento com a publicação',
  page_engagement: 'Engajamento com a página',
  post_reaction: 'Reação na publicação',
  comment: 'Comentário',
  post: 'Compartilhamento',
  'onsite_conversion.post_save': 'Salvamento',
  video_view: 'Visualização de vídeo (3s)',
  like: 'Curtida na página',
  omni_purchase: 'Compra',
  purchase: 'Compra',
  'offsite_conversion.fb_pixel_purchase': 'Compra no site (pixel)',
  contact_total: 'Contato (total)',
  'onsite_conversion.flow_complete': 'Formulário de mensagem concluído',
};
const CONTA_LEAD = new Set(['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_web_lead']);

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

export default async function handler(req, res) {
  try {
    const s = verify(parseCookies(req).eai_sessao);
    if (!s) return send(res, 401, { erro: 'Faça login com a Meta para continuar.' });
    const acesso = await obterAcesso();
    const ok = s.uid === acesso.proprietarioId || acesso.usuarios.some((u) => u.id === s.uid);
    if (!ok) return send(res, 401, { erro: 'Faça login com a Meta para continuar.' });

    const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams.entries());
    const per = periodo(q.preset, q.since, q.until);
    const token = await tokenMeta();
    const empresas = await listarEmpresas();
    const sel = q.empresa === 'todas' ? empresas : empresas.filter((e) => e.id === (q.empresa || empresas[0]?.id));
    const contas = [...new Set(sel.flatMap((e) => e.contas))];

    const resultado = await Promise.all(contas.map(async (contaId) => {
      try {
        const d = await comCache(`acoes:${contaId}:${per.since}:${per.until}`, async () => {
          const [camps, linhas] = await Promise.all([
            campanhasDaConta(contaId, token),
            insights(contaId, per, token, { level: 'campaign', extraFields: 'campaign_id' }),
          ]);
          const porId = new Map(linhas.map((r) => [r.campaign_id, r]));
          const campanhas = camps.filter((c) => porId.has(c.id)).map((c) => {
            const r = porId.get(c.id);
            const m = normalizar(r);
            const usaLeadTotal = (r.actions || []).some((a) => a.action_type === 'lead');
            const acoes = (r.actions || []).map((a) => {
              let contaComo = null;
              if (a.action_type === 'onsite_conversion.messaging_conversation_started_7d') contaComo = 'Conversas iniciadas';
              else if (a.action_type === 'lead' || (!usaLeadTotal && CONTA_LEAD.has(a.action_type))) contaComo = 'Leads';
              return { tipo: a.action_type, nome: NOMES[a.action_type] || null, valor: Number(a.value || 0), contaComo };
            }).sort((x, y) => y.valor - x.valor);
            return {
              id: c.id, nome: c.nome, objetivo: c.objetivoNome, categoria: c.categoria, categoriaNome: CATEGORIAS[c.categoria],
              metasOtimizacao: c.metasOtimizacao, investimento: m.investimento, leads: m.leads, conversas: m.conversas, acoes,
            };
          }).sort((a, b) => b.investimento - a.investimento);
          return { contaId, campanhas };
        });
        return d;
      } catch (e) {
        return { contaId, erro: e instanceof MetaError ? explicarErro(e).motivo : e.message, campanhas: [] };
      }
    }));
    return send(res, 200, { periodo: per, contas: resultado });
  } catch (e) {
    const status = e.status && e.status < 600 ? e.status : 500;
    return send(res, status, { erro: e.message, codigo: e.codigo || null });
  }
}
