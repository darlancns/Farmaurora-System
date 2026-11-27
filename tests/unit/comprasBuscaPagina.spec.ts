import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { Compra, CompraBusca, CompraSalvarDTO, ListaCompras, NovaCompraDTO } from "../../shared/types/compra";
import { compararDaLista, itemDaLista, type OrdemDaLista } from "../../shared/utils/compraLista";
import { compraParaBusca } from "../../shared/utils/compraParaBusca";
import { ApiError } from "../../app/utils/apiFetch";
import { MENSAGEM_NAO_SALVOU, MENSAGEM_RESULTADO_APAGADO, useComprasPagina } from "../../app/composables/useComprasPagina";
import { compraVaziaDeTeste, itemDeTeste } from "./helpers/compraFixtures";

// A orquestração da busca na página Compras (useComprasPagina + useComprasBusca) com a API simulada. Dados FICTÍCIOS (TESTE).

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const NOV = "2026-11";
const AGO = "2026-08";
const idDe = (anoMes: string, sequencia: number) => `cmp_${anoMes}_${sequencia}`;

const nova = (anoMes: string, sequencia: number, extra: Partial<Compra> = {}): Compra =>
  compraVaziaDeTeste({
    id: idDe(anoMes, sequencia),
    anoMes,
    sequencia,
    paciente: `PACIENTE TESTE ${sequencia}`,
    updatedAt: "2026-11-19T12:00:00.000Z",
    ...extra,
  });

function mundo(inicial: Compra[]) {
  const banco = new Map<string, Compra>(inicial.map((c) => [c.id, c]));
  const chamadas: string[] = [];
  /** Quem estava no editor quando a lista foi pedida (para provar que ele não é fechado ao trocar o mês). */
  const editorNaLista: Array<string | null> = [];
  const espia = { editorAberto: (): string | null => null };
  let falhaSalvar: unknown = null;
  let falhaObter: unknown = null;

  const apiLista = {
    listar: vi.fn(async (p: { anoMes: string; pagina: number; ordem?: OrdemDaLista; inverter?: boolean }): Promise<ListaCompras> => {
      chamadas.push(`lista:${p.anoMes}`);
      editorNaLista.push(espia.editorAberto());
      const itens = [...banco.values()].filter((c) => c.anoMes === p.anoMes).map((c) => itemDaLista({ ...c, atualizadoEm: c.updatedAt })).sort(compararDaLista(p.ordem ?? "numero", p.inverter === true));
      return {
        anoMes: p.anoMes,
        maiorSequencia: itens.reduce((m, c) => Math.max(m, c.sequencia), 0),
        compras: itens.slice(0, 50),
        pagina: p.pagina,
        limite: 50,
        temMais: itens.length > 50,
        total: itens.length,
        totais: { ativas: itens.filter((i) => !i.cancelada).length, canceladas: itens.filter((i) => i.cancelada).length },
      };
    }),
  };
  const apiCompra = {
    obter: vi.fn(async (id: string): Promise<Compra> => {
      chamadas.push(`obter:${id}`);
      if (falhaObter) throw falhaObter;
      const c = banco.get(id);
      if (!c) throw new ApiError("Compra não encontrada.", 404);
      return { ...c };
    }),
    salvar: vi.fn(async (id: string, corpo: CompraSalvarDTO): Promise<Compra> => {
      chamadas.push(`salvar:${id}`);
      if (falhaSalvar) throw falhaSalvar;
      const atual = banco.get(id);
      if (!atual) throw new ApiError("Compra não encontrada.", 404);
      const itens = corpo.itens === undefined ? atual.itens : corpo.itens.map((it, k) => itemDeTeste(k + 1, { ...it }));
      const salva = { ...atual, ...(corpo as unknown as Partial<Compra>), id, itens, updatedAt: new Date(Date.parse(atual.updatedAt) + 1000).toISOString() };
      banco.set(id, salva);
      return salva;
    }),
  };
  const apiAcoes = {
    criar: vi.fn(async (corpo: NovaCompraDTO): Promise<Compra> => {
      const c = nova(corpo.anoMes ?? NOV, corpo.sequencia, { paciente: "CRIADA AGORA TESTE" });
      banco.set(c.id, c);
      return { ...c };
    }),
    duplicar: vi.fn(async (id: string, corpo: NovaCompraDTO): Promise<Compra> => {
      const anoMes = corpo.anoMes ?? NOV;
      const c = { ...banco.get(id)!, id: idDe(anoMes, corpo.sequencia), anoMes, sequencia: corpo.sequencia, cancelada: false };
      banco.set(c.id, c);
      return { ...c };
    }),
    cancelar: vi.fn(async (id: string): Promise<Compra> => {
      const c = { ...banco.get(id)!, cancelada: true, updatedAt: new Date(Date.parse(banco.get(id)!.updatedAt) + 1000).toISOString() };
      banco.set(id, c);
      return { ...c };
    }),
    apagar: vi.fn(async (id: string): Promise<void> => {
      banco.delete(id);
    }),
  };
  const apiBusca = {
    listarParaBusca: vi.fn(async (): Promise<CompraBusca[]> => {
      chamadas.push("busca");
      return [...banco.values()].map(compraParaBusca);
    }),
  };
  return {
    banco,
    chamadas,
    editorNaLista,
    espia,
    apiLista,
    apiCompra,
    apiAcoes,
    apiBusca,
    falharSalvar: (e: unknown) => (falhaSalvar = e),
    falharObter: (e: unknown) => (falhaObter = e),
  };
}

