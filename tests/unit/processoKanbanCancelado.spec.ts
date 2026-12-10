import { describe, expect, it } from "vitest";
import type { Processo, StatusProcesso, TipoCompraProcesso } from "#shared/types/processo";
import { STATUS_PROCESSO_ORDER } from "#shared/constants/processos";
import {
  agruparPorColuna,
  alvoDeMovimentoValido,
  colunaDoProcesso,
  COLUNAS_KANBAN,
  opcoesMoverPara,
} from "../../app/utils/processoKanban";
import {
  agruparQuadro,
  COLUNA_CANCELADO,
  COLUNAS_DO_QUADRO,
  colunaDoQuadro,
} from "../../app/utils/processoKanbanCancelado";

// A 6ª coluna do quadro (app/utils/processoKanbanCancelado.ts): "de tela", sem ser um status. As 5 colunas de sempre ficam como estão.

function proc(id: string, pasta = "2026 - 1", status: StatusProcesso = "em_transito", extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `Paciente ${id}`,
    numeroRemessa: 1,
    pasta,
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [],
    status,
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-10-14T00:00:00.000Z",
    updatedAt: "2026-10-14T00:00:00.000Z",
    statusDesde: "2026-11-01T12:00:00.000Z",
    ...extra,
  };
}
const canc = (id: string, em: string, pasta = "2026 - 1", status: StatusProcesso = "em_transito", extra: Partial<Processo> = {}): Processo =>
  proc(id, pasta, status, { cancelamento: { em }, ...extra });
const nacional = (id: string, extra: Partial<Processo> = {}): Processo => proc(id, "2026 - 1", "elaboracao_fornecedores", { compra: "nacional", ...extra });
const ids = (l: readonly Processo[]) => l.map((p) => p.id);

describe("COLUNAS_DO_QUADRO / COLUNA_CANCELADO", () => {
  it("Cancelado: id, status e título 'cancelado'/'Cancelado'", () => {
    expect(COLUNA_CANCELADO).toEqual({ id: "cancelado", status: "cancelado", rotulo: "Cancelado" });
  });

  it("as 6 colunas: as 5 de sempre, na mesma ordem e com os mesmos ids, e Cancelado depois", () => {
    expect(COLUNAS_DO_QUADRO.map((c) => c.id)).toEqual(["na-origem", "em-transito", "desembaraco", "liberado", "entregue", "cancelado"]);
    expect(COLUNAS_DO_QUADRO.slice(0, 5)).toEqual(COLUNAS_KANBAN.map((c) => ({ id: c.id, status: c.status, rotulo: c.rotulo })));
    expect(COLUNAS_DO_QUADRO[5]).toBe(COLUNA_CANCELADO);
  });

  it("as 5 colunas do fluxo continuam sendo 5 (a de tela não entra em COLUNAS_KANBAN nem nos status)", () => {
    expect(COLUNAS_KANBAN).toHaveLength(5);
    expect(COLUNAS_KANBAN.map((c) => c.status)).toEqual(STATUS_PROCESSO_ORDER);
    expect(COLUNAS_KANBAN.map((c) => c.status as string)).not.toContain("cancelado");
    expect(STATUS_PROCESSO_ORDER as string[]).not.toContain("cancelado");
  });
});

