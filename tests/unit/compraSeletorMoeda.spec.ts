// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, type App, type VNode } from "vue";
import CampoDinheiro from "../../app/components/compras/CampoDinheiro.vue";
import CompraSeletorMoeda from "../../app/components/compras/CompraSeletorMoeda.vue";
import { MOEDA_OPTIONS } from "../../app/utils/pagamentoOptions";
import type { Moeda } from "../../shared/types/Pagamento";

// Os dois componentes da moeda da Compra, sozinhos: o seletor "USD | EUR" e o campo de dinheiro com o prefixo da moeda. Dados fictícios (TESTE).

let apps: App[] = [];
afterEach(() => {
  for (const app of apps) app.unmount();
  apps = [];
  document.body.innerHTML = "";
});

function montar(desenhar: () => VNode | VNode[]): void {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(defineComponent({ render: desenhar }));
  app.mount(el);
  apps.push(app);
}

const q = <T extends Element>(sel: string): T => document.querySelector<T>(sel)!;
const radios = (id: string): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>(`#${id} [role=radio]`)];
const marcadas = (id: string): string[] => radios(id).map((r) => r.getAttribute("aria-checked")!);

describe("CompraSeletorMoeda", () => {
  function montarSeletor(inicial: Moeda = "USD", desabilitado = false) {
    const moeda = ref<Moeda>(inicial);
    const trocas: Moeda[] = [];
    montar(() =>
      h(CompraSeletorMoeda, {
        id: "compra-moeda-frete",
        modelValue: moeda.value,
        desabilitado,
        "onUpdate:modelValue": (m: Moeda) => {
          trocas.push(m);
          moeda.value = m;
        },
      }),
    );
    return { moeda, trocas };
  }

  it("um radiogroup com o id da linha, o nome acessível e SÓ as opções 'USD' e 'EUR' (rótulos curtos)", () => {
    montarSeletor();
    const grupo = q<HTMLElement>("#compra-moeda-frete");
    expect(grupo.getAttribute("role")).toBe("radiogroup");
    expect(grupo.getAttribute("aria-label")).toBe("Moeda da compra, vale para todos os valores");
    expect(radios("compra-moeda-frete").map((r) => [r.id, r.textContent!.trim()])).toEqual([
      ["compra-moeda-frete-USD", "USD"],
      ["compra-moeda-frete-EUR", "EUR"],
    ]);
    expect(radios("compra-moeda-frete").every((r) => r.type === "button")).toBe(true);
  });

  it("marca a moeda recebida e a acompanha quando ela muda de fora (sem estado próprio)", async () => {
    const { moeda, trocas } = montarSeletor("EUR");
    expect(marcadas("compra-moeda-frete")).toEqual(["false", "true"]);
    moeda.value = "USD";
    await nextTick();
    expect(marcadas("compra-moeda-frete")).toEqual(["true", "false"]);
    expect(trocas).toEqual([]);
  });

  it("clicar na outra avisa a troca; clicar na que já está marcada não avisa nada", async () => {
    const { trocas } = montarSeletor("USD");
    q<HTMLButtonElement>("#compra-moeda-frete-USD").click();
    await nextTick();
    expect(trocas).toEqual([]);
    q<HTMLButtonElement>("#compra-moeda-frete-EUR").click();
    await nextTick();
    q<HTMLButtonElement>("#compra-moeda-frete-EUR").click();
    await nextTick();
    expect(trocas).toEqual(["EUR"]);
    expect(marcadas("compra-moeda-frete")).toEqual(["false", "true"]);
  });

  it("teclado: só a marcada entra no Tab e as setas trocam", async () => {
    const { trocas } = montarSeletor("USD");
    expect(radios("compra-moeda-frete").map((r) => r.getAttribute("tabindex"))).toEqual(["0", "-1"]);
    q<HTMLElement>("#compra-moeda-frete-USD").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await nextTick();
    expect(trocas).toEqual(["EUR"]);
    expect(radios("compra-moeda-frete").map((r) => r.getAttribute("tabindex"))).toEqual(["-1", "0"]);
  });

  it("desabilitado: nem clique nem seta trocam", async () => {
    const { trocas } = montarSeletor("EUR", true);
    expect(radios("compra-moeda-frete").every((r) => r.disabled)).toBe(true);
    expect(q("#compra-moeda-frete").getAttribute("aria-disabled")).toBe("true");
    q<HTMLButtonElement>("#compra-moeda-frete-USD").click();
    q<HTMLElement>("#compra-moeda-frete-EUR").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    await nextTick();
    expect(trocas).toEqual([]);
    expect(marcadas("compra-moeda-frete")).toEqual(["false", "true"]);
  });

  it.each([undefined, "", "GBP", "eur"])("moeda ausente ou desconhecida (%j) aparece como USD", (ruim) => {
    montarSeletor(ruim as never);
    expect(marcadas("compra-moeda-frete")).toEqual(["true", "false"]);
  });

  it("largura fixa que não encolhe, sem classe max-w-", () => {
    montarSeletor();
    const caixa = q<HTMLElement>("[data-seletor-moeda]");
    expect(caixa.className.split(" ")).toEqual(expect.arrayContaining(["w-32", "shrink-0"]));
    expect(caixa.outerHTML).not.toMatch(/(^|[\s"'])max-w-/);
  });

  it("as opções do seletor de Pagamentos continuam com os rótulos longos (não foram mexidas)", () => {
    expect(MOEDA_OPTIONS.map((o) => o.label)).toEqual(["Dólar · USD", "Euro · EUR"]);
  });
});

describe("CampoDinheiro: o prefixo é o símbolo da moeda", () => {
  function montarCampo(inicial: Moeda | undefined, valor: number | null = 1234567.89) {
    const moeda = ref<Moeda | undefined>(inicial);
    const emitidos: Array<number | null> = [];
    montar(() => h(CampoDinheiro, { id: "campo", modelValue: valor, ...(moeda.value === undefined ? {} : { moeda: moeda.value }), "onUpdate:modelValue": (v: number | null) => emitidos.push(v) }));
    return { moeda, emitidos };
  }
  const prefixo = (): HTMLElement => q<HTMLElement>("[data-prefixo-moeda]");

  it.each<[string, Moeda | undefined, string]>([
    ["USD", "USD", "US$"],
    ["EUR", "EUR", "€"],
    ["sem a prop", undefined, "US$"],
    ["desconhecida", "GBP" as Moeda, "US$"],
    ["minúscula", "eur" as Moeda, "US$"],
  ])("%s → prefixo %j", (_nome, moeda, simbolo) => {
    montarCampo(moeda);
    expect(prefixo().textContent!.trim()).toBe(simbolo);
  });

  it("o prefixo continua decorativo e dentro do campo, que mantém o mesmo recuo", () => {
    montarCampo("EUR");
    expect(prefixo().getAttribute("aria-hidden")).toBe("true");
    expect(prefixo().className).toContain("pointer-events-none");
    expect(prefixo().parentElement!.querySelector("input")!.getAttribute("style")).toContain("padding-left: 2.75rem");
  });

  it("trocar a moeda muda SÓ o símbolo: o texto do campo fica igual (inclusive no meio da digitação) e nenhum valor é emitido", async () => {
    const { moeda, emitidos } = montarCampo("USD", null);
    const campo = q<HTMLInputElement>("#campo");
    campo.value = "8,835";
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    const antes = emitidos.length;
    for (const nova of ["EUR", "USD", "EUR"] as const) {
      moeda.value = nova;
      await nextTick();
      expect(campo.value, nova).toBe("8,835");
    }
    expect(prefixo().textContent!.trim()).toBe("€");
    expect(emitidos).toHaveLength(antes);
  });
});
