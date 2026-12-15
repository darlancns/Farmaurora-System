import { describe, expect, it } from "vitest";
import {
  COMPRA_LINHA_MAX,
  COMPRA_MAX_ITENS,
  COMPRA_MAX_ORDENS,
  COMPRA_MAX_PENDENCIAS,
  COMPRA_MEDICAMENTO_MAX,
  COMPRA_TEXTO_LONGO_MAX,
  COMPRA_VALOR_MAX,
} from "../../shared/constants/compra";
import { NUMERO_REMESSA_ERRO } from "../../shared/utils/numeroRemessa";
import {
  CAMPOS_TEXTO_COMPRA,
  idDaCompraValido,
  validarAnoMesDaConsulta,
  validarCompraSalvar,
  validarConsultaListaCompras,
  validarDinheiroCompra,
  validarMesDaNovaCompra,
  validarNovaCompra,
} from "../../shared/utils/compraValidacao";

// A validação do corpo do salvamento da Compra (o servidor não confia no cliente). Só a FORMA: o que depende dos Cadastros e das
// constantes (consultor, envio, cia, empresa, brand...) é 422 no servidor (comprasCatalogo.spec / comprasRotas.spec). Dados fictícios (TESTE).

const VERSAO = "2026-11-19T15:00:00.000Z";
const base = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ atualizadoEm: VERSAO, ...extra });
const item = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: "itm_000001", ...extra });

function erroDe(corpo: unknown): string {
  const r = validarCompraSalvar(corpo);
  if (r.ok) throw new Error(`esperava erro, mas passou: ${JSON.stringify(r.valor)}`);
  return r.erro;
}
function valorDe(corpo: unknown) {
  const r = validarCompraSalvar(corpo);
  if (!r.ok) throw new Error(`esperava passar, mas deu erro: ${r.erro}`);
  return r.valor;
}

describe("o corpo e a versão", () => {
  it("o mínimo: só a versão. Rascunho vazio é válido", () => {
    expect(valorDe(base())).toEqual({ atualizadoEm: VERSAO, campos: {} });
  });

  it("não é objeto: 'Dados inválidos.'", () => {
    for (const ruim of [null, undefined, "x", 7, [], true]) expect(erroDe(ruim), String(ruim)).toBe("Dados inválidos.");
  });

  it("atualizadoEm é obrigatório e precisa ser uma data ISO válida (e vira o formato do servidor)", () => {
    for (const ruim of [undefined, null, "", "  ", 123, "ontem", {}]) expect(validarCompraSalvar({ atualizadoEm: ruim }).ok, String(ruim)).toBe(false);
    expect(erroDe({})).toMatch(/atualizadoEm/);
    expect(valorDe({ atualizadoEm: "2026-11-19T15:00:00.000+00:00" }).atualizadoEm).toBe("2026-11-19T15:00:00.000Z");
    expect(valorDe({ atualizadoEm: "2026-11-19T12:00:00.000-03:00" }).atualizadoEm).toBe("2026-11-19T15:00:00.000Z");
  });

  it("campo desconhecido é recusado com o nome dele; numeração, auditoria e o que saiu do modelo NÃO são editáveis", () => {
    expect(erroDe(base({ xyz: 1 }))).toBe("Campo desconhecido: xyz.");
    const naoEditavel = [
      "id", "anoMes", "cancelada", "criadoPor", "atualizadoPor", "createdAt", "updatedAt", "chavePix",
      // saíram do modelo da compra:
      "ordens", "vendedor", "courierSimples", "localDeclarado", "isencaoPara", "po", "dirId", "encaminhadaEm",
    ];
    for (const campo of naoEditavel) expect(erroDe(base({ [campo]: "x" })), campo).toBe(`Campo desconhecido: ${campo}.`);
  });
});

describe("Nº da compra (sequencia): inteiro de 1 a 9999, editável", () => {
  it("aceita inteiros de 1 a 9999 e os põe em `campos`", () => {
    for (const n of [1, 14, 100, 9999]) expect(valorDe(base({ sequencia: n })).campos).toEqual({ sequencia: n });
  });

  it("recusa 0, negativo, decimal, acima de 9999, texto, vazio, null, NaN e Infinity, com a mensagem do campo", () => {
    for (const ruim of [0, -1, 1.5, 10000, "14", "", null, Number.NaN, Number.POSITIVE_INFINITY, true, [], {}]) {
      expect(erroDe(base({ sequencia: ruim })), String(ruim)).toBe("Nº da compra: informe um número inteiro de 1 a 9999.");
    }
  });

  it("ausente = não muda", () => {
    expect(valorDe(base({})).campos).not.toHaveProperty("sequencia");
  });
});

