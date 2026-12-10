// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import type { Processo, StatusProcesso } from "#shared/types/processo";
import ProcessoKanban from "../../app/components/processos/ProcessoKanban.vue";
import { alvoDeMovimentoValido, COLUNAS_KANBAN } from "../../app/utils/processoKanban";
import { COLUNAS_DO_QUADRO } from "../../app/utils/processoKanbanCancelado";

// 6ª coluna do Kanban, "Cancelado" (Etapa 7): o QUADRO real no happy-dom. Dados fictícios (TESTE).

function proc(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `TESTE Paciente ${id}`,
    numeroRemessa: 1,
    pasta: `2026 - ${id.replace(/\D/g, "") || "1"}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    medicamentos: [{ nome: "DROGA", dosagem: "10MG", laboratorio: "", brand: "" }],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}
const canc = (dia: number, motivo?: string) => ({ em: `2026-12-${String(dia).padStart(2, "0")}T15:00:00.000Z`, ...(motivo ? { motivo } : {}) });

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];
function quadro(processos: Processo[], props: Record<string, unknown> = {}): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(defineComponent({ setup: () => () => h(ProcessoKanban, { processos, ...props }) }));
  app.mount(el);
  montados.push({ unmount: () => app.unmount(), el });
  return el;
}
afterEach(() => {
  while (montados.length) {
    const m = montados.pop()!;
    m.unmount();
    m.el.remove();
  }
  vi.restoreAllMocks();
});
const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const colunas = (el: HTMLElement) => [...el.querySelectorAll("section[id^='kanban-coluna-']")].map((s) => s.id.replace("kanban-coluna-", ""));
const cardsDe = (el: HTMLElement, id: string) => [...el.querySelectorAll(`#kanban-coluna-${id} article`)].map((a) => a.id.replace("processo-card-", ""));

const LOTE = [
  proc("i1", { status: "em_transito" }),
  proc("i2", { status: "entregue", datas: { dataEntrega: "2026-11-20" } }),
  proc("c1", { status: "desembaraco", cancelamento: canc(5, "Paciente desistiu") }),
  proc("c2", { status: "entregue", cancelamento: canc(9) }),
  proc("c3", { status: "em_transito", cancelamento: canc(1, "Erro de cadastro") }),
  proc("n1", { compra: "nacional", status: "elaboracao_fornecedores" }),
  proc("n2", { compra: "nacional", status: "em_transito", cancelamento: canc(10, "Sem estoque") }),
];

describe("as 6 colunas do quadro", () => {
  it("as 5 do fluxo, na ordem, e Cancelado SEMPRE a última", () => {
    expect(colunas(quadro(LOTE))).toEqual(["na-origem", "em-transito", "desembaraco", "liberado", "entregue", "cancelado"]);
  });

  it("Cancelado aparece mesmo sem nenhum cancelado (e sem nenhum processo): vazia, com a frase 'Nenhum processo cancelado.' e (0)", () => {
    for (const lote of [[proc("i1")], []]) {
      const el = quadro(lote);
      expect(colunas(el)).toContain("cancelado");
      expect(texto(el.querySelector("#kanban-contador-cancelado"))).toBe("0");
      expect(texto(el.querySelector("#kanban-vazio-cancelado"))).toBe("Nenhum processo cancelado.");
      expect(el.querySelector("#kanban-coluna-cancelado")!.getAttribute("aria-label")).toBe("Cancelado, 0 processos");
      // as outras continuam com a frase de sempre
      expect(texto(el.querySelector("#kanban-vazio-liberado"))).toBe("Nenhum processo");
    }
  });

  it("a frase de vazio some quando há cancelado", () => {
    const el = quadro(LOTE);
    expect(el.querySelector("#kanban-vazio-cancelado")).toBeNull();
  });

  it("os cancelados ficam SÓ na 6ª coluna (qualquer status guardado), do cancelado há menos tempo para o mais antigo", () => {
    const el = quadro(LOTE);
    expect(cardsDe(el, "cancelado")).toEqual(["c2", "c1", "c3"]);
    expect(cardsDe(el, "na-origem")).toEqual([]);
    expect(cardsDe(el, "em-transito")).toEqual(["i1"]);
    expect(cardsDe(el, "desembaraco")).toEqual([]); // o c1 tem status Desembaraço guardado, mas está cancelado
    expect(cardsDe(el, "entregue")).toEqual(["i2"]);
  });

  it("Nacional (cancelado ou não) nunca aparece no quadro", () => {
    const el = quadro(LOTE);
    expect(el.querySelector("#processo-card-n1")).toBeNull();
    expect(el.querySelector("#processo-card-n2")).toBeNull();
  });

  it("contagem conservada: a soma dos contadores = os cards na tela = os processos de Importação", () => {
    const el = quadro(LOTE);
    const soma = [...el.querySelectorAll("[id^='kanban-contador-']")].reduce((a, c) => a + Number(c.textContent), 0);
    expect(soma).toBe(5);
    expect(el.querySelectorAll("article")).toHaveLength(5);
    expect(texto(el.querySelector("#kanban-contador-cancelado"))).toBe("3");
    expect(el.querySelector("#kanban-coluna-cancelado")!.getAttribute("aria-label")).toBe("Cancelado, 3 processos");
  });

  it("com um só cancelado, o nome da coluna diz '1 processo'", () => {
    expect(quadro([proc("c1", { cancelamento: canc(5) })]).querySelector("#kanban-coluna-cancelado")!.getAttribute("aria-label")).toBe("Cancelado, 1 processo");
  });

  it("as 5 colunas do fluxo ficam como sempre: mesmos ids, rótulos, contadores e ordem, com ou sem cancelados", () => {
    const sem = quadro(LOTE.filter((p) => !p.cancelamento && p.compra !== "nacional"));
    const com = quadro(LOTE);
    for (const c of COLUNAS_KANBAN) {
      expect(cardsDe(com, c.id), c.id).toEqual(cardsDe(sem, c.id));
      expect(texto(com.querySelector(`#kanban-contador-${c.id}`))).toBe(texto(sem.querySelector(`#kanban-contador-${c.id}`)));
      expect(com.querySelector(`#kanban-coluna-${c.id}`)!.getAttribute("aria-label")).toBe(sem.querySelector(`#kanban-coluna-${c.id}`)!.getAttribute("aria-label"));
      expect(com.querySelector(`#kanban-cabecalho-${c.id}`)!.className).toBe(sem.querySelector(`#kanban-cabecalho-${c.id}`)!.className);
    }
    expect(COLUNAS_DO_QUADRO.slice(0, 5).map((c) => c.id)).toEqual(COLUNAS_KANBAN.map((c) => c.id));
  });
});

describe("cabeçalho da coluna Cancelado", () => {
  const cab = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`#kanban-cabecalho-${id}`)!;

  it("mesmo formato e altura das outras (faixa de 40px, ícone + título à esquerda, (N) à direita), em cinza-ardósia #4c6069 com texto branco", () => {
    const el = quadro(LOTE);
    const c = cab(el, "cancelado");
    for (const classe of ["bg-[#4c6069]", "text-white", "rounded-lg", "h-10", "px-3", "font-display", "text-[13.5px]", "font-medium", "w-full", "justify-between", "shrink-0"]) {
      expect(c.className, classe).toContain(classe);
    }
    expect(c.className).not.toContain("bg-accent-dark"); // não é a cor das outras
    expect(texto(c.querySelector("#kanban-titulo-cancelado"))).toBe("Cancelado");
    const [esquerda, direita] = [...c.children];
    expect(esquerda!.querySelector("svg")).not.toBeNull();
    expect(texto(direita!)).toBe("(3)");
    expect(direita!.className).toContain("tabular-nums");
    expect(c.children).toHaveLength(2);
    // formato idêntico ao das outras: as MESMAS classes, menos a cor de fundo
    const semCor = (cls: string) => cls.split(/\s+/).filter((x) => !x.startsWith("bg-")).sort();
    expect(semCor(c.className)).toEqual(semCor(cab(el, "entregue").className));
  });

  it("sem vermelho e sem opacidade reduzida na faixa", () => {
    const c = cab(quadro(LOTE), "cancelado");
    expect(c.outerHTML).not.toMatch(/danger|red-|rose-|opacity-/);
  });

  it("tem um ícone próprio (círculo cortado), diferente dos 5 das outras colunas", () => {
    const el = quadro(LOTE);
    const caminhos = (id: string) => [...cab(el, id).querySelectorAll("svg path")].map((p) => p.getAttribute("d"));
    const meu = caminhos("cancelado");
    expect(meu.length).toBeGreaterThan(0);
    expect(meu.every(Boolean)).toBe(true);
    for (const c of COLUNAS_KANBAN) expect(caminhos(c.id), c.id).not.toEqual(meu);
    expect(cab(el, "cancelado").querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("dica 'Cancele e reative pela barra do processo': no title do cabeçalho e como descrição acessível da coluna", () => {
    const el = quadro(LOTE);
    expect(cab(el, "cancelado").getAttribute("title")).toBe("Cancele e reative pela barra do processo");
    const coluna = el.querySelector("#kanban-coluna-cancelado")!;
    const dica = el.querySelector(`#${coluna.getAttribute("aria-describedby")}`)!;
    expect(texto(dica)).toBe("Cancele e reative pela barra do processo");
    expect(dica.className).toContain("sr-only");
    // só a coluna nova tem a dica
    for (const c of COLUNAS_KANBAN) {
      expect(cab(el, c.id).hasAttribute("title"), c.id).toBe(false);
      expect(el.querySelector(`#kanban-coluna-${c.id}`)!.hasAttribute("aria-describedby"), c.id).toBe(false);
    }
  });

  it("os cards da coluna são os cancelados (card próprio, tracejado); os das outras, o card de sempre", () => {
    const el = quadro(LOTE);
    for (const id of ["c1", "c2", "c3"]) expect(el.querySelector(`#processo-card-${id}`)!.hasAttribute("data-kanban-card-cancelado"), id).toBe(true);
    for (const id of ["i1", "i2"]) expect(el.querySelector(`#processo-card-${id}`)!.hasAttribute("data-kanban-card-cancelado"), id).toBe(false);
  });
});

describe("cancelado no quadro: clique abre a barra; realce por ?processo=", () => {
  it("clicar no card cancelado emite 'abrir' com o processo; Enter também", () => {
    const abrir = vi.fn();
    const el = quadro(LOTE, { onAbrir: abrir });
    el.querySelector<HTMLElement>("#processo-card-c1")!.click();
    expect(abrir).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));
    el.querySelector("#processo-card-c3")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(abrir).toHaveBeenLastCalledWith(expect.objectContaining({ id: "c3" }));
  });

  it("o card em foco (focoId) é o realçado", () => {
    const el = quadro(LOTE, { focoId: "c1" });
    expect(el.querySelector("#processo-card-c1")!.className).toContain("border-accent-dark");
    expect(el.querySelector("#processo-card-c3")!.className).toContain("border-dashed");
  });
});

describe("celular: 6 painéis com encaixe", () => {
  it("o quadro tem snap horizontal e cada uma das 6 colunas é um painel de ~85vw que encaixa", () => {
    const el = quadro(LOTE);
    const q = el.querySelector("#processo-kanban")!;
    for (const c of ["snap-x", "snap-mandatory", "overflow-x-auto"]) expect(q.className).toContain(c);
    const secoes = [...el.querySelectorAll("section[id^='kanban-coluna-']")];
    expect(secoes).toHaveLength(6);
    for (const s of secoes) {
      for (const c of ["w-[85vw]", "snap-start", "shrink-0", "min-w-[18rem]", "lg:min-w-[19.5rem]", "lg:flex-1"]) expect(s.className, s.id + " " + c).toContain(c);
    }
  });
});

// ── Arrastar e soltar ────────────────────────────────────────────────────────────────────────────────
function fakeDataTransfer() {
  const dados: Record<string, string> = {};
  return { effectAllowed: "", dropEffect: "", setData: (t: string, v: string) => (dados[t] = v), getData: (t: string) => dados[t] ?? "" };
}
function evento(tipo: string, dt: ReturnType<typeof fakeDataTransfer>): Event {
  const ev = new Event(tipo, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "dataTransfer", { value: dt });
  Object.defineProperty(ev, "clientX", { value: 500 });
  return ev;
}
function mockPonteiro(fino: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ matches: q.includes("pointer: fine") ? fino : false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
}

describe("arrastar com a 6ª coluna: nada entra nela nem sai dela", () => {
  beforeEach(() => mockPonteiro(true));

  it("o card cancelado NUNCA é arrastável (mesmo com mouse), enquanto os outros continuam sendo", async () => {
    const el = quadro(LOTE, { onMover: vi.fn() });
    await nextTick();
    expect(el.querySelector("#processo-card-i1")!.getAttribute("draggable")).toBe("true");
    expect(el.querySelector("#processo-card-i2")!.getAttribute("draggable")).toBe("true");
    for (const id of ["c1", "c2", "c3"]) expect(el.querySelector(`#processo-card-${id}`)!.hasAttribute("draggable"), id).toBe(false);
  });

  it("começar a arrastar um cancelado não grava nada: nenhum 'mover', em nenhuma coluna", async () => {
    const mover = vi.fn();
    const el = quadro(LOTE, { onMover: mover });
    await nextTick();
    const dt = fakeDataTransfer();
    const inicio = evento("dragstart", dt);
    el.querySelector("#processo-card-c1")!.dispatchEvent(inicio);
    expect(inicio.defaultPrevented).toBe(true);
    for (const c of COLUNAS_KANBAN) {
      const alvo = el.querySelector(`#kanban-coluna-${c.id}`)!;
      alvo.dispatchEvent(evento("dragenter", dt));
      alvo.dispatchEvent(evento("dragover", dt));
      alvo.dispatchEvent(evento("drop", dt));
    }
    await nextTick();
    expect(mover).not.toHaveBeenCalled();
  });

  it("soltar um card do fluxo na coluna Cancelado não faz nada (sem 'mover'), não destaca a coluna e o navegador recusa a soltura", async () => {
    const mover = vi.fn();
    const el = quadro(LOTE, { onMover: mover });
    await nextTick();
    const dt = fakeDataTransfer();
    el.querySelector("#processo-card-i1")!.dispatchEvent(evento("dragstart", dt));
    const alvo = el.querySelector<HTMLElement>("#kanban-coluna-cancelado")!;
    const entrou = evento("dragenter", dt);
    const sobre = evento("dragover", dt);
    alvo.dispatchEvent(entrou);
    alvo.dispatchEvent(sobre);
    await nextTick();
    // Sem ouvinte de soltura: ninguém cancela o dragenter/dragover, então o navegador mostra "não pode soltar".
    expect(entrou.defaultPrevented).toBe(false);
    expect(sobre.defaultPrevented).toBe(false);
    expect(dt.dropEffect).toBe("");
    expect(alvo.className).not.toContain("outline-accent-dark");
    expect(el.querySelector("#kanban-lista-cancelado")!.className).not.toContain("bg-farm-blue-soft");
    alvo.dispatchEvent(evento("drop", dt));
    await nextTick();
    expect(mover).not.toHaveBeenCalled();
  });

  it("as 5 colunas do fluxo continuam aceitando a soltura e destacando, como antes", async () => {
    const mover = vi.fn();
    const el = quadro(LOTE, { onMover: mover });
    await nextTick();
    const dt = fakeDataTransfer();
    el.querySelector("#processo-card-i1")!.dispatchEvent(evento("dragstart", dt));
    const alvo = el.querySelector<HTMLElement>("#kanban-coluna-liberado")!;
    const sobre = evento("dragover", dt);
    alvo.dispatchEvent(evento("dragenter", dt));
    alvo.dispatchEvent(sobre);
    await nextTick();
    expect(sobre.defaultPrevented).toBe(true);
    expect(dt.dropEffect).toBe("move");
    expect(alvo.className).toContain("outline-accent-dark");
    alvo.dispatchEvent(evento("drop", dt));
    expect(mover).toHaveBeenCalledWith(expect.objectContaining({ id: "i1" }), "liberado");
  });

  it("'cancelado' nunca é um destino válido de mover (a regra do arrastar e do menu 'Mover para…' continua a de sempre)", () => {
    const p = proc("i1");
    expect(alvoDeMovimentoValido(p, "cancelado")).toBe(false);
    expect(alvoDeMovimentoValido(p, "liberado" satisfies StatusProcesso)).toBe(true);
    expect(COLUNAS_KANBAN).toHaveLength(5);
    expect(COLUNAS_KANBAN.map((c) => c.status as string)).not.toContain("cancelado");
    for (const nacional of [true, false]) expect(alvoDeMovimentoValido(proc("x", nacional ? { compra: "nacional" } : {}), "cancelado")).toBe(false);
  });

  it("em toque (sem mouse), nenhum card arrasta, nem os cancelados; a 6ª coluna segue lá", async () => {
    mockPonteiro(false);
    const el = quadro(LOTE, { onMover: vi.fn() });
    await nextTick();
    expect(el.querySelectorAll("[draggable]")).toHaveLength(0);
    expect(el.querySelector("#kanban-coluna-cancelado")).not.toBeNull();
  });
});
