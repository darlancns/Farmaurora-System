import type { Processo } from "#shared/types/processo";
import { ehNacional } from "#shared/utils/compraNacional";
import { pastaLimpa } from "#shared/utils/rotuloPasta";

// "Compra nacional" na tela: a ÚNICA regra e o ÚNICO rótulo, usados pelo card do Kanban, pelo painel, pelo detalhe, pelas linhas
// da Lista e de Entregues e pela busca. Só a compra Nacional aparece: Importação não mostra nada. Não tem relação com o
// fornecedor "Nacional" nem com a Transportadora nacional. Funções puras, testadas em tests/unit/processoCompra.spec.ts.

export const ROTULO_COMPRA_NACIONAL = "Compra nacional";

/**
 * É compra nacional? A regra é UMA só, a de shared/utils/compraNacional.ts (ehNacional): só `compra === "nacional"`; sem o
 * campo, null ou valor desconhecido é importação.
 */
export function ehCompraNacional(processo: Pick<Processo, "compra">): boolean {
  return ehNacional(processo);
}

/** "Compra nacional" ou "" (Importação). */
export function rotuloCompraNacional(processo: Pick<Processo, "compra">): string {
  return ehCompraNacional(processo) ? ROTULO_COMPRA_NACIONAL : "";
}

/**
 * `title` do topo do card de uma compra nacional, que esconde a pasta e o PO: "Compra nacional · Pasta X · PO Y", só com o que
 * existir. O PO gravado já começa com "PO" (PO26-10-0471) e entra como está; um valor antigo sem o prefixo ganha "PO ".
 * "" quando não é compra nacional.
 */
export function tituloCompraNacional(processo: Pick<Processo, "compra" | "pasta" | "numeroPo">): string {
  if (!ehCompraNacional(processo)) return "";
  const pasta = pastaLimpa(processo.pasta);
  const po = typeof processo.numeroPo === "string" ? processo.numeroPo.trim() : "";
  return [ROTULO_COMPRA_NACIONAL, pasta ? `Pasta ${pasta}` : "", po && !/^po/i.test(po) ? `PO ${po}` : po]
    .filter(Boolean)
    .join(" · ");
}
