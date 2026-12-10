// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Processo } from "#shared/types/processo";
import { CODIGO_PROCESSO_CANCELADO, ERRO_CANCELADO_EDITAR, ERRO_CANCELADO_MOVER } from "#shared/utils/cancelamento";
import { useMoverProcesso, MENSAGEM_MOVER_CONFLITO, type DependenciasMover } from "../../app/composables/useMoverProcesso";
import { useProcessos } from "../../app/composables/useProcessos";
import { ApiError } from "../../app/utils/apiFetch";
import { ConflitoVersaoError } from "../../app/utils/gravadorAtualizacoes";

// O cliente do cancelamento (Etapa 6): useProcessos.cancelarProcesso/reativarProcesso (corpo do POST e processo novo no store), a distinção
// do 409 "cancelado" (mensagem do servidor) do 409 "versão" (conflito de sempre) no PATCH, nas Atualizações e no "Mover para…", e as guardas
// do useMoverProcesso para o processo cancelado. O `fetch` é simulado (nada de rede). Dados fictícios (TESTE).

const processo = (extra: Partial<Processo> = {}): Processo => ({
  id: "p1",
  paciente: "TESTE Maria",
  numeroRemessa: 1,
  pasta: "",
  empresa: "FARMAURORA",
  consultor: "Dani",
  medicamentos: [],
  status: "liberado",
  datas: {},
  pendencias: [],
  atualizacoes: [],
  createdAt: "",
  updatedAt: "v1",
  ...extra,
});
const CANCELADO = { em: "2026-12-09T15:00:00.000Z", motivo: "Teste", por: "Cris" };

afterEach(() => {
  vi.unstubAllGlobals();
  useProcessos().processos.value = [];
});

type Resposta = { ok: boolean; status: number; json: () => Promise<unknown> };
function sim(...respostas: Resposta[]): ReturnType<typeof vi.fn> {
  const f = vi.fn();
  for (const r of respostas) f.mockResolvedValueOnce(r);
  f.mockResolvedValue(respostas[respostas.length - 1]);
  vi.stubGlobal("fetch", f);
  return f;
}
const ok = (corpo: unknown): Resposta => ({ ok: true, status: 200, json: async () => corpo });
const erro = (status: number, statusMessage: string, data?: unknown): Resposta => ({
  ok: false,
  status,
  json: async () => ({ statusCode: status, statusMessage, ...(data === undefined ? {} : { data }) }),
});
const corpoDa = (f: ReturnType<typeof vi.fn>, n = 0): unknown => JSON.parse(((f.mock.calls[n] as unknown as [string, RequestInit])[1].body as string) ?? "null");
const urlDa = (f: ReturnType<typeof vi.fn>, n = 0): string => (f.mock.calls[n] as unknown as [string, RequestInit])[0];
const metodoDa = (f: ReturnType<typeof vi.fn>, n = 0): string | undefined => (f.mock.calls[n] as unknown as [string, RequestInit])[1].method;

describe("cancelarProcesso", () => {
  it("POST /cancelar com { versao, motivo }; o processo novo (com o cancelamento e a versão nova) entra no store", async () => {
    const { cancelarProcesso, processos } = useProcessos();
    processos.value = [processo()];
    const f = sim(ok(processo({ cancelamento: CANCELADO, updatedAt: "v2" })));
    const novo = await cancelarProcesso("p1", "v1", "Teste");
    expect(urlDa(f)).toBe("/api/processos/p1/cancelar");
    expect(metodoDa(f)).toBe("POST");
    expect(corpoDa(f)).toEqual({ versao: "v1", motivo: "Teste" });
    expect(novo.cancelamento?.em).toBe(CANCELADO.em);
    expect(processos.value[0]!.cancelamento).toEqual(CANCELADO);
    expect(processos.value[0]!.updatedAt).toBe("v2");
  });

  it("sem motivo: o corpo é só { versao } (sem a chave motivo)", async () => {
    const { cancelarProcesso, processos } = useProcessos();
    processos.value = [processo()];
    const f = sim(ok(processo({ cancelamento: { em: CANCELADO.em }, updatedAt: "v2" })));
    await cancelarProcesso("p1", "v1", null);
    const corpo = corpoDa(f) as Record<string, unknown>;
    expect(corpo).toEqual({ versao: "v1" });
    expect("motivo" in corpo).toBe(false);
  });

  it("só o processo cancelado muda no store (os outros ficam como estão)", async () => {
    const { cancelarProcesso, processos } = useProcessos();
    processos.value = [processo({ id: "a" }), processo({ id: "p1" }), processo({ id: "b" })];
    sim(ok(processo({ cancelamento: CANCELADO, updatedAt: "v2" })));
    await cancelarProcesso("p1", "v1", "Teste");
    expect(processos.value.map((p) => !!p.cancelamento)).toEqual([false, true, false]);
  });

  it("409 vira ApiError com a mensagem do servidor, o código, e NADA muda no store", async () => {
    const { cancelarProcesso, processos } = useProcessos();
    processos.value = [processo()];
    sim(erro(409, "Este processo já está cancelado."));
    const e = await cancelarProcesso("p1", "v1", null).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(409);
    expect(e.message).toBe("Este processo já está cancelado.");
    expect(processos.value[0]!.cancelamento).toBeUndefined();
  });

  it("400 do motivo vira ApiError com a mensagem do servidor", async () => {
    const { cancelarProcesso, processos } = useProcessos();
    processos.value = [processo()];
    sim(erro(400, "O motivo deve ter no máximo 300 caracteres."));
    const e = await cancelarProcesso("p1", "v1", "x").catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toBe("O motivo deve ter no máximo 300 caracteres.");
  });

  it("sem mensagem do servidor, a frase padrão", async () => {
    const { cancelarProcesso, processos } = useProcessos();
    processos.value = [processo()];
    sim({ ok: false, status: 500, json: async () => ({}) });
    const e = await cancelarProcesso("p1", "v1", null).catch((x) => x);
    expect(e.message).toBe("Erro ao cancelar processo.");
  });
});

