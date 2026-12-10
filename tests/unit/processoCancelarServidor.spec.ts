import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import type { Processo } from "../../shared/types/processo";
import { autorizarApi, type NivelPermissao, type Permissoes } from "../../shared/utils/permissoesPagina";
import type { Role } from "../../shared/utils/rbac";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { gatilhoStatusDesde } from "./helpers/gatilhoStatusDesde";

// POST /api/processos/:id/cancelar e /reativar. Handlers e processosStore REAIS; só h3 (readBody/getRouterParam), o Supabase (em
// memória, com o gatilho do status_desde) e o aviso ao consultor são simulados. "Agora": Date congelado (só o Date). O que é gravado é
// conferido NO PAYLOAD do UPDATE (as chaves exatas) e na linha do banco. Nada aqui chega ao Supabase de verdade. Dados fictícios (TESTE).

const h = vi.hoisted(() => ({ body: {} as unknown, id: "proc_1" as string | undefined }));
const aviso = vi.hoisted(() => ({ fn: vi.fn(async (_entrada: unknown) => {}) }));
const fake = new FakeSupabase();

vi.mock("h3", async (importOriginal) => {
  const real = await importOriginal<typeof import("h3")>();
  return { ...real, readBody: vi.fn(async () => h.body), getRouterParam: vi.fn(() => h.id) };
});
vi.mock("../../server/utils/supabaseServerClient", () => ({
  createSupabaseAdminClient: () => fake.asClient(),
}));
vi.mock("../../server/utils/notificacoesProcesso", () => ({
  avisarConsultorDeItensNovos: aviso.fn,
}));

const { default: cancelar } = await import("../../server/api/processos/[id]/cancelar.post");
const { default: reativar } = await import("../../server/api/processos/[id]/reativar.post");
const { getProcesso } = await import("../../server/utils/processosStore");
const { montarProcesso } = await import("../../server/utils/processoMappers");
const { LIMITE_ATUALIZACOES_POR_PROCESSO } = await import("../../shared/constants/processos");
const C = await import("../../shared/utils/cancelamento");

const T = "follow_up";
const VERSAO = "2026-11-05T10:00:00.123456+00:00";
const STATUS_DESDE = "2026-11-02T08:00:00.000Z";
const AGORA = new Date("2026-12-10T15:07:00-03:00");
const AGORA_ISO = AGORA.toISOString();
const MSG_VERSAO = "Este processo foi alterado por outra pessoa. Recarregue e tente de novo.";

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
    status_outro: null,
    medicamentos: [],
    pendencias: [],
    atualizacoes: [{ data: "01/09", texto: "Antiga" }],
    compra: "importacao",
    created_at: "2026-11-01T00:00:00.000000+00:00",
    status_desde: STATUS_DESDE,
    updated_at: VERSAO,
    ...extra,
  };
}
const cancelada = (extra: Record<string, unknown> = {}) =>
  linha({
    cancelado_em: "2026-12-09T12:00:00.000Z",
    motivo_cancelamento: "Paciente desistiu",
    cancelado_por: "Cris",
    ...extra,
  });
const nacional = (extra: Record<string, unknown> = {}) => linha({ compra: "nacional", ...extra });

function conta(role: Role, extra: Partial<AuthUser> = {}): AuthUser {
  return {
    id: `u_${role}`,
    email: `${role}@x.com`,
    role,
    nome: `Pessoa ${role}`,
    isAdmin: role === "administrador",
    ...(role === "consultor" ? { consultorNome: "Dani" } : {}),
    ...extra,
  };
}
const admin = conta("administrador");
const mapa = (processos: NivelPermissao): Permissoes => ({ processos, pagamentos: "editar", dir: "editar", patients: "editar", compras: "editar" });

type Handler = (e: never) => Promise<unknown>;
async function chamar(handler: Handler, user: AuthUser | null | undefined, body: unknown, id = "proc_1") {
  h.body = JSON.parse(JSON.stringify(body ?? null));
  h.id = id;
  return (await handler({ context: { user } } as never)) as Processo;
}
const cancelarComo = (user: AuthUser | null, body: unknown, id?: string) => chamar(cancelar as never, user, body, id);
const reativarComo = (user: AuthUser | null, body: unknown, id?: string) => chamar(reativar as never, user, body, id);
const cancelarProcesso = (body: unknown = { versao: VERSAO }, id?: string) => cancelarComo(admin, body, id);
const reativarProcesso = (body: unknown = { versao: VERSAO }, id?: string) => reativarComo(admin, body, id);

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
const escritas = () => fake.chamadas.filter((c) => c.tabela === T && (c.op === "update" || c.op === "insert" || c.op === "delete")).length;

