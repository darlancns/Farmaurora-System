import { createError, getRouterParam, type H3Event } from "h3";
import { getProcesso } from "./processosStore";
import { CODIGO_PROCESSO_CANCELADO, ehCancelado } from "../../shared/utils/cancelamento";
import { processoVisivelParaUsuario } from "./processoEscopo";
import { idDeDocumentoValido, idDeProcessoValido } from "../../shared/utils/processoDocumentos";
import { isRowScopedToOwnConsultor } from "../../shared/utils/rbac";
import {
  MENSAGEM_API_NAO_AUTENTICADO,
  MENSAGEM_API_SEM_PERMISSAO,
  podeEscrever,
  podeLer,
} from "../../shared/utils/permissoesPagina";
import type { AuthUser } from "../../shared/types/auth";
import type { Processo } from "../../shared/types/processo";

// Apoio dos handlers de /api/processos/:id/documentos/**: a SEGUNDA camada de acesso. A primeira é o middleware (server/middleware/auth.ts
// → autorizarApi, seção "processos": GET = ver, os demais métodos = editar). O escopo do consultor (só os próprios processos) só existe aqui.

export const MENSAGEM_PROCESSO_NAO_ENCONTRADO = "Processo não encontrado.";
export const MENSAGEM_DOCUMENTO_NAO_ENCONTRADO = "Documento não encontrado.";

/** Quem VÊ e BAIXA: quem lê o Follow-Up (o consultor, só nos próprios processos: ver exigirProcessoVisivel). */
export function exigirLeituraDocumentos(user: AuthUser | null | undefined): AuthUser {
  if (!user) throw createError({ statusCode: 401, statusMessage: MENSAGEM_API_NAO_AUTENTICADO });
  if (!podeLer(user, "processos")) throw createError({ statusCode: 403, statusMessage: MENSAGEM_API_SEM_PERMISSAO });
  return user;
}

/** Quem ENVIA e APAGA: quem edita o Follow-Up. O consultor nunca, mesmo que a regra da seção mudasse. */
export function exigirEscritaDocumentos(user: AuthUser | null | undefined): AuthUser {
  if (!user) throw createError({ statusCode: 401, statusMessage: MENSAGEM_API_NAO_AUTENTICADO });
  if (!podeEscrever(user, "processos") || isRowScopedToOwnConsultor(user.role)) {
    throw createError({ statusCode: 403, statusMessage: MENSAGEM_API_SEM_PERMISSAO });
  }
  return user;
}

export function lerIdDoProcesso(event: H3Event): string {
  const id = getRouterParam(event, "id");
  if (!idDeProcessoValido(id)) throw createError({ statusCode: 400, statusMessage: "ID de processo inválido." });
  return id;
}

/** Um id que não é uuid nunca chega ao banco (a coluna é uuid): é o mesmo 404 de documento que não existe. */
export function lerIdDoDocumento(event: H3Event): string {
  const id = getRouterParam(event, "documentoId");
  if (!idDeDocumentoValido(id)) throw createError({ statusCode: 404, statusMessage: MENSAGEM_DOCUMENTO_NAO_ENCONTRADO });
  return id.toLowerCase();
}

/**
 * O processo existe E este usuário o vê. Fora do escopo do consultor responde o MESMO 404 de processo inexistente. Consultor sem nome
 * vinculado não vê nenhum (processoVisivelParaUsuario sozinho compararia dois vazios).
 */
export async function exigirProcessoVisivel(processoId: string, user: AuthUser): Promise<Processo> {
  const processo = await getProcesso(processoId);
  const semNome = isRowScopedToOwnConsultor(user.role) && !user.consultorNome;
  if (!processo || semNome || !processoVisivelParaUsuario(processo, user)) {
    throw createError({ statusCode: 404, statusMessage: MENSAGEM_PROCESSO_NAO_ENCONTRADO });
  }
  return processo;
}

/**
 * Cancelado é somente leitura: ENVIAR (preparar e confirmar) e APAGAR documento recusam com 409 e `mensagem`. Listar e baixar seguem
 * valendo (exigirLeituraDocumentos não passa por aqui). Um envio que estava em andamento e confirma depois do cancelamento é recusado:
 * o registro fica pendente (o órfão conhecido, que sai junto com o processo).
 */
export function exigirProcessoNaoCancelado(processo: Pick<Processo, "cancelamento">, mensagem: string): void {
  if (ehCancelado(processo)) throw createError({ statusCode: 409, statusMessage: mensagem, data: { code: CODIGO_PROCESSO_CANCELADO } });
}

/** A mesma regra com uma leitura NOVA, imediatamente antes de gravar (o Storage pode ter demorado desde a primeira conferência). */
export async function exigirProcessoNaoCanceladoAgora(processoId: string, mensagem: string): Promise<void> {
  const processo = await getProcesso(processoId);
  if (processo) exigirProcessoNaoCancelado(processo, mensagem);
}