const BASE = () => [nova(NOV, 1, { paciente: "ALFA TESTE" }), nova(NOV, 2, { paciente: "BETA TESTE" }), nova(AGO, 7, { paciente: "GAMA SIGILOSO TESTE" }), nova(AGO, 8, { paciente: "DELTA TESTE" })];

async function pagina(inicial: Compra[] = BASE(), extra: { podeEditar?: boolean; query?: Record<string, unknown> } = {}) {
  const m = mundo(inicial);
  const avisos: string[] = [];
  const urls: Array<Record<string, string>> = [];
  const guardados: Array<[string, string]> = [];
  const p = useComprasPagina({
    query: extra.query ?? {},
    podeEditar: () => extra.podeEditar ?? true,
    avisar: (msg) => avisos.push(msg),
    gravarUrl: (q) => urls.push(q),
    armazenamento: { getItem: () => null, setItem: (k, v) => guardados.push([k, v]) },
    chaveDaOrdem: () => "chave-teste",
    apiLista: m.apiLista,
    apiCompra: m.apiCompra,
    apiAcoes: m.apiAcoes,
    apiBusca: m.apiBusca,
    agora: () => new Date("2026-11-19T15:00:00Z"),
  });
  m.espia.editorAberto = () => p.editor.compra.value?.id ?? null;
  await p.iniciar();
  await nextTick();
  return { m, p, avisos, urls, guardados };
}

const soltar = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);
const ids = (lista: CompraBusca[]) => lista.map((c) => c.id);

