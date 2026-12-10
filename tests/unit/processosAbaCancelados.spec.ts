// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive, ref, type App, type Ref } from "vue";
import type { Processo } from "#shared/types/processo";

// Aba "Cancelados" da Lista do Follow-Up (Etapa 5). A PÁGINA REAL (app/pages/processos.vue) com os componentes reais no happy-dom; só o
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
  localStorage.setItem("followup-visao", "lista");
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

describe("aba Cancelados: só na Lista, entre Entregues e Nacional, com contador", () => {
  it("quatro abas na ordem Em andamento, Entregues, Cancelados, Nacional; os contadores não contam o cancelado", async () => {
    await montarPagina();
    const abas = [...document.querySelectorAll<HTMLButtonElement>("[id^='tab-']")].map((b) => b.id);
    expect(abas).toEqual(["tab-andamento", "tab-entregues", "tab-cancelados", "tab-nacional"]);
    expect(texto("#tab-andamento")).toBe("Em andamento (2)");
    expect(texto("#tab-entregues")).toBe("Entregues (1)");
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)");
    expect(texto("#tab-nacional")).toBe("Nacional (2)");
  });

  it("a aba lista TODOS os cancelados, do mais recente para o mais antigo; nenhum deles nas outras abas", async () => {
    await montarPagina();
    await abrirGrupos();
    expect(linhasAndamento()).toEqual(["i1", "i2"]);
    await clicar("#tab-entregues");
    expect(linhasEntregues()).toEqual(["i3"]);
    await clicar("#tab-nacional");
    expect(linhasNacional()).toEqual(["n1", "n3"]);
    await clicar("#tab-cancelados");
    expect(linhasCancelados()).toEqual(CANCELADOS);
    expect($("#processo-cancelado-list")).not.toBeNull();
    expect($("#processo-group-list")).toBeNull();
    expect($("#processo-delivered-list")).toBeNull();
    expect($("#processo-nacional-list")).toBeNull();
    expect($("#tab-cancelados")!.className).toContain("border-accent-dark");
    expect($("#tab-andamento")!.className).not.toContain("border-accent-dark");
  });

  it("o Nacional cancelado vai para Cancelados (com a etiqueta 'Compra nacional') e some da aba Nacional e do contador dela", async () => {
    await montarPagina();
    expect(texto("#tab-nacional")).toBe("Nacional (2)"); // n1 e n3; o c2 não conta
    await clicar("#tab-cancelados");
    expect(texto("#cancelado-compra-c2")).toBe("Compra nacional");
    expect($("#cancelado-compra-c1")).toBeNull();
    expect(texto("#cancelado-etiqueta-c2")).toBe("Cancelado");
    await clicar("#tab-nacional");
    expect(linhasNacional()).not.toContain("c2");
  });

  it("a linha mostra 'Cancelado em DD/MM', o motivo e nada de motivo quando não há", async () => {
    await montarPagina();
    await clicar("#tab-cancelados");
    expect(texto("#cancelado-data-c1")).toBe("05/12");
    expect($("#cancelado-data-c1")!.getAttribute("title")).toBe("Cancelado em 05/12");
    expect(texto("#cancelado-motivo-c1")).toBe("Paciente desistiu do tratamento");
    expect($("#cancelado-motivo-c2")).toBeNull();
    expect(texto("#cancelado-data-c2")).toBe("09/12");
  });

  it("a linha é somente leitura: sem Editar nem Excluir; cada linha tem data-linha-processo e btn-linha-processo-<id>", async () => {
    await montarPagina();
    await clicar("#tab-cancelados");
    const botoes = [...document.querySelectorAll("#processo-cancelado-list button")];
    expect(botoes.map((b) => b.id)).toEqual(CANCELADOS.map((id) => `btn-linha-processo-${id}`));
    expect($("#processo-cancelado-list")!.textContent).not.toMatch(/editar|excluir|remover/i);
  });

  it("sem nenhum cancelado: 'Cancelados (0)' e o estado vazio", async () => {
    await montarPagina(LOTE.filter((p) => !p.cancelamento));
    expect(texto("#tab-cancelados")).toBe("Cancelados (0)");
    await clicar("#tab-cancelados");
    expect(texto("#processo-cancelado-vazio")).toBe("Nenhum processo cancelado.");
  });

  it("clicar numa linha abre a barra lateral daquele processo (Importação e Nacional cancelados)", async () => {
    await montarPagina();
    await clicar("#tab-cancelados");
    await clicar("#btn-linha-processo-c2");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c2");
    expect($("#processo-cancelado-c2")!.dataset.selecionada).toBe("true");
  });

  it("a aba não é lembrada: montar de novo volta para Em andamento, e nada sobre a aba vai para o navegador", async () => {
    await montarPagina();
    await clicar("#tab-cancelados");
    expect($("#processo-cancelado-list")).not.toBeNull();
    desmontar();
    await montarPagina();
    expect($("#processo-cancelado-list")).toBeNull();
    expect($("#processo-group-list")).not.toBeNull();
    expect($("#tab-andamento")!.className).toContain("border-accent-dark");
    expect(Object.keys(localStorage)).toEqual(["followup-visao"]);
  });
});

