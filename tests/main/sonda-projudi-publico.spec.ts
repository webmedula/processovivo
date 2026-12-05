import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abrirBanco } from '../../src/infrastructure/persistencia/sqlite/banco.js';
import {
  amostraDoBanco,
  executarComandoSondaProjudiPublico,
  lerArgumentos,
  retratoDe,
} from '../../src/main/sonda/comandoSondaProjudiPublico.js';
import {
  executarSondaProjudiPublico,
  lerDataDoProjudi,
  lerDados,
  lerMovimentacoes,
  tipoDoAto,
  diaEmSaoPaulo,
  lerPendencias,
  linhasDoRelatorio,
  numeroFormatado,
  pareceXmlDoServico,
  urlDa,
  type DependenciasDaSonda,
  type RespostaHttp,
  type RetratoParaComparar,
} from '../../src/main/sonda/sondaProjudiPublico.js';
import { numeroValido } from '../helpers/atualizacoesSinteticas.js';

/*
 * Sonda do webservice público do Projudi (v0.79.0). Tudo SINTÉTICO: a forma do XML reproduz a resposta
 * verificada em 04/12/2026 (marcas, ordem, formato de data, "Sim"/"Não"), com números, nomes e textos
 * inventados. Sem rede: o transporte é dublado. Sentinelas conferem que nada identificável vai à saída.
 */
const AGORA = new Date('2026-12-04T15:00:00-03:00');

const SENTINELA_NOME = 'FULANO SENTINELA DE TAL';
const SENTINELA_TEXTO = 'TEXTO SENTINELA DA MOVIMENTACAO';
const SENTINELA_ID = '7777001';
const SENTINELA_HASH = 'HASHSENTINELA0000000000000000000000000AB';

function xmlDados(segredo: 'Sim' | 'Não' | '' = 'Não', id = SENTINELA_ID): string {
  return `<?xml version="1.0" encoding="iso-8859-1"?>\r\n<resposta versao='1' operacao='74'>\r\n\t<processos>\r\n\t\t<dadosProcesso>\r\n\t\t\t<numero>0000000-00.2099.8.09.0001</numero>\r\n\t\t\t<idProcesso>${id}</idProcesso>\r\n\t\t\t<hashProcesso>${SENTINELA_HASH}</hashProcesso>\r\n\t\t\t<partes><parte><parteTipo>Autor</parteTipo><nome>${SENTINELA_NOME}</nome></parte></partes>\r\n\t\t\t<segredoJustica>${segredo}</segredoJustica>\r\n\t\t</dadosProcesso>\r\n\t</processos>\r\n</resposta>`;
}

const XML_NAO_ENCONTRADO = `<?xml version="1.0" encoding="iso-8859-1"?>\r\n<resposta versao='1' operacao='74'>\r\n\t<processos>\r\n\t</processos>\r\n</resposta>`;