describe("abrir um resultado de outro mês", () => {
  it("salva o pendente ANTES, carrega, leva a lista ao mês dela SEM fechar o editor, e o texto fica", async () => {
    const { m, p } = await pagina();
    await p.selecionar(idDe(NOV, 1));
    p.editor.alterar({ medico: "MEDICO PENDENTE TESTE" }); // ainda não salvo (o debounce não passou)
    await p.busca.definirTexto("gama");
    m.chamadas.length = 0;
    m.editorNaLista.length = 0;

    await p.abrirResultado(idDe(AGO, 7));

    expect(m.chamadas).toEqual([`salvar:${idDe(NOV, 1)}`, `obter:${idDe(AGO, 7)}`, `lista:${AGO}`]);
    expect(m.banco.get(idDe(NOV, 1))!.medico).toBe("MEDICO PENDENTE TESTE");
    expect(p.lista.mes.value).toBe(AGO);
    expect(p.lista.compras.value.map((c) => c.sequencia).sort()).toEqual([7, 8]);
    expect(p.editor.compra.value!.id).toBe(idDe(AGO, 7));
    expect(m.editorNaLista).toEqual([idDe(AGO, 7)]); // o editor já estava com ela quando o mês foi lido: não foi fechado
    expect(p.selecionadaId.value).toBe(idDe(AGO, 7));
    expect(p.aba.value).toBe("formulario");
    expect(p.busca.texto.value).toBe("gama");
    expect(ids(p.busca.resultados.value)).toEqual([idDe(AGO, 7)]);
  });

  it("a URL fica coerente em TODAS as gravações: o mês é sempre o da compra aberta", async () => {
    const { m, p, urls } = await pagina();
    await p.selecionar(idDe(NOV, 1));
    await p.busca.definirTexto("gama");
    urls.length = 0;
    await p.abrirResultado(idDe(AGO, 7));
    await nextTick();
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) if (u.id) expect(u.mes, JSON.stringify(u)).toBe(m.banco.get(u.id)!.anoMes);
    expect(urls.at(-1)).toEqual({ mes: AGO, id: idDe(AGO, 7), aba: "formulario" });
  });

  it("do mesmo mês: abre sem reler a lista", async () => {
    const { m, p } = await pagina();
    await p.busca.definirTexto("beta");
    m.chamadas.length = 0;
    await p.abrirResultado(idDe(NOV, 2));
    expect(m.chamadas).toEqual([`obter:${idDe(NOV, 2)}`]);
    expect(p.lista.mes.value).toBe(NOV);
  });

  it("se o pendente não salva, nada troca: a compra, o mês e o editor ficam, com o aviso", async () => {
    const { m, p, avisos } = await pagina();
    await p.selecionar(idDe(NOV, 1));
    await p.busca.definirTexto("gama");
    p.editor.alterar({ medico: "X" });
    m.falharSalvar(new ApiError("Falhou.", 422));
    await p.abrirResultado(idDe(AGO, 7));
    expect(avisos.at(-1)).toBe(MENSAGEM_NAO_SALVOU);
    expect(m.apiCompra.obter).not.toHaveBeenCalledWith(idDe(AGO, 7));
    expect([p.lista.mes.value, p.editor.compra.value!.id, p.selecionadaId.value]).toEqual([NOV, idDe(NOV, 1), idDe(NOV, 1)]);
    expect(p.editor.compra.value!.medico).toBe("X");
  });

  it("404 (apagada): avisa, tira o cartão dos resultados e NÃO troca o mês nem fecha o que estava aberto", async () => {
    const { m, p, avisos } = await pagina();
    await p.selecionar(idDe(NOV, 1));
    await p.busca.definirTexto("teste");
    expect(ids(p.busca.resultados.value)).toContain(idDe(AGO, 7));
    m.banco.delete(idDe(AGO, 7)); // outra pessoa apagou depois de a base ser lida
    m.chamadas.length = 0;
    await p.abrirResultado(idDe(AGO, 7));
    expect(avisos.at(-1)).toBe(MENSAGEM_RESULTADO_APAGADO);
    expect(ids(p.busca.resultados.value)).not.toContain(idDe(AGO, 7));
    expect(m.chamadas).toEqual([`obter:${idDe(AGO, 7)}`]);
    expect([p.lista.mes.value, p.editor.compra.value!.id, p.selecionadaId.value, p.busca.texto.value]).toEqual([NOV, idDe(NOV, 1), idDe(NOV, 1), "teste"]);
    expect(p.ocupado.value).toBe(false);
  });

  it("outro erro ao abrir: o cartão fica nos resultados, o mês não muda", async () => {
    const { m, p, avisos } = await pagina();
    await p.busca.definirTexto("gama");
    m.falharObter(new ApiError("Erro no servidor.", 500));
    await p.abrirResultado(idDe(AGO, 7));
    expect(ids(p.busca.resultados.value)).toEqual([idDe(AGO, 7)]);
    expect(p.lista.mes.value).toBe(NOV);
    expect(avisos.at(-1)).toBeTruthy();
    expect(p.ocupado.value).toBe(false);
  });

  it("tocar no resultado JÁ aberto leva à aba Formulário (celular), sem pedir nada", async () => {
    const { m, p } = await pagina();
    await p.busca.definirTexto("gama");
    await p.abrirResultado(idDe(AGO, 7));
    p.irParaAba("lista");
    m.chamadas.length = 0;
    await p.abrirResultado(idDe(AGO, 7));
    expect(p.aba.value).toBe("formulario");
    expect(m.chamadas).toEqual([]);
  });

  it("uma edição que faz a compra deixar de casar tira o cartão dos resultados e o formulário continua aberto", async () => {
    const { p } = await pagina();
    await p.busca.definirTexto("gama");
    await p.abrirResultado(idDe(AGO, 7));
    p.editor.alterar({ paciente: "OUTRO NOME TESTE" });
    await soltar();
    expect(p.busca.resultados.value).toEqual([]);
    expect(p.editor.compra.value!.id).toBe(idDe(AGO, 7));
    expect(p.selecionadaId.value).toBe(idDe(AGO, 7));
  });

  it("uma compra fora das 50 primeiras do mês (e cancelada) abre normalmente, mesmo sem cartão na lista do mês", async () => {
    const muitas = Array.from({ length: 60 }, (_, i) => nova(AGO, i + 1));
    muitas[0] = nova(AGO, 1, { paciente: "ANTIGA CANCELADA TESTE", cancelada: true });
    const { p } = await pagina([nova(NOV, 1), ...muitas]);
    await p.busca.definirTexto("antiga");
    await p.abrirResultado(idDe(AGO, 1));
    expect(p.editor.compra.value!.id).toBe(idDe(AGO, 1));
    expect(p.lista.compras.value.some((c) => c.id === idDe(AGO, 1))).toBe(false);
    expect(p.lista.mes.value).toBe(AGO);
  });

  it("quem só lê (sócio) busca e abre, sem salvar nada", async () => {
    const { m, p } = await pagina(BASE(), { podeEditar: false });
    await p.busca.definirTexto("gama");
    await p.abrirResultado(idDe(AGO, 7));
    p.editor.alterar({ paciente: "NAO PODE" });
    await soltar(5000);
    expect(p.editor.compra.value!.paciente).toBe("GAMA SIGILOSO TESTE");
    expect(m.apiCompra.salvar).not.toHaveBeenCalled();
    await p.duplicar();
    p.pedirApagar();
    expect(p.dialogo.value).toBeNull();
    expect(p.confirmandoApagar.value).toBe(false);
  });
});

