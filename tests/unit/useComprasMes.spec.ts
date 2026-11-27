import { describe, expect, it, vi } from "vitest";
import type { CompraDaLista, ListaCompras, TotaisDaLista } from "../../shared/types/compra";
import { compararDaLista, itemDaLista } from "../../shared/utils/compraLista";
import { montarCompraDaLista } from "../../server/utils/compraMappers";
import { montarUrlLista, useComprasMes, type ApiListaCompras, type ParametrosLista } from "../../app/composables/useComprasMes";
import { compraVaziaDeTeste, itemDeTeste } from "./helpers/compraFixtures";

// useComprasMes: mês de Brasília, canceladas sempre na lista, totais {ativas, canceladas}, "mostrar mais" e a atualização do cartão
// logo depois de salvar. API simulada (sem rede). Dados fictícios (TESTE).

const item = (sequencia: number, cancelada = false, extra: Partial<CompraDaLista> = {}): CompraDaLista => ({
  id: `cmp_${sequencia}`,
  anoMes: "2026-11",
  sequencia,
  cancelada,
  paciente: `PACIENTE TESTE ${sequencia}`,
  medicamentos: [],
  numeroOrdens: 1,
  atualizadoEm: "2026-11-19T12:00:00.000Z",
  ...extra,
});

const totaisDe = (itens: CompraDaLista[]): TotaisDaLista => ({
  ativas: itens.filter((i) => !i.cancelada).length,
  canceladas: itens.filter((i) => i.cancelada).length,
});

/** Um servidor de mentira com as compras do mês e a MESMA regra de filtro e página do de verdade. */
function servidor(porMes: Record<string, CompraDaLista[]>, tamanhoPagina = 50) {
  const chamadas: ParametrosLista[] = [];
  const api: ApiListaCompras = {
    listar: async (p) => {
      chamadas.push(p);
      const todas = [...(porMes[p.anoMes] ?? [])].sort(compararDaLista(p.ordem ?? "numero", p.inverter === true));
      const de = (p.pagina - 1) * tamanhoPagina;
      const r: ListaCompras = {
        anoMes: p.anoMes,
        compras: todas.slice(de, de + tamanhoPagina),
        pagina: p.pagina,
        limite: tamanhoPagina,
        temMais: todas.length > de + tamanhoPagina,
        total: todas.length,
        totais: totaisDe(todas),
        maiorSequencia: todas.reduce((m, c) => Math.max(m, c.sequencia), 0),
      };
      return r;
    },
  };
  return { api, chamadas };
}

const vazia = (): ListaCompras => ({ anoMes: "2026-11", maiorSequencia: 0, compras: [], pagina: 1, limite: 50, temMais: false, total: 0, totais: { ativas: 0, canceladas: 0 } });

const SEMPRE_NOVEMBRO = () => new Date("2026-11-19T15:00:00Z");

describe("mês inicial: o corrente de BRASÍLIA", () => {
  it.each([
    ["2026-12-01T01:30:00Z", "2026-11"],
    ["2026-12-01T02:59:59Z", "2026-11"],
    ["2026-12-01T03:00:00Z", "2026-12"],
    ["2027-01-01T01:00:00Z", "2026-12"],
  ])("agora = %s → %s", (agora, esperado) => {
    const m = useComprasMes({ agora: () => new Date(agora), api: servidor({}).api });
    expect(m.mes.value).toBe(esperado);
    expect(m.rotuloMes.value).toMatch(/^[A-Za-zÀ-ú]+\/\d{4}$/);
  });

  it("um mês passado na abertura (da URL) vale; um inválido é ignorado", () => {
    expect(useComprasMes({ mes: "2026-08", api: servidor({}).api }).mes.value).toBe("2026-08");
    expect(useComprasMes({ mes: "lixo", agora: SEMPRE_NOVEMBRO, api: servidor({}).api }).mes.value).toBe("2026-11");
  });

  it("o rótulo é o mês por extenso", () => {
    expect(useComprasMes({ mes: "2026-11", api: servidor({}).api }).rotuloMes.value).toBe("Novembro/2026");
  });
});

