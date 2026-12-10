import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calcularAvisosChegada } from "../../app/utils/avisosChegada";
import { calcularAvisosPrazoAnvisa } from "../../app/utils/avisosPrazoAnvisa";
import { calcularNotificacoesFornecedor } from "../../app/utils/prazoFornecedor";
import { calcularNotificacoesMandado } from "../../app/utils/prazoMandado";
import { filtrarPorCotacao } from "../../app/utils/processoListas";
import type { AuthUser } from "../../shared/types/auth";
import type { Processo } from "../../shared/types/processo";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { gatilhoStatusDesde } from "./helpers/gatilhoStatusDesde";

// O CICLO REAL das rotas: o alerta dispara, a rota /cancelar o apaga, a rota /reativar o devolve. Complementa o contrato puro
// (processoCanceladoAlertas.spec.ts) provando que "reativado" funciona de verdade no servidor (a rota zera as colunas do cancelamento),
// não só com colunas nulas montadas à mão. Handlers e processosStore REAIS; Supabase em memória. Dados fictícios (TESTE).

const h = vi.hoisted(() => ({ body: {} as unknown, id: "proc_1" as string | undefined }));
const fake = new FakeSupabase();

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

const { default: cancelar } = await import("../../server/api/processos/[id]/cancelar.post");
const { default: reativar } = await import("../../server/api/processos/[id]/reativar.post");
const { getProcesso } = await import("../../server/utils/processosStore");

const T = "follow_up";
const AGORA = new Date("2026-12-10T15:00:00-03:00");
const ADMIN: AuthUser = { id: "u_adm", email: "adm@x.com", role: "administrador", nome: "Admin", isAdmin: true };
const ADMIN_SINO = { role: "administrador" as const, nome: "Admin" };

function linha(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "proc_1",
    paciente: "TESTE Fulano",
    numero_remessa: 1,
    pasta: "2026 - 1",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavel_operacional: "Bruno",
    status: "em_transito",
    status_outro: null,
    medicamentos: [],
    pendencias: [],
    atualizacoes: [],
    compra: "importacao",
    created_at: "2026-11-01T00:00:00.000000+00:00",
    status_desde: "2026-11-02T08:00:00.000Z",
    updated_at: "2026-11-05T10:00:00.123456+00:00",
    ...extra,
  };
}

const ALERTAS: Array<{ nome: string; colunas: Record<string, unknown>; dispara: (p: Processo) => boolean }> = [
  {
    nome: "Chegou?",
    colunas: { status: "em_transito", data_chegada_brasil: "05/12" },
    dispara: (p) => calcularAvisosChegada([p], ADMIN_SINO, AGORA).length > 0,
  },
  {
    nome: "Mandado",
    colunas: { status: "desembaraco", registro_lpco: "01/12" },
    dispara: (p) => calcularNotificacoesMandado([p], AGORA).length > 0,
  },
  {
    nome: "Prazo do fornecedor",
    colunas: { status: "elaboracao_fornecedores", fornecedor: "Poros - Turquia", data_compra_po: "01/12" },
    dispara: (p) => calcularNotificacoesFornecedor([p], AGORA).length > 0,
  },
  {
    nome: "Prazo da ANVISA",
    colunas: { status: "desembaraco", prazo_anvisa: "2026-12-04" },
    dispara: (p) => calcularAvisosPrazoAnvisa([p], ADMIN_SINO, AGORA).length > 0,
  },
  {
    nome: "Cotações ASD",
    colunas: { status: "em_transito", modal_envio: "Aéreo" },
    dispara: (p) => filtrarPorCotacao([p], "asd").length > 0,
  },
];

async function chamar(handler: unknown, body: unknown): Promise<Processo> {
  h.body = JSON.parse(JSON.stringify(body));
  h.id = "proc_1";
  return (await (handler as (e: never) => Promise<unknown>)({ context: { user: ADMIN } } as never)) as Processo;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  fake.gatilho(T, gatilhoStatusDesde);
});

afterEach(() => {
  fake.gatilho(T, null);
  vi.useRealTimers();
});

describe.each(ALERTAS)("ciclo pelas rotas: $nome", (alerta) => {
  it("dispara; /cancelar apaga o alerta; /reativar devolve o alerta", async () => {
    fake.tabelas[T] = [linha(alerta.colunas)];

    const antes = (await getProcesso("proc_1"))!;
    expect(alerta.dispara(antes)).toBe(true);

    const cancelado = await chamar(cancelar, { versao: antes.updatedAt, motivo: "Paciente desistiu" });
    expect(cancelado.cancelamento?.em).toBeTruthy();
    expect(alerta.dispara((await getProcesso("proc_1"))!)).toBe(false);

    const reativado = await chamar(reativar, { versao: cancelado.updatedAt });
    expect(reativado.cancelamento).toBeUndefined();
    const depois = (await getProcesso("proc_1"))!;
    expect(depois.cancelamento).toBeUndefined();
    expect(alerta.dispara(depois)).toBe(true);
  });
});
