import { media, percentil } from '../../application/politicas/estatistica.js';

/**
 * Sonda do webservice PÚBLICO do Projudi/TJGO (`ServicosPublicos`, v0.79.0) — SOMENTE LEITURA, para medir se
 * vale ter essa fonte. NÃO é recurso para clientes: sem tela, rota, banco, agendador nem fonte na cadeia.
 *
 * O serviço está documentado pelo próprio TJGO em transparencia.tjgo.jus.br/ti-comunicacoes/acesso-automatizado
 * ("Acesso Automatizado por Sistemas Externos"): GET sem credencial e sem captcha, resposta em XML ISO-8859-1.
 * Operações usadas (o parâmetro `PaginaAtual` escolhe a operação):
 *   - 2 (código 74) dados do processo, `a` = número (simplificado ou completo) → `idProcesso` + `hashProcesso`;
 *   - 3 (código 75) movimentações, `a` = idProcesso, `b` = hashProcesso;
 *   - 4 (código 76) pendências, mesmos parâmetros (tem `dataLimite`, que nenhuma fonte nossa traz).
 * A operação 5 (responsáveis) NÃO é chamada: só traz nome de gente, e a sonda não precisa de nome.
 *
 * Forma verificada em 04/12/2026 num processo público: processo inexistente = `<processos>` vazio com HTTP 200;
 * todas as movimentações vêm numa página só, em ordem crescente, data `dd/mm/aaaa hh:mm:ss`; `segredoJustica`
 * vem como "Sim"/"Não"; o tipo da pendência pode trazer NOME de pessoa ("Intimação - <nome>").
 *
 * Regras (as mesmas da sonda do MNI do PJe):
 *  - uma tentativa por chamada, sem repetição, pausa fixa entre TODAS as chamadas;
 *  - para a rodada inteira no primeiro sinal de recusa (403, 429, 5xx, resposta que não é XML — captcha ou
 *    página de bloqueio —, rede, tempo esgotado): insistir contra um "não" do tribunal é o que não se faz;
 *  - processo que o nosso retrato já diz estar em segredo de justiça não é perguntado; o que o Projudi disser
 *    estar em segredo para na consulta de dados;
 *  - a saída é SÓ número: nenhum número de processo, nome, texto de movimentação, tipo de pendência, id ou
 *    hash do Projudi sai daqui (há teste com sentinelas).
 */

export type Operacao = 'dados' | 'movimentacoes' | 'pendencias';

export const PAGINA_DA_OPERACAO: Readonly<Record<Operacao, number>> = {
  dados: 2,
  movimentacoes: 3,
  pendencias: 4,
};

export const URL_DO_SERVICO = 'https://projudi.tjgo.jus.br/ServicosPublicos';

/** O que o transporte devolve. `corpo` já decodificado (o serviço manda ISO-8859-1). */
export interface RespostaHttp {
  readonly status: number;
  readonly corpo: string;
  readonly bytes: number;
}

/** Falha de transporte, sem mensagem (a da biblioteca pode trazer a URL, que tem o número do processo). */
export type FalhaDeTransporte = 'tempo_esgotado' | 'rede';

export interface DependenciasDaSonda {
  /** Faz UM GET. Lança `{ falha: FalhaDeTransporte }` em erro de rede ou tempo. */
  readonly buscar: (url: string) => Promise<RespostaHttp>;
  readonly esperar: (ms: number) => Promise<void>;
  readonly agoraMs: () => number;
}

/** O que o NOSSO retrato sabe do processo, para comparar (lido do banco, só leitura). */
export interface RetratoParaComparar {
  readonly numero: string;
  readonly segredoJustica: boolean;
  readonly movimentacoes: number;
  readonly maisRecente: Date | null;
  /** O retrato já tem linhas lidas do Projudi pelo MNI (conta com credencial, v0.72.0). */
  readonly temLinhasDoMni: boolean;
  /**
   * Quantas linhas lidas do Projudi pelo MNI o retrato tem em cada dia (`AAAA-MM-DD`, São Paulo).
   * É com isto que a sonda conta os atos que o serviço público mostra e o MNI não entregou (v0.79.1).
   */
  readonly mniPorDia?: ReadonlyMap<string, number>;
  /** Quando a lista completa do Projudi (MNI) foi lida pela última vez para esta conta (v0.79.2). */
  readonly leituraCompletaEm?: Date | null;
  /** Última verificação que deu certo (a varredura passou por aqui, com ou sem leitura completa). */
  readonly verificadoEm?: Date | null;
}

