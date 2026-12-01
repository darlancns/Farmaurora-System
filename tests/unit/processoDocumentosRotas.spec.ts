import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "../../shared/types/auth";
import type { DocumentoDoProcesso, RespostaListaDeDocumentos, RespostaPreparoDeDocumentos } from "../../shared/types/processoDocumento";
import { autorizarApi, type NivelPermissao, type Permissoes } from "../../shared/utils/permissoesPagina";
import { DOCUMENTOS_BUCKET, TAMANHO_MAXIMO_DOCUMENTO_BYTES } from "../../shared/utils/processoDocumentos";
import type { Role } from "../../shared/utils/rbac";
import { FakeSupabase, TETO_LINHAS_POR_CONSULTA } from "./helpers/fakeSupabase";
import { FakeStorage } from "./helpers/fakeStorage";

// As rotas de /api/processos/:id/documentos/** (e a limpeza ao excluir o processo) com h3, o Supabase e o Storage simulados. Duas
// camadas de acesso são provadas, rota por rota: o middleware (autorizarApi) e o próprio handler, chamado direto. Um scanner garante
// que nenhum arquivo novo da pasta fique sem teste de permissão. Nada aqui chega ao Supabase de verdade. Dados fictícios (TESTE).

const h = vi.hoisted(() => ({
  body: {} as unknown,
  params: {} as Record<string, string>,
  query: {} as Record<string, unknown>,
  cabecalhos: {} as Record<string, string>,
}));

