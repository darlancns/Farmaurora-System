import { describe, expect, it } from "vitest";
import { filtrarPorBusca, camposPesquisaveis } from "../../app/utils/processoBusca";
import { planejarFocoProcesso } from "../../app/utils/processoFoco";
import { ordenarCancelados, separarListasComNacional } from "../../app/utils/processoListas";
import type { Processo, TipoCompraProcesso } from "#shared/types/processo";

// Aba "Cancelados" (Etapa 5): "cancelado primeiro" nas listas (separarListasComNacional), a ordem da aba (ordenarCancelados), o foco
// do "ir até o processo" e a busca pelo motivo e por "cancelado". Funções puras; dados fictícios (TESTE).

function proc(
  id: string,
  status: Processo["status"] = "em_transito",
  extra: { compra?: TipoCompraProcesso; em?: string | null; motivo?: string; pasta?: string } = {},
): Processo {
  const p: Processo = {
    id,
    paciente: `TESTE ${id}`,
    numeroRemessa: 1,
    pasta: extra.pasta ?? "",
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [],
    status,
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: `v-${id}`,
  };
  if (extra.compra) p.compra = extra.compra;
  if (extra.em !== undefined && extra.em !== null) p.cancelamento = { em: extra.em, ...(extra.motivo ? { motivo: extra.motivo } : {}) };
  return p;
}
const ids = (lista: readonly Processo[]) => lista.map((p) => p.id);
const EM = (dia: number, hora = 12) => `2026-12-${String(dia).padStart(2, "0")}T${String(hora).padStart(2, "0")}:00:00.000Z`;

describe("separarListasComNacional: cancelado primeiro", () => {
  const impAndamento = proc("imp-and");
  const impEntregue = proc("imp-ent", "entregue");
  const nacAndamento = proc("nac-and", "elaboracao_fornecedores", { compra: "nacional" });
  const nacEntregue = proc("nac-ent", "entregue", { compra: "nacional" });
  const impCancelado = proc("imp-can", "desembaraco", { em: EM(5) });
  const nacCancelado = proc("nac-can", "elaboracao_fornecedores", { compra: "nacional", em: EM(6) });
  const nacCanceladoHerdado = proc("nac-can-herd", "liberado", { compra: "nacional", em: EM(4) });
  const entregueCancelado = proc("ent-can", "entregue", { em: EM(3) }); // impossível pela regra, mas o cancelado vence
  const nacEntregueCancelado = proc("nac-ent-can", "entregue", { compra: "nacional", em: EM(2) });
  const mista = [impAndamento, impCancelado, nacAndamento, nacCancelado, impEntregue, entregueCancelado, nacEntregue, nacCanceladoHerdado, nacEntregueCancelado];

  it("todo cancelado (Importação ou Nacional, qualquer status) vai para 'cancelados'", () => {
    expect(ids(separarListasComNacional(mista).cancelados).sort()).toEqual(
      ["ent-can", "imp-can", "nac-can", "nac-can-herd", "nac-ent-can"].sort(),
    );
  });

  it("o cancelado NUNCA fica em Em andamento, Entregues nem Nacional", () => {
    const { andamento, entregues, nacional } = separarListasComNacional(mista);
    for (const p of [...andamento, ...entregues, ...nacional]) expect(p.cancelamento, p.id).toBeUndefined();
    expect(ids(andamento)).toEqual(["imp-and"]);
    expect(ids(entregues)).toEqual(["imp-ent"]);
    expect(ids(nacional)).toEqual(["nac-and", "nac-ent"]);
  });

  it("Nacional cancelado sai da aba Nacional (e do contador dela): 'cancelado primeiro'", () => {
    const { nacional, cancelados } = separarListasComNacional([nacAndamento, nacCancelado]);
    expect(ids(nacional)).toEqual(["nac-and"]);
    expect(ids(cancelados)).toEqual(["nac-can"]);
  });

  it("cada processo cai em UMA aba só: nenhum sumido e nenhum duplicado", () => {
    const { andamento, entregues, nacional, cancelados } = separarListasComNacional(mista);
    const todos = [...ids(andamento), ...ids(entregues), ...ids(nacional), ...ids(cancelados)];
    expect(todos).toHaveLength(mista.length);
    expect(new Set(todos).size).toBe(mista.length);
  });

  it("cancelamento vazio (sem a data) NÃO é cancelado: o processo fica na aba de sempre", () => {
    const semData = { ...proc("sem-data"), cancelamento: { em: "", motivo: "x" } } as Processo;
    const lista = separarListasComNacional([semData]);
    expect(ids(lista.andamento)).toEqual(["sem-data"]);
    expect(lista.cancelados).toEqual([]);
  });

  it("reativado (cancelamento some) volta para a aba pelo status e pela compra", () => {
    const { cancelamento: _c, ...reativado } = impCancelado;
    expect(ids(separarListasComNacional([reativado as Processo]).andamento)).toEqual(["imp-can"]);
    const { cancelamento: _n, ...nacReativado } = nacCancelado;
    expect(ids(separarListasComNacional([nacReativado as Processo]).nacional)).toEqual(["nac-can"]);
  });

  it("sem nenhum cancelado: 'cancelados' vem vazia e o resto é igual ao de sempre", () => {
    const lista = separarListasComNacional([impAndamento, impEntregue, nacAndamento, nacEntregue]);
    expect(lista.cancelados).toEqual([]);
    expect(ids(lista.andamento)).toEqual(["imp-and"]);
    expect(ids(lista.entregues)).toEqual(["imp-ent"]);
    expect(ids(lista.nacional)).toEqual(["nac-and", "nac-ent"]);
  });

  it("não altera a lista recebida", () => {
    const copia = [...mista];
    separarListasComNacional(mista);
    expect(mista).toEqual(copia);
  });
});

