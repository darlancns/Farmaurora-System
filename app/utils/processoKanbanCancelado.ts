import type { Processo, StatusProcesso } from "#shared/types/processo";
import { ehNacional } from "#shared/utils/compraNacional";
import { ehCancelado } from "#shared/utils/cancelamento";
import {
  agruparPorColuna,
  colunaDoProcesso,
  COLUNAS_KANBAN,
  compararPorPasta,
  type ColunaKanban,
  type ProcessosPorColuna,
} from "./processoKanban";

// A 6ª coluna do Kanban do Follow-Up, "Cancelado" (sem Vue; testada em tests/unit/processoKanbanCancelado.spec.ts).
//
// Ela é uma coluna DE TELA: "cancelado" NÃO é um status do processo (o status fica como estava, ver shared/utils/cancelamento.ts).
// Por isso nada de processoKanban.ts muda: COLUNAS_KANBAN continua com as 5 colunas (e é a base dos destinos de "Mover para…" e do
// arrastar, então "cancelado" nunca é destino), e agruparPorColuna continua agrupando só pelos 5 status. Quem desenha o quadro usa
// COLUNAS_DO_QUADRO e agruparQuadro, daqui.

/** Id das colunas do quadro: os 5 status e a coluna de tela "cancelado". */
export type ColunaDoQuadro = StatusProcesso | "cancelado";

export interface ColunaDoQuadroInfo {
  // id estável (DOM e testes): kanban-coluna-<id>.
  id: string;
  status: ColunaDoQuadro;
  rotulo: string;
}

export const COLUNA_CANCELADO: ColunaDoQuadroInfo = { id: "cancelado", status: "cancelado", rotulo: "Cancelado" };

/** As 6 colunas do quadro, na ordem da tela: as 5 do fluxo e, depois delas, Cancelado. */
export const COLUNAS_DO_QUADRO: readonly ColunaDoQuadroInfo[] = [
  ...COLUNAS_KANBAN.map((c: ColunaKanban): ColunaDoQuadroInfo => ({ id: c.id, status: c.status, rotulo: c.rotulo })),
  COLUNA_CANCELADO,
];

/**
 * Em que coluna do quadro o processo aparece: "cancelado" se está cancelado (qualquer que seja o status guardado); senão a coluna
 * de sempre (colunaDoProcesso: o status, com o legado lido como o equivalente). Um cancelado NUNCA devolve uma das 5.
 */
export function colunaDoQuadro(processo: Pick<Processo, "status" | "cancelamento">): ColunaDoQuadro {
  return ehCancelado(processo) ? "cancelado" : colunaDoProcesso(processo);
}

/** Dica do cabeçalho da coluna (atributo title e descrição para leitor de tela): cancelar e reativar não se faz arrastando. */
export const DICA_COLUNA_CANCELADO = "Cancele e reative pela barra do processo";

/** Estado vazio de cada coluna do quadro. */
export function textoVazioDaColuna(coluna: ColunaDoQuadro): string {
  return coluna === "cancelado" ? "Nenhum processo cancelado." : "Nenhum processo";
}

/** Nome da coluna para leitor de tela: "Cancelado, 2 processos". */
export function rotuloDaColunaDoQuadro(rotulo: string, quantidade: number): string {
  return `${rotulo}, ${quantidade} ${quantidade === 1 ? "processo" : "processos"}`;
}

export type ProcessosDoQuadro = ProcessosPorColuna & { cancelado: Processo[] };

function instanteDoCancelamento(processo: Pick<Processo, "cancelamento">): number | null {
  const t = Date.parse(processo.cancelamento?.em ?? "");
  return Number.isNaN(t) ? null : t;
}

/** Cancelado: o cancelado há MENOS tempo em cima. Sem instante válido vai para o fim; empate: Pasta crescente e depois id. */
function compararCancelados(a: Processo, b: Processo): number {
  const ia = instanteDoCancelamento(a);
  const ib = instanteDoCancelamento(b);
  if (ia !== ib) {
    if (ia === null) return 1;
    if (ib === null) return -1;
    return ib - ia;
  }
  return compararPorPasta(a, b);
}

/**
 * Agrupa o quadro: as 5 colunas do fluxo (agruparPorColuna, com os processos NÃO cancelados — ficam exatamente como seriam sem os
 * cancelados) e a lista `cancelado`. A compra Nacional nunca entra no Kanban (cancelada ou não): sai de todas as 6 listas. A lista de
 * entrada não é alterada.
 */
export function agruparQuadro(processos: readonly Processo[]): ProcessosDoQuadro {
  const doQuadro = processos.filter((p) => !ehNacional(p));
  const cancelado = doQuadro.filter(ehCancelado).sort(compararCancelados);
  const grupos = agruparPorColuna(doQuadro.filter((p) => !ehCancelado(p)));
  return { ...grupos, cancelado };
}
