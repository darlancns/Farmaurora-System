// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import type { Processo, StatusProcesso } from "#shared/types/processo";
import ProcessoPainel from "../../app/components/processos/ProcessoPainel.vue";
import { useMoverProcesso } from "../../app/composables/useMoverProcesso";
import { controlesEntregaParaTela } from "../../app/utils/processoControlesEntrega";
import { opcoesMoverPara, textoConfirmacaoMover } from "../../app/utils/processoKanban";
import { camposDatas, mostraDespachanteTransportadora } from "../../app/utils/processoPainel";
import { secaoEnvio } from "../../app/utils/processoPainelSecoes";
import { metaDoStatusDoProcesso } from "../../app/utils/processoStatus";
import { ApiDocumentosFalsa } from "./helpers/apiDocumentosFalsa";

// Barra lateral da compra Nacional (Etapa 5). O Nacional é "sem Envio": a seção "Envio e desembaraço" não existe (mesmo com os
// valores de Importação guardados), as Datas são só as 3 dele com os rótulos dele, a etiqueta de status e o "Mover para…" usam
// só os 2 status (Em andamento e Entregue) a partir do status EFETIVO, e os controles do Entregue não têm DIR. O topo (Compra
// nacional, Pasta e PO) não muda. A Importação com os MESMOS dados continua igual. Componente real no happy-dom.

const apiDocumentosFalsa = new ApiDocumentosFalsa();
let restaurarFetchDeDocumentos: (() => void) | undefined;
beforeEach(() => {
  restaurarFetchDeDocumentos = apiDocumentosFalsa.instalar();
});

// Um processo que já foi Importação: TODOS os campos de Importação preenchidos (Envio, Cia., AWB, Despachante, DIR e as 12 datas).
const TODAS_AS_DATAS = {
  dataCompraPO: "05/08",
  dataEmbarque: "10/08/2026",
  aberturaThread: "12/08",
  dataChegadaBrasil: "20/08",
  registroRadar: "21/08",
  registroDuimp: "22/08",
  registroLpco: "23/08",
  dataEntrega: "2026-11-20",
  msAnexadoEm: "2026-11-10",
  prazoAnvisa: "2026-11-25",
  previsaoEntrega: "28/08",
  supostaEstimativa: "Entre 28/08 e 02/09",
};

function proc(extra: Partial<Processo> = {}): Processo {
  return {
    id: "p1",
    paciente: "TESTE Maria Aparecida",
    numeroRemessa: 1,
    pasta: "2026 - 366",
    numeroPo: "PO26-10-0471",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    fornecedor: "Nacional",
    modalEnvio: "Courier Simples",
    companhiaAerea: "DHL",
    numeroAwb: "957-12345678",
    despachante: "Marcelo Lima",
    dirProtocolo: "pegar_dir_protocolo",
    pagamentoTransportadora: "pendente",
    transportadoraNacional: { nome: "AJC", cotacao: "COT-9", valor: 1500 },
    localEntrega: "Clínica X",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "desembaraco",
    datas: { ...TODAS_AS_DATAS },
    pendencias: ["Enviar laudo"],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "v1",
    compra: "nacional",
    ...extra,
  };
}
const importacao = (extra: Partial<Processo> = {}) => proc({ compra: "importacao", ...extra });

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];
function painel(p: Processo, onMover?: (processo: Processo, para: StatusProcesso) => void): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(defineComponent({ setup: () => () => h(ProcessoPainel, { processo: p, onMover }) }));
  app.mount(el);
  montados.push({ unmount: () => app.unmount(), el });
  return el;
}
afterEach(() => {
  while (montados.length) {
    const m = montados.pop()!;
    m.unmount();
    m.el.remove();
  }
  document.body.innerHTML = "";
  restaurarFetchDeDocumentos?.();
  vi.restoreAllMocks();
});

const $ = (seletor: string) => document.querySelector<HTMLElement>(seletor);
const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const rotulosDatas = () =>
  [...document.querySelectorAll("#painel-bloco-datas [id^='painel-']")].map((n) => n.previousElementSibling?.textContent?.trim());