vi.mock("h3", async (importOriginal) => {
  const real = await importOriginal<typeof import("h3")>();
  return {
    ...real,
    readBody: vi.fn(async () => h.body),
    getRouterParam: vi.fn((_e: unknown, nome: string) => h.params[nome]),
    getQuery: vi.fn(() => h.query),
    setResponseHeader: vi.fn((_e: unknown, nome: string, valor: string) => {
      h.cabecalhos[nome] = valor;
    }),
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
import { LOTE_DE_REMOCAO, MENSAGEM_LIMPEZA_FALHOU, MENSAGEM_LIMPEZA_FALHOU_NO_MEIO } from "../../server/utils/processoDocumentosLimpeza";

type Handler = (e: never) => Promise<unknown>;

interface Rota {
  caminho: string;
  metodo: "GET" | "POST" | "DELETE";
  handler: Handler;
  /** Arquivo em server/api/processos/[id]/documentos/ (para o scanner). */
  arquivo: string;
  escrita: boolean;
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PROCESSO = "proc_11111111-1111-4111-8111-111111111111"; // do consultor Dani
const ALHEIO = "proc_22222222-2222-4222-8222-222222222222"; // do consultor Beto
const DOC_CONFIRMADO = uuid(1);
const DOC_PENDENTE = uuid(2);
const BASE = `/api/processos/${PROCESSO}/documentos`;

const ROTAS: Rota[] = [
  { caminho: BASE, metodo: "GET", handler: listarGet as Handler, arquivo: "index.get.ts", escrita: false },
  { caminho: BASE, metodo: "POST", handler: prepararPost as Handler, arquivo: "index.post.ts", escrita: true },
  { caminho: `${BASE}/${DOC_PENDENTE}/confirmar`, metodo: "POST", handler: confirmarPost as Handler, arquivo: "[documentoId]/confirmar.post.ts", escrita: true },
  { caminho: `${BASE}/${DOC_CONFIRMADO}/url`, metodo: "GET", handler: urlGet as Handler, arquivo: "[documentoId]/url.get.ts", escrita: false },
  { caminho: `${BASE}/${DOC_CONFIRMADO}`, metodo: "DELETE", handler: apagarDelete as Handler, arquivo: "[documentoId].delete.ts", escrita: true },
];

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

const mapa = (processos: NivelPermissao): Permissoes => ({ processos, pagamentos: "editar", dir: "editar", patients: "editar", compras: "editar" });

async function statusDe(promessa: Promise<unknown>): Promise<number> {
  try {
    await promessa;
    return 200;
  } catch (e) {
    return (e as { statusCode?: number }).statusCode ?? 500;
  }
}

async function erroDe(promessa: Promise<unknown>): Promise<{ status: number; msg: string; data?: unknown }> {
  try {
    await promessa;
  } catch (e) {
    const err = e as { statusCode?: number; statusMessage?: string; data?: unknown };
    return { status: err.statusCode ?? 0, msg: err.statusMessage ?? "", data: err.data };
  }
  throw new Error("esperava um erro HTTP, mas a chamada passou");
}

function chamar<T = unknown>(rota: Rota | Handler, user: AuthUser | null | undefined): Promise<T> {
  const handler = typeof rota === "function" ? rota : rota.handler;
  return handler({ context: { user } } as never) as Promise<T>;
}

const TABELA = "follow_up_documentos";
const ADM = usuario("administrador");
const OPERACIONAL = usuario("operacional");
const DANI = usuario("consultor");

function linhaProcesso(id: string, consultor: string) {
  return {
    id,
    paciente: "TESTE Paciente",
    pasta: null,
    empresa: "FARMAURORA",
    consultor,
    status: "em_transito",
    created_at: "2026-11-01T12:00:00.000Z",
    updated_at: "2026-11-02T12:00:00.000Z",
  };
}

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

/** Semeia um documento (por padrão, um PDF confirmado) e, por padrão, o objeto no Storage com o mesmo tamanho e tipo. */
function semearDoc(parcial: Partial<Doc> & { objeto?: false | { tamanho?: number; tipo?: string | null; metadata?: Record<string, unknown> } } = {}): Doc {
  const { objeto, ...resto } = parcial;
  const id = resto.id ?? uuid(100 + fake.linhas(TABELA).length);
  const doc: Doc = {
    id,
    processo_id: PROCESSO,
    nome_original: "laudo.pdf",
    caminho: `processos/${resto.processo_id ?? PROCESSO}/${id}-laudo.pdf`,
    tipo_mime: "application/pdf",
    tamanho: 1000,
    enviado_por: "u_administrador",
    enviado_por_nome: "Pessoa administrador",
    criado_em: "2026-11-30T11:59:00.000Z",
    enviado_em: "2026-11-30T12:00:00.000Z",
    excluido_em: null,
    excluido_por: null,
    excluido_por_nome: null,
    ...resto,
  };
  fake.semear(TABELA, [doc]);
  if (objeto !== false) {
    storage.objetos.set(`${DOCUMENTOS_BUCKET}/${doc.caminho}`, {
      tamanho: objeto?.tamanho ?? doc.tamanho,
      contentType: objeto && "tipo" in objeto ? (objeto.tipo ?? null) : doc.tipo_mime,
      metadata: objeto?.metadata ?? {},
    });
  }
  return doc;
}

const linhaDoc = (id: string): Doc => fake.linhas(TABELA).find((r) => r.id === id) as unknown as Doc;
const existeObjeto = (doc: Pick<Doc, "caminho">) => storage.existe(DOCUMENTOS_BUCKET, doc.caminho);

function aoProcesso(id = PROCESSO, documentoId?: string): void {
  h.params = { id, ...(documentoId ? { documentoId } : {}) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T15:00:00.000Z"));
  fake.limparRestricoes();
  for (const t of ["follow_up", TABELA]) fake.tabelas[t] = [];
  fake.tabelas.follow_up = [linhaProcesso(PROCESSO, "Dani"), linhaProcesso(ALHEIO, "Beto")];
  fake.chaveEstrangeira(TABELA, "processo_id", "follow_up", "id", "cascade");
  storage.objetos.clear();
  storage.chamadas.length = 0;
  fake.chamadas.length = 0;
  h.body = {};
  h.params = {};
  h.query = {};
  h.cabecalhos = {};
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── Permissões ──────────────────────────────────────────────────────────────────────────────────────────────

describe("o scanner: toda rota de server/api/processos/[id]/documentos/ tem teste de permissão", () => {
  function arquivos(dir: string): string[] {
    return readdirSync(dir).flatMap((nome) => {
      const caminho = join(dir, nome);
      return statSync(caminho).isDirectory() ? arquivos(caminho) : [caminho];
    });
  }

  it("a lista de ROTAS deste spec é exatamente a pasta (nada a mais, nada a menos)", () => {
    const raiz = join(process.cwd(), "server", "api", "processos", "[id]", "documentos");
    const naPasta = arquivos(raiz)
      .map((a) => relative(raiz, a).replaceAll("\\", "/"))
      .sort();
    expect(naPasta).toEqual(ROTAS.map((r) => r.arquivo).sort());
  });
});

// [quem, usuário, pode LER (listar e baixar), pode ESCREVER (enviar, confirmar e apagar)]
const QUADRO: Array<[string, AuthUser | null | undefined, boolean, boolean]> = [
  ["administrador", usuario("administrador"), true, true],
  ["operacional", usuario("operacional"), true, true],
  ["sócio", usuario("socio"), true, true],
  ["consultor (no próprio processo)", usuario("consultor"), true, false],
  ["conta só-leitura (operacional, processos = ver)", usuario("operacional", { permissoes: mapa("ver") }), true, false],
  ["conta só-leitura (sócio, processos = ver)", usuario("socio", { permissoes: mapa("ver") }), true, false],
  ["operacional com processos = editar", usuario("operacional", { permissoes: mapa("editar") }), true, true],
  ["sócio com processos = nenhum", usuario("socio", { permissoes: mapa("nenhum") }), false, false],
  ["operacional com processos = nenhum", usuario("operacional", { permissoes: mapa("nenhum") }), false, false],
  ["sócio com mapa SEM a chave processos (fail-closed)", usuario("socio", { permissoes: { pagamentos: "editar" } }), false, false],
  ["sem login", null, false, false],
];

describe("middleware (autorizarApi): GET = ver, os outros métodos = editar", () => {
  for (const rota of ROTAS) {
    it.each(QUADRO)(`${rota.metodo} ${rota.caminho.replace(PROCESSO, ":id").replace(/[0-9a-f-]{36}/, ":documentoId")} — %s`, (_nome, user, lê, escreve) => {
      const decisao = autorizarApi(user, rota.caminho, rota.metodo);
      const esperado = rota.escrita ? escreve : lê;
      expect(decisao.permitido).toBe(esperado);
      if (!esperado) expect(decisao).toMatchObject({ status: user ? 403 : 401 });
    });
  }
});

describe("handler (2ª camada), chamado direto sem o middleware: o mesmo quadro", () => {
  function cenario(rota: Rota): void {
    semearDoc({ id: DOC_CONFIRMADO });
    semearDoc({ id: DOC_PENDENTE, enviado_em: null });
    aoProcesso(PROCESSO, rota.arquivo.includes("confirmar") ? DOC_PENDENTE : DOC_CONFIRMADO);
    h.query = { modo: "abrir" };
    h.body = { arquivos: [{ nome: "novo.pdf", tamanho: 10, tipo: "application/pdf" }] };
  }

  for (const rota of ROTAS) {
    it.each([...QUADRO, ["usuário indefinido", undefined, false, false] as (typeof QUADRO)[number]])(
      `${rota.metodo} ${rota.arquivo} — %s`,
      async (_nome, user, lê, escreve) => {
        cenario(rota);
        const permitido = rota.escrita ? escreve : lê;
        const status = await statusDe(chamar(rota, user));
        if (permitido) expect(status).toBe(200);
        else expect(status).toBe(user ? 403 : 401);
      },
    );
  }

  it("quem é barrado não toca no banco nem no Storage", async () => {
    for (const rota of ROTAS) {
      for (const [nome, user, lê, escreve] of QUADRO) {
        if (rota.escrita ? escreve : lê) continue;
        cenario(rota);
        fake.chamadas.length = 0;
        storage.chamadas.length = 0;
        await statusDe(chamar(rota, user));
        expect(fake.chamadas, `${rota.arquivo} / ${nome}`).toEqual([]);
        expect(storage.chamadas, `${rota.arquivo} / ${nome}`).toEqual([]);
      }
    }
  });
});

describe("o escopo do consultor: só os PRÓPRIOS processos", () => {
  const LEITURAS: Rota[] = ROTAS.filter((r) => !r.escrita);

  function alheio(rota: Rota): void {
    semearDoc({ id: DOC_CONFIRMADO, processo_id: ALHEIO, caminho: `processos/${ALHEIO}/${DOC_CONFIRMADO}-laudo.pdf` });
    aoProcesso(ALHEIO, DOC_CONFIRMADO);
    h.query = { modo: "abrir" };
    void rota;
  }

  it.each(LEITURAS.map((r) => [r.arquivo, r] as const))("%s: processo de OUTRO consultor = 404, igual ao de um processo que não existe", async (_a, rota) => {
    alheio(rota);
    const doAlheio = await erroDe(chamar(rota, DANI));
    aoProcesso("proc_99999999-9999-4999-8999-999999999999", DOC_CONFIRMADO);
    const inexistente = await erroDe(chamar(rota, DANI));
    expect(doAlheio.status).toBe(404);
    expect(doAlheio).toEqual(inexistente);
    expect(doAlheio.msg).toBe("Processo não encontrado.");
  });

  it("nada é lido do Storage quando o processo é de outro consultor", async () => {
    for (const rota of LEITURAS) {
      alheio(rota);
      storage.chamadas.length = 0;
      await statusDe(chamar(rota, DANI));
      expect(storage.chamadas, rota.arquivo).toEqual([]);
    }
  });

  it("o mesmo processo e o mesmo documento: o dono vê, o outro consultor não, o administrador vê", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    aoProcesso(PROCESSO, DOC_CONFIRMADO);
    h.query = { modo: "baixar" };
    expect(await statusDe(chamar(urlGet as Handler, DANI))).toBe(200);
    expect(await statusDe(chamar(urlGet as Handler, usuario("consultor", { consultorNome: "Beto" })))).toBe(404);
    expect(await statusDe(chamar(urlGet as Handler, ADM))).toBe(200);
    expect((await chamar<RespostaListaDeDocumentos>(listarGet as Handler, DANI)).documentos).toHaveLength(1);
    expect(await statusDe(chamar(listarGet as Handler, usuario("consultor", { consultorNome: "Beto" })))).toBe(404);
  });

  it("consultor sem nome vinculado não vê nem o processo que também está sem consultor", async () => {
    fake.tabelas.follow_up = [linhaProcesso(PROCESSO, "")];
    aoProcesso(PROCESSO);
    expect(await statusDe(chamar(listarGet as Handler, usuario("consultor", { consultorNome: undefined })))).toBe(404);
    expect(await statusDe(chamar(listarGet as Handler, usuario("consultor", { consultorNome: "" })))).toBe(404);
  });

  it("o consultor nunca escreve, nem no próprio processo", async () => {
    for (const rota of ROTAS.filter((r) => r.escrita)) {
      semearDoc({ id: DOC_CONFIRMADO });
      semearDoc({ id: DOC_PENDENTE, enviado_em: null });
      aoProcesso(PROCESSO, rota.arquivo.includes("confirmar") ? DOC_PENDENTE : DOC_CONFIRMADO);
      h.body = { arquivos: [{ nome: "x.pdf", tamanho: 1 }] };
      expect(await statusDe(chamar(rota, DANI)), rota.arquivo).toBe(403);
      fake.tabelas[TABELA] = [];
    }
  });
});

// ── Preparar ────────────────────────────────────────────────────────────────────────────────────────────────

const pedido = (...nomes: Array<string | { nome: string; tamanho?: number; tipo?: string }>) => ({
  arquivos: nomes.map((n) => (typeof n === "string" ? { nome: n, tamanho: 1000, tipo: "application/pdf" } : { tamanho: 1000, ...n })),
});

describe("POST /api/processos/:id/documentos (preparar)", () => {
  beforeEach(() => aoProcesso());

  it("cria os registros PENDENTES e devolve, por arquivo, o id e o necessário para o envio direto (só isso)", async () => {
    h.body = pedido("Relatório final.PDF", { nome: "foto.png", tamanho: 2048, tipo: "image/png" });
    const r = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, OPERACIONAL);

    expect(r.documentos).toHaveLength(2);
    expect(Object.keys(r)).toEqual(["documentos"]);
    const linhas = fake.linhas(TABELA) as unknown as Doc[];
    expect(linhas).toHaveLength(2);

    r.documentos.forEach((d, i) => {
      expect(Object.keys(d).sort()).toEqual(["envio", "id", "nomeOriginal", "tamanho"]);
      expect(Object.keys(d.envio).sort()).toEqual(["caminho", "token"]);
      const linha = linhas.find((l) => l.id === d.id)!;
      expect(linha).toMatchObject({
        processo_id: PROCESSO,
        nome_original: d.nomeOriginal,
        tamanho: d.tamanho,
        enviado_por: "u_operacional",
        enviado_por_nome: "Pessoa operacional",
        enviado_em: null,
        excluido_em: null,
      });
      expect(linha.caminho).toBe(d.envio.caminho);
      expect(d.envio.caminho).toMatch(new RegExp(`^processos/${PROCESSO}/${d.id}-[A-Za-z0-9._-]+$`));
      expect(d.envio.token).toBeTruthy();
      expect(d.nomeOriginal).toBe(i === 0 ? "Relatório final.PDF" : "foto.png");
    });
    expect(linhas.find((l) => l.id === r.documentos[1]!.id)).toMatchObject({ tipo_mime: "image/png", tamanho: 2048 });
    expect(r.documentos[0]!.envio.caminho).toContain("Relatorio_final.PDF");
  });

  it("o token vale para o navegador enviar o arquivo; sem upsert (não sobrescreve nada que já exista)", async () => {
    h.body = pedido("a.pdf");
    const { documentos } = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM);
    const d = documentos[0]!;
    expect(storage.chamadas).toHaveLength(1);
    expect(storage.chamadas[0]).toMatchObject({ op: "createSignedUploadUrl", bucket: DOCUMENTOS_BUCKET, caminhos: [d.envio.caminho] });
    expect(storage.chamadas[0]!.opcoes).toBeUndefined();
    expect(storage.enviar(DOCUMENTOS_BUCKET, d.envio.caminho, d.envio.token, 1000, "application/pdf").ok).toBe(true);
    expect(storage.enviar(DOCUMENTOS_BUCKET, d.envio.caminho, d.envio.token, 5, "application/pdf").ok).toBe(false); // 2º envio: recusado
  });

  it("registra o nome da conta; sem nome, o e-mail antes do @", async () => {
    h.body = pedido("a.pdf");
    await chamar(prepararPost as Handler, usuario("operacional", { nome: undefined, email: "maria.silva@x.com" }));
    expect((fake.linhas(TABELA)[0] as unknown as Doc).enviado_por_nome).toBe("maria.silva");
  });

  it("nunca mexe no processo (os documentos não mudam follow_up.updated_at)", async () => {
    h.body = pedido("a.pdf");
    await chamar(prepararPost as Handler, ADM);
    expect(fake.linhas("follow_up").find((p) => p.id === PROCESSO)!.updated_at).toBe("2026-11-02T12:00:00.000Z");
    expect(fake.chamadas.filter((c) => c.tabela === "follow_up" && c.op !== "select")).toEqual([]);
  });

  it("normaliza o nome que o navegador mandou (caminho, bidi) antes de gravar", async () => {
    h.body = pedido("C:\\fakepath\\..\\laudo\u202E.pdf. ");
    const { documentos } = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM);
    expect(documentos[0]!.nomeOriginal).toBe("laudo.pdf");
    expect(documentos[0]!.envio.caminho).not.toContain("..");
  });

  describe("recusas (nada é gravado, o Storage não é tocado)", () => {
    async function recusado(corpo: unknown, status = 400) {
      h.body = corpo;
      const e = await erroDe(chamar(prepararPost as Handler, ADM));
      expect(e.status).toBe(status);
      expect(fake.linhas(TABELA)).toHaveLength(0);
      expect(storage.chamadas).toEqual([]);
      expect(fake.chamadas.filter((c) => c.tabela === TABELA)).toEqual([]);
      return e;
    }

    it("programa bloqueado: recusa o pedido INTEIRO e diz qual arquivo", async () => {
      const e = await recusado(pedido("a.pdf", "b.pdf", "Instalador do Fornecedor.EXE", "d.pdf"));
      expect(e.msg).toContain("Instalador do Fornecedor.EXE");
      expect(e.msg).toContain("bloqueados");
      expect(e.data).toEqual({ motivo: "bloqueado", indice: 2, arquivo: "Instalador do Fornecedor.EXE" });
    });

    it.each([["a.exe"], ["a.msi"], ["a.bat"], ["a.scr"], ["a.ps1"], ["a.vbs"], ["a.js"], ["a.pdf.exe"], ["a.PDF.Exe"], ["a.exe. "], ["pasta/a.exe"]])("%s é recusado", async (nome) => {
      await recusado(pedido(nome));
    });

    it.each([["a.cmd"], ["a.jar"], ["a.dll"], ["a.hta"], ["a.LNK"], ["a.pdf.URL"], ["a.reg"], ["a.inf"], ["a.sh"], ["a.apk"], ["a.msix"], ["a.appx"], [".lnk"], ["a.msc"]])(
      "%s (da lista ampliada em 01/12) é recusado",
      async (nome) => {
        const e = await recusado(pedido("ok.pdf", nome));
        expect(e.data).toMatchObject({ motivo: "bloqueado", indice: 1 });
      },
    );

    it.each([["a.iso"], ["a.img"], ["a.vhd"], ["a.docm"], ["a.xlsm"], ["a.pptm"], ["a.html"], ["a.svg"], ["a.xml"], ["a.zip"]])("%s é aceito (liberado de propósito)", async (nome) => {
      h.body = pedido(nome);
      const r = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM);
      expect(r.documentos).toHaveLength(1);
      expect(fake.linhas(TABELA)).toHaveLength(1);
    });

    it("mais de 10 arquivos, e nenhum arquivo", async () => {
      await recusado(pedido(...Array.from({ length: 11 }, (_, i) => `a${i}.pdf`)));
      await recusado({ arquivos: [] });
    });

    it("exatamente 10 arquivos passam", async () => {
      h.body = pedido(...Array.from({ length: 10 }, (_, i) => `a${i}.pdf`));
      const r = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM);
      expect(r.documentos).toHaveLength(10);
      expect(fake.linhas(TABELA)).toHaveLength(10);
      expect(new Set(r.documentos.map((d) => d.id)).size).toBe(10);
      expect(new Set(r.documentos.map((d) => d.envio.caminho)).size).toBe(10);
    });

    it.each([[0], [-1], [1.5], [TAMANHO_MAXIMO_DOCUMENTO_BYTES + 1], ["100"], [null]])("tamanho %j", async (tamanho) => {
      await recusado({ arquivos: [{ nome: "a.pdf", tamanho }] });
    });

    it("o limite de 25 MB exato passa", async () => {
      h.body = pedido({ nome: "grande.pdf", tamanho: TAMANHO_MAXIMO_DOCUMENTO_BYTES });
      expect((await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM)).documentos).toHaveLength(1);
    });

    it.each([[undefined], [null], ["texto"], [[]], [{}], [{ arquivos: "a.pdf" }], [{ arquivos: [null] }], [{ arquivos: [{ tamanho: 1 }] }], [{ arquivos: [{ nome: "...", tamanho: 1 }] }]])(
      "corpo inválido %j",
      async (corpo) => {
        await recusado(corpo);
      },
    );

    it("nome de 256 caracteres", async () => {
      await recusado(pedido(`${"a".repeat(252)}.pdf`));
    });

    it.each([["../x"], ["a b"], ["a/b"], ["a.b"], ["é"]])("id de processo inválido %j = 400, sem consultar nada", async (id) => {
      aoProcesso(id);
      h.body = pedido("a.pdf");
      const e = await erroDe(chamar(prepararPost as Handler, ADM));
      expect(e.status).toBe(400);
      expect(fake.chamadas).toEqual([]);
    });

    it("processo que não existe = 404", async () => {
      aoProcesso("proc_99999999-9999-4999-8999-999999999999");
      const e = await recusado(pedido("a.pdf"), 404);
      expect(e.msg).toBe("Processo não encontrado.");
    });
  });

  describe("se algo falhar no meio, os registros DESTE pedido são desfeitos", () => {
    it("o Storage falha no 3º arquivo: nenhum registro do pedido sobra, os de antes ficam", async () => {
      const antes = semearDoc({ id: DOC_CONFIRMADO });
      const pendenteAntes = semearDoc({ id: DOC_PENDENTE, enviado_em: null, objeto: false });
      storage.falhar("createSignedUploadUrl", "storage fora do ar", { depois: 2 });
      h.body = pedido("a.pdf", "b.pdf", "c.pdf");
      const e = await erroDe(chamar(prepararPost as Handler, ADM));
      expect(e.status).toBe(502);
      expect((fake.linhas(TABELA) as unknown as Doc[]).map((l) => l.id).sort()).toEqual([antes.id, pendenteAntes.id].sort());
    });

    it("o INSERT falha: nada no Storage, nada no banco", async () => {
      fake.falhar(TABELA, "insert", "boom");
      h.body = pedido("a.pdf", "b.pdf");
      const e = await erroDe(chamar(prepararPost as Handler, ADM).catch((x) => Promise.reject(x)));
      expect(e.status === 500 || e.status === 0).toBe(true);
      expect(fake.linhas(TABELA)).toHaveLength(0);
      expect(storage.chamadas).toEqual([]);
    });

    it("se até o desfazer falhar, o erro devolvido é o ORIGINAL e a falha do desfazer só vai para o log", async () => {
      storage.falhar("createSignedUploadUrl", "storage fora do ar");
      fake.falhar(TABELA, "delete", "não deu para apagar");
      h.body = pedido("a.pdf");
      const e = await erroDe(chamar(prepararPost as Handler, ADM));
      expect(e.status).toBe(502);
      expect(e.msg).not.toContain("apagar");
      expect(console.error).toHaveBeenCalled();
    });

    it("o desfazer só apaga registros PENDENTES deste pedido", async () => {
      const confirmado = semearDoc({ id: DOC_CONFIRMADO });
      storage.falhar("createSignedUploadUrl", "fora do ar");
      h.body = pedido("a.pdf");
      await statusDe(chamar(prepararPost as Handler, ADM));
      expect(linhaDoc(confirmado.id)).toBeTruthy();
    });

    it("o erro do Storage não vaza o caminho interno na resposta", async () => {
      storage.falhar("createSignedUploadUrl", `quota excedida em processos/${PROCESSO}/segredo.pdf`);
      h.body = pedido("a.pdf");
      const e = await erroDe(chamar(prepararPost as Handler, ADM));
      expect(e.msg).not.toContain("processos/");
      expect(e.msg).not.toContain("segredo");
    });
  });
});

