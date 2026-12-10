import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import { FakeSupabase } from "./helpers/fakeSupabase";

// Aviso ao CONSULTOR (sino) ao cancelar e ao reativar: não há tipo novo de notificação — é a "Nova atualização" de sempre, com o texto da
// linha acrescentada à lista de Atualizações. Handlers, stores e o fan-out são os REAIS; só h3 (readBody/getRouterParam) e o Supabase
// (processos em memória + contas + INSERT de notificacoes) são simulados. Uma falha do aviso (contas ou INSERT) nunca quebra a gravação.
// Nada aqui chega ao Supabase de verdade. Dados fictícios (TESTE).

const h = vi.hoisted(() => ({
  body: {} as unknown,
  id: "proc_1" as string | undefined,
  contas: [] as unknown[],
  inserts: [] as Array<Array<Record<string, unknown>>>,
  falhaNoInsert: null as { message: string } | null,
  falhaNoListUsers: false,
}));
const fake = new FakeSupabase();

vi.mock("h3", async (importOriginal) => {
  const real = await importOriginal<typeof import("h3")>();
  return { ...real, readBody: vi.fn(async () => h.body), getRouterParam: vi.fn(() => h.id) };
});
vi.mock("../../server/utils/supabaseServerClient", () => ({
  createSupabaseAdminClient: () => ({
    auth: {
      admin: {
        listUsers: async () =>
          h.falhaNoListUsers
            ? { data: null, error: { message: "auth fora do ar" } }
            : { data: { users: h.contas, nextPage: null }, error: null },
      },
    },
    from: (tabela: string) =>
      tabela === "notificacoes"
        ? {
            insert: async (rows: Array<Record<string, unknown>>) => {
              if (h.falhaNoInsert) return { error: h.falhaNoInsert };
              h.inserts.push(rows);
              return { error: null };
            },
          }
        : fake.from(tabela),
  }),
}));

const { default: cancelar } = await import("../../server/api/processos/[id]/cancelar.post");
const { default: reativar } = await import("../../server/api/processos/[id]/reativar.post");

const T = "follow_up";
const VERSAO = "2026-11-05T10:00:00.123456+00:00";
const AGORA = new Date("2026-12-10T14:00:00-03:00");

const linha = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "proc_1",
  paciente: "Fulano de Tal",
  numero_remessa: 1,
  pasta: "2026 - 10",
  empresa: "FARMAURORA",
  consultor: "Dani",
  responsavel_operacional: "Bruno",
  status: "desembaraco",
  medicamentos: [],
  pendencias: [],
  atualizacoes: [{ data: "01/09", texto: "Antiga" }],
  created_at: "2026-01-01T00:00:00.000000+00:00",
  updated_at: VERSAO,
  ...extra,
});
const conta = (id: string, role: string, consultorNome?: string) => ({
  id,
  email: `${id}@farmaurora.com.br`,
  app_metadata: { role, ...(consultorNome ? { consultorNome } : {}) },
  created_at: "2026-01-01T00:00:00Z",
});
const usuario = (id: string, role: AuthUser["role"], nome: string, consultorNome?: string): AuthUser => ({
  id,
  email: `${id}@farmaurora.com.br`,
  role,
  nome,
  consultorNome,
  isAdmin: role === "administrador",
});
const admin = usuario("adm-1", "administrador", "Admin");

