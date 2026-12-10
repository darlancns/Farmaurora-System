// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive, ref, type App, type Ref } from "vue";
import type { Processo } from "#shared/types/processo";

// Aba "Nacional" da Lista do Follow-Up. A PÁGINA REAL (app/pages/processos.vue) com os componentes reais no happy-dom; só o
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
  useState: <T>(_chave: string, init?: () => T): Ref<T | undefined> => ref(init ? init() : undefined),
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
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: `v-${id}`,
    ...extra,
  };
}

// Importação: 2 em andamento (uma com MS), 1 entregue. Nacional: 2 em andamento (uma com status e MS herdados da
// importação, sem cotação), 1 entregue. Nenhum tem cotação da transportadora (todos entrariam em "Cotações ASD").
const LOTE: Processo[] = [
  proc("i1", "Ana Importa", { compra: "importacao" }),
  proc("i2", "Bia Importa", { empresa: "MAINZFARMA", responsavelOperacional: "Rebeca", datas: { msAnexadoEm: "2026-11-10" } }),
  proc("i3", "Caio Importa", { status: "entregue", compra: "importacao", datas: { dataEntrega: "2026-11-20" } }),
  proc("n1", "Nina Nacional", { compra: "nacional", status: "elaboracao_fornecedores" }),
  proc("n2", "Noé Nacional", {
    compra: "nacional",
    status: "desembaraco",
    empresa: "MAINZFARMA",
    responsavelOperacional: "Rebeca",
    datas: { msAnexadoEm: "2026-10-01" },
  }),
  proc("n3", "Nara Nacional", { compra: "nacional", status: "entregue", datas: { dataEntrega: "2026-11-30" } }),
];
const NACIONAIS = ["n1", "n2", "n3"];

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
  [...document.querySelectorAll<HTMLElement>(seletor)].map((n) => n.id.replace(prefixo, "")).sort();
const linhasNacional = () => idsDe("[id^='processo-nacional-']:not(#processo-nacional-list):not(#processo-nacional-vazio):not(#processo-nacional-cabecalho)", "processo-nacional-");
const linhasAndamento = () => idsDe("[id^='processo-row-']", "processo-row-");
const linhasEntregues = () => idsDe("[id^='processo-delivered-']:not(#processo-delivered-list)", "processo-delivered-");
const cardsKanban = () => idsDe("[id^='processo-card-']", "processo-card-");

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

describe("aba Nacional: só na Lista, depois de Entregues, com contador", () => {
  it("quatro abas na ordem Em andamento, Entregues, Cancelados, Nacional; os contadores de Importação não contam o Nacional", async () => {
    await montarPagina();
    const abas = [...document.querySelectorAll<HTMLButtonElement>("[id^='tab-']")].map((b) => b.id);
    expect(abas).toEqual(["tab-andamento", "tab-entregues", "tab-cancelados", "tab-nacional"]);
    expect(texto("#tab-andamento")).toBe("Em andamento (2)");
    expect(texto("#tab-entregues")).toBe("Entregues (1)");
    expect(texto("#tab-cancelados")).toBe("Cancelados (0)");
    expect(texto("#tab-nacional")).toBe("Nacional (3)");
  });

  it("a aba Nacional lista TODOS os Nacional (inclusive o entregue e o de status herdado); nenhum deles nas outras abas", async () => {
    await montarPagina();
    await abrirGrupos();
    expect(linhasAndamento()).toEqual(["i1", "i2"]);
    await clicar("#tab-entregues");
    expect(linhasEntregues()).toEqual(["i3"]);
    await clicar("#tab-nacional");
    expect(linhasNacional()).toEqual(NACIONAIS);
    expect($("#processo-nacional-list")).not.toBeNull();
    expect($("#processo-group-list")).toBeNull();
    expect($("#processo-delivered-list")).toBeNull();
    // A aba marcada é a Nacional.
    expect($("#tab-nacional")!.className).toContain("border-accent-dark");
    expect($("#tab-andamento")!.className).not.toContain("border-accent-dark");
  });

  it("sem nenhum Nacional: 'Nacional (0)' e o estado vazio", async () => {
    await montarPagina(LOTE.filter((p) => p.compra !== "nacional"));
    expect(texto("#tab-nacional")).toBe("Nacional (0)");
    await clicar("#tab-nacional");
    expect(texto("#processo-nacional-vazio")).toBe("Nenhum processo Nacional encontrado.");
  });

  it("clicar numa linha da aba Nacional abre a barra lateral daquele processo", async () => {
    await montarPagina();
    await clicar("#tab-nacional");
    await clicar("#btn-linha-processo-n3");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-n3");
    expect($("#processo-nacional-n3")!.dataset.selecionada).toBe("true");
  });

  it("a aba não é lembrada: montar de novo volta para Em andamento, e nada sobre a aba vai para o navegador", async () => {
    await montarPagina();
    await clicar("#tab-nacional");
    expect($("#processo-nacional-list")).not.toBeNull();
    desmontar();
    await montarPagina();
    expect($("#processo-nacional-list")).toBeNull();
    expect($("#processo-group-list")).not.toBeNull();
    expect($("#tab-andamento")!.className).toContain("border-accent-dark");
    expect(Object.keys(localStorage)).toEqual(["followup-visao"]);
    expect(localStorage.getItem("followup-visao")).toBe("lista");
  });
});

