import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createApp, createRouter, eventHandler, toWebHandler, type EventHandler } from "h3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import type { Compra, CompraBusca, ItemCompraBusca, ItemCompraEstado, RespostaBuscaCompras } from "../../shared/types/compra";
import { compraParaBusca } from "../../shared/utils/compraParaBusca";
import { permissoesTudoNenhum, type NivelPermissao, type Permissoes } from "../../shared/utils/permissoesPagina";
import type { Role } from "../../shared/utils/rbac";
import { FakeSupabase } from "./helpers/fakeSupabase";

// GET /api/compras/busca: a base da busca em todos os meses. Aqui o h3 é o DE VERDADE (app, roteador, status e cabeçalhos); só o
// Supabase é simulado. Nada fala com banco real. Dados fictícios (TESTE).

const fake = new FakeSupabase();
vi.mock("../../server/utils/supabaseServerClient", () => ({
  createSupabaseAdminClient: () => fake.asClient(),
}));

const { default: buscaGet } = await import("../../server/api/compras/busca.get");
const { default: detalheGet } = await import("../../server/api/compras/[id].get");
const { criarCompra, salvarCompra, obterCompra, listarComprasParaBusca } = await import("../../server/utils/comprasStore");
const { montarCompra, montarCompraBusca, COLUNAS_BUSCA_COMPRA, COLUNAS_BUSCA_ITEM } = await import("../../server/utils/compraMappers");

// ── As chaves da resposta (a lista fechada) ─────────────────────────────────────────────────────────────────────

// Escritas por extenso e conferidas contra a resposta de verdade (o vue-tsc não olha tests/: a garantia é a execução).
const ESPERADAS_DA_COMPRA = [
  "anoMes", "atualizadoEm", "cancelada", "cia", "compraParticular", "consultor", "contatos", "despachante", "entrega", "envio", "fornecedor",
  "id", "isencao", "itens", "localAplicacao", "medico", "moeda", "numeroOrdens", "observacoes", "paciente", "pendencias", "processoNumero",
  "recorrente", "responsavel", "sequencia",
];
const ESPERADAS_DO_ITEM = ["brand", "laboratorio", "medicamento"];

const CHAVES_PROIBIDAS = [
  "valorUnitario", "valorReal", "valor_unitario", "valor_real", "frete", "freteReal", "frete_real",
  "pagamentoAlvara", "pagamentoMomento", "pagamento_alvara", "pagamento_momento", "pagamento",
  "termoPosterior", "termoObservacao", "termo_posterior", "termo_observacao", "documentos",
  "quantidade", "temperatura", "empresa", "criadoPor", "atualizadoPor", "criado_por", "atualizado_por", "createdAt", "updatedAt", "created_at", "updated_at",
  "medicamentoCadastroId", "medicamento_cadastro_id", "medicamentoCadastroNome", "preCadastroId", "pre_cadastro_id", "preCadastroStatus",
  "compra_id", "posicao", "ano_mes", "numero_ordens", "processo_numero", "compra_particular", "local_aplicacao",
];

/** Valores que só existem no que é PROIBIDO: se algum aparecer na resposta, vazou (com qualquer nome de chave). */
const SEGREDOS = [
  "98765.43", "87654.32", "76543.21", "65432.1", "TERMO SECRETO TESTE", "apos_awb", "QUANTIDADE SECRETA TESTE", "TEMPERATURA SECRETA TESTE",
  "MAINZFARMA", "CRIADOR SECRETO TESTE", "EDITOR SECRETO TESTE", "med_SECRETO_TESTE", "pre_SECRETO_TESTE", "2001-01-01",
];

function chavesEmTudo(valor: unknown, achadas: Set<string> = new Set()): Set<string> {
  if (Array.isArray(valor)) for (const v of valor) chavesEmTudo(v, achadas);
  else if (valor !== null && typeof valor === "object") {
    for (const [chave, v] of Object.entries(valor)) {
      achadas.add(chave);
      chavesEmTudo(v, achadas);
    }
  }
  return achadas;
}

// ── Semeadura ───────────────────────────────────────────────────────────────────────────────────────────────

type Linha = Record<string, unknown>;

