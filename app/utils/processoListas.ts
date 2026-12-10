import type { Processo, StatusProcesso } from "#shared/types/processo";
import { ehCancelado } from "#shared/utils/cancelamento";
import { cotacaoAsd } from "#shared/utils/cotacaoAsd";
import { ehNacional } from "#shared/utils/compraNacional";

// Regras de lista de /processos extraídas de app/pages/processos.vue (puras,
// testáveis em tests/unit/statusProcesso.spec.ts).

/** Filtro de status da toolbar: "" = todos. */
export function filtrarPorStatus(processos: Processo[], status: StatusProcesso | ""): Processo[] {
  return status ? processos.filter((p) => p.status === status) : processos;
}

/** Abas: "Entregues" = status 'entregue'; "Em andamento" = os outros 4 status. */
export function separarAbas(processos: Processo[]): { andamento: Processo[]; entregues: Processo[] } {
  return {
    andamento: processos.filter((p) => p.status !== "entregue"),
    entregues: processos.filter((p) => p.status === "entregue"),
  };
}

/**
 * Ordem da aba Cancelados: o cancelado há menos tempo primeiro (`cancelamento.em`, do mais recente para o mais antigo). Empate:
 * Pasta crescente (números dentro do texto valem como número: "2026 - 9" vem antes de "2026 - 10"; pasta vazia no fim) e, por
 * último, o id. Devolve uma lista nova; a recebida não muda.
 */
export function ordenarCancelados<T extends Pick<Processo, "id" | "pasta" | "cancelamento">>(lista: readonly T[]): T[] {
  const instante = (p: T): number => {
    const t = Date.parse(p.cancelamento?.em ?? "");
    return Number.isNaN(t) ? 0 : t;
  };
  const pasta = (p: T): string => (p.pasta ?? "").trim();
  return [...lista].sort((a, b) => {
    const porData = instante(b) - instante(a);
    if (porData !== 0) return porData;
    const pa = pasta(a);
    const pb = pasta(b);
    if (pa !== pb) {
      if (pa === "") return 1;
      if (pb === "") return -1;
      const porPasta = pa.localeCompare(pb, "pt-BR", { numeric: true });
      if (porPasta !== 0) return porPasta;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Abas da Lista, com "cancelado primeiro": "Cancelados" = TODO processo cancelado (Importação ou Nacional, qualquer status),
 * em ordenarCancelados. Os não cancelados seguem como antes: "Nacional" = os Nacional (em andamento e entregues); "Em andamento" e
 * "Entregues" = só os de Importação, separados como em separarAbas. Nenhum processo aparece em duas abas, e o cancelado nunca
 * aparece em Em andamento, Entregues nem Nacional.
 */
export function separarListasComNacional(processos: Processo[]): {
  andamento: Processo[];
  entregues: Processo[];
  nacional: Processo[];
  cancelados: Processo[];
} {
  const cancelados = ordenarCancelados(processos.filter((p) => ehCancelado(p)));
  const ativos = processos.filter((p) => !ehCancelado(p));
  const nacional = ativos.filter((p) => ehNacional(p));
  const importacao = ativos.filter((p) => !ehNacional(p));
  return { ...separarAbas(importacao), nacional, cancelados };
}

/** Filtro "Cotações" da toolbar: "" = todos; "asd" = só os processos sem a cotação da transportadora (shared/utils/cotacaoAsd). */
export type FiltroCotacao = "" | "asd";

export function filtrarPorCotacao(processos: Processo[], filtro: FiltroCotacao): Processo[] {
  return filtro === "asd" ? processos.filter(cotacaoAsd) : processos;
}

/** Filtro "Mandado de Segurança" da toolbar: "" = todos; "com_ms" = só os processos com "MS Anexado em" preenchido. */
export type FiltroMandado = "" | "com_ms";

/** O processo tem "MS Anexado em" (data em que o despachante anexou o Mandado de Segurança)? */
function temMsAnexado(processo: Pick<Processo, "datas">): boolean {
  return Boolean(processo.datas.msAnexadoEm?.trim());
}

export function filtrarPorMandado(processos: Processo[], filtro: FiltroMandado): Processo[] {
  return filtro === "com_ms" ? processos.filter(temMsAnexado) : processos;
}

/** Há ao menos um processo com MS anexado? O filtro "Mandado de Segurança" só aparece nesse caso. */
export function haProcessoComMs(processos: readonly Pick<Processo, "datas">[]): boolean {
  return processos.some(temMsAnexado);
}
