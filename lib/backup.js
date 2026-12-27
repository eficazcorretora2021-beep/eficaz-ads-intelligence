// Cópia de segurança dos dados do portal (Vercel Blob).
// Junta todos os arquivos JSON (menos cache e as próprias cópias) num único arquivo por dia,
// guardado em backups/AAAA-MM-DD.json. Mantém as últimas 30 cópias. Nada é apagado dos dados originais.
import { getJSON, putJSON, delJSON, listPaths } from './store.js';
import { hojeSP } from './seguidores.js';

const MANTER = 30;
const ignorar = (p) => p.startsWith('cache/') || p.startsWith('backups/');

export async function montarCopia() {
  const caminhos = (await listPaths('')).filter((p) => !ignorar(p)).sort();
  const arquivos = {};
  const falhas = [];
  for (const p of caminhos) {
    try { arquivos[p] = await getJSON(p); } catch (e) { falhas.push({ arquivo: p, erro: String(e?.message || e) }); }
  }
  return { tipo: 'eficaz-ads-intelligence-backup', versao: 1, criadoEm: new Date().toISOString(), total: caminhos.length, falhas, arquivos };
}

export async function fazerBackup() {
  const copia = await montarCopia();
  const dia = hojeSP();
  await putJSON(`backups/${dia}.json`, copia);
  const antigos = (await listPaths('backups/')).sort().reverse().slice(MANTER);
  for (const p of antigos) await delJSON(p);
  const estado = { ultimo: copia.criadoEm, arquivo: `backups/${dia}.json`, total: copia.total, falhas: copia.falhas.length };
  await putJSON('config/backup.json', estado);
  return estado;
}

export async function estadoBackup() {
  const estado = await getJSON('config/backup.json');
  const copias = (await listPaths('backups/')).sort().reverse();
  return { ...(estado || { ultimo: null }), copias: copias.length, maisRecente: copias[0] || null };
}
