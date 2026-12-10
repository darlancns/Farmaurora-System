// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import ProcessoCanceladoList from "../../app/components/processos/ProcessoCanceladoList.vue";
import {
  colunasCancelado,
  diaDoCancelamento,
  motivoDoCancelamento,
  pastaEPo,
  textoCanceladoEm,
} from "../../app/utils/processoCanceladoLista";
import type { Processo } from "#shared/types/processo";

// Regras puras e o componente da aba "Cancelados" (ProcessoCanceladoList.vue). Dados fictícios (TESTE). As datas passam em
// qualquer fuso da máquina (a data mostrada é a de Brasília): rodar também com TZ=UTC e TZ=Pacific/Honolulu.

function proc(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `TESTE Paciente ${id}`,
    numeroRemessa: 1,
    pasta: "2026 - 10",
    numeroPo: "PO26-10-0471",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    fornecedor: "Beldimed - Bélgica",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx", laboratorio: "", brand: "" }],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: `v-${id}`,
    cancelamento: { em: "2026-12-09T15:00:00.000Z", motivo: "Paciente desistiu" },
    ...extra,
  };
}

describe("diaDoCancelamento / textoCanceladoEm: o dia de Brasília", () => {
  it("meio-dia UTC é o mesmo dia em Brasília", () => {
    expect(diaDoCancelamento({ cancelamento: { em: "2026-12-10T15:00:00.000Z" } })).toBe("10/12");
    expect(textoCanceladoEm({ cancelamento: { em: "2026-12-10T15:00:00.000Z" } })).toBe("Cancelado em 10/12");
  });

  it("01:30 UTC já é o dia SEGUINTE em UTC, mas 22:30 do dia anterior em Brasília: vale o de Brasília", () => {
    expect(diaDoCancelamento({ cancelamento: { em: "2026-12-10T01:30:00.000Z" } })).toBe("09/12");
  });

  it("com fuso escrito no texto (timestamptz do banco) e na virada do ano", () => {
    expect(diaDoCancelamento({ cancelamento: { em: "2027-01-01T02:00:00+00:00" } })).toBe("31/12");
    expect(diaDoCancelamento({ cancelamento: { em: "2026-12-10T21:00:00-03:00" } })).toBe("10/12");
  });

  it("sem data legível: vazio, e o texto fica só 'Cancelado'", () => {
    expect(diaDoCancelamento({})).toBe("");
    expect(diaDoCancelamento({ cancelamento: { em: "ontem" } })).toBe("");
    expect(textoCanceladoEm({ cancelamento: { em: "ontem" } })).toBe("Cancelado");
  });
});

describe("motivoDoCancelamento, pastaEPo e colunasCancelado", () => {
  it("motivo sem espaços nas pontas; sem motivo, vazio (sem traço)", () => {
    expect(motivoDoCancelamento({ cancelamento: { em: "x", motivo: "  Sem estoque  " } })).toBe("Sem estoque");
    expect(motivoDoCancelamento({ cancelamento: { em: "x" } })).toBe("");
    expect(motivoDoCancelamento({})).toBe("");
  });

  it("Pasta · PO só com o que existir; nenhum dos dois, traço", () => {
    expect(pastaEPo({ pasta: "2026 - 10", numeroPo: "PO26-10-0471" })).toBe("2026 - 10 · PO26-10-0471");
    expect(pastaEPo({ pasta: "2026 - 10" })).toBe("2026 - 10");
    expect(pastaEPo({ pasta: "", numeroPo: "PO1" })).toBe("PO1");
    expect(pastaEPo({ pasta: "" })).toBe("—");
  });

  it("as colunas, nesta ordem, com o fornecedor curto e traço no que falta", () => {
    expect(colunasCancelado(proc("a")).map((c) => [c.chave, c.valor])).toEqual([
      ["pastaPo", "2026 - 10 · PO26-10-0471"],
      ["consultor", "Dani"],
      ["responsavel", "Bruno"],
      ["fornecedor", "Beldimed"],
    ]);
    expect(colunasCancelado(proc("b", { responsavelOperacional: undefined, fornecedor: undefined, consultor: "" })).map((c) => c.valor)).toEqual([
      "2026 - 10 · PO26-10-0471",
      "—",
      "—",
      "—",
    ]);
  });
});

// ── O componente ──────────────────────────────────────────────────────────────────────────────────

let app: App | null = null;
let el: HTMLElement | undefined;
const aberturas: string[] = [];

async function montar(processos: Processo[], props: { focoId?: string; selecionadoId?: string } = {}): Promise<void> {
  aberturas.length = 0;
  el = document.createElement("div");
  document.body.appendChild(el);
  app = createApp(
    defineComponent({
      render: () => h(ProcessoCanceladoList, { processos, ...props, onAbrir: (p: Processo) => aberturas.push(p.id) }),
    }),
  );
  app.mount(el);
  await nextTick();
}

afterEach(() => {
  app?.unmount();
  app = null;
  el?.remove();
  document.body.innerHTML = "";
});