describe("filtros na aba Cancelados: só Empresa, Responsável e a busca", () => {
  it("Status, Cotações ASD e Mandado não aparecem; Empresa e Responsável sim", async () => {
    await montarPagina();
    expect($("#filtro-mandado-campo")).not.toBeNull(); // a i2 (Importação ativa) tem MS
    await clicar("#tab-cancelados");
    expect($("#filtro-status")).toBeNull();
    expect($("#filtro-cotacao")).toBeNull();
    expect($("#filtro-mandado-campo")).toBeNull();
    expect($("#filtro-empresa")).not.toBeNull();
    expect($("#filtro-responsavel")).not.toBeNull();
  });

  it("Status, Cotações ASD e Mandado ligados em outra aba não reduzem a aba Cancelados nem contam na bolinha", async () => {
    await montarPagina();
    await escolher("filtro-status", "Em trânsito");
    await escolher("filtro-cotacao", "Cotações ASD");
    await escolher("filtro-mandado", "Com Mandado de Segurança");
    expect(texto("#badge-filtros-ativos")).toBe("3");
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)");
    await clicar("#tab-cancelados");
    expect($("#badge-filtros-ativos")).toBeNull();
    expect(linhasCancelados()).toEqual(CANCELADOS);
  });

  it("Empresa, Responsável e a busca reduzem a aba (lista e contador) e a bolinha conta só eles", async () => {
    await montarPagina();
    await clicar("#tab-cancelados");
    await escolher("filtro-empresa", "MAINZFARMA");
    expect(texto("#tab-cancelados")).toBe("Cancelados (1)");
    expect(linhasCancelados()).toEqual(["c3"]);
    expect(texto("#badge-filtros-ativos")).toBe("1");
    await escolher("filtro-empresa", "Todas as empresas");
    await escolher("filtro-responsavel", "Bruno");
    expect(linhasCancelados()).toEqual(["c2", "c1"]);
    expect(texto("#tab-cancelados")).toBe("Cancelados (2)");
    await escolher("filtro-responsavel", "Todos os responsáveis");
    expect($("#badge-filtros-ativos")).toBeNull();
    await buscar("Cléo");
    expect(linhasCancelados()).toEqual(["c3"]);
    expect(texto("#tab-cancelados")).toBe("Cancelados (1)");
  });

  it("o filtro Mandado não aparece por causa do MS de um CANCELADO; aparece pelo de um não cancelado (e na Entregues)", async () => {
    await montarPagina(LOTE.map((p) => (p.id === "i2" ? { ...p, datas: {} } : p))); // só o c1 (cancelado) tem MS
    expect($("#filtro-mandado-campo")).toBeNull();
    desmontar();
    await montarPagina();
    expect($("#filtro-mandado-campo")).not.toBeNull();
    await clicar("#tab-entregues");
    expect($("#filtro-mandado-campo")).not.toBeNull();
    await clicar("#tab-cancelados");
    expect($("#filtro-mandado-campo")).toBeNull();
  });

  it("gaveta do celular na aba Cancelados: só Empresa e Responsável; a bolinha conta só eles", async () => {
    await montarPagina();
    await escolher("filtro-cotacao", "Cotações ASD");
    await clicar("#tab-cancelados");
    expect($("#badge-filtros-ativos")).toBeNull();
    await clicar("#btn-filtros-processo");
    expect($("#sheet-filtro-status")).toBeNull();
    expect($("#sheet-filtro-cotacao")).toBeNull();
    expect($("#sheet-filtro-mandado")).toBeNull();
    expect($("#sheet-filtro-empresa")).not.toBeNull();
    expect($("#sheet-filtro-responsavel")).not.toBeNull();
    await escolher("sheet-filtro-empresa", "MAINZFARMA");
    expect(texto("#badge-filtros-ativos")).toBe("1");
    expect(texto("#tab-cancelados")).toBe("Cancelados (1)");
  });

  it("as opções do filtro Status continuam as 5 de sempre (sem 'Cancelado')", async () => {
    await montarPagina();
    await clicar("#filtro-status");
    const opcoes = [...document.querySelectorAll<HTMLElement>("#filtro-status-listbox [role='option']")].map((o) => o.textContent!.trim());
    expect(opcoes).toHaveLength(6); // "Todos os status" + os 5 status
    expect(opcoes.join("|")).not.toMatch(/cancel/i);
  });
});

