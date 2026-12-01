import type {
  ArquivoParaEnviar,
  ModoDeLeituraDoDocumento,
  RespostaConfirmacaoDeDocumento,
  RespostaListaDeDocumentos,
  RespostaPreparoDeDocumentos,
  RespostaUrlDoDocumento,
} from "#shared/types/processoDocumento";
import { readApiErrorDetalhado } from "./errorMessages";

// As chamadas às rotas /api/processos/:id/documentos/** (server/api/processos/[id]/documentos/). Só `fetch`: nada de caminho do Storage
// além do que o envio direto exige (o `envio` do preparo). Erro HTTP vira ErroApiDocumentos, com o statusMessage que o servidor mandou.

export class ErroApiDocumentos extends Error {
  constructor(
    mensagem: string,
    readonly status: number,
    /** O `data` do erro do servidor (ex.: { motivo, indice, arquivo } da recusa do preparo, { motivo } da confirmação). */
    readonly data?: unknown,
  ) {
    super(mensagem);
    this.name = "ErroApiDocumentos";
  }
}

const JSON_HEADERS = { "Content-Type": "application/json" };

function base(processoId: string): string {
  return `/api/processos/${encodeURIComponent(processoId)}/documentos`;
}

async function chamar<T>(url: string, init: RequestInit, mensagemPadrao: string): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const { mensagem, data } = await readApiErrorDetalhado(res, mensagemPadrao);
    throw new ErroApiDocumentos(mensagem, res.status, data);
  }
  return (await res.json()) as T;
}

export function listarDocumentos(processoId: string, sinal?: AbortSignal): Promise<RespostaListaDeDocumentos> {
  return chamar(base(processoId), { signal: sinal }, "Não foi possível carregar os documentos.");
}

export function prepararEnvioDeDocumentos(processoId: string, arquivos: ArquivoParaEnviar[]): Promise<RespostaPreparoDeDocumentos> {
  return chamar(base(processoId), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ arquivos }) }, "Não foi possível preparar o envio.");
}

export function confirmarEnvioDeDocumento(processoId: string, documentoId: string): Promise<RespostaConfirmacaoDeDocumento> {
  return chamar(`${base(processoId)}/${encodeURIComponent(documentoId)}/confirmar`, { method: "POST" }, "Não foi possível confirmar o envio.");
}

export function urlDoDocumento(processoId: string, documentoId: string, modo: ModoDeLeituraDoDocumento, sinal?: AbortSignal): Promise<RespostaUrlDoDocumento> {
  return chamar(`${base(processoId)}/${encodeURIComponent(documentoId)}/url?modo=${modo}`, { signal: sinal, cache: "no-store" }, "Não foi possível gerar o link do documento.");
}

export async function apagarDocumento(processoId: string, documentoId: string): Promise<void> {
  await chamar(`${base(processoId)}/${encodeURIComponent(documentoId)}`, { method: "DELETE" }, "Não foi possível apagar o documento.");
}
