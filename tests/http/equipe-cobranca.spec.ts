import { afterEach, describe, expect, it } from 'vitest';
import type { CenarioDePagamento } from '../helpers/pagamentos.js';
import {
  SENHA,
  avisar,
  cadastrar,
  json,
  montarCenarioDePagamento,
  precificar,
} from '../helpers/pagamentos.js';

/*
 * Estagiário cobrado à parte (v0.77.0), de ponta a ponta e SEM rede: o servidor real, SQLite em memória
 * e o `GatewayFalso` no lugar do Mercado Pago. Plano Peças a R$ 49,90 e R$ 50,00 por estagiário ativo.
 * E-mails e ids são sintéticos.
 */

let c: CenarioDePagamento;
afterEach(async () => {
  await c.servidor.close();
});

const PLANO = 4990;
const POR_ESTAGIARIO = 5000;

function cenario(): CenarioDePagamento {
  c = montarCenarioDePagamento({ equipe: { habilitada: true } });
  return c;
}

function tokenDoLink(link: string): string {
  return new URL(link).searchParams.get('convite')!;
}

async function estagiario(cookieDoTitular: string, email: string): Promise<string> {
  const convite = await c.servidor.inject({
    method: 'POST',
    url: '/v1/equipe/convites',
    headers: { cookie: cookieDoTitular },
    payload: { email },
  });
  expect(convite.statusCode).toBe(201);
  const aceite = await c.servidor.inject({
    method: 'POST',
    url: '/v1/equipe/convite/aceitar',
    payload: {
      token: tokenDoLink(json(convite).link),
      nome: 'Estagiário Sintético',
      senha: SENHA,
    },
  });
  expect(aceite.statusCode).toBe(201);
  return json(aceite).usuario.id as string;
}

async function encerrar(cookieDoTitular: string, id: string): Promise<void> {
  const r = await c.servidor.inject({
    method: 'DELETE',
    url: `/v1/equipe/membros/${id}`,
    headers: { cookie: cookieDoTitular },
  });
  expect(r.statusCode).toBeLessThan(300);
}

async function checkout(cookie: string): Promise<void> {
  const r = await c.servidor.inject({
    method: 'POST',
    url: '/v1/assinatura/checkout',
    headers: { cookie },
    payload: { plano: 'pecas', aceiteTermos: true },
  });
  expect(r.statusCode).toBe(200);
}

/** Checkout + parcela aprovada: a recorrência fica `autorizada`, como depois do primeiro pagamento. */
async function assinar(conta: { cookie: string; workspace: string }): Promise<string> {
  await checkout(conta.cookie);
  const cob = await c.app.pagamentos!.cobrancaDe(conta.workspace);
  const gatewayId = cob!.gatewayId!;
  c.gateway.definirEstado(gatewayId, 'autorizada', new Date('2026-11-20T12:00:00.000Z'));
  c.gateway.registrarPagamento(
    gatewayId,
    {
      id: 'pg:900',
      pagamentoId: '900',
      resultado: 'aprovado',
      valorEmCentavos: cob!.valorEmCentavos,
      meio: 'cartao',
      ocorridoEm: c.relogio.agora,
    },
    '4455',
  );
  expect(
    (await avisar(c, { topico: 'subscription_authorized_payment', id: '4455' }))
      .statusCode,
  ).toBe(200);
  return gatewayId;
}

async function regrasComPreco(precoPorMembroEmCentavos: number): Promise<void> {
  await c.app.planos.definirRegras({
    diasDeTeste: 14,
    planoDoTeste: 'pecas',
    diasDeCarencia: 7,
    precoPorMembroEmCentavos,
  });
}

describe('estagiário cobrado à parte — checkout', () => {
  it('o checkout soma R$ 50,00 por estagiário ativo ao plano e diz isso ao gateway', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    await estagiario(titular.cookie, 'um@escritorio.test');
    await estagiario(titular.cookie, 'dois@escritorio.test');

    await checkout(titular.cookie);

    const pedido = c.gateway.pedidos.at(-1)!;
    expect(pedido.valorEmCentavos).toBe(PLANO + 2 * POR_ESTAGIARIO);
    expect(pedido.motivo).toMatch(/\+ 2 estagiários/);
    const cob = await c.app.pagamentos!.cobrancaDe(titular.workspace);
    expect(cob?.membrosCobrados).toBe(2);
    expect(cob?.precoPorMembroCobradoEmCentavos).toBe(POR_ESTAGIARIO);
  });

  it('sem estagiário, ou com preço zero no /admin, o checkout é só o plano', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const sem = await cadastrar(c, 'sem@escritorio.test');
    await checkout(sem.cookie);
    expect(c.gateway.pedidos.at(-1)!.valorEmCentavos).toBe(PLANO);
    expect(c.gateway.pedidos.at(-1)!.motivo).not.toMatch(/estagi/);

    await regrasComPreco(0);
    const gratis = await cadastrar(c, 'gratis@escritorio.test');
    await estagiario(gratis.cookie, 'tres@escritorio.test');
    await checkout(gratis.cookie);
    expect(c.gateway.pedidos.at(-1)!.valorEmCentavos).toBe(PLANO);
  });

  it('a conta vê o preço por estagiário e quantos estão no valor', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    await estagiario(titular.cookie, 'um@escritorio.test');
    await assinar(titular);

    const conta = await c.servidor.inject({
      method: 'GET',
      url: '/v1/assinatura',
      headers: { cookie: titular.cookie },
    });
    expect(json(conta).pagamento.equipe).toEqual({
      precoPorMembroEmCentavos: POR_ESTAGIARIO,
      membrosAtivos: 1,
      membrosCobrados: 1,
    });
    expect(json(conta).pagamento.recorrencia.membrosCobrados).toBe(1);

    const equipe = await c.servidor.inject({
      method: 'GET',
      url: '/v1/equipe',
      headers: { cookie: titular.cookie },
    });
    expect(json(equipe).cobranca).toEqual({
      precoPorMembroEmCentavos: POR_ESTAGIARIO,
      membrosCobrados: 1,
    });
  });
});

