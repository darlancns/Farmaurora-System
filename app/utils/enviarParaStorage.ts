import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useRuntimeConfig } from "#app";
import { DOCUMENTOS_BUCKET } from "#shared/utils/processoDocumentos";
import { getSupabaseClient } from "./supabaseClient";

// O ENVIO do arquivo ao Storage, direto do navegador (o corpo não passa pela função do servidor: a Vercel limita a ~4,5 MB), com o token do
// preparo. Duas implementações, a mesma ordem de protocolo (PUT /object/upload/sign/<bucket>/<caminho>?token=..., FormData, SEM upsert):
//
//  1. enviarPeloXhr (a usada): a PRÓPRIA biblioteca (storage-js `uploadToSignedUrl`) monta URL, método, FormData, cabeçalhos e erros; só o
//     TRANSPORTE troca: o `fetch` do cliente é um substituto sobre XMLHttpRequest, que dá progresso de bytes real e cancelamento. É uma
//     opção pública do supabase-js (`global.fetch`), então o protocolo não é reescrito aqui.
//  2. enviarPelaBiblioteca (reserva): `uploadToSignedUrl` com o fetch de sempre, SEM progresso e SEM cancelar durante o envio. Entra no lugar
//     da 1 trocando MODO_DE_ENVIO, se o XHR der problema num navegador.
//
// Testes: tests/unit/processoDocumentosEnvio.spec.ts.

export const MODO_DE_ENVIO: "xhr" | "biblioteca" = "xhr";

export class EnvioCancelado extends Error {
  constructor() {
    super("Envio cancelado.");
    this.name = "EnvioCancelado";
  }
}

export class FalhaDeEnvio extends Error {
  constructor(
    mensagem: string,
    readonly status?: number,
  ) {
    super(mensagem);
    this.name = "FalhaDeEnvio";
  }
}

export interface PedidoDeEnvioAoStorage {
  caminho: string;
  token: string;
  arquivo: Blob;
  tipo: string | null;
  /** Bytes já enviados e o total que o navegador conhece (null = não sabe: a barra fica indeterminada). */
  aoProgredir?: (enviado: number, total: number | null) => void;
  sinal?: AbortSignal;
}

export type TransporteDeEnvio = (pedido: PedidoDeEnvioAoStorage) => Promise<void>;

// ── fetch sobre XMLHttpRequest ──────────────────────────────────────────────────────────────────────────────

export interface ProgressoRegistrado {
  aoProgredir?: (enviado: number, total: number | null) => void;
  /**
   * Cancelamento do envio. O `uploadToSignedUrl` da biblioteca NÃO aceita um AbortSignal (e o `init.signal` que chega aqui vem vazio),
   * então o sinal viaja por este registro, pelo token da URL, e o fetch abaixo o liga ao XMLHttpRequest.
   */
  sinal?: AbortSignal;
}

export interface OpcoesDoFetchXhr {
  criarXhr?: () => XMLHttpRequest;
  /** Quem recebe o progresso do envio cujo token é este (o token está na URL e é único por arquivo). */
  progressoDoToken: (token: string) => ProgressoRegistrado | undefined;
}

function aborto(): DOMException {
  return new DOMException("Envio cancelado.", "AbortError");
}

// Cabeçalhos de resposta "a: b\r\nc: d" -> Headers.
function cabecalhosDaResposta(bruto: string): Headers {
  const headers = new Headers();
  for (const linha of bruto.trim().split(/[\r\n]+/)) {
    const i = linha.indexOf(":");
    if (i > 0) headers.append(linha.slice(0, i).trim(), linha.slice(i + 1).trim());
  }
  return headers;
}

/**
 * Um `fetch` (assinatura da API padrão) sobre XMLHttpRequest: devolve um `Response` de verdade, rejeita com TypeError em falha de rede (como o
 * fetch), com AbortError ao cancelar (`init.signal`), e repassa o progresso de ENVIO (upload.onprogress) a quem registrou o token da URL.
 */