describe("reativarProcesso", () => {
  it("POST /reativar com { versao }; o processo novo (sem cancelamento) entra no store", async () => {
    const { reativarProcesso, processos } = useProcessos();
    processos.value = [processo({ cancelamento: CANCELADO })];
    const f = sim(ok(processo({ updatedAt: "v2" })));
    await reativarProcesso("p1", "v1");
    expect(urlDa(f)).toBe("/api/processos/p1/reativar");
    expect(metodoDa(f)).toBe("POST");
    expect(corpoDa(f)).toEqual({ versao: "v1" });
    expect(processos.value[0]!.cancelamento).toBeUndefined();
    expect(processos.value[0]!.updatedAt).toBe("v2");
  });

  it("409 vira ApiError com a mensagem do servidor e o store não muda", async () => {
    const { reativarProcesso, processos } = useProcessos();
    processos.value = [processo({ cancelamento: CANCELADO })];
    sim(erro(409, "Este processo não está cancelado."));
    const e = await reativarProcesso("p1", "v1").catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.message).toBe("Este processo não está cancelado.");
    expect(processos.value[0]!.cancelamento).toEqual(CANCELADO);
  });
});

describe("409 'processo cancelado' x 409 'versão' nos caminhos que já existiam", () => {
  const CANC_ERRO = (msg: string) => erro(409, msg, { code: CODIGO_PROCESSO_CANCELADO });

  it("PATCH com versão e 409 de versão (sem código): ConflitoVersaoError, como sempre", async () => {
    const { patchProcesso, processos } = useProcessos();
    processos.value = [processo()];
    sim(erro(409, "Este processo foi alterado por outra pessoa. Recarregue e tente de novo."));
    await expect(patchProcesso("p1", { pendencias: ["x"], versao: "v1" })).rejects.toBeInstanceOf(ConflitoVersaoError);
  });

  it("PATCH com versão e 409 de CANCELADO: ApiError com a mensagem do servidor (NÃO conflito de versão) e o processo é recarregado", async () => {
    const { patchProcesso, processos } = useProcessos();
    processos.value = [processo()];
    const f = sim(CANC_ERRO(ERRO_CANCELADO_EDITAR), ok(processo({ cancelamento: CANCELADO, updatedAt: "v2" })));
    const e = await patchProcesso("p1", { pendencias: ["x"], versao: "v1" }).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).not.toBeInstanceOf(ConflitoVersaoError);
    expect(e.message).toBe(ERRO_CANCELADO_EDITAR);
    expect(f).toHaveBeenCalledTimes(2);
    expect(urlDa(f, 1)).toBe("/api/processos/p1"); // GET do processo
    expect(processos.value[0]!.cancelamento).toEqual(CANCELADO);
  });

  it("PATCH sem versão e 409 de cancelado: a mesma mensagem do servidor", async () => {
    const { patchProcesso, processos } = useProcessos();
    processos.value = [processo()];
    sim(CANC_ERRO(ERRO_CANCELADO_EDITAR), ok(processo({ cancelamento: CANCELADO })));
    const e = await patchProcesso("p1", { paciente: "x" }).catch((x) => x);
    expect(e.message).toBe(ERRO_CANCELADO_EDITAR);
  });

  it("PATCH de cancelado: se a recarga falhar, a mensagem do servidor ainda chega", async () => {
    const { patchProcesso, processos } = useProcessos();
    processos.value = [processo()];
    sim(CANC_ERRO(ERRO_CANCELADO_EDITAR), erro(500, "Falha"));
    const e = await patchProcesso("p1", { pendencias: ["x"], versao: "v1" }).catch((x) => x);
    expect(e.message).toBe(ERRO_CANCELADO_EDITAR);
  });

  it("Atualizações: 409 de versão continua sendo ConflitoVersaoError (recarrega e avisa 'Recarregamos, confira')", async () => {
    const { alterarAtualizacoes, processos } = useProcessos();
    processos.value = [processo()];
    sim(erro(409, "Este processo foi alterado por outra pessoa. Recarregue e tente de novo."), ok(processo({ updatedAt: "v2" })));
    await expect(alterarAtualizacoes("p1", (l) => [...l, { data: "10/12", texto: "Nova" }])).rejects.toBeInstanceOf(ConflitoVersaoError);
  });

  it("Atualizações: 409 de CANCELADO vira ApiError com a mensagem do servidor, e o processo é recarregado (a barra vira só leitura)", async () => {
    const { alterarAtualizacoes, processos } = useProcessos();
    processos.value = [processo()];
    const f = sim(CANC_ERRO(ERRO_CANCELADO_EDITAR), ok(processo({ cancelamento: CANCELADO, updatedAt: "v2" })));
    const e = await alterarAtualizacoes("p1", (l) => [...l, { data: "10/12", texto: "Nova" }]).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).not.toBeInstanceOf(ConflitoVersaoError);
    expect(e.message).toBe(ERRO_CANCELADO_EDITAR);
    expect(f).toHaveBeenCalledTimes(2);
    expect(processos.value[0]!.cancelamento).toEqual(CANCELADO);
  });
});