async function itensDoMover(): Promise<HTMLElement[]> {
  $("#btn-mover-painel-p1")!.click();
  await nextTick();
  await nextTick();
  return [...document.querySelectorAll<HTMLElement>("[role='menuitem']")];
}

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("Nacional: sem 'Envio e desembaraço', mesmo com os valores de Importação guardados", () => {
  it("a seção não existe e nenhum campo dela (Envio, Cia., AWB, Despachante, DIR) aparece em lugar nenhum", () => {
    for (const status of ["desembaraco", "entregue"] as const) {
      painel(proc({ status }));
      expect($("#painel-bloco-envio"), status).toBeNull();
      for (const id of ["envio", "cia", "awb", "despachante", "dir-protocolo"]) expect($(`#painel-${id}`), `${status}: ${id}`).toBeNull();
      const tudo = texto($("[data-testid='processo-painel']"));
      for (const valor of ["Courier Simples", "DHL", "957-12345678", "Marcelo Lima", "Pegar DIR", "Envio e desembaraço"]) {
        expect(tudo, `${status}: ${valor}`).not.toContain(valor);
      }
      montados.pop()!.unmount();
      document.body.innerHTML = "";
    }
    expect(secaoEnvio(proc())).toBeNull();
  });

  it("Entrega e Pendências continuam: a Transportadora aparece (o Courier Simples guardado não a esconde) e o Local", () => {
    painel(proc());
    expect(texto($("#painel-transportadora"))).toBe("AJC · COT-9 · R$ 1.500,00");
    expect(texto($("#painel-local-entrega"))).toBe("Clínica X");
    expect(texto($("#painel-bloco-pendencias"))).toContain("Enviar laudo");
    expect(mostraDespachanteTransportadora({ compra: "nacional", modalEnvio: "Courier Simples" })).toBe(true);
  });

  it("o topo não muda: 'Compra nacional', Pasta e PO no cabeçalho", () => {
    painel(proc());
    expect(texto($("#painel-compra"))).toBe("Compra nacional");
    expect(texto($("#painel-pasta-po"))).toBe("Pasta 2026 - 366 · PO26-10-0471");
    expect(texto($("#painel-titulo"))).toBe("TESTE Maria Aparecida");
  });
});

describe("Nacional: Datas só as 3 dele", () => {
  it("'Data da compra', 'Previsão de entrega' e 'Data de entrega', nessa ordem; sem 'Compra (PO)' nem as 9 de Importação", () => {
    painel(proc());
    expect(rotulosDatas()).toEqual(["Data da compra", "Previsão de entrega", "Data de entrega"]);
    expect(texto($("#painel-data-compra-po"))).toBe("05/08");
    expect(texto($("#painel-previsao-entrega"))).toBe("28/08");
    expect(texto($("#painel-data-entrega"))).toBe("20/11/2026");
    for (const id of ["data-embarque", "abertura-thread", "chegada-brasil", "registro-radar", "registro-duimp", "registro-lpco", "ms-anexado", "prazo-anvisa", "suposta-estimativa"]) {
      expect($(`#painel-${id}`), id).toBeNull();
    }
    expect(texto($("#painel-bloco-datas"))).not.toContain("Compra (PO)");
  });

  it("só as preenchidas aparecem; sem nenhuma das 3, a seção some (mesmo com datas de Importação guardadas)", () => {
    painel(proc({ datas: { previsaoEntrega: "28/08", dataEmbarque: "10/08" } }));
    expect(rotulosDatas()).toEqual(["Previsão de entrega"]);
    montados.pop()!.unmount();
    document.body.innerHTML = "";

    painel(proc({ datas: { dataEmbarque: "10/08", registroLpco: "23/08" } }));
    expect($("#painel-bloco-datas")).toBeNull();
  });

  it("camposDatas: as 3 do Nacional (Previsão em destaque); a Importação tem as 12", () => {
    expect(camposDatas(proc()).map((c) => [c.id, c.rotulo])).toEqual([
      ["data-compra-po", "Data da compra"],
      ["previsao-entrega", "Previsão de entrega"],
      ["data-entrega", "Data de entrega"],
    ]);
    expect(camposDatas(proc()).find((c) => c.id === "previsao-entrega")!.destaque).toBe(true);
    expect(camposDatas(importacao())).toHaveLength(12);
  });
});