const ERRO_DA_MOEDA = 'Moeda inválida: use "USD", "EUR" ou "JPY".';
// Tudo o que NÃO é exatamente "USD", "EUR" ou "JPY": nada é aparado, convertido para maiúsculas nem tratado como "vazio".
const MOEDAS_RUINS: unknown[] = [
  null, "", "  ", "usd", "eur", "Eur", "jpy", "Jpy", " JPY", "JPY ", "JPY\n", " USD", "USD ", "EUR\n", "GBP", "BRL", "CNY", "US$", "€", "¥", "euro", "iene", "yen", "dolar",
  0, 1, true, false, [], ["EUR"], ["JPY"], {},
];

describe("moeda no salvamento (PATCH): só 'USD', 'EUR' ou 'JPY' exatos", () => {
  it.each(["USD", "EUR", "JPY"])("%s vai para `campos`", (moeda) => {
    expect(valorDe(base({ moeda })).campos).toEqual({ moeda });
  });

  it.each(MOEDAS_RUINS.map((m) => [JSON.stringify(m), m]))("recusa %s com a mensagem da moeda", (_rotulo, moeda) => {
    expect(erroDe(base({ moeda }))).toBe(ERRO_DA_MOEDA);
  });

  it("ausente = não muda: não entra em `campos` (nem como 'USD')", () => {
    expect(valorDe(base({})).campos).not.toHaveProperty("moeda");
    expect(valorDe(base({ paciente: "TESTE" })).campos).toEqual({ paciente: "TESTE" });
  });

  it("a moeda é da COMPRA: dentro de um item é campo desconhecido", () => {
    expect(erroDe(base({ itens: [item({ moeda: "EUR" })] }))).toBe("Campo desconhecido (Medicamento 1): moeda.");
  });

  it("não é campo de texto (a lista que apara e aceita vazio)", () => {
    expect(Object.keys(CAMPOS_TEXTO_COMPRA)).not.toContain("moeda");
  });
});

describe("campos de texto da compra", () => {
  const CAMPOS = Object.keys(CAMPOS_TEXTO_COMPRA);

  it("aparados; ausente = não muda (não entra em `campos`); vazio é válido", () => {
    const v = valorDe(base({ paciente: "  PACIENTE TESTE  ", medico: "" }));
    expect(v.campos).toEqual({ paciente: "PACIENTE TESTE", medico: "" });
    expect(Object.keys(valorDe(base({})).campos)).toEqual([]);
  });

  it("todos os campos de texto existem (com consultor no lugar de vendedor) e aceitam texto", () => {
    expect([...CAMPOS].sort()).toEqual(
      [
        "cia", "consultor", "contatos", "despachante", "empresa", "entrega", "envio", "fornecedor", "localAplicacao", "medico",
        "observacoes", "paciente", "processoNumero", "responsavel", "termoObservacao",
      ].sort(),
    );
    const corpo = Object.fromEntries(CAMPOS.map((c) => [c, `${c} TESTE`]));
    expect(valorDe(base(corpo)).campos).toEqual(corpo);
  });

  it("número, nulo, lista ou objeto no lugar do texto: erro com o rótulo do campo", () => {
    for (const ruim of [7, null, [], {}, true]) expect(erroDe(base({ paciente: ruim })), String(ruim)).toBe("Paciente: informe um texto.");
    expect(erroDe(base({ consultor: 5 }))).toBe("Consultor: informe um texto.");
  });

  it("linhas: até 300 caracteres (depois de aparar); 301 é recusado", () => {
    const linhas = CAMPOS.filter((c) => CAMPOS_TEXTO_COMPRA[c as keyof typeof CAMPOS_TEXTO_COMPRA].max === COMPRA_LINHA_MAX);
    expect(linhas.length).toBeGreaterThan(5);
    for (const campo of linhas) {
      expect(validarCompraSalvar(base({ [campo]: `  ${"a".repeat(COMPRA_LINHA_MAX)}  ` })).ok, campo).toBe(true);
      expect(validarCompraSalvar(base({ [campo]: "a".repeat(COMPRA_LINHA_MAX + 1) })).ok, campo).toBe(false);
    }
    expect(erroDe(base({ paciente: "a".repeat(301) }))).toBe("Paciente pode ter no máximo 300 caracteres.");
  });

  it("observações e observação do termo: até 2000; 2001 é recusado", () => {
    for (const campo of ["observacoes", "termoObservacao"]) {
      expect(validarCompraSalvar(base({ [campo]: "a".repeat(COMPRA_TEXTO_LONGO_MAX) })).ok, campo).toBe(true);
      expect(validarCompraSalvar(base({ [campo]: "a".repeat(COMPRA_TEXTO_LONGO_MAX + 1) })).ok, campo).toBe(false);
    }
  });
});

