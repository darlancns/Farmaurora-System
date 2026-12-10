import { createError } from "h3";
import type { AtualizacaoProcesso, NewProcessoDTO, Processo, ProcessoPatchDTO } from "../../shared/types/processo";
import { MENSAGEM_PROCESSO_JA_CRIADO } from "../../shared/utils/idNovoProcesso";
import { NUMERO_REMESSA_PADRAO, normalizarNumeroRemessa } from "../../shared/utils/numeroRemessa";
import { CODIGO_PROCESSO_CANCELADO, ehCancelado, ERRO_CANCELADO_EDITAR, erroPodeCancelar, erroPodeReativar } from "../../shared/utils/cancelamento";
import { createSupabaseAdminClient } from "./supabaseServerClient";
import { erro, randomId } from "./storeKit";
import { colunasDeDTO, montarProcesso, type FollowUpRow } from "./processoMappers";

/**
 * Persistência de Processo (Follow-Up) no Supabase — tabela ÚNICA `follow_up`.
 *
 * O contrato NÃO muda: as mesmas 5 funções, assinaturas e retornos que
 * `server/api/processos/*` consome. Só a origem dos dados deixa de ser
 * `data/processos.json`.
 *
 * Mapeamento (linha ↔ objeto) mora em `./processoMappers.ts` (Round 8b).
 *
 * Atomicidade: create/patch/delete são cada um UM comando numa única linha —
 * atômico por natureza. `patchProcesso` é seletivo por campo: só toca as
 * colunas cujas chaves estão presentes no `patch` (mesma semântica do antigo
 * merge raso `{ ...existing, ...patch }`).
 *
 * CANCELADO é somente leitura: toda gravação de edição daqui leva `cancelado_em IS NULL` na MESMA condição do UPDATE (um cancelamento
 * simultâneo não escapa) e, se nenhuma linha foi gravada, a releitura responde "cancelado". Só gravarCancelamentoProcesso e
 * gravarReativacaoProcesso escrevem as 3 colunas do cancelamento (e nunca o status); deleteProcesso segue sem a guarda.
 */

const TABELA = "follow_up";

// ── API pública (mesma interface de sempre) ────────────────────────────────

export async function listProcessos(): Promise<Processo[]> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db
    .from(TABELA)
    .select("*")
    .order("created_at", { ascending: false })
    .order("id", { ascending: true });
  if (error) throw erro("listar processos", error);

  return ((data ?? []) as FollowUpRow[]).map(montarProcesso);
}

export async function getProcesso(id: string): Promise<Processo | null> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db.from(TABELA).select("*").eq("id", id).maybeSingle();
  if (error) throw erro("buscar processo", error);

  return data ? montarProcesso(data as FollowUpRow) : null;
}

// `input.id` (opcional, já validado no endpoint como proc_<uuid>) é o id que o formulário gerou ao abrir. Só INSERT, nunca
// upsert: se o id já existe (2º envio do mesmo formulário), a chave primária barra (23505) e vira 409 "já criado", SEM ler
// nem devolver a linha existente. Sem `id`, o servidor gera o seu, como sempre.
export async function createProcesso(input: NewProcessoDTO): Promise<Processo> {
  const db = createSupabaseAdminClient();
  const now = new Date().toISOString();
  const idDoCliente = typeof input.id === "string" ? input.id : undefined; // null/ausente = o servidor gera
  const id = idDoCliente ?? randomId("proc_");

  const { error } = await db.from(TABELA).insert({
    id,
    ...colunasDeDTO(input),
    created_at: now,
    updated_at: now,
  });
  if (error) {
    if (idDoCliente && error.code === "23505") {
      throw createError({ statusCode: 409, statusMessage: MENSAGEM_PROCESSO_JA_CRIADO });
    }
    throw erro("criar processo", error);
  }

  // `statusOutro` (campo removido: o status "Outro" saiu), `codigoRastreio` (campo removido) e `ordem` (campo antigo,
  // coluna congelada) podem chegar de uma aba antiga: nenhum é gravado (colunasDeDTO os ignora) nem volta no retorno.
  const {
    id: _idDoCliente,
    statusOutro: _statusOutroLegado,
    codigoRastreio: _rastreioLegado,
    ordem: _ordemLegada,
    cancelamento: _cancelamentoDoCliente,
    ...resto
  } = input as NewProcessoDTO & { statusOutro?: unknown; codigoRastreio?: unknown; ordem?: unknown; cancelamento?: unknown };
  const numeroRemessa = normalizarNumeroRemessa(input.numeroRemessa) ?? NUMERO_REMESSA_PADRAO;
  // statusDesde = now: é o que o gatilho grava no INSERT (created_at). Depois de `...resto`, para um valor vindo do corpo
  // nunca aparecer na resposta.
  return { ...resto, numeroRemessa, id, createdAt: now, updatedAt: now, statusDesde: now };
}

