// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import type { Processo } from "#shared/types/processo";
import ProcessoNacionalList from "../../app/components/processos/ProcessoNacionalList.vue";
import { colunasNacional, etiquetaStatusNacional, ordenarListaNacional } from "../../app/utils/processoNacionalLista";
import { STATUS_PROCESSO_META } from "../../app/utils/processoStatus";
import { ATRIBUTO_LINHA_PROCESSO } from "../../app/utils/processoRetornoFoco";

// Aba "Nacional" da Lista: a regra de ordem e das colunas (app/utils/processoNacionalLista.ts) e o componente
// (ProcessoNacionalList.vue) no happy-dom.

const HOJE = new Date("2026-12-02T15:00:00Z");

function nac(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `Paciente ${id}`,
    numeroRemessa: 1,
    pasta: "2026 - 500",
    numeroPo: "PO26-10-0471",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    fornecedor: "Beldimed - Bélgica",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "elaboracao_fornecedores",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "",
    compra: "nacional",
    ...extra,
  };
}

const ids = (lista: Processo[]) => lista.map((p) => p.id);

describe("ordenarListaNacional", () => {
  it("não entregues primeiro, por previsão crescente (sem previsão no fim); depois entregues, do mais recente ao mais antigo", () => {
    const lista = [
      nac("ent-antigo", { status: "entregue", datas: { dataEntrega: "2026-10-01" } }),
      nac("and-sem", { datas: {} }),
      nac("and-dez", { datas: { previsaoEntrega: "20/12/2026" } }),
      nac("ent-sem", { status: "entregue", datas: {} }),
      nac("and-nov", { datas: { previsaoEntrega: "15/11/2026" } }),
      nac("ent-novo", { status: "entregue", datas: { dataEntrega: "2026-11-30" } }),
    ];
    expect(ids(ordenarListaNacional(lista, HOJE))).toEqual(["and-nov", "and-dez", "and-sem", "ent-novo", "ent-antigo", "ent-sem"]);
  });

  it("empates mantêm a ordem do servidor (mesma previsão, mesma entrega, os dois sem data)", () => {
    const lista = [
      nac("a1", { datas: { previsaoEntrega: "10/12/2026" } }),
      nac("e1", { status: "entregue", datas: { dataEntrega: "2026-11-01" } }),
      nac("a2", { datas: { previsaoEntrega: "10/12/2026" } }),
      nac("e2", { status: "entregue", datas: { dataEntrega: "2026-11-01" } }),
      nac("e3", { status: "entregue" }),
      nac("e4", { status: "entregue" }),
    ];
    expect(ids(ordenarListaNacional(lista, HOJE))).toEqual(["a1", "a2", "e1", "e2", "e3", "e4"]);
  });

  it("status herdado da importação (Em trânsito, Liberado...) conta como Em andamento; data de entrega inválida vai para o fim", () => {
    const lista = [
      nac("ent-invalida", { status: "entregue", datas: { dataEntrega: "2026-02-31" } }),
      nac("ent-ok", { status: "entregue", datas: { dataEntrega: "2026-01-05" } }),
      nac("liberado", { status: "liberado" }),
    ];
    expect(ids(ordenarListaNacional(lista, HOJE))).toEqual(["liberado", "ent-ok", "ent-invalida"]);
  });

  it("não altera a lista recebida", () => {
    const lista = [nac("b", { status: "entregue" }), nac("a")];
    ordenarListaNacional(lista, HOJE);
    expect(ids(lista)).toEqual(["b", "a"]);
  });
});

