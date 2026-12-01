// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { computed, createApp, defineComponent, h, nextTick, ref, type Ref } from "vue";
import type { ConsultorProcesso, Processo } from "#shared/types/processo";
import ProcessoDeliveredList from "../../app/components/processos/ProcessoDeliveredList.vue";
import ProcessoGroupList from "../../app/components/processos/ProcessoGroupList.vue";
import ProcessoRow from "../../app/components/processos/ProcessoRow.vue";
import { useAberturaPorBusca } from "../../app/composables/useAberturaPorBusca";
import { filtrarPorBusca } from "../../app/utils/processoBusca";

// Componentes reais montados no happy-dom: a lista de grupos, a linha e a lista de Entregues, com o estado
// de abertura (grupos) controlado pela página, como em app/pages/processos.vue. A linha não expande mais: ela PEDE para
// abrir a barra lateral (evento "abrir"); quem a abre é a página (ver processoListaPainel.spec.ts).

function proc(
  id: string,
  consultor: ConsultorProcesso,
  paciente: string,
  extra: Partial<Processo> = {},
): Processo {
  return {
    id,
    paciente,
    pasta: "2026 - 100",
    empresa: "FARMAURORA",
    consultor,
    medicamentos: [],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "",
    ...extra,
  };
}

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];

function montar(componente: ReturnType<typeof defineComponent>): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(componente);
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
});

const linhas = (el: HTMLElement) => Array.from(el.querySelectorAll("[id^='processo-row-']")).map((n) => n.id.replace("processo-row-", ""));
const detalhes = (el: HTMLElement) =>
  Array.from(el.querySelectorAll("[id^='processo-detail-']")).map((n) => n.id.replace("processo-detail-", ""));
const cabecalhoDoGrupo = (el: HTMLElement, consultor: string) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>("#processo-group-list > div > button")).find((b) =>
    b.textContent?.includes(consultor),
  )!;
const botaoDaLinha = (el: HTMLElement, id: string) => el.querySelector<HTMLButtonElement>(`#btn-linha-processo-${id}`)!;
const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const marcadas = (el: HTMLElement) =>
  Array.from(el.querySelectorAll("[data-selecionada='true']")).map((n) => n.id.replace("processo-row-", ""));

// ── ProcessoRow ─────────────────────────────────────────────────────────────────────────────────