describe("o mês, depois da busca", () => {
  it("só digitar e limpar não muda o mês, a visão nem a compra aberta, e não relê a lista", async () => {
    const { m, p } = await pagina();
    await p.definirOrdem("numero");
    await p.alternarSentido();
    await p.selecionar(idDe(NOV, 2));
    const antes = [p.lista.mes.value, p.lista.ordem.value, p.lista.inverter.value, p.selecionadaId.value, JSON.stringify(p.lista.compras.value)];
    m.chamadas.length = 0;
    await p.busca.definirTexto("gama");
    p.busca.limpar();
    expect([p.lista.mes.value, p.lista.ordem.value, p.lista.inverter.value, p.selecionadaId.value, JSON.stringify(p.lista.compras.value)]).toEqual(antes);
    expect(m.chamadas).toEqual(["busca"]);
  });

  it("depois de abrir uma compra antiga e limpar, a lista fica no mês dela e 'Nova compra' e 'Duplicar' usam esse mês", async () => {
    const { m, p } = await pagina();
    await p.busca.definirTexto("gama");
    await p.abrirResultado(idDe(AGO, 7));
    p.busca.limpar();
    expect(p.lista.mes.value).toBe(AGO);
    await p.criarNova();
    expect(p.dialogo.value).toMatchObject({ tipo: "nova", anoMes: AGO, rotuloMes: "Agosto/2026" });
    p.cancelarDialogo();
    await p.duplicar();
    expect(p.dialogo.value).toMatchObject({ tipo: "duplicar", anoMes: AGO });
    await p.confirmarDialogo(20);
    expect(m.apiAcoes.duplicar).toHaveBeenCalledWith(idDe(AGO, 7), { sequencia: 20, anoMes: AGO });
  });
});

