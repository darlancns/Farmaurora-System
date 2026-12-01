// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive, ref, type App, type Ref } from "vue";
import type { Processo, StatusProcesso } from "#shared/types/processo";
import type { Role } from "#shared/utils/rbac";
import { podeEscrever, type Permissoes } from "#shared/utils/permissoesPagina";

// A LISTA do Follow-Up abre a barra lateral (ProcessoPainel), como o Kanban. A PÁGINA REAL (app/pages/processos.vue) com os
// componentes reais no happy-dom. Só o entorno é simulado: o runtime do Nuxt ("#app"), o store (useProcessos), o usuário
// (useAuth, com a regra REAL de permissão: podeEscrever) e o casco do cabeçalho (GlobalHeader).

const estado = vi.hoisted(() => ({
  processos: null as unknown as Ref<Processo[]>,
  user: { role: "operacional" } as { role: string; permissoes?: Record<string, string> },
  consultorNome: null as string | null,
  rota: null as unknown as { path: string; query: Record<string, string> },
  replaces: [] as Array<Record<string, string>>,
  toasts: [] as string[],
  mover: null as unknown as (id: string, status: string, versao: string, dataEntrega?: string) => Promise<unknown>,
  recarregar: null as unknown as (id: string) => Promise<void>,
  remover: null as unknown as (id: string) => Promise<void>,
}));

