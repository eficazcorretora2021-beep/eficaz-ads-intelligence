// Motor de recomendações do "gestor de tráfego virtual".
// Regras transparentes: nunca usa benchmarks inventados. As referências são, nesta ordem:
// 1) metas configuradas pelo administrador da empresa; 2) média das campanhas da mesma categoria
// na própria empresa (dados reais); 3) o período anterior equivalente da própria campanha.
import { resultado, CATEGORIAS } from './metrics.js';

export const CRITERIOS_PADRAO = {
  minImpressoes: 1000, // amostra mínima para qualquer julgamento
  minResultados: 5, // resultados mínimos para avaliar custo por resultado
  minDias: 3, // dias mínimos de veiculação no período
  variacaoRelevante: 15, // % de variação considerada relevante entre períodos
  multiplicadorSemResultado: 2, // gasto sem resultado (x custo de referência) que permite concluir
};

const pct = (a, b) => (a !== null && b !== null && b !== undefined && b !== 0 ? ((a - b) / b) * 100 : null);
const brl = (v) => (v === null || v === undefined ? 'indisponível' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const num = (v, d = 0) => (v === null || v === undefined ? 'indisponível' : v.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: d }));
const fpct = (v) => (v === null || v === undefined ? 'indisponível' : `${v > 0 ? '+' : ''}${num(v, 1)}%`);

export function referenciasDaCategoria(campanhas) {
  // Média ponderada (gasto/resultados) por categoria, apenas com campanhas que tiveram resultados.
  const ref = {};
  for (const c of campanhas) {
    if (!c.atual) continue;
    const r = resultado(c.categoria, c.atual);
    if (!r.valor) continue;
    const k = c.categoria;
    ref[k] = ref[k] || { gasto: 0, resultados: 0, campanhas: 0, cliques: 0, impressoes: 0 };
    ref[k].gasto += c.atual.investimento; ref[k].resultados += r.valor; ref[k].campanhas += 1;
    ref[k].cliques += c.atual.cliques; ref[k].impressoes += c.atual.impressoes;
  }
  for (const k of Object.keys(ref)) {
    const x = ref[k];
    x.custoMedio = k === 'reconhecimento' ? (x.gasto / x.resultados) * 1000 : x.gasto / x.resultados;
    x.ctrMedio = x.impressoes ? (x.cliques / x.impressoes) * 100 : null;
  }
  return ref;
}

