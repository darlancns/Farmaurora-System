// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive, ref, type App, type Ref } from "vue";
import type { Processo } from "#shared/types/processo";

// Kanban com a 6ª coluna "Cancelado" (Etapa 7), no nível da PÁGINA. A PÁGINA REAL (app/pages/processos.vue) com os componentes reais no happy-dom; só o
// entorno é simulado, como em processoListaPainel.spec.ts: o runtime do Nuxt ("#app"), o store (useProcessos), o usuário
// (useAuth, com a regra REAL de permissão), os cadastros e o casco do cabeçalho (GlobalHeader).

const estado = vi.hoisted(() => ({
  processos: null as unknown as Ref<Processo[]>,
  user: { role: "operacional" } as { role: string; permissoes?: Record<string, string> },
  consultorNome: null as string | null,
  rota: null as unknown as { path: string; query: Record<string, string> },
}));

vi.mock("#app", () => ({
  useRoute: () => estado.rota,
  useRouter: () => ({
    replace: (para: { query?: Record<string, string> }) => {
      estado.rota.query = { ...(para.query ?? {}) };
    },
  }),
  useState: <T>(_chave: string, init?: () => T): Ref<T | undefined> => ref(init ? init() : undefined) as Ref<T | undefined>,
}));

vi.mock("../../app/composables/useProcessos", () => ({
  useProcessos: () => ({
    processos: estado.processos,
    error: ref(null),
    fetchProcessos: async () => undefined,
    addProcesso: async () => undefined,
    patchProcesso: async () => undefined,
    alterarAtualizacoes: async () => undefined,
    removeProcesso: async () => undefined,
    moverProcesso: async () => undefined,
    recarregarProcesso: async () => undefined,
  }),
}));

vi.mock("../../app/composables/useAuth", async () => {
  const { podeEscrever: escreve } = await import("#shared/utils/permissoesPagina");
  const { ref: r } = await import("vue");
  return {
    useAuth: () => ({
      role: r(estado.user.role),
      consultorNome: r(estado.consultorNome),
      canWrite: (secao: "processos") => escreve(estado.user as never, secao),
      user: r({ ...estado.user, nome: "Bruno" }),
    }),
  };
});

vi.mock("../../app/composables/useCadastrosFollowUp", () => ({
  useCadastrosFollowUp: () => ({
    fornecedores: ref([]),
    despachantes: ref([]),
    transportadoras: ref([]),
    medicamentos: ref([]),
    carregar: async () => "",
  }),
}));
vi.mock("../../app/composables/useConsultores", () => ({
  useConsultores: () => ({ consultores: ref([]), carregarConsultores: async () => "" }),
}));
vi.mock("../../app/composables/useToast", () => ({ useToast: () => ({ showToast: () => undefined }) }));

vi.mock("../../app/components/GlobalHeader.vue", async () => {
  const { defineComponent: define, h: hh } = await import("vue");
  return {
    default: define({
      props: { title: { type: String, default: "" }, subtitle: { type: String, default: "" } },
      setup: (p, { slots }) => () => hh("div", [hh("p", { id: "cabecalho-subtitulo" }, p.subtitle), slots.filters?.(), slots.tabs?.()]),
    }),
  };
});

import Processos from "../../app/pages/processos.vue";
import { ApiDocumentosFalsa } from "./helpers/apiDocumentosFalsa";

const apiDocumentosFalsa = new ApiDocumentosFalsa();
let restaurarFetchDeDocumentos: (() => void) | undefined;

