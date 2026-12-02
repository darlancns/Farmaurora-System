import type { Processo } from "#shared/types/processo";
import { rotuloStatus, statusEfetivo } from "#shared/utils/compraNacional";
import { formatarDataBR, parseDataISO } from "#shared/utils/dataBrasilia";
import { nomeFornecedorCurto } from "./nomeFornecedorCurto";
import { ordenarPorPrevisaoEntrega } from "./ordenarPorPrevisao";
import { metaDoStatus } from "./processoStatus";

// Regras puras da aba "Nacional" da Lista do Follow-Up (ProcessoNacionalList.vue): a ordem das linhas e o que cada coluna mostra.
// Testadas em tests/unit/processoNacionalLista.spec.ts.

/** Entregue para o Nacional (statusEfetivo): só o status "entregue"; todo o resto é Em andamento. */
function entregueNoNacional(processo: Pick<Processo, "status" | "compra">): boolean {
  return statusEfetivo(processo.status, processo.compra) === "entregue";
}

/** "AAAA-MM-DD" da Data de entrega, só se for uma data que existe; senão null. */
function dataEntregaValida(processo: Pick<Processo, "datas">): string | null {
  const iso = (processo.datas.dataEntrega ?? "").trim();
  return parseDataISO(iso) ? iso : null;
}

/**
 * Ordem da aba Nacional (nova lista; a recebida não muda):
 *  1. os NÃO entregues primeiro, pela previsão de entrega crescente (a mesma leitura do texto livre da aba Entregues,
 *     ordenarPorPrevisaoEntrega); sem previsão interpretável, no fim deles;
 *  2. depois os entregues, do mais recente para o mais antigo pela Data de entrega; sem data (ou inválida), no fim.
 * Empate (mesma data, ou os dois sem data): a ordem recebida do servidor. `hoje` existe para testar (ano das previsões sem ano).
 */
export function ordenarListaNacional<T extends Pick<Processo, "status" | "compra" | "datas">>(
  lista: readonly T[],
  hoje: Date = new Date(),
): T[] {
  const andamento = ordenarPorPrevisaoEntrega(
    lista.filter((p) => !entregueNoNacional(p)),
    hoje,
  );
  const entregues = lista
    .map((item, indice) => ({ item, indice, data: dataEntregaValida(item) }))
    .filter((e) => entregueNoNacional(e.item))
    .sort((a, b) => {
      if (a.data === b.data) return a.indice - b.indice;
      if (a.data === null) return 1;
      if (b.data === null) return -1;
      return a.data < b.data ? 1 : -1; // mais recente primeiro
    })
    .map((e) => e.item);
  return [...andamento, ...entregues];
}

/** Texto da tela: o valor sem espaços nas pontas, ou "—" quando vazio. */
function ouTraco(valor: string | null | undefined): string {
  const texto = (valor ?? "").trim();
  return texto || "—";
}

export type ChaveColunaNacional = "consultor" | "responsavel" | "fornecedor" | "dataCompra" | "previsao" | "entrega";

export interface ColunaNacional {
  chave: ChaveColunaNacional;
  rotulo: string;
  valor: string;
  // Datas em fonte de código, como nas outras listas.
  mono: boolean;
}

/**
 * As 6 colunas depois do paciente e do status, nesta ordem. Fornecedor só com o nome (sem " - País"), como no painel. Data da
 * compra e previsão são texto livre e aparecem como estão gravadas (como nas outras listas); a Data de entrega ("AAAA-MM-DD")
 * aparece DD/MM/AAAA. Vazio = "—".
 */
export function colunasNacional(
  processo: Pick<Processo, "consultor" | "responsavelOperacional" | "fornecedor" | "datas">,
): ColunaNacional[] {
  return [
    { chave: "consultor", rotulo: "Consultor", valor: ouTraco(processo.consultor), mono: false },
    { chave: "responsavel", rotulo: "Responsável", valor: ouTraco(processo.responsavelOperacional), mono: false },
    { chave: "fornecedor", rotulo: "Fornecedor", valor: ouTraco(nomeFornecedorCurto(processo.fornecedor)), mono: false },
    { chave: "dataCompra", rotulo: "Data da compra", valor: ouTraco(processo.datas.dataCompraPO), mono: true },
    { chave: "previsao", rotulo: "Previsão", valor: ouTraco(processo.datas.previsaoEntrega), mono: true },
    { chave: "entrega", rotulo: "Entrega", valor: ouTraco(formatarDataBR((processo.datas.dataEntrega ?? "").trim())), mono: true },
  ];
}

/** Etiqueta de status da aba Nacional: "Em andamento" ou "Entregue" (rotuloStatus), com a cor dos badges de sempre. */
export function etiquetaStatusNacional(processo: Pick<Processo, "status" | "compra">): { rotulo: string; classe: string } {
  return {
    rotulo: rotuloStatus(processo.status, processo.compra),
    classe: metaDoStatus(statusEfetivo(processo.status, processo.compra)).badgeClass,
  };
}
