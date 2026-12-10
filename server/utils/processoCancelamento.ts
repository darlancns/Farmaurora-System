import { createError } from "h3";
import { CODIGO_VERSAO_DESATUALIZADA, normalizarMotivoCancelamento } from "../../shared/utils/cancelamento";
import type { AuthUser } from "../../shared/types/auth";
import type { Processo } from "../../shared/types/processo";
import type { ResultadoCancelamento } from "./processosStore";
import { isVersaoValida, MENSAGEM_VERSAO_AUSENTE } from "./processoValidation";

// Apoio de POST /api/processos/:id/cancelar e /reativar (as regras puras moram em shared/utils/cancelamento.ts).

export const MENSAGEM_VERSAO_DESATUALIZADA = "Este processo foi alterado por outra pessoa. Recarregue e tente de novo.";

export interface PedidoCancelar {
  // updated_at que o cliente viu (string opaca, como veio do servidor).
  versao: string;
  // O motivo JÁ normalizado; null = sem motivo (é opcional).
  motivo: string | null;
}

export interface PedidoReativar {
  versao: string;
}

function lerVersao(b: Record<string, unknown>): string {
  if (!isVersaoValida(b.versao)) throw createError({ statusCode: 400, statusMessage: MENSAGEM_VERSAO_AUSENTE });
  return b.versao;
}

/** Corpo `{ versao, motivo? }`: versão obrigatória (400 sem ela); motivo opcional, normalizado e com no máximo 300 caracteres (400 com a mensagem da regra). */
export function lerPedidoCancelar(body: unknown): PedidoCancelar {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const versao = lerVersao(b);
  const motivo = normalizarMotivoCancelamento(b.motivo);
  if (!motivo.ok) throw createError({ statusCode: 400, statusMessage: motivo.erro });
  return { versao, motivo: motivo.motivo };
}

/** Corpo `{ versao }`: versão obrigatória (400 sem ela). */
export function lerPedidoReativar(body: unknown): PedidoReativar {
  const b = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return { versao: lerVersao(b) };
}

/** Quem cancelou, como gravado: o nome da conta (sem espaços nas pontas); sem nome, null. Nunca o e-mail. */
export function nomeDeQuemCancelou(user: Pick<AuthUser, "nome">): string | null {
  const nome = typeof user.nome === "string" ? user.nome.trim() : "";
  return nome === "" ? null : nome;
}

/** O resultado da gravação: o processo gravado, ou o 404 / 409 certo (a regra que recusou, ou a versão). */
export function processoOuErro(resultado: ResultadoCancelamento): Processo {
  switch (resultado.tipo) {
    case "ok":
      return resultado.processo;
    case "nao_encontrado":
      throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
    case "recusado":
      throw createError({ statusCode: 409, statusMessage: resultado.erro });
    case "versao_desatualizada":
      throw createError({ statusCode: 409, statusMessage: MENSAGEM_VERSAO_DESATUALIZADA, data: { code: CODIGO_VERSAO_DESATUALIZADA } });
  }
}