describe("a base da busca acompanha o que é feito na página", () => {
  async function aberta(texto = "teste") {
    const r = await pagina();
    await r.p.busca.definirTexto(texto);
    await r.p.abrirResultado(idDe(AGO, 7));
    return r;
  }

  it("salvar uma compra de outro mês: a busca passa a achar o texto novo, sem reler a base", async () => {
    const { m, p } = await aberta();
    p.editor.alterar({ consultor: "CONSULTOR NOVO TESTE" });
    await soltar();
    await p.busca.definirTexto("consultor novo");
    expect(ids(p.busca.resultados.value)).toEqual([idDe(AGO, 7)]);
    expect(m.apiBusca.listarParaBusca).toHaveBeenCalledTimes(1);
  });

  it("criar e duplicar entram na base (inclusive em mês diferente do da primeira leitura)", async () => {
    const { m, p } = await aberta();
    await p.criarNova();
    await p.confirmarDialogo(30);
    await soltar();
    await p.busca.definirTexto("criada agora");
    expect(ids(p.busca.resultados.value)).toEqual([idDe(AGO, 30)]);
    await p.duplicar();
    await p.confirmarDialogo(31);
    expect(ids(p.busca.resultados.value)).toEqual([idDe(AGO, 31), idDe(AGO, 30)]);
    expect(m.apiBusca.listarParaBusca).toHaveBeenCalledTimes(1);
  });

  it("cancelar: a busca acha pela palavra 'cancelada'", async () => {
    const { p } = await aberta();
    p.pedirCancelar();
    await p.confirmarCancelar();
    await p.busca.definirTexto("cancelada");
    expect(ids(p.busca.resultados.value)).toEqual([idDe(AGO, 7)]);
  });

  it("apagar tira da base", async () => {
    const { p } = await aberta();
    p.pedirApagar();
    await p.confirmarApagar();
    expect(ids(p.busca.resultados.value)).not.toContain(idDe(AGO, 7));
    expect(ids(p.busca.base.value!)).not.toContain(idDe(AGO, 7));
  });

  it("outra pessoa apagou a compra aberta (o salvamento leva 404): sai da base", async () => {
    const { m, p } = await aberta();
    m.banco.delete(idDe(AGO, 7));
    p.editor.alterar({ medico: "X" });
    await soltar();
    expect(p.editor.estado.value).toBe("apagada");
    expect(ids(p.busca.base.value!)).not.toContain(idDe(AGO, 7));
  });

  it("outra pessoa apagou uma compra qualquer: a próxima releitura (busca ativa) a tira", async () => {
    const { m, p } = await aberta();
    m.banco.delete(idDe(NOV, 2));
    await p.atualizarLista();
    expect(ids(p.busca.base.value!)).not.toContain(idDe(NOV, 2));
  });
});

describe("a releitura periódica e a carga sob demanda", () => {
  it("com a busca inativa, usar a página inteira NUNCA baixa a base", async () => {
    const { m, p } = await pagina();
    await p.selecionar(idDe(NOV, 1));
    p.editor.alterar({ medico: "X" });
    await soltar();
    await p.atualizarLista();
    await p.mesAnterior();
    await p.criarNova();
    await p.confirmarDialogo(40);
    await p.atualizarLista();
    expect(m.apiBusca.listarParaBusca).not.toHaveBeenCalled();
  });

  it("com a busca ativa, a releitura atualiza a lista do mês E a base; com uma ação em andamento, nenhuma das duas", async () => {
    const { m, p } = await pagina();
    await p.busca.definirTexto("teste");
    m.chamadas.length = 0;
    await p.atualizarLista();
    expect([...m.chamadas].sort()).toEqual(["busca", `lista:${NOV}`]);
    m.chamadas.length = 0;
    p.ocupado.value = true;
    await p.atualizarLista();
    expect(m.chamadas).toEqual([]);
  });
});

describe("o texto digitado fica no navegador, e só na memória", () => {
  it("não vai para a URL, para o armazenamento nem para nenhum pedido; o console fica quieto", async () => {
    const espioes = (["log", "info", "warn", "error", "debug"] as const).map((nome) => vi.spyOn(console, nome).mockImplementation(() => undefined));
    const { m, p, urls, guardados, avisos } = await pagina();
    await p.busca.definirTexto("SIGILOSO");
    await p.abrirResultado(idDe(AGO, 7));
    p.irParaAba("lista");
    await p.definirOrdem("numero"); // grava no armazenamento: só a visão
    await p.atualizarLista();
    await nextTick();
    expect(urls.length).toBeGreaterThan(0);
    expect(guardados.length).toBeGreaterThan(0);
    const tudo = JSON.stringify([urls, guardados, avisos, m.apiLista.listar.mock.calls, m.apiCompra.obter.mock.calls, m.apiBusca.listarParaBusca.mock.calls]);
    expect(tudo.toLowerCase()).not.toContain("sigiloso");
    expect(urls.every((u) => Object.keys(u).every((k) => ["mes", "id", "aba"].includes(k)))).toBe(true);
    for (const e of espioes) {
      expect(JSON.stringify(e.mock.calls).toLowerCase()).not.toContain("sigiloso");
      e.mockRestore();
    }
  });
});
