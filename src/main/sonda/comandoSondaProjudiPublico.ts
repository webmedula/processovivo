import type { DatabaseSync } from 'node:sqlite';
import { abrirSomenteLeitura } from '../../infrastructure/persistencia/diagnosticoDeProvidencia.js';
import {
  diaEmSaoPaulo,
  executarSondaProjudiPublico,
  linhasDoRelatorio,
  type DependenciasDaSonda,
  type RespostaHttp,
  type RetratoParaComparar,
} from './sondaProjudiPublico.js';

/**
 * O comando da sonda do webservice público do Projudi (`scripts/sonda-projudi-publico.mjs`, v0.79.0). A lógica
 * mora aqui e em `sondaProjudiPublico.ts`, testadas; o script só liga o terminal.
 *
 * O banco abre SOMENTE LEITURA (`readOnly` + `query_only`, nunca `abrirBanco`, que migra). A amostra são os
 * processos do TJGO acompanhados, dos sincronizados mais recentemente para trás, sem repetir número entre
 * contas. Números nunca vêm por argumento nem saem na tela: o operador escolhe só QUANTOS.
 */
export const USO_DA_SONDA_PROJUDI_PUBLICO = `Uso: node scripts/sonda-projudi-publico.mjs [--limite=<processos, padrão 10, máx 30>]
  [--pausa-ms=<padrão 3000, mín 2000>] [--timeout=<segundos, padrão 20, máx 60>]

Sonda SOMENTE LEITURA do webservice público do Projudi/TJGO (ServicosPublicos): para cada processo do TJGO
acompanhado, até o limite, lê dados, movimentações e pendências, uma chamada por vez, sem repetição, e para
na primeira recusa. Não grava nada. Saída: só números. Banco lido: PROCESSOVIVO_DB_PATH.`;

export const LIMITE_PADRAO = 10;
export const LIMITE_MAXIMO = 30;
export const PAUSA_PADRAO_MS = 3000;
export const PAUSA_MINIMA_MS = 2000;
const TIMEOUT_PADRAO_S = 20;
const TIMEOUT_MAXIMO_S = 60;

export interface ArgumentosDaSonda {
  readonly limite: number;
  readonly pausaMs: number;
  readonly timeoutMs: number;
}

/** Lê os argumentos. Devolve uma frase de erro (sem repetir o valor) quando algum é inválido. */
export function lerArgumentos(argv: readonly string[]): ArgumentosDaSonda | string {
  let limite = LIMITE_PADRAO;
  let pausaMs = PAUSA_PADRAO_MS;
  let timeoutS = TIMEOUT_PADRAO_S;
  for (const arg of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(arg);
    if (!m) return 'Argumento não reconhecido.';
    const [, nome, valor = ''] = m;
    const n = Number(valor);
    if (!Number.isInteger(n) || n <= 0) return `Valor inválido em --${nome}.`;
    if (nome === 'limite') {
      if (n > LIMITE_MAXIMO) return `--limite vai até ${LIMITE_MAXIMO}.`;
      limite = n;
    } else if (nome === 'pausa-ms') {
      if (n < PAUSA_MINIMA_MS) return `--pausa-ms começa em ${PAUSA_MINIMA_MS}.`;
      pausaMs = n;
    } else if (nome === 'timeout') {
      if (n > TIMEOUT_MAXIMO_S) return `--timeout vai até ${TIMEOUT_MAXIMO_S}.`;
      timeoutS = n;
    } else {
      return 'Argumento não reconhecido.';
    }
  }
  return { limite, pausaMs, timeoutMs: timeoutS * 1000 };
}

type Linha = Record<string, unknown>;

interface ProcessoGuardado {
  segredoJustica?: unknown;
  movimentacoes?: unknown;
  procedencia?: { provider?: unknown };
}

/** Converte o JSON do retrato no mínimo que a comparação usa. Retrato ilegível é tratado como SIGILOSO. */
export function retratoDe(
  numero: string,
  json: unknown,
  datas: { leituraCompletaEm?: unknown; verificadoEm?: unknown } = {},
): RetratoParaComparar {
  const data = (v: unknown): Date | null => {
    const t = typeof v === 'string' ? new Date(v).getTime() : NaN;
    return Number.isNaN(t) ? null : new Date(t);
  };
  const leituraCompletaEm = data(datas.leituraCompletaEm);
  const verificadoEm = data(datas.verificadoEm);
  let p: ProcessoGuardado | null;
  try {
    p = typeof json === 'string' ? (JSON.parse(json) as ProcessoGuardado) : null;
  } catch {
    p = null;
  }
  if (!p || typeof p !== 'object') {
    return {
      numero,
      segredoJustica: true,
      movimentacoes: 0,
      maisRecente: null,
      temLinhasDoMni: false,
    };
  }
  const movs = Array.isArray(p.movimentacoes) ? (p.movimentacoes as Linha[]) : [];
  let maisRecente: number | null = null;
  let temMni = false;
  const mniPorDia = new Map<string, number>();
  for (const m of movs) {
    const t = typeof m['data'] === 'string' ? new Date(m['data']).getTime() : NaN;
    if (!Number.isNaN(t) && (maisRecente === null || t > maisRecente)) maisRecente = t;
    if (m['fonte'] === 'mni') {
      temMni = true;
      if (!Number.isNaN(t)) {
        const dia = diaEmSaoPaulo(new Date(t));
        mniPorDia.set(dia, (mniPorDia.get(dia) ?? 0) + 1);
      }
    }
  }
  return {
    numero,
    // Só `false` explícito libera a consulta: na dúvida, sigilo.
    segredoJustica: p.segredoJustica !== false,
    movimentacoes: movs.length,
    maisRecente: maisRecente === null ? null : new Date(maisRecente),
    temLinhasDoMni: temMni,
    mniPorDia,
    ...(leituraCompletaEm ? { leituraCompletaEm } : {}),
    ...(verificadoEm ? { verificadoEm } : {}),
  };
}