describe("busca na aba Cancelados", () => {
  it("acha pelo texto do motivo e pela palavra 'cancelado'; as outras abas não ganham nada", async () => {
    await montarPagina();
    await buscar("desistiu");
    expect(texto("#tab-cancelados")).toBe("Cancelados (1)");
    expect(texto("#tab-andamento")).toBe("Em andamento (0)");
    expect(texto("#tab-entregues")).toBe("Entregues (0)");
    expect(texto("#tab-nacional")).toBe("Nacional (0)");
    await clicar("#tab-cancelados");
    expect(linhasCancelados()).toEqual(["c1"]);
    await buscar("cancelado");
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)");
    expect(texto("#tab-andamento")).toBe("Em andamento (0)");
    await buscar("Compra nacional");
    expect(linhasCancelados()).toEqual(["c2"]); // o Nacional cancelado ainda acha por "compra nacional"
  });
});

describe('"Ordem N" da pasta continua contando TODOS os processos (inclusive os cancelados)', () => {
  it("a i1 e o c1 (cancelado) dividem a pasta: a i1 mostra 'Ordem 1'; sem o c1, não mostra", async () => {
    await montarPagina();
    await abrirGrupos();
    expect(texto("#remessa-i1")).toBe("Ordem 1");
    desmontar();
    await montarPagina(LOTE.filter((p) => p.id !== "c1"));
    await abrirGrupos();
    expect($("#remessa-i1")).toBeNull();
  });
});

