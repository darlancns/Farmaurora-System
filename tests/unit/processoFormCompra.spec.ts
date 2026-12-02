// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, shallowRef } from "vue";
import { ROTULOS_TIPO_COMPRA, TIPOS_COMPRA_PROCESSO } from "#shared/constants/processos";
import type { Processo } from "#shared/types/processo";
import ProcessoFormModal from "../../app/components/processos/ProcessoFormModal.vue";
import { useProcessoForm } from "../../app/composables/useProcessoForm";
import { TIPO_COMPRA_OPTIONS } from "../../app/utils/processoOptions";
import { montarProcesso, type FollowUpRow } from "../../server/utils/processoMappers";
import { CADASTROS_FOLLOWUP_FIXTURE } from "./helpers/cadastrosFollowUpFixtures";
import { VERSAO, linhaCompleta } from "./helpers/processoEdicaoFixtures";

// O select "Compra" (Importação | Nacional) do formulário do Follow-Up, no componente real (ProcessoFormModal). Padrão Importação ao
// criar e ao editar um processo antigo; criar sempre manda `compra`; editar manda só se mudou; escolher Nacional não limpa nem
// trava nada, mas esconde o bloco Envio e 9 datas (o resto do formulário do Nacional está em processoFormNacional.spec.ts). A
// posição e as classes da linha 2 são conferidas em processoFormOrdem.spec.ts.

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];

function montar(componente: ReturnType<typeof defineComponent>): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(componente);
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
});

// Sem o valor da transportadora: o happy-dom acha 1500 inválido num <input type=number step=0.01>.
const processoCom = (extra: Record<string, unknown> = {}): Processo =>
  montarProcesso(linhaCompleta({ transportadora_nacional_valor: null, ...extra }) as unknown as FollowUpRow);

function abrir(editingProcesso: Processo | null = null) {
  const eventos = { submit: [] as Array<Record<string, unknown>>, update: [] as Array<[string, Record<string, unknown>]>, invalid: [] as string[], unchanged: 0 };
  const el = montar(
    defineComponent({
      render: () =>
        h(ProcessoFormModal, {
          editingProcesso,
          cadastros: CADASTROS_FOLLOWUP_FIXTURE,
          consultores: [{ nome: "Dani", ativo: true }],
          onSubmit: (p: unknown) => eventos.submit.push(p as Record<string, unknown>),
          onUpdate: (id: string, patch: unknown) => eventos.update.push([id, patch as Record<string, unknown>]),
          onInvalid: (m: string) => eventos.invalid.push(m),
          onUnchanged: () => eventos.unchanged++,
        }),
    }),
  );
  return { el, eventos };
}

const texto = (n: Element | null) => (n?.textContent ?? "").replace(/\s+/g, " ").trim();
const botaoCompra = (el: HTMLElement) => el.querySelector<HTMLButtonElement>("#pf-compra")!;

async function abrirLista(el: HTMLElement, id: string): Promise<HTMLElement[]> {
  el.querySelector<HTMLButtonElement>(`#${id}`)!.click();
  await nextTick();
  return [...el.querySelectorAll<HTMLElement>(`#${id}-listbox li`)];
}

async function escolher(el: HTMLElement, id: string, rotulo: string): Promise<void> {
  const opcao = (await abrirLista(el, id)).find((li) => texto(li) === rotulo);
  expect(opcao, `opção ${rotulo} em ${id}`).toBeTruthy();
  opcao!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await nextTick();
}

async function digitar(el: HTMLElement, id: string, valor: string): Promise<void> {
  const campo = el.querySelector<HTMLInputElement>(`#${id}`)!;
  campo.value = valor;
  campo.dispatchEvent(new Event("input", { bubbles: true }));
  await nextTick();
}

async function salvar(el: HTMLElement): Promise<void> {
  el.querySelector("#processo-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await nextTick();
}

// Valor e estado de todo campo e botão do formulário, menos o próprio select da Compra.
const retratoDosCampos = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLInputElement>("#processo-form input, #processo-form button")]
    .filter((n) => n.id !== "pf-compra" && !n.closest("ul"))
    .map((n) => `${n.id}|${n.value}|${n.disabled}|${n.readOnly}|${texto(n)}`);

describe("opções do select", () => {
  it("vêm das constantes: Importação e Nacional, nessa ordem, sem opção vazia", () => {
    expect(TIPO_COMPRA_OPTIONS).toEqual(TIPOS_COMPRA_PROCESSO.map((value) => ({ value, label: ROTULOS_TIPO_COMPRA[value] })));
    expect(TIPO_COMPRA_OPTIONS.map((o) => o.label)).toEqual(["Importação", "Nacional"]);
  });
});

