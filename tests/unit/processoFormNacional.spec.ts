// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import type { NewProcessoDTO, Processo, ProcessoFormPatchPayload } from "#shared/types/processo";
import { CAMPOS_SO_DA_IMPORTACAO, DATAS_SO_DA_IMPORTACAO, datasDoNacional } from "#shared/utils/compraNacional";
import ProcessoFormModal from "../../app/components/processos/ProcessoFormModal.vue";
import { montarPatchDiferencial, validarProcessoForm, type EstadoEdicao } from "../../app/utils/processoFormPayload";
import { montarProcesso, type FollowUpRow } from "../../server/utils/processoMappers";
import { CADASTROS_FOLLOWUP_FIXTURE } from "./helpers/cadastrosFollowUpFixtures";
import { CONSULTORES_FIXTURE } from "./helpers/consultoresFixtures";
import { formCompleto, linhaCompleta, MEDICAMENTOS } from "./helpers/processoEdicaoFixtures";

// Etapa 4 da compra Nacional: o FORMULÁRIO (ProcessoFormModal real, no happy-dom). Com Compra = Nacional o bloco "Envio e
// desembaraço" some do DOM (v-if), as Datas ficam com 3 campos, o status com 2 opções, o Despachante deixa de ser exigido e
// nem a criação nem o patch levam os campos só da Importação. Os valores escondidos ficam no formulário e voltam ao trocar
// de volta para Importação. "Hoje" = 17/11/2026 (terça).

vi.mock("#shared/utils/dataBrasilia", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#shared/utils/dataBrasilia")>()),
  hojeBrasilia: () => "2026-11-17",
}));

const DATAS_ESCONDIDAS = [
  "pf-data-embarque",
  "pf-thread",
  "pf-chegada",
  "pf-radar",
  "pf-duimp",
  "pf-lpco",
  "pf-ms-anexado",
  "pf-prazo-anvisa",
  "pf-suposta-estimativa",
];
const ENVIO_ESCONDIDO = ["pf-modal", "pf-cia-aerea", "pf-awb", "pf-despachante", "pf-dir-protocolo"];
const DATAS_NACIONAL = ["pf-data-po", "pf-previsao", "pf-data-entrega"];
const TODAS_AS_DATAS = [
  "pf-data-po",
  "pf-data-embarque",
  "pf-thread",
  "pf-chegada",
  "pf-radar",
  "pf-duimp",
  "pf-lpco",
  "pf-data-entrega",
  "pf-ms-anexado",
  "pf-prazo-anvisa",
  "pf-previsao",
  "pf-suposta-estimativa",
];
const AVISO = "Envio e datas de importação ficam guardados e voltam se a compra voltar a ser Importação.";

// Linha de banco: a de sempre (Importação, Air Cargo, Despachante, AWB, 7 datas preenchidas), sem o valor da transportadora
// (o happy-dom acha 1500 inválido num <input type=number step=0.01>).
const processo = (extra: Record<string, unknown> = {}): Processo =>
  montarProcesso(linhaCompleta({ transportadora_nacional_valor: null, ...extra }) as unknown as FollowUpRow);

// Nacional SEM nenhum valor de Importação guardado.
const SEM_IMPORTACAO = {
  compra: "nacional",
  modal_envio: null,
  companhia_aerea: null,
  numero_awb: null,
  despachante: null,
  data_embarque: null,
  abertura_thread: null,
  data_chegada_brasil: null,
  registro_radar: null,
  registro_duimp: null,
  registro_lpco: null,
  suposta_estimativa: null,
  ms_anexado_em: null,
  prazo_anvisa: null,
  dir_protocolo: null,
};

let app: App | null = null;
let raiz: HTMLElement | null = null;
interface Saida {
  submit: NewProcessoDTO[];
  update: Array<[string, ProcessoFormPatchPayload]>;
  invalid: string[];
  unchanged: number;
}
let saida: Saida;

const $ = <T extends Element = HTMLElement>(sel: string): T | null => document.querySelector<T>(sel);
const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const existe = (id: string) => $(`#${id}`) !== null;
const valor = (id: string) => $<HTMLInputElement>(`#${id}`)!.value;
const nafio = (corpo: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(corpo)) as Record<string, unknown>;

