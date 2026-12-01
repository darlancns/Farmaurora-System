// Contratos das rotas de documentos do processo (/api/processos/:id/documentos...). O caminho no Storage NÃO faz parte do documento:
// só aparece no preparo do envio, porque o navegador precisa dele para enviar direto.

/** Um documento confirmado e não apagado, como a tela o vê. */
export interface DocumentoDoProcesso {
  id: string;
  nomeOriginal: string;
  /** Em bytes. */
  tamanho: number;
  tipoMime: string | null;
  /** Instante da confirmação do envio (ISO 8601). */
  enviadoEm: string;
  enviadoPorNome: string;
  /** true = "abrir" mostra no navegador (PDF, PNG, JPEG, WebP, GIF); false = sempre baixa. */
  abreNoNavegador: boolean;
}

export interface ArquivoParaEnviar {
  nome: string;
  /** Em bytes (File.size). */
  tamanho: number;
  /** File.type; opcional. */
  tipo?: string | null;
}

export interface PedidoDeEnvioDeDocumentos {
  arquivos: ArquivoParaEnviar[];
}

export interface DocumentoPreparado {
  id: string;
  nomeOriginal: string;
  tamanho: number;
  /** Para supabase.storage.from(DOCUMENTOS_BUCKET).uploadToSignedUrl(envio.caminho, envio.token, arquivo). Vale 2 horas. */
  envio: { caminho: string; token: string };
}

/** Na MESMA ordem dos arquivos do pedido. */
export interface RespostaPreparoDeDocumentos {
  documentos: DocumentoPreparado[];
}

export interface RespostaConfirmacaoDeDocumento {
  documento: DocumentoDoProcesso;
}

/** Mais recentes primeiro. */
export interface RespostaListaDeDocumentos {
  documentos: DocumentoDoProcesso[];
}

export type ModoDeLeituraDoDocumento = "abrir" | "baixar";

export interface RespostaUrlDoDocumento {
  url: string;
  /** O modo que VALEU: um pedido "abrir" de um arquivo que não abre volta como "baixar". */
  modo: ModoDeLeituraDoDocumento;
  nomeOriginal: string;
  expiraEmSegundos: number;
}

export interface RespostaExclusaoDeDocumento {
  deleted: true;
}
