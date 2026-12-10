// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h } from "vue";
import type { Processo } from "#shared/types/processo";
import ProcessoKanbanCardCancelado from "../../app/components/processos/ProcessoKanbanCardCancelado.vue";
import { linhasInfoKanban, linhasInfoKanbanCancelado } from "../../app/utils/processoKanbanInfo";
import { DICA_COLUNA_CANCELADO, rotuloDaColunaDoQuadro, textoVazioDaColuna } from "../../app/utils/processoKanbanCancelado";

// Card do processo CANCELADO na 6ª coluna do Kanban (Etapa 7). Componente real no happy-dom; dados fictícios (TESTE).
// O texto dele (Cancelado em DD/MM, motivo) segue o dia de BRASÍLIA: estes testes passam com TZ=UTC, America/Sao_Paulo e Pacific/Honolulu.

function proc(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `TESTE Paciente ${id}`,
    numeroRemessa: 1,
    pasta: "2026 - 100",
    numeroPo: "PO26-10-0471",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    fornecedor: "Beldimed - Bélgica",
    despachante: "Andreza Faconi",
    companhiaAerea: "DHL",
    numeroAwb: "957-12345678",
    medicamentos: [{ nome: "PEMBROLIZUMABE", dosagem: "100 mg", quantidade: "4 cx" }],
    status: "em_transito",
    statusPagamento: "pago",
    pendencias: ["Enviar laudo", "Pagar boleto"],
    datas: { previsaoEntrega: "20/12" },
    atualizacoes: [],
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: "v1",
    cancelamento: { em: "2026-12-05T15:00:00.000Z", motivo: "Paciente desistiu do tratamento", por: "Cris" },
    ...extra,
  } as Processo;
}

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];
function card(p: Processo, props: Record<string, unknown> = {}, onAbrir: (p: Processo) => void = () => {}): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(defineComponent({ setup: () => () => h(ProcessoKanbanCardCancelado, { processo: p, onAbrir, ...props }) }));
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

describe("os bloquinhos do cancelado: só Responsável e Consultor", () => {
  it("mostra só a linha 'pessoas', com Responsável (prioritário) e depois Consultor", () => {
    const linhas = linhasInfoKanbanCancelado(proc("a"));
    expect(linhas.map((l) => l.chave)).toEqual(["pessoas"]);
    expect(linhas[0]!.celulas.map((c) => c.chave)).toEqual(["responsavel", "consultor"]);
    expect(linhas[0]!.celulas[0]).toMatchObject({ texto: "Bruno", prioritaria: true });
    expect(linhas[0]!.celulas[1]).toMatchObject({ texto: "Dani" });
  });

  it("o card normal, com os mesmos dados, mostra MAIS (pendências, fornecedor, despachante, aérea) — o cancelado não", () => {
    const normal = linhasInfoKanban(proc("a", { cancelamento: undefined }));
    expect(normal.map((l) => l.chave)).toEqual(["pessoas", "origem", "aereo"]);
    expect(normal[0]!.celulas.map((c) => c.chave)).toEqual(["responsavel", "consultor", "pendencias"]);
    expect(linhasInfoKanbanCancelado(proc("a")).flatMap((l) => l.celulas.map((c) => c.chave))).not.toContain("pendencias");
  });

  it("célula vazia não existe; sem nenhuma, nenhuma linha", () => {
    expect(linhasInfoKanbanCancelado(proc("a", { responsavelOperacional: "  " })).flatMap((l) => l.celulas.map((c) => c.chave))).toEqual(["consultor"]);
    expect(linhasInfoKanbanCancelado(proc("a", { responsavelOperacional: "", consultor: "" }))).toEqual([]);
  });
});

