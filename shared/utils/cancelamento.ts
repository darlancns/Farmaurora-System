import { normalizarStatusProcesso } from "../constants/processos";
import type { Processo, StatusProcesso } from "../types/processo";
import { rotuloStatus, statusEfetivo } from "./compraNacional";
import { formatarDiaMes, hojeBrasilia } from "./dataBrasilia";

// Regras puras do CANCELAMENTO do processo no Follow-Up (sem Vue, sem rede, sem banco), para o app e o servidor. Testadas em
// tests/unit/cancelamento.spec.ts.
//
// Cancelar NÃO muda o status: guarda `cancelado_em` (e, se houver, o motivo e quem cancelou) em colunas próprias (migração
// 20261210175627). Reativar limpa as três e o processo volta ao status que tinha. Por isso "está cancelado" é uma pergunta à parte
// do status (ehCancelado) — nunca compare `status === "cancelado"`: esse status não existe.

/** Máximo de caracteres do motivo (a CHECK follow_up_motivo_cancelamento_tamanho do banco tem o mesmo limite). */
export const CANCELAMENTO_MOTIVO_MAX = 300;

export const ERRO_MOTIVO_LONGO = `O motivo deve ter no máximo ${CANCELAMENTO_MOTIVO_MAX} caracteres.`;
export const ERRO_MOTIVO_TIPO = "O motivo deve ser um texto.";
export const ERRO_JA_CANCELADO = "Este processo já está cancelado.";
export const ERRO_ENTREGUE_NAO_CANCELA = "Processo entregue não pode ser cancelado.";
export const ERRO_NAO_CANCELADO = "Este processo não está cancelado.";

/** O processo está cancelado? Verdadeiro SÓ com `cancelamento.em` preenchido (texto não vazio). Ausente, null ou vazio = não. */
export function ehCancelado(processo: { cancelamento?: { em?: string | null } | null } | null | undefined): boolean {
  const em = processo?.cancelamento?.em;
  return typeof em === "string" && em.trim() !== "";
}

// ── Motivo ────────────────────────────────────────────────────────────────────────────────────────────────
// Surrogate SOLTO (metade de um emoji): o JSON o leva como \udXXX e o Postgres recusa (500). Vira U+FFFD, como o navegador faz.
const SURROGATE_SOLTO = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
// Caracteres de controle que NÃO são espaço ou quebra (o NUL, por exemplo, o Postgres não aceita em text). Somem. Tab, quebras de
// linha (\u0009-\u000d) e NEL (\u0085) ficam: viram o espaço único abaixo.
const CONTROLE_QUE_NAO_E_ESPACO = /(?![\t-\r\u0085])\p{Cc}/gu;
const SEQUENCIA_DE_ESPACOS = /[\s\u0085]+/g;

export type ResultadoMotivoCancelamento = { ok: true; motivo: string | null } | { ok: false; erro: string };

/**
 * O motivo como será gravado. Texto: sem espaços nas pontas e com qualquer sequência de espaços ou quebras de linha trocada por UM
 * espaço (o motivo vai para uma linha só da lista de Atualizações). Vazio, só espaços, null ou undefined = SEM motivo (`null`: o
 * motivo é opcional). Qualquer outro tipo, ou mais de 300 caracteres (contados como o Postgres: um emoji é 1), é erro com mensagem
 * para a tela. O texto não é interpretado: "<script>" fica como texto.
 */
export function normalizarMotivoCancelamento(entrada: unknown): ResultadoMotivoCancelamento {
  if (entrada === undefined || entrada === null) return { ok: true, motivo: null };
  if (typeof entrada !== "string") return { ok: false, erro: ERRO_MOTIVO_TIPO };

  const motivo = entrada
    .replace(SURROGATE_SOLTO, "�")
    .replace(CONTROLE_QUE_NAO_E_ESPACO, "")
    .replace(SEQUENCIA_DE_ESPACOS, " ")
    .trim();
  if (motivo === "") return { ok: true, motivo: null };
  if (Array.from(motivo).length > CANCELAMENTO_MOTIVO_MAX) return { ok: false, erro: ERRO_MOTIVO_LONGO };
  return { ok: true, motivo };
}

// ── Textos da lista de Atualizações ──────────────────────────────────────────────────────────────────────────
// Mesmo molde de shared/utils/moverStatus.ts: o instante (`agora`) entra de fora, o DD/MM é o de HOJE EM BRASÍLIA (hojeBrasilia +
// formatarDiaMes, as mesmas funções do "Status alterado de X para Y em DD/MM.") e o texto não leva o nome de ninguém (a timeline,
// { data, texto }, nem tem campo de autor). O campo `data` da atualização é dataDaAtualizacaoStatus(agora) (moverStatus.ts).

function diaMesDeHoje(agora: Date): string {
  return formatarDiaMes(hojeBrasilia(agora));
}

/**
 * "Processo cancelado em DD/MM." e, só com motivo, " Motivo: <motivo>". O `motivo` é o já normalizado
 * (normalizarMotivoCancelamento); vazio ou só espaços conta como sem motivo.
 */
