import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { gatilhoStatusDesde } from "./helpers/gatilhoStatusDesde";
import { semearConsultores } from "./helpers/consultoresFixtures";

// Contrato do CÓDIGO nos 409 (Etapa 6): a tela precisa distinguir "processo cancelado" e "versão desatualizada" de qualquer outra recusa 409
// para mostrar a mensagem certa. O servidor manda `data.code` no corpo do erro (createError({ data })) e NADA mais muda: nem o status HTTP
// nem as mensagens (conferidas aqui também). Handlers REAIS; só h3, o Supabase (em memória) e o aviso são simulados. Dados fictícios (TESTE).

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
const { default: chegada } = await import("../../server/api/processos/[id]/chegada.post");
const { default: anvisaCiente } = await import("../../server/api/processos/[id]/anvisa-ciente.post");
const { default: cancelar } = await import("../../server/api/processos/[id]/cancelar.post");
const { default: reativar } = await import("../../server/api/processos/[id]/reativar.post");
const { exigirProcessoNaoCancelado, exigirProcessoNaoCanceladoAgora } = await import("../../server/utils/processoDocumentosAcesso");
const { LIMITE_ATUALIZACOES_POR_PROCESSO } = await import("../../shared/constants/processos");
const C = await import("../../shared/utils/cancelamento");

const T = "follow_up";
const VERSAO = "2026-11-05T10:00:00.123456+00:00";
const AGORA = new Date("2026-12-10T10:00:00-03:00");
const CANCELADO = { cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "Paciente desistiu", cancelado_por: "Cris" };

function linha(extra: Record<string, unknown> = {}): Record<string, unknown> {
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
    atualizacoes: [{ data: "01/09", texto: "Antiga" }],
    data_chegada_brasil: "06/11",
    prazo_anvisa: "2026-12-20",
    compra: "importacao",
    created_at: "2026-11-01T00:00:00.000000+00:00",
    status_desde: "2026-11-02T08:00:00.000Z",
    updated_at: VERSAO,
    ...extra,
  };
}
const cancelada = (extra: Record<string, unknown> = {}) => linha({ ...CANCELADO, ...extra });

const admin: AuthUser = { id: "u_adm", email: "adm@x.com", role: "administrador", nome: "Pessoa adm", isAdmin: true };