describe("criar", () => {
  it("o select tem o rótulo 'Compra', vem em Importação e a lista tem só as duas opções", async () => {
    const { el } = abrir();
    await nextTick();
    expect(texto(el.querySelector("label[for='pf-compra']"))).toBe("Compra");
    expect(botaoCompra(el).getAttribute("role")).toBe("combobox");
    expect(texto(botaoCompra(el))).toBe("Importação");
    const opcoes = await abrirLista(el, "pf-compra");
    expect(opcoes.map(texto)).toEqual(["Importação", "Nacional"]);
    expect(opcoes.map((li) => li.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  });

  async function criarProcesso(compra?: string) {
    const aberto = abrir();
    await nextTick();
    await digitar(aberto.el, "pf-paciente", "Beltrana");
    await escolher(aberto.el, "pf-consultor", "Dani");
    if (compra) await escolher(aberto.el, "pf-compra", compra);
    await salvar(aberto.el);
    expect(aberto.eventos.invalid).toEqual([]);
    expect(aberto.eventos.submit).toHaveLength(1);
    return aberto.eventos.submit[0]!;
  }

  it("sem tocar no select, o envio SEMPRE leva compra importacao", async () => {
    expect((await criarProcesso()).compra).toBe("importacao");
  });

  it("com Nacional: envia nacional e não exige pasta nem PO", async () => {
    const payload = await criarProcesso("Nacional");
    expect(payload.compra).toBe("nacional");
    expect(payload.pasta).toBe("");
    expect(payload.numeroPo).toBeUndefined();
  });
});

describe("editar — carregamento", () => {
  it.each([
    ["processo antigo (linha sem a coluna)", {}, "Importação"],
    ["compra importacao", { compra: "importacao" }, "Importação"],
    ["compra nacional", { compra: "nacional" }, "Nacional"],
  ])("%s: o select mostra o valor certo", async (_nome, extra, rotulo) => {
    const { el } = abrir(processoCom(extra));
    await nextTick();
    expect(texto(botaoCompra(el))).toBe(rotulo);
  });

  it("objeto sem a chave compra (nem pelo mapper) vem em Importação e salvar sem mexer não envia nada", async () => {
    const processo = processoCom();
    delete processo.compra;
    const { el, eventos } = abrir(processo);
    await nextTick();
    expect(texto(botaoCompra(el))).toBe("Importação");
    await salvar(el);
    expect(eventos.unchanged).toBe(1);
    expect(eventos.update).toEqual([]);
  });

  it("trocar de processo no formulário recarrega o valor; ir para um novo volta a Importação", async () => {
    const atual = shallowRef<Processo | null>(processoCom({ compra: "nacional" }));
    const form = useProcessoForm(() => atual.value);
    expect(form.form.compra).toBe("nacional");
    atual.value = processoCom();
    await nextTick();
    expect(form.form.compra).toBe("importacao");
    atual.value = processoCom({ compra: "nacional" });
    await nextTick();
    atual.value = null;
    await nextTick();
    expect(form.form.compra).toBe("importacao");
  });
});

describe("editar — o que é enviado", () => {
  it.each([{}, { compra: "importacao" }, { compra: "nacional" }])("abrir e salvar sem mexer (%o): nada é enviado", async (extra) => {
    const { el, eventos } = abrir(processoCom(extra));
    await nextTick();
    await salvar(el);
    expect(eventos.unchanged).toBe(1);
    expect(eventos.update).toEqual([]);
  });

  it("mexer em outro campo de um processo Nacional não manda compra", async () => {
    const { el, eventos } = abrir(processoCom({ compra: "nacional" }));
    await nextTick();
    // O Nº AWB não existe no Nacional (Etapa 4): o campo mexido é o Nº do processo.
    expect(el.querySelector("#pf-awb")).toBeNull();
    await digitar(el, "pf-numero-processo", "ZZ999");
    await salvar(el);
    expect(eventos.update).toEqual([["proc_1", { numeroProcesso: "ZZ999", parcial: true }]]);
  });

  it("trocar para Nacional envia SÓ compra (sem versao)", async () => {
    const { el, eventos } = abrir(processoCom());
    await nextTick();
    await escolher(el, "pf-compra", "Nacional");
    await salvar(el);
    expect(eventos.update).toEqual([["proc_1", { compra: "nacional", parcial: true }]]);
  });

  it("voltar de Nacional para Importação envia SÓ compra", async () => {
    const { el, eventos } = abrir(processoCom({ compra: "nacional" }));
    await nextTick();
    await escolher(el, "pf-compra", "Importação");
    await salvar(el);
    expect(eventos.update).toEqual([["proc_1", { compra: "importacao", parcial: true }]]);
  });

  it("ir a Nacional e voltar antes de salvar: nada é enviado", async () => {
    const { el, eventos } = abrir(processoCom());
    await nextTick();
    await escolher(el, "pf-compra", "Nacional");
    await escolher(el, "pf-compra", "Importação");
    await salvar(el);
    expect(eventos.unchanged).toBe(1);
    expect(eventos.update).toEqual([]);
  });

  it("junto com uma lista alterada, vai com a versao de abertura (como qualquer outro campo)", async () => {
    const { el, eventos } = abrir(processoCom());
    await nextTick();
    await escolher(el, "pf-compra", "Nacional");
    el.querySelector<HTMLButtonElement>("#btn-add-pendencia")!.click();
    await nextTick();
    const nova = el.querySelector<HTMLInputElement>("input[aria-label='Pendência 2']")!;
    nova.value = "Nova";
    nova.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTick();
    await salvar(el);
    expect(eventos.update).toEqual([["proc_1", { compra: "nacional", pendencias: ["Enviar laudo", "Nova"], parcial: true, versao: VERSAO }]]);
  });
});

// Etapa 4: o Nacional ESCONDE (v-if) o bloco "Envio e desembaraço" e 9 das 12 datas; o que fica continua com o mesmo valor e
// estado (nada é limpo nem travado). O Status é o único que muda de texto: no Nacional ele mostra "Em andamento" no lugar de
// um status que o Nacional não tem (ver processoFormNacional.spec.ts).
const ESCONDIDOS_NO_NACIONAL = [
  "pf-modal",
  "pf-cia-aerea",
  "pf-awb",
  "pf-despachante",
  "pf-dir-protocolo",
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

describe("Nacional não limpa e não trava; esconde o bloco Envio e 9 datas", () => {
  it.each([{}, { status: "entregue", modal_envio: "Courier Formal", companhia_aerea: "DHL", data_entrega: "2026-01-15" }])(
    "os campos que ficam têm o mesmo valor e estado; o bloco Envio e as 9 datas saem do DOM e voltam iguais (%o)",
    async (extra) => {
      const { el } = abrir(processoCom(extra));
      await nextTick();
      const antes = retratoDosCampos(el);
      expect(antes.length).toBeGreaterThan(20);
      // O que vai sumir: o bloco Envio inteiro e as células das 9 datas (com os botões de calendário delas).
      const envio = el.querySelector("#pf-modal")!.closest("fieldset")!;
      const celulasEscondidas = ESCONDIDOS_NO_NACIONAL.filter((id) => el.querySelector(`#${id}`)).map(
        (id) => el.querySelector(`#${id}`)!.closest("fieldset > div > div") ?? el.querySelector(`#${id}`)!,
      );
      const fica = (n: Element) => !envio.contains(n) && !celulasEscondidas.some((c) => c.contains(n));
      const retratoQueFica = [...el.querySelectorAll<HTMLInputElement>("#processo-form input, #processo-form button")]
        .filter((n) => n.id !== "pf-compra" && n.id !== "pf-status" && !n.closest("ul") && fica(n))
        .map((n) => `${n.id}|${n.value}|${n.disabled}|${n.readOnly}|${texto(n)}`);
      expect(retratoQueFica.length).toBeGreaterThan(15);

      await escolher(el, "pf-compra", "Nacional");
      expect(texto(botaoCompra(el))).toBe("Nacional");
      for (const id of ESCONDIDOS_NO_NACIONAL) expect(el.querySelector(`#${id}`), id).toBeNull();
      expect([...el.querySelectorAll("#processo-form fieldset > legend")].map(texto)).not.toContain("Envio e desembaraço");
      // Como conjunto: no Nacional a Previsão vem antes da Data de entrega (a ordem é conferida em processoFormOrdem.spec.ts).
      expect(retratoDosCampos(el).filter((r) => !r.startsWith("pf-status|")).sort()).toEqual([...retratoQueFica].sort());

      // De volta à Importação: tudo exatamente como estava, inclusive o Status.
      await escolher(el, "pf-compra", "Importação");
      expect(retratoDosCampos(el)).toEqual(antes);
    },
  );

  it("com Nacional, Pasta e PO continuam preenchidos, editáveis e podem ser alterados e apagados", async () => {
    const { el, eventos } = abrir(processoCom());
    await nextTick();
    await escolher(el, "pf-compra", "Nacional");
    for (const id of ["pf-pasta", "pf-numero-po"]) {
      const campo = el.querySelector<HTMLInputElement>(`#${id}`)!;
      expect(campo.disabled, id).toBe(false);
      expect(campo.readOnly, id).toBe(false);
    }
    expect(el.querySelector<HTMLInputElement>("#pf-pasta")!.value).toBe("2026 - 1");
    expect(el.querySelector<HTMLInputElement>("#pf-numero-po")!.value).toBe("PO26-10-0471");
    await digitar(el, "pf-pasta", "");
    await digitar(el, "pf-numero-po", "");
    await salvar(el);
    expect(eventos.invalid).toEqual([]);
    expect(eventos.update).toEqual([["proc_1", { compra: "nacional", pasta: "", numeroPo: null, parcial: true }]]);
  });
});
