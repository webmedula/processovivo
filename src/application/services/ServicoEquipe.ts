import { randomUUID } from 'node:crypto';
import {
  LIMITE_DE_CONVITES_PENDENTES,
  LIMITE_DE_MEMBROS,
  LIMITE_DE_PROCESSOS_POR_MEMBRO,
  VALIDADE_DO_CONVITE_DIAS,
  AREAS_DO_MEMBRO,
} from '../../domain/entities/Equipe.js';
import type {
  AreaDoMembro,
  ConviteDaEquipe,
  EscopoDoMembro,
  MembroDaEquipe,
} from '../../domain/entities/Equipe.js';
import { NumeroCNJ } from '../../domain/entities/NumeroCNJ.js';
import type { Usuario } from '../../domain/entities/Usuario.js';
import { normalizarEmail } from '../../domain/entities/Usuario.js';
import { EquipeRecusadaError } from '../../domain/errors/index.js';
import type { TokensDeSessao } from '../../domain/ports/Criptografia.js';
import type { Logger } from '../../domain/ports/Logger.js';
import type { Notificador } from '../../domain/ports/Notificador.js';
import type { RepositorioEquipe } from '../../domain/ports/RepositorioEquipe.js';
import type { RepositorioUsuarios } from '../../domain/ports/RepositorioUsuarios.js';
import type { ServicoContas, SessaoAberta } from './ServicoContas.js';

const DIA_MS = 86_400_000;

export interface OpcoesServicoEquipe {
  /** Convidar e gerenciar só com a chave ligada; o vínculo dos que já entraram vale sempre. */
  readonly habilitada: boolean;
  readonly repositorio: RepositorioEquipe;
  readonly usuarios: RepositorioUsuarios;
  readonly contas: ServicoContas;
  readonly tokens: TokensDeSessao;
  /** Os números (20 dígitos) que o escritório acompanha. A atribuição só aceita esses. */
  readonly numerosDaCarteira: (workspace: string) => Promise<ReadonlySet<string>>;
  /** Só quando há entrega DE VERDADE (SMTP): log não é entrega, e o link vai à tela. */
  readonly notificador?: Notificador;
  readonly urlBase?: string;
  readonly logger: Logger;
  readonly agora?: () => Date;
}

export interface ConviteCriado {
  readonly convite: ConviteDaEquipe;
  /** O link vale UMA vez. Volta só nesta resposta, para o titular copiar e mandar. */
  readonly link: string;
  readonly enviadoPorEmail: boolean;
}

export interface ResumoDaEquipe {
  readonly membros: readonly MembroDaEquipe[];
  readonly convites: readonly ConviteDaEquipe[];
  readonly limiteDeMembros: number;
}

/** O que a tela do convite mostra antes de a pessoa escolher a senha. Nada do escritório além do nome. */
export interface ConviteParaAceitar {
  readonly email: string;
  readonly nomeDoTitular: string;
}

/**
 * Equipe do escritório (v0.74.0): convidar estagiário, aceitar o convite, atribuir processos,
 * encerrar o acesso e resolver o escopo de quem entrou.
 *
 * Quem pode o quê se decide aqui e na trava de rotas (`main/http/plugins/acessoDoMembro.ts`):
 * só o TITULAR (sessão de conta que não é estagiário) gerencia; o estagiário só existe dentro
 * do escritório que o convidou e só vê o que foi atribuído a ele.
 */
export class ServicoEquipe {
  private readonly repo: RepositorioEquipe;
  private readonly log: Logger;
  private readonly agora: () => Date;
  private readonly urlBase: string;
  private aoMudarAEquipe: ((workspace: string) => Promise<unknown>) | undefined;

  constructor(private readonly opcoes: OpcoesServicoEquipe) {
    this.repo = opcoes.repositorio;
    this.log = opcoes.logger.child({ servico: 'equipe' });
    this.agora = opcoes.agora ?? ((): Date => new Date());
    this.urlBase = (opcoes.urlBase ?? '').replace(/\/+$/, '');
  }

  get habilitada(): boolean {
    return this.opcoes.habilitada;
  }

  /**
   * Liga a cobrança da equipe (v0.77.0), no composition root: quando um estagiário entra ou sai, o valor
   * das próximas cobranças do escritório é refeito. Ligação tardia porque a cobrança nasce depois.
   */
  ligarCobranca(aoMudar: (workspace: string) => Promise<unknown>): void {
    this.aoMudarAEquipe = aoMudar;
  }