describe("colunasNacional e etiquetaStatusNacional", () => {
  it("as 6 colunas na ordem, com o fornecedor curto, as datas como na tela e '—' no vazio", () => {
    const cheio = nac("x", { datas: { dataCompraPO: "01/11/2026", previsaoEntrega: "20/12", dataEntrega: "2026-12-01" } });
    expect(colunasNacional(cheio).map((c) => [c.rotulo, c.valor])).toEqual([
      ["Consultor", "Dani"],
      ["Responsável", "Rebeca"],
      ["Fornecedor", "Beldimed"],
      ["Data da compra", "01/11/2026"],
      ["Previsão", "20/12"],
      ["Entrega", "01/12/2026"],
    ]);
    const vazio = nac("y", { consultor: "", responsavelOperacional: undefined, fornecedor: "  ", datas: {} });
    expect(colunasNacional(vazio).map((c) => c.valor)).toEqual(["—", "—", "—", "—", "—", "—"]);
  });

  it("etiqueta: 'Em andamento' (cor de Na origem) e 'Entregue' (cor de Entregue), também para status herdado", () => {
    expect(etiquetaStatusNacional(nac("a"))).toEqual({
      rotulo: "Em andamento",
      classe: STATUS_PROCESSO_META.elaboracao_fornecedores.badgeClass,
    });
    expect(etiquetaStatusNacional(nac("b", { status: "desembaraco" })).rotulo).toBe("Em andamento");
    expect(etiquetaStatusNacional(nac("c", { status: "entregue" }))).toEqual({
      rotulo: "Entregue",
      classe: STATUS_PROCESSO_META.entregue.badgeClass,
    });
  });
});

// ── Componente ──────────────────────────────────────────────────────────────────────────────────────────

let app: App | null = null;
let raiz: HTMLElement | null = null;
let abertos: string[] = [];

async function montar(processos: Processo[], props: Record<string, unknown> = {}): Promise<void> {
  abertos = [];
  raiz = document.createElement("div");
  document.body.appendChild(raiz);
  app = createApp(
    defineComponent({
      render: () => h(ProcessoNacionalList, { processos, ...props, onAbrir: (p: Processo) => abertos.push(p.id) }),
    }),
  );
  app.mount(raiz);
  await nextTick();
}

afterEach(() => {
  app?.unmount();
  app = null;
  raiz?.remove();
  raiz = null;
});