type Handler = (e: never) => Promise<unknown>;
async function chamar(handler: Handler, body: unknown, user: AuthUser | null = admin) {
  h.body = JSON.parse(JSON.stringify(body ?? null));
  h.id = "proc_1";
  return (await handler({ context: { user } } as never)) as Record<string, any>;
}
interface ErroHttp {
  status: number;
  msg: string;
  data: unknown;
}
async function erroDe(promessa: Promise<unknown>): Promise<ErroHttp> {
  try {
    await promessa;
  } catch (e) {
    const err = e as { statusCode?: number; statusMessage?: string; data?: unknown };
    return { status: err.statusCode ?? 0, msg: err.statusMessage ?? "", data: err.data };
  }
  throw new Error("esperava um erro HTTP, mas a chamada passou");
}
const CODIGO_CANCELADO = { code: "PROCESSO_CANCELADO" };
const CODIGO_VERSAO = { code: "VERSAO_DESATUALIZADA" };
const MSG_VERSAO = "Este processo foi alterado por outra pessoa. Recarregue e tente de novo.";
const noBanco = () => fake.linhas(T).find((r) => r.id === "proc_1")!;
const cancelarNoMeio = () => Object.assign(noBanco(), CANCELADO);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  fake.tabelas[T] = [linha()];
  fake.tabelas.follow_up_documentos = [];
  fake.gatilho(T, gatilhoStatusDesde);
  fake.chamadas.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  // Gancho que não chegou a disparar não pode vazar para o teste seguinte.
  while (fake.tirarGancho(T, "update")) {
    // só esvazia
  }
  fake.gatilho(T, null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("o código dos nomes", () => {
  it("as duas constantes têm o valor combinado com a tela", () => {
    expect(C.CODIGO_PROCESSO_CANCELADO).toBe("PROCESSO_CANCELADO");
    expect(C.CODIGO_VERSAO_DESATUALIZADA).toBe("VERSAO_DESATUALIZADA");
  });
});

describe("409 de processo CANCELADO: status 409, mensagem de sempre e data.code = PROCESSO_CANCELADO", () => {
  it("POST /mover", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(mover as never, { status: "liberado", versao: VERSAO }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_MOVER,
      data: CODIGO_CANCELADO,
    });
  });

  it("POST /mover: cancelado entre a leitura e o UPDATE (a condição do UPDATE) também leva o código", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(mover as never, { status: "liberado", versao: VERSAO }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_MOVER,
      data: CODIGO_CANCELADO,
    });
  });

  it("PATCH sem versão (edição direta)", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(patchHandler as never, { paciente: "Novo nome" }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_EDITAR,
      data: CODIGO_CANCELADO,
    });
  });

  it("PATCH com versão (formulário e atualizações)", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(patchHandler as never, { pendencias: ["x"], versao: VERSAO }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_EDITAR,
      data: CODIGO_CANCELADO,
    });
  });

  it("PATCH com versão: cancelado entre a leitura e o UPDATE", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(patchHandler as never, { pendencias: ["x"], versao: VERSAO }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_EDITAR,
      data: CODIGO_CANCELADO,
    });
  });

  it("PATCH sem versão: cancelado entre a leitura e o UPDATE", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(patchHandler as never, { paciente: "Novo nome" }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_EDITAR,
      data: CODIGO_CANCELADO,
    });
  });

  it("PATCH virando Entregue, com a leitura da linha: cancelado entre a leitura e o UPDATE", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    const corpo = { status: "entregue", parcial: true, datas: { dataEntrega: "2026-12-01" } };
    expect(await erroDe(chamar(patchHandler as never, corpo))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_EDITAR, data: CODIGO_CANCELADO });
  });

  it("POST /chegada", async () => {
    fake.tabelas[T] = [cancelada()];
    const operacional: AuthUser = { id: "u_op", email: "b@x.com", role: "operacional", nome: "Bruno Alves", isAdmin: false };
    expect(await erroDe(chamar(chegada as never, { chegou: true }, operacional))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_RESPONDER,
      data: CODIGO_CANCELADO,
    });
  });

  it("POST /anvisa-ciente", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(anvisaCiente as never, { prazo: "2026-12-20" }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_CIENCIA,
      data: CODIGO_CANCELADO,
    });
  });

  it("documentos (enviar e apagar): a guarda dos três endpoints leva o código, com a mensagem de cada um", async () => {
    const processo = { cancelamento: { em: "2026-12-09T12:00:00.000Z" } };
    for (const mensagem of [C.ERRO_CANCELADO_ENVIAR_DOCUMENTO, C.ERRO_CANCELADO_APAGAR_DOCUMENTO]) {
      const erro = ((): { statusCode?: number; statusMessage?: string; data?: unknown } | null => {
        try {
          exigirProcessoNaoCancelado(processo, mensagem);
          return null;
        } catch (e) {
          return e as { statusCode?: number; statusMessage?: string; data?: unknown };
        }
      })();
      expect(erro?.statusCode).toBe(409);
      expect(erro?.statusMessage).toBe(mensagem);
      expect(erro?.data).toEqual(CODIGO_CANCELADO);
    }
  });

  it("documentos: a guarda com leitura nova (antes de gravar) também leva o código", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(exigirProcessoNaoCanceladoAgora("proc_1", C.ERRO_CANCELADO_ENVIAR_DOCUMENTO))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_ENVIAR_DOCUMENTO,
      data: CODIGO_CANCELADO,
    });
  });

  it("processo NÃO cancelado: nenhuma guarda dispara (sem erro)", async () => {
    expect(() => exigirProcessoNaoCancelado({ cancelamento: undefined }, C.ERRO_CANCELADO_ENVIAR_DOCUMENTO)).not.toThrow();
    await expect(exigirProcessoNaoCanceladoAgora("proc_1", C.ERRO_CANCELADO_ENVIAR_DOCUMENTO)).resolves.toBeUndefined();
  });
});

describe("409 de VERSÃO desatualizada (cancelar e reativar): data.code = VERSAO_DESATUALIZADA, mensagem de sempre", () => {
  it("POST /cancelar com versão velha", async () => {
    expect(await erroDe(chamar(cancelar as never, { versao: "2026-11-01T00:00:00.000000+00:00" }))).toEqual({
      status: 409,
      msg: MSG_VERSAO,
      data: CODIGO_VERSAO,
    });
  });

  it("POST /reativar com versão velha", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(reativar as never, { versao: "2026-11-01T00:00:00.000000+00:00" }))).toEqual({
      status: 409,
      msg: MSG_VERSAO,
      data: CODIGO_VERSAO,
    });
  });

  it("POST /cancelar: a versão muda entre a leitura e o UPDATE (a condição do UPDATE) também leva o código de versão", async () => {
    fake.antes(T, "update", () => {
      noBanco().updated_at = "2026-11-06T00:00:00.000000+00:00";
    });
    expect(await erroDe(chamar(cancelar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: MSG_VERSAO, data: CODIGO_VERSAO });
  });

  it("POST /reativar: a versão muda entre a leitura e o UPDATE também leva o código de versão", async () => {
    fake.tabelas[T] = [cancelada()];
    fake.antes(T, "update", () => {
      noBanco().updated_at = "2026-11-06T00:00:00.000000+00:00";
    });
    expect(await erroDe(chamar(reativar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: MSG_VERSAO, data: CODIGO_VERSAO });
  });
});