describe("ir até um processo (?processo=<id>) na Lista", () => {
  it("um Nacional entregue abre a aba Nacional, acha a linha processo-nacional-<id> e abre a barra", async () => {
    estado.rota.query = { processo: "n3" };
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
    expect($("#processo-nacional-list")).not.toBeNull();
    expect($("#tab-nacional")!.className).toContain("border-accent-dark");
    expect(rolou).toContain("processo-nacional-n3");
    expect($("#processo-nacional-n3")!.className).toContain("outline-accent-dark");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-n3");
  });

  it("um Nacional escondido pela busca: limpa a busca e vai para a aba Nacional", async () => {
    await montarPagina();
    await buscar("Ana");
    expect(texto("#tab-nacional")).toBe("Nacional (0)");
    estado.rota.query = { processo: "n1" };
    await assentar();
    expect($<HTMLInputElement>("#processo-search")!.value).toBe("");
    expect(linhasNacional()).toEqual(NACIONAIS);
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-n1");
  });

  it("um Nacional que a busca já mostra: vai para a aba Nacional sem limpar a busca", async () => {
    await montarPagina();
    await buscar("Nara");
    estado.rota.query = { processo: "n3" };
    await assentar();
    expect($<HTMLInputElement>("#processo-search")!.value).toBe("Nara");
    expect($("#tab-nacional")!.className).toContain("border-accent-dark");
    expect(linhasNacional()).toEqual(["n3"]);
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-n3");
  });

  it("Importação continua como antes: entregue vai para Entregues, em andamento para Em andamento", async () => {
    estado.rota.query = { processo: "i3" };
    await montarPagina();
    expect($("#processo-delivered-list")).not.toBeNull();
    expect($("#processo-delivered-i3")).not.toBeNull();
    desmontar();
    estado.rota.query = { processo: "i1" };
    await montarPagina();
    expect($("#processo-group-list")).not.toBeNull();
    expect($("#processo-row-i1")).not.toBeNull();
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-i1");
  });
});

describe("subtítulo da página", () => {
  it("neutro (vale para Importação e Nacional): 'Acompanhamento dos processos em andamento.'", async () => {
    await montarPagina();
    expect(texto("#cabecalho-subtitulo")).toBe("Acompanhamento dos processos em andamento.");
    expect(texto("#cabecalho-subtitulo")).not.toMatch(/importa/i);
  });
});