/** A linha COMPLETA de `compras`, com tudo o que é proibido preenchido por um segredo. */
function linhaDeCompra(id: string, extra: Linha = {}): Linha {
  return {
    id,
    ano_mes: "2026-11",
    sequencia: 1,
    cancelada: false,
    fornecedor: "FORNECEDOR TESTE",
    envio: "Courier Formal",
    cia: "FedEx",
    frete: "76543.21",
    frete_real: "65432.10",
    empresa: "MAINZFARMA",
    numero_ordens: 2,
    moeda: "EUR",
    paciente: "PACIENTE TESTE",
    processo_numero: "PROCESSO TESTE 123",
    medico: "MEDICO TESTE",
    local_aplicacao: "LOCAL TESTE",
    entrega: "ENTREGA TESTE",
    contatos: "CONTATO TESTE",
    termo_observacao: "TERMO SECRETO TESTE",
    despachante: "DESPACHANTE TESTE",
    observacoes: "OBSERVACAO TESTE",
    consultor: "CONSULTOR TESTE",
    responsavel: "RESPONSAVEL TESTE",
    compra_particular: false,
    termo_posterior: true,
    isencao: true,
    recorrente: true,
    pagamento_alvara: true,
    pagamento_momento: "apos_awb",
    documentos: true,
    pendencias: ["Receita médica", "PENDENCIA LIVRE TESTE"],
    criado_por: "CRIADOR SECRETO TESTE",
    atualizado_por: "EDITOR SECRETO TESTE",
    created_at: "2001-01-01T00:00:00.000Z",
    updated_at: "2026-11-19T12:00:00+00:00",
    ...extra,
  };
}

function linhaDeItem(id: string, compraId: string, posicao: number, extra: Linha = {}): Linha {
  return {
    id,
    compra_id: compraId,
    posicao,
    medicamento: `MEDICAMENTO TESTE ${posicao}`,
    medicamento_cadastro_id: "med_SECRETO_TESTE",
    pre_cadastro_id: "pre_SECRETO_TESTE",
    brand: "referencia",
    laboratorio: `LABORATORIO TESTE ${posicao}`,
    quantidade: "QUANTIDADE SECRETA TESTE",
    temperatura: "TEMPERATURA SECRETA TESTE",
    valor_unitario: "98765.43",
    valor_real: "87654.32",
    ...extra,
  };
}

function semear(compras: Linha[], itens: Linha[] = []): void {
  fake.semear("compras", compras);
  fake.semear("compra_itens", itens);
}

// ── O app h3 de verdade, com as rotas GET de server/api/compras ───────────────────────────────────────────────

let atual: AuthUser | null = null;

function usuario(role: Role, permissoes?: Permissoes): AuthUser {
  return { id: `u_${role}`, email: `${role}@x.com`, role, nome: `Pessoa ${role}`, isAdmin: role === "administrador", ...(permissoes ? { permissoes } : {}) };
}
const mapa = (compras?: NivelPermissao): Permissoes => ({ ...permissoesTudoNenhum(), ...(compras ? { compras } : {}) });
const adm = usuario("administrador");

/** A rota DINÂMICA é registrada ANTES da fixa de propósito: quem vence não pode depender da ordem. */
function app(rotas: Array<[string, EventHandler]> = [["/api/compras/:id", detalheGet], ["/api/compras/busca", buscaGet]]) {
  const aplicacao = createApp();
  aplicacao.use(
    eventHandler((e) => {
      e.context.user = atual;
    }),
  );
  const router = createRouter();
  for (const [caminho, handler] of rotas) router.get(caminho, handler);
  aplicacao.use(router);
  const tratar = toWebHandler(aplicacao);
  return (caminho: string) => tratar(new Request(`http://teste.local${caminho}`));
}

async function buscar(consulta = ""): Promise<{ status: number; cache: string | null; texto: string; corpo: RespostaBuscaCompras }> {
  const r = await app()(`/api/compras/busca${consulta}`);
  const texto = await r.text();
  return { status: r.status, cache: r.headers.get("cache-control"), texto, corpo: JSON.parse(texto) as RespostaBuscaCompras };
}

