import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Processo } from "#shared/types/processo";
import { LIMITE_ATUALIZACOES_POR_PROCESSO } from "#shared/constants/processos";
import {
  CODIGO_PROCESSO_CANCELADO,
  CODIGO_VERSAO_DESATUALIZADA,
  ERRO_ENTREGUE_NAO_CANCELA,
  ERRO_JA_CANCELADO,
  ERRO_MOTIVO_LONGO,
  ERRO_NAO_CANCELADO,
} from "#shared/utils/cancelamento";
import { useCancelarProcesso, type DependenciasCancelar } from "../../app/composables/useCancelarProcesso";
import { MENSAGEM_MOVER_CONFLITO } from "../../app/composables/useMoverProcesso";
import { ApiError } from "../../app/utils/apiFetch";

// Fluxo de cancelar e reativar pela barra lateral (useCancelarProcesso), com o servidor SIMULADO por dentro das dependências: guarda o
// processo num "store" local, devolve o processo como o servidor devolveria e deixa injetar o erro de cada caso. Dados fictícios (TESTE).

const MSG_VERSAO = "Este processo foi alterado por outra pessoa. Recarregue e tente de novo.";

function proc(extra: Partial<Processo> = {}): Processo {
  return {
    id: "p1",
    paciente: "TESTE Maria",
    numeroRemessa: 1,
    pasta: "2026 - 100",
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [],
    status: "desembaraco",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "v1",
    ...extra,
  };
}

interface Ctx {
  store: Map<string, Processo>;
  deps: DependenciasCancelar;
  apiCancelar: ReturnType<typeof vi.fn>;
  apiReativar: ReturnType<typeof vi.fn>;
  recarregar: ReturnType<typeof vi.fn>;
  cancelarEnvios: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  podeEditar: { valor: boolean };
}

function montar(inicial: Processo[] = [proc()]): Ctx & ReturnType<typeof useCancelarProcesso> {
  const store = new Map(inicial.map((p) => [p.id, p]));
  const podeEditar = { valor: true };
  let n = 1;
  const cancelar = vi.fn(async (id: string, versao: string, motivo: string | null) => {
    const atual = store.get(id)!;
    const novo: Processo = { ...atual, updatedAt: `v${++n}`, cancelamento: { em: "2026-12-09T15:00:00.000Z", ...(motivo ? { motivo } : {}), por: "Cris" } };
    store.set(id, novo);
    void versao;
    return novo;
  });
  const reativar = vi.fn(async (id: string) => {
    const atual = store.get(id)!;
    const { cancelamento: _tirado, ...resto } = atual;
    const novo: Processo = { ...resto, updatedAt: `v${++n}` };
    store.set(id, novo);
    return novo;
  });
  const recarregar = vi.fn(async () => undefined);
  const cancelarEnvios = vi.fn();
  const toast = vi.fn();
  const deps: DependenciasCancelar = {
    podeEditar: () => podeEditar.valor,
    obter: (id) => store.get(id),
    cancelar,
    reativar,
    recarregar,
    cancelarEnvios,
    toast,
  };
  return { store, deps, apiCancelar: cancelar, apiReativar: reativar, recarregar, cancelarEnvios, toast, podeEditar, ...useCancelarProcesso(deps) };
}

const cancelado = (extra: Partial<Processo> = {}) => proc({ cancelamento: { em: "2026-12-09T15:00:00.000Z" }, ...extra });

beforeEach(() => vi.clearAllMocks());

