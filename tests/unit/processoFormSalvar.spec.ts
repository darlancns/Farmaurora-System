// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, type App } from "vue";
import type { NewProcessoDTO } from "#shared/types/processo";
import ProcessoFormModal from "../../app/components/processos/ProcessoFormModal.vue";
import { acompanharLoteDeEnvio, reiniciarAcompanhamentoParaTestes } from "../../app/composables/useAvisoDeEnvioDeDocumentos";
import { useCriarProcesso, type ResultadoCriarProcesso } from "../../app/composables/useCriarProcesso";
import { definirTransporteDeEnvio, reiniciarFilaParaTestes, useFilaDocumentos, type ResultadoDeAdicionar } from "../../app/composables/useFilaDocumentos";
import { useProcessos } from "../../app/composables/useProcessos";
import { criarSalvadorDeNovoProcesso, type DependenciasDoSalvarNovo } from "../../app/composables/useSalvarNovoProcesso";
import { ApiError } from "../../app/utils/apiFetch";
import { PERMANENCIA_ENVIADO_MS } from "../../app/utils/filaDocumentos";
import { MENSAGEM_PROCESSO_JA_CRIADO } from "../../shared/utils/idNovoProcesso";
import { CONSULTORES_FIXTURE } from "./helpers/consultoresFixtures";
import { ApiDocumentosFalsa, criarTransporteFalso } from "./helpers/apiDocumentosFalsa";
import { arquivo, processoDeTeste } from "./helpers/painelDocumentos";

// "Salvar" do formulário de NOVO processo com documentos: PRIMEIRO cria o processo; só se der certo (e devolver o id) os arquivos entram na fila de
// envio, que segue com o formulário fechado. Três camadas: (1) a cola com dependências falsas; (2) o acompanhamento do fim dos envios com a fila
// real; (3) o formulário real + criar real + fila real (só o fetch e o Storage são simulados). Nada vai a nenhum servidor de verdade.

const flush = async () => {
  for (let i = 0; i < 4; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
  }
};
const esperar = (c: () => void) => vi.waitFor(c, { timeout: 2000 });

// ── (1) A cola, com dependências falsas ─────────────────────────────────────────────────────────────────────

interface Falsas {
  deps: DependenciasDoSalvarNovo;
  ordem: string[];
  mostrados: string[];
  avisados: string[];
  adicionadas: Array<{ processoId: string; arquivos: File[] }>;
  acompanhamentos: Array<Parameters<DependenciasDoSalvarNovo["acompanhar"]>[0]>;
}

function falsas(opcoes: { criar?: () => Promise<ResultadoCriarProcesso>; resultadoAdicionar?: (arquivos: File[]) => ResultadoDeAdicionar; adicionarLanca?: boolean } = {}): Falsas {
  const f: Falsas = { ordem: [], mostrados: [], avisados: [], adicionadas: [], acompanhamentos: [], deps: undefined as never };
  f.deps = {
    criar: vi.fn(async () => {
      f.ordem.push("criar:inicio");
      const r = opcoes.criar ? await opcoes.criar() : ({ tipo: "criado", id: "proc_novo" } as const);
      f.ordem.push("criar:fim");
      return r;
    }),
    adicionarDocumentos: vi.fn((processoId: string, arquivos: File[]) => {
      f.ordem.push("adicionar");
      if (opcoes.adicionarLanca) throw new Error("fila quebrada");
      f.adicionadas.push({ processoId, arquivos });
      return opcoes.resultadoAdicionar ? opcoes.resultadoAdicionar(arquivos) : { adicionados: arquivos.length, recusados: [], chaves: arquivos.map((_, i) => `k${i}`) };
    }),
    acompanhar: vi.fn((p) => void f.acompanhamentos.push(p)),
    mostrar: (t) => void f.mostrados.push(t),
    avisar: (t) => void f.avisados.push(t),
  };
  return f;
}