describe("carregar, totais e 'N compras'", () => {
  it("lê o mês e guarda lista, totais {ativas, canceladas} e total; 'N compras' são TODAS, as canceladas inclusive", async () => {
    const compras = [item(1), item(2), item(3), item(4), item(5, true), item(6, true)];
    const m = useComprasMes({ mes: "2026-11", api: servidor({ "2026-11": compras }).api });
    await m.carregar();
    expect(m.compras.value.map((c) => c.sequencia)).toEqual([6, 5, 4, 3, 2, 1]); // as canceladas vêm junto
    expect(m.totais.value).toEqual({ ativas: 4, canceladas: 2 });
    expect(m.totalDoMes.value).toBe(6);
    expect(m.carregando.value).toBe(false);
    expect(m.erro.value).toBeNull();
  });

  it("não há filtro por status: nem o estado nem o pedido ao servidor o conhecem", async () => {
    const s = servidor({ "2026-11": [item(1)] });
    const m = useComprasMes({ mes: "2026-11", api: s.api });
    await m.carregar();
    expect("status" in m).toBe(false);
    expect("definirStatus" in m).toBe(false);
    expect(Object.keys(s.chamadas[0]!).sort()).toEqual(["anoMes", "inverter", "ordem", "pagina"]);
  });

  it("falha na leitura: erro com a mensagem, sem derrubar o que já estava", async () => {
    const api: ApiListaCompras = { listar: vi.fn().mockRejectedValueOnce(new Error("Sem conexão.")).mockResolvedValue(vazia()) };
    const m = useComprasMes({ mes: "2026-11", api });
    await m.carregar();
    expect(m.erro.value).toBe("Sem conexão.");
    await m.carregar();
    expect(m.erro.value).toBeNull();
  });

  it("uma resposta que chega atrasada (de outro mês) é descartada", async () => {
    let soltar: (r: ListaCompras) => void = () => undefined;
    const lenta = new Promise<ListaCompras>((r) => {
      soltar = r;
    });
    const rapida = servidor({ "2026-10": [item(1, false, { anoMes: "2026-10" })] }).api;
    const api: ApiListaCompras = { listar: (p) => (p.anoMes === "2026-11" ? lenta : rapida.listar(p)) };
    const m = useComprasMes({ mes: "2026-11", api });
    const primeira = m.carregar();
    await m.irParaMes("2026-10"); // a segunda leitura termina antes
    soltar({ ...vazia(), compras: [item(9)], total: 1, totais: totaisDe([item(9)]) });
    await primeira;
    expect(m.mes.value).toBe("2026-10");
    expect(m.compras.value.map((c) => c.sequencia)).toEqual([1]);
  });
});

describe("mês anterior e próximo", () => {
  it("troca o mês, relê e vira o ano nos dois sentidos", async () => {
    const s = servidor({ "2026-12": [item(1, false, { anoMes: "2026-12" })], "2027-01": [item(1, false, { anoMes: "2027-01" })] });
    const m = useComprasMes({ mes: "2026-12", api: s.api });
    await m.mesSeguinte();
    expect([m.mes.value, m.rotuloMes.value]).toEqual(["2027-01", "Janeiro/2027"]);
    expect(m.compras.value[0]!.anoMes).toBe("2027-01");
    await m.mesAnterior();
    await m.mesAnterior();
    expect(m.mes.value).toBe("2026-11");
    expect(m.compras.value).toEqual([]);
    expect(s.chamadas.map((c) => c.anoMes)).toEqual(["2027-01", "2026-12", "2026-11"]);
  });

  it("irParaMes com texto inválido não faz nada", async () => {
    const s = servidor({});
    const m = useComprasMes({ mes: "2026-11", api: s.api });
    await m.irParaMes("novembro");
    expect(m.mes.value).toBe("2026-11");
    expect(s.chamadas).toEqual([]);
  });
});

describe("as canceladas estão sempre na lista (não há interruptor)", () => {
  const compras = [item(1), item(2), item(3, true), item(4), item(5)];

  it("aparecem sem pedir nada, e o estado não tem filtro de canceladas", async () => {
    const m = useComprasMes({ mes: "2026-11", api: servidor({ "2026-11": compras }).api });
    await m.carregar();
    expect(m.compras.value.filter((c) => c.cancelada).map((c) => c.sequencia)).toEqual([3]);
    expect(m.total.value).toBe(5);
    expect("mostrarCanceladas" in m).toBe(false);
    expect("definirMostrarCanceladas" in m).toBe(false);
  });

  it("'Por número': a cancelada fica no lugar do Nº dela, nos dois sentidos", async () => {
    const m = useComprasMes({ mes: "2026-11", api: servidor({ "2026-11": compras }).api, ordem: "numero" });
    await m.carregar();
    expect(m.compras.value.map((c) => [c.sequencia, c.cancelada])).toEqual([[5, false], [4, false], [3, true], [2, false], [1, false]]);
    await m.alternarSentido();
    expect(m.compras.value.map((c) => c.sequencia)).toEqual([1, 2, 3, 4, 5]);
  });

  it("'Mais recentes': a cancelada entra pela versão dela, como qualquer outra (nem para o fim, nem para o topo)", async () => {
    const comVersao = (sequencia: number, hora: number, cancelada = false): CompraDaLista => ({ ...item(sequencia, cancelada), atualizadoEm: `2026-11-19T${hora}:00:00.000Z` });
    const m = useComprasMes({ mes: "2026-11", api: servidor({ "2026-11": [comVersao(1, 15), comVersao(2, 14, true), comVersao(3, 13)] }).api, ordem: "recentes" });
    await m.carregar();
    expect(m.compras.value.map((c) => c.sequencia)).toEqual([1, 2, 3]);
  });
});