describe("abrir a confirmação", () => {
  it("cancelar: abre o pedido do cancelar com o processo; sem erro e sem rede", () => {
    const c = montar();
    c.abrirCancelar(proc());
    expect(c.pedido.value).toMatchObject({ tipo: "cancelar", processo: { id: "p1" } });
    expect(c.erro.value).toBe("");
    expect(c.apiCancelar).not.toHaveBeenCalled();
  });

  it("reativar: só abre para um processo cancelado", () => {
    const c = montar([cancelado()]);
    c.abrirReativar(cancelado());
    expect(c.pedido.value).toMatchObject({ tipo: "reativar" });
  });

  it("sem permissão (consultor, só leitura): nada abre e nada avisa", () => {
    const c = montar();
    c.podeEditar.valor = false;
    c.abrirCancelar(proc());
    expect(c.pedido.value).toBeNull();
    const d = montar([cancelado()]);
    d.podeEditar.valor = false;
    d.abrirReativar(cancelado());
    expect(d.pedido.value).toBeNull();
    expect(c.toast).not.toHaveBeenCalled();
  });

  it("Entregue (Importação e Nacional) não abre o cancelar: avisa com a mensagem da regra", () => {
    for (const compra of ["importacao", "nacional"] as const) {
      const c = montar([proc({ status: "entregue", compra })]);
      c.abrirCancelar(proc({ status: "entregue", compra }));
      expect(c.pedido.value, compra).toBeNull();
      expect(c.toast).toHaveBeenCalledWith(ERRO_ENTREGUE_NAO_CANCELA);
    }
  });

  it("o Entregue de verdade é o do store, não o objeto velho que o botão tinha (Nacional com Desembaraço guardado e Entregue efetivo)", () => {
    const c = montar([proc({ compra: "nacional", status: "entregue" })]);
    c.abrirCancelar(proc({ compra: "nacional", status: "desembaraco" }));
    expect(c.pedido.value).toBeNull();
  });

  it("cancelar um já cancelado: avisa 'já está cancelado' e não abre", () => {
    const c = montar([cancelado()]);
    c.abrirCancelar(proc());
    expect(c.pedido.value).toBeNull();
    expect(c.toast).toHaveBeenCalledWith(ERRO_JA_CANCELADO);
  });

  it("reativar um que não está cancelado: avisa e não abre", () => {
    const c = montar();
    c.abrirReativar(proc());
    expect(c.pedido.value).toBeNull();
    expect(c.toast).toHaveBeenCalledWith(ERRO_NAO_CANCELADO);
  });

  it("fechar ('Voltar'/Esc) limpa o pedido e o erro", () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.erro.value = "algo";
    c.fechar();
    expect(c.pedido.value).toBeNull();
    expect(c.erro.value).toBe("");
  });
});

describe("cancelar com sucesso", () => {
  it("manda a versão do store (a mais nova), atualiza o store com o que o servidor devolveu e fecha o pedido", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.store.set("p1", proc({ updatedAt: "v-mais-nova" })); // o store foi recarregado depois do pedido
    expect(await c.cancelar(proc(), "Paciente desistiu")).toBe(true);
    expect(c.apiCancelar).toHaveBeenCalledWith("p1", "v-mais-nova", "Paciente desistiu");
    expect(c.store.get("p1")?.cancelamento?.motivo).toBe("Paciente desistiu");
    expect(c.pedido.value).toBeNull();
    expect(c.erro.value).toBe("");
  });

  it("sem motivo (undefined, vazio, só espaços): manda motivo null", async () => {
    for (const motivo of [undefined, null, "", "   ", "\n"]) {
      const c = montar();
      expect(await c.cancelar(proc(), motivo as never), String(motivo)).toBe(true);
      expect(c.apiCancelar).toHaveBeenCalledWith("p1", "v1", null);
    }
  });

  it("o motivo vai normalizado: sem espaços nas pontas e com espaços repetidos viram um", async () => {
    const c = montar();
    await c.cancelar(proc(), "  Paciente   desistiu \n do tratamento ");
    expect(c.apiCancelar).toHaveBeenCalledWith("p1", "v1", "Paciente desistiu do tratamento");
  });

  it("motivo de exatamente 300 caracteres vai ao servidor", async () => {
    const c = montar();
    expect(await c.cancelar(proc(), "a".repeat(300))).toBe(true);
    expect(c.apiCancelar).toHaveBeenCalledTimes(1);
  });

  it("cancela os envios de documentos em andamento do processo (só do processo cancelado)", async () => {
    const c = montar();
    await c.cancelar(proc());
    expect(c.cancelarEnvios).toHaveBeenCalledTimes(1);
    expect(c.cancelarEnvios).toHaveBeenCalledWith("p1");
  });

  it("toast 'Processo cancelado' e o aviso para leitor de tela", async () => {
    const c = montar();
    await c.cancelar(proc());
    expect(c.toast).toHaveBeenCalledWith("Processo cancelado");
    expect(c.anuncio.value).toBe("Processo de TESTE Maria cancelado.");
  });

  it("enviando fica true durante a chamada e volta a false depois", async () => {
    const c = montar();
    let durante = false;
    c.apiCancelar.mockImplementationOnce(async () => {
      durante = c.enviando.value;
      return cancelado();
    });
    await c.cancelar(proc());
    expect(durante).toBe(true);
    expect(c.enviando.value).toBe(false);
  });
});