// ── Confirmar ───────────────────────────────────────────────────────────────────────────────────────────────

describe("POST /api/processos/:id/documentos/:documentoId/confirmar", () => {
  /** Faz o fluxo real: preparar e o navegador enviando o arquivo com o token; devolve o documento preparado. */
  async function prepararEEnviar(tamanhoReal: number | null, tipo: string | null = "application/pdf", metadata: Record<string, unknown> = {}, declarado = 1000) {
    aoProcesso();
    h.body = pedido({ nome: "laudo.pdf", tamanho: declarado, tipo: "application/pdf" });
    const { documentos } = await chamar<RespostaPreparoDeDocumentos>(prepararPost as Handler, ADM);
    const d = documentos[0]!;
    if (tamanhoReal !== null) storage.enviar(DOCUMENTOS_BUCKET, d.envio.caminho, d.envio.token, tamanhoReal, tipo, metadata);
    aoProcesso(PROCESSO, d.id);
    fake.chamadas.length = 0;
    storage.chamadas.length = 0;
    return d;
  }

  it("confere o objeto no Storage e só então marca enviado_em, com o tamanho e o tipo que o Storage informa", async () => {
    const d = await prepararEEnviar(1000, "image/png");
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    expect(r.documento).toEqual({
      id: d.id,
      nomeOriginal: "laudo.pdf",
      tamanho: 1000,
      tipoMime: "image/png",
      enviadoEm: "2026-12-01T15:00:00.000Z",
      enviadoPorNome: "Pessoa administrador",
      abreNoNavegador: false, // laudo.pdf com o tipo guardado image/png: não abre
    });
    expect(linhaDoc(d.id)).toMatchObject({ enviado_em: "2026-12-01T15:00:00.000Z", tipo_mime: "image/png", tamanho: 1000 });
    expect(storage.chamadas.map((c) => c.op)).toEqual(["info"]);
  });

  it("um PDF de verdade confirma e abre", async () => {
    await prepararEEnviar(1000, "application/pdf");
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, OPERACIONAL);
    expect(r.documento.abreNoNavegador).toBe(true);
    expect(Object.keys(r.documento).sort()).toEqual(["abreNoNavegador", "enviadoEm", "enviadoPorNome", "id", "nomeOriginal", "tamanho", "tipoMime"]);
  });

  it("sem tipo no Storage, guarda null (nunca o tipo que o navegador declarou) e não abre", async () => {
    const d = await prepararEEnviar(1000, null);
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    expect(r.documento.tipoMime).toBeNull();
    expect(r.documento.abreNoNavegador).toBe(false);
    expect(linhaDoc(d.id).tipo_mime).toBeNull();
  });

  it("é idempotente: confirmar de novo devolve o mesmo documento, sem tocar no Storage nem mudar enviado_em", async () => {
    const d = await prepararEEnviar(1000);
    const primeira = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    vi.setSystemTime(new Date("2026-12-02T15:00:00.000Z"));
    storage.chamadas.length = 0;
    fake.chamadas.length = 0;
    const segunda = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, OPERACIONAL);
    expect(segunda).toEqual(primeira);
    expect(linhaDoc(d.id).enviado_em).toBe("2026-12-01T15:00:00.000Z");
    expect(storage.chamadas).toEqual([]);
    expect(fake.chamadas.filter((c) => c.op !== "select")).toEqual([]);
  });

  it.each([[999], [1001], [1], [TAMANHO_MAXIMO_DOCUMENTO_BYTES + 1], [TAMANHO_MAXIMO_DOCUMENTO_BYTES]])(
    "tamanho no Storage = %j (declarado 1000): descarta o objeto e o registro e responde 409",
    async (real) => {
      const d = await prepararEEnviar(real);
      const e = await erroDe(chamar(confirmarPost as Handler, ADM));
      expect(e.status).toBe(409);
      expect(e.data).toEqual({ motivo: "tamanho" });
      expect(e.msg).toContain("laudo.pdf");
      expect(linhaDoc(d.id)).toBeUndefined();
      expect(storage.existe(DOCUMENTOS_BUCKET, d.envio.caminho)).toBe(false);
    },
  );

  it("o `metadata` do Storage é escrito por quem envia: NÃO vale (tamanho e tipo vêm de size e contentType)", async () => {
    const d = await prepararEEnviar(5, "application/pdf", { size: 1000, mimetype: "application/pdf", contentLength: 1000 });
    const e = await erroDe(chamar(confirmarPost as Handler, ADM));
    expect(e.status).toBe(409);
    expect(linhaDoc(d.id)).toBeUndefined();
    expect(storage.existe(DOCUMENTOS_BUCKET, d.envio.caminho)).toBe(false);
  });

  it("o arquivo não chegou: remove o registro pendente e responde 409 (ausente)", async () => {
    const d = await prepararEEnviar(null);
    const e = await erroDe(chamar(confirmarPost as Handler, ADM));
    expect(e.status).toBe(409);
    expect(e.data).toEqual({ motivo: "ausente" });
    expect(linhaDoc(d.id)).toBeUndefined();
    expect(storage.chamadas.some((c) => c.op === "remove")).toBe(true); // o "se houver" do objeto
  });

  it("Storage fora do ar: 502 e NADA é descartado (o registro continua pendente e o arquivo continua lá)", async () => {
    const d = await prepararEEnviar(1000);
    storage.falhar("info", "gateway timeout", { status: 504, statusCode: "504" });
    const e = await erroDe(chamar(confirmarPost as Handler, ADM));
    expect(e.status).toBe(502);
    expect(linhaDoc(d.id)).toMatchObject({ enviado_em: null });
    expect(storage.existe(DOCUMENTOS_BUCKET, d.envio.caminho)).toBe(true);
    expect(storage.chamadas.some((c) => c.op === "remove")).toBe(false);
  });

  it("'bucket não encontrado' é defeito de configuração, não arquivo ausente: 502 e nada é descartado", async () => {
    const d = await prepararEEnviar(1000);
    storage.falhar("info", "Bucket not found", { status: 404, statusCode: "404" });
    const e = await erroDe(chamar(confirmarPost as Handler, ADM));
    expect(e.status).toBe(502);
    expect(linhaDoc(d.id)).toBeTruthy();
  });

  it("não deu para remover o arquivo recusado: o registro pendente FICA (a exclusão do processo ainda o acha)", async () => {
    const d = await prepararEEnviar(999);
    storage.falhar("remove", "storage fora do ar");
    const e = await erroDe(chamar(confirmarPost as Handler, ADM));
    expect(e.status).toBe(502);
    expect(linhaDoc(d.id)).toMatchObject({ enviado_em: null });
    expect(storage.existe(DOCUMENTOS_BUCKET, d.envio.caminho)).toBe(true);
  });

  it("corrida: outra confirmação chegou durante a conferência do 'ausente' — o documento confirmado FICA, com o arquivo", async () => {
    const d = await prepararEEnviar(null);
    fake.antes(TABELA, "delete", () => {
      storage.enviar(DOCUMENTOS_BUCKET, d.envio.caminho, "x", 0, null); // (token errado: nada entra)
      Object.assign(linhaDoc(d.id), { enviado_em: "2026-12-01T14:59:00.000Z" });
    });
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    expect(r.documento.enviadoEm).toBe("2026-12-01T14:59:00.000Z");
    expect(linhaDoc(d.id)).toBeTruthy();
    expect(storage.chamadas.some((c) => c.op === "remove")).toBe(false);
  });

  it("corrida: outra confirmação ganhou entre a conferência e a gravação — vale a dela", async () => {
    const d = await prepararEEnviar(1000);
    fake.antes(TABELA, "update", () => Object.assign(linhaDoc(d.id), { enviado_em: "2026-12-01T14:59:00.000Z" }));
    const r = await chamar<{ documento: DocumentoDoProcesso }>(confirmarPost as Handler, ADM);
    expect(r.documento.enviadoEm).toBe("2026-12-01T14:59:00.000Z");
  });

  it("documento de OUTRO processo = 404, sem tocar em nada", async () => {
    const alheio = semearDoc({ id: DOC_PENDENTE, processo_id: ALHEIO, enviado_em: null });
    aoProcesso(PROCESSO, alheio.id);
    const e = await erroDe(chamar(confirmarPost as Handler, ADM));
    expect(e).toMatchObject({ status: 404, msg: "Documento não encontrado." });
    expect(storage.chamadas).toEqual([]);
    expect(linhaDoc(alheio.id)).toMatchObject({ enviado_em: null });
  });

  it("documento já apagado (pendente ou confirmado) = 404", async () => {
    semearDoc({ id: DOC_PENDENTE, enviado_em: null, excluido_em: "2026-12-01T10:00:00.000Z", excluido_por: "u", excluido_por_nome: "Fulano" });
    semearDoc({ id: DOC_CONFIRMADO, excluido_em: "2026-12-01T10:00:00.000Z", excluido_por: "u", excluido_por_nome: "Fulano" });
    for (const id of [DOC_PENDENTE, DOC_CONFIRMADO]) {
      aoProcesso(PROCESSO, id);
      expect(await statusDe(chamar(confirmarPost as Handler, ADM))).toBe(404);
    }
    expect(storage.chamadas).toEqual([]);
  });

  it.each([["não-é-uuid"], ["../../x"], [uuid(1).slice(1)], [""]])("id de documento inválido %j = 404 sem consultar o banco de documentos", async (id) => {
    aoProcesso(PROCESSO, id);
    expect(await statusDe(chamar(confirmarPost as Handler, ADM))).toBe(404);
    expect(fake.chamadas.filter((c) => c.tabela === TABELA)).toEqual([]);
  });

  it("documento que não existe = 404; id de processo inválido = 400", async () => {
    aoProcesso(PROCESSO, uuid(777));
    expect(await statusDe(chamar(confirmarPost as Handler, ADM))).toBe(404);
    aoProcesso("../x", uuid(777));
    expect(await statusDe(chamar(confirmarPost as Handler, ADM))).toBe(400);
  });

  it("não mexe em follow_up", async () => {
    await prepararEEnviar(1000);
    await chamar(confirmarPost as Handler, ADM);
    expect(fake.chamadas.filter((c) => c.tabela === "follow_up" && c.op !== "select")).toEqual([]);
  });
});

