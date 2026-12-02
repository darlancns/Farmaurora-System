import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CAMPOS_PROCESSO_LIMPAVEIS,
  isTipoCompra,
  ROTULOS_TIPO_COMPRA,
  TIPO_COMPRA_ERRO,
  TIPO_COMPRA_PADRAO,
  TIPOS_COMPRA_PROCESSO,
} from "../../shared/constants/processos";
import { colunasDeDTO, montarProcesso, type FollowUpRow } from "../../server/utils/processoMappers";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { semearConsultores } from "./helpers/consultoresFixtures";
import { VERSAO, linhaCompleta } from "./helpers/processoEdicaoFixtures";

// Campo "Compra" do Follow-Up (Importação | Nacional): constantes, mapper, validação e POST/PATCH. Presente e fora dos dois
// valores (null e "" inclusive) = 400; ausente no POST = "importacao"; ausente no PATCH = não altera. Mudar a Compra não gera
// linha na timeline nem aviso. Os handlers, o processosStore e o fan-out dos avisos são os REAIS; só h3 e o Supabase (em
// memória + contas + INSERT de notificacoes) são simulados. O fake NÃO aplica o default da coluna.

const h = vi.hoisted(() => ({ body: {} as unknown, avisos: [] as Array<Record<string, unknown>> }));
const fake = new FakeSupabase();
// O servidor confere o consultor contra os ativos do Cadastro (cadastro_consultores).
semearConsultores(fake);

vi.mock("h3", async (importOriginal) => {
  const real = await importOriginal<typeof import("h3")>();
  return { ...real, readBody: vi.fn(async () => h.body), getRouterParam: vi.fn(() => "proc_1") };
});
vi.mock("../../server/utils/supabaseServerClient", () => ({
  createSupabaseAdminClient: () => ({
    auth: {
      admin: {
        // Existe uma conta do consultor do processo ("Dani"): um aviso, se fosse criado, teria destinatário.
        listUsers: async () => ({
          data: {
            users: [
              {
                id: "cons-dani",
                email: "cons-dani@farmaurora.com.br",
                app_metadata: { role: "consultor", consultorNome: "Dani" },
                created_at: "2026-01-01T00:00:00Z",
              },
            ],
            nextPage: null,
          },
          error: null,
        }),
      },
    },
    from: (tabela: string) =>
      tabela === "notificacoes"
        ? {
            insert: async (linhas: Array<Record<string, unknown>>) => {
              h.avisos.push(...linhas);
              return { error: null };
            },
          }
        : fake.from(tabela),
  }),
}));

const { default: patchHandler } = await import("../../server/api/processos/[id].patch");
const { default: postHandler } = await import("../../server/api/processos/index.post");
const { erroTipoCompra, patchExigeVersao } = await import("../../server/utils/processoValidation");

const T = "follow_up";
const evento = { context: { user: null } } as unknown as Parameters<typeof patchHandler>[0];
const linha1 = () => fake.linhas(T).find((r) => r.id === "proc_1")!;

// Presentes e inválidos. null e "" entram de propósito: a coluna é NOT NULL e não há o que "limpar".
const INVALIDOS: ReadonlyArray<readonly [string, unknown]> = [
  ["null", null],
  ["vazio", ""],
  ["só espaços", "  "],
  ["o rótulo", "Nacional"],
  ["com acento", "importação"],
  ["maiúsculas", "IMPORTACAO"],
  ["com espaços nas pontas", " nacional "],
  ["outro texto", "exportacao"],
  ["chave de objeto", "toString"],
  ["número", 1],
  ["booleano", true],
  ["lista", ["nacional"]],
  ["objeto", { valor: "nacional" }],
];

function corpoPost(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    paciente: "Beltrana",
    pasta: "",
    empresa: "FARMAURORA",
    consultor: "Dani",
    status: "em_transito",
    medicamentos: [],
    pendencias: [],
    atualizacoes: [],
    datas: {},
    ...extra,
  };
}

async function post(corpo: Record<string, unknown>) {
  h.body = JSON.parse(JSON.stringify(corpo));
  return postHandler(evento);
}

async function patch(corpo: Record<string, unknown>) {
  h.body = JSON.parse(JSON.stringify(corpo));
  return patchHandler(evento);
}

async function erroDe(promessa: Promise<unknown>): Promise<{ statusCode: number; statusMessage: string } | null> {
  try {
    await promessa;
    return null;
  } catch (e) {
    const { statusCode, statusMessage } = e as { statusCode: number; statusMessage: string };
    return { statusCode, statusMessage };
  }
}

const escritas = () => fake.chamadas.filter((c) => c.tabela === T && c.op !== "select");

beforeEach(() => {
  fake.tabelas[T] = [linhaCompleta({ compra: "importacao" })];
  fake.chamadas.length = 0;
  h.avisos.length = 0;
});