beforeEach(() => {
  for (const t of ["compras", "compra_itens", "pre_cadastro_medicamentos"]) fake.tabelas[t] = [];
  fake.chamadas.length = 0;
  fake.selects.length = 0;
  atual = adm;
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ── O formato ───────────────────────────────────────────────────────────────────────────────────────────────

describe("o formato da resposta: só as chaves permitidas", () => {
  beforeEach(() => {
    semear(
      [linhaDeCompra("cmp_a"), linhaDeCompra("cmp_b", { sequencia: 2, cancelada: true, compra_particular: true, processo_numero: "" })],
      [linhaDeItem("itm_1", "cmp_a", 1), linhaDeItem("itm_2", "cmp_a", 2, { brand: "bioequivalente" }), linhaDeItem("itm_3", "cmp_b", 1)],
    );
  });

  it("o corpo é { compras }, cada compra tem EXATAMENTE as 25 chaves e cada item EXATAMENTE as 3", async () => {
    const { status, corpo } = await buscar();
    expect(status).toBe(200);
    expect(Object.keys(corpo)).toEqual(["compras"]);
    expect(ESPERADAS_DA_COMPRA).toHaveLength(25);
    expect(corpo.compras).toHaveLength(2);
    for (const c of corpo.compras) {
      expect(Object.keys(c).sort()).toEqual(ESPERADAS_DA_COMPRA);
      for (const i of c.itens) expect(Object.keys(i).sort()).toEqual(ESPERADAS_DO_ITEM);
    }
  });

  it("nenhuma chave proibida em nível nenhum (nem dentro de itens) e nenhum valor proibido no texto da resposta", async () => {
    const { corpo, texto } = await buscar();
    const achadas = chavesEmTudo(corpo);
    expect(CHAVES_PROIBIDAS.filter((k) => achadas.has(k))).toEqual([]);
    expect(SEGREDOS.filter((s) => texto.includes(s))).toEqual([]);
  });

  it("os valores de uma compra, campo por campo", async () => {
    const { corpo } = await buscar();
    expect(corpo.compras.find((c) => c.id === "cmp_a")).toEqual({
      id: "cmp_a",
      anoMes: "2026-11",
      sequencia: 1,
      cancelada: false,
      numeroOrdens: 2,
      moeda: "EUR",
      atualizadoEm: "2026-11-19T12:00:00.000Z",
      paciente: "PACIENTE TESTE",
      processoNumero: "PROCESSO TESTE 123",
      compraParticular: false,
      medico: "MEDICO TESTE",
      localAplicacao: "LOCAL TESTE",
      entrega: "ENTREGA TESTE",
      contatos: "CONTATO TESTE",
      pendencias: ["Receita médica", "PENDENCIA LIVRE TESTE"],
      observacoes: "OBSERVACAO TESTE",
      consultor: "CONSULTOR TESTE",
      responsavel: "RESPONSAVEL TESTE",
      despachante: "DESPACHANTE TESTE",
      fornecedor: "FORNECEDOR TESTE",
      envio: "Courier Formal",
      cia: "FedEx",
      recorrente: true,
      isencao: true,
      itens: [
        { medicamento: "MEDICAMENTO TESTE 1", laboratorio: "LABORATORIO TESTE 1", brand: "Referência" },
        { medicamento: "MEDICAMENTO TESTE 2", laboratorio: "LABORATORIO TESTE 2", brand: "Bioequivalente" },
      ],
    } satisfies CompraBusca);
  });

  it("lê só as colunas da busca (nunca `*`), só de compras e compra_itens, e não escreve nada", async () => {
    await buscar();
    expect(fake.selects.map((s) => `${s.tabela}: ${s.colunas}`).sort()).toEqual([`compra_itens: ${COLUNAS_BUSCA_ITEM}`, `compras: ${COLUNAS_BUSCA_COMPRA}`]);
    expect(COLUNAS_BUSCA_COMPRA).toBe(
      "id, ano_mes, sequencia, cancelada, numero_ordens, moeda, updated_at, paciente, processo_numero, compra_particular, medico, local_aplicacao, entrega, contatos, pendencias, observacoes, consultor, responsavel, despachante, fornecedor, envio, cia, recorrente, isencao",
    );
    expect(COLUNAS_BUSCA_ITEM).toBe("id, compra_id, posicao, medicamento, laboratorio, brand");
    expect(fake.chamadas.filter((c) => c.op !== "select")).toEqual([]);
    expect(new Set(fake.chamadas.map((c) => c.tabela))).toEqual(new Set(["compras", "compra_itens"]));
  });
});

// ── Alcance, itens e ordem ──────────────────────────────────────────────────────────────────────────────────

describe("todas as compras de todos os meses", () => {
  it("canceladas inclusive e meses de anos diferentes; do mês mais novo para o mais antigo e, no mês, do maior Nº para o menor", async () => {
    semear([
      linhaDeCompra("cmp_1", { ano_mes: "2025-12", sequencia: 40 }),
      linhaDeCompra("cmp_2", { ano_mes: "2026-11", sequencia: 9 }),
      linhaDeCompra("cmp_3", { ano_mes: "2026-11", sequencia: 12, cancelada: true }),
      linhaDeCompra("cmp_4", { ano_mes: "2026-01", sequencia: 3, cancelada: true }),
      linhaDeCompra("cmp_5", { ano_mes: "2027-01", sequencia: 1 }),
    ]);
    const { corpo } = await buscar();
    expect(corpo.compras.map((c) => [c.anoMes, c.sequencia, c.cancelada])).toEqual([
      ["2027-01", 1, false],
      ["2026-11", 12, true],
      ["2026-11", 9, false],
      ["2026-01", 3, true],
      ["2025-12", 40, false],
    ]);
  });

  it("base vazia: { compras: [] }", async () => {
    expect((await buscar()).corpo).toEqual({ compras: [] });
  });

  it("compra sem itens vem com itens [] e item de compra que não veio é ignorado", async () => {
    semear([linhaDeCompra("cmp_sem")], [linhaDeItem("itm_orfao", "cmp_que_nao_existe", 1)]);
    const { corpo } = await buscar();
    expect(corpo.compras).toHaveLength(1);
    expect(corpo.compras[0]!.itens).toEqual([]);
  });

  it("os itens vêm por POSIÇÃO (e não pela ordem de leitura, que é por id), cada um na sua compra", async () => {
    semear(
      [linhaDeCompra("cmp_a"), linhaDeCompra("cmp_b", { sequencia: 2 })],
      [linhaDeItem("itm_a", "cmp_a", 3), linhaDeItem("itm_b", "cmp_b", 2), linhaDeItem("itm_c", "cmp_a", 1), linhaDeItem("itm_d", "cmp_b", 1), linhaDeItem("itm_e", "cmp_a", 2)],
    );
    const { corpo } = await buscar();
    const nomes = Object.fromEntries(corpo.compras.map((c) => [c.id, c.itens.map((i) => i.medicamento)]));
    expect(nomes).toEqual({
      cmp_a: ["MEDICAMENTO TESTE 1", "MEDICAMENTO TESTE 2", "MEDICAMENTO TESTE 3"],
      cmp_b: ["MEDICAMENTO TESTE 1", "MEDICAMENTO TESTE 2"],
    });
  });

  it("a ordem é estável: a mesma base semeada em outra ordem dá a MESMA resposta", async () => {
    const compras = [linhaDeCompra("cmp_c", { sequencia: 5 }), linhaDeCompra("cmp_a", { sequencia: 5, ano_mes: "2026-10" }), linhaDeCompra("cmp_b", { sequencia: 7 })];
    const itens = [linhaDeItem("itm_2", "cmp_b", 2), linhaDeItem("itm_1", "cmp_b", 1)];
    semear(compras, itens);
    const primeira = (await buscar()).texto;
    expect((await buscar()).texto).toBe(primeira);
    fake.tabelas.compras = [];
    fake.tabelas.compra_itens = [];
    semear([...compras].reverse(), [...itens].reverse());
    expect((await buscar()).texto).toBe(primeira);
    expect((JSON.parse(primeira) as RespostaBuscaCompras).compras.map((c) => c.id)).toEqual(["cmp_b", "cmp_c", "cmp_a"]);
  });

  it.each([
    ["referencia", "Referência"],
    ["bioequivalente", "Bioequivalente"],
    ["", ""],
    [null, ""],
    ["lixo", ""],
  ])("brand %j sai como o rótulo da tela %j", async (brand, rotulo) => {
    semear([linhaDeCompra("cmp_a")], [linhaDeItem("itm_1", "cmp_a", 1, { brand })]);
    expect((await buscar()).corpo.compras[0]!.itens[0]!.brand).toBe(rotulo);
  });

  it("pendências são sempre uma lista (null vira []); textos null viram \"\"", async () => {
    semear(
      [linhaDeCompra("cmp_a", { pendencias: null, paciente: null, observacoes: null, cia: null, contatos: null })],
      [linhaDeItem("itm_1", "cmp_a", 1, { medicamento: null, laboratorio: null })],
    );
    const c = (await buscar()).corpo.compras[0]!;
    expect(c.pendencias).toEqual([]);
    expect([c.paciente, c.observacoes, c.cia, c.contatos]).toEqual(["", "", "", ""]);
    expect(c.itens).toEqual([{ medicamento: "", laboratorio: "", brand: "Referência" }]);
  });
});

// ── Paginação da leitura ────────────────────────────────────────────────────────────────────────────────────

describe("mais de 1000 linhas: a leitura segue em páginas (o banco corta em 1000 sem avisar)", () => {
  const numero = (n: number) => String(n).padStart(5, "0");
  const muitas = (quantas: number) => Array.from({ length: quantas }, (_, i) => linhaDeCompra(`cmp_${numero(i)}`, { ano_mes: `2026-${String((i % 12) + 1).padStart(2, "0")}`, sequencia: i + 1 }));
  const consultas = (tabela: string) => fake.selects.filter((s) => s.tabela === tabela).length;

  it("1100 compras e 2200 itens: tudo vem, cada compra com os 2 itens dela, em 2 + 3 consultas", async () => {
    const compras = muitas(1100);
    semear(compras, compras.flatMap((c, i) => [linhaDeItem(`itm_${numero(i)}_b`, c.id as string, 2), linhaDeItem(`itm_${numero(i)}_a`, c.id as string, 1)]));
    const lidas = await listarComprasParaBusca();
    expect(lidas).toHaveLength(1100);
    expect(new Set(lidas.map((c) => c.id)).size).toBe(1100);
    expect(lidas.every((c) => c.itens.map((i) => i.medicamento).join("|") === "MEDICAMENTO TESTE 1|MEDICAMENTO TESTE 2")).toBe(true);
    expect([consultas("compras"), consultas("compra_itens"), fake.chamadas.length]).toEqual([2, 3, 5]);
  });

  it("exatamente 1000 compras: uma consulta a mais confirma o fim", async () => {
    semear(muitas(1000));
    expect(await listarComprasParaBusca()).toHaveLength(1000);
    expect([consultas("compras"), consultas("compra_itens")]).toEqual([2, 1]);
  });

  it("base pequena: UMA consulta por tabela (não há bloco de ids nem consulta por compra)", async () => {
    const compras = muitas(350);
    semear(compras, compras.map((c, i) => linhaDeItem(`itm_${numero(i)}`, c.id as string, 1)));
    await listarComprasParaBusca();
    expect([consultas("compras"), consultas("compra_itens"), fake.chamadas.length]).toEqual([1, 1, 2]);
  });

  it("linha repetida entre páginas (alguém gravou no meio) não duplica compra nem medicamento", async () => {
    semear([linhaDeCompra("cmp_a"), linhaDeCompra("cmp_a")], [linhaDeItem("itm_1", "cmp_a", 1), linhaDeItem("itm_1", "cmp_a", 1)]);
    const lidas = await listarComprasParaBusca();
    expect(lidas).toHaveLength(1);
    expect(lidas[0]!.itens).toHaveLength(1);
  });

  it.each(["compras", "compra_itens"])("falha ao ler %s: a rota responde erro (nunca uma base pela metade)", async (tabela) => {
    semear([linhaDeCompra("cmp_a")], [linhaDeItem("itm_1", "cmp_a", 1)]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.falhar(tabela, "select");
    const r = await app()("/api/compras/busca");
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain("PACIENTE TESTE");
  });
});

// ── Os dois mappers ─────────────────────────────────────────────────────────────────────────────────────────

describe("o servidor (linhas do banco) e o cliente (a Compra salva) produzem a MESMA CompraBusca", () => {
  const casos: Array<[string, Linha, Linha[]]> = [
    ["tudo preenchido, itens fora de ordem", {}, [linhaDeItem("itm_2", "cmp_a", 2, { brand: "bioequivalente" }), linhaDeItem("itm_1", "cmp_a", 1)]],
    ["nulos, brand desconhecido, ordens como texto", { pendencias: null, paciente: null, fornecedor: null, numero_ordens: "3", cancelada: true }, [linhaDeItem("itm_1", "cmp_a", 1, { brand: "lixo", laboratorio: null })]],
    ["particular, sem itens, versão no formato do Postgres", { compra_particular: true, processo_numero: "", updated_at: "2026-11-20T09:30:00.123+00:00" }, []],
    ["em dólar", { moeda: "USD" }, []],
    ["sem a moeda", { moeda: undefined }, []],
    ["moeda desconhecida", { moeda: "GBP" }, []],
  ];

  it.each(casos)("%s", (_nome, extra, itens) => {
    const row = linhaDeCompra("cmp_a", extra) as unknown as Parameters<typeof montarCompra>[0];
    const linhas = itens as unknown as Parameters<typeof montarCompra>[1];
    const doServidor = montarCompraBusca(row, linhas);
    const doCliente = compraParaBusca(montarCompra(row, linhas));
    expect(doServidor).toEqual(doCliente);
    expect(Object.keys(doServidor)).toEqual(Object.keys(doCliente));
  });

  it.each<[unknown, string]>([
    ["EUR", "EUR"],
    ["JPY", "JPY"],
    ["USD", "USD"],
    [null, "USD"],
    [undefined, "USD"],
    ["eur", "USD"],
    ["jpy", "USD"],
    ["GBP", "USD"],
  ])("moeda %j no banco → %s na base da busca, pelos dois caminhos", (noBanco, esperada) => {
    const row = linhaDeCompra("cmp_a", { moeda: noBanco }) as unknown as Parameters<typeof montarCompra>[0];
    expect(montarCompraBusca(row, []).moeda).toBe(esperada);
    expect(compraParaBusca(montarCompra(row, [])).moeda).toBe(esperada);
    // O cliente com uma Compra sem o campo (resposta antiga) também cai em dólar.
    expect(compraParaBusca({ ...montarCompra(row, []), moeda: noBanco as never }).moeda).toBe(esperada);
  });

  it("pelo caminho inteiro: criar e salvar no store, ler pela busca e converter a compra que o salvamento devolveu", async () => {
    const nova = await criarCompra("Pessoa TESTE", { sequencia: 8, anoMes: "2026-11" });
    const item = (id: string, medicamento: string, brand: ItemCompraEstado["brand"]): ItemCompraEstado => ({
      id, medicamento, medicamentoCadastroId: null, preCadastroId: null, laboratorio: "LAB TESTE", brand, quantidade: "8 ampolas", temperatura: "2°C a 8°C", valorUnitario: 10, valorReal: 9,
    });
    const salva = (await salvarCompra(
      nova.id,
      {
        atualizadoEm: nova.updatedAt,
        campos: { paciente: "PACIENTE TESTE SALVO", fornecedor: "FORNECEDOR TESTE", pendencias: ["Receita médica"], isencao: true, frete: 12.5 },
        itens: [item("item-um-000001", "MED UM TESTE", "referencia"), item("item-dois-0001", "MED DOIS TESTE", "")],
      },
      "Pessoa TESTE",
    )) as Compra;
    const [doServidor] = await listarComprasParaBusca();
    expect(doServidor).toEqual(compraParaBusca(salva));
    expect(doServidor).toEqual(compraParaBusca((await obterCompra(nova.id))!));
    expect(doServidor!.itens.map((i) => i.brand)).toEqual(["Referência", ""]);
  });

  it("compraParaBusca não altera a entrada, não devolve as mesmas listas e não carrega NADA da Compra além das chaves permitidas", () => {
    const compra = montarCompra(linhaDeCompra("cmp_a") as never, [linhaDeItem("itm_2", "cmp_a", 2), linhaDeItem("itm_1", "cmp_a", 1)] as never);
    const antes = JSON.stringify(compra);
    const embaralhada: Compra = { ...compra, itens: [...compra.itens].reverse() };
    const r = compraParaBusca(embaralhada);
    expect(JSON.stringify(compra)).toBe(antes);
    expect(embaralhada.itens.map((i) => i.posicao)).toEqual([2, 1]);
    expect(r.pendencias).not.toBe(compra.pendencias);
    expect(Object.keys(r).sort()).toEqual(ESPERADAS_DA_COMPRA);
    const achadas = chavesEmTudo(r);
    expect(CHAVES_PROIBIDAS.filter((k) => achadas.has(k))).toEqual([]);
    expect(SEGREDOS.filter((s) => JSON.stringify(r).includes(s))).toEqual([]);
  });
});

// ── Acesso ──────────────────────────────────────────────────────────────────────────────────────────────────

describe("quem lê Compras lê a busca; os outros não (e nem chegam ao banco)", () => {
  beforeEach(() => semear([linhaDeCompra("cmp_a")]));

  it.each([
    ["administrador", usuario("administrador"), 200],
    ["operacional", usuario("operacional"), 200],
    ["sócio", usuario("socio"), 200],
    ["sócio com compras=ver", usuario("socio", mapa("ver")), 200],
    ["operacional com compras=editar", usuario("operacional", mapa("editar")), 200],
    ["consultor", usuario("consultor"), 403],
    ["sócio com compras=nenhum", usuario("socio", mapa("nenhum")), 403],
    ["operacional com compras=nenhum", usuario("operacional", mapa("nenhum")), 403],
    ["operacional com mapa sem a chave compras", usuario("operacional", { processos: "editar" }), 403],
    ["sem login", null, 401],
  ])("%s → %i", async (_nome, quem, esperado) => {
    atual = quem;
    const r = await app()("/api/compras/busca");
    expect(r.status).toBe(esperado);
    const texto = await r.text();
    if (esperado === 200) expect(texto).toContain("PACIENTE TESTE");
    else {
      expect(texto).not.toContain("PACIENTE TESTE");
      expect(fake.chamadas).toEqual([]);
    }
  });
});

// ── A rota ──────────────────────────────────────────────────────────────────────────────────────────────────

describe("rota fixa /api/compras/busca ao lado de [id].get.ts", () => {
  beforeEach(() => semear([linhaDeCompra("cmp_a")]));

  it("/busca cai na busca mesmo com a rota dinâmica registrada antes; um id continua indo para o detalhe", async () => {
    const pedir = app();
    const busca = await pedir("/api/compras/busca");
    expect(busca.status).toBe(200);
    expect(Object.keys((await busca.json()) as object)).toEqual(["compras"]);
    const detalhe = await pedir("/api/compras/cmp_a");
    expect(detalhe.status).toBe(200);
    expect(await detalhe.json()).toMatchObject({ id: "cmp_a", itens: [] });
    expect((await pedir("/api/compras/buscax")).status).toBe(404); // outro texto é um id (que não existe)
  });

  it("o teste vale: sem a rota fixa, /busca seria lido como um id de compra e daria 404", async () => {
    expect((await app([["/api/compras/:id", detalheGet]])("/api/compras/busca")).status).toBe(404);
  });

  it("nenhum id de compra pode ser 'busca': o servidor cria todos com 'cmp_'", async () => {
    const c = await criarCompra("Pessoa TESTE", { sequencia: 77, anoMes: "2026-11" });
    expect(c.id).toMatch(/^cmp_/);
  });

  it("na pasta, 'busca' é um arquivo só, de GET", () => {
    const raiz = join(process.cwd(), "server", "api", "compras");
    const andar = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? andar(join(d, n)) : [relative(raiz, join(d, n)).replaceAll("\\", "/")]));
    expect(andar(raiz).filter((a) => a.startsWith("busca"))).toEqual(["busca.get.ts"]);
  });
});

describe("o que se digita não vai ao servidor, nada é guardado e nada vai para o log", () => {
  beforeEach(() => {
    semear([linhaDeCompra("cmp_a"), linhaDeCompra("cmp_b", { sequencia: 2, paciente: "OUTRO PACIENTE TESTE", cancelada: true })], [linhaDeItem("itm_1", "cmp_a", 1)]);
  });

  it("?q= (e qualquer outro parâmetro) é IGNORADO: a resposta é a mesma, inteira, sem 400", async () => {
    const sem = await buscar();
    for (const consulta of ["?q=", "?q=PACIENTE", "?q=nada-casa-com-isto", "?q=a&q=b", "?ano_mes=2000-01", "?pagina=2", "?incluir_canceladas=0", "?limite=1"]) {
      const com = await buscar(consulta);
      expect(com.status, consulta).toBe(200);
      expect(com.texto, consulta).toBe(sem.texto);
    }
    expect(sem.corpo.compras).toHaveLength(2);
  });

  it("o código da rota não lê query, corpo nem URL, confere a permissão ANTES de ler o banco e não tem log (nem a leitura no store)", () => {
    const semComentarios = (t: string): string => t.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    const rota = semComentarios(readFileSync(join(process.cwd(), "server", "api", "compras", "busca.get.ts"), "utf-8"));
    expect(rota).not.toMatch(/getQuery|getValidatedQuery|readBody|readRawBody|getRouterParam|getRequestURL|event\.path|event\.node|\bq\b|console\./);
    expect(rota.indexOf("exigirLeituraCompras(user)")).toBeGreaterThan(-1);
    expect(rota.indexOf("exigirLeituraCompras(user)")).toBeLessThan(rota.indexOf("listarComprasParaBusca()"));
    const store = semComentarios(readFileSync(join(process.cwd(), "server", "utils", "comprasStore.ts"), "utf-8"));
    const funcao = /export async function listarComprasParaBusca[\s\S]*?\r?\n}\r?\n/.exec(store)?.[0] ?? "";
    expect(funcao).toContain("lerTudo<CompraBuscaRow>");
    expect(funcao).not.toMatch(/console\.|\.in\(|emBlocos|select\(\s*["'`]\*/);
  });

  it("Cache-Control: no-store na resposta", async () => {
    expect((await buscar()).cache).toBe("no-store");
  });

  it("sem cache no servidor: o consultor renomeado SEM mudar updated_at aparece já na leitura seguinte", async () => {
    const antes = (await buscar()).corpo.compras.find((c) => c.id === "cmp_a")!;
    fake.tabelas.compras!.find((l) => l.id === "cmp_a")!.consultor = "CONSULTOR RENOMEADO TESTE";
    const depois = (await buscar()).corpo.compras.find((c) => c.id === "cmp_a")!;
    expect(depois.consultor).toBe("CONSULTOR RENOMEADO TESTE");
    expect(depois.atualizadoEm).toBe(antes.atualizadoEm);
  });

  it("nada é registrado em log: nem no sucesso, nem na recusa, nem na falha do banco", async () => {
    const espioes = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const registrado = (): string => espioes.flatMap((e) => e.mock.calls).map((c) => c.map(String).join(" ")).join("\n");
    const chamadas = (): number => espioes.reduce((total, e) => total + e.mock.calls.length, 0);
    await buscar("?q=PACIENTE");
    expect(chamadas()).toBe(0); // o sucesso não registra NADA
    atual = usuario("consultor");
    await app()("/api/compras/busca");
    // Na recusa, o próprio h3 avisa que a mensagem de "sem permissão" é longa para um statusMessage (vale para toda rota de Compras).
    // É a ÚNICA linha aceita, e ela não leva dado nenhum.
    expect(registrado().split("\n").filter((linha) => linha !== "" && !linha.startsWith("[h3] Please prefer using `message`"))).toEqual([]);
    atual = adm;
    fake.falhar("compra_itens", "select", "falha simulada");
    await app()("/api/compras/busca");
    expect(registrado()).not.toMatch(/PACIENTE|CONTATO|MEDICO|PROCESSO TESTE|OBSERVACAO|SECRET/);
  });
});