// ── Listar ──────────────────────────────────────────────────────────────────────────────────────────────────

describe("GET /api/processos/:id/documentos (listar)", () => {
  beforeEach(() => aoProcesso());

  it("só os CONFIRMADOS e NÃO apagados deste processo, os mais recentes primeiro", async () => {
    semearDoc({ id: uuid(11), nome_original: "antigo.pdf", enviado_em: "2026-11-01T10:00:00.000Z" });
    semearDoc({ id: uuid(12), nome_original: "novo.pdf", enviado_em: "2026-11-30T10:00:00.000Z" });
    semearDoc({ id: uuid(13), nome_original: "meio.pdf", enviado_em: "2026-11-15T10:00:00.000Z" });
    semearDoc({ id: uuid(14), nome_original: "pendente.pdf", enviado_em: null });
    semearDoc({ id: uuid(15), nome_original: "apagado.pdf", excluido_em: "2026-11-20T10:00:00.000Z", excluido_por: "u_x", excluido_por_nome: "X" });
    semearDoc({ id: uuid(16), nome_original: "de-outro-processo.pdf", processo_id: ALHEIO });
    const r = await chamar<RespostaListaDeDocumentos>(listarGet as Handler, ADM);
    expect(r.documentos.map((d) => d.nomeOriginal)).toEqual(["novo.pdf", "meio.pdf", "antigo.pdf"]);
  });

  it("devolve só id, nome, tamanho, tipo, data, quem enviou e se abre — NUNCA o caminho", async () => {
    const doc = semearDoc({ id: uuid(11) });
    const r = await chamar<RespostaListaDeDocumentos>(listarGet as Handler, ADM);
    expect(r).toEqual({
      documentos: [
        {
          id: uuid(11),
          nomeOriginal: "laudo.pdf",
          tamanho: 1000,
          tipoMime: "application/pdf",
          enviadoEm: "2026-11-30T12:00:00.000Z",
          enviadoPorNome: "Pessoa administrador",
          abreNoNavegador: true,
        },
      ],
    });
    const texto = JSON.stringify(r);
    expect(texto).not.toContain(doc.caminho);
    expect(texto).not.toContain("processos/");
    expect(texto).not.toContain("caminho");
    expect(texto).not.toContain("enviado_por\"");
    expect(texto).not.toContain("u_administrador"); // nem o id de quem enviou
  });

  it("o caminho nem sai do banco (a lista não pede a coluna)", async () => {
    semearDoc({ id: uuid(11) });
    fake.selects.length = 0;
    await chamar(listarGet as Handler, ADM);
    const colunas = fake.selects.filter((s) => s.tabela === TABELA).map((s) => s.colunas ?? "*");
    expect(colunas.length).toBeGreaterThan(0);
    for (const c of colunas) {
      expect(c).not.toBe("*");
      expect(c).not.toContain("caminho");
    }
  });

  it("o indicador 'abre no navegador' vem da extensão E do tipo guardado", async () => {
    semearDoc({ id: uuid(21), nome_original: "a.pdf", tipo_mime: "application/pdf", enviado_em: "2026-11-01T01:00:00.000Z" });
    semearDoc({ id: uuid(22), nome_original: "b.png", tipo_mime: "image/png", enviado_em: "2026-11-01T02:00:00.000Z" });
    semearDoc({ id: uuid(23), nome_original: "c.html", tipo_mime: "text/html", enviado_em: "2026-11-01T03:00:00.000Z" });
    semearDoc({ id: uuid(24), nome_original: "d.svg", tipo_mime: "image/svg+xml", enviado_em: "2026-11-01T04:00:00.000Z" });
    semearDoc({ id: uuid(25), nome_original: "e.pdf", tipo_mime: "text/html", enviado_em: "2026-11-01T05:00:00.000Z" });
    semearDoc({ id: uuid(26), nome_original: "f.xml", tipo_mime: "application/xml", enviado_em: "2026-11-01T06:00:00.000Z" });
    semearDoc({ id: uuid(27), nome_original: "g.pdf", tipo_mime: null, enviado_em: "2026-11-01T07:00:00.000Z" });
    const r = await chamar<RespostaListaDeDocumentos>(listarGet as Handler, ADM);
    const abre = Object.fromEntries(r.documentos.map((d) => [d.nomeOriginal, d.abreNoNavegador]));
    expect(abre).toEqual({ "a.pdf": true, "b.png": true, "c.html": false, "d.svg": false, "e.pdf": false, "f.xml": false, "g.pdf": false });
  });

  it("lista vazia", async () => {
    expect(await chamar(listarGet as Handler, ADM)).toEqual({ documentos: [] });
  });

  it("não perde documentos além do teto de 1000 linhas por consulta (pagina)", async () => {
    const total = TETO_LINHAS_POR_CONSULTA + 205;
    const dia = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
    for (let i = 0; i < total; i++) semearDoc({ id: uuid(10_000 + i), nome_original: `d${i}.pdf`, enviado_em: dia(i), objeto: false });
    const r = await chamar<RespostaListaDeDocumentos>(listarGet as Handler, ADM);
    expect(r.documentos).toHaveLength(total);
    expect(r.documentos[0]!.nomeOriginal).toBe(`d${total - 1}.pdf`);
    expect(r.documentos.at(-1)!.nomeOriginal).toBe("d0.pdf");
  });

  it("não toca no Storage e não mexe em follow_up", async () => {
    semearDoc({ id: uuid(11) });
    await chamar(listarGet as Handler, ADM);
    expect(storage.chamadas).toEqual([]);
    expect(fake.chamadas.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("id de processo inválido = 400; processo que não existe = 404", async () => {
    aoProcesso("a b");
    expect(await statusDe(chamar(listarGet as Handler, ADM))).toBe(400);
    aoProcesso("proc_99999999-9999-4999-8999-999999999999");
    expect(await statusDe(chamar(listarGet as Handler, ADM))).toBe(404);
  });

  it("o consultor vê os documentos do PRÓPRIO processo", async () => {
    semearDoc({ id: uuid(11) });
    const r = await chamar<RespostaListaDeDocumentos>(listarGet as Handler, DANI);
    expect(r.documentos).toHaveLength(1);
  });
});

// ── URL de leitura ──────────────────────────────────────────────────────────────────────────────────────────

describe("GET /api/processos/:id/documentos/:documentoId/url?modo=abrir|baixar", () => {
  const ler = (modo: unknown, user: AuthUser = ADM) => {
    h.query = { modo };
    return chamar<{ url: string; modo: string; nomeOriginal: string; expiraEmSegundos: number }>(urlGet as Handler, user);
  };
  beforeEach(() => aoProcesso(PROCESSO, DOC_CONFIRMADO));

  it("abrir um PDF: URL de ~60 s SEM download, modo 'abrir', sem cache", async () => {
    const doc = semearDoc({ id: DOC_CONFIRMADO });
    const r = await ler("abrir");
    expect(r).toEqual({ url: expect.any(String), modo: "abrir", nomeOriginal: "laudo.pdf", expiraEmSegundos: 60 });
    expect(new URL(r.url).searchParams.has("download")).toBe(false);
    expect(storage.chamadas).toEqual([{ bucket: DOCUMENTOS_BUCKET, op: "createSignedUrl", caminhos: [doc.caminho], opcoes: { expiraEm: 60 } }]);
    expect(h.cabecalhos["Cache-Control"]).toBe("no-store");
  });

  it("baixar: a URL leva o nome ORIGINAL (codificado uma vez só, com acento, espaço e símbolos)", async () => {
    const nome = "Relatório final (v2) #1 & 100%+ação.pdf";
    semearDoc({ id: DOC_CONFIRMADO, nome_original: nome });
    const r = await ler("baixar");
    expect(r.modo).toBe("baixar");
    expect(new URL(r.url).searchParams.get("download")).toBe(nome);
    expect(r.url).toContain(`download=${encodeURIComponent(nome)}`);
    // (O "%" do nome vira %25 UMA vez; a dupla codificação seria %25C3 no lugar de %C3 e %2525 no lugar de %25.)
    expect(r.url).not.toContain("%25C3");
    expect(r.url).not.toContain("%2525");
    expect(new URL(r.url).searchParams.get("token")).toBeTruthy();
  });

  it("a opção `download` da biblioteca NÃO é usada (ela codifica o nome duas vezes)", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    await ler("baixar");
    expect(storage.chamadas[0]!.opcoes).toEqual({ expiraEm: 60 });
  });

  it.each([
    ["pagina.html", "text/html"],
    ["pagina.htm", "text/html"],
    ["desenho.svg", "image/svg+xml"],
    ["dados.xml", "application/xml"],
    ["planilha.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["fake.pdf", "text/html"],
    ["fake.png", "image/svg+xml"],
    ["pagina.html", "application/pdf"],
    ["sem-tipo.pdf", null],
  ])("pedir 'abrir' %s (%s) devolve o DOWNLOAD", async (nome, tipo) => {
    semearDoc({ id: DOC_CONFIRMADO, nome_original: nome, tipo_mime: tipo });
    const r = await ler("abrir");
    expect(r.modo).toBe("baixar");
    expect(new URL(r.url).searchParams.get("download")).toBe(nome);
  });

  it.each([
    ["a.pdf", "application/pdf"],
    ["a.png", "image/png"],
    ["a.JPG", "image/jpeg"],
    ["a.jpeg", "image/jpeg"],
    ["a.webp", "image/webp"],
    ["a.gif", "image/gif"],
  ])("pedir 'abrir' %s (%s) abre", async (nome, tipo) => {
    semearDoc({ id: DOC_CONFIRMADO, nome_original: nome, tipo_mime: tipo });
    const r = await ler("abrir");
    expect(r.modo).toBe("abrir");
    expect(new URL(r.url).searchParams.has("download")).toBe(false);
  });

  it.each([[undefined], [""], ["ver"], ["ABRIR"], [["abrir"]], [null]])("modo %j = 400, sem consultar nada", async (modo) => {
    semearDoc({ id: DOC_CONFIRMADO });
    const e = await erroDe(ler(modo));
    expect(e.status).toBe(400);
    expect(storage.chamadas).toEqual([]);
  });

  it("documento PENDENTE ou APAGADO = 404 (nunca gera URL)", async () => {
    semearDoc({ id: DOC_PENDENTE, enviado_em: null });
    semearDoc({ id: DOC_CONFIRMADO, excluido_em: "2026-12-01T10:00:00.000Z", excluido_por: "u", excluido_por_nome: "X" });
    for (const id of [DOC_PENDENTE, DOC_CONFIRMADO]) {
      aoProcesso(PROCESSO, id);
      expect((await erroDe(ler("baixar"))).status).toBe(404);
    }
    expect(storage.chamadas).toEqual([]);
  });

  it("documento de OUTRO processo = 404", async () => {
    semearDoc({ id: DOC_CONFIRMADO, processo_id: ALHEIO });
    const e = await erroDe(ler("baixar"));
    expect(e).toMatchObject({ status: 404, msg: "Documento não encontrado." });
    expect(storage.chamadas).toEqual([]);
  });

  it("o arquivo sumiu do Storage = 404 claro; Storage fora do ar = 502, sem vazar o caminho", async () => {
    const doc = semearDoc({ id: DOC_CONFIRMADO, objeto: false });
    const sumiu = await erroDe(ler("baixar"));
    expect(sumiu.status).toBe(404);
    expect(sumiu.msg).toContain("armazenamento");
    storage.objetos.set(`${DOCUMENTOS_BUCKET}/${doc.caminho}`, { tamanho: 1000, contentType: "application/pdf", metadata: {} });
    storage.falhar("createSignedUrl", `erro em ${doc.caminho}`);
    const fora = await erroDe(ler("baixar"));
    expect(fora.status).toBe(502);
    expect(fora.msg).not.toContain("processos/");
  });

  it("o consultor baixa os documentos do PRÓPRIO processo e não os de outro", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    expect((await ler("baixar", DANI)).modo).toBe("baixar");
    aoProcesso(ALHEIO, DOC_CONFIRMADO);
    expect((await erroDe(ler("baixar", DANI))).status).toBe(404);
  });
});

// ── Apagar ──────────────────────────────────────────────────────────────────────────────────────────────────

describe("DELETE /api/processos/:id/documentos/:documentoId (apagar)", () => {
  beforeEach(() => aoProcesso(PROCESSO, DOC_CONFIRMADO));

  it("exclusão LÓGICA: grava excluido_em, excluido_por (id) e excluido_por_nome JUNTOS; o registro e o arquivo continuam", async () => {
    const doc = semearDoc({ id: DOC_CONFIRMADO });
    const r = await chamar(apagarDelete as Handler, usuario("operacional"));
    expect(r).toEqual({ deleted: true });
    expect(linhaDoc(doc.id)).toMatchObject({
      excluido_em: "2026-12-01T15:00:00.000Z",
      excluido_por: "u_operacional",
      excluido_por_nome: "Pessoa operacional",
      enviado_em: doc.enviado_em,
      nome_original: doc.nome_original,
      caminho: doc.caminho,
    });
    expect(existeObjeto(doc)).toBe(true);
    expect(storage.chamadas.filter((c) => c.op === "remove")).toEqual([]);
  });

  it("os três campos entram no MESMO comando (nunca existe 'apagado por ninguém')", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    const vistos: Array<Record<string, unknown>> = [];
    fake.gatilho(TABELA, (_op, _antiga, nova) => {
      if (nova.excluido_em) vistos.push({ por: nova.excluido_por, nome: nova.excluido_por_nome });
    });
    await chamar(apagarDelete as Handler, ADM);
    fake.gatilho(TABELA, null);
    expect(vistos).toEqual([{ por: "u_administrador", nome: "Pessoa administrador" }]);
    expect(fake.chamadas.filter((c) => c.tabela === TABELA && c.op === "update")).toHaveLength(1);
  });

  it("sem nome na conta, grava o e-mail antes do @", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    await chamar(apagarDelete as Handler, usuario("socio", { nome: undefined, email: "joao@x.com" }));
    expect(linhaDoc(DOC_CONFIRMADO)).toMatchObject({ excluido_por: "u_socio", excluido_por_nome: "joao" });
  });

  it("some da lista e deixa de gerar URL (404)", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    await chamar(apagarDelete as Handler, ADM);
    aoProcesso();
    expect((await chamar<RespostaListaDeDocumentos>(listarGet as Handler, ADM)).documentos).toEqual([]);
    aoProcesso(PROCESSO, DOC_CONFIRMADO);
    h.query = { modo: "baixar" };
    expect(await statusDe(chamar(urlGet as Handler, ADM))).toBe(404);
  });

  it("é idempotente: apagar de novo (até por outra pessoa) não troca quem apagou primeiro", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    await chamar(apagarDelete as Handler, usuario("operacional"));
    vi.setSystemTime(new Date("2026-12-05T15:00:00.000Z"));
    fake.chamadas.length = 0;
    expect(await chamar(apagarDelete as Handler, ADM)).toEqual({ deleted: true });
    expect(linhaDoc(DOC_CONFIRMADO)).toMatchObject({ excluido_em: "2026-12-01T15:00:00.000Z", excluido_por: "u_operacional", excluido_por_nome: "Pessoa operacional" });
    expect(fake.chamadas.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("documento de OUTRO processo = 404 e nada é alterado", async () => {
    const alheio = semearDoc({ id: DOC_CONFIRMADO, processo_id: ALHEIO });
    const e = await erroDe(chamar(apagarDelete as Handler, ADM));
    expect(e).toMatchObject({ status: 404, msg: "Documento não encontrado." });
    expect(linhaDoc(alheio.id)).toMatchObject({ excluido_em: null, excluido_por: null, excluido_por_nome: null });
  });

  it("documento que não existe e id que não é uuid = 404", async () => {
    aoProcesso(PROCESSO, uuid(555));
    expect(await statusDe(chamar(apagarDelete as Handler, ADM))).toBe(404);
    aoProcesso(PROCESSO, "xyz");
    expect(await statusDe(chamar(apagarDelete as Handler, ADM))).toBe(404);
  });

  it("um envio ainda pendente também pode ser apagado (fica registrado como apagado)", async () => {
    semearDoc({ id: DOC_PENDENTE, enviado_em: null });
    aoProcesso(PROCESSO, DOC_PENDENTE);
    expect(await chamar(apagarDelete as Handler, ADM)).toEqual({ deleted: true });
    expect(linhaDoc(DOC_PENDENTE).excluido_por_nome).toBe("Pessoa administrador");
  });

  it("não mexe em follow_up (updated_at) nem nos outros documentos", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    const outro = semearDoc({ id: uuid(9) });
    await chamar(apagarDelete as Handler, ADM);
    expect(fake.linhas("follow_up").find((p) => p.id === PROCESSO)!.updated_at).toBe("2026-11-02T12:00:00.000Z");
    expect(fake.chamadas.filter((c) => c.tabela === "follow_up" && c.op !== "select")).toEqual([]);
    expect(linhaDoc(outro.id).excluido_em).toBeNull();
  });

  it("falha do banco = erro (nada pela metade)", async () => {
    semearDoc({ id: DOC_CONFIRMADO });
    fake.falhar(TABELA, "update", "boom");
    expect((await erroDe(chamar(apagarDelete as Handler, ADM).catch((x) => Promise.reject(x)))).status).toBeGreaterThanOrEqual(0);
    expect(linhaDoc(DOC_CONFIRMADO)).toMatchObject({ excluido_em: null, excluido_por: null, excluido_por_nome: null });
  });
});

