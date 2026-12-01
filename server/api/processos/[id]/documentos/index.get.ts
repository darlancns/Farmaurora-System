import { defineEventHandler } from "h3";
import { exigirLeituraDocumentos, exigirProcessoVisivel, lerIdDoProcesso } from "../../../../utils/processoDocumentosAcesso";
import { listarDocumentosDoProcesso } from "../../../../utils/processoDocumentosStore";
import type { RespostaListaDeDocumentos } from "../../../../../shared/types/processoDocumento";

/**
 * GET /api/processos/:id/documentos: os documentos CONFIRMADOS e não apagados, os mais recentes primeiro. Nunca devolve o caminho no
 * Storage. Quem vê o processo (o consultor, só os próprios; fora do escopo = 404 igual ao de inexistente).
 */
export default defineEventHandler(async (event): Promise<RespostaListaDeDocumentos> => {
  const user = exigirLeituraDocumentos(event.context.user);
  const processoId = lerIdDoProcesso(event);
  await exigirProcessoVisivel(processoId, user);

  return { documentos: await listarDocumentosDoProcesso(processoId) };
});
