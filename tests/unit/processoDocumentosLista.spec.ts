// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, type App, type Ref } from "vue";
import type { DocumentoDoProcesso } from "../../shared/types/processoDocumento";
import {
  AVISO_ABA_BLOQUEADA,
  AVISO_AO_ABRIR,
  AVISO_AO_APAGAR,
  AVISO_AO_BAIXAR,
  useDocumentosDoProcesso,
} from "../../app/composables/useDocumentosDoProcesso";
import { definirTransporteDeEnvio, reiniciarFilaParaTestes, useFilaDocumentos } from "../../app/composables/useFilaDocumentos";
import { abrirAbaEmBranco, apontarAba, dispararDownload } from "../../app/utils/abrirDocumento";
import { ApiDocumentosFalsa, criarTransporteFalso, documentoFalso } from "./helpers/apiDocumentosFalsa";

// A lista de documentos de UM processo e as ações (carregar, abrir, baixar, apagar): respostas atrasadas de outro processo são descartadas,
// a nova aba abre de forma síncrona no clique, erros viram aviso na linha. API e Storage simulados.

const P1 = "proc_um";
const P2 = "proc_dois";

let api: ApiDocumentosFalsa;
let restaurar: () => void;
let app: App | null = null;
let ctl: ReturnType<typeof useDocumentosDoProcesso>;
let processoId: Ref<string>;

function montar(inicial = P1) {
  processoId = ref(inicial);
  const el = document.createElement("div");
  document.body.appendChild(el);
  app = createApp(
    defineComponent({
      setup() {
        ctl = useDocumentosDoProcesso(() => processoId.value);
        return () => h("div");
      },
    }),
  );
  app.mount(el);
}

const esperar = (condicao: () => void) => vi.waitFor(condicao, { timeout: 2000 });

beforeEach(() => {
  reiniciarFilaParaTestes();
  api = new ApiDocumentosFalsa();
  restaurar = api.instalar();
});

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  reiniciarFilaParaTestes();
  restaurar();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const listagens = (id: string) => api.chamadas(new RegExp(`^GET /api/processos/${id}/documentos$`));

describe("carregar a lista", () => {
  it("ao montar: 'carregando' e depois 'pronto' com os documentos (sem nenhum caminho do Storage)", async () => {
    const a = documentoFalso({ id: "00000000-0000-4000-8000-0000000000a1", nomeOriginal: "A.pdf" });
    const b = documentoFalso({ id: "00000000-0000-4000-8000-0000000000a2", nomeOriginal: "B.png", tipoMime: "image/png" });
    api.semear(P1, [a, b]);
    montar();
    expect(ctl.estado.value).toBe("carregando");
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["A.pdf", "B.png"]);
    expect(JSON.stringify(ctl.documentos.value)).not.toContain("processos/");
    expect(listagens(P1)).toHaveLength(1);
  });

  it("processo sem documentos: pronto e vazio", async () => {
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    expect(ctl.documentos.value).toEqual([]);
  });

  it("falha na primeira carga: 'erro'; carregar() de novo recupera", async () => {
    const solta = api.interceptar(() => new Response("{}", { status: 500 }));
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("erro"));
    solta();
    api.semear(P1, [documentoFalso({ nomeOriginal: "A.pdf" })]);
    await ctl.carregar();
    expect(ctl.estado.value).toBe("pronto");
    expect(ctl.documentos.value).toHaveLength(1);
  });

  it("falha numa RECARGA mantém a lista que já está na tela (não vira erro)", async () => {
    api.semear(P1, [documentoFalso({ nomeOriginal: "A.pdf" })]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    api.interceptar(() => new Response("{}", { status: 500 }));
    await ctl.carregar();
    expect(ctl.estado.value).toBe("pronto");
    expect(ctl.documentos.value).toHaveLength(1);
  });

  it("sem rede (fetch rejeita) na primeira carga: erro, sem exceção solta", async () => {
    api.interceptar(() => Promise.reject(new TypeError("Failed to fetch")));
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("erro"));
  });
});

