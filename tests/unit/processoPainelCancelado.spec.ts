// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import type { Processo } from "#shared/types/processo";
import ProcessoPainel from "../../app/components/processos/ProcessoPainel.vue";
import { ICONES_PROCESSO } from "../../app/utils/processoIcones";
import { ApiDocumentosFalsa, documentoFalso } from "./helpers/apiDocumentosFalsa";

// MATRIZ de apresentação da barra lateral (Etapa 6): Importação e Nacional × normal, cancelado e entregue × quem escreve, consultor e conta
// só-leitura. Componente real no happy-dom, API de documentos simulada. O que aparece em cada célula é o que a regra manda:
//  - "Cancelar processo": só para quem escreve e só se NÃO for Entregue nem já cancelado;
//  - cancelado: sem Editar nem "Mover para…", Atualizações e Documentos sem escrever; "Reativar processo" (quem escreve) e Excluir; no lugar da
//    etiqueta de status, o bloco "Cancelado em DD/MM" com "por", "Motivo" (só se existirem) e "Estava em".
// Dados fictícios (TESTE). A data do "Cancelado em" é a de Brasília (passa em qualquer TZ).

const apiDocumentosFalsa = new ApiDocumentosFalsa();
let restaurarFetch: (() => void) | undefined;
beforeEach(() => {
  restaurarFetch = apiDocumentosFalsa.instalar();
  apiDocumentosFalsa.documentos.clear();
});

type Compra = "importacao" | "nacional";
type Situacao = "normal" | "cancelado" | "entregue" | "entregue-cancelado";
type Quem = "escritor" | "consultor" | "so-leitura";

function proc(compra: Compra, situacao: Situacao, extra: Partial<Processo> = {}): Processo {
  const entregue = situacao === "entregue" || situacao === "entregue-cancelado";
  return {
    id: "p1",
    paciente: "TESTE Maria Aparecida",
    numeroRemessa: 1,
    pasta: "2026 - 366",
    numeroPo: "PO26-10-0471",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx", laboratorio: "", brand: "" }],
    status: entregue ? "entregue" : "desembaraco",
    datas: entregue ? { dataEntrega: "2026-11-20" } : {},
    pendencias: ["Enviar laudo"],
    atualizacoes: [{ data: "01/12", texto: "Chegou na alfândega" }],
    createdAt: "",
    updatedAt: "v1",
    compra,
    ...(situacao === "cancelado" || situacao === "entregue-cancelado"
      ? { cancelamento: { em: "2026-12-09T15:00:00.000Z", por: "Cris", motivo: "Paciente desistiu" } }
      : {}),
    ...extra,
  };
}

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];
interface Eventos {
  edit?: (p: Processo) => void;
  mover?: (p: Processo, para: string) => void;
  cancelar?: (p: Processo) => void;
  reativar?: (p: Processo) => void;
  delete?: (id: string) => void;
  close?: () => void;
}
async function painel(p: Processo, quem: Quem = "escritor", ev: Eventos = {}, extra: Record<string, unknown> = {}): Promise<HTMLElement> {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(
    defineComponent({
      setup: () => () =>
        h(ProcessoPainel, {
          processo: p,
          readonly: quem !== "escritor",
          onEdit: ev.edit,
          onMover: ev.mover,
          onCancelar: ev.cancelar,
          onReativar: ev.reativar,
          onDelete: ev.delete,
          onClose: ev.close,
          ...extra,
        }),
    }),
  );
  app.mount(el);
  montados.push({ unmount: () => app.unmount(), el });
  for (let i = 0; i < 3; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
  }
  return el;
}
afterEach(() => {
  while (montados.length) {
    const m = montados.pop()!;
    m.unmount();
    m.el.remove();
  }
  document.body.innerHTML = "";
  restaurarFetch?.();
  vi.restoreAllMocks();
});

const $ = (s: string): HTMLElement | null => document.querySelector<HTMLElement>(s);
const tem = (s: string): boolean => $(s) !== null;
const texto = (s: string): string => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();

interface Visivel {
  cancelar: boolean;
  reativar: boolean;
  excluir: boolean;
  editar: boolean;
  mover: boolean;
  status: boolean;
  blocoCancelado: boolean;
  escreveAtualizacao: boolean;
  anexar: boolean;
}
function visivel(): Visivel {
  return {
    cancelar: tem("#btn-painel-cancelar"),
    reativar: tem("#btn-painel-reativar"),
    excluir: tem("#btn-painel-excluir"),
    editar: tem("#btn-painel-editar"),
    mover: tem("[id^='btn-mover-painel-']"),
    status: tem("#painel-status"),
    blocoCancelado: tem("#painel-cancelado"),
    escreveAtualizacao: tem("[id^='form-nova-atualizacao-']") || tem("[id^='btn-edit-atualizacao-']") || tem("[id^='btn-delete-atualizacao-']"),
    anexar: tem("#btn-documentos-anexar") || tem("#btn-documentos-anexar-vazio") || tem("#input-documentos-arquivos"),
  };
}

