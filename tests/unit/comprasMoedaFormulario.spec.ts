// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import CompraNovaDialogo from "../../app/components/compras/CompraNovaDialogo.vue";
import type { Compra, CompraSalvarDTO } from "../../shared/types/compra";
import { compraParaResumoEntrada, montarResumoCompra } from "../../shared/utils/compraResumo";
import { validarCompraSalvar } from "../../shared/utils/compraValidacao";
import { clicar, compraComUmMedicamento, compraDeTeste, digitar, itemDeTeste, montarFormulario, q, qa, texto, type FormularioMontado } from "./helpers/montarFormulario";

// A moeda no FORMULÁRIO REAL (ligado ao editor real): um seletor por linha de valor, uma moeda só (a da compra), o prefixo dos campos, o
// salvamento e o resumo ao vivo (a tela e o "Copiar resumo"). Dados fictícios (TESTE).

let montado: FormularioMontado | null = null;
let dialogo: App | null = null;
afterEach(() => {
  montado?.desmontar();
  montado = null;
  dialogo?.unmount();
  dialogo = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const SELETORES = ["compra-moeda-valor-unitario", "compra-moeda-valor-real", "compra-moeda-frete", "compra-moeda-frete-real"] as const;
const LINHAS_DE_VALOR = ["valor_unitario", "valor_real", "frete", "frete_real"] as const;

const doisMedicamentos = (extra: Partial<Compra> = {}): Compra =>
  compraComUmMedicamento({
    frete: 1234567.89,
    freteReal: 0,
    itens: [itemDeTeste(1, { medicamento: "MED TESTE A", valorUnitario: 8.83, valorReal: null }), itemDeTeste(2, { medicamento: "MED TESTE B", valorUnitario: 12.4, valorReal: 8.5 })],
    ...extra,
  });

/** O que cada um dos 4 seletores marca. */
const marcadas = (): string[] => SELETORES.map((id) => texto(q(`#${id} [role=radio][aria-checked="true"]`)));
const prefixos = (): string[] => qa<HTMLElement>("#compra-campos [data-prefixo-moeda]").map((p) => texto(p));
const camposDeDinheiro = (): HTMLInputElement[] => qa<HTMLElement>("#compra-campos [data-prefixo-moeda]").map((p) => p.parentElement!.querySelector("input")!);
const valoresDaCompra = (c: Compra): unknown => [c.frete, c.freteReal, ...c.itens.map((i) => [i.valorUnitario, i.valorReal])];

describe("um seletor por linha de valor", () => {
  it.each([
    ["1 medicamento", compraComUmMedicamento(), 4],
    ["2 medicamentos", doisMedicamentos(), 6],
  ])("%s: exatamente 4 seletores, um em cada linha de valor", (_nome, compra, campos) => {
    montado = montarFormulario(compra);
    expect(qa("#compra-campos [data-seletor-moeda]")).toHaveLength(4);
    expect(LINHAS_DE_VALOR.map((l) => qa(`[data-linha="${l}"] [data-seletor-moeda] [role=radiogroup]`).map((g) => g.id))).toEqual(SELETORES.map((id) => [id]));
    expect(prefixos()).toHaveLength(campos);
    const ids = qa<HTMLElement>("#compra-campos [id]").map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("o seletor vem ANTES do primeiro campo da linha, fora dos grupos 'Med. N'", () => {
    montado = montarFormulario(doisMedicamentos());
    for (const linha of LINHAS_DE_VALOR) {
      const seletor = q<HTMLElement>(`[data-linha="${linha}"] [data-seletor-moeda]`)!;
      const campo = q<HTMLElement>(`[data-linha="${linha}"] input`)!;
      expect(seletor.compareDocumentPosition(campo) & Node.DOCUMENT_POSITION_FOLLOWING, linha).toBeTruthy();
      expect(seletor.closest('[role="group"][aria-label^="Med."]'), linha).toBeNull();
    }
  });

  it("posição pela largura da ÁREA DO CONTROLE (@container): acima por padrão e à esquerda, alinhado ao topo, a partir de 27rem (seletor de 12rem + 0,5rem + campo de 14,5rem)", () => {
    montado = montarFormulario(compraComUmMedicamento());
    for (const linha of LINHAS_DE_VALOR) {
      const area = q<HTMLElement>(`[data-linha="${linha}"] [data-com-lateral]`)!;
      expect(area.className.split(" "), linha).toContain("@container");
      const caixa = area.firstElementChild as HTMLElement;
      expect(caixa.className.split(" "), linha).toEqual(expect.arrayContaining(["flex", "flex-col", "@min-[27rem]:flex-row", "@min-[27rem]:items-start"]));
      expect(caixa.className, linha).not.toMatch(/(^|\s)(sm|md|lg|xl):/); // não é a largura da JANELA que decide
      expect(caixa.firstElementChild!.hasAttribute("data-seletor-moeda"), linha).toBe(true);
      const aoLado = caixa.lastElementChild as HTMLElement;
      expect(aoLado.hasAttribute("data-ao-lado"), linha).toBe(true);
      expect(aoLado.className.split(" "), linha).toEqual(expect.arrayContaining(["min-w-0", "@min-[27rem]:flex-1"]));
      expect(aoLado.querySelector("[data-prefixo-moeda]"), linha).not.toBeNull();
    }
  });

  it("a regra de posição soma a largura do seletor (w-48 = 12rem) + o espaço (gap-2 = 0,5rem) + o campo mínimo de 14,5rem = 27rem", () => {
    montado = montarFormulario(compraComUmMedicamento());
    const caixa = q<HTMLElement>(`[data-linha="frete"] [data-com-lateral]`)!.firstElementChild as HTMLElement;
    const seletor = caixa.firstElementChild as HTMLElement;
    const classesDoSeletor = seletor.className.split(" ");
    expect(classesDoSeletor).toContain("w-48");
    expect(caixa.className.split(" ")).toContain("@min-[27rem]:gap-2"); // 0,5rem entre o seletor e o campo (só quando ficam lado a lado)
    const largura = Number(/^w-(\d+)$/.exec(classesDoSeletor.find((c) => /^w-\d+$/.test(c))!)![1]) / 4; // w-48 = 48 × 0,25rem
    const limite = Number(/@min-\[(\d+(?:\.\d+)?)rem\]:flex-row/.exec(caixa.className)![1]);
    expect(largura).toBe(12);
    expect(limite).toBe(largura + 0.5 + 14.5);
  });

  it("só as 4 linhas de valor ganham o espaço lateral", () => {
    montado = montarFormulario(doisMedicamentos());
    expect(qa("#compra-campos [data-com-lateral]").map((e) => e.closest("[data-linha]")!.getAttribute("data-linha"))).toEqual([...LINHAS_DE_VALOR]);
  });
});

describe("a moeda é UMA, a da compra", () => {
  it.each(SELETORES)("trocar em %s muda os 4 seletores e todos os prefixos, na ida e na volta", async (seletor) => {
    montado = montarFormulario(doisMedicamentos());
    expect(marcadas()).toEqual(["USD", "USD", "USD", "USD"]);
    await clicar(`#${seletor}-EUR`);
    expect(montado.compra().moeda).toBe("EUR");
    expect(marcadas()).toEqual(["EUR", "EUR", "EUR", "EUR"]);
    expect(prefixos()).toEqual(Array(6).fill("€"));
    await clicar(`#${seletor}-USD`);
    expect(marcadas()).toEqual(["USD", "USD", "USD", "USD"]);
    expect(prefixos()).toEqual(Array(6).fill("US$"));
    expect(montado.mudancas).toEqual([{ moeda: "EUR" }, { moeda: "USD" }]); // SÓ a moeda vai na mudança
  });

  it.each(SELETORES)("a moeda tem 3 opções em cada linha e trocar em %s (USD → EUR → JPY → USD) muda os 4 seletores e todos os prefixos juntos", async (seletor) => {
    montado = montarFormulario(doisMedicamentos());
    expect(qa(`#${seletor} [role=radio]`).map((r) => texto(r))).toEqual(["USD", "EUR", "JPY"]);
    await clicar(`#${seletor}-EUR`);
    expect(marcadas()).toEqual(["EUR", "EUR", "EUR", "EUR"]);
    expect(prefixos()).toEqual(Array(6).fill("€"));
    await clicar(`#${seletor}-JPY`);
    expect(montado.compra().moeda).toBe("JPY");
    expect(marcadas()).toEqual(["JPY", "JPY", "JPY", "JPY"]);
    expect(prefixos()).toEqual(Array(6).fill("¥"));
    await clicar(`#${seletor}-USD`);
    expect(marcadas()).toEqual(["USD", "USD", "USD", "USD"]);
    expect(montado.mudancas).toEqual([{ moeda: "EUR" }, { moeda: "JPY" }, { moeda: "USD" }]); // SÓ a moeda vai na mudança
  });

  it("trocar para o iene NÃO converte, não arredonda e não zera: o texto dos campos e os valores da compra ficam iguais, inclusive os grandes", async () => {
    montado = montarFormulario(doisMedicamentos({ frete: 150000000, itens: [itemDeTeste(1, { medicamento: "MED TESTE A", valorUnitario: 201341, valorReal: 30000000.5 })] }));
    const textos = camposDeDinheiro().map((c) => c.value);
    expect(textos).toContain("150.000.000,00");
    expect(textos).toContain("30.000.000,50");
    const valores = JSON.stringify(valoresDaCompra(montado.compra()));
    for (const clique of ["#compra-moeda-frete-JPY", "#compra-moeda-valor-real-USD", "#compra-moeda-valor-unitario-JPY", "#compra-moeda-frete-real-EUR", "#compra-moeda-frete-JPY"]) {
      await clicar(clique);
      expect(camposDeDinheiro().map((c) => c.value), clique).toEqual(textos);
      expect(JSON.stringify(valoresDaCompra(montado.compra())), clique).toBe(valores);
    }
    expect(montado.compra().moeda).toBe("JPY");
  });

  it("trocar NÃO converte, não arredonda e não zera: o texto dos campos e os valores da compra ficam iguais", async () => {
    montado = montarFormulario(doisMedicamentos());
    const textos = camposDeDinheiro().map((c) => c.value);
    expect(textos).toEqual(["8,83", "12,40", "", "8,50", "1.234.567,89", "0,00"]);
    const valores = JSON.stringify(valoresDaCompra(montado.compra()));
    for (const clique of ["#compra-moeda-frete-EUR", "#compra-moeda-valor-real-USD", "#compra-moeda-valor-unitario-EUR"]) {
      await clicar(clique);
      expect(camposDeDinheiro().map((c) => c.value), clique).toEqual(textos);
      expect(JSON.stringify(valoresDaCompra(montado.compra())), clique).toBe(valores);
    }
    expect(montado.compra().moeda).toBe("EUR");
  });

  it("não pede confirmação: um clique já troca", async () => {
    const confirmar = vi.fn(() => false);
    vi.stubGlobal("confirm", confirmar);
    montado = montarFormulario(doisMedicamentos());
    await clicar("#compra-moeda-frete-EUR");
    expect(montado.compra().moeda).toBe("EUR");
    expect(confirmar).not.toHaveBeenCalled();
    expect(q("[role=dialog], [role=alertdialog]")).toBeNull();
  });

  it("abrir uma compra em iene mostra JPY e '¥' em todos os campos; depois outra em dólar mostra a dela", async () => {
    montado = montarFormulario(doisMedicamentos({ moeda: "JPY" }));
    expect(marcadas()).toEqual(["JPY", "JPY", "JPY", "JPY"]);
    expect(prefixos()).toEqual(Array(6).fill("¥"));
    await montado.trocarCompra(doisMedicamentos({ id: "cmp_teste_000003", moeda: "USD" }));
    expect(marcadas()).toEqual(["USD", "USD", "USD", "USD"]);
    expect(prefixos()).toEqual(Array(6).fill("US$"));
    expect(montado.mudancas).toEqual([]);
  });

  it("abrir outra compra mostra a moeda DELA (nada fica guardado nas linhas)", async () => {
    montado = montarFormulario(doisMedicamentos({ moeda: "EUR" }));
    expect(marcadas()).toEqual(["EUR", "EUR", "EUR", "EUR"]);
    expect(prefixos()).toEqual(Array(6).fill("€"));
    await montado.trocarCompra(doisMedicamentos({ id: "cmp_teste_000002", moeda: "USD" }));
    expect(marcadas()).toEqual(["USD", "USD", "USD", "USD"]);
    expect(prefixos()).toEqual(Array(6).fill("US$"));
    expect(montado.mudancas).toEqual([]);
  });

  it("compra lida sem o campo aparece em USD, sem gravar nada sozinha", () => {
    const semMoeda = doisMedicamentos();
    delete (semMoeda as Partial<Compra>).moeda;
    montado = montarFormulario(semMoeda);
    expect(marcadas()).toEqual(["USD", "USD", "USD", "USD"]);
    expect(prefixos()).toEqual(Array(6).fill("US$"));
    expect(montado.mudancas).toEqual([]);
  });

  it.each<[string, Partial<Compra>, boolean]>([
    ["compra cancelada", { cancelada: true }, true],
    ["quem só lê", {}, false],
  ])("%s: os 4 seletores ficam desabilitados (como os campos de dinheiro) e o clique não muda nada", async (_nome, extra, podeEditar) => {
    montado = montarFormulario(doisMedicamentos({ moeda: "EUR", ...extra }), { podeEditar });
    const radios = qa<HTMLButtonElement>("#compra-campos [data-seletor-moeda] [role=radio]");
    expect(radios).toHaveLength(12);
    expect(radios.every((r) => r.disabled)).toBe(true);
    expect(camposDeDinheiro().every((c) => c.disabled)).toBe(true);
    for (const id of SELETORES) await clicar(`#${id}-USD`);
    expect(montado.mudancas).toEqual([]);
    expect(montado.compra().moeda).toBe("EUR");
    expect(prefixos()).toEqual(Array(6).fill("€"));
  });

  it("quem pode editar uma compra ativa tem os seletores habilitados", () => {
    montado = montarFormulario(doisMedicamentos());
    expect(qa<HTMLButtonElement>("#compra-campos [data-seletor-moeda] [role=radio]").some((r) => r.disabled)).toBe(false);
  });
});

describe("salvamento", () => {
  it("ida e volta: o que o formulário envia ao salvar leva a moeda, passa na validação do servidor e a compra devolvida aparece igual", async () => {
    const inicial = doisMedicamentos();
    const corpos: CompraSalvarDTO[] = [];
    montado = montarFormulario(inicial, {
      salvar: async (_id, corpo) => {
        // O que chega ao servidor é o JSON; ele valida e devolve a compra com o que gravou.
        const recebido = JSON.parse(JSON.stringify(corpo)) as CompraSalvarDTO;
        corpos.push(recebido);
        const validado = validarCompraSalvar(recebido);
        if (!validado.ok) throw new Error(validado.erro);
        return { ...inicial, ...validado.valor.campos, updatedAt: `2026-11-19T14:00:0${corpos.length}.000Z` };
      },
    });
    await clicar("#compra-moeda-valor-real-EUR");
    expect(await montado.editor.flush()).toBe(true);
    expect(corpos).toHaveLength(1);
    expect(corpos[0]!.moeda).toBe("EUR");
    expect([corpos[0]!.frete, corpos[0]!.freteReal, ...corpos[0]!.itens!.map((i) => [i.valorUnitario, i.valorReal])]).toEqual([1234567.89, 0, [8.83, null], [12.4, 8.5]]);

    await clicar("#compra-moeda-frete-USD");
    expect(await montado.editor.flush()).toBe(true);
    expect(corpos.map((c) => c.moeda)).toEqual(["EUR", "USD"]);

    await montado.trocarCompra({ ...inicial, moeda: corpos[0]!.moeda! });
    expect(marcadas()).toEqual(["EUR", "EUR", "EUR", "EUR"]);
  });

  it("o iene vai no corpo do salvamento, passa na validação do servidor e o valor grande vai inteiro", async () => {
    const inicial = doisMedicamentos();
    const corpos: CompraSalvarDTO[] = [];
    montado = montarFormulario(inicial, {
      salvar: async (_id, corpo) => {
        const recebido = JSON.parse(JSON.stringify(corpo)) as CompraSalvarDTO;
        corpos.push(recebido);
        const validado = validarCompraSalvar(recebido);
        if (!validado.ok) throw new Error(validado.erro);
        return { ...inicial, ...validado.valor.campos, updatedAt: "2026-12-15T14:00:00.000Z" };
      },
    });
    await clicar("#compra-moeda-frete-real-JPY");
    await digitar("#compra-frete", "150.000.000,00");
    expect(await montado.editor.flush()).toBe(true);
    expect(corpos.at(-1)!.moeda).toBe("JPY");
    expect(corpos.at(-1)!.frete).toBe(150000000);
  });

  it("numa compra em euro, mexer em outro campo continua enviando 'EUR'", async () => {
    const corpos: CompraSalvarDTO[] = [];
    const inicial = doisMedicamentos({ moeda: "EUR" });
    montado = montarFormulario(inicial, {
      salvar: async (_id, corpo) => {
        corpos.push(corpo);
        return inicial;
      },
    });
    await digitar("#compra-frete", "150");
    await montado.editor.flush();
    expect(corpos.map((c) => [c.moeda, c.frete])).toEqual([["EUR", 150]]);
  });
});

describe("resumo ao vivo (sem esperar salvar)", () => {
  const linha = (id: string): string => texto(q(`#compra-resumo [data-resumo-linha="${id}"]`));

  it("a tela passa para euro e volta para o dólar na mesma hora", async () => {
    const salvar = vi.fn(async () => compraDeTeste());
    montado = montarFormulario(compraDeTeste({ frete: 8.83 }), { comResumo: true, salvar });
    expect(linha("frete")).toBe("Frete: US$ 8,83");
    await clicar("#compra-moeda-frete-EUR");
    await nextTick();
    expect(linha("frete")).toBe("Frete: € 8,83 Euros");
    expect(linha("valor_unitario")).toBe("Valor Unitário: € 10,00 Euros");
    expect(linha("valor_real")).toBe("Valor Real: € 120,00 Euros");
    expect(linha("frete_real")).toBe("Valor real do Frete: € 120,50 Euros");
    await clicar("#compra-moeda-valor-unitario-USD");
    await nextTick();
    expect(linha("frete")).toBe("Frete: US$ 8,83");
    expect(texto(q("#compra-resumo"))).not.toMatch(/€|Euros/);
    expect(salvar).not.toHaveBeenCalled(); // nada precisou ser salvo
  });

  it("a tela passa para iene com '¥ ... Ienes' em CADA valor e volta ao dólar sem sobrar palavra", async () => {
    montado = montarFormulario(compraDeTeste({ frete: 150000 }), { comResumo: true, salvar: vi.fn(async () => compraDeTeste()) });
    await clicar("#compra-moeda-frete-JPY");
    await nextTick();
    expect(linha("frete")).toBe("Frete: ¥ 150.000,00 Ienes");
    expect(linha("valor_unitario")).toBe("Valor Unitário: ¥ 10,00 Ienes");
    expect(texto(q("#compra-resumo"))).not.toMatch(/US\$|€|Euros/);
    await clicar("#compra-moeda-frete-USD");
    await nextTick();
    expect(linha("frete")).toBe("Frete: US$ 150.000,00");
    expect(texto(q("#compra-resumo"))).not.toMatch(/¥|Ienes/);
  });

  it("'Copiar resumo' copia o texto na moeda que está no formulário", async () => {
    const writeText = vi.fn(async (_texto: string) => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    montado = montarFormulario(compraDeTeste({ frete: 8.83 }), { comResumo: true });
    await clicar("#compra-moeda-frete-EUR");
    await clicar("#btn-copiar-resumo");
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copiado = writeText.mock.calls[0]![0];
    expect(copiado).toContain("Frete: € 8,83 Euros");
    expect(copiado).not.toContain("US$");
    expect(copiado).toBe(montarResumoCompra(compraParaResumoEntrada(montado.compra(), null)));
  });
});

describe("compra nova e duplicada", () => {
  it.each(["nova", "duplicar"] as const)("a caixinha do Nº da compra (%s) não tem seletor de moeda", async (tipo) => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    dialogo = createApp(defineComponent({ render: () => h(CompraNovaDialogo, { tipo, rotuloMes: "Novembro/2026", sugestao: 4, maior: 3, erro: null, ocupado: false }) }));
    dialogo.mount(el);
    await nextTick();
    const tudo = document.body.textContent ?? "";
    expect(tudo).toMatch(/Nº/);
    expect(tudo).not.toMatch(/USD|EUR|Moeda/i);
    expect(qa("[role=radiogroup], [data-seletor-moeda]")).toHaveLength(0);
  });
});