/** A amostra: processos do TJGO acompanhados, sem repetir número, dos sincronizados mais recentemente. */
export function amostraDoBanco(db: DatabaseSync, limite: number): RetratoParaComparar[] {
  const linhas = db
    .prepare(
      `SELECT workspace, numero, processo, sincronizado_em FROM acompanhamentos
        WHERE tribunal = 'TJGO' AND processo IS NOT NULL
        ORDER BY sincronizado_em DESC`,
    )
    .all() as Linha[];
  // Banco anterior à Pasta digital não tem a tabela: a sonda segue, sem a data da leitura.
  const leituraDe = (workspace: unknown, numero: string): unknown => {
    try {
      const l = db
        .prepare(
          'SELECT listada_em FROM pasta_listagens WHERE workspace = ? AND numero = ?',
        )
        .get(String(workspace), numero) as Linha | undefined;
      return l?.['listada_em'];
    } catch {
      return undefined;
    }
  };
  const vistos = new Set<string>();
  const saida: RetratoParaComparar[] = [];
  for (const l of linhas) {
    const numero = String(l['numero']);
    if (vistos.has(numero)) continue;
    vistos.add(numero);
    saida.push(
      retratoDe(numero, l['processo'], {
        leituraCompletaEm: leituraDe(l['workspace'], numero),
        verificadoEm: l['sincronizado_em'],
      }),
    );
    if (saida.length >= limite) break;
  }
  return saida;
}

/** GET de verdade: uma tentativa, tempo limite, corpo lido como ISO-8859-1 (o que o serviço declara). */
export function transporteHttp(timeoutMs: number): DependenciasDaSonda['buscar'] {
  return async (url: string): Promise<RespostaHttp> => {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), timeoutMs);
    try {
      const r = await fetch(url, {
        signal: controle.signal,
        headers: { accept: 'application/xml, text/xml' },
        redirect: 'manual',
      });
      const bytes = new Uint8Array(await r.arrayBuffer());
      return {
        status: r.status,
        corpo: new TextDecoder('latin1').decode(bytes),
        bytes: bytes.length,
      };
    } catch {
      // Nada da mensagem original: ela pode trazer a URL, que leva o número do processo.
      throw { falha: controle.signal.aborted ? 'tempo_esgotado' : 'rede' };
    } finally {
      clearTimeout(relogio);
    }
  };
}

export interface EntradasDoComando {
  readonly argv: readonly string[];
  readonly caminhoBanco: string;
  readonly saida: (linha: string) => void;
  readonly aviso: (linha: string) => void;
  /** Para teste: substitui o transporte, a espera e o relógio. */
  readonly dependencias?: Partial<DependenciasDaSonda>;
  readonly agora?: Date;
}

export async function executarComandoSondaProjudiPublico(
  e: EntradasDoComando,
): Promise<number> {
  if (e.argv.includes('--ajuda') || e.argv.includes('-h')) {
    e.saida(USO_DA_SONDA_PROJUDI_PUBLICO);
    return 0;
  }
  const args = lerArgumentos(e.argv);
  if (typeof args === 'string') {
    e.aviso(args);
    e.aviso(USO_DA_SONDA_PROJUDI_PUBLICO);
    return 2;
  }
  let db: DatabaseSync;
  try {
    db = abrirSomenteLeitura(e.caminhoBanco);
  } catch {
    e.aviso('Não consegui abrir o banco em modo leitura (confira PROCESSOVIVO_DB_PATH).');
    return 1;
  }
  let amostra: RetratoParaComparar[];
  try {
    amostra = amostraDoBanco(db, args.limite);
  } finally {
    db.close();
  }
  if (amostra.length === 0) {
    e.aviso('Nenhum processo do TJGO acompanhado no banco.');
    return 1;
  }
  const dep: DependenciasDaSonda = {
    buscar: e.dependencias?.buscar ?? transporteHttp(args.timeoutMs),
    esperar:
      e.dependencias?.esperar ??
      ((ms) => new Promise((resolver) => setTimeout(resolver, ms))),
    agoraMs: e.dependencias?.agoraMs ?? (() => Date.now()),
  };
  const relatorio = await executarSondaProjudiPublico(amostra, dep, {
    pausaMs: args.pausaMs,
    agora: e.agora ?? new Date(),
  });
  for (const linha of linhasDoRelatorio(relatorio, args.pausaMs)) e.saida(linha);
  return relatorio.parouPor ? 3 : 0;
}
