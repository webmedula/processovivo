/**
 * Equipe do escritório (v0.74.0): o advogado titular convida estagiários e diz quais
 * processos cada um acompanha.
 *
 * O desenho preserva o isolamento entre contas, que é a promessa central do produto:
 *
 * - O estagiário tem login PRÓPRIO (e-mail e senha dele), mas trabalha DENTRO do ambiente
 *   (`workspace`) do titular. Ele nunca ganha ambiente de outro escritório nem vê o de
 *   ninguém além do titular que o convidou.
 * - Dentro desse ambiente ele só alcança os processos ATRIBUÍDOS a ele, e só pelas telas de
 *   uma lista FECHADA (ver `ROTAS_DO_MEMBRO`, em `main/http`): o que não está na lista é
 *   negado, então tela nova nasce fechada para o estagiário.
 * - A senha do tribunal continua sendo do titular e nunca chega ao estagiário: ele lê as
 *   peças dos processos dele PELO acesso do titular, sem jamais ver ou trocar a senha.
 *
 * Um estagiário pertence a UM escritório. A conta dele existe só para isso: não tem
 * assinatura, teste nem carteira própria. Encerrado o acesso, ele não entra mais.
 */

/** Teto de estagiários ativos por escritório. Protege a cota compartilhada do CNJ e o servidor. */
export const LIMITE_DE_MEMBROS = 20;

/** Teto de convites pendentes ao mesmo tempo (os vencidos não contam). */
export const LIMITE_DE_CONVITES_PENDENTES = 20;

/** Validade do link de convite. Depois disso, o titular convida de novo. */
export const VALIDADE_DO_CONVITE_DIAS = 7;

/** Teto de processos que se atribuem a UM estagiário numa gravação. */
export const LIMITE_DE_PROCESSOS_POR_MEMBRO = 2000;

/**
 * Áreas que o titular pode liberar, uma a uma, para cada membro (v0.76.0). Todas nascem
 * FECHADAS: liberar é um ato do titular, por pessoa. A senha do tribunal e a gestão da própria
 * equipe NÃO estão aqui, e não entram: continuam só do titular.
 *
 * - `calendario` e `custos` valem SÓ para os processos atribuídos ao membro (decisão do dono,
 *   30/11/2026): o servidor corta a lista e recusa o evento ou o lançamento de outro processo.
 *   O feed ICS e o resumo por e-mail do calendário são do escritório inteiro e ficam fora.
 * - `assinatura` é do escritório (não tem processo): ver o plano e assinar ou cancelar a
 *   renovação em nome do escritório.
 */
export const AREAS_DO_MEMBRO = ['calendario', 'custos', 'assinatura'] as const;
export type AreaDoMembro = (typeof AREAS_DO_MEMBRO)[number];

export function ehAreaDoMembro(valor: unknown): valor is AreaDoMembro {
  return (
    typeof valor === 'string' && (AREAS_DO_MEMBRO as readonly string[]).includes(valor)
  );
}

/**
 * Lê as áreas gravadas (texto separado por vírgula). O que não é área conhecida é IGNORADO:
 * linha torta no banco nunca abre nada (falha fechada), e a ordem sai sempre a da lista.
 */
export function lerAreasDoMembro(texto: string | null | undefined): AreaDoMembro[] {
  const gravadas = new Set((texto ?? '').split(',').map((a) => a.trim()));
  return AREAS_DO_MEMBRO.filter((a) => gravadas.has(a));
}

/** Um estagiário do escritório, como o titular o vê. Sem senha, sem workspace próprio. */
export interface MembroDaEquipe {
  readonly usuarioId: string;
  readonly nome: string;
  readonly email: string;
  readonly desde: Date;
  /** Quantos processos estão atribuídos a ele agora. */
  readonly processos: number;
  /** As áreas liberadas a ele, na ordem de `AREAS_DO_MEMBRO`. */
  readonly areas: readonly AreaDoMembro[];
}

/** Convite ainda não aceito. O token nunca aparece aqui: só o hash dele mora no banco. */
export interface ConviteDaEquipe {
  readonly id: string;
  readonly email: string;
  readonly criadoEm: Date;
  readonly expiraEm: Date;
}

/**
 * De onde o estagiário trabalha, resolvido a cada requisição pelo plugin de autenticação.
 * `numeros` são os 20 dígitos CNJ dos processos atribuídos — e só eles.
 */
export interface EscopoDoMembro {
  readonly workspace: string;
  readonly numeros: ReadonlySet<string>;
  /** As áreas que o titular liberou (v0.76.0). Vazio = só os processos. */
  readonly areas: ReadonlySet<AreaDoMembro>;
}
