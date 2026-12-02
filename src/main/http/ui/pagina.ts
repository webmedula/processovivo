import { ESTILOS } from './estilos.js';
import { FAVICON_DATA_URI, LOGO_FUNDO_ESCURO } from './marca.js';
import { ESTILOS_PASTA } from './estilosPasta.js';
import { SCRIPT } from './script.js';
import { SCRIPT_PASTA } from './scriptPasta.js';
import { SCRIPT_PASTA_CALIBRACAO } from './scriptPastaCalibracao.js';
import { SCRIPT_PASTA_BAIXADAS } from './scriptPastaBaixadas.js';
import { ESTILOS_CALENDARIO, SCRIPT_CALENDARIO } from './calendario.js';
import { ESTILOS_ATUALIZACOES, SCRIPT_ATUALIZACOES } from './atualizacoes.js';
import { ESTILOS_PROVIDENCIA, SCRIPT_PROVIDENCIA } from './providencia.js';
import { ESTILOS_ANALISE_IA, SCRIPT_ANALISE_IA } from './analiseIA.js';
import { ESTILOS_POLEGARES, SCRIPT_POLEGARES } from './polegares.js';
import { ESTILOS_RESUMO_IA, SCRIPT_RESUMO_IA } from './resumoIA.js';
import { ESTILOS_ANALISE_PECA_IA, SCRIPT_ANALISE_PECA_IA } from './analisePecaIA.js';
import {
  ESTILOS_ANALISE_PROCESSO_IA,
  SCRIPT_ANALISE_PROCESSO_IA,
} from './analiseProcessoIA.js';
import { ESTILOS_DRIVE, SCRIPT_DRIVE } from './drive.js';
import { ESTILOS_CUSTOS, SCRIPT_CUSTOS } from './custos.js';
import { ESTILOS_CUSTOS_CLIENTE, SCRIPT_CUSTOS_CLIENTE } from './custosPorCliente.js';
import { ESTILOS_PAGAMENTO, SCRIPT_PAGAMENTO } from './pagamento.js';
import { SCRIPT_PLANO_ESCOLHIDO } from './planoEscolhido.js';
import { ESTILOS_LOGIN_GOOGLE, SCRIPT_LOGIN_GOOGLE } from './loginGoogle.js';
import { ESTILOS_VERIFICACAO, SCRIPT_VERIFICACAO } from './verificacao.js';
import { ESTILOS_MENU, SCRIPT_MENU } from './menuLateral.js';
import { ESTILOS_SEM_VERIFICACAO, SCRIPT_SEM_VERIFICACAO } from './semVerificacao.js';
import { ESTILOS_PARTES, SCRIPT_PARTES } from './partesDoProcesso.js';
import { SCRIPT_NAVEGACAO } from './navegacao.js';
import { SCRIPT_APLICATIVO } from './aplicativo.js';
import { ESTILOS_INSTALAR, SCRIPT_INSTALAR } from './instalarAplicativo.js';
import { ESTILOS_EQUIPE, SCRIPT_EQUIPE } from './equipe.js';

/**
 * Ícones da navegação: traço, sem preenchimento, na cor do texto
 * (`currentColor`), para herdarem o estado ativo sem CSS a mais. Inline pelo
 * mesmo motivo do resto da página — nada vem de fora.
 */