function proc(id: string, paciente: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente,
    numeroRemessa: 1,
    pasta: `2026 - ${id.replace(/\D/g, "") || "1"}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx", laboratorio: "", brand: "" }],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: `v-${id}`,
    ...extra,
  };
}


const CANC = (dia: number, motivo?: string) => ({ em: `2026-12-${String(dia).padStart(2, "0")}T15:00:00.000Z`, ...(motivo ? { motivo } : {}) });

// Importação: 2 em andamento (a i2 com MS), 1 entregue. Nacional: 1 em andamento, 1 entregue. Cancelados: c1 (Importação, com MS, mesma
// pasta da i1), c2 (Nacional, sem motivo, o mais recente) e c3 (Importação "entregue", mais antigo; empresa e responsável diferentes).
const LOTE: Processo[] = [
  proc("i1", "Ana Importa", { pasta: "2026 - 11" }),
  proc("i2", "Bia Importa", { pasta: "2026 - 12", empresa: "MAINZFARMA", responsavelOperacional: "Rebeca", datas: { msAnexadoEm: "2026-11-10" } }),
  proc("i3", "Caio Importa", { pasta: "2026 - 13", status: "entregue", datas: { dataEntrega: "2026-11-20" } }),
  proc("n1", "Nina Nacional", { pasta: "2026 - 14", compra: "nacional", status: "elaboracao_fornecedores" }),
  proc("n3", "Nara Nacional", { pasta: "2026 - 15", compra: "nacional", status: "entregue", datas: { dataEntrega: "2026-11-30" } }),
  proc("c1", "Cida Cancelada", { pasta: "2026 - 11", status: "desembaraco", datas: { msAnexadoEm: "2026-11-12" }, cancelamento: CANC(5, "Paciente desistiu do tratamento") }),
  proc("c2", "Caco Cancelado Nacional", { pasta: "2026 - 16", compra: "nacional", status: "em_transito", cancelamento: CANC(9) }),
  proc("c3", "Cléo Cancelada", { pasta: "2026 - 17", status: "entregue", empresa: "MAINZFARMA", responsavelOperacional: "Rebeca", cancelamento: CANC(1, "Erro de cadastro") }),
];
const CANCELADOS = ["c2", "c1", "c3"]; // do mais recente para o mais antigo

let app: App | null = null;
let el: HTMLElement | undefined;

const espera = () => new Promise<void>((r) => setTimeout(r, 0));
async function assentar(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await nextTick();
    await espera();
  }
}

async function montarPagina(lote: Processo[] = LOTE): Promise<void> {
  estado.processos = ref(lote.map((p) => structuredClone(p))) as Ref<Processo[]>;
  el = document.createElement("div");
  document.body.appendChild(el);
  app = createApp(defineComponent({ render: () => h(Processos) }));
  app.mount(el);
  await assentar();
}

function desmontar(): void {
  app?.unmount();
  app = null;
  el?.remove();
  el = undefined;
}

beforeEach(() => {
  restaurarFetchDeDocumentos = apiDocumentosFalsa.instalar();
  document.body.innerHTML = "";
  estado.user = { role: "operacional" };
  estado.consultorNome = null;
  estado.rota = reactive({ path: "/processos", query: {} as Record<string, string> });
  localStorage.clear();
  localStorage.setItem("followup-visao", "kanban");
});

afterEach(() => {
  desmontar();
  restaurarFetchDeDocumentos?.();
});

const $ = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const texto = (s: string): string => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();
const idsDe = (seletor: string, prefixo: string): string[] =>
  [...document.querySelectorAll<HTMLElement>(seletor)].map((n) => n.id.replace(prefixo, ""));
// Na ordem em que aparecem na tela.
const linhasCancelados = () => [...document.querySelectorAll<HTMLElement>("#processo-cancelado-list [data-linha-processo]")].map((b) => b.dataset.linhaProcesso!);
const linhasNacional = () => idsDe("[id^='processo-nacional-']:not(#processo-nacional-list):not(#processo-nacional-vazio):not(#processo-nacional-cabecalho)", "processo-nacional-").sort();
const linhasAndamento = () => idsDe("[id^='processo-row-']", "processo-row-").sort();
const linhasEntregues = () => idsDe("[id^='processo-delivered-']:not(#processo-delivered-list)", "processo-delivered-").sort();
const cardsKanban = () => idsDe("[id^='processo-card-']", "processo-card-").sort();

async function clicar(seletor: string): Promise<void> {
  const alvo = $(seletor);
  expect(alvo, seletor).not.toBeNull();
  alvo!.click();
  await assentar();
}
async function abrirGrupos(): Promise<void> {
  for (const b of document.querySelectorAll<HTMLButtonElement>("#processo-group-list > div > button")) {
    if (!b.parentElement!.querySelector("[id^='processo-row-']")) b.click();
  }
  await assentar();
}
async function escolher(triggerId: string, rotulo: string): Promise<void> {
  await clicar(`#${triggerId}`);
  const opcao = [...document.querySelectorAll<HTMLElement>(`#${triggerId}-listbox [role='option']`)].find(
    (o) => o.textContent?.trim() === rotulo,
  );
  expect(opcao, `opção "${rotulo}" em #${triggerId}`).toBeTruthy();
  opcao!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await assentar();
}
async function buscar(termo: string): Promise<void> {
  const input = $<HTMLInputElement>("#processo-search")!;
  input.value = termo;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await assentar();
}