describe("respostas atrasadas: nada de lista de um processo aparecendo em outro", () => {
  it("trocar de processo limpa a lista na hora e a resposta ATRASADA do processo anterior é descartada", async () => {
    api.semear(P1, [documentoFalso({ nomeOriginal: "do-um.pdf" })]);
    api.semear(P2, [documentoFalso({ nomeOriginal: "do-dois.pdf" })]);
    let soltarP1!: () => void;
    const segurarP1 = new Promise<void>((r) => (soltarP1 = r));
    api.interceptar(async (req) => {
      if (req.caminho === `/api/processos/${P1}/documentos`) await segurarP1;
      return undefined;
    });
    montar(P1);
    await esperar(() => expect(listagens(P1)).toHaveLength(1));

    processoId.value = P2;
    await nextTick();
    expect(ctl.documentos.value).toEqual([]);
    expect(ctl.estado.value).toBe("carregando");
    await esperar(() => expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["do-dois.pdf"]));

    soltarP1(); // a do P1 chega TARDE
    await new Promise((r) => setTimeout(r, 30));
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["do-dois.pdf"]);
    expect(ctl.estado.value).toBe("pronto");
  });

  it("a lista JÁ CARREGADA do processo anterior some na hora da troca (nem um instante de documentos de outro processo), enquanto o novo carrega", async () => {
    api.semear(P1, [documentoFalso({ nomeOriginal: "do-um.pdf" })]);
    api.semear(P2, [documentoFalso({ nomeOriginal: "do-dois.pdf" })]);
    api.interceptar((req) => (req.caminho === `/api/processos/${P2}/documentos` ? new Promise<Response>(() => undefined) : undefined));
    montar(P1);
    await esperar(() => expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["do-um.pdf"]));
    processoId.value = P2;
    await nextTick();
    expect(ctl.documentos.value).toEqual([]);
    expect(ctl.estado.value).toBe("carregando");
  });

  // O AbortSignal e a checagem de sequência/processo são DUAS proteções. Estes testes derrubam a primeira (um fetch que ignora o sinal: a resposta
  // chega de qualquer jeito, como quando ela já tinha vindo no mesmo instante em que a pessoa trocou de processo) para provar a segunda sozinha.
  function fetchQueIgnoraOAborto(): void {
    const base = globalThis.fetch;
    globalThis.fetch = ((entrada: RequestInfo | URL, init?: RequestInit) => base(entrada, { ...init, signal: undefined })) as typeof fetch;
  }

  it("mesmo se o aborto não chegar: a resposta do processo ANTERIOR que chega depois da troca NÃO entra na lista do novo", async () => {
    fetchQueIgnoraOAborto();
    api.semear(P1, [documentoFalso({ nomeOriginal: "do-um.pdf" })]);
    api.semear(P2, [documentoFalso({ nomeOriginal: "do-dois.pdf" })]);
    let soltarP1!: () => void;
    const segurarP1 = new Promise<void>((r) => (soltarP1 = r));
    api.interceptar(async (req) => {
      if (req.caminho === `/api/processos/${P1}/documentos`) await segurarP1;
      return undefined;
    });
    montar(P1);
    await esperar(() => expect(listagens(P1)).toHaveLength(1));
    processoId.value = P2;
    await esperar(() => expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["do-dois.pdf"]));
    soltarP1();
    await new Promise((r) => setTimeout(r, 30));
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["do-dois.pdf"]);
    expect(ctl.estado.value).toBe("pronto");
  });

  it("mesmo se o aborto não chegar: a carga mais VELHA do mesmo processo, que termina por último, não sobrescreve a mais nova", async () => {
    fetchQueIgnoraOAborto();
    api.semear(P1, [documentoFalso({ nomeOriginal: "velha.pdf" })]);
    let soltarVelha!: () => void;
    const segurar = new Promise<void>((r) => (soltarVelha = r));
    let chamada = 0;
    api.interceptar(async (req) => {
      if (req.metodo === "GET" && req.caminho === `/api/processos/${P1}/documentos` && ++chamada === 1) await segurar;
      return undefined;
    });
    montar(P1);
    await esperar(() => expect(chamada).toBe(1));
    api.semear(P1, [documentoFalso({ nomeOriginal: "nova.pdf" })]);
    await ctl.carregar();
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["nova.pdf"]);
    api.semear(P1, [documentoFalso({ nomeOriginal: "velha.pdf" })]);
    soltarVelha();
    await new Promise((r) => setTimeout(r, 30));
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["nova.pdf"]);
  });

  it("mesmo se o aborto não chegar: uma FALHA atrasada de outro processo não vira erro no novo", async () => {
    fetchQueIgnoraOAborto();
    api.semear(P2, [documentoFalso({ nomeOriginal: "do-dois.pdf" })]);
    let soltarP1!: () => void;
    const segurarP1 = new Promise<void>((r) => (soltarP1 = r));
    api.interceptar(async (req) => {
      if (req.caminho === `/api/processos/${P1}/documentos`) {
        await segurarP1;
        return new Response("{}", { status: 500 });
      }
      return undefined;
    });
    montar(P1);
    await esperar(() => expect(listagens(P1)).toHaveLength(1));
    processoId.value = P2;
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    soltarP1();
    await new Promise((r) => setTimeout(r, 30));
    expect(ctl.estado.value).toBe("pronto");
    expect(ctl.documentos.value).toHaveLength(1);
  });

  it("a requisição do processo anterior é ABORTADA (o AbortSignal vai no fetch)", async () => {
    let sinalDoP1: AbortSignal | undefined;
    const original = globalThis.fetch;
    globalThis.fetch = ((entrada: RequestInfo | URL, init?: RequestInit) => {
      if (String(entrada).includes(`/${P1}/documentos`)) sinalDoP1 = init?.signal ?? undefined;
      return original(entrada, init);
    }) as typeof fetch;
    api.interceptar((req) => (req.caminho.includes(P1) ? new Promise<Response>(() => undefined) : undefined));
    montar(P1);
    await esperar(() => expect(sinalDoP1).toBeDefined());
    processoId.value = P2;
    await nextTick();
    expect(sinalDoP1!.aborted).toBe(true);
    globalThis.fetch = original;
  });

  it("duas cargas do MESMO processo: vale a mais nova, mesmo que a velha termine por último", async () => {
    api.semear(P1, [documentoFalso({ nomeOriginal: "velha.pdf" })]);
    let soltarVelha!: () => void;
    const segurar = new Promise<void>((r) => (soltarVelha = r));
    let chamada = 0;
    api.interceptar(async (req) => {
      if (req.metodo === "GET" && req.caminho === `/api/processos/${P1}/documentos` && ++chamada === 1) await segurar;
      return undefined;
    });
    montar(P1);
    await esperar(() => expect(chamada).toBe(1));
    api.semear(P1, [documentoFalso({ nomeOriginal: "nova.pdf" })]);
    await ctl.carregar(); // a 2ª, mais nova
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["nova.pdf"]);
    api.semear(P1, [documentoFalso({ nomeOriginal: "velha.pdf" })]);
    soltarVelha();
    await new Promise((r) => setTimeout(r, 30));
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["nova.pdf"]);
  });

  it("depois de desmontar, a resposta atrasada não muda nada", async () => {
    let soltar!: () => void;
    const segurar = new Promise<void>((r) => (soltar = r));
    api.semear(P1, [documentoFalso()]);
    api.interceptar(async () => {
      await segurar;
      return undefined;
    });
    montar(P1);
    await esperar(() => expect(listagens(P1)).toHaveLength(1));
    app!.unmount();
    app = null;
    soltar();
    await new Promise((r) => setTimeout(r, 30));
    expect(ctl.documentos.value).toEqual([]);
    expect(ctl.estado.value).toBe("carregando");
  });

  it("trocar de processo limpa avisos e ações em andamento do anterior", async () => {
    const d = documentoFalso({ id: "00000000-0000-4000-8000-0000000000b1" });
    api.semear(P1, [d]);
    montar(P1);
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    ctl.avisos[d.id] = "aviso antigo";
    processoId.value = P2;
    await nextTick();
    expect(ctl.avisos[d.id]).toBeUndefined();
  });

  it("o fim de um envio de OUTRO processo não mexe na lista deste", async () => {
    montar(P1);
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const t = criarTransporteFalso(api);
    definirTransporteDeEnvio(t.transporte);
    const arquivo = new File([new Uint8Array(100)], "outro.pdf", { type: "application/pdf" });
    useFilaDocumentos().adicionar(P2, [arquivo]);
    await esperar(() => expect(t.envios).toHaveLength(1));
    t.envios[0]!.concluir();
    await esperar(() => expect(api.documentos.get(P2)).toHaveLength(1));
    expect(ctl.documentos.value).toEqual([]);
  });
});

