import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import { semearConsultores } from "./helpers/consultoresFixtures";
import { FakeSupabase } from "./helpers/fakeSupabase";

// Compra Nacional no servidor, status: só Em andamento (gravado como elaboracao_fornecedores) e Entregue.
//  - leitura (montarProcesso): o Nacional volta com o status EFETIVO; o banco e a versão (updated_at) não mudam;
//  - escrita: pedido com status fora dos 2 para um processo que fica Nacional = 400 (POST, PATCH e mover); pedido SEM status
//    (só a Compra) passa e não regrava o status; mover para o status efetivo atual é "sem mudança";
//  - a atualização do mover (e o aviso ao consultor, que a leva) usa os rótulos do Nacional, a partir do status efetivo.
// A Importação segue igual. Handlers e processosStore REAIS; só h3, o Supabase (em memória) e o aviso são simulados.

const h = vi.hoisted(() => ({ body: {} as unknown, id: "proc_1" as string | undefined }));
const fake = new FakeSupabase();
semearConsultores(fake);

vi.mock("h3", async (importOriginal) => {
  const real = await importOriginal<typeof import("h3")>();
  return { ...real, readBody: vi.fn(async () => h.body), getRouterParam: vi.fn(() => h.id) };
});
vi.mock("../../server/utils/supabaseServerClient", () => ({
  createSupabaseAdminClient: () => fake.asClient(),
}));
vi.mock("../../server/utils/notificacoesProcesso", () => ({
  avisarConsultorDeItensNovos: vi.fn(async () => {}),
}));

const { default: mover } = await import("../../server/api/processos/[id]/mover.post");
const { default: patchHandler } = await import("../../server/api/processos/[id].patch");
const { default: postHandler } = await import("../../server/api/processos/index.post");
const { getProcesso, listProcessos } = await import("../../server/utils/processosStore");
const { montarProcesso } = await import("../../server/utils/processoMappers");
const { ERRO_STATUS_NACIONAL } = await import("../../server/utils/processoValidation");
const { avisarConsultorDeItensNovos } = await import("../../server/utils/notificacoesProcesso");
const { textoStatusAlterado } = await import("../../shared/utils/moverStatus");
const { normalizarStatusProcesso } = await import("../../shared/constants/processos");

const T = "follow_up";
const VERSAO = "2026-11-05T10:00:00.123456+00:00";
const AGORA = new Date("2026-11-12T10:00:00-03:00");
const LEGADOS_DA_IMPORTACAO = ["em_transito", "desembaraco", "liberado"] as const;

function linha(extra: Record<string, unknown> = {}): Record<string, unknown> {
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
    created_at: "2026-11-01T00:00:00.000000+00:00",
    updated_at: VERSAO,
    ...extra,
  };
}
const nacional = (extra: Record<string, unknown> = {}) => linha({ compra: "nacional", ...extra });
const importacao = (extra: Record<string, unknown> = {}) => linha({ compra: "importacao", ...extra });

const admin: AuthUser = { id: "u1", email: "u1@x.com", role: "administrador", nome: "Admin", isAdmin: true };

async function chamar(handler: (e: never) => Promise<unknown>, body: unknown, id = "proc_1") {
  h.body = JSON.parse(JSON.stringify(body ?? null));
  h.id = id;
  return handler({ context: { user: admin } } as never) as Promise<Record<string, any>>;
}
const moverPara = (body: unknown) => chamar(mover as never, body);
const patch = (body: unknown) => chamar(patchHandler as never, body);
const criar = (body: unknown) => chamar(postHandler as never, body);

async function erroDe(promessa: Promise<unknown>): Promise<{ status: number; msg: string }> {
  try {
    await promessa;
  } catch (e) {
    const err = e as { statusCode?: number; statusMessage?: string };
    return { status: err.statusCode ?? 0, msg: err.statusMessage ?? "" };
  }
  throw new Error("esperava um erro HTTP, mas a chamada passou");
}