// ── useMoverProcesso: guardas do cancelado ───────────────────────────────────────────────────────────────────
function fluxoMover(inicial: Processo[]) {
  const store = new Map(inicial.map((p) => [p.id, p]));
  const deps = {
    podeEditar: vi.fn(() => true),
    obter: (id: string) => store.get(id),
    mover: vi.fn(async (id: string, status: string) => {
      const novo = { ...store.get(id)!, status: status as Processo["status"], updatedAt: "v-novo" };
      store.set(id, novo);
      return novo;
    }),
    recarregar: vi.fn(async () => undefined),
    toast: vi.fn(),
  };
  return { deps, store, api: useMoverProcesso(deps as unknown as DependenciasMover) };
}

describe("useMoverProcesso com processo cancelado", () => {
  it("`pedir` de um cancelado: não abre a confirmação, não chama o servidor e avisa a mensagem do servidor", () => {
    const { api, deps } = fluxoMover([processo({ cancelamento: CANCELADO })]);
    api.pedir(processo({ cancelamento: CANCELADO }), "entregue");
    api.pedir(processo({ cancelamento: CANCELADO }), "desembaraco");
    expect(api.pedido.value).toBeNull();
    expect(deps.mover).not.toHaveBeenCalled();
    expect(deps.toast).toHaveBeenCalledWith(ERRO_CANCELADO_MOVER);
  });

  it("`pedir` com o objeto VELHO (sem cancelamento) mas o store já cancelado: vale o store", () => {
    const { api, deps } = fluxoMover([processo({ cancelamento: CANCELADO })]);
    api.pedir(processo(), "desembaraco");
    expect(api.pedido.value).toBeNull();
    expect(deps.toast).toHaveBeenCalledWith(ERRO_CANCELADO_MOVER);
  });

  it("controle: o processo normal abre a confirmação como sempre", () => {
    const { api, deps } = fluxoMover([processo()]);
    api.pedir(processo(), "desembaraco");
    expect(api.pedido.value).toMatchObject({ tipo: "confirmar", para: "desembaraco" });
    expect(deps.toast).not.toHaveBeenCalled();
  });

  it("409 de CANCELADO ao confirmar: recarrega e mostra a mensagem do servidor (não a de conflito de versão)", async () => {
    const { api, deps } = fluxoMover([processo()]);
    api.pedir(processo(), "desembaraco");
    deps.mover.mockRejectedValueOnce(new ApiError(ERRO_CANCELADO_MOVER, 409, { code: CODIGO_PROCESSO_CANCELADO }));
    await api.confirmar();
    expect(deps.recarregar).toHaveBeenCalledWith("p1");
    expect(deps.toast).toHaveBeenCalledWith(ERRO_CANCELADO_MOVER);
    expect(deps.toast).not.toHaveBeenCalledWith(MENSAGEM_MOVER_CONFLITO);
    expect(api.anuncio.value).toBe(ERRO_CANCELADO_MOVER);
    expect(api.movendo.has("p1")).toBe(false);
  });

  it("409 de versão (sem código) continua a mensagem de conflito de sempre", async () => {
    const { api, deps } = fluxoMover([processo()]);
    api.pedir(processo(), "desembaraco");
    deps.mover.mockRejectedValueOnce(new ApiError("Este processo foi alterado por outra pessoa. Recarregue e tente de novo.", 409));
    await api.confirmar();
    expect(deps.recarregar).toHaveBeenCalledWith("p1");
    expect(deps.toast).toHaveBeenCalledWith(MENSAGEM_MOVER_CONFLITO);
  });
});