describe("envio que termina entra na lista na hora", () => {
  it("o documento confirmado aparece sem esperar a recarga, e a lista é sincronizada em seguida", async () => {
    montar(P1);
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const t = criarTransporteFalso(api);
    definirTransporteDeEnvio(t.transporte);
    useFilaDocumentos().adicionar(P1, [new File([new Uint8Array(100)], "Novo laudo.pdf", { type: "application/pdf" })]);
    await esperar(() => expect(t.envios).toHaveLength(1));
    const antes = listagens(P1).length;
    t.envios[0]!.concluir();
    await esperar(() => expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["Novo laudo.pdf"]));
    await esperar(() => expect(listagens(P1).length).toBeGreaterThan(antes)); // recarregou
    expect(ctl.documentos.value).toHaveLength(1); // sem duplicar
  });

  it("depois de desmontar a lista, deixa de ouvir a fila", async () => {
    montar(P1);
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    app!.unmount();
    app = null;
    const t = criarTransporteFalso(api);
    definirTransporteDeEnvio(t.transporte);
    useFilaDocumentos().adicionar(P1, [new File([new Uint8Array(100)], "x.pdf", { type: "application/pdf" })]);
    await esperar(() => expect(t.envios).toHaveLength(1));
    t.envios[0]!.concluir();
    await esperar(() => expect(api.documentos.get(P1)).toHaveLength(1));
    expect(ctl.documentos.value).toEqual([]);
  });
});

