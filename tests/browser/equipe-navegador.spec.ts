/// <reference lib="dom" />
import AxeBuilder from 'axe-core';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CHROMIUM } from './ambiente.js';
import { esperarConsolePronto } from './console.js';
import { carregarConfig } from '../../src/infrastructure/config/env.js';
import { construirServidor } from '../../src/main/http/servidor.js';
import { NumeroCNJ } from '../../src/domain/entities/NumeroCNJ.js';
import { aplicacaoDeTeste } from '../helpers/aplicacao.js';
import { ProviderFalso, umProcesso } from '../helpers/fabricas.js';

/*
 * Equipe do escritório (v0.74.0) NUM NAVEGADOR: o titular convida e escolhe os processos na
 * aba "Equipe" (v0.78.0; até a 0.77.0 era um cartão em "Minha conta"); o estagiário abre o link, cria a senha e entra vendo só o que é dele, sem os
 * itens do menu que o servidor recusaria. Servidor e console reais, contas e números sintéticos.
 */
const sem = CHROMIUM === undefined;
const SENHA = 'uma-senha-boa-o-bastante';
const PROCESSO_A = '1234567-47.2023.8.26.0100';
const PROCESSO_B = '5818922-04.2026.8.09.0011';

interface AxeNaPagina {
  axe: {
    run(
      raiz: Element,
      o: object,
    ): Promise<{ violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> }>;
  };
}