describe("mostrar mais (50 em 50)", () => {
  const cento = Array.from({ length: 120 }, (_, i) => item(i + 1));

  it("soma a próxima página sem repetir; temMais cai a false na última; N de M", async () => {
    const s = servidor({ "2026-11": cento }, 50);
    const m = useComprasMes({ mes: "2026-11", api: s.api });
    await m.carregar();
    expect([m.compras.value.length, m.total.value, m.temMais.value]).toEqual([50, 120, true]);
    await m.mostrarMais();
    expect([m.compras.value.length, m.temMais.value]).toEqual([100, true]);
    await m.mostrarMais();
    expect([m.compras.value.length, m.temMais.value]).toEqual([120, false]);
    expect(new Set(m.compras.value.map((c) => c.id)).size).toBe(120);
    expect(m.compras.value.map((c) => c.sequencia)).toEqual(Array.from({ length: 120 }, (_, i) => 120 - i));
    expect(s.chamadas.map((c) => c.pagina)).toEqual([1, 2, 3]);
    await m.mostrarMais(); // nada mais: não chama
    expect(s.chamadas).toHaveLength(3);
  });

  it("duas chamadas seguidas de mostrarMais não pedem a mesma página duas vezes", async () => {
    const s = servidor({ "2026-11": cento }, 50);
    const m = useComprasMes({ mes: "2026-11", api: s.api });
    await m.carregar();
    await Promise.all([m.mostrarMais(), m.mostrarMais()]);
    expect(s.chamadas.map((c) => c.pagina)).toEqual([1, 2]);
  });

  it("trocar a visão volta para a página 1", async () => {
    const s = servidor({ "2026-11": cento }, 50);
    const m = useComprasMes({ mes: "2026-11", api: s.api, ordem: "numero" });
    await m.carregar();
    await m.mostrarMais();
    await m.definirOrdem("recentes");
    expect(s.chamadas.at(-1)!.pagina).toBe(1);
    expect(m.compras.value).toHaveLength(50);
  });
});

// ── A atualização depois de salvar ───────────────────────────────────────────────────────────────────────────

const compraCompleta = compraVaziaDeTeste;

