import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { CompraBusca, ItemCompraBusca } from "../../shared/types/compra";
import { camposPesquisaveisDaCompra, compraCasaBusca, compraCasaTermo, prepararBusca, separarPalavras } from "../../app/utils/compraBusca";
import { criarTermoBusca } from "../../app/utils/processoBusca";
import { normalizeText } from "../../app/utils/search";

// normalizeText de verdade, só que vigiada: é por ela que se conta quando o texto pesquisável de uma compra é calculado.
vi.mock("../../app/utils/search", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../app/utils/search")>();
  return { ...real, normalizeText: vi.fn(real.normalizeText) };
});
const espiao = vi.mocked(normalizeText);

// A regra da busca de Compras. Todos os dados são FICTÍCIOS.

const item = (medicamento: string, laboratorio = "", brand = ""): ItemCompraBusca => ({ medicamento, laboratorio, brand });

/** Uma compra sem nada preenchido: cada teste liga só o que quer achar. */
function compra(extra: Partial<CompraBusca> = {}): CompraBusca {
  return {
    id: "cmp_teste",
    anoMes: "2026-11",
    sequencia: 1,
    cancelada: false,
    numeroOrdens: 1,
    moeda: "USD",
    atualizadoEm: "2026-11-19T12:00:00.000Z",
    paciente: "",
    processoNumero: "",
    compraParticular: false,
    medico: "",
    localAplicacao: "",
    entrega: "",
    contatos: "",
    pendencias: [],
    observacoes: "",
    consultor: "",
    responsavel: "",
    despachante: "",
    fornecedor: "",
    envio: "",
    cia: "",
    recorrente: false,
    isencao: false,
    itens: [],
    ...extra,
  };
}

/** Os nomes das compras (do dicionário) que a busca acha. */
const achados = (compras: Record<string, CompraBusca>, texto: string): string[] =>
  Object.entries(compras)
    .filter(([, c]) => compraCasaBusca(c, texto))
    .map(([nome]) => nome);

const CNJ = "1013419-95.2026.8.26.0100";

// ── Os casos combinados ───────────────────────────────────────────────────────────────────────────

describe("os casos combinados", () => {
  const BASE: Record<string, CompraBusca> = {
    fedex: compra({ sequencia: 3, envio: "Courier Formal", cia: "FedEx", fornecedor: "Fornecedor Alfa" }),
    dhl: compra({ sequencia: 4, envio: "Courier Formal", cia: "DHL", fornecedor: "Fornecedor Alfa" }),
    poros8: compra({ sequencia: 8, fornecedor: "Poros", anoMes: "2026-11" }),
    poros8deOutubro: compra({ sequencia: 8, fornecedor: "Poros", anoMes: "2026-10" }),
    poros18: compra({ sequencia: 18, fornecedor: "Poros" }),
    outro8: compra({ sequencia: 8, fornecedor: "Fornecedor Beta" }),
    dose8comEspaco: compra({ sequencia: 20, itens: [item("MEDICAMENTO TESTE 8 mg")] }),
    dose8colada: compra({ sequencia: 21, itens: [item("MEDICAMENTO TESTE 8mg")] }),
    numero400: compra({ sequencia: 400 }),
    trecho400: compra({ sequencia: 22, itens: [item("MEDICAMENTO TESTE 400 MG")] }),
    // Tem "8" no telefone, no processo, no endereço, na dose maior e nas observações, mas é a compra 5.
    cheiaDeOitos: compra({
      sequencia: 5,
      fornecedor: "Poros",
      contatos: "11 98888-0008",
      processoNumero: CNJ,
      itens: [item("MEDICAMENTO TESTE 80mg"), item("OUTRO TESTE 2,8 mg")],
      entrega: "Rua Teste, 8",
      observacoes: "8 ampolas no dia 08/11, sala 8",
    }),
    pazinib: compra({ sequencia: 6, itens: [item("PAZINIB TESTE 400mg", "Laboratorio Teste", "Referência")] }),
    outroMedicamento: compra({ sequencia: 7, itens: [item("LENVATINIBE TESTE 10 mg")] }),
    rebecaIsenta: compra({ sequencia: 9, responsavel: "Rebeca", isencao: true }),
    rebecaSemIsencao: compra({ sequencia: 10, responsavel: "Rebeca" }),
    cancelada: compra({ sequencia: 11, cancelada: true, anoMes: "2026-09" }),
  };

  it.each<[string, string[]]>([
    ["fedex", ["fedex"]],
    ["FEDEX", ["fedex"]],
    ["fédex", ["fedex"]],
    ["poros 08", ["poros8", "poros8deOutubro"]],
    ["08 poros", ["poros8", "poros8deOutubro"]],
    ["poros compra 08", ["poros8", "poros8deOutubro"]],
    ["pazinib", ["pazinib"]],
    ["PaZiNiB", ["pazinib"]],
    ["azini", ["pazinib"]],
    ["rebeca isencao", ["rebecaIsenta"]],
    ["rebeca isenção", ["rebecaIsenta"]],
    ["Rebeca Isenção", ["rebecaIsenta"]],
    ["08", ["poros8", "poros8deOutubro", "outro8"]],
    ["8", ["poros8", "poros8deOutubro", "outro8", "dose8comEspaco", "dose8colada"]],
    ["1", []],
    ["11", ["cancelada"]],
    ["compra 8", ["poros8", "poros8deOutubro", "outro8"]],
    ["compra 08", ["poros8", "poros8deOutubro", "outro8"]],
    ["compra8", ["poros8", "poros8deOutubro", "outro8"]],
    ["compra nº 8", ["poros8", "poros8deOutubro", "outro8"]],
    ["compra n° 8", ["poros8", "poros8deOutubro", "outro8"]],
    ["compra #8", ["poros8", "poros8deOutubro", "outro8"]],
    ["400", ["numero400", "trecho400", "pazinib"]],
    ["cancelada", ["cancelada"]],
    ["cancelad", ["cancelada"]],
  ])("%j", (texto, esperado) => {
    expect(achados(BASE, texto)).toEqual(esperado);
  });

  it("'compra' sozinha acha TODAS", () => {
    expect(achados(BASE, "compra")).toEqual(Object.keys(BASE));
  });

  it("o mês não decide nada: a mesma compra é achada em qualquer mês, e o nome do mês não é pesquisável", () => {
    for (const anoMes of ["2025-01", "2026-10", "2027-12"]) expect(compraCasaBusca(compra({ anoMes, fornecedor: "Poros" }), "poros")).toBe(true);
    for (const texto of ["novembro", "2026-11", "11/2026"]) expect(compraCasaBusca(compra({ anoMes: "2026-11" }), texto), texto).toBe(false);
  });
});

