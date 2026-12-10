import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import { semearConsultores } from "./helpers/consultoresFixtures";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { gatilhoStatusDesde } from "./helpers/gatilhoStatusDesde";

// Cancelado é SOMENTE LEITURA no servidor: o mover, o PATCH (todos os caminhos), a resposta do "Chegou?" e a ciência da ANVISA recusam
// com 409; ler (lista e detalhe) e EXCLUIR continuam valendo; e o cancelamento nunca é gravado pelo corpo de um POST ou PATCH. A guarda
// também está na condição do UPDATE: aqui um cancelamento que chega ENTRE a leitura e o UPDATE (a versão não muda, para provar a
// condição, não a versão) também é barrado. Handlers e processosStore REAIS; só h3, o Supabase (em memória) e o aviso são simulados.
// (Documentos: processoCanceladoDocumentos.spec.ts.) Nada aqui chega ao Supabase de verdade. Dados fictícios (TESTE).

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
const { default: chegada } = await import("../../server/api/processos/[id]/chegada.post");
const { default: anvisaCiente } = await import("../../server/api/processos/[id]/anvisa-ciente.post");
const { default: deleteHandler } = await import("../../server/api/processos/[id].delete");
const { default: getHandler } = await import("../../server/api/processos/[id].get");
const { default: listaHandler } = await import("../../server/api/processos/index.get");
const { getProcesso } = await import("../../server/utils/processosStore");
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

const conta = (role: AuthUser["role"], extra: Partial<AuthUser> = {}): AuthUser => ({
  id: `u_${role}`,
  email: `${role}@x.com`,
  role,
  nome: role === "operacional" ? "Bruno Alves" : `Pessoa ${role}`,
  isAdmin: role === "administrador",
  ...extra,
});
const admin = conta("administrador");
const operacionalBruno = conta("operacional"); // primeiro nome = Bruno = o responsável da linha

type Handler = (e: never) => Promise<unknown>;
async function chamar(handler: Handler, body: unknown, user: AuthUser | null = admin, id = "proc_1") {
  h.body = JSON.parse(JSON.stringify(body ?? null));
  h.id = id;
  return (await handler({ context: { user } } as never)) as Record<string, any>;
}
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
const updates = () => fake.chamadas.filter((c) => c.tabela === T && c.op === "update").length;
// Um cancelamento que chega no meio, SEM mexer na versão: só a condição cancelado_em IS NULL do UPDATE o barra.
const cancelarNoMeio = () => Object.assign(noBanco(), CANCELADO);