describe("booleanos, pagamento e pendências", () => {
  it("booleanos estritos: só true/false (texto 'true' e número são recusados)", () => {
    for (const campo of ["compraParticular", "termoPosterior", "isencao", "recorrente"]) {
      expect(valorDe(base({ [campo]: true })).campos).toEqual({ [campo]: true });
      expect(valorDe(base({ [campo]: false })).campos).toEqual({ [campo]: false });
      for (const ruim of ["true", 1, 0, null, "sim"]) expect(validarCompraSalvar(base({ [campo]: ruim })).ok, `${campo}=${String(ruim)}`).toBe(false);
    }
  });

  it("alvará e documentos: true, false ou null (ainda não decidido)", () => {
    for (const campo of ["pagamentoAlvara", "documentos"]) {
      for (const bom of [true, false, null]) expect(valorDe(base({ [campo]: bom })).campos).toEqual({ [campo]: bom });
      for (const ruim of ["true", 1, 0, "sim"]) expect(validarCompraSalvar(base({ [campo]: ruim })).ok, `${campo}=${String(ruim)}`).toBe(false);
    }
  });

  it("momento do pagamento: só 'vamos_pagar', 'apos_awb' ou null", () => {
    for (const bom of ["vamos_pagar", "apos_awb", null]) expect(valorDe(base({ pagamentoMomento: bom })).campos).toEqual({ pagamentoMomento: bom });
    for (const ruim of ["depois", "", "VAMOS_PAGAR", 1, true]) expect(validarCompraSalvar(base({ pagamentoMomento: ruim })).ok, String(ruim)).toBe(false);
  });

  it("pendências: lista de textos aparados; até 50, 300 cada e 2000 no total", () => {
    expect(valorDe(base({ pendencias: [" Receita ", "Laudo", ""] })).campos).toEqual({ pendencias: ["Receita", "Laudo", ""] });
    expect(valorDe(base({ pendencias: [] })).campos).toEqual({ pendencias: [] });
    expect(erroDe(base({ pendencias: "Receita" }))).toMatch(/lista/);
    expect(erroDe(base({ pendencias: [1] }))).toMatch(/Pendência 1/);
    expect(validarCompraSalvar(base({ pendencias: Array.from({ length: COMPRA_MAX_PENDENCIAS }, () => "a") })).ok).toBe(true);
    expect(validarCompraSalvar(base({ pendencias: Array.from({ length: COMPRA_MAX_PENDENCIAS + 1 }, () => "a") })).ok).toBe(false);
    expect(validarCompraSalvar(base({ pendencias: ["a".repeat(301)] })).ok).toBe(false);
    expect(erroDe(base({ pendencias: Array.from({ length: 10 }, () => "a".repeat(300)) }))).toMatch(/2000/); // 10 × 300 + separadores passa de 2000
  });
});

