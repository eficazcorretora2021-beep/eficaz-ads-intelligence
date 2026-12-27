/* Eficaz Ads Intelligence — interface (pt-BR) */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IND = '<span class="neu">indisponível</span>';

const st = {
  sessao: null, empresas: [], descoberta: null,
  empresa: localStorage.getItem('eai_empresa') || null,
  filtros: JSON.parse(localStorage.getItem('eai_filtros') || '{"preset":"7d","comparar":true,"escopo":"empresa","alvo":""}'),
  graficos: [],
};

// ---------- Formatação ----------
const fmtN = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? null : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const fBRL = (v) => (v === null || v === undefined ? IND : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fNum = (v, d = 0) => (fmtN(v, d) ?? IND);
const fPct = (v, d = 2) => (v === null || v === undefined ? IND : `${fmtN(v, d)}%`);
const fData = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const fDia = (d) => (d ? d.split('-').reverse().join('/') : '');
const STATUS = { ativa: 'Ativa', pausada: 'Pausada', encerrada: 'Encerrada', em_analise: 'Em análise', com_problemas: 'Com problemas' };
const tagStatus = (s) => `<span class="tag ${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const tagClasse = (c) => `<span class="tag ${esc(c.split(' ')[0])}">${esc(c)}</span>`;
const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

function delta(atual, ant, { custo = false } = {}) {
  if (!st.filtros.comparar) return '';
  if (atual === null || atual === undefined || ant === null || ant === undefined || ant === 0) return '<span class="neu">sem base de comparação</span>';
  const d = ((atual - ant) / Math.abs(ant)) * 100;
  if (Math.abs(d) < 0.05) return '<span class="neu">= estável</span>';
  const bom = custo ? d < 0 : d > 0;
  return `<span class="${bom ? 'pos' : 'neg'}">${d > 0 ? '▲' : '▼'} ${fmtN(Math.abs(d), 1)}%</span> <span class="neu">vs. anterior</span>`;
}

// ---------- API ----------
async function api(path, opts = {}) {
  const r = await fetch(`/api/${path}`, {
    method: opts.method || 'GET', credentials: 'same-origin',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { location.hash = '#/login'; throw new Error(j.erro || 'Sessão expirada.'); }
  if (!r.ok) {
    const e = new Error(j.erro || `Erro ${r.status}`);
    e.detalhe = j.detalhe; e.codigo = j.codigo;
    throw e;
  }
  return j;
}
function qs(extra = {}) {
  const f = st.filtros;
  const p = new URLSearchParams({ empresa: st.empresa || '', preset: f.preset });
  if (f.preset === 'personalizado') { p.set('since', f.since || ''); p.set('until', f.until || ''); }
  if (f.escopo !== 'empresa' && f.alvo && st.empresa !== 'todas') { p.set('escopo', f.escopo); p.set('alvo', f.alvo); }
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}
function salvarFiltros() { localStorage.setItem('eai_filtros', JSON.stringify(st.filtros)); }

function carregando(txt = 'Consultando a Meta…') { app.innerHTML = `<div class="carregando"><div class="spinner"></div>${esc(txt)}</div>`; }
function caixaErro(e) {
  if (e.codigo === 'SEM_CONEXAO' || e.codigo === 'CONEXAO_EXPIRADA') {
    return `<div class="erro"><b>${esc(e.message)}</b><br><a class="btn" style="margin-top:8px;display:inline-block" href="/api/auth/login">Conectar com a Meta</a></div>`;
  }
  const d = e.detalhe;
  return `<div class="erro"><b>${esc(e.message)}</b>${d?.detalheMeta ? `<br><span class="mini">Meta: ${esc(d.detalheMeta)}</span>` : ''}${d?.permissaoNecessaria ? `<br>Permissão necessária: <code>${esc(d.permissaoNecessaria)}</code>` : ''}</div>`;
}
function listaErros(erros) {
  if (!erros?.length) return '';
  return `<div class="erro"><b>Alguns ativos não puderam ser consultados:</b><ul>${erros.map((x) => `<li>${esc(x.empresa ? `${x.empresa} · ` : '')}${esc(x.conta || x.recurso || '')}: ${esc(x.motivo)}${x.permissaoNecessaria ? ` — permissão necessária: <code>${esc(x.permissaoNecessaria)}</code>` : ''}${x.detalheMeta ? `<br><span class="mini">Meta: ${esc(x.detalheMeta)}</span>` : ''}</li>`).join('')}</ul></div>`;
}
function limparGraficos() { st.graficos.forEach((g) => g.destroy()); st.graficos = []; }

// ---------- Estrutura ----------
async function iniciar() {
  try { st.sessao = await api('sessao'); } catch { st.sessao = { autenticado: false }; }
  window.addEventListener('hashchange', rotear);
  $('#btnSair').onclick = async () => { await api('auth/logout', { method: 'POST' }); location.hash = '#/login'; location.reload(); };
  $('#selEmpresa').onchange = (ev) => {
    st.empresa = ev.target.value; localStorage.setItem('eai_empresa', st.empresa);
    st.filtros.escopo = 'empresa'; st.filtros.alvo = ''; salvarFiltros(); rotear();
  };
  if (st.sessao.autenticado) await carregarEmpresas();
  rotear();
}

async function carregarEmpresas() {
  const r = await api('empresas');
  st.empresas = r.empresas;
  if (!st.empresa || (st.empresa !== 'todas' && !st.empresas.some((e) => e.id === st.empresa))) st.empresa = st.empresas[0]?.id || 'todas';
  const sel = $('#selEmpresa');
  sel.innerHTML = st.empresas.map((e) => `<option value="${esc(e.id)}">${esc(e.nome)}</option>`).join('')
    + '<option value="todas">— Todas as empresas (consolidado) —</option>';
  sel.value = st.empresa;
  const emp = st.empresas.find((e) => e.id === st.empresa);
  document.documentElement.style.setProperty('--marca', emp?.cor || '#0f62fe');
}

function rotear() {
  limparGraficos();
  const h = location.hash.replace(/^#\/?/, '') || 'painel';
  const [rota, ...resto] = h.split('?')[0].split('/');
  const params = new URLSearchParams(h.split('?')[1] || '');
  const s = st.sessao;
  const logado = s?.autenticado;
  $('#topo').hidden = !logado; $('#menu').hidden = !logado;
  if (logado) {
    $('#usuario').textContent = `${s.usuario.nome} · ${s.usuario.papel === 'proprietario' ? 'Proprietário' : s.usuario.papel === 'admin' ? 'Administrador' : 'Leitor'}`;
    $$('nav.menu a').forEach((a) => a.classList.toggle('ativo', a.dataset.r === rota || (rota === 'campanha' && a.dataset.r === 'campanhas') || (rota === 'empresa' && a.dataset.r === 'empresas')));
  }
  if (!s?.metaConfigurada && rota !== 'privacidade') return telaConfigurar();
  if (!logado) return telaLogin(params.get('erro'));
  const telas = { painel: telaPainel, campanhas: telaCampanhas, campanha: () => telaCampanha(resto[0]), ia: telaIA, portfolios: () => telaPortfolios(params), empresas: telaEmpresas, empresa: () => telaEmpresa(resto[0]), comparar: telaComparar, historico: telaHistorico, relatorio: telaRelatorio, config: telaConfig, login: telaPainel, configurar: telaConfigurar };
  (telas[rota] || telaPainel)();
}

// ---------- Login e configuração ----------
function telaLogin(erro) {
  app.innerHTML = `<div class="centro card">
    <h1>EFICAZ ADS INTELLIGENCE</h1>
    <p class="sub">Central inteligente de gestão de tráfego pago, multiempresas e multiportfólios Meta.</p>
    ${erro ? `<div class="erro">${esc(erro)}</div>` : ''}
    <p><a class="btn" href="/api/auth/login">Entrar com a Meta (Facebook)</a></p>
    <p class="mini">A autenticação é feita pela própria Meta (OAuth). Este sistema nunca solicita nem armazena sua senha do Facebook.
    Acesso somente leitura aos dados de anúncios, portfólios, páginas e Instagram que você autorizar.</p>
    <p class="mini"><a href="/privacidade.html">Política de privacidade</a> · <a href="/exclusao-de-dados.html">Exclusão de dados</a></p></div>`;
}

function telaConfigurar() {
  const s = st.sessao || {};
  const url = s.urlBase || location.origin;
  $('#topo').hidden = true; $('#menu').hidden = true;
  app.innerHTML = `<div class="card" style="max-width:860px;margin:4vh auto">
  <h1>Configuração inicial: conexão oficial com a Meta</h1>
  <p class="sub">O sistema já está publicado. Para ativar o login com a Meta, é preciso criar um aplicativo no painel de desenvolvedores da Meta (uma única vez) e informar o <b>ID do App</b> e a <b>Chave Secreta</b>.</p>
  <ol class="passos">
    <li>Acesse <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener">developers.facebook.com/apps</a> com o seu Facebook e clique em <b>Criar app</b>.</li>
    <li>Caso de uso: escolha <b>Outro</b> → tipo <b>Empresa</b> (Business). Nome sugerido: <i>Eficaz Ads Intelligence</i>. Vincule ao portfólio empresarial <code>1069170528024816</code>.</li>
    <li>No painel do app, adicione os produtos <b>Login do Facebook para Empresas</b> e <b>API de Marketing</b>.</li>
    <li>Em <b>Login do Facebook › Configurações</b>, em <i>URIs de redirecionamento do OAuth válidos</i>, cole: <br><code>${esc(s.urlRetorno || `${url}/api/auth/callback`)}</code></li>
    <li>Em <b>Configurações do app › Básico</b>: preencha <i>URL da Política de Privacidade</i> com <code>${esc(url)}/privacidade.html</code> e <i>Exclusão de dados</i> com <code>${esc(url)}/exclusao-de-dados.html</code>. Em <i>Domínios do app</i>, informe <code>${esc(new URL(url).host)}</code>.</li>
    <li>Copie o <b>ID do Aplicativo</b> e a <b>Chave Secreta do Aplicativo</b> e envie para a equipe configurar (variáveis <code>META_APP_ID</code> e <code>META_APP_SECRET</code>).</li>
  </ol>
  <div class="aviso">Enquanto o app estiver em <b>modo de desenvolvimento</b>, ele funciona para os usuários com função no próprio app (você, como administradora), acessando os ativos aos quais você tem permissão. Para que outras pessoas façam login, será necessário enviar o app para revisão da Meta (Acesso Avançado às permissões).</div>
  <p class="mini">Permissões que serão solicitadas: ${(s.permissoesSolicitadas || []).map((p) => `<code>${esc(p)}</code>`).join(' ')} · Graph API ${esc(s.versaoGraph || '')}</p></div>`;
}

// ---------- Filtros ----------
function barraFiltros({ escopo = true, atualizar } = {}) {
  const f = st.filtros; const s = st.sessao;
  const emp = st.empresas.find((e) => e.id === st.empresa);
  const desc = st.descoberta;
  let alvos = [];
  if (emp && f.escopo === 'bm') alvos = emp.portfolios.map((id) => ({ id, nome: desc?.portfolios?.find((p) => p.id === id)?.nome || id }));
  if (emp && f.escopo === 'conta') alvos = emp.contas.map((id) => ({ id, nome: desc?.contas?.find((c) => c.id === id)?.nome || id }));
  return `<div class="filtros noprint">
    <label>Período <select id="fPreset">${Object.entries(s.presets).map(([k, v]) => `<option value="${k}" ${k === f.preset ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <span id="fDatas" ${f.preset === 'personalizado' ? '' : 'hidden'}><input type="date" id="fSince" value="${esc(f.since || '')}"> até <input type="date" id="fUntil" value="${esc(f.until || '')}"></span>
    ${escopo && st.empresa !== 'todas' ? `<label>Visualizar <select id="fEscopo">
      <option value="empresa" ${f.escopo === 'empresa' ? 'selected' : ''}>Empresa inteira</option>
      <option value="bm" ${f.escopo === 'bm' ? 'selected' : ''}>Um portfólio (BM)</option>
      <option value="conta" ${f.escopo === 'conta' ? 'selected' : ''}>Uma conta de anúncios</option></select></label>
      ${f.escopo !== 'empresa' ? `<select id="fAlvo"><option value="">Selecione…</option>${alvos.map((a) => `<option value="${esc(a.id)}" ${a.id === f.alvo ? 'selected' : ''}>${esc(a.nome)}</option>`).join('')}</select>` : ''}` : ''}
    <label><input type="checkbox" id="fComp" ${f.comparar ? 'checked' : ''}> Comparar com período anterior</label>
    <span class="esp" style="flex:1"></span>
    ${atualizar ? '<button class="btn sec peq" id="fAtualizar">↻ Atualizar agora</button>' : ''}
  </div>`;
}
function ligarFiltros(recarregar) {
  const f = st.filtros;
  const ch = () => { salvarFiltros(); recarregar(false); };
  $('#fPreset').onchange = (e) => { f.preset = e.target.value; $('#fDatas').hidden = f.preset !== 'personalizado'; if (f.preset !== 'personalizado') ch(); };
  $('#fSince') && ($('#fSince').onchange = (e) => { f.since = e.target.value; if (f.since && f.until) ch(); });
  $('#fUntil') && ($('#fUntil').onchange = (e) => { f.until = e.target.value; if (f.since && f.until) ch(); });
  $('#fEscopo') && ($('#fEscopo').onchange = (e) => { f.escopo = e.target.value; f.alvo = ''; salvarFiltros(); if (f.escopo === 'empresa') ch(); else recarregar(false, true); });
  $('#fAlvo') && ($('#fAlvo').onchange = (e) => { f.alvo = e.target.value; ch(); });
  $('#fComp').onchange = (e) => { f.comparar = e.target.checked; ch(); };
  $('#fAtualizar') && ($('#fAtualizar').onclick = () => recarregar(true));
}
async function garantirDescoberta() {
  if (!st.descoberta) { try { st.descoberta = await api('descoberta'); } catch { st.descoberta = {}; } }
}

// ---------- Painel principal ----------
async function telaPainel(forcar = false, soFiltros = false) {
  await garantirDescoberta();
  const emp = st.empresas.find((e) => e.id === st.empresa);
  const titulo = st.empresa === 'todas' ? 'Todas as empresas' : emp?.nome || '';
  const cab = `<div class="linha"><h1>Painel principal · ${esc(titulo)}</h1></div>`;
  if (soFiltros) { app.innerHTML = cab + barraFiltros({ atualizar: true }); ligarFiltros(telaPainel); return; }
  app.innerHTML = cab + barraFiltros({ atualizar: true }) + '<div id="corpo"><div class="carregando"><div class="spinner"></div>Consultando a Meta…</div></div>';
  ligarFiltros(telaPainel);
  if (st.filtros.escopo !== 'empresa' && !st.filtros.alvo && st.empresa !== 'todas') { $('#corpo').innerHTML = '<div class="aviso">Selecione o portfólio ou a conta para visualizar.</div>'; return; }
  let d;
  try { d = await api(`painel?${qs(forcar ? { atualizar: 1 } : {})}`); } catch (e) { $('#corpo').innerHTML = caixaErro(e); return; }
  const a = d.totais.atual; const p = d.totais.anterior;
  const ig = d.instagram || [];
  const igSoma = (k, fonte = 'atual') => {
    const vals = ig.map((x) => x[fonte]?.[k]).filter((v) => v !== null && v !== undefined);
    return vals.length ? vals.reduce((s, v) => s + v, 0) : null;
  };
  const igMotivo = (k) => {
    if (!ig.length) return 'Nenhum perfil do Instagram vinculado a esta empresa (Empresas › editar).';
    const m = ig.map((x) => x.atual?.indisponivel?.[k] || x.atual?.indisponivel?.perfil).find(Boolean);
    if (m) return `${m.motivo}${m.permissaoNecessaria ? ` Permissão: ${m.permissaoNecessaria}.` : ''}${m.observacao ? ` ${m.observacao}` : ''}`;
    return ig.map((x) => x.atual?.notas?.[k]).find(Boolean) || '';
  };
  // Só soma quando todos os perfis têm o dado (senão o total ficaria incompleto).
  const igTodos = (k, fonte = 'atual') => (ig.length && ig.every((x) => x[fonte]?.[k] !== null && x[fonte]?.[k] !== undefined) ? igSoma(k, fonte) : null);
  const novos = igTodos('novosSeguidores'); const seg = igSoma('seguidoresAtuais');
  const baseSeg = igTodos('seguidoresInicio');
  const cresc = novos !== null && baseSeg ? (novos / baseSeg) * 100 : null;
  const novosAnt = igTodos('novosSeguidores', 'anterior');
  const desdeSeg = ig.map((x) => x.historicoSeguidoresDesde).filter(Boolean).sort().pop();
  const notaSeg = ig.length && desdeSeg && !ig.some((x) => x.atual?.fonteSeguidores === 'api') ? `<p class="sub">Novos seguidores e crescimento são calculados pelo histórico de seguidores que o sistema grava todo dia, desde <b>${fDia(desdeSeg)}</b>. Períodos que começam antes dessa data aparecem como indisponível.</p>` : '';
  const kpi = (rot, val, dif = '', dica = '') => `<div class="kpi"><div class="rot"><span>${rot}</span>${dica ? `<span class="info" title="${esc(dica)}">ⓘ</span>` : ''}</div><div class="val ${val === IND ? 'ind' : ''}">${val}</div><div class="dif">${dif}</div></div>`;
  const somadoTxt = a.alcanceSomado ? 'Soma do alcance de várias contas; a Meta não deduplica pessoas entre contas, então o valor real pode ser menor.' : '';
  const kpis = [
    kpi('Investimento total', fBRL(a.investimento), delta(a.investimento, p.investimento)),
    kpi('Alcance', fNum(a.alcance), delta(a.alcance, p.alcance), somadoTxt),
    kpi('Impressões', fNum(a.impressoes), delta(a.impressoes, p.impressoes)),
    kpi('Frequência', fNum(a.frequencia, 2), delta(a.frequencia, p.frequencia, { custo: true }), somadoTxt),
    kpi('Cliques (todos)', fNum(a.cliques), delta(a.cliques, p.cliques)),
    kpi('CTR', fPct(a.ctr), delta(a.ctr, p.ctr)),
    kpi('CPC', fBRL(a.cpc), delta(a.cpc, p.cpc, { custo: true })),
    kpi('CPM', fBRL(a.cpm), delta(a.cpm, p.cpm, { custo: true })),
    kpi('Conversas iniciadas', fNum(a.conversas), delta(a.conversas, p.conversas), 'Ação "messaging_conversation_started_7d" informada pela Meta.'),
    kpi('Custo por conversa', fBRL(a.custoConversa), delta(a.custoConversa, p.custoConversa, { custo: true }), 'Investimento total ÷ conversas (inclui gasto de campanhas de outros objetivos).'),
    kpi('Leads', fNum(a.leads), delta(a.leads, p.leads)),
    kpi('Custo por lead', fBRL(a.custoLead), delta(a.custoLead, p.custoLead, { custo: true }), 'Investimento total ÷ leads.'),
    kpi('Visualizações de vídeo', fNum(a.visualizacoesVideo), delta(a.visualizacoesVideo, p.visualizacoesVideo), 'Visualizações de 3 segundos (video_view).'),
    kpi('Interações', fNum(a.interacoes), delta(a.interacoes, p.interacoes), 'Engajamento com a publicação (post_engagement).'),
    kpi('Visitas ao perfil (Instagram)', igSoma('visitasPerfil') === null ? IND : fNum(igSoma('visitasPerfil')), delta(igSoma('visitasPerfil'), igSoma('visitasPerfil', 'anterior')), igMotivo('visitasPerfil')),
    kpi('Seguidores atuais (Instagram)', seg === null ? IND : fNum(seg), '', igMotivo('perfil')),
    kpi('Novos seguidores', novos === null ? IND : fNum(novos), delta(novos, novosAnt), igMotivo('novosSeguidores')),
    kpi('Crescimento de seguidores', cresc === null ? IND : fPct(cresc), '', `Novos seguidores ÷ seguidores no início do período. ${igMotivo('novosSeguidores')}`.trim()),
  ].join('');
  const camps = d.campanhas;
  app.querySelector('#corpo').innerHTML = `
    <p class="sub">Período: <b>${fDia(d.periodo.since)} a ${fDia(d.periodo.until)}</b> (${d.periodo.dias} dia(s))${st.filtros.comparar ? ` · comparado com ${fDia(d.periodo.anterior.since)} a ${fDia(d.periodo.anterior.until)}` : ''} ·
    Última atualização: <b>${fData(d.atualizadoEm)}</b> · ${d.escopo.contas.length} conta(s) de anúncios${d.moedas.length > 1 ? ` · <span class="neg">Atenção: contas com moedas diferentes (${esc(d.moedas.join(', '))})</span>` : ''}</p>
    ${listaErros(d.erros)}
    ${d.duplicadas.length ? `<div class="aviso">Contas atribuídas a mais de uma empresa foram contadas uma única vez no consolidado: ${d.duplicadas.map((x) => esc(`${x.conta} (${x.empresas.join(' e ')})`)).join('; ')}.</div>` : ''}
    ${!d.escopo.contas.length && !d.erros.length ? '<div class="aviso">Nenhuma conta de anúncios vinculada. Vincule contas em <a href="#/empresas">Empresas</a>.</div>' : ''}
    <div class="grade">${kpis}</div>
    ${notaSeg}
    <div class="dois" style="margin-top:14px">
      <div class="graf"><canvas id="g1"></canvas></div>
      <div class="graf"><canvas id="g2"></canvas></div>
    </div>
    <h2>Resultados por campanha</h2>
    ${tabelaCampanhas(camps, true)}
    <p class="rodape">Fonte: Meta Marketing API (${esc(st.sessao.versaoGraph)}) e Instagram Graph API. Métricas não fornecidas pela API são exibidas como “indisponível”. Atribuição padrão configurada em cada conta de anúncios.</p>`;
  ligarTabela();
  graficosDiarios(d.diario);
}

function graficosDiarios(diario) {
  if (!window.Chart || !diario.length) {
    $$('#g1,#g2').forEach((c) => { c.parentElement.innerHTML = `<div class="carregando">${diario.length ? 'Não foi possível carregar a biblioteca de gráficos.' : 'Sem dados diários no período.'}</div>`; });
    return;
  }
  const labels = diario.map((x) => fDia(x.data).slice(0, 5));
  const base = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom' } } };
  st.graficos.push(new Chart($('#g1'), {
    data: { labels, datasets: [
      { type: 'bar', label: 'Investimento (R$)', data: diario.map((x) => x.investimento), backgroundColor: '#9db9ff', yAxisID: 'y' },
      { type: 'line', label: 'Conversas', data: diario.map((x) => x.conversas), borderColor: '#14804a', backgroundColor: '#14804a', yAxisID: 'y1', tension: .3 },
      { type: 'line', label: 'Leads', data: diario.map((x) => x.leads), borderColor: '#e4572e', backgroundColor: '#e4572e', yAxisID: 'y1', tension: .3 },
    ] },
    options: { ...base, plugins: { ...base.plugins, title: { display: true, text: 'Investimento x resultados por dia' } }, scales: { y: { position: 'left', beginAtZero: true }, y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false } } } },
  }));
  st.graficos.push(new Chart($('#g2'), {
    type: 'line',
    data: { labels, datasets: [
      { label: 'CTR (%)', data: diario.map((x) => x.ctr), borderColor: '#0f62fe', yAxisID: 'y', tension: .3 },
      { label: 'CPC (R$)', data: diario.map((x) => x.cpc), borderColor: '#b7791f', yAxisID: 'y1', tension: .3 },
      { label: 'CPM (R$)', data: diario.map((x) => x.cpm), borderColor: '#8a94a6', yAxisID: 'y1', tension: .3, borderDash: [4, 4] },
    ] },
    options: { ...base, plugins: { ...base.plugins, title: { display: true, text: 'Eficiência diária (CTR, CPC, CPM)' } }, scales: { y: { position: 'left', beginAtZero: true }, y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false } } } },
  }));
}