describe('estagiário cobrado à parte — cobrança desligada', () => {
  it('sem a cobrança ligada, a equipe funciona e a tela não recebe preço nenhum', async () => {
    c = montarCenarioDePagamento({ comPagamento: false, equipe: { habilitada: true } });
    const titular = await cadastrar(c, 'titular@escritorio.test');
    await estagiario(titular.cookie, 'um@escritorio.test');
    const r = await c.servidor.inject({
      method: 'GET',
      url: '/v1/equipe',
      headers: { cookie: titular.cookie },
    });
    expect(json(r).cobranca).toBeNull();
    expect(json(r).membros).toHaveLength(1);
  });
});

describe('estagiário cobrado à parte — a equipe muda depois de assinar', () => {
  it('estagiário que entra sobe a próxima cobrança; o que sai a desce. Sem proporcional', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    const gatewayId = await assinar(titular);
    expect(c.gateway.alteracoesDeValor).toEqual([]);

    const id = await estagiario(titular.cookie, 'um@escritorio.test');
    expect(c.gateway.alteracoesDeValor).toEqual([
      { id: gatewayId, valorEmCentavos: PLANO + POR_ESTAGIARIO },
    ]);
    expect((await c.app.pagamentos!.cobrancaDe(titular.workspace))?.valorEmCentavos).toBe(
      PLANO + POR_ESTAGIARIO,
    );

    await encerrar(titular.cookie, id);
    expect(c.gateway.alteracoesDeValor.at(-1)).toEqual({
      id: gatewayId,
      valorEmCentavos: PLANO,
    });
    const cob = await c.app.pagamentos!.cobrancaDe(titular.workspace);
    expect(cob?.valorEmCentavos).toBe(PLANO);
    expect(cob?.membrosCobrados ?? 0).toBe(0);

    const eventos = await c.app.pagamentos!.eventosDe(cob!.referencia);
    expect(eventos.filter((e) => e.tipo === 'valor_da_equipe_ajustado')).toHaveLength(2);
    // Nenhum pagamento novo foi criado pelo ajuste: só a próxima parcela muda.
    expect(c.gateway.pedidos).toHaveLength(1);
  });

  it('o preço do PLANO que mudou depois da assinatura não entra no ajuste: só a parte da equipe', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    const gatewayId = await assinar(titular);
    await precificar(c, 'pecas', 9990);

    await estagiario(titular.cookie, 'um@escritorio.test');
    expect(c.gateway.alteracoesDeValor.at(-1)).toEqual({
      id: gatewayId,
      valorEmCentavos: PLANO + POR_ESTAGIARIO,
    });
  });

  it('sem recorrência no cartão (teste grátis ou Pix), a equipe entra e sai sem chamar o gateway', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    const id = await estagiario(titular.cookie, 'um@escritorio.test');
    await encerrar(titular.cookie, id);
    expect(c.gateway.alteracoesDeValor).toEqual([]);
    expect(c.gateway.pedidos).toEqual([]);
  });

  it('o gateway fora do ar não impede o estagiário de entrar; a reconciliação acerta o valor depois', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    const gatewayId = await assinar(titular);

    c.gateway.falharAlteracoesDeValor = true;
    await estagiario(titular.cookie, 'um@escritorio.test');
    let cob = await c.app.pagamentos!.cobrancaDe(titular.workspace);
    expect(cob?.valorEmCentavos).toBe(PLANO);
    expect(cob?.membrosCobrados ?? 0).toBe(0);
    const falha = await c.app.pagamentos!.ultimaFalhaDoGateway();
    expect(falha?.operacao).toBe('alterarValorDaAssinatura');

    c.gateway.falharAlteracoesDeValor = false;
    const r = await c.app.pagamentos!.reconciliar();
    expect(r.corrigidas).toBeGreaterThanOrEqual(1);
    expect(c.gateway.alteracoesDeValor.at(-1)).toEqual({
      id: gatewayId,
      valorEmCentavos: PLANO + POR_ESTAGIARIO,
    });
    cob = await c.app.pagamentos!.cobrancaDe(titular.workspace);
    expect(cob?.membrosCobrados).toBe(1);
  });

  it('preço novo no /admin com a MESMA equipe não muda o valor de quem já assina (não é retroativo)', async () => {
    cenario();
    await precificar(c, 'pecas', PLANO);
    const titular = await cadastrar(c, 'titular@escritorio.test');
    await estagiario(titular.cookie, 'um@escritorio.test');
    await assinar(titular);

    await regrasComPreco(8000);
    await c.app.pagamentos!.reconciliar();
    expect(c.gateway.alteracoesDeValor).toEqual([]);
    expect((await c.app.pagamentos!.cobrancaDe(titular.workspace))?.valorEmCentavos).toBe(
      PLANO + POR_ESTAGIARIO,
    );

    // Quando a equipe muda, a equipe inteira passa ao preço de agora.
    await estagiario(titular.cookie, 'dois@escritorio.test');
    expect(c.gateway.alteracoesDeValor.at(-1)?.valorEmCentavos).toBe(PLANO + 2 * 8000);
  });
});
