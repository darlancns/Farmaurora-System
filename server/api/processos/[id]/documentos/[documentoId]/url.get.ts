import { createError, defineEventHandler, getQuery, setResponseHeader } from "h3";
import {
  exigirLeituraDocumentos,
  exigirProcessoVisivel,
  lerIdDoDocumento,
  lerIdDoProcesso,
  MENSAGEM_DOCUMENTO_NAO_ENCONTRADO,
} from "../../../../../utils/processoDocumentosAcesso";
import { buscarDocumento } from "../../../../../utils/processoDocumentosStore";
import { criarUrlDeLeitura } from "../../../../../utils/processoDocumentosStorage";
import { abreNoNavegador, VALIDADE_URL_DOCUMENTO_SEGUNDOS } from "../../../../../../shared/utils/processoDocumentos";
import type { RespostaUrlDoDocumento } from "../../../../../../shared/types/processoDocumento";

/**
 * GET /api/processos/:id/documentos/:documentoId/url?modo=abrir|baixar. Mesmas permissões da lista. Só documento confirmado e não
 * apagado. A URL assinada nasce na hora e vale 60 s. "abrir" só vale quando a extensão E o tipo guardado permitem; senão sai a URL
 * de download (e a resposta diz modo: "baixar"). O download leva o nome original.
 */
export default defineEventHandler(async (event): Promise<RespostaUrlDoDocumento> => {
  const user = exigirLeituraDocumentos(event.context.user);
  const processoId = lerIdDoProcesso(event);
  const documentoId = lerIdDoDocumento(event);

  const pedido = getQuery(event).modo;
  if (pedido !== "abrir" && pedido !== "baixar") {
    throw createError({ statusCode: 400, statusMessage: 'Informe modo=abrir ou modo=baixar.' });
  }

  await exigirProcessoVisivel(processoId, user);

  const documento = await buscarDocumento(processoId, documentoId);
  if (!documento || !documento.enviado_em || documento.excluido_em) {
    throw createError({ statusCode: 404, statusMessage: MENSAGEM_DOCUMENTO_NAO_ENCONTRADO });
  }

  const abrir = pedido === "abrir" && abreNoNavegador(documento.nome_original, documento.tipo_mime);
  const url = await criarUrlDeLeitura(documento.caminho, abrir ? null : documento.nome_original);

  setResponseHeader(event, "Cache-Control", "no-store");
  return {
    url,
    modo: abrir ? "abrir" : "baixar",
    nomeOriginal: documento.nome_original,
    expiraEmSegundos: VALIDADE_URL_DOCUMENTO_SEGUNDOS,
  };
});