vi.mock("#app", () => ({
  useRoute: () => estado.rota,
  useRouter: () => ({
    replace: (para: { query?: Record<string, string> }) => {
      estado.replaces.push({ ...(para.query ?? {}) });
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
    removeProcesso: (id: string) => estado.remover(id),
    moverProcesso: (...a: [string, string, string, string?]) => estado.mover(...a),
    recarregarProcesso: (id: string) => estado.recarregar(id),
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

// Cadastros e consultores: a página os busca ao montar (quem edita). Aqui, vazios e sem rede.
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

vi.mock("../../app/composables/useToast", () => ({
  useToast: () => ({ showToast: (t: string) => estado.toasts.push(t) }),
}));

vi.mock("../../app/components/GlobalHeader.vue", async () => {
  const { defineComponent: define, h: hh } = await import("vue");
  return {
    default: define({ setup: (_p, { slots }) => () => hh("div", [slots.filters?.(), slots.tabs?.()]) }),
  };
});

import Processos from "../../app/pages/processos.vue";
import { ApiError } from "../../app/utils/apiFetch";
import { MENSAGEM_MOVER_CONFLITO } from "../../app/composables/useMoverProcesso";
import { alvoDeRetornoNaLista, ordemDeRetornoNaLista } from "../../app/utils/processoRetornoFoco";
import { ApiDocumentosFalsa } from "./helpers/apiDocumentosFalsa";

// A seção Documentos da barra busca a lista ao montar: aqui responde a API SIMULADA (sem documentos), nunca a rede.
const apiDocumentosFalsa = new ApiDocumentosFalsa();
let restaurarFetchDeDocumentos: (() => void) | undefined;
beforeEach(() => {
  restaurarFetchDeDocumentos = apiDocumentosFalsa.instalar();
});
afterEach(() => {
  restaurarFetchDeDocumentos?.();
});

function proc(id: string, paciente: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente,
    numeroRemessa: 1,
    pasta: `2026 - ${id.replace(/\D/g, "") || "1"}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "em_transito",
    datas: { previsaoEntrega: "28/08" },
    pendencias: ["Enviar laudo"],
    atualizacoes: [{ data: "31/08", texto: "Carga embarcada." }],
    createdAt: "",
    updatedAt: `v-${id}`,
    ...extra,
  };
}

const LOTE: Processo[] = [
  proc("p1", "Ana Um"),
  proc("p2", "Bia Dois"),
  proc("p3", "Caio Três"),
  proc("e1", "Edu Entregue", { status: "entregue" }),
  proc("e2", "Eva Entregue", { status: "entregue" }),
];

const CARGOS_QUE_LEEM: Array<[string, { role: Role; permissoes?: Permissoes }, string | null]> = [
  ["consultor", { role: "consultor" }, "Dani"],
  ["conta só-leitura (operacional com 'ver')", { role: "operacional", permissoes: { processos: "ver" } }, null],
  ["conta só-leitura (sócio com 'ver')", { role: "socio", permissoes: { processos: "ver" } }, null],
];
const CARGOS_QUE_EDITAM: Array<[string, { role: Role; permissoes?: Permissoes }]> = [
  ["administrador", { role: "administrador" }],
  ["operacional", { role: "operacional" }],
  ["sócio", { role: "socio" }],
  ["operacional com 'editar'", { role: "operacional", permissoes: { processos: "editar" } }],
];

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
  const raiz = document.createElement("div");
  el = raiz;
  document.body.appendChild(raiz);
  app = createApp(defineComponent({ render: () => h(Processos) }));
  app.mount(raiz);
  await assentar();
}

beforeEach(() => {
  document.body.innerHTML = "";
  estado.user = { role: "operacional" };
  estado.consultorNome = null;
  estado.rota = reactive({ path: "/processos", query: {} as Record<string, string> });
  estado.replaces = [];
  estado.toasts = [];
  estado.mover = vi.fn(async (id: string, status: string) => {
    const i = estado.processos.value.findIndex((p) => p.id === id);
    const novo = { ...estado.processos.value[i]!, status: status as StatusProcesso, updatedAt: `v2-${id}` };
    estado.processos.value[i] = novo;
    return novo;
  });
  estado.recarregar = vi.fn(async () => undefined);
  estado.remover = vi.fn(async (id: string) => {
    estado.processos.value = estado.processos.value.filter((p) => p.id !== id);
  });
  localStorage.clear();
  localStorage.setItem("followup-visao", "lista"); // quem edita começa no Kanban; este spec é o da Lista
});

afterEach(() => {
  app?.unmount();
  app = null;
  el?.remove();
  el = undefined;
});

const $ = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const texto = (s: string): string => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();
const barra = () => $("[data-testid='processo-painel']");
const barras = () => document.querySelectorAll("[data-testid='processo-painel']").length;
const botaoDaLinha = (id: string) => $<HTMLButtonElement>(`#btn-linha-processo-${id}`)!;
const controlesDaBarra = () =>
  [...document.querySelectorAll<HTMLElement>("[data-testid='processo-painel'] :is(button, input, textarea, select, form)")].map(
    (c) => c.id || c.tagName.toLowerCase(),
  );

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
async function abrirLinha(id: string): Promise<void> {
  await abrirGrupos();
  await clicar(`#btn-linha-processo-${id}`);
}
async function fecharPeloX(): Promise<void> {
  await clicar("#btn-painel-fechar");
}
async function confirmarModal(rotulo: string): Promise<void> {
  const botao = [...document.querySelectorAll<HTMLButtonElement>("[data-overlay='modal'] button")].find(
    (b) => b.textContent?.trim() === rotulo,
  );
  expect(botao, `botão "${rotulo}" no modal`).toBeTruthy();
  botao!.click();
  await assentar();
}
async function moverPelaBarra(id: string, coluna: string): Promise<void> {
  await clicar(`#btn-mover-painel-${id}`);
  await clicar(`#mover-painel-${id}-${coluna}`);
}

describe("Lista (Em andamento): clicar na linha abre a barra lateral", () => {
  it("abre a barra daquele processo, como diálogo modal, sem expandir nada dentro da lista", async () => {
    await montarPagina();
    expect(barra()).toBeNull();
    await abrirLinha("p2");
    expect(barras()).toBe(1);
    expect(barra()!.id).toBe("processo-painel-p2");
    expect(barra()!.getAttribute("role")).toBe("dialog");
    expect(barra()!.getAttribute("aria-modal")).toBe("true");
    expect(texto("#painel-titulo")).toBe("Bia Dois");
    expect(document.querySelector("[id^='processo-detail-']")).toBeNull();
    expect($("#processo-painel-overlay")!.className).toContain("fixed inset-0 z-[880]");
  });

  it("a linha aberta fica marcada (só ela) e a marca sai ao fechar", async () => {
    await montarPagina();
    await abrirLinha("p2");
    expect([...document.querySelectorAll("[data-selecionada='true']")].map((n) => n.id)).toEqual(["processo-row-p2"]);
    expect(botaoDaLinha("p2").getAttribute("aria-current")).toBe("true");
    expect(botaoDaLinha("p2").getAttribute("aria-haspopup")).toBe("dialog");
    await fecharPeloX();
    expect(barra()).toBeNull();
    expect(document.querySelectorAll("[data-selecionada='true']")).toHaveLength(0);
  });

  it("a rolagem do corpo trava com a barra aberta e volta ao fechar", async () => {
    await montarPagina();
    document.body.style.overflow = "";
    await abrirLinha("p1");
    expect(document.body.style.overflow).toBe("hidden");
    await fecharPeloX();
    expect(document.body.style.overflow).toBe("");
  });

  it("HTML da página: nenhum botão dentro de botão", async () => {
    await montarPagina();
    await abrirGrupos();
    expect(document.querySelectorAll("button button, a button, button a, button input, button select")).toHaveLength(0);
    expect(document.querySelectorAll("[id^='btn-linha-processo-']")).toHaveLength(3);
  });
});

describe("quem só lê: a barra vem em somente leitura", () => {
  it.each(CARGOS_QUE_LEEM)("%s: abre, e o único controle da barra é o Fechar", async (_nome, user, consultor) => {
    expect(podeEscrever(user, "processos")).toBe(false);
    estado.user = user;
    estado.consultorNome = consultor;
    await montarPagina();
    if (user.role !== "consultor") await abrirGrupos();
    await clicar("#btn-linha-processo-p1");
    expect(barra()!.id).toBe("processo-painel-p1");
    expect(controlesDaBarra()).toEqual(["btn-painel-fechar"]);
    for (const s of ["#btn-mover-painel-p1", "#btn-painel-editar", "#btn-painel-excluir", "#painel-bloco-rodape", "#form-nova-atualizacao-p1"]) {
      expect($(s), s).toBeNull();
    }
    // O que se lê continua lá.
    expect(texto("#painel-bloco-atualizacoes")).toContain("Carga embarcada.");
    expect(texto("#painel-bloco-pendencias")).toContain("Enviar laudo");
    // E a lista também não oferece escrita.
    expect(document.querySelector("[id^='btn-delete-processo-']")).toBeNull();
    expect($("#btn-novo-processo")).toBeNull();
  });

  it.each(CARGOS_QUE_EDITAM)("%s: abre com tudo — Mover, Editar, Excluir e o formulário de atualizações", async (_nome, user) => {
    expect(podeEscrever(user, "processos")).toBe(true);
    estado.user = user;
    await montarPagina();
    await abrirLinha("p1");
    for (const s of [
      "#btn-mover-painel-p1",
      "#btn-painel-editar",
      "#btn-painel-fechar",
      "#btn-painel-excluir",
      "#form-nova-atualizacao-p1",
      "#btn-edit-atualizacao-p1-0",
      "#btn-delete-atualizacao-p1-0",
    ]) {
      expect($(s), s).not.toBeNull();
    }
  });

  it("Editar pela barra abre o formulário do processo por cima dela", async () => {
    await montarPagina();
    await abrirLinha("p1");
    await clicar("#btn-painel-editar");
    expect($("#processo-form")).not.toBeNull();
    expect($<HTMLInputElement>("#pf-paciente")!.value).toBe("Ana Um");
    expect(barra()).not.toBeNull();
  });
});

describe("Mover pela Lista", () => {
  it("confirma e chama o mover com a versão do processo; o processo muda de status na barra", async () => {
    await montarPagina();
    await abrirLinha("p2");
    await moverPelaBarra("p2", "liberado");
    expect(estado.mover).not.toHaveBeenCalled(); // só depois da confirmação
    expect(texto("[data-overlay='modal']")).toContain("Bia Dois");
    await confirmarModal("Mover");
    expect(estado.mover).toHaveBeenCalledTimes(1);
    expect(estado.mover).toHaveBeenCalledWith("p2", "liberado", "v-p2");
    expect(estado.toasts).toContain("Processo movido para Liberado");
    expect(texto("#painel-status")).toBe("Liberado");
    expect(barra()).not.toBeNull();
  });

  it("enquanto grava, a barra mostra 'Movendo…' e o botão fica desabilitado", async () => {
    let soltar!: () => void;
    estado.mover = vi.fn(() => new Promise<void>((r) => (soltar = r)));
    await montarPagina();
    await abrirLinha("p2");
    await moverPelaBarra("p2", "liberado");
    await confirmarModal("Mover");
    expect(texto("#painel-movendo")).toBe("Movendo…");
    expect($<HTMLButtonElement>("#btn-mover-painel-p2")!.disabled).toBe(true);
    soltar();
    await assentar();
    expect($("#painel-movendo")).toBeNull();
    expect($<HTMLButtonElement>("#btn-mover-painel-p2")!.disabled).toBe(false);
  });

  it("409: recarrega o processo, avisa o conflito e nada muda; a barra segue aberta", async () => {
    estado.mover = vi.fn(async () => {
      throw new ApiError("conflito", 409);
    });
    await montarPagina();
    await abrirLinha("p2");
    await moverPelaBarra("p2", "liberado");
    await confirmarModal("Mover");
    expect(estado.recarregar).toHaveBeenCalledWith("p2");
    expect(estado.toasts).toContain(MENSAGEM_MOVER_CONFLITO);
    expect(texto("#kanban-anuncio")).toBe(MENSAGEM_MOVER_CONFLITO);
    expect(texto("#painel-status")).toBe("Em trânsito");
    expect(barra()).not.toBeNull();
  });

  it("para Entregue pede a data (o modal de entrega) e a envia; ao fechar, o foco vai para a linha vizinha", async () => {
    await montarPagina();
    await abrirLinha("p2");
    await moverPelaBarra("p2", "entregue");
    const confirmar = $<HTMLButtonElement>("#btn-entrega-confirmar");
    expect(confirmar, "modal da data de entrega").not.toBeNull();
    confirmar!.click();
    await assentar();
    expect(estado.mover).toHaveBeenCalledWith("p2", "entregue", "v-p2", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
    expect($("#processo-row-p2"), "saiu de Em andamento").toBeNull();
    expect(barra(), "a barra continua aberta").not.toBeNull();
    await fecharPeloX();
    expect(document.activeElement).toBe(botaoDaLinha("p3"));
  });

  it("quem só lê não tem como mover (sem menu); a regra do mover segue a permissão", async () => {
    estado.user = { role: "operacional", permissoes: { processos: "ver" } };
    await montarPagina();
    await abrirLinha("p1");
    expect(document.querySelector("[id^='btn-mover-painel-']")).toBeNull();
    expect(estado.mover).not.toHaveBeenCalled();
  });
});

describe("Excluir pela barra", () => {
  async function excluirPelaBarra(): Promise<void> {
    await clicar("#btn-painel-excluir");
    await confirmarModal("Sim, excluir");
  }

  it("usa a exclusão da página: confirma, remove, fecha a barra, a linha some e o foco vai para a de baixo", async () => {
    await montarPagina();
    await abrirLinha("p2");
    await excluirPelaBarra();
    expect(estado.remover).toHaveBeenCalledWith("p2");
    expect(estado.toasts).toContain("Processo removido");
    expect(barra()).toBeNull();
    expect($("#processo-row-p2")).toBeNull();
    expect(document.activeElement).toBe(botaoDaLinha("p3"));
  });

  it("excluindo a ÚLTIMA linha, o foco vai para a de cima", async () => {
    await montarPagina();
    await abrirLinha("p3");
    await excluirPelaBarra();
    expect(document.activeElement).toBe(botaoDaLinha("p2"));
  });

  it("excluindo a única linha, o foco vai para a busca", async () => {
    await montarPagina([LOTE[0]!]);
    await abrirLinha("p1");
    await excluirPelaBarra();
    expect(document.activeElement).toBe($("#processo-search"));
  });

  it("falha na exclusão: avisa, a barra e a linha continuam", async () => {
    estado.remover = vi.fn(async () => {
      throw new Error("Erro ao remover processo.");
    });
    await montarPagina();
    await abrirLinha("p2");
    await excluirPelaBarra();
    expect(estado.toasts).toContain("Erro ao remover processo.");
    expect(barra()).not.toBeNull();
    expect($("#processo-row-p2")).not.toBeNull();
  });

  it("o processo some por uma recarga: a barra fecha sozinha e o foco vai para a vizinha", async () => {
    await montarPagina();
    await abrirLinha("p2");
    estado.processos.value = estado.processos.value.filter((p) => p.id !== "p2");
    await assentar();
    expect(barra()).toBeNull();
    expect(document.activeElement).toBe(botaoDaLinha("p3"));
  });
});

describe("foco, Esc e Tab", () => {
  it("o foco entra no Fechar e volta ao botão da linha com o X, o Esc e o clique no fundo", async () => {
    await montarPagina();
    await abrirGrupos();
    const maneiras: Array<[string, () => void]> = [
      ["X", () => $<HTMLButtonElement>("#btn-painel-fechar")!.click()],
      ["Esc", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))],
      ["fundo", () => $("#processo-painel-overlay")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))],
    ];
    for (const [nome, fechar] of maneiras) {
      (document.activeElement as HTMLElement | null)?.blur();
      await clicar("#btn-linha-processo-p2");
      expect(document.activeElement?.id, nome).toBe("btn-painel-fechar");
      fechar();
      await assentar();
      expect(barra(), nome).toBeNull();
      expect(document.activeElement, nome).toBe(botaoDaLinha("p2"));
    }
  });

  it("Tab fica preso: do último volta ao primeiro e Shift+Tab do primeiro vai ao último", async () => {
    estado.user = { role: "operacional", permissoes: { processos: "ver" } };
    await montarPagina();
    await abrirLinha("p1");
    const fechar = $<HTMLButtonElement>("#btn-painel-fechar")!;
    for (const shiftKey of [false, true]) {
      const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      fechar.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(fechar);
    }
  });

  it("foco perdido no <body> (depois de uma confirmação): o Tab volta para dentro da barra", async () => {
    await montarPagina();
    await abrirLinha("p1");
    await clicar("#btn-painel-excluir");
    await confirmarModal("Cancelar");
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(barra()!.contains(document.activeElement)).toBe(true);
  });

  it("com um modal por cima, o Tab no <body> é do modal; sem a barra, o ouvinte sai junto", async () => {
    await montarPagina();
    await abrirLinha("p1");
    await clicar("#btn-painel-excluir");
    (document.activeElement as HTMLElement | null)?.blur();
    const comModal = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.body.dispatchEvent(comModal);
    expect(comModal.defaultPrevented).toBe(false);
    await confirmarModal("Cancelar");
    await fecharPeloX();
    (document.activeElement as HTMLElement | null)?.blur();
    const semBarra = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.body.dispatchEvent(semBarra);
    expect(semBarra.defaultPrevented).toBe(false);
  });
});

describe("clique duplo", () => {
  const noFundo = (tipo: "click" | "mousedown", detail: number): MouseEvent => {
    const ev = new MouseEvent(tipo, { bubbles: true, cancelable: true, detail });
    $("#processo-painel-overlay")!.dispatchEvent(ev);
    return ev;
  };

  // Estes casos rodam PASSADA a janela de 600 ms da abertura: no fundo, a regra do clique repetido vale sempre (sem isso,
  // a proteção de dentro da barra, que só vale logo depois de abrir, esconderia a falta da regra do fundo).
  let relogio: ReturnType<typeof vi.spyOn> | null = null;
  async function abrirHaTempo(id: string): Promise<void> {
    const inicio = Date.now();
    const agora = vi.spyOn(Date, "now").mockReturnValue(inicio);
    await abrirLinha(id);
    agora.mockReturnValue(inicio + 5_000);
    relogio = agora;
  }
  afterEach(() => relogio?.mockRestore());

  it("o 2º (e o 3º) clique no fundo NÃO fecha a barra; o clique simples fecha", async () => {
    await montarPagina();
    await abrirHaTempo("p1");
    noFundo("click", 2);
    noFundo("click", 3);
    await assentar();
    expect(barra()).not.toBeNull();
    noFundo("click", 1);
    await assentar();
    expect(barra()).toBeNull();
  });

  it("o mousedown no fundo não tira o foco de dentro da barra (preventDefault); dentro dela o mousedown é o normal", async () => {
    await montarPagina();
    await abrirHaTempo("p1");
    expect(noFundo("mousedown", 2).defaultPrevented).toBe(true);
    const dentro = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    $("#painel-titulo")!.dispatchEvent(dentro);
    expect(dentro.defaultPrevented).toBe(false);
  });
});

describe("o 2º clique que cai DENTRO da barra (tela cheia, ou na parte direita da linha)", () => {
  const evento = (seletor: string, tipo: "click" | "mousedown", detail: number): MouseEvent => {
    const ev = new MouseEvent(tipo, { bubbles: true, cancelable: true, detail });
    $(seletor)!.dispatchEvent(ev);
    return ev;
  };

  it("logo depois de abrir, não aciona nada (nem o Fechar nem o Editar) e não tira o foco", async () => {
    await montarPagina();
    await abrirLinha("p1");
    expect(evento("#painel-titulo", "mousedown", 2).defaultPrevented).toBe(true);
    evento("#btn-painel-fechar", "click", 2);
    evento("#btn-painel-editar", "click", 2);
    await assentar();
    expect(barra()).not.toBeNull();
    expect($("#processo-form")).toBeNull();
    // o clique simples nos mesmos botões continua valendo na hora
    evento("#btn-painel-fechar", "click", 1);
    await assentar();
    expect(barra()).toBeNull();
  });

  it("passados 600 ms, o clique duplo dentro da barra é o normal (dá para selecionar texto e usar os botões)", async () => {
    await montarPagina();
    const inicio = Date.now();
    const relogio = vi.spyOn(Date, "now").mockReturnValue(inicio);
    await abrirLinha("p1");
    relogio.mockReturnValue(inicio + 601);
    expect(evento("#painel-titulo", "mousedown", 2).defaultPrevented).toBe(false);
    evento("#btn-painel-fechar", "click", 2);
    await assentar();
    expect(barra()).toBeNull();
    relogio.mockRestore();
  });
});

describe("funções puras do retorno de foco", () => {
  const raiz = (ids: string[], comBusca = true) => {
    const div = document.createElement("div");
    div.innerHTML =
      (comBusca ? '<input id="processo-search">' : "") + ids.map((id) => `<button data-linha-processo="${id}">${id}</button>`).join("");
    return div;
  };

  it("ordem: o próprio, os de baixo (do mais perto ao mais longe) e os de cima (idem)", () => {
    expect(ordemDeRetornoNaLista("c", raiz(["a", "b", "c", "d", "e"]))).toEqual(["c", "d", "e", "b", "a"]);
    expect(ordemDeRetornoNaLista("a", raiz(["a", "b"]))).toEqual(["a", "b"]);
    expect(ordemDeRetornoNaLista("x", raiz(["a", "b"]))).toEqual([]); // sem linha na tela (Kanban)
  });

  it("alvo: o primeiro da ordem que ainda existe; sem nenhum, a busca; sem busca, null", () => {
    const ordem = ["c", "d", "e", "b", "a"];
    expect(alvoDeRetornoNaLista(ordem, raiz(["a", "b", "c"]))!.textContent).toBe("c");
    expect(alvoDeRetornoNaLista(ordem, raiz(["a", "b", "e"]))!.textContent).toBe("e");
    expect(alvoDeRetornoNaLista(ordem, raiz(["a", "b"]))!.textContent).toBe("b");
    expect(alvoDeRetornoNaLista(ordem, raiz([]))!.id).toBe("processo-search");
    expect(alvoDeRetornoNaLista(ordem, raiz([], false))).toBeNull();
  });
});

describe("aba Entregues na página: o nome abre a barra", () => {
  async function irParaEntregues(): Promise<void> {
    await clicar("#tab-entregues");
  }

  it("abre a barra daquele entregue, marca a linha e devolve o foco ao botão do nome", async () => {
    await montarPagina();
    await irParaEntregues();
    await clicar("#btn-toggle-entregue-e2");
    expect(barra()!.id).toBe("processo-painel-e2");
    expect([...document.querySelectorAll("[data-selecionada='true']")].map((n) => n.id)).toEqual(["processo-delivered-e2"]);
    await fecharPeloX();
    expect(document.activeElement).toBe($("#btn-toggle-entregue-e2"));
  });

  it.each(CARGOS_QUE_LEEM)("%s: nos Entregues a barra também vem em somente leitura", async (_nome, user, consultor) => {
    estado.user = user;
    estado.consultorNome = consultor;
    await montarPagina();
    await irParaEntregues();
    await clicar("#btn-toggle-entregue-e1");
    expect(controlesDaBarra()).toEqual(["btn-painel-fechar"]);
    await fecharPeloX();
    expect([...$("#processo-delivered-list")!.querySelectorAll("button")].map((b) => b.id)).toEqual([
      "btn-toggle-entregue-e1",
      "btn-toggle-entregue-e2",
    ]);
  });

  it("mover um entregue para outro status pela barra: sai da aba e o foco vai para o entregue vizinho", async () => {
    await montarPagina();
    await irParaEntregues();
    await clicar("#btn-toggle-entregue-e1");
    await moverPelaBarra("e1", "liberado");
    await confirmarModal("Mover");
    expect(estado.mover).toHaveBeenCalledWith("e1", "liberado", "v-e1");
    expect($("#processo-delivered-e1")).toBeNull();
    await fecharPeloX();
    expect(document.activeElement).toBe($("#btn-toggle-entregue-e2"));
  });

  it("excluir o único entregue pela barra: o foco vai para a busca", async () => {
    await montarPagina([LOTE[0]!, LOTE[3]!]);
    await irParaEntregues();
    await clicar("#btn-toggle-entregue-e1");
    await clicar("#btn-painel-excluir");
    await confirmarModal("Sim, excluir");
    expect(document.activeElement).toBe($("#processo-search"));
  });
});

describe("busca na página: abre os grupos, nenhum processo", () => {
  async function buscar(termo: string): Promise<void> {
    const input = $<HTMLInputElement>("#processo-search")!;
    input.value = termo;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await assentar();
  }

  it.each(["Bia", "2026-2", "Dois"])("'%s' (um resultado): o grupo abre e a barra NÃO", async (termo) => {
    await montarPagina();
    expect(document.querySelector("[id^='processo-row-']")).toBeNull(); // tudo recolhido
    await buscar(termo);
    expect([...document.querySelectorAll("[id^='processo-row-']")].map((n) => n.id)).toEqual(["processo-row-p2"]);
    expect(barra()).toBeNull();
    expect(document.querySelector("[id^='processo-detail-']")).toBeNull();
    await buscar("");
    expect(document.querySelector("[id^='processo-row-']")).toBeNull();
  });

  it("nos Entregues, buscar também não abre nada; a linha achada abre a barra no clique", async () => {
    await montarPagina();
    await buscar("Eva");
    await clicar("#tab-entregues");
    expect(barra()).toBeNull();
    await clicar("#btn-toggle-entregue-e2");
    expect(barra()!.id).toBe("processo-painel-e2");
    await fecharPeloX();
    expect($<HTMLInputElement>("#processo-search")!.value).toBe("Eva");
  });
});

describe("?processo=<id> na Lista (sino e notificações)", () => {
  async function irPara(id: string): Promise<void> {
    estado.rota.query = { processo: id };
    await assentar();
  }

  it("com a página já aberta: expande o grupo, destaca a linha, ABRE a barra e tira o parâmetro da URL", async () => {
    await montarPagina();
    await irPara("p2");
    expect(barra()!.id).toBe("processo-painel-p2");
    expect($("#processo-row-p2")!.className).toContain("bg-accent-dark/10");
    expect(estado.replaces).toEqual([{}]);
    expect(estado.rota.query).toEqual({});
  });

  it("chegando pela URL (ao montar): idem; ao fechar, o foco vai para o botão da linha (não havia clique)", async () => {
    estado.rota.query = { processo: "p3" };
    await montarPagina();
    expect(barra()!.id).toBe("processo-painel-p3");
    await fecharPeloX();
    expect(document.activeElement).toBe(botaoDaLinha("p3"));
  });

  it("de um entregue: troca para a aba Entregues e abre a barra", async () => {
    await montarPagina();
    await irPara("e2");
    expect(barra()!.id).toBe("processo-painel-e2");
    await fecharPeloX();
    expect(document.activeElement).toBe($("#btn-toggle-entregue-e2"));
  });

  it("filtros e busca que escondem o processo são limpos, como antes", async () => {
    await montarPagina();
    const input = $<HTMLInputElement>("#processo-search")!;
    input.value = "Ana";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await assentar();
    await irPara("p3");
    expect(input.value).toBe("");
    expect(barra()!.id).toBe("processo-painel-p3");
  });

  it("o mesmo id de novo, depois de fechar, abre de novo", async () => {
    await montarPagina();
    await irPara("p1");
    await fecharPeloX();
    await irPara("p1");
    expect(barra()!.id).toBe("processo-painel-p1");
  });

  it("outro id com a barra aberta: troca o conteúdo, uma barra só, e o foco fica DENTRO dela", async () => {
    await montarPagina();
    await irPara("p1");
    await irPara("p3");
    expect(barras()).toBe(1);
    expect(barra()!.id).toBe("processo-painel-p3");
    expect(document.activeElement?.id).toBe("btn-painel-fechar");
    await fecharPeloX();
    expect(document.activeElement).toBe(botaoDaLinha("p3"));
  });

  it.each(CARGOS_QUE_LEEM)("%s: o link abre a barra em somente leitura", async (_nome, user, consultor) => {
    estado.user = user;
    estado.consultorNome = consultor;
    await montarPagina();
    await irPara("p2");
    expect(barra()!.id).toBe("processo-painel-p2");
    expect(controlesDaBarra()).toEqual(["btn-painel-fechar"]);
  });

  it("id que não existe (ou fora do escopo): avisa, não abre nada e limpa a URL", async () => {
    await montarPagina();
    await irPara("nao-existe");
    expect(barra()).toBeNull();
    expect(estado.toasts).toContain("Processo não encontrado.");
    expect(estado.rota.query).toEqual({});
  });
});
