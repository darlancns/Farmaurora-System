import { defineEventHandler, getRouterParam, createError } from "h3";
import { deleteProcesso } from "../../utils/processosStore";
import { removerArquivosDoProcesso } from "../../utils/processoDocumentosLimpeza";

// Os arquivos dos documentos do processo saem ANTES da linha (os registros saem depois, pela cascata do banco). Se o Storage falhar, a
// exclusão para aqui e o processo continua.
export default defineEventHandler(async (event): Promise<{ deleted: true }> => {
  const id = getRouterParam(event, "id");

  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "ID não informado." });
  }

  await removerArquivosDoProcesso(id);

  const deleted = await deleteProcesso(id);

  if (!deleted) {
    throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
  }

  return { deleted: true };
});