describe("dinheiro (numeric(14,2): >= 0, 2 casas)", () => {
  it("aceita 0, centavos e null; recusa negativo, mais de 2 casas, texto e acima do teto", () => {
    const v = (x: unknown) => validarDinheiroCompra(x, "Valor");
    expect(v(0)).toEqual({ ok: true, valor: 0 });
    expect(v(12.34)).toEqual({ ok: true, valor: 12.34 });
    expect(v(1234.5)).toEqual({ ok: true, valor: 1234.5 });
    expect(v(null)).toEqual({ ok: true, valor: null });
    expect(v(undefined)).toEqual({ ok: true, valor: null });
    expect(v(COMPRA_VALOR_MAX)).toEqual({ ok: true, valor: COMPRA_VALOR_MAX });
    expect(v(-0.01)).toMatchObject({ ok: false, erro: "Valor não pode ser negativo." });
    expect(v(12.345)).toMatchObject({ ok: false });
    expect(v(0.001)).toMatchObject({ ok: false });
    expect(v("10")).toMatchObject({ ok: false });
    expect(v(Number.NaN)).toMatchObject({ ok: false });
    expect(v(Number.POSITIVE_INFINITY)).toMatchObject({ ok: false });
    expect(v(COMPRA_VALOR_MAX + 1)).toMatchObject({ ok: false });
    expect(v({})).toMatchObject({ ok: false });
  });

  // O TETO é o da coluna (numeric(14,2): 999.999.999.999,99), já muito acima do iene (~150× o dólar): o iene NÃO precisa de teto próprio, e o teto
  // não depende da moeda (a validação do valor nem recebe a moeda). Estes números são os do pedido: US$ 201.341 ≈ ¥ 30 milhões; frete US$ 99.000 ≈ ¥ 15 milhões.
  it("o teto é o da coluna, igual para dólar, euro e iene: valores em iene de dezenas de milhões passam, e um centavo acima do teto é recusado", () => {
    expect(COMPRA_VALOR_MAX).toBe(999999999999.99);
    for (const iene of [30_000_000, 15_000_000.5, 150_000_000, 99_999_999_999.99, COMPRA_VALOR_MAX]) {
      expect(validarDinheiroCompra(iene, "Valor"), String(iene)).toEqual({ ok: true, valor: iene });
    }
    expect(validarDinheiroCompra(COMPRA_VALOR_MAX + 0.01, "Valor")).toMatchObject({ ok: false, erro: "Valor é grande demais." });
  });

  it.each(["USD", "EUR", "JPY"])("no salvamento, com a moeda %s: ¥ 150.000.000,00 passa em todas as linhas de valor e o teto é o mesmo", (moeda) => {
    const itens = [item({ valorUnitario: 150_000_000, valorReal: 30_000_000 })];
    expect(valorDe(base({ moeda, frete: 15_000_000, freteReal: 15_000_000, itens })).campos).toMatchObject({ moeda, frete: 15_000_000, freteReal: 15_000_000 });
    expect(erroDe(base({ moeda, frete: COMPRA_VALOR_MAX + 1 }))).toBe("Frete é grande demais.");
    expect(erroDe(base({ moeda, itens: [item({ valorUnitario: COMPRA_VALOR_MAX + 1 })] }))).toBe("Medicamento 1: valor unitário é grande demais.");
  });

  it("só valor, sem a moeda no corpo (PATCH de um valor com a moeda já gravada): o mesmo teto, porque o teto não depende da moeda", () => {
    expect(valorDe(base({ frete: 15_000_000 })).campos).toEqual({ frete: 15_000_000 });
    expect(erroDe(base({ frete: COMPRA_VALOR_MAX + 1 }))).toBe("Frete é grande demais.");
  });

  it("0.1 + 0.2 (ponto flutuante) conta como 2 casas", () => {
    expect(validarDinheiroCompra(0.1 + 0.2, "Valor")).toEqual({ ok: true, valor: 0.3 });
  });

  it("frete e valor real do frete são da COMPRA: null limpa, ausente não muda, negativo e 3 casas são recusados", () => {
    expect(valorDe(base({ frete: 150, freteReal: 140.5 })).campos).toEqual({ frete: 150, freteReal: 140.5 });
    expect(valorDe(base({ frete: null, freteReal: null })).campos).toEqual({ frete: null, freteReal: null });
    expect(valorDe(base({ frete: 0 })).campos).toEqual({ frete: 0 });
    expect(Object.keys(valorDe(base()).campos)).not.toContain("frete");
    expect(erroDe(base({ frete: -1 }))).toBe("Frete não pode ser negativo.");
    expect(erroDe(base({ freteReal: 1.005 }))).toMatch(/Valor real do frete/);
    expect(erroDe(base({ frete: "10" }))).toMatch(/Frete: informe um número/);
  });
});