export function criarFetchSobreXhr(opcoes: OpcoesDoFetchXhr): typeof fetch {
  const criarXhr = opcoes.criarXhr ?? (() => new XMLHttpRequest());
  return (entrada, init) =>
    new Promise<Response>((resolver, rejeitar) => {
      const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
      let token = "";
      try {
        token = new URL(url, "http://localhost").searchParams.get("token") ?? "";
      } catch {
        token = "";
      }
      const progresso = opcoes.progressoDoToken(token);
      const sinal = init?.signal ?? progresso?.sinal ?? undefined;
      if (sinal?.aborted) {
        rejeitar(aborto());
        return;
      }

      const xhr = criarXhr();

      xhr.open(init?.method ?? "GET", url, true);
      new Headers(init?.headers).forEach((valor, nome) => xhr.setRequestHeader(nome, valor));

      const aoAbortarSinal = () => xhr.abort();
      sinal?.addEventListener("abort", aoAbortarSinal, { once: true });
      const limpar = () => {
        sinal?.removeEventListener("abort", aoAbortarSinal);
        xhr.upload.onprogress = null; // terminou: nenhum progresso atrasado vai para quem já acabou
      };

      xhr.upload.onprogress = (e) => progresso?.aoProgredir?.(e.loaded, e.lengthComputable ? e.total : null);
      xhr.onload = () => {
        limpar();
        // Resposta sem corpo (204, 205, 304) não aceita corpo no Response.
        const semCorpo = [204, 205, 304].includes(xhr.status);
        try {
          resolver(
            new Response(semCorpo ? null : xhr.responseText, {
              status: xhr.status,
              statusText: xhr.statusText,
              headers: cabecalhosDaResposta(xhr.getAllResponseHeaders()),
            }),
          );
        } catch (e) {
          rejeitar(e);
        }
      };
      xhr.onerror = () => {
        limpar();
        rejeitar(new TypeError("Failed to fetch"));
      };
      xhr.ontimeout = xhr.onerror;
      xhr.onabort = () => {
        limpar();
        rejeitar(aborto());
      };

      xhr.send((init?.body as XMLHttpRequestBodyInit | null | undefined) ?? null);
    });
}

// ── Cliente só do envio ─────────────────────────────────────────────────────────────────────────────────────

const progressoPorToken = new Map<string, ProgressoRegistrado>();
let clienteDeEnvio: SupabaseClient | null = null;

// Um cliente à parte, SEM sessão (o token do envio é quem autoriza; a chave pública só passa pelo gateway): `accessToken` evita criar um
// segundo cliente de autenticação. O `fetch` dele é o substituto sobre XMLHttpRequest.
function obterClienteDeEnvio(): SupabaseClient {
  if (clienteDeEnvio) return clienteDeEnvio;
  const config = useRuntimeConfig();
  const url = String(config.public.supabaseUrl ?? "");
  const chave = String(config.public.supabaseAnonKey ?? "");
  if (!url || !chave) throw new FalhaDeEnvio("Supabase não configurado.");
  clienteDeEnvio = createClient(url, chave, {
    accessToken: async () => null,
    global: { fetch: criarFetchSobreXhr({ progressoDoToken: (token) => progressoPorToken.get(token) }) },
  });
  return clienteDeEnvio;
}

function deErroDoStorage(erro: { message?: string; status?: number; statusCode?: string | number }): FalhaDeEnvio {
  const status = Number(erro.status ?? erro.statusCode);
  return new FalhaDeEnvio(erro.message || "Falha ao enviar o arquivo.", Number.isFinite(status) ? status : undefined);
}

/** O envio com progresso e cancelamento (ver o cabeçalho). SEM upsert: o token vale para criar o objeto, não para sobrescrevê-lo. */
export const enviarPeloXhr: TransporteDeEnvio = async (pedido) => {
  const cliente = obterClienteDeEnvio();
  progressoPorToken.set(pedido.token, { aoProgredir: pedido.aoProgredir, sinal: pedido.sinal });
  try {
    const { error } = await cliente.storage
      .from(DOCUMENTOS_BUCKET)
      .uploadToSignedUrl(pedido.caminho, pedido.token, pedido.arquivo, { upsert: false, ...(pedido.tipo ? { contentType: pedido.tipo } : {}) });
    if (pedido.sinal?.aborted) throw new EnvioCancelado();
    if (error) throw deErroDoStorage(error as { message?: string; status?: number; statusCode?: string });
  } finally {
    progressoPorToken.delete(pedido.token);
  }
};

/** A reserva: o cliente de sempre, sem progresso e sem cancelar durante o envio. */
export const enviarPelaBiblioteca: TransporteDeEnvio = async (pedido) => {
  const { error } = await getSupabaseClient()
    .storage.from(DOCUMENTOS_BUCKET)
    .uploadToSignedUrl(pedido.caminho, pedido.token, pedido.arquivo, { upsert: false, ...(pedido.tipo ? { contentType: pedido.tipo } : {}) });
  if (error) throw deErroDoStorage(error as { message?: string; status?: number; statusCode?: string });
};

/** O transporte em uso (MODO_DE_ENVIO). */
export const transporteDeEnvioPadrao: TransporteDeEnvio = (pedido) => (MODO_DE_ENVIO === "xhr" ? enviarPeloXhr(pedido) : enviarPelaBiblioteca(pedido));