describe("textos da coluna Cancelado", () => {
  it("dica, estado vazio e nome para leitor de tela", () => {
    expect(DICA_COLUNA_CANCELADO).toBe("Cancele e reative pela barra do processo");
    expect(textoVazioDaColuna("cancelado")).toBe("Nenhum processo cancelado.");
    expect(textoVazioDaColuna("em_transito")).toBe("Nenhum processo");
    expect(rotuloDaColunaDoQuadro("Cancelado", 0)).toBe("Cancelado, 0 processos");
    expect(rotuloDaColunaDoQuadro("Cancelado", 1)).toBe("Cancelado, 1 processo");
    expect(rotuloDaColunaDoQuadro("Cancelado", 12)).toBe("Cancelado, 12 processos");
  });
});

describe("ProcessoKanbanCardCancelado: conteúdo", () => {
  it("com motivo: Pasta · PO, etiqueta Cancelado, paciente, medicamento, 'Cancelado em DD/MM', motivo e os dois bloquinhos", () => {
    const el = card(proc("a"));
    expect(texto(el.querySelector("#card-pasta-po-a"))).toBe("2026 - 100 · PO26-10-0471");
    expect(texto(el.querySelector("#card-cancelado-etiqueta-a"))).toBe("Cancelado");
    expect(texto(el.querySelector("#card-paciente-a"))).toBe("TESTE Paciente a");
    expect(texto(el.querySelector("#card-medicamento-a"))).toContain("PEMBROLIZUMABE");
    expect(texto(el.querySelector("#card-cancelado-em-a"))).toBe("Cancelado em 05/12");
    expect(texto(el.querySelector("#card-cancelado-motivo-a"))).toBe("Motivo: Paciente desistiu do tratamento");
    expect(texto(el.querySelector("#card-responsavel-a"))).toBe("Responsável: Bruno");
    expect(texto(el.querySelector("#card-consultor-a"))).toBe("Consultor: Dani");
  });

  it("sem motivo: nenhuma linha de motivo", () => {
    const el = card(proc("a", { cancelamento: { em: "2026-12-05T15:00:00.000Z" } }));
    expect(el.querySelector("#card-cancelado-motivo-a")).toBeNull();
    expect(texto(el.querySelector("#card-cancelado-em-a"))).toBe("Cancelado em 05/12");
    expect(texto(el)).not.toContain("Motivo");
  });

  it("motivo só com espaços conta como sem motivo", () => {
    const el = card(proc("a", { cancelamento: { em: "2026-12-05T15:00:00.000Z", motivo: "   " } }));
    expect(el.querySelector("#card-cancelado-motivo-a")).toBeNull();
  });

  it("motivo longo: até 2 linhas na tela (line-clamp-2) e o texto inteiro no title e no DOM", () => {
    const longo = "Paciente desistiu do tratamento porque o médico trocou o medicamento e a família decidiu seguir por outro caminho. ".repeat(2).trim();
    const el = card(proc("a", { cancelamento: { em: "2026-12-05T15:00:00.000Z", motivo: longo } }));
    const m = el.querySelector<HTMLElement>("#card-cancelado-motivo-a")!;
    expect(m.className).toContain("line-clamp-2");
    expect(m.getAttribute("title")).toBe(longo);
    expect(texto(m)).toBe(`Motivo: ${longo}`);
  });

  it("paciente e medicamento: até 2 linhas cada", () => {
    const el = card(proc("a"));
    expect(el.querySelector("#card-paciente-a")!.className).toContain("line-clamp-2");
    expect(el.querySelector("#card-medicamento-a")!.className).toContain("line-clamp-2");
  });

  it("a etiqueta Cancelado ocupa o lugar do Pago/Pendente: nada de pagamento, mesmo com valor", () => {
    for (const statusPagamento of ["pago", "pendente"] as const) {
      const el = card(proc("a", { statusPagamento }));
      expect(el.querySelector("#card-pagamento-a")).toBeNull();
      expect(texto(el)).not.toMatch(/\b(Pago|Pendente)\b/);
      expect(texto(el.querySelector("#card-cancelado-etiqueta-a"))).toBe("Cancelado");
    }
  });

  it("nada de fornecedor, despachante, previsão, Cia. aérea, AWB nem pendências no card", () => {
    const el = card(proc("a"));
    for (const id of ["fornecedor", "despachante", "aereo", "previsao", "pendencias"]) expect(el.querySelector(`#card-${id}-a`)).toBeNull();
    const t = texto(el);
    for (const proibido of ["Beldimed", "Andreza", "DHL", "957-12345678", "20/12", "Pendências", "Fornecedor", "Despachante"]) {
      expect(t, proibido).not.toContain(proibido);
    }
    expect(el.querySelectorAll("#card-info-a > span")).toHaveLength(1);
  });

  it("sem pasta e sem PO: a linha de cima continua com a altura de uma linha e a etiqueta no lugar", () => {
    const el = card(proc("a", { pasta: "", numeroPo: "" }));
    expect(texto(el.querySelector("#card-pasta-po-a"))).toBe("");
    expect(el.querySelector("#card-pasta-po-a")!.className).toContain("min-h-lh");
    expect(texto(el.querySelector("#card-cancelado-etiqueta-a"))).toBe("Cancelado");
  });

  it("'Cancelado em' é o dia de Brasília: 22h30 de Brasília (já amanhã em UTC) continua no mesmo dia", () => {
    const el = card(proc("a", { cancelamento: { em: "2026-12-10T01:30:00.000Z" } }));
    expect(texto(el.querySelector("#card-cancelado-em-a"))).toBe("Cancelado em 09/12");
  });

  it("sem data de cancelamento legível, o texto é só 'Cancelado' (nunca 'Invalid')", () => {
    const el = card(proc("a", { cancelamento: { em: "ontem" } }));
    expect(texto(el.querySelector("#card-cancelado-em-a"))).toBe("Cancelado");
  });
});