export interface OpcoesDaSonda {
  readonly pausaMs: number;
  readonly agora: Date;
}

export type MotivoDeParada =
  | 'http_403'
  | 'http_429'
  | 'http_5xx'
  | 'http_outro'
  | 'nao_xml'
  | 'tempo_esgotado'
  | 'rede';

export interface MedicaoDeChamada {
  readonly operacao: Operacao;
  readonly ms: number;
  readonly bytes: number;
}

export interface RelatorioDaSonda {
  readonly pedidos: number;
  readonly puladosPorSegredoNoRetrato: number;
  readonly consultados: number;
  readonly naoEncontrados: number;
  readonly emSegredoNoProjudi: number;
  readonly lidos: number;
  readonly chamadas: readonly MedicaoDeChamada[];
  readonly parouPor: MotivoDeParada | null;
  readonly duracaoTotalMs: number;
  readonly movimentacoes: {
    readonly noProjudi: readonly number[];
    readonly noRetrato: readonly number[];
    readonly processosComMaisNovas: number;
    readonly totalMaisNovas: number;
    readonly processosComMaisNovasSemMni: number;
    /** Idade, em dias, da movimentação mais nova do Projudi que o retrato não tem (uma por processo). */
    readonly diasDaMaisNovaQueFalta: readonly number[];
    readonly retratosComMni: number;
    readonly datasIlegiveis: number;
    /** O tipo (lista fechada) das movimentações mais novas que o retrato inteiro (v0.79.1). */
    readonly tiposDasMaisNovas: Readonly<Record<string, number>>;
    /**
     * Só nos retratos com linhas do MNI: atos que o serviço público mostra e que faltam entre as
     * linhas do MNI, contados por dia (o público tem N no dia, o MNI tem menos). v0.79.1.
     */
    readonly foraDoMni: {
      readonly processosComparados: number;
      readonly processosComFalta: number;
      readonly atos: number;
      /** Dos que faltam, os de mais de 2 dias (a varredura já teve tempo de lê-los). */
      readonly atosComMaisDeDoisDias: number;
      readonly tipos: Readonly<Record<string, number>>;
      /** O contrário: linhas do MNI a mais que o público no mesmo dia. */
      readonly sobrandoNoMni: number;
      /**
       * Por que cada ato falta, pelo que o banco guarda (v0.79.2): a lista completa foi lida DEPOIS
       * do ato (o Projudi não o entregou com senha), a varredura passou depois sem ler a lista (o
       * atalho "mudou?" não percebeu), ou nenhuma verificação aconteceu depois dele.
       */
      readonly causa: {
        readonly leituraCompletaDepois: number;
        readonly varreduraDepoisSemLeitura: number;
        readonly semVerificacaoDepois: number;
        readonly semDataDeLeitura: number;
      };
    };
  };
  readonly pendencias: {
    readonly total: number;
    readonly comDataLimite: number;
    readonly comDataFim: number;
    readonly comDataLimiteFutura: number;
    readonly audiencias: number;
    readonly processosComPendencia: number;
  };
}

// ---------- leitura do XML (tolerante, sem DOM, só as marcas que a sonda usa) ----------

function valoresDa(xml: string, marca: string): string[] {
  const re = new RegExp(`<${marca}(?:\\s[^>]*)?>([\\s\\S]*?)</${marca}>`, 'gi');
  return [...xml.matchAll(re)].map((m) => (m[1] ?? '').trim());
}

function contar(xml: string, marca: string): number {
  return (xml.match(new RegExp(`<${marca}(?:\\s[^>]*)?>`, 'gi')) ?? []).length;
}

/** Resposta que não é o XML do serviço: página de bloqueio, captcha, erro em HTML. */
export function pareceXmlDoServico(corpo: string): boolean {
  return /<resposta[\s>]/i.test(corpo) && !/<html[\s>]/i.test(corpo.slice(0, 500));
}

