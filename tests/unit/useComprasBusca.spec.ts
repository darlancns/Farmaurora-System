import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompraBusca } from "../../shared/types/compra";
import { MENSAGEM_FALHA_DA_BUSCA, RESULTADOS_POR_VEZ, URL_DA_BUSCA, useComprasBusca, type ApiBuscaCompras } from "../../app/composables/useComprasBusca";
import * as regra from "../../app/utils/compraBusca";
import { compraVaziaDeTeste, itemDeTeste } from "./helpers/compraFixtures";
import { compraParaBusca } from "../../shared/utils/compraParaBusca";

// useComprasBusca: carga sob demanda, estados, releitura silenciosa, concorrência e atualização local em qualquer mês. Dados FICTÍCIOS.

vi.mock("../../app/utils/compraBusca", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../app/utils/compraBusca")>();
  return { ...real, prepararBusca: vi.fn(real.prepararBusca), compraCasaTermo: vi.fn(real.compraCasaTermo), compraCasaBusca: vi.fn(real.compraCasaBusca) };
});

afterEach(() => {
  vi.clearAllMocks();
});

/** Uma compra do servidor, já no formato da busca. */
function compra(sequencia: number, extra: Partial<CompraBusca> = {}): CompraBusca {
  const anoMes = extra.anoMes ?? "2026-11";
  return { ...compraParaBusca(compraVaziaDeTeste({ id: `cmp_${anoMes}_${sequencia}`, anoMes, sequencia, paciente: `PACIENTE TESTE ${sequencia}` })), ...extra };
}

/** A Compra completa (a que o editor tem depois de salvar). */
const completa = (sequencia: number, extra: Parameters<typeof compraVaziaDeTeste>[0] = {}) => {
  const anoMes = extra?.anoMes ?? "2026-11";
  return compraVaziaDeTeste({ id: `cmp_${anoMes}_${sequencia}`, anoMes, sequencia, paciente: `PACIENTE TESTE ${sequencia}`, ...extra });
};