describe("clique duplo e travas", () => {
  it("dois cancelar seguidos (clique duplo / Enter + clique): UMA só chamada ao servidor", async () => {
    const c = montar();
    const a = c.cancelar(proc(), "x");
    const b = c.cancelar(proc(), "x");
    expect(await Promise.all([a, b])).toEqual([true, false]);
    expect(c.apiCancelar).toHaveBeenCalledTimes(1);
    expect(c.cancelarEnvios).toHaveBeenCalledTimes(1);
  });

  it("dois reativar seguidos: UMA só chamada", async () => {
    const c = montar([cancelado()]);
    const a = c.reativar(cancelado());
    const b = c.reativar(cancelado());
    expect(await Promise.all([a, b])).toEqual([true, false]);
    expect(c.apiReativar).toHaveBeenCalledTimes(1);
  });

  it("enviando, 'Voltar' (fechar) não fecha a confirmação", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    let solta!: () => void;
    c.apiCancelar.mockImplementationOnce(() => new Promise<Processo>((r) => (solta = () => r(cancelado()))));
    const p = c.cancelar(proc());
    c.fechar();
    expect(c.pedido.value).not.toBeNull();
    solta();
    await p;
    expect(c.pedido.value).toBeNull();
  });

  it("depois de falhar, dá para tentar de novo (a trava solta)", async () => {
    const c = montar();
    c.apiCancelar.mockRejectedValueOnce(new Error("sem rede"));
    expect(await c.cancelar(proc())).toBe(false);
    expect(c.enviando.value).toBe(false);
    expect(await c.cancelar(proc())).toBe(true);
  });

  it("sem permissão: nem chega ao servidor", async () => {
    const c = montar();
    c.podeEditar.valor = false;
    expect(await c.cancelar(proc())).toBe(false);
    expect(await c.reativar(cancelado())).toBe(false);
    expect(c.apiCancelar).not.toHaveBeenCalled();
    expect(c.apiReativar).not.toHaveBeenCalled();
  });
});

describe("motivo longo demais", () => {
  it("301 caracteres: erro da regra dentro da confirmação, SEM ir ao servidor, e a trava não fica presa", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    expect(await c.cancelar(proc(), "a".repeat(301))).toBe(false);
    expect(c.erro.value).toBe(ERRO_MOTIVO_LONGO);
    expect(c.apiCancelar).not.toHaveBeenCalled();
    expect(c.pedido.value).not.toBeNull();
    expect(c.enviando.value).toBe(false);
    expect(await c.cancelar(proc(), "a".repeat(300))).toBe(true);
  });
});