function xmlMov(datas: readonly string[]): string {
  const itens = datas
    .map(
      (d, i) =>
        `<Movimentacao>\n<IdMovimentacao>${900 + i}</IdMovimentacao>\n<HashMovimentacao>${SENTINELA_HASH}</HashMovimentacao>\n<DescricaoMovimentacao>${SENTINELA_TEXTO}</DescricaoMovimentacao>\n<Complemento>${SENTINELA_NOME}</Complemento>\n<DataRealizacao>${d}</DataRealizacao>\n<NomeUsuarioRealizador>${SENTINELA_NOME}</NomeUsuarioRealizador>\n</Movimentacao>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="iso-8859-1"?>\r\n<resposta versao='1' operacao='75'>\r\n\t<situacao>OK</situacao>\r\n\t<mensagem>\t\r\n\t\t<lista>\r\n${itens}\r\n\t\t</lista>\r\n\t</mensagem>\r\n</resposta>`;
}

function xmlPend(
  itens: ReadonlyArray<{ limite?: string; fim?: string }>,
  audiencias = 0,
): string {
  const p = itens
    .map(
      (i) =>
        `<pendencia>\r\n<pendenciaTipo>Intimação - ${SENTINELA_NOME}</pendenciaTipo>\r\n<responsavel>${SENTINELA_NOME}</responsavel>\r\n<dataInicio>01/12/2026 10:00:00</dataInicio>\r\n<dataFim>${i.fim ?? ''}</dataFim>\r\n<dataLimite>${i.limite ?? ''}</dataLimite>\r\n<liberadoAte></liberadoAte>\r\n<status>Aguardando</status>\r\n</pendencia>`,
    )
    .join('\r\n');
  const a = Array.from(
    { length: audiencias },
    () => '<audiencia><audienciaTipo>Conciliação</audienciaTipo></audiencia>',
  ).join('');
  return `<?xml version="1.0" encoding="iso-8859-1"?>\r\n<resposta versao='1' operacao='76'>\r\n<pendencias>${p}</pendencias><conclusoes></conclusoes><audiencias>${a}</audiencias></resposta>`;
}

const ok = (corpo: string): RespostaHttp => ({ status: 200, corpo, bytes: corpo.length });

function retrato(over: Partial<RetratoParaComparar> = {}): RetratoParaComparar {
  return {
    numero: numeroValido(1, '09', '0001'),
    segredoJustica: false,
    movimentacoes: 2,
    maisRecente: new Date('2026-11-20T12:00:00-03:00'),
    temLinhasDoMni: false,
    ...over,
  };
}

/** Transporte dublado: responde por operação (PaginaAtual) e registra cada URL e cada espera. */
function dublado(respostas: Record<string, Array<RespostaHttp | 'tempo' | 'rede'>>) {
  const urls: string[] = [];
  const esperas: number[] = [];
  let relogio = 0;
  const dep: DependenciasDaSonda = {
    buscar: async (url) => {
      urls.push(url);
      relogio += 100;
      const pagina = new URL(url).searchParams.get('PaginaAtual') ?? '';
      const fila = respostas[pagina] ?? [];
      const r = fila.length > 1 ? fila.shift() : fila[0];
      if (r === undefined) throw new Error('sem resposta dublada');
      if (r === 'tempo') throw { falha: 'tempo_esgotado' };
      if (r === 'rede') throw { falha: 'rede' };
      return r;
    },
    esperar: async (ms) => {
      esperas.push(ms);
      relogio += ms;
    },
    agoraMs: () => relogio,
  };
  return { dep, urls, esperas };
}

describe('leitura do XML do ServicosPublicos', () => {
  it('lê data dd/mm/aaaa hh:mm:ss no fuso de São Paulo e recusa data que não existe', () => {
    expect(lerDataDoProjudi('18/11/2026 11:52:02')?.toISOString()).toBe(
      '2026-11-18T14:52:02.000Z',
    );
    expect(lerDataDoProjudi('01/09/2016')?.toISOString()).toBe(
      '2016-09-01T03:00:00.000Z',
    );
    expect(lerDataDoProjudi('31/02/2026 10:00:00')).toBeNull();
    expect(lerDataDoProjudi('')).toBeNull();
    expect(lerDataDoProjudi('2026-11-18')).toBeNull();
  });

  it('separa processo encontrado, inexistente e em segredo', () => {
    expect(lerDados(xmlDados('Não'))).toMatchObject({ encontrado: true, segredo: false });
    expect(lerDados(xmlDados('Sim')).segredo).toBe(true);
    expect(lerDados(xmlDados('')).segredo).toBeNull();
    expect(lerDados(XML_NAO_ENCONTRADO).encontrado).toBe(false);
  });

  it('conta movimentações, inclusive a de data ilegível', () => {
    const r = lerMovimentacoes(
      xmlMov(['01/09/2016 08:24:18', 'ontem', '18/11/2026 11:52:02']),
    );
    expect(r.datas).toHaveLength(2);
    expect(r.ilegiveis).toBe(1);
  });

  it('conta pendências com data limite (e as futuras) e audiências', () => {
    const r = lerPendencias(
      xmlPend(
        [
          { limite: '10/12/2026 23:59:59' },
          { limite: '01/11/2026 23:59:59', fim: '02/11/2026 10:00:00' },
          {},
        ],
        2,
      ),
      AGORA,
    );
    expect(r).toEqual({
      total: 3,
      comDataLimite: 2,
      comDataFim: 1,
      comDataLimiteFutura: 1,
      audiencias: 2,
    });
  });

  it('reconhece página que não é o XML do serviço (captcha, bloqueio)', () => {
    expect(pareceXmlDoServico(xmlDados())).toBe(true);
    expect(
      pareceXmlDoServico('<html><body>Verifique que você é humano</body></html>'),
    ).toBe(false);
  });

  it('monta as URLs com o número completo e só as três operações de leitura', () => {
    const numero = numeroValido(1, '09', '0001');
    expect(numeroFormatado(numero)).toMatch(/^\d{7}-\d{2}\.\d{4}\.8\.09\.0001$/);
    expect(urlDa('dados', 'X')).toContain('PaginaAtual=2&PosicaoPaginaAtual=0&a=X');
    expect(urlDa('movimentacoes', 'I', 'H')).toContain('PaginaAtual=3&a=I&b=H');
    expect(urlDa('pendencias', 'I', 'H')).toContain('PaginaAtual=4&a=I&b=H');
  });
});

describe('execução da sonda', () => {
  it('lê os três serviços, pausa entre TODAS as chamadas e compara com o retrato', async () => {
    const { dep, urls, esperas } = dublado({
      '2': [ok(xmlDados())],
      '3': [
        ok(
          xmlMov([
            '01/09/2016 08:24:18',
            '19/11/2026 10:00:00',
            '25/11/2026 10:00:00',
            '01/12/2026 10:00:00',
          ]),
        ),
      ],
      '4': [ok(xmlPend([{ limite: '10/12/2026 23:59:59' }]))],
    });
    const r = await executarSondaProjudiPublico([retrato()], dep, {
      pausaMs: 3000,
      agora: AGORA,
    });
    expect(urls.map((u) => new URL(u).searchParams.get('PaginaAtual'))).toEqual([
      '2',
      '3',
      '4',
    ]);
    expect(esperas).toEqual([3000, 3000]);
    expect(r.parouPor).toBeNull();
    expect(r.lidos).toBe(1);
    expect(r.movimentacoes.processosComMaisNovas).toBe(1);
    expect(r.movimentacoes.totalMaisNovas).toBe(2);
    expect(r.movimentacoes.processosComMaisNovasSemMni).toBe(1);
    expect(r.movimentacoes.diasDaMaisNovaQueFalta[0]).toBeCloseTo(3.2, 1);
    expect(r.pendencias.comDataLimiteFutura).toBe(1);
  });

  it('não pergunta ao Projudi sobre processo que o retrato diz estar em segredo', async () => {
    const { dep, urls } = dublado({});
    const r = await executarSondaProjudiPublico(
      [retrato({ segredoJustica: true })],
      dep,
      {
        pausaMs: 3000,
        agora: AGORA,
      },
    );
    expect(urls).toHaveLength(0);
    expect(r.puladosPorSegredoNoRetrato).toBe(1);
  });

  it('para no segredo do Projudi (e no valor que não sabe ler) sem pedir movimentações', async () => {
    for (const segredo of ['Sim', ''] as const) {
      const { dep, urls } = dublado({ '2': [ok(xmlDados(segredo))] });
      const r = await executarSondaProjudiPublico([retrato()], dep, {
        pausaMs: 3000,
        agora: AGORA,
      });
      expect(urls).toHaveLength(1);
      expect(r.emSegredoNoProjudi).toBe(1);
    }
  });

  it('conta o não encontrado e segue para o próximo', async () => {
    const { dep, urls } = dublado({
      '2': [ok(XML_NAO_ENCONTRADO), ok(xmlDados())],
      '3': [ok(xmlMov([]))],
      '4': [ok(xmlPend([]))],
    });
    const r = await executarSondaProjudiPublico([retrato(), retrato()], dep, {
      pausaMs: 2000,
      agora: AGORA,
    });
    expect(r.naoEncontrados).toBe(1);
    expect(r.lidos).toBe(1);
    expect(urls).toHaveLength(4);
  });

  it.each([
    [{ status: 403, corpo: '', bytes: 0 }, 'http_403'],
    [{ status: 429, corpo: '', bytes: 0 }, 'http_429'],
    [{ status: 503, corpo: '', bytes: 0 }, 'http_5xx'],
    [ok('<html><body>captcha</body></html>'), 'nao_xml'],
    ['tempo', 'tempo_esgotado'],
    ['rede', 'rede'],
  ] as const)(
    'para a rodada inteira na primeira recusa, sem repetir (%#)',
    async (resposta, motivo) => {
      const { dep, urls } = dublado({
        '2': [resposta as RespostaHttp | 'tempo' | 'rede'],
      });
      const r = await executarSondaProjudiPublico(
        [retrato(), retrato(), retrato()],
        dep,
        {
          pausaMs: 3000,
          agora: AGORA,
        },
      );
      expect(r.parouPor).toBe(motivo);
      expect(urls).toHaveLength(1);
    },
  );

  it('conta, por dia, os atos que o serviço público mostra e o MNI não trouxe, e diz o tipo', async () => {
    const mov = (d: string, rotulo: string): string =>
      `<Movimentacao>\n<DescricaoMovimentacao>${rotulo}</DescricaoMovimentacao>\n<Complemento>${SENTINELA_NOME}</Complemento>\n<DataRealizacao>${d}</DataRealizacao>\n</Movimentacao>`;
    const xml = `<?xml version="1.0"?>\r\n<resposta versao='1' operacao='75'><mensagem><lista>${[
      mov('20/11/2026 09:00:00', 'Juntada de Petição'),
      mov('20/11/2026 15:00:00', `Movimentação Bloqueada ${SENTINELA_NOME}`),
      mov('25/11/2026 10:00:00', 'Intimação Expedida'),
      mov('03/12/2026 23:30:00', SENTINELA_TEXTO),
    ].join('')}</lista></mensagem></resposta>`;
    const { dep } = dublado({
      '2': [ok(xmlDados())],
      '3': [ok(xml)],
      '4': [ok(xmlPend([]))],
    });
    const r = await executarSondaProjudiPublico(
      [
        retrato({
          temLinhasDoMni: true,
          maisRecente: new Date('2026-11-25T13:00:00.000Z'),
          // O MNI trouxe um ato no dia 20 (o público tem dois), o do dia 25 e um a mais no dia 26.
          mniPorDia: new Map([
            ['2026-11-20', 1],
            ['2026-11-25', 1],
            ['2026-11-26', 1],
          ]),
          // A lista completa foi lida depois do ato do dia 20 e antes do ato do dia 3.
          leituraCompletaEm: new Date('2026-11-30T12:00:00.000Z'),
          verificadoEm: new Date('2026-12-04T12:00:00.000Z'),
        }),
      ],
      dep,
      { pausaMs: 3000, agora: AGORA },
    );
    const f = r.movimentacoes.foraDoMni;
    expect(f.processosComparados).toBe(1);
    expect(f.processosComFalta).toBe(1);
    expect(f.atos).toBe(2);
    expect(f.atosComMaisDeDoisDias).toBe(1);
    expect(f.tipos).toEqual({ 'bloqueada ou não disponível': 1, outro: 1 });
    expect(f.sobrandoNoMni).toBe(1);
    expect(f.causa).toEqual({
      leituraCompletaDepois: 1,
      varreduraDepoisSemLeitura: 1,
      semVerificacaoDepois: 0,
      semDataDeLeitura: 0,
    });
    expect(r.movimentacoes.tiposDasMaisNovas).toEqual({ outro: 1 });
    const texto = linhasDoRelatorio(r, 3000).join('\n');
    expect(texto).toContain('atos que faltam: 2 (1 com mais de 2 dias)');
    expect(texto).toContain('bloqueada ou não disponível 1');
    expect(texto).toContain('foi lida DEPOIS do ato e não o trouxe: 1');
    expect(texto).toContain('o atalho "mudou?" não percebeu): 1');
    expect(texto).not.toContain(SENTINELA_NOME);
    expect(texto).not.toContain(SENTINELA_TEXTO);
    expect(texto).not.toContain('Petição');
  });

  it('o tipo do ato sai de lista fechada: rótulo desconhecido vira "outro", nunca o texto', () => {
    expect(tipoDoAto('JUNTADA DE PETIÇÃO')).toBe('juntada');
    expect(tipoDoAto('Decisão Proferida')).toBe('decisão');
    expect(tipoDoAto('Não Disponível')).toBe('bloqueada ou não disponível');
    expect(tipoDoAto(SENTINELA_TEXTO)).toBe('outro');
    expect(tipoDoAto('')).toBe('sem rótulo');
    // 23:30 de Brasília ainda é o mesmo dia, embora já seja o seguinte em UTC.
    expect(diaEmSaoPaulo(new Date('2026-12-04T02:30:00.000Z'))).toBe('2026-12-03');
  });

  it('o relatório não leva número de processo, nome, texto, id nem hash do Projudi', async () => {
    const numero = numeroValido(9, '09', '0009');
    const { dep } = dublado({
      '2': [ok(xmlDados())],
      '3': [ok(xmlMov(['01/12/2026 10:00:00']))],
      '4': [ok(xmlPend([{ limite: '10/12/2026 23:59:59' }], 1))],
    });
    const r = await executarSondaProjudiPublico([retrato({ numero })], dep, {
      pausaMs: 3000,
      agora: AGORA,
    });
    const texto = linhasDoRelatorio(r, 3000).join('\n');
    for (const s of [
      numero,
      numeroFormatado(numero),
      SENTINELA_NOME,
      SENTINELA_TEXTO,
      SENTINELA_ID,
      SENTINELA_HASH,
      'Intimação',
      'projudi.tjgo',
    ]) {
      expect(texto).not.toContain(s);
    }
    expect(texto).toContain('Terminou sem nenhuma recusa');
  });
});

describe('comando', () => {
  let pasta: string;
  let caminho: string;

  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), 'pv-sonda-projudi-'));
    caminho = join(pasta, 'processovivo.db');
    const db = abrirBanco(caminho);
    const inserir = db.prepare(
      `INSERT INTO acompanhamentos (workspace, numero, criado_em, sincronizado_em, tribunal, processo)
       VALUES (?, ?, '2026-11-01T00:00:00Z', ?, ?, ?)`,
    );
    const json = (segredo: boolean, fonte = 'datajud'): string =>
      JSON.stringify({
        segredoJustica: segredo,
        movimentacoes: [{ data: '2026-11-20T15:00:00.000Z', titulo: 'x', fonte }],
        procedencia: { provider: 'datajud+djen', consultadoEm: '2026-12-01T00:00:00Z' },
      });
    const a = numeroValido(1, '09', '0001');
    const b = numeroValido(2, '09', '0002');
    inserir.run('ws-a', a, '2026-12-03T00:00:00Z', 'TJGO', json(false));
    inserir.run('ws-b', a, '2026-12-02T00:00:00Z', 'TJGO', json(false)); // mesmo número em outra conta
    inserir.run('ws-a', b, '2026-12-01T00:00:00Z', 'TJGO', json(true)); // sigilo: não sai
    inserir.run(
      'ws-a',
      numeroValido(3, '26', '0100'),
      '2026-12-04T00:00:00Z',
      'TJSP',
      json(false),
    );
    db.close();
  });

  afterEach(() => rmSync(pasta, { recursive: true, force: true }));

  it('lê argumentos com limites e recusa o desconhecido sem repetir o valor', () => {
    expect(lerArgumentos([])).toEqual({ limite: 10, pausaMs: 3000, timeoutMs: 20000 });
    expect(lerArgumentos(['--limite=31'])).toMatch(/até 30/);
    expect(lerArgumentos(['--pausa-ms=500'])).toMatch(/2000/);
    expect(lerArgumentos(['--numeros=123'])).toBe('Argumento não reconhecido.');
    expect(String(lerArgumentos(['--limite=abc']))).not.toContain('abc');
  });

  it('a amostra leva a data da última leitura completa e da última verificação; sem a tabela, segue sem ela', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(
      'CREATE TABLE acompanhamentos (workspace TEXT, numero TEXT, tribunal TEXT, processo TEXT, sincronizado_em TEXT)',
    );
    db.prepare('INSERT INTO acompanhamentos VALUES (?, ?, ?, ?, ?)').run(
      'w1',
      '1',
      'TJGO',
      JSON.stringify({ segredoJustica: false, movimentacoes: [] }),
      '2026-12-04T10:00:00.000Z',
    );
    expect(amostraDoBanco(db, 5)[0]?.leituraCompletaEm).toBeUndefined();
    db.exec(
      'CREATE TABLE pasta_listagens (workspace TEXT, numero TEXT, listada_em TEXT)',
    );
    db.prepare('INSERT INTO pasta_listagens VALUES (?, ?, ?)').run(
      'w1',
      '1',
      '2026-12-01T10:00:00.000Z',
    );
    db.prepare('INSERT INTO pasta_listagens VALUES (?, ?, ?)').run(
      'outra',
      '1',
      '2026-12-03T10:00:00.000Z',
    );
    const [r] = amostraDoBanco(db, 5);
    expect(r?.leituraCompletaEm?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(r?.verificadoEm?.toISOString()).toBe('2026-12-04T10:00:00.000Z');
    db.close();
  });

  it('retrato ilegível ou sem segredo explícito conta como sigiloso', () => {
    expect(retratoDe('1', '{quebrado').segredoJustica).toBe(true);
    const lido = retratoDe(
      '1',
      JSON.stringify({
        segredoJustica: false,
        movimentacoes: [
          { data: '2026-12-04T02:30:00.000Z', fonte: 'mni' },
          { data: '2026-12-03T12:00:00.000Z', fonte: 'mni' },
          { data: '2026-12-03T12:00:00.000Z', fonte: 'datajud' },
        ],
      }),
    );
    expect(lido.mniPorDia?.get('2026-12-03')).toBe(2);
    expect(lido.leituraCompletaEm).toBeUndefined();
    const comDatas = retratoDe('1', JSON.stringify({ movimentacoes: [] }), {
      leituraCompletaEm: '2026-12-01T10:00:00.000Z',
      verificadoEm: 'torta',
    });
    expect(comDatas.leituraCompletaEm?.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(comDatas.verificadoEm).toBeUndefined();
    expect(retratoDe('1', JSON.stringify({ movimentacoes: [] })).segredoJustica).toBe(
      true,
    );
  });

  it('amostra só TJGO, sem repetir número, e só consulta o que não é sigiloso', async () => {
    const urls: string[] = [];
    const saida: string[] = [];
    const codigo = await executarComandoSondaProjudiPublico({
      argv: ['--limite=5'],
      caminhoBanco: caminho,
      saida: (l) => saida.push(l),
      aviso: (l) => saida.push(l),
      agora: AGORA,
      dependencias: {
        buscar: async (url) => {
          urls.push(url);
          const p = new URL(url).searchParams.get('PaginaAtual');
          return ok(
            p === '2'
              ? xmlDados()
              : p === '3'
                ? xmlMov(['01/12/2026 10:00:00'])
                : xmlPend([]),
          );
        },
        esperar: async () => {},
      },
    });
    expect(codigo).toBe(0);
    expect(urls).toHaveLength(3);
    const texto = saida.join('\n');
    expect(texto).toContain('Processos pedidos: 2');
    expect(texto).toContain('pulados por segredo de justiça no nosso retrato: 1');
    expect(texto).not.toContain(numeroValido(1, '09', '0001'));
  });

  it('banco ausente: aviso curto, sem criar arquivo', async () => {
    const avisos: string[] = [];
    const codigo = await executarComandoSondaProjudiPublico({
      argv: [],
      caminhoBanco: join(pasta, 'nao-existe.db'),
      saida: () => {},
      aviso: (l) => avisos.push(l),
    });
    expect(codigo).toBe(1);
    expect(avisos[0]).toMatch(/modo leitura/);
  });
});
