import { defineEventHandler, readBody, getRouterParam, createError } from "h3";
import { getProcesso, gravarCancelamentoProcesso } from "../../../utils/processosStore";
import {
  lerPedidoCancelar,
  MENSAGEM_VERSAO_DESATUALIZADA,
  nomeDeQuemCancelou,
  processoOuErro,
} from "../../../utils/processoCancelamento";
import { avisarConsultorDeItensNovos } from "../../../utils/notificacoesProcesso";
import { LIMITE_ATUALIZACOES_POR_PROCESSO } from "../../../../shared/constants/processos";
import { podeEscrever } from "../../../../shared/utils/permissoesPagina";
import { CODIGO_VERSAO_DESATUALIZADA, erroPodeCancelar, erroSemEspacoParaCancelar, textoCancelamento } from "../../../../shared/utils/cancelamento";
import { dataDaAtualizacaoStatus } from "../../../../shared/utils/moverStatus";
import type { AuthUser } from "../../../../shared/types/auth";
import type { Processo } from "../../../../shared/types/processo";

/**
 * Cancela o processo. O status NÃO muda: o cancelamento vai em 3 colunas próprias (cancelado_em, motivo_cancelamento, cancelado_por).
 * Mesma autorização do /mover: o middleware já exige escrita em "processos" (POST em /api/processos/**); a checagem abaixo repete a
 * regra como defesa (consultor e conta só-leitura recebem 403).
 *
 * Corpo: { versao, motivo? }.
 *  - versao: o updatedAt que o cliente viu, obrigatória (sem ela, 400). Linha alterada desde então = 409 e NADA é gravado;
 *  - motivo: opcional, texto de até 300 caracteres (vazio ou só espaços = sem motivo; outro tipo ou mais que isso = 400).
 *
 * Recusas (409, com a mensagem da regra): já cancelado e Entregue (Importação e Nacional iguais). A regra vem antes da conferência da
 * versão, e a lista de Atualizações precisa ter lugar para a linha do cancelamento e a da reativação futura (erroSemEspacoParaCancelar).
 *
 * UM único UPDATE condicional (WHERE id = ? AND updated_at = versao AND cancelado_em IS NULL AND status <> 'entregue') grava SÓ
 * cancelado_em (agora), motivo_cancelamento, cancelado_por (o nome da conta; sem nome, null; nunca o e-mail) e acrescenta à lista de
 * Atualizações "Processo cancelado em DD/MM." (DD/MM de hoje em Brasília; com " Motivo: …" quando há motivo). Não toca em status,
 * status_desde nem em nenhum outro campo. A atualização nova avisa o consultor do processo (falha do aviso só é registrada no log).
 * Responde com o processo atualizado.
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
  const pedido = lerPedidoCancelar(await readBody(event));

  const atual = await getProcesso(id);
  if (!atual) {
    throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
  }
  const recusa = erroPodeCancelar(atual);
  if (recusa) {
    throw createError({ statusCode: 409, statusMessage: recusa });
  }
  if (atual.updatedAt !== pedido.versao) {
    throw createError({ statusCode: 409, statusMessage: MENSAGEM_VERSAO_DESATUALIZADA, data: { code: CODIGO_VERSAO_DESATUALIZADA } });
  }
  const semLugar = erroSemEspacoParaCancelar(atual.atualizacoes.length, LIMITE_ATUALIZACOES_POR_PROCESSO);
  if (semLugar) {
    throw createError({ statusCode: 409, statusMessage: semLugar });
  }

  const atualizacoesAntes = atual.atualizacoes;
  const atualizacoes = [
    ...atualizacoesAntes,
    { data: dataDaAtualizacaoStatus(agora), texto: textoCancelamento(agora, pedido.motivo) },
  ];

  // A lista foi lida na MESMA versão que o cliente mandou: o UPDATE condicional por essa versão (e por cancelado_em IS NULL) garante que
  // nada gravado entre a leitura e esta escrita se perde (senão 409).
  const processo = processoOuErro(
    await gravarCancelamentoProcesso(id, pedido.versao, {
      em: agora.toISOString(),
      motivo: pedido.motivo,
      por: nomeDeQuemCancelou(user),
      atualizacoes,
    }),
  );

  // Aviso ao consultor: a atualização nova é um item novo. avisarConsultorDeItensNovos já registra a falha no log; o try/catch aqui é a
  // garantia de que nenhuma falha de aviso desfaz a resposta já gravada.
  try {
    await avisarConsultorDeItensNovos({ processo, atualizacoesAntes, atorId: user.id });
  } catch (e) {
    console.error(`[notificacoes] falha ao avisar o consultor do processo ${id} (cancelar):`, e);
  }
  return processo;
});