// ── Regra geral ───────────────────────────────────────────────────────────────────────────────────

describe("regra geral: palavras em E, sem acento nem maiúscula, trecho em qualquer campo", () => {
  const c = compra({ paciente: "João da Conceição TESTE", fornecedor: "Poros", medico: "Dra. Inês", itens: [item("KEYTRUDA TESTE", "Laboratório São Teste", "Bioequivalente")] });

  it.each(["joao", "JOÃO", "conceicao poros", "poros conceicao", "ines keytruda joao", "sao teste", "bioequi", "eytrud", "  poros    joao  "])("acha com %j", (texto) => {
    expect(compraCasaBusca(c, texto)).toBe(true);
  });

  it("TODAS as palavras precisam casar: uma que não existe derruba o resultado", () => {
    expect(compraCasaBusca(c, "joao poros")).toBe(true);
    expect(compraCasaBusca(c, "joao poros fedex")).toBe(false);
    expect(compraCasaBusca(c, "fedex joao")).toBe(false);
  });

  it("uma palavra nunca atravessa dois campos", () => {
    expect(compraCasaBusca(compra({ paciente: "ANA", fornecedor: "POROS" }), "anaporos")).toBe(false);
  });

  it.each(["", "   ", "-", "...", " - / . , ", "()", "%", "#"])("texto vazio ou só pontuação (%j) acha tudo", (texto) => {
    expect(compraCasaBusca(compra(), texto)).toBe(true);
  });

  it("palavra só de pontuação no meio é ignorada", () => {
    expect(compraCasaBusca(c, "joao - poros /")).toBe(true);
    expect(compraCasaBusca(c, "joao - fedex")).toBe(false);
  });
});

// ── Os campos ─────────────────────────────────────────────────────────────────────────────────────

