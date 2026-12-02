// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentoDoProcesso } from "../../shared/types/processoDocumento";
import { definirTransporteDeEnvio, reiniciarFilaParaTestes, useFilaDocumentos } from "../../app/composables/useFilaDocumentos";
import { PERMANENCIA_ENVIADO_MS } from "../../app/utils/filaDocumentos";
import { ApiDocumentosFalsa, criarTransporteFalso } from "./helpers/apiDocumentosFalsa";

// A fila de envio (estado de módulo): lote único de preparo, 3 envios por vez, progresso, cancelar, tentar de novo, erros, aviso ao fechar a aba.
// Tudo contra a API simulada e o transporte falso: nenhum envio de verdade, nenhuma rede.

const P1 = "proc_um";
const P2 = "proc_dois";

const arquivo = (name: string, bytes = 1000, type = "application/pdf") => new File([new Uint8Array(bytes)], name, { type });

let api: ApiDocumentosFalsa;
let restaurar: () => void;
let envios: ReturnType<typeof criarTransporteFalso>["envios"];
let emAndamento: ReturnType<typeof criarTransporteFalso>["emAndamento"];
const fila = useFilaDocumentos();

beforeEach(() => {
  reiniciarFilaParaTestes();
  api = new ApiDocumentosFalsa();
  restaurar = api.instalar();
  const t = criarTransporteFalso(api);
  envios = t.envios;
  emAndamento = t.emAndamento;
  definirTransporteDeEnvio(t.transporte);
});

