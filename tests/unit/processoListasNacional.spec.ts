import { describe, expect, it } from "vitest";
import { separarAbas, separarListasComNacional } from "../../app/utils/processoListas";
import type { Processo, TipoCompraProcesso } from "#shared/types/processo";

// separarListasComNacional (app/utils/processoListas.ts): a aba Nacional fica com TODOS os Nacional; Em andamento e Entregues
// só com a Importação. A separarAbas antiga não muda (a tela só troca de função na Etapa 2).

function proc(id: string, status: Processo["status"], compra?: TipoCompraProcesso | null): Processo {
  const p: Processo = {
    id,
    paciente: `Paciente ${id}`,
    numeroRemessa: 1,
    pasta: "",
    empresa: "FARMAURORA",
    consultor: "André Vitório",
    medicamentos: [],
    status,
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  if (compra !== undefined) p.compra = compra as TipoCompraProcesso;
  return p;
}

const ids = (lista: Processo[]) => lista.map((p) => p.id);

describe("separarListasComNacional", () => {
  const impAndamento = proc("imp-and", "em_transito", "importacao");
  const impEntregue = proc("imp-ent", "entregue", "importacao");
  const semCompraAndamento = proc("sem-and", "desembaraco"); // sem o campo = Importação
  const nullEntregue = proc("null-ent", "entregue", null); // null = Importação
  const nacAndamento = proc("nac-and", "elaboracao_fornecedores", "nacional");
  const nacEntregue = proc("nac-ent", "entregue", "nacional");
  const nacLegado = proc("nac-leg", "liberado", "nacional"); // status de importação herdado: continua no Nacional
  const mista = [impAndamento, nacAndamento, impEntregue, semCompraAndamento, nacEntregue, nullEntregue, nacLegado];

  it("lista mista: cada processo cai em UMA aba só, nenhum sumido e nenhum duplicado", () => {
    const { andamento, entregues, nacional } = separarListasComNacional(mista);
    const todos = [...ids(andamento), ...ids(entregues), ...ids(nacional)];
    expect(todos).toHaveLength(mista.length);
    expect(new Set(todos).size).toBe(mista.length);
    expect([...todos].sort()).toEqual(ids(mista).sort());
  });

  it("Nacional fica FORA de Em andamento e de Entregues", () => {
    const { andamento, entregues } = separarListasComNacional(mista);
    for (const p of [...andamento, ...entregues]) expect(p.compra, p.id).not.toBe("nacional");
  });

  it("Nacional entregue e não entregue (inclusive com status herdado) vão todos para 'nacional', na ordem recebida", () => {
    expect(ids(separarListasComNacional(mista).nacional)).toEqual(["nac-and", "nac-ent", "nac-leg"]);
  });

  it("Importação (com compra, sem o campo ou null) é separada como a separarAbas, na ordem recebida", () => {
    const { andamento, entregues } = separarListasComNacional(mista);
    expect(ids(andamento)).toEqual(["imp-and", "sem-and"]);
    expect(ids(entregues)).toEqual(["imp-ent", "null-ent"]);
  });

  it("sem nenhum Nacional, Em andamento e Entregues são iguais aos da separarAbas e 'nacional' vem vazia", () => {
    const importacao = [impAndamento, impEntregue, semCompraAndamento, nullEntregue];
    expect(separarListasComNacional(importacao)).toEqual({ ...separarAbas(importacao), nacional: [], cancelados: [] });
  });

  it("lista vazia: as quatro abas vazias", () => {
    expect(separarListasComNacional([])).toEqual({ andamento: [], entregues: [], nacional: [], cancelados: [] });
  });

  it("não altera a lista recebida", () => {
    const copia = [...mista];
    separarListasComNacional(mista);
    expect(mista).toEqual(copia);
  });
});

describe("separarAbas antiga continua igual (ainda é a que a tela usa)", () => {
  it("separa só pelo status, sem olhar a compra: o Nacional ainda entra em Em andamento ou Entregues", () => {
    const nacAndamento = proc("nac-and", "elaboracao_fornecedores", "nacional");
    const nacEntregue = proc("nac-ent", "entregue", "nacional");
    const imp = proc("imp", "liberado", "importacao");
    const { andamento, entregues } = separarAbas([nacAndamento, imp, nacEntregue]);
    expect(ids(andamento)).toEqual(["nac-and", "imp"]);
    expect(ids(entregues)).toEqual(["nac-ent"]);
  });
});