function tabelaCampanhas(camps, resumida = false) {
  if (!camps.length) return '<div class="aviso">Nenhuma campanha com veiculação no período.</div>';
  const todas = st.empresa === 'todas';
  const orc = (o) => (o ? `${fBRL(o.valor)} ${o.tipo === 'diario' ? '/dia' : 'total'}${o.nivel === 'conjuntos' ? ' <span class="mini">(conjuntos)</span>' : ''}` : '<span class="neu">—</span>');
  return `<div class="tabela"><table><thead><tr>
    <th>Campanha</th>${todas ? '<th>Empresa</th>' : ''}<th>Objetivo</th><th>Status</th>${resumida ? '' : '<th class="n">Orçamento</th>'}
    <th class="n">Investimento</th>${resumida ? '' : '<th class="n">Alcance</th><th class="n">Impressões</th><th class="n">Frequência</th><th class="n">Cliques</th>'}
    <th class="n">CTR</th><th class="n">CPC</th><th class="n">CPM</th>${resumida ? '' : '<th class="n">Conversas</th><th class="n">Leads</th>'}
    <th>Resultado</th><th class="n">Custo por resultado</th>${resumida ? '' : '<th class="n">Visualizações</th><th class="n">Interações</th>'}
  </tr></thead><tbody>${camps.map((c) => `<tr class="clic" data-id="${esc(c.id)}">
    <td><b>${esc(c.nome)}</b><div class="mini">${esc(c.contaNome || '')}</div></td>${todas ? `<td>${esc(c.empresa)}</td>` : ''}
    <td>${esc(c.objetivoNome)}<div class="mini">${esc(st.sessao.categorias[c.categoria] || '')}</div></td><td>${tagStatus(c.status)}</td>
    ${resumida ? '' : `<td class="n">${orc(c.orcamento)}</td>`}
    <td class="n">${fBRL(c.atual.investimento)}</td>
    ${resumida ? '' : `<td class="n">${fNum(c.atual.alcance)}</td><td class="n">${fNum(c.atual.impressoes)}</td><td class="n">${fNum(c.atual.frequencia, 2)}</td><td class="n">${fNum(c.atual.cliques)}</td>`}
    <td class="n">${fPct(c.atual.ctr)}</td><td class="n">${fBRL(c.atual.cpc)}</td><td class="n">${fBRL(c.atual.cpm)}</td>
    ${resumida ? '' : `<td class="n">${fNum(c.atual.conversas)}</td><td class="n">${fNum(c.atual.leads)}</td>`}
    <td>${fNum(c.resultado.valor)} <span class="mini">${esc(c.resultado.nome)}</span></td><td class="n">${fBRL(c.resultado.custo)}<div class="mini">${esc(c.resultado.rotuloCusto)}</div></td>
    ${resumida ? '' : `<td class="n">${fNum(c.atual.visualizacoesVideo)}</td><td class="n">${fNum(c.atual.interacoes)}</td>`}
  </tr>`).join('')}</tbody></table></div>`;
}
function ligarTabela() { $$('tr.clic[data-id]').forEach((tr) => { tr.onclick = () => { location.hash = `#/campanha/${tr.dataset.id}`; }; }); }