/** Um servidor de mentira: cada chamada pode ser segurada, falhar ou responder com o que estiver na base dele NA HORA DO PEDIDO. */
function servidor(inicial: CompraBusca[]) {
  let compras = inicial;
  let falha: Error | null = null;
  const pendentes: Array<() => void> = [];
  let segurando = false;
  const listarParaBusca = vi.fn<ApiBuscaCompras["listarParaBusca"]>(async () => {
    const foto = compras.map((c) => ({ ...c })); // o servidor responde com objetos novos, do instante do pedido
    const erro = falha;
    if (segurando) await new Promise<void>((soltar) => pendentes.push(soltar));
    if (erro) throw erro;
    return foto;
  });
  return {
    api: { listarParaBusca },
    chamadas: () => listarParaBusca.mock.calls.length,
    mudar: (novas: CompraBusca[]) => (compras = novas),
    falhar: (e: Error | null) => (falha = e),
    segurar: () => (segurando = true),
    soltarUm: async () => {
      pendentes.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    },
    soltarTudo: async () => {
      segurando = false;
      while (pendentes.length) pendentes.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const numeros = (lista: CompraBusca[]) => lista.map((c) => c.sequencia);

describe("carga sob demanda", () => {
  it("nada é baixado ao criar, com a caixa vazia ou só com espaços, nem pela releitura periódica", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("   ");
    await b.atualizar();
    await b.atualizar();
    expect(s.chamadas()).toBe(0);
    expect(b.ativa.value).toBe(false);
    expect(b.base.value).toBeNull();
    expect(b.resultados.value).toEqual([]);
  });

  it("a primeira letra carrega UMA vez; as seguintes não baixam de novo, nem limpar e voltar a digitar", async () => {
    const s = servidor([compra(1), compra(2)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("p");
    await b.definirTexto("pa");
    await b.definirTexto("paciente");
    b.limpar();
    await b.definirTexto("paciente 2");
    expect(s.chamadas()).toBe(1);
    expect(numeros(b.resultados.value)).toEqual([2]);
  });

  it("o pedido não leva NADA do que foi digitado: a API é chamada sem argumentos e a URL é fixa, sem query", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("PACIENTE SIGILOSO TESTE");
    expect(s.api.listarParaBusca.mock.calls).toEqual([[]]);
    expect(URL_DA_BUSCA).toBe("/api/compras/busca");
  });

  it("a API padrão pede exatamente /api/compras/busca, sem o texto, e devolve a lista", async () => {
    const pedidos: Array<[unknown, unknown]> = [];
    vi.stubGlobal("fetch", async (url: unknown, init: unknown) => {
      pedidos.push([url, init]);
      return new Response(JSON.stringify({ compras: [compra(7)] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const b = useComprasBusca();
    await b.definirTexto("TEXTO SIGILOSO TESTE");
    vi.unstubAllGlobals();
    expect(pedidos.map(([url]) => String(url))).toEqual(["/api/compras/busca"]);
    expect(JSON.stringify(pedidos)).not.toContain("SIGILOSO");
    expect(numeros(b.base.value!)).toEqual([7]);
  });

  it("não escreve no console nem no armazenamento do navegador", async () => {
    const espioes = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const gravar = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: gravar });
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: gravar });
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.falhar(new Error("falha"));
    await b.atualizar();
    vi.unstubAllGlobals();
    expect(gravar).not.toHaveBeenCalled();
    for (const e of espioes) expect(e).not.toHaveBeenCalled();
    for (const e of espioes) e.mockRestore();
  });
});

describe("estados: carregando, erro e tentar de novo", () => {
  it("carregando liga durante a primeira carga e desliga no fim; sem erro", async () => {
    const s = servidor([compra(1)]);
    s.segurar();
    const b = useComprasBusca({ api: s.api });
    const fim = b.definirTexto("paciente");
    expect(b.carregando.value).toBe(true);
    expect(b.resultados.value).toEqual([]);
    await b.definirTexto("paciente 1");
    expect(b.carregando.value).toBe(true);
    await s.soltarTudo();
    await fim;
    expect(b.carregando.value).toBe(false);
    expect(b.erro.value).toBeNull();
    expect(numeros(b.resultados.value)).toEqual([1]); // com o texto que está valendo
    expect(s.chamadas()).toBe(1);
  });

  it("falha na primeira carga: mensagem curta; digitar mais não repete sozinho; 'Tentar de novo' carrega", async () => {
    const s = servidor([compra(1)]);
    s.falhar(new Error("Supabase: detalhe técnico"));
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("pac");
    expect(b.erro.value).toBe(MENSAGEM_FALHA_DA_BUSCA);
    expect(b.carregando.value).toBe(false);
    await b.definirTexto("paci");
    await b.atualizar();
    expect(s.chamadas()).toBe(1);
    s.falhar(null);
    await b.tentarDeNovo();
    expect(b.erro.value).toBeNull();
    expect(numeros(b.resultados.value)).toEqual([1]);
    expect(s.chamadas()).toBe(2);
  });

  it("depois de uma falha, limpar e digitar de novo também tenta outra vez", async () => {
    const s = servidor([compra(1)]);
    s.falhar(new Error("x"));
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("pac");
    b.limpar();
    s.falhar(null);
    await b.definirTexto("pac");
    expect(b.erro.value).toBeNull();
    expect(numeros(b.resultados.value)).toEqual([1]);
  });
});

describe("resultados", () => {
  it("de todos os meses, do mês mais novo ao mais antigo e, no mês, do maior Nº para o menor; canceladas juntas", async () => {
    const s = servidor([compra(3, { anoMes: "2025-12" }), compra(2), compra(9, { cancelada: true }), compra(1, { anoMes: "2027-01" }), compra(5, { anoMes: "2026-10" })]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    expect(b.resultados.value.map((c) => `${c.anoMes}#${c.sequencia}`)).toEqual(["2027-01#1", "2026-11#9", "2026-11#2", "2026-10#5", "2025-12#3"]);
  });

  it("50 por vez, fatiando no navegador; mudar o texto volta à primeira fatia", async () => {
    const s = servidor(Array.from({ length: 120 }, (_, i) => compra(i + 1)));
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    expect(RESULTADOS_POR_VEZ).toBe(50);
    expect([b.visiveis.value.length, b.resultados.value.length, b.temMais.value]).toEqual([50, 120, true]);
    b.mostrarMais();
    expect([b.visiveis.value.length, b.temMais.value]).toEqual([100, true]);
    b.mostrarMais();
    expect([b.visiveis.value.length, b.temMais.value]).toEqual([120, false]);
    expect(s.chamadas()).toBe(1);
    await b.definirTexto("paciente teste");
    expect(b.visiveis.value.length).toBe(50);
  });

  it("prepara o texto UMA vez por texto e confere cada compra com compraCasaTermo (nunca compraCasaBusca em laço)", async () => {
    const s = servidor(Array.from({ length: 30 }, (_, i) => compra(i + 1)));
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    vi.mocked(regra.prepararBusca).mockClear();
    vi.mocked(regra.compraCasaTermo).mockClear();
    await b.definirTexto("paciente 3");
    void b.resultados.value;
    void b.visiveis.value;
    void b.temMais.value;
    expect(regra.prepararBusca).toHaveBeenCalledTimes(1);
    expect(regra.compraCasaTermo).toHaveBeenCalledTimes(30);
    b.aplicarCompra(completa(31)); // a base mudar não prepara o texto de novo
    void b.resultados.value;
    expect(regra.prepararBusca).toHaveBeenCalledTimes(1);
    expect(regra.compraCasaBusca).not.toHaveBeenCalled();
  });
});

describe("atualização local, em qualquer mês", () => {
  async function carregada(compras: CompraBusca[], texto = "paciente") {
    const s = servidor(compras);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto(texto);
    return { s, b };
  }

  it("salvar uma compra de QUALQUER mês troca o objeto dela e a busca passa a achar o texto novo (e não o velho)", async () => {
    const { b } = await carregada([compra(1, { anoMes: "2025-03", consultor: "Antigo Teste" }), compra(2)], "antigo");
    expect(numeros(b.resultados.value)).toEqual([1]);
    const antes = b.base.value!.find((c) => c.sequencia === 1)!;
    const listaAntes = b.base.value!;
    b.aplicarCompra(completa(1, { anoMes: "2025-03", consultor: "Novo Teste" }));
    const depois = b.base.value!.find((c) => c.sequencia === 1)!;
    expect(depois).not.toBe(antes); // objeto novo
    expect(antes.consultor).toBe("Antigo Teste"); // o de antes não foi tocado
    expect(b.base.value).not.toBe(listaAntes);
    expect(numeros(b.resultados.value)).toEqual([]); // deixou de casar: sai dos resultados
    await b.definirTexto("novo");
    expect(numeros(b.resultados.value)).toEqual([1]);
  });

  // A busca guarda o texto pesquisável por OBJETO: se a troca alterasse o objeto no lugar, "euro" continuaria com o texto de antes.
  it("trocar a MOEDA e salvar reflete na busca na hora, na ida e na volta (a compra vira um objeto novo)", async () => {
    const { s, b } = await carregada([compra(1), compra(2)], "paciente");
    expect(numeros(b.resultados.value)).toEqual([2, 1]); // o texto pesquisável das duas já foi calculado, com a moeda de antes
    await b.definirTexto("euro");
    expect(numeros(b.resultados.value)).toEqual([]);
    const antes = b.base.value!.find((c) => c.sequencia === 1)!;
    b.aplicarCompra(completa(1, { moeda: "EUR" }));
    expect(numeros(b.resultados.value)).toEqual([1]);
    const emEuro = b.base.value!.find((c) => c.sequencia === 1)!;
    expect(emEuro).not.toBe(antes);
    expect([antes.moeda, emEuro.moeda]).toEqual(["USD", "EUR"]); // o objeto de antes não foi tocado
    b.aplicarCompra(completa(1, { moeda: "USD" }));
    expect(numeros(b.resultados.value)).toEqual([]);
    expect(s.chamadas()).toBe(1); // sem baixar a base de novo
  });

  it("a releitura traz a moeda trocada por outra pessoa", async () => {
    const { s, b } = await carregada([compra(1), compra(2)], "euro");
    expect(numeros(b.resultados.value)).toEqual([]);
    s.mudar([compra(1), compra(2, { moeda: "EUR" })]);
    await b.atualizar();
    expect(numeros(b.resultados.value)).toEqual([2]);
  });

  it("criada (ou duplicada) entra; cancelada vira 'cancelada'; os itens e o brand entram como na rota", async () => {
    const { b } = await carregada([compra(1)]);
    b.aplicarCompra(completa(9, { anoMes: "2026-10", itens: [itemDeTeste(1, { medicamento: "MEDICAMENTO NOVO TESTE", brand: "referencia" })] }));
    expect(numeros(b.resultados.value)).toEqual([1, 9]);
    expect(b.base.value!.find((c) => c.sequencia === 9)!.itens).toEqual([{ medicamento: "MEDICAMENTO NOVO TESTE", laboratorio: expect.any(String), brand: "Referência" }]);
    b.aplicarCompra(completa(1, { cancelada: true }));
    await b.definirTexto("cancelada");
    expect(numeros(b.resultados.value)).toEqual([1]);
    expect(b.base.value).toHaveLength(2);
  });

  it("apagar tira da base e dos resultados", async () => {
    const { b } = await carregada([compra(1), compra(2)]);
    b.removerCompra("cmp_2026-11_2");
    expect(numeros(b.resultados.value)).toEqual([1]);
    expect(numeros(b.base.value!)).toEqual([1]);
  });

  it("com a base nunca carregada, mudanças locais não criam base (a primeira carga continua sob demanda)", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    b.aplicarCompra(completa(5));
    b.removerCompra("cmp_x");
    expect(b.base.value).toBeNull();
    expect(s.chamadas()).toBe(0);
  });
});

describe("releitura periódica", () => {
  it("com a busca ATIVA: em silêncio (sem 'carregando'), traz o que mudou e tira o que outra pessoa apagou", async () => {
    const s = servidor([compra(1), compra(2)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.mudar([compra(1, { atualizadoEm: "2026-11-20T00:00:00.000Z", consultor: "De Outra Pessoa" }), compra(3)]);
    s.segurar();
    const fim = b.atualizar();
    expect(b.carregando.value).toBe(false);
    await s.soltarTudo();
    await fim;
    expect(numeros(b.resultados.value)).toEqual([3, 1]);
    expect(b.base.value!.find((c) => c.sequencia === 1)!.consultor).toBe("De Outra Pessoa");
  });

  it("falha na releitura silenciosa: ficam os dados de antes, sem mensagem", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.falhar(new Error("sem rede"));
    await b.atualizar();
    expect(b.erro.value).toBeNull();
    expect(numeros(b.resultados.value)).toEqual([1]);
  });

  it("com a busca INATIVA: nada é baixado; a próxima ativação relê UMA vez", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    b.limpar();
    s.mudar([compra(1), compra(2)]);
    await b.atualizar();
    await b.atualizar();
    expect(s.chamadas()).toBe(1);
    await b.definirTexto("paciente");
    expect(s.chamadas()).toBe(2);
    expect(numeros(b.resultados.value)).toEqual([2, 1]);
    b.limpar();
    await b.definirTexto("paciente");
    expect(s.chamadas()).toBe(2); // já está em dia
  });

  it("reativar com a base velha mostra o que já tem e liga 'carregando' (nada de 'nenhuma' antes da releitura)", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    b.limpar();
    await b.atualizar();
    s.mudar([compra(1), compra(2, { paciente: "NOVATO TESTE" })]);
    s.segurar();
    const fim = b.definirTexto("novato");
    expect(b.carregando.value).toBe(true);
    expect(b.resultados.value).toEqual([]);
    await s.soltarTudo();
    await fim;
    expect(b.carregando.value).toBe(false);
    expect(numeros(b.resultados.value)).toEqual([2]);
  });

  it("duas releituras juntas viram um pedido só", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.segurar();
    const juntas = [b.atualizar(), b.atualizar()];
    await s.soltarTudo();
    await Promise.all(juntas);
    expect(s.chamadas()).toBe(2);
  });
});

describe("concorrência", () => {
  it("releitura iniciada ANTES de uma mudança local é descartada: o dado local não é pisado", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.segurar();
    const fim = b.atualizar(); // o servidor tira a foto agora (consultor vazio)
    b.aplicarCompra(completa(1, { consultor: "Salvo Aqui Teste", updatedAt: "2026-11-19T13:00:00.000Z" }));
    await s.soltarTudo();
    await fim;
    expect(b.base.value![0]!.consultor).toBe("Salvo Aqui Teste");
  });

  it("uma compra apagada aqui não volta por uma leitura velha", async () => {
    const s = servidor([compra(1), compra(2)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.segurar();
    const fim = b.atualizar();
    b.removerCompra("cmp_2026-11_2");
    await s.soltarTudo();
    await fim;
    expect(numeros(b.resultados.value)).toEqual([1]);
  });

  it("a leitura descartada deixa a base marcada: a próxima ativação relê", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    s.segurar();
    const fim = b.atualizar();
    b.aplicarCompra(completa(1));
    await s.soltarTudo();
    await fim;
    b.limpar();
    await b.definirTexto("paciente");
    expect(s.chamadas()).toBe(3);
  });

  it("numa releitura nova, a versão daqui MAIS NOVA que a do servidor é mantida", async () => {
    const s = servidor([compra(1)]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("paciente");
    b.aplicarCompra(completa(1, { consultor: "Local Mais Novo Teste", updatedAt: "2026-11-25T00:00:00.000Z" }));
    const local = b.base.value![0]!;
    s.mudar([compra(1, { consultor: "Servidor Atrasado Teste", atualizadoEm: "2026-11-24T00:00:00.000Z" })]);
    await b.atualizar();
    expect(b.base.value![0]).toBe(local);
  });

  it("no EMPATE de versão vale o servidor (é o rename de consultor, que não muda a versão), como objeto novo e achável", async () => {
    const s = servidor([compra(1, { consultor: "Nome Antigo Teste" })]);
    const b = useComprasBusca({ api: s.api });
    await b.definirTexto("antigo");
    expect(numeros(b.resultados.value)).toEqual([1]);
    s.mudar([compra(1, { consultor: "Nome Novo Teste" })]);
    await b.atualizar();
    expect(numeros(b.resultados.value)).toEqual([]);
    await b.definirTexto("novo");
    expect(numeros(b.resultados.value)).toEqual([1]);
  });

  it("primeira carga com uma mudança local no meio: a leitura velha é descartada e refeita, sem sair de 'carregando'", async () => {
    const s = servidor([compra(1)]);
    s.segurar();
    const b = useComprasBusca({ api: s.api });
    const fim = b.definirTexto("paciente");
    b.aplicarCompra(completa(2)); // criada enquanto a primeira leitura estava a caminho (a foto dela não tem a 2)
    s.mudar([compra(1), compra(2)]);
    await s.soltarUm();
    expect(b.base.value).toBeNull();
    expect(b.carregando.value).toBe(true);
    expect(s.chamadas()).toBe(2);
    await s.soltarTudo();
    await fim;
    expect(numeros(b.resultados.value)).toEqual([2, 1]);
  });

  it("se TODA tentativa da primeira carga é atropelada, para na terceira e oferece 'Tentar de novo' (não fica em laço)", async () => {
    const b = useComprasBusca({
      api: {
        listarParaBusca: vi.fn(async () => {
          b.aplicarCompra(completa(1));
          return [compra(1)];
        }),
      },
    });
    await b.definirTexto("paciente");
    expect(b.erro.value).toBe(MENSAGEM_FALHA_DA_BUSCA);
    expect(b.carregando.value).toBe(false);
    expect(b.base.value).toBeNull();
  });
});