describe("Kanban: nenhum Nacional", () => {
  beforeEach(() => localStorage.setItem("followup-visao", "kanban"));

  it("sem abas (nem a Nacional); as colunas e os contadores só com a Importação, sem aviso de Nacional", async () => {
    await montarPagina();
    expect($("#processo-kanban")).not.toBeNull();
    expect(document.querySelectorAll("[id^='tab-']")).toHaveLength(0);
    expect(cardsKanban()).toEqual(["i1", "i2", "i3"]);
    const contadores = [...document.querySelectorAll<HTMLElement>("[id^='kanban-contador-']")].map((c) => Number(c.textContent));
    expect(contadores.reduce((a, b) => a + b, 0)).toBe(3);
    expect(texto("#kanban-contador-na-origem")).toBe("0"); // n1 (Na origem) não entra
    expect(texto("#kanban-contador-desembaraco")).toBe("0"); // n2 (Desembaraço herdado) não entra
    expect(texto("#kanban-contador-entregue")).toBe("1"); // só i3; n3 não entra
    expect(document.body.textContent).not.toMatch(/nacional/i);
  });

  it("voltar para a Lista com a aba Nacional escolhida antes continua nela (só na memória, não no navegador)", async () => {
    localStorage.setItem("followup-visao", "lista");
    await montarPagina();
    await clicar("#tab-nacional");
    await clicar("#processo-visao-toggle-kanban");
    expect($("#processo-kanban")).not.toBeNull();
    expect(document.querySelectorAll("[id^='tab-']")).toHaveLength(0);
    expect(cardsKanban()).toEqual(["i1", "i2", "i3"]);
    await clicar("#processo-visao-toggle-lista");
    expect($("#processo-nacional-list")).not.toBeNull();
    expect(localStorage.getItem("followup-visao")).toBe("lista"); // só a visão é lembrada, nunca a aba
  });

  it("ir para o Kanban a partir da aba Nacional: Cotações ASD e Mandado voltam a aparecer, valer e contar na bolinha", async () => {
    localStorage.setItem("followup-visao", "lista");
    await montarPagina();
    await escolher("filtro-cotacao", "Cotações ASD");
    await clicar("#tab-nacional");
    expect($("#filtro-cotacao")).toBeNull();
    expect($("#badge-filtros-ativos")).toBeNull();
    await clicar("#processo-visao-toggle-kanban");
    expect($("#filtro-cotacao")).not.toBeNull();
    expect($("#filtro-mandado-campo")).not.toBeNull();
    expect(texto("#badge-filtros-ativos")).toBe("1");
    expect(cardsKanban()).toEqual(["i1", "i2"]); // ASD vale no Kanban (tira o Entregue i3, como sempre)
    await escolher("filtro-mandado", "Com Mandado de Segurança");
    expect(cardsKanban()).toEqual(["i2"]);
  });
});