export async function patchProcesso(
  id: string,
  patch: ProcessoPatchDTO,
  opcoes: { parcial?: boolean } = {},
): Promise<Processo | null> {
  const db = createSupabaseAdminClient();

  // Um único UPDATE das colunas presentes no patch (+ updated_at). Atômico. `parcial`: formato novo do
  // formulário (datas e transportadora por chave) — ver colunasDeDTO.
  const { data, error } = await db
    .from(TABELA)
    .update({ ...colunasDeDTO(patch, opcoes), updated_at: new Date().toISOString() })
    .eq("id", id)
    .is("cancelado_em", null)
    .select("*");
  if (error) throw erro("atualizar processo", error);

  const row = (data ?? [])[0] as FollowUpRow | undefined;
  if (row) return montarProcesso(row);

  // Nenhuma linha: não existe (null → 404) ou está cancelada (somente leitura: 409).
  const existente = await getProcesso(id);
  if (existente && ehCancelado(existente)) throw createError({ statusCode: 409, statusMessage: ERRO_CANCELADO_EDITAR, data: { code: CODIGO_PROCESSO_CANCELADO } });
  return null;
}

export type ResultadoPatchVersionado =
  | { tipo: "ok"; processo: Processo }
  | { tipo: "nao_encontrado" }
  | { tipo: "versao_desatualizada" }
  | { tipo: "cancelado" }; // somente leitura: nada foi gravado

// Garante que o novo updated_at é sempre MAIOR que a versão anterior (o relógio do servidor pode cair
// no mesmo milissegundo da gravação anterior, e a versão guardada pelo banco tem microssegundos).
export function proximoUpdatedAt(versaoAnterior: string, agoraMs: number = Date.now()): string {
  const anterior = Date.parse(versaoAnterior);
  const ms = Number.isFinite(anterior) && agoraMs <= anterior ? anterior + 1 : agoraMs;
  return new Date(ms).toISOString();
}

// PATCH com conferência de versão (optimistic locking): UM UPDATE ... WHERE id = ? AND updated_at = ?,
// atômico — sem ler e depois gravar. `versao` é o updated_at que o cliente viu, usado como veio (string
// opaca; não passa por Date, senão perderia os microssegundos da coluna timestamptz(6)). Nenhuma linha
// gravada = ou o processo não existe (404) ou a versão está desatualizada (409): uma leitura
// posterior, só para escolher a resposta, desempata.
//
// `opcoes.parcial` precisa chegar aqui igual a como chegaria em `patchProcesso`: sem ele, `datas` e
// `transportadoraNacional` viram "substitui tudo" e as chaves ausentes gravam NULL (apaga datas e transportadora).
export async function patchProcessoVersionado(
  id: string,
  patch: ProcessoPatchDTO,
  versao: string,
  opcoes: { parcial?: boolean } = {},
): Promise<ResultadoPatchVersionado> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db
    .from(TABELA)
    .update({ ...colunasDeDTO(patch, opcoes), updated_at: proximoUpdatedAt(versao) })
    .eq("id", id)
    .eq("updated_at", versao)
    .is("cancelado_em", null)
    .select("*");
  if (error) throw erro("atualizar processo", error);

  const row = (data ?? [])[0] as FollowUpRow | undefined;
  if (row) return { tipo: "ok", processo: montarProcesso(row) };

  // Cancelado vence a versão: quem cancelou também mudou o updated_at, e "está cancelado" é a resposta que ajuda.
  const existente = await getProcesso(id);
  if (!existente) return { tipo: "nao_encontrado" };
  return ehCancelado(existente) ? { tipo: "cancelado" } : { tipo: "versao_desatualizada" };
}

export type ResultadoPatchComLeitura = ResultadoPatchVersionado | { tipo: "conflito" };

// Quantas vezes relê e tenta de novo quando só o updated_at mudou entre a leitura e a gravação (mesmo número da chegada).
const TENTATIVAS_PATCH_COM_LEITURA = 3;