const TUDO_FALSO: Visivel = {
  cancelar: false,
  reativar: false,
  excluir: false,
  editar: false,
  mover: false,
  status: true,
  blocoCancelado: false,
  escreveAtualizacao: false,
  anexar: false,
};

// [situação, quem] → o que aparece. (Importação e Nacional são iguais em tudo isto.)
const MATRIZ: Array<[Situacao, Quem, Partial<Visivel>]> = [
  ["normal", "escritor", { cancelar: true, excluir: true, editar: true, mover: true, escreveAtualizacao: true, anexar: true }],
  ["normal", "consultor", {}],
  ["normal", "so-leitura", {}],
  ["entregue", "escritor", { excluir: true, editar: true, mover: true, escreveAtualizacao: true, anexar: true }],
  ["entregue", "consultor", {}],
  ["entregue", "so-leitura", {}],
  ["cancelado", "escritor", { reativar: true, excluir: true, status: false, blocoCancelado: true }],
  ["cancelado", "consultor", { status: false, blocoCancelado: true }],
  ["cancelado", "so-leitura", { status: false, blocoCancelado: true }],
  // Cancelado e Entregue ao mesmo tempo (só nos dados antigos): é cancelado, como a aba Cancelados o trata.
  ["entregue-cancelado", "escritor", { reativar: true, excluir: true, status: false, blocoCancelado: true }],
];

describe.each(["importacao", "nacional"] as const)("matriz de apresentação — %s", (compra) => {
  for (const [situacao, quem, esperado] of MATRIZ) {
    it(`${situacao} × ${quem}`, async () => {
      await painel(proc(compra, situacao), quem);
      expect(visivel()).toEqual({ ...TUDO_FALSO, ...esperado });
    });
  }
});