describe("colunaDoQuadro", () => {
  it("sem cancelamento: a coluna que o app já calcula (colunaDoProcesso), inclusive para os legados", () => {
    for (const s of [...STATUS_PROCESSO_ORDER, "aguardando_inicio", "liberado_parcial", "outro", "lixo"] as string[]) {
      const p = proc("a", "2026 - 1", s as StatusProcesso);
      expect(colunaDoQuadro(p), s).toBe(colunaDoProcesso(p));
    }
    expect(colunaDoQuadro(proc("a", "2026 - 1", "aguardando_inicio" as StatusProcesso))).toBe("elaboracao_fornecedores");
    expect(colunaDoQuadro(proc("a", "2026 - 1", "outro" as StatusProcesso))).toBe("desembaraco");
  });

  it("cancelado: 'cancelado', qualquer que seja o status guardado (o status não muda)", () => {
    for (const s of [...STATUS_PROCESSO_ORDER, "aguardando_inicio", "liberado_parcial", "outro"] as string[]) {
      const p = canc("a", "2026-12-10T15:00:00.000Z", "2026 - 1", s as StatusProcesso);
      expect(colunaDoQuadro(p), s).toBe("cancelado");
      expect(p.status).toBe(s);
    }
  });

  it("CONTRATO: um cancelado nunca é devolvido como uma das 5 colunas do fluxo", () => {
    const cinco = new Set<string>(STATUS_PROCESSO_ORDER);
    for (const s of [...STATUS_PROCESSO_ORDER, "aguardando_inicio", "liberado_parcial", "outro", "lixo"] as string[]) {
      for (const compra of [undefined, "importacao", "nacional"] as (TipoCompraProcesso | undefined)[]) {
        const p = canc("a", "2026-12-10T15:00:00.000Z", "2026 - 1", s as StatusProcesso, { compra });
        expect(cinco.has(colunaDoQuadro(p)), `${s}/${compra}`).toBe(false);
      }
    }
  });

  it("cancelamento sem `em` (vazio) não tira o processo da coluna do status", () => {
    expect(colunaDoQuadro(proc("a", "2026 - 1", "liberado", { cancelamento: { em: "" } }))).toBe("liberado");
  });
});