describe("numeroOrdens ('Ordens': só um número, de 1 a 10)", () => {
  it("de 1 a 10 passa; 0, 11, decimal, texto, nulo e negativo são recusados com a mensagem do Nº Ordem", () => {
    for (const n of [1, 2, 9, COMPRA_MAX_ORDENS]) expect(valorDe(base({ numeroOrdens: n })).campos).toEqual({ numeroOrdens: n });
    for (const ruim of [0, COMPRA_MAX_ORDENS + 1, 11, 1.5, "2", null, -1, Number.NaN, true, [], 2147483647]) {
      expect(erroDe(base({ numeroOrdens: ruim })), String(ruim)).toBe(NUMERO_REMESSA_ERRO);
    }
    expect(Object.keys(valorDe(base()).campos)).not.toContain("numeroOrdens");
  });
});

describe("itens (os medicamentos da compra)", () => {
  it("`itens: []` é válido (apaga todos); ausente não mexe", () => {
    expect(valorDe(base({ itens: [] })).itens).toEqual([]);
    expect(valorDe(base())).not.toHaveProperty("itens");
  });

  it("um medicamento só com o id é um rascunho válido: tudo vazio, brand vazio e null", () => {
    expect(valorDe(base({ itens: [item()] })).itens).toEqual([
      {
        id: "itm_000001",
        medicamento: "",
        medicamentoCadastroId: null,
        preCadastroId: null,
        laboratorio: "",
        brand: "",
        quantidade: "",
        temperatura: "",
        valorUnitario: null,
        valorReal: null,
      },
    ]);
  });

  it("limpa os textos (o medicamento é UM texto, gravado como digitado, aparado) e converte os valores", () => {
    const v = valorDe(base({ itens: [item({ medicamento: " KEYTRUDA 100mg - 2 vials per box ", laboratorio: " MSD ", brand: "referencia", quantidade: "12 ampolas", temperatura: "2°C a 8°C", valorUnitario: 1234.5, valorReal: 0 })] }));
    expect(v.itens![0]).toMatchObject({
      id: "itm_000001",
      medicamento: "KEYTRUDA 100mg - 2 vials per box",
      laboratorio: "MSD",
      brand: "referencia",
      quantidade: "12 ampolas",
      temperatura: "2°C a 8°C",
      valorUnitario: 1234.5,
      valorReal: 0,
    });
  });

  it("até 30 itens; 31 é recusado; não-lista e item que não é objeto também", () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => item({ id: `itm_${String(i).padStart(6, "0")}` }));
    expect(validarCompraSalvar(base({ itens: mk(COMPRA_MAX_ITENS) })).ok).toBe(true);
    expect(erroDe(base({ itens: mk(COMPRA_MAX_ITENS + 1) }))).toBe("No máximo 30 medicamentos por compra.");
    expect(erroDe(base({ itens: "x" }))).toBe("Medicamentos: informe uma lista (itens).");
    expect(erroDe(base({ itens: [null] }))).toMatch(/Medicamento 1/);
  });

  it("chave desconhecida no medicamento é recusada: medicamentoCadastroNome (só leitura), apresentacao, referencia, posicao, chavePix", () => {
    expect(erroDe(base({ itens: [item({ medicamentoCadastroNome: "KEYTRUDA" })] }))).toBe("Campo desconhecido (Medicamento 1): medicamentoCadastroNome.");
    expect(erroDe(base({ itens: [item({ preCadastroStatus: "pendente" })] }))).toBe("Campo desconhecido (Medicamento 1): preCadastroStatus.");
    expect(erroDe(base({ itens: [item({ apresentacao: "10 mg" })] }))).toBe("Campo desconhecido (Medicamento 1): apresentacao.");
    expect(erroDe(base({ itens: [item({ referencia: "x" })] }))).toBe("Campo desconhecido (Medicamento 1): referencia.");
    expect(erroDe(base({ itens: [item({ posicao: 2 })] }))).toBe("Campo desconhecido (Medicamento 1): posicao.");
    expect(erroDe(base({ itens: [item({ chavePix: "x" })] }))).toMatch(/chavePix/);
  });

  it("ids: formato seguro (6 a 64 letras, números, _ e -); repetidos entre os itens são recusados", () => {
    for (const bom of ["itm_000001", "123e4567-e89b-12d3-a456-426614174000", "a".repeat(64), "abcdef"]) {
      expect(validarCompraSalvar(base({ itens: [item({ id: bom })] })).ok, bom).toBe(true);
    }
    for (const ruim of ["", "abc", "a".repeat(65), "itm 000001", "itm/000001", "../x", "_itm0001", undefined, 5, null]) {
      expect(validarCompraSalvar(base({ itens: [item({ id: ruim })] })).ok, String(ruim)).toBe(false);
    }
    expect(erroDe(base({ itens: [item(), item()] }))).toBe("Há medicamentos com o mesmo identificador.");
  });

  it("textos: o medicamento até 300; laboratório, brand, quantidade e temperatura até 300; só texto", () => {
    const it = (extra: Record<string, unknown>) => validarCompraSalvar(base({ itens: [item(extra)] }));
    expect(it({ medicamento: "a".repeat(COMPRA_MEDICAMENTO_MAX), quantidade: "a".repeat(300) })).toMatchObject({ ok: true });
    for (const campo of ["medicamento", "laboratorio", "brand", "quantidade", "temperatura"]) {
      expect(it({ [campo]: "a".repeat(301) }), campo).toMatchObject({ ok: false });
      expect(it({ [campo]: 5 }), campo).toMatchObject({ ok: false });
    }
  });

  it("brand: aqui só a FORMA (texto); se é um valor de BRANDS_MEDICAMENTO quem confere é o servidor (422)", () => {
    for (const bom of ["", "bioequivalente", "referencia"]) expect(valorDe(base({ itens: [item({ brand: bom })] })).itens![0]!.brand, bom).toBe(bom);
    expect(validarCompraSalvar(base({ itens: [item({ brand: null })] })).ok).toBe(false);
  });

  it("o medicamento é do Cadastro OU do pré-cadastro (não os dois); referências com formato seguro", () => {
    const it = (extra: Record<string, unknown>) => validarCompraSalvar(base({ itens: [item(extra)] }));
    expect(it({ medicamentoCadastroId: "med_1731000000_ab12cd" })).toMatchObject({ ok: true });
    expect(it({ preCadastroId: "pre_1731000000_ab12cd" })).toMatchObject({ ok: true });
    expect(it({ medicamentoCadastroId: null, preCadastroId: null })).toMatchObject({ ok: true });
    expect(it({ medicamentoCadastroId: "med_1", preCadastroId: "pre_1" })).toMatchObject({ ok: false });
    for (const ruim of ["a b", "x/y", "", 7]) expect(it({ medicamentoCadastroId: ruim }), String(ruim)).toMatchObject({ ok: false });
  });

  it("dinheiro do item: negativo, 3 casas e texto são recusados com o lugar do erro", () => {
    expect(erroDe(base({ itens: [item({ valorUnitario: "10" })] }))).toMatch(/Medicamento 1: valor unitário/);
    expect(erroDe(base({ itens: [item({}), item({ id: "itm_000002", valorReal: -5 })] }))).toMatch(/Medicamento 2: valor real/);
  });
});