describe.skipIf(sem)('Equipe do escritório, no navegador', { timeout: 120_000 }, () => {
  let browser: Browser;
  let servidor: FastifyInstance;
  let url = '';
  const contextos: BrowserContext[] = [];

  beforeAll(async () => {
    browser = await chromium.launch({
      executablePath: CHROMIUM as string,
      args: ['--no-sandbox'],
    });
  });
  afterAll(async () => {
    await browser?.close();
  });
  afterEach(async () => {
    for (const c of contextos.splice(0)) await c.close();
    await servidor?.close();
  });

  async function subir(): Promise<string> {
    const app = aplicacaoDeTeste(
      [
        new ProviderFalso({
          nome: 'falso',
          porNumero: async (n) => umProcesso({ numero: NumeroCNJ.criar(n) }),
        }),
      ],
      { equipe: { habilitada: true } },
    );
    const config = carregarConfig({
      PROCESSOVIVO_PROVIDER_CHAIN: 'mock-crawler-tjsp',
      LOG_LEVEL: 'silent',
      CACHE_ENABLED: 'false',
      COOKIE_SECURE: 'false',
      PROCESSOVIVO_API_KEYS: 'chave-de-teste-1234567890',
    } as NodeJS.ProcessEnv);
    servidor = construirServidor(app, config);
    await servidor.listen({ host: '127.0.0.1', port: 0 });
    const addr = servidor.server.address();
    url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    const conta = await servidor.inject({
      method: 'POST',
      url: '/v1/contas',
      payload: {
        nome: 'Advogada Titular',
        email: 'titular@escritorio.test',
        senha: SENHA,
      },
    });
    const bruto = conta.headers['set-cookie'];
    const cookie = String(Array.isArray(bruto) ? bruto[0] : bruto).split(';')[0] ?? '';
    for (const numero of [PROCESSO_A, PROCESSO_B]) {
      await servidor.inject({
        method: 'POST',
        url: '/v1/acompanhamentos',
        headers: { cookie },
        payload: { numero },
      });
    }
    return cookie;
  }

  async function pagina(
    cookie: string | undefined,
    largura = 1280,
    escuro = false,
  ): Promise<Page> {
    const ctx = await browser.newContext({
      viewport: { width: largura, height: 900 },
      colorScheme: escuro ? 'dark' : 'light',
    });
    contextos.push(ctx);
    if (cookie) {
      const [nome, valor] = cookie.split('=') as [string, string];
      await ctx.addCookies([{ name: nome, value: valor, url }]);
    }
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', (e) => {
      throw e;
    });
    return page;
  }

  async function axe(page: Page, seletor: string): Promise<string[]> {
    // O mouse que clicou fica em cima do botão redesenhado: o hover não é o estado em repouso.
    await page.mouse.move(0, 0);
    await page.addScriptTag({ content: AxeBuilder.source });
    const r = await page.evaluate(
      (q) =>
        (window as unknown as AxeNaPagina).axe.run(document.querySelector(q) as Element, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
        }),
      seletor,
    );
    return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`);
  }

  const sobreRodagem = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth > innerWidth);

  /** O titular convida pela tela e devolve o link que a tela mostrou. */
  async function convidarPelaTela(page: Page): Promise<string> {
    await page.goto(`${url}/#/equipe`);
    await esperarConsolePronto(page);
    await page.locator('#eq-email').fill('estagiario@escritorio.test');
    await page.locator('#eq-convidar').click();
    const link = await page.locator('#eq-link-txt').inputValue();
    expect(link).toContain('?convite=');
    return link;
  }

  it('titular convida, estagiário aceita e vê só o processo escolhido', async () => {
    const cookie = await subir();
    const titular = await pagina(cookie);
    const link = await convidarPelaTela(titular);
    expect(await titular.locator('#eq-cartao').innerText()).toContain(
      'estagiario@escritorio.test',
    );

    // O estagiário abre o link: o token sai da barra e a tela de aceite aparece.
    const est = await pagina(undefined);
    await est.goto(link.replace(/^https?:\/\/[^/]+/, url));
    await est.locator('#eq-c-nome').waitFor();
    expect(est.url()).not.toContain('convite=');
    await est.locator('#eq-c-nome').fill('Estagiário Um');
    await est.locator('#eq-c-senha').fill(SENHA);
    await est.locator('#eq-c-aceitar').click();
    await est.waitForFunction(() => !document.getElementById('eq-convite'));
    await esperarConsolePronto(est);

    // O titular escolhe o processo A.
    await titular.reload();
    await esperarConsolePronto(titular);
    await titular.locator('[data-eq="processos"]').click();
    await titular.locator('#eq-lista input').first().waitFor();
    const caixas = titular.locator('#eq-lista input');
    expect(await caixas.count()).toBe(2);
    await titular
      .locator(`#eq-lista input[value="${PROCESSO_A.replace(/\D/g, '')}"]`)
      .check();
    await titular.locator('#eq-salvar').click();
    await titular.waitForFunction(() =>
      (document.getElementById('eq-cartao')?.textContent ?? '').includes('1 processo'),
    );

    // O estagiário recarrega: modo estagiário, faixa, só o processo A.
    await est.goto(`${url}/#/processos`);
    await esperarConsolePronto(est);
    await est.waitForFunction(() =>
      document.documentElement.classList.contains('pv-membro'),
    );
    await est.locator('#eq-faixa').waitFor();
    expect(await est.locator('#eq-faixa').innerText()).toContain('Advogada Titular');
    for (const id of [
      '#nav-custos',
      '#nav-calendario',
      '#nav-credenciais',
      '#nav-buscar',
    ]) {
      expect(await est.locator(id).isVisible(), id).toBe(false);
    }
    await est.waitForFunction(
      (a) => (document.getElementById('conteudo')?.textContent ?? '').includes(a),
      PROCESSO_A,
    );
    expect(await est.locator('#conteudo').innerText()).not.toContain(PROCESSO_B);
  });

  it('aba Equipe: item no menu do titular, atalho em Minha conta e nada disso para o estagiário', async () => {
    const cookie = await subir();
    const titular = await pagina(cookie);
    await titular.goto(`${url}/#/processos`);
    await esperarConsolePronto(titular);
    const item = titular.locator('#nav-equipe');
    await item.waitFor({ state: 'visible' });
    await item.click();
    await titular.locator('#eq-email').waitFor();
    expect(new URL(titular.url()).hash).toBe('#/equipe');
    expect(await titular.title()).toContain('Equipe');
    expect(await item.getAttribute('class')).toContain('ativo');
    expect(await axe(titular, '#conteudo')).toEqual([]);

    // Minha conta tem só o atalho, que leva à aba.
    await titular.goto(`${url}/#/conta`);
    await esperarConsolePronto(titular);
    await titular.locator('#eq-ir').waitFor();
    expect(await titular.locator('#eq-email').count()).toBe(0);
    await titular.locator('#eq-ir').click();
    await titular.locator('#eq-email').waitFor();
    expect(new URL(titular.url()).hash).toBe('#/equipe');

    // F5 na aba volta à aba.
    await titular.reload();
    await esperarConsolePronto(titular);
    await titular.locator('#eq-email').waitFor();

    // O estagiário não vê o item e, pelo endereço, lê a frase fixa.
    const link = await convidarPelaTela(titular);
    const est = await pagina(undefined);
    await est.goto(link.replace(/^https?:\/\/[^/]+/, url));
    await est.locator('#eq-c-nome').waitFor();
    await est.locator('#eq-c-nome').fill('Estagiário Um');
    await est.locator('#eq-c-senha').fill(SENHA);
    await est.locator('#eq-c-aceitar').click();
    await est.waitForFunction(() => !document.getElementById('eq-convite'));
    await esperarConsolePronto(est);
    await est.waitForFunction(() =>
      document.documentElement.classList.contains('pv-membro'),
    );
    expect(await est.locator('#nav-equipe').isVisible()).toBe(false);
    await est.goto(`${url}/#/equipe`);
    await esperarConsolePronto(est);
    await est.waitForFunction(() =>
      (document.getElementById('eq-cartao')?.textContent ?? '').includes(
        'não está disponível',
      ),
    );
    expect(await est.locator('#eq-email').count()).toBe(0);
  });

  it('acessibilidade e largura: tela de aceite e cartão da equipe, claro e escuro', async () => {
    const cookie = await subir();
    for (const escuro of [false, true]) {
      for (const largura of [390, 1280]) {
        const titular = await pagina(cookie, largura, escuro);
        const link = await convidarPelaTela(titular);
        expect(await axe(titular, '#eq-cartao'), `cartão ${largura} ${escuro}`).toEqual(
          [],
        );
        expect(await sobreRodagem(titular)).toBe(false);

        const est = await pagina(undefined, largura, escuro);
        await est.goto(link.replace(/^https?:\/\/[^/]+/, url));
        await est.locator('#eq-c-nome').waitFor();
        expect(await axe(est, '#eq-convite'), `aceite ${largura} ${escuro}`).toEqual([]);
        expect(await sobreRodagem(est)).toBe(false);
      }
    }
  });

  it('áreas: o titular libera Calendário e Custos e o menu do estagiário passa a mostrá-los', async () => {
    const cookie = await subir();
    const titular = await pagina(cookie);
    const link = await convidarPelaTela(titular);
    const est = await pagina(undefined);
    await est.goto(link.replace(/^https?:\/\/[^/]+/, url));
    await est.locator('#eq-c-nome').waitFor();
    await est.locator('#eq-c-nome').fill('Estagiário Um');
    await est.locator('#eq-c-senha').fill(SENHA);
    await est.locator('#eq-c-aceitar').click();
    await est.waitForFunction(() => !document.getElementById('eq-convite'));
    await esperarConsolePronto(est);
    await est.waitForFunction(() =>
      document.documentElement.classList.contains('pv-membro'),
    );
    expect(await est.locator('#nav-calendario').isVisible()).toBe(false);
    expect(await est.locator('#nav-custos').isVisible()).toBe(false);

    await titular.reload();
    await esperarConsolePronto(titular);
    const caixa = titular.locator('[data-eq-area="calendario"]');
    await caixa.waitFor();
    expect(await caixa.isChecked()).toBe(false);
    await caixa.check();
    await titular.waitForFunction(() =>
      (document.getElementById('eq-aviso')?.textContent ?? '').includes(
        'Liberado: Calendário',
      ),
    );
    await titular.locator('[data-eq-area="custos"]').check();
    await titular.waitForFunction(() =>
      (document.getElementById('eq-aviso')?.textContent ?? '').includes(
        'Liberado: Custos',
      ),
    );
    expect(await axe(titular, '#eq-cartao')).toEqual([]);
    expect(await sobreRodagem(titular)).toBe(false);

    // Persistiu: recarregando, as duas continuam marcadas e a terceira não.
    await titular.reload();
    await esperarConsolePronto(titular);
    await titular.locator('[data-eq-area="custos"]').waitFor();
    expect(await titular.locator('[data-eq-area="calendario"]').isChecked()).toBe(true);
    expect(await titular.locator('[data-eq-area="custos"]').isChecked()).toBe(true);
    expect(await titular.locator('[data-eq-area="assinatura"]').isChecked()).toBe(false);

    // As caixas no celular e no escuro: contraste, nome acessível e sem rolagem lateral.
    const celular = await pagina(cookie, 390, true);
    await celular.goto(`${url}/#/equipe`);
    await esperarConsolePronto(celular);
    await celular.locator('[data-eq-area="custos"]').waitFor();
    expect(await axe(celular, '#eq-cartao')).toEqual([]);
    expect(await sobreRodagem(celular)).toBe(false);

    await est.reload();
    await esperarConsolePronto(est);
    await est.waitForFunction(() =>
      document.documentElement.classList.contains('pv-area-custos'),
    );
    expect(await est.locator('#nav-calendario').isVisible()).toBe(true);
    expect(await est.locator('#nav-custos').isVisible()).toBe(true);
    expect(await est.locator('#nav-credenciais').isVisible()).toBe(false);

    // O calendário abre sem o botão do feed (que mostraria o escritório inteiro).
    await est.goto(`${url}/#/calendario`);
    await esperarConsolePronto(est);
    await est.waitForFunction(() => !!document.getElementById('cal-assinar'));
    expect(await est.locator('#cal-assinar').isVisible()).toBe(false);
  });

  it('link inválido diz que o convite não vale mais', async () => {
    await subir();
    const est = await pagina(undefined);
    await est.goto(`${url}/?convite=${'x'.repeat(43)}`);
    await est.locator('#eq-convite-sair').waitFor();
    expect(await est.locator('#eq-convite').innerText()).toContain('não vale mais');
  });
});