describe("ir até um processo (?processo=<id>) cancelado", () => {
  async function irPara(id: string): Promise<string[]> {
    estado.rota.query = { processo: id };
    const rolou: string[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      rolou.push(this.id);
    };
    try {
      await montarPagina();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
    return rolou;
  }

  it("cancelado de Importação: abre a aba Cancelados, rola e destaca a linha e abre a barra", async () => {
    const rolou = await irPara("c1");
    expect($("#tab-cancelados")!.className).toContain("border-accent-dark");
    expect(rolou).toContain("processo-cancelado-c1");
    expect($("#processo-cancelado-c1")!.className).toContain("outline-accent-dark");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c1");
  });

  it("cancelado de Nacional: abre a aba Cancelados (não a Nacional)", async () => {
    const rolou = await irPara("c2");
    expect($("#tab-cancelados")!.className).toContain("border-accent-dark");
    expect($("#processo-nacional-list")).toBeNull();
    expect(rolou).toContain("processo-cancelado-c2");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c2");
  });

  it("o cancelado que o 'entregue' esconderia (c3) também vai para Cancelados", async () => {
    await irPara("c3");
    expect($("#processo-cancelado-c3")).not.toBeNull();
    expect($("#processo-delivered-list")).toBeNull();
  });

  it("cancelado escondido pela busca: limpa a busca; já visível: não limpa", async () => {
    await montarPagina();
    await buscar("Ana");
    estado.rota.query = { processo: "c1" };
    await assentar();
    expect($<HTMLInputElement>("#processo-search")!.value).toBe("");
    expect(linhasCancelados()).toEqual(CANCELADOS);
    await buscar("Cida");
    estado.rota.query = { processo: "c1" };
    await assentar();
    expect($<HTMLInputElement>("#processo-search")!.value).toBe("Cida");
    expect(linhasCancelados()).toEqual(["c1"]);
  });

  it("Status ligado em Em andamento não limpa nada ao ir até um cancelado (o filtro não vale na aba Cancelados)", async () => {
    await montarPagina();
    await escolher("filtro-status", "Em trânsito"); // o c1 está em Desembaraço: pelo Status ele estaria escondido
    estado.rota.query = { processo: "c1" };
    await assentar();
    expect(linhasCancelados()).toEqual(CANCELADOS); // o c1 aparece, com todos os cancelados, apesar do Status ligado
    await clicar("#tab-andamento");
    expect(texto("#filtro-status")).toContain("Em trânsito");
  });

  it("não cancelados continuam como antes (Importação por status, Nacional na aba Nacional)", async () => {
    await irPara("n1");
    expect($("#processo-nacional-list")).not.toBeNull();
    desmontar();
    await irPara("i3");
    expect($("#processo-delivered-i3")).not.toBeNull();
    desmontar();
    await irPara("i1");
    expect($("#processo-row-i1")).not.toBeNull();
  });
});

describe("Kanban: os cancelados de Importação ficam só na 6ª coluna (Etapa 7)", () => {
  beforeEach(() => localStorage.setItem("followup-visao", "kanban"));

  it("sem abas; as 5 colunas do fluxo só com a Importação não cancelada e os cancelados (Importação) só na 6ª; o Nacional cancelado fora", async () => {
    await montarPagina();
    expect($("#processo-kanban")).not.toBeNull();
    expect(document.querySelectorAll("[id^='tab-']")).toHaveLength(0);
    expect(cardsKanban()).toEqual(["c1", "c3", "i1", "i2", "i3"]); // o c2 (Nacional cancelado) nunca aparece no Kanban
    const contadores = [...document.querySelectorAll<HTMLElement>("[id^='kanban-contador-']")].map((c) => Number(c.textContent));
    expect(contadores.reduce((a, b) => a + b, 0)).toBe(5);
    expect(texto("#kanban-contador-em-transito")).toBe("2"); // i1 e i2
    expect(texto("#kanban-contador-desembaraco")).toBe("0"); // o c1 (Desembaraço, cancelado) não entra na coluna do status antigo
    expect(texto("#kanban-contador-entregue")).toBe("1"); // só a i3; o c3 (entregue, cancelado) não entra
    expect(texto("#kanban-contador-cancelado")).toBe("2"); // c1 e c3
    expect(document.querySelectorAll("[id^='kanban-coluna-']")).toHaveLength(6);
    expect(idsDe("#kanban-coluna-cancelado [id^='processo-card-']", "processo-card-")).toEqual(["c1", "c3"]);
  });

  it("buscar o cancelado no Kanban o acha na 6ª coluna (pelo nome, por 'cancelado' e pelo motivo)", async () => {
    await montarPagina();
    await buscar("Cida");
    expect(cardsKanban()).toEqual(["c1"]);
    await buscar("cancelado");
    expect(cardsKanban()).toEqual(["c1", "c3"]);
    await buscar("desistiu");
    expect(cardsKanban()).toEqual(["c1"]);
  });

  it("ir para o Kanban a partir da aba Cancelados: Cotações ASD e Mandado voltam a aparecer, valer e contar na bolinha", async () => {
    localStorage.setItem("followup-visao", "lista");
    await montarPagina();
    await clicar("#tab-cancelados");
    expect($("#filtro-cotacao")).toBeNull();
    expect($("#filtro-mandado-campo")).toBeNull();
    await clicar("#processo-visao-toggle-kanban");
    expect($("#filtro-cotacao")).not.toBeNull();
    expect($("#filtro-mandado-campo")).not.toBeNull();
    await escolher("filtro-cotacao", "Cotações ASD");
    expect(texto("#badge-filtros-ativos")).toBe("1");
    expect(cardsKanban()).toEqual(["i1", "i2"]); // ASD vale no Kanban (tira o Entregue i3, como sempre) e também os cancelados (a 6ª coluna fica vazia)
  });

  it("o MS de um cancelado não faz o filtro Mandado aparecer no Kanban", async () => {
    await montarPagina(LOTE.map((p) => (p.id === "i2" ? { ...p, datas: {} } : p)));
    expect($("#filtro-mandado-campo")).toBeNull();
  });
});

describe("quem só lê também vê a aba Cancelados", () => {
  it("consultor: a aba com os cancelados DELE (não os de outra consultora); a barra abre em somente leitura", async () => {
    estado.user = { role: "consultor" };
    estado.consultorNome = "Dani";
    const lote = [...LOTE, proc("c9", "Outra Consultora", { consultor: "Flávia", cancelamento: CANC(11, "Outro") })];
    await montarPagina(lote);
    expect($("#processo-visao-toggle")).toBeNull();
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)"); // o c9 é de outra consultora
    expect(texto("#tab-andamento")).toBe("Em andamento (2)");
    expect(texto("#tab-nacional")).toBe("Nacional (2)");
    await clicar("#tab-cancelados");
    expect(linhasCancelados()).toEqual(CANCELADOS);
    await clicar("#btn-linha-processo-c1");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-c1");
    expect($("#btn-painel-editar")).toBeNull();
  });

  it("conta só de leitura (operacional com 'ver'): vê a aba e as linhas, sem Kanban mesmo com a preferência salva", async () => {
    estado.user = { role: "operacional", permissoes: { processos: "ver" } };
    localStorage.setItem("followup-visao", "kanban");
    await montarPagina();
    expect($("#processo-kanban")).toBeNull();
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)");
    await clicar("#tab-cancelados");
    expect(linhasCancelados()).toEqual(CANCELADOS);
  });
});