describe("não altera o corpo recebido", () => {
  it("um corpo congelado (Object.freeze profundo) valida sem erro e continua igual", () => {
    const congelar = <T>(v: T): T => {
      if (v !== null && typeof v === "object") for (const f of Object.values(v as object)) congelar(f);
      return Object.freeze(v);
    };
    const corpo = congelar(base({ paciente: " X ", pendencias: [" a "], itens: [item({ medicamento: " M " })] }));
    const copia = JSON.stringify(corpo);
    expect(validarCompraSalvar(corpo).ok).toBe(true);
    expect(JSON.stringify(corpo)).toBe(copia);
  });
});

describe("consulta e rota", () => {
  it("?ano_mes=AAAA-MM; ausente ou vazio = o padrão; fora do formato é erro", () => {
    expect(validarAnoMesDaConsulta("2026-11", "2026-12")).toEqual({ ok: true, valor: "2026-11" });
    expect(validarAnoMesDaConsulta(undefined, "2026-12")).toEqual({ ok: true, valor: "2026-12" });
    expect(validarAnoMesDaConsulta("", "2026-12")).toEqual({ ok: true, valor: "2026-12" });
    for (const ruim of ["2026-13", "2026-00", "2026-1", "26-11", "novembro", ["2026-11"], 202611]) {
      expect(validarAnoMesDaConsulta(ruim, "2026-12"), String(ruim)).toMatchObject({ ok: false, erro: "Mês inválido: use AAAA-MM." });
    }
  });

  it("a lista: padrão (mês atual, página 1); ?pagina; o ?incluir_canceladas= e o ?status= que saíram são IGNORADOS", () => {
    const padrao = { ok: true, valor: { anoMes: "2026-11", pagina: 1, ordem: "numero", inverter: false } };
    expect(validarConsultaListaCompras({}, "2026-11")).toEqual(padrao);
    expect(validarConsultaListaCompras({ ano_mes: "2026-10", pagina: "3", incluir_canceladas: "1" }, "2026-11")).toEqual({
      ok: true,
      valor: { anoMes: "2026-10", pagina: 3, ordem: "numero", inverter: false },
    });
    for (const incluir_canceladas of ["1", "0", "false", "", "lixo", ["1", "0"], 1]) {
      expect(validarConsultaListaCompras({ incluir_canceladas }, "2026-11"), JSON.stringify(incluir_canceladas)).toEqual(padrao);
    }
    for (const status of ["pronta", "rascunho", "parcial", "encaminhada", "cancelada", "lixo", ["a", "b"], 1]) {
      expect(validarConsultaListaCompras({ status }, "2026-11"), String(status)).toEqual(padrao);
    }
    for (const ruim of [{ pagina: "0" }, { pagina: "-1" }, { pagina: "1.5" }, { pagina: "x" }, { pagina: ["1", "2"] }, { ano_mes: "2026-13" }]) {
      expect(validarConsultaListaCompras(ruim, "2026-11").ok, JSON.stringify(ruim)).toBe(false);
    }
  });

  it("o id da compra na rota: letras, números, _ e -, até 64", () => {
    for (const bom of ["cmp_1731000000_ab12cd", "a", "ABC-123_x"]) expect(idDaCompraValido(bom), bom).toBe(true);
    for (const ruim of ["", " ", "a b", "../x", "a/b", "a".repeat(65), undefined, null, 5, "x%20y", "x;y"]) expect(idDaCompraValido(ruim), String(ruim)).toBe(false);
  });
});

