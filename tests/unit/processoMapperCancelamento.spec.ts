import { describe, expect, it } from "vitest";
import { colunasDeDTO, montarProcesso, type FollowUpRow } from "../../server/utils/processoMappers";
import type { Processo, ProcessoPatchDTO } from "../../shared/types/processo";

// O mapper e o cancelamento: as 3 colunas (cancelado_em, motivo_cancelamento, cancelado_por) viram Processo.cancelamento SÓ quando há a
// data; o status volta exatamente como antes (legados normalizados, Nacional efetivo); e nada do que o app devolve (o processo inteiro)
// consegue gravar essas colunas por colunasDeDTO. Funções puras, sem rede. Dados fictícios (TESTE).

function linha(extra: Record<string, unknown> = {}): FollowUpRow {
  return {
    id: "proc_1",
    paciente: "TESTE Fulano",
    numero_remessa: 1,
    pasta: "2026 - 1",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavel_operacional: "Bruno",
    status: "desembaraco",
    medicamentos: [],
    pendencias: [],
    atualizacoes: [],
    compra: "importacao",
    created_at: "2026-11-01T00:00:00.000000+00:00",
    updated_at: "2026-11-05T10:00:00.123456+00:00",
    ...extra,
  } as unknown as FollowUpRow;
}

describe("montarProcesso — o cancelamento só existe com a data", () => {
  it("sem cancelado_em (ausente, null, vazio ou só espaços): o campo fica AUSENTE — nunca um objeto vazio", () => {
    for (const cancelado_em of [undefined, null, "", "   "]) {
      const p = montarProcesso(linha({ cancelado_em }));
      expect(p, JSON.stringify(cancelado_em)).not.toHaveProperty("cancelamento");
      expect(Object.keys(p)).not.toContain("cancelamento");
    }
  });

  it("motivo e 'por' SOLTOS (sem a data) não criam o objeto (a CHECK do banco os proíbe, mas a leitura não confia)", () => {
    for (const extra of [{ motivo_cancelamento: "x" }, { cancelado_por: "Cris" }, { motivo_cancelamento: "x", cancelado_por: "Cris" }]) {
      expect(montarProcesso(linha({ cancelado_em: null, ...extra }))).not.toHaveProperty("cancelamento");
    }
  });

  it("só com a data: { em } e nenhuma outra chave", () => {
    const p = montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: null, cancelado_por: null }));
    expect(p.cancelamento).toEqual({ em: "2026-12-09T12:00:00.000Z" });
    expect(Object.keys(p.cancelamento!)).toEqual(["em"]);
  });

  it("com data, motivo e quem cancelou: os três, e motivo ou 'por' vazios não entram", () => {
    const completo = montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "Paciente desistiu", cancelado_por: "Cris" }));
    expect(completo.cancelamento).toEqual({ em: "2026-12-09T12:00:00.000Z", motivo: "Paciente desistiu", por: "Cris" });
    const vazios = montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "", cancelado_por: "" }));
    expect(vazios.cancelamento).toEqual({ em: "2026-12-09T12:00:00.000Z" });
  });

  it("`em` sai em ISO: o timestamptz do Postgres ('+00:00', com microssegundos ou em outro fuso) é normalizado para UTC", () => {
    expect(montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00+00:00" })).cancelamento!.em).toBe("2026-12-09T12:00:00.000Z");
    expect(montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00.123456+00:00" })).cancelamento!.em).toBe("2026-12-09T12:00:00.123Z");
    expect(montarProcesso(linha({ cancelado_em: "2026-12-09T09:00:00-03:00" })).cancelamento!.em).toBe("2026-12-09T12:00:00.000Z");
  });

  it("uma data que não é data não derruba a leitura: o texto vem como está (e o processo continua cancelado)", () => {
    expect(montarProcesso(linha({ cancelado_em: "texto estranho" })).cancelamento).toEqual({ em: "texto estranho" });
  });
});

describe("montarProcesso — o status sai como sempre (preservado)", () => {
  it("cancelado ou não, o status é o mesmo (legados normalizados, Nacional efetivo, Entregue)", () => {
    const CANCELADO = { cancelado_em: "2026-12-09T12:00:00.000Z" };
    for (const [status, compra, esperado] of [
      ["elaboracao_fornecedores", "importacao", "elaboracao_fornecedores"],
      ["em_transito", "importacao", "em_transito"],
      ["desembaraco", "importacao", "desembaraco"],
      ["liberado", "importacao", "liberado"],
      ["entregue", "importacao", "entregue"],
      ["aguardando_inicio", "importacao", "elaboracao_fornecedores"],
      ["liberado_parcial", "importacao", "desembaraco"],
      ["outro", "importacao", "desembaraco"],
      ["desembaraco", "nacional", "elaboracao_fornecedores"],
      ["entregue", "nacional", "entregue"],
    ] as const) {
      expect(montarProcesso(linha({ status, compra })).status, `${status}/${compra}`).toBe(esperado);
      expect(montarProcesso(linha({ status, compra, ...CANCELADO })).status, `cancelado ${status}/${compra}`).toBe(esperado);
    }
  });

  it("o resto do processo é idêntico: a única diferença entre cancelado e não cancelado é a chave `cancelamento`", () => {
    const normal = montarProcesso(linha());
    const cancelado = montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "x", cancelado_por: "Cris" }));
    const { cancelamento, ...resto } = cancelado;
    expect(cancelamento).toBeDefined();
    expect(resto).toEqual(normal);
    expect(cancelado.updatedAt).toBe(normal.updatedAt);
    expect(cancelado.statusDesde).toBe(normal.statusDesde);
  });
});

describe("colunasDeDTO — o app nunca grava o cancelamento", () => {
  const COLUNAS = ["cancelado_em", "motivo_cancelamento", "cancelado_por"];
  const cancelamento = { em: "2026-12-10T10:00:00.000Z", motivo: "Do corpo", por: "Alguém" };

  it("patch com `cancelamento` (em qualquer formato) não gera nenhuma das 3 colunas", () => {
    for (const patch of [{ cancelamento }, { cancelamento: null }, { cancelamento: {} }, { paciente: "x", cancelamento }]) {
      for (const parcial of [false, true]) {
        const col = colunasDeDTO(patch as unknown as ProcessoPatchDTO, { parcial });
        for (const c of COLUNAS) expect(c in col, `${JSON.stringify(patch)} ${c}`).toBe(false);
        expect(Object.keys(col).some((k) => k.includes("cancel"))).toBe(false);
      }
    }
  });

  it("o processo INTEIRO devolvido pelo app (com `cancelamento`) vira colunas sem nenhuma do cancelamento", () => {
    const lido: Processo = montarProcesso(linha({ cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "x", cancelado_por: "Cris" }));
    const col = colunasDeDTO(lido as unknown as ProcessoPatchDTO);
    expect(Object.keys(col).filter((k) => k.includes("cancel"))).toEqual([]);
    // E nem o status nem o status_desde (do gatilho) saem dele além do que o DTO sempre gravou.
    expect("status_desde" in col).toBe(false);
  });
});