/** `dd/mm/aaaa[ hh:mm[:ss]]` no fuso de São Paulo (-03:00, sem horário de verão desde 2019). */
export function lerDataDoProjudi(texto: string): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(
    texto.trim(),
  );
  if (!m) return null;
  const [, dd, mm, aaaa, hh = '00', mi = '00', ss = '00'] = m;
  const d = new Date(`${aaaa}-${mm}-${dd}T${hh}:${mi}:${ss}-03:00`);
  if (Number.isNaN(d.getTime())) return null;
  // 31/02 vira 03/03 no Date: confere de volta para não aceitar data que não existe.
  const local = new Date(d.getTime() - 3 * 3600_000);
  return local.getUTCDate() === Number(dd) && local.getUTCMonth() + 1 === Number(mm)
    ? d
    : null;
}

export interface DadosDoProcesso {
  readonly encontrado: boolean;
  readonly id: string | null;
  readonly hash: string | null;
  readonly segredo: boolean | null;
}

export function lerDados(xml: string): DadosDoProcesso {
  if (contar(xml, 'dadosProcesso') === 0) {
    return { encontrado: false, id: null, hash: null, segredo: null };
  }
  const id = valoresDa(xml, 'idProcesso')[0] || null;
  const hash = valoresDa(xml, 'hashProcesso')[0] || null;
  const segredoTexto = (valoresDa(xml, 'segredoJustica')[0] ?? '').toLowerCase();
  const segredo = segredoTexto.startsWith('s')
    ? true
    : segredoTexto.startsWith('n')
      ? false
      : null;
  return { encontrado: id !== null && hash !== null, id, hash, segredo };
}

/**
 * O tipo do ato numa LISTA FECHADA (v0.79.1). O rótulo do Projudi nunca sai da sonda: ele pode
 * trazer texto livre, então a saída leva só uma destas palavras. A ordem importa: a primeira que
 * casar vence, e o que não casa é `outro`.
 */
const TIPOS_DE_ATO: readonly (readonly [string, RegExp])[] = [
  ['bloqueada ou não disponível', /bloquead|nao disponivel|indisponivel|sigil|restrit/],
  ['intimação', /intima/],
  ['citação', /cita[cd]/],
  ['sentença', /sentenca|julgad|homologa/],
  ['decisão', /decis|liminar|tutela/],
  ['despacho', /despach|mero expediente/],
  ['ato ordinatório', /ordinatori/],
  ['conclusão ao juiz', /conclus/],
  ['audiência', /audiencia|sessao/],
  ['juntada', /juntad|juntou|peticao|protocol/],
  ['certidão', /certid|certific/],
  ['publicação', /publica|diario|disponibiliza/],
  ['mandado ou carta', /mandado|carta|oficio|alvara/],
  ['expedição ou envio', /expedi|envi|remet|remess|encaminh/],
  ['recebimento', /receb/],
  ['prazo', /prazo|decurso/],
  ['leitura ou ciência', /leitura|lid[oa]|ciencia|ciente/],
  ['distribuição', /distribu|redistribu/],
  ['arquivamento ou baixa', /arquiv|baixa/],
  ['suspensão', /suspens|sobrest/],
  ['recurso', /recurso|apela|agravo|embargo/],
  ['cálculo ou custas', /calcul|custas|guia|contador/],
];

export function tipoDoAto(descricao: string): string {
  const d = descricao
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  for (const [nome, re] of TIPOS_DE_ATO) if (re.test(d)) return nome;
  return d.trim() === '' ? 'sem rótulo' : 'outro';
}