const payload = (): NewProcessoDTO => ({ paciente: "Maria" }) as NewProcessoDTO;
const a = arquivo("a.pdf", 100);
const b = arquivo("b.png", 200, "image/png");

describe("a cola de salvar: criar ANTES de adicionar", () => {
  it("adicionar só roda depois de criar TERMINAR (a ordem é a regra)", async () => {
    let liberar!: (r: ResultadoCriarProcesso) => void;
    const f = falsas({ criar: () => new Promise((r) => (liberar = r)) });
    const salvar = criarSalvadorDeNovoProcesso(f.deps);
    const andamento = salvar(payload(), [a, b]);
    await flush();
    expect(f.ordem).toEqual(["criar:inicio"]); // criar ainda pendente: nada foi para a fila
    expect(f.adicionadas).toEqual([]);
    liberar({ tipo: "criado", id: "proc_x" });
    await andamento;
    expect(f.ordem).toEqual(["criar:inicio", "criar:fim", "adicionar"]);
  });

  it("adicionar recebe o id que criar devolveu e os MESMOS arquivos, na mesma ordem", async () => {
    const f = falsas({ criar: async () => ({ tipo: "criado", id: "proc_do_servidor" }) });
    await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a, b]);
    expect(f.adicionadas).toHaveLength(1);
    expect(f.adicionadas[0]!.processoId).toBe("proc_do_servidor");
    expect(f.adicionadas[0]!.arquivos).toHaveLength(2);
    expect(f.adicionadas[0]!.arquivos[0]).toBe(a);
    expect(f.adicionadas[0]!.arquivos[1]).toBe(b);
  });

  it("'já criado' (o 409 do mesmo formulário): o processo existe, então os arquivos vão para o id dele", async () => {
    const f = falsas({ criar: async () => ({ tipo: "ja_criado", id: "proc_ja_existe" }) });
    const criou = await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a]);
    expect(criou).toBe(true);
    expect(f.adicionadas[0]!.processoId).toBe("proc_ja_existe");
    expect(f.mostrados[0]).toBe(`${MENSAGEM_PROCESSO_JA_CRIADO} Enviando 1 documento…`);
  });

  it("devolve true quando o processo foi criado (quem chamou fecha o formulário)", async () => {
    expect(await criarSalvadorDeNovoProcesso(falsas().deps)(payload(), [a])).toBe(true);
  });
});

describe("se criar FALHA: nada é enviado e o formulário não fecha", () => {
  it("adicionar NÃO é chamado, nem o acompanhamento; devolve false (não fechar) e o toast é o de erro", async () => {
    const f = falsas({ criar: () => Promise.reject(new ApiError("Erro ao criar processo.", 500)) });
    const criou = await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a, b]);
    expect(criou).toBe(false);
    expect(f.deps.adicionarDocumentos).not.toHaveBeenCalled();
    expect(f.deps.acompanhar).not.toHaveBeenCalled();
    expect(f.mostrados).toEqual(["Erro ao criar processo."]);
    expect(f.avisados).toEqual([]);
  });

  it("erro sem mensagem: o texto de sempre", async () => {
    const f = falsas({ criar: () => Promise.reject("falhou") });
    await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a]);
    expect(f.mostrados).toEqual(["Erro ao adicionar processo"]);
  });

  it("falha de rede (TypeError): a mensagem de conexão do app", async () => {
    const f = falsas({ criar: () => Promise.reject(new TypeError("Failed to fetch")) });
    await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a]);
    expect(f.mostrados).toEqual(["Erro de conexão com o servidor. Tente novamente."]);
  });

  it("sem arquivos também: o mesmo toast de erro e false", async () => {
    const f = falsas({ criar: () => Promise.reject(new ApiError("Falha.", 500)) });
    expect(await criarSalvadorDeNovoProcesso(f.deps)(payload())).toBe(false);
    expect(f.deps.adicionarDocumentos).not.toHaveBeenCalled();
  });

  it("tentar de novo depois do erro funciona (a mesma cola serve de novo)", async () => {
    let n = 0;
    const f = falsas({ criar: async () => (++n === 1 ? Promise.reject(new ApiError("Falha.", 500)) : { tipo: "criado" as const, id: "proc_ok" }) });
    const salvar = criarSalvadorDeNovoProcesso(f.deps);
    expect(await salvar(payload(), [a])).toBe(false);
    expect(f.adicionadas).toEqual([]);
    expect(await salvar(payload(), [a])).toBe(true);
    expect(f.adicionadas.map((x) => x.processoId)).toEqual(["proc_ok"]);
  });
});