// ---------- Análise de campanhas ----------
let abaStatus = 'ativa';
async function telaCampanhas(forcar = false, soFiltros = false) {
  await garantirDescoberta();
  const cab = '<h1>Análise de campanhas</h1><p class="sub">Clique em uma campanha para ver conjuntos, públicos, anúncios e criativos.</p>';
  if (soFiltros) { app.innerHTML = cab + barraFiltros({ atualizar: true }); ligarFiltros(telaCampanhas); return; }
  app.innerHTML = cab + barraFiltros({ atualizar: true }) + '<div id="corpo"><div class="carregando"><div class="spinner"></div>Carregando campanhas…</div></div>';
  ligarFiltros(telaCampanhas);
  if (st.filtros.escopo !== 'empresa' && !st.filtros.alvo && st.empresa !== 'todas') { $('#corpo').innerHTML = '<div class="aviso">Selecione o portfólio ou a conta.</div>'; return; }
  let d;
  try { d = await api(`painel?${qs(forcar ? { atualizar: 1 } : {})}`); } catch (e) { $('#corpo').innerHTML = caixaErro(e); return; }
  const grupos = { ativa: [], pausada: [], encerrada: [], todas: d.campanhas };
  for (const c of d.campanhas) (grupos[c.status] || grupos.pausada).push(c);
  const render = () => {
    $('#corpo').innerHTML = `<p class="sub">Última atualização: <b>${fData(d.atualizadoEm)}</b> · Exibindo campanhas com investimento no período ou ativas.</p>${listaErros(d.erros)}
      <div class="tabs noprint">${[['ativa', 'Ativas'], ['pausada', 'Pausadas'], ['encerrada', 'Encerradas'], ['todas', 'Todas']].map(([k, v]) => `<button data-k="${k}" class="${abaStatus === k ? 'ativo' : ''}">${v} (${grupos[k].length})</button>`).join('')}
      <a class="btn sec peq" style="margin-left:auto" href="/api/exportar?${qs({ tipo: 'campanhas' })}">⬇ Exportar CSV</a></div>
      ${tabelaCampanhas(grupos[abaStatus])}`;
    $$('.tabs button').forEach((b) => { b.onclick = () => { abaStatus = b.dataset.k; render(); }; });
    ligarTabela();
  };
  render();
}

