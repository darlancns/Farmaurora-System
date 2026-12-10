import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import type { DocumentoDoProcesso, RespostaListaDeDocumentos, RespostaPreparoDeDocumentos } from "../../shared/types/processoDocumento";
import { DOCUMENTOS_BUCKET } from "../../shared/utils/processoDocumentos";
import type { Role } from "../../shared/utils/rbac";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { FakeStorage } from "./helpers/fakeStorage";

// Documentos de um processo CANCELADO: ENVIAR (preparar e confirmar) e APAGAR um documento são recusados com 409; LISTAR e BAIXAR seguem
// valendo; EXCLUIR o processo continua com a limpeza de sempre. Um envio que estava em andamento e confirma depois do cancelamento é
// recusado e o registro fica PENDENTE (o órfão conhecido). Handlers REAIS; só h3, o Supabase e o Storage (em memória) são simulados.
// Nada aqui chega ao Supabase de verdade. Dados fictícios (TESTE).

const h = vi.hoisted(() => ({
  body: {} as unknown,
  params: {} as Record<string, string>,
  query: {} as Record<string, unknown>,
}));

vi.mock("h3", async (importOriginal) => {
  const real = await importOriginal<typeof import("h3")>();
  return {
    ...real,
    readBody: vi.fn(async () => h.body),
    getRouterParam: vi.fn((_e: unknown, nome: string) => h.params[nome]),
    getQuery: vi.fn(() => h.query),
    setResponseHeader: vi.fn(),
  };
});

const fake = new FakeSupabase();
const storage = new FakeStorage();
vi.mock("../../server/utils/supabaseServerClient", () => ({
  createSupabaseAdminClient: () => Object.assign(fake.asClient(), { storage }),
}));

import listarGet from "../../server/api/processos/[id]/documentos/index.get";
import prepararPost from "../../server/api/processos/[id]/documentos/index.post";
import confirmarPost from "../../server/api/processos/[id]/documentos/[documentoId]/confirmar.post";
import urlGet from "../../server/api/processos/[id]/documentos/[documentoId]/url.get";
import apagarDelete from "../../server/api/processos/[id]/documentos/[documentoId].delete";
import excluirProcessoDelete from "../../server/api/processos/[id].delete";
import {
  ERRO_CANCELADO_APAGAR_DOCUMENTO,
  ERRO_CANCELADO_ENVIAR_DOCUMENTO,
} from "../../shared/utils/cancelamento";

type Handler = (e: never) => Promise<unknown>;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PROCESSO = "proc_11111111-1111-4111-8111-111111111111"; // do consultor Dani
const DOC_CONFIRMADO = uuid(1);
const TABELA = "follow_up_documentos";
const CANCELADO = { cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "Paciente desistiu", cancelado_por: "Cris" };