describe("os OUTROS 409 de cancelar e reativar (regra e limite) não levam código: a tela mostra a mensagem do servidor", () => {
  it("cancelar um processo já cancelado", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(cancelar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_JA_CANCELADO, data: undefined });
  });

  it("cancelar um Entregue", async () => {
    fake.tabelas[T] = [linha({ status: "entregue" })];
    expect(await erroDe(chamar(cancelar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_ENTREGUE_NAO_CANCELA, data: undefined });
  });

  it("reativar um processo que não está cancelado", async () => {
    expect(await erroDe(chamar(reativar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_NAO_CANCELADO, data: undefined });
  });

  it("cancelar com a lista de atualizações cheia (199 linhas)", async () => {
    fake.tabelas[T] = [linha({ atualizacoes: Array.from({ length: LIMITE_ATUALIZACOES_POR_PROCESSO - 1 }, (_, i) => ({ data: "01/09", texto: `L${i}` })) })];
    const erro = await erroDe(chamar(cancelar as never, { versao: VERSAO }));
    expect(erro.status).toBe(409);
    expect(erro.msg).toBe("Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.");
    expect(erro.data).toBeUndefined();
  });

  it("reativar com a lista de atualizações cheia (200 linhas)", async () => {
    fake.tabelas[T] = [cancelada({ atualizacoes: Array.from({ length: LIMITE_ATUALIZACOES_POR_PROCESSO }, (_, i) => ({ data: "01/09", texto: `L${i}` })) })];
    const erro = await erroDe(chamar(reativar as never, { versao: VERSAO }));
    expect(erro.status).toBe(409);
    expect(erro.msg).toBe("Este processo atingiu o limite de atualizações. Remova alguma antes de reativar.");
    expect(erro.data).toBeUndefined();
  });

  // A regra também recusa NA HORA do UPDATE (outra pessoa mudou o processo entre a leitura e a gravação): a regra vem antes da versão,
  // então a mensagem é a da regra e NÃO leva o código de versão (a tela não pode tratar isso como "alterado por outra pessoa").
  it("cancelar: outra pessoa cancelou entre a leitura e o UPDATE → mensagem da regra, sem código (mesmo com a versão também mudada)", async () => {
    fake.antes(T, "update", () => {
      Object.assign(noBanco(), CANCELADO, { updated_at: "2026-11-06T00:00:00.000000+00:00" });
    });
    expect(await erroDe(chamar(cancelar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_JA_CANCELADO, data: undefined });
  });

  it("cancelar: o processo virou Entregue entre a leitura e o UPDATE → mensagem da regra, sem código", async () => {
    fake.antes(T, "update", () => {
      Object.assign(noBanco(), { status: "entregue", updated_at: "2026-11-06T00:00:00.000000+00:00" });
    });
    expect(await erroDe(chamar(cancelar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_ENTREGUE_NAO_CANCELA, data: undefined });
  });

  it("reativar: outra pessoa reativou entre a leitura e o UPDATE → mensagem da regra, sem código", async () => {
    fake.tabelas[T] = [cancelada()];
    fake.antes(T, "update", () => {
      Object.assign(noBanco(), { cancelado_em: null, motivo_cancelamento: null, cancelado_por: null, updated_at: "2026-11-06T00:00:00.000000+00:00" });
    });
    expect(await erroDe(chamar(reativar as never, { versao: VERSAO }))).toEqual({ status: 409, msg: C.ERRO_NAO_CANCELADO, data: undefined });
  });

  it("400 do motivo longo: sem código (é 400, não 409) e a mensagem da regra", async () => {
    const erro = await erroDe(chamar(cancelar as never, { versao: VERSAO, motivo: "a".repeat(301) }));
    expect(erro.status).toBe(400);
    expect(erro.msg).toBe(C.ERRO_MOTIVO_LONGO);
    expect(erro.data).toBeUndefined();
  });
});

describe("o conflito de versão dos outros endpoints continua SEM código (a tela de hoje trata qualquer 409 deles como conflito)", () => {
  it("POST /mover com versão velha: 409, mensagem de sempre e nenhum código", async () => {
    const erro = await erroDe(chamar(mover as never, { status: "liberado", versao: "2026-11-01T00:00:00.000000+00:00" }));
    expect(erro).toEqual({ status: 409, msg: MSG_VERSAO, data: undefined });
  });

  it("PATCH com versão velha: 409 e nenhum código", async () => {
    const erro = await erroDe(chamar(patchHandler as never, { pendencias: ["x"], versao: "2026-11-01T00:00:00.000000+00:00" }));
    expect(erro.status).toBe(409);
    expect(erro.data).toBeUndefined();
  });
});