afterEach(() => {
  reiniciarFilaParaTestes();
  restaurar();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const itens = (processoId = P1) => fila.itensDoProcesso(processoId);
const estados = (processoId = P1) => itens(processoId).map((i) => i.estado);
const prepararChamadas = (processoId = P1) => api.chamadas(new RegExp(`^POST /api/processos/${processoId}/documentos$`));
const apagarChamadas = () => api.chamadas(/^DELETE /);

/** Espera o preparo terminar e os envios começarem. */
async function ate(condicao: () => void) {
  await vi.waitFor(condicao, { timeout: 2000 });
}

describe("adicionar: valida, recusa na hora o que não serve e põe o resto na fila", () => {
  it("UMA chamada de preparar para o lote inteiro, com nome, tamanho e tipo de cada arquivo", async () => {
    const r = fila.adicionar(P1, [arquivo("Laudo.pdf", 1200, "application/pdf"), arquivo("foto.png", 300, "image/png"), arquivo("sem-tipo.dat", 5, "")]);
    expect(r).toMatchObject({ adicionados: 3, recusados: [] });
    // as chaves das linhas criadas, na ordem dos arquivos (para acompanhar o fim do lote)
    expect(r.chaves).toHaveLength(3);
    expect(new Set(r.chaves).size).toBe(3);
    expect(r.chaves).toEqual(itens().map((i) => i.chave));
    await ate(() => expect(itens().every((i) => i.preparado)).toBe(true));
    expect(prepararChamadas()).toHaveLength(1);
    expect(prepararChamadas()[0]!.corpo).toEqual({
      arquivos: [
        { nome: "Laudo.pdf", tamanho: 1200, tipo: "application/pdf" },
        { nome: "foto.png", tamanho: 300, tipo: "image/png" },
        { nome: "sem-tipo.dat", tamanho: 5, tipo: null },
      ],
    });
  });

  it("os recusados voltam com o motivo e NÃO chegam ao servidor; os válidos seguem", async () => {
    const r = fila.adicionar(P1, [arquivo("setup.exe", 10), arquivo("bom.pdf", 10), arquivo("vazio.pdf", 0)]);
    expect(r.adicionados).toBe(1);
    expect(r.recusados.map((x) => [x.nome, x.motivo])).toEqual([
      ["setup.exe", "bloqueado"],
      ["vazio.pdf", "vazio"],
    ]);
    await ate(() => expect(itens()).toHaveLength(1));
    await ate(() => expect(prepararChamadas()).toHaveLength(1));
    expect((prepararChamadas()[0]!.corpo as { arquivos: unknown[] }).arquivos).toHaveLength(1);
  });

  it("só recusados: nenhuma chamada ao servidor", async () => {
    const r = fila.adicionar(P1, [arquivo("a.exe", 10), arquivo("b.msi", 10)]);
    expect(r.adicionados).toBe(0);
    expect(r.recusados).toHaveLength(2);
    await Promise.resolve();
    expect(api.requisicoes).toEqual([]);
    expect(itens()).toEqual([]);
  });

  it("mais de 10: os 10 primeiros seguem e o resto vem como 'além de 10 por vez'", async () => {
    const r = fila.adicionar(P1, Array.from({ length: 13 }, (_, i) => arquivo(`d${i + 1}.pdf`)));
    expect(r.adicionados).toBe(10);
    expect(r.recusados.map((x) => x.motivo)).toEqual(["alem_do_limite", "alem_do_limite", "alem_do_limite"]);
    await ate(() => expect(prepararChamadas()).toHaveLength(1));
    expect((prepararChamadas()[0]!.corpo as { arquivos: unknown[] }).arquivos).toHaveLength(10);
  });

  it("depois do preparo cada item tem o id do documento (e a fila nunca expõe o caminho nem o token)", async () => {
    fila.adicionar(P1, [arquivo("a.pdf"), arquivo("b.pdf")]);
    await ate(() => expect(itens().every((i) => i.preparado && i.documentoId)).toBe(true));
    const texto = JSON.stringify(itens());
    expect(texto).not.toContain("processos/");
    expect(texto).not.toContain("token");
    expect(texto).not.toContain("caminho");
    expect(Object.keys(itens()[0]!).sort()).toEqual(
      ["chave", "documentoId", "enviado", "estado", "indeterminado", "mensagem", "nome", "percentual", "preparado", "processoId", "tamanho", "tentativas"].sort(),
    );
  });

  it("o nome na fila é o normalizado", async () => {
    fila.adicionar(P1, [arquivo("  C:\\pasta\\Laudo final.pdf. ")]);
    expect(itens()[0]!.nome).toBe("Laudo final.pdf");
  });
});

describe("3 envios ao mesmo tempo", () => {
  it("com 5 arquivos, só 3 enviam; ao terminar os bytes de um, o 4º começa", async () => {
    fila.adicionar(P1, ["a", "b", "c", "d", "e"].map((n) => arquivo(`${n}.pdf`)));
    await ate(() => expect(envios).toHaveLength(3));
    expect(emAndamento()).toHaveLength(3);
    expect(estados()).toEqual(["enviando", "enviando", "enviando", "na_fila", "na_fila"]);

    envios[0]!.concluir(); // bytes enviados: vai confirmar e libera a vaga
    await ate(() => expect(envios).toHaveLength(4));
    expect(emAndamento()).toHaveLength(3);
    envios[1]!.concluir();
    await ate(() => expect(envios).toHaveLength(5));
  });

  it("nunca passa de 3 enviando, do início ao fim", async () => {
    let pico = 0;
    fila.adicionar(P1, Array.from({ length: 10 }, (_, i) => arquivo(`d${i}.pdf`)));
    await ate(() => expect(envios.length).toBeGreaterThan(0));
    for (let rodada = 0; rodada < 20 && envios.some((e) => !e.pedido.sinal?.aborted) && itens().some((i) => i.estado !== "enviado"); rodada++) {
      pico = Math.max(pico, itens().filter((i) => i.estado === "enviando").length);
      const abertos = emAndamento();
      if (abertos.length) abertos[0]!.concluir();
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(pico).toBeLessThanOrEqual(3);
    await ate(() => expect(itens().every((i) => i.estado === "enviado")).toBe(true));
    expect(envios).toHaveLength(10);
  });

  it("o limite vale somando TODOS os processos", async () => {
    fila.adicionar(P1, [arquivo("a.pdf"), arquivo("b.pdf")]);
    fila.adicionar(P2, [arquivo("c.pdf"), arquivo("d.pdf"), arquivo("e.pdf")]);
    await ate(() => expect(envios).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(emAndamento()).toHaveLength(3);
    expect(envios).toHaveLength(3);
  });

  it("quem ainda não foi preparado não começa (o preparo do lote leva sua vez)", async () => {
    const solta = api.interceptar(() => new Promise<Response>(() => undefined)); // o preparo nunca responde
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await new Promise((r) => setTimeout(r, 20));
    expect(envios).toHaveLength(0);
    expect(estados()).toEqual(["na_fila"]);
    expect(itens()[0]!.preparado).toBe(false);
    solta();
  });
});

describe("progresso de bytes", () => {
  it("o transporte informa os bytes e o percentual acompanha (para baixo, nunca passa do tamanho)", async () => {
    fila.adicionar(P1, [arquivo("a.pdf", 1000)]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.progredir(620);
    expect(itens()[0]).toMatchObject({ estado: "enviando", enviado: 620, percentual: 62, indeterminado: false });
    envios[0]!.progredir(999);
    expect(itens()[0]).toMatchObject({ enviado: 999, percentual: 99 });
    envios[0]!.progredir(5000); // o XHR conta o envelope do formulário: passa do tamanho do arquivo
    expect(itens()[0]).toMatchObject({ enviado: 1000, percentual: 100 });
  });

  it("sem total conhecido a barra fica indeterminada", async () => {
    fila.adicionar(P1, [arquivo("a.pdf", 1000)]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.progredir(100, null);
    expect(itens()[0]!.indeterminado).toBe(true);
    envios[0]!.progredir(200, 1000);
    expect(itens()[0]!.indeterminado).toBe(false);
  });

  it("progresso que chega tarde (depois de cancelar ou de terminar) é ignorado", async () => {
    fila.adicionar(P1, [arquivo("a.pdf", 1000)]);
    await ate(() => expect(envios).toHaveLength(1));
    const item = itens()[0]!;
    envios[0]!.concluir();
    await ate(() => expect(item.estado).toBe("enviado"));
    envios[0]!.progredir(10);
    expect(item.percentual).toBe(100);
  });
});

describe("enviado: confirma, avisa a lista e a linha some depois de uns 4 segundos", () => {
  it("bytes enviados → confirma no servidor → 'enviado' → ouvinte recebe o documento confirmado", async () => {
    const recebidos: DocumentoDoProcesso[] = [];
    const desligar = fila.aoConcluir(P1, (d) => recebidos.push(d));
    fila.adicionar(P1, [arquivo("Laudo.pdf", 1000, "application/pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    const id = itens()[0]!.documentoId!;
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["enviado"]));
    expect(api.chamadas(new RegExp(`POST /api/processos/${P1}/documentos/${id}/confirmar`))).toHaveLength(1);
    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]).toMatchObject({ id, nomeOriginal: "Laudo.pdf", tamanho: 1000, abreNoNavegador: true });
    expect(api.documentos.get(P1)).toHaveLength(1);
    desligar();
  });

  it("a linha verde fica PERMANENCIA_ENVIADO_MS (4 s) e depois sai da fila", async () => {
    // (Sem relógio falso: o vi.waitFor avança o tempo sozinho enquanto espera. Observa o setTimeout e dispara o callback na mão.)
    const agendamentos = vi.spyOn(globalThis, "setTimeout");
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["enviado"]));
    const remocao = agendamentos.mock.calls.find((c) => c[1] === PERMANENCIA_ENVIADO_MS);
    expect(remocao, "agendou a saída da linha para daqui a PERMANENCIA_ENVIADO_MS").toBeTruthy();
    expect(PERMANENCIA_ENVIADO_MS).toBe(4000);
    expect(estados()).toEqual(["enviado"]); // antes do prazo a linha continua
    (remocao![0] as () => void)();
    expect(itens()).toEqual([]);
  });

  it("o ouvinte é do PROCESSO: o outro processo não é avisado, e desligar funciona", async () => {
    const p1: string[] = [];
    const p2: string[] = [];
    const desligaP1 = fila.aoConcluir(P1, (d) => p1.push(d.nomeOriginal));
    fila.aoConcluir(P2, (d) => p2.push(d.nomeOriginal));
    fila.adicionar(P1, [arquivo("um.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await ate(() => expect(p1).toEqual(["um.pdf"]));
    expect(p2).toEqual([]);

    desligaP1();
    fila.adicionar(P1, [arquivo("dois.pdf")]);
    await ate(() => expect(envios).toHaveLength(2));
    envios[1]!.concluir();
    await ate(() => expect(api.documentos.get(P1)).toHaveLength(2));
    expect(p1).toEqual(["um.pdf"]);
  });

  it("um ouvinte que lança não derruba a fila", async () => {
    fila.aoConcluir(P1, () => {
      throw new Error("ouvinte quebrado");
    });
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["enviado"]));
  });
});

describe("cancelar", () => {
  it("enviando: aborta o envio, tira a linha NA HORA e apaga o registro pendente; a vaga passa ao próximo", async () => {
    fila.adicionar(P1, ["a", "b", "c", "d"].map((n) => arquivo(`${n}.pdf`)));
    await ate(() => expect(envios).toHaveLength(3));
    const alvo = itens()[0]!;
    const idPendente = alvo.documentoId!;
    fila.cancelar(alvo.chave);
    expect(itens().map((i) => i.nome)).toEqual(["b.pdf", "c.pdf", "d.pdf"]); // some na hora
    expect(envios[0]!.cancelado).toBe(true);
    expect(envios[0]!.pedido.sinal?.aborted).toBe(true);
    await ate(() => expect(api.apagados).toContain(idPendente));
    expect(api.chamadas(/confirmar/)).toHaveLength(0);
    await ate(() => expect(envios).toHaveLength(4)); // o 4º ocupou a vaga
  });

  it("na fila (já preparado): sai e o pendente é apagado, sem nunca enviar", async () => {
    fila.adicionar(P1, ["a", "b", "c", "d"].map((n) => arquivo(`${n}.pdf`)));
    await ate(() => expect(envios).toHaveLength(3));
    const quarto = itens()[3]!;
    expect(quarto.estado).toBe("na_fila");
    fila.cancelar(quarto.chave);
    expect(itens()).toHaveLength(3);
    await ate(() => expect(api.apagados).toContain(quarto.documentoId));
    await new Promise((r) => setTimeout(r, 10));
    expect(envios).toHaveLength(3);
  });

  it("ANTES de o preparo responder: quando ele responde, o registro que nasceu é apagado e o arquivo nunca envia", async () => {
    let soltar!: () => void;
    const segurar = new Promise<void>((r) => (soltar = r));
    const desinterceptar = api.interceptar(async (req) => {
      if (req.metodo === "POST" && /documentos$/.test(req.caminho)) await segurar;
      return undefined;
    });
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await Promise.resolve();
    fila.cancelar(itens()[0]!.chave);
    expect(itens()).toEqual([]);
    soltar();
    await ate(() => expect(api.apagados).toHaveLength(1));
    expect(envios).toHaveLength(0);
    expect(api.pendentes.size).toBe(0);
    desinterceptar();
  });

  it("enviado: cancelar não faz nada (apagar é pela lista)", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["enviado"]));
    fila.cancelar(itens()[0]!.chave);
    expect(estados()).toEqual(["enviado"]);
    expect(apagarChamadas()).toHaveLength(0);
  });

  it("chave que não existe: nada acontece", () => {
    expect(() => fila.cancelar("envio-999")).not.toThrow();
  });

  it("cancelarEnviosDoProcesso: só os daquele processo (ao excluir o processo)", async () => {
    fila.adicionar(P1, [arquivo("a.pdf"), arquivo("b.pdf")]);
    fila.adicionar(P2, [arquivo("c.pdf")]);
    await ate(() => expect(envios).toHaveLength(3));
    fila.cancelarEnviosDoProcesso(P1);
    expect(itens(P1)).toEqual([]);
    expect(itens(P2)).toHaveLength(1);
    expect(envios[0]!.cancelado && envios[1]!.cancelado).toBe(true);
    expect(envios[2]!.cancelado).toBe(false);
  });
});

describe("erro e 'tentar de novo'", () => {
  it("falha no envio: a linha vira erro (frase padrão), o registro pendente continua até decidir", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    const id = itens()[0]!.documentoId!;
    envios[0]!.falhar("sem rede");
    await ate(() => expect(estados()).toEqual(["erro"]));
    expect(itens()[0]).toMatchObject({ mensagem: null, documentoId: id });
    expect(apagarChamadas()).toHaveLength(0);
  });

  it("TENTAR DE NOVO descarta o pendente antigo e PREPARA DE NOVO (id e token novos, nunca repete o mesmo envio)", async () => {
    fila.adicionar(P1, [arquivo("a.pdf", 1000)]);
    await ate(() => expect(envios).toHaveLength(1));
    const antigo = itens()[0]!.documentoId!;
    const tokenAntigo = envios[0]!.pedido.token;
    envios[0]!.falhar();
    await ate(() => expect(estados()).toEqual(["erro"]));

    await fila.tentarDeNovo(itens()[0]!.chave);
    await ate(() => expect(envios).toHaveLength(2));
    expect(api.apagados).toContain(antigo);
    expect(prepararChamadas()).toHaveLength(2);
    const novo = itens()[0]!;
    expect(novo.documentoId).not.toBe(antigo);
    expect(envios[1]!.pedido.token).not.toBe(tokenAntigo);
    expect(envios[1]!.pedido.caminho).not.toBe(envios[0]!.pedido.caminho);
    expect(novo).toMatchObject({ estado: "enviando", tentativas: 1, mensagem: null, percentual: 0 });

    envios[1]!.concluir();
    await ate(() => expect(estados()).toEqual(["enviado"]));
    expect(api.documentos.get(P1)).toHaveLength(1);
  });

  it("não deu para apagar o pendente antigo: tenta mesmo assim (melhor esforço)", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.falhar();
    await ate(() => expect(estados()).toEqual(["erro"]));
    api.interceptar((req) => (req.metodo === "DELETE" ? new Response("{}", { status: 500 }) : undefined));
    await fila.tentarDeNovo(itens()[0]!.chave);
    await ate(() => expect(envios).toHaveLength(2));
  });

  it("descartar (linha com erro): tira da tela e apaga o pendente", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    const id = itens()[0]!.documentoId!;
    envios[0]!.falhar();
    await ate(() => expect(estados()).toEqual(["erro"]));
    fila.cancelar(itens()[0]!.chave);
    expect(itens()).toEqual([]);
    await ate(() => expect(api.apagados).toEqual([id]));
  });

  it("tentar de novo só vale para linha com erro", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    await fila.tentarDeNovo(itens()[0]!.chave); // enviando: nada
    expect(prepararChamadas()).toHaveLength(1);
    await fila.tentarDeNovo("envio-999");
    expect(prepararChamadas()).toHaveLength(1);
  });

  it("recusa do servidor no preparo (4xx): a mensagem DELE aparece e não há registro para apagar", async () => {
    api.interceptar((req) =>
      req.metodo === "POST" && /documentos$/.test(req.caminho)
        ? new Response(JSON.stringify({ statusMessage: 'O arquivo "a.pdf" não pode ser enviado.', data: { motivo: "bloqueado" } }), { status: 400 })
        : undefined,
    );
    fila.adicionar(P1, [arquivo("a.pdf"), arquivo("b.pdf")]);
    await ate(() => expect(estados()).toEqual(["erro", "erro"]));
    expect(itens().map((i) => i.mensagem)).toEqual(['O arquivo "a.pdf" não pode ser enviado.', 'O arquivo "a.pdf" não pode ser enviado.']);
    expect(itens().every((i) => i.documentoId === null)).toBe(true);
    expect(envios).toHaveLength(0);
  });

  it("falha do servidor no preparo (500): frase padrão; tentar de novo prepara outra vez sem apagar nada", async () => {
    const desinterceptar = api.interceptar((req) => (req.metodo === "POST" && /documentos$/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(estados()).toEqual(["erro"]));
    expect(itens()[0]!.mensagem).toBeNull();
    desinterceptar();
    await fila.tentarDeNovo(itens()[0]!.chave);
    await ate(() => expect(envios).toHaveLength(1));
    expect(apagarChamadas()).toHaveLength(0);
    expect(prepararChamadas()).toHaveLength(2);
  });

  it("sem rede no preparo (fetch rejeita): erro, sem travar", async () => {
    const desinterceptar = api.interceptar(() => Promise.reject(new TypeError("Failed to fetch")));
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(estados()).toEqual(["erro"]));
    desinterceptar();
  });

  it("resposta do preparo que não bate com o pedido: erro e os registros criados são desfeitos", async () => {
    api.interceptar(async (req) => {
      if (req.metodo !== "POST" || !/documentos$/.test(req.caminho)) return undefined;
      return new Response(JSON.stringify({ documentos: [{ id: "00000000-0000-4000-8000-0000000000aa", nomeOriginal: "x", tamanho: 1, envio: { caminho: "c", token: "t" } }] }), { status: 200 });
    });
    fila.adicionar(P1, [arquivo("a.pdf"), arquivo("b.pdf")]);
    await ate(() => expect(estados()).toEqual(["erro", "erro"]));
    await ate(() => expect(apagarChamadas().map((c) => c.caminho)).toEqual([`/api/processos/${P1}/documentos/00000000-0000-4000-8000-0000000000aa`]));
    expect(envios).toHaveLength(0);
  });

  it("confirmação que o servidor RECUSA (409: ausente ou tamanho): a mensagem dele aparece e o registro já foi descartado lá (tentar de novo não apaga nada)", async () => {
    api.interceptar((req) =>
      /\/confirmar$/.test(req.caminho) ? new Response(JSON.stringify({ statusMessage: 'O arquivo "a.pdf" chegou com um tamanho diferente do informado e foi descartado. Envie de novo.', data: { motivo: "tamanho" } }), { status: 409 }) : undefined,
    );
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["erro"]));
    expect(itens()[0]).toMatchObject({ documentoId: null });
    expect(itens()[0]!.mensagem).toContain("tamanho diferente");
    await fila.tentarDeNovo(itens()[0]!.chave);
    expect(apagarChamadas()).toHaveLength(0);
  });

  it("confirmação que falha por outro motivo (502 / rede): frase padrão e o pendente CONTINUA (tentar de novo o apaga)", async () => {
    const solta = api.interceptar((req) => (/\/confirmar$/.test(req.caminho) ? new Response("{}", { status: 502 }) : undefined));
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    const id = itens()[0]!.documentoId!;
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["erro"]));
    expect(itens()[0]).toMatchObject({ documentoId: id, mensagem: null });
    solta();
    await fila.tentarDeNovo(itens()[0]!.chave);
    expect(api.apagados).toContain(id);
  });
});

