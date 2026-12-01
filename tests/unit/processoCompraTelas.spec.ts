// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, type Component } from "vue";
import type { Processo } from "#shared/types/processo";
import ProcessoDeliveredList from "../../app/components/processos/ProcessoDeliveredList.vue";
import ProcessoDetail from "../../app/components/processos/ProcessoDetail.vue";
import ProcessoKanbanCard from "../../app/components/processos/ProcessoKanbanCard.vue";
import ProcessoPainel from "../../app/components/processos/ProcessoPainel.vue";
import ProcessoRow from "../../app/components/processos/ProcessoRow.vue";
import { contarProcessosPorPasta } from "../../app/utils/remessaNaLinha";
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

// Onde a compra NACIONAL aparece: card do Kanban, painel, detalhe, linha da Lista (celular e desktop) e Entregues. Importação
// não mostra nada novo. Componentes reais no happy-dom (que não mede layout: largura e altura são conferidas no navegador).

function proc(extra: Partial<Processo> = {}): Processo {
  return {
    id: "p1",
    paciente: "Maria Aparecida",
    numeroRemessa: 1,
    pasta: "",
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx", laboratorio: "", brand: "" }],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "v1",
    ...extra,
  };
}

const PASTA = "2026 - 234";
const PO = "PO26-10-0471";
const SEM_NADA = {};
const SO_PASTA = { pasta: PASTA };
const SO_PO = { numeroPo: PO };
const COM_OS_DOIS = { pasta: PASTA, numeroPo: PO };

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];
function montar(componente: Component, props: Record<string, unknown>): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(defineComponent({ render: () => h(componente, props) }));
  app.mount(el);
  montados.push({ unmount: () => app.unmount(), el });
  return el;
}
function desmontarTudo(): void {
  while (montados.length) {
    const m = montados.pop()!;
    m.unmount();
    m.el.remove();
  }
  document.body.innerHTML = "";
}
afterEach(desmontarTudo);

const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
// O HTML sem os comentários que o Vue deixa no lugar de um v-if falso.
const semComentarios = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");

const card = (p: Processo) => montar(ProcessoKanbanCard, { processo: p });
const linhaDaLista = (p: Processo) => montar(ProcessoRow, { processo: p, contagemPasta: contarProcessosPorPasta([p]) });
const entregues = (p: Processo) =>
  montar(ProcessoDeliveredList, { processos: [{ ...p, status: "entregue" }], contagemPasta: contarProcessosPorPasta([p]) });
const detalhe = (p: Processo) => montar(ProcessoDetail, { processo: p });
// O painel usa Teleport/foco no body: procurar no documento.
const painel = (p: Processo) => montar(ProcessoPainel, { processo: p, contagemPasta: contarProcessosPorPasta([p]) });

describe("card do Kanban", () => {
  // Como o topo é em 08e626e (antes desta mudança): é o que a Importação tem de continuar sendo.
  const CLASSES_DO_TOPO = "min-h-lh min-w-0 truncate font-mono text-[11.5px] text-[#5c6d74]";
  const topo = (el: HTMLElement) => el.querySelector("#card-pasta-po-p1")!;

  it.each([
    ["sem pasta nem PO", SEM_NADA, "Compra nacional"],
    ["com pasta", SO_PASTA, `Compra nacional · Pasta ${PASTA}`],
    ["com PO", SO_PO, `Compra nacional · ${PO}`],
    ["com os dois", COM_OS_DOIS, `Compra nacional · Pasta ${PASTA} · ${PO}`],
  ])("Nacional %s: só \"Compra nacional\", em caixa alta pelo CSS, com o title completo", (_nome, extra, titulo) => {
    const el = card(proc({ compra: "nacional", ...extra }));
    const span = topo(el);
    expect(span.textContent).toBe("Compra nacional"); // no DOM em caixa normal (leitor de tela não soletra)
    expect(span.getAttribute("class")).toBe(`${CLASSES_DO_TOPO} uppercase`);
    expect(span.getAttribute("title")).toBe(titulo);
    expect(texto(el)).not.toContain(PASTA);
    expect(texto(el)).not.toContain(PO);
    // Nenhum elemento novo no topo: é o mesmo span, e não há outro id de compra no card.
    expect(el.querySelectorAll("[id^='card-compra-']")).toHaveLength(0);
    expect(el.querySelectorAll("[id^='card-pasta-po-']")).toHaveLength(1);
    // A caixa alta é só do topo desta linha.
    expect(el.querySelector("article")!.className).not.toContain("uppercase");
  });

  it.each([
    ["sem pasta nem PO", SEM_NADA, "", null],
    ["com pasta", SO_PASTA, PASTA, PASTA],
    ["com PO", SO_PO, PO, PO],
    ["com os dois", COM_OS_DOIS, `${PASTA} · ${PO}`, `${PASTA} · ${PO}`],
  ])("Importação %s: texto, classes e title como antes", (_nome, extra, esperado, titulo) => {
    for (const compra of ["importacao", undefined] as const) {
      const span = topo(card(proc({ compra, ...extra })));
      expect(span.textContent, String(compra)).toBe(esperado);
      expect(span.getAttribute("class"), String(compra)).toBe(CLASSES_DO_TOPO);
      expect(span.getAttribute("title"), String(compra)).toBe(titulo);
      desmontarTudo();
    }
  });

  it("a etiqueta Pendente/Pago continua ao lado, com as mesmas classes nas duas compras", () => {
    for (const [statusPagamento, rotulo] of [["pendente", "Pendente"], ["pago", "Pago"]] as const) {
      const imp = card(proc({ statusPagamento, compra: "importacao" })).querySelector("#card-pagamento-p1")!.outerHTML;
      desmontarTudo();
      const el = card(proc({ statusPagamento, compra: "nacional" }));
      const etiqueta = el.querySelector("#card-pagamento-p1")!;
      expect(etiqueta.outerHTML).toBe(imp);
      expect(texto(etiqueta)).toBe(rotulo);
      expect(etiqueta.previousElementSibling).toBe(topo(el));
      desmontarTudo();
    }
  });

  it("fora do topo, o card de uma compra Nacional é igual ao de Importação", () => {
    const resto = (compra: Processo["compra"]) => {
      const el = card(proc({ compra, statusPagamento: "pago", ...COM_OS_DOIS }));
      topo(el).remove();
      const html = el.innerHTML;
      desmontarTudo();
      return html;
    };
    expect(resto("nacional")).toBe(resto("importacao"));
  });
});