describe("constantes da Compra", () => {
  it("dois valores sem acento, na ordem do select, com os rótulos da tela; o padrão é importacao", () => {
    expect(TIPOS_COMPRA_PROCESSO).toEqual(["importacao", "nacional"]);
    expect(ROTULOS_TIPO_COMPRA).toEqual({ importacao: "Importação", nacional: "Nacional" });
    expect(TIPO_COMPRA_PADRAO).toBe("importacao");
    expect(TIPO_COMPRA_ERRO).toBe("Compra inválida. Opções: Importação ou Nacional.");
  });

  it("isTipoCompra aceita só os dois valores", () => {
    for (const valor of TIPOS_COMPRA_PROCESSO) expect(isTipoCompra(valor), valor).toBe(true);
    for (const [nome, valor] of INVALIDOS) expect(isTipoCompra(valor), nome).toBe(false);
    expect(isTipoCompra(undefined)).toBe(false);
  });

  it("não é campo limpável: nunca vira null no PATCH", () => {
    expect(CAMPOS_PROCESSO_LIMPAVEIS as readonly string[]).not.toContain("compra");
  });
});

describe("validação: erroTipoCompra", () => {
  it("chave ausente ou um dos dois valores: sem erro", () => {
    expect(erroTipoCompra({})).toBeNull();
    expect(erroTipoCompra({ paciente: "X" })).toBeNull();
    expect(erroTipoCompra({ compra: "importacao" })).toBeNull();
    expect(erroTipoCompra({ compra: "nacional" })).toBeNull();
  });

  it.each(INVALIDOS)("chave presente com %s: erro com a mensagem própria", (_nome, valor) => {
    expect(erroTipoCompra({ compra: valor })).toBe(TIPO_COMPRA_ERRO);
  });

  it("campo simples: um PATCH só com a Compra não exige versao", () => {
    expect(patchExigeVersao({ compra: "nacional" })).toBe(false);
  });
});

describe("mapeadores", () => {
  const ler = (extra: Record<string, unknown>) => montarProcesso(linhaCompleta(extra) as unknown as FollowUpRow).compra;

  it("linha SEM a coluna (banco sem a migração, backup antigo, fake) é lida como importacao", () => {
    const semColuna = linhaCompleta();
    expect("compra" in semColuna).toBe(false);
    expect(montarProcesso(semColuna as unknown as FollowUpRow).compra).toBe("importacao");
  });

  it("lê cada um dos dois valores da linha", () => {
    expect(ler({ compra: "importacao" })).toBe("importacao");
    expect(ler({ compra: "nacional" })).toBe("nacional");
  });

  it("NULL ou valor fora da lista (a CHECK não deixa existir) vira importacao, nunca nacional", () => {
    for (const valor of [null, "", "outro", "Nacional"]) expect(ler({ compra: valor }), String(valor)).toBe("importacao");
  });

  it("grava a coluna só quando a chave está no DTO, nos dois formatos do PATCH", () => {
    for (const opcoes of [{}, { parcial: true }]) {
      expect("compra" in colunasDeDTO({ paciente: "X" }, opcoes)).toBe(false);
      expect(colunasDeDTO({ compra: "nacional" }, opcoes)).toEqual({ compra: "nacional" });
      expect(colunasDeDTO({ compra: "importacao" }, opcoes)).toEqual({ compra: "importacao" });
    }
  });

  it("chave presente com undefined não gera coluna (a coluna é NOT NULL: nunca recebe null)", () => {
    expect(colunasDeDTO({ compra: undefined })).toEqual({});
  });
});

describe("POST", () => {
  beforeEach(() => {
    fake.tabelas[T] = [];
  });

  it.each(INVALIDOS)("compra com %s: 400 com a mensagem própria e nada é gravado", async (_nome, valor) => {
    expect(await erroDe(post(corpoPost({ compra: valor })))).toEqual({ statusCode: 400, statusMessage: TIPO_COMPRA_ERRO });
    expect(fake.linhas(T)).toHaveLength(0);
    expect(escritas()).toEqual([]);
  });

  it("sem a chave (formulário ou aba sem o campo): grava importacao e a resposta traz o campo", async () => {
    const criado = await post(corpoPost());
    expect(fake.linhas(T)[0]!.compra).toBe("importacao");
    expect(criado.compra).toBe("importacao");
  });

  it.each(TIPOS_COMPRA_PROCESSO)("compra %s: grava e devolve o mesmo valor", async (valor) => {
    // O Nacional só nasce Em andamento ou Entregue (Em trânsito = 400; ver nacionalStatusServidor.spec.ts).
    const criado = await post(corpoPost({ compra: valor, ...(valor === "nacional" ? { status: "elaboracao_fornecedores" } : {}) }));
    expect(fake.linhas(T)[0]!.compra).toBe(valor);
    expect(criado.compra).toBe(valor);
  });

  it("Nacional não exige nem apaga pasta ou PO (os campos continuam livres)", async () => {
    const semNada = await post(corpoPost({ compra: "nacional", status: "elaboracao_fornecedores" }));
    expect(semNada.pasta).toBe("");
    expect(fake.linhas(T)[0]!.numero_po ?? null).toBeNull();

    await post(corpoPost({ compra: "nacional", status: "elaboracao_fornecedores", pasta: "2026 - 7", numeroPo: "PO26-10-0471" }));
    expect(fake.linhas(T)[1]).toMatchObject({ compra: "nacional", pasta: "2026 - 7", numero_po: "PO26-10-0471" });
  });
});