describe("o painel de um processo cancelado", () => {
  it("o cabeçalho mostra 'Cancelado em DD/MM' (Brasília), 'por', 'Motivo' e 'Estava em' — e NÃO a etiqueta de status", async () => {
    await painel(proc("importacao", "cancelado"));
    expect(texto("#painel-cancelado-titulo")).toBe("Cancelado em 09/12");
    expect(texto("#painel-cancelado-por")).toBe("por Cris");
    expect(texto("#painel-cancelado-motivo")).toBe("Motivo: Paciente desistiu");
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Desembaraço");
    expect(tem("#painel-status")).toBe(false);
  });

  it("sem motivo e sem 'por': só a data e o 'Estava em' (nenhuma linha vazia, nenhum 'por undefined')", async () => {
    await painel(proc("importacao", "cancelado", { cancelamento: { em: "2026-12-09T15:00:00.000Z" } }));
    expect(tem("#painel-cancelado-por")).toBe(false);
    expect(tem("#painel-cancelado-motivo")).toBe(false);
    const linhas = [...$("#painel-cancelado")!.querySelectorAll("p")].map((l) => l.textContent?.trim());
    expect(linhas).toEqual(["Cancelado em 09/12", "Estava em: Desembaraço"]);
    expect(texto("#painel-cancelado")).not.toMatch(/undefined|null|Motivo/);
  });

  it("Nacional: 'Estava em: Em andamento' e 'Compra nacional' continua no topo", async () => {
    await painel(proc("nacional", "cancelado"));
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Em andamento");
    expect(texto("#painel-compra")).toBe("Compra nacional");
  });

  it("status legado: 'Estava em' mostra o equivalente que as telas mostram (e o Reativar volta a ele)", async () => {
    await painel(proc("importacao", "cancelado", { status: "outro" as never }));
    expect(texto("#painel-cancelado-estava-em")).toMatch(/^Estava em: \S+/);
    expect(texto("#painel-cancelado-estava-em")).not.toMatch(/undefined/);
  });

  it("motivo longo (300 caracteres, uma palavra só): aparece inteiro e quebra a linha (não sai do painel)", async () => {
    const motivo = "x".repeat(300);
    await painel(proc("importacao", "cancelado", { cancelamento: { em: "2026-12-09T15:00:00.000Z", motivo } }));
    expect(texto("#painel-cancelado-motivo")).toBe(`Motivo: ${motivo}`);
    expect($("#painel-cancelado-motivo")!.className).toContain("break-words");
  });

  it("a data é a de Brasília: cancelado às 01:30 UTC de 10/12 aparece como 09/12", async () => {
    await painel(proc("importacao", "cancelado", { cancelamento: { em: "2026-12-10T01:30:00.000Z" } }));
    expect(texto("#painel-cancelado-titulo")).toBe("Cancelado em 09/12");
  });

  it("os dados do processo continuam todos lá (paciente, medicamentos, pendências, atualizações)", async () => {
    await painel(proc("importacao", "cancelado"));
    expect(texto("#painel-titulo")).toBe("TESTE Maria Aparecida");
    expect(texto("#painel-medicamentos")).toContain("PEMBROLIZUMABE");
    expect(texto("#painel-pendencias")).toContain("Enviar laudo");
    expect(texto("#painel-bloco-atualizacoes")).toContain("Chegou na alfândega");
  });

  it("a reserva dos ícones do topo é a do somente leitura (só o Fechar) — escritor ou não", async () => {
    await painel(proc("importacao", "cancelado"), "escritor");
    expect($("#painel-linha-cima")!.className).toContain("pr-[52px]");
    expect($("#painel-linha-cima")!.className).not.toContain("pr-[156px]");
    // Sem a linha de cima (sem pasta, PO nem Compra nacional) a reserva vai no próprio nome.
    document.body.innerHTML = "";
    await painel(proc("importacao", "cancelado", { pasta: "", numeroPo: "" }));
    expect($("#painel-linha-cima")).toBeNull();
    expect($("#painel-titulo")!.className).toContain("pr-[52px]");
  });

  it("o botão Fechar existe e funciona", async () => {
    const close = vi.fn();
    await painel(proc("importacao", "cancelado"), "escritor", { close });
    $("#btn-painel-fechar")!.click();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("Documentos: a lista e o baixar continuam; subir e apagar não existem (só leitura)", async () => {
    apiDocumentosFalsa.semear("p1", [documentoFalso({ id: "d1", nomeOriginal: "laudo.pdf" })]);
    await painel(proc("importacao", "cancelado"));
    expect(tem("#documentos-lista") || tem("#documentos-grade")).toBe(true);
    expect(document.body.textContent).toMatch(/laudo\.pdf/i);
    expect(tem("#btn-documentos-anexar")).toBe(false);
    expect(tem("[id^='btn-apagar-documento']")).toBe(false);
    expect(tem("#documentos-soltar")).toBe(false);
  });

  it("Documentos num processo NORMAL de quem escreve: o anexar existe (controle da comparação)", async () => {
    apiDocumentosFalsa.semear("p1", [documentoFalso({ id: "d1", nomeOriginal: "laudo.pdf" })]);
    await painel(proc("importacao", "normal"));
    expect(tem("#btn-documentos-anexar")).toBe(true);
  });
});

describe("os botões do rodapé", () => {
  it("'Cancelar processo' emite `cancelar` com o processo; e nunca `edit`, `mover` ou `delete`", async () => {
    const cancelar = vi.fn();
    const outros = { edit: vi.fn(), mover: vi.fn(), delete: vi.fn(), reativar: vi.fn() };
    const p = proc("importacao", "normal");
    await painel(p, "escritor", { cancelar, ...outros });
    $("#btn-painel-cancelar")!.click();
    expect(cancelar).toHaveBeenCalledTimes(1);
    expect(cancelar).toHaveBeenCalledWith(p);
    for (const f of Object.values(outros)) expect(f).not.toHaveBeenCalled();
  });

  it("'Reativar processo' emite `reativar` com o processo, e nada mais", async () => {
    const reativar = vi.fn();
    const outros = { edit: vi.fn(), mover: vi.fn(), delete: vi.fn(), cancelar: vi.fn() };
    const p = proc("nacional", "cancelado");
    await painel(p, "escritor", { reativar, ...outros });
    $("#btn-painel-reativar")!.click();
    expect(reativar).toHaveBeenCalledWith(p);
    for (const f of Object.values(outros)) expect(f).not.toHaveBeenCalled();
  });

  it("'Excluir processo' do cancelado continua abrindo a confirmação de sempre e emite `delete`", async () => {
    const del = vi.fn();
    await painel(proc("importacao", "cancelado"), "escritor", { delete: del });
    $("#btn-painel-excluir")!.click();
    await nextTick();
    expect(document.getElementById("confirm-dialog-title")?.textContent).toBe("Excluir processo");
    document.getElementById("btn-confirm-dialog-confirm")!.click();
    expect(del).toHaveBeenCalledWith("p1");
  });

  it("'Cancelar processo' fica desabilitado enquanto a mudança de coluna grava (movendo)", async () => {
    await painel(proc("importacao", "normal"), "escritor", {}, { movendo: true });
    expect(($("#btn-painel-cancelar") as HTMLButtonElement).disabled).toBe(true);
  });

  it("estilo: neutro (sem o vermelho do Excluir), alvo de toque de 44px abaixo de lg e o mesmo tamanho de texto do Excluir", async () => {
    await painel(proc("importacao", "normal"));
    const cancelar = $("#btn-painel-cancelar")!;
    const excluir = $("#btn-painel-excluir")!;
    expect(cancelar.className).toContain("min-h-11");
    expect(cancelar.className).toContain("lg:min-h-9");
    expect(cancelar.className).toContain("text-[12.5px]");
    expect(cancelar.className).toContain("font-semibold");
    expect(cancelar.className).not.toMatch(/9a3828|efd3cc|fbeeea|danger/);
    expect(excluir.className).toMatch(/9a3828/);
    expect($("#btn-painel-reativar") === null).toBe(true);
  });

  it("'Reativar processo': 44px abaixo de lg e principal (fundo accent-dark)", async () => {
    await painel(proc("importacao", "cancelado"));
    expect($("#btn-painel-reativar")!.className).toContain("min-h-11");
    expect($("#btn-painel-reativar")!.className).toContain("bg-accent-dark");
  });

  it("os ícones novos existem e são os do registro", async () => {
    await painel(proc("importacao", "normal"));
    const caminhos = [...$("#btn-painel-cancelar")!.querySelectorAll("path")].map((p) => p.getAttribute("d"));
    expect(caminhos).toEqual(ICONES_PROCESSO.cancelar);
    expect(ICONES_PROCESSO.reativar.length).toBeGreaterThan(0);
  });

  it("rodapé: a ordem é Cancelar, depois Excluir (e Reativar, depois Excluir no cancelado)", async () => {
    await painel(proc("importacao", "normal"));
    const ids = [...document.querySelectorAll("#painel-bloco-rodape button")].map((b) => b.id);
    expect(ids).toEqual(["btn-painel-cancelar", "btn-painel-excluir"]);
    document.body.innerHTML = "";
    await painel(proc("importacao", "cancelado"));
    expect([...document.querySelectorAll("#painel-bloco-rodape button")].map((b) => b.id)).toEqual(["btn-painel-reativar", "btn-painel-excluir"]);
  });

  it("Entregue (Importação e Nacional): o rodapé é só o Excluir, como antes", async () => {
    for (const compra of ["importacao", "nacional"] as const) {
      document.body.innerHTML = "";
      await painel(proc(compra, "entregue"));
      expect([...document.querySelectorAll("#painel-bloco-rodape button")].map((b) => b.id), compra).toEqual(["btn-painel-excluir"]);
    }
  });

  it("consultor e só-leitura: o rodapé nem existe", async () => {
    for (const quem of ["consultor", "so-leitura"] as const) {
      document.body.innerHTML = "";
      await painel(proc("importacao", "cancelado"), quem);
      expect(tem("#painel-bloco-rodape"), quem).toBe(false);
    }
  });

  it("Nacional com Desembaraço guardado e status efetivo Entregue (sem 'entregue' no campo): não é cancelável", async () => {
    await painel(proc("nacional", "normal", { status: "entregue" }));
    expect(tem("#btn-painel-cancelar")).toBe(false);
  });
});

describe("a barra de um processo NÃO cancelado continua a de sempre (fora o botão novo)", () => {
  it("etiqueta de status, Editar e 'Mover para…' continuam no lugar e o bloco de cancelado não existe", async () => {
    await painel(proc("importacao", "normal"));
    expect(texto("#painel-status")).toBe("Desembaraço");
    expect(tem("#btn-painel-editar")).toBe(true);
    expect(tem("[id^='btn-mover-painel-']")).toBe(true);
    expect(tem("#painel-cancelado")).toBe(false);
    expect($("#painel-linha-cima")!.className).toContain("pr-[156px]");
  });

  it("'Editar processo' emite `edit` (o caminho do formulário só existe fora do cancelado)", async () => {
    const edit = vi.fn();
    const p = proc("importacao", "normal");
    await painel(p, "escritor", { edit });
    $("#btn-painel-editar")!.click();
    expect(edit).toHaveBeenCalledWith(p);
  });
});
