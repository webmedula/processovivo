#!/usr/bin/env node
/**
 * Sonda do webservice PÚBLICO do Projudi/TJGO (v1.0.0) — SOMENTE LEITURA, para medir se vale usar o
 * "Acesso Automatizado por Sistemas Externos" do TJGO (ServicosPublicos) como fonte. NÃO é recurso para clientes.
 *
 * No Console do serviço (a imagem já traz `dist/` e `scripts/`):
 *
 *   node scripts/sonda-projudi-publico.mjs                 # 10 processos do TJGO, 3 s entre chamadas
 *   node scripts/sonda-projudi-publico.mjs --limite=20
 *
 * Lê o banco só para leitura (PROCESSOVIVO_DB_PATH), não grava nada, não usa senha de ninguém, uma chamada por
 * vez, sem repetição, e para na primeira recusa do Projudi. A saída é só número: nenhum número de processo,
 * nome ou texto de movimentação aparece.
 *
 * Toda a lógica está em src/main/sonda/ (testada); este arquivo só liga o terminal. Requer `npm run build`
 * fora da imagem do serviço.
 */
const { executarComandoSondaProjudiPublico } =
  await import('../dist/main/sonda/comandoSondaProjudiPublico.js').catch(() => {
    console.error(
      'Não encontrei dist/. Rode `npm run build` antes (a imagem do serviço já o traz).',
    );
    process.exit(1);
  });

const codigo = await executarComandoSondaProjudiPublico({
  argv: process.argv.slice(2),
  caminhoBanco: process.env.PROCESSOVIVO_DB_PATH ?? './dados/processovivo.db',
  saida: (linha) => console.log(linha),
  aviso: (linha) => console.error(linha),
});
process.exit(codigo);
