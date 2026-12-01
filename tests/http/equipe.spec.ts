import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { carregarConfig } from '../../src/infrastructure/config/env.js';
import { construirServidor } from '../../src/main/http/servidor.js';
import {
  ROTAS_DAS_AREAS,
  ROTAS_DO_MEMBRO,
} from '../../src/main/http/plugins/acessoDoMembro.js';
import { NumeroCNJ } from '../../src/domain/entities/NumeroCNJ.js';
import { aplicacaoDeTeste, type NotificadorEspiao } from '../helpers/aplicacao.js';
import { ProviderFalso, umProcesso } from '../helpers/fabricas.js';
import type { Aplicacao } from '../../src/main/factories/makeProcessoSearchService.js';

const CHAVE = 'chave-de-teste-1234567890';
const SENHA = 'uma-senha-boa-o-bastante';
const PROCESSO_A = '1234567-47.2023.8.26.0100';
const PROCESSO_B = '5818922-04.2026.8.09.0011';
const DIGITOS_A = PROCESSO_A.replace(/\D/g, '');
const DIGITOS_B = PROCESSO_B.replace(/\D/g, '');

function montar(opcoes: { habilitada?: boolean; notificador?: NotificadorEspiao } = {}): {
  servidor: FastifyInstance;
  app: Aplicacao;
} {
  const app = aplicacaoDeTeste(
    [
      new ProviderFalso({
        nome: 'falso',
        porNumero: async (n) => umProcesso({ numero: NumeroCNJ.criar(n) }),
      }),
    ],
    {
      equipe: {
        habilitada: opcoes.habilitada ?? true,
        ...(opcoes.notificador ? { notificador: opcoes.notificador } : {}),
      },
    },
  );
  const config = carregarConfig({
    PROCESSOVIVO_PROVIDER_CHAIN: 'mock-crawler-tjsp',
    LOG_LEVEL: 'silent',
    CACHE_ENABLED: 'false',
    COOKIE_SECURE: 'false',
    PROCESSOVIVO_API_KEYS: CHAVE,
  } as NodeJS.ProcessEnv);
  return { servidor: construirServidor(app, config), app };
}

function cookieDe(r: { headers: Record<string, unknown> }): string {
  const bruto = r.headers['set-cookie'];
  const linha = Array.isArray(bruto) ? bruto[0] : bruto;
  return String(linha ?? '').split(';')[0] ?? '';
}

function tokenDoLink(link: string): string {
  return decodeURIComponent(new URL(link).searchParams.get('convite') ?? '');
}

