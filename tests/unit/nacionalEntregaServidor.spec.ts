import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import { semearConsultores } from "./helpers/consultoresFixtures";
import { FakeSupabase } from "./helpers/fakeSupabase";

// Compra Nacional no servidor, regra do Entregue: o Nacional é "sem Envio" (envioEfetivo) mesmo com um Envio de Importação
// guardado no banco. Então NUNCA ganha o DIR padrão e o Pagamento da transportadora vale pelo nome (AJC/Doctor), como numa
// Importação sem Envio. A Importação com os MESMOS dados segue igual (o 400 e o DIR padrão). Handlers e processosStore REAIS;
// só h3, o Supabase (em memória) e o aviso ao consultor são simulados. "Hoje" = 12/11/2026 (Brasília).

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
const { ERRO_DIR_SEM_COURIER, ERRO_PAGAMENTO_SEM_TRANSPORTADORA, erroCombinacaoEntrega } = await import(
  "../../server/utils/processoValidation"
);
const { padroesAoEntregar, controlesAplicaveis } = await import("../../shared/utils/entregaPadroes");

const T = "follow_up";
const VERSAO = "2026-11-05T10:00:00.123456+00:00";
const AGORA = new Date("2026-11-12T10:00:00-03:00");
const FORMAL = "Courier Formal";
const SIMPLES = "Courier Simples";
const AIR = "Air Cargo";

