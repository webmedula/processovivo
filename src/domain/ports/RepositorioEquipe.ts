import type {
  AreaDoMembro,
  ConviteDaEquipe,
  MembroDaEquipe,
} from '../entities/Equipe.js';

/** O vínculo de uma conta com um escritório. `encerradoEm` presente = não entra mais. */
export interface VinculoDeMembro {
  readonly workspace: string;
  readonly desde: Date;
  readonly encerradoEm?: Date;
  /** Áreas liberadas pelo titular (v0.76.0); só as conhecidas. */
  readonly areas: readonly AreaDoMembro[];
}

/**
 * Persistência da equipe do escritório (v0.74.0).
 *
 * Toda leitura e escrita do titular leva o `workspace` dele: um titular nunca lê nem mexe na
 * equipe de outro. O token do convite NUNCA chega aqui, só o hash dele (o mesmo cuidado das
 * sessões e da recuperação de senha).
 */
export interface RepositorioEquipe {
  criarConvite(convite: {
    readonly id: string;
    readonly workspace: string;
    readonly email: string;
    readonly hashDoToken: string;
    readonly criadoEm: Date;
    readonly expiraEm: Date;
  }): Promise<void>;
  /** Pendentes e no prazo, do mais novo para o mais antigo. */
  convitesPendentes(workspace: string, agora: Date): Promise<ConviteDaEquipe[]>;
  /** Cancela o convite DESTE workspace. `false` se não existe, é de outro ou já foi usado. */
  cancelarConvite(workspace: string, id: string, agora: Date): Promise<boolean>;
  /** Cancela qualquer convite pendente para o e-mail neste workspace (o novo substitui). */
  cancelarConvitesDoEmail(workspace: string, email: string, agora: Date): Promise<void>;
  /** O convite pendente e no prazo, SEM consumir. */
  conviteValido(
    hashDoToken: string,
    agora: Date,
  ): Promise<
    | { readonly id: string; readonly workspace: string; readonly email: string }
    | undefined
  >;
  /** Marca o convite como aceito. `false` se outra requisição chegou antes. */
  consumirConvite(id: string, agora: Date): Promise<boolean>;

  adicionarMembro(usuarioId: string, workspace: string, agora: Date): Promise<void>;
  vinculoDe(usuarioId: string): Promise<VinculoDeMembro | undefined>;
  membrosAtivos(workspace: string): Promise<MembroDaEquipe[]>;
  contarMembrosAtivos(workspace: string): Promise<number>;
  /** Encerra e apaga as atribuições. `false` se não é membro ativo DESTE workspace. */
  encerrarMembro(workspace: string, usuarioId: string, agora: Date): Promise<boolean>;

  /** Substitui as áreas liberadas. `false` se não é membro ativo DESTE workspace. */
  definirAreas(
    workspace: string,
    usuarioId: string,
    areas: readonly AreaDoMembro[],
  ): Promise<boolean>;

  /** Substitui o conjunto de processos do membro (20 dígitos cada). */
  atribuir(
    workspace: string,
    usuarioId: string,
    numeros: readonly string[],
    agora: Date,
  ): Promise<void>;
  numerosDe(workspace: string, usuarioId: string): Promise<string[]>;
  /** Para o titular: número → ids dos membros a quem está atribuído. */
  atribuicoesDoEscritorio(workspace: string): Promise<Map<string, string[]>>;
}