async function telaCampanha(id, forcar = false) {
  carregando('Carregando detalhes da campanha…');
  let d;
  try { d = await api(`campanha/${encodeURIComponent(id)}?${qs(forcar ? { atualizar: 1 } : {})}`); } catch (e) { app.innerHTML = `<a href="#/campanhas">← Voltar</a>${caixaErro(e)}`; return; }
  const c = d.campanha;
  const cat = c.categoria;
  const pub = (p) => (p ? `<div class="mini">
      ${p.idade ? `Idade: ${esc(p.idade)} · ` : ''}Gênero: ${esc(p.generos)}${p.advantage ? ' · Público Advantage+' : ''}<br>
      ${p.locais.length ? `Locais: ${esc(p.locais.join(', '))}<br>` : ''}
      ${p.interesses.length ? `Interesses: ${esc(p.interesses.slice(0, 12).join(', '))}${p.interesses.length > 12 ? '…' : ''}<br>` : ''}
      ${p.publicosPersonalizados.length ? `Públicos personalizados: ${esc(p.publicosPersonalizados.join(', '))}<br>` : ''}
      ${p.exclusoes.length ? `Exclusões: ${esc(p.exclusoes.join(', '))}<br>` : ''}
      Posicionamentos: ${esc(p.posicionamentos.join(', '))}</div>` : '<span class="neu">indisponível</span>');
  const ord = [...d.anuncios].sort((a, b) => (b.metricas.investimento - a.metricas.investimento));
  app.innerHTML = `<a href="#/campanhas" class="noprint">← Voltar para campanhas</a>
    <h1>${esc(c.nome)}</h1>
    <p class="sub">${esc(c.empresa)} · ${esc(c.contaId)} · Categoria analisada: <b>${esc(c.categoriaNome)}</b> · Status Meta: ${esc(c.status)} · Período ${fDia(d.periodo.since)} a ${fDia(d.periodo.until)} · Atualizado em ${fData(d._atualizadoEm)}
    <button class="btn sec peq noprint" id="btnAtual">↻ Atualizar</button></p>
    <h2>Conjuntos de anúncios e públicos</h2>
    <div class="tabela"><table><thead><tr><th>Conjunto</th><th>Status</th><th>Público</th><th>Otimização</th><th class="n">Orçamento</th><th class="n">Investimento</th><th class="n">CTR</th><th class="n">CPM</th><th>Resultado</th><th class="n">Custo/resultado</th></tr></thead><tbody>
    ${d.conjuntos.map((s) => `<tr><td><b>${esc(s.nome)}</b></td><td><span class="tag">${esc(s.status)}</span></td><td style="max-width:360px">${pub(s.publico)}</td><td>${esc(s.metaOtimizacao || '')}</td>
      <td class="n">${s.orcamento ? `${fBRL(s.orcamento.valor)} ${s.orcamento.tipo === 'diario' ? '/dia' : 'total'}` : '—'}</td><td class="n">${fBRL(s.metricas.investimento)}</td><td class="n">${fPct(s.metricas.ctr)}</td><td class="n">${fBRL(s.metricas.cpm)}</td>
      <td>${fNum(s.resultado.valor)} <span class="mini">${esc(s.resultado.nome)}</span></td><td class="n">${fBRL(s.resultado.custo)}</td></tr>`).join('')}
    </tbody></table></div>
    <h2>Anúncios e criativos</h2>
    <p class="sub">Custo médio por resultado na campanha: <b>${fBRL(d.custoMedioResultado)}</b>. <span class="pos">Verde</span> = melhores resultados · <span class="neg">Vermelho</span> = consumindo verba sem entregar resultado proporcional.</p>
    <div class="anuncios">${ord.map((a) => `<div class="card anuncio ${a.destaque || ''}">
      ${a.criativo?.miniatura ? `<img src="${esc(a.criativo.miniatura)}" alt="Criativo" loading="lazy" referrerpolicy="no-referrer">` : '<div class="mini" style="height:60px">Prévia do criativo indisponível</div>'}
      <div style="margin-top:8px"><b>${esc(a.nome)}</b> <span class="tag">${esc(a.status)}</span></div>
      ${a.destaque === 'melhor' ? '<div class="pos"><b>★ Melhor desempenho</b></div>' : ''}${a.destaque === 'desperdicio' ? '<div class="neg"><b>⚠ Consumindo orçamento sem resultado satisfatório</b></div>' : ''}
      ${a.motivoDestaque ? `<div class="mini">${esc(a.motivoDestaque)}</div>` : ''}
      ${a.criativo?.titulo ? `<div class="mini"><b>Título:</b> ${esc(a.criativo.titulo)}</div>` : ''}
      ${a.criativo?.texto ? `<div class="mini" style="max-height:60px;overflow:hidden"><b>Texto:</b> ${esc(a.criativo.texto)}</div>` : ''}
      <div class="mini" style="margin-top:6px">Investimento ${fBRL(a.metricas.investimento)} · Impressões ${fNum(a.metricas.impressoes)} · CTR ${fPct(a.metricas.ctr)} · CPC ${fBRL(a.metricas.cpc)}<br>
      ${a.resultado ? `${esc(a.resultado.nome)}: <b>${fNum(a.resultado.valor)}</b> · ${esc(a.resultado.rotuloCusto)}: <b>${fBRL(a.resultado.custo)}</b>` : 'Sem veiculação no período'}</div>
    </div>`).join('') || '<div class="aviso">Nenhum anúncio encontrado.</div>'}</div>`;
  $('#btnAtual').onclick = () => telaCampanha(id, true);
  void cat;
}

