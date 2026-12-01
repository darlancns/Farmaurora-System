import { createError } from "h3";
import { createSupabaseAdminClient } from "./supabaseServerClient";
import { DOCUMENTOS_BUCKET, VALIDADE_URL_DOCUMENTO_SEGUNDOS } from "../../shared/utils/processoDocumentos";

// Wrapper fino sobre o Storage dos documentos do processo (bucket privado, só service role), no padrão de attachmentStorage.ts. Uma
// diferença: a mensagem do Storage vai só para o LOG, nunca para a resposta, porque ela pode citar o caminho interno do arquivo.

function bucket() {
  return createSupabaseAdminClient().storage.from(DOCUMENTOS_BUCKET);
}

function falhaDoStorage(acao: string, detalhe?: string) {
  console.error(`[documentos] falha no Storage (${acao}): ${detalhe ?? "sem resposta"}`);
  return createError({ statusCode: 502, statusMessage: `Falha no armazenamento de documentos (${acao}). Tente novamente.` });
}

interface ErroDoStorage {
  message?: string;
  status?: number;
  statusCode?: string;
}

// "Objeto não existe". Um "bucket não encontrado" também vem como 404, mas é defeito de configuração: NÃO conta como arquivo ausente
// (senão a confirmação descartaria o registro de um envio que pode ter dado certo).
function objetoAusente(e: ErroDoStorage): boolean {
  if (/bucket/i.test(e.message ?? "")) return false;
  return e.status === 404 || e.statusCode === "404" || e.statusCode === "NoSuchKey";
}

/** Autoriza o navegador a enviar UM arquivo direto ao Storage (vale 2 horas). Sem upsert: não sobrescreve um objeto que já existe. */
export async function criarTokenDeEnvio(caminho: string): Promise<string> {
  const { data, error } = await bucket().createSignedUploadUrl(caminho);
  if (error || !data) throw falhaDoStorage("preparar envio", error?.message);
  return data.token;
}

export type ObjetoNoStorage = { existe: false } | { existe: true; tamanho: number; tipoMime: string | null };

/**
 * O que o Storage TEM no caminho. Só `size` e `contentType` (medidos pelo Storage): o campo `metadata` da resposta é escrito por quem
 * envia e não é lido. Falha que não seja "não existe" vira 502: na dúvida, ninguém apaga nem confirma nada.
 */
export async function lerObjeto(caminho: string): Promise<ObjetoNoStorage> {
  const { data, error } = await bucket().info(caminho);
  if (error) {
    if (objetoAusente(error as ErroDoStorage)) return { existe: false };
    throw falhaDoStorage("conferir o arquivo", error.message);
  }
  if (!data || typeof data.size !== "number") throw falhaDoStorage("conferir o arquivo", "resposta sem o tamanho do objeto");
  return { existe: true, tamanho: data.size, tipoMime: data.contentType || null };
}

/** Remove objetos (um caminho sem objeto não é erro). Devolve a falha em vez de lançar: quem chama decide se aborta. */
export async function removerObjetos(caminhos: string[]): Promise<{ ok: true } | { ok: false; detalhe: string }> {
  try {
    const { error } = await bucket().remove(caminhos);
    return error ? { ok: false, detalhe: error.message } : { ok: true };
  } catch (e) {
    return { ok: false, detalhe: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * URL assinada de leitura (~60 s), gerada na hora. `baixarComo` = o nome do download; null = abrir no navegador.
 * O parâmetro `download` é acrescentado aqui, e não pela opção `download` da biblioteca: o storage-js 2.116.0 codifica o nome DUAS
 * vezes ("Relatório.pdf" baixaria como "Relat%C3%B3rio.pdf").
 */
export async function criarUrlDeLeitura(caminho: string, baixarComo: string | null): Promise<string> {
  const { data, error } = await bucket().createSignedUrl(caminho, VALIDADE_URL_DOCUMENTO_SEGUNDOS);
  if (error || !data?.signedUrl) {
    if (error && objetoAusente(error as ErroDoStorage)) {
      throw createError({ statusCode: 404, statusMessage: "O arquivo deste documento não está no armazenamento." });
    }
    throw falhaDoStorage("gerar o link", error?.message);
  }
  if (baixarComo === null) return data.signedUrl;
  const separador = data.signedUrl.includes("?") ? "&" : "?";
  return `${data.signedUrl}${separador}download=${encodeURIComponent(baixarComo)}`;
}