const $ = (s: string): HTMLElement | null => document.querySelector<HTMLElement>(s);
const texto = (s: string): string => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("ProcessoCanceladoList", () => {
  it("lista vazia: 'Nenhum processo cancelado.' e sem cabeçalho", async () => {
    await montar([]);
    expect(texto("#processo-cancelado-vazio")).toBe("Nenhum processo cancelado.");
    expect($("#processo-cancelado-cabecalho")).toBeNull();
  });

  it("uma linha por processo, na ordem recebida, com o botão de abrir (data-linha-processo e btn-linha-processo-<id>)", async () => {
    await montar([proc("b"), proc("a")]);
    const linhas = [...document.querySelectorAll<HTMLElement>("[data-linha-processo]")];
    expect(linhas.map((l) => l.getAttribute("data-linha-processo"))).toEqual(["b", "a"]);
    expect(linhas.map((l) => l.id)).toEqual(["btn-linha-processo-b", "btn-linha-processo-a"]);
    expect($("#processo-cancelado-vazio")).toBeNull();
    expect($("#processo-cancelado-b")).not.toBeNull();
  });

  it("o conteúdo da linha: paciente, medicamento, Pasta · PO, consultor, responsável, fornecedor, 'Cancelado em DD/MM' e o motivo", async () => {
    await montar([proc("a")]);
    expect(texto("#cancelado-paciente-a")).toBe("TESTE Paciente a");
    expect(texto("#cancelado-medicamento-a")).toContain("PEMBROLIZUMABE");
    expect(texto("#cancelado-pastaPo-a")).toBe("2026 - 10 · PO26-10-0471");
    expect(texto("#cancelado-consultor-a")).toBe("Dani");
    expect(texto("#cancelado-responsavel-a")).toBe("Bruno");
    expect(texto("#cancelado-fornecedor-a")).toBe("Beldimed");
    expect(texto("#cancelado-data-a")).toBe("09/12");
    expect($("#cancelado-data-a")!.getAttribute("title")).toBe("Cancelado em 09/12");
    expect($("#cancelado-data-a")!.previousElementSibling!.textContent).toBe("Cancelado em");
    expect(texto("#cancelado-motivo-a")).toBe("Paciente desistiu");
  });

  it("motivo longo: o texto completo fica no title (a linha corta com reticências na tela); sem motivo, não há nada", async () => {
    const longo = "Paciente desistiu do tratamento porque o médico trocou o medicamento e a família decidiu seguir outro caminho. ".repeat(2).trim();
    await montar([proc("longo", { cancelamento: { em: "2026-12-09T15:00:00.000Z", motivo: longo } }), proc("sem", { cancelamento: { em: "2026-12-09T15:00:00.000Z" } })]);
    expect($("#cancelado-motivo-longo")!.getAttribute("title")).toBe(longo);
    expect($("#cancelado-motivo-longo")!.className).toContain("truncate");
    expect($("#cancelado-motivo-sem")).toBeNull();
    // As outras informações da linha sem motivo seguem lá.
    expect(texto("#cancelado-data-sem")).toBe("09/12");
  });

  it("etiqueta 'Cancelado' em todas; 'Compra nacional' só no Nacional", async () => {
    await montar([proc("imp"), proc("nac", { compra: "nacional" })]);
    expect(texto("#cancelado-etiqueta-imp")).toBe("Cancelado");
    expect(texto("#cancelado-etiqueta-nac")).toBe("Cancelado");
    expect($("#cancelado-etiqueta-imp")!.hidden).toBe(false);
    expect($("#cancelado-compra-nac")!.hidden).toBe(false);
    expect($("#cancelado-compra-imp")).toBeNull();
    expect(texto("#cancelado-compra-nac")).toBe("Compra nacional");
  });

  it("somente leitura: nenhum botão de editar ou excluir na linha; o único botão é o que abre a barra", async () => {
    await montar([proc("a")]);
    const botoes = [...document.querySelectorAll("button")];
    expect(botoes).toHaveLength(1);
    expect(botoes[0]!.id).toBe("btn-linha-processo-a");
    expect(document.body.textContent).not.toMatch(/editar|excluir|remover/i);
  });

  it("clicar na linha pede para abrir a barra daquele processo (e põe o foco nela antes)", async () => {
    await montar([proc("a"), proc("b")]);
    $("#btn-linha-processo-b")!.click();
    expect(aberturas).toEqual(["b"]);
    expect(document.activeElement).toBe($("#btn-linha-processo-b"));
  });

  it("linha em foco (?processo=) e linha com a barra aberta ficam realçadas; a aberta marca data-selecionada e aria-current", async () => {
    await montar([proc("a"), proc("b"), proc("c")], { focoId: "a", selecionadoId: "b" });
    expect($("#processo-cancelado-a")!.className).toContain("outline-accent-dark");
    expect($("#processo-cancelado-b")!.className).toContain("outline-accent-dark");
    expect($("#processo-cancelado-c")!.className).not.toContain("outline-accent-dark");
    expect($("#processo-cancelado-b")!.dataset.selecionada).toBe("true");
    expect($("#processo-cancelado-a")!.dataset.selecionada).toBeUndefined();
    expect($("#btn-linha-processo-b")!.getAttribute("aria-current")).toBe("true");
    expect($("#btn-linha-processo-a")!.getAttribute("aria-current")).toBeNull();
  });

  it("visual sóbrio: sem vermelho (tokens de perigo) e sem texto riscado", async () => {
    await montar([proc("a", { compra: "nacional" })]);
    const html = $("#processo-cancelado-list")!.outerHTML;
    expect(html).not.toMatch(/danger|red-|line-through|rose-/);
    expect(html).toContain("#e0e7e5");
    expect(html).toContain("#44585f");
  });

  it("alvo de toque: o botão da linha tem altura mínima de 44px (min-h-11)", async () => {
    await montar([proc("a")]);
    expect($("#btn-linha-processo-a")!.className).toContain("min-h-11");
  });
});