describe('Equipe do escritório — estagiário vê só o que foi atribuído', () => {
  let servidor: FastifyInstance;

  afterEach(async () => {
    await servidor.close();
  });

  async function conta(email: string): Promise<string> {
    const r = await servidor.inject({
      method: 'POST',
      url: '/v1/contas',
      payload: { nome: 'Advogada Titular', email, senha: SENHA },
    });
    expect(r.statusCode).toBe(201);
    return cookieDe(r);
  }

  async function acompanhar(cookie: string, numero: string): Promise<void> {
    const r = await servidor.inject({
      method: 'POST',
      url: '/v1/acompanhamentos',
      headers: { cookie },
      payload: { numero },
    });
    expect(r.statusCode).toBeLessThan(300);
  }

  async function convidar(
    cookie: string,
    email: string,
  ): Promise<{ id: string; token: string }> {
    const r = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convites',
      headers: { cookie },
      payload: { email },
    });
    expect(r.statusCode).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    const corpo = r.json();
    return { id: corpo.convite.id, token: tokenDoLink(corpo.link) };
  }

  async function aceitar(
    token: string,
    nome = 'Estagiário Um',
  ): Promise<{ cookie: string; id: string }> {
    const r = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convite/aceitar',
      payload: { token, nome, senha: SENHA },
    });
    expect(r.statusCode).toBe(201);
    return { cookie: cookieDe(r), id: r.json().usuario.id };
  }

  /** Titular com dois processos e um estagiário com o processo A atribuído. */
  async function cenario(): Promise<{
    titular: string;
    estagiario: string;
    estagiarioId: string;
  }> {
    const titular = await conta('titular@escritorio.test');
    await acompanhar(titular, PROCESSO_A);
    await acompanhar(titular, PROCESSO_B);
    const { token } = await convidar(titular, 'estagiario@escritorio.test');
    const { cookie, id } = await aceitar(token);
    const r = await servidor.inject({
      method: 'PUT',
      url: `/v1/equipe/membros/${id}/processos`,
      headers: { cookie: titular },
      payload: { numeros: [PROCESSO_A] },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().numeros).toHaveLength(1);
    return { titular, estagiario: cookie, estagiarioId: id };
  }

  it('convite: consulta mostra o escritório; o link vale uma vez só', async () => {
    ({ servidor } = montar());
    const titular = await conta('titular@escritorio.test');
    const { token } = await convidar(titular, 'novo@escritorio.test');

    const consulta = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convite/consultar',
      payload: { token },
    });
    expect(consulta.statusCode).toBe(200);
    expect(consulta.json()).toMatchObject({ email: 'novo@escritorio.test' });

    await aceitar(token);
    const segunda = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convite/aceitar',
      payload: { token, nome: 'Outro', senha: SENHA },
    });
    expect(segunda.statusCode).toBe(400);
    expect(segunda.json().detalhes.motivo).toBe('convite_invalido');
  });

  it('token inventado é recusado sem dizer mais nada', async () => {
    ({ servidor } = montar());
    const r = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convite/consultar',
      payload: { token: 'x'.repeat(43) },
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().detalhes.motivo).toBe('convite_invalido');
  });

  it('convite cancelado deixa de valer', async () => {
    ({ servidor } = montar());
    const titular = await conta('titular@escritorio.test');
    const { id, token } = await convidar(titular, 'novo@escritorio.test');
    const r = await servidor.inject({
      method: 'DELETE',
      url: `/v1/equipe/convites/${id}`,
      headers: { cookie: titular },
    });
    expect(r.statusCode).toBe(200);
    const aceite = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convite/aceitar',
      payload: { token, nome: 'Novo', senha: SENHA },
    });
    expect(aceite.statusCode).toBe(400);
  });

  it('não convida e-mail que já tem conta nem o próprio e-mail', async () => {
    ({ servidor } = montar());
    const titular = await conta('titular@escritorio.test');
    await conta('outra@escritorio.test');
    const ja = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convites',
      headers: { cookie: titular },
      payload: { email: 'outra@escritorio.test' },
    });
    expect(ja.statusCode).toBe(409);
    expect(ja.json().detalhes.motivo).toBe('email_ja_tem_conta');
    const proprio = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convites',
      headers: { cookie: titular },
      payload: { email: 'titular@escritorio.test' },
    });
    expect(proprio.statusCode).toBe(400);
  });

  it('a carteira, as atualizações e as facetas do estagiário têm só o atribuído', async () => {
    ({ servidor } = montar());
    const { titular, estagiario } = await cenario();

    const doTitular = (
      await servidor.inject({ url: '/v1/acompanhamentos', headers: { cookie: titular } })
    ).json();
    expect(doTitular.total).toBe(2);

    const carteira = await servidor.inject({
      url: '/v1/acompanhamentos',
      headers: { cookie: estagiario },
    });
    expect(carteira.statusCode).toBe(200);
    const c = carteira.json();
    expect(c.total).toBe(1);
    expect(c.totalSemFiltro).toBe(1);
    expect(JSON.stringify(c)).toContain(DIGITOS_A.slice(0, 7));
    expect(JSON.stringify(c)).not.toContain(PROCESSO_B);
    expect(JSON.stringify(c)).not.toContain(DIGITOS_B);

    for (const url of ['/v1/novidades', '/v1/painel', '/v1/facetas', '/v1/clientes']) {
      const r = await servidor.inject({ url, headers: { cookie: estagiario } });
      expect(r.statusCode, url).toBe(200);
      const texto = JSON.stringify(r.json());
      expect(texto, url).not.toContain(PROCESSO_B);
      expect(texto, url).not.toContain(DIGITOS_B);
    }
  });

  it('o processo atribuído abre; o outro processo do escritório é 403', async () => {
    ({ servidor } = montar());
    const { estagiario } = await cenario();
    const sim = await servidor.inject({
      url: `/v1/acompanhamentos/${DIGITOS_A}`,
      headers: { cookie: estagiario },
    });
    expect(sim.statusCode).toBe(200);

    for (const numero of [DIGITOS_B, PROCESSO_B]) {
      const nao = await servidor.inject({
        url: `/v1/acompanhamentos/${encodeURIComponent(numero)}`,
        headers: { cookie: estagiario },
      });
      expect(nao.statusCode).toBe(403);
      expect(nao.json().erro ?? nao.json().codigo).toBeDefined();
      expect(JSON.stringify(nao.json())).not.toContain(DIGITOS_B);
    }
    const pecas = await servidor.inject({
      url: `/v1/pecas-baixadas?numero=${DIGITOS_B}`,
      headers: { cookie: estagiario },
    });
    expect(pecas.statusCode).toBe(403);
  });

  it('o estagiário marca "cumprido" no atribuído, mas não no outro', async () => {
    ({ servidor } = montar());
    const { estagiario } = await cenario();
    const outro = await servidor.inject({
      method: 'POST',
      url: `/v1/acompanhamentos/${DIGITOS_B}/cumprido`,
      headers: { cookie: estagiario },
      payload: { chaveDoAto: 'qualquer' },
    });
    expect(outro.statusCode).toBe(403);
  });

  it('tudo o que não está na lista é negado: credenciais, custos, equipe, acompanhar', async () => {
    ({ servidor } = montar());
    const { estagiario } = await cenario();
    const casos: Array<{ method: 'GET' | 'POST' | 'DELETE' | 'PUT'; url: string }> = [
      { method: 'POST', url: '/v1/acompanhamentos' },
      { method: 'DELETE', url: `/v1/acompanhamentos/${DIGITOS_A}` },
      { method: 'GET', url: '/v1/credenciais' },
      { method: 'GET', url: '/v1/assinatura' },
      { method: 'GET', url: '/v1/vigilancias' },
      { method: 'POST', url: '/v1/sincronizar' },
      { method: 'POST', url: '/v1/equipe/convites' },
      { method: 'GET', url: '/v1/calendario/eventos' },
      { method: 'GET', url: `/v1/processos/${DIGITOS_A}/custos` },
    ];
    for (const c of casos) {
      const r = await servidor.inject({
        method: c.method,
        url: c.url,
        headers: { cookie: estagiario },
        ...(c.method === 'GET' || c.method === 'DELETE' ? {} : { payload: {} }),
      });
      // 404 do Fastify (rota inexistente) também serve: o que não pode é 2xx.
      expect([403, 404], `${c.method} ${c.url}`).toContain(r.statusCode);
    }
  });

  it('GET /v1/equipe/eu diz ao estagiário de qual escritório ele é', async () => {
    ({ servidor } = montar());
    const { estagiario, titular } = await cenario();
    const eu = (
      await servidor.inject({ url: '/v1/equipe/eu', headers: { cookie: estagiario } })
    ).json();
    expect(eu).toEqual({
      membro: true,
      escritorio: 'Advogada Titular',
      processos: 1,
      areas: [],
    });
    const doTitular = (
      await servidor.inject({ url: '/v1/equipe/eu', headers: { cookie: titular } })
    ).json();
    expect(doTitular).toEqual({ membro: false, gerencia: true });
  });

  it('o titular vê a equipe; não atribui processo fora da própria carteira', async () => {
    ({ servidor } = montar());
    const { titular, estagiarioId } = await cenario();
    const equipe = (
      await servidor.inject({ url: '/v1/equipe', headers: { cookie: titular } })
    ).json();
    expect(equipe.disponivel).toBe(true);
    expect(equipe.membros).toHaveLength(1);
    expect(equipe.membros[0]).toMatchObject({ id: estagiarioId, processos: 1 });

    const fora = await servidor.inject({
      method: 'PUT',
      url: `/v1/equipe/membros/${estagiarioId}/processos`,
      headers: { cookie: titular },
      payload: { numeros: ['0000001-87.2099.8.26.0100'] },
    });
    expect(fora.statusCode).toBe(400);
  });

  it('outro escritório não enxerga nem mexe na equipe alheia', async () => {
    ({ servidor } = montar());
    const { estagiarioId, estagiario } = await cenario();
    const intruso = await conta('intruso@outro.test');
    const lista = (
      await servidor.inject({ url: '/v1/equipe', headers: { cookie: intruso } })
    ).json();
    expect(lista.membros).toEqual([]);
    for (const r of [
      await servidor.inject({
        url: `/v1/equipe/membros/${estagiarioId}/processos`,
        headers: { cookie: intruso },
      }),
      await servidor.inject({
        method: 'DELETE',
        url: `/v1/equipe/membros/${estagiarioId}`,
        headers: { cookie: intruso },
      }),
    ]) {
      expect(r.statusCode).toBe(404);
    }
    // E o estagiário continua com acesso.
    const ok = await servidor.inject({
      url: '/v1/acompanhamentos',
      headers: { cookie: estagiario },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('acesso encerrado: a sessão antiga cai e o login é recusado', async () => {
    ({ servidor } = montar());
    const { titular, estagiario, estagiarioId } = await cenario();
    const fim = await servidor.inject({
      method: 'DELETE',
      url: `/v1/equipe/membros/${estagiarioId}`,
      headers: { cookie: titular },
    });
    expect(fim.statusCode).toBe(200);

    const antiga = await servidor.inject({
      url: '/v1/acompanhamentos',
      headers: { cookie: estagiario },
    });
    expect(antiga.statusCode).toBe(401);

    const login = await servidor.inject({
      method: 'POST',
      url: '/v1/sessoes',
      payload: { email: 'estagiario@escritorio.test', senha: SENHA },
    });
    expect(login.statusCode).toBe(403);
    expect(login.json().detalhes.motivo).toBe('acesso_encerrado');
  });

  async function liberar(titular: string, id: string, areas: string[]): Promise<void> {
    const r = await servidor.inject({
      method: 'PUT',
      url: `/v1/equipe/membros/${id}/areas`,
      headers: { cookie: titular },
      payload: { areas },
    });
    expect(r.statusCode).toBe(200);
  }

  async function evento(cookie: string, numero: string, titulo: string) {
    return servidor.inject({
      method: 'POST',
      url: '/v1/calendario/eventos',
      headers: { cookie },
      payload: {
        numeroProcesso: numero,
        tipo: 'reuniao',
        titulo,
        dataLocal: '2026-12-10',
      },
    });
  }

  async function custo(cookie: string, numero: string, descricao: string) {
    return servidor.inject({
      method: 'POST',
      url: `/v1/processos/${encodeURIComponent(numero)}/custos`,
      headers: { cookie },
      payload: {
        data: '2026-11-20',
        descricao,
        categoria: 'OUT-001',
        valorCentavos: 1234,
        reembolsavel: true,
      },
    });
  }

  it('áreas: nascem fechadas, o titular libera uma a uma e o estagiário passa a usar', async () => {
    ({ servidor } = montar());
    const { titular, estagiario, estagiarioId } = await cenario();
    const rotas = [
      '/v1/calendario/eventos?de=2026-12-01&ate=2026-12-31',
      `/v1/processos/${DIGITOS_A}/custos`,
      '/v1/custos/clientes',
      '/v1/assinatura',
    ];
    for (const url of rotas) {
      const r = await servidor.inject({ url, headers: { cookie: estagiario } });
      expect(r.statusCode, url).toBe(403);
    }
    const equipe = (
      await servidor.inject({ url: '/v1/equipe', headers: { cookie: titular } })
    ).json();
    expect(equipe.areasDisponiveis).toEqual(['calendario', 'custos', 'assinatura']);
    expect(equipe.membros[0].areas).toEqual([]);

    // Ordem e repetição não importam: grava na ordem da lista.
    await liberar(titular, estagiarioId, [
      'assinatura',
      'calendario',
      'custos',
      'custos',
    ]);
    const depois = (
      await servidor.inject({ url: '/v1/equipe', headers: { cookie: titular } })
    ).json();
    expect(depois.membros[0].areas).toEqual(['calendario', 'custos', 'assinatura']);
    const eu = (
      await servidor.inject({ url: '/v1/equipe/eu', headers: { cookie: estagiario } })
    ).json();
    expect(eu.areas).toEqual(['calendario', 'custos', 'assinatura']);
    for (const url of rotas) {
      const r = await servidor.inject({ url, headers: { cookie: estagiario } });
      expect(r.statusCode, url).toBe(200);
    }

    // Tirar volta a fechar, já na próxima requisição.
    await liberar(titular, estagiarioId, ['calendario']);
    const custos = await servidor.inject({
      url: `/v1/processos/${DIGITOS_A}/custos`,
      headers: { cookie: estagiario },
    });
    expect(custos.statusCode).toBe(403);
  });

  it('áreas: só o titular deste escritório libera; área desconhecida é recusada', async () => {
    ({ servidor } = montar());
    const { titular, estagiario, estagiarioId } = await cenario();
    const intruso = await conta('intruso@outro.test');
    const deFora = await servidor.inject({
      method: 'PUT',
      url: `/v1/equipe/membros/${estagiarioId}/areas`,
      headers: { cookie: intruso },
      payload: { areas: ['custos'] },
    });
    expect(deFora.statusCode).toBe(404);
    const proprio = await servidor.inject({
      method: 'PUT',
      url: `/v1/equipe/membros/${estagiarioId}/areas`,
      headers: { cookie: estagiario },
      payload: { areas: ['custos'] },
    });
    expect(proprio.statusCode).toBe(403);
    for (const areas of [['credenciais'], ['equipe'], ['admin']]) {
      const r = await servidor.inject({
        method: 'PUT',
        url: `/v1/equipe/membros/${estagiarioId}/areas`,
        headers: { cookie: titular },
        payload: { areas },
      });
      expect(r.statusCode, areas[0]).toBe(400);
    }
    const eu = (
      await servidor.inject({ url: '/v1/equipe/eu', headers: { cookie: estagiario } })
    ).json();
    expect(eu.areas).toEqual([]);
  });

  it('calendário liberado: só os eventos dos processos dele; o feed continua fechado', async () => {
    ({ servidor } = montar());
    const { titular, estagiario, estagiarioId } = await cenario();
    expect((await evento(titular, PROCESSO_A, 'Reunião A')).statusCode).toBe(201);
    const deB = await evento(titular, PROCESSO_B, 'Reunião B');
    expect(deB.statusCode).toBe(201);
    const idDeB = deB.json().id as string;
    await liberar(titular, estagiarioId, ['calendario']);

    const lista = (
      await servidor.inject({
        url: '/v1/calendario/eventos?de=2026-12-01&ate=2026-12-31',
        headers: { cookie: estagiario },
      })
    ).json();
    expect(lista.eventos.map((e: { titulo: string }) => e.titulo)).toEqual(['Reunião A']);
    expect(lista.totalNoIntervalo).toBe(1);

    expect((await evento(estagiario, PROCESSO_A, 'Minha')).statusCode).toBe(201);
    expect((await evento(estagiario, PROCESSO_B, 'Alheia')).statusCode).toBe(400);
    const alterar = await servidor.inject({
      method: 'PATCH',
      url: `/v1/calendario/eventos/${idDeB}`,
      headers: { cookie: estagiario },
      payload: { titulo: 'mexi' },
    });
    expect(alterar.statusCode).toBe(404);
    const descartar = await servidor.inject({
      method: 'POST',
      url: `/v1/calendario/eventos/${idDeB}/descartar`,
      headers: { cookie: estagiario },
    });
    expect(descartar.statusCode).toBe(404);
    for (const r of [
      await servidor.inject({
        url: '/v1/calendario/feed',
        headers: { cookie: estagiario },
      }),
      await servidor.inject({
        method: 'POST',
        url: '/v1/calendario/feed',
        headers: { cookie: estagiario },
        payload: {},
      }),
      await servidor.inject({
        url: '/v1/calendario/resumo',
        headers: { cookie: estagiario },
      }),
    ]) {
      expect(r.statusCode).toBe(403);
    }
    // O titular continua vendo tudo.
    const doTitular = (
      await servidor.inject({
        url: '/v1/calendario/eventos?de=2026-12-01&ate=2026-12-31',
        headers: { cookie: titular },
      })
    ).json();
    expect(doTitular.eventos).toHaveLength(3);
  });

  it('custos liberados: só os processos dele, inclusive por cliente, PDF e CSV', async () => {
    ({ servidor } = montar());
    const { titular, estagiario, estagiarioId } = await cenario();
    expect((await custo(titular, PROCESSO_A, 'Custas do A')).statusCode).toBe(201);
    const deB = await custo(titular, PROCESSO_B, 'Custas do B');
    expect(deB.statusCode).toBe(201);
    const idDeB = deB.json().id as string;
    await liberar(titular, estagiarioId, ['custos']);

    const doA = await servidor.inject({
      url: `/v1/processos/${DIGITOS_A}/custos`,
      headers: { cookie: estagiario },
    });
    expect(doA.statusCode).toBe(200);
    const doB = await servidor.inject({
      url: `/v1/processos/${DIGITOS_B}/custos`,
      headers: { cookie: estagiario },
    });
    expect(doB.statusCode).toBe(403);
    expect((await custo(estagiario, PROCESSO_A, 'Cópias')).statusCode).toBe(201);
    expect((await custo(estagiario, PROCESSO_B, 'Cópias')).statusCode).toBe(403);

    for (const [metodo, url, payload] of [
      ['PATCH', `/v1/custos/${idDeB}`, { descricao: 'mexi' }],
      ['POST', `/v1/custos/${idDeB}/cancelamento`, {}],
      ['GET', `/v1/custos/${idDeB}/historico`, undefined],
    ] as const) {
      const r = await servidor.inject({
        method: metodo,
        url,
        headers: { cookie: estagiario },
        ...(payload ? { payload } : {}),
      });
      expect(r.statusCode, `${metodo} ${url}`).toBe(404);
    }

    const clientes = (
      await servidor.inject({
        url: '/v1/custos/clientes',
        headers: { cookie: estagiario },
      })
    ).json();
    expect(clientes.totalDeProcessos).toBe(1);
    const csv = await servidor.inject({
      url: '/v1/custos/lancamentos.csv',
      headers: { cookie: estagiario },
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain('Custas do A');
    expect(csv.body).not.toContain('Custas do B');
    expect(csv.body).not.toContain(PROCESSO_B);

    // Catálogo: lê, mas não cria subcategoria (é do escritório inteiro).
    const cat = await servidor.inject({
      url: '/v1/custos/categorias',
      headers: { cookie: estagiario },
    });
    expect(cat.statusCode).toBe(200);
    const nova = await servidor.inject({
      method: 'POST',
      url: '/v1/custos/categorias',
      headers: { cookie: estagiario },
      payload: { nome: 'Nova', grupo: '12' },
    });
    expect(nova.statusCode).toBe(403);

    // O titular continua vendo os dois processos.
    const doTitular = (
      await servidor.inject({ url: '/v1/custos/clientes', headers: { cookie: titular } })
    ).json();
    expect(doTitular.totalDeProcessos).toBe(2);
  });

  it('nenhuma área abre credenciais, a equipe, vigilância ou acompanhar processo', async () => {
    ({ servidor } = montar());
    const { titular, estagiario, estagiarioId } = await cenario();
    await liberar(titular, estagiarioId, ['calendario', 'custos', 'assinatura']);
    for (const [metodo, url] of [
      ['GET', '/v1/credenciais'],
      ['GET', '/v1/vigilancias'],
      ['POST', '/v1/equipe/convites'],
      ['POST', '/v1/acompanhamentos'],
      ['DELETE', `/v1/acompanhamentos/${DIGITOS_A}`],
      ['POST', '/v1/drive/conexao'],
      ['GET', `/v1/processos/${DIGITOS_B}`],
    ] as const) {
      const r = await servidor.inject({
        method: metodo,
        url,
        headers: { cookie: estagiario },
        ...(metodo === 'POST' ? { payload: {} } : {}),
      });
      expect(r.statusCode, `${metodo} ${url}`).toBe(403);
    }
  });

  it('com a equipe desligada: convite recusado e nenhuma rota de equipe aparece', async () => {
    ({ servidor } = montar({ habilitada: false }));
    const titular = await conta('titular@escritorio.test');
    const r = await servidor.inject({
      method: 'POST',
      url: '/v1/equipe/convites',
      headers: { cookie: titular },
      payload: { email: 'novo@escritorio.test' },
    });
    expect(r.statusCode).toBe(404);
    const equipe = (
      await servidor.inject({ url: '/v1/equipe', headers: { cookie: titular } })
    ).json();
    expect(equipe).toEqual({ disponivel: false });
    // A aba "Equipe" do menu não aparece (v0.78.0).
    const eu = (
      await servidor.inject({ url: '/v1/equipe/eu', headers: { cookie: titular } })
    ).json();
    expect(eu).toEqual({ membro: false, gerencia: false });
  });

  it('chave de API não tem pessoa: a aba "Equipe" não aparece (v0.78.0)', async () => {
    ({ servidor } = montar());
    const eu = (
      await servidor.inject({
        url: '/v1/equipe/eu',
        headers: { 'x-api-key': CHAVE },
      })
    ).json();
    expect(eu).toEqual({ membro: false, gerencia: false });
  });
});

describe('ROTAS_DO_MEMBRO', () => {
  it('toda rota liberada ao estagiário existe de verdade no servidor', async () => {
    // As rotas de IA só são montadas com a IA ligada; para elas basta o caminho existir
    // literalmente num arquivo de rotas (uma chave com erro de digitação não protege nada).
    const pasta = join(process.cwd(), 'src/main/http/rotas');
    const fontes = readdirSync(pasta)
      .map((f) => readFileSync(join(pasta, f), 'utf8'))
      .join('\n');
    const { servidor } = montar();
    await servidor.ready();
    const ausentes = Object.keys(ROTAS_DO_MEMBRO).filter((chave) => {
      const [metodo, url] = chave.split(' ') as [string, string];
      if (servidor.hasRoute({ method: metodo as 'GET', url })) return false;
      return !fontes.includes(`'${url}'`);
    });
    await servidor.close();
    expect(ausentes).toEqual([]);
  });

  it('nenhuma rota de cobrança, credencial, custo, Drive, admin ou da equipe é liberada', () => {
    const proibidas =
      /credenciais|assinatura|pagamento|custos|drive|admin|calendario|vigilancia|\/v1\/equipe\/(convites|membros)|aviso/;
    const liberadas = Object.keys(ROTAS_DO_MEMBRO).filter((k) => proibidas.test(k));
    expect(liberadas).toEqual([]);
  });
});

describe('ROTAS_DAS_AREAS', () => {
  it('toda rota de área existe de verdade no servidor', async () => {
    const pasta = join(process.cwd(), 'src/main/http/rotas');
    const fontes = readdirSync(pasta)
      .map((f) => readFileSync(join(pasta, f), 'utf8'))
      .join('\n');
    const { servidor } = montar();
    await servidor.ready();
    const ausentes = Object.values(ROTAS_DAS_AREAS)
      .flatMap((rotas) => Object.keys(rotas))
      .filter((chave) => {
        const [metodo, url] = chave.split(' ') as [string, string];
        if (servidor.hasRoute({ method: metodo as 'GET', url })) return false;
        // Checkout e recorrência só existem com a cobrança ligada: o caminho está numa constante.
        return !fontes.includes(`'${url}'`);
      });
    await servidor.close();
    expect(ausentes).toEqual([]);
  });

  it('cada área só tem rotas dela, e nenhuma abre credencial, equipe, feed ou admin', () => {
    const daArea: Record<string, RegExp> = {
      calendario: /^\S+ \/v1\/calendario\/eventos/,
      custos:
        /^\S+ \/v1\/(custos|recebimentos|processos\/:numero\/(custos|recebimentos)|drive$)/,
      assinatura: /^\S+ \/v1\/assinatura/,
    };
    const proibidas =
      /credenciais|admin|vigilancia|equipe|feed|resumo|webhook|categorias'|conexao|POST \/v1\/custos\/categorias|PATCH \/v1\/custos\/categorias/;
    for (const [area, rotas] of Object.entries(ROTAS_DAS_AREAS)) {
      for (const chave of Object.keys(rotas)) {
        expect(daArea[area]?.test(chave), `${area}: ${chave}`).toBe(true);
        expect(proibidas.test(chave), `${area}: ${chave}`).toBe(false);
      }
    }
    // Drive: só ler se está conectado.
    expect(
      Object.keys(ROTAS_DAS_AREAS.custos).filter((k) => k.includes('drive')),
    ).toEqual(['GET /v1/drive']);
  });
});