export function textoCancelamento(agora: Date = new Date(), motivo: string | null | undefined = null): string {
  const base = `Processo cancelado em ${diaMesDeHoje(agora)}.`;
  const texto = typeof motivo === "string" ? motivo.trim() : "";
  return texto === "" ? base : `${base} Motivo: ${texto}`;
}

/** "Processo reativado em DD/MM." (DD/MM de hoje em Brasília). */
export function textoReativacao(agora: Date = new Date()): string {
  return `Processo reativado em ${diaMesDeHoje(agora)}.`;
}

// ── Pode cancelar? Pode reativar? ──────────────────────────────────────────────────────────────────────────────
// Devolvem a mensagem do 400/409 (e do aviso na tela) ou null. O servidor usa as duas; a tela, para esconder o botão.

export type ProcessoParaCancelamento = Pick<Processo, "status" | "compra" | "cancelamento">;

/**
 * Por que NÃO se pode cancelar, ou null. Já cancelado é recusado primeiro; depois o Entregue (o status que a tela mostra: no Nacional,
 * o efetivo; um valor legado é lido como o equivalente). Vale igual para Importação e Nacional.
 */
export function erroPodeCancelar(processo: ProcessoParaCancelamento): string | null {
  if (ehCancelado(processo)) return ERRO_JA_CANCELADO;
  if (statusEfetivo(normalizarStatusProcesso(processo.status), processo.compra) === "entregue") return ERRO_ENTREGUE_NAO_CANCELA;
  return null;
}

/** Por que NÃO se pode reativar (o processo não está cancelado), ou null. */
export function erroPodeReativar(processo: Pick<Processo, "cancelamento">): string | null {
  return ehCancelado(processo) ? null : ERRO_NAO_CANCELADO;
}

export interface StatusAoReativar {
  status: StatusProcesso;
  /** O rótulo como a tela o mostra: o da Importação ("Desembaraço") ou o do Nacional ("Em andamento", "Entregue"). */
  rotulo: string;
}

/**
 * O status a que o processo volta ao ser reativado — o preservado, lido do MESMO jeito que as telas o mostram (normalizarStatusProcesso:
 * legado vira o equivalente; statusEfetivo e rotuloStatus: o Nacional é "Em andamento" ou "Entregue", mesmo com Desembaraço guardado).
 * Para a confirmação "O processo volta para <rótulo>". Nada é gravado: reativar não mexe no status.
 */
export function statusAoReativar(processo: Pick<Processo, "status" | "compra">): StatusAoReativar {
  return {
    status: statusEfetivo(normalizarStatusProcesso(processo.status), processo.compra),
    rotulo: rotuloStatus(processo.status, processo.compra),
  };
}

// ── Somente leitura (as mensagens do 409 dos servidores) ──────────────────────────────────────────────────────
// O processo cancelado só aceita Reativar, Excluir e baixar documentos. Toda outra gravação é recusada com 409 e uma destas mensagens.

// Código no `data` do 409 (createError({ data })): é como a tela distingue "processo cancelado" (mostra a mensagem do servidor) de
// "alterado por outra pessoa" (conflito de versão: recarrega). Status HTTP e mensagens não mudam.
export const CODIGO_PROCESSO_CANCELADO = "PROCESSO_CANCELADO";
export const CODIGO_VERSAO_DESATUALIZADA = "VERSAO_DESATUALIZADA";

export const ERRO_CANCELADO_MOVER = "Processo cancelado. Reative para mover.";
export const ERRO_CANCELADO_EDITAR = "Processo cancelado. Reative para editar.";
export const ERRO_CANCELADO_RESPONDER = "Processo cancelado. Reative para responder.";
export const ERRO_CANCELADO_CIENCIA = "Processo cancelado. Reative para dar ciência.";
export const ERRO_CANCELADO_ENVIAR_DOCUMENTO = "Processo cancelado. Reative para enviar documentos.";
export const ERRO_CANCELADO_APAGAR_DOCUMENTO = "Processo cancelado. Reative para apagar documentos.";

// ── Limite da lista de Atualizações ───────────────────────────────────────────────────────────────────────────
// Cancelar e reativar acrescentam UMA linha cada. O cancelado é somente leitura (ninguém remove linha dele), então reativar com a lista
// cheia travaria o processo para sempre: por isso CANCELAR só é aceito se ainda sobrar lugar para a linha do cancelamento E para a da
// reativação futura (até 198 linhas; com 199 ou mais, remova alguma antes de cancelar).

/** Quantas linhas a lista de Atualizações pode ter ANTES de cancelar (limite - 2). */
export function maximoDeAtualizacoesParaCancelar(limite: number): number {
  return limite - 2;
}

export function erroSemEspacoParaCancelar(quantidade: number, limite: number): string | null {
  return quantidade > maximoDeAtualizacoesParaCancelar(limite)
    ? "Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar."
    : null;
}

export function erroSemEspacoParaReativar(quantidade: number, limite: number): string | null {
  return quantidade >= limite
    ? "Este processo atingiu o limite de atualizações. Remova alguma antes de reativar."
    : null;
}