describe("ProcessoRow", () => {
  const p = proc("r1", "Dani", "Maria Alves");

  function linha(props: () => Record<string, unknown> = () => ({})) {
    const abrir: Processo[] = [];
    const apagar: string[] = [];
    const el = montar(
      defineComponent({
        render: () =>
          h(ProcessoRow, {
            processo: p,
            ...props(),
            onAbrir: (x: Processo) => abrir.push(x),
            onDelete: (id: string) => apagar.push(id),
          }),
      }),
    );
    return { el, abrir, apagar };
  }

  it("clicar pede para ABRIR o processo (a cada clique) e nada se expande dentro da linha", async () => {
    const { el, abrir } = linha();
    botaoDaLinha(el, "r1").click();
    await nextTick();
    botaoDaLinha(el, "r1").click();
    await nextTick();
    expect(abrir.map((x) => x.id)).toEqual(["r1", "r1"]);
    expect(detalhes(el)).toEqual([]);
    expect(botaoDaLinha(el, "r1").getAttribute("aria-haspopup")).toBe("dialog");
    expect(botaoDaLinha(el, "r1").hasAttribute("aria-expanded")).toBe(false);
    expect(botaoDaLinha(el, "r1").querySelectorAll("svg.rotate-90")).toHaveLength(0);
  });

  it("quem marca a linha é o pai (selecionada): realce, aria-current e data-selecionada; o clique sozinho não marca", async () => {
    const aberta = ref(false);
    const { el } = linha(() => ({ selecionada: aberta.value }));
    const raiz = () => el.querySelector("#processo-row-r1")!;
    botaoDaLinha(el, "r1").click();
    await nextTick();
    expect(marcadas(el)).toEqual([]);
    expect(botaoDaLinha(el, "r1").hasAttribute("aria-current")).toBe(false);
    expect(raiz().className).not.toContain("bg-accent-dark/10");

    aberta.value = true;
    await nextTick();
    expect(marcadas(el)).toEqual(["r1"]);
    expect(botaoDaLinha(el, "r1").getAttribute("aria-current")).toBe("true");
    for (const c of ["bg-accent-dark/10", "outline-2", "outline-accent-dark"]) expect(raiz().className, c).toContain(c);

    aberta.value = false;
    await nextTick();
    expect(marcadas(el)).toEqual([]);
    expect(raiz().className).not.toContain("bg-accent-dark/10");
  });

  it("o botão da linha recebe o foco ANTES de pedir para abrir (Safari/iOS não focam o botão clicado)", () => {
    let focadoAoPedir: Element | null = null;
    const el = montar(
      defineComponent({
        render: () => h(ProcessoRow, { processo: p, onAbrir: () => (focadoAoPedir = document.activeElement) }),
      }),
    );
    expect(document.activeElement).toBe(document.body);
    botaoDaLinha(el, "r1").click(); // .click() não move o foco, como o toque no Safari
    expect(focadoAoPedir).toBe(botaoDaLinha(el, "r1"));
  });

  it("HTML válido: nenhum botão dentro de botão; a lixeira é irmã do botão da linha", () => {
    const { el } = linha();
    expect(el.querySelectorAll("button button, button a, a button, button input, button select")).toHaveLength(0);
    const lixeira = el.querySelector("#btn-delete-processo-r1")!;
    expect(botaoDaLinha(el, "r1").contains(lixeira)).toBe(false);
    expect(lixeira.parentElement!.parentElement).toBe(botaoDaLinha(el, "r1").parentElement);
    // A lixeira é só de lg+ (como antes): quem a esconde abaixo disso é o contêiner.
    for (const c of ["hidden", "lg:flex"]) expect(lixeira.parentElement!.className.split(/\s+/), c).toContain(c);
  });

  it("a lixeira confirma e exclui SEM abrir o processo", async () => {
    const { el, abrir, apagar } = linha();
    el.querySelector<HTMLButtonElement>("#btn-delete-processo-r1")!.click();
    await nextTick();
    expect(document.querySelector("[data-overlay='modal']")).not.toBeNull();
    expect(abrir).toEqual([]);
    Array.from(document.querySelectorAll<HTMLButtonElement>("[data-overlay='modal'] button"))
      .find((b) => b.textContent?.trim() === "Sim, excluir")!
      .click();
    await nextTick();
    expect(apagar).toEqual(["r1"]);
    expect(abrir).toEqual([]);
  });

  it("somente leitura: sem lixeira; o botão da linha é o único controle", () => {
    const { el } = linha(() => ({ readonly: true }));
    expect(Array.from(el.querySelectorAll("button")).map((b) => b.id)).toEqual(["btn-linha-processo-r1"]);
    expect(el.querySelector("#btn-delete-processo-r1")).toBeNull();
  });
});

// ── ProcessoGroupList ───────────────────────────────────────────────────────────────────────────

function paginaDeAndamento(todos: Processo[], termoInicial = "", agrupado = true) {
  const termo: Ref<string> = ref(termoInicial);
  const encontrados = computed(() => filtrarPorBusca(todos, termo.value));
  const abertura = useAberturaPorBusca({
    termo: () => termo.value,
    encontrados: () => encontrados.value,
    agrupado: () => agrupado,
  });
  const pedidos: string[] = []; // processos que a lista pediu para abrir
  const el = montar(
    defineComponent({
      render: () =>
        h(ProcessoGroupList, {
          processos: encontrados.value,
          abertura,
          flat: !agrupado,
          onAbrir: (x: Processo) => pedidos.push(x.id),
        }),
    }),
  );
  return { termo, abertura, el, pedidos };
}