function icone(caminhos: string): string {
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${caminhos}</svg>`
  );
}

/**
 * Aplica o tema escolhido ANTES de o corpo ser pintado. No fim do <body>
 * (onde fica o resto do script) seria tarde: a página abriria no tema do
 * sistema e piscaria para o escolhido. Inline, não arquivo: nada vem de fora.
 */
export const SCRIPT_TEMA =
  "try{var t=localStorage.getItem('processovivo.tema');" +
  "if(t==='claro'||t==='escuro')document.documentElement.setAttribute('data-tema',t)}catch(e){}";

export const ICONES = {
  sino: icone(
    '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  ),
  pasta: icone(
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  ),
  calendario: icone(
    '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  ),
  custos: icone(
    '<circle cx="12" cy="12" r="9"/><path d="M14.8 9.2c-.5-.8-1.5-1.2-2.8-1.2-1.6 0-2.7.8-2.7 2s1 1.7 2.7 2c1.7.3 2.9.8 2.9 2.1 0 1.2-1.2 2-2.9 2-1.4 0-2.5-.5-3-1.4M12 6.5V8m0 8v1.5"/>',
  ),
  // Duas pessoas (v0.78.0): a aba Equipe, só do titular com a equipe ligada.
  equipe: icone(
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
  ),
  lupa: icone('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  olho: icone(
    '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  ),
  chave: icone(
    '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  ),
  pessoa: icone('<circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/>'),
  tema: icone(
    '<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  ),
  instalar: icone(
    '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 7v7"/><path d="m9 11 3 3 3-3"/><path d="M10.5 18.5h3"/>',
  ),
  sair: icone(
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  ),
} as const;

/**
 * Console web do Processo Vivo — servido pela própria API, na raiz.
 *
 * Sendo da MESMA ORIGEM da API, o `fetch` daqui manda `x-api-key` sozinho: sem
 * CORS, sem PowerShell, sem curl. Foi o que resolveu o problema de "abro a URL
 * e recebo NAO_AUTENTICADO" — navegador não manda header customizado, e do lado
 * de quem usa isso é indistinguível de "o sistema não funciona".
 *
 * Sem build, sem framework, sem recurso externo: três strings que o servidor
 * concatena. Nada para compilar e nada que quebre em deploy.
 *
 * ESCOPO: a chave de API identifica o assinante enquanto não existem contas de
 * usuário — cada chave é um espaço isolado, com seus próprios processos
 * acompanhados. Quando houver cadastro e login, a coluna `workspace` do banco
 * passa a apontar para o usuário e nada mais muda.
 */
export function paginaConsole(versao: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Processo Vivo</title>
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#0b192c">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="Processo Vivo">
<script>${SCRIPT_TEMA}</script>
<style>${ESTILOS}${ESTILOS_MENU}${ESTILOS_PASTA}${ESTILOS_CALENDARIO}${ESTILOS_ATUALIZACOES}${ESTILOS_PROVIDENCIA}${ESTILOS_POLEGARES}${ESTILOS_ANALISE_IA}${ESTILOS_RESUMO_IA}${ESTILOS_ANALISE_PECA_IA}${ESTILOS_ANALISE_PROCESSO_IA}${ESTILOS_DRIVE}${ESTILOS_CUSTOS}${ESTILOS_CUSTOS_CLIENTE}${ESTILOS_PAGAMENTO}${ESTILOS_VERIFICACAO}${ESTILOS_SEM_VERIFICACAO}${ESTILOS_LOGIN_GOOGLE}${ESTILOS_INSTALAR}${ESTILOS_EQUIPE}${ESTILOS_PARTES}</style>
</head>
<body>

<div class="app">
  <!--
    A lateral é o elemento escondido quando não há sessão, e o conteúdo fica
    FORA dela de propósito: a tela de entrada usa o mesmo #conteudo. Se os dois
    estivessem no mesmo bloco, esconder a navegação esconderia o login junto.
    A grade some para uma coluna sozinha quando a lateral não está lá.
  -->
  <div class="lateral oculto" id="lateral" role="complementary">
    <div class="marca" id="marca">${LOGO_FUNDO_ESCURO}</div>
    <nav class="nav">
      <button id="nav-novidades">${ICONES.sino}<span>Atualizações</span> <span class="bolha oculto" id="bolha"></span></button>
      <button id="nav-processos">${ICONES.pasta}<span>Meus processos</span> <span class="cont" id="cont-processos"></span></button>
      <button id="nav-calendario">${ICONES.calendario}<span>Calendário</span></button>
      <button id="nav-custos">${ICONES.custos}<span>Custos</span></button>
      <button id="nav-equipe" class="oculto">${ICONES.equipe}<span>Equipe</span></button>
      <button id="nav-buscar">${ICONES.lupa}<span>Buscar</span></button>
      <button id="nav-vigilancia">${ICONES.olho}<span>Vigilância</span></button>
      <button id="nav-credenciais">${ICONES.chave}<span>Meus acessos</span></button>
      <button id="nav-conta" class="oculto">${ICONES.pessoa}<span>Minha conta</span></button>
    </nav>
    <div class="lateral-pe">
      <button id="instalar-app" class="tema oculto" type="button">${ICONES.instalar}<span>Instalar aplicativo</span></button>
      <button id="tema" class="tema" type="button">${ICONES.tema}<span>Tema: automático</span></button>
      <div class="usuario">
        <span class="av" id="usuario-iniciais"></span>
        <span class="quem"><span class="nome" id="usuario-nome"></span><span class="plano" id="usuario-plano"></span></span>
        <button id="sair" title="Encerrar a sessão" aria-label="Sair">${ICONES.sair}</button>
      </div>
      <div class="versao">v${versao} &middot; <a href="/ready">estado das fontes</a></div>
    </div>
  </div>

  <main class="env" id="conteudo"></main>
</div>

<script>${SCRIPT}</script>
<script>${SCRIPT_MENU}</script>
<script>${SCRIPT_PASTA_CALIBRACAO}</script>
<script>${SCRIPT_PASTA_BAIXADAS}</script>
<script>${SCRIPT_PASTA}</script>
<script>${SCRIPT_CALENDARIO}</script>
<script>${SCRIPT_PROVIDENCIA}</script>
<script>${SCRIPT_VERIFICACAO}</script>
<script>${SCRIPT_SEM_VERIFICACAO}</script>
<script>${SCRIPT_PARTES}</script>
<script>${SCRIPT_POLEGARES}</script>
<script>${SCRIPT_ANALISE_IA}</script>
<script>${SCRIPT_RESUMO_IA}</script>
<script>${SCRIPT_ANALISE_PECA_IA}</script>
<script>${SCRIPT_ANALISE_PROCESSO_IA}</script>
<script>${SCRIPT_DRIVE}</script>
<script>${SCRIPT_CUSTOS}</script>
<script>${SCRIPT_CUSTOS_CLIENTE}</script>
<script>${SCRIPT_PAGAMENTO}</script>
<script>${SCRIPT_PLANO_ESCOLHIDO}</script>
<script>${SCRIPT_LOGIN_GOOGLE}</script>
<script>${SCRIPT_ATUALIZACOES}</script>
<script>${SCRIPT_NAVEGACAO}</script>
<script>${SCRIPT_APLICATIVO}</script>
<script>${SCRIPT_INSTALAR}</script>
<script>${SCRIPT_EQUIPE}</script>
</body>
</html>`;
}
