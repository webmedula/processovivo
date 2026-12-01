import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ServicoEquipe } from '../../../application/services/ServicoEquipe.js';
import type { ServicoPagamentos } from '../../../application/services/ServicoPagamentos.js';
import { NumeroCNJ } from '../../../domain/entities/NumeroCNJ.js';
import type { Usuario } from '../../../domain/entities/Usuario.js';
import { AREAS_DO_MEMBRO } from '../../../domain/entities/Equipe.js';
import { EquipeRecusadaError } from '../../../domain/errors/index.js';
import { cookieDeSessao } from '../../../infrastructure/seguranca/sessao.js';
import { TAMANHO_MINIMO_SENHA } from '../../../infrastructure/seguranca/senha.js';

/** Públicas: quem aceita o convite ainda não tem conta. O token vai no CORPO, nunca na URL. */
export const ROTA_CONVITE_CONSULTAR = '/v1/equipe/convite/consultar';
export const ROTA_CONVITE_ACEITAR = '/v1/equipe/convite/aceitar';

const corpoConvite = z.object({ email: z.string().trim().min(3).max(200) }).strict();
const corpoToken = z.object({ token: z.string().min(10).max(200) }).strict();
const corpoAceite = z
  .object({
    token: z.string().min(10).max(200),
    nome: z.string().trim().min(2).max(120),
    senha: z.string().min(TAMANHO_MINIMO_SENHA).max(200),
  })
  .strict();
const corpoProcessos = z
  .object({ numeros: z.array(z.string().min(1).max(40)).max(2000) })
  .strict();
const corpoAreas = z
  .object({ areas: z.array(z.enum(AREAS_DO_MEMBRO)).max(AREAS_DO_MEMBRO.length * 2) })
  .strict();
const paramsId = z.object({ id: z.string().min(1).max(64) });

function formatado(digitos: string): string {
  try {
    return NumeroCNJ.criar(digitos).formatado;
  } catch {
    return digitos;
  }
}

/**
 * Equipe do escritório (v0.74.0). O titular convida, atribui e encerra; o estagiário só
 * consulta de onde trabalha (`/v1/equipe/eu`, liberada na trava como `livre`). As demais rotas
 * NÃO estão em `ROTAS_DO_MEMBRO`, então o estagiário recebe 403 nelas antes de chegar aqui.
 */