describe("sem arquivos nada muda no fluxo de hoje", () => {
  it("lista vazia ou ausente: adicionar não é chamado, a mensagem é a de sempre e devolve true", async () => {
    for (const arquivos of [undefined, []] as const) {
      const f = falsas();
      expect(await criarSalvadorDeNovoProcesso(f.deps)(payload(), arquivos)).toBe(true);
      expect(f.deps.adicionarDocumentos).not.toHaveBeenCalled();
      expect(f.deps.acompanhar).not.toHaveBeenCalled();
      expect(f.mostrados).toEqual(["Processo adicionado"]);
      expect(f.avisados).toEqual([]);
    }
  });

  it("'já criado' sem arquivos: só o aviso neutro de sempre", async () => {
    const f = falsas({ criar: async () => ({ tipo: "ja_criado", id: "proc_x" }) });
    await criarSalvadorDeNovoProcesso(f.deps)(payload());
    expect(f.mostrados).toEqual([MENSAGEM_PROCESSO_JA_CRIADO]);
  });

  it("o payload vai para criar exatamente como veio", async () => {
    const f = falsas();
    const p = payload();
    await criarSalvadorDeNovoProcesso(f.deps)(p, [a]);
    expect(f.deps.criar).toHaveBeenCalledWith(p);
  });
});

describe("as mensagens ao salvar com documentos", () => {
  it("'Processo criado. Enviando N documento(s)…' (singular com 1)", async () => {
    const f1 = falsas();
    await criarSalvadorDeNovoProcesso(f1.deps)(payload(), [a]);
    expect(f1.mostrados).toEqual(["Processo criado. Enviando 1 documento…"]);
    const f2 = falsas();
    await criarSalvadorDeNovoProcesso(f2.deps)(payload(), [a, b]);
    expect(f2.mostrados).toEqual(["Processo criado. Enviando 2 documentos…"]);
  });

  it("o lote é acompanhado com as chaves, o total e os recusados pela fila", async () => {
    const f = falsas({ resultadoAdicionar: () => ({ adicionados: 1, recusados: [{ nome: "b.png", motivo: "bloqueado", texto: "x" }], chaves: ["k0"] }) });
    await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a, b]);
    expect(f.mostrados).toEqual(["Processo criado. Enviando 1 documento…"]);
    expect(f.acompanhamentos).toHaveLength(1);
    expect(f.acompanhamentos[0]).toMatchObject({ chaves: ["k0"], total: 2, falhasImediatas: 1 });
  });

  it("ao terminar o lote: tudo certo = toast comum; com falha = aviso protegido", async () => {
    const f = falsas();
    await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a, b]);
    const terminar = f.acompanhamentos[0]!.aoTerminar;
    terminar({ total: 2, enviados: 2, falhas: 0 });
    expect(f.mostrados.at(-1)).toBe("2 documentos enviados");
    terminar({ total: 2, enviados: 1, falhas: 1 });
    expect(f.avisados).toEqual(["1 de 2 documentos enviados. 1 não foi enviado. Abra o processo para tentar de novo."]);
    terminar({ total: 2, enviados: 0, falhas: 0 }); // tudo cancelado: nenhuma mensagem
    expect(f.mostrados).toHaveLength(2);
    expect(f.avisados).toHaveLength(1);
  });

  it("a fila recusou tudo (adicionados = 0): avisa já que não foram enviados", async () => {
    const f = falsas({ resultadoAdicionar: (arquivos) => ({ adicionados: 0, recusados: arquivos.map((x) => ({ nome: x.name, motivo: "vazio" as const, texto: "x" })), chaves: [] }) });
    await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a, b]);
    expect(f.mostrados).toEqual(["Processo adicionado"]);
    expect(f.acompanhamentos[0]).toMatchObject({ chaves: [], total: 2, falhasImediatas: 2 });
  });

  it("a fila QUEBROU depois de o processo ser criado: o processo existe (true), com aviso de que os documentos não foram", async () => {
    const f = falsas({ adicionarLanca: true });
    const criou = await criarSalvadorDeNovoProcesso(f.deps)(payload(), [a, b]);
    expect(criou).toBe(true);
    expect(f.mostrados).toEqual(["Processo adicionado"]);
    expect(f.avisados).toEqual(["2 documentos não foram enviados. Abra o processo para tentar de novo."]);
    expect(f.deps.acompanhar).not.toHaveBeenCalled();
  });
});

