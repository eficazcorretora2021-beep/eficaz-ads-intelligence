// Faixa no topo do portal quando a autorização da Meta está perto de vencer ou venceu.
(async function () {
  const el = document.getElementById('avisoGlobal'); if (!el) return;
  let d;
  try { const r = await fetch('/api/conexoes?acao=meta', { credentials: 'same-origin' }); if (!r.ok) return; d = await r.json(); } catch (_) { return; }
  const m = d.meta;
  const data = (iso) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Recife' });
  const renovar = d.admin ? ' <a class="btn peq" href="/api/auth/login">Renovar agora</a>' : ' Peça a um administrador para renovar.';
  let msg = '';
  if (!m) msg = '<b>Nenhuma conta da Meta conectada.</b> O painel não consegue buscar dados.';
  else if (m.dias !== null && m.dias < 0) msg = `<b>A autorização da Meta venceu em ${data(m.venceEm)}.</b> O painel parou de buscar dados novos.`;
  else if (m.dias !== null && m.dias <= 10) msg = `<b>A autorização da Meta vence em ${data(m.venceEm)}</b> (${m.dias === 0 ? 'hoje' : `faltam ${m.dias} dia(s)`}). Depois disso, o painel para de buscar dados.`;
  if (!msg) return;
  el.innerHTML = `${msg}${renovar} <a href="/conexoes.html">Ver conexões</a>`;
  el.style.cssText = 'background:#fff4e0;border-bottom:1px solid #f3d999;color:#6b4e00;padding:10px 18px;font-size:14px';
  el.hidden = false;
})();
