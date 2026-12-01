// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#app", () => ({
  useRuntimeConfig: () => ({ public: { supabaseUrl: "https://projeto-teste.supabase.co", supabaseAnonKey: "chave-publica-de-teste" } }),
  useState: () => ({ value: undefined }),
}));

import {
  criarFetchSobreXhr,
  EnvioCancelado,
  enviarPeloXhr,
  FalhaDeEnvio,
  MODO_DE_ENVIO,
  transporteDeEnvioPadrao,
  type ProgressoRegistrado,
} from "../../app/utils/enviarParaStorage";

// O envio do arquivo ao Storage: o `fetch` sobre XMLHttpRequest (progresso real e cancelamento) e a PROVA de que a biblioteca (storage-js
// `uploadToSignedUrl`) monta por cima dele o mesmo pedido de sempre: PUT /object/upload/sign/<bucket>/<caminho>?token=..., FormData, SEM upsert.
// Nenhuma rede: o XMLHttpRequest é falso.

class XhrFalso {
  static todos: XhrFalso[] = [];
  metodo = "";
  url = "";
  cabecalhos: Record<string, string> = {};
  corpo: unknown = undefined;
  enviado = false;
  abortado = false;
  status = 0;
  statusText = "";
  responseText = "";
  cabecalhosDaResposta = "content-type: application/json\r\nx-teste: sim\r\n";
  upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  constructor() {
    XhrFalso.todos.push(this);
  }
  open(metodo: string, url: string): void {
    this.metodo = metodo;
    this.url = url;
  }
  setRequestHeader(nome: string, valor: string): void {
    this.cabecalhos[nome.toLowerCase()] = valor;
  }
  send(corpo: unknown): void {
    this.corpo = corpo;
    this.enviado = true;
  }
  abort(): void {
    this.abortado = true;
    this.onabort?.();
  }
  getAllResponseHeaders(): string {
    return this.cabecalhosDaResposta;
  }
  progresso(loaded: number, total: number, computavel = true): void {
    this.upload.onprogress?.({ loaded, total, lengthComputable: computavel } as ProgressEvent);
  }
  responder(status: number, texto: string, statusText = ""): void {
    this.status = status;
    this.statusText = statusText;
    this.responseText = texto;
    this.onload?.();
  }
}

const ultimo = () => XhrFalso.todos[XhrFalso.todos.length - 1]!;
const criarXhr = () => new XhrFalso() as unknown as XMLHttpRequest;