async function chamar(handler: (e: never) => Promise<unknown>, user: AuthUser, body: unknown) {
  h.body = JSON.parse(JSON.stringify(body));
  return (await handler({ context: { user } } as never)) as Record<string, any>;
}
const mensagens = () => h.inserts.flat().map((l) => l.mensagem);
const noBanco = () => fake.linhas(T).find((r) => r.id === "proc_1")!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  h.id = "proc_1";
  h.inserts = [];
  h.falhaNoInsert = null;
  h.falhaNoListUsers = false;
  h.contas = [conta("cons-dani", "consultor", "Dani"), conta("cons-flavia", "consultor", "Flávia"), conta("adm-1", "administrador"), conta("op-bruno", "operacional")];
  fake.tabelas[T] = [linha()];
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("cancelar avisa o consultor do processo", () => {
  it("grava UMA notificação 'Nova atualização' para a conta do consultor do processo (e só ela)", async () => {
    await chamar(cancelar as never, admin, { versao: VERSAO, motivo: "Paciente desistiu" });
    expect(h.inserts.flat()).toHaveLength(1);
    expect(h.inserts.flat()[0]).toMatchObject({
      destinatario_id: "cons-dani",
      tipo: "atualizacao_nova",
      recado_id: null,
      processo_id: "proc_1",
      mensagem: "Nova atualização · Fulano de Tal (2026 - 10): Processo cancelado em 10/12. Motivo: Paciente desistiu",
      lida: false,
    });
  });

  it("sem motivo: a mensagem é só 'Processo cancelado em DD/MM.'", async () => {
    await chamar(cancelar as never, admin, { versao: VERSAO });
    expect(mensagens()).toEqual(["Nova atualização · Fulano de Tal (2026 - 10): Processo cancelado em 10/12."]);
  });

  it("motivo comprido: o aviso é cortado em 140 caracteres (a atualização guarda o texto inteiro)", async () => {
    await chamar(cancelar as never, admin, { versao: VERSAO, motivo: "x".repeat(300) });
    const texto = String(mensagens()[0]).split("): ")[1]!;
    expect(texto.length).toBeLessThanOrEqual(141);
    expect(texto.endsWith("…")).toBe(true);
    expect((noBanco().atualizacoes as Array<{ texto: string }>).at(-1)!.texto).toContain("x".repeat(300));
  });

  it("só a conta do consultor do processo é avisada (a de quem cancelou, o operacional, não)", async () => {
    h.contas = [conta("op-bruno", "operacional"), conta("cons-dani", "consultor", "Dani")];
    await chamar(cancelar as never, usuario("op-bruno", "operacional", "Bruno Alves"), { versao: VERSAO });
    expect(h.inserts.flat().map((l) => l.destinatario_id)).toEqual(["cons-dani"]);
  });

  it("processo sem conta de consultor: nenhuma notificação e a gravação segue", async () => {
    h.contas = [conta("adm-1", "administrador")];
    await chamar(cancelar as never, admin, { versao: VERSAO });
    expect(h.inserts).toHaveLength(0);
    expect(noBanco().cancelado_em).not.toBeNull();
  });

  it("falha ao ler as contas OU ao gravar a notificação: o cancelamento é gravado e a resposta é 200", async () => {
    h.falhaNoListUsers = true;
    const a = await chamar(cancelar as never, admin, { versao: VERSAO });
    expect(a.cancelamento).toBeDefined();
    expect(noBanco().cancelado_em).not.toBeNull();

    fake.tabelas[T] = [linha()];
    h.falhaNoListUsers = false;
    h.falhaNoInsert = { message: "insert falhou" };
    const b = await chamar(cancelar as never, admin, { versao: VERSAO });
    expect(b.cancelamento).toBeDefined();
    expect(noBanco().cancelado_em).not.toBeNull();
    expect(h.inserts).toHaveLength(0);
  });

  it("recusado (já cancelado, versão velha, motivo longo): nenhuma notificação", async () => {
    fake.tabelas[T] = [linha({ cancelado_em: "2026-12-09T12:00:00.000Z" })];
    for (const corpo of [{ versao: VERSAO }, { versao: "velha" }, { versao: VERSAO, motivo: "a".repeat(301) }]) {
      await chamar(cancelar as never, admin, corpo).catch(() => undefined);
    }
    expect(h.inserts).toHaveLength(0);
  });
});

describe("reativar avisa o consultor do processo", () => {
  it("grava a notificação 'Processo reativado em DD/MM.'", async () => {
    fake.tabelas[T] = [linha({ cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "x", cancelado_por: "Cris" })];
    await chamar(reativar as never, admin, { versao: VERSAO });
    expect(mensagens()).toEqual(["Nova atualização · Fulano de Tal (2026 - 10): Processo reativado em 10/12."]);
    expect(h.inserts.flat()[0]).toMatchObject({ destinatario_id: "cons-dani", tipo: "atualizacao_nova" });
  });

  it("falha do aviso não desfaz a reativação", async () => {
    fake.tabelas[T] = [linha({ cancelado_em: "2026-12-09T12:00:00.000Z" })];
    h.falhaNoInsert = { message: "insert falhou" };
    const res = await chamar(reativar as never, admin, { versao: VERSAO });
    expect(res).not.toHaveProperty("cancelamento");
    expect(noBanco().cancelado_em).toBeNull();
  });
});