describe("aplicarCompra: o cartão e os totais refletem o que acabou de ser salvo", () => {
  async function aberto(compras: CompraDaLista[]) {
    const m = useComprasMes({ mes: "2026-11", api: servidor({ "2026-11": compras }).api });
    await m.carregar();
    return m;
  }

  it("atualiza o paciente, os medicamentos, o número de ordens e a versão do cartão", async () => {
    const m = await aberto([item(1), item(2)]);
    m.aplicarCompra(
      compraCompleta({ id: "cmp_2", sequencia: 2, paciente: "NOVO PACIENTE TESTE", numeroOrdens: 3, itens: [itemDeTeste(1, { medicamento: "MED TESTE" }), itemDeTeste(2, { medicamento: "OUTRO MED TESTE" })] }),
    );
    const c = m.compras.value.find((x) => x.id === "cmp_2")!;
    expect(c).toMatchObject({ paciente: "NOVO PACIENTE TESTE", medicamentos: ["MED TESTE", "OUTRO MED TESTE"], numeroOrdens: 3, atualizadoEm: "2026-11-19T13:00:00.000Z" });
    expect(m.compras.value.map((x) => x.sequencia)).toEqual([2, 1]); // continua no mesmo lugar
  });

  it("o cartão de uma compra é EXATAMENTE o que o servidor monta (mesma regra para as duas pontas)", () => {
    const compra = compraCompleta({ id: "cmp_2", sequencia: 2, paciente: "X", numeroOrdens: 4, itens: [itemDeTeste(2, { medicamento: "B TESTE" }), itemDeTeste(1, { medicamento: "A TESTE" })] });
    const doCliente = itemDaLista({ ...compra, atualizadoEm: compra.updatedAt });
    const doServidor = montarCompraDaLista(
      { id: compra.id, ano_mes: compra.anoMes, sequencia: compra.sequencia, cancelada: false, paciente: "X", numero_ordens: 4, updated_at: "2026-11-19T13:00:00+00:00" },
      [
        { id: "i2", compra_id: compra.id, posicao: 2, medicamento: "B TESTE" },
        { id: "i1", compra_id: compra.id, posicao: 1, medicamento: "A TESTE" },
      ],
    );
    expect(doCliente).toEqual(doServidor);
  });

  it("cancelar move os totais de ativas para canceladas", async () => {
    const m = await aberto([item(1), item(2), item(3)]);
    expect(m.totais.value).toEqual({ ativas: 3, canceladas: 0 });
    m.aplicarCompra(compraCompleta({ id: "cmp_2", sequencia: 2, cancelada: true }));
    expect(m.totais.value).toEqual({ ativas: 2, canceladas: 1 });
    expect(m.totalDoMes.value).toBe(3); // cancelar não tira a compra da contagem do mês
  });

  it("a compra cancelada CONTINUA na lista, como cancelada, no mesmo lugar em 'Por número'; o total não cai", async () => {
    const m = useComprasMes({ mes: "2026-11", api: servidor({ "2026-11": [item(1), item(2), item(3)] }).api, ordem: "numero" });
    await m.carregar();
    m.aplicarCompra(compraCompleta({ id: "cmp_2", sequencia: 2, cancelada: true }));
    expect(m.compras.value.find((c) => c.id === "cmp_2")).toMatchObject({ cancelada: true });
    expect(m.compras.value.map((c) => c.sequencia)).toEqual([3, 2, 1]);
    expect(m.total.value).toBe(3);
  });

  it("em 'Mais recentes', cancelar é uma mudança como outra: o cartão continua na lista e sobe (a versão dele é a mais nova)", async () => {
    const m = await aberto([item(1), item(2), item(3)]);
    m.aplicarCompra(compraCompleta({ id: "cmp_2", sequencia: 2, cancelada: true }));
    expect(m.compras.value.map((c) => [c.sequencia, c.cancelada])).toEqual([[2, true], [3, false], [1, false]]);
    expect(m.total.value).toBe(3);
  });

  it("compra NOVA entra no topo (sequencia maior), soma nas ativas e no total", async () => {
    const m = await aberto([item(1), item(2)]);
    m.aplicarCompra(compraCompleta({ id: "cmp_3", sequencia: 3 }), { nova: true });
    expect(m.compras.value.map((c) => c.sequencia)).toEqual([3, 2, 1]);
    expect(m.totais.value).toEqual({ ativas: 3, canceladas: 0 });
    expect(m.total.value).toBe(3);
    expect(m.totalDoMes.value).toBe(3);
  });

  it("compra de OUTRO mês não mexe em nada", async () => {
    const m = await aberto([item(1)]);
    const antes = JSON.stringify([m.compras.value, m.totais.value, m.total.value]);
    m.aplicarCompra(compraCompleta({ id: "cmp_x", anoMes: "2026-10" }), { nova: true });
    expect(JSON.stringify([m.compras.value, m.totais.value, m.total.value])).toBe(antes);
  });

  it("aplicar a mesma compra duas vezes não duplica nem conta duas vezes", async () => {
    const m = await aberto([item(1)]);
    const nova = compraCompleta({ id: "cmp_3", sequencia: 3 });
    m.aplicarCompra(nova, { nova: true });
    m.aplicarCompra(nova);
    m.aplicarCompra({ ...nova, paciente: "OUTRO NOME" });
    expect(m.compras.value.filter((c) => c.id === "cmp_3")).toHaveLength(1);
    expect(m.totais.value.ativas).toBe(2);
    expect(m.compras.value[0]!.paciente).toBe("OUTRO NOME");
  });

  it("compra de uma página ainda não lida: atualiza o que sabe, sem inventar totais", async () => {
    const m = await aberto([item(1)]);
    const antes = { ...m.totais.value };
    m.aplicarCompra(compraCompleta({ id: "cmp_longe", sequencia: 99, paciente: "LONGE" }));
    expect(m.totais.value).toEqual(antes);
    expect(m.compras.value.map((c) => c.id)).toEqual(["cmp_1"]);
  });
});

describe("montarUrlLista", () => {
  it("mês, e só o que foi pedido: página (a partir da 2ª); nunca status nem incluir_canceladas", () => {
    expect(montarUrlLista({ anoMes: "2026-11", pagina: 1 })).toBe("/api/compras?ano_mes=2026-11");
    expect(montarUrlLista({ anoMes: "2026-11", pagina: 3 })).toBe("/api/compras?ano_mes=2026-11&pagina=3");
    expect(montarUrlLista({ anoMes: "2026-11", pagina: 1, incluirCanceladas: true } as unknown as ParametrosLista)).not.toContain("canceladas");
    // Mesmo que alguém passe `status` por engano (JS puro), a URL não o leva.
    expect(montarUrlLista({ anoMes: "2026-11", pagina: 1, status: "pronta" } as unknown as ParametrosLista)).not.toContain("status");
  });
});