describe("os campos pesquisáveis", () => {
  const alvo = "Zebrante Teste";
  it.each<[string, Partial<CompraBusca>]>([
    ["paciente", { paciente: alvo }],
    ["processoNumero", { processoNumero: alvo }],
    ["medico", { medico: alvo }],
    ["medicamento", { itens: [item(alvo)] }],
    ["laboratorio", { itens: [item("X", alvo)] }],
    ["brand", { itens: [item("X", "", alvo)] }],
    ["segundo item", { itens: [item("X"), item(alvo)] }],
    ["fornecedor", { fornecedor: alvo }],
    ["consultor", { consultor: alvo }],
    ["responsavel", { responsavel: alvo }],
    ["despachante", { despachante: alvo }],
    ["envio", { envio: alvo }],
    ["cia", { cia: alvo }],
    ["localAplicacao", { localAplicacao: alvo }],
    ["entrega", { entrega: alvo }],
    ["contatos", { contatos: alvo }],
    ["pendencia (qualquer uma)", { pendencias: ["Receita médica", alvo] }],
    ["observacoes", { observacoes: alvo }],
  ])("%s", (_campo, extra) => {
    expect(compraCasaBusca(compra(extra), "zebrante")).toBe(true);
    expect(compraCasaBusca(compra(), "zebrante")).toBe(false);
  });

  it.each<[string, Partial<CompraBusca>, string]>([
    ["cancelada", { cancelada: true }, "cancelada"],
    ["cancelada (digitando)", { cancelada: true }, "cancelad"],
    ["recorrente", { recorrente: true }, "recorrente"],
    ["isenção (com acento)", { isencao: true }, "isenção"],
    ["isenção (sem acento)", { isencao: true }, "isencao"],
    ["particular", { compraParticular: true }, "particular"],
  ])("status %s: só quando a marca está ligada", (_nome, ligado, texto) => {
    expect(compraCasaBusca(compra(ligado), texto)).toBe(true);
    expect(compraCasaBusca(compra(), texto)).toBe(false);
  });

  it("quantidade, temperatura, empresa e observação do termo NÃO são pesquisáveis, nem se chegarem no objeto", () => {
    // A CompraBusca não traz nada disso; aqui eles são forçados no objeto para provar que a busca não os olharia.
    const itemComExtras = { ...item("TESTE"), quantidade: "QUANTIDADEZEBRA 8 ampolas", temperatura: "TEMPERATURAZEBRA 2 a 8" } as ItemCompraBusca;
    const c = { ...compra({ sequencia: 99, itens: [itemComExtras] }), quantidade: "QUANTIDADEZEBRA", temperatura: "TEMPERATURAZEBRA", empresa: "EMPRESAZEBRA", termoObservacao: "TERMOZEBRA" } as CompraBusca;
    expect(camposPesquisaveisDaCompra(c)).toEqual(["teste"]);
    for (const texto of ["zebra", "quantidadezebra", "temperaturazebra", "empresazebra", "termozebra", "ampolas", "8"]) expect(compraCasaBusca(c, texto), texto).toBe(false);
  });

  it("o id, a versão, o mês e o número de ordens NÃO são pesquisáveis", () => {
    const c = compra({ id: "cmp_zebrante", atualizadoEm: "2031-05-05T00:00:00.000Z", anoMes: "2031-05", numeroOrdens: 7 });
    expect(camposPesquisaveisDaCompra(c)).toEqual([]);
    for (const texto of ["zebrante", "cmp", "2031", "7"]) expect(compraCasaBusca(c, texto), texto).toBe(false);
  });
});

// ── A moeda ───────────────────────────────────────────────────────────────────────────────────────

