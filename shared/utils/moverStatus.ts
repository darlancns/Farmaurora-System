import type { StatusProcesso, TipoCompraProcesso } from "../types/processo";
import { rotuloStatus } from "./compraNacional";
import { formatarDiaMes, hojeBrasilia } from "./dataBrasilia";

// Texto e data da atualização gravada quando o processo muda de coluna no Kanban (POST /api/processos/:id/mover).
// Mesmo formato das atualizações automáticas do aviso "Chegou?" (shared/utils/avisoChegada.ts): `data` = DD/MM de
// hoje em Brasília e texto SEM nome de ninguém (a timeline, { data, texto }, nem tem campo de autor).

/**
 * "Status alterado de {rótulo antigo} para {rótulo novo} em DD/MM." — DD/MM de hoje em Brasília; ao ENTREGAR, a Data de entrega
 * confirmada (`dataISO`, "AAAA-MM-DD"), que pode não ser hoje. Os rótulos são os da compra (rotuloStatus): na Importação (ou sem
 * `compra`) os de sempre; no Nacional "Em andamento" e "Entregue".
 */
export function textoStatusAlterado(
  de: StatusProcesso,
  para: StatusProcesso,
  agora: Date = new Date(),
  dataISO?: string,
  compra?: TipoCompraProcesso | null,
): string {
  return `Status alterado de ${rotuloStatus(de, compra)} para ${rotuloStatus(para, compra)} em ${formatarDiaMes(
    dataISO || hojeBrasilia(agora),
  )}.`;
}

/** Campo `data` da atualização: DD/MM de hoje em Brasília (ou da Data de entrega, `dataISO`, ao entregar). */
export function dataDaAtualizacaoStatus(agora: Date = new Date(), dataISO?: string): string {
  return formatarDiaMes(dataISO || hojeBrasilia(agora));
}