async function esperar(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function abrir(editando: Processo | null = null): Promise<void> {
  saida = { submit: [], update: [], invalid: [], unchanged: 0 };
  raiz = document.createElement("div");
  document.body.appendChild(raiz);
  app = createApp(
    defineComponent({
      setup: () => () =>
        h(ProcessoFormModal, {
          editingProcesso: editando,
          consultores: CONSULTORES_FIXTURE,
          cadastros: CADASTROS_FOLLOWUP_FIXTURE,
          onSubmit: (p: NewProcessoDTO) => saida.submit.push(p),
          onUpdate: (id: string, p: ProcessoFormPatchPayload) => saida.update.push([id, p]),
          onInvalid: (m: string) => saida.invalid.push(m),
          onUnchanged: () => saida.unchanged++,
        }),
    }),
  );
  app.mount(raiz);
  await esperar();
}

async function opcoes(selectId: string): Promise<string[]> {
  $<HTMLButtonElement>(`#${selectId}`)!.click();
  await nextTick();
  const lista = [...document.querySelectorAll<HTMLElement>(`#${selectId}-listbox [role='option']`)].map(texto);
  $<HTMLButtonElement>(`#${selectId}`)!.click(); // fecha
  await nextTick();
  return lista;
}

async function escolher(selectId: string, rotulo: string): Promise<void> {
  $<HTMLButtonElement>(`#${selectId}`)!.click();
  await nextTick();
  const opcao = [...document.querySelectorAll<HTMLElement>(`#${selectId}-listbox [role='option']`)].find((o) => texto(o) === rotulo);
  expect(opcao, `opção ${rotulo} em ${selectId}`).toBeTruthy();
  opcao!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await esperar();
}

const compra = (rotulo: "Nacional" | "Importação") => escolher("pf-compra", rotulo);

async function digitar(id: string, v: string): Promise<void> {
  const campo = $<HTMLInputElement>(`#${id}`)!;
  campo.value = v;
  campo.dispatchEvent(new Event("input", { bubbles: true }));
  await esperar();
}

/** Campo de data: digita e sai (o ano e o erro são decididos ao sair). */
async function digitarData(id: string, v: string): Promise<void> {
  const campo = $<HTMLInputElement>(`#${id}`)!;
  campo.focus();
  campo.dispatchEvent(new FocusEvent("focus"));
  campo.value = v;
  campo.dispatchEvent(new Event("input"));
  campo.dispatchEvent(new FocusEvent("blur"));
  await esperar();
}

async function salvar(): Promise<void> {
  $("#processo-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await esperar();
}

async function salvarEConfirmarEntrega(): Promise<void> {
  await salvar();
  $<HTMLButtonElement>("#btn-entrega-confirmar")?.click();
  await esperar();
}

/** Novo processo com o mínimo para salvar (paciente e consultor). */
async function preencherMinimo(): Promise<void> {
  await digitar("pf-paciente", "Beltrana");
  await escolher("pf-consultor", "Dani");
}

const legendas = () => [...document.querySelectorAll("#processo-form fieldset > legend")].map(texto);
const rotuloDe = (id: string) => texto($(`label[for='${id}']`));
const idsDasDatas = () =>
  [...document.querySelectorAll<HTMLElement>("#processo-form [id]")].map((n) => n.id).filter((id) => TODAS_AS_DATAS.includes(id));

beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  app?.unmount();
  raiz?.remove();
  app = null;
  raiz = null;
  document.body.innerHTML = "";
  document.body.removeAttribute("style");
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("bloco Envio e desembaraço e as Datas", () => {
  it.each([
    ["criar e escolher Nacional", null, true],
    ["editar uma Importação e trocar para Nacional", processo(), true],
    ["abrir um Nacional (com Envio de Importação guardado)", processo({ compra: "nacional" }), false],
  ] as const)("%s: o bloco Envio não está no DOM e as Datas têm só as 3 do Nacional", async (_nome, editando, trocar) => {
    await abrir(editando);
    if (trocar) await compra("Nacional");
    expect(legendas()).toEqual(["Medicamentos e local de entrega", "Transportadora nacional", "Datas", "Pendências"]);
    for (const id of [...ENVIO_ESCONDIDO, ...DATAS_ESCONDIDAS]) expect(existe(id), id).toBe(false);
    expect(idsDasDatas()).toEqual(DATAS_NACIONAL);
    expect(DATAS_NACIONAL.map(rotuloDe)).toEqual(["Data da compra", "Previsão de entrega", "Data de entrega"]);
    expect(datasDoNacional().map((d) => d.id)).toEqual(DATAS_NACIONAL);
    // Pasta, PO e a Transportadora nacional continuam.
    for (const id of ["pf-pasta", "pf-numero-po", "pf-transp-nome", "pf-transp-cotacao", "pf-transp-valor", "pf-local-entrega"]) {
      expect(existe(id), id).toBe(true);
    }
  });

  it("Importação (criar e editar): o bloco Envio e as 12 datas continuam, com os rótulos de sempre", async () => {
    for (const editando of [null, processo()]) {
      await abrir(editando);
      expect(legendas()).toEqual(["Medicamentos e local de entrega", "Envio e desembaraço", "Transportadora nacional", "Datas", "Pendências"]);
      for (const id of ["pf-modal", "pf-cia-aerea", "pf-awb", "pf-despachante"]) expect(existe(id), id).toBe(true);
      expect(idsDasDatas()).toEqual(TODAS_AS_DATAS);
      expect(rotuloDe("pf-data-po")).toBe("Compra (PO)");
      expect(rotuloDe("pf-previsao")).toBe("Previsão entrega");
      expect(rotuloDe("pf-data-entrega")).toBe("Data de entrega");
      app!.unmount();
      raiz!.remove();
      app = null;
    }
  });

  it("as 3 datas do Nacional usam a MESMA grade e as mesmas classes de célula e de campo da Importação", async () => {
    await abrir(processo());
    const grade = () => $("#pf-data-po")!.closest("fieldset > div")!.getAttribute("class");
    const celula = (id: string) => $(`#${id}`)!.closest("fieldset > div > div")!.getAttribute("class");
    const campo = (id: string) => $(`#${id}`)!.getAttribute("class");
    const antes = { grade: grade(), celulas: DATAS_NACIONAL.map(celula), campos: DATAS_NACIONAL.map(campo) };
    await compra("Nacional");
    expect({ grade: grade(), celulas: DATAS_NACIONAL.map(celula), campos: DATAS_NACIONAL.map(campo) }).toEqual(antes);
  });

  it("voltar para Importação devolve o bloco Envio e as 12 datas, na ordem de sempre", async () => {
    await abrir(processo());
    await compra("Nacional");
    await compra("Importação");
    expect(legendas()).toEqual(["Medicamentos e local de entrega", "Envio e desembaraço", "Transportadora nacional", "Datas", "Pendências"]);
    expect(idsDasDatas()).toEqual(TODAS_AS_DATAS);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("Importação → Nacional → Importação devolve os valores", () => {
  it("criando: Envio, Cia., AWB, Despachante e datas digitados voltam iguais", async () => {
    await abrir();
    await escolher("pf-modal", "Air Cargo");
    await escolher("pf-cia-aerea", "Lufthansa");
    await digitar("pf-awb", "957-55555555");
    await escolher("pf-despachante", "STAR CUSTOMS");
    await digitarData("pf-data-embarque", "1011");
    await digitarData("pf-prazo-anvisa", "2011");
    await compra("Nacional");
    expect(existe("pf-awb")).toBe(false);
    await compra("Importação");
    expect(texto($("#pf-modal"))).toBe("Air Cargo");
    expect(texto($("#pf-cia-aerea"))).toBe("Lufthansa");
    expect(valor("pf-awb")).toBe("957-55555555");
    expect(texto($("#pf-despachante"))).toBe("STAR CUSTOMS");
    expect(valor("pf-data-embarque")).toBe("10/11/2026");
    expect(valor("pf-prazo-anvisa")).toBe("20/11/2026");
  });

  it("editando: os valores do banco voltam e salvar depois da ida e volta não envia nada", async () => {
    await abrir(processo());
    const antes = ["pf-awb", ...TODAS_AS_DATAS].map(valor);
    await compra("Nacional");
    await compra("Importação");
    expect(["pf-awb", ...TODAS_AS_DATAS].map(valor)).toEqual(antes);
    expect(texto($("#pf-modal"))).toBe("Air Cargo");
    expect(texto($("#pf-despachante"))).toBe("Marcelo Lima");
    await salvar();
    expect(saida.unchanged).toBe(1);
    expect(saida.update).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("data inválida num campo escondido não trava o Salvar do Nacional", () => {
  it("Chegada Brasil inexistente (31/04) e depois Nacional: o Salvar envia (o campo desmontou e saiu do bloqueio)", async () => {
    await abrir();
    await preencherMinimo();
    await digitarData("pf-chegada", "3104");
    expect(texto($("#pf-chegada-erro"))).toBe("Data inexistente");
    await compra("Nacional");
    await salvar();
    expect(saida.invalid).toEqual([]);
    expect(saida.submit).toHaveLength(1);
    expect(saida.submit[0]!.compra).toBe("nacional");
  });

  it("controle: na Importação a mesma data inválida trava o Salvar", async () => {
    await abrir();
    await preencherMinimo();
    await digitarData("pf-chegada", "3104");
    await salvar();
    expect(saida.submit).toEqual([]);
    expect(texto($("#pf-chegada-erro"))).toBe("Data inexistente · Corrija ou limpe a data");
  });

  it("controle: data inválida num campo VISÍVEL do Nacional (Data da compra) continua travando", async () => {
    await abrir();
    await preencherMinimo();
    await compra("Nacional");
    await digitarData("pf-data-po", "3104");
    await salvar();
    expect(saida.submit).toEqual([]);
    expect(texto($("#pf-data-po-erro"))).toBe("Data inexistente · Corrija ou limpe a data");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("Despachante", () => {
  it.each(["Air Cargo", "Courier Formal"])("Importação com %s e sem Despachante: continua exigido (editar e criar)", async (envio) => {
    await abrir(processo({ modal_envio: envio, companhia_aerea: null, despachante: null }));
    await digitar("pf-numero-processo", "999");
    await salvar();
    expect(saida.invalid).toEqual(["Despachante é obrigatório para o envio selecionado."]);
    expect(saida.update).toEqual([]);
  });

  it("criando: Air Cargo sem Despachante trava na Importação e passa depois de escolher Nacional", async () => {
    await abrir();
    await preencherMinimo();
    await escolher("pf-modal", "Air Cargo");
    await salvar();
    expect(saida.invalid).toEqual(["Despachante é obrigatório para o envio selecionado."]);
    await compra("Nacional");
    await salvar();
    expect(saida.submit).toHaveLength(1);
  });

  it.each(["Air Cargo", "Courier Formal"])("Nacional com %s guardado e sem Despachante: salva", async (envio) => {
    await abrir(processo({ compra: "nacional", modal_envio: envio, companhia_aerea: null, despachante: null }));
    await digitar("pf-numero-processo", "999");
    await salvar();
    expect(saida.invalid).toEqual([]);
    expect(saida.update).toEqual([["proc_1", { numeroProcesso: "999", parcial: true }]]);
  });

  it("regra pura: validarProcessoForm não exige Despachante no Nacional com Air Cargo guardado", () => {
    const form = { ...formCompleto(), despachante: "", modalEnvio: "Air Cargo" };
    expect(validarProcessoForm(form, MEDICAMENTOS, [], "Poros - Turquia").valido).toBe(false);
    expect(validarProcessoForm({ ...form, compra: "nacional" }, MEDICAMENTOS, [], "Poros - Turquia").valido).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("status no Nacional", () => {
  it("Importação: as 5 opções de sempre; Nacional: só 'Em andamento' e 'Entregue'", async () => {
    await abrir(processo());
    expect(await opcoes("pf-status")).toEqual(["Na origem", "Em trânsito", "Desembaraço", "Liberado", "Entregue"]);
    await compra("Nacional");
    expect(await opcoes("pf-status")).toEqual(["Em andamento", "Entregue"]);
    await compra("Importação");
    expect(await opcoes("pf-status")).toEqual(["Na origem", "Em trânsito", "Desembaraço", "Liberado", "Entregue"]);
  });

  it("Em trânsito vira 'Em andamento' ao trocar para Nacional e volta a 'Em trânsito' (o do banco) ao voltar; nada é enviado", async () => {
    await abrir(processo());
    expect(texto($("#pf-status"))).toBe("Em trânsito");
    await compra("Nacional");
    expect(texto($("#pf-status"))).toBe("Em andamento");
    await compra("Importação");
    expect(texto($("#pf-status"))).toBe("Em trânsito");
    await salvar();
    expect(saida.unchanged).toBe(1);
  });

  it("trocar para Nacional e salvar envia SÓ a compra: o status convertido não é gravado (o guardado volta na Importação)", async () => {
    await abrir(processo({ status: "desembaraco" }));
    await compra("Nacional");
    expect(texto($("#pf-status"))).toBe("Em andamento");
    await salvar();
    expect(saida.update).toEqual([["proc_1", { compra: "nacional", parcial: true }]]);
  });

  it.each([
    ["liberado", "Liberado"],
    ["entregue", "Entregue"],
    ["elaboracao_fornecedores", "Na origem"],
  ])("Importação com status %s: abre e fica como está (nada é convertido sem trocar a Compra)", async (status, rotulo) => {
    await abrir(processo({ status, data_entrega: status === "entregue" ? "2026-11-10" : null }));
    expect(texto($("#pf-status"))).toBe(rotulo);
    await salvar();
    expect(saida.unchanged).toBe(1);
  });

  it("Entregue continua Entregue nas duas trocas", async () => {
    await abrir(processo({ status: "entregue", data_entrega: "2026-11-10" }));
    await compra("Nacional");
    expect(texto($("#pf-status"))).toBe("Entregue");
    await compra("Importação");
    expect(texto($("#pf-status"))).toBe("Entregue");
  });

  it("Nacional com 'Em trânsito' guardado: mostra 'Em andamento'; salvar sem mexer (ou escolhendo 'Em andamento') não envia nada", async () => {
    await abrir(processo({ compra: "nacional" }));
    expect(texto($("#pf-status"))).toBe("Em andamento");
    await escolher("pf-status", "Em andamento");
    await salvar();
    expect(saida.unchanged).toBe(1);
    await compra("Importação");
    // Etapa 5: a leitura do servidor (montarProcesso) já entrega o Nacional com o status efetivo, então de volta à Importação o
    // select mostra "Na origem". O Em trânsito continua no banco (o formulário não manda status sem mudança).
    expect(texto($("#pf-status"))).toBe("Na origem");
  });

  it("processo com o status cru da Importação (resposta antiga, sem a conversão do servidor): o formulário converte sozinho", async () => {
    await abrir({ ...processo({ compra: "nacional" }), status: "em_transito" });
    expect(texto($("#pf-status"))).toBe("Em andamento");
    await salvar();
    expect(saida.unchanged).toBe(1);
    await compra("Importação");
    expect(texto($("#pf-status"))).toBe("Em trânsito");
  });

  it("Nacional: escolher Entregue envia o status (com a data de entrega confirmada)", async () => {
    await abrir(processo({ compra: "nacional", transportadora_nacional_nome: "TESTE Transportadora Beta" }));
    await escolher("pf-status", "Entregue");
    await salvarEConfirmarEntrega();
    expect(saida.update).toHaveLength(1);
    expect(nafio(saida.update[0]![1])).toEqual({ status: "entregue", datas: { dataEntrega: "2026-11-17" }, parcial: true });
  });

  it("criando: Desembaraço e depois Nacional vira 'Em andamento' no payload; voltar à Importação devolve Desembaraço", async () => {
    await abrir();
    await preencherMinimo();
    await escolher("pf-status", "Desembaraço");
    await compra("Nacional");
    expect(texto($("#pf-status"))).toBe("Em andamento");
    await salvar();
    expect(saida.submit[0]!.status).toBe("elaboracao_fornecedores");
    await compra("Importação");
    expect(texto($("#pf-status"))).toBe("Desembaraço");
  });

  it("um status ESCOLHIDO no Nacional (Entregue) continua ao voltar para Importação (só o que o Nacional apenas mostrava volta)", async () => {
    await abrir(processo());
    await compra("Nacional");
    await escolher("pf-status", "Entregue");
    await compra("Importação");
    expect(texto($("#pf-status"))).toBe("Entregue");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("payload", () => {
  async function digitarTudoDeImportacao(): Promise<void> {
    await escolher("pf-modal", "Courier Formal");
    await escolher("pf-cia-aerea", "DHL");
    await digitar("pf-awb", "ZZ-1");
    await escolher("pf-despachante", "STAR CUSTOMS");
    for (const id of DATAS_ESCONDIDAS) await digitarData(id, "1011");
    await digitarData("pf-data-po", "0511");
  }

  it("criar Nacional depois de digitar o Envio e as 9 datas: nasce limpo (só as 3 datas dele)", async () => {
    await abrir();
    await preencherMinimo();
    await digitarTudoDeImportacao();
    await compra("Nacional");
    await salvar();
    expect(saida.invalid).toEqual([]);
    const corpo = nafio(saida.submit[0]);
    for (const campo of CAMPOS_SO_DA_IMPORTACAO) expect(corpo, campo).not.toHaveProperty(campo);
    expect(corpo.datas).toEqual({ dataCompraPO: "05/11/2026" });
    expect(corpo.compra).toBe("nacional");
  });

  it("controle: a mesma criação como Importação leva tudo, como hoje", async () => {
    await abrir();
    await preencherMinimo();
    await digitarTudoDeImportacao();
    await salvar();
    expect(saida.invalid).toEqual([]);
    const corpo = nafio(saida.submit[0]);
    expect(corpo).toMatchObject({ compra: "importacao", modalEnvio: "Courier Formal", companhiaAerea: "DHL", numeroAwb: "ZZ-1", despachante: "STAR CUSTOMS" });
    expect(Object.keys(corpo.datas as object).sort()).toEqual([...DATAS_SO_DA_IMPORTACAO, "dataCompraPO"].sort());
  });

  it("editar: mudar AWB e uma data escondida e depois trocar para Nacional não os envia (nada se apaga)", async () => {
    await abrir(processo());
    await digitar("pf-awb", "ZZ999");
    await digitarData("pf-data-embarque", "0111");
    await escolher("pf-despachante", "STAR CUSTOMS");
    await compra("Nacional");
    await salvar();
    expect(saida.update).toEqual([["proc_1", { compra: "nacional", parcial: true }]]);
  });

  it("editar um Nacional: só os campos que valem vão (a Data da compra)", async () => {
    await abrir(processo({ compra: "nacional" }));
    await digitarData("pf-data-po", "0511");
    await salvar();
    expect(saida.update).toEqual([["proc_1", { datas: { dataCompraPO: "05/11/2026" }, parcial: true }]]);
  });

  it("editar um Nacional de volta para Importação: tudo como hoje (a compra e o AWB mudado)", async () => {
    await abrir(processo({ compra: "nacional" }));
    await compra("Importação");
    await digitar("pf-awb", "ZZ999");
    await salvar();
    expect(saida.update).toEqual([["proc_1", { compra: "importacao", numeroAwb: "ZZ999", parcial: true }]]);
  });

  it("controle: editar uma Importação continua mandando AWB e datas mudados", async () => {
    await abrir(processo());
    await digitar("pf-awb", "ZZ999");
    await digitarData("pf-data-embarque", "0111");
    await salvar();
    expect(saida.update).toEqual([["proc_1", { numeroAwb: "ZZ999", datas: { dataEmbarque: "01/11/2026" }, parcial: true }]]);
  });

  it("regra pura (montarPatchDiferencial): Nacional com os campos de Importação ESVAZIADOS não manda null para nenhum", () => {
    const estado = (form: ReturnType<typeof formCompleto>): EstadoEdicao => ({ form, medicamentos: MEDICAMENTOS, pendencias: [], fornecedor: "Poros - Turquia" });
    const vazio = Object.fromEntries([...CAMPOS_SO_DA_IMPORTACAO, ...DATAS_SO_DA_IMPORTACAO].map((c) => [c, ""]));
    const inicial = estado({ ...formCompleto(), dirProtocolo: "dir_no_drive" });
    expect(montarPatchDiferencial(inicial, estado({ ...inicial.form, ...vazio, compra: "nacional" }))).toEqual({ compra: "nacional", parcial: true });
    // Controle: na Importação os mesmos campos esvaziados vão como null (como hoje).
    const patch = montarPatchDiferencial(inicial, estado({ ...inicial.form, ...vazio }))!;
    for (const campo of CAMPOS_SO_DA_IMPORTACAO) expect(patch, campo).toHaveProperty(campo, null);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("aviso de valores de Importação guardados", () => {
  it("Nacional com Envio, AWB e datas guardados: a nota aparece no FIM do bloco Datas", async () => {
    await abrir(processo({ compra: "nacional" }));
    const nota = $("#pf-aviso-importacao-guardada")!;
    expect(nota).not.toBeNull();
    expect(nota.tagName).toBe("P");
    expect(nota.getAttribute("role")).toBe("note");
    expect(texto(nota)).toBe(AVISO);
    const fieldset = nota.closest("fieldset")!;
    expect(texto(fieldset.querySelector(":scope > legend"))).toBe("Datas");
    expect(fieldset.lastElementChild).toBe(nota);
    expect(document.querySelectorAll("#processo-form fieldset")).toHaveLength(4);
  });

  it.each([
    ["só o Envio", { modal_envio: "Air Cargo" }],
    ["só o AWB", { numero_awb: "1" }],
    ["só o Despachante", { despachante: "STAR CUSTOMS" }],
    ["só a Cia. aérea", { companhia_aerea: "Lufthansa" }],
    ["só o DIR", { dir_protocolo: "dir_no_drive" }],
    ["só o Registro Lpco", { registro_lpco: "13/09" }],
    ["só o Prazo da ANVISA", { prazo_anvisa: "2026-11-20" }],
    ["só a Suposta estimativa", { suposta_estimativa: "fim do mês" }],
  ])("Nacional com %s guardado: a nota aparece", async (_nome, extra) => {
    await abrir(processo({ ...SEM_IMPORTACAO, ...extra }));
    expect(existe("pf-aviso-importacao-guardada")).toBe(true);
  });

  it("Nacional SEM nenhum valor de Importação: sem nota (as 3 datas dele preenchidas não contam)", async () => {
    await abrir(processo({ ...SEM_IMPORTACAO, data_entrega: "2026-11-10" }));
    expect(existe("pf-aviso-importacao-guardada")).toBe(false);
  });

  it("criando: Nacional sem nada digitado não tem nota; com um AWB digitado antes de trocar, tem", async () => {
    await abrir();
    await compra("Nacional");
    expect(existe("pf-aviso-importacao-guardada")).toBe(false);
    await compra("Importação");
    await digitar("pf-awb", "X1");
    await compra("Nacional");
    expect(existe("pf-aviso-importacao-guardada")).toBe(true);
  });

  it("Importação com todos os valores: nunca há nota", async () => {
    await abrir(processo());
    expect(existe("pf-aviso-importacao-guardada")).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────
describe("foco e Tab no Nacional", () => {
  // A ordem de tabulação é a do DOM (nenhum tabindex positivo nem order-*): os focáveis do formulário, na ordem.
  const ORDEM_NACIONAL = [
    "pf-paciente",
    "pf-pasta",
    "pf-numero-po",
    "pf-compra",
    "pf-numero-processo",
    "pf-local-entrega",
    "pf-empresa",
    "pf-responsavel",
    "pf-consultor",
    "pf-fornecedor",
    "pf-status",
    "pf-status-pagamento",
    "pf-transp-nome",
    "pf-transp-cotacao",
    "pf-transp-valor",
    "pf-data-po",
    "pf-previsao",
    "pf-data-entrega",
    "btn-add-pendencia",
  ];

  it.each([
    ["criando", null],
    ["Nacional com Courier Simples guardado (a Transportadora aparece mesmo assim)", processo({ compra: "nacional", modal_envio: "Courier Simples", despachante: null })],
  ] as const)("%s: os focáveis seguem a ordem do DOM, sem pular para campo escondido", async (_nome, editando) => {
    await abrir(editando);
    if (!editando) await compra("Nacional");
    const focaveis = [...document.querySelectorAll<HTMLElement>("#processo-form input:not([disabled]), #processo-form button:not([disabled])")]
      .map((n) => n.id)
      .filter((id) => ORDEM_NACIONAL.includes(id));
    expect(focaveis).toEqual(ORDEM_NACIONAL);
    for (const n of document.querySelectorAll<HTMLElement>("#processo-form [tabindex]")) {
      expect(Number(n.getAttribute("tabindex")), n.id).toBeLessThanOrEqual(0);
    }
  });

  it("o foco fica no select da Compra depois de trocar (o bloco que some vem depois dele)", async () => {
    await abrir();
    $<HTMLButtonElement>("#pf-compra")!.focus();
    await compra("Nacional");
    expect(document.activeElement?.id).toBe("pf-compra");
  });
});