describe("a moeda: só o euro e o iene ganham palavra", () => {
  const BASE: Record<string, CompraBusca> = {
    dolar: compra({ sequencia: 1, paciente: "PACIENTE TESTE UM" }),
    euro: compra({ sequencia: 2, moeda: "EUR", paciente: "PACIENTE TESTE DOIS" }),
    euroCancelada: compra({ sequencia: 3, moeda: "EUR", cancelada: true }),
    iene: compra({ sequencia: 4, moeda: "JPY", paciente: "PACIENTE TESTE TRES" }),
    ieneCancelada: compra({ sequencia: 5, moeda: "JPY", cancelada: true }),
  };

  it.each(["eur", "euro", "euros", "EUR", "Euros", "  euro  ", "éuro"])("%j acha as compras em euro (inclusive a cancelada) e não a de dólar", (texto) => {
    expect(achados(BASE, texto)).toEqual(["euro", "euroCancelada"]);
  });

  it("vale junto com outras palavras (todas precisam casar)", () => {
    expect(achados(BASE, "euro dois")).toEqual(["euro"]);
    expect(achados(BASE, "euro um")).toEqual([]);
    expect(achados(BASE, "cancelada euro")).toEqual(["euroCancelada"]);
  });

  it.each(["iene", "ienes", "Ienes", "IENE", "  iene  ", "iênes"])("%j acha as compras em iene (inclusive a cancelada) e não a de dólar nem a de euro", (texto) => {
    expect(achados(BASE, texto)).toEqual(["iene", "ieneCancelada"]);
  });

  it("'iene' também vale junto com outras palavras (todas precisam casar), e 'euro' continua SÓ no euro", () => {
    expect(achados(BASE, "iene tres")).toEqual(["iene"]);
    expect(achados(BASE, "iene dois")).toEqual([]);
    expect(achados(BASE, "cancelada iene")).toEqual(["ieneCancelada"]);
    for (const texto of ["euro", "euros", "eur"]) expect(achados(BASE, texto), texto).toEqual(["euro", "euroCancelada"]);
  });

  it.each(["jpy", "JPY", "yen", "yenes", "japao"])("%j NÃO ganha sinônimo: não acha compra em iene só pela moeda", (texto) => {
    expect(achados(BASE, texto)).toEqual([]);
  });

  it("'iene' não acha a compra em dólar nem em euro, mesmo com os textos de moeda de antes", () => {
    expect(achados({ dolar: BASE.dolar!, euro: BASE.euro! }, "iene")).toEqual([]);
    expect(achados({ dolar: BASE.dolar!, euro: BASE.euro! }, "ienes")).toEqual([]);
  });

  it.each(["dolar", "dólar", "dolares", "US$", "us$", "usd", "USD"])("%j NÃO ganha sinônimo: não acha compra nenhuma só pela moeda", (texto) => {
    expect(achados(BASE, texto)).toEqual([]);
  });

  it("como antes, 'dolar' e 'US$' acham quem tem isso ESCRITO num campo", () => {
    const escrita = { comTexto: compra({ observacoes: "pagar em dólar, US$ combinado" }), semTexto: compra() };
    for (const texto of ["dolar", "dólar", "US$"]) expect(achados(escrita, texto), texto).toEqual(["comTexto"]);
  });

  it("'€' sozinho é pontuação: continua mostrando todas", () => {
    for (const texto of ["€", " € ", "€ -", "¥", " ¥ ", "¥ -"]) expect(achados(BASE, texto), texto).toEqual(Object.keys(BASE));
  });

  it("a busca por trecho continua valendo: 'euro' também acha quem tem essas letras num campo, mesmo em dólar", () => {
    expect(compraCasaBusca(compra({ itens: [item("X", "EUROFARMA TESTE")] }), "euro")).toBe(true);
  });

  it("os campos pesquisáveis: o euro entra como 'euros', o iene como 'ienes' e o dólar não entra", () => {
    expect(camposPesquisaveisDaCompra(compra({ moeda: "EUR" }))).toEqual(["euros"]);
    expect(camposPesquisaveisDaCompra(compra({ moeda: "JPY" }))).toEqual(["ienes"]);
    expect(camposPesquisaveisDaCompra(compra({ moeda: "USD" }))).toEqual([]);
  });
});

// ── O Nº da compra ────────────────────────────────────────────────────────────────────────────────