describe("aviso ao fechar a aba (beforeunload)", () => {
  function fechar(): boolean {
    const e = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(e);
    return e.defaultPrevented;
  }

  it("com envio em andamento, o navegador pede confirmação", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    expect(estados()).toEqual(["enviando"]);
    expect(fechar()).toBe(true);
  });

  it("só na fila (ainda preparando) também avisa", () => {
    api.interceptar(() => new Promise<Response>(() => undefined));
    fila.adicionar(P1, [arquivo("a.pdf")]);
    expect(estados()).toEqual(["na_fila"]);
    expect(fechar()).toBe(true);
  });

  it("sem nada em andamento não avisa (nem com erro, nem com tudo enviado)", async () => {
    expect(fechar()).toBe(false);
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    envios[0]!.falhar();
    await ate(() => expect(estados()).toEqual(["erro"]));
    expect(fechar()).toBe(false);
  });

  it("para de avisar quando o último envio termina", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    expect(fechar()).toBe(true);
    envios[0]!.concluir();
    await ate(() => expect(estados()).toEqual(["enviado"]));
    expect(fechar()).toBe(false);
    expect(fila.haEnvioEmAndamento.value).toBe(false);
  });

  it("haEnvioEmAndamento acompanha a fila", async () => {
    expect(fila.haEnvioEmAndamento.value).toBe(false);
    fila.adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    expect(fila.haEnvioEmAndamento.value).toBe(true);
  });

  it("o aviso é um só ouvinte (não se acumula a cada envio)", async () => {
    const adicionar = vi.spyOn(window, "addEventListener");
    fila.adicionar(P1, [arquivo("a.pdf")]);
    fila.adicionar(P1, [arquivo("b.pdf")]);
    fila.adicionar(P2, [arquivo("c.pdf")]);
    await ate(() => expect(envios).toHaveLength(3));
    expect(adicionar.mock.calls.filter(([tipo]) => tipo === "beforeunload")).toHaveLength(1);
  });
});

describe("a fila é de MÓDULO: não depende de nenhum componente", () => {
  it("duas chamadas de useFilaDocumentos() enxergam a mesma fila (o envio sobrevive a quem o pediu)", async () => {
    useFilaDocumentos().adicionar(P1, [arquivo("a.pdf")]);
    await ate(() => expect(envios).toHaveLength(1));
    expect(useFilaDocumentos().itensDoProcesso(P1)).toHaveLength(1);
    expect(useFilaDocumentos().itens).toBe(fila.itens);
  });

  it("itensDoProcesso separa por processo", async () => {
    fila.adicionar(P1, [arquivo("a.pdf")]);
    fila.adicionar(P2, [arquivo("b.pdf"), arquivo("c.pdf")]);
    expect(itens(P1).map((i) => i.nome)).toEqual(["a.pdf"]);
    expect(itens(P2).map((i) => i.nome)).toEqual(["b.pdf", "c.pdf"]);
    await ate(() => expect(envios).toHaveLength(3));
  });
});