// PATCH cujo conteúdo depende da linha lida (ex.: padrões ao virar Entregue): lê a linha, `montar(lida)` devolve o patch (e pode
// lançar o 400/409 da regra) e UM UPDATE ... WHERE id = ? AND updated_at = <versão lida> o grava — sem janela de corrida. Se só
// a versão mudou, relê e tenta de novo (até 3 vezes); depois disso, "conflito". Modelo: gravarChegadaProcesso.
export async function patchProcessoComLeitura(
  id: string,
  montar: (lido: Processo) => ProcessoPatchDTO,
  opcoes: { parcial?: boolean } = {},
): Promise<ResultadoPatchComLeitura> {
  const db = createSupabaseAdminClient();

  for (let tentativa = 0; tentativa < TENTATIVAS_PATCH_COM_LEITURA; tentativa++) {
    const lido = await getProcesso(id);
    if (!lido) return { tipo: "nao_encontrado" };
    if (ehCancelado(lido)) return { tipo: "cancelado" };

    const { data, error } = await db
      .from(TABELA)
      .update({ ...colunasDeDTO(montar(lido), opcoes), updated_at: proximoUpdatedAt(lido.updatedAt) })
      .eq("id", id)
      .eq("updated_at", lido.updatedAt)
      .is("cancelado_em", null)
      .select("*");
    if (error) throw erro("atualizar processo", error);

    const row = (data ?? [])[0] as FollowUpRow | undefined;
    if (row) return { tipo: "ok", processo: montarProcesso(row) };
  }

  return { tipo: "conflito" };
}

export type ResultadoChegada =
  | { tipo: "ok"; processo: Processo }
  | { tipo: "nao_encontrado" }
  | { tipo: "status_mudou" } // já não está em_transito (alguém respondeu/alterou antes)
  | { tipo: "cancelado" } // somente leitura: nada foi gravado
  | { tipo: "conflito" }; // o processo mudou de outro jeito a cada tentativa (improvável)

// Quantas vezes relê e tenta de novo quando só o updated_at mudou entre a leitura e a gravação.
const TENTATIVAS_CHEGADA = 3;

// Resposta ao aviso "chegou?": a mudança (status ou data) e a atualização da timeline vão num ÚNICO UPDATE
// ... WHERE id = ? AND status = 'em_transito' AND updated_at = <versão lida> — sem janela de corrida:
//  - `status = 'em_transito'` impede responder duas vezes (ou depois de alguém já ter atualizado o processo);
//  - `updated_at` impede perder uma atualização da timeline gravada entre a leitura e esta escrita (a lista
//    `atualizacoes` é reescrita inteira). Se só a versão mudou, relê e tenta de novo (até TENTATIVAS_CHEGADA).
// `montar` recebe o processo recém-lido (ainda em_transito) e devolve o patch a gravar.
export async function gravarChegadaProcesso(
  id: string,
  montar: (atual: Processo) => ProcessoPatchDTO,
): Promise<ResultadoChegada> {
  const db = createSupabaseAdminClient();

  for (let tentativa = 0; tentativa < TENTATIVAS_CHEGADA; tentativa++) {
    const atual = await getProcesso(id);
    if (!atual) return { tipo: "nao_encontrado" };
    if (ehCancelado(atual)) return { tipo: "cancelado" };
    if (atual.status !== "em_transito") return { tipo: "status_mudou" };

    const { data, error } = await db
      .from(TABELA)
      .update({
        ...colunasDeDTO(montar(atual), { parcial: true }),
        updated_at: proximoUpdatedAt(atual.updatedAt),
      })
      .eq("id", id)
      .eq("status", "em_transito")
      .eq("updated_at", atual.updatedAt)
      .is("cancelado_em", null)
      .select("*");
    if (error) throw erro("registrar resposta de chegada", error);

    const row = (data ?? [])[0] as FollowUpRow | undefined;
    if (row) return { tipo: "ok", processo: montarProcesso(row) };
  }

  return { tipo: "conflito" };
}

export type ResultadoCienciaAnvisa =
  | { tipo: "ok"; processo: Processo }
  | { tipo: "nao_encontrado" }
  | { tipo: "prazo_mudou" } // o prazo_anvisa da linha já não é o que a pessoa viu
  | { tipo: "cancelado" }; // somente leitura: nada foi gravado

// "Ciente" no aviso "Prazo limite pra Manifestação da ANVISA": UM UPDATE ... SET alerta_anvisa_ciente_prazo = <prazo>
// WHERE id = ? AND prazo_anvisa = <prazo> — atômico: se o prazo mudou no meio, nada é gravado (a ciência nunca vale
// para um prazo que a pessoa não viu). NÃO mexe em updated_at (não é edição do processo; não conflita com quem está
// com o formulário aberto) e não cria notificação gravada. Nenhuma linha = processo sumiu ou o prazo mudou.
export async function gravarCienciaPrazoAnvisa(id: string, prazo: string): Promise<ResultadoCienciaAnvisa> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db
    .from(TABELA)
    .update({ alerta_anvisa_ciente_prazo: prazo })
    .eq("id", id)
    .eq("prazo_anvisa", prazo)
    .is("cancelado_em", null)
    .select("*");
  if (error) throw erro("registrar ciência do prazo da ANVISA", error);

  const row = (data ?? [])[0] as FollowUpRow | undefined;
  if (row) return { tipo: "ok", processo: montarProcesso(row) };
  const existente = await getProcesso(id);
  if (!existente) return { tipo: "nao_encontrado" };
  return ehCancelado(existente) ? { tipo: "cancelado" } : { tipo: "prazo_mudou" };
}