describe("painel", () => {
  const filhosDaLinha = () => [...document.querySelector("#painel-linha-cima")!.children].map((c) => texto(c));

  it("Nacional sem pasta, PO, Ordem nem pagamento: a linha de cima EXISTE com \"Compra nacional\"", () => {
    painel(proc({ compra: "nacional" }));
    expect(filhosDaLinha()).toEqual(["Compra nacional"]);
    expect(document.querySelector("#painel-compra")!.className).not.toContain("basis-full");
    expect(document.querySelector("#painel-titulo")!.className).toContain("mt-2");
  });

  it("Nacional com pasta e PO: os dois continuam aparecendo, embaixo da Compra, sem \"·\" entre elas", () => {
    painel(proc({ compra: "nacional", ...COM_OS_DOIS }));
    expect(filhosDaLinha()).toEqual(["Compra nacional", `Pasta ${PASTA} · ${PO}`]);
    expect(document.querySelector("#painel-compra")!.className).toContain("basis-full");
  });

  it("com Ordem N e pagamento: o único \"·\" é o de antes, entre a pasta e a Ordem", () => {
    painel(proc({ compra: "nacional", numeroRemessa: 2, statusPagamento: "pago", ...SO_PASTA }));
    expect(filhosDaLinha()).toEqual(["Compra nacional", `Pasta ${PASTA}`, "·", "Ordem 2", "Pago"]);
  });

  it("só com Ordem N (sem pasta nem PO): nenhum \"·\"", () => {
    painel(proc({ compra: "nacional", numeroRemessa: 2 }));
    expect(filhosDaLinha()).toEqual(["Compra nacional", "Ordem 2"]);
    expect(document.querySelector("#painel-compra")!.className).toContain("basis-full");
  });

  it("só com pagamento: Compra e etiqueta na mesma linha", () => {
    painel(proc({ compra: "nacional", statusPagamento: "pendente" }));
    expect(filhosDaLinha()).toEqual(["Compra nacional", "Pendente"]);
    expect(document.querySelector("#painel-compra")!.className).not.toContain("basis-full");
  });

  it.each([
    ["sozinho na linha", {}, ""],
    ["com pasta e PO", { ...COM_OS_DOIS, numeroRemessa: 2, statusPagamento: "pago" as const }, " basis-full"],
  ])("rótulo %s: caixa alta SÓ pelo CSS, só nele; no DOM segue \"Compra nacional\"", (_nome, extra, quebra) => {
    painel(proc({ compra: "nacional", ...extra }));
    const rotulo = document.querySelector("#painel-compra")!;
    expect(rotulo.textContent).toBe("Compra nacional"); // sem caixa alta no texto: o leitor de tela não soletra
    // Fonte, tamanho e cor são os de antes; a única classe a mais é `uppercase`.
    expect(rotulo.getAttribute("class")).toBe(`font-mono text-[12px] text-ink-soft uppercase${quebra}`);
    // Nada em volta nem ao lado do rótulo ganha caixa alta (pasta, PO, Ordem, pagamento e a própria linha).
    for (let el = rotulo.parentElement; el; el = el.parentElement) expect(el.classList.contains("uppercase"), el.id).toBe(false);
    for (const irmao of rotulo.parentElement!.children) {
      if (irmao !== rotulo) expect(irmao.classList.contains("uppercase"), irmao.id).toBe(false);
    }
  });

  it("Importação: sem #painel-compra; sem pasta/PO/pagamento a linha de cima continua não existindo", () => {
    painel(proc({ compra: "importacao" }));
    expect(document.querySelector("#painel-compra")).toBeNull();
    expect(document.querySelector("#painel-linha-cima")).toBeNull();
    desmontarTudo();
    painel(proc({ compra: "importacao", ...COM_OS_DOIS }));
    expect(filhosDaLinha()).toEqual([`Pasta ${PASTA} · ${PO}`]);
  });
});

