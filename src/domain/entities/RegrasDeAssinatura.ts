import { RegrasDeAssinaturaInvalidasError } from '../errors/index.js';
import { DIAS_DE_CARENCIA_PADRAO, DIAS_DE_TESTE } from './Assinatura.js';
import {
  descricaoDoRecurso,
  recursoCobradoPorUso,
  recursoImplementado,
} from './Plano.js';
import type { CodigoPlano, Plano } from './Plano.js';

/**
 * As regras que valem para TODA assinatura, e que o operador ajusta pelo
 * painel: quanto dura o teste, qual plano o teste libera e quantos dias de
 * carência depois do vencimento.
 *
 * **Nenhuma delas é retroativa, e isso é deliberado.** Teste mais curto vale
 * para quem se cadastrar depois da mudança — encurtar o teste de quem já está
 * testando seria mudar o trato no meio. Carência nova vale a partir da
 * próxima liberação de cada assinatura — a carência é gravada nela na hora em
 * que é liberada, como sempre foi.
 */
export interface RegrasDeAssinatura {
  readonly diasDeTeste: number;
  readonly planoDoTeste: CodigoPlano;
  readonly diasDeCarencia: number;
  /**
   * Quanto cada estagiário ATIVO da equipe acrescenta, por mês, à cobrança do escritório (v0.77.0).
   * Centavos inteiros; 0 = a equipe não é cobrada. Também não é retroativo: vale para o próximo
   * checkout e para o próximo ajuste da recorrência (quando a equipe muda).
   */
  readonly precoPorMembroEmCentavos: number;
}

/** R$ 50,00 por estagiário por mês: decisão do dono (29/11/2026), editável no /admin. */
export const PRECO_POR_MEMBRO_PADRAO_CENTAVOS = 5000;
/** Teto de digitação, não de negócio: um zero a mais vira R$ 500,00, dois zeros são recusados. */
export const PRECO_POR_MEMBRO_MAXIMO_CENTAVOS = 100_000;

/**
 * O que valia antes de as regras serem editáveis — e o que vale enquanto
 * ninguém mudar nada. O teste libera `pecas` de propósito: um teste que só dá
 * acompanhamento mostra ao advogado exatamente o que o concorrente também faz,
 * e ele decide não assinar por uma razão que não é verdadeira.
 */
export const REGRAS_PADRAO: RegrasDeAssinatura = Object.freeze({
  diasDeTeste: DIAS_DE_TESTE,
  planoDoTeste: 'pecas',
  diasDeCarencia: DIAS_DE_CARENCIA_PADRAO,
  precoPorMembroEmCentavos: PRECO_POR_MEMBRO_PADRAO_CENTAVOS,
});

export function validarRegras(
  regras: RegrasDeAssinatura,
  planos: readonly Plano[],
): void {
  if (
    !Number.isInteger(regras.diasDeTeste) ||
    regras.diasDeTeste < 1 ||
    regras.diasDeTeste > 90
  ) {
    throw new RegrasDeAssinaturaInvalidasError('O teste precisa durar de 1 a 90 dias.');
  }
  if (
    !Number.isInteger(regras.diasDeCarencia) ||
    regras.diasDeCarencia < 0 ||
    regras.diasDeCarencia > 60
  ) {
    throw new RegrasDeAssinaturaInvalidasError('A carência precisa ser de 0 a 60 dias.');
  }
  if (
    !Number.isInteger(regras.precoPorMembroEmCentavos) ||
    regras.precoPorMembroEmCentavos < 0 ||
    regras.precoPorMembroEmCentavos > PRECO_POR_MEMBRO_MAXIMO_CENTAVOS
  ) {
    throw new RegrasDeAssinaturaInvalidasError(
      'O preço por estagiário precisa ser de R$ 0,00 a R$ 1.000,00 por mês.',
    );
  }

  const plano = planos.find((p) => p.codigo === regras.planoDoTeste);
  if (!plano) {
    throw new RegrasDeAssinaturaInvalidasError(
      `O plano do teste ("${regras.planoDoTeste}") não existe.`,
    );
  }
  // Mesma trava de `validarPlano` para venda, aplicada ao teste: dar de
  // presente um recurso que não funciona é prometer o que não se entrega,
  // tanto quanto vendê-lo.
  const ausentes = plano.recursos.filter((r) => !recursoImplementado(r));
  if (ausentes.length > 0) {
    throw new RegrasDeAssinaturaInvalidasError(
      `O plano ${plano.nome} inclui ${ausentes.map((r) => descricaoDoRecurso(r).frase).join(', ')}, ` +
        'que ainda não existe no sistema — não pode ser o plano do teste.',
    );
  }
  // v0.50.0 (decisão do dono): o teste grátis não dá recurso que custa a cada uso — a análise
  // por IA é paga a terceiro por chamada, e o teste é de quem ainda não pagou nada.
  const cobrados = plano.recursos.filter(recursoCobradoPorUso);
  if (cobrados.length > 0) {
    throw new RegrasDeAssinaturaInvalidasError(
      `O plano ${plano.nome} inclui ${cobrados.map((r) => descricaoDoRecurso(r).frase).join(', ')}, ` +
        'que custa a cada uso — não pode ser o plano do teste.',
    );
  }
}
