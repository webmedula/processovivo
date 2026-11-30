import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { AreaDoMembro } from '../../../domain/entities/Equipe.js';
import { AcessoDeMembroNegadoError } from '../../../domain/errors/index.js';

/**
 * Como cada rota trata o ESTAGIÁRIO (v0.74.0):
 *
 * - `livre`: não depende de processo (quem sou eu, trocar a minha senha, se a IA está
 *   disponível, avaliar um resultado de IA que a própria tela mostrou);
 * - `filtrada`: lista do escritório — a ROTA corta para os processos atribuídos (ver
 *   `numerosDoMembro`), e há teste que confere cada uma;
 * - `processo`: o `:numero` do caminho tem de estar entre os atribuídos;
 * - `processo-na-query`: o `?numero=` tem de estar entre os atribuídos.
 *
 * **Tudo o que não está aqui (nem numa área liberada, em `ROTAS_DAS_AREAS`) é NEGADO** (403),
 * inclusive rota criada amanhã: credenciais do tribunal, Drive, vigilância, acompanhar ou deixar
 * de acompanhar, rótulo de cliente, a própria equipe — e cobrança, custos e calendário enquanto
 * o titular não liberar a área. Liberar uma rota nova para o estagiário é acrescentar uma linha
 * aqui ou na área, de propósito, com teste.
 */
export type AcessoDoMembro = 'livre' | 'filtrada' | 'processo' | 'processo-na-query';

export const ROTAS_DO_MEMBRO: Readonly<Record<string, AcessoDoMembro>> = Object.freeze({
  // A própria conta (o usuário da sessão, não o escritório).
  'GET /v1/eu': 'livre',
  'POST /v1/eu/senha': 'livre',
  'GET /v1/eu/google': 'livre',
  'POST /v1/eu/google': 'livre',
  'DELETE /v1/eu/google': 'livre',
  'GET /v1/equipe/eu': 'livre',

  // Listas do escritório, cortadas na rota.
  'GET /v1/acompanhamentos': 'filtrada',
  'GET /v1/novidades': 'filtrada',
  'POST /v1/novidades/marcar-vistas': 'filtrada',
  'GET /v1/facetas': 'filtrada',
  'GET /v1/clientes': 'filtrada',
  'GET /v1/painel': 'filtrada',
  // Só o andamento da verificação (em curso, quantos faltam): nenhum dado de processo.
  'GET /v1/sincronizacao': 'livre',

  // O processo atribuído: andamentos, "cumprido", IA, peças e Pasta digital.
  'GET /v1/processos/:numero': 'processo',
  'GET /v1/acompanhamentos/:numero': 'processo',
  'POST /v1/acompanhamentos/:numero/cumprido': 'processo',
  'DELETE /v1/acompanhamentos/:numero/cumprido': 'processo',
  'POST /v1/acompanhamentos/:numero/analise': 'processo',
  'POST /v1/acompanhamentos/:numero/resumo': 'processo',
  'GET /v1/processos/:numero/pecas': 'processo',
  'GET /v1/processos/:numero/pecas/:id': 'processo',
  'POST /v1/processos/:numero/pecas/:pecaId/analise': 'processo',
  'GET /v1/processos/:numero/pasta': 'processo',
  'PUT /v1/processos/:numero/pasta/calibracao': 'processo',
  'DELETE /v1/processos/:numero/pasta/calibracao': 'processo',
  'DELETE /v1/processos/:numero/pasta/calibracao/:posicao': 'processo',
  'POST /v1/processos/:numero/pasta/pecas/:pecaId': 'processo',
  'GET /v1/processos/:numero/pasta/pecas/:pecaId/arquivo': 'processo',
  'GET /v1/processos/:numero/pasta/pecas/:pecaId/estado': 'processo',
  'POST /v1/processos/:numero/pasta/montar': 'processo',
  'POST /v1/processos/:numero/pasta/baixar/previa': 'processo',
  'POST /v1/processos/:numero/pasta/baixar': 'processo',
  'POST /v1/processos/:numero/leitor': 'processo',
  'GET /v1/processos/:numero/leitor': 'processo',
  'GET /v1/processos/:numero/leitor/:jobId': 'processo',
  'GET /v1/processos/:numero/leitor/:jobId/indice': 'processo',
  'POST /v1/processos/:numero/leitor/:jobId/atualizar': 'processo',
  'GET /v1/processos/:numero/leitor/:jobId/pdf': 'processo',
  'POST /v1/processos/:numero/leitor/:jobId/extratos': 'processo',
  'GET /v1/processos/:numero/leitor/:jobId/extratos/:extratoId/pdf': 'processo',
  'POST /v1/processos/:numero/analise-do-processo': 'processo',
  'POST /v1/processos/:numero/analise-do-processo/estimativa': 'processo',
  'GET /v1/pecas-baixadas': 'processo-na-query',

  // IA: disponibilidade e o que a tela já tem nas mãos (ids aleatórios, do escritório).
  'GET /v1/analises/disponibilidade': 'livre',
  'GET /v1/analises-de-peca/disponibilidade': 'livre',
  'GET /v1/analises-do-processo/disponibilidade': 'livre',
  'GET /v1/analises-do-processo/:id': 'livre',
  'DELETE /v1/analises-do-processo/:id': 'livre',
  'POST /v1/analises/:id/avaliacao': 'livre',
  'POST /v1/resumos/:id/avaliacao': 'livre',
  'POST /v1/analises-de-peca/:id/avaliacao': 'livre',
  'POST /v1/sinteses-do-processo/:id/avaliacao': 'livre',
  'GET /v1/leitor/estimativa': 'livre',
});