// ---------- Gestor IA ----------
const ORDEM_CLASSES = ['PAUSAR', 'REDUZIR INVESTIMENTO', 'OTIMIZAR', 'TESTAR', 'MANTER', 'AGUARDAR MAIS DADOS'];
async function telaIA(forcar = false, soFiltros = false) {
  await garantirDescoberta();
  const cab = `<h1>Gestor de tráfego IA</h1><p class="sub">Recomendações calculadas com os dados reais da Meta, considerando o objetivo de cada campanha e as metas configuradas por empresa. Nenhum benchmark externo é usado.</p>`;
  if (soFiltros) { app.innerHTML = cab + barraFiltros({ atualizar: true }); ligarFiltros(telaIA); return; }
  app.innerHTML = cab + barraFiltros({ atualizar: true }) + '<div id="corpo"><div class="carregando"><div class="spinner"></div>Analisando campanhas…</div></div>';
  ligarFiltros(telaIA);
  let d;
  try { d = await api(`recomendacoes?${qs(forcar ? { atualizar: 1 } : {})}`); } catch (e) { $('#corpo').innerHTML = caixaErro(e); return; }
  let filtro = '';
  const render = () => {
    const lista = d.recomendacoes.filter((r) => !filtro || r.classificacao === filtro);
    $('#corpo').innerHTML = `<p class="sub">Período ${fDia(d.periodo.since)} a ${fDia(d.periodo.until)} · Atualizado em ${fData(d.atualizadoEm)} ·
      <a href="/api/exportar?${qs({ tipo: 'recomendacoes' })}">⬇ Exportar CSV</a></p>${listaErros(d.erros)}
      <div class="tabs noprint"><button data-c="" class="${!filtro ? 'ativo' : ''}">Todas (${d.recomendacoes.length})</button>
      ${ORDEM_CLASSES.filter((c) => d.resumo[c]).map((c) => `<button data-c="${c}" class="${filtro === c ? 'ativo' : ''}">${c} (${d.resumo[c]})</button>`).join('')}</div>
      ${!d.recomendacoes.length ? '<div class="aviso">Nenhuma campanha ativa ou com investimento no período.</div>' : ''}
      <div style="display:grid;gap:12px">${lista.map((r, i) => cardRec(r, i)).join('')}</div>`;
    $$('.tabs button').forEach((b) => { b.onclick = () => { filtro = b.dataset.c; render(); }; });
    $$('[data-parecer]').forEach((b) => { b.onclick = () => parecer(b, lista[Number(b.dataset.parecer)]); });
  };
  render();
}
function cardRec(r, i) {
  const pr = semAcento(r.prioridade);
  return `<div class="card rec ${esc(r.classificacao.split(' ')[0])}">
    <div class="linha">${tagClasse(r.classificacao)} <b style="font-size:15px">${esc(r.campanha)}</b>
      <span class="tag">${esc(r.categoria)}</span> ${tagStatus(r.status)} ${st.empresa === 'todas' ? `<span class="mini">${esc(r.empresa)}</span>` : ''}
      <span style="margin-left:auto" class="tag ${pr}">Prioridade ${esc(r.prioridade)}</span><span class="tag">Confiança ${esc(r.confianca)}</span></div>
    <dl>
      <dt>O que foi identificado</dt><dd>${esc(r.identificado)}</dd>
      <dt>Problema</dt><dd>${esc(r.problema)}</dd>
      <dt>Oportunidade</dt><dd>${esc(r.oportunidade)}</dd>
      <dt>O que fazer</dt><dd><b>${esc(r.acao)}</b></dd>
      <dt>Por quê</dt><dd>${esc(r.porque)}</dd>
    </dl>
    <details><summary>Indicadores que justificam a conclusão</summary>
      <table><tbody>${r.indicadores.map((x) => `<tr><td>${esc(x.nome)}</td><td class="n">${esc(x.valor)}</td><td class="mini">${esc(x.referencia || x.fonte || '')}</td></tr>`).join('')}</tbody></table></details>
    <details><summary>Respostas do gestor (14 perguntas)</summary>
      <table><tbody>${r.perguntas.map((x) => `<tr><td>${esc(x.pergunta)}</td><td><b>${esc(x.resposta)}</b></td><td class="mini">${esc(x.detalhe)}</td></tr>`).join('')}</tbody></table></details>
    ${st.sessao.iaTexto ? `<div class="noprint" style="margin-top:10px"><button class="btn sec peq" data-parecer="${i}">✍ Gerar parecer em texto (IA)</button><div class="mini" id="par${i}"></div></div>` : ''}
  </div>`;
}
async function parecer(btn, rec) {
  const alvo = $(`#par${btn.dataset.parecer}`);
  btn.disabled = true; alvo.textContent = 'Gerando parecer…';
  try {
    const r = await api('ia/parecer', { method: 'POST', body: { analise: rec } });
    alvo.innerHTML = `<div class="ok" style="white-space:pre-wrap">${esc(r.texto)}</div><span class="mini">Modelo: ${esc(r.modelo)}. Texto gerado a partir dos indicadores acima.</span>`;
  } catch (e) { alvo.innerHTML = caixaErro(e); }
  btn.disabled = false;
}

