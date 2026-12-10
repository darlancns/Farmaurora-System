import { defineEventHandler, readBody, getRouterParam, createError } from "h3";
import {
  getProcesso,
  patchProcesso,
  patchProcessoComLeitura,
  patchProcessoVersionado,
  type ResultadoPatchComLeitura,
} from "../../utils/processosStore";
import {
  ciaAereaCanonica,
  erroCamposMedicamento,
  erroModalCiaNoPatch,
  erroNumeroPo,
  erroNumeroRemessa,
  compraResultante,
  erroCombinacaoEntrega,
  erroDataEntregaFutura,
  erroDatasIso,
  erroStatusDoNacional,
  erroStatusLegado,
  erroTipoCompra,
  erroValoresEntrega,
  isValidProcessoPatch,
  isVersaoValida,
  MENSAGEM_VERSAO_AUSENTE,
  medicamentosCanonicos,
  numeroPoCanonico,
  numeroRemessaCanonico,
  patchExigeVersao,
  patchTocaControlesEntrega,
  patchTocaModalOuCia,
  pastaCanonica,
} from "../../utils/processoValidation";
import { normalizarNumeroPo } from "../../../shared/utils/numeroPo";
import { assertPodeResolverMandado, patchTocaAlertaMandado } from "../../utils/processoMandadoAuth";
import { aplicarEntregaNoPatch } from "../../utils/processoEntrega";
import { avisarConsultorDeItensNovos } from "../../utils/notificacoesProcesso";
import { CODIGO_PROCESSO_CANCELADO, ehCancelado, ERRO_CANCELADO_EDITAR } from "../../../shared/utils/cancelamento";
import { erroDoConsultorEnviado } from "../../utils/consultoresCadastro";
import type { AuthUser } from "../../../shared/types/auth";
import type { Processo, ProcessoPatchDTO } from "../../../shared/types/processo";