// ── (2) O acompanhamento do fim dos envios, com a fila REAL ─────────────────────────────────────────────────

describe("acompanharLoteDeEnvio: avisa UMA vez, quando todos terminam", () => {
  let api: ApiDocumentosFalsa;
  let restaurar: () => void;
  let envios: ReturnType<typeof criarTransporteFalso>["envios"];
  const fila = useFilaDocumentos();

  beforeEach(() => {
    reiniciarAcompanhamentoParaTestes();
    reiniciarFilaParaTestes();
    api = new ApiDocumentosFalsa();
    restaurar = api.instalar();
    const t = criarTransporteFalso(api);
    envios = t.envios;
    definirTransporteDeEnvio(t.transporte);
  });
  afterEach(() => {
    reiniciarAcompanhamentoParaTestes();
    reiniciarFilaParaTestes();
    restaurar();
    vi.restoreAllMocks();
  });

  function iniciar(n: number, extra: { falhasImediatas?: number } = {}) {
    const resumos: Array<{ total: number; enviados: number; falhas: number }> = [];
    const r = fila.adicionar("proc_1", Array.from({ length: n }, (_, i) => arquivo(`d${i}.pdf`, 100)));
    acompanharLoteDeEnvio({ chaves: r.chaves, total: n, falhasImediatas: extra.falhasImediatas ?? 0, aoTerminar: (x) => resumos.push(x) });
    return { resumos, chaves: r.chaves };
  }
  const estados = () => fila.itensDoProcesso("proc_1").map((i) => i.estado);

  it("só depois do ÚLTIMO envio (não a cada um)", async () => {
    const { resumos } = iniciar(3);
    await esperar(() => expect(envios).toHaveLength(3));
    envios[0]!.concluir();
    await esperar(() => expect(estados()).toContain("enviado"));
    await flush();
    expect(resumos).toEqual([]);
    envios[1]!.concluir();
    await flush();
    expect(resumos).toEqual([]);
    envios[2]!.concluir();
    await esperar(() => expect(resumos).toHaveLength(1));
    expect(resumos[0]).toEqual({ total: 3, enviados: 3, falhas: 0 });
  });

  it("um envio com erro: o resumo conta 1 falha e a linha com erro continua na fila (a barra lateral mostra o 'tentar de novo')", async () => {
    const { resumos } = iniciar(2);
    await esperar(() => expect(envios).toHaveLength(2));
    envios[0]!.concluir();
    envios[1]!.falhar();
    await esperar(() => expect(resumos).toHaveLength(1));
    expect(resumos[0]).toEqual({ total: 2, enviados: 1, falhas: 1 });
    expect(estados()).toContain("erro");
  });

  it("os recusados antes de entrar na fila contam como falhas", async () => {
    const { resumos } = iniciar(1, { falhasImediatas: 2 });
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await esperar(() => expect(resumos).toHaveLength(1));
    expect(resumos[0]).toEqual({ total: 1, enviados: 1, falhas: 2 });
  });

  it("a linha verde que já saiu da fila (passaram os 4 s) continua contando como enviada", async () => {
    const agendamentos = vi.spyOn(globalThis, "setTimeout");
    const { resumos } = iniciar(2);
    await esperar(() => expect(envios).toHaveLength(2));
    envios[0]!.concluir();
    await esperar(() => expect(estados()).toContain("enviado"));
    const saida = agendamentos.mock.calls.find((c) => c[1] === PERMANENCIA_ENVIADO_MS)!;
    (saida[0] as () => void)(); // a linha verde some
    await flush();
    expect(estados()).toEqual(["enviando"]);
    envios[1]!.concluir();
    await esperar(() => expect(resumos).toHaveLength(1));
    expect(resumos[0]).toEqual({ total: 2, enviados: 2, falhas: 0 });
  });

  it("cancelar todos (ou excluir o processo): resumo sem enviados e sem falhas", async () => {
    const { resumos } = iniciar(2);
    await esperar(() => expect(envios).toHaveLength(2));
    fila.cancelarEnviosDoProcesso("proc_1");
    await esperar(() => expect(resumos).toHaveLength(1));
    expect(resumos[0]).toEqual({ total: 2, enviados: 0, falhas: 0 });
  });

  it("erro e depois 'tentar de novo' ANTES de o lote acabar: o desfecho final é o do novo envio", async () => {
    const { resumos } = iniciar(2);
    await esperar(() => expect(envios).toHaveLength(2));
    envios[0]!.falhar();
    await esperar(() => expect(estados()).toContain("erro"));
    await flush();
    expect(resumos).toEqual([]); // o outro ainda está enviando
    await fila.tentarDeNovo(fila.itensDoProcesso("proc_1")[0]!.chave);
    await esperar(() => expect(envios).toHaveLength(3));
    envios[1]!.concluir();
    envios[2]!.concluir();
    await esperar(() => expect(resumos).toHaveLength(1));
    expect(resumos[0]).toEqual({ total: 2, enviados: 2, falhas: 0 });
  });

  it("depois do aviso, tentar de novo uma linha com erro NÃO repete o aviso", async () => {
    const { resumos } = iniciar(1);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.falhar();
    await esperar(() => expect(resumos).toHaveLength(1));
    await fila.tentarDeNovo(fila.itensDoProcesso("proc_1")[0]!.chave);
    await esperar(() => expect(envios).toHaveLength(2));
    envios[1]!.concluir();
    await esperar(() => expect(estados()).toEqual(["enviado"]));
    await flush();
    expect(resumos).toHaveLength(1);
  });

  it("sem nenhuma linha na fila (tudo recusado): avisa na hora", () => {
    const resumos: Array<{ total: number; enviados: number; falhas: number }> = [];
    acompanharLoteDeEnvio({ chaves: [], total: 2, falhasImediatas: 2, aoTerminar: (x) => resumos.push(x) });
    expect(resumos).toEqual([{ total: 2, enviados: 0, falhas: 2 }]);
  });

  it("dois lotes de dois formulários não se misturam", async () => {
    const um = iniciar(1);
    const dois = (() => {
      const resumos: Array<{ total: number; enviados: number; falhas: number }> = [];
      const r = fila.adicionar("proc_2", [arquivo("x.pdf", 100)]);
      acompanharLoteDeEnvio({ chaves: r.chaves, total: 1, falhasImediatas: 0, aoTerminar: (x) => resumos.push(x) });
      return resumos;
    })();
    await esperar(() => expect(envios).toHaveLength(2));
    envios[1]!.falhar();
    await esperar(() => expect(dois).toHaveLength(1));
    expect(um.resumos).toEqual([]);
    envios[0]!.concluir();
    await esperar(() => expect(um.resumos).toHaveLength(1));
    expect(dois[0]).toEqual({ total: 1, enviados: 0, falhas: 1 });
    expect(um.resumos[0]).toEqual({ total: 1, enviados: 1, falhas: 0 });
  });

  it("o acompanhamento vive fora de qualquer componente (não depende de nenhuma tela aberta)", async () => {
    const { resumos } = iniciar(1);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await esperar(() => expect(resumos).toHaveLength(1));
  });
});