describe("ProcessoKanbanCardCancelado: aparência (sem vermelho, sem riscado, sem opacidade)", () => {
  it("fundo #eef2f1 com borda TRACEJADA; etiqueta #44585f sobre #e0e7e5; textos de apoio #4c6069", () => {
    const el = card(proc("a"));
    const art = el.querySelector("article")!;
    expect(art.className).toContain("bg-[#eef2f1]");
    expect(art.className).toContain("border-dashed");
    expect(art.className).not.toContain("border-solid");
    expect(art.className).toContain("rounded-lg");
    const etiqueta = el.querySelector("#card-cancelado-etiqueta-a")!.className;
    expect(etiqueta).toContain("bg-[#e0e7e5]");
    expect(etiqueta).toContain("text-[#44585f]");
    expect(el.querySelector("#card-pasta-po-a")!.className).toContain("text-[#4c6069]");
    expect(el.querySelector("#card-cancelado-motivo-a")!.className).toContain("text-ink-soft"); // ink-soft = #4c6069
  });

  it("paciente e medicamento em cor normal (ink e ink-soft), sem riscado", () => {
    const el = card(proc("a"));
    expect(el.querySelector("#card-paciente-a")!.className).toContain("text-ink");
    expect(el.querySelector("#card-paciente-a")!.className).not.toContain("line-through");
    expect(el.querySelector("#card-medicamento-a")!.className).toContain("text-ink-soft");
    expect(el.querySelector("article")!.innerHTML).not.toContain("line-through");
  });

  it("nenhum vermelho (danger/red), nenhuma opacidade reduzida, nenhuma sombra", () => {
    const html = card(proc("a")).querySelector("article")!.outerHTML;
    expect(html).not.toMatch(/danger|red-|rose-|orange-|opacity-|\bshadow/);
    expect(html).not.toContain("pointer-events-none"); // o card segue clicável (opacity-60/pointer-events-none são do 'movendo')
    // Nenhuma cor hexadecimal "avermelhada" (vermelho bem acima do verde e do azul): só os cinzas-ardósia do projeto.
    const cores = [...html.matchAll(/#([0-9a-fA-F]{6})\b/g)].map((m) => m[1]!);
    expect(cores.length).toBeGreaterThan(3);
    for (const c of cores) {
      const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(c.slice(i, i + 2), 16)) as [number, number, number];
      expect(r - g > 40 && r - b > 40, `#${c} parece vermelho`).toBe(false);
    }
  });

  it("em destaque (chegou por ?processo=): borda sólida accent-dark, sem o tracejado", () => {
    const art = card(proc("a"), { destaque: true }).querySelector("article")!;
    expect(art.className).toContain("border-accent-dark");
    expect(art.className).toContain("outline-accent-dark");
    expect(art.className).not.toContain("border-dashed");
  });
});

describe("ProcessoKanbanCardCancelado: teclado, foco e acessibilidade", () => {
  it("o <article> inteiro é o controle: role=button, tabindex=0, aria-haspopup, mesmos ids do card normal, nenhum <button> dentro", () => {
    const el = card(proc("a"));
    const art = el.querySelector<HTMLElement>("article#processo-card-a")!;
    expect(art.getAttribute("data-testid")).toBe("processo-card-a");
    expect(art.hasAttribute("data-kanban-card")).toBe(true);
    expect(art.getAttribute("role")).toBe("button");
    expect(art.getAttribute("tabindex")).toBe("0");
    expect(art.getAttribute("aria-haspopup")).toBe("dialog");
    expect(art.querySelectorAll("button")).toHaveLength(0);
    expect(art.className).toContain("focus-visible:outline-2");
    expect(art.className).toContain("focus-visible:outline-accent-dark");
    expect(art.className).toContain("min-h-11"); // alvo de toque >= 44px
    expect(art.className).toContain("cursor-pointer");
  });

  it("clique, Enter e Espaço abrem a barra (Espaço não rola a página); outras teclas e teclas vindas de dentro, não", () => {
    const abrir = vi.fn();
    const el = card(proc("a"), {}, abrir);
    const art = el.querySelector<HTMLElement>("article")!;
    art.click();
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(abrir).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }));

    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    art.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    const espaco = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    art.dispatchEvent(espaco);
    expect(espaco.defaultPrevented).toBe(true);
    expect(abrir).toHaveBeenCalledTimes(3);

    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    art.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    el.querySelector("#card-paciente-a")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(abrir).toHaveBeenCalledTimes(3);
  });

  it("o nome acessível (vindo do conteúdo) tem o nome, 'Cancelado em DD/MM' e o motivo, e não é trocado por um aria-label", () => {
    const art = card(proc("a")).querySelector("article")!;
    expect(art.hasAttribute("aria-label")).toBe(false);
    expect(art.hasAttribute("aria-labelledby")).toBe(false);
    const t = texto(art);
    expect(t).toContain("TESTE Paciente a");
    expect(t).toContain("Cancelado em 05/12");
    expect(t).toContain("Motivo: Paciente desistiu do tratamento");
    expect(t).toContain("Responsável: Bruno");
    expect(t).toContain("Consultor: Dani");
  });

  it("os rótulos dos bloquinhos são só para leitor de tela (sr-only) e os ícones são decorativos", () => {
    const el = card(proc("a"));
    for (const id of ["responsavel", "consultor"]) {
      const celula = el.querySelector(`#card-${id}-a`)!;
      expect(celula.querySelector(".sr-only")).not.toBeNull();
      expect(celula.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("ProcessoKanbanCardCancelado: não arrasta", () => {
  it("nunca é draggable, mesmo com mouse; o início de um arrasto nativo é cancelado", () => {
    const el = card(proc("a"));
    const art = el.querySelector<HTMLElement>("article")!;
    expect(art.hasAttribute("draggable")).toBe(false);
    const ev = new Event("dragstart", { bubbles: true, cancelable: true });
    art.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