describe("o corpo de criar/duplicar: Nº da compra e o mês em que ela nasce", () => {
  const AGORA = "2026-11"; // o mês corrente de Brasília
  const valor = (corpo: unknown) => {
    const r = validarNovaCompra(corpo, AGORA);
    if (!r.ok) throw new Error(`esperava passar: ${r.erro}`);
    return r.valor;
  };
  const erro = (corpo: unknown): string => {
    const r = validarNovaCompra(corpo, AGORA);
    if (r.ok) throw new Error(`esperava erro, mas passou: ${JSON.stringify(r.valor)}`);
    return r.erro;
  };

  it("só o número: o mês fica de fora (o servidor usa o corrente); com mês válido, ele vai junto", () => {
    expect(valor({ sequencia: 14 })).toEqual({ sequencia: 14 });
    expect(valor({ sequencia: 14, anoMes: "2026-10" })).toEqual({ sequencia: 14, anoMes: "2026-10" });
  });

  it("aceita do mês mais antigo permitido (2020-01) até o mês QUE VEM do corrente (2026-12), inclusive a virada de ano", () => {
    for (const mes of ["2020-01", "2025-12", "2026-11", "2026-12"]) expect(valor({ sequencia: 1, anoMes: mes }).anoMes, mes).toBe(mes);
    expect(validarMesDaNovaCompra("2027-01", "2026-12").ok).toBe(true); // em dezembro, janeiro que vem ainda vale
    expect(validarMesDaNovaCompra("2027-02", "2026-12").ok).toBe(false);
  });

  it.each(["2026-13", "2026-00", "202611", "2026-1", "novembro", "2026-11-01", "", " 2026-11", "1900-01", "2019-12", "2027-01", "2031-05", "9999-12"])(
    "mês absurdo ou fora da faixa (%s): 400 com a mensagem do mês",
    (mes) => {
      expect(erro({ sequencia: 1, anoMes: mes })).toBe("Mês da compra inválido: use AAAA-MM, de janeiro/2020 até o mês que vem.");
    },
  );

  it.each([null, 202611, true, [], {}])("mês que não é texto (%s): 400", (mes) => {
    expect(erro({ sequencia: 1, anoMes: mes })).toMatch(/^Mês da compra inválido/);
  });

  it("o número continua obrigatório e válido; chave desconhecida é recusada", () => {
    expect(erro({ anoMes: "2026-11" })).toMatch(/^Nº da compra/);
    expect(erro({ sequencia: 0, anoMes: "2026-11" })).toMatch(/^Nº da compra/);
    expect(erro({ sequencia: 3, ano_mes: "2026-11" })).toBe("Campo desconhecido: ano_mes.");
    expect(erro({ sequencia: 3, cancelada: true })).toBe("Campo desconhecido: cancelada.");
    expect(erro(null)).toMatch(/^Nº da compra/);
  });
});