// ---------- Portfólios ----------
async function telaPortfolios(params) {
  const admin = st.sessao.usuario.papel !== 'leitor';
  app.innerHTML = `<div class="linha"><h1>Meus portfólios empresariais</h1><span style="flex:1"></span>${admin ? '<button class="btn" id="btnDesc">↻ Atualizar lista de ativos</button>' : ''}</div>
    <p class="sub">Descoberta automática de portfólios (Business Managers), contas de anúncios, páginas e perfis do Instagram acessíveis ao usuário conectado.</p><div id="corpo"></div>`;
  const rodar = async () => {
    $('#corpo').innerHTML = '<div class="carregando"><div class="spinner"></div>Consultando a Meta Business Management API… (pode levar alguns segundos)</div>';
    try { st.descoberta = await api('descoberta/atualizar', { method: 'POST' }); render(); } catch (e) { $('#corpo').innerHTML = caixaErro(e); }
  };
  if (admin) $('#btnDesc').onclick = rodar;
  const render = () => {
    const d = st.descoberta;
    if (!d || d.vazio) { $('#corpo').innerHTML = '<div class="aviso">A descoberta ainda não foi executada. Clique em “Atualizar lista de ativos”.</div>'; return; }
    const contas = new Map(d.contas.map((c) => [c.id, c]));
    const paginas = new Map(d.paginas.map((p) => [p.id, p]));
    const usados = new Set(st.empresas.flatMap((e) => e.contas));
    const semPort = d.contas.filter((c) => !c.origens.some((o) => o.businessId && d.portfolios.some((p) => p.id === o.businessId)));
    $('#corpo').innerHTML = `<p class="sub">Usuário conectado: <b>${esc(d.usuario.nome)}</b> · Atualizado em ${fData(d.atualizadoEm)} ·
      ${d.portfolios.length} portfólio(s) · ${d.contas.length} conta(s) de anúncios · ${d.paginas.length} página(s) · ${d.instagrams.length} perfil(is) do Instagram</p>
      <p class="mini">Permissões concedidas: ${d.permissoes.concedidas.map((p) => `<code>${esc(p)}</code>`).join(' ') || '—'}${d.permissoes.recusadas.length ? ` · <span class="neg">Recusadas: ${d.permissoes.recusadas.map(esc).join(', ')}</span> — <a href="/api/auth/login">reautorizar</a>` : ''}</p>
      ${listaErros(d.erros)}
      <div class="cards">${d.portfolios.map((p) => {
        const nC = p.contas.length; const nP = p.paginas.length;
        const igs = new Set([...p.instagrams.map((x) => x.id), ...p.paginas.map((x) => paginas.get(x.id)?.instagramId).filter(Boolean)]);
        const ok = !p.errosAtivos.length;
        return `<div class="card port">
          <div class="cab">${p.logo ? `<img class="logo" src="${esc(p.logo)}" alt="" referrerpolicy="no-referrer">` : `<div class="logoemp txt" style="background:#0b1b3a">${esc(p.nome[0] || '?')}</div>`}
          <div><b>${esc(p.nome)}</b><div class="mini">ID ${esc(p.id)}${p.verificacao ? ` · ${esc(p.verificacao === 'verified' ? 'Verificado' : p.verificacao)}` : ''}</div></div></div>
          <div class="nums"><div><b>${nC}</b>Contas de anúncios</div><div><b>${nP}</b>Páginas</div><div><b>${igs.size}</b>Instagram</div></div>
          <div class="mini">Conexão: ${ok ? '<span class="pos">● Conectado</span>' : `<span class="neg">● Acesso parcial (${p.errosAtivos.length} restrição(ões))</span>`}<br>
          Nível de acesso: ${p.acesso ? esc(p.acesso.join(', ')) : '<span class="neu">não informado pela API</span>'}</div>
          ${p.negociosFilhos.length ? `<div class="mini">Portfólios vinculados: ${p.negociosFilhos.map((x) => esc(x.nome)).join(', ')}</div>` : ''}
          <details><summary>Ver ativos</summary>
            <div class="mini"><b>Contas:</b><ul>${p.contas.map((x) => { const c = contas.get(x.id); return `<li>${esc(c?.nome || x.id)} <code>${esc(x.id)}</code> · ${esc(c?.status || '')} · ${x.origem === 'cliente' ? '<b>compartilhada/cliente</b>' : 'própria'}${c?.compartilhada ? ' · aparece em mais de um portfólio' : ''}${usados.has(x.id) ? ' · <span class="pos">vinculada a empresa</span>' : ''}${c?.acesso ? ` · acesso: ${esc(c.acesso.join(', '))}` : ''}</li>`; }).join('') || '<li>Nenhuma</li>'}</ul>
            <b>Páginas:</b><ul>${p.paginas.map((x) => { const pg = paginas.get(x.id); return `<li>${esc(pg?.nome || x.id)}${pg?.instagramId ? ` · IG ${esc(d.instagrams.find((i) => i.id === pg.instagramId)?.usuario || pg.instagramId)}` : ''}${x.origem === 'cliente' ? ' · compartilhada' : ''}${pg?.acesso ? ` · acesso: ${esc(pg.acesso.join(', '))}` : ''}</li>`; }).join('') || '<li>Nenhuma</li>'}</ul></div>
            ${p.errosAtivos.length ? `<div class="erro mini">${p.errosAtivos.map((e) => `${esc(e.recurso)}: ${esc(e.motivo)}${e.permissaoNecessaria ? ` (permissão: <code>${esc(e.permissaoNecessaria)}</code>)` : ''}`).join('<br>')}</div>` : ''}
          </details>
          ${admin ? `<button class="btn sec peq" style="margin-top:10px" data-criar="${esc(p.id)}">+ Criar/atualizar empresa com este portfólio</button>` : ''}
        </div>`;
      }).join('') || '<div class="aviso">Nenhum portfólio empresarial retornado. Verifique a permissão business_management.</div>'}</div>
      ${semPort.length ? `<h2>Contas de anúncios fora dos portfólios acessíveis</h2><p class="sub">Contas às quais você tem acesso direto, mas cujo portfólio proprietário não está acessível ao seu usuário.</p>
        <div class="tabela"><table><thead><tr><th>Conta</th><th>ID</th><th>Status</th><th>Portfólio proprietário</th><th>Acesso</th></tr></thead><tbody>
        ${semPort.map((c) => `<tr><td>${esc(c.nome)}</td><td><code>${esc(c.id)}</code></td><td>${esc(c.status)}</td><td>${c.proprietario ? `${esc(c.proprietario.nome)} <span class="mini">(${esc(c.proprietario.id)}, sem acesso direto)</span>` : 'Conta pessoal / sem portfólio'}</td><td>${c.acesso ? esc(c.acesso.join(', ')) : '—'}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    $$('[data-criar]').forEach((b) => { b.onclick = () => criarDePortfolio(b.dataset.criar); });
  };
  await garantirDescoberta();
  if ((!st.descoberta || st.descoberta.vazio) && admin && params?.get('primeira')) return rodar();
  render();
}
async function criarDePortfolio(pid) {
  const d = st.descoberta; const p = d.portfolios.find((x) => x.id === pid);
  const pgs = p.paginas.map((x) => x.id);
  const igs = new Set([...p.instagrams.map((x) => x.id), ...pgs.map((id) => d.paginas.find((x) => x.id === id)?.instagramId).filter(Boolean)]);
  const existente = st.empresas.find((e) => e.portfolios.includes(pid));
  const corpo = {
    nome: existente?.nome || p.nome, cor: existente?.cor, logo: existente?.logo || null,
    portfolios: [...new Set([...(existente?.portfolios || []), pid])],
    contas: [...new Set([...(existente?.contas || []), ...p.contas.map((x) => x.id)])],
    paginas: [...new Set([...(existente?.paginas || []), ...pgs])],
    instagrams: [...new Set([...(existente?.instagrams || []), ...igs])],
  };
  try {
    const r = existente ? await api(`empresas/${existente.id}`, { method: 'PUT', body: corpo }) : await api('empresas', { method: 'POST', body: corpo });
    await carregarEmpresas();
    location.hash = `#/empresa/${r.empresa.id}`;
  } catch (e) { alertaTopo(e.message); }
}
function alertaTopo(msg) { const d = document.createElement('div'); d.className = 'erro'; d.textContent = msg; app.prepend(d); setTimeout(() => d.remove(), 6000); }

// ---------- Empresas ----------
async function telaEmpresas() {
  const admin = st.sessao.usuario.papel !== 'leitor';
  app.innerHTML = `<div class="linha"><h1>Empresas e metas</h1><span style="flex:1"></span>${admin ? '<a class="btn" href="#/empresa/nova">+ Nova empresa</a>' : ''}</div>
  <p class="sub">Cada empresa tem seus próprios ativos, metas e histórico. Os dados nunca são misturados entre empresas.</p>
  <div class="cards">${st.empresas.map((e) => `<div class="card port"><div class="cab">${logoEmp(e)}<div><b>${esc(e.nome)}</b><div class="mini">${e.portfolios.length} portfólio(s) · ${e.contas.length} conta(s) · ${e.paginas.length} página(s) · ${e.instagrams.length} Instagram</div></div></div>
    <div class="mini" style="margin-top:8px">Metas configuradas: ${Object.keys(e.metas || {}).length ? Object.keys(e.metas).map((k) => esc(st.sessao.categorias[k])).join(', ') : 'nenhuma'}</div>
    ${admin ? `<a class="btn sec peq" style="margin-top:10px;display:inline-block" href="#/empresa/${esc(e.id)}">Editar</a>` : ''}</div>`).join('')}</div>`;
}
const logoEmp = (e) => (e.logo ? `<img class="logoemp" src="${esc(e.logo)}" alt="">` : `<div class="logoemp txt" style="background:${esc(e.cor || '#0f62fe')}">${esc((e.nome || '?')[0])}</div>`);

async function telaEmpresa(id) {
  await garantirDescoberta();
  const nova = id === 'nova';
  const e = nova ? { nome: '', cor: '#0f62fe', logo: null, portfolios: [], contas: [], paginas: [], instagrams: [], metas: {}, criterios: {} } : st.empresas.find((x) => x.id === id);
  if (!e) { app.innerHTML = '<div class="erro">Empresa não encontrada.</div>'; return; }
  const d = st.descoberta || {};
  const cats = st.sessao.categorias;
  const opc = (lista, sel, nome, rot) => {
    const ids = new Set([...(lista || []).map((x) => x.id), ...sel]);
    return [...ids].map((i) => { const x = (lista || []).find((y) => y.id === i); return `<label><input type="checkbox" name="${nome}" value="${esc(i)}" ${sel.includes(i) ? 'checked' : ''}> ${esc(x ? rot(x) : `${i} (não encontrado na última descoberta)`)}</label>`; }).join('') || '<span class="mini">Execute a descoberta em Meus portfólios.</span>';
  };
  const meta = (cat, k) => esc(e.metas?.[cat]?.[k] ?? '');
  app.innerHTML = `<a href="#/empresas">← Empresas</a><h1>${nova ? 'Nova empresa' : esc(e.nome)}</h1>
  <form id="fEmp" class="card" style="display:grid;gap:16px">
    <div class="form">
      <label>Nome da empresa<input name="nome" required value="${esc(e.nome)}"></label>
      <label>Cor da identidade visual<input type="color" name="cor" value="${esc(e.cor || '#0f62fe')}"></label>
      <label>Logotipo (PNG/JPG, será reduzido)<input type="file" accept="image/*" id="logoArq"></label>
      <div class="linha" id="logoPrev">${logoEmp(e)} ${e.logo ? '<button type="button" class="btn sec peq" id="rmLogo">Remover</button>' : ''}</div>
    </div>
    <div class="dois">
      <div><b>Portfólios (BMs)</b><div class="checks">${opc(d.portfolios, e.portfolios, 'portfolios', (x) => `${x.nome} (${x.id})`)}</div></div>
      <div><b>Contas de anúncios</b><div class="checks">${opc(d.contas, e.contas, 'contas', (x) => `${x.nome} (${x.id})${x.compartilhada ? ' · compartilhada' : ''}`)}</div>
        <label class="mini">Adicionar ID manualmente <input id="contaManual" placeholder="act_123..."></label></div>
      <div><b>Páginas do Facebook</b><div class="checks">${opc(d.paginas, e.paginas, 'paginas', (x) => x.nome)}</div></div>
      <div><b>Instagram profissional</b><div class="checks">${opc(d.instagrams, e.instagrams, 'instagrams', (x) => `@${x.usuario || x.id}${x.paginaNome ? ` (página ${x.paginaNome})` : ''}`)}</div></div>
    </div>
    <div><h2>Metas e limites de desempenho por objetivo</h2>
    <p class="sub">Defina as metas que a IA deve usar. Campos vazios = sem meta; nesse caso a IA compara com a média real das campanhas da empresa e com o período anterior.</p>
    <div class="tabela"><table><thead><tr><th>Categoria</th><th>Custo máx. por resultado (R$)</th><th>CTR mínimo (%)</th><th>CPC máx. (R$)</th><th>CPM máx. (R$)</th><th>Frequência máx.</th></tr></thead><tbody>
    ${Object.entries(cats).filter(([k]) => k !== 'outros').map(([k, v]) => `<tr><td>${esc(v)}</td>${['custoMaxResultado', 'ctrMin', 'cpcMax', 'cpmMax', 'frequenciaMax'].map((f) => `<td><input type="number" step="0.01" min="0" style="width:110px" data-meta="${k}" data-campo="${f}" value="${meta(k, f)}"></td>`).join('')}</tr>`).join('')}
    </tbody></table></div></div>
    <details><summary>Critérios de amostra da IA (avançado)</summary><div class="form" style="margin-top:10px">
      ${[['minImpressoes', 'Impressões mínimas', 1000], ['minResultados', 'Resultados mínimos', 5], ['minDias', 'Dias mínimos com entrega', 3], ['variacaoRelevante', 'Variação relevante (%)', 15], ['multiplicadorSemResultado', 'Gasto sem resultado para pausar (x custo de referência)', 2]]
        .map(([k, r, p]) => `<label>${r}<input type="number" min="0" step="any" data-crit="${k}" placeholder="padrão: ${p}" value="${esc(e.criterios?.[k] ?? '')}"></label>`).join('')}</div></details>
    <div class="linha"><button class="btn" type="submit">Salvar</button>${!nova ? '<button class="btn perigo" type="button" id="btnExcluir">Excluir empresa</button>' : ''}<span id="msg"></span></div>
  </form>`;
  let logo = e.logo;
  $('#logoArq').onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    logo = await reduzirImagem(f);
    $('#logoPrev').innerHTML = `<img class="logoemp" src="${logo}" alt="">`;
  };
  $('#rmLogo') && ($('#rmLogo').onclick = () => { logo = null; $('#logoPrev').innerHTML = logoEmp({ ...e, logo: null }); });
  $('#fEmp').onsubmit = async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const metas = {};
    $$('[data-meta]').forEach((i) => { if (i.value !== '') { metas[i.dataset.meta] = metas[i.dataset.meta] || {}; metas[i.dataset.meta][i.dataset.campo] = Number(i.value); } });
    const criterios = {};
    $$('[data-crit]').forEach((i) => { if (i.value !== '') criterios[i.dataset.crit] = Number(i.value); });
    const contas = fd.getAll('contas');
    if ($('#contaManual').value.trim()) contas.push(...$('#contaManual').value.split(/[,\s]+/).filter(Boolean));
    const corpo = { nome: fd.get('nome'), cor: fd.get('cor'), logo, portfolios: fd.getAll('portfolios'), contas, paginas: fd.getAll('paginas'), instagrams: fd.getAll('instagrams'), metas, criterios };
    try {
      const r = nova ? await api('empresas', { method: 'POST', body: corpo }) : await api(`empresas/${e.id}`, { method: 'PUT', body: corpo });
      await carregarEmpresas();
      $('#msg').innerHTML = '<span class="pos">Salvo.</span>';
      if (nova) location.hash = `#/empresa/${r.empresa.id}`;
    } catch (err) { $('#msg').innerHTML = `<span class="neg">${esc(err.message)}</span>`; }
  };
  $('#btnExcluir') && ($('#btnExcluir').onclick = async () => {
    if (!confirm(`Excluir a empresa ${e.nome}? Os dados na Meta não são afetados.`)) return;
    await api(`empresas/${e.id}`, { method: 'DELETE' }); await carregarEmpresas(); location.hash = '#/empresas';
  });
}
function reduzirImagem(file) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 256; const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/png'));
    };
    img.onerror = rej; img.src = url;
  });
}