export function analisarCampanha(c, { metas = {}, criterios = {}, refCategoria = {} } = {}) {
  const cr = { ...CRITERIOS_PADRAO, ...criterios };
  const m = c.atual; const p = c.anterior;
  const meta = metas[c.categoria] || {};
  const R = resultado(c.categoria, m);
  const Rp = p ? resultado(c.categoria, p) : null;
  const indicadores = [];
  const add = (nome, valor, referencia = null, fonte = null) => indicadores.push({ nome, valor, referencia, fonte });

  add('Investimento', brl(m.investimento));
  add(R.nome, num(R.valor));
  add(R.rotuloCusto, brl(R.custo));
  add('CTR', m.ctr !== null ? `${num(m.ctr, 2)}%` : 'indisponível', meta.ctrMin ? `${num(meta.ctrMin, 2)}% (meta)` : null, meta.ctrMin ? 'meta' : null);
  add('CPC', brl(m.cpc), meta.cpcMax ? `${brl(meta.cpcMax)} (meta)` : null, meta.cpcMax ? 'meta' : null);
  add('CPM', brl(m.cpm), meta.cpmMax ? `${brl(meta.cpmMax)} (meta)` : null, meta.cpmMax ? 'meta' : null);
  add('Frequência', num(m.frequencia, 2), meta.frequenciaMax ? `${num(meta.frequenciaMax, 2)} (meta)` : null, meta.frequenciaMax ? 'meta' : null);

  // Variações vs. período anterior
  const v = {
    custo: Rp ? pct(R.custo, Rp.custo) : null,
    resultados: Rp ? pct(R.valor, Rp.valor) : null,
    ctr: p ? pct(m.ctr, p.ctr) : null,
    cpc: p ? pct(m.cpc, p.cpc) : null,
    cpm: p ? pct(m.cpm, p.cpm) : null,
    freq: p ? pct(m.frequencia, p.frequencia) : null,
  };
  if (p && p.investimento > 0) {
    add(`Variação do ${R.rotuloCusto.toLowerCase()} vs. período anterior`, fpct(v.custo));
    add('Variação do CTR vs. período anterior', fpct(v.ctr));
    add('Variação do CPC vs. período anterior', fpct(v.cpc));
    add('Variação da frequência vs. período anterior', fpct(v.freq));
  }

  // Referência de custo por resultado
  let ref = null; let fonteRef = null;
  if (meta.custoMaxResultado) { ref = Number(meta.custoMaxResultado); fonteRef = 'meta definida pelo administrador'; }
  else if (refCategoria[c.categoria]?.campanhas >= 2) { ref = refCategoria[c.categoria].custoMedio; fonteRef = `média das ${refCategoria[c.categoria].campanhas} campanhas de ${CATEGORIAS[c.categoria]} da empresa no período`; }
  else if (Rp?.custo) { ref = Rp.custo; fonteRef = 'período anterior desta campanha'; }
  if (ref) add(`Referência de ${R.rotuloCusto.toLowerCase()}`, brl(ref), null, fonteRef);

  const VR = cr.variacaoRelevante;
  const amostraImpr = m.impressoes >= cr.minImpressoes;
  const limiteSemResultado = ref ? ref * cr.multiplicadorSemResultado : null;
  const diasAtivos = c.diasComEntrega ?? null;
  const amostraDias = diasAtivos === null || diasAtivos >= cr.minDias;
  const resultadosSuficientes = R.valor >= cr.minResultados;
  const podeConcluirZero = R.valor === 0 && limiteSemResultado !== null && m.investimento >= limiteSemResultado && amostraImpr;
  const amostraOk = amostraImpr && amostraDias && (resultadosSuficientes || podeConcluirZero);

  const freqAlta = meta.frequenciaMax ? m.frequencia > meta.frequenciaMax : null;
  const fadiga = (freqAlta === true) || (v.freq !== null && v.freq > VR && v.ctr !== null && v.ctr < -VR);
  const ctrBaixo = meta.ctrMin ? m.ctr < meta.ctrMin
    : (refCategoria[c.categoria]?.ctrMedio && refCategoria[c.categoria].campanhas >= 2 ? m.ctr < refCategoria[c.categoria].ctrMedio * (1 - VR / 100) : null);
  const cpcSubindo = v.cpc !== null ? v.cpc > VR : null;
  const cpmSubindo = v.cpm !== null ? v.cpm > VR : null;
  const melhorando = v.custo !== null ? v.custo < -VR : null;
  const piorando = v.custo !== null ? v.custo > VR : null;
  const ratio = ref && R.custo ? R.custo / ref : null;
  // Taxa de conversão de clique em resultado (só para objetivos de conversão)
  const ehConv = ['mensagens', 'leads', 'vendas'].includes(c.categoria);
  const conv = ehConv && m.cliquesLink > 0 ? (R.valor / m.cliquesLink) * 100 : null;
  const convAnt = ehConv && p?.cliquesLink > 0 && Rp ? (Rp.valor / p.cliquesLink) * 100 : null;
  const convCaiu = conv !== null && convAnt !== null && convAnt > 0 && conv < convAnt * (1 - cr.variacaoRelevante / 100);

  let classificacao; let prioridade = 'média'; let identificado; let problema = 'Nenhum problema relevante identificado.';
  let oportunidade = '—'; let acao; let porque;

  if (m.investimento === 0) {
    classificacao = 'AGUARDAR MAIS DADOS'; prioridade = c.status === 'ativa' ? 'alta' : 'baixa';
    identificado = c.status === 'ativa' ? 'A campanha está ativa, mas não teve investimento no período.' : 'A campanha não veiculou no período.';
    problema = c.status === 'ativa' ? 'Ativa sem entrega: pode haver problema de orçamento, pagamento, público muito restrito ou anúncios reprovados.' : problema;
    acao = c.status === 'ativa' ? 'Verificar no Gerenciador de Anúncios o status de entrega dos conjuntos e anúncios.' : 'Nenhuma ação necessária.';
    porque = 'Sem veiculação não há dados para avaliar desempenho.';
  } else if (!amostraOk) {
    classificacao = 'AGUARDAR MAIS DADOS'; prioridade = 'baixa';
    const faltas = [];
    if (!amostraImpr) faltas.push(`${num(m.impressoes)} impressões (mínimo configurado: ${num(cr.minImpressoes)})`);
    if (!amostraDias) faltas.push(`${diasAtivos} dia(s) com entrega (mínimo: ${cr.minDias})`);
    if (!resultadosSuficientes && !podeConcluirZero) faltas.push(`${num(R.valor)} ${R.nome.toLowerCase()} (mínimo: ${cr.minResultados})`);
    identificado = `Amostra ainda pequena: ${faltas.join('; ')}.`;
    if (R.valor === 0 && !limiteSemResultado) identificado += ' Não há meta nem histórico de custo para saber quanto gasto sem resultado seria anormal.';
    acao = 'Manter a campanha rodando sem alterações até atingir a amostra mínima. Se quiser julgar antes, defina uma meta de custo por resultado para esta categoria.';
    porque = 'Decisões com poucos dados tendem a ser aleatórias; pausar ou alterar agora reinicia o aprendizado sem evidência.';
  } else if (podeConcluirZero) {
    classificacao = 'PAUSAR'; prioridade = 'alta';
    identificado = `Investiu ${brl(m.investimento)} sem nenhum resultado (${R.nome.toLowerCase()}), o equivalente a ${num(m.investimento / ref, 1)}x a referência de custo (${fonteRef}).`;
    problema = 'Orçamento consumido sem gerar o resultado do objetivo da campanha.';
    oportunidade = 'Realocar a verba para campanhas da empresa que entregam resultado dentro da referência.';
    acao = 'Pausar a campanha e revisar público, criativo e destino (página, formulário ou WhatsApp) antes de reativar.';
    porque = `A amostra (${num(m.impressoes)} impressões) já é suficiente, e o gasto passou de ${cr.multiplicadorSemResultado}x o custo de referência sem nenhum resultado.`;
  } else if (ratio === null) {
    classificacao = melhorando ? 'MANTER' : piorando ? 'OTIMIZAR' : 'MANTER';
    prioridade = 'baixa';
    identificado = `${num(R.valor)} ${R.nome.toLowerCase()} a ${brl(R.custo)} cada. Não há meta configurada nem referência comparável.`;
    acao = 'Definir em Empresas › Metas o custo máximo por resultado desta categoria para permitir uma avaliação objetiva.';
    porque = 'Sem referência não é possível afirmar se o custo é adequado; a classificação considera apenas a tendência.';
  } else if (ratio <= 1) {
    classificacao = fadiga ? 'TESTAR' : 'MANTER';
    prioridade = fadiga ? 'média' : 'baixa';
    identificado = `Custo por resultado de ${brl(R.custo)}, ${num((1 - ratio) * 100, 0)}% abaixo da referência (${fonteRef}).`;
    if (fadiga) {
      problema = `Sinais de saturação: frequência ${num(m.frequencia, 2)}${v.freq !== null ? ` (${fpct(v.freq)})` : ''} e CTR ${v.ctr !== null ? fpct(v.ctr) : ''} em relação ao período anterior.`;
      acao = 'Manter a campanha e incluir novos criativos (ou um novo público semelhante) em teste para renovar a entrega.';
      porque = 'O custo ainda está bom, mas a queda de CTR com frequência subindo costuma anteceder alta de custo.';
    } else {
      acao = 'Manter a configuração atual.';
      porque = 'O custo por resultado está dentro da referência e não há sinais de saturação.';
      if (ratio <= 0.8 && Rp?.custo && Rp.custo <= ref && !cpcSubindo) {
        oportunidade = 'O custo está abaixo da referência no período atual e no anterior: há espaço para testar aumento gradual de orçamento (até 20% a cada poucos dias), acompanhando o custo por resultado.';
      } else {
        oportunidade = 'Antes de aumentar orçamento, acompanhe mais um período para confirmar a consistência do custo.';
      }
    }
  } else {
    const grave = ratio > 1.3;
    if (grave && piorando && R.valor >= cr.minResultados * 2) { classificacao = 'REDUZIR INVESTIMENTO'; prioridade = 'alta'; }
    else { classificacao = 'OTIMIZAR'; prioridade = grave ? 'alta' : 'média'; }
    identificado = `Custo por resultado de ${brl(R.custo)}, ${num((ratio - 1) * 100, 0)}% acima da referência (${fonteRef})${v.custo !== null ? `, variação de ${fpct(v.custo)} vs. período anterior` : ''}.`;
    const causas = [];
    if (ctrBaixo) causas.push('CTR abaixo da referência: o anúncio não está atraindo cliques (criativo/mensagem)');
    if (cpmSubindo) causas.push(`CPM subiu ${fpct(v.cpm)}: público pode estar saturado ou leilão mais caro`);
    if (fadiga) causas.push('frequência em alta com queda de CTR: saturação do público');
    if (convCaiu && m.cliquesLink > 30) causas.push(`taxa de clique→resultado caiu de ${num(convAnt, 1)}% para ${num(conv, 1)}%: verificar página de destino, formulário ou atendimento`);
    problema = causas.length ? `Possíveis causas: ${causas.join('; ')}.` : 'Custo acima da referência sem uma causa única evidente nas métricas disponíveis.';
    acao = classificacao === 'REDUZIR INVESTIMENTO'
      ? 'Reduzir o orçamento em 20% a 30% e transferir a verba para a campanha mais eficiente da mesma categoria, enquanto testa um novo criativo.'
      : ctrBaixo ? 'Testar novos criativos (imagem/vídeo e primeira frase) mantendo o público.'
        : fadiga ? 'Testar um novo público ou ampliar o atual e renovar os criativos.'
          : 'Revisar segmentação e anúncios com pior custo dentro da campanha; desativar os que consomem verba sem resultado.';
    porque = classificacao === 'REDUZIR INVESTIMENTO'
      ? 'O custo está bem acima da referência e piorando, com amostra suficiente para afirmar a tendência.'
      : 'O custo está acima da referência, mas a campanha entrega resultados; ajustes pontuais tendem a recuperar a eficiência.';
    oportunidade = 'Recuperar o custo de referência pode aumentar o número de resultados com o mesmo orçamento.';
  }

  // Confiança
  let pts = 0;
  if (R.valor >= cr.minResultados * 4) pts += 2; else if (R.valor >= cr.minResultados) pts += 1;
  if (fonteRef?.startsWith('meta')) pts += 2; else if (fonteRef) pts += 1;
  if (m.impressoes >= cr.minImpressoes * 5) pts += 1;
  const confianca = classificacao === 'AGUARDAR MAIS DADOS' ? 'baixa' : pts >= 4 ? 'alta' : pts >= 2 ? 'média' : 'baixa';

  const sn = (b) => (b === null || b === undefined ? 'Indefinido' : b ? 'Sim' : 'Não');
  const perguntas = [
    ['A campanha está funcionando?', amostraOk ? sn(ratio === null ? R.valor > 0 : ratio <= 1.3 && R.valor > 0) : 'Indefinido', `${num(R.valor)} ${R.nome.toLowerCase()} no período.`],
    ['O investimento está sendo bem aproveitado?', ratio === null || !amostraOk ? 'Indefinido' : sn(ratio <= 1), ref ? `Custo ${brl(R.custo)} vs. referência ${brl(ref)} (${fonteRef}).` : 'Sem referência configurada.'],
    ['O custo por resultado está adequado?', ratio === null || !amostraOk ? 'Indefinido' : sn(ratio <= 1), `${R.rotuloCusto}: ${brl(R.custo)}.`],
    ['O público está respondendo?', ctrBaixo === null ? (m.ctr !== null ? 'Indefinido' : 'Indefinido') : sn(!ctrBaixo), `CTR ${m.ctr !== null ? num(m.ctr, 2) + '%' : 'indisponível'}${ctrBaixo === null ? ' (sem meta ou média comparável)' : ''}.`],
    ['A frequência está elevada?', freqAlta !== null ? sn(freqAlta) : (v.freq !== null ? (v.freq > VR ? 'Em alta' : 'Não') : 'Indefinido'), `Frequência ${num(m.frequencia, 2)}${meta.frequenciaMax ? ` (meta máx. ${meta.frequenciaMax})` : ' (sem meta definida)'}.`],
    ['O CTR está satisfatório?', ctrBaixo === null ? 'Indefinido' : sn(!ctrBaixo), v.ctr !== null ? `Variação vs. período anterior: ${fpct(v.ctr)}.` : 'Sem período anterior comparável.'],
    ['O CPC está aumentando?', cpcSubindo === null ? 'Indefinido' : sn(cpcSubindo), v.cpc !== null ? `Variação: ${fpct(v.cpc)}.` : 'Sem período anterior comparável.'],
    ['A campanha está melhorando?', melhorando === null ? 'Indefinido' : melhorando ? 'Sim' : piorando ? 'Não, piorando' : 'Estável', v.custo !== null ? `Custo por resultado ${fpct(v.custo)} vs. período anterior.` : 'Sem período anterior comparável.'],
    ['Vale continuar investindo?', { MANTER: 'Sim', TESTAR: 'Sim, com testes', OTIMIZAR: 'Sim, após ajustes', 'REDUZIR INVESTIMENTO': 'Com menos verba', PAUSAR: 'Não', 'AGUARDAR MAIS DADOS': 'Indefinido' }[classificacao], acao],
    ['É melhor modificar o anúncio?', sn(!!(ctrBaixo || fadiga)), ctrBaixo ? 'CTR abaixo da referência.' : fadiga ? 'Sinais de saturação do criativo.' : 'Sem sinais de desgaste do criativo.'],
    ['É necessário testar outro público?', sn(!!(fadiga || cpmSubindo)), cpmSubindo ? `CPM ${fpct(v.cpm)}.` : fadiga ? 'Frequência em alta.' : 'Sem sinais de saturação do público.'],
    ['É necessário criar outro criativo?', sn(!!(ctrBaixo || fadiga)), 'Baseado em CTR e frequência.'],
    ['O orçamento precisa ser revisto?', sn(['REDUZIR INVESTIMENTO', 'PAUSAR'].includes(classificacao) || oportunidade.startsWith('O custo está abaixo')), oportunidade.startsWith('O custo está abaixo') ? 'Possível aumento gradual.' : classificacao === 'REDUZIR INVESTIMENTO' ? 'Reduzir.' : 'Manter o orçamento atual.'],
    ['Qual deve ser a próxima ação?', acao, porque],
  ].map(([pergunta, resposta, detalhe]) => ({ pergunta, resposta, detalhe }));

  return {
    campanhaId: c.id, campanha: c.nome, categoria: CATEGORIAS[c.categoria], status: c.status,
    classificacao, prioridade, confianca, identificado, indicadores, problema, oportunidade, acao, porque, perguntas,
    resultado: { nome: R.nome, valor: R.valor, custo: R.custo, rotuloCusto: R.rotuloCusto },
  };
}