const noBanco = (id = "proc_1") => fake.linhas(T).find((r) => r.id === id)!;
const escritas = () => fake.chamadas.filter((c) => c.tabela === T && (c.op === "update" || c.op === "insert")).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  fake.tabelas[T] = [nacional()];
  fake.chamadas.length = 0;
  vi.mocked(avisarConsultorDeItensNovos).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("leitura: o Nacional volta com o status efetivo", () => {
  it("montarProcesso: Em trânsito, Desembaraço, Liberado e os legados do Nacional viram Em andamento; Entregue fica", () => {
    for (const status of [...LEGADOS_DA_IMPORTACAO, "elaboracao_fornecedores", "aguardando_inicio", "liberado_parcial", "outro"]) {
      const p = montarProcesso(nacional({ status }) as never);
      expect(p.status, status).toBe("elaboracao_fornecedores");
      expect(p.updatedAt, status).toBe(VERSAO); // a versão não muda
    }
    expect(montarProcesso(nacional({ status: "entregue" }) as never).status).toBe("entregue");
  });

  it("a Importação (e a linha sem a coluna compra) volta com o status como está", () => {
    for (const status of [...LEGADOS_DA_IMPORTACAO, "elaboracao_fornecedores", "entregue"]) {
      expect(montarProcesso(importacao({ status }) as never).status, status).toBe(status);
      expect(montarProcesso(linha({ status }) as never).status, status).toBe(status);
    }
    // Legado da Importação: a normalização de sempre (normalizarStatusProcesso), nada a mais.
    for (const legado of ["aguardando_inicio", "liberado_parcial", "outro"]) {
      expect(montarProcesso(importacao({ status: legado }) as never).status, legado).toBe(normalizarStatusProcesso(legado));
    }
  });

  it("getProcesso e listProcessos: status efetivo, NADA escrito no banco e a versão igual", async () => {
    fake.tabelas[T] = [nacional(), importacao({ id: "proc_2" })];
    const um = await getProcesso("proc_1");
    const todos = await listProcessos();
    expect(um).toMatchObject({ status: "elaboracao_fornecedores", updatedAt: VERSAO });
    expect(todos.find((p) => p.id === "proc_1")!.status).toBe("elaboracao_fornecedores");
    expect(todos.find((p) => p.id === "proc_2")!.status).toBe("desembaraco");
    expect(escritas()).toBe(0);
    expect(noBanco()).toMatchObject({ status: "desembaraco", updated_at: VERSAO });
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("PATCH: status fora dos 2 num Nacional = 400; pedido sem status passa", () => {
  it("só trocar a Compra para Nacional num processo em Desembaraço: passa e NÃO regrava o status", async () => {
    fake.tabelas[T] = [importacao()];
    const res = await patch({ compra: "nacional", parcial: true });
    expect(noBanco()).toMatchObject({ compra: "nacional", status: "desembaraco" });
    expect(res.status).toBe("elaboracao_fornecedores"); // a resposta já vem lida como Nacional
  });

  it("o mesmo pela edição com versão (formulário): passa e não regrava o status", async () => {
    fake.tabelas[T] = [importacao({ status: "liberado" })];
    await patch({ compra: "nacional", versao: VERSAO, parcial: true });
    expect(noBanco()).toMatchObject({ compra: "nacional", status: "liberado" });
  });

  it("Nacional gravado + status Em trânsito, Desembaraço ou Liberado no corpo: 400 e nada gravado", async () => {
    for (const status of LEGADOS_DA_IMPORTACAO) {
      expect(await erroDe(patch({ status, parcial: true })), status).toEqual({ status: 400, msg: ERRO_STATUS_NACIONAL });
      expect(await erroDe(patch({ status, versao: VERSAO, parcial: true })), status).toEqual({ status: 400, msg: ERRO_STATUS_NACIONAL });
    }
    expect(escritas()).toBe(0);
    expect(ERRO_STATUS_NACIONAL).toBe("Compra nacional só aceita os status Em andamento e Entregue.");
  });

  it("virar Nacional e mandar um status da Importação no mesmo pedido: 400; virar Importação com ele: passa", async () => {
    fake.tabelas[T] = [importacao({ status: "elaboracao_fornecedores" })];
    expect(await erroDe(patch({ compra: "nacional", status: "liberado", parcial: true }))).toEqual({
      status: 400,
      msg: ERRO_STATUS_NACIONAL,
    });
    expect(noBanco()).toMatchObject({ compra: "importacao", status: "elaboracao_fornecedores" });

    fake.tabelas[T] = [nacional()];
    await patch({ compra: "importacao", status: "liberado", parcial: true });
    expect(noBanco()).toMatchObject({ compra: "importacao", status: "liberado" });
  });

  it("Nacional com Em andamento ou Entregue no corpo: passa", async () => {
    await patch({ status: "elaboracao_fornecedores", parcial: true });
    expect(noBanco().status).toBe("elaboracao_fornecedores");
    await patch({ status: "entregue", datas: { dataEntrega: "2026-11-10" }, parcial: true });
    expect(noBanco().status).toBe("entregue");
  });

  it("Importação: os 5 status de sempre passam", async () => {
    fake.tabelas[T] = [importacao({ status: "elaboracao_fornecedores" })];
    for (const status of LEGADOS_DA_IMPORTACAO) {
      await patch({ status, parcial: true });
      expect(noBanco().status).toBe(status);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST: o Nacional só nasce Em andamento ou Entregue", () => {
  const corpo = (extra: Record<string, unknown> = {}) => ({
    paciente: "TESTE Beltrana",
    pasta: "2026 - 99",
    empresa: "FARMAURORA",
    consultor: "Dani",
    status: "elaboracao_fornecedores",
    medicamentos: [],
    pendencias: [],
    atualizacoes: [],
    datas: {},
    ...extra,
  });

  beforeEach(() => {
    fake.tabelas[T] = [];
  });

  it("Nacional com Em trânsito, Desembaraço ou Liberado: 400 e nada inserido", async () => {
    for (const status of LEGADOS_DA_IMPORTACAO) {
      expect(await erroDe(criar(corpo({ compra: "nacional", status }))), status).toEqual({ status: 400, msg: ERRO_STATUS_NACIONAL });
    }
    expect(escritas()).toBe(0);
  });

  it("Nacional Em andamento e Entregue passam; a Importação (e a ausência da Compra) aceita os 5", async () => {
    const a = await criar(corpo({ compra: "nacional" }));
    const b = await criar(corpo({ compra: "nacional", status: "entregue", datas: { dataEntrega: "2026-11-10" } }));
    expect([a.status, b.status]).toEqual(["elaboracao_fornecedores", "entregue"]);
    for (const status of LEGADOS_DA_IMPORTACAO) {
      expect((await criar(corpo({ compra: "importacao", status }))).status).toBe(status);
      expect((await criar(corpo({ status }))).status).toBe(status);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("/mover do Nacional", () => {
  it("para Em trânsito, Desembaraço ou Liberado: 400 e nada gravado", async () => {
    fake.tabelas[T] = [nacional({ status: "elaboracao_fornecedores" })];
    for (const status of LEGADOS_DA_IMPORTACAO) {
      expect(await erroDe(moverPara({ status, versao: VERSAO })), status).toEqual({ status: 400, msg: ERRO_STATUS_NACIONAL });
    }
    expect(escritas()).toBe(0);
  });

  it("para o status efetivo atual (Desembaraço guardado → Em andamento): sem mudança, 200, nada gravado, sem aviso", async () => {
    const res = await moverPara({ status: "elaboracao_fornecedores", versao: VERSAO });
    expect(res).toMatchObject({ id: "proc_1", status: "elaboracao_fornecedores", updatedAt: VERSAO, atualizacoes: [] });
    expect(escritas()).toBe(0);
    expect(noBanco().status).toBe("desembaraco");
    expect(avisarConsultorDeItensNovos).not.toHaveBeenCalled();

    fake.tabelas[T] = [nacional({ status: "entregue", data_entrega: "2026-11-01" })];
    const entregue = await moverPara({ status: "entregue", versao: VERSAO, dataEntrega: "2026-11-10" });
    expect(entregue.status).toBe("entregue");
    expect(noBanco().data_entrega).toBe("2026-11-01"); // nada regravado
    expect(escritas()).toBe(0);
  });

  it("a Importação no mesmo status continua com o 400 de sempre", async () => {
    fake.tabelas[T] = [importacao()];
    expect(await erroDe(moverPara({ status: "desembaraco", versao: VERSAO }))).toEqual({
      status: 400,
      msg: "O processo já está em Desembaraço.",
    });
  });

  it("Em andamento → Entregue (Desembaraço guardado): passa; a atualização é 'de Em andamento para Entregue'", async () => {
    const res = await moverPara({ status: "entregue", versao: VERSAO, dataEntrega: "2026-11-10" });
    expect(noBanco()).toMatchObject({ status: "entregue", data_entrega: "2026-11-10" });
    const esperado = { data: "10/11", texto: "Status alterado de Em andamento para Entregue em 10/11." };
    expect(res.atualizacoes).toEqual([esperado]);
    expect(noBanco().atualizacoes).toEqual([esperado]);
    // O aviso ao consultor leva a MESMA atualização (o texto com os rótulos do Nacional).
    expect(avisarConsultorDeItensNovos).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(avisarConsultorDeItensNovos).mock.calls[0]![0];
    expect(arg.atualizacoesAntes).toEqual([]);
    expect(arg.processo.atualizacoes).toEqual([esperado]);
  });

  it("Entregue → Em andamento: 'de Entregue para Em andamento' (nunca 'Na origem')", async () => {
    fake.tabelas[T] = [nacional({ status: "entregue" })];
    const res = await moverPara({ status: "elaboracao_fornecedores", versao: VERSAO });
    expect(res.atualizacoes.at(-1)).toEqual({ data: "12/11", texto: "Status alterado de Entregue para Em andamento em 12/11." });
    expect(noBanco().status).toBe("elaboracao_fornecedores");
  });

  it("a Importação segue com os rótulos de sempre", async () => {
    fake.tabelas[T] = [importacao()];
    const res = await moverPara({ status: "elaboracao_fornecedores", versao: VERSAO });
    expect(res.atualizacoes.at(-1)!.texto).toBe("Status alterado de Desembaraço para Na origem em 12/11.");
  });

  it("textoStatusAlterado: sem compra ou Importação, os rótulos de sempre; Nacional, os 2 dele", () => {
    expect(textoStatusAlterado("liberado", "entregue", AGORA)).toBe("Status alterado de Liberado para Entregue em 12/11.");
    expect(textoStatusAlterado("elaboracao_fornecedores", "entregue", AGORA, undefined, "importacao")).toBe(
      "Status alterado de Na origem para Entregue em 12/11.",
    );
    expect(textoStatusAlterado("elaboracao_fornecedores", "entregue", AGORA, "2026-11-10", "nacional")).toBe(
      "Status alterado de Em andamento para Entregue em 10/11.",
    );
  });
});