let payloads: Array<Record<string, unknown>> = [];
const fromOriginal = fake.from.bind(fake);
function espiarUpdates(): void {
  payloads = [];
  fake.from = ((tabela: string) => {
    const consulta = fromOriginal(tabela) as unknown as { update: (p: Record<string, unknown>) => unknown; insert: (p: Record<string, unknown>) => unknown };
    for (const op of ["update", "insert"] as const) {
      const original = consulta[op].bind(consulta);
      consulta[op] = (p) => {
        if (tabela === T) payloads.push({ ...p });
        return original(p);
      };
    }
    return consulta;
  }) as typeof fake.from;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AGORA);
  fake.tabelas[T] = [linha()];
  fake.tabelas.follow_up_documentos = [];
  fake.gatilho(T, gatilhoStatusDesde);
  fake.chamadas.length = 0;
  espiarUpdates();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  fake.from = fromOriginal as typeof fake.from;
  fake.gatilho(T, null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /mover", () => {
  const pedido = { status: "liberado", versao: VERSAO };

  it("cancelado: 409 'Processo cancelado. Reative para mover.' e NADA é gravado", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(mover as never, pedido))).toEqual({ status: 409, msg: "Processo cancelado. Reative para mover." });
    expect(escritas()).toBe(0);
    expect(noBanco().status).toBe("em_transito");
  });

  it("cancelado vence a versão velha e o status inválido para a regra (a resposta é sempre a do cancelado)", async () => {
    fake.tabelas[T] = [cancelada()];
    expect((await erroDe(chamar(mover as never, { ...pedido, versao: "velha" }))).msg).toBe(C.ERRO_CANCELADO_MOVER);
  });

  it("não cancelado continua movendo", async () => {
    const res = await chamar(mover as never, pedido);
    expect(res.status).toBe("liberado");
    expect(noBanco().status).toBe("liberado");
  });

  it("Nacional cancelado: mover para o status em que já está NÃO é 'sem mudança' (200): é 409", async () => {
    fake.tabelas[T] = [cancelada({ compra: "nacional", status: "elaboracao_fornecedores" })];
    expect((await erroDe(chamar(mover as never, { status: "elaboracao_fornecedores", versao: VERSAO }))).msg).toBe(C.ERRO_CANCELADO_MOVER);
  });

  it("cancelado e Entregue (nunca mexe em datas nem padrões): 409", async () => {
    fake.tabelas[T] = [cancelada()];
    expect((await erroDe(chamar(mover as never, { status: "entregue", versao: VERSAO, dataEntrega: "2026-12-01" }))).msg).toBe(C.ERRO_CANCELADO_MOVER);
    expect(escritas()).toBe(0);
  });

  it("corrida: cancelado entre a leitura e o UPDATE (a versão não muda) é barrado pela condição do UPDATE", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(mover as never, pedido))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_MOVER });
    expect(noBanco().status).toBe("em_transito"); // o status do cancelado não foi trocado
    expect(noBanco().atualizacoes).toEqual([{ data: "01/09", texto: "Antiga" }]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("PATCH /api/processos/:id — TODOS os caminhos recusam o cancelado", () => {
  // [nome, corpo]: cada um é um caminho de gravação diferente do handler e da store.
  const CAMINHOS: Array<[string, Record<string, unknown>]> = [
    ["legado, campo simples (patchProcesso)", { paciente: "Novo nome" }],
    ["legado, parcial: datas por chave", { parcial: true, datas: { dataEmbarque: "10/12" } }],
    ["versionado, campo simples", { versao: VERSAO, paciente: "Novo nome" }],
    ["versionado, lista de pendências", { versao: VERSAO, pendencias: ["Laudo"] }],
    ["versionado, lista de atualizações", { versao: VERSAO, atualizacoes: [{ data: "10/12", texto: "Nova" }] }],
    ["versionado, medicamentos", { versao: VERSAO, medicamentos: [] }],
    ["versionado e parcial", { versao: VERSAO, parcial: true, datas: { dataEmbarque: "10/12" } }],
    ["alerta de Fornecedor resolvido", { alertaFornecedorResolvido: true }],
    ["alerta de Mandado resolvido (administrador)", { alertaMandadoResolvido: true }],
    ["trocar só a Compra", { compra: "nacional" }],
    ["virar Entregue, com versão (patchProcessoVersionado)", { status: "entregue", versao: VERSAO, parcial: true, datas: { dataEntrega: "2026-12-01" } }],
    ["virar Entregue, sem versão (patchProcessoComLeitura)", { status: "entregue", parcial: true, datas: { dataEntrega: "2026-12-01" } }],
  ];

  for (const [nome, corpo] of CAMINHOS) {
    it(`cancelado: 409 e nada gravado — ${nome}`, async () => {
      fake.tabelas[T] = [cancelada()];
      const antes = JSON.stringify(noBanco());
      expect(await erroDe(chamar(patchHandler as never, corpo)), nome).toEqual({ status: 409, msg: "Processo cancelado. Reative para editar." });
      // Alguns caminhos ainda chegam a tentar o UPDATE, mas a condição `cancelado_em IS NULL` não deixa nenhuma linha mudar.
      expect(JSON.stringify(noBanco())).toBe(antes);
      expect(noBanco()).toMatchObject({ status: "em_transito", ...CANCELADO });
    });

    it(`não cancelado: continua gravando — ${nome}`, async () => {
      await chamar(patchHandler as never, corpo);
      expect(updates(), nome).toBe(1);
    });
  }

  // Corrida: cancelado no meio. As leituras que o handler faz antes (armazenado) não bastam: quem barra é o UPDATE condicional.
  it("corrida, legado: cancelado entre o corpo e o UPDATE (patchProcesso)", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(patchHandler as never, { paciente: "Outro nome" }))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_EDITAR });
    expect(noBanco().paciente).toBe("TESTE Fulano");
  });

  it("corrida, versionado: cancelado entre a leitura e o UPDATE (patchProcessoVersionado), versão igual", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(patchHandler as never, { versao: VERSAO, pendencias: ["x"] }))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_EDITAR });
    expect(noBanco().pendencias).toEqual([]);
  });

  it("corrida, Entregue com leitura (patchProcessoComLeitura): cancelado entre a leitura e o UPDATE", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(patchHandler as never, { status: "entregue", parcial: true, datas: { dataEntrega: "2026-12-01" } }))).toEqual({
      status: 409,
      msg: C.ERRO_CANCELADO_EDITAR,
    });
    expect(noBanco().status).toBe("em_transito");
  });

  it("corrida, Entregue com versão: cancelado entre a leitura e o UPDATE", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    const corpo = { status: "entregue", versao: VERSAO, parcial: true, datas: { dataEntrega: "2026-12-01" } };
    expect((await erroDe(chamar(patchHandler as never, corpo))).msg).toBe(C.ERRO_CANCELADO_EDITAR);
    expect(noBanco().status).toBe("em_transito");
  });

  it("o aviso de cancelado vem ANTES das validações que leem a linha: PO incompleto num cancelado é 409 (num não cancelado, 400)", async () => {
    const corpo = { versao: VERSAO, numeroPo: "PO-incompleto" };
    expect((await erroDe(chamar(patchHandler as never, corpo))).status).toBe(400); // controle: não cancelado
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(patchHandler as never, corpo))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_EDITAR });
  });

  it("cancelado que NÃO existe mais no banco: 404 (a guarda não vira 409 à toa)", async () => {
    expect((await erroDe(chamar(patchHandler as never, { paciente: "x" }, admin, "nao_existe"))).status).toBe(404);
    expect((await erroDe(chamar(patchHandler as never, { versao: VERSAO, paciente: "x" }, admin, "nao_existe"))).status).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("o corpo de POST e PATCH nunca grava o cancelamento", () => {
  const COM_CANCELAMENTO = { cancelamento: { em: "2026-12-10T10:00:00.000Z", motivo: "Do corpo", por: "Alguém" } };
  const colunasDoCancelamento = ["cancelado_em", "motivo_cancelamento", "cancelado_por"];
  const gravouCancelamento = () => payloads.some((p) => colunasDoCancelamento.some((c) => c in p));

  const corpoNovo = (extra: Record<string, unknown> = {}) => ({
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

  it("POST: 'cancelamento' no corpo não quebra, não grava as colunas e não volta na resposta", async () => {
    fake.tabelas[T] = [];
    const res = await chamar(postHandler as never, corpoNovo(COM_CANCELAMENTO));
    expect(res).not.toHaveProperty("cancelamento");
    expect(gravouCancelamento()).toBe(false);
    expect(noBanco(res.id)).not.toHaveProperty("cancelamento");
    for (const c of colunasDoCancelamento) expect(noBanco(res.id)[c] ?? null, c).toBeNull();
    expect((await getProcesso(res.id))!.cancelamento).toBeUndefined();
  });

  it("POST: corpo com cancelamento vazio, nulo ou bagunçado também não grava", async () => {
    for (const cancelamento of [null, {}, "texto", 5, { em: "" }]) {
      fake.tabelas[T] = [];
      payloads = [];
      const res = await chamar(postHandler as never, corpoNovo({ cancelamento }));
      expect(res).not.toHaveProperty("cancelamento");
      expect(gravouCancelamento(), JSON.stringify(cancelamento)).toBe(false);
    }
  });

  it("PATCH legado, parcial e versionado: 'cancelamento' no corpo é ignorado, o resto grava", async () => {
    for (const corpo of [
      { paciente: "Legado", ...COM_CANCELAMENTO },
      { parcial: true, datas: { dataEmbarque: "10/12" }, ...COM_CANCELAMENTO },
      { versao: VERSAO, pendencias: ["Laudo"], ...COM_CANCELAMENTO },
    ]) {
      fake.tabelas[T] = [linha()];
      payloads = [];
      const res = await chamar(patchHandler as never, corpo);
      expect(res, JSON.stringify(corpo)).not.toHaveProperty("cancelamento");
      expect(gravouCancelamento(), JSON.stringify(corpo)).toBe(false);
      for (const c of colunasDoCancelamento) expect(noBanco()[c] ?? null, c).toBeNull();
    }
    expect(noBanco().pendencias).toEqual(["Laudo"]);
  });

  it("PATCH com o processo INTEIRO devolvido pelo app (ida e volta): grava o campo e nunca o cancelamento", async () => {
    const lido = await getProcesso("proc_1");
    const res = await chamar(patchHandler as never, { ...lido, paciente: "Mudou", ...COM_CANCELAMENTO, versao: lido!.updatedAt });
    expect(res.paciente).toBe("Mudou");
    expect(gravouCancelamento()).toBe(false);
    expect(noBanco().cancelado_em ?? null).toBeNull();
  });

  it("PATCH num cancelado com o mesmo corpo: 409 e o cancelamento original fica intacto", async () => {
    fake.tabelas[T] = [cancelada()];
    await erroDe(chamar(patchHandler as never, { paciente: "x", cancelamento: null }));
    expect(noBanco()).toMatchObject(CANCELADO);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /chegada (resposta ao aviso 'Chegou?')", () => {
  it("cancelado: 409 e nada gravado (o status continua em_transito)", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(chegada as never, { acao: "confirmar" }, operacionalBruno))).toEqual({
      status: 409,
      msg: "Processo cancelado. Reative para responder.",
    });
    expect(escritas()).toBe(0);
    expect(noBanco().status).toBe("em_transito");
  });

  it("não cancelado: continua confirmando", async () => {
    expect((await chamar(chegada as never, { acao: "confirmar" }, operacionalBruno)).status).toBe("desembaraco");
  });

  it("o aviso de cancelado vem ANTES de ler o corpo: corpo inválido num cancelado é 409 (num não cancelado, 400)", async () => {
    expect((await erroDe(chamar(chegada as never, { acao: "nada" }, operacionalBruno))).status).toBe(400); // controle
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(chegada as never, { acao: "nada" }, operacionalBruno))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_RESPONDER });
  });

  it("corrida: cancelado entre a leitura e o UPDATE (a versão não muda)", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(chegada as never, { acao: "confirmar" }, operacionalBruno))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_RESPONDER });
    expect(noBanco().status).toBe("em_transito");
  });

  it("quem não pode responder continua levando 403 (a guarda não vaza o estado de um processo que a pessoa não pode ver)", async () => {
    fake.tabelas[T] = [cancelada()];
    expect((await erroDe(chamar(chegada as never, { acao: "confirmar" }, conta("operacional", { nome: "Carla Souza" })))).status).toBe(403);
    expect((await erroDe(chamar(chegada as never, { acao: "confirmar" }, admin))).status).toBe(403);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("POST /anvisa-ciente", () => {
  it("cancelado: 409 e a ciência NÃO é gravada", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await erroDe(chamar(anvisaCiente as never, { prazo: "2026-12-20" }))).toEqual({
      status: 409,
      msg: "Processo cancelado. Reative para dar ciência.",
    });
    expect(escritas()).toBe(0);
    expect(noBanco().alerta_anvisa_ciente_prazo ?? null).toBeNull();
  });

  it("não cancelado: continua gravando a ciência", async () => {
    const res = await chamar(anvisaCiente as never, { prazo: "2026-12-20" });
    expect(res.alertaAnvisaCientePrazo).toBe("2026-12-20");
  });

  it("corrida: cancelado entre a leitura e o UPDATE (esta rota não mexe na versão: só a condição barra)", async () => {
    fake.antes(T, "update", cancelarNoMeio);
    expect(await erroDe(chamar(anvisaCiente as never, { prazo: "2026-12-20" }))).toEqual({ status: 409, msg: C.ERRO_CANCELADO_CIENCIA });
    expect(noBanco().alerta_anvisa_ciente_prazo ?? null).toBeNull();
  });

  it("quem não pode dar ciência continua levando 403", async () => {
    fake.tabelas[T] = [cancelada()];
    expect((await erroDe(chamar(anvisaCiente as never, { prazo: "2026-12-20" }, conta("socio")))).status).toBe(403);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("o que PERMANECE permitido em cancelado", () => {
  it("GET lista e detalhe devolvem o cancelado com o cancelamento", async () => {
    fake.tabelas[T] = [cancelada(), linha({ id: "proc_2" })];
    const um = await chamar(getHandler as never, null);
    expect(um.cancelamento).toEqual({ em: "2026-12-09T12:00:00.000Z", motivo: "Paciente desistiu", por: "Cris" });
    expect(um.status).toBe("em_transito"); // o status preservado

    const lista = (await chamar(listaHandler as never, null)) as unknown as Array<Record<string, any>>;
    expect(lista).toHaveLength(2);
    expect(lista.find((p) => p.id === "proc_1")!.cancelamento).toBeDefined();
    expect(lista.find((p) => p.id === "proc_2")).not.toHaveProperty("cancelamento");
    expect(escritas()).toBe(0);
  });

  it("DELETE do processo cancelado funciona (e sai da lista)", async () => {
    fake.tabelas[T] = [cancelada()];
    expect(await chamar(deleteHandler as never, null)).toEqual({ deleted: true });
    expect(fake.linhas(T)).toHaveLength(0);
  });

  it("DELETE de processo que não existe continua 404", async () => {
    expect((await erroDe(chamar(deleteHandler as never, null, admin, "nao_existe"))).status).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("o processo cancelado vira de novo editável só pelo /reativar", () => {
  it("reativar → mover e PATCH voltam a funcionar", async () => {
    const { default: reativar } = await import("../../server/api/processos/[id]/reativar.post");
    fake.tabelas[T] = [cancelada()];
    expect((await erroDe(chamar(mover as never, { status: "liberado", versao: VERSAO }))).status).toBe(409);
    const r = await chamar(reativar as never, { versao: VERSAO });
    expect((await chamar(mover as never, { status: "liberado", versao: r.updatedAt })).status).toBe("liberado");
    expect((await chamar(patchHandler as never, { paciente: "Depois" })).paciente).toBe("Depois");
  });
});