/**
 * As rotas que só abrem quando o titular LIBEROU a área ao membro (v0.76.0). Mesma regra da
 * lista acima: o que não está aqui continua NEGADO, e `filtrada` quer dizer que a ROTA corta a
 * lista ou confere o registro pelos processos do membro (evento ou lançamento de outro processo
 * = o mesmo 404 de "não existe"). Ficam de fora de propósito:
 *
 * - no calendário, o feed ICS e o resumo por e-mail, que mostram o escritório inteiro;
 * - nos custos, criar ou editar subcategoria própria (é o catálogo do escritório inteiro);
 * - sempre: credenciais do tribunal, a própria equipe, vigilância, acompanhar ou deixar de
 *   acompanhar, rótulo de cliente e o Drive (além de ler se ele está conectado, que a tela dos
 *   comprovantes precisa).
 */
export const ROTAS_DAS_AREAS: Readonly<
  Record<AreaDoMembro, Readonly<Record<string, AcessoDoMembro>>>
> = Object.freeze({
  calendario: Object.freeze({
    'GET /v1/calendario/eventos': 'filtrada',
    'POST /v1/calendario/eventos': 'filtrada',
    'PATCH /v1/calendario/eventos/:id': 'filtrada',
    'POST /v1/calendario/eventos/:id/descartar': 'filtrada',
  }),
  custos: Object.freeze({
    'GET /v1/processos/:numero/custos': 'processo',
    'POST /v1/processos/:numero/custos': 'processo',
    'GET /v1/processos/:numero/custos/totais': 'processo',
    'GET /v1/processos/:numero/custos/lancamentos.csv': 'processo',
    'GET /v1/processos/:numero/custos/prestacao.pdf': 'processo',
    'POST /v1/processos/:numero/recebimentos': 'processo',
    'PATCH /v1/custos/:id': 'filtrada',
    'POST /v1/custos/:id/cancelamento': 'filtrada',
    'DELETE /v1/custos/:id/cancelamento': 'filtrada',
    'GET /v1/custos/:id/historico': 'filtrada',
    'POST /v1/custos/:id/comprovantes': 'filtrada',
    'DELETE /v1/custos/:id/comprovantes/:comprovanteId': 'filtrada',
    'PATCH /v1/recebimentos/:id': 'filtrada',
    'POST /v1/recebimentos/:id/cancelamento': 'filtrada',
    'DELETE /v1/recebimentos/:id/cancelamento': 'filtrada',
    'GET /v1/recebimentos/:id/historico': 'filtrada',
    'GET /v1/custos/categorias': 'livre',
    'GET /v1/custos/clientes': 'filtrada',
    'GET /v1/custos/clientes/detalhe': 'filtrada',
    'GET /v1/custos/clientes/prestacao.pdf': 'filtrada',
    'GET /v1/custos/lancamentos.csv': 'filtrada',
    // Só "está conectado?", para a tela dizer se dá para anexar comprovante. Sem token, sem e-mail.
    'GET /v1/drive': 'livre',
  }),
  assinatura: Object.freeze({
    'GET /v1/assinatura': 'livre',
    'POST /v1/assinatura/checkout': 'livre',
    'DELETE /v1/assinatura/recorrencia': 'livre',
  }),
});

/** Como a rota trata ESTE membro: da lista base ou de uma área que ele tem liberada. */
export function acessoDaRota(
  chave: string,
  areas: ReadonlySet<AreaDoMembro>,
): AcessoDoMembro | undefined {
  const base = ROTAS_DO_MEMBRO[chave];
  if (base !== undefined) return base;
  for (const area of areas) {
    const acesso = ROTAS_DAS_AREAS[area]?.[chave];
    if (acesso !== undefined) return acesso;
  }
  return undefined;
}

/** Os processos que a rota `filtrada` pode mostrar. `undefined` = titular: sem corte. */
export function numerosDoMembro(req: FastifyRequest): ReadonlySet<string> | undefined {
  return req.membro?.numeros;
}

/** Os 20 dígitos do número como veio no caminho ou na query (com ou sem máscara). */
function digitos(valor: unknown): string {
  return typeof valor === 'string' ? valor.replace(/\D/g, '') : '';
}

export function chaveDaRota(metodo: string, url: string): string {
  return `${metodo === 'HEAD' ? 'GET' : metodo} ${url}`;
}

export interface OpcoesAcessoDoMembro {
  /** Rotas públicas (entrar, sair, console, fontes): não passam pela trava. */
  readonly rotasPublicas: readonly string[];
}

/**
 * A trava do estagiário, no SERVIDOR e a cada requisição (esconder botão na tela não basta).
 * Registrada depois da autenticação: só age quando a sessão é de estagiário.
 */
const acessoDoMembroPlugin: FastifyPluginAsync<OpcoesAcessoDoMembro> = async (
  app,
  opcoes,
) => {
  const publicas = new Set(opcoes.rotasPublicas);
  app.addHook('onRequest', async (req) => {
    const membro = req.membro;
    if (!membro) return;
    const url = req.routeOptions.url;
    if (url === undefined) return; // 404 do Fastify: não há o que proteger.
    if (publicas.has(url)) return;
    const acesso = acessoDaRota(chaveDaRota(req.method, url), membro.areas);
    if (acesso === undefined) throw new AcessoDeMembroNegadoError();
    if (acesso === 'processo') {
      const params = req.params as Record<string, unknown>;
      if (!membro.numeros.has(digitos(params['numero'])))
        throw new AcessoDeMembroNegadoError();
    }
    if (acesso === 'processo-na-query') {
      const query = req.query as Record<string, unknown>;
      if (!membro.numeros.has(digitos(query['numero'])))
        throw new AcessoDeMembroNegadoError();
    }
  });
};

export default fp(acessoDoMembroPlugin, {
  name: 'acesso-do-membro',
  dependencies: ['autenticacao'],
});