describe("filtros na aba Nacional", () => {
  it("Status, Cotações ASD e Mandado ligados (na aba Em andamento) não esvaziam nem reduzem a aba Nacional", async () => {
    await montarPagina();
    await escolher("filtro-status", "Em trânsito");
    await escolher("filtro-cotacao", "Cotações ASD");
    await escolher("filtro-mandado", "Com Mandado de Segurança");
    expect(texto("#tab-andamento")).toBe("Em andamento (1)"); // só i2 (Em trânsito, sem cotação, com MS)
    expect(texto("#tab-nacional")).toBe("Nacional (3)");
    await clicar("#tab-nacional");
    expect(linhasNacional()).toEqual(NACIONAIS);
  });

  it("na aba Nacional, Status, Cotações e Mandado nem aparecem; Empresa e Responsável sim", async () => {
    await montarPagina();
    await clicar("#tab-nacional");
    expect($("#filtro-status")).toBeNull();
    expect($("#filtro-cotacao")).toBeNull();
    expect($("#filtro-mandado-campo")).toBeNull();
    expect($("#filtro-empresa")).not.toBeNull();
    expect($("#filtro-responsavel")).not.toBeNull();
  });

  it("Empresa, Responsável e a busca reduzem a aba Nacional (lista e contador)", async () => {
    await montarPagina();
    await clicar("#tab-nacional");
    await escolher("filtro-empresa", "MAINZFARMA");
    expect(texto("#tab-nacional")).toBe("Nacional (1)");
    expect(linhasNacional()).toEqual(["n2"]);
    await escolher("filtro-empresa", "Todas as empresas");
    await escolher("filtro-responsavel", "Bruno");
    expect(texto("#tab-nacional")).toBe("Nacional (2)");
    expect(linhasNacional()).toEqual(["n1", "n3"]);
    await escolher("filtro-responsavel", "Todos os responsáveis");
    await buscar("Nara");
    expect(texto("#tab-nacional")).toBe("Nacional (1)");
    expect(linhasNacional()).toEqual(["n3"]);
  });

  it("o filtro Mandado não aparece por causa de um Nacional com MS; aparece por um de Importação (fora da aba Nacional)", async () => {
    await montarPagina(LOTE.map((p) => (p.id === "i2" ? { ...p, datas: {} } : p))); // só n2 (Nacional) tem MS
    expect($("#filtro-mandado-campo")).toBeNull();
    desmontar();
    await montarPagina(); // i2 (Importação) tem MS
    expect($("#filtro-mandado-campo")).not.toBeNull();
    await clicar("#tab-entregues");
    expect($("#filtro-mandado-campo")).not.toBeNull();
    await clicar("#tab-nacional");
    expect($("#filtro-mandado-campo")).toBeNull();
  });

  it("gaveta do celular na aba Nacional: só Empresa e Responsável; a bolinha conta só eles", async () => {
    await montarPagina();
    await escolher("filtro-cotacao", "Cotações ASD");
    expect(texto("#badge-filtros-ativos")).toBe("1");
    await clicar("#tab-nacional");
    expect($("#badge-filtros-ativos")).toBeNull(); // ASD ligado não conta na aba Nacional
    await clicar("#btn-filtros-processo");
    expect($("#sheet-filtro-status")).toBeNull();
    expect($("#sheet-filtro-cotacao")).toBeNull();
    expect($("#sheet-filtro-mandado")).toBeNull();
    expect($("#sheet-filtro-empresa")).not.toBeNull();
    expect($("#sheet-filtro-responsavel")).not.toBeNull();
    await escolher("sheet-filtro-empresa", "MAINZFARMA");
    expect(texto("#badge-filtros-ativos")).toBe("1");
    expect(texto("#tab-nacional")).toBe("Nacional (1)");
  });
});

describe("quem só lê também vê a aba Nacional", () => {
  it("consultor: a aba com os Nacional dele; a barra abre em somente leitura", async () => {
    estado.user = { role: "consultor" };
    estado.consultorNome = "Dani";
    const lote = [...LOTE, proc("n9", "Outro Consultor", { compra: "nacional", consultor: "Flávia" })];
    await montarPagina(lote);
    expect($("#processo-visao-toggle")).toBeNull();
    expect(texto("#tab-nacional")).toBe("Nacional (3)"); // n9 é de outra consultora
    await clicar("#tab-nacional");
    expect(linhasNacional()).toEqual(NACIONAIS);
    await clicar("#btn-linha-processo-n1");
    expect($("[data-testid='processo-painel']")!.id).toBe("processo-painel-n1");
    expect($("#btn-painel-editar")).toBeNull();
  });

  it("conta só de leitura (operacional com 'ver'): vê a aba e as linhas, sem Kanban mesmo com a preferência salva", async () => {
    estado.user = { role: "operacional", permissoes: { processos: "ver" } };
    localStorage.setItem("followup-visao", "kanban");
    await montarPagina();
    expect($("#processo-kanban")).toBeNull();
    expect(texto("#tab-nacional")).toBe("Nacional (3)");
    await clicar("#tab-nacional");
    expect(linhasNacional()).toEqual(NACIONAIS);
  });
});