const colunaCancelado = () => idsDe("#kanban-coluna-cancelado [id^='processo-card-']", "processo-card-");
const colunaDe = (id: string) => idsDe(`#kanban-coluna-${id} [id^='processo-card-']`, "processo-card-");

describe("Kanban: alimentação com os cancelados de Importação", () => {
  it("as 6 colunas; os cancelados (Importação) só na 6ª, do mais recente para o mais antigo; o Nacional cancelado e o Nacional fora; sem abas", async () => {
    await montarPagina();
    expect(document.querySelectorAll("[id^='tab-']")).toHaveLength(0);
    expect(idsDe("section[id^='kanban-coluna-']", "kanban-coluna-")).toEqual(["na-origem", "em-transito", "desembaraco", "liberado", "entregue", "cancelado"]);
    expect(colunaCancelado()).toEqual(["c1", "c3"]); // c1 cancelado em 05/12, c3 em 01/12
    expect(cardsKanban()).toEqual(["c1", "c3", "i1", "i2", "i3"]); // nenhum Nacional (n1, n3) nem o c2 (Nacional cancelado)
    expect(colunaDe("em-transito")).toEqual(["i1", "i2"]);
    expect(colunaDe("desembaraco")).toEqual([]);
    expect(colunaDe("entregue")).toEqual(["i3"]);
    expect(texto("#kanban-contador-cancelado")).toBe("2");
  });

  it("sem nenhum cancelado: a 6ª coluna continua lá, vazia", async () => {
    await montarPagina(LOTE.filter((p) => !p.cancelamento));
    expect($("#kanban-coluna-cancelado")).not.toBeNull();
    expect(texto("#kanban-contador-cancelado")).toBe("0");
    expect(texto("#kanban-vazio-cancelado")).toBe("Nenhum processo cancelado.");
  });

  it("só Nacional cancelado: a 6ª coluna fica vazia (Nacional nunca aparece no Kanban)", async () => {
    await montarPagina(LOTE.filter((p) => !p.cancelamento || p.compra === "nacional"));
    expect(colunaCancelado()).toEqual([]);
    expect(texto("#kanban-vazio-cancelado")).toBe("Nenhum processo cancelado.");
  });

  it("clicar no card cancelado abre a barra do processo em modo cancelado (somente leitura, com Reativar)", async () => {
    await montarPagina();
    await clicar("#processo-card-c1");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c1");
    expect($("#painel-cancelado")).not.toBeNull();
    expect($("#btn-painel-reativar")).not.toBeNull();
    expect($("#btn-painel-editar")).toBeNull();
    expect($("#btn-painel-cancelar")).toBeNull();
  });
});