export type ResultadoCancelamento =
  | { tipo: "ok"; processo: Processo }
  | { tipo: "nao_encontrado" }
  | { tipo: "recusado"; erro: string } // a regra recusou (já cancelado, entregue, não cancelado): 409 com esta mensagem
  | { tipo: "versao_desatualizada" };

// Qual resposta dar quando o UPDATE condicional não gravou nenhuma linha: não existe (404), a regra recusa (409 com a mensagem dela) ou
// só a versão mudou (409 de versão). A regra vem ANTES da versão: quem cancelou (ou reativou) também mudou o updated_at, e "já está
// cancelado" ajuda mais do que "foi alterado por outra pessoa" (ex.: duplo clique em Cancelar).
async function motivoDoUpdateVazio(
  id: string,
  regra: (existente: Processo) => string | null,
): Promise<Exclude<ResultadoCancelamento, { tipo: "ok" }>> {
  const existente = await getProcesso(id);
  if (!existente) return { tipo: "nao_encontrado" };
  const erroDaRegra = regra(existente);
  return erroDaRegra ? { tipo: "recusado", erro: erroDaRegra } : { tipo: "versao_desatualizada" };
}

/** O que o cancelamento grava, e NADA além disto: as 3 colunas e a lista de Atualizações (mais o updated_at, pela versão). Nunca o status. */
export interface DadosDoCancelamento {
  /** Instante do cancelamento (ISO). */
  em: string;
  motivo: string | null;
  por: string | null;
  /** A lista de Atualizações lida na MESMA versão, já com a linha nova. */
  atualizacoes: AtualizacaoProcesso[];
}

// Cancelar: UM UPDATE ... WHERE id = ? AND updated_at = <versão> AND cancelado_em IS NULL AND status <> 'entregue' — sem janela de corrida
// (dois cancelamentos, ou um cancelamento e uma edição, nunca passam juntos). Não grava status nem status_desde.
export async function gravarCancelamentoProcesso(
  id: string,
  versao: string,
  dados: DadosDoCancelamento,
): Promise<ResultadoCancelamento> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db
    .from(TABELA)
    .update({
      cancelado_em: dados.em,
      motivo_cancelamento: dados.motivo,
      cancelado_por: dados.por,
      atualizacoes: dados.atualizacoes,
      updated_at: proximoUpdatedAt(versao),
    })
    .eq("id", id)
    .eq("updated_at", versao)
    .is("cancelado_em", null)
    .neq("status", "entregue")
    .select("*");
  if (error) throw erro("cancelar processo", error);

  const row = (data ?? [])[0] as FollowUpRow | undefined;
  if (row) return { tipo: "ok", processo: montarProcesso(row) };
  return motivoDoUpdateVazio(id, erroPodeCancelar);
}

// Reativar: UM UPDATE ... WHERE id = ? AND updated_at = <versão> AND cancelado_em IS NOT NULL que ZERA as três colunas juntas (a CHECK do
// banco exige) e acrescenta a linha da reativação. O status continua o que estava: nada de status aqui.
export async function gravarReativacaoProcesso(
  id: string,
  versao: string,
  atualizacoes: AtualizacaoProcesso[],
): Promise<ResultadoCancelamento> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db
    .from(TABELA)
    .update({
      cancelado_em: null,
      motivo_cancelamento: null,
      cancelado_por: null,
      atualizacoes,
      updated_at: proximoUpdatedAt(versao),
    })
    .eq("id", id)
    .eq("updated_at", versao)
    .not("cancelado_em", "is", null)
    .select("*");
  if (error) throw erro("reativar processo", error);

  const row = (data ?? [])[0] as FollowUpRow | undefined;
  if (row) return { tipo: "ok", processo: montarProcesso(row) };
  return motivoDoUpdateVazio(id, erroPodeReativar);
}

export async function deleteProcesso(id: string): Promise<boolean> {
  const db = createSupabaseAdminClient();

  const { data, error } = await db.from(TABELA).delete().eq("id", id).select("id");
  if (error) throw erro("excluir processo", error);

  return ((data ?? []) as unknown[]).length > 0;
}