describe("'compra N' casa só com o Nº, como número inteiro", () => {
  const FORMAS_DA_COMPRA_8 = [
    "compra 8", "compra 08", "compra8", "compra08", "COMPRA 8", "Compra   08", "compra 008", "(compra 8)", "compra 8,",
    // com "nº" (ordinal), "n°" (grau) ou "#", com ou sem espaço
    "compra nº 8", "compra nº8", "compra nº 08", "COMPRA Nº 8", "compranº8",
    "compra n° 8", "compra n°8", "compra N° 08",
    "compra #8", "compra # 8", "compra #08", "compra#8",
  ];

  it.each(FORMAS_DA_COMPRA_8)("%j acha a 8 e só ela", (texto) => {
    expect(prepararBusca(texto)).toEqual({ numeros: [8], palavras: [] });
    expect(compraCasaBusca(compra({ sequencia: 8 }), texto)).toBe(true);
    for (const sequencia of [1, 18, 80, 88, 108]) expect(compraCasaBusca(compra({ sequencia }), texto), `${texto} × ${sequencia}`).toBe(false);
  });

  it("não olha nenhum campo: a dose, o telefone e as observações não valem para 'compra 8' (em nenhuma forma)", () => {
    const c = compra({ sequencia: 5, itens: [item("TESTE 8mg"), item("TESTE 8 mg")], contatos: "11 8888-0000", observacoes: "compra 8, compra nº 8, compra n° 8 e compra #8 do mês passado" });
    for (const texto of FORMAS_DA_COMPRA_8) expect(compraCasaBusca(c, texto), texto).toBe(false);
  });

  it("'nº' e '#' só valem DEPOIS de 'compra': sozinhos são palavras comuns", () => {
    expect(prepararBusca("nº 8")).toEqual({ numeros: [], palavras: ["nº", "8"] });
    expect(prepararBusca("n° 8")).toEqual({ numeros: [], palavras: ["n°", "8"] });
    expect(prepararBusca("#8")).toEqual({ numeros: [], palavras: ["#8"] });
    expect(prepararBusca("poros #8")).toEqual({ numeros: [], palavras: ["poros", "#8"] });
  });

  it("'1' e 'compra 1' não acham a compra 11", () => {
    for (const texto of ["1", "01", "compra 1"]) {
      expect(compraCasaBusca(compra({ sequencia: 1 }), texto), texto).toBe(true);
      expect(compraCasaBusca(compra({ sequencia: 11 }), texto), texto).toBe(false);
    }
  });

  it("junto de outras palavras, todas continuam valendo, em qualquer ordem", () => {
    const poros8 = compra({ sequencia: 8, fornecedor: "Poros" });
    for (const texto of ["poros compra 08", "compra 8 poros", "po compra8 ros", "poros compra nº 8", "compra #8 poros", "compra n° 08 poros"]) {
      expect(compraCasaBusca(poros8, texto), texto).toBe(true);
      expect(compraCasaBusca(compra({ sequencia: 18, fornecedor: "Poros" }), texto), texto).toBe(false);
      expect(compraCasaBusca(compra({ sequencia: 8, fornecedor: "Outro" }), texto), texto).toBe(false);
    }
  });

  it("dois números diferentes não casam com compra nenhuma (E)", () => {
    expect(compraCasaBusca(compra({ sequencia: 8 }), "compra 8 compra 9")).toBe(false);
  });

  it("o trecho reconhecido sai das palavras", () => {
    expect(prepararBusca("poros compra 08 fedex")).toEqual({ numeros: [8], palavras: ["poros", "fedex"] });
    expect(prepararBusca("compra8")).toEqual({ numeros: [8], palavras: [] });
    expect(prepararBusca("poros compra #8 fedex")).toEqual({ numeros: [8], palavras: ["poros", "fedex"] });
  });

  it("'compra' sozinha é ignorada: a tela não zera enquanto se digita 'compra 8'", () => {
    for (const texto of ["compra", "COMPRA", "compra ", "compra -"]) expect(compraCasaBusca(compra(), texto), texto).toBe(true);
    expect(compraCasaBusca(compra({ fornecedor: "Poros" }), "poros compra")).toBe(true);
    expect(compraCasaBusca(compra({ fornecedor: "Outro" }), "poros compra")).toBe(false);
  });

  it.each(["compra n", "compra nº", "compra nº ", "compranº", "compra n°", "COMPRA Nº", "compra n° -", "compra #", "compra #  "])(
    "digitando %j (ainda sem número) a lista não zera",
    (texto) => {
      const c = compra({ sequencia: 8, fornecedor: "Fornecedor Beta" });
      if (texto === "compra n") expect(prepararBusca(texto)).toEqual({ numeros: [], palavras: ["n"] }); // um "n" é trecho comum
      else {
        expect(prepararBusca(texto)).toEqual({ numeros: [], palavras: [] });
        expect(compraCasaBusca(compra(), texto)).toBe(true);
      }
      expect(compraCasaBusca(c, texto)).toBe(true);
    },
  );

  it("cada passo de 'compra nº 8' mostra a compra 8; só no fim as outras saem", () => {
    const oito = compra({ sequencia: 8, fornecedor: "Fornecedor Beta" });
    const nove = compra({ sequencia: 9, fornecedor: "Fornecedor Beta" });
    const inteiro = "compra nº 8";
    for (let n = 1; n <= inteiro.length; n += 1) {
      const parcial = inteiro.slice(0, n);
      // Antes de "compra" ficar inteira, é um trecho comum (aqui não casa com nada destas compras fictícias).
      if (n >= "compra".length) expect(compraCasaBusca(oito, parcial), parcial).toBe(true);
    }
    expect(compraCasaBusca(nove, "compra nº")).toBe(true);
    expect(compraCasaBusca(nove, inteiro)).toBe(false);
  });

  it("o 'nº' pendente sai sem levar as outras palavras; longe de 'compra' ele continua valendo", () => {
    expect(prepararBusca("poros compra nº")).toEqual({ numeros: [], palavras: ["poros"] });
    expect(prepararBusca("compra n° poros")).toEqual({ numeros: [], palavras: ["poros"] });
    expect(prepararBusca("recompra nº")).toEqual({ numeros: [], palavras: ["recompra", "nº"] });
    expect(prepararBusca("poros nº")).toEqual({ numeros: [], palavras: ["poros", "nº"] });
    expect(prepararBusca("compra nºx")).toEqual({ numeros: [], palavras: ["nºx"] });
  });

  it("o que só parece 'compra N' é tratado como palavra", () => {
    expect(prepararBusca("compra 8mg")).toEqual({ numeros: [], palavras: ["8mg"] });
    expect(prepararBusca("compra 2,8")).toEqual({ numeros: [], palavras: ["2,8"] });
    expect(prepararBusca("compra 08/11")).toEqual({ numeros: [], palavras: ["08/11"] });
    expect(prepararBusca("compra nº 8mg")).toEqual({ numeros: [], palavras: ["8mg"] }); // como "compra 8mg"
    expect(prepararBusca("compra nº 08/11")).toEqual({ numeros: [], palavras: ["08/11"] }); // como "compra 08/11"
    expect(prepararBusca("recompra 8")).toEqual({ numeros: [], palavras: ["recompra", "8"] });
  });
});