  /** Nunca derruba o aceite nem o encerramento: a cobrança tem a própria trilha e a reconciliação. */
  private async avisarCobranca(workspace: string): Promise<void> {
    if (!this.aoMudarAEquipe) return;
    try {
      await this.aoMudarAEquipe(workspace);
    } catch (erro) {
      this.log.warn('cobrança da equipe não ajustada', {
        causa: erro instanceof Error ? erro.name : 'erro',
      });
    }
  }

  /**
   * De onde esta conta trabalha. `undefined` = conta comum (o próprio workspace).
   * `'encerrado'` = estagiário cujo acesso o titular encerrou: não entra em lugar nenhum.
   *
   * Vale com a chave DESLIGADA também: desligar a equipe não pode transformar o estagiário
   * numa conta comum com carteira vazia (nem dar a ele um teste de assinatura).
   */
  async escopoDe(usuario: Usuario): Promise<EscopoDoMembro | 'encerrado' | undefined> {
    const vinculo = await this.repo.vinculoDe(usuario.id);
    if (!vinculo) return undefined;
    if (vinculo.encerradoEm) return 'encerrado';
    const numeros = await this.repo.numerosDe(vinculo.workspace, usuario.id);
    return {
      workspace: vinculo.workspace,
      numeros: new Set(numeros),
      areas: new Set(vinculo.areas),
    };
  }

  /** O nome do titular do escritório, para a tela do estagiário dizer onde ele está. */
  async nomeDoTitular(workspace: string): Promise<string | undefined> {
    return (await this.opcoes.usuarios.porWorkspace(workspace))?.nome;
  }

  async resumo(titular: Usuario): Promise<ResumoDaEquipe> {
    await this.exigirTitular(titular);
    const agora = this.agora();
    return {
      membros: await this.repo.membrosAtivos(titular.workspace),
      convites: await this.repo.convitesPendentes(titular.workspace, agora),
      limiteDeMembros: LIMITE_DE_MEMBROS,
    };
  }

  async convidar(titular: Usuario, emailBruto: string): Promise<ConviteCriado> {
    await this.exigirTitular(titular);
    let email: string;
    try {
      email = normalizarEmail(emailBruto);
    } catch {
      throw new EquipeRecusadaError('email_invalido', 'Confira o e-mail do estagiário.');
    }
    if (email === titular.email) {
      throw new EquipeRecusadaError(
        'email_do_titular',
        'Use o e-mail do estagiário, não o seu.',
      );
    }
    if (await this.opcoes.usuarios.porEmail(email)) {
      throw new EquipeRecusadaError(
        'email_ja_tem_conta',
        'Este e-mail já tem conta no Processo Vivo. O estagiário precisa de um e-mail que ainda não tenha conta.',
      );
    }
    const agora = this.agora();
    if ((await this.repo.contarMembrosAtivos(titular.workspace)) >= LIMITE_DE_MEMBROS) {
      throw new EquipeRecusadaError(
        'limite_de_membros',
        `O escritório já tem ${LIMITE_DE_MEMBROS} estagiários.`,
      );
    }
    // O convite novo para o mesmo e-mail substitui o anterior (o link antigo deixa de valer).
    await this.repo.cancelarConvitesDoEmail(titular.workspace, email, agora);
    const pendentes = await this.repo.convitesPendentes(titular.workspace, agora);
    if (pendentes.length >= LIMITE_DE_CONVITES_PENDENTES) {
      throw new EquipeRecusadaError(
        'limite_de_convites',
        'Há convites demais esperando resposta. Cancele algum antes de convidar de novo.',
      );
    }

    const token = this.opcoes.tokens.gerar();
    const convite: ConviteDaEquipe = {
      id: randomUUID(),
      email,
      criadoEm: agora,
      expiraEm: new Date(agora.getTime() + VALIDADE_DO_CONVITE_DIAS * DIA_MS),
    };
    await this.repo.criarConvite({
      ...convite,
      workspace: titular.workspace,
      hashDoToken: this.opcoes.tokens.hash(token),
    });
    const link = `${this.urlBase}/?convite=${encodeURIComponent(token)}`;

    let enviadoPorEmail = false;
    const notificador = this.opcoes.notificador;
    if (notificador?.habilitado && this.urlBase) {
      try {
        enviadoPorEmail = await notificador.enviar({
          para: email,
          assunto: `Processo Vivo — ${titular.nome} convidou você para a equipe`,
          texto:
            `Olá.\n\n` +
            `${titular.nome} convidou você para acompanhar processos do escritório no ` +
            `Processo Vivo. Para criar o seu acesso, abra o link abaixo nos próximos ` +
            `${VALIDADE_DO_CONVITE_DIAS} dias:\n\n${link}\n\n` +
            `O link vale UMA vez. Se você não esperava este convite, ignore esta mensagem.\n`,
        });
      } catch {
        // O link também volta para a tela do titular: falha de e-mail não perde o convite.
        enviadoPorEmail = false;
      }
    }
    // Sem e-mail, sem token: só que houve um convite e se saiu por e-mail.
    this.log.info('convite da equipe criado', { enviadoPorEmail });
    return { convite, link, enviadoPorEmail };
  }