export default defineEventHandler(async (event): Promise<Processo> => {
  const id = getRouterParam(event, "id");

  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "ID não informado." });
  }

  const body = await readBody(event);

  // Status que saiu do app (aguardando_inicio, liberado_parcial, outro): 400 com mensagem própria.
  const erroStatus = erroStatusLegado(body);
  if (erroStatus) {
    throw createError({ statusCode: 400, statusMessage: erroStatus });
  }

  // Laboratório longo demais ou Brand fora da lista em algum medicamento: 400 com mensagem própria.
  const erroMedicamento = erroCamposMedicamento(body);
  if (erroMedicamento) {
    throw createError({ statusCode: 400, statusMessage: erroMedicamento });
  }

  // MS Anexado em / Prazo da ANVISA (colunas `date`): só AAAA-MM-DD real; vazio = NULL. 400 aqui, nunca 500 do banco.
  const erroDatas = erroDatasIso(body);
  if (erroDatas) {
    throw createError({ statusCode: 400, statusMessage: erroDatas });
  }

  // Pagamento da transportadora / DIR e Protocolo fora da lista, ou Data de entrega no futuro: 400 aqui, nunca 500 da CHECK.
  const erroEntrega = erroValoresEntrega(body) ?? erroDataEntregaFutura(body);
  if (erroEntrega) {
    throw createError({ statusCode: 400, statusMessage: erroEntrega });
  }

  // Compra: presente, só "importacao" ou "nacional" (null e "" também são 400); sem a chave, a coluna não é tocada. Campo
  // simples: não exige `versao`, não gera linha na timeline nem aviso.
  const erroCompra = erroTipoCompra(body);
  if (erroCompra) {
    throw createError({ statusCode: 400, statusMessage: erroCompra });
  }

  if (!isValidProcessoPatch(body)) {
    // Listas (atualizações, pendências, medicamentos) sem a versão: mensagem própria (o cliente sempre a envia;
    // faltar = aba antiga, aberta antes desta conferência existir).
    const semVersao = patchExigeVersao(body) && !isVersaoValida((body as Record<string, unknown>).versao);
    throw createError({
      statusCode: 400,
      statusMessage: semVersao ? MENSAGEM_VERSAO_AUSENTE : "Dados do processo inválidos.",
    });
  }

  // Resolver o alerta de Mandado de Segurança só vale pro administrador e pro operacional
  // responsável DAQUELA linha — por isso lê a linha antes de gravar. Os demais campos do PATCH
  // não passam por esta checagem (o middleware já controlou a seção/método).
  // A linha armazenada só é lida quando alguma checagem abaixo precisa dela (uma leitura, reaproveitada).
  let armazenado: Processo | null | undefined;
  async function linhaArmazenada(): Promise<Processo> {
    if (armazenado === undefined) armazenado = await getProcesso(id!);
    if (!armazenado) {
      throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
    }
    // Cancelado é somente leitura (só reativar). Toda gravação abaixo leva a mesma guarda na condição do UPDATE (processosStore).
    if (ehCancelado(armazenado)) {
      throw createError({ statusCode: 409, statusMessage: ERRO_CANCELADO_EDITAR, data: { code: CODIGO_PROCESSO_CANCELADO } });
    }
    return armazenado;
  }

  // Compra Nacional (a do corpo, senão a gravada): o pedido com um status fora dos 2 do Nacional (Em andamento e Entregue) é 400
  // (erroStatusDoNacional). Pedido sem status nunca é conferido (trocar só a Compra passa e não regrava o status). A linha só é
  // lida quando o status do pedido seria recusado num Nacional e o corpo não diz a Compra; sem linha, segue (o 404 vem depois).
  const statusPedido = (body as Record<string, unknown>).status;
  if (erroStatusDoNacional(statusPedido, "nacional")) {
    let compra = compraResultante(body, undefined);
    if (compra === undefined) {
      if (armazenado === undefined) armazenado = await getProcesso(id);
      compra = armazenado?.compra;
    }
    const erroNacional = erroStatusDoNacional(statusPedido, compra);
    if (erroNacional) {
      throw createError({ statusCode: 400, statusMessage: erroNacional });
    }
  }

  // Consultor no patch: só um consultor ATIVO do Cadastro (fonte única de consultores); o valor IGUAL ao já gravado (consultor
  // desativado, valor antigo) é aceito para salvar os outros campos. A linha só é lida quando o enviado não é um ativo.
  const consultorEnviado = (body as Record<string, unknown>).consultor;
  if (typeof consultorEnviado === "string") {
    const erroConsultor = await erroDoConsultorEnviado(consultorEnviado.trim(), async () => (await linhaArmazenada()).consultor);
    if (erroConsultor) {
      throw createError({ statusCode: 400, statusMessage: erroConsultor });
    }
  }

  // PO no patch (preenchido) precisa ser o PO completo no formato da DIR, PO26-10-0471 (incompleto é recusado). Vazio/null
  // limpa; sem a chave, nada é conferido. Só valida se o valor MUDOU: um valor já gravado fora da regra (de antes
  // dela) reenviado igual não impede salvar os outros campos. A linha só é lida quando o formato falha.
  const erroPo = erroNumeroPo(body);
  if (erroPo) {
    const atual = await linhaArmazenada();
    const enviado = (body as Record<string, unknown>).numeroPo;
    const igualAoGravado =
      typeof enviado === "string" && numeroPoCanonico(enviado) === (normalizarNumeroPo(atual.numeroPo) ?? null);
    if (!igualAoGravado) {
      throw createError({ statusCode: 400, statusMessage: erroPo });
    }
  }

  // Nº Remessa inválido (não inteiro, negativo, texto, acima de 2147483647) = 400. Ausente não confere; null/"" = 1.
  const erroRemessa = erroNumeroRemessa(body);
  if (erroRemessa) {
    throw createError({ statusCode: 400, statusMessage: erroRemessa });
  }

  if (patchTocaAlertaMandado(body as Record<string, unknown>)) {
    const atual = await linhaArmazenada();
    const user: AuthUser | null = event.context.user;
    assertPodeResolverMandado(user, atual.responsavelOperacional);
  }

  // Cia. aérea × modal: só confere se o patch toca modal ou cia (ver erroModalCiaNoPatch). Um patch que
  // não mexe nos dois nunca valida a cia — dado antigo inconsistente não impede editar outros campos.
  if (patchTocaModalOuCia(body)) {
    const atual = await linhaArmazenada();
    const erroCia = erroModalCiaNoPatch(body, { modalEnvio: atual.modalEnvio, companhiaAerea: atual.companhiaAerea });
    if (erroCia) {
      throw createError({ statusCode: 400, statusMessage: erroCia });
    }
  }

  // Controles do Entregue × envio/transportadora: só confere se o patch toca o envio ou algum controle, com a combinação
  // EFETIVA (corpo + valor gravado). Um patch que não mexe nisso nunca valida (dado antigo não impede editar outros campos).
  if (patchTocaControlesEntrega(body)) {
    const atual = await linhaArmazenada();
    const erroCombinacao = erroCombinacaoEntrega(body, {
      modalEnvio: atual.modalEnvio,
      transportadoraNome: atual.transportadoraNacional?.nome,
      dirProtocolo: atual.dirProtocolo,
      compra: atual.compra,
    });
    if (erroCombinacao) {
      throw createError({ statusCode: 400, statusMessage: erroCombinacao });
    }
  }

  // `versao` e `parcial` não são colunas: saem do patch antes de gravar.
  const { versao, parcial, ...patch } = body as ProcessoPatchDTO & { versao?: string };

  // Consultor: grava sem espaços nas pontas (o mesmo texto que o Cadastro tem).
  if (typeof patch.consultor === "string") patch.consultor = patch.consultor.trim();

  // Pasta: sem espaços nas pontas; "" limpa (grava ""), nunca null. Sem a chave, a coluna não é tocada.
  if ("pasta" in patch) patch.pasta = pastaCanonica(patch.pasta) ?? "";

  // Medicamentos (a lista inteira, sempre com `versao`): Laboratório normalizado e Brand em todo item; item sem as chaves
  // (cliente antigo) grava "" — ver medicamentosCanonicos/erroCamposMedicamento em processoValidation.ts.
  if (patch.medicamentos !== undefined) patch.medicamentos = medicamentosCanonicos(patch.medicamentos);

  // Grava o valor canônico da cia (sem espaços nas pontas; vazia = null).
  if ("companhiaAerea" in patch) patch.companhiaAerea = ciaAereaCanonica(patch.companhiaAerea);

  // Grava o PO normalizado (maiúsculas, sem espaços; vazio = null).
  if ("numeroPo" in patch) patch.numeroPo = numeroPoCanonico(patch.numeroPo);

  // Nº Remessa: inteiro >= 1 (null ou "" = 1). Sem a chave, a coluna não é tocada.
  if ("numeroRemessa" in patch) {
    const remessa = numeroRemessaCanonico(patch.numeroRemessa);
    if (remessa === undefined) delete patch.numeroRemessa;
    else patch.numeroRemessa = remessa;
  }

  // `ordem` (campo antigo; a coluna está congelada) e `statusOutro` (o status "Outro" saiu; a coluna status_outro nunca
  // mais é gravada) podem chegar de uma aba antiga: ignorados, sem erro e sem gravar.
  delete (patch as Record<string, unknown>).ordem;
  delete (patch as Record<string, unknown>).statusOutro;
  // `statusDesde` (ordem do Kanban) é do gatilho do banco: um valor vindo do cliente é ignorado.
  delete (patch as Record<string, unknown>).statusDesde;
  // `cancelamento` (o app devolve o processo inteiro) só muda por /cancelar e /reativar: um valor vindo do corpo é ignorado, nunca gravado.
  delete (patch as Record<string, unknown>).cancelamento;

  // Aviso ao consultor: só quando o patch mexe em pendências/atualizações. Lê a linha ANTES de gravar (a de
  // depois vem da gravação) para saber o que é novo. Se essa leitura falhar, a gravação segue sem aviso.
  const mexeEmItens = patch.pendencias !== undefined || patch.atualizacoes !== undefined;
  let antes: Processo | null = null;
  if (mexeEmItens) {
    try {
      if (armazenado === undefined) armazenado = await getProcesso(id);
      antes = armazenado;
    } catch (e) {
      console.error(`[notificacoes] não foi possível ler o processo ${id} antes de gravar:`, e);
    }
  }
  const user: AuthUser | null | undefined = event.context?.user;
  async function avisarConsultor(depois: Processo): Promise<void> {
    if (!antes) return;
    await avisarConsultorDeItensNovos({
      processo: depois,
      pendenciasAntes: patch.pendencias !== undefined ? antes.pendencias : undefined,
      atualizacoesAntes: patch.atualizacoes !== undefined ? antes.atualizacoes : undefined,
      atorId: user?.id ?? null,
    });
  }

  // Status -> Entregue (a linha ainda não estava Entregue): exige a Data de entrega (no corpo ou já gravada) e grava os padrões dos
  // controles (só campo vazio) no MESMO UPDATE, condicionado ao updated_at lido — ver aplicarEntregaNoPatch.
  //  - com `versao`: confere que a linha ainda é a que o cliente viu (senão 409) e grava condicionado a ela;
  //  - sem `versao`: lê, calcula e grava condicionado ao updated_at lido, com até 3 tentativas (patchProcessoComLeitura).
  // Já Entregue (editar um Entregue, inclusive antigo e sem data) segue o caminho comum abaixo.
  if (patch.status === "entregue") {
    const atual = await linhaArmazenada();
    if (atual.status !== "entregue") {
      const ehParcial = parcial === true;
      const concluir = async (resultado: ResultadoPatchComLeitura): Promise<Processo> => {
        if (resultado.tipo === "nao_encontrado") {
          throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
        }
        if (resultado.tipo === "cancelado") {
          throw createError({ statusCode: 409, statusMessage: ERRO_CANCELADO_EDITAR, data: { code: CODIGO_PROCESSO_CANCELADO } });
        }
        if (resultado.tipo === "versao_desatualizada") {
          throw createError({
            statusCode: 409,
            statusMessage: "Este processo foi alterado por outra pessoa. Recarregue e tente de novo.",
          });
        }
        if (resultado.tipo === "conflito") {
          throw createError({
            statusCode: 409,
            statusMessage: "Este processo foi alterado por outra pessoa. Tente de novo.",
          });
        }
        await avisarConsultor(resultado.processo);
        return resultado.processo;
      };
      if (versao !== undefined) {
        if (atual.updatedAt !== versao) return concluir({ tipo: "versao_desatualizada" });
        const completo = aplicarEntregaNoPatch(patch, atual, ehParcial);
        return concluir(await patchProcessoVersionado(id, completo, versao, { parcial: ehParcial }));
      }
      return concluir(
        await patchProcessoComLeitura(id, (lido) => aplicarEntregaNoPatch(patch, lido, ehParcial), { parcial: ehParcial }),
      );
    }
  }

  // Com `versao` (obrigatória quando há `atualizacoes`, `pendencias` ou `medicamentos`; opcional nos demais): grava só
  // se o updated_at da linha ainda for a versão que o cliente viu, com ou sem listas. Patch simples SEM `versao` (ex.:
  // select de pagamento da lista Entregues) segue sem conferência, como sempre. `parcial` segue junto (senão
  // datas/transportadora ausentes virariam NULL).
  if (versao !== undefined) {
    const resultado = await patchProcessoVersionado(id, patch, versao, { parcial: parcial === true });
    if (resultado.tipo === "nao_encontrado") {
      throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
    }
    if (resultado.tipo === "cancelado") {
      throw createError({ statusCode: 409, statusMessage: ERRO_CANCELADO_EDITAR, data: { code: CODIGO_PROCESSO_CANCELADO } });
    }
    if (resultado.tipo === "versao_desatualizada") {
      throw createError({
        statusCode: 409,
        statusMessage: "Este processo foi alterado por outra pessoa. Recarregue e tente de novo.",
      });
    }
    await avisarConsultor(resultado.processo);
    return resultado.processo;
  }

  // Formato antigo (sem `parcial`): a chamada é exatamente a de sempre.
  const updated = parcial === true ? await patchProcesso(id, patch, { parcial: true }) : await patchProcesso(id, patch);

  if (!updated) {
    throw createError({ statusCode: 404, statusMessage: "Processo não encontrado." });
  }

  await avisarConsultor(updated);
  return updated;
});