describe("agruparQuadro", () => {
  const CINCO = ["elaboracao_fornecedores", "em_transito", "desembaraco", "liberado", "entregue"] as const;

  it("lista vazia: as 6 listas existem e estão vazias", () => {
    const g = agruparQuadro([]);
    expect(Object.keys(g)).toEqual([...CINCO, "cancelado"]);
    for (const k of [...CINCO, "cancelado"] as const) expect(g[k], k).toEqual([]);
  });

  it("nenhum cancelado em nenhuma das 5 colunas, qualquer que seja o status guardado; todos na lista cancelado", () => {
    const lista = [
      canc("c1", "2026-12-01T12:00:00Z", "2026 - 1", "elaboracao_fornecedores"),
      canc("c2", "2026-12-02T12:00:00Z", "2026 - 2", "em_transito"),
      canc("c3", "2026-12-03T12:00:00Z", "2026 - 3", "desembaraco"),
      canc("c4", "2026-12-04T12:00:00Z", "2026 - 4", "liberado"),
      canc("c5", "2026-12-05T12:00:00Z", "2026 - 5", "outro" as StatusProcesso),
      proc("v1", "2026 - 6", "em_transito"),
    ];
    const g = agruparQuadro(lista);
    for (const k of CINCO) for (const p of g[k]) expect(p.cancelamento, `${k}/${p.id}`).toBeUndefined();
    expect(ids(g.em_transito)).toEqual(["v1"]);
    expect(new Set(ids(g.cancelado))).toEqual(new Set(["c1", "c2", "c3", "c4", "c5"]));
  });

  it("as 5 colunas ficam IGUAIS ao agruparPorColuna do mesmo conjunto sem os cancelados (mesmos processos, mesma ordem)", () => {
    const vivos = [
      proc("1", "2026 - 5", "entregue", { statusDesde: "2026-11-02T00:00:00Z" }),
      proc("2", "2026 - 2", "em_transito", { statusDesde: "2026-11-03T00:00:00Z" }),
      proc("3", "2026 - 1", "em_transito", { statusDesde: "2026-11-03T00:00:00Z" }),
      proc("4", "2026 - 3", "elaboracao_fornecedores"),
      proc("5", "2025 - 1", "entregue", { statusDesde: "2026-11-09T00:00:00Z" }),
      proc("6", "2026 - 9", "aguardando_inicio" as StatusProcesso),
      proc("7", "2026 - 8", "liberado_parcial" as StatusProcesso),
      proc("8", "2026 - 7", "outro" as StatusProcesso),
    ];
    const cancelados = [canc("x", "2026-12-01T00:00:00Z"), canc("y", "2026-12-02T00:00:00Z", "2026 - 1", "entregue")];
    const esperado = agruparPorColuna(vivos);
    // Misturados em posições diferentes, para a ordem de entrada não ajudar.
    const g = agruparQuadro([cancelados[0]!, ...vivos.slice(0, 3), cancelados[1]!, ...vivos.slice(3)]);
    for (const k of CINCO) expect(ids(g[k]), k).toEqual(ids(esperado[k]));
  });

  it("nenhum Nacional em lugar nenhum (cancelado ou não, qualquer status): sai das 6 listas", () => {
    const g = agruparQuadro([
      nacional("n1"),
      nacional("n2", { status: "entregue" }),
      nacional("n3", { status: "desembaraco" }),
      nacional("n4", { cancelamento: { em: "2026-12-01T00:00:00Z" } }),
      nacional("n5", { status: "entregue", cancelamento: { em: "2026-12-01T00:00:00Z" } }),
      proc("i1"),
      canc("i2", "2026-12-01T00:00:00Z"),
    ]);
    const todos = [...CINCO.flatMap((k) => g[k]), ...g.cancelado];
    expect(ids(todos).sort()).toEqual(["i1", "i2"]);
    expect(todos.some((p) => p.compra === "nacional")).toBe(false);
  });

  it("Importação com compra ausente ou 'importacao' entra normalmente (só 'nacional' sai)", () => {
    const g = agruparQuadro([proc("a"), proc("b", "2026 - 1", "em_transito", { compra: "importacao" }), canc("c", "2026-12-01T00:00:00Z", "2026 - 1", "em_transito", { compra: "importacao" })]);
    expect(ids(g.em_transito).sort()).toEqual(["a", "b"]);
    expect(ids(g.cancelado)).toEqual(["c"]);
  });

  it("ordem do Cancelado: o cancelado há MENOS tempo em cima", () => {
    const g = agruparQuadro([
      canc("antigo", "2026-11-01T12:00:00Z"),
      canc("novo", "2026-12-09T12:00:00Z"),
      canc("meio", "2026-11-20T12:00:00Z"),
    ]);
    expect(ids(g.cancelado)).toEqual(["novo", "meio", "antigo"]);
  });

  it("ordem do Cancelado compara o INSTANTE, não o texto (fusos e frações diferentes)", () => {
    // 2026-12-10T23:30-03:00 = 02:30Z do dia 11; é DEPOIS de 2026-12-11T01:00:00Z, embora o texto "2026-12-10…" seja menor.
    const g = agruparQuadro([
      canc("a", "2026-12-11T01:00:00.000Z"),
      canc("b", "2026-12-10T23:30:00.000-03:00"),
      canc("c", "2026-12-11T01:00:00.001Z"),
    ]);
    expect(ids(g.cancelado)).toEqual(["b", "c", "a"]);
  });

  it("empate no instante: Pasta crescente (9 antes de 10, sem pasta por último) e depois o id", () => {
    const em = "2026-12-05T12:00:00.000Z";
    const g = agruparQuadro([
      canc("z", em, ""),
      canc("a10", em, "2026 - 10"),
      canc("a9", em, "2026 - 9"),
      canc("b2", em, "2026 - 9"),
      canc("a1", em, "2025 - 400"),
    ]);
    expect(ids(g.cancelado)).toEqual(["a1", "a9", "b2", "a10", "z"]);
  });

  it("a ordem não depende da ordem de entrada (embaralhar dá o mesmo resultado)", () => {
    const itens = [
      canc("a", "2026-12-01T00:00:00Z", "2026 - 3"),
      canc("b", "2026-12-01T00:00:00Z", "2026 - 1"),
      canc("c", "2026-12-07T00:00:00Z", "2026 - 2"),
      canc("d", "2026-11-07T00:00:00Z", ""),
    ];
    const esperado = ["c", "b", "a", "d"];
    expect(ids(agruparQuadro(itens).cancelado)).toEqual(esperado);
    expect(ids(agruparQuadro([...itens].reverse()).cancelado)).toEqual(esperado);
    expect(ids(agruparQuadro([itens[2]!, itens[0]!, itens[3]!, itens[1]!]).cancelado)).toEqual(esperado);
  });

  it("instante inválido vai para o fim da coluna Cancelado (e nunca derruba o quadro)", () => {
    const g = agruparQuadro([canc("ruim", "lixo"), canc("ok", "2026-11-01T00:00:00Z"), canc("ruim2", "2026-13-45T99:00:00Z", "2025 - 1")]);
    expect(ids(g.cancelado)).toEqual(["ok", "ruim2", "ruim"]);
  });

  it("o statusDesde NÃO manda no Cancelado (quem manda é o cancelado_em)", () => {
    const g = agruparQuadro([
      canc("a", "2026-12-09T00:00:00Z", "2026 - 1", "em_transito", { statusDesde: "2026-01-01T00:00:00Z" }),
      canc("b", "2026-12-01T00:00:00Z", "2026 - 1", "em_transito", { statusDesde: "2026-12-08T00:00:00Z" }),
    ]);
    expect(ids(g.cancelado)).toEqual(["a", "b"]);
  });

  it("conserva o total: a soma das 6 colunas é o número de processos que não são Nacional", () => {
    const lista = [
      proc("1", "2026 - 1", "elaboracao_fornecedores"),
      proc("2", "2026 - 2", "em_transito"),
      proc("3", "2026 - 3", "desembaraco"),
      proc("4", "2026 - 4", "liberado"),
      proc("5", "2026 - 5", "entregue"),
      proc("6", "2026 - 6", "outro" as StatusProcesso),
      canc("7", "2026-12-01T00:00:00Z"),
      canc("8", "2026-12-02T00:00:00Z", "2026 - 8", "liberado"),
      nacional("n1"),
      nacional("n2", { status: "entregue" }),
      nacional("n3", { cancelamento: { em: "2026-12-03T00:00:00Z" } }),
    ];
    const g = agruparQuadro(lista);
    const soma = [...CINCO.flatMap((k) => g[k]), ...g.cancelado];
    expect(soma).toHaveLength(lista.filter((p) => p.compra !== "nacional").length);
    expect(soma).toHaveLength(8);
    // Cada processo aparece UMA vez só.
    expect(new Set(ids(soma)).size).toBe(soma.length);
  });

  it("não altera a lista de entrada nem os processos", () => {
    const lista = [canc("b", "2026-11-01T00:00:00Z"), canc("a", "2026-12-01T00:00:00Z"), nacional("n"), proc("v")];
    const antes = JSON.stringify(lista);
    agruparQuadro(lista);
    expect(JSON.stringify(lista)).toBe(antes);
    expect(ids(lista)).toEqual(["b", "a", "n", "v"]);
  });

  it("agruparPorColuna NÃO foi mudado: sem o quadro, ainda agrupa só pelos 5 status (um cancelado cai na coluna do seu status)", () => {
    const g = agruparPorColuna([canc("c", "2026-12-01T00:00:00Z", "2026 - 1", "desembaraco")]);
    expect(Object.keys(g)).toEqual([...CINCO]);
    expect(ids(g.desembaraco)).toEqual(["c"]);
  });
});