  async cancelarConvite(titular: Usuario, id: string): Promise<void> {
    await this.exigirTitular(titular);
    const ok = await this.repo.cancelarConvite(titular.workspace, id, this.agora());
    if (!ok) {
      throw new EquipeRecusadaError('convite_invalido', 'Este convite não existe mais.');
    }
  }

  /** A tela do link pergunta antes de pedir a senha. A mesma recusa para todo link que não serve. */
  async conviteParaAceitar(token: string): Promise<ConviteParaAceitar> {
    this.exigirHabilitada();
    const achado = await this.repo.conviteValido(
      this.opcoes.tokens.hash(token),
      this.agora(),
    );
    const titular = achado
      ? await this.opcoes.usuarios.porWorkspace(achado.workspace)
      : undefined;
    if (!achado || !titular) throw recusaDoConvite();
    return { email: achado.email, nomeDoTitular: titular.nome };
  }

  /**
   * Aceita o convite: cria a conta do estagiário, liga ao escritório e já entra.
   *
   * Ordem deliberada (a mesma da redefinição de senha): conferir a senha (de graça) antes de
   * olhar o token, e só então gastar o scrypt. Senha curta não queima o link.
   */
  async aceitar(token: string, nome: string, senha: string): Promise<SessaoAberta> {
    this.exigirHabilitada();
    this.opcoes.contas.validarSenhaNova(senha);
    const agora = this.agora();
    const achado = await this.repo.conviteValido(this.opcoes.tokens.hash(token), agora);
    if (!achado) throw recusaDoConvite();
    if (await this.opcoes.usuarios.porEmail(achado.email)) {
      throw new EquipeRecusadaError(
        'email_ja_tem_conta',
        'Este e-mail já tem conta no Processo Vivo. Peça ao advogado um convite para outro e-mail.',
      );
    }
    if ((await this.repo.contarMembrosAtivos(achado.workspace)) >= LIMITE_DE_MEMBROS) {
      throw new EquipeRecusadaError(
        'limite_de_membros',
        'A equipe deste escritório está completa. Fale com o advogado responsável.',
      );
    }
    if (!(await this.repo.consumirConvite(achado.id, agora))) throw recusaDoConvite();

    const sessao = await this.opcoes.contas.cadastrarMembro({
      email: achado.email,
      nome,
      senha,
    });
    await this.repo.adicionarMembro(sessao.usuario.id, achado.workspace, agora);
    this.log.info('estagiário entrou na equipe', {});
    await this.avisarCobranca(achado.workspace);
    return sessao;
  }

  async encerrar(titular: Usuario, usuarioId: string): Promise<void> {
    await this.exigirTitular(titular);
    const ok = await this.repo.encerrarMembro(titular.workspace, usuarioId, this.agora());
    if (!ok) throw recusaDoMembro();
    // As sessões abertas caem na hora: encerrar o acesso não pode esperar a sessão vencer.
    await this.opcoes.contas.encerrarSessoesDe(usuarioId);
    await this.avisarCobranca(titular.workspace);
  }

  async processosDe(titular: Usuario, usuarioId: string): Promise<string[]> {
    await this.exigirTitular(titular);
    await this.exigirMembro(titular.workspace, usuarioId);
    return this.repo.numerosDe(titular.workspace, usuarioId);
  }