export function rotasDaEquipe(
  equipe: ServicoEquipe | undefined,
  opcoes: {
    readonly cookieSeguro: boolean;
    /** v0.77.0: o preço por estagiário, para o cartão dizer quanto cada um acrescenta. */
    readonly pagamentos?: ServicoPagamentos | undefined;
  },
): FastifyPluginAsync {
  return async (servidor) => {
    function exigir(): ServicoEquipe {
      if (!equipe) {
        throw new EquipeRecusadaError(
          'indisponivel',
          'A equipe do escritório não está disponível neste servidor.',
        );
      }
      return equipe;
    }

    /** Só a pessoa titular (sessão de conta). Chave de API não tem pessoa para convidar. */
    function titular(req: FastifyRequest): Usuario {
      if (!req.usuario || req.membro) {
        throw new EquipeRecusadaError(
          'somente_o_titular',
          'Só o advogado responsável pela conta gerencia a equipe.',
        );
      }
      return req.usuario;
    }

    servidor.get('/v1/equipe', async (req) => {
      if (!equipe?.habilitada || !req.usuario || req.membro) return { disponivel: false };
      const r = await equipe.resumo(req.usuario);
      // Com a cobrança desligada não há preço a mostrar: `null`, e a tela não fala de valor.
      const cobranca = opcoes.pagamentos
        ? await opcoes.pagamentos.equipeNaCobranca(req.usuario.workspace)
        : null;
      return {
        disponivel: true,
        cobranca: cobranca
          ? {
              precoPorMembroEmCentavos: cobranca.precoPorMembroEmCentavos,
              membrosCobrados: cobranca.membrosCobrados,
            }
          : null,
        limiteDeMembros: r.limiteDeMembros,
        areasDisponiveis: AREAS_DO_MEMBRO,
        membros: r.membros.map((m) => ({
          id: m.usuarioId,
          nome: m.nome,
          email: m.email,
          desde: m.desde.toISOString(),
          processos: m.processos,
          areas: m.areas,
        })),
        convites: r.convites.map((c) => ({
          id: c.id,
          email: c.email,
          criadoEm: c.criadoEm.toISOString(),
          expiraEm: c.expiraEm.toISOString(),
        })),
      };
    });

    /** De onde quem entrou trabalha. Para o estagiário: o nome do titular e quantos processos. */
    servidor.get('/v1/equipe/eu', async (req) => {
      // v0.78.0: `gerencia` diz à tela se mostra a aba "Equipe" (titular com sessão e equipe ligada).
      if (!req.membro || !equipe)
        return { membro: false, gerencia: !!equipe?.habilitada && !!req.usuario };
      const titularDoEscritorio = req.workspace
        ? await equipe.nomeDoTitular(req.workspace)
        : undefined;
      return {
        membro: true,
        escritorio: titularDoEscritorio ?? null,
        processos: req.membro.numeros.size,
        // Na ordem da lista: a tela mostra só os itens do menu destas áreas.
        areas: AREAS_DO_MEMBRO.filter((a) => req.membro?.areas.has(a)),
      };
    });

    servidor.post('/v1/equipe/convites', async (req, resposta) => {
      const { email } = corpoConvite.parse(req.body);
      const criado = await exigir().convidar(titular(req), email);
      void resposta.code(201);
      // Não guardar nem registrar em log: o link vale UMA vez e volta só aqui.
      void resposta.header('cache-control', 'no-store');
      return {
        convite: {
          id: criado.convite.id,
          email: criado.convite.email,
          criadoEm: criado.convite.criadoEm.toISOString(),
          expiraEm: criado.convite.expiraEm.toISOString(),
        },
        link: criado.link,
        enviadoPorEmail: criado.enviadoPorEmail,
      };
    });

    servidor.delete('/v1/equipe/convites/:id', async (req) => {
      const { id } = paramsId.parse(req.params);
      await exigir().cancelarConvite(titular(req), id);
      return { cancelado: true };
    });

    servidor.get('/v1/equipe/membros/:id/processos', async (req) => {
      const { id } = paramsId.parse(req.params);
      const numeros = await exigir().processosDe(titular(req), id);
      return { numeros: numeros.map(formatado) };
    });

    servidor.put('/v1/equipe/membros/:id/processos', async (req) => {
      const { id } = paramsId.parse(req.params);
      const { numeros } = corpoProcessos.parse(req.body);
      const gravados = await exigir().atribuir(titular(req), id, numeros);
      return { numeros: gravados.map(formatado) };
    });

    /** As áreas liberadas a este membro (v0.76.0). Substitui o conjunto inteiro. */
    servidor.put('/v1/equipe/membros/:id/areas', async (req) => {
      const { id } = paramsId.parse(req.params);
      const { areas } = corpoAreas.parse(req.body);
      return { areas: await exigir().definirAreas(titular(req), id, areas) };
    });

    servidor.delete('/v1/equipe/membros/:id', async (req) => {
      const { id } = paramsId.parse(req.params);
      await exigir().encerrar(titular(req), id);
      return { encerrado: true };
    });

    /** Para a carteira do titular: quem acompanha cada processo (só nomes). */
    servidor.get('/v1/equipe/responsaveis', async (req) => {
      if (!equipe?.habilitada || !req.usuario || req.membro) return { responsaveis: {} };
      const mapa = await equipe.responsaveis(req.usuario);
      const saida: Record<string, string[]> = {};
      for (const [numero, nomes] of mapa) if (nomes.length > 0) saida[numero] = nomes;
      return { responsaveis: saida };
    });

    servidor.post(ROTA_CONVITE_CONSULTAR, async (req, resposta) => {
      const { token } = corpoToken.parse(req.body);
      void resposta.header('cache-control', 'no-store');
      const c = await exigir().conviteParaAceitar(token);
      return { email: c.email, escritorio: c.nomeDoTitular };
    });

    servidor.post(ROTA_CONVITE_ACEITAR, async (req, resposta) => {
      const { token, nome, senha } = corpoAceite.parse(req.body);
      const sessao = await exigir().aceitar(token, nome, senha);
      void resposta.header('cache-control', 'no-store');
      void resposta.header(
        'set-cookie',
        cookieDeSessao(sessao.token, { seguro: opcoes.cookieSeguro }),
      );
      void resposta.code(201);
      return { usuario: sessao.usuario.toJSON() };
    });
  };
}