describe("palavra de 1 ou 2 dígitos: o Nº ou uma dose no nome do medicamento", () => {
  const comMedicamento = (nome: string) => compra({ sequencia: 99, itens: [item(nome)] });

  it.each(["TESTE 8 mg", "TESTE 8mg", "TESTE 8  MG", "TESTE 8mcg", "TESTE 8 mcg", "TESTE 8g", "TESTE 8 g", "TESTE 8 ml", "TESTE 8ML", "TESTE 8 UI", "TESTE 8ui", "TESTE 8%", "TESTE 8 %", "8mg TESTE", "TESTE (8 mg)", "TESTE 8mg/ml", "TESTE-8mg", "TESTE 8 mg, 30 comprimidos"])(
    "'8' acha a dose em %j",
    (nome) => {
      expect(compraCasaBusca(comMedicamento(nome), "8")).toBe(true);
    },
  );

  it.each(["TESTE 80mg", "TESTE 80 mg", "TESTE 18mg", "TESTE 2,8mg", "TESTE 0,8 mg", "TESTE 2.8mg", "TESTE 1.8 ml", "TESTE 8 ampolas", "TESTE 8 gotas", "TESTE 8 comprimidos", "TESTE 8 mgx", "TESTE B8", "TESTE 8", "2 vials 8 per box"])(
    "'8' NÃO acha em %j",
    (nome) => {
      expect(compraCasaBusca(comMedicamento(nome), "8")).toBe(false);
    },
  );

  it("o número é o DIGITADO: '10' acha '10 mg'; '08' não é a dose '8mg' (para o 0, vale só o Nº ou um '08 mg' escrito assim)", () => {
    expect(compraCasaBusca(comMedicamento("LENVA TESTE 10 mg"), "lenva 10")).toBe(true);
    expect(compraCasaBusca(comMedicamento("TESTE 8mg"), "08")).toBe(false);
    expect(compraCasaBusca(comMedicamento("TESTE 08 mg"), "08")).toBe(true);
  });

  it("a dose vale SÓ no nome do medicamento (não no laboratório, nas observações nem em outro campo)", () => {
    for (const extra of [{ observacoes: "tomar 8 mg" }, { itens: [item("TESTE", "Lab 8mg")] }, { pendencias: ["8 mg"] }, { paciente: "8 ml" }])
      expect(compraCasaBusca(compra({ sequencia: 99, ...extra }), "8"), JSON.stringify(extra)).toBe(false);
  });

  it("nada de trecho solto: telefone, processo, data, endereço e doses maiores não fazem '8' nem '08' acharem", () => {
    const c = compra({ sequencia: 5, contatos: "11 98888-0808", processoNumero: "0800123-08.2026.8.26.0100", observacoes: "dia 08/11, 8 ampolas", entrega: "Rua Teste, 8", itens: [item("TESTE 80mg")] });
    for (const texto of ["8", "08"]) expect(compraCasaBusca(c, texto), texto).toBe(false);
  });

  it("'0' e '00' não são o Nº de compra nenhuma", () => {
    for (const texto of ["0", "00"]) expect(compraCasaBusca(compra({ sequencia: 10 }), texto), texto).toBe(false);
  });
});