describe("moeda no corpo de criar (POST) e de duplicar", () => {
  const criar = (corpo: unknown) => validarNovaCompra(corpo, "2026-11", { aceitaMoeda: true });

  it.each(["USD", "EUR", "JPY"])("criar aceita %s, com e sem o mês", (moeda) => {
    expect(criar({ sequencia: 14, moeda })).toEqual({ ok: true, valor: { sequencia: 14, moeda } });
    expect(criar({ sequencia: 14, anoMes: "2026-10", moeda })).toEqual({ ok: true, valor: { sequencia: 14, anoMes: "2026-10", moeda } });
  });

  it("criar sem moeda: ela fica de fora (o store usa 'USD')", () => {
    expect(criar({ sequencia: 14 })).toEqual({ ok: true, valor: { sequencia: 14 } });
  });

  it.each(MOEDAS_RUINS.map((m) => [JSON.stringify(m), m]))("criar recusa %s", (_rotulo, moeda) => {
    expect(criar({ sequencia: 14, moeda })).toEqual({ ok: false, erro: ERRO_DA_MOEDA });
  });

  it("criar continua recusando chave desconhecida, mês e número ruins", () => {
    expect(criar({ sequencia: 3, moeda: "EUR", cancelada: true })).toEqual({ ok: false, erro: "Campo desconhecido: cancelada." });
    expect(criar({ moeda: "EUR" })).toMatchObject({ ok: false, erro: expect.stringMatching(/^Nº da compra/) });
    expect(criar({ sequencia: 3, anoMes: "2031-01", moeda: "EUR" })).toMatchObject({ ok: false, erro: expect.stringMatching(/^Mês da compra inválido/) });
  });

  it("sem ligar `aceitaMoeda` (o /duplicar), `moeda` é campo desconhecido, mesmo válida", () => {
    for (const opcoes of [undefined, {}, { aceitaMoeda: false }]) {
      expect(validarNovaCompra({ sequencia: 14, moeda: "EUR" }, "2026-11", opcoes)).toEqual({ ok: false, erro: "Campo desconhecido: moeda." });
    }
  });
});

describe("a visão da lista: ?ordem= e ?inverter=", () => {
  const v = (q: Record<string, unknown>) => (validarConsultaListaCompras(q, "2026-11") as { ok: true; valor: { ordem: string; inverter: boolean } }).valor;

  it("sem ?ordem= vale 'numero' (como a lista sempre foi); recentes e numero valem; ?inverter=1 inverte, qualquer outra coisa não", () => {
    expect(v({})).toMatchObject({ ordem: "numero", inverter: false });
    expect(v({ ordem: "" })).toMatchObject({ ordem: "numero" });
    expect(v({ ordem: "recentes" })).toMatchObject({ ordem: "recentes", inverter: false });
    expect(v({ ordem: "numero", inverter: "1" })).toMatchObject({ ordem: "numero", inverter: true });
    for (const lixo of ["0", "true", "sim", 1, ["1"]]) expect(v({ inverter: lixo }).inverter, String(lixo)).toBe(false);
  });

  it("ordem desconhecida: 400 com a mensagem", () => {
    for (const ruim of ["data", "NUMERO", "recente", "numero,recentes", ["numero"], 1]) {
      expect(validarConsultaListaCompras({ ordem: ruim }, "2026-11"), String(ruim)).toEqual({ ok: false, erro: "Ordem inválida: use recentes ou numero." });
    }
  });
});