// Os payloads dos UPDATEs feitos em follow_up (para provar QUAIS colunas cada rota grava).
let payloads: Array<Record<string, unknown>> = [];
const fromOriginal = fake.from.bind(fake);
function espiarUpdates(): void {
  payloads = [];
  fake.from = ((tabela: string) => {
    const consulta = fromOriginal(tabela) as unknown as { update: (p: Record<string, unknown>) => unknown };
    const update = consulta.update.bind(consulta);
    consulta.update = (p) => {
      if (tabela === T) payloads.push({ ...p });
      return update(p);
    };
    return consulta;
  }) as typeof fake.from;
}
const chaves = (p: Record<string, unknown>) => Object.keys(p).sort();
const mexerNoBanco = (extra: Record<string, unknown>) => () => Object.assign(noBanco(), extra);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  fake.tabelas[T] = [linha()];
  fake.gatilho(T, gatilhoStatusDesde);
  fake.chamadas.length = 0;
  espiarUpdates();
  aviso.fn.mockReset();
  aviso.fn.mockImplementation(async () => {});
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  fake.from = fromOriginal as typeof fake.from;
  fake.gatilho(T, null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /cancelar — o que grava", () => {
  it("sem motivo: grava SÓ as colunas do cancelamento e a atualização; status e status_desde intactos", async () => {
    const res = await cancelarProcesso();

    expect(payloads).toHaveLength(1);
    // Exatamente estas chaves: nenhum status, nenhum status_desde, nenhum outro campo.
    expect(chaves(payloads[0]!)).toEqual(["atualizacoes", "cancelado_em", "cancelado_por", "motivo_cancelamento", "updated_at"]);
    expect(payloads[0]).toMatchObject({ cancelado_em: AGORA_ISO, motivo_cancelamento: null, cancelado_por: "Pessoa administrador" });

    expect(noBanco()).toMatchObject({
      status: "desembaraco",
      status_desde: STATUS_DESDE,
      cancelado_em: AGORA_ISO,
      motivo_cancelamento: null,
      cancelado_por: "Pessoa administrador",
    });
    expect(noBanco().atualizacoes).toEqual([
      { data: "01/09", texto: "Antiga" },
      { data: "10/12", texto: "Processo cancelado em 10/12." },
    ]);
    // Resposta: o processo atualizado, com o cancelamento (sem motivo) e o mesmo status.
    expect(res.status).toBe("desembaraco");
    expect(res.cancelamento).toEqual({ em: AGORA_ISO, por: "Pessoa administrador" });
    expect("motivo" in res.cancelamento!).toBe(false);
  });

  it("com motivo: o motivo vai para a coluna e para o texto da atualização", async () => {
    const res = await cancelarProcesso({ versao: VERSAO, motivo: "Paciente desistiu do tratamento" });
    expect(noBanco().motivo_cancelamento).toBe("Paciente desistiu do tratamento");
    expect(res.atualizacoes.at(-1)).toEqual({
      data: "10/12",
      texto: "Processo cancelado em 10/12. Motivo: Paciente desistiu do tratamento",
    });
    expect(res.cancelamento).toEqual({ em: AGORA_ISO, motivo: "Paciente desistiu do tratamento", por: "Pessoa administrador" });
  });

  it("o motivo é gravado normalizado: sem espaços nas pontas e sem quebra de linha", async () => {
    await cancelarProcesso({ versao: VERSAO, motivo: "  Linha 1\n\n  linha 2\t " });
    expect(noBanco().motivo_cancelamento).toBe("Linha 1 linha 2");
    expect((noBanco().atualizacoes as Array<{ texto: string }>).at(-1)!.texto).toBe("Processo cancelado em 10/12. Motivo: Linha 1 linha 2");
  });

  it("motivo de 300 caracteres passa; de 301 é 400 e NADA é gravado", async () => {
    await cancelarProcesso({ versao: VERSAO, motivo: "a".repeat(300) });
    expect(String(noBanco().motivo_cancelamento)).toHaveLength(300);

    fake.tabelas[T] = [linha()];
    fake.chamadas.length = 0;
    const erro = await erroDe(cancelarProcesso({ versao: VERSAO, motivo: "a".repeat(301) }));
    expect(erro).toEqual({ status: 400, msg: C.ERRO_MOTIVO_LONGO });
    expect(escritas()).toBe(0);
    expect(noBanco().cancelado_em ?? null).toBeNull();
  });

  it("um emoji conta como 1 caractere (300 emojis passam, 301 não)", async () => {
    await cancelarProcesso({ versao: VERSAO, motivo: "😀".repeat(300) });
    expect(Array.from(String(noBanco().motivo_cancelamento))).toHaveLength(300);
    fake.tabelas[T] = [linha()];
    expect((await erroDe(cancelarProcesso({ versao: VERSAO, motivo: "😀".repeat(301) }))).status).toBe(400);
  });

  it("motivo só com espaços ou quebras = sem motivo (null), e o texto não leva 'Motivo:'", async () => {
    for (const motivo of ["", "   ", "\n\t \n", null]) {
      fake.tabelas[T] = [linha()];
      const res = await cancelarProcesso({ versao: VERSAO, motivo });
      expect(noBanco().motivo_cancelamento, JSON.stringify(motivo)).toBeNull();
      expect(res.atualizacoes.at(-1)!.texto, JSON.stringify(motivo)).toBe("Processo cancelado em 10/12.");
      expect(res.cancelamento).not.toHaveProperty("motivo");
    }
  });

  it("motivo que não é texto (número, lista, objeto, booleano) = 400, nada gravado", async () => {
    for (const motivo of [123, ["a"], { a: 1 }, true]) {
      fake.chamadas.length = 0;
      const erro = await erroDe(cancelarProcesso({ versao: VERSAO, motivo }));
      expect(erro, JSON.stringify(motivo)).toEqual({ status: 400, msg: C.ERRO_MOTIVO_TIPO });
      expect(escritas()).toBe(0);
    }
  });

  it("o texto do motivo não é interpretado: <script> fica como texto", async () => {
    await cancelarProcesso({ versao: VERSAO, motivo: "<script>alert(1)</script>" });
    expect(noBanco().motivo_cancelamento).toBe("<script>alert(1)</script>");
  });

  it("quem cancelou: o nome da conta (sem espaços nas pontas); sem nome, null; NUNCA o e-mail", async () => {
    await cancelarComo(conta("operacional", { nome: "  Bruno Alves  " }), { versao: VERSAO });
    expect(noBanco().cancelado_por).toBe("Bruno Alves");

    for (const nome of [undefined, "", "   "]) {
      fake.tabelas[T] = [linha()];
      await cancelarComo(conta("operacional", { nome: nome as string, email: "bruno@farmaurora.com.br" }), { versao: VERSAO });
      expect(noBanco().cancelado_por, JSON.stringify(nome)).toBeNull();
      expect(JSON.stringify(noBanco())).not.toContain("bruno@farmaurora");
    }
  });

  it("a resposta traz a versão NOVA (maior que a que o cliente mandou) e é a que está no banco", async () => {
    const res = await cancelarProcesso();
    expect(res.updatedAt).not.toBe(VERSAO);
    expect(Date.parse(res.updatedAt)).toBeGreaterThan(Date.parse(VERSAO));
    expect(res.updatedAt).toBe(noBanco().updated_at);
    expect(res).toEqual(await getProcesso("proc_1"));
  });

  it("não mexe em nenhum outro campo da linha", async () => {
    const antes = { ...noBanco() };
    await cancelarProcesso({ versao: VERSAO, motivo: "x" });
    const depois = noBanco();
    const mudaram = Object.keys({ ...antes, ...depois }).filter((k) => JSON.stringify(antes[k] ?? null) !== JSON.stringify(depois[k] ?? null));
    expect(mudaram.sort()).toEqual(["atualizacoes", "cancelado_em", "cancelado_por", "motivo_cancelamento", "updated_at"]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /cancelar — data em Brasília", () => {
  it("23:30 de Brasília (já 02:30 do dia seguinte em UTC) ainda é o dia de Brasília", async () => {
    vi.setSystemTime(new Date("2026-12-10T23:30:00-03:00"));
    const res = await cancelarProcesso({ versao: VERSAO, motivo: "ok" });
    expect(res.atualizacoes.at(-1)).toEqual({ data: "10/12", texto: "Processo cancelado em 10/12. Motivo: ok" });
    // O instante guardado é o real (UTC), não o dia civil.
    expect(noBanco().cancelado_em).toBe("2026-12-11T02:30:00.000Z");
  });

  it("00:30 de Brasília já é o dia novo", async () => {
    vi.setSystemTime(new Date("2026-12-11T00:30:00-03:00"));
    const res = await cancelarProcesso();
    expect(res.atualizacoes.at(-1)).toEqual({ data: "11/12", texto: "Processo cancelado em 11/12." });
  });

  it("virada do ano: 31/12 às 23:30 e 01/01 às 00:30", async () => {
    vi.setSystemTime(new Date("2026-12-31T23:30:00-03:00"));
    expect((await cancelarProcesso()).atualizacoes.at(-1)!.data).toBe("31/12");
    fake.tabelas[T] = [linha()];
    vi.setSystemTime(new Date("2027-01-01T00:30:00-03:00"));
    expect((await cancelarProcesso()).atualizacoes.at(-1)!.data).toBe("01/01");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /cancelar — pedido inválido e recusas", () => {
  it("versão ausente, vazia ou que não é texto: 400 e nada gravado", async () => {
    for (const corpo of [{}, { versao: "" }, { versao: "   " }, { versao: 5 }, { versao: null }, null, "texto", []]) {
      fake.chamadas.length = 0;
      const erro = await erroDe(cancelarProcesso(corpo));
      expect(erro.status, JSON.stringify(corpo)).toBe(400);
      expect(escritas()).toBe(0);
    }
  });

  it("versão velha: 409 e nada é gravado", async () => {
    const erro = await erroDe(cancelarProcesso({ versao: "2026-11-01T00:00:00.000000+00:00" }));
    expect(erro).toEqual({ status: 409, msg: MSG_VERSAO });
    expect(escritas()).toBe(0);
    expect(noBanco().cancelado_em ?? null).toBeNull();
  });

  it("processo que não existe: 404", async () => {
    expect(await erroDe(cancelarProcesso({ versao: VERSAO }, "nao_existe"))).toEqual({ status: 404, msg: "Processo não encontrado." });
  });

  it("sem id na rota: 400", async () => {
    expect((await erroDe(cancelarProcesso({ versao: VERSAO }, ""))).status).toBe(400);
    expect((await erroDe(reativarProcesso({ versao: VERSAO }, ""))).status).toBe(400);
  });

  it("já cancelado: 409 com a mensagem da regra — mesmo com a versão velha — e nada gravado", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(cancelarProcesso({ versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_JA_CANCELADO });
    expect(await erroDe(cancelarProcesso({ versao: "velha" }))).toEqual({ status: 409, msg: C.ERRO_JA_CANCELADO });
    expect(escritas()).toBe(0);
    expect(noBanco().motivo_cancelamento).toBe("Paciente desistiu"); // o cancelamento original não foi sobrescrito
  });

  it("Entregue não cancela: 409 (Importação e Nacional)", async () => {
    for (const compra of ["importacao", "nacional"]) {
      fake.tabelas[T] = [linha({ status: "entregue", compra })];
      fake.chamadas.length = 0;
      expect(await erroDe(cancelarProcesso()), compra).toEqual({ status: 409, msg: C.ERRO_ENTREGUE_NAO_CANCELA });
      expect(escritas()).toBe(0);
    }
  });

  it("os outros 4 status cancelam, e o status fica EXATAMENTE como estava no banco", async () => {
    for (const status of ["elaboracao_fornecedores", "em_transito", "desembaraco", "liberado"]) {
      fake.tabelas[T] = [linha({ status })];
      const res = await cancelarProcesso();
      expect(noBanco().status, status).toBe(status);
      expect(res.status, status).toBe(status);
      expect(res.cancelamento).toBeDefined();
    }
  });

  it("Importação com status legado cancela; o valor cru fica no banco e a resposta o mostra normalizado", async () => {
    for (const [legado, mostrado] of [
      ["aguardando_inicio", "elaboracao_fornecedores"],
      ["liberado_parcial", "desembaraco"],
      ["outro", "desembaraco"],
    ] as const) {
      fake.tabelas[T] = [linha({ status: legado })];
      const res = await cancelarProcesso();
      expect(noBanco().status, legado).toBe(legado);
      expect(res.status, legado).toBe(mostrado);
      expect(res.cancelamento, legado).toBeDefined();
    }
  });

  it("Nacional: cancela, fica registrado e o status guardado (ex.: Desembaraço de antes) não muda", async () => {
    fake.tabelas[T] = [nacional({ status: "desembaraco" })];
    const res = await cancelarProcesso({ versao: VERSAO, motivo: "Fornecedor sem estoque" });
    expect(noBanco()).toMatchObject({ status: "desembaraco", compra: "nacional", status_desde: STATUS_DESDE });
    expect(res.status).toBe("elaboracao_fornecedores"); // o status EFETIVO do Nacional, como a leitura de sempre
    expect(res.cancelamento).toEqual({ em: AGORA_ISO, motivo: "Fornecedor sem estoque", por: "Pessoa administrador" });
  });

  it("limite de atualizações: com 200 ou 199 linhas é 409 (sem lugar para a do cancelamento e a da reativação); com 198 passa", async () => {
    const lista = (n: number) => Array.from({ length: n }, (_, i) => ({ data: "01/01", texto: `item ${i}` }));
    expect(LIMITE_ATUALIZACOES_POR_PROCESSO).toBe(200);
    for (const n of [200, 199]) {
      fake.tabelas[T] = [linha({ atualizacoes: lista(n) })];
      fake.chamadas.length = 0;
      expect(await erroDe(cancelarProcesso()), String(n)).toEqual({
        status: 409,
        msg: "Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.",
      });
      expect(escritas()).toBe(0);
    }
    fake.tabelas[T] = [linha({ atualizacoes: lista(198) })];
    const res = await cancelarProcesso();
    expect(res.atualizacoes).toHaveLength(199);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /cancelar — corrida: um cancelamento ou edição entre a leitura e o UPDATE", () => {
  it("outro cancelamento SEM mudar a versão: a condição cancelado_em IS NULL barra (409 já cancelado) e o primeiro fica", async () => {
    fake.antes(T, "update", mexerNoBanco({ cancelado_em: "2026-12-10T17:00:00.000Z", motivo_cancelamento: "Primeiro", cancelado_por: "Outra pessoa" }));
    const erro = await erroDe(cancelarProcesso({ versao: VERSAO, motivo: "Segundo" }));
    expect(erro).toEqual({ status: 409, msg: C.ERRO_JA_CANCELADO });
    expect(noBanco()).toMatchObject({ motivo_cancelamento: "Primeiro", cancelado_por: "Outra pessoa" });
    expect(noBanco().atualizacoes).toEqual([{ data: "01/09", texto: "Antiga" }]); // nenhuma linha extra
  });

  it("virou Entregue no meio (versão igual): a condição de status barra (409 entregue)", async () => {
    fake.antes(T, "update", mexerNoBanco({ status: "entregue" }));
    expect(await erroDe(cancelarProcesso())).toEqual({ status: 409, msg: C.ERRO_ENTREGUE_NAO_CANCELA });
    expect(noBanco().cancelado_em ?? null).toBeNull();
  });

  it("outra edição no meio (a versão mudou): 409 de versão e nada é gravado", async () => {
    fake.antes(T, "update", mexerNoBanco({ updated_at: "2026-12-10T17:00:00.000000+00:00", paciente: "Alterado" }));
    expect(await erroDe(cancelarProcesso())).toEqual({ status: 409, msg: MSG_VERSAO });
    expect(noBanco()).toMatchObject({ paciente: "Alterado" });
    expect(noBanco().cancelado_em ?? null).toBeNull();
  });

  it("o processo sumiu no meio: 404", async () => {
    fake.antes(T, "update", () => {
      fake.tabelas[T] = [];
    });
    expect((await erroDe(cancelarProcesso())).status).toBe(404);
  });

  it("duas chamadas seguidas com a mesma versão: a 1ª cancela, a 2ª é 409 'já cancelado'", async () => {
    await cancelarProcesso();
    expect(await erroDe(cancelarProcesso())).toEqual({ status: 409, msg: C.ERRO_JA_CANCELADO });
    expect(noBanco().atualizacoes).toHaveLength(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /reativar", () => {
  it("normal: zera as 3 colunas JUNTAS, acrescenta 'Processo reativado' e o status não é gravado", async () => {
    fake.tabelas[T] = [cancelada({ atualizacoes: [{ data: "01/09", texto: "Antiga" }, { data: "09/12", texto: "Processo cancelado em 09/12." }] })];
    const res = await reativarProcesso();

    expect(payloads).toHaveLength(1);
    expect(chaves(payloads[0]!)).toEqual(["atualizacoes", "cancelado_em", "cancelado_por", "motivo_cancelamento", "updated_at"]); // sem status
    expect(payloads[0]).toMatchObject({ cancelado_em: null, motivo_cancelamento: null, cancelado_por: null });

    expect(noBanco()).toMatchObject({ cancelado_em: null, motivo_cancelamento: null, cancelado_por: null, status: "desembaraco", status_desde: STATUS_DESDE });
    expect(noBanco().atualizacoes).toEqual([
      { data: "01/09", texto: "Antiga" },
      { data: "09/12", texto: "Processo cancelado em 09/12." },
      { data: "10/12", texto: "Processo reativado em 10/12." },
    ]);
    expect(res.status).toBe("desembaraco");
    expect(res).not.toHaveProperty("cancelamento");
  });

  it("cancelado só com a data (sem motivo e sem 'por') também reativa e deixa tudo nulo", async () => {
    fake.tabelas[T] = [linha({ cancelado_em: "2026-12-09T12:00:00.000Z" })];
    await reativarProcesso();
    expect(noBanco()).toMatchObject({ cancelado_em: null, motivo_cancelamento: null, cancelado_por: null });
  });

  it("não cancelado: 409 e nada é gravado", async () => {
    expect(await erroDe(reativarProcesso())).toEqual({ status: 409, msg: C.ERRO_NAO_CANCELADO });
    expect(escritas()).toBe(0);
  });

  it("versão ausente: 400; versão velha: 409; id inexistente: 404 — sem gravar nada", async () => {
    fake.tabelas[T] = [cancelada()];
    expect((await erroDe(reativarProcesso({}))).status).toBe(400);
    expect((await erroDe(reativarProcesso({ versao: "" }))).status).toBe(400);
    expect(await erroDe(reativarProcesso({ versao: "2026-11-01T00:00:00.000000+00:00" }))).toEqual({ status: 409, msg: MSG_VERSAO });
    expect((await erroDe(reativarProcesso({ versao: VERSAO }, "nao_existe"))).status).toBe(404);
    expect(escritas()).toBe(0);
    expect(noBanco().cancelado_em).not.toBeNull();
  });

  it("o status volta como estava para os 5 status, os legados e o Nacional", async () => {
    for (const status of ["elaboracao_fornecedores", "em_transito", "desembaraco", "liberado", "aguardando_inicio", "liberado_parcial", "outro"]) {
      fake.tabelas[T] = [cancelada({ status })];
      const res = await reativarProcesso();
      expect(noBanco().status, status).toBe(status);
      expect(res.status, status).toBe(C.statusAoReativar({ status: status as never, compra: "importacao" }).status);
    }
    fake.tabelas[T] = [cancelada({ status: "desembaraco", compra: "nacional" })];
    const res = await reativarProcesso();
    expect(noBanco().status).toBe("desembaraco"); // o guardado não muda
    expect(res.status).toBe("elaboracao_fornecedores"); // e a tela o lê como "Em andamento"
    expect(res.compra).toBe("nacional");
  });

  it("limite: lista com 200 linhas = 409 'antes de reativar'; com 199 passa (vira 200)", async () => {
    const lista = (n: number) => Array.from({ length: n }, (_, i) => ({ data: "01/01", texto: `item ${i}` }));
    fake.tabelas[T] = [cancelada({ atualizacoes: lista(200) })];
    expect(await erroDe(reativarProcesso())).toEqual({
      status: 409,
      msg: "Este processo atingiu o limite de atualizações. Remova alguma antes de reativar.",
    });
    expect(escritas()).toBe(0);
    fake.tabelas[T] = [cancelada({ atualizacoes: lista(199) })];
    expect((await reativarProcesso()).atualizacoes).toHaveLength(200);
  });

  it("data em Brasília: 23:30 é o mesmo dia; 00:30 é o dia novo", async () => {
    fake.tabelas[T] = [cancelada()];
    vi.setSystemTime(new Date("2026-12-10T23:30:00-03:00"));
    expect((await reativarProcesso()).atualizacoes.at(-1)).toEqual({ data: "10/12", texto: "Processo reativado em 10/12." });
    fake.tabelas[T] = [cancelada()];
    vi.setSystemTime(new Date("2026-12-11T00:30:00-03:00"));
    expect((await reativarProcesso()).atualizacoes.at(-1)).toEqual({ data: "11/12", texto: "Processo reativado em 11/12." });
  });

  it("a resposta traz a versão NOVA e é a que está no banco", async () => {
    fake.tabelas[T] = [cancelada()];
    const res = await reativarProcesso();
    expect(Date.parse(res.updatedAt)).toBeGreaterThan(Date.parse(VERSAO));
    expect(res.updatedAt).toBe(noBanco().updated_at);
  });

  it("corrida: reativado por outra pessoa no meio (mesma versão) = 409 'não está cancelado', sem 2ª linha", async () => {
    fake.tabelas[T] = [cancelada()];
    fake.antes(T, "update", mexerNoBanco({ cancelado_em: null, motivo_cancelamento: null, cancelado_por: null }));
    expect(await erroDe(reativarProcesso())).toEqual({ status: 409, msg: C.ERRO_NAO_CANCELADO });
    expect(noBanco().atualizacoes).toEqual([{ data: "01/09", texto: "Antiga" }]);
  });

  it("corrida: outra edição no meio (a versão mudou) = 409 de versão, continua cancelado", async () => {
    fake.tabelas[T] = [cancelada()];
    fake.antes(T, "update", mexerNoBanco({ updated_at: "2026-12-10T17:00:00.000000+00:00" }));
    expect(await erroDe(reativarProcesso())).toEqual({ status: 409, msg: MSG_VERSAO });
    expect(noBanco().cancelado_em).not.toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("ida e volta: cancelar → reativar", () => {
  it("devolve o processo igual ao original (mesmo status, sem cancelamento), com 2 linhas a mais em Atualizações", async () => {
    const original = montarProcesso(noBanco() as never);
    const linhaOriginal = JSON.parse(JSON.stringify(noBanco()));

    const cancelado = await cancelarProcesso({ versao: VERSAO, motivo: "Teste de ida e volta" });
    expect(cancelado.cancelamento).toBeDefined();
    const reativado = await reativarProcesso({ versao: cancelado.updatedAt });

    const { atualizacoes, updatedAt, ...resto } = reativado;
    const { atualizacoes: atualizacoesOriginais, updatedAt: _versaoOriginal, ...restoOriginal } = original;
    expect(resto).toStrictEqual(restoOriginal); // sem a chave `cancelamento`, mesmo status, mesmo statusDesde
    expect(atualizacoes).toEqual([
      ...atualizacoesOriginais,
      { data: "10/12", texto: "Processo cancelado em 10/12. Motivo: Teste de ida e volta" },
      { data: "10/12", texto: "Processo reativado em 10/12." },
    ]);
    expect(updatedAt).not.toBe(VERSAO);

    // E na linha do banco: só as atualizações e a versão mudaram.
    const depois = noBanco();
    const mudaram = Object.keys({ ...linhaOriginal, ...depois }).filter(
      (k) => JSON.stringify(linhaOriginal[k] ?? null) !== JSON.stringify(depois[k] ?? null),
    );
    expect(mudaram.sort()).toEqual(["atualizacoes", "updated_at"]);
  });

  it("vale também para o Nacional e para o status legado (o valor cru volta idêntico)", async () => {
    for (const extra of [{ compra: "nacional", status: "desembaraco" }, { status: "liberado_parcial" }]) {
      fake.tabelas[T] = [linha(extra)];
      const antes = JSON.parse(JSON.stringify(noBanco()));
      const c = await cancelarProcesso();
      await reativarProcesso({ versao: c.updatedAt });
      expect(noBanco().status).toBe(antes.status);
      expect(noBanco().status_desde).toBe(STATUS_DESDE);
      expect(noBanco().cancelado_em).toBeNull();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("aviso ao consultor (simulado)", () => {
  it("cancelar avisa com a atualização nova: processo gravado, lista de ANTES e quem gravou", async () => {
    const antes = noBanco().atualizacoes;
    const res = await cancelarProcesso({ versao: VERSAO, motivo: "x" });
    expect(aviso.fn).toHaveBeenCalledTimes(1);
    expect(aviso.fn).toHaveBeenCalledWith({ processo: res, atualizacoesAntes: antes, atorId: "u_administrador" });
  });

  it("reativar avisa do mesmo jeito", async () => {
    fake.tabelas[T] = [cancelada()];
    const antes = noBanco().atualizacoes;
    const res = await reativarProcesso();
    expect(aviso.fn).toHaveBeenCalledTimes(1);
    expect(aviso.fn).toHaveBeenCalledWith({ processo: res, atualizacoesAntes: antes, atorId: "u_administrador" });
  });

  it("falha do aviso NUNCA quebra nem desfaz a gravação (cancelar e reativar)", async () => {
    aviso.fn.mockRejectedValue(new Error("notificações fora do ar"));
    const res = await cancelarProcesso();
    expect(res.cancelamento).toBeDefined();
    expect(noBanco().cancelado_em).toBe(AGORA_ISO);

    const volta = await reativarProcesso({ versao: res.updatedAt });
    expect(volta).not.toHaveProperty("cancelamento");
    expect(noBanco().cancelado_em).toBeNull();
  });

  it("recusado (409/400/403): ninguém é avisado", async () => {
    await erroDe(cancelarProcesso({ versao: "velha" }));
    await erroDe(cancelarProcesso({ versao: VERSAO, motivo: "a".repeat(301) }));
    await erroDe(cancelarComo(conta("consultor"), { versao: VERSAO }));
    expect(aviso.fn).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("permissões — /cancelar e /reativar", () => {
  const ROTAS = [
    { nome: "cancelar", caminho: "/api/processos/proc_1/cancelar", chamar: cancelarComo, preparar: () => (fake.tabelas[T] = [linha()]) },
    { nome: "reativar", caminho: "/api/processos/proc_1/reativar", chamar: reativarComo, preparar: () => (fake.tabelas[T] = [cancelada()]) },
  ];
  // [quem, usuário, pode]
  const QUADRO: Array<[string, AuthUser | null, boolean]> = [
    ["administrador", conta("administrador"), true],
    ["operacional", conta("operacional"), true],
    ["sócio", conta("socio"), true],
    ["operacional com processos = editar", conta("operacional", { permissoes: mapa("editar") }), true],
    ["consultor (no próprio processo, Dani)", conta("consultor"), false],
    ["consultor (em processo alheio, Beto)", conta("consultor", { consultorNome: "Beto" }), false],
    ["conta só-leitura (operacional, processos = ver)", conta("operacional", { permissoes: mapa("ver") }), false],
    ["conta só-leitura (sócio, processos = ver)", conta("socio", { permissoes: mapa("ver") }), false],
    ["sócio com processos = nenhum", conta("socio", { permissoes: mapa("nenhum") }), false],
    ["operacional com processos = nenhum", conta("operacional", { permissoes: mapa("nenhum") }), false],
    ["sócio com mapa SEM a chave processos (fail-closed)", conta("socio", { permissoes: { pagamentos: "editar" } }), false],
  ];

  for (const rota of ROTAS) {
    for (const [quem, user, pode] of QUADRO) {
      it(`${rota.nome}: ${quem} → ${pode ? "grava" : "403 e nada gravado"}`, async () => {
        rota.preparar();
        fake.chamadas.length = 0;
        const chamada = rota.chamar(user, { versao: VERSAO });
        if (pode) {
          await chamada;
          expect(escritas()).toBe(1);
        } else {
          expect((await erroDe(chamada)).status).toBe(403);
          expect(escritas()).toBe(0);
        }
        // A primeira camada (o middleware) decide igual.
        const decisao = autorizarApi(user, rota.caminho, "POST");
        expect(decisao.permitido, `middleware: ${quem}`).toBe(pode);
        if (!pode) expect(decisao).toMatchObject({ status: 403 });
      });
    }

    it(`${rota.nome}: sem login → 401 (no handler e no middleware)`, async () => {
      rota.preparar();
      expect((await erroDe(rota.chamar(null, { versao: VERSAO }))).status).toBe(401);
      expect(autorizarApi(null, rota.caminho, "POST")).toMatchObject({ permitido: false, status: 401 });
      expect(escritas()).toBe(0);
    });

    it(`${rota.nome}: consultor recebe 403 ANTES de qualquer leitura (nem confirma se o processo existe)`, async () => {
      rota.preparar();
      fake.chamadas.length = 0;
      expect((await erroDe(rota.chamar(conta("consultor"), { versao: VERSAO }, "nao_existe"))).status).toBe(403);
      expect(fake.chamadas).toHaveLength(0);
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("limite da lista (regras puras)", () => {
  it("cancelar exige lugar para 2 linhas; reativar, para 1", () => {
    expect(C.maximoDeAtualizacoesParaCancelar(200)).toBe(198);
    expect(C.erroSemEspacoParaCancelar(198, 200)).toBeNull();
    expect(C.erroSemEspacoParaCancelar(199, 200)).not.toBeNull();
    expect(C.erroSemEspacoParaCancelar(200, 200)).not.toBeNull();
    expect(C.erroSemEspacoParaReativar(199, 200)).toBeNull();
    expect(C.erroSemEspacoParaReativar(200, 200)).not.toBeNull();
  });

  it("depois de cancelar com o máximo permitido (198), reativar SEMPRE cabe (nunca trava o processo)", async () => {
    const lista = Array.from({ length: 198 }, (_, i) => ({ data: "01/01", texto: `item ${i}` }));
    fake.tabelas[T] = [linha({ atualizacoes: lista })];
    const c = await cancelarProcesso();
    const r = await reativarProcesso({ versao: c.updatedAt });
    expect(r.atualizacoes).toHaveLength(200);
  });
});