function usuario(role: Role, extra: Partial<AuthUser> = {}): AuthUser {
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
const ADM = usuario("administrador");
const OPERACIONAL = usuario("operacional");
const DANI = usuario("consultor");

function chamar<T = unknown>(handler: Handler, user: AuthUser | null | undefined): Promise<T> {
  return handler({ context: { user } } as never) as Promise<T>;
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

const processo = (extra: Record<string, unknown> = {}) => ({
  id: PROCESSO,
  paciente: "TESTE Paciente",
  pasta: null,
  empresa: "FARMAURORA",
  consultor: "Dani",
  status: "em_transito",
  created_at: "2026-11-01T12:00:00.000Z",
  updated_at: "2026-11-02T12:00:00.000Z",
  ...extra,
});
const cancelar = () => Object.assign(fake.linhas("follow_up")[0]!, CANCELADO);

interface Doc {
  id: string;
  processo_id: string;
  nome_original: string;
  caminho: string;
  tipo_mime: string | null;
  tamanho: number;
  enviado_por: string;
  enviado_por_nome: string;
  criado_em: string;
  enviado_em: string | null;
  excluido_em: string | null;
  excluido_por: string | null;
  excluido_por_nome: string | null;
}

function semearDoc(parcial: Partial<Doc> = {}): Doc {
  const id = parcial.id ?? uuid(100 + fake.linhas(TABELA).length);
  const doc: Doc = {
    id,
    processo_id: PROCESSO,
    nome_original: "laudo.pdf",
    caminho: `processos/${PROCESSO}/${id}-laudo.pdf`,
    tipo_mime: "application/pdf",
    tamanho: 1000,
    enviado_por: "u_administrador",
    enviado_por_nome: "Pessoa administrador",
    criado_em: "2026-11-30T11:59:00.000Z",
    enviado_em: "2026-11-30T12:00:00.000Z",
    excluido_em: null,
    excluido_por: null,
    excluido_por_nome: null,
    ...parcial,
  };
  fake.semear(TABELA, [doc as unknown as Record<string, unknown>]);
  storage.objetos.set(`${DOCUMENTOS_BUCKET}/${doc.caminho}`, { tamanho: doc.tamanho, contentType: doc.tipo_mime, metadata: {} });
  return doc;
}
const linhaDoc = (id: string): Doc => fake.linhas(TABELA).find((r) => r.id === id) as unknown as Doc;
const aoProcesso = (documentoId?: string) => {
  h.params = { id: PROCESSO, ...(documentoId ? { documentoId } : {}) };
};
const pedido = () => ({ arquivos: [{ nome: "laudo.pdf", tamanho: 1000, tipo: "application/pdf" }] });

/** O fluxo real: preparar e o navegador enviando o arquivo com o token (o processo ainda não cancelado). */
async function prepararEEnviar(): Promise<{ id: string }> {
  aoProcesso();
  h.body = pedido();
  const { documentos } = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM);
  const d = documentos[0]!;
  storage.enviar(DOCUMENTOS_BUCKET, d.envio.caminho, d.envio.token, 1000, "application/pdf", {});
  aoProcesso(d.id);
  return d;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T15:00:00.000Z"));
  fake.limparRestricoes();
  fake.tabelas.follow_up = [processo()];
  fake.tabelas[TABELA] = [];
  fake.chaveEstrangeira(TABELA, "processo_id", "follow_up", "id", "cascade");
  storage.objetos.clear();
  storage.chamadas.length = 0;
  fake.chamadas.length = 0;
  h.body = {};
  h.params = {};
  h.query = {};
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("preparar o envio", () => {
  it("processo cancelado: 409 e NADA é criado (nem registro pendente, nem token no Storage)", async () => {
    cancelar();
    aoProcesso();
    h.body = pedido();
    expect(await erroDe(chamar(prepararPost as Handler, ADM))).toEqual({ status: 409, msg: "Processo cancelado. Reative para enviar documentos." });
    expect(fake.linhas(TABELA)).toHaveLength(0);
    expect(storage.chamadas).toEqual([]);
  });

  it("o pedido inválido continua sendo 400 (a validação vem antes), e o processo inexistente, 404", async () => {
    cancelar();
    aoProcesso();
    h.body = { arquivos: [] };
    expect((await erroDe(chamar(prepararPost as Handler, ADM))).status).toBe(400);
    h.params = { id: "proc_99999999-9999-4999-8999-999999999999" };
    h.body = pedido();
    expect((await erroDe(chamar(prepararPost as Handler, ADM))).status).toBe(404);
  });

  it("não cancelado: continua preparando (registro pendente e token)", async () => {
    aoProcesso();
    h.body = pedido();
    const r = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, OPERACIONAL);
    expect(r.documentos).toHaveLength(1);
    expect(fake.linhas(TABELA)).toHaveLength(1);
  });

  it("reativado, volta a preparar", async () => {
    cancelar();
    Object.assign(fake.linhas("follow_up")[0]!, { cancelado_em: null, motivo_cancelamento: null, cancelado_por: null });
    aoProcesso();
    h.body = pedido();
    expect((await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM)).documentos).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("confirmar o envio", () => {
  it("o envio estava em andamento e o processo foi cancelado antes de confirmar: 409 e o registro FICA pendente", async () => {
    const d = await prepararEEnviar();
    cancelar();
    expect(await erroDe(chamar(confirmarPost as Handler, ADM))).toEqual({ status: 409, msg: ERRO_CANCELADO_ENVIAR_DOCUMENTO });
    expect(linhaDoc(d.id).enviado_em).toBeNull(); // nada foi confirmado
    expect(fake.linhas(TABELA)).toHaveLength(1); // o órfão conhecido: continua lá, pendente
    // Nada foi tocado no Storage (nem leitura, nem remoção).
    expect(storage.chamadas.filter((c) => c.op === "remove")).toEqual([]);
  });

  it("depois de REATIVAR, o mesmo envio pode ser confirmado", async () => {
    const d = await prepararEEnviar();
    cancelar();
    await erroDe(chamar(confirmarPost as Handler, ADM));
    Object.assign(fake.linhas("follow_up")[0]!, { cancelado_em: null, motivo_cancelamento: null, cancelado_por: null });
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    expect(r.documento.id).toBe(d.id);
    expect(linhaDoc(d.id).enviado_em).not.toBeNull();
  });

  it("corrida: cancelado DEPOIS da primeira conferência e antes de gravar (enquanto o Storage era lido) também é recusado", async () => {
    const d = await prepararEEnviar();
    // A 1ª leitura de follow_up (exigirProcessoVisivel) passa; a 2ª (imediatamente antes de gravar) já encontra o cancelamento.
    fake.antes("follow_up", "select", () => undefined);
    fake.antes("follow_up", "select", cancelar);
    expect(await erroDe(chamar(confirmarPost as Handler, ADM))).toEqual({ status: 409, msg: ERRO_CANCELADO_ENVIAR_DOCUMENTO });
    expect(linhaDoc(d.id).enviado_em).toBeNull();
  });

  it("não cancelado: continua confirmando", async () => {
    const d = await prepararEEnviar();
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    expect(r.documento.id).toBe(d.id);
    expect(linhaDoc(d.id).enviado_em).toBe("2026-12-10T15:00:00.000Z");
  });

  it("confirmar de novo um envio já confirmado, com o processo cancelado, também é 409 (nada é gravado ou devolvido)", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    cancelar();
    aoProcesso(DOC_CONFIRMADO);
    expect((await erroDe(chamar(confirmarPost as Handler, ADM))).status).toBe(409);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("apagar um documento", () => {
  it("processo cancelado: 409 e o documento NÃO é marcado como excluído", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    cancelar();
    aoProcesso(DOC_CONFIRMADO);
    expect(await erroDe(chamar(apagarDelete as Handler, ADM))).toEqual({ status: 409, msg: ERRO_CANCELADO_APAGAR_DOCUMENTO });
    expect(linhaDoc(DOC_CONFIRMADO).excluido_em).toBeNull();
  });

  it("não cancelado: continua apagando (exclusão lógica)", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    aoProcesso(DOC_CONFIRMADO);
    expect(await chamar(apagarDelete as Handler, ADM)).toEqual({ deleted: true });
    expect(linhaDoc(DOC_CONFIRMADO).excluido_em).toBe("2026-12-10T15:00:00.000Z");
  });

  it("documento que não existe continua 404 em processo não cancelado", async () => {
    aoProcesso(uuid(77));
    expect((await erroDe(chamar(apagarDelete as Handler, ADM))).status).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("listar e baixar continuam funcionando em processo cancelado", () => {
  it("listar devolve os documentos, para o administrador e para o consultor dono", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    cancelar();
    aoProcesso();
    expect((await chamar<RespostaListaDeDocumentos>(listarGet as Handler, ADM)).documentos).toHaveLength(1);
    expect((await chamar<RespostaListaDeDocumentos>(listarGet as Handler, DANI)).documentos).toHaveLength(1);
  });

  it("baixar e abrir devolvem a URL (modo baixar e modo abrir)", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    cancelar();
    aoProcesso(DOC_CONFIRMADO);
    for (const modo of ["baixar", "abrir"]) {
      h.query = { modo };
      const r = await chamar<{ url: string; modo: string }>(urlGet as Handler, ADM);
      expect(r.url, modo).toBeTruthy();
    }
  });

  it("o consultor continua sem poder escrever: 403 (e não 409) num processo cancelado", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    cancelar();
    aoProcesso();
    h.body = pedido();
    expect((await erroDe(chamar(prepararPost as Handler, DANI))).status).toBe(403);
    aoProcesso(DOC_CONFIRMADO);
    expect((await erroDe(chamar(apagarDelete as Handler, DANI))).status).toBe(403);
    expect((await erroDe(chamar(confirmarPost as Handler, DANI))).status).toBe(403);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("excluir o processo cancelado", () => {
  it("funciona e faz a limpeza de sempre: arquivos fora do Storage, registros pela cascata, o processo some", async () => {
    const confirmado = semearDoc({ id: DOC_CONFIRMADO });
    const pendente = semearDoc({ id: uuid(2), enviado_em: null });
    cancelar();
    aoProcesso();
    expect(await chamar(excluirProcessoDelete as Handler, ADM)).toEqual({ deleted: true });
    expect(storage.existe(DOCUMENTOS_BUCKET, confirmado.caminho)).toBe(false);
    expect(storage.existe(DOCUMENTOS_BUCKET, pendente.caminho)).toBe(false); // inclusive o órfão de um envio que não confirmou
    expect(fake.linhas("follow_up")).toHaveLength(0);
    expect(fake.linhas(TABELA)).toHaveLength(0);
  });
});