// ── (3) O formulário real, criar real, fila real ────────────────────────────────────────────────────────────

describe("do formulário até a fila (formulário real, criar real, fila real; só o fetch e o Storage são simulados)", () => {
  let api: ApiDocumentosFalsa;
  let restaurar: () => void;
  let envios: ReturnType<typeof criarTransporteFalso>["envios"];
  let app: App | null = null;
  let raiz: HTMLElement | null = null;
  let mostrados: string[];
  let avisados: string[];
  let formularioAberto: ReturnType<typeof ref<boolean>>;
  let respostaCriar: "ok" | "erro" | "ja_criado";
  const fila = useFilaDocumentos();

  const $ = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
  const $$ = <T extends HTMLElement = HTMLElement>(s: string): T[] => [...document.querySelectorAll<T>(s)];
  const texto = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  const requisicoes = () => api.requisicoes.map((r) => `${r.metodo} ${r.caminho}`);

  function montarFormulario(): void {
    const { iniciar, criar } = useCriarProcesso();
    iniciar();
    const salvar = criarSalvadorDeNovoProcesso({
      criar,
      adicionarDocumentos: fila.adicionar,
      acompanhar: acompanharLoteDeEnvio,
      mostrar: (t) => void mostrados.push(t),
      avisar: (t) => void avisados.push(t),
    });
    formularioAberto = ref(true);
    raiz = document.createElement("div");
    document.body.appendChild(raiz);
    app = createApp(
      defineComponent({
        setup: () => () =>
          formularioAberto.value
            ? h(ProcessoFormModal, {
                editingProcesso: null,
                consultores: CONSULTORES_FIXTURE,
                // A mesma cola de processos.vue: salvar e, se criou, fechar.
                onSubmit: async (p: NewProcessoDTO, arquivos?: File[]) => {
                  if (await salvar(p, arquivos)) formularioAberto.value = false;
                },
                onClose: () => (formularioAberto.value = false),
              })
            : null,
      }),
    );
    app.mount(raiz);
  }

  beforeEach(() => {
    reiniciarAcompanhamentoParaTestes();
    reiniciarFilaParaTestes();
    useProcessos().processos.value = [];
    mostrados = [];
    avisados = [];
    respostaCriar = "ok";
    api = new ApiDocumentosFalsa();
    restaurar = api.instalar();
    const t = criarTransporteFalso(api);
    envios = t.envios;
    definirTransporteDeEnvio(t.transporte);
    const json = (corpo: unknown, status: number) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
    api.interceptar((req) => {
      if (req.caminho !== "/api/processos") return undefined;
      if (req.metodo === "GET") return json([], 200);
      if (req.metodo !== "POST") return undefined;
      if (respostaCriar === "erro") return json({ statusMessage: "Erro ao criar processo." }, 500);
      if (respostaCriar === "ja_criado") return json({ statusMessage: MENSAGEM_PROCESSO_JA_CRIADO }, 409);
      return json({ ...processoDeTeste(), id: (req.corpo as { id?: string }).id ?? "proc_do_servidor" }, 201);
    });
  });

  afterEach(() => {
    app?.unmount();
    raiz?.remove();
    app = null;
    document.body.innerHTML = "";
    reiniciarAcompanhamentoParaTestes();
    reiniciarFilaParaTestes();
    useProcessos().processos.value = [];
    restaurar();
    vi.restoreAllMocks();
  });

  async function escolher(arquivos: File[]): Promise<void> {
    const input = $<HTMLInputElement>("#processo-anexos-input")!;
    Object.defineProperty(input, "files", { value: arquivos, configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
  }
  async function preencher(): Promise<void> {
    const campo = $<HTMLInputElement>("#pf-paciente")!;
    campo.value = "maria";
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    $<HTMLButtonElement>("#pf-consultor")!.click();
    await nextTick();
    [...document.querySelectorAll<HTMLElement>("#pf-consultor-listbox [role='option']")]
      .find((o) => texto(o) === "Dani")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await nextTick();
  }
  const salvarAgora = async () => {
    $("#processo-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
  };

  it("com 2 arquivos: cria o processo ANTES, envia para o MESMO id, o formulário fecha e os envios seguem", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("Laudo.pdf", 100), arquivo("Foto.png", 200, "image/png")]);
    await salvarAgora();

    const reqs = requisicoes();
    const iCriar = reqs.indexOf("POST /api/processos");
    const iPreparar = reqs.findIndex((r) => /^POST \/api\/processos\/[^/]+\/documentos$/.test(r));
    expect(iCriar).toBeGreaterThanOrEqual(0);
    expect(iPreparar).toBeGreaterThan(iCriar); // criar ANTES de preparar os documentos
    const idCriado = (api.requisicoes[iCriar]!.corpo as { id: string }).id;
    expect(idCriado).toMatch(/^proc_/);
    expect(reqs[iPreparar]).toBe(`POST /api/processos/${idCriado}/documentos`);
    expect((api.requisicoes[iPreparar]!.corpo as { arquivos: Array<{ nome: string }> }).arquivos.map((x) => x.nome)).toEqual(["Laudo.pdf", "Foto.png"]);

    expect($("#processo-form")).toBeNull(); // o formulário fechou
    await esperar(() => expect(envios).toHaveLength(2)); // e os envios seguem sem ele
    expect(mostrados[0]).toBe("Processo criado. Enviando 2 documentos…");
    expect(fila.itensDoProcesso(idCriado).map((i) => i.nome)).toEqual(["Laudo.pdf", "Foto.png"]);
  });

  it("ao terminar todos: '2 documentos enviados' (com o formulário já fechado)", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100), arquivo("b.pdf", 100)]);
    await salvarAgora();
    await esperar(() => expect(envios).toHaveLength(2));
    expect(mostrados).toEqual(["Processo criado. Enviando 2 documentos…"]);
    envios[0]!.concluir();
    envios[1]!.concluir();
    await esperar(() => expect(mostrados).toContain("2 documentos enviados"));
    expect(avisados).toEqual([]);
  });

  it("um documento falha: aviso 'Abra o processo para tentar de novo', e a linha com erro fica na fila para a barra lateral", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100), arquivo("b.pdf", 100)]);
    await salvarAgora();
    await esperar(() => expect(envios).toHaveLength(2));
    envios[0]!.concluir();
    envios[1]!.falhar();
    await esperar(() => expect(avisados).toHaveLength(1));
    expect(avisados[0]).toBe("1 de 2 documentos enviados. 1 não foi enviado. Abra o processo para tentar de novo.");
    expect(fila.itens.filter((i) => i.estado === "erro")).toHaveLength(1);
  });

  it("o aviso de fechar a aba (beforeunload) protege os envios DEPOIS de o formulário fechar", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100)]);
    await salvarAgora();
    expect($("#processo-form")).toBeNull();
    await esperar(() => expect(envios).toHaveLength(1));
    const e = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    envios[0]!.concluir();
    await esperar(() => expect(fila.itens[0]?.estado).toBe("enviado"));
    const depois = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(depois);
    expect(depois.defaultPrevented).toBe(false);
  });

  it("criar FALHA: o formulário NÃO fecha, a lista de arquivos fica como estava, nada é enviado e o toast é o de erro", async () => {
    respostaCriar = "erro";
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100), arquivo("b.pdf", 100)]);
    await salvarAgora();

    expect($("#processo-form")).not.toBeNull();
    expect($$("[data-testid='processo-anexo']").map((l) => texto(l.querySelector("p")))).toEqual(["a.pdf", "b.pdf"]);
    expect(texto($("#processo-anexos-total"))).toBe("2 arquivos · 200 B");
    expect(requisicoes().filter((r) => /\/documentos/.test(r))).toEqual([]); // nenhum pedido de documentos
    expect(fila.itens).toHaveLength(0);
    expect(envios).toHaveLength(0);
    expect(mostrados).toEqual(["Erro ao criar processo."]);
  });

  it("depois do erro, salvar de novo (mesmo formulário) usa o MESMO id e só então envia os arquivos", async () => {
    respostaCriar = "erro";
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100)]);
    await salvarAgora();
    expect(fila.itens).toHaveLength(0);
    respostaCriar = "ok";
    await salvarAgora();
    expect($("#processo-form")).toBeNull();
    const posts = api.requisicoes.filter((r) => r.metodo === "POST" && r.caminho === "/api/processos");
    expect(posts).toHaveLength(2);
    expect((posts[1]!.corpo as { id: string }).id).toBe((posts[0]!.corpo as { id: string }).id);
    await esperar(() => expect(envios).toHaveLength(1));
    expect(api.requisicoes.filter((r) => /\/documentos$/.test(r.caminho) && r.metodo === "POST")).toHaveLength(1);
  });

  it("'já criado' (409): o processo existe, o formulário fecha e os arquivos vão para o id do formulário", async () => {
    respostaCriar = "ja_criado";
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100)]);
    await salvarAgora();
    expect($("#processo-form")).toBeNull();
    const idDoFormulario = (api.requisicoes.find((r) => r.metodo === "POST" && r.caminho === "/api/processos")!.corpo as { id: string }).id;
    await esperar(() => expect(envios).toHaveLength(1));
    expect(fila.itensDoProcesso(idDoFormulario)).toHaveLength(1);
    expect(mostrados[0]).toBe(`${MENSAGEM_PROCESSO_JA_CRIADO} Enviando 1 documento…`);
  });

  it("SEM arquivos: só cria o processo (nenhum pedido de documentos), mensagem de sempre, e o formulário fecha", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await salvarAgora();
    expect($("#processo-form")).toBeNull();
    expect(requisicoes().filter((r) => /\/documentos/.test(r))).toEqual([]);
    expect(fila.itens).toHaveLength(0);
    expect(mostrados).toEqual(["Processo adicionado"]);
    expect(avisados).toEqual([]);
  });

  it("recusados na hora (.exe) não vão ao servidor; os válidos vão", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("setup.exe", 100), arquivo("ok.pdf", 100)]);
    await salvarAgora();
    const prep = api.requisicoes.find((r) => r.metodo === "POST" && /\/documentos$/.test(r.caminho))!;
    expect((prep.corpo as { arquivos: Array<{ nome: string }> }).arquivos.map((x) => x.nome)).toEqual(["ok.pdf"]);
  });

  it("cancelar o formulário com arquivos: nada é criado nem enviado, e a lista se perde", async () => {
    montarFormulario();
    await flush();
    await preencher();
    await escolher([arquivo("a.pdf", 100)]);
    $<HTMLButtonElement>("#btn-cancel-processo")!.click();
    await flush();
    expect($("#processo-form")).toBeNull();
    expect(api.requisicoes.filter((r) => r.metodo !== "GET")).toEqual([]);
    expect(fila.itens).toHaveLength(0);
    expect(mostrados).toEqual([]);
  });
});