function linha(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "proc_1",
    paciente: "TESTE Fulano",
    numero_remessa: 1,
    pasta: "2026 - 1",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavel_operacional: "Bruno",
    status: "elaboracao_fornecedores",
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
const updates = () => fake.chamadas.filter((c) => c.tabela === T && c.op === "update").length;
const entregarPeloMover = () => moverPara({ status: "entregue", versao: VERSAO, dataEntrega: "2026-11-10" });
// O que o formulário (Etapa 4) manda ao marcar Entregue: o status, a data e o pagamento; nada de Envio nem DIR.
const entregarPeloFormulario = (extra: Record<string, unknown> = {}) =>
  patch({ status: "entregue", datas: { dataEntrega: "2026-11-10" }, versao: VERSAO, parcial: true, ...extra });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  fake.tabelas[T] = [nacional()];
  fake.chamadas.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("regras puras: o Nacional é 'sem Envio' (envioEfetivo)", () => {
  it("controlesAplicaveis: Nacional com Courier guardado nunca tem DIR; o pagamento vale pelo nome", () => {
    for (const modalEnvio of [SIMPLES, FORMAL, AIR, undefined]) {
      expect(controlesAplicaveis({ compra: "nacional", modalEnvio, transportadoraNacional: { nome: "AJC" } }), String(modalEnvio)).toEqual({
        pagamentoTransportadora: "AJC",
        dir: null,
      });
    }
    // Importação com os mesmos dados: o de sempre (Simples esconde a transportadora e tem DIR; Formal tem os dois).
    expect(controlesAplicaveis({ compra: "importacao", modalEnvio: SIMPLES, transportadoraNacional: { nome: "AJC" } })).toEqual({
      pagamentoTransportadora: null,
      dir: "simples",
    });
    expect(controlesAplicaveis({ modalEnvio: FORMAL, transportadoraNacional: { nome: "Doctor" } })).toEqual({
      pagamentoTransportadora: "Doctor",
      dir: "formal",
    });
  });

  it("padroesAoEntregar: Nacional com Courier Simples/Formal guardado não ganha DIR; a Importação ganha", () => {
    expect(padroesAoEntregar({ compra: "nacional", modalEnvio: SIMPLES, transportadoraNacional: { nome: "AJC" } })).toEqual({
      pagamentoTransportadora: "pendente",
    });
    expect(padroesAoEntregar({ compra: "nacional", modalEnvio: FORMAL })).toEqual({});
    expect(padroesAoEntregar({ compra: "importacao", modalEnvio: SIMPLES })).toEqual({ dirProtocolo: "pegar_dir_protocolo" });
    expect(padroesAoEntregar({ modalEnvio: FORMAL })).toEqual({ dirProtocolo: "pegar_dir" });
  });

  it("erroCombinacaoEntrega: a compra do corpo vence a gravada; Nacional + AJC passa mesmo com Courier Simples guardado", () => {
    const gravado = { modalEnvio: SIMPLES, transportadoraNome: "AJC" };
    expect(erroCombinacaoEntrega({ pagamentoTransportadora: "pago" }, { ...gravado, compra: "nacional" })).toBeNull();
    expect(erroCombinacaoEntrega({ pagamentoTransportadora: "pago" }, { ...gravado, compra: "importacao" })).toBe(
      ERRO_PAGAMENTO_SEM_TRANSPORTADORA,
    );
    // Troca a compra no mesmo pedido: vale a do corpo.
    expect(erroCombinacaoEntrega({ compra: "nacional", pagamentoTransportadora: "pago" }, { ...gravado, compra: "importacao" })).toBeNull();
    expect(erroCombinacaoEntrega({ compra: "importacao", pagamentoTransportadora: "pago" }, { ...gravado, compra: "nacional" })).toBe(
      ERRO_PAGAMENTO_SEM_TRANSPORTADORA,
    );
    // Um Envio no corpo (aba antiga) também não vale para o Nacional.
    expect(erroCombinacaoEntrega({ compra: "nacional", modalEnvio: SIMPLES, pagamentoTransportadora: "pago", transportadoraNacional: { nome: "Doctor" } }, null)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("/mover para Entregue: Nacional sem DIR, pagamento pelo nome", () => {
  it("Nacional com Courier Simples guardado + AJC: pagamento 'pendente' e SEM o DIR padrão", async () => {
    fake.tabelas[T] = [nacional({ modal_envio: SIMPLES, transportadora_nacional_nome: "AJC" })];
    const res = await entregarPeloMover();
    expect(updates()).toBe(1);
    expect(noBanco()).toMatchObject({ status: "entregue", data_entrega: "2026-11-10", pagamento_transportadora: "pendente" });
    expect(noBanco().dir_protocolo).toBeUndefined();
    expect(res.dirProtocolo).toBeUndefined();
    // O Envio guardado continua no banco (preservado; só as telas o escondem).
    expect(noBanco().modal_envio).toBe(SIMPLES);
  });

  it("Importação com os mesmos dados: o de sempre ('pegar_dir_protocolo'; a transportadora oculta não ganha pagamento)", async () => {
    fake.tabelas[T] = [importacao({ modal_envio: SIMPLES, transportadora_nacional_nome: "AJC" })];
    await entregarPeloMover();
    expect(noBanco().dir_protocolo).toBe("pegar_dir_protocolo");
    expect(noBanco().pagamento_transportadora).toBeUndefined();
  });

  it("Nacional com Courier Formal guardado + Doctor: só o pagamento; a Importação ganha 'pegar_dir'", async () => {
    fake.tabelas[T] = [nacional({ modal_envio: FORMAL, transportadora_nacional_nome: "Doctor" })];
    await entregarPeloMover();
    expect(noBanco().pagamento_transportadora).toBe("pendente");
    expect(noBanco().dir_protocolo).toBeUndefined();

    fake.tabelas[T] = [importacao({ modal_envio: FORMAL, transportadora_nacional_nome: "Doctor" })];
    await entregarPeloMover();
    expect(noBanco()).toMatchObject({ pagamento_transportadora: "pendente", dir_protocolo: "pegar_dir" });
  });

  it("Air Cargo guardado: Nacional e Importação iguais (só o pagamento)", async () => {
    for (const fabrica of [nacional, importacao]) {
      fake.tabelas[T] = [fabrica({ modal_envio: AIR, transportadora_nacional_nome: "AJC" })];
      await entregarPeloMover();
      expect(noBanco().pagamento_transportadora).toBe("pendente");
      expect(noBanco().dir_protocolo).toBeUndefined();
    }
  });

  it("Nacional com um DIR já guardado: o valor fica como está (nada se apaga, nada se troca)", async () => {
    fake.tabelas[T] = [nacional({ modal_envio: SIMPLES, dir_protocolo: "dir_no_drive" })];
    await entregarPeloMover();
    expect(noBanco().dir_protocolo).toBe("dir_no_drive");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("PATCH para Entregue (formulário): Nacional sem DIR, pagamento pelo nome", () => {
  it("Nacional com Courier Simples guardado + AJC/Doctor e o pagamento no corpo: passa (antes era 400)", async () => {
    for (const nome of ["AJC", "Doctor"]) {
      fake.tabelas[T] = [nacional({ modal_envio: SIMPLES, transportadora_nacional_nome: nome })];
      const res = await entregarPeloFormulario({ pagamentoTransportadora: "pago" });
      expect(res.status, nome).toBe("entregue");
      expect(noBanco()).toMatchObject({ status: "entregue", pagamento_transportadora: "pago", data_entrega: "2026-11-10" });
      expect(noBanco().dir_protocolo).toBeUndefined();
    }
  });

  it("Importação com Courier Simples + AJC e o pagamento no corpo: o 400 de sempre, nada gravado", async () => {
    fake.tabelas[T] = [importacao({ modal_envio: SIMPLES, transportadora_nacional_nome: "AJC" })];
    expect(await erroDe(entregarPeloFormulario({ pagamentoTransportadora: "pago" }))).toEqual({
      status: 400,
      msg: ERRO_PAGAMENTO_SEM_TRANSPORTADORA,
    });
    expect(updates()).toBe(0);
    expect(noBanco().status).toBe("elaboracao_fornecedores");
  });

  it("Nacional com Courier Simples ou Formal guardado: o servidor NÃO grava o DIR padrão; a Importação grava", async () => {
    for (const modal of [SIMPLES, FORMAL]) {
      fake.tabelas[T] = [nacional({ modal_envio: modal, transportadora_nacional_nome: "AJC" })];
      await entregarPeloFormulario();
      expect(noBanco().dir_protocolo, modal).toBeUndefined();
      expect(noBanco().pagamento_transportadora, modal).toBe("pendente");

      fake.tabelas[T] = [importacao({ modal_envio: modal })];
      await entregarPeloFormulario();
      expect(noBanco().dir_protocolo, modal).toBe(modal === SIMPLES ? "pegar_dir_protocolo" : "pegar_dir");
    }
  });

  it("sem `versao` (caminho com leitura): o Nacional também não ganha DIR", async () => {
    fake.tabelas[T] = [nacional({ modal_envio: FORMAL })];
    await patch({ status: "entregue", datas: { dataEntrega: "2026-11-10" }, parcial: true });
    expect(noBanco().status).toBe("entregue");
    expect(noBanco().dir_protocolo).toBeUndefined();
  });

  it("a Compra do corpo vale no mesmo pedido: virar Nacional e entregar não grava DIR; virar Importação grava", async () => {
    fake.tabelas[T] = [importacao({ modal_envio: SIMPLES })];
    await entregarPeloFormulario({ compra: "nacional" });
    expect(noBanco()).toMatchObject({ compra: "nacional", status: "entregue" });
    expect(noBanco().dir_protocolo).toBeUndefined();

    fake.tabelas[T] = [nacional({ modal_envio: SIMPLES })];
    await entregarPeloFormulario({ compra: "importacao" });
    expect(noBanco().dir_protocolo).toBe("pegar_dir_protocolo");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("aba antiga mandando DIR para um Nacional: a regra de sempre do processo sem Envio", () => {
  it("DIR no corpo: 400 'DIR e Protocolo só vale com o envio Courier…', nada gravado, o DIR guardado intocado", async () => {
    fake.tabelas[T] = [nacional({ modal_envio: SIMPLES, dir_protocolo: "dir_no_drive" })];
    expect(await erroDe(patch({ dirProtocolo: "pegar_dir_protocolo", parcial: true }))).toEqual({
      status: 400,
      msg: ERRO_DIR_SEM_COURIER,
    });
    expect(await erroDe(entregarPeloFormulario({ dirProtocolo: "pegar_dir_protocolo" }))).toEqual({
      status: 400,
      msg: ERRO_DIR_SEM_COURIER,
    });
    expect(updates()).toBe(0);
    expect(noBanco()).toMatchObject({ dir_protocolo: "dir_no_drive", status: "elaboracao_fornecedores" });

    // A mesma Importação aceita (o DIR vale para o Courier Simples).
    fake.tabelas[T] = [importacao({ modal_envio: SIMPLES, dir_protocolo: "dir_no_drive" })];
    await patch({ dirProtocolo: "pegar_dir_protocolo", parcial: true });
    expect(noBanco().dir_protocolo).toBe("pegar_dir_protocolo");
  });

  it("DIR só guardado (o corpo não o toca): editar outro campo passa e o valor fica", async () => {
    fake.tabelas[T] = [nacional({ modal_envio: FORMAL, dir_protocolo: "dir_protocolo" })];
    await patch({ pasta: "2026 - 7", parcial: true });
    expect(noBanco()).toMatchObject({ pasta: "2026 - 7", dir_protocolo: "dir_protocolo" });
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST (criar já Entregue)", () => {
  const corpo = (extra: Record<string, unknown> = {}) => ({
    paciente: "TESTE Beltrana",
    pasta: "2026 - 99",
    empresa: "FARMAURORA",
    consultor: "Dani",
    status: "entregue",
    medicamentos: [],
    pendencias: [],
    atualizacoes: [],
    datas: { dataEntrega: "2026-11-10" },
    transportadoraNacional: { nome: "AJC" },
    ...extra,
  });

  beforeEach(() => {
    fake.tabelas[T] = [];
  });

  it("Nacional com um Envio Courier no corpo (aba antiga): pagamento 'pendente', SEM DIR; a Importação ganha os dois", async () => {
    const nac = await criar(corpo({ compra: "nacional", modalEnvio: FORMAL }));
    expect(noBanco(nac.id).pagamento_transportadora).toBe("pendente");
    expect(noBanco(nac.id).dir_protocolo).toBeUndefined();

    const imp = await criar(corpo({ compra: "importacao", modalEnvio: FORMAL }));
    expect(noBanco(imp.id)).toMatchObject({ pagamento_transportadora: "pendente", dir_protocolo: "pegar_dir" });
  });

  it("Nacional com Courier Simples no corpo e o pagamento: passa; a Importação recebe o 400 de sempre", async () => {
    const nac = await criar(corpo({ compra: "nacional", modalEnvio: SIMPLES, pagamentoTransportadora: "pago" }));
    expect(noBanco(nac.id).pagamento_transportadora).toBe("pago");
    expect(noBanco(nac.id).dir_protocolo).toBeUndefined();

    expect(await erroDe(criar(corpo({ compra: "importacao", modalEnvio: SIMPLES, pagamentoTransportadora: "pago" })))).toEqual({
      status: 400,
      msg: ERRO_PAGAMENTO_SEM_TRANSPORTADORA,
    });
  });
});
