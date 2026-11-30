import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { carregarConfig } from '../../src/infrastructure/config/env.js';
import { construirServidor } from '../../src/main/http/servidor.js';
import { ROTAS_DO_MEMBRO } from '../../src/main/http/plugins/acessoDoMembro.js';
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
    expect(eu).toEqual({ membro: true, escritorio: 'Advogada Titular', processos: 1 });
    const doTitular = (
      await servidor.inject({ url: '/v1/equipe/eu', headers: { cookie: titular } })
    ).json();
    expect(doTitular).toEqual({ membro: false });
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