describe("PATCH", () => {
  const FORMATOS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ["parcial", { parcial: true }],
    ["antigo (sem parcial)", {}],
    ["versionado", { parcial: true, versao: VERSAO }],
  ];

  describe.each(FORMATOS)("formato %s", (_formato, base) => {
    it.each(INVALIDOS)("compra com %s: 400 e a linha fica como estava", async (_nome, valor) => {
      const antes = structuredClone(linha1());
      expect(await erroDe(patch({ ...base, compra: valor }))).toEqual({ statusCode: 400, statusMessage: TIPO_COMPRA_ERRO });
      expect(linha1()).toEqual(antes);
      expect(escritas()).toEqual([]);
    });
  });

  it("sem a chave NÃO altera: um processo Nacional continua Nacional (parcial, antigo e versionado com lista)", async () => {
    for (const corpo of [
      { paciente: "Beltrano", parcial: true },
      { paciente: "Sicrano" },
      { pendencias: ["Outra"], parcial: true, versao: VERSAO },
    ]) {
      fake.tabelas[T] = [linhaCompleta({ compra: "nacional" })];
      const r = await patch(corpo);
      expect(linha1().compra, JSON.stringify(corpo)).toBe("nacional");
      expect(r.compra, JSON.stringify(corpo)).toBe("nacional");
    }
  });

  it("sem a chave, numa linha sem a coluna, não cria a coluna; a resposta traz importacao", async () => {
    fake.tabelas[T] = [linhaCompleta()];
    const r = await patch({ paciente: "Beltrano", parcial: true });
    expect("compra" in linha1()).toBe(false);
    expect(r.compra).toBe("importacao");
  });

  it("troca para nacional e volta para importacao, sem versao", async () => {
    expect((await patch({ compra: "nacional", parcial: true })).compra).toBe("nacional");
    expect(linha1().compra).toBe("nacional");
    expect((await patch({ compra: "importacao", parcial: true })).compra).toBe("importacao");
    expect(linha1().compra).toBe("importacao");
  });

  it("mudar para Nacional não limpa nem muda nenhum outro campo (só compra e updated_at)", async () => {
    const antes = structuredClone(linha1());
    await patch({ compra: "nacional", parcial: true });
    const { compra: _c1, updated_at: _u1, ...restoDepois } = linha1();
    const { compra: _c0, updated_at: _u0, ...restoAntes } = antes;
    expect(restoDepois).toEqual(restoAntes);
  });

  it("com versao desatualizada: 409 e a Compra não muda", async () => {
    const r = await erroDe(patch({ compra: "nacional", parcial: true, versao: "2000-01-01T00:00:00+00:00" }));
    expect(r?.statusCode).toBe(409);
    expect(linha1().compra).toBe("importacao");
  });

  it("junto com a mudança para Entregue (outro caminho de gravação), a Compra é gravada", async () => {
    const r = await patch({ compra: "nacional", status: "entregue", datas: { dataEntrega: "2026-01-15" }, parcial: true });
    expect(linha1()).toMatchObject({ compra: "nacional", status: "entregue" });
    expect(r.compra).toBe("nacional");
  });

  it("mudar a Compra não cria linha na timeline nem aviso", async () => {
    const antes = structuredClone(linha1().atualizacoes);
    await patch({ compra: "nacional", parcial: true });
    await patch({ compra: "importacao", parcial: true, versao: linha1().updated_at as string });
    expect(linha1().atualizacoes).toEqual(antes);
    expect(h.avisos).toEqual([]);
  });

  it("controle: neste mesmo ambiente, uma pendência nova GERA aviso (o teste acima enxergaria um)", async () => {
    await patch({ pendencias: ["Enviar laudo", "Nova"], parcial: true, versao: VERSAO });
    expect(h.avisos).toHaveLength(1);
    expect(h.avisos[0]).toMatchObject({ tipo: "pendencia_nova" });
  });
});