// ---------- Comparar ----------
async function telaComparar(forcar = false) {
  app.innerHTML = `<h1>Comparar empresas</h1>${barraFiltros({ escopo: false, atualizar: true })}<div id="corpo"><div class="carregando"><div class="spinner"></div>Consultando todas as empresas…</div></div>`;
  ligarFiltros(telaComparar);
  let d;
  try { d = await api(`comparar?${qs(forcar ? { atualizar: 1 } : {})}`); } catch (e) { $('#corpo').innerHTML = caixaErro(e); return; }
  const L = d.linhas;
  const col = (rot, f, custo = false) => `<tr><td>${rot}</td>${L.map((l) => `<td class="n">${l.atual ? f(l.atual) : IND}<div class="dif">${l.atual ? delta(pick(f, l.atual), pick(f, l.anterior), { custo }) : ''}</div></td>`).join('')}</tr>`;
  const pick = (f, m) => (m ? f.k ? m[f.k] : null : null);
  const F = (k, fn) => Object.assign((m) => fn(m[k]), { k });
  $('#corpo').innerHTML = `<p class="sub">Período ${fDia(d.periodo.since)} a ${fDia(d.periodo.until)}</p>
    ${L.filter((l) => l.erro || l.erros?.length).map((l) => `<div class="erro">${esc(l.empresa)}: ${esc(l.erro || l.erros.map((x) => x.motivo).join('; '))}</div>`).join('')}
    <div class="tabela"><table><thead><tr><th>Indicador</th>${L.map((l) => `<th class="n" style="color:${esc(l.cor)}">${esc(l.empresa)}</th>`).join('')}</tr></thead><tbody>
    ${col('Investimento', F('investimento', fBRL))}${col('Alcance', F('alcance', fNum))}${col('Impressões', F('impressoes', fNum))}
    ${col('Frequência', F('frequencia', (v) => fNum(v, 2)), true)}${col('Cliques', F('cliques', fNum))}${col('CTR', F('ctr', fPct))}
    ${col('CPC', F('cpc', fBRL), true)}${col('CPM', F('cpm', fBRL), true)}${col('Conversas', F('conversas', fNum))}${col('Custo por conversa', F('custoConversa', fBRL), true)}
    ${col('Leads', F('leads', fNum))}${col('Custo por lead', F('custoLead', fBRL), true)}${col('Visualizações de vídeo', F('visualizacoesVideo', fNum))}${col('Interações', F('interacoes', fNum))}
    </tbody></table></div><div class="graf" style="margin-top:14px"><canvas id="gc"></canvas></div>`;
  if (window.Chart) {
    st.graficos.push(new Chart($('#gc'), { type: 'bar', data: { labels: L.map((l) => l.empresa), datasets: [{ label: 'Investimento (R$)', data: L.map((l) => l.atual?.investimento ?? null), backgroundColor: L.map((l) => l.cor || '#0f62fe') }] }, options: { responsive: true, maintainAspectRatio: false } }));
  }
}

// ---------- Histórico ----------
async function telaHistorico() {
  app.innerHTML = '<h1>Histórico</h1><p class="sub">Dados diários gravados no banco do sistema a cada consulta ao painel. O histórico cresce conforme o uso.</p><div id="corpo"><div class="carregando"><div class="spinner"></div></div></div>';
  let d;
  try { d = await api(`historico?${qs()}`); } catch (e) { $('#corpo').innerHTML = caixaErro(e); return; }
  if (!d.dias.length) { $('#corpo').innerHTML = '<div class="aviso">Ainda não há histórico gravado. Abra o Painel principal para gerar o primeiro registro.</div>'; return; }
  const dias = d.dias.slice().reverse();
  $('#corpo').innerHTML = `<div class="graf"><canvas id="gh"></canvas></div><h2>Registros diários</h2><div class="tabela"><table><thead><tr><th>Data</th><th class="n">Investimento</th><th class="n">Alcance*</th><th class="n">Impressões</th><th class="n">Cliques</th><th class="n">CTR</th><th class="n">CPC</th><th class="n">Conversas</th><th class="n">Leads</th></tr></thead><tbody>
  ${dias.map((x) => `<tr><td>${fDia(x.data)}</td><td class="n">${fBRL(x.investimento)}</td><td class="n">${fNum(x.alcance)}</td><td class="n">${fNum(x.impressoes)}</td><td class="n">${fNum(x.cliques)}</td><td class="n">${fPct(x.ctr)}</td><td class="n">${fBRL(x.cpc)}</td><td class="n">${fNum(x.conversas)}</td><td class="n">${fNum(x.leads)}</td></tr>`).join('')}
  </tbody></table></div><p class="mini">* Alcance diário; com várias contas é a soma das contas.</p>`;
  graficoSimples('#gh', d.dias);
}
function graficoSimples(sel, dias) {
  if (!window.Chart) return;
  st.graficos.push(new Chart($(sel), { data: { labels: dias.map((x) => fDia(x.data).slice(0, 5)), datasets: [
    { type: 'bar', label: 'Investimento (R$)', data: dias.map((x) => x.investimento), backgroundColor: '#9db9ff', yAxisID: 'y' },
    { type: 'line', label: 'Conversas + leads', data: dias.map((x) => x.conversas + x.leads), borderColor: '#14804a', yAxisID: 'y1' }] },
  options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true }, y1: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false } } } } }));
}

