import { defineEventHandler, readBody, getRouterParam, createError } from "h3";
import { getProcesso, gravarReativacaoProcesso } from "../../../utils/processosStore";
import { lerPedidoReativar, MENSAGEM_VERSAO_DESATUALIZADA, processoOuErro } from "../../../utils/processoCancelamento";
import { avisarConsultorDeItensNovos } from "../../../utils/notificacoesProcesso";
import { LIMITE_ATUALIZACOES_POR_PROCESSO } from "../../../../shared/constants/processos";
import { podeEscrever } from "../../../../shared/utils/permissoesPagina";
import { CODIGO_VERSAO_DESATUALIZADA, erroPodeReativar, erroSemEspacoParaReativar, textoReativacao } from "../../../../shared/utils/cancelamento";
import { dataDaAtualizacaoStatus } from "../../../../shared/utils/moverStatus";
import type { AuthUser } from "../../../../shared/types/auth";
import type { Processo } from "../../../../shared/types/processo";

/**
 * Reativa o processo cancelado: ele volta ao status que tinha (o status nunca foi mexido: este endpoint não o grava). Mesma autorização
 * do /cancelar e do /mover (consultor e conta só-leitura recebem 403).
 *
 * Corpo: { versao } (o updatedAt que o cliente viu; sem ela, 400; linha alterada desde então = 409 e NADA é gravado).
 * Recusas (409): o processo não está cancelado; lista de Atualizações cheia (200).
 *
 * UM único UPDATE condicional (WHERE id = ? AND updated_at = versao AND cancelado_em IS NOT NULL) ZERA as três colunas do cancelamento
 * juntas (a CHECK do banco exige) e acrescenta "Processo reativado em DD/MM." (DD/MM de hoje em Brasília). A atualização nova avisa o
 * consultor do processo (falha do aviso só é registrada no log). Responde com o processo atualizado.
 */
export default defineEventHandler(async (event): Promise<Processo> => {
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "ID não informado." });
  }

  const user: AuthUser | null | undefined = event.context.user;
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: "Não autenticado." });
  }
  if (!podeEscrever(user, "processos")) {
    throw createError({ statusCode: 403, statusMessage: "Sem permissão para esta operação." });
  }

  const agora = new Date();
  const pedido = lerPedidoReativar(await readBody(event));

  const atual = await getProcesso(id);
  if (!atual) {
    throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
  }
  const recusa = erroPodeReativar(atual);
  if (recusa) {
    throw createError({ statusCode: 409, statusMessage: recusa });
  }
  if (atual.updatedAt !== pedido.versao) {
    throw createError({ statusCode: 409, statusMessage: MENSAGEM_VERSAO_DESATUALIZADA, data: { code: CODIGO_VERSAO_DESATUALIZADA } });
  }
  const semLugar = erroSemEspacoParaReativar(atual.atualizacoes.length, LIMITE_ATUALIZACOES_POR_PROCESSO);
  if (semLugar) {
    throw createError({ statusCode: 409, statusMessage: semLugar });
  }

  const atualizacoesAntes = atual.atualizacoes;
  const atualizacoes = [...atualizacoesAntes, { data: dataDaAtualizacaoStatus(agora), texto: textoReativacao(agora) }];

  const processo = processoOuErro(await gravarReativacaoProcesso(id, pedido.versao, atualizacoes));

  try {
    await avisarConsultorDeItensNovos({ processo, atualizacoesAntes, atorId: user.id });
  } catch (e) {
    console.error(`[notificacoes] falha ao avisar o consultor do processo ${id} (reativar):`, e);
  }
  return processo;
});
