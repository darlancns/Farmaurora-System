import type { DocumentoDoProcesso } from "../../../shared/types/processoDocumento";
import { abreNoNavegador, validarPedidoDeEnvio } from "../../../shared/utils/processoDocumentos";
import type { PedidoDeEnvioAoStorage, TransporteDeEnvio } from "../../../app/utils/enviarParaStorage";
import { EnvioCancelado, FalhaDeEnvio } from "../../../app/utils/enviarParaStorage";

// A API de documentos SIMULADA (nada de rede, nada de produção): um `fetch` falso que responde como as rotas de server/api/processos/[id]/documentos/
// (mesmos formatos de resposta e de erro, mesmas regras compartilhadas) e um transporte de envio falso (o "Storage"). Sem dependência do vitest:
// os specs e a página de captura (Playwright) usam o mesmo arquivo. Dados fictícios (TESTE).

export interface RequisicaoFalsa {
  metodo: string;
  caminho: string;
  consulta: URLSearchParams;
  corpo: unknown;
}

export type Interceptador = (req: RequisicaoFalsa) => Promise<Response | undefined> | Response | undefined;

const ROTA = /^\/api\/processos\/([^/]+)\/documentos(?:\/([^/]+?)(?:\/(confirmar|url))?)?$/;

interface Pendente {
  id: string;
  processoId: string;
  nome: string;
  tamanho: number;
  tipo: string | null;
  caminho: string;
}

// Ids gerados pela API simulada ficam numa faixa própria (9xxxxx): os testes semeiam documentos com ids baixos (1, 2, 3...) e não podem colidir.
let sequencia = 900_000;
const uuidFalso = () => `00000000-0000-4000-8000-${String(++sequencia).padStart(12, "0")}`;

function json(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
}

function erro(status: number, statusMessage: string, data?: unknown): Response {
  return json({ statusCode: status, statusMessage, ...(data === undefined ? {} : { data }) }, status);
}

export class ApiDocumentosFalsa {
  /** Os documentos confirmados (os da lista), por processo, os mais recentes primeiro. */
  readonly documentos = new Map<string, DocumentoDoProcesso[]>();
  /** Os registros pendentes (preparados e ainda não confirmados). */
  readonly pendentes = new Map<string, Pendente>();
  /** Os que foram apagados (para o teste conferir). */
  readonly apagados: string[] = [];
  readonly requisicoes: RequisicaoFalsa[] = [];
  /** Quem enviou, nos documentos confirmados por esta API. */
  quemEnvia = "Fulano";
  private readonly interceptadores: Interceptador[] = [];
  /** Tipo (do Storage) de cada arquivo enviado, por caminho: o transporte falso preenche; sem ele vale o tipo declarado. */
  readonly tiposGuardados = new Map<string, string | null>();

  semear(processoId: string, docs: DocumentoDoProcesso[]): void {
    this.documentos.set(processoId, [...docs]);
  }

  /** Antes de responder, cada interceptador pode devolver a própria resposta (ou segurar a requisição com uma promessa). */
  interceptar(fn: Interceptador): () => void {
    this.interceptadores.push(fn);
    return () => {
      const i = this.interceptadores.indexOf(fn);
      if (i >= 0) this.interceptadores.splice(i, 1);
    };
  }

  /** As requisições feitas a rotas que casam com `padrao` (método e caminho, ex.: /POST .*confirmar/). */
  chamadas(padrao: RegExp): RequisicaoFalsa[] {
    return this.requisicoes.filter((r) => padrao.test(`${r.metodo} ${r.caminho}${r.consulta.size ? `?${r.consulta}` : ""}`));
  }

  /** Troca o `fetch` do alvo por este. Devolve como restaurar. */
  instalar(alvo: { fetch: typeof fetch } = globalThis as unknown as { fetch: typeof fetch }): () => void {
    const original = alvo.fetch;
    alvo.fetch = this.fetch;
    return () => {
      alvo.fetch = original;
    };
  }