describe("ordem da aba Cancelados (ordenarCancelados)", () => {
  it("o cancelado há menos tempo primeiro (mais recente para o mais antigo)", () => {
    const lista = [proc("a", "em_transito", { em: EM(3) }), proc("b", "em_transito", { em: EM(9) }), proc("c", "em_transito", { em: EM(6) })];
    expect(ids(ordenarCancelados(lista))).toEqual(["b", "c", "a"]);
    expect(ids(separarListasComNacional(lista).cancelados)).toEqual(["b", "c", "a"]);
  });

  it("compara o INSTANTE, não o texto: fusos e frações diferentes", () => {
    const lista = [
      proc("antigo", "em_transito", { em: "2026-12-09T23:30:00.000-03:00" }), // 02:30Z do dia 10
      proc("novo", "em_transito", { em: "2026-12-10T01:00:00.000Z" }),
    ];
    expect(ids(ordenarCancelados(lista))).toEqual(["antigo", "novo"]);
  });

  it("empate de data: Pasta crescente (os números valem como número); pasta vazia no fim; depois o id", () => {
    const igual = EM(8);
    const lista = [
      proc("s", "em_transito", { em: igual, pasta: "" }),
      proc("p10", "em_transito", { em: igual, pasta: "2026 - 10" }),
      proc("p9", "em_transito", { em: igual, pasta: "2026 - 9" }),
      proc("z", "em_transito", { em: igual, pasta: "2026 - 20" }),
      proc("y", "em_transito", { em: igual, pasta: "2026 - 20" }),
    ];
    expect(ids(ordenarCancelados(lista))).toEqual(["p9", "p10", "y", "z", "s"]);
  });

  it("pasta vazia fica depois da que tem pasta, qualquer que seja a ordem em que chegam (par de dois)", () => {
    const igual = EM(8);
    const vazia = proc("vazia", "em_transito", { em: igual, pasta: "" });
    const comPasta = proc("com", "em_transito", { em: igual, pasta: "2026 - 9" });
    expect(ids(ordenarCancelados([vazia, comPasta]))).toEqual(["com", "vazia"]);
    expect(ids(ordenarCancelados([comPasta, vazia]))).toEqual(["com", "vazia"]);
    expect(ids(ordenarCancelados([vazia, proc("so-espacos", "em_transito", { em: igual, pasta: "   " })]))).toEqual(["so-espacos", "vazia"]); // as duas vazias: pelo id
  });

  it("a data manda mais que a pasta", () => {
    const lista = [proc("a", "em_transito", { em: EM(2), pasta: "2026 - 1" }), proc("b", "em_transito", { em: EM(7), pasta: "2026 - 99" })];
    expect(ids(ordenarCancelados(lista))).toEqual(["b", "a"]);
  });

  it("devolve uma lista nova e não altera a recebida", () => {
    const lista = [proc("a", "em_transito", { em: EM(2) }), proc("b", "em_transito", { em: EM(7) })];
    const copia = [...lista];
    expect(ordenarCancelados(lista)).not.toBe(lista);
    expect(lista).toEqual(copia);
  });
});