describe("Kanban: filtros e busca valem para os cancelados", () => {
  it("busca: pelo nome, pela palavra 'cancelado' e pelo texto do motivo; sem resultado, a coluna fica vazia", async () => {
    await montarPagina();
    await buscar("Cida");
    expect(colunaCancelado()).toEqual(["c1"]);
    expect(cardsKanban()).toEqual(["c1"]);
    await buscar("cancelado");
    expect(colunaCancelado()).toEqual(["c1", "c3"]);
    await buscar("desistiu");
    expect(colunaCancelado()).toEqual(["c1"]);
    await buscar("erro de cadastro");
    expect(colunaCancelado()).toEqual(["c3"]);
    await buscar("Ana");
    expect(colunaCancelado()).toEqual([]);
    expect(texto("#kanban-vazio-cancelado")).toBe("Nenhum processo cancelado.");
    expect(texto("#kanban-contador-cancelado")).toBe("0");
  });

  it("busca: a palavra 'cancelado' NÃO traz os não cancelados, nem o Nacional cancelado (que não aparece no Kanban)", async () => {
    await montarPagina();
    await buscar("cancelado");
    expect(cardsKanban()).toEqual(["c1", "c3"]);
  });

  it("Empresa e Responsável filtram a 6ª coluna também", async () => {
    await montarPagina();
    await escolher("filtro-empresa", "MAINZFARMA");
    expect(colunaCancelado()).toEqual(["c3"]);
    expect(cardsKanban()).toEqual(["c3", "i2"]);
    await escolher("filtro-empresa", "Todas as empresas");
    await escolher("filtro-responsavel", "Bruno");
    expect(colunaCancelado()).toEqual(["c1"]);
    await escolher("filtro-responsavel", "Rebeca");
    expect(colunaCancelado()).toEqual(["c3"]);
  });

  it("Cotações ASD: nenhum cancelado passa (ela já exclui o cancelado), e a 6ª coluna fica vazia", async () => {
    await montarPagina();
    await escolher("filtro-cotacao", "Cotações ASD");
    expect(colunaCancelado()).toEqual([]);
    expect(texto("#kanban-contador-cancelado")).toBe("0");
    expect(cardsKanban()).toEqual(["i1", "i2"]);
  });

  it("Mandado: vale como nos outros cards (o cancelado com MS passa, o sem MS não); o filtro só existe por um NÃO cancelado com MS", async () => {
    await montarPagina();
    expect($("#filtro-mandado-campo")).not.toBeNull(); // a i2 (não cancelada) tem MS
    await escolher("filtro-mandado", "Com Mandado de Segurança");
    expect(colunaCancelado()).toEqual(["c1"]); // o c1 tem MS; o c3 não
    expect(cardsKanban()).toEqual(["c1", "i2"]);
  });

  it("a bolinha de filtros conta Empresa, Responsável, Cotações e Mandado, como sempre", async () => {
    await montarPagina();
    await escolher("filtro-empresa", "MAINZFARMA");
    expect(texto("#badge-filtros-ativos")).toBe("1");
  });
});