// ── Excluir o PROCESSO ──────────────────────────────────────────────────────────────────────────────────────

describe("DELETE /api/processos/:id: os documentos saem de vez, e o Storage vem ANTES", () => {
  function comTresTipos() {
    const confirmado = semearDoc({ id: uuid(31) });
    const pendente = semearDoc({ id: uuid(32), enviado_em: null });
    const apagado = semearDoc({ id: uuid(33), excluido_em: "2026-11-30T10:00:00.000Z", excluido_por: "u_x", excluido_por_nome: "X" });
    const pendenteSemArquivo = semearDoc({ id: uuid(34), enviado_em: null, objeto: false });
    return { confirmado, pendente, apagado, pendenteSemArquivo };
  }
  const outroProcesso = () => semearDoc({ id: uuid(40), processo_id: ALHEIO });
  const excluir = () => {
    aoProcesso(PROCESSO);
    return chamar<{ deleted: true }>(excluirProcessoDelete as Handler, ADM);
  };

  it("remove os arquivos de TODOS os documentos (pendentes, confirmados e apagados da tela) e depois o processo; os registros saem pela cascata", async () => {
    const docs = comTresTipos();
    const alheio = outroProcesso();
    expect(await excluir()).toEqual({ deleted: true });
    for (const d of [docs.confirmado, docs.pendente, docs.apagado]) expect(existeObjeto(d), d.id).toBe(false);
    expect(fake.linhas("follow_up").map((p) => p.id)).toEqual([ALHEIO]);
    expect((fake.linhas(TABELA) as unknown as Doc[]).map((r) => r.id)).toEqual([alheio.id]);
    expect(existeObjeto(alheio)).toBe(true); // o de outro processo não é tocado
  });

  it("os arquivos já saíram quando a linha do processo é apagada (a ordem)", async () => {
    const docs = comTresTipos();
    let sobrouQuando: number | null = null;
    fake.antes("follow_up", "delete", () => {
      sobrouQuando = [docs.confirmado, docs.pendente, docs.apagado].filter(existeObjeto).length;
    });
    await excluir();
    expect(sobrouQuando).toBe(0);
  });

  it("Storage falha: a exclusão do processo ABORTA com mensagem clara, e o processo e os registros continuam", async () => {
    const docs = comTresTipos();
    storage.falhar("remove", "storage fora do ar");
    const e = await erroDe(excluir());
    expect(e).toMatchObject({ status: 502, msg: MENSAGEM_LIMPEZA_FALHOU });
    expect(e.msg).toContain("NÃO foi excluído");
    expect(fake.linhas("follow_up").map((p) => p.id).sort()).toEqual([PROCESSO, ALHEIO].sort());
    expect(fake.linhas(TABELA)).toHaveLength(4);
    expect(fake.chamadas.filter((c) => c.tabela === "follow_up" && c.op === "delete")).toEqual([]);
    expect(existeObjeto(docs.confirmado)).toBe(true);
  });

  it("e dá para tentar de novo depois que o Storage volta", async () => {
    comTresTipos();
    storage.falhar("remove", "storage fora do ar");
    await statusDe(excluir());
    expect(await excluir()).toEqual({ deleted: true });
    expect(fake.linhas("follow_up").map((p) => p.id)).toEqual([ALHEIO]);
    expect(storage.caminhosDoBucket(DOCUMENTOS_BUCKET)).toEqual([]);
  });

  it("falha no 2º lote: aborta, avisa que PARTE dos arquivos já foi apagada, e o processo continua", async () => {
    const total = LOTE_DE_REMOCAO + 50;
    for (let i = 0; i < total; i++) semearDoc({ id: uuid(1000 + i) });
    storage.falhar("remove", "storage fora do ar", { depois: 1 });
    const e = await erroDe(excluir());
    expect(e).toMatchObject({ status: 502, msg: MENSAGEM_LIMPEZA_FALHOU_NO_MEIO });
    expect(e.msg).toContain("Parte dos arquivos já foi apagada");
    expect(fake.linhas("follow_up").map((p) => p.id)).toContain(PROCESSO);
    expect(storage.caminhosDoBucket(DOCUMENTOS_BUCKET)).toHaveLength(50);
    expect(fake.linhas(TABELA)).toHaveLength(total); // os registros continuam
  });

  it("processo com mais de 1000 documentos: lê os registros página por página e remove tudo em lotes", async () => {
    const total = TETO_LINHAS_POR_CONSULTA + 130;
    for (let i = 0; i < total; i++) semearDoc({ id: uuid(5000 + i) });
    const alheio = outroProcesso();
    await excluir();
    expect(storage.caminhosDoBucket(DOCUMENTOS_BUCKET)).toEqual([alheio.caminho]);
    const remocoes = storage.chamadas.filter((c) => c.op === "remove");
    expect(remocoes).toHaveLength(Math.ceil(total / LOTE_DE_REMOCAO));
    for (const r of remocoes) expect(r.caminhos.length).toBeLessThanOrEqual(LOTE_DE_REMOCAO);
    expect(remocoes.flatMap((r) => r.caminhos)).toHaveLength(total);
    expect(fake.linhas("follow_up").map((p) => p.id)).toEqual([ALHEIO]);
  });

  it("os arquivos saíram e a exclusão do processo falhou: o processo e os registros continuam e tentar de novo conclui", async () => {
    const docs = comTresTipos();
    fake.falhar("follow_up", "delete", "banco fora do ar");
    const e = await erroDe(excluir().catch((x) => Promise.reject(x)));
    expect(e.status).toBeGreaterThanOrEqual(0);
    expect(existeObjeto(docs.confirmado)).toBe(false); // os arquivos JÁ saíram...
    expect(fake.linhas("follow_up").map((p) => p.id)).toContain(PROCESSO); // ...e o processo continua
    expect(fake.linhas(TABELA)).toHaveLength(4); // ...com os registros apontando para arquivos que não existem mais
    expect(await excluir()).toEqual({ deleted: true }); // tentar de novo conclui
    expect(fake.linhas("follow_up").map((p) => p.id)).toEqual([ALHEIO]);
  });

  it("a leitura dos registros falha: aborta antes de mexer em qualquer coisa", async () => {
    comTresTipos();
    fake.falhar(TABELA, "select", "boom");
    await statusDe(excluir());
    expect(fake.linhas("follow_up").map((p) => p.id)).toContain(PROCESSO);
    expect(storage.chamadas).toEqual([]);
  });

  it("processo sem documentos: não chama o Storage e exclui", async () => {
    expect(await excluir()).toEqual({ deleted: true });
    expect(storage.chamadas).toEqual([]);
    expect(fake.linhas("follow_up").map((p) => p.id)).toEqual([ALHEIO]);
  });

  it("processo que não existe = 404, sem remover nada do Storage", async () => {
    aoProcesso("proc_99999999-9999-4999-8999-999999999999");
    expect(await statusDe(chamar(excluirProcessoDelete as Handler, ADM))).toBe(404);
    expect(storage.chamadas).toEqual([]);
  });
});