describe("Nacional: etiqueta de status e 'Mover para…' só com os 2 status, a partir do efetivo", () => {
  it("Desembaraço guardado: a etiqueta mostra 'Em andamento' e o menu só 'Entregue' (juntos, os 2 status)", async () => {
    const pedidos: Array<[string, StatusProcesso]> = [];
    painel(proc(), (p, para) => pedidos.push([p.id, para]));
    expect(texto($("#painel-status"))).toBe("Em andamento");
    const itens = await itensDoMover();
    expect(itens.map((i) => [i.id, texto(i)])).toEqual([["mover-painel-p1-entregue", "Entregue"]]);
    itens[0]!.click();
    expect(pedidos).toEqual([["p1", "entregue"]]);
  });

  it("Entregue: a etiqueta 'Entregue' e o menu só 'Em andamento'", async () => {
    painel(proc({ status: "entregue" }));
    expect(texto($("#painel-status"))).toBe("Entregue");
    const itens = await itensDoMover();
    expect(itens.map((i) => [i.id, texto(i)])).toEqual([["mover-painel-p1-em-andamento", "Em andamento"]]);
  });

  it("qualquer status guardado (Em trânsito, Liberado, Na origem) é Em andamento na etiqueta e no menu", () => {
    for (const status of ["em_transito", "liberado", "elaboracao_fornecedores"] as const) {
      expect(metaDoStatusDoProcesso(proc({ status })).label, status).toBe("Em andamento");
      expect(opcoesMoverPara(proc({ status })).map((c) => c.rotulo), status).toEqual(["Entregue"]);
    }
    expect(metaDoStatusDoProcesso(proc({ status: "entregue" }))).toEqual({ label: "Entregue", badgeClass: "bg-green-100 text-green-800" });
  });

  it("confirmação e aviso do Mover usam os rótulos do Nacional; destino da Importação ou o mesmo status efetivo é ignorado", () => {
    const toast = vi.fn();
    const mover = useMoverProcesso({
      podeEditar: () => true,
      obter: () => undefined,
      mover: vi.fn(),
      recarregar: vi.fn(),
      toast,
    });
    mover.pedir(proc(), "liberado");
    expect(mover.pedido.value).toBeNull();
    mover.pedir(proc(), "elaboracao_fornecedores"); // Desembaraço guardado = já Em andamento
    expect(mover.pedido.value).toBeNull();

    mover.pedir(proc(), "entregue");
    expect(mover.pedido.value).toMatchObject({ de: "elaboracao_fornecedores", para: "entregue", tipo: "entrega" });
    expect(mover.pedido.value!.mensagem).toContain("de Em andamento para Entregue?");

    mover.cancelar();
    mover.pedir(proc({ status: "entregue" }), "elaboracao_fornecedores");
    expect(mover.pedido.value!.mensagem).toContain("de Entregue para Em andamento?");
    expect(textoConfirmacaoMover("X", "elaboracao_fornecedores", "entregue")).toContain("de Na origem para Entregue?");
  });
});

describe("Nacional: controles do Entregue sem DIR (pagamento pelo nome)", () => {
  it("Entregue com Courier Simples guardado + AJC: só 'AJC pendente' (na Entrega); nenhum DIR na barra", () => {
    painel(proc({ status: "entregue" }));
    expect(texto($("#painel-pagamento-transportadora"))).toBe("AJC pendente");
    expect($("#painel-bloco-entrega")!.contains($("#painel-pagamento-transportadora"))).toBe(true);
    expect($("#painel-dir-protocolo")).toBeNull();
  });

  it("controlesEntregaParaTela (regra única): Courier Simples ou Formal guardado, só o pagamento", () => {
    for (const modalEnvio of ["Courier Simples", "Courier Formal"]) {
      const lista = controlesEntregaParaTela(proc({ status: "entregue", modalEnvio, dirProtocolo: "dir_no_drive" }));
      expect(lista.map((c) => c.chave), modalEnvio).toEqual(["pagamento"]);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("Importação com os MESMOS dados: a barra de sempre", () => {
  it("Envio e desembaraço com Envio, Cia., AWB (Courier Simples esconde Despachante e Transportadora)", () => {
    painel(importacao());
    expect(texto($("#painel-bloco-envio h3"))).toBe("Envio e desembaraço");
    expect(texto($("#painel-envio"))).toBe("Courier Simples");
    expect(texto($("#painel-cia"))).toBe("DHL");
    expect(texto($("#painel-awb"))).toBe("957-12345678");
    expect($("#painel-despachante")).toBeNull();
    expect($("#painel-transportadora")).toBeNull();
  });

  it("as 12 datas, com 'Compra (PO)' e 'Previsão entrega'", () => {
    painel(importacao());
    expect(rotulosDatas()).toEqual([
      "Compra (PO)",
      "Embarque",
      "Abertura thread",
      "Chegada Brasil",
      "Registro Radar",
      "Registro Duimp",
      "Registro Lpco",
      "Data de entrega",
      "MS Anexado em",
      "Prazo da ANVISA",
      "Previsão entrega",
      "Suposta estimativa",
    ]);
  });

  it("5 status: a etiqueta 'Desembaraço' e as outras 4 no menu", async () => {
    painel(importacao());
    expect(texto($("#painel-status"))).toBe("Desembaraço");
    expect((await itensDoMover()).map((i) => texto(i))).toEqual(["Na origem", "Em trânsito", "Liberado", "Entregue"]);
  });

  it("Entregue com Courier Simples: o DIR aparece (no Envio) e o pagamento não (a transportadora fica oculta)", () => {
    painel(importacao({ status: "entregue" }));
    expect(texto($("#painel-dir-protocolo"))).toBe("Pegar DIR e Protocolo");
    expect($("#painel-bloco-envio")!.contains($("#painel-dir-protocolo"))).toBe(true);
    expect($("#painel-pagamento-transportadora")).toBeNull();
    expect(controlesEntregaParaTela(importacao({ status: "entregue" })).map((c) => c.chave)).toEqual(["dir"]);
  });

  it("sem a Compra (linha antiga) também é Importação", () => {
    const { compra: _c, ...semCompra } = importacao();
    painel(semCompra as Processo);
    expect($("#painel-bloco-envio")).not.toBeNull();
    expect(texto($("#painel-status"))).toBe("Desembaraço");
  });
});