describe("palavra de 3 ou 4 dígitos: o Nº ou trecho em qualquer campo", () => {
  it("acha pelo Nº (como número inteiro) ou como trecho", () => {
    expect(compraCasaBusca(compra({ sequencia: 400 }), "400")).toBe(true);
    expect(compraCasaBusca(compra({ sequencia: 8 }), "008")).toBe(true);
    expect(compraCasaBusca(compra({ sequencia: 5, itens: [item("TESTE 400mg")] }), "400")).toBe(true);
    expect(compraCasaBusca(compra({ sequencia: 5, itens: [item("TESTE 400 MG")] }), "400")).toBe(true);
    expect(compraCasaBusca(compra({ sequencia: 5, contatos: "ramal 4001" }), "400")).toBe(true);
    expect(compraCasaBusca(compra({ sequencia: 4000 }), "400")).toBe(false);
  });

  it("não usa a versão só com dígitos do processo (ela é para 5 dígitos ou mais)", () => {
    expect(compraCasaBusca(compra({ processoNumero: CNJ }), "3419")).toBe(true); // está escrito assim
    expect(compraCasaBusca(compra({ processoNumero: CNJ }), "4199")).toBe(false); // só juntando "419-9"
  });
});

describe("palavra de 5 dígitos ou mais: trecho; no processo, também só pelos dígitos", () => {
  const c = compra({ sequencia: 5, processoNumero: CNJ });

  it.each(["10134199", "1013419952026", "10134199520268260100", "199520268", "1013419"])("%j acha o processo", (texto) => {
    expect(compraCasaBusca(c, texto)).toBe(true);
  });

  it("número que não está no processo não acha; e o Nº da compra não vale aqui", () => {
    expect(compraCasaBusca(c, "10134100")).toBe(false);
    expect(compraCasaBusca(compra({ sequencia: 8 }), "00008")).toBe(false);
  });

  it("trecho normal em qualquer campo; os dígitos juntados valem SÓ para o processo", () => {
    expect(compraCasaBusca(compra({ contatos: "11987654321" }), "98765")).toBe(true);
    expect(compraCasaBusca(compra({ contatos: "11 98765-4321" }), "987654321")).toBe(false);
  });

  it("com a pontuação digitada, é trecho do texto como está escrito", () => {
    expect(compraCasaBusca(c, "1013419-95.2026")).toBe(true);
  });
});

describe("palavra com letras e números é trecho normal", () => {
  it.each<[string, Partial<CompraBusca>]>([
    ["100mg", { itens: [item("TESTE 100mg")] }],
    ["po26", { observacoes: "ref PO26-10-0471" }],
    ["8mg", { itens: [item("TESTE 8mg")] }],
  ])("%j", (texto, extra) => {
    expect(compraCasaBusca(compra({ sequencia: 99, ...extra }), texto)).toBe(true);
    expect(compraCasaBusca(compra({ sequencia: 99 }), texto)).toBe(false);
  });
});

// ── Cache ─────────────────────────────────────────────────────────────────────────────────────────