describe("apagar", () => {
  const d1 = documentoFalso({ id: "00000000-0000-4000-8000-0000000000c1", nomeOriginal: "um.pdf" });
  const d2 = documentoFalso({ id: "00000000-0000-4000-8000-0000000000c2", nomeOriginal: "dois.pdf" });

  it("some da lista só depois de o servidor confirmar, e a lista é recarregada", async () => {
    api.semear(P1, [d1, d2]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const antes = listagens(P1).length;
    expect(await ctl.apagar(d1)).toBe(true);
    expect(ctl.documentos.value.map((d) => d.nomeOriginal)).toEqual(["dois.pdf"]);
    expect(api.apagados).toEqual([d1.id]);
    await esperar(() => expect(listagens(P1).length).toBeGreaterThan(antes));
  });

  it("falha: o item FICA, com o aviso na linha; nada de alert", async () => {
    const alerta = vi.fn();
    vi.stubGlobal("alert", alerta);
    api.semear(P1, [d1]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    api.interceptar((req) => (req.metodo === "DELETE" ? new Response("{}", { status: 500 }) : undefined));
    expect(await ctl.apagar(d1)).toBe(false);
    expect(ctl.documentos.value).toHaveLength(1);
    expect(ctl.avisos[d1.id]).toBe(AVISO_AO_APAGAR);
    expect(ctl.apagando.has(d1.id)).toBe(false);
    expect(alerta).not.toHaveBeenCalled();
  });

  it("durante a chamada o item fica marcado como 'apagando' e um segundo pedido é ignorado", async () => {
    api.semear(P1, [d1]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    let soltar!: () => void;
    const segurar = new Promise<void>((r) => (soltar = r));
    api.interceptar(async (req) => {
      if (req.metodo === "DELETE") await segurar;
      return undefined;
    });
    const primeira = ctl.apagar(d1);
    await nextTick();
    expect(ctl.apagando.has(d1.id)).toBe(true);
    expect(await ctl.apagar(d1)).toBe(false);
    soltar();
    expect(await primeira).toBe(true);
    expect(api.chamadas(/^DELETE /)).toHaveLength(1);
  });

  it("o aviso de uma falha anterior some na próxima tentativa", async () => {
    api.semear(P1, [d1]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const solta = api.interceptar((req) => (req.metodo === "DELETE" ? new Response("{}", { status: 500 }) : undefined));
    await ctl.apagar(d1);
    expect(ctl.avisos[d1.id]).toBe(AVISO_AO_APAGAR);
    solta();
    await ctl.apagar(d1);
    expect(ctl.avisos[d1.id]).toBeUndefined();
  });

  it("se o processo mudou durante a chamada, a lista do NOVO processo não é mexida", async () => {
    api.semear(P1, [d1]);
    api.semear(P2, [d1]); // mesmo id de propósito: só o processo atual conta
    montar(P1);
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    let soltar!: () => void;
    const segurar = new Promise<void>((r) => (soltar = r));
    api.interceptar(async (req) => {
      if (req.metodo === "DELETE") await segurar;
      return undefined;
    });
    const p = ctl.apagar(d1);
    processoId.value = P2;
    await esperar(() => expect(ctl.documentos.value).toHaveLength(1));
    soltar();
    await p;
    expect(ctl.documentos.value.map((d) => d.id)).toEqual([d1.id]);
  });
});

describe("abrir: nova aba SÍNCRONA no clique, depois aponta para a URL", () => {
  const pdf = documentoFalso({ id: "00000000-0000-4000-8000-0000000000d1", nomeOriginal: "Laudo.pdf" });

  function abaFalsa() {
    const aba = { opener: "ainda ligada" as unknown, location: { href: "about:blank" }, close: vi.fn() };
    return aba;
  }

  it("window.open é chamado ANTES de qualquer await (senão o navegador bloquearia como pop-up)", async () => {
    api.semear(P1, [pdf]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const aba = abaFalsa();
    const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    const promessa = ctl.abrir(pdf); // sem await: só o trecho síncrono rodou
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenCalledWith("about:blank", "_blank");
    expect(aba.location.href).toBe("about:blank");
    expect(api.chamadas(/\/url/)).toHaveLength(1);
    await promessa;
  });

  it("a URL assinada (SEM download) vai para a aba, que perde a ligação com esta janela (opener = null)", async () => {
    api.semear(P1, [pdf]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const aba = abaFalsa();
    vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    await ctl.abrir(pdf);
    expect(api.chamadas(/\/url\?modo=abrir/)).toHaveLength(1);
    expect(aba.opener).toBeNull();
    expect(aba.location.href).toContain("storage.falso");
    expect(new URL(aba.location.href).searchParams.has("download")).toBe(false);
    expect(aba.close).not.toHaveBeenCalled();
    expect(ctl.avisos[pdf.id]).toBeUndefined();
    expect(ctl.ocupados.has(pdf.id)).toBe(false);
  });

  it("a rota devolveu modo 'baixar' (o arquivo não abre): fecha a aba em branco e baixa", async () => {
    const html = documentoFalso({ id: "00000000-0000-4000-8000-0000000000d2", nomeOriginal: "pagina.html", tipoMime: "text/html", abreNoNavegador: true }); // a lista estava velha
    api.semear(P1, [html]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const aba = abaFalsa();
    vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    api.interceptar((req) =>
      /\/url/.test(req.caminho)
        ? new Response(JSON.stringify({ url: "https://storage.falso/x?token=t&download=pagina.html", modo: "baixar", nomeOriginal: "pagina.html", expiraEmSegundos: 60 }), { status: 200 })
        : undefined,
    );
    const cliques = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await ctl.abrir(html);
    expect(aba.close).toHaveBeenCalledTimes(1);
    expect(aba.location.href).toBe("about:blank");
    expect(cliques).toHaveBeenCalledTimes(1);
  });

  it("navegador bloqueou a aba (window.open devolveu null): aviso na linha, sem baixar", async () => {
    api.semear(P1, [pdf]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    vi.spyOn(window, "open").mockReturnValue(null);
    const cliques = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await ctl.abrir(pdf);
    expect(ctl.avisos[pdf.id]).toBe(AVISO_ABA_BLOQUEADA);
    expect(cliques).not.toHaveBeenCalled();
  });

  it("erro ao pedir a URL: fecha a aba em branco e avisa na linha (nada de alert)", async () => {
    const alerta = vi.fn();
    vi.stubGlobal("alert", alerta);
    api.semear(P1, [pdf]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const aba = abaFalsa();
    vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    api.interceptar((req) => (/\/url/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    await ctl.abrir(pdf);
    expect(aba.close).toHaveBeenCalledTimes(1);
    expect(ctl.avisos[pdf.id]).toBe(AVISO_AO_ABRIR);
    expect(AVISO_AO_ABRIR).toBe("Não foi possível abrir. Tente de novo.");
    expect(alerta).not.toHaveBeenCalled();
    expect(ctl.ocupados.has(pdf.id)).toBe(false);
  });

  it("clique repetido enquanto a URL vem: um só pedido e uma só aba", async () => {
    api.semear(P1, [pdf]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const abrir = vi.spyOn(window, "open").mockReturnValue(abaFalsa() as unknown as Window);
    let soltar!: () => void;
    const segurar = new Promise<void>((r) => (soltar = r));
    api.interceptar(async (req) => {
      if (/\/url/.test(req.caminho)) await segurar;
      return undefined;
    });
    const a = ctl.abrir(pdf);
    const b = ctl.abrir(pdf);
    expect(abrir).toHaveBeenCalledTimes(1);
    soltar();
    await Promise.all([a, b]);
    expect(api.chamadas(/\/url/)).toHaveLength(1);
  });
});

describe("baixar: o download sai com o nome original", () => {
  it("pede modo=baixar e dispara o download pela URL assinada (que já traz download=<nome>)", async () => {
    const acentuado = documentoFalso({ id: "00000000-0000-4000-8000-0000000000e1", nomeOriginal: "Relatório final (v2).pdf" });
    api.semear(P1, [acentuado]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    const cliques: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      cliques.push(this);
    });
    await ctl.baixar(acentuado);
    expect(api.chamadas(/\/url\?modo=baixar/)).toHaveLength(1);
    expect(cliques).toHaveLength(1);
    expect(new URL(cliques[0]!.href).searchParams.get("download")).toBe("Relatório final (v2).pdf");
    expect(document.querySelector("a[download]")).toBeNull();
    expect(document.body.querySelectorAll("a")).toHaveLength(0); // a âncora temporária foi removida
    expect(ctl.avisos[acentuado.id]).toBeUndefined();
  });

  it("erro: aviso curto na linha", async () => {
    const d = documentoFalso({ id: "00000000-0000-4000-8000-0000000000e2" });
    api.semear(P1, [d]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    api.interceptar((req) => (/\/url/.test(req.caminho) ? new Response("{}", { status: 404 }) : undefined));
    const cliques = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await ctl.baixar(d);
    expect(ctl.avisos[d.id]).toBe(AVISO_AO_BAIXAR);
    expect(cliques).not.toHaveBeenCalled();
  });

  it("nunca guarda nem mostra o caminho interno (só a URL de 60 s, usada na hora)", async () => {
    const d = documentoFalso({ id: "00000000-0000-4000-8000-0000000000e3" });
    api.semear(P1, [d]);
    montar();
    await esperar(() => expect(ctl.estado.value).toBe("pronto"));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    await ctl.baixar(d);
    const estado = JSON.stringify({ docs: ctl.documentos.value, avisos: ctl.avisos, ocupados: [...ctl.ocupados] });
    expect(estado).not.toContain("storage.falso");
    expect(estado).not.toContain("token");
    expect(estado).not.toContain("processos/");
  });
});

describe("abrirDocumento (DOM puro)", () => {
  it("abrirAbaEmBranco abre about:blank em _blank", () => {
    const open = vi.fn(() => null);
    abrirAbaEmBranco({ open });
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
  });

  it("apontarAba solta o opener ANTES de navegar", () => {
    const ordem: string[] = [];
    const aba = {
      set opener(v: unknown) {
        ordem.push(`opener=${String(v)}`);
      },
      location: {
        set href(v: string) {
          ordem.push(`href=${v}`);
        },
      },
    };
    apontarAba(aba as unknown as Window, "https://x.test/a");
    expect(ordem).toEqual(["opener=null", "href=https://x.test/a"]);
  });

  it("apontarAba não quebra se o opener não puder ser mudado", () => {
    const aba = {
      set opener(_v: unknown) {
        throw new Error("outra origem");
      },
      location: { href: "" },
    };
    expect(() => apontarAba(aba as unknown as Window, "https://x.test/a")).not.toThrow();
    expect(aba.location.href).toBe("https://x.test/a");
  });

  it("dispararDownload cria, clica e remove a âncora, com rel noopener", () => {
    let clicada: HTMLAnchorElement | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicada = this;
      expect(document.body.contains(this)).toBe(true);
    });
    dispararDownload("https://x.test/a?download=Laudo.pdf");
    expect(clicada).not.toBeNull();
    expect(clicada!.href).toBe("https://x.test/a?download=Laudo.pdf");
    expect(clicada!.rel).toContain("noopener");
    expect(document.body.contains(clicada!)).toBe(false);
  });
});
