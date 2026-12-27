// Conexões e cópias de segurança: estado real de cada fonte, aviso de vencimento da Meta e backup dos dados.
import { verify, parseCookies } from '../lib/security.js';
import { obterAcesso } from '../lib/data.js';
import { estadoConexoes, resumoMeta } from '../lib/conexoes.js';
import { fazerBackup, montarCopia } from '../lib/backup.js';

function send(res, status, data, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(data));
}

async function papel(req) {
  const s = verify(parseCookies(req).eai_sessao);
  if (!s) return null;
  const acesso = await obterAcesso();
  if (s.uid === acesso.proprietarioId) return 'proprietario';
  return acesso.usuarios.find((u) => u.id === s.uid)?.papel || null;
}

export default async function handler(req, res) {
  try {
    const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams.entries());
    const acao = q.acao || 'estado';
    if (acao === 'cron') {
      const segredo = process.env.CRON_SECRET;
      if (!segredo || req.headers.authorization !== `Bearer ${segredo}`) return send(res, 401, { erro: 'Não autorizado.' });
      return send(res, 200, { ok: true, backup: await fazerBackup() });
    }
    const p = await papel(req);
    if (!p) return send(res, 401, { erro: 'Faça login com a Meta para continuar.' });
    const admin = p === 'proprietario' || p === 'admin';
    if (acao === 'estado') return send(res, 200, { ...(await estadoConexoes()), admin });
    if (acao === 'meta') return send(res, 200, { meta: await resumoMeta(), admin });
    if (!admin) return send(res, 403, { erro: 'Apenas administradores podem realizar esta ação.' });
    if (acao === 'backup' && req.method === 'POST') return send(res, 200, await fazerBackup());
    if (acao === 'baixar') {
      const dia = new Date().toISOString().slice(0, 10);
      return send(res, 200, await montarCopia(), { 'Content-Disposition': `attachment; filename="eficaz-ads-backup-${dia}.json"` });
    }
    return send(res, 404, { erro: 'Ação desconhecida.' });
  } catch (e) {
    return send(res, e.status || 500, { erro: e.message || 'Erro inesperado.' });
  }
}