  readonly fetch: typeof fetch = async (entrada, init) => {
    const bruta = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
    const url = new URL(bruta, "http://localhost");
    let corpo: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        corpo = JSON.parse(init.body);
      } catch {
        corpo = init.body;
      }
    }
    const req: RequisicaoFalsa = { metodo: (init?.method ?? "GET").toUpperCase(), caminho: url.pathname, consulta: url.searchParams, corpo };
    this.requisicoes.push(req);
    const sinal = init?.signal ?? undefined;
    for (const fn of [...this.interceptadores]) {
      const resposta = await fn(req);
      if (sinal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (resposta) return resposta;
    }
    if (sinal?.aborted) throw new DOMException("Aborted", "AbortError");
    return this.responder(req);
  };

  private responder(req: RequisicaoFalsa): Response {
    const m = ROTA.exec(req.caminho);
    if (!m) return erro(404, "Rota não encontrada.");
    const processoId = decodeURIComponent(m[1]!);
    const documentoId = m[2] ? decodeURIComponent(m[2]) : null;
    const acao = m[3] ?? null;
    const lista = this.documentos.get(processoId) ?? [];

    if (!documentoId) {
      if (req.metodo === "GET") return json({ documentos: lista.map((d) => ({ ...d })) });
      if (req.metodo === "POST") return this.preparar(processoId, req.corpo);
    } else if (acao === "confirmar" && req.metodo === "POST") {
      return this.confirmar(processoId, documentoId);
    } else if (acao === "url" && req.metodo === "GET") {
      const doc = lista.find((d) => d.id === documentoId);
      if (!doc) return erro(404, "Documento não encontrado.");
      const modo = req.consulta.get("modo");
      if (modo !== "abrir" && modo !== "baixar") return erro(400, "Informe modo=abrir ou modo=baixar.");
      const abrir = modo === "abrir" && doc.abreNoNavegador;
      const url = `https://storage.falso/object/sign/processos-documentos/x/${doc.id}?token=leitura${abrir ? "" : `&download=${encodeURIComponent(doc.nomeOriginal)}`}`;
      return json({ url, modo: abrir ? "abrir" : "baixar", nomeOriginal: doc.nomeOriginal, expiraEmSegundos: 60 });
    } else if (!acao && req.metodo === "DELETE") {
      const existe = lista.some((d) => d.id === documentoId) || this.pendentes.has(documentoId);
      if (!existe) return erro(404, "Documento não encontrado.");
      this.documentos.set(processoId, lista.filter((d) => d.id !== documentoId));
      this.pendentes.delete(documentoId);
      this.apagados.push(documentoId);
      return json({ deleted: true });
    }
    return erro(405, "Método não permitido.");
  }

  private preparar(processoId: string, corpo: unknown): Response {
    const pedido = validarPedidoDeEnvio(corpo);
    if (!pedido.ok) return erro(400, pedido.mensagem, { motivo: pedido.motivo, indice: pedido.indice, arquivo: pedido.arquivo });
    const documentos = pedido.arquivos.map((a) => {
      const id = uuidFalso();
      const caminho = `processos/${processoId}/${id}-${a.nome.replace(/[^A-Za-z0-9._-]+/g, "_")}`;
      this.pendentes.set(id, { id, processoId, nome: a.nome, tamanho: a.tamanho, tipo: a.tipo, caminho });
      return { id, nomeOriginal: a.nome, tamanho: a.tamanho, envio: { caminho, token: `token-${id}` } };
    });
    return json({ documentos });
  }

  private confirmar(processoId: string, documentoId: string): Response {
    const confirmado = (this.documentos.get(processoId) ?? []).find((d) => d.id === documentoId);
    if (confirmado) return json({ documento: confirmado });
    const p = this.pendentes.get(documentoId);
    if (!p || p.processoId !== processoId) return erro(404, "Documento não encontrado.");
    const tipo = this.tiposGuardados.has(p.caminho) ? (this.tiposGuardados.get(p.caminho) ?? null) : p.tipo;
    const documento: DocumentoDoProcesso = {
      id: p.id,
      nomeOriginal: p.nome,
      tamanho: p.tamanho,
      tipoMime: tipo,
      enviadoEm: new Date().toISOString(),
      enviadoPorNome: this.quemEnvia,
      abreNoNavegador: abreNoNavegador(p.nome, tipo),
    };
    this.pendentes.delete(documentoId);
    this.documentos.set(processoId, [documento, ...(this.documentos.get(processoId) ?? [])]);
    return json({ documento });
  }
}

/** Um documento confirmado de mentira (PDF por padrão). */
export function documentoFalso(parcial: Partial<DocumentoDoProcesso> = {}): DocumentoDoProcesso {
  const nome = parcial.nomeOriginal ?? "Laudo.pdf";
  const tipo = "tipoMime" in parcial ? (parcial.tipoMime ?? null) : "application/pdf";
  return {
    id: parcial.id ?? uuidFalso(),
    nomeOriginal: nome,
    tamanho: 1_258_291,
    tipoMime: tipo,
    enviadoEm: "2026-11-28T15:00:00.000Z",
    enviadoPorNome: "Bruno",
    abreNoNavegador: abreNoNavegador(nome, tipo),
    ...parcial,
  };
}

// ── O "Storage" do envio ────────────────────────────────────────────────────────────────────────────────────

export interface EnvioFalso {
  pedido: PedidoDeEnvioAoStorage;
  /** Termina o envio com sucesso. */
  concluir: () => void;
  /** Termina o envio com falha. */
  falhar: (mensagem?: string) => void;
  /** Informa progresso de bytes (o que o XMLHttpRequest faria). */
  progredir: (enviado: number, total?: number | null) => void;
  readonly cancelado: boolean;
}

/**
 * Um transporte de envio que NÃO envia nada: cada envio fica "no ar" até o teste concluir, falhar ou cancelar (o AbortSignal rejeita com
 * EnvioCancelado, como o transporte real). `envios` lista todos, na ordem em que começaram.
 */
export function criarTransporteFalso(api?: ApiDocumentosFalsa): { transporte: TransporteDeEnvio; envios: EnvioFalso[]; emAndamento: () => EnvioFalso[] } {
  const envios: EnvioFalso[] = [];
  const terminados = new Set<EnvioFalso>();
  const transporte: TransporteDeEnvio = (pedido) =>
    new Promise<void>((resolver, rejeitar) => {
      let cancelado = false;
      const envio: EnvioFalso = {
        pedido,
        concluir: () => {
          terminados.add(envio);
          api?.tiposGuardados.set(pedido.caminho, pedido.tipo);
          resolver();
        },
        falhar: (mensagem) => {
          terminados.add(envio);
          rejeitar(new FalhaDeEnvio(mensagem ?? "falha simulada"));
        },
        progredir: (enviado, total) => pedido.aoProgredir?.(enviado, total === undefined ? pedido.arquivo.size : total),
        get cancelado() {
          return cancelado;
        },
      };
      pedido.sinal?.addEventListener("abort", () => {
        cancelado = true;
        terminados.add(envio);
        rejeitar(new EnvioCancelado());
      });
      envios.push(envio);
    });
  return { transporte, envios, emAndamento: () => envios.filter((e) => !terminados.has(e)) };
}