// Destaques de anúncios dentro de uma campanha.
export function analisarAnuncios(anuncios, cat) {
  const comGasto = anuncios.filter((a) => a.metricas?.investimento > 0);
  const total = comGasto.reduce((s, a) => s + a.metricas.investimento, 0);
  const totRes = comGasto.reduce((s, a) => s + (resultado(cat, a.metricas).valor || 0), 0);
  const custoMedio = totRes ? total / totRes : null;
  for (const a of comGasto) {
    const r = resultado(cat, a.metricas);
    a.resultado = r;
    a.participacaoGasto = total ? (a.metricas.investimento / total) * 100 : 0;
    a.participacaoResultado = totRes ? ((r.valor || 0) / totRes) * 100 : 0;
    a.destaque = null;
  }
  const comRes = comGasto.filter((a) => a.resultado.valor > 0).sort((x, y) => x.resultado.custo - y.resultado.custo);
  if (comRes.length >= 2) {
    comRes[0].destaque = 'melhor';
    if (comRes.length >= 3) comRes[1].destaque = 'melhor';
  }
  for (const a of comGasto) {
    const semRes = a.resultado.valor === 0 && custoMedio && a.metricas.investimento >= custoMedio;
    const desprop = a.participacaoGasto >= 20 && a.participacaoResultado < a.participacaoGasto / 2;
    if (semRes || desprop) {
      a.destaque = 'desperdicio';
      a.motivoDestaque = semRes
        ? `Gastou ${brl(a.metricas.investimento)} sem resultado; o custo médio por resultado da campanha é ${brl(custoMedio)}.`
        : `Consome ${num(a.participacaoGasto, 0)}% da verba e entrega ${num(a.participacaoResultado, 0)}% dos resultados.`;
    } else if (a.destaque === 'melhor') {
      a.motivoDestaque = `Menor custo por resultado da campanha: ${brl(a.resultado.custo)}${custoMedio ? ` (média ${brl(custoMedio)})` : ''}.`;
    }
  }
  return { custoMedio, total };
}