beforeEach(() => {
  XhrFalso.todos.length = 0;
  vi.stubGlobal("XMLHttpRequest", XhrFalso);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("criarFetchSobreXhr: um fetch sobre XMLHttpRequest", () => {
  function criar(registro: Record<string, ProgressoRegistrado> = {}) {
    return criarFetchSobreXhr({ criarXhr, progressoDoToken: (t) => registro[t] });
  }

  it("repassa método, URL, cabeçalhos (de um Headers ou de um objeto) e o corpo, sem inventar Content-Type", async () => {
    const corpo = new FormData();
    corpo.append("", new File(["x"], "a.pdf"));
    const p = criar()("https://x.test/storage/v1/object/upload/sign/b/c.pdf?token=T1", {
      method: "PUT",
      headers: new Headers({ apikey: "k", "x-upsert": "false" }),
      body: corpo,
    });
    const xhr = ultimo();
    expect(xhr.metodo).toBe("PUT");
    expect(xhr.url).toBe("https://x.test/storage/v1/object/upload/sign/b/c.pdf?token=T1");
    expect(xhr.cabecalhos).toEqual({ apikey: "k", "x-upsert": "false" });
    expect(xhr.corpo).toBe(corpo);
    expect(xhr.cabecalhos["content-type"]).toBeUndefined();
    xhr.responder(200, "{}");
    await p;

    criar()("https://x.test/a?token=T2", { method: "POST", headers: { Authorization: "Bearer z" } });
    expect(ultimo().cabecalhos).toEqual({ authorization: "Bearer z" });
  });

  it("devolve um Response de verdade (status, ok, json, cabeçalhos)", async () => {
    const p = criar()("https://x.test/a?token=T", { method: "PUT" });
    ultimo().responder(200, JSON.stringify({ Key: "b/c.pdf" }), "OK");
    const r = await p;
    expect(r).toBeInstanceOf(Response);
    expect(r.ok).toBe(true);
    expect(r.status).toBe(200);
    expect(r.headers.get("x-teste")).toBe("sim");
    expect(await r.json()).toEqual({ Key: "b/c.pdf" });
  });

  it("erro HTTP continua sendo uma resposta (ok = false), como no fetch", async () => {
    const p = criar()("https://x.test/a?token=T", { method: "PUT" });
    ultimo().responder(400, JSON.stringify({ message: "ruim" }), "Bad Request");
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ message: "ruim" });
  });

  it("resposta sem corpo (204) não quebra", async () => {
    const p = criar()("https://x.test/a?token=T", { method: "DELETE" });
    ultimo().responder(204, "");
    expect((await p).status).toBe(204);
  });

  it("falha de rede e tempo esgotado rejeitam com TypeError (como o fetch)", async () => {
    const p1 = criar()("https://x.test/a?token=T", { method: "PUT" });
    ultimo().onerror?.();
    await expect(p1).rejects.toBeInstanceOf(TypeError);
    const p2 = criar()("https://x.test/a?token=T", { method: "PUT" });
    ultimo().ontimeout?.();
    await expect(p2).rejects.toBeInstanceOf(TypeError);
  });

  it("o progresso de ENVIO vai para quem registrou o TOKEN da URL (e só para ele)", () => {
    const a: Array<[number, number | null]> = [];
    const b: Array<[number, number | null]> = [];
    const f = criar({ TA: { aoProgredir: (e, t) => a.push([e, t]) }, TB: { aoProgredir: (e, t) => b.push([e, t]) } });
    void f("https://x.test/up?token=TA", { method: "PUT" });
    const xa = ultimo();
    void f("https://x.test/up?token=TB", { method: "PUT" });
    const xb = ultimo();
    xa.progresso(100, 1000);
    xb.progresso(5, 50);
    xa.progresso(700, 1000);
    expect(a).toEqual([
      [100, 1000],
      [700, 1000],
    ]);
    expect(b).toEqual([[5, 50]]);
  });

  it("total desconhecido (lengthComputable falso) vira null: a barra fica indeterminada", () => {
    const a: Array<[number, number | null]> = [];
    void criar({ T: { aoProgredir: (e, t) => a.push([e, t]) } })("https://x.test/up?token=T", { method: "PUT" });
    ultimo().progresso(10, 0, false);
    expect(a).toEqual([[10, null]]);
  });

  it("sem ninguém registrado, o progresso é ignorado sem erro", () => {
    void criar()("https://x.test/up?token=SEM", { method: "PUT" });
    expect(() => ultimo().progresso(1, 2)).not.toThrow();
  });

  it("o AbortSignal cancela o XMLHttpRequest e rejeita com AbortError", async () => {
    const c = new AbortController();
    const p = criar()("https://x.test/a?token=T", { method: "PUT", signal: c.signal });
    const xhr = ultimo();
    c.abort();
    expect(xhr.abortado).toBe(true);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("o sinal REGISTRADO pelo token (a biblioteca não aceita signal) cancela o XMLHttpRequest", async () => {
    const c = new AbortController();
    const p = criar({ TCANC: { sinal: c.signal } })("https://x.test/a?token=TCANC", { method: "PUT" });
    const xhr = ultimo();
    c.abort();
    expect(xhr.abortado).toBe(true);
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });

  it("sinal registrado que já nasceu cancelado: nem abre o XMLHttpRequest", async () => {
    const c = new AbortController();
    c.abort();
    await expect(criar({ T: { sinal: c.signal } })("https://x.test/a?token=T", { method: "PUT" })).rejects.toMatchObject({ name: "AbortError" });
    expect(XhrFalso.todos).toHaveLength(0);
  });

  it("depois de terminar o progresso atrasado do XMLHttpRequest é desligado", async () => {
    const vistos: number[] = [];
    const p = criar({ T: { aoProgredir: (e) => vistos.push(e) } })("https://x.test/a?token=T", { method: "PUT" });
    const xhr = ultimo();
    xhr.responder(200, "{}");
    await p;
    expect(xhr.upload.onprogress).toBeNull();
  });

  it("sinal que já nasceu cancelado: rejeita sem sequer abrir o XMLHttpRequest", async () => {
    const c = new AbortController();
    c.abort();
    await expect(criar()("https://x.test/a?token=T", { method: "PUT", signal: c.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(XhrFalso.todos).toHaveLength(0);
  });

  it("depois de terminar, cancelar o sinal não faz mais nada", async () => {
    const c = new AbortController();
    const p = criar()("https://x.test/a?token=T", { method: "PUT", signal: c.signal });
    const xhr = ultimo();
    xhr.responder(200, "{}");
    await p;
    c.abort();
    expect(xhr.abortado).toBe(false);
  });
});

describe("a BIBLIOTECA (storage-js uploadToSignedUrl) por cima do nosso transporte: o mesmo protocolo", () => {
  function clienteComTransporte(registro: Record<string, ProgressoRegistrado> = {}) {
    return createClient("https://projeto-teste.supabase.co", "chave-publica-de-teste", {
      accessToken: async () => null,
      global: { fetch: criarFetchSobreXhr({ criarXhr, progressoDoToken: (t) => registro[t] }) },
    });
  }
  const BUCKET = "processos-documentos";
  const CAMINHO = "processos/proc_1/00000000-0000-4000-8000-000000000001-Laudo.pdf";

  async function enviar(registro: Record<string, ProgressoRegistrado> = {}) {
    const arquivo = new File([new Uint8Array(2048)], "Laudo.pdf", { type: "application/pdf" });
    const promessa = clienteComTransporte(registro).storage.from(BUCKET).uploadToSignedUrl(CAMINHO, "TOKEN-DO-ENVIO", arquivo, { upsert: false, contentType: "application/pdf" });
    await vi.waitFor(() => expect(XhrFalso.todos.length).toBe(1));
    await vi.waitFor(() => expect(ultimo().enviado).toBe(true));
    return { promessa, xhr: ultimo(), arquivo };
  }

  it("PUT em /storage/v1/object/upload/sign/<bucket>/<caminho>?token=<token>", async () => {
    const { promessa, xhr } = await enviar();
    expect(xhr.metodo).toBe("PUT");
    const url = new URL(xhr.url);
    expect(url.origin).toBe("https://projeto-teste.supabase.co");
    expect(url.pathname).toBe(`/storage/v1/object/upload/sign/${BUCKET}/${CAMINHO}`);
    expect(url.searchParams.get("token")).toBe("TOKEN-DO-ENVIO");
    xhr.responder(200, JSON.stringify({ Key: `${BUCKET}/${CAMINHO}` }));
    const { data, error } = await promessa;
    expect(error).toBeNull();
    expect(data).toMatchObject({ path: CAMINHO });
  });

  it("SEM upsert: o cabeçalho x-upsert é 'false'", async () => {
    const { promessa, xhr } = await enviar();
    expect(xhr.cabecalhos["x-upsert"]).toBe("false");
    xhr.responder(200, "{}");
    await promessa;
  });

  it("a chave pública passa pelo gateway (apikey e Authorization), e a chave de serviço NUNCA aparece", async () => {
    const { promessa, xhr } = await enviar();
    expect(xhr.cabecalhos.apikey).toBe("chave-publica-de-teste");
    expect(xhr.cabecalhos.authorization).toBe("Bearer chave-publica-de-teste");
    expect(JSON.stringify(xhr.cabecalhos)).not.toMatch(/service/i);
    xhr.responder(200, "{}");
    await promessa;
  });

  it("o corpo é um FormData com o arquivo (campo de nome vazio, como a biblioteca faz) e cacheControl", async () => {
    const { promessa, xhr, arquivo } = await enviar();
    expect(xhr.corpo).toBeInstanceOf(FormData);
    const form = xhr.corpo as FormData;
    expect(form.get("cacheControl")).toBe("3600");
    const parte = form.get("") as File;
    expect(parte).toBeInstanceOf(File);
    expect(parte.name).toBe("Laudo.pdf");
    expect(parte.size).toBe(arquivo.size);
    expect(parte.type).toBe("application/pdf");
    expect(xhr.cabecalhos["content-type"]).toBeUndefined(); // o navegador põe o multipart com o boundary
    xhr.responder(200, "{}");
    await promessa;
  });

  it("o progresso dos bytes chega a quem registrou o token", async () => {
    const vistos: Array<[number, number | null]> = [];
    const { promessa, xhr } = await enviar({ "TOKEN-DO-ENVIO": { aoProgredir: (e, t) => vistos.push([e, t]) } });
    xhr.progresso(1024, 2300);
    xhr.progresso(2300, 2300);
    xhr.responder(200, "{}");
    await promessa;
    expect(vistos).toEqual([
      [1024, 2300],
      [2300, 2300],
    ]);
  });

  it("erro do Storage (ex.: arquivo grande demais) volta como error da biblioteca, com a mensagem e o status", async () => {
    const { promessa, xhr } = await enviar();
    xhr.responder(413, JSON.stringify({ statusCode: "413", error: "Payload too large", message: "The object exceeded the maximum allowed size" }), "Payload Too Large");
    const { data, error } = await promessa;
    expect(data).toBeNull();
    expect(error).toMatchObject({ message: "The object exceeded the maximum allowed size", status: 413 });
  });

  it("objeto que já existe (sem upsert): 409 vira erro, nada é sobrescrito", async () => {
    const { promessa, xhr } = await enviar();
    xhr.responder(409, JSON.stringify({ statusCode: "409", error: "Duplicate", message: "The resource already exists" }));
    const { error } = await promessa;
    expect(error).toMatchObject({ status: 409 });
  });

  it("sem rede: a biblioteca devolve error (não lança)", async () => {
    const { promessa, xhr } = await enviar();
    xhr.onerror?.();
    const { data, error } = await promessa;
    expect(data).toBeNull();
    expect(error).toBeTruthy();
  });
});

describe("enviarPeloXhr: o transporte que o app usa", () => {
  const pedido = (extra: Partial<Parameters<typeof enviarPeloXhr>[0]> = {}) => ({
    caminho: "processos/proc_1/00000000-0000-4000-8000-000000000002-a.pdf",
    token: "TOKEN-2",
    arquivo: new File([new Uint8Array(500)], "a.pdf", { type: "application/pdf" }),
    tipo: "application/pdf",
    ...extra,
  });
  const esperarEnvio = () => vi.waitFor(() => expect(XhrFalso.todos.some((x) => x.enviado)).toBe(true));

  it("o modo em uso é o XHR (progresso e cancelar reais)", () => {
    expect(MODO_DE_ENVIO).toBe("xhr");
    expect(typeof transporteDeEnvioPadrao).toBe("function");
  });

  it("envia, informa o progresso e termina", async () => {
    const vistos: Array<[number, number | null]> = [];
    const p = enviarPeloXhr(pedido({ aoProgredir: (e, t) => vistos.push([e, t]) }));
    await esperarEnvio();
    const xhr = ultimo();
    expect(xhr.metodo).toBe("PUT");
    expect(xhr.cabecalhos["x-upsert"]).toBe("false");
    xhr.progresso(250, 700);
    xhr.responder(200, "{}");
    await expect(p).resolves.toBeUndefined();
    expect(vistos).toEqual([[250, 700]]);
  });

  it("cancelar: o XMLHttpRequest é abortado e a promessa rejeita com EnvioCancelado", async () => {
    const c = new AbortController();
    const p = enviarPeloXhr(pedido({ sinal: c.signal }));
    await esperarEnvio();
    c.abort();
    await expect(p).rejects.toBeInstanceOf(EnvioCancelado);
    expect(ultimo().abortado).toBe(true);
  });

  it("falha do Storage vira FalhaDeEnvio, com o status", async () => {
    const p = enviarPeloXhr(pedido());
    await esperarEnvio();
    ultimo().responder(500, JSON.stringify({ message: "falhou" }));
    await expect(p).rejects.toMatchObject({ name: "FalhaDeEnvio", status: 500 });
    await expect(p).rejects.toBeInstanceOf(FalhaDeEnvio);
  });

  it("sem rede vira FalhaDeEnvio", async () => {
    const p = enviarPeloXhr(pedido());
    await esperarEnvio();
    ultimo().onerror?.();
    await expect(p).rejects.toBeInstanceOf(FalhaDeEnvio);
  });

  it("depois de terminar, o progresso que chegar tarde não vai para ninguém (o registro do token é desfeito)", async () => {
    const vistos: number[] = [];
    const p = enviarPeloXhr(pedido({ token: "TOKEN-3", aoProgredir: (e) => vistos.push(e) }));
    await esperarEnvio();
    const xhr = ultimo();
    xhr.responder(200, "{}");
    await p;
    xhr.progresso(1, 2);
    expect(vistos).toEqual([]);
  });
});