const LOTE = [
  proc("a1", "Dani", "Maria Alves", { pasta: "2026 - 375" }),
  proc("a2", "Dani", "Mariana Costa", { pasta: "2026 - 12" }),
  proc("b1", "Bolívar", "Maria Bastos", { pasta: "2026 - 40" }),
  proc("c1", "Flávia", "Carlos Dias", { pasta: "2026 - 99" }),
  proc("c2", "Flávia", "Carla Dias", { pasta: "2026 - 98" }),
  proc("c3", "Flávia", "Cíntia Dias", { pasta: "2026 - 97" }),
  proc("c4", "Flávia", "Cláudia Dias", { pasta: "2026 - 96" }),
];

describe("ProcessoGroupList com busca", () => {
  it("sem busca: tudo recolhido (só os cabeçalhos), como sempre", async () => {
    const { el } = paginaDeAndamento(LOTE);
    await nextTick();
    expect(linhas(el)).toEqual([]);
    expect(el.querySelectorAll("#processo-group-list > div")).toHaveLength(3); // Bolívar, Dani, Flávia
  });

  it("buscar abre TODOS os grupos com resultado e NENHUM processo, nem com poucos resultados", async () => {
    const { termo, el, pedidos } = paginaDeAndamento(LOTE);
    for (const digitado of ["maria", "bastos"]) {
      // 3 resultados e 1 resultado: antes o detalhe de cada um abria sozinho
      termo.value = digitado;
      await nextTick();
      expect(linhas(el).length, digitado).toBeGreaterThan(0);
      expect(detalhes(el), digitado).toEqual([]);
      expect(marcadas(el), digitado).toEqual([]);
      expect(pedidos, digitado).toEqual([]);
    }
    termo.value = "maria";
    await nextTick();
    expect(linhas(el).sort()).toEqual(["a1", "a2", "b1"]);
  });

  it("muitos resultados: abrem os grupos, e nenhum processo", async () => {
    const { termo, el, pedidos } = paginaDeAndamento(LOTE);
    termo.value = "a"; // casa quase todos
    await nextTick();
    expect(linhas(el).length).toBeGreaterThan(5);
    expect(el.querySelectorAll("#processo-group-list > div")).toHaveLength(3);
    expect(detalhes(el)).toEqual([]);
    expect(pedidos).toEqual([]);
  });

  it("grupo sem resultado nem aparece, e o que tem resultado abre", async () => {
    const { termo, el } = paginaDeAndamento(LOTE);
    termo.value = "bastos";
    await nextTick();
    expect(linhas(el)).toEqual(["b1"]);
    expect(cabecalhoDoGrupo(el, "Dani")).toBeUndefined();
  });

  it("busca por palavra de outro campo ('fedex') ou por paciente: grupos abertos com os achados, nada abre sozinho", async () => {
    const lote = [
      proc("f1", "Dani", "Maria Alves", { companhiaAerea: "FedEx" }),
      proc("f2", "Bolívar", "Pedro Costa", { companhiaAerea: "FEDEX" }),
      proc("l1", "Dani", "Ana Lima", { companhiaAerea: "LATAM Cargo" }),
    ];
    const { termo, el, pedidos } = paginaDeAndamento(lote);
    termo.value = "fedex";
    await nextTick();
    expect(linhas(el).sort()).toEqual(["f1", "f2"]); // grupos abertos, só os achados

    termo.value = "maria";
    await nextTick();
    expect(linhas(el)).toEqual(["f1"]);
    expect(detalhes(el)).toEqual([]);
    expect(pedidos).toEqual([]);

    termo.value = "";
    await nextTick();
    expect(linhas(el)).toEqual([]); // restaura: tudo recolhido
  });

  it("achar por PASTA (variações de digitação) abre o grupo, sem abrir o processo", async () => {
    for (const digitado of ["2026 - 375", "2026-375", "2026 375", "375"]) {
      const { termo, el, pedidos } = paginaDeAndamento(LOTE);
      termo.value = digitado;
      await nextTick();
      expect(linhas(el), digitado).toEqual(["a1"]);
      expect(detalhes(el), digitado).toEqual([]);
      expect(pedidos, digitado).toEqual([]);
    }
  });

  it("apagar a busca restaura o que estava aberto ANTES de digitar", async () => {
    const { termo, abertura, el } = paginaDeAndamento(LOTE);
    cabecalhoDoGrupo(el, "Flávia").click(); // a pessoa abriu o grupo Flávia antes
    await nextTick();
    expect(linhas(el).sort()).toEqual(["c1", "c2", "c3", "c4"]);

    termo.value = "maria";
    await nextTick();
    expect(abertura.grupos.has("Dani")).toBe(true);
    expect(linhas(el).sort()).toEqual(["a1", "a2", "b1"]);

    termo.value = "";
    await nextTick();
    expect(linhas(el).sort()).toEqual(["c1", "c2", "c3", "c4"]); // só o Flávia, como antes
    expect(abertura.grupos.has("Dani")).toBe(false);
    expect(cabecalhoDoGrupo(el, "Dani").parentElement!.querySelectorAll("[id^='processo-row-']")).toHaveLength(0);
  });

  it("escolha manual vale até os resultados mudarem: fechar um grupo à mão resiste a letras que não mudam o resultado", async () => {
    const { termo, el } = paginaDeAndamento(LOTE);
    termo.value = "mar";
    await nextTick();
    expect(linhas(el)).toEqual(expect.arrayContaining(["a1", "a2", "b1"]));

    cabecalhoDoGrupo(el, "Dani").click(); // fecha Dani à mão
    await nextTick();
    expect(linhas(el)).toEqual(["b1"]);

    termo.value = "mari"; // mesmos resultados: a escolha manual continua valendo
    await nextTick();
    expect(linhas(el)).toEqual(["b1"]);
  });

  it("…e quando o conjunto de resultados muda, a regra automática volta a valer", async () => {
    const { termo, el } = paginaDeAndamento(LOTE);
    termo.value = "mar";
    await nextTick();
    cabecalhoDoGrupo(el, "Dani").click();
    await nextTick();
    expect(linhas(el)).toEqual(["b1"]);

    termo.value = "marian"; // resultados mudam (só a2, Mariana): reaplica e reabre Dani
    await nextTick();
    expect(linhas(el)).toEqual(["a2"]);
    expect(detalhes(el)).toEqual([]);
  });

  it("clicar numa linha durante a busca pede para abrir só aquele processo, sem mexer nos grupos nem na busca", async () => {
    const { termo, el, pedidos } = paginaDeAndamento(LOTE);
    termo.value = "maria";
    await nextTick();
    botaoDaLinha(el, "a1").click();
    await nextTick();
    expect(pedidos).toEqual(["a1"]);
    expect(linhas(el).sort()).toEqual(["a1", "a2", "b1"]);
    expect(termo.value).toBe("maria");
  });

  it("cargo consultor (lista plana): sem grupos; a busca filtra e nada abre sozinho", async () => {
    const meus = LOTE.filter((x) => x.consultor === "Flávia");
    const { termo, el, pedidos } = paginaDeAndamento(meus, "", false);
    await nextTick();
    expect(linhas(el).sort()).toEqual(["c1", "c2", "c3", "c4"]); // lista plana mostra tudo

    termo.value = "carl";
    await nextTick();
    expect(linhas(el).sort()).toEqual(["c1", "c2"]);
    expect(detalhes(el)).toEqual([]);
    expect(pedidos).toEqual([]);

    termo.value = "";
    await nextTick();
    expect(linhas(el).sort()).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("sem o estado do pai (uso antigo): a lista cuida de si — recolhida, abre e fecha pelo cabeçalho; a linha só pede para abrir", async () => {
    const pedidos: string[] = [];
    const el = montar(
      defineComponent({ render: () => h(ProcessoGroupList, { processos: LOTE, onAbrir: (x: Processo) => pedidos.push(x.id) }) }),
    );
    expect(linhas(el)).toEqual([]);

    cabecalhoDoGrupo(el, "Dani").click();
    await nextTick();
    expect(linhas(el).sort()).toEqual(["a1", "a2"]);

    botaoDaLinha(el, "a1").click();
    await nextTick();
    expect(pedidos).toEqual(["a1"]);
    expect(detalhes(el)).toEqual([]);

    cabecalhoDoGrupo(el, "Dani").click();
    await nextTick();
    expect(linhas(el)).toEqual([]);
  });

  it("selecionadoId marca SÓ a linha daquele processo", async () => {
    const aberto = ref("");
    const el = montar(
      defineComponent({ render: () => h(ProcessoGroupList, { processos: LOTE, flat: true, selecionadoId: aberto.value }) }),
    );
    expect(marcadas(el)).toEqual([]);
    aberto.value = "c3";
    await nextTick();
    expect(marcadas(el)).toEqual(["c3"]);
    aberto.value = "a1";
    await nextTick();
    expect(marcadas(el)).toEqual(["a1"]);
  });

  it("foco do sino (focoId): continua abrindo o grupo do processo, SEM abrir o detalhe", async () => {
    const foco = ref("");
    const el = montar(
      defineComponent({ render: () => h(ProcessoGroupList, { processos: LOTE, focoId: foco.value }) }),
    );
    expect(linhas(el)).toEqual([]);

    foco.value = "b1";
    await nextTick();
    expect(linhas(el)).toEqual(["b1"]);
    expect(detalhes(el)).toEqual([]);
  });
});

describe("fluxo do sino (?processo=<id>) com a busca", () => {
  it("busca ativa e o sino limpa a busca: restaura, e DEPOIS o foco abre o grupo (sem abrir o detalhe)", async () => {
    const termo = ref("");
    const foco = ref("");
    const encontrados = computed(() => filtrarPorBusca(LOTE, termo.value));
    const abertura = useAberturaPorBusca({
      termo: () => termo.value,
      encontrados: () => encontrados.value,
      agrupado: () => true,
    });
    const el = montar(
      defineComponent({
        render: () => h(ProcessoGroupList, { processos: encontrados.value, abertura, focoId: foco.value }),
      }),
    );

    termo.value = "maria";
    await nextTick();
    expect(linhas(el).sort()).toEqual(["a1", "a2", "b1"]);

    // Mesma sequência de irParaProcesso (processos.vue): limpa a busca, espera, só então define o foco.
    termo.value = "";
    foco.value = "";
    await nextTick();
    expect(linhas(el)).toEqual([]); // restaurado: tudo recolhido, como antes de digitar
    foco.value = "c2";
    await nextTick();

    expect(linhas(el).sort()).toEqual(["c1", "c2", "c3", "c4"]); // o grupo da Flávia abriu
    expect(detalhes(el)).toEqual([]); // o detalhe continua fechado
  });
});

// ── ProcessoDeliveredList ───────────────────────────────────────────────────────────────────────

describe("ProcessoDeliveredList (aba Entregues)", () => {
  const entregues = [
    proc("e1", "Dani", "Maria Alves", { status: "entregue" }),
    proc("e2", "Dani", "Mariana Costa", { status: "entregue" }),
    proc("e3", "Bolívar", "Carlos Dias", { status: "entregue" }),
  ];
  const nome = (el: HTMLElement, id: string) => el.querySelector<HTMLButtonElement>(`#btn-toggle-entregue-${id}`)!;

  function lista(props: () => Record<string, unknown>) {
    const pedidos: Array<[string, string]> = [];
    const el = montar(
      defineComponent({
        render: () =>
          h(ProcessoDeliveredList, {
            processos: entregues,
            ...props(),
            onAbrir: (x: Processo) => pedidos.push(["abrir", x.id]),
            onEdit: (x: Processo) => pedidos.push(["edit", x.id]),
            onDelete: (id: string) => pedidos.push(["delete", id]),
            onPatch: (id: string) => pedidos.push(["patch", id]),
          }),
      }),
    );
    return { el, pedidos };
  }

  it("buscar só filtra a lista: nada abre sozinho; apagar traz todos de volta", async () => {
    const termo = ref("");
    const encontrados = computed(() => filtrarPorBusca(entregues, termo.value));
    const { el, pedidos } = lista(() => ({ processos: encontrados.value }));
    const naTela = () => Array.from(el.querySelectorAll("[id^='processo-delivered-e']")).map((n) => n.id.replace("processo-delivered-", "")).sort();

    for (const digitado of ["maria", "dias"]) {
      termo.value = digitado;
      await nextTick();
      expect(naTela().length, digitado).toBeGreaterThan(0);
      expect(detalhes(el), digitado).toEqual([]);
      expect(marcadas(el), digitado).toEqual([]);
      expect(pedidos, digitado).toEqual([]);
    }
    termo.value = "";
    await nextTick();
    expect(naTela()).toEqual(["e1", "e2", "e3"]);
  });

  it("clicar no NOME pede para abrir o processo (com o foco no botão antes); nada se expande", async () => {
    let focadoAoPedir: Element | null = null;
    const pedidos: string[] = [];
    const el = montar(
      defineComponent({
        render: () =>
          h(ProcessoDeliveredList, {
            processos: entregues,
            onAbrir: (x: Processo) => {
              focadoAoPedir = document.activeElement;
              pedidos.push(x.id);
            },
          }),
      }),
    );
    expect(texto(nome(el, "e1"))).toContain("Maria Alves"); // o nome está DENTRO do botão
    nome(el, "e1").click();
    await nextTick();
    expect(focadoAoPedir).toBe(nome(el, "e1"));
    nome(el, "e1").click();
    await nextTick();
    expect(pedidos).toEqual(["e1", "e1"]);
    expect(detalhes(el)).toEqual([]);
    expect(nome(el, "e1").getAttribute("aria-haspopup")).toBe("dialog");
    expect(nome(el, "e1").hasAttribute("aria-expanded")).toBe(false);
    expect(nome(el, "e1").hasAttribute("aria-controls")).toBe(false);
    expect(nome(el, "e1").getAttribute("aria-label")).toBe("Abrir processo de Maria Alves");
    const resumo = el.querySelector(`#${nome(el, "e1").getAttribute("aria-describedby")}`)!;
    expect(texto(resumo)).toContain("FARMAURORA");
    expect(nome(el, "e1").getAttribute("data-linha-processo")).toBe("e1");
  });

  it("Pagamento, Editar e Excluir da linha continuam e NÃO abrem o processo", async () => {
    const { el, pedidos } = lista(() => ({}));
    el.querySelector<HTMLButtonElement>("#select-pagamento-e1")!.click();
    await nextTick();
    Array.from(el.querySelectorAll<HTMLElement>("#select-pagamento-e1-listbox [role='option']"))
      .find((o) => o.textContent?.trim() === "Pago")!
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await nextTick();
    el.querySelector<HTMLButtonElement>("#btn-edit-processo-entregue-e1")!.click();
    el.querySelector<HTMLButtonElement>("#btn-delete-processo-entregue-e1")!.click();
    await nextTick();
    Array.from(document.querySelectorAll<HTMLButtonElement>("[data-overlay='modal'] button"))
      .find((b) => b.textContent?.trim() === "Sim, excluir")!
      .click();
    await nextTick();
    expect(pedidos).toEqual([
      ["patch", "e1"],
      ["edit", "e1"],
      ["delete", "e1"],
    ]);
  });

  it("a linha do processo aberto fica marcada (só ela)", async () => {
    const aberto = ref("");
    const { el } = lista(() => ({ selecionadoId: aberto.value }));
    expect(marcadas(el)).toEqual([]);
    aberto.value = "e2";
    await nextTick();
    expect(Array.from(el.querySelectorAll("[data-selecionada='true']")).map((n) => n.id)).toEqual(["processo-delivered-e2"]);
    expect(el.querySelector("#processo-delivered-e2")!.className).toContain("bg-accent-dark/10");
    expect(el.querySelector("#processo-delivered-e1")!.className).not.toContain("bg-accent-dark/10");
    expect(nome(el, "e2").getAttribute("aria-current")).toBe("true");
  });

  it("HTML válido e sem blocos dentro do botão do nome; somente leitura: o nome é o único botão da linha", () => {
    const { el } = lista(() => ({}));
    expect(el.querySelectorAll("button button, button a, a button, button input, button select, button div, button p")).toHaveLength(0);
    document.body.innerHTML = "";
    const leitura = lista(() => ({ readonly: true })).el;
    expect(Array.from(leitura.querySelectorAll("#processo-delivered-e1 button")).map((b) => b.id)).toEqual(["btn-toggle-entregue-e1"]);
  });
});