describe("Kanban: ir até o processo (?processo=<id>) com a 6ª coluna", () => {
  async function irPara(id: string, antes?: () => void): Promise<{ rolou: Array<{ id: string; opcoes: unknown }> }> {
    estado.rota.query = { processo: id };
    const rolou: Array<{ id: string; opcoes: unknown }> = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement, opcoes?: unknown) {
      rolou.push({ id: this.id, opcoes });
    };
    try {
      antes?.();
      await montarPagina();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
    return { rolou };
  }

  it("cancelado de Importação: o card existe na 6ª coluna, o quadro rola até ele (centralizado, inclusive de lado), ele é realçado e a barra abre", async () => {
    const { rolou } = await irPara("c1");
    const card = rolou.find((r) => r.id === "processo-card-c1");
    expect(card, "rolou até o card do c1").toBeTruthy();
    expect(card!.opcoes).toMatchObject({ block: "center", inline: "center" });
    expect($("#kanban-coluna-cancelado #processo-card-c1")!.className).toContain("outline-accent-dark");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c1");
    expect($("#painel-cancelado")).not.toBeNull();
  });

  it("o cancelado que o status 'entregue' guardado esconderia (c3) também é achado na 6ª coluna", async () => {
    const { rolou } = await irPara("c3");
    expect(rolou.map((r) => r.id)).toContain("processo-card-c3");
    expect($("#kanban-coluna-cancelado #processo-card-c3")).not.toBeNull();
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c3");
  });

  it("busca ligada que NÃO esconde o cancelado: a busca fica; busca que o esconde: limpa e mostra o card", async () => {
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = () => undefined;
    try {
      await montarPagina();
      await buscar("Cida");
      expect(colunaCancelado()).toEqual(["c1"]);
      estado.rota.query = { processo: "c1" };
      await assentar();
      expect($<HTMLInputElement>("#processo-search")!.value).toBe("Cida"); // o c1 já estava à vista: nada é limpo à toa
      expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c1");
      await buscar("Ana"); // esconde o c1 e o c3
      expect(colunaCancelado()).toEqual([]);
      estado.rota.query = { processo: "c3" };
      await assentar();
      expect($<HTMLInputElement>("#processo-search")!.value).toBe(""); // o c3 estava escondido pela busca: limpa
      expect(colunaCancelado()).toEqual(["c1", "c3"]);
      expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c3");
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("Nacional cancelado (c2): não existe card no Kanban; abre a barra dele, sem rolar até nenhum card e sem criar a 6ª coluna com ele", async () => {
    const { rolou } = await irPara("c2");
    expect(rolou.filter((r) => r.id.startsWith("processo-card-"))).toEqual([]);
    expect($("#processo-card-c2")).toBeNull();
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c2");
    expect($("#painel-cancelado")).not.toBeNull();
    expect(colunaCancelado()).toEqual(["c1", "c3"]);
  });

  it("Nacional não cancelado (n1): mesmo caminho de sempre — sem card, a barra abre", async () => {
    const { rolou } = await irPara("n1");
    expect(rolou.filter((r) => r.id.startsWith("processo-card-"))).toEqual([]);
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-n1");
  });

  it("processo normal (i1): continua rolando até o card dele", async () => {
    const { rolou } = await irPara("i1");
    expect(rolou.map((r) => r.id)).toContain("processo-card-i1");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-i1");
  });

  it("id que não existe: nenhum card, nenhuma barra", async () => {
    const { rolou } = await irPara("nao-existe");
    expect(rolou).toEqual([]);
    expect($("[data-testid='processo-painel']")).toBeNull();
  });
});

describe("Kanban: quem não escreve não vê o quadro (nem a 6ª coluna)", () => {
  it("consultor: sem alternância e sem Kanban, mesmo com a preferência salva", async () => {
    estado.user = { role: "consultor" };
    estado.consultorNome = "Dani";
    await montarPagina();
    expect($("#processo-kanban")).toBeNull();
    expect($("#kanban-coluna-cancelado")).toBeNull();
  });

  it("conta só de leitura: sem Kanban", async () => {
    estado.user = { role: "operacional", permissoes: { processos: "ver" } };
    await montarPagina();
    expect($("#processo-kanban")).toBeNull();
    expect($("#kanban-coluna-cancelado")).toBeNull();
  });
});

describe("Kanban: arrastar no quadro da página não mexe no cancelado", () => {
  it("cancelado não vira 'mover' pela página (sem diálogo de confirmação) nem com uma soltura direta", async () => {
    await montarPagina();
    const dt = { effectAllowed: "", dropEffect: "", setData: () => undefined, getData: () => "c1" };
    const ev = (tipo: string) => {
      const e = new Event(tipo, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: dt });
      return e;
    };
    for (const c of ["na-origem", "em-transito", "desembaraco", "liberado", "entregue", "cancelado"]) {
      $(`#kanban-coluna-${c}`)!.dispatchEvent(ev("drop"));
    }
    await assentar();
    expect($("#confirm-dialog-message")).toBeNull();
    expect($("#kanban-coluna-cancelado #processo-card-c1")).not.toBeNull();
  });
});