  /** Substitui os processos do estagiário. Só número que o escritório acompanha. */
  async atribuir(
    titular: Usuario,
    usuarioId: string,
    numerosBrutos: readonly string[],
  ): Promise<string[]> {
    await this.exigirTitular(titular);
    await this.exigirMembro(titular.workspace, usuarioId);
    const numeros = new Set<string>();
    for (const bruto of numerosBrutos) {
      try {
        numeros.add(NumeroCNJ.criar(bruto).digitos);
      } catch {
        throw recusaDoProcesso();
      }
    }
    if (numeros.size > LIMITE_DE_PROCESSOS_POR_MEMBRO) throw recusaDoProcesso();
    const carteira = await this.opcoes.numerosDaCarteira(titular.workspace);
    for (const n of numeros) if (!carteira.has(n)) throw recusaDoProcesso();
    const lista = [...numeros].sort();
    await this.repo.atribuir(titular.workspace, usuarioId, lista, this.agora());
    return lista;
  }

  /**
   * Substitui as áreas liberadas ao membro (v0.76.0). Quem chama já passou pelo Zod: aqui só
   * área conhecida entra, sem repetição e na ordem da lista. Vazio = volta a ver só os processos.
   */
  async definirAreas(
    titular: Usuario,
    usuarioId: string,
    areas: readonly AreaDoMembro[],
  ): Promise<AreaDoMembro[]> {
    await this.exigirTitular(titular);
    await this.exigirMembro(titular.workspace, usuarioId);
    const pedidas = new Set(areas);
    const lista = AREAS_DO_MEMBRO.filter((a) => pedidas.has(a));
    if (!(await this.repo.definirAreas(titular.workspace, usuarioId, lista))) {
      throw recusaDoMembro();
    }
    // Só a lista fechada de nomes, nunca e-mail nem nome do membro.
    this.log.info('áreas do membro da equipe alteradas', { areas: lista.join(',') });
    return lista;
  }

  /** Para a carteira do titular: número → nomes dos estagiários responsáveis. */
  async responsaveis(titular: Usuario): Promise<Map<string, string[]>> {
    const [atribuicoes, membros] = await Promise.all([
      this.repo.atribuicoesDoEscritorio(titular.workspace),
      this.repo.membrosAtivos(titular.workspace),
    ]);
    const nomes = new Map(membros.map((m) => [m.usuarioId, m.nome]));
    const mapa = new Map<string, string[]>();
    for (const [numero, ids] of atribuicoes) {
      mapa.set(
        numero,
        ids.map((id) => nomes.get(id)).filter((n): n is string => n !== undefined),
      );
    }
    return mapa;
  }

  /**
   * Estagiários ativos do escritório com os processos de cada um — para o e-mail de
   * atualizações chegar aos dois (titular e estagiário), cada um com o que lhe cabe.
   */
  async destinatariosDoAviso(
    workspace: string,
  ): Promise<Array<{ readonly email: string; readonly numeros: ReadonlySet<string> }>> {
    const membros = await this.repo.membrosAtivos(workspace);
    const saida: Array<{ email: string; numeros: ReadonlySet<string> }> = [];
    for (const m of membros) {
      const numeros = await this.repo.numerosDe(workspace, m.usuarioId);
      if (numeros.length > 0) saida.push({ email: m.email, numeros: new Set(numeros) });
    }
    return saida;
  }

  private exigirHabilitada(): void {
    if (!this.opcoes.habilitada) {
      throw new EquipeRecusadaError(
        'indisponivel',
        'A equipe do escritório não está disponível neste servidor.',
      );
    }
  }

  private async exigirTitular(usuario: Usuario): Promise<void> {
    this.exigirHabilitada();
    if (await this.repo.vinculoDe(usuario.id)) {
      throw new EquipeRecusadaError(
        'somente_o_titular',
        'Só o advogado responsável pela conta gerencia a equipe.',
      );
    }
  }

  private async exigirMembro(workspace: string, usuarioId: string): Promise<void> {
    const vinculo = await this.repo.vinculoDe(usuarioId);
    if (!vinculo || vinculo.workspace !== workspace || vinculo.encerradoEm) {
      throw recusaDoMembro();
    }
  }
}

function recusaDoConvite(): EquipeRecusadaError {
  return new EquipeRecusadaError(
    'convite_invalido',
    'Este link de convite não vale mais. Peça um novo ao advogado.',
  );
}

function recusaDoMembro(): EquipeRecusadaError {
  return new EquipeRecusadaError(
    'membro_desconhecido',
    'Este estagiário não está na equipe.',
  );
}

function recusaDoProcesso(): EquipeRecusadaError {
  return new EquipeRecusadaError(
    'processo_fora_da_carteira',
    'Só dá para atribuir processos que o escritório acompanha.',
  );
}