describe("arrastar e mover: 'cancelado' continua fora do jogo (nada mudou em processoKanban.ts)", () => {
  it("'cancelado' não é alvo válido de movimento, para Importação, Nacional, cancelado ou não", () => {
    const candidatos = [
      proc("a"),
      proc("b", "2026 - 1", "desembaraco", { compra: "nacional" }),
      canc("c", "2026-12-01T00:00:00Z"),
      canc("d", "2026-12-01T00:00:00Z", "2026 - 1", "entregue"),
    ];
    for (const p of candidatos) expect(alvoDeMovimentoValido(p, "cancelado"), p.id).toBe(false);
  });

  it("as opções de 'Mover para…' nunca incluem Cancelado (cancelar não é mover)", () => {
    for (const p of [proc("a"), proc("b", "2026 - 1", "em_transito", { compra: "nacional" }), canc("c", "2026-12-01T00:00:00Z")]) {
      const rotulos = opcoesMoverPara(p).map((c) => c.rotulo);
      expect(rotulos, p.id).not.toContain("Cancelado");
      expect(opcoesMoverPara(p).map((c) => c.status as string), p.id).not.toContain("cancelado");
    }
    expect(opcoesMoverPara(proc("a"))).toHaveLength(4);
  });

  it("os 5 destinos de sempre continuam válidos (e o mesmo status continua inválido)", () => {
    const p = proc("a", "2026 - 1", "em_transito");
    expect(alvoDeMovimentoValido(p, "desembaraco")).toBe(true);
    expect(alvoDeMovimentoValido(p, "entregue")).toBe(true);
    expect(alvoDeMovimentoValido(p, "em_transito")).toBe(false);
    expect(alvoDeMovimentoValido(p, undefined)).toBe(false);
    expect(alvoDeMovimentoValido(p, "")).toBe(false);
  });
});
