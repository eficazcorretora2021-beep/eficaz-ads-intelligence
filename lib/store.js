// Armazenamento persistente: Vercel Blob privado (produção) ou pasta local (desenvolvimento).
import fs from 'node:fs/promises';
import path from 'node:path';

const useBlob = !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const LOCAL_DIR = process.env.LOCAL_DATA_DIR || path.join(process.cwd(), '.data');
let blobMod = null;
async function blob() {
  if (!blobMod) blobMod = await import('@vercel/blob');
  return blobMod;
}

function clean(p) {
  return String(p).replace(/[^a-zA-Z0-9_./-]/g, '_').replace(/[.][.]+/g, '.');
}

export async function getJSON(p, fallback = null) {
  p = clean(p);
  if (useBlob) {
    const { get } = await blob();
    try {
      const r = await get(p, { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200 || !r.stream) return fallback;
      const txt = await new Response(r.stream).text();
      return JSON.parse(txt);
    } catch (e) {
      if (/not.?found|404/i.test(String(e?.message || e))) return fallback;
      throw e;
    }
  }
  try {
    return JSON.parse(await fs.readFile(path.join(LOCAL_DIR, p), 'utf8'));
  } catch {
    return fallback;
  }
}

export async function putJSON(p, data) {
  p = clean(p);
  const body = JSON.stringify(data);
  if (useBlob) {
    const { put } = await blob();
    await put(p, body, {
      access: 'private',
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: 'application/json',
      cacheControlMaxAge: 60,
    });
    return;
  }
  const full = path.join(LOCAL_DIR, p);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, body);
}

export async function delJSON(p) {
  p = clean(p);
  if (useBlob) {
    const { del } = await blob();
    try { await del(p); } catch { /* inexistente */ }
    return;
  }
  try { await fs.unlink(path.join(LOCAL_DIR, p)); } catch { /* inexistente */ }
}

export async function listPaths(prefix) {
  prefix = clean(prefix);
  if (useBlob) {
    const { list } = await blob();
    const out = [];
    let cursor;
    do {
      const r = await list({ prefix: prefix || undefined, cursor, limit: 1000 });
      for (const b of r.blobs) out.push(b.pathname);
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  }
  const base = path.join(LOCAL_DIR, prefix);
  const out = [];
  async function walk(dir) {
    let ents = [];
    try { ents = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) await walk(f);
      else out.push(path.relative(LOCAL_DIR, f));
    }
  }
  await walk(prefix ? path.dirname(base) : LOCAL_DIR);
  return out.filter((x) => x.startsWith(prefix));
}
