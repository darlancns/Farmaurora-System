import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Processo } from "#shared/types/processo";
import { camposPesquisaveis, filtrarPorBusca } from "../../app/utils/processoBusca";
import {
  ehCompraNacional,
  ROTULO_COMPRA_NACIONAL,
  rotuloCompraNacional,
  tituloCompraNacional,
} from "../../app/utils/processoCompra";
import { haLinhaDeCima } from "../../app/utils/processoPainelSecoes";

// "Compra nacional" na tela: a regra e o rótulo únicos (app/utils/processoCompra.ts), a busca e a descrição dela. As telas que os
// usam estão em processoCompraTelas.spec.ts.

function proc(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `Paciente ${id}`,
    numeroRemessa: 1,
    pasta: "",
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: id,
    ...extra,
  };
}

describe("regra e rótulo", () => {
  it("só compra === \"nacional\" é nacional; importacao, ausente e qualquer outro valor não são", () => {
    expect(ehCompraNacional({ compra: "nacional" })).toBe(true);
    for (const compra of ["importacao", undefined, null, "", "Nacional", "NACIONAL", "outro"]) {
      expect(ehCompraNacional({ compra: compra as Processo["compra"] }), String(compra)).toBe(false);
    }
    expect(ehCompraNacional({})).toBe(false);
  });

  it("rótulo: \"Compra nacional\" (caixa normal no texto) ou \"\"", () => {
    expect(ROTULO_COMPRA_NACIONAL).toBe("Compra nacional");
    expect(rotuloCompraNacional({ compra: "nacional" })).toBe("Compra nacional");
    expect(rotuloCompraNacional({ compra: "importacao" })).toBe("");
    expect(rotuloCompraNacional({})).toBe("");
  });

  it("o fornecedor e a transportadora nacionais NÃO tornam a compra nacional", () => {
    expect(rotuloCompraNacional(proc("a", { fornecedor: "Nacional", transportadoraNacional: { nome: "AJC" } }))).toBe("");
  });

  it.each([
    ["sem pasta nem PO", {}, "Compra nacional"],
    ["só pasta", { pasta: "2026 - 234" }, "Compra nacional · Pasta 2026 - 234"],
    ["só PO", { numeroPo: "PO26-10-0471" }, "Compra nacional · PO26-10-0471"],
    ["pasta e PO", { pasta: " 2026 - 234 ", numeroPo: " PO26-10-0471 " }, "Compra nacional · Pasta 2026 - 234 · PO26-10-0471"],
    ["PO antigo sem o prefixo ganha \"PO \"", { numeroPo: "26-0471" }, "Compra nacional · PO 26-0471"],
    ["só espaços não conta", { pasta: "   ", numeroPo: "  " }, "Compra nacional"],
    ["pasta null de linha antiga", { pasta: null as unknown as string }, "Compra nacional"],
  ])("title do card, %s", (_nome, extra, esperado) => {
    expect(tituloCompraNacional(proc("a", { compra: "nacional", ...extra }))).toBe(esperado);
  });

  it("title: \"\" na Importação, mesmo com pasta e PO", () => {
    expect(tituloCompraNacional(proc("a", { compra: "importacao", pasta: "2026 - 1", numeroPo: "PO26-10-0471" }))).toBe("");
  });

  it("painel: a linha de cima existe só com a Compra nacional; sem nada, não existe", () => {
    const nada = { pastaPo: "", ordem: "", pagamento: null };
    expect(haLinhaDeCima({ ...nada, compra: "Compra nacional" })).toBe(true);
    expect(haLinhaDeCima({ ...nada, compra: "" })).toBe(false);
    expect(haLinhaDeCima(nada)).toBe(false);
  });
});

describe("busca", () => {
  const nacional = proc("nac", { compra: "nacional" });
  const importacao = proc("imp", { compra: "importacao", pasta: "2026 - 1" });
  const antigo = proc("ant");
  const fornecedorNacional = proc("forn", { compra: "importacao", fornecedor: "Nacional" });
  const todos = [nacional, importacao, antigo, fornecedorNacional];
  const achados = (termo: string) => filtrarPorBusca(todos, termo).map((p) => p.id);

  it("\"compra nacional\" entra nos campos pesquisáveis só da compra nacional", () => {
    expect(camposPesquisaveis(nacional)).toContain("compra nacional");
    for (const p of [importacao, antigo, fornecedorNacional]) {
      expect(camposPesquisaveis(p).join("\n"), p.id).not.toContain("compra");
    }
  });

  it("\"compra nacional\" acha só a compra nacional (nem importação, nem o fornecedor Nacional)", () => {
    expect(achados("compra nacional")).toEqual(["nac"]);
    expect(achados("  Compra   NACIONAL ")).toEqual(["nac"]);
    expect(achados("nacional compra")).toEqual(["nac"]);
    expect(achados("compra")).toEqual(["nac"]);
  });

  it("\"nacional\" sozinho acha a compra nacional E o fornecedor Nacional (o fornecedor já era achado)", () => {
    expect(achados("nacional")).toEqual(["nac", "forn"]);
  });

  it("\"importação\" não passa a achar ninguém pela Compra", () => {
    expect(achados("importacao")).toEqual([]);
    expect(achados("compra importacao")).toEqual([]);
  });

  it("junto com outro campo (todas as palavras): \"compra nacional dani\"", () => {
    expect(achados("compra nacional dani")).toEqual(["nac"]);
  });

  it("processo que vira Nacional (objeto novo, updatedAt novo) passa a ser achado", () => {
    const antes = proc("x", { updatedAt: "v1" });
    expect(filtrarPorBusca([antes], "compra nacional")).toEqual([]);
    expect(filtrarPorBusca([{ ...antes, compra: "nacional", updatedAt: "v2" }], "compra nacional")).toHaveLength(1);
  });

  it("BUSCA_DESCRICAO cita \"compra nacional\" no meio, sem mudar o começo nem o fim", () => {
    const pagina = readFileSync(resolve(__dirname, "../..", "app/pages/processos.vue"), "utf-8");
    const descricao = /const BUSCA_DESCRICAO =\s*"([^"]+)";/.exec(pagina)?.[1] ?? "";
    expect(descricao).toMatch(/^Buscar em todos os campos: paciente, pasta, PO, medicamento, laboratório, brand,/);
    expect(descricao).toContain("local de entrega, status, pagamento, compra nacional e, nos entregues, o pagamento da transportadora");
    expect(descricao).toMatch(/Várias palavras: todas precisam aparecer\.$/);
  });
});