describe("o texto pesquisável é guardado por OBJETO", () => {
  it("mesmo id e mesmo atualizadoEm, consultor diferente (rename sem mudar a versão): vale o objeto novo", () => {
    const antes = compra({ consultor: "Nome Antigo Teste" });
    expect(compraCasaBusca(antes, "antigo")).toBe(true);
    const depois: CompraBusca = { ...antes, consultor: "Nome Novo Teste" };
    expect([depois.id, depois.atualizadoEm]).toEqual([antes.id, antes.atualizadoEm]);
    expect(compraCasaBusca(depois, "novo")).toBe(true);
    expect(compraCasaBusca(depois, "antigo")).toBe(false);
    expect(compraCasaBusca(antes, "antigo")).toBe(true); // o objeto de antes continua valendo o que tinha
  });

  it("é calculado UMA vez por objeto: as buscas seguintes não releem os campos", () => {
    const c = compra();
    let leituras = 0;
    Object.defineProperty(c, "paciente", {
      enumerable: true,
      get: () => {
        leituras += 1;
        return "PACIENTE TESTE";
      },
    });
    expect(compraCasaBusca(c, "paciente")).toBe(true);
    expect(leituras).toBe(1);
    for (const texto of ["pac", "teste", "paciente teste", "inexistente"]) compraCasaBusca(c, texto);
    expect(leituras).toBe(1);
  });

  it("pelo espião em normalizeText: os campos são normalizados na 1ª busca e nunca mais para o mesmo objeto", () => {
    const c = compra({ paciente: "PACIENTE ESPIAO TESTE", fornecedor: "FORNECEDOR ESPIAO TESTE", itens: [item("MEDICAMENTO ESPIAO TESTE")] });
    const normalizados = () => espiao.mock.calls.map(([valor]) => valor);
    espiao.mockClear();
    compraCasaBusca(c, "espiao");
    expect(normalizados()).toContain("PACIENTE ESPIAO TESTE");
    expect(normalizados()).toContain("MEDICAMENTO ESPIAO TESTE");
    for (const texto of ["fornecedor", "paciente 8", "medicamento"]) {
      espiao.mockClear();
      compraCasaBusca(c, texto);
      expect(normalizados(), texto).toEqual([texto, texto]); // só o texto digitado (ao preparar a busca): nenhum campo
    }
    const termo = prepararBusca("espiao");
    espiao.mockClear();
    expect(compraCasaTermo(c, termo)).toBe(true);
    expect(espiao).not.toHaveBeenCalled();
  });

  it("3.000 compras, 3 buscas seguidas: o texto de cada uma é calculado na 1ª e não é recalculado na 2ª nem na 3ª", () => {
    const compras = Array.from({ length: 3000 }, (_, i) =>
      compra({ id: `cmp_${i}`, sequencia: (i % 100) + 1, paciente: `PACIENTE TESTE ${i}`, fornecedor: i % 2 === 0 ? "Poros" : "Fornecedor Beta", itens: [item(`MEDICAMENTO TESTE ${i} 8 mg`)] }),
    );
    // Cada busca: o texto é preparado uma vez e o espião zerado DEPOIS disso: o que sobrar são cálculos de texto de compra.
    const buscar = (texto: string) => {
      const termo = prepararBusca(texto);
      espiao.mockClear();
      const quantas = compras.filter((c) => compraCasaTermo(c, termo)).length;
      return { quantas, calculos: espiao.mock.calls.length };
    };
    const primeira = buscar("poros");
    expect(primeira.quantas).toBe(1500);
    const nomesNormalizados = espiao.mock.calls.filter(([valor]) => /^PACIENTE TESTE \d+$/.test(valor)).length;
    expect(nomesNormalizados).toBe(3000); // uma vez por compra
    expect(buscar("poros 8")).toEqual({ quantas: 1500, calculos: 0 }); // todas as da Poros têm a dose "8 mg"
    expect(buscar("fornecedor beta")).toEqual({ quantas: 1500, calculos: 0 });
  });

  it("o código avisa que compra alterada precisa virar objeto novo", () => {
    const fonte = readFileSync(join(process.cwd(), "app", "utils", "compraBusca.ts"), "utf-8");
    expect(fonte).toContain("uma compra alterada PRECISA virar um objeto novo (NUNCA alterar");
  });

  it("não altera a compra", () => {
    const c = compra({ paciente: "João TESTE", pendencias: ["Receita"], itens: [item("TESTE 8mg")] });
    const antes = JSON.stringify(c);
    compraCasaBusca(c, "joao 8 receita compra 1");
    expect(JSON.stringify(c)).toBe(antes);
  });

  it("preparar o texto uma vez e usar em várias compras dá o mesmo que passar o texto", () => {
    const compras = [compra({ sequencia: 8, fornecedor: "Poros" }), compra({ sequencia: 9, fornecedor: "Poros" })];
    const termo = prepararBusca("poros 08");
    expect(compras.map((c) => compraCasaTermo(c, termo))).toEqual(compras.map((c) => compraCasaBusca(c, "poros 08")));
  });
});

// ── Paridade com o Follow-Up e dependências ───────────────────────────────────────────────────────

describe("a separação em palavras é a MESMA da busca do Follow-Up", () => {
  it.each(["", "   ", "joao", "João  da   CONCEIÇÃO", "ÁÉÍÓÚ ãõ ç", " - ", "a - b / c . , d", "2026-375 fedex", "  isenção\t\nparticular  ", "po26-10-0471 100mg 2,8 %", "()  [x]  !!", "compra 8"])("%j", (texto) => {
    expect(separarPalavras(texto)).toEqual(criarTermoBusca(texto)?.palavras.map((p) => p.texto) ?? []);
  });
});

describe("dependências", () => {
  it("o arquivo importa só o search.ts e o TIPO CompraBusca", () => {
    const fonte = readFileSync(join(process.cwd(), "app", "utils", "compraBusca.ts"), "utf-8");
    expect([...fonte.matchAll(/^import .*$/gm)].map((m) => m[0].trim())).toEqual(['import type { CompraBusca } from "#shared/types/compra";', 'import { normalizeText } from "./search";']);
  });
});
