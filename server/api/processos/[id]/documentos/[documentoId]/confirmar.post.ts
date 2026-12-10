import { createError, defineEventHandler } from "h3";
import {
  exigirEscritaDocumentos,
  exigirProcessoNaoCancelado,
  exigirProcessoNaoCanceladoAgora,
  exigirProcessoVisivel,
  lerIdDoDocumento,
  lerIdDoProcesso,
  MENSAGEM_DOCUMENTO_NAO_ENCONTRADO,
} from "../../../../../utils/processoDocumentosAcesso";
import { apagarDocumentosPendentes, buscarDocumento, marcarDocumentoEnviado, montarDocumento } from "../../../../../utils/processoDocumentosStore";
import { lerObjeto, removerObjetos } from "../../../../../utils/processoDocumentosStorage";
import { TAMANHO_MAXIMO_DOCUMENTO_BYTES } from "../../../../../../shared/utils/processoDocumentos";
import { ERRO_CANCELADO_ENVIAR_DOCUMENTO } from "../../../../../../shared/utils/cancelamento";
import type { RespostaConfirmacaoDeDocumento } from "../../../../../../shared/types/processoDocumento";

/**
 * POST /api/processos/:id/documentos/:documentoId/confirmar. Mesmas permissões do preparar. O servidor lê o objeto NO STORAGE e só
 * então marca enviado_em, com o tamanho e o tipo que o Storage informa. Arquivo ausente ou com outro tamanho: descarta o registro
 * pendente (e o objeto) e responde 409, com data { motivo: "ausente" | "tamanho" }. Storage fora do ar: 502 e nada muda.
 * Já confirmado: devolve o documento (repetir não muda nada).
 */
export default defineEventHandler(async (event): Promise<RespostaConfirmacaoDeDocumento> => {
  const user = exigirEscritaDocumentos(event.context.user);
  const processoId = lerIdDoProcesso(event);
  const documentoId = lerIdDoDocumento(event);
  const processo = await exigirProcessoVisivel(processoId, user);
  // Cancelado é somente leitura: um envio que estava em andamento e confirma depois do cancelamento é recusado (o registro fica pendente).
  exigirProcessoNaoCancelado(processo, ERRO_CANCELADO_ENVIAR_DOCUMENTO);

  const naoEncontrado = () => createError({ statusCode: 404, statusMessage: MENSAGEM_DOCUMENTO_NAO_ENCONTRADO });

  const documento = await buscarDocumento(processoId, documentoId);
  if (!documento || documento.excluido_em) throw naoEncontrado();
  if (documento.enviado_em) return { documento: montarDocumento(documento) };

  // Outra requisição pode ter confirmado entre a leitura e agora: o que ela gravou é a resposta.
  const confirmadoPorOutra = async (): Promise<RespostaConfirmacaoDeDocumento> => {
    const atual = await buscarDocumento(processoId, documentoId);
    if (!atual || atual.excluido_em || !atual.enviado_em) throw naoEncontrado();
    return { documento: montarDocumento(atual) };
  };

  const objeto = await lerObjeto(documento.caminho);

  if (!objeto.existe) {
    // O registro sai PRIMEIRO, e só se ainda estiver pendente: se um envio terminou e foi confirmado nesse intervalo, o arquivo fica.
    if ((await apagarDocumentosPendentes(processoId, [documentoId])) === 0) return confirmadoPorOutra();
    await removerObjetos([documento.caminho]);
    throw createError({
      statusCode: 409,
      statusMessage: `O arquivo "${documento.nome_original}" não chegou ao armazenamento. Envie de novo.`,
      data: { motivo: "ausente" },
    });
  }

  if (objeto.tamanho !== Number(documento.tamanho) || objeto.tamanho < 1 || objeto.tamanho > TAMANHO_MAXIMO_DOCUMENTO_BYTES) {
    // Aqui o objeto sai PRIMEIRO: se não der para removê-lo, o registro pendente fica (a exclusão do processo ainda o encontra).
    const remocao = await removerObjetos([documento.caminho]);
    if (!remocao.ok) {
      console.error(`[documentos] não foi possível remover um envio recusado: ${remocao.detalhe}`);
      throw createError({ statusCode: 502, statusMessage: "Falha no armazenamento de documentos (descartar o arquivo recusado). Tente novamente." });
    }
    await apagarDocumentosPendentes(processoId, [documentoId]);
    throw createError({
      statusCode: 409,
      statusMessage: `O arquivo "${documento.nome_original}" chegou com um tamanho diferente do informado e foi descartado. Envie de novo.`,
      data: { motivo: "tamanho" },
    });
  }

  // A leitura do Storage pode ter demorado: confere de novo, imediatamente antes de gravar.
  await exigirProcessoNaoCanceladoAgora(processoId, ERRO_CANCELADO_ENVIAR_DOCUMENTO);
  const confirmado = await marcarDocumentoEnviado(processoId, documentoId, {
    enviadoEm: new Date().toISOString(),
    tamanho: objeto.tamanho,
    tipoMime: objeto.tipoMime,
  });
  if (!confirmado) return confirmadoPorOutra();

  return { documento: montarDocumento(confirmado) };
});
