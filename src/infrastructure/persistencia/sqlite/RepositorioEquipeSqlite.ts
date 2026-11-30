import type { DatabaseSync } from 'node:sqlite';
import type {
  AreaDoMembro,
  ConviteDaEquipe,
  MembroDaEquipe,
} from '../../../domain/entities/Equipe.js';
import { lerAreasDoMembro } from '../../../domain/entities/Equipe.js';
import type {
  RepositorioEquipe,
  VinculoDeMembro,
} from '../../../domain/ports/RepositorioEquipe.js';

interface LinhaConvite {
  id: string;
  workspace: string;
  email: string;
  criado_em: string;
  expira_em: string;
}

interface LinhaMembro {
  usuario_id: string;
  nome: string;
  email: string;
  criado_em: string;
  processos: number;
  areas: string | null;
}

/**
 * Equipe do escritório em SQLite (v0.74.0). Toda consulta do titular filtra pelo `workspace`
 * dele: o titular de um escritório nunca enxerga nem altera a equipe de outro.
 */
export class RepositorioEquipeSqlite implements RepositorioEquipe {
  constructor(private readonly db: DatabaseSync) {}

  async criarConvite(c: {
    readonly id: string;
    readonly workspace: string;
    readonly email: string;
    readonly hashDoToken: string;
    readonly criadoEm: Date;
    readonly expiraEm: Date;
  }): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO convites_equipe (id, workspace, email, hash_token, criado_em, expira_em)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.id,
        c.workspace,
        c.email,
        c.hashDoToken,
        c.criadoEm.toISOString(),
        c.expiraEm.toISOString(),
      );
  }

  async convitesPendentes(workspace: string, agora: Date): Promise<ConviteDaEquipe[]> {
    const linhas = this.db
      .prepare(
        `SELECT id, workspace, email, criado_em, expira_em FROM convites_equipe
          WHERE workspace = ? AND aceito_em IS NULL AND cancelado_em IS NULL AND expira_em > ?
          ORDER BY criado_em DESC`,
      )
      .all(workspace, agora.toISOString()) as unknown as LinhaConvite[];
    return linhas.map((l) => ({
      id: l.id,
      email: l.email,
      criadoEm: new Date(l.criado_em),
      expiraEm: new Date(l.expira_em),
    }));
  }

  async cancelarConvite(workspace: string, id: string, agora: Date): Promise<boolean> {
    const r = this.db
      .prepare(
        `UPDATE convites_equipe SET cancelado_em = ?
          WHERE workspace = ? AND id = ? AND aceito_em IS NULL AND cancelado_em IS NULL`,
      )
      .run(agora.toISOString(), workspace, id);
    return Number(r.changes) > 0;
  }

  async cancelarConvitesDoEmail(
    workspace: string,
    email: string,
    agora: Date,
  ): Promise<void> {
    this.db
      .prepare(
        `UPDATE convites_equipe SET cancelado_em = ?
          WHERE workspace = ? AND email = ? AND aceito_em IS NULL AND cancelado_em IS NULL`,
      )
      .run(agora.toISOString(), workspace, email);
  }

  async conviteValido(
    hashDoToken: string,
    agora: Date,
  ): Promise<{ id: string; workspace: string; email: string } | undefined> {
    const l = this.db
      .prepare(
        `SELECT id, workspace, email, criado_em, expira_em FROM convites_equipe
          WHERE hash_token = ? AND aceito_em IS NULL AND cancelado_em IS NULL AND expira_em > ?`,
      )
      .get(hashDoToken, agora.toISOString()) as unknown as LinhaConvite | undefined;
    return l ? { id: l.id, workspace: l.workspace, email: l.email } : undefined;
  }

  async consumirConvite(id: string, agora: Date): Promise<boolean> {
    // O `aceito_em IS NULL` no WHERE é a trava: duas abas aceitando o mesmo link ao mesmo
    // tempo, só uma muda a linha.
    const r = this.db
      .prepare(
        `UPDATE convites_equipe SET aceito_em = ?
          WHERE id = ? AND aceito_em IS NULL AND cancelado_em IS NULL`,
      )
      .run(agora.toISOString(), id);
    return Number(r.changes) > 0;
  }

  async adicionarMembro(
    usuarioId: string,
    workspace: string,
    agora: Date,
  ): Promise<void> {
    this.db
      .prepare(
        'INSERT INTO membros_equipe (usuario_id, workspace, criado_em) VALUES (?, ?, ?)',
      )
      .run(usuarioId, workspace, agora.toISOString());
  }

  async vinculoDe(usuarioId: string): Promise<VinculoDeMembro | undefined> {
    const l = this.db
      .prepare(
        'SELECT workspace, criado_em, encerrado_em, areas FROM membros_equipe WHERE usuario_id = ?',
      )
      .get(usuarioId) as unknown as
      | {
          workspace: string;
          criado_em: string;
          encerrado_em: string | null;
          areas: string | null;
        }
      | undefined;
    if (!l) return undefined;
    return {
      workspace: l.workspace,
      desde: new Date(l.criado_em),
      areas: lerAreasDoMembro(l.areas),
      ...(l.encerrado_em ? { encerradoEm: new Date(l.encerrado_em) } : {}),
    };
  }

  async membrosAtivos(workspace: string): Promise<MembroDaEquipe[]> {
    const linhas = this.db
      .prepare(
        `SELECT m.usuario_id, u.nome, u.email, m.criado_em, m.areas,
                (SELECT COUNT(*) FROM atribuicoes_equipe a
                  WHERE a.workspace = m.workspace AND a.usuario_id = m.usuario_id) AS processos
           FROM membros_equipe m JOIN usuarios u ON u.id = m.usuario_id
          WHERE m.workspace = ? AND m.encerrado_em IS NULL
          ORDER BY u.nome COLLATE NOCASE`,
      )
      .all(workspace) as unknown as LinhaMembro[];
    return linhas.map((l) => ({
      usuarioId: l.usuario_id,
      nome: l.nome,
      email: l.email,
      desde: new Date(l.criado_em),
      processos: Number(l.processos),
      areas: lerAreasDoMembro(l.areas),
    }));
  }

  async contarMembrosAtivos(workspace: string): Promise<number> {
    const l = this.db
      .prepare(
        'SELECT COUNT(*) AS n FROM membros_equipe WHERE workspace = ? AND encerrado_em IS NULL',
      )
      .get(workspace) as unknown as { n: number };
    return Number(l.n);
  }

  async encerrarMembro(
    workspace: string,
    usuarioId: string,
    agora: Date,
  ): Promise<boolean> {
    this.db.exec('BEGIN');
    try {
      const r = this.db
        .prepare(
          `UPDATE membros_equipe SET encerrado_em = ?, areas = ''
            WHERE workspace = ? AND usuario_id = ? AND encerrado_em IS NULL`,
        )
        .run(agora.toISOString(), workspace, usuarioId);
      if (Number(r.changes) > 0) {
        this.db
          .prepare(
            'DELETE FROM atribuicoes_equipe WHERE workspace = ? AND usuario_id = ?',
          )
          .run(workspace, usuarioId);
      }
      this.db.exec('COMMIT');
      return Number(r.changes) > 0;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  async definirAreas(
    workspace: string,
    usuarioId: string,
    areas: readonly AreaDoMembro[],
  ): Promise<boolean> {
    // Só membro ATIVO deste workspace: o titular de outro escritório não acha a linha.
    const r = this.db
      .prepare(
        `UPDATE membros_equipe SET areas = ?
          WHERE workspace = ? AND usuario_id = ? AND encerrado_em IS NULL`,
      )
      .run(areas.join(','), workspace, usuarioId);
    return Number(r.changes) > 0;
  }

  async atribuir(
    workspace: string,
    usuarioId: string,
    numeros: readonly string[],
    agora: Date,
  ): Promise<void> {
    // Substitui o conjunto inteiro numa transação: quem lê no meio nunca vê metade.
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('DELETE FROM atribuicoes_equipe WHERE workspace = ? AND usuario_id = ?')
        .run(workspace, usuarioId);
      const inserir = this.db.prepare(
        `INSERT OR IGNORE INTO atribuicoes_equipe (workspace, usuario_id, numero, criado_em)
         VALUES (?, ?, ?, ?)`,
      );
      for (const n of numeros) inserir.run(workspace, usuarioId, n, agora.toISOString());
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  async numerosDe(workspace: string, usuarioId: string): Promise<string[]> {
    const linhas = this.db
      .prepare(
        'SELECT numero FROM atribuicoes_equipe WHERE workspace = ? AND usuario_id = ? ORDER BY numero',
      )
      .all(workspace, usuarioId) as unknown as Array<{ numero: string }>;
    return linhas.map((l) => l.numero);
  }

  async atribuicoesDoEscritorio(workspace: string): Promise<Map<string, string[]>> {
    const linhas = this.db
      .prepare(
        `SELECT a.numero, a.usuario_id FROM atribuicoes_equipe a
           JOIN membros_equipe m ON m.usuario_id = a.usuario_id AND m.workspace = a.workspace
          WHERE a.workspace = ? AND m.encerrado_em IS NULL`,
      )
      .all(workspace) as unknown as Array<{ numero: string; usuario_id: string }>;
    const mapa = new Map<string, string[]>();
    for (const l of linhas) {
      const lista = mapa.get(l.numero) ?? [];
      lista.push(l.usuario_id);
      mapa.set(l.numero, lista);
    }
    return mapa;
  }
}
