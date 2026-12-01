import { createSupabaseAdminClient } from "./supabaseServerClient";
import { erro, num } from "./storeKit";
import { abreNoNavegador } from "../../shared/utils/processoDocumentos";
import type { DocumentoDoProcesso } from "../../shared/types/processoDocumento";

// A tabela follow_up_documentos (RLS sem policies: só a service role). TODA consulta por documento filtra também pelo processo, para um
// documento nunca ser lido ou alterado através de outro processo. Nada aqui toca em follow_up.updated_at.

const TABELA = "follow_up_documentos";

/** O teto de linhas por consulta do PostgREST. */
const TAMANHO_PAGINA = 1000;

/** As colunas da LISTA: o caminho nem sai do banco. */
const COLUNAS_DA_LISTA = "id, nome_original, tamanho, tipo_mime, enviado_em, enviado_por_nome";

export interface DocumentoRow {
  id: string;
  processo_id: string;
  nome_original: string;
  caminho: string;
  tipo_mime: string | null;
  tamanho: number;
  enviado_por: string;
  enviado_por_nome: string;
  criado_em: string;
  enviado_em: string | null;
  excluido_em: string | null;
  excluido_por: string | null;
  excluido_por_nome: string | null;
}

type DocumentoDaListaRow = Pick<DocumentoRow, "id" | "nome_original" | "tamanho" | "tipo_mime" | "enviado_em" | "enviado_por_nome">;

export type NovoDocumentoPendente = Pick<
  DocumentoRow,
  "id" | "processo_id" | "nome_original" | "caminho" | "tipo_mime" | "tamanho" | "enviado_por" | "enviado_por_nome"
>;

/** Monta o documento CAMPO A CAMPO (nunca espalhando a linha): o que não está aqui não sai na resposta. */
export function montarDocumento(row: DocumentoDaListaRow): DocumentoDoProcesso {
  return {
    id: row.id,
    nomeOriginal: row.nome_original,
    tamanho: num(row.tamanho),
    tipoMime: row.tipo_mime ?? null,
    enviadoEm: row.enviado_em ?? "",
    enviadoPorNome: row.enviado_por_nome,
    abreNoNavegador: abreNoNavegador(row.nome_original, row.tipo_mime),
  };
}

/** Um INSERT só: ou entram todos os registros do pedido, ou nenhum. Nascem pendentes (enviado_em vazio). */
export async function inserirDocumentosPendentes(documentos: NovoDocumentoPendente[]): Promise<void> {
  const db = createSupabaseAdminClient();
  const { error } = await db.from(TABELA).insert(documentos.map((d) => ({ ...d, enviado_em: null, excluido_em: null })));
  if (error) throw erro("registrar documentos", error);
}

/** Apaga DE VERDADE registros que ainda estão pendentes (nunca um confirmado). Devolve quantos saíram. */
export async function apagarDocumentosPendentes(processoId: string, ids: string[]): Promise<number> {
  const db = createSupabaseAdminClient();
  const { data, error } = await db.from(TABELA).delete().eq("processo_id", processoId).in("id", ids).is("enviado_em", null).select("id");
  if (error) throw erro("descartar documentos pendentes", error);
  return ((data ?? []) as unknown[]).length;
}

/** O registro inteiro (com o caminho: uso interno do servidor), só se for DESTE processo. */
export async function buscarDocumento(processoId: string, documentoId: string): Promise<DocumentoRow | null> {
  const db = createSupabaseAdminClient();
  const { data, error } = await db.from(TABELA).select("*").eq("processo_id", processoId).eq("id", documentoId).maybeSingle();
  if (error) throw erro("buscar documento", error);
  return (data as DocumentoRow | null) ?? null;
}

/** Marca como confirmado SÓ se ainda estiver pendente. null = outra requisição chegou antes. */
export async function marcarDocumentoEnviado(
  processoId: string,
  documentoId: string,
  dados: { enviadoEm: string; tamanho: number; tipoMime: string | null },
): Promise<DocumentoRow | null> {
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from(TABELA)
    .update({ enviado_em: dados.enviadoEm, tamanho: dados.tamanho, tipo_mime: dados.tipoMime })
    .eq("processo_id", processoId)
    .eq("id", documentoId)
    .is("enviado_em", null)
    .is("excluido_em", null)
    .select("*");
  if (error) throw erro("confirmar documento", error);
  return ((data ?? []) as DocumentoRow[])[0] ?? null;
}

/** Confirmados e não apagados, os mais recentes primeiro. */
export async function listarDocumentosDoProcesso(processoId: string): Promise<DocumentoDoProcesso[]> {
  const db = createSupabaseAdminClient();
  const linhas: DocumentoDaListaRow[] = [];
  for (let de = 0; ; de += TAMANHO_PAGINA) {
    const { data, error } = await db
      .from(TABELA)
      .select(COLUNAS_DA_LISTA)
      .eq("processo_id", processoId)
      .not("enviado_em", "is", null)
      .is("excluido_em", null)
      .order("enviado_em", { ascending: false })
      .order("id", { ascending: true })
      .range(de, de + TAMANHO_PAGINA - 1);
    if (error) throw erro("listar documentos", error);
    const pagina = (data ?? []) as unknown as DocumentoDaListaRow[];
    linhas.push(...pagina);
    if (pagina.length < TAMANHO_PAGINA) break;
  }
  return linhas.map(montarDocumento);
}

/**
 * Exclusão LÓGICA: a data e quem apagou (id e nome) gravados JUNTOS, no mesmo UPDATE (o banco não obriga isso). Só vale para o que
 * ainda não foi apagado: quem apagou primeiro continua registrado.
 */
export async function marcarDocumentoExcluido(
  processoId: string,
  documentoId: string,
  quem: { excluidoEm: string; id: string; nome: string },
): Promise<void> {
  const db = createSupabaseAdminClient();
  const { error } = await db
    .from(TABELA)
    .update({ excluido_em: quem.excluidoEm, excluido_por: quem.id, excluido_por_nome: quem.nome })
    .eq("processo_id", processoId)
    .eq("id", documentoId)
    .is("excluido_em", null);
  if (error) throw erro("apagar documento", error);
}

/** O caminho de TODOS os documentos do processo (pendentes, confirmados e apagados da tela), página por página. */
export async function listarCaminhosDoProcesso(processoId: string): Promise<string[]> {
  const db = createSupabaseAdminClient();
  const caminhos: string[] = [];
  for (let de = 0; ; de += TAMANHO_PAGINA) {
    const { data, error } = await db
      .from(TABELA)
      .select("caminho")
      .eq("processo_id", processoId)
      .order("id", { ascending: true })
      .range(de, de + TAMANHO_PAGINA - 1);
    if (error) throw erro("listar os arquivos do processo", error);
    const pagina = (data ?? []) as unknown as Array<{ caminho: string }>;
    caminhos.push(...pagina.map((linha) => linha.caminho));
    if (pagina.length < TAMANHO_PAGINA) break;
  }
  return caminhos;
}
