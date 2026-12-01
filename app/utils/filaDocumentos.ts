// Máquina de estados do ENVIO de documentos (a fila de fora da tela, app/composables/useFilaDocumentos.ts): os estados de cada arquivo, as
// transições válidas e as regras de quem começa a enviar. Puro. A Etapa 5 (formulário) usa a mesma fila.
// Testes: tests/unit/processoDocumentosFila.spec.ts.

/** No máximo 3 arquivos sendo ENVIADOS ao mesmo tempo, somando todos os processos. */
export const ENVIOS_SIMULTANEOS = 3;

/** Quanto tempo a linha "Enviado" (verde) fica na tela antes de virar a linha normal da lista. */
export const PERMANENCIA_ENVIADO_MS = 4000;

export type EstadoDoEnvio = "na_fila" | "enviando" | "confirmando" | "enviado" | "erro" | "cancelado";

export type EventoDoEnvio =
  /** Chegou a vez: começa a enviar os bytes. */
  | "iniciar"
  /** Chegou mais um pedaço (o estado continua "enviando"). */
  | "progresso"
  /** Todos os bytes foram ao Storage: falta o servidor conferir. */
  | "bytes_enviados"
  /** O servidor conferiu e marcou como enviado. */
  | "confirmado"
  | "falhou"
  /** Cancelar (na fila ou enviando) ou descartar (com erro). */
  | "cancelar"
  /** "Tentar de novo" numa linha com erro: volta para a fila. */
  | "tentar_de_novo";

const TRANSICOES: Record<EstadoDoEnvio, Partial<Record<EventoDoEnvio, EstadoDoEnvio>>> = {
  na_fila: { iniciar: "enviando", cancelar: "cancelado", falhou: "erro" },
  enviando: { progresso: "enviando", bytes_enviados: "confirmando", falhou: "erro", cancelar: "cancelado" },
  confirmando: { confirmado: "enviado", falhou: "erro" },
  erro: { tentar_de_novo: "na_fila", cancelar: "cancelado" },
  enviado: {},
  cancelado: {},
};

/** O estado depois do evento, ou null se o evento não vale naquele estado (quem chama ignora). */
export function transicionar(estado: EstadoDoEnvio, evento: EventoDoEnvio): EstadoDoEnvio | null {
  return TRANSICOES[estado][evento] ?? null;
}

/** O botão de cancelar existe? Só na fila e enviando (confirmando é um instante; depois de enviado, apagar é pela lista). */
export function podeCancelar(estado: EstadoDoEnvio): boolean {
  return transicionar(estado, "cancelar") !== null && estado !== "erro";
}

/** Há envio em andamento? (Na fila, enviando ou confirmando: o que se perde se a aba fechar.) Erro, enviado e cancelado não contam. */
export function haEnvioEmAndamento(itens: ReadonlyArray<{ estado: EstadoDoEnvio }>): boolean {
  return itens.some((i) => i.estado === "na_fila" || i.estado === "enviando" || i.estado === "confirmando");
}

/**
 * Quem começa a enviar agora: os da fila JÁ PREPARADOS (com token), na ordem, até completar `limite` envios simultâneos. Quem está
 * "confirmando" não ocupa vaga (é só uma chamada curta ao servidor, sem bytes).
 */
export function proximosParaIniciar<T extends { estado: EstadoDoEnvio; preparado: boolean }>(itens: readonly T[], limite: number = ENVIOS_SIMULTANEOS): T[] {
  const enviando = itens.filter((i) => i.estado === "enviando").length;
  const vagas = Math.max(0, limite - enviando);
  return itens.filter((i) => i.estado === "na_fila" && i.preparado).slice(0, vagas);
}

/** 0 a 100, inteiro, arredondado para BAIXO (nunca mostra 100% antes de terminar). Total inválido = 0. */
export function percentualDe(enviado: number, total: number): number {
  if (!Number.isFinite(enviado) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.floor((enviado / total) * 100)));
}
