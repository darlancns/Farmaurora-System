import { createError, defineEventHandler } from "h3";
import {
  exigirEscritaDocumentos,
  exigirProcessoNaoCancelado,
  exigirProcessoVisivel,
  lerIdDoDocumento,
  lerIdDoProcesso,
  MENSAGEM_DOCUMENTO_NAO_ENCONTRADO,
} from "../../../../utils/processoDocumentosAcesso";
import { buscarDocumento, marcarDocumentoExcluido } from "../../../../utils/processoDocumentosStore";
import { nomeParaAuditoriaDir as nomeParaAuditoria } from "../../../../utils/dirAuditoria";
import { ERRO_CANCELADO_APAGAR_DOCUMENTO } from "../../../../../shared/utils/cancelamento";
import type { RespostaExclusaoDeDocumento } from "../../../../../shared/types/processoDocumento";

/**
 * DELETE /api/processos/:id/documentos/:documentoId. Quem edita o Follow-Up (nunca o consultor). Exclusão LÓGICA: grava quando e quem
 * (id e nome) e o documento some da tela; o arquivo fica guardado. Repetir não muda quem apagou primeiro. Documento de outro processo
 * = 404.
 */
export default defineEventHandler(async (event): Promise<RespostaExclusaoDeDocumento> => {
  const user = exigirEscritaDocumentos(event.context.user);
  const processoId = lerIdDoProcesso(event);
  const documentoId = lerIdDoDocumento(event);
  const processo = await exigirProcessoVisivel(processoId, user);
  // Cancelado é somente leitura: não apaga documento (excluir o PROCESSO, que leva os documentos junto, continua permitido).
  exigirProcessoNaoCancelado(processo, ERRO_CANCELADO_APAGAR_DOCUMENTO);

  const documento = await buscarDocumento(processoId, documentoId);
  if (!documento) throw createError({ statusCode: 404, statusMessage: MENSAGEM_DOCUMENTO_NAO_ENCONTRADO });

  if (!documento.excluido_em) {
    await marcarDocumentoExcluido(processoId, documentoId, {
      excluidoEm: new Date().toISOString(),
      id: user.id,
      nome: nomeParaAuditoria(user),
    });
  }

  return { deleted: true };
});