describe("erros do servidor (cancelar)", () => {
  it("400 (o servidor recusou o motivo): a mensagem dele aparece dentro da confirmação, que continua aberta; nada de toast", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.apiCancelar.mockRejectedValueOnce(new ApiError("O motivo deve ter no máximo 300 caracteres.", 400));
    expect(await c.cancelar(proc(), "x")).toBe(false);
    expect(c.erro.value).toBe("O motivo deve ter no máximo 300 caracteres.");
    expect(c.pedido.value).not.toBeNull();
    expect(c.toast).not.toHaveBeenCalled();
    expect(c.cancelarEnvios).not.toHaveBeenCalled();
  });

  it("409 de versão: o comportamento de sempre (recarrega, fecha e avisa 'alterado por outra pessoa')", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.apiCancelar.mockRejectedValueOnce(new ApiError(MSG_VERSAO, 409, { code: CODIGO_VERSAO_DESATUALIZADA }));
    expect(await c.cancelar(proc())).toBe(false);
    expect(c.recarregar).toHaveBeenCalledWith("p1");
    expect(c.pedido.value).toBeNull();
    expect(c.toast).toHaveBeenCalledWith(MENSAGEM_MOVER_CONFLITO);
    expect(c.erro.value).toBe("");
    expect(c.cancelarEnvios).not.toHaveBeenCalled();
  });

  it("409 'já está cancelado' (outra pessoa cancelou antes): recarrega, fecha e mostra A MENSAGEM DO SERVIDOR (não a de conflito)", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.recarregar.mockImplementationOnce(async () => void c.store.set("p1", cancelado()));
    c.apiCancelar.mockRejectedValueOnce(new ApiError(ERRO_JA_CANCELADO, 409));
    expect(await c.cancelar(proc())).toBe(false);
    expect(c.toast).toHaveBeenCalledWith(ERRO_JA_CANCELADO);
    expect(c.toast).not.toHaveBeenCalledWith(MENSAGEM_MOVER_CONFLITO);
    expect(c.pedido.value).toBeNull();
  });

  it("409 'Processo cancelado. Reative…' (código de cancelado) também mostra a mensagem do servidor", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.recarregar.mockImplementationOnce(async () => void c.store.set("p1", cancelado()));
    c.apiCancelar.mockRejectedValueOnce(new ApiError("Processo cancelado. Reative para editar.", 409, { code: CODIGO_PROCESSO_CANCELADO }));
    await c.cancelar(proc());
    expect(c.toast).toHaveBeenCalledWith("Processo cancelado. Reative para editar.");
  });

  it("409 'Entregue não cancela' (alguém entregou antes): recarrega, fecha e mostra a mensagem do servidor", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.recarregar.mockImplementationOnce(async () => void c.store.set("p1", proc({ status: "entregue" })));
    c.apiCancelar.mockRejectedValueOnce(new ApiError(ERRO_ENTREGUE_NAO_CANCELA, 409));
    await c.cancelar(proc());
    expect(c.toast).toHaveBeenCalledWith(ERRO_ENTREGUE_NAO_CANCELA);
    expect(c.pedido.value).toBeNull();
  });

  it("409 do limite (lista de atualizações cheia, 199 ou mais): a mensagem do servidor fica DENTRO da confirmação (aberta); o processo segue cancelável", async () => {
    const c = montar([proc({ atualizacoes: Array.from({ length: LIMITE_ATUALIZACOES_POR_PROCESSO - 1 }, () => ({ data: "01/09", texto: "x" })) })]);
    c.abrirCancelar(proc());
    const msg = "Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.";
    c.apiCancelar.mockRejectedValueOnce(new ApiError(msg, 409));
    expect(await c.cancelar(proc())).toBe(false);
    expect(c.erro.value).toBe(msg);
    expect(c.pedido.value).not.toBeNull();
    expect(c.toast).not.toHaveBeenCalled();
    expect(c.cancelarEnvios).not.toHaveBeenCalled();
  });

  it("falha de rede (erro comum): mensagem dentro da confirmação, aberta", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.apiCancelar.mockRejectedValueOnce(new Error("Failed to fetch"));
    await c.cancelar(proc());
    expect(c.erro.value).not.toBe("");
    expect(c.pedido.value).not.toBeNull();
  });

  it("o 'recarregar' que falha (sem rede) não esconde o aviso", async () => {
    const c = montar();
    c.abrirCancelar(proc());
    c.recarregar.mockRejectedValueOnce(new Error("sem rede"));
    c.apiCancelar.mockRejectedValueOnce(new ApiError(MSG_VERSAO, 409, { code: CODIGO_VERSAO_DESATUALIZADA }));
    await c.cancelar(proc());
    expect(c.toast).toHaveBeenCalledWith(MENSAGEM_MOVER_CONFLITO);
  });
});