// ---------- Relatórios ----------
async function telaRelatorio() {
  const emp = st.empresas.find((e) => e.id === st.empresa);
  const titulo = st.empresa === 'todas' ? 'Relatório consolidado · todas as empresas' : `Relatório · ${emp?.nome}`;
  app.innerHTML = `<h1>${esc(titulo)}</h1>${barraFiltros({ escopo: true })}
    <div class="linha noprint"><button class="btn" id="btnPrint">🖨 Imprimir / salvar PDF</button>
    <a class="btn sec" href="/api/exportar?${qs({ tipo: 'campanhas' })}">⬇ Campanhas (CSV)</a>
    <a class="btn sec" href="/api/exportar?${qs({ tipo: 'recomendacoes' })}">⬇ Recomendações (CSV)</a>
    <span class="mini">Para relatório individual selecione a empresa no topo; para consolidado selecione “Todas as empresas”.</span></div>
    <div id="corpo"><div class="carregando"><div class="spinner"></div>Montando relatório…</div></div>`;
  ligarFiltros(telaRelatorio);
  $('#btnPrint').onclick = () => window.print();
  let p; let r;
  try { [p, r] = await Promise.all([api(`painel?${qs()}`), api(`recomendacoes?${qs()}`)]); } catch (e) { $('#corpo').innerHTML = caixaErro(e); return; }
  const a = p.totais.atual; const b = p.totais.anterior;
  const linha = (rot, v, va, f, custo) => `<tr><td>${rot}</td><td class="n">${f(v)}</td><td class="n">${f(va)}</td><td class="n">${delta(v, va, { custo })}</td></tr>`;
  $('#corpo').innerHTML = `<div class="card" style="margin-top:12px">
    <div class="linha">${emp && st.empresa !== 'todas' ? logoEmp(emp) : ''}<div><b style="font-size:18px">${esc(titulo)}</b><div class="mini">Período ${fDia(p.periodo.since)} a ${fDia(p.periodo.until)} · anterior ${fDia(p.periodo.anterior.since)} a ${fDia(p.periodo.anterior.until)} · gerado em ${fData(new Date().toISOString())} · dados atualizados em ${fData(p.atualizadoEm)}</div></div></div>
    ${listaErros(p.erros)}
    <h2>Indicadores</h2><table><thead><tr><th>Indicador</th><th class="n">Período</th><th class="n">Anterior</th><th class="n">Variação</th></tr></thead><tbody>
    ${linha('Investimento', a.investimento, b.investimento, fBRL)}${linha('Alcance', a.alcance, b.alcance, fNum)}${linha('Impressões', a.impressoes, b.impressoes, fNum)}
    ${linha('Frequência', a.frequencia, b.frequencia, (v) => fNum(v, 2), true)}${linha('Cliques', a.cliques, b.cliques, fNum)}${linha('CTR', a.ctr, b.ctr, fPct)}
    ${linha('CPC', a.cpc, b.cpc, fBRL, true)}${linha('CPM', a.cpm, b.cpm, fBRL, true)}${linha('Conversas iniciadas', a.conversas, b.conversas, fNum)}
    ${linha('Custo por conversa', a.custoConversa, b.custoConversa, fBRL, true)}${linha('Leads', a.leads, b.leads, fNum)}${linha('Custo por lead', a.custoLead, b.custoLead, fBRL, true)}
    ${linha('Visualizações de vídeo', a.visualizacoesVideo, b.visualizacoesVideo, fNum)}${linha('Interações', a.interacoes, b.interacoes, fNum)}
    </tbody></table>
    <h2>Campanhas</h2>${tabelaCampanhas(p.campanhas, true)}
    <h2>Recomendações do gestor IA</h2>
    <table><thead><tr><th>Campanha</th><th>Classificação</th><th>Prioridade</th><th>Ação recomendada</th></tr></thead><tbody>
    ${r.recomendacoes.map((x) => `<tr><td>${esc(x.campanha)}</td><td>${tagClasse(x.classificacao)}</td><td>${esc(x.prioridade)}</td><td>${esc(x.acao)}<div class="mini">${esc(x.identificado)}</div></td></tr>`).join('') || '<tr><td colspan="4">Sem campanhas no período.</td></tr>'}
    </tbody></table>
    <p class="rodape">Eficaz Ads Intelligence · Fonte: Meta Marketing API. Métricas indisponíveis na API são indicadas como tal; nenhum dado é estimado ou inventado.</p></div>`;
}

// ---------- Configurações ----------
async function telaConfig() {
  const s = st.sessao; const admin = s.usuario.papel !== 'leitor';
  const c = s.conexao;
  app.innerHTML = `<h1>Configurações e integrações</h1>
  <div class="card"><h2 style="margin-top:0">Conexão com a Meta</h2>
    ${c ? `<p>Conectado como <b>${esc(c.usuario)}</b> desde ${fData(c.conectadoEm)}. ${c.expiraEm ? `Autorização válida até <b>${fData(c.expiraEm)}</b> (a Meta exige renovar a cada ~60 dias).` : ''}</p>
      <p class="mini">Permissões: ${(c.escopos || []).map((p) => `<code>${esc(p)}</code>`).join(' ')}</p>` : '<div class="aviso">Nenhuma conexão ativa.</div>'}
    ${admin ? '<a class="btn" href="/api/auth/login">Reconectar / renovar autorização</a>' : ''}
    <p class="mini">Graph API ${esc(s.versaoGraph)} · URL de retorno OAuth: <code>${esc(s.urlRetorno)}</code></p></div>
  ${admin ? `<div class="card" style="margin-top:14px"><h2 style="margin-top:0">Usuários autorizados</h2><div id="usuarios">Carregando…</div>
    <form id="fUser" class="linha" style="margin-top:10px"><input name="id" placeholder="ID do usuário no app (Facebook)" required><input name="nome" placeholder="Nome"><select name="papel"><option value="leitor">Leitor</option><option value="admin">Administrador</option></select><button class="btn peq">Adicionar</button></form>
    <p class="mini">O ID aparece na mensagem de “usuário não autorizado” quando a pessoa tenta entrar. Lembre-se: com o app Meta em modo de desenvolvimento, a pessoa também precisa ter função no app.</p></div>
  <div class="card" style="margin-top:14px"><h2 style="margin-top:0">Compartilhar dados com outros sistemas (API)</h2><div id="chaves">Carregando…</div>
    <form id="fChave" class="linha" style="margin-top:10px"><input name="nome" placeholder="Nome da integração (ex.: CRM)" required><button class="btn peq">Gerar chave de API</button></form><div id="novaChave"></div>
    <details open><summary>Documentação da API</summary><div class="mini">
      <p>Envie a chave no cabeçalho <code>X-API-Key</code>. Respostas em JSON. Parâmetros: <code>empresa</code> (ID da empresa ou <code>todas</code>), <code>preset</code> (${Object.keys(s.presets).map(esc).join(', ')}), <code>since</code>/<code>until</code> (AAAA-MM-DD, com preset=personalizado), <code>escopo</code> (empresa|bm|conta) e <code>alvo</code>.</p>
      <ul><li><code>GET ${esc(s.urlBase)}/api/v1/empresas</code></li><li><code>GET ${esc(s.urlBase)}/api/v1/painel?empresa=optica-eficaz&amp;preset=30d</code></li>
      <li><code>GET ${esc(s.urlBase)}/api/v1/campanhas?empresa=optica-eficaz&amp;preset=7d</code></li><li><code>GET ${esc(s.urlBase)}/api/v1/recomendacoes?empresa=todas&amp;preset=30d</code></li>
      <li><code>GET ${esc(s.urlBase)}/api/v1/comparar?preset=este_mes</code></li></ul>
      <p>Exemplo: <code>curl -H "X-API-Key: SUA_CHAVE" "${esc(s.urlBase)}/api/v1/painel?empresa=optica-eficaz&amp;preset=7d"</code></p></div></details></div>` : ''}`;
  if (!admin) return;
  const rUsers = async (a) => {
    a = a || await api('config/usuarios');
    $('#usuarios').innerHTML = `<table><tbody><tr><td><b>${esc(a.proprietarioNome || a.proprietarioId)}</b></td><td>Proprietário</td><td></td></tr>${a.usuarios.map((u) => `<tr><td>${esc(u.nome || '')} <code>${esc(u.id)}</code></td><td>${u.papel === 'admin' ? 'Administrador' : 'Leitor'}</td><td><button class="btn perigo peq" data-rmu="${esc(u.id)}">Remover</button></td></tr>`).join('')}</tbody></table>`;
    $$('[data-rmu]').forEach((b) => { b.onclick = async () => rUsers(await api(`config/usuarios?id=${encodeURIComponent(b.dataset.rmu)}`, { method: 'DELETE' })); });
  };
  const rChaves = async (lista) => {
    lista = lista || (await api('config/chaves')).chaves;
    $('#chaves').innerHTML = lista.length ? `<table><tbody>${lista.map((k) => `<tr><td>${esc(k.nome)}</td><td><code>${esc(k.prefixo)}…</code></td><td>${fData(k.criadaEm)}</td><td><button class="btn perigo peq" data-rmk="${esc(k.id)}">Revogar</button></td></tr>`).join('')}</tbody></table>` : '<p class="mini">Nenhuma chave criada.</p>';
    $$('[data-rmk]').forEach((b) => { b.onclick = async () => rChaves((await api(`config/chaves?id=${encodeURIComponent(b.dataset.rmk)}`, { method: 'DELETE' })).chaves); });
  };
  rUsers(); rChaves();
  $('#fUser').onsubmit = async (ev) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); try { await rUsers(await api('config/usuarios', { method: 'POST', body: f })); ev.target.reset(); } catch (e) { alertaTopo(e.message); } };
  $('#fChave').onsubmit = async (ev) => {
    ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
    const r = await api('config/chaves', { method: 'POST', body: f });
    $('#novaChave').innerHTML = `<div class="ok">Nova chave: <code>${esc(r.chave)}</code><br>${esc(r.aviso)}</div>`;
    rChaves(r.chaves); ev.target.reset();
  };
}

iniciar();