describe("detalhe (Lista e Entregues)", () => {
  const rotulos = (el: HTMLElement) => [...el.querySelectorAll("#processo-detail-p1 .grid > div:first-child > div > span:first-child")].map(texto);
  const campoCompra = (el: HTMLElement) => el.querySelector("#detalhe-compra-p1");

  it("Nacional: campo \"Compra: Nacional\" na 1ª coluna, antes de Pasta e PO (que continuam)", () => {
    const el = detalhe(proc({ compra: "nacional", ...COM_OS_DOIS }));
    expect(rotulos(el)).toEqual(["Compra", "Pasta", "PO", "Nº Ordem"]);
    expect(texto(campoCompra(el))).toBe("Nacional");
    expect(texto(campoCompra(el)!.previousElementSibling)).toBe("Compra");
  });

  it("Nacional sem pasta nem PO: o campo aparece", () => {
    const el = detalhe(proc({ compra: "nacional" }));
    expect(rotulos(el)).toEqual(["Compra", "PO", "Nº Ordem"]);
    expect(texto(campoCompra(el))).toBe("Nacional");
  });

  it("Importação: nenhum campo Compra e nenhum id novo", () => {
    for (const compra of ["importacao", undefined] as const) {
      const el = detalhe(proc({ compra, ...COM_OS_DOIS }));
      expect(rotulos(el)).toEqual(["Pasta", "PO", "Nº Ordem"]);
      expect(campoCompra(el)).toBeNull();
      expect(el.innerHTML).not.toContain("detalhe-compra");
      desmontarTudo();
    }
  });
});

describe("linha fechada da Lista — celular", () => {
  const celular = (el: HTMLElement) => el.querySelector("#mobile-ordem-pasta-p1");

  // O texto da linha sem o rótulo da compra (o que sobra é "Ordem · Pasta · PO").
  const semRotulo = (el: HTMLElement) => {
    const copia = celular(el)!.cloneNode(true) as HTMLElement;
    copia.querySelector("#mobile-compra-p1")?.remove();
    return texto(copia);
  };

  it.each([
    ["sem pasta nem PO: a linha, que antes sumia, aparece", {}, ""],
    ["com pasta", SO_PASTA, `Pasta ${PASTA}`],
    ["com PO", SO_PO, PO],
    ["com os dois", COM_OS_DOIS, `Pasta ${PASTA} · ${PO}`],
    ["com Ordem N", { numeroRemessa: 2 }, "Ordem 2"],
    ["com tudo", { numeroRemessa: 2, ...COM_OS_DOIS }, `Ordem 2 · Pasta ${PASTA} · ${PO}`],
  ])("Nacional %s: rótulo em linha própria, sem \"·\"; o resto é igual ao de Importação", (_nome, extra, resto) => {
    const el = linhaDaLista(proc({ compra: "nacional", ...extra }));
    const rotulo = el.querySelector("#mobile-compra-p1")!;
    expect(texto(rotulo)).toBe("Compra nacional");
    expect(rotulo.getAttribute("class")).toBe("block");
    expect(celular(el)!.firstElementChild).toBe(rotulo); // primeiro da linha: nada antes dele que peça um "·"
    expect(semRotulo(el)).toBe(resto);
    desmontarTudo();
    const importacao = linhaDaLista(proc({ compra: "importacao", ...extra }));
    expect(celular(importacao) === null ? "" : texto(celular(importacao))).toBe(resto);
  });

  it.each([
    ["sem nada", {}, null],
    ["com pasta", SO_PASTA, `Pasta ${PASTA}`],
    ["com tudo", { numeroRemessa: 2, ...COM_OS_DOIS }, `Ordem 2 · Pasta ${PASTA} · ${PO}`],
  ])("Importação %s: como antes", (_nome, extra, esperado) => {
    const el = linhaDaLista(proc({ compra: "importacao", ...extra }));
    if (esperado === null) expect(celular(el)).toBeNull();
    else expect(texto(celular(el))).toBe(esperado);
    expect(el.querySelector("#mobile-compra-p1")).toBeNull();
  });
});

