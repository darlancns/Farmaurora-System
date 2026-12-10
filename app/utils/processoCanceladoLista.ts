import type { Processo } from "#shared/types/processo";
import { dataBrasiliaDe, formatarDiaMes } from "#shared/utils/dataBrasilia";
import { pastaLimpa } from "#shared/utils/rotuloPasta";
import { nomeFornecedorCurto } from "./nomeFornecedorCurto";

// Regras puras da aba "Cancelados" da Lista do Follow-Up (ProcessoCanceladoList.vue): o que cada coluna mostra. A ORDEM das
// linhas é de ordenarCancelados (processoListas.ts). Testadas em tests/unit/processoCanceladoLista.spec.ts.

/** Texto da tela: o valor sem espaços nas pontas, ou "—" quando vazio. */
function ouTraco(valor: string | null | undefined): string {
  const texto = (valor ?? "").trim();
  return texto || "—";
}

/**
 * "DD/MM" do dia do cancelamento em Brasília (America/Sao_Paulo), nunca o do navegador: um cancelamento às 22h de Brasília
 * (já "amanhã" em UTC) continua no dia de Brasília. "" quando o processo não tem data de cancelamento válida.
 */
export function diaDoCancelamento(processo: Pick<Processo, "cancelamento">): string {
  const em = processo.cancelamento?.em;
  if (typeof em !== "string" || Number.isNaN(Date.parse(em))) return "";
  return formatarDiaMes(dataBrasiliaDe(em));
}

/** "Cancelado em DD/MM" (ou só "Cancelado" se a data não puder ser lida). */
export function textoCanceladoEm(processo: Pick<Processo, "cancelamento">): string {
  const dia = diaDoCancelamento(processo);
  return dia ? `Cancelado em ${dia}` : "Cancelado";
}

/** O motivo do cancelamento sem espaços nas pontas; "" quando não há (a coluna fica vazia, sem traço). */
export function motivoDoCancelamento(processo: Pick<Processo, "cancelamento">): string {
  return (processo.cancelamento?.motivo ?? "").trim();
}

/** "Pasta · PO" só com o que existir; "—" quando nenhum dos dois existe. */
export function pastaEPo(processo: Pick<Processo, "pasta" | "numeroPo">): string {
  const pasta = pastaLimpa(processo.pasta);
  const po = (processo.numeroPo ?? "").trim();
  return [pasta, po].filter(Boolean).join(" · ") || "—";
}

export type ChaveColunaCancelado = "pastaPo" | "consultor" | "responsavel" | "fornecedor";

export interface ColunaCancelado {
  chave: ChaveColunaCancelado;
  rotulo: string;
  valor: string;
  // Pasta e PO em fonte de código, como nas outras listas.
  mono: boolean;
}

/** As 4 colunas de texto depois do paciente, nesta ordem. Fornecedor só com o nome (sem " - País"), como no painel. Vazio = "—". */
export function colunasCancelado(
  processo: Pick<Processo, "pasta" | "numeroPo" | "consultor" | "responsavelOperacional" | "fornecedor">,
): ColunaCancelado[] {
  return [
    { chave: "pastaPo", rotulo: "Pasta · PO", valor: pastaEPo(processo), mono: true },
    { chave: "consultor", rotulo: "Consultor", valor: ouTraco(processo.consultor), mono: false },
    { chave: "responsavel", rotulo: "Responsável", valor: ouTraco(processo.responsavelOperacional), mono: false },
    { chave: "fornecedor", rotulo: "Fornecedor", valor: ouTraco(nomeFornecedorCurto(processo.fornecedor)), mono: false },
  ];
}