describe("reativar", () => {
  it("sucesso: manda a versão do store, o store recebe o processo sem cancelamento, fecha, toast 'Processo reativado'; NÃO mexe nos envios", async () => {
    const c = montar([cancelado({ updatedAt: "v7" })]);
    c.abrirReativar(cancelado());
    expect(await c.reativar(cancelado())).toBe(true);
    expect(c.apiReativar).toHaveBeenCalledWith("p1", "v7");
    expect(c.store.get("p1")?.cancelamento).toBeUndefined();
    expect(c.pedido.value).toBeNull();
    expect(c.toast).toHaveBeenCalledWith("Processo reativado");
    expect(c.anuncio.value).toBe("Processo de TESTE Maria reativado.");
    expect(c.cancelarEnvios).not.toHaveBeenCalled();
  });

  it("409 de versão: recarrega, fecha e avisa 'alterado por outra pessoa'", async () => {
    const c = montar([cancelado()]);
    c.abrirReativar(cancelado());
    c.apiReativar.mockRejectedValueOnce(new ApiError(MSG_VERSAO, 409, { code: CODIGO_VERSAO_DESATUALIZADA }));
    await c.reativar(cancelado());
    expect(c.recarregar).toHaveBeenCalledWith("p1");
    expect(c.toast).toHaveBeenCalledWith(MENSAGEM_MOVER_CONFLITO);
    expect(c.pedido.value).toBeNull();
  });

  it("409 'não está cancelado' (outra pessoa reativou antes): fecha e mostra a mensagem do servidor", async () => {
    const c = montar([cancelado()]);
    c.abrirReativar(cancelado());
    c.recarregar.mockImplementationOnce(async () => void c.store.set("p1", proc()));
    c.apiReativar.mockRejectedValueOnce(new ApiError(ERRO_NAO_CANCELADO, 409));
    await c.reativar(cancelado());
    expect(c.toast).toHaveBeenCalledWith(ERRO_NAO_CANCELADO);
    expect(c.pedido.value).toBeNull();
  });

  it("409 do limite (200 linhas): a mensagem do servidor fica dentro da confirmação (aberta)", async () => {
    const c = montar([cancelado()]);
    c.abrirReativar(cancelado());
    const msg = "Este processo atingiu o limite de atualizações. Remova alguma antes de reativar.";
    c.apiReativar.mockRejectedValueOnce(new ApiError(msg, 409));
    await c.reativar(cancelado());
    expect(c.erro.value).toBe(msg);
    expect(c.pedido.value).not.toBeNull();
  });
});

describe("ciclo cancelar → reativar", () => {
  it("o processo volta ao estado de antes: mesmo status, sem cancelamento, e o rótulo de 'volta para' não muda", async () => {
    const c = montar([proc({ status: "liberado" })]);
    expect(await c.cancelar(proc({ status: "liberado" }), "Teste")).toBe(true);
    expect(c.store.get("p1")?.cancelamento?.em).toBeTruthy();
    expect(c.store.get("p1")?.status).toBe("liberado");
    expect(await c.reativar(c.store.get("p1")!)).toBe(true);
    expect(c.store.get("p1")?.cancelamento).toBeUndefined();
    expect(c.store.get("p1")?.status).toBe("liberado");
    expect(c.toast.mock.calls.map((x) => x[0])).toEqual(["Processo cancelado", "Processo reativado"]);
  });
});