const $ = (s: string) => document.querySelector<HTMLElement>(s);
const texto = (s: string) => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("ProcessoNacionalList", () => {
  it("estado vazio: o texto no padrão das outras abas e nenhuma linha nem cabeçalho", async () => {
    await montar([]);
    expect(texto("#processo-nacional-vazio")).toBe("Nenhum processo Nacional encontrado.");
    expect(document.querySelectorAll("[data-linha-processo]")).toHaveLength(0);
    expect($("#processo-nacional-cabecalho")).toBeNull();
  });

  it("cada linha: id processo-nacional-<id>, botão btn-linha-processo-<id> com data-linha-processo, e as colunas pedidas", async () => {
    await montar([nac("p1", { datas: { dataCompraPO: "01/11/2026", previsaoEntrega: "20/12/2026" } })]);
    const linha = $("#processo-nacional-p1")!;
    expect(linha).not.toBeNull();
    const botao = linha.querySelector<HTMLButtonElement>("#btn-linha-processo-p1")!;
    expect(botao.tagName).toBe("BUTTON");
    expect(botao.getAttribute(ATRIBUTO_LINHA_PROCESSO)).toBe("p1");
    expect(botao.getAttribute("type")).toBe("button");
    expect(botao.getAttribute("aria-haspopup")).toBe("dialog");
    expect(texto("#nacional-paciente-p1")).toBe("Paciente p1");
    expect(texto("#nacional-medicamento-p1")).toBe("PEMBROLIZUMABE");
    expect(texto("#nacional-status-p1")).toBe("Em andamento");
    expect(texto("#nacional-consultor-p1")).toBe("Dani");
    expect(texto("#nacional-responsavel-p1")).toBe("Rebeca");
    expect(texto("#nacional-fornecedor-p1")).toBe("Beldimed");
    expect(texto("#nacional-dataCompra-p1")).toBe("01/11/2026");
    expect(texto("#nacional-previsao-p1")).toBe("20/12/2026");
    expect(texto("#nacional-entrega-p1")).toBe("—");
    // Botão: só conteúdo de frase dentro (nada de div/p).
    expect(botao.querySelector("div, p, button")).toBeNull();
  });

  it("sem Pasta e sem PO na linha", async () => {
    await montar([nac("p1")]);
    const linha = texto("#processo-nacional-p1");
    expect(linha).not.toContain("2026 - 500");
    expect(linha).not.toContain("PO26-10-0471");
    expect(linha).not.toMatch(/\bPasta\b/);
  });

  it("etiqueta de status com a cor dos badges de sempre; Entregue mostra a data de entrega", async () => {
    await montar([nac("e1", { status: "entregue", datas: { dataEntrega: "2026-11-30" } })]);
    const etiqueta = $("#nacional-status-e1")!;
    expect(etiqueta.textContent?.trim()).toBe("Entregue");
    for (const c of STATUS_PROCESSO_META.entregue.badgeClass.split(" ")) expect(etiqueta.classList.contains(c), c).toBe(true);
    expect(texto("#nacional-entrega-e1")).toBe("30/11/2026");
  });

  it("as linhas saem na ordem da regra (não entregues por previsão, depois entregues do mais recente)", async () => {
    await montar([
      nac("ent", { status: "entregue", datas: { dataEntrega: "2026-11-01" } }),
      nac("and-tarde", { datas: { previsaoEntrega: "30/12/2026" } }),
      nac("and-cedo", { datas: { previsaoEntrega: "05/12/2026" } }),
    ]);
    const ordem = [...document.querySelectorAll<HTMLElement>("[data-linha-processo]")].map((b) => b.getAttribute("data-linha-processo"));
    expect(ordem).toEqual(["and-cedo", "and-tarde", "ent"]);
  });

  it("clicar na linha emite abrir com o processo e deixa o foco no botão da linha", async () => {
    await montar([nac("p1"), nac("p2")]);
    const botao = $("#btn-linha-processo-p2")!;
    botao.click();
    await nextTick();
    expect(abertos).toEqual(["p2"]);
    expect(document.activeElement).toBe(botao);
  });

  it("linha da barra aberta fica marcada (aria-current) e o foco por ?processo= realça a linha", async () => {
    await montar([nac("p1"), nac("p2")], { selecionadoId: "p1", focoId: "p2" });
    expect($("#btn-linha-processo-p1")!.getAttribute("aria-current")).toBe("true");
    expect($("#processo-nacional-p1")!.dataset.selecionada).toBe("true");
    expect($("#processo-nacional-p2")!.classList.contains("outline-accent-dark")).toBe(true);
    expect($("#btn-linha-processo-p2")!.hasAttribute("aria-current")).toBe(false);
  });

  it("celular: cartão empilhado com o rótulo visível em cima de cada valor; na linha larga (1000px+) o rótulo vai para o leitor de tela", async () => {
    await montar([nac("p1")]);
    const botao = $("#btn-linha-processo-p1")!;
    // Cartão no celular: coluna; vira linha só com a lista de 1000px ou mais.
    expect(botao.classList.contains("flex-col")).toBe(true);
    expect(botao.classList.contains("@[1000px]:flex-row")).toBe(true);
    expect(botao.classList.contains("min-h-11")).toBe(true); // alvo de toque de 44px ou mais
    const valor = $("#nacional-consultor-p1")!;
    const rotulo = valor.previousElementSibling as HTMLElement;
    expect(rotulo.textContent?.trim()).toBe("Consultor");
    expect(rotulo.classList.contains("@[1000px]:sr-only")).toBe(true);
    expect(rotulo.classList.contains("sr-only")).toBe(false);
    // Grade de 2 colunas no celular (sem largura fixa que force rolagem de lado).
    const grade = valor.parentElement!.parentElement!;
    expect(grade.classList.contains("grid-cols-2")).toBe(true);
    for (const c of grade.className.split(/\s+/)) expect(c, "nada de largura fixa fora da linha larga").not.toMatch(/^(w|min-w)-\[/);
    // O cabeçalho da linha larga existe, mas só aparece com 1000px+ e é decorativo.
    const cabecalho = $("#processo-nacional-cabecalho")!;
    expect(cabecalho.classList.contains("hidden")).toBe(true);
    expect(cabecalho.classList.contains("@[1000px]:flex")).toBe(true);
    expect(cabecalho.getAttribute("aria-hidden")).toBe("true");
  });

  it("a lista é um container (as larguras vêm da lista, não da janela) e não tem grupo por consultor", async () => {
    await montar([nac("p1", { consultor: "Dani" }), nac("p2", { consultor: "Bruno" })]);
    expect($("#processo-nacional-list")!.classList.contains("@container")).toBe(true);
    expect(document.querySelectorAll("[id^='processo-group-']")).toHaveLength(0);
    expect(document.querySelectorAll("[data-linha-processo]")).toHaveLength(2);
  });
});