/** Dia em São Paulo (-03:00 fixo), `AAAA-MM-DD`. */
export function diaEmSaoPaulo(d: Date): string {
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

export interface AtoDoProjudi {
  readonly data: Date;
  /** Da lista fechada de `tipoDoAto`; nunca o rótulo do tribunal. */
  readonly tipo: string;
}

export function lerMovimentacoes(xml: string): {
  datas: Date[];
  atos: AtoDoProjudi[];
  ilegiveis: number;
} {
  const blocos = valoresDa(xml, 'Movimentacao');
  const datas: Date[] = [];
  const atos: AtoDoProjudi[] = [];
  let ilegiveis = 0;
  for (const b of blocos) {
    const d = lerDataDoProjudi(valoresDa(b, 'DataRealizacao')[0] ?? '');
    if (!d) {
      ilegiveis++;
      continue;
    }
    datas.push(d);
    atos.push({
      data: d,
      tipo: tipoDoAto(valoresDa(b, 'DescricaoMovimentacao')[0] ?? ''),
    });
  }
  // Contagem por <Movimentacao>: bloco que a leitura não fechou também conta como existente.
  ilegiveis += Math.max(0, contar(xml, 'Movimentacao') - blocos.length);
  return { datas, atos, ilegiveis };
}

export interface ResumoDasPendencias {
  readonly total: number;
  readonly comDataLimite: number;
  readonly comDataFim: number;
  readonly comDataLimiteFutura: number;
  readonly audiencias: number;
}

export function lerPendencias(xml: string, agora: Date): ResumoDasPendencias {
  const blocos = valoresDa(xml, 'pendencia');
  let comDataLimite = 0;
  let comDataFim = 0;
  let comDataLimiteFutura = 0;
  for (const b of blocos) {
    const limite = lerDataDoProjudi(valoresDa(b, 'dataLimite')[0] ?? '');
    if (limite) {
      comDataLimite++;
      if (limite.getTime() > agora.getTime()) comDataLimiteFutura++;
    }
    if (lerDataDoProjudi(valoresDa(b, 'dataFim')[0] ?? '')) comDataFim++;
  }
  return {
    total: blocos.length,
    comDataLimite,
    comDataFim,
    comDataLimiteFutura,
    audiencias: contar(xml, 'audiencia'),
  };
}

// ---------- execução ----------

function motivoDoStatus(status: number): MotivoDeParada | null {
  if (status === 200) return null;
  if (status === 403) return 'http_403';
  if (status === 429) return 'http_429';
  if (status >= 500) return 'http_5xx';
  return 'http_outro';
}

export function urlDa(operacao: Operacao, a: string, b?: string): string {
  const p = new URLSearchParams({ PaginaAtual: String(PAGINA_DA_OPERACAO[operacao]) });
  if (operacao === 'dados') p.set('PosicaoPaginaAtual', '0');
  p.set('a', a);
  if (b !== undefined) p.set('b', b);
  return `${URL_DO_SERVICO}?${p.toString()}`;
}

/** 20 dígitos → `nnnnnnn-dd.aaaa.j.tr.oooo` (o serviço aceita o completo; verificado). */
export function numeroFormatado(numero: string): string {
  const d = numero.replace(/\D/g, '');
  if (d.length !== 20) return numero;
  return `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
}

const DIA_MS = 86_400_000;
const HORA_MS = 3_600_000;

export async function executarSondaProjudiPublico(
  retratos: readonly RetratoParaComparar[],
  dep: DependenciasDaSonda,
  opcoes: OpcoesDaSonda,
): Promise<RelatorioDaSonda> {
  const inicio = dep.agoraMs();
  const chamadas: MedicaoDeChamada[] = [];
  let parouPor: MotivoDeParada | null = null;
  let primeira = true;

  const chamar = async (operacao: Operacao, url: string): Promise<string | null> => {
    if (!primeira) await dep.esperar(opcoes.pausaMs);
    primeira = false;
    const t0 = dep.agoraMs();
    let r: RespostaHttp;
    try {
      r = await dep.buscar(url);
    } catch (e) {
      const falha = (e as { falha?: unknown } | null)?.falha;
      parouPor = falha === 'tempo_esgotado' ? 'tempo_esgotado' : 'rede';
      return null;
    }
    chamadas.push({ operacao, ms: dep.agoraMs() - t0, bytes: r.bytes });
    const motivo = motivoDoStatus(r.status);
    if (motivo) {
      parouPor = motivo;
      return null;
    }
    if (!pareceXmlDoServico(r.corpo)) {
      parouPor = 'nao_xml';
      return null;
    }
    return r.corpo;
  };

  let pulados = 0;
  let consultados = 0;
  let naoEncontrados = 0;
  let emSegredo = 0;
  let lidos = 0;
  const noProjudi: number[] = [];
  const noRetrato: number[] = [];
  const diasDaMaisNova: number[] = [];
  let processosComMaisNovas = 0;
  let processosComMaisNovasSemMni = 0;
  let totalMaisNovas = 0;
  let retratosComMni = 0;
  let datasIlegiveis = 0;
  const tiposDasMaisNovas: Record<string, number> = {};
  const fora = {
    processosComparados: 0,
    processosComFalta: 0,
    atos: 0,
    atosComMaisDeDoisDias: 0,
    tipos: {} as Record<string, number>,
    sobrandoNoMni: 0,
    causa: {
      leituraCompletaDepois: 0,
      varreduraDepoisSemLeitura: 0,
      semVerificacaoDepois: 0,
      semDataDeLeitura: 0,
    },
  };
  const somar = (onde: Record<string, number>, tipo: string): void => {
    onde[tipo] = (onde[tipo] ?? 0) + 1;
  };
  const pend = {
    total: 0,
    comDataLimite: 0,
    comDataFim: 0,
    comDataLimiteFutura: 0,
    audiencias: 0,
    processosComPendencia: 0,
  };

  for (const retrato of retratos) {
    if (parouPor) break;
    if (retrato.segredoJustica) {
      pulados++;
      continue;
    }
    consultados++;
    const xmlDados = await chamar(
      'dados',
      urlDa('dados', numeroFormatado(retrato.numero)),
    );
    if (xmlDados === null) break;
    const dados = lerDados(xmlDados);
    if (!dados.encontrado || !dados.id || !dados.hash) {
      naoEncontrados++;
      continue;
    }
    if (dados.segredo !== false) {
      // "Sim" ou valor que não sabemos ler: na dúvida, trata como sigilo e não segue.
      emSegredo++;
      continue;
    }

    const xmlMov = await chamar(
      'movimentacoes',
      urlDa('movimentacoes', dados.id, dados.hash),
    );
    if (xmlMov === null) break;
    const mov = lerMovimentacoes(xmlMov);
    datasIlegiveis += mov.ilegiveis;

    const xmlPend = await chamar('pendencias', urlDa('pendencias', dados.id, dados.hash));
    if (xmlPend === null) break;
    const p = lerPendencias(xmlPend, opcoes.agora);

    lidos++;
    noProjudi.push(mov.datas.length + mov.ilegiveis);
    noRetrato.push(retrato.movimentacoes);
    if (retrato.temLinhasDoMni) retratosComMni++;
    const corte = retrato.maisRecente?.getTime() ?? Number.NEGATIVE_INFINITY;
    const novas = mov.datas.filter((d) => d.getTime() > corte);
    for (const a of mov.atos) {
      if (a.data.getTime() > corte) somar(tiposDasMaisNovas, a.tipo);
    }
    if (retrato.temLinhasDoMni && retrato.mniPorDia) {
      // Por dia, e não por instante: não sabemos se as duas respostas do tribunal trazem a mesma
      // hora, e um minuto de diferença inventaria falta. Por dia, a conta é a mais cautelosa.
      fora.processosComparados++;
      const porDia = new Map<string, AtoDoProjudi[]>();
      for (const a of mov.atos) {
        const dia = diaEmSaoPaulo(a.data);
        porDia.set(dia, [...(porDia.get(dia) ?? []), a]);
      }
      let faltou = false;
      for (const [dia, doDia] of porDia) {
        const falta = doDia.length - (retrato.mniPorDia.get(dia) ?? 0);
        if (falta <= 0) continue;
        faltou = true;
        fora.atos += falta;
        // Quais do dia faltam não dá para saber: contam os últimos do dia, na ordem do tribunal.
        for (const a of doDia.slice(-falta)) {
          somar(fora.tipos, a.tipo);
          if (opcoes.agora.getTime() - a.data.getTime() > 2 * DIA_MS)
            fora.atosComMaisDeDoisDias++;
          // Uma hora de folga: ato registrado no mesmo instante da leitura não prova nada.
          const t = a.data.getTime() + HORA_MS;
          const leitura = retrato.leituraCompletaEm?.getTime();
          const verificado = retrato.verificadoEm?.getTime();
          if (leitura !== undefined && leitura > t) fora.causa.leituraCompletaDepois++;
          else if (verificado !== undefined && verificado > t) {
            if (leitura === undefined) fora.causa.semDataDeLeitura++;
            else fora.causa.varreduraDepoisSemLeitura++;
          } else fora.causa.semVerificacaoDepois++;
        }
      }
      if (faltou) fora.processosComFalta++;
      for (const [dia, n] of retrato.mniPorDia) {
        const sobra = n - (porDia.get(dia)?.length ?? 0);
        if (sobra > 0) fora.sobrandoNoMni += sobra;
      }
    }
    if (novas.length > 0) {
      processosComMaisNovas++;
      if (!retrato.temLinhasDoMni) processosComMaisNovasSemMni++;
      totalMaisNovas += novas.length;
      const maisNova = Math.max(...novas.map((d) => d.getTime()));
      diasDaMaisNova.push(Math.max(0, (opcoes.agora.getTime() - maisNova) / DIA_MS));
    }
    pend.total += p.total;
    pend.comDataLimite += p.comDataLimite;
    pend.comDataFim += p.comDataFim;
    pend.comDataLimiteFutura += p.comDataLimiteFutura;
    pend.audiencias += p.audiencias;
    if (p.total > 0) pend.processosComPendencia++;
  }

  return {
    pedidos: retratos.length,
    puladosPorSegredoNoRetrato: pulados,
    consultados,
    naoEncontrados,
    emSegredoNoProjudi: emSegredo,
    lidos,
    chamadas,
    parouPor,
    duracaoTotalMs: dep.agoraMs() - inicio,
    movimentacoes: {
      noProjudi,
      noRetrato,
      processosComMaisNovas,
      totalMaisNovas,
      processosComMaisNovasSemMni,
      diasDaMaisNovaQueFalta: diasDaMaisNova,
      retratosComMni,
      datasIlegiveis,
      tiposDasMaisNovas,
      foraDoMni: fora,
    },
    pendencias: pend,
  };
}

// ---------- relatório (só números) ----------

const FRASE_DA_PARADA: Readonly<Record<MotivoDeParada, string>> = {
  http_403:
    'o Projudi respondeu 403 (recusa). Não insista; fale com o TJGO antes de rodar de novo.',
  http_429:
    'o Projudi respondeu 429 (limite de requisições). Aumente a pausa ou fale com o TJGO.',
  http_5xx: 'o Projudi respondeu erro do servidor (5xx).',
  http_outro: 'o Projudi respondeu um status inesperado.',
  nao_xml:
    'a resposta não era o XML do serviço (pode ser captcha ou página de bloqueio). Não insista.',
  tempo_esgotado: 'uma chamada passou do tempo limite.',
  rede: 'falha de rede ao falar com o Projudi.',
};

const n0 = (v: number | undefined): string =>
  v === undefined ? '—' : String(Math.round(v));
const n1 = (v: number | undefined): string =>
  v === undefined ? '—' : (Math.round(v * 10) / 10).toFixed(1).replace('.', ',');
/** "juntada 3 · intimação 1": só palavras da lista fechada e contagens. */
const tiposEmLinha = (t: Readonly<Record<string, number>>): string =>
  Object.entries(t)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tipo, n]) => `${tipo} ${n}`)
    .join(' · ') || '—';
const pct = (parte: number, todo: number): string =>
  todo === 0 ? '—' : `${n1((parte / todo) * 100)}%`;

export function linhasDoRelatorio(r: RelatorioDaSonda, pausaMs: number): string[] {
  const linhas: string[] = [];
  linhas.push('Sonda do webservice público do Projudi (ServicosPublicos) — só leitura');
  linhas.push('');
  linhas.push(
    `Processos pedidos: ${r.pedidos} · pulados por segredo de justiça no nosso retrato: ${r.puladosPorSegredoNoRetrato}`,
  );
  linhas.push(
    `Consultados: ${r.consultados} · não encontrados no Projudi: ${r.naoEncontrados} · em segredo no Projudi: ${r.emSegredoNoProjudi} · lidos por inteiro: ${r.lidos}`,
  );
  linhas.push(
    r.parouPor
      ? `PAROU antes do fim: ${FRASE_DA_PARADA[r.parouPor]}`
      : 'Terminou sem nenhuma recusa do Projudi.',
  );
  linhas.push('');
  linhas.push(
    `Chamadas: ${r.chamadas.length} · pausa entre chamadas: ${pausaMs} ms · duração total: ${n1(r.duracaoTotalMs / 1000)} s`,
  );
  for (const op of ['dados', 'movimentacoes', 'pendencias'] as const) {
    const ms = r.chamadas.filter((c) => c.operacao === op).map((c) => c.ms);
    const kb = r.chamadas.filter((c) => c.operacao === op).map((c) => c.bytes / 1024);
    linhas.push(
      `  ${op.padEnd(13)} ${String(ms.length).padStart(3)} chamadas · tempo p50 ${n0(percentil(ms, 0.5))} ms, p95 ${n0(percentil(ms, 0.95))} ms, máx ${n0(ms.length ? Math.max(...ms) : undefined)} ms · tamanho médio ${n1(media(kb))} KB`,
    );
  }
  const m = r.movimentacoes;
  linhas.push('');
  linhas.push('Movimentações (comparadas com o retrato que o sistema já guarda):');
  linhas.push(
    `  por processo, média: ${n1(media(m.noProjudi))} no Projudi × ${n1(media(m.noRetrato))} no retrato`,
  );
  linhas.push(
    `  processos com movimentação no Projudi MAIS NOVA que a mais recente do retrato: ${m.processosComMaisNovas} de ${r.lidos} (${m.totalMaisNovas} movimentações)`,
  );
  linhas.push(
    `    desses, sem leitura do Projudi pelo MNI (contas sem senha cadastrada): ${m.processosComMaisNovasSemMni}`,
  );
  linhas.push(
    `  idade da mais nova que falta no retrato: mediana ${n1(percentil(m.diasDaMaisNovaQueFalta, 0.5))} dias, máx ${n1(m.diasDaMaisNovaQueFalta.length ? Math.max(...m.diasDaMaisNovaQueFalta) : undefined)} dias`,
  );
  linhas.push(
    `  retratos que já têm linhas do Projudi pelo MNI: ${m.retratosComMni} · datas que a sonda não soube ler: ${m.datasIlegiveis}`,
  );
  if (m.totalMaisNovas > 0) {
    linhas.push(
      `  tipo das mais novas que o retrato: ${tiposEmLinha(m.tiposDasMaisNovas)}`,
    );
  }
  const f = m.foraDoMni;
  linhas.push('');
  linhas.push(
    'Atos que o serviço público mostra e a leitura com senha (MNI) não trouxe (contados por dia):',
  );
  if (f.processosComparados === 0) {
    linhas.push(
      '  nenhum processo da amostra tem leitura do Projudi pelo MNI para comparar.',
    );
  } else {
    linhas.push(
      `  processos comparados: ${f.processosComparados} · com ato faltando: ${f.processosComFalta} · atos que faltam: ${f.atos} (${f.atosComMaisDeDoisDias} com mais de 2 dias)`,
    );
    if (f.atos > 0) linhas.push(`  tipo dos que faltam: ${tiposEmLinha(f.tipos)}`);
    linhas.push(`  o contrário (o MNI tem e o serviço público não): ${f.sobrandoNoMni}`);
    if (f.atos > 0) {
      const c = f.causa;
      linhas.push('  por que faltam, pelo que o banco guarda:');
      linhas.push(
        `    a lista completa com senha foi lida DEPOIS do ato e não o trouxe: ${c.leituraCompletaDepois}`,
      );
      linhas.push(
        `    a varredura passou depois do ato, mas sem ler a lista completa (o atalho "mudou?" não percebeu): ${c.varreduraDepoisSemLeitura}`,
      );
      linhas.push(`    nenhuma verificação depois do ato: ${c.semVerificacaoDepois}`);
      if (c.semDataDeLeitura > 0)
        linhas.push(`    sem data de leitura completa guardada: ${c.semDataDeLeitura}`);
    }
  }
  const p = r.pendencias;
  linhas.push('');
  linhas.push(
    'Pendências (o campo "data limite" é o que nenhuma fonte nossa traz hoje):',
  );
  linhas.push(
    `  processos com pendência: ${p.processosComPendencia} de ${r.lidos} · pendências: ${p.total}`,
  );
  linhas.push(
    `  com data limite preenchida: ${p.comDataLimite} (${pct(p.comDataLimite, p.total)}) · data limite no futuro: ${p.comDataLimiteFutura} · com data fim: ${p.comDataFim}`,
  );
  linhas.push(`  audiências listadas: ${p.audiencias}`);
  linhas.push('');
  linhas.push(
    'Nenhum número de processo, nome, texto de movimentação ou identificador do Projudi foi impresso ou gravado.',
  );
  return linhas;
}
