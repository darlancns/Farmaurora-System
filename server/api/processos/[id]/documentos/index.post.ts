import { randomUUID } from "node:crypto";
import { createError, defineEventHandler, readBody } from "h3";
import {
  exigirEscritaDocumentos,
  exigirProcessoNaoCancelado,
  exigirProcessoVisivel,
  lerIdDoProcesso,
} from "../../../../utils/processoDocumentosAcesso";
import { ERRO_CANCELADO_ENVIAR_DOCUMENTO } from "../../../../../shared/utils/cancelamento";
import { apagarDocumentosPendentes, inserirDocumentosPendentes, type NovoDocumentoPendente } from "../../../../utils/processoDocumentosStore";
import { criarTokenDeEnvio } from "../../../../utils/processoDocumentosStorage";
import { nomeParaAuditoriaDir as nomeParaAuditoria } from "../../../../utils/dirAuditoria";
import { montarCaminhoDocumento, validarPedidoDeEnvio } from "../../../../../shared/utils/processoDocumentos";
import type { DocumentoPreparado, RespostaPreparoDeDocumentos } from "../../../../../shared/types/processoDocumento";

/**
 * POST /api/processos/:id/documentos (PREPARAR o envio). Corpo: { arquivos: [{ nome, tamanho, tipo? }] }, de 1 a 10.
 * Quem edita o Follow-Up (nunca o consultor). Um arquivo recusado recusa o pedido INTEIRO (400, com data { motivo, indice, arquivo }).
 * Para cada arquivo cria o registro PENDENTE e o token de envio; o arquivo vai DIRETO do navegador ao Storage (o corpo não passa pela
 * função: a Vercel limita a ~4,5 MB). Se algo falhar no meio, os registros deste pedido são desfeitos.
 */
export default defineEventHandler(async (event): Promise<RespostaPreparoDeDocumentos> => {
  const user = exigirEscritaDocumentos(event.context.user);
  const processoId = lerIdDoProcesso(event);

  const pedido = validarPedidoDeEnvio(await readBody(event));
  if (!pedido.ok) {
    throw createError({
      statusCode: 400,
      statusMessage: pedido.mensagem,
      data: { motivo: pedido.motivo, indice: pedido.indice, arquivo: pedido.arquivo },
    });
  }

  const processo = await exigirProcessoVisivel(processoId, user);
  // Cancelado é somente leitura: não prepara envio (nada é criado). Esta leitura é a de imediatamente antes do INSERT.
  exigirProcessoNaoCancelado(processo, ERRO_CANCELADO_ENVIAR_DOCUMENTO);

  const quem = nomeParaAuditoria(user);
  const novos: NovoDocumentoPendente[] = pedido.arquivos.map((arquivo) => {
    const id = randomUUID();
    return {
      id,
      processo_id: processoId,
      nome_original: arquivo.nome,
      caminho: montarCaminhoDocumento(processoId, id, arquivo.nome),
      tipo_mime: arquivo.tipo,
      tamanho: arquivo.tamanho,
      enviado_por: user.id,
      enviado_por_nome: quem,
    };
  });

  try {
    await inserirDocumentosPendentes(novos);
    const documentos: DocumentoPreparado[] = [];
    for (const novo of novos) {
      const token = await criarTokenDeEnvio(novo.caminho);
      documentos.push({ id: novo.id, nomeOriginal: novo.nome_original, tamanho: novo.tamanho, envio: { caminho: novo.caminho, token } });
    }
    return { documentos };
  } catch (falha) {
    // Também quando o INSERT "falhou" só na resposta (gravou e a conexão caiu). Se desfazer falhar, sobram registros pendentes:
    // não aparecem em lugar nenhum e saem junto com o processo.
    try {
      await apagarDocumentosPendentes(processoId, novos.map((novo) => novo.id));
    } catch (e) {
      console.error(`[documentos] não foi possível desfazer o preparo: ${e instanceof Error ? e.message : String(e)}`);
    }
    throw falha;
  }
});