describe("planejarFocoProcesso: processo cancelado", () => {
  const imp = proc("imp", "desembaraco", { em: EM(5) });
  const nac = proc("nac", "elaboracao_fornecedores", { compra: "nacional", em: EM(5) });
  const entregue = proc("ent", "entregue", { em: EM(5) });
  const normal = proc("normal");
  const nacNormal = proc("nacn", "em_transito", { compra: "nacional" });
  const todos = [imp, nac, entregue, normal, nacNormal];

  it("cancelado de Importação, de Nacional e até o 'entregue' vão para a aba Cancelados", () => {
    expect(planejarFocoProcesso(todos, todos, "imp")).toEqual({ aba: "cancelados", limparFiltros: false });
    expect(planejarFocoProcesso(todos, todos, "nac")).toEqual({ aba: "cancelados", limparFiltros: false });
    expect(planejarFocoProcesso(todos, todos, "ent")).toEqual({ aba: "cancelados", limparFiltros: false });
  });

  it("cancelado escondido pela busca/filtro: pede para limpar os filtros (e ainda vai para Cancelados)", () => {
    expect(planejarFocoProcesso(todos, [normal], "nac")).toEqual({ aba: "cancelados", limparFiltros: true });
  });

  it("não cancelados seguem como antes (Importação por status, Nacional na aba Nacional)", () => {
    expect(planejarFocoProcesso(todos, todos, "normal")).toEqual({ aba: "andamento", limparFiltros: false });
    expect(planejarFocoProcesso(todos, todos, "nacn")).toEqual({ aba: "nacional", limparFiltros: false });
  });
});

describe("busca: o motivo e a palavra 'cancelado' (só no cancelado)", () => {
  const can = proc("can", "em_transito", { em: EM(5), motivo: "Paciente desistiu do tratamento" });
  const canSemMotivo = proc("can-sem", "em_transito", { em: EM(5) });
  const normal = proc("normal");

  it("acha pelo texto do motivo (sem acento nem maiúscula) e por várias palavras dele", () => {
    expect(ids(filtrarPorBusca([can, canSemMotivo, normal], "desistiu"))).toEqual(["can"]);
    expect(ids(filtrarPorBusca([can, canSemMotivo, normal], "DESISTIÚ tratamento"))).toEqual(["can"]);
  });

  it("acha pela palavra 'cancelado', mesmo sem motivo; o processo NÃO cancelado não é achado", () => {
    expect(ids(filtrarPorBusca([can, canSemMotivo, normal], "cancelado"))).toEqual(["can", "can-sem"]);
  });

  it("o motivo só vale para o cancelado: a mesma frase num não cancelado não entra nos campos", () => {
    expect(camposPesquisaveis(normal)).not.toContain("cancelado");
    const comMotivoSolto = { ...normal, cancelamento: { em: "", motivo: "desistiu" } } as Processo;
    expect(camposPesquisaveis(comMotivoSolto)).not.toContain("desistiu");
    expect(ids(filtrarPorBusca([normal, comMotivoSolto], "desistiu"))).toEqual([]);
  });

  it("palavra do motivo + palavra de outro campo (todas precisam aparecer)", () => {
    expect(ids(filtrarPorBusca([can], "desistiu TESTE"))).toEqual(["can"]);
    expect(ids(filtrarPorBusca([can], "desistiu inexistente"))).toEqual([]);
  });

  it("Nacional: os campos de Importação continuam ignorados (a busca não mudou)", () => {
    const nac = { ...proc("nac", "em_transito", { compra: "nacional" }), despachante: "Despachante X", companhiaAerea: "CIA Y", numeroAwb: "1234567890" } as Processo;
    const campos = camposPesquisaveis(nac).join("|");
    expect(campos).not.toContain("despachante x");
    expect(campos).not.toContain("cia y");
    expect(campos).not.toContain("1234567890");
    expect(campos).toContain("compra nacional");
    // E o Nacional cancelado só ganha "cancelado" e o motivo.
    const nacCan = { ...nac, cancelamento: { em: EM(5), motivo: "Sem estoque" } } as Processo;
    expect(camposPesquisaveis(nacCan)).toEqual([...camposPesquisaveis(nac), "cancelado", "sem estoque"]);
  });

  it("a busca de sempre (paciente, pasta) continua achando o cancelado", () => {
    const comPasta = proc("c1", "em_transito", { em: EM(5), pasta: "2026 - 375" });
    expect(ids(filtrarPorBusca([comPasta, normal], "375"))).toEqual(["c1"]);
    expect(ids(filtrarPorBusca([comPasta, normal], "TESTE c1"))).toEqual(["c1"]);
  });
});
