import { normalizarStatusProcesso, STATUS_PROCESSO_LABELS } from "../constants/processos";
import type { ProcessoDatas, TipoCompraProcesso } from "../types/processo";

// Regras puras da compra NACIONAL do Follow-Up (sem Vue, sem rede), para o app e o servidor. Testadas em
// tests/unit/compraNacional.spec.ts e tests/unit/processoFormNacional.spec.ts.
//
// O Nacional (compra feita no Brasil) tem tratamento próprio: fica só na aba "Nacional" da Lista, não tem o bloco "Envio e
// desembaraço" no formulário, tem 3 datas e só 2 status (Em andamento e Entregue). Os valores de Importação que um processo
// já tinha ao virar Nacional NÃO são apagados do banco: as telas e as regras é que passam a enxergá-lo "sem Envio"
// (envioEfetivo) e com o status do Nacional (statusEfetivo).
//
// Não confundir com o fornecedor "Nacional" (FORNECEDOR_NACIONAL) nem com a Transportadora nacional.

const COMPRA_NACIONAL: TipoCompraProcesso = "nacional";

/** O valor de compra é Nacional? Ausente, null ou qualquer outro valor = Importação (como no resto do projeto). */
function compraEhNacional(compra: TipoCompraProcesso | null | undefined): boolean {
  return compra === COMPRA_NACIONAL;
}

/**
 * O processo é compra Nacional? Verdadeiro SÓ com `compra === "nacional"`. Sem o campo (fixture, linha antiga), null ou valor
 * desconhecido é Importação: nunca compare `!== "importacao"`.
 */
export function ehNacional(processo: { compra?: TipoCompraProcesso | null } | null | undefined): boolean {
  return compraEhNacional(processo?.compra);
}

/**
 * O Envio que as regras devem enxergar: o `modalEnvio` do processo, como veio, na Importação; `undefined` (= "sem Envio") no
 * Nacional, mesmo que o banco ainda guarde um Envio de quando o processo era Importação. `undefined` é o valor que um Processo
 * sem Envio tem (o mapper só preenche modalEnvio quando a coluna não é NULL), e as regras de Envio já tratam undefined, null e
 * "" do mesmo jeito: precisaDespachanteTransportadora → true (mostra Despachante/Transportadora), controleDirDoModal → null
 * (sem DIR), ciasAereasDoModal → [].
 */
export function envioEfetivo(processo: {
  compra?: TipoCompraProcesso | null;
  modalEnvio?: string | null;
}): string | null | undefined {
  return ehNacional(processo) ? undefined : processo.modalEnvio;
}

// ── Status do Nacional ────────────────────────────────────────────────────────────────────────────────────
// SÓ 2: "Em andamento" (gravado como elaboracao_fornecedores, o valor de "Na origem") e "Entregue". Desembaraço, Liberado e
// Em trânsito não existem para o Nacional; qualquer status que não seja Entregue é lido como Em andamento.

export type StatusNacional = "elaboracao_fornecedores" | "entregue";

export interface OpcaoStatusNacional {
  valor: StatusNacional;
  rotulo: string;
}

export const STATUS_NACIONAL: readonly OpcaoStatusNacional[] = [
  { valor: "elaboracao_fornecedores", rotulo: "Em andamento" },
  { valor: "entregue", rotulo: "Entregue" },
];

/**
 * O status como a tela deve enxergá-lo. Importação: o status como veio (nada muda). Nacional: "entregue" se for Entregue;
 * qualquer outro valor (Em trânsito, Desembaraço, Liberado e os legados aguardando_inicio, liberado_parcial, outro) vira
 * "elaboracao_fornecedores" (Em andamento).
 */
export function statusEfetivo<T extends string>(
  status: T,
  compra: TipoCompraProcesso | null | undefined,
): T | StatusNacional {
  if (!compraEhNacional(compra)) return status;
  return status === "entregue" ? "entregue" : "elaboracao_fornecedores";
}

/**
 * Rótulo do status. Nacional: "Em andamento" ou "Entregue" (STATUS_NACIONAL). Importação: os rótulos de sempre
 * (STATUS_PROCESSO_LABELS), com o legado lido como o equivalente, igual ao badge da Lista (metaDoStatus).
 */
export function rotuloStatus(status: string, compra: TipoCompraProcesso | null | undefined): string {
  if (compraEhNacional(compra)) {
    const efetivo = statusEfetivo(status, compra);
    return STATUS_NACIONAL.find((s) => s.valor === efetivo)!.rotulo;
  }
  return STATUS_PROCESSO_LABELS[normalizarStatusProcesso(status)];
}

// ── Datas do Nacional ─────────────────────────────────────────────────────────────────────────────────────
// As 3 datas do formulário do Nacional, NESTA ordem (a do DOM e do Tab). Os ids são os mesmos campos de sempre do
// ProcessoFormDatas.vue (pf-data-po, pf-previsao, pf-data-entrega); só o rótulo muda no Nacional. `campo` é a chave em
// ProcessoDatas, para a tela ligar cada id ao valor sem procurar.

export interface DataDoNacional {
  id: "pf-data-po" | "pf-previsao" | "pf-data-entrega";
  campo: keyof ProcessoDatas;
  rotulo: string;
}

export function datasDoNacional(): DataDoNacional[] {
  return [
    { id: "pf-data-po", campo: "dataCompraPO", rotulo: "Data da compra" },
    { id: "pf-previsao", campo: "previsaoEntrega", rotulo: "Previsão de entrega" },
    { id: "pf-data-entrega", campo: "dataEntrega", rotulo: "Data de entrega" },
  ];
}

// ── Campos só da Importação ───────────────────────────────────────────────────────────────────────────
// O que o formulário do Nacional esconde e NUNCA envia (nem na criação, nem no patch da edição): o bloco "Envio e desembaraço"
// (Envio, Cia. aérea, Nº AWB, Despachante e o DIR, que mora nele) e as 9 datas que não são as 3 de datasDoNacional(). O valor
// gravado de um processo que virou Nacional fica no banco, intocado, e volta se a compra voltar a ser Importação.

export const CAMPOS_SO_DA_IMPORTACAO = ["modalEnvio", "companhiaAerea", "numeroAwb", "despachante", "dirProtocolo"] as const;

export type CampoSoDaImportacao = (typeof CAMPOS_SO_DA_IMPORTACAO)[number];

export const DATAS_SO_DA_IMPORTACAO: readonly (keyof ProcessoDatas)[] = [
  "dataEmbarque",
  "aberturaThread",
  "dataChegadaBrasil",
  "registroRadar",
  "registroDuimp",
  "registroLpco",
  "msAnexadoEm",
  "prazoAnvisa",
  "supostaEstimativa",
];