describe("linha fechada da Lista — desktop", () => {
  const bloco = (el: HTMLElement) => el.querySelector("#processo-row-p1 button > div.hidden .flex-col")!.children[1]!;
  const pedacos = (el: HTMLElement) => [...bloco(el).children].map(texto);

  it("Nacional: depois da Ordem e antes de pasta e PO, cada um com o seu \"·\"", () => {
    const el = linhaDaLista(proc({ compra: "nacional", numeroRemessa: 2, ...COM_OS_DOIS }));
    expect(pedacos(el)).toEqual(["Ordem 2", "·", "Compra nacional", "·", PASTA, "·", PO]);
    expect(texto(el.querySelector("#linha-compra-p1"))).toBe("Compra nacional");
    expect(el.querySelector("#linha-compra-p1")!.className).toBe("shrink-0 text-[11.5px] text-ink-soft");
  });

  it("Nacional sem pasta nem PO: um \"·\" e o rótulo, nada sobrando no fim", () => {
    expect(pedacos(linhaDaLista(proc({ compra: "nacional" })))).toEqual(["·", "Compra nacional"]);
  });

  it("Importação: como antes", () => {
    const el = linhaDaLista(proc({ compra: "importacao", numeroRemessa: 2, ...COM_OS_DOIS }));
    expect(pedacos(el)).toEqual(["Ordem 2", "·", PASTA, "·", PO]);
    expect(el.querySelector("#linha-compra-p1")).toBeNull();
  });

  it("a linha de Importação é a mesma com o campo ausente", () => {
    const html = (compra: Processo["compra"]) => {
      const saida = semComentarios(linhaDaLista(proc({ compra, ...COM_OS_DOIS })).innerHTML);
      desmontarTudo();
      return saida;
    };
    expect(html("importacao")).toBe(html(undefined));
    expect(html("importacao")).not.toContain("Compra nacional");
  });
});

describe("linha fechada de Entregues", () => {
  // A linha de resumo (a 2ª, abaixo do nome) agora fica dentro do botão do nome e tem id próprio.
  const resumo = (el: HTMLElement) => texto(el.querySelector("#btn-toggle-entregue-p1 #entregue-resumo-p1"));

  it.each([
    ["sem PO", {}, "FARMAURORA · Compra nacional"],
    ["com PO (a Compra vem antes, para não sumir no corte)", SO_PO, `FARMAURORA · Compra nacional · ${PO}`],
    ["com Ordem N e PO", { numeroRemessa: 2, ...SO_PO }, `FARMAURORA · Ordem 2 · Compra nacional · ${PO}`],
  ])("Nacional %s", (_nome, extra, esperado) => {
    const el = entregues(proc({ compra: "nacional", ...extra }));
    expect(resumo(el)).toBe(esperado);
    expect(texto(el.querySelector("#entregue-compra-p1"))).toBe("Compra nacional");
  });

  it.each([
    ["sem PO", {}, "FARMAURORA"],
    ["com Ordem N e PO", { numeroRemessa: 2, ...SO_PO }, `FARMAURORA · Ordem 2 · ${PO}`],
  ])("Importação %s: como antes", (_nome, extra, esperado) => {
    const el = entregues(proc({ compra: "importacao", ...extra }));
    expect(resumo(el)).toBe(esperado);
    expect(el.querySelector("#entregue-compra-p1")).toBeNull();
  });

  it("o clique no nome abre este processo e a barra dele mostra \"Compra nacional\" só na Nacional (também em somente leitura)", async () => {
    for (const compra of ["nacional", "importacao"] as const) {
      let aberto: Processo | undefined;
      const el = montar(ProcessoDeliveredList, {
        processos: [proc({ compra, status: "entregue", ...COM_OS_DOIS })],
        onAbrir: (x: Processo) => (aberto = x),
      });
      el.querySelector<HTMLButtonElement>("#btn-toggle-entregue-p1")!.click();
      await nextTick();
      expect(aberto?.id, compra).toBe("p1");
      for (const readonly of [false, true]) {
        const barra = montar(ProcessoPainel, { processo: aberto!, readonly, contagemPasta: contarProcessosPorPasta([aberto!]) });
        if (compra === "nacional") expect(texto(barra.querySelector("#painel-compra")), String(readonly)).toBe("Compra nacional");
        else expect(barra.querySelector("#painel-compra"), String(readonly)).toBeNull();
        expect(texto(barra.querySelector("#painel-pasta-po"))).toBe(`Pasta ${PASTA} · ${PO}`);
        montados.pop()!.unmount();
        barra.remove();
      }
      desmontarTudo();
    }
  });
});
