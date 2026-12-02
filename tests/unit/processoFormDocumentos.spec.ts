// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import type { NewProcessoDTO, Processo, ProcessoFormPatchPayload } from "#shared/types/processo";
import ProcessoFormModal from "../../app/components/processos/ProcessoFormModal.vue";
import { reiniciarFilaParaTestes } from "../../app/composables/useFilaDocumentos";
import { montarProcesso, type FollowUpRow } from "../../server/utils/processoMappers";
import { CONSULTORES_FIXTURE } from "./helpers/consultoresFixtures";
import { linhaCompleta } from "./helpers/processoEdicaoFixtures";
import { arquivo, eventoDeArrasto, soltarArquivos } from "./helpers/painelDocumentos";

// O bloco "Documentos" do formulário de NOVO processo, dentro do formulário real (ProcessoFormModal): só ao criar, sem mexer na estrutura do
// formulário, validação na hora de escolher, limite de 10, remover, arrastar e o evento de salvar. Nada é enviado aqui: o servidor só entra em cena
// depois de o processo ser criado (ver processoFormSalvar.spec.ts).

const MB = 1024 * 1024;
const processoEditavel = (): Processo => montarProcesso(linhaCompleta({ transportadora_nacional_valor: null, updated_at: "2026-11-08T10:00:00.000001+00:00" }) as unknown as FollowUpRow);

let app: App | null = null;
let raiz: HTMLElement | null = null;
interface Saida {
  submit: Array<[NewProcessoDTO, File[] | undefined, number]>; // payload, arquivos, quantos argumentos o evento teve
  update: Array<[string, ProcessoFormPatchPayload]>;
  close: number;
}
let saida: Saida;

const $ = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const $$ = <T extends HTMLElement = HTMLElement>(s: string): T[] => [...document.querySelectorAll<T>(s)];
const texto = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

async function esperar(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
  }
}

function abrir(editando: Processo | null = null): void {
  saida = { submit: [], update: [], close: 0 };
  raiz = document.createElement("div");
  document.body.appendChild(raiz);
  app = createApp(
    defineComponent({
      setup: () => () =>
        h(ProcessoFormModal, {
          editingProcesso: editando,
          consultores: CONSULTORES_FIXTURE,
          onSubmit: (...args: unknown[]) => saida.submit.push([args[0] as NewProcessoDTO, args[1] as File[] | undefined, args.length]),
          onUpdate: (id: string, p: ProcessoFormPatchPayload) => saida.update.push([id, p]),
          onClose: () => saida.close++,
        }),
    }),
  );
  app.mount(raiz);
}

function fechar(): void {
  app?.unmount();
  raiz?.remove();
  app = null;
  raiz = null;
}

beforeEach(() => {
  reiniciarFilaParaTestes();
});

afterEach(() => {
  fechar();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** Escolhe arquivos no <input> do bloco, como o seletor do navegador. */
async function escolher(arquivos: File[]): Promise<void> {
  const input = $<HTMLInputElement>("#processo-anexos-input")!;
  Object.defineProperty(input, "files", { value: arquivos, configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await esperar();
}

function digitar(id: string, valor: string): void {
  const campo = $<HTMLInputElement>(`#${id}`)!;
  campo.value = valor;
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

async function preencherNovo(): Promise<void> {
  digitar("pf-paciente", "maria");
  await nextTick();
  $<HTMLButtonElement>("#pf-consultor")!.click();
  await nextTick();
  [...document.querySelectorAll<HTMLElement>("#pf-consultor-listbox [role='option']")]
    .find((o) => texto(o) === "Dani")!
    .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await nextTick();
}

const enviarSubmit = () => $("#processo-form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const linhas = () => $$("[data-testid='processo-anexo']");
const nomes = () => linhas().map((l) => texto(l.querySelector("p")));

// ── Só ao criar, e sem mexer no formulário ──────────────────────────────────────────────────────────────────

describe("o bloco Documentos aparece SÓ ao criar", () => {
  it("criar: o bloco existe", async () => {
    abrir(null);
    await esperar();
    expect($("#processo-anexos")).not.toBeNull();
    expect($("#processo-anexos-input")).not.toBeNull();
  });

  it("editar: nem o bloco, nem o seletor de arquivos (os documentos do processo ficam na barra lateral)", async () => {
    abrir(processoEditavel());
    await esperar();
    expect($("#processo-anexos")).toBeNull();
    expect($("#processo-anexos-input")).toBeNull();
    expect($$("[id^='processo-anexo']")).toEqual([]);
  });

  it("editar: salvar manda só o patch (sem arquivos)", async () => {
    abrir(processoEditavel());
    await esperar();
    digitar("pf-awb", "ZZ999999999BR");
    await nextTick();
    enviarSubmit();
    await esperar();
    expect(saida.update).toHaveLength(1);
    expect(saida.submit).toEqual([]);
  });
});

describe("a estrutura do formulário continua a mesma (regras do formulário)", () => {
  it("é um <div>, nunca um fieldset, e fica logo depois do fieldset de Pendências", async () => {
    abrir(null);
    await esperar();
    const bloco = $("#processo-anexos")!;
    expect(bloco.tagName).toBe("DIV");
    expect(bloco.closest("fieldset")).toBeNull();
    const anterior = bloco.previousElementSibling!;
    expect(anterior.tagName).toBe("FIELDSET");
    expect(texto(anterior.querySelector("legend"))).toBe("Pendências");
    expect(anterior.querySelector("#btn-add-pendencia")).not.toBeNull();
    expect(bloco.nextElementSibling).toBeNull(); // é o último bloco do corpo
  });

  it("continuam os 5 fieldsets de sempre, na ordem de sempre: o bloco não acrescenta nenhum", async () => {
    abrir(null);
    await esperar();
    const legendas = () => $$("#processo-form fieldset").map((f) => texto(f.querySelector("legend")));
    expect(legendas()).toEqual(["Medicamentos e local de entrega", "Envio e desembaraço", "Transportadora nacional", "Datas", "Pendências"]);
    await escolher([arquivo("a.pdf", 100), arquivo("setup.exe", 10)]); // com arquivos e com aviso, os fieldsets seguem os mesmos
    expect(legendas()).toHaveLength(5);
    expect($("#processo-anexos")!.querySelector("fieldset")).toBeNull();
    expect($$("#processo-form fieldset").some((f) => f.contains($("#processo-anexos")))).toBe(false);
  });

  it("sem classes order-* no bloco nem em nada dentro dele", async () => {
    abrir(null);
    await esperar();
    const todos = [$("#processo-anexos")!, ...$$("#processo-anexos *")];
    for (const el of todos) expect(el.getAttribute("class") ?? "", el.tagName).not.toMatch(/(^|\s)(sm:|md:|lg:)?order-/);
  });

  it("os ids do bloco são processo-anexo*, e nenhum pf-* nem #btn-* novo aparece", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100), arquivo("setup.exe", 10)]);
    const ids = $$("#processo-anexos [id]").map((e) => e.id);
    expect(ids.length).toBeGreaterThan(5);
    for (const id of ids) expect(id, id).toMatch(/^processo-anexo/);
    expect(ids.some((id) => id.startsWith("pf-") || id.startsWith("btn-"))).toBe(false);
  });

  it("o bloco não herda o lg:min-w-min dos fieldsets: o nome comprido de um arquivo não alarga o formulário (achado nas capturas)", async () => {
    abrir(null);
    await esperar();
    const classes = ($("#processo-anexos")!.getAttribute("class") ?? "").split(/\s+/);
    expect(classes).toContain("min-w-0");
    expect(classes).not.toContain("lg:min-w-min");
    await escolher([arquivo(`${"nome muito comprido ".repeat(8)}.pdf`, 100)]);
    expect($("#processo-anexos-lista p.truncate")!.className).toContain("truncate"); // o nome é cortado, não quebra nem estoura
    expect($("#processo-anexos-lista p.truncate")!.parentElement!.className).toContain("min-w-0");
  });

  it("o modal continua com 720px no desktop e tela cheia no celular (classes do casco inalteradas)", async () => {
    abrir(null);
    await esperar();
    const casco = $("#processo-form-modal-overlay > div")!;
    expect(casco.className).toContain("lg:max-w-[720px]");
    expect(casco.className).toContain("fixed inset-0");
  });

  it("os campos pf-* são os mesmos de antes (o bloco não acrescenta nem tira nenhum)", async () => {
    abrir(null);
    await esperar();
    const antes = $$("#processo-form [id^='pf-']").map((e) => e.id);
    await escolher([arquivo("a.pdf", 100)]);
    expect($$("#processo-form [id^='pf-']").map((e) => e.id)).toEqual(antes);
    expect($$("#processo-form input:not([id])")).toHaveLength(0); // nenhum input sem id (o do bloco tem id): os e2e que contam "input:not([id])" não mudam
  });
});

// ── O que a pessoa vê ───────────────────────────────────────────────────────────────────────────────────────

describe("vazio", () => {
  beforeEach(async () => {
    abrir(null);
    await esperar();
  });

  it("o título 'Documentos' assenta sobre a borda como a legenda dos fieldsets (mesmas classes), num grupo nomeado por ele", () => {
    const bloco = $("#processo-anexos")!;
    const titulo = $("#processo-anexos-titulo")!;
    expect(texto(titulo)).toBe("Documentos");
    expect(bloco.getAttribute("role")).toBe("group");
    expect(bloco.getAttribute("aria-labelledby")).toBe("processo-anexos-titulo");
    // as classes da legenda de Pendências e dos demais (LEGEND_CLASS, sem editar processoFormClasses.ts) + a posição sobre a borda de cima
    const legenda = $$("#processo-form fieldset legend").find((l) => texto(l) === "Pendências")!;
    for (const classe of legenda.className.split(/\s+/)) expect(titulo.classList.contains(classe), classe).toBe(true);
    expect(titulo.classList.contains("absolute")).toBe(true);
    // a moldura é a dos fieldsets: mesma borda, raio e padding lateral
    for (const classe of ["rounded-md", "border", "border-hairline", "p-3"]) expect(bloco.classList.contains(classe), classe).toBe(true);
  });

  it("nada de 'Opcional' nem da frase de limites na tela: a frase fica só para leitor de tela, ligada à zona e ao <input>", () => {
    expect($("#processo-anexos")!.textContent).not.toContain("Opcional");
    expect($("#processo-anexos-opcional")).toBeNull();
    const ajuda = $("#processo-anexos-ajuda")!;
    expect(texto(ajuda)).toBe("Até 10 arquivos por vez, 25 MB cada. Programas (.exe, .msi…) não são aceitos.");
    expect(ajuda.classList.contains("sr-only")).toBe(true); // visualmente oculta
    expect($("#processo-anexos-escolher")!.getAttribute("aria-describedby")).toBe("processo-anexos-ajuda");
    expect($("#processo-anexos-input")!.getAttribute("aria-describedby")).toBe("processo-anexos-ajuda");
  });

  it("zona tracejada no desktop e botão tracejado de 48px no celular (o mesmo botão), com os dois textos", () => {
    const zona = $<HTMLButtonElement>("#processo-anexos-escolher")!;
    expect(zona.type).toBe("button");
    expect(zona.className).toContain("border-dashed");
    expect(zona.className).toContain("h-12"); // 48px no celular
    expect(zona.className).toContain("lg:h-auto");
    expect(texto(zona.querySelector(".lg\\:hidden"))).toBe("Toque para escolher arquivos");
    expect(texto(zona.querySelector(".hidden"))).toBe("Arraste arquivos aqui ou escolha");
    expect(zona.getAttribute("aria-describedby")).toBe("processo-anexos-ajuda");
  });

  it("o <input> é escondido, múltiplo, fora do Tab e com rótulo acessível", () => {
    const input = $<HTMLInputElement>("#processo-anexos-input")!;
    expect(input.type).toBe("file");
    expect(input.multiple).toBe(true);
    expect(input.hidden).toBe(true);
    expect(input.getAttribute("tabindex")).toBe("-1");
    expect(input.getAttribute("aria-label")).toBe("Escolher arquivos para anexar ao processo");
  });

  it("sem lista, sem rodapé de total e sem aviso", () => {
    expect($("#processo-anexos-lista")).toBeNull();
    expect($("#processo-anexos-total")).toBeNull();
    expect($("#processo-anexos-aviso-recusa")).toBeNull();
  });

  it("o botão abre o seletor de arquivos", () => {
    const clique = vi.spyOn($<HTMLInputElement>("#processo-anexos-input")!, "click").mockImplementation(() => undefined);
    $<HTMLButtonElement>("#processo-anexos-escolher")!.click();
    expect(clique).toHaveBeenCalledTimes(1);
  });

  it("há uma região viva (aria-live) para os avisos", () => {
    const r = $("#processo-anexos-anuncio")!;
    expect(r.getAttribute("aria-live")).toBe("polite");
    expect(r.getAttribute("role")).toBe("status");
  });
});

describe("com arquivos", () => {
  it("uma linha por arquivo: selo do tipo, nome, 'tamanho · enviado ao salvar' e remover; rodapé 'N arquivos · X MB'", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("Laudo médico.pdf", Math.round(1.2 * MB)), arquivo("Receita.docx", 84 * 1024, "application/octet-stream")]);
    expect(nomes()).toEqual(["Laudo médico.pdf", "Receita.docx"]);
    expect(linhas().map((l) => texto(l.querySelectorAll("p")[1]))).toEqual(["1,2 MB · enviado ao salvar", "84 KB · enviado ao salvar"]);
    expect(linhas().map((l) => texto(l.querySelector("[data-testid='documento-selo']")))).toEqual(["PDF", "DOC"]);
    expect(texto($("#processo-anexos-total"))).toBe("2 arquivos · 1,3 MB");
  });

  it("rodapé no singular com 1 arquivo", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", Math.round(2.4 * MB))]);
    expect(texto($("#processo-anexos-total"))).toBe("1 arquivo · 2,4 MB");
  });

  it("o nome corta com reticências (truncate) e o title traz o nome inteiro", async () => {
    abrir(null);
    await esperar();
    const longo = `${"Documento muito comprido ".repeat(8)}.pdf`;
    await escolher([arquivo(longo, 100)]);
    const p = linhas()[0]!.querySelector("p")!;
    expect(p.className).toContain("truncate");
    expect(p.getAttribute("title")).toBe(longo.trim());
  });

  it("remover da lista: botão com o nome no aria-label, alvo de 44px no celular e 36px no desktop", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100), arquivo("b.pdf", 100)]);
    const botao = $<HTMLButtonElement>("#processo-anexos-lista button")!;
    expect(botao.getAttribute("aria-label")).toBe("Remover a.pdf da lista");
    expect(botao.className).toContain("h-11");
    expect(botao.className).toContain("w-11");
    expect(botao.className).toContain("lg:h-9");
    botao.click();
    await esperar();
    expect(nomes()).toEqual(["b.pdf"]);
    expect(texto($("#processo-anexos-total"))).toBe("1 arquivo · 98 B".replace("98 B", "100 B"));
  });

  it("remover o último esvazia a lista e some o rodapé", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    $<HTMLButtonElement>("#processo-anexos-lista button")!.click();
    await esperar();
    expect($("#processo-anexos-lista")).toBeNull();
    expect($("#processo-anexos-total")).toBeNull();
  });

  it("escolher de novo acrescenta (a lista cresce)", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    await escolher([arquivo("b.pdf", 100)]);
    expect(nomes()).toEqual(["a.pdf", "b.pdf"]);
  });

  it("o <input> é esvaziado depois de escolher (dá para escolher o mesmo arquivo de novo)", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    expect($<HTMLInputElement>("#processo-anexos-input")!.value).toBe("");
  });

  it("anuncia a quantidade na região viva", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100), arquivo("b.pdf", 100)]);
    expect(texto($("#processo-anexos-anuncio"))).toBe("2 arquivos · 200 B");
  });
});

// ── Recusa na hora ──────────────────────────────────────────────────────────────────────────────────────────

describe("arquivos recusados na hora", () => {
  const grande = (name: string, size: number) => {
    const f = arquivo(name, 1);
    Object.defineProperty(f, "size", { value: size });
    return f;
  };

  it("aviso vermelho (role alert) com o motivo de cada um; os válidos do mesmo grupo entram", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("setup.exe", 1000), arquivo("bom.pdf", 100), grande("Vídeo.mp4", 26 * MB), arquivo("vazio.pdf", 0)]);
    expect(nomes()).toEqual(["bom.pdf"]);
    const aviso = $("#processo-anexos-aviso-recusa")!;
    expect(aviso.getAttribute("role")).toBe("alert");
    for (const c of ["bg-[#fdecea]", "border-[#f1c1bb]", "text-[#7a1a12]"]) expect(aviso.className, c).toContain(c);
    expect(texto(aviso.querySelector("p"))).toBe("3 arquivos não foram adicionados:");
    expect([...aviso.querySelectorAll("li")].map(texto)).toEqual(["setup.exe — programas não são aceitos.", "Vídeo.mp4 — passa de 25 MB.", "vazio.pdf — vazio."]);
  });

  it(".exe, .msi, .lnk e outros bloqueados são recusados", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.exe", 10), arquivo("b.MSI", 10), arquivo("c.lnk", 10), arquivo("d.pdf.exe", 10), arquivo("e.docm", 10)]);
    expect(nomes()).toEqual(["e.docm"]); // macro do Office é liberada de propósito
    expect([...$("#processo-anexos-aviso-recusa")!.querySelectorAll("li")]).toHaveLength(4);
  });

  it("os ids do aviso e do botão de fechar levam o prefixo do bloco (não repetem os da barra lateral)", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.exe", 10)]);
    expect($("#processo-anexos-aviso-recusa")).not.toBeNull();
    expect($("#processo-anexos-fechar-aviso")).not.toBeNull();
    expect($("#documentos-aviso-recusa")).toBeNull();
    expect($("#btn-documentos-fechar-aviso")).toBeNull();
  });

  it("o botão de fechar tira o aviso (alvo de 44px no celular)", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.exe", 10)]);
    const fechar = $<HTMLButtonElement>("#processo-anexos-fechar-aviso")!;
    expect(fechar.className).toContain("h-11");
    fechar.click();
    await esperar();
    expect($("#processo-anexos-aviso-recusa")).toBeNull();
  });

  it("uma nova escolha sem recusados troca o aviso por nada", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.exe", 10)]);
    await escolher([arquivo("b.pdf", 10)]);
    expect($("#processo-anexos-aviso-recusa")).toBeNull();
  });

  it("anuncia a recusa na região viva", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.exe", 10), arquivo("b.msi", 10)]);
    expect(texto($("#processo-anexos-anuncio"))).toBe("2 arquivos não foram adicionados:");
  });
});

describe("a lista tem no máximo 10 arquivos", () => {
  const dez = (prefixo = "d") => Array.from({ length: 10 }, (_, i) => arquivo(`${prefixo}${i + 1}.pdf`, 100));

  it("escolher 12: 10 entram e os 2 que sobram vêm no aviso como 'além de 10 por vez'", async () => {
    abrir(null);
    await esperar();
    await escolher([...dez(), arquivo("d11.pdf", 100), arquivo("d12.pdf", 100)]);
    expect(linhas()).toHaveLength(10);
    expect([...$("#processo-anexos-aviso-recusa")!.querySelectorAll("li")].map(texto)).toEqual(["d11.pdf — além de 10 por vez.", "d12.pdf — além de 10 por vez."]);
    expect(texto($("#processo-anexos-total"))).toBe("10 arquivos · 1000 B");
  });

  it("com 10 na lista, escolher mais um não entra e avisa; remover um libera a vaga", async () => {
    abrir(null);
    await esperar();
    await escolher(dez());
    await escolher([arquivo("extra.pdf", 100)]);
    expect(linhas()).toHaveLength(10);
    expect(texto($("#processo-anexos-aviso-recusa li"))).toBe("extra.pdf — além de 10 por vez.");
    $<HTMLButtonElement>("#processo-anexos-lista button")!.click();
    await esperar();
    await escolher([arquivo("cabe.pdf", 100)]);
    expect(linhas()).toHaveLength(10);
    expect(nomes()).toContain("cabe.pdf");
  });

  it("soltar também respeita o limite", async () => {
    abrir(null);
    await esperar();
    await escolher(dez());
    soltarArquivos($("#processo-anexos")!, [arquivo("solto.pdf", 100)]);
    await esperar();
    expect(linhas()).toHaveLength(10);
    expect(texto($("#processo-anexos-aviso-recusa li"))).toBe("solto.pdf — além de 10 por vez.");
  });
});

// ── Arrastar e soltar ───────────────────────────────────────────────────────────────────────────────────────

describe("arrastar arquivos", () => {
  it("por cima do bloco: 'Solte para anexar' (borda #0b3956, fundo #e9f1f7); ao sair, volta ao texto de antes", async () => {
    abrir(null);
    await esperar();
    const bloco = $("#processo-anexos")!;
    bloco.dispatchEvent(eventoDeArrasto("dragenter", { arquivos: [arquivo("a.pdf")] }));
    await esperar();
    const zona = $("#processo-anexos-escolher")!;
    expect(texto(zona.querySelector(".hidden"))).toBe("Solte para anexar");
    expect(zona.className).toContain("border-accent-dark");
    expect(zona.className).toContain("bg-[#e9f1f7]");
    bloco.dispatchEvent(eventoDeArrasto("dragleave", { arquivos: [arquivo("a.pdf")] }));
    await esperar();
    expect(texto(zona.querySelector(".hidden"))).toBe("Arraste arquivos aqui ou escolha");
    expect(zona.className).not.toContain("border-accent-dark");
  });

  it("o dragover aceita (copy) e cancela o evento", async () => {
    abrir(null);
    await esperar();
    const e = eventoDeArrasto("dragover", { arquivos: [arquivo("a.pdf")] });
    $("#processo-anexos")!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(e.dataTransfer!.dropEffect).toBe("copy");
  });

  it("soltar no bloco: os arquivos entram na lista, o estado de soltar some e o navegador não abre o arquivo", async () => {
    abrir(null);
    await esperar();
    const drop = soltarArquivos($("#processo-anexos")!, [arquivo("Solto.pdf", 100)]);
    await esperar();
    expect(drop.defaultPrevented).toBe(true);
    expect(nomes()).toEqual(["Solto.pdf"]);
    expect(texto($("#processo-anexos-escolher")!.querySelector(".hidden"))).toBe("Arraste arquivos aqui ou escolha");
  });

  it("soltar em cima da lista de arquivos (dentro do bloco) também vale", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    soltarArquivos($("#processo-anexos-lista")!, [arquivo("b.pdf", 100)]);
    await esperar();
    expect(nomes()).toEqual(["a.pdf", "b.pdf"]);
  });

  it("arrastar TEXTO sobre o bloco não é tocado nem cancelado", async () => {
    abrir(null);
    await esperar();
    for (const tipo of ["dragenter", "dragover", "drop"] as const) {
      const e = eventoDeArrasto(tipo, { tipos: ["text/plain"] });
      $("#processo-anexos")!.dispatchEvent(e);
      expect(e.defaultPrevented, tipo).toBe(false);
    }
    await esperar();
    expect(linhas()).toEqual([]);
    expect(texto($("#processo-anexos-escolher")!.querySelector(".hidden"))).toBe("Arraste arquivos aqui ou escolha");
  });
});

describe("soltar fora da zona não abre o arquivo no navegador (convive com a barreira global)", () => {
  it("no fundo escuro do modal: o evento é cancelado e nada entra na lista", async () => {
    abrir(null);
    await esperar();
    const drop = soltarArquivos($("#processo-form-modal-overlay")!, [arquivo("a.pdf")]);
    expect(drop.defaultPrevented).toBe(true);
    await esperar();
    expect(linhas()).toEqual([]);
    const sobre = eventoDeArrasto("dragover", { arquivos: [arquivo("a.pdf")] });
    $("#processo-form-modal-overlay")!.dispatchEvent(sobre);
    expect(sobre.defaultPrevented).toBe(true);
    expect(sobre.dataTransfer!.dropEffect).toBe("none"); // cursor de "não pode soltar aqui"
  });

  it("em outro campo do formulário: cancelado, nada anexado", async () => {
    abrir(null);
    await esperar();
    const drop = soltarArquivos($("#pf-paciente")!, [arquivo("a.pdf")]);
    expect(drop.defaultPrevented).toBe(true);
    expect(linhas()).toEqual([]);
  });

  it("a zona trata e a barreira respeita: o dragover na zona continua 'copy' (não vira 'none')", async () => {
    abrir(null);
    await esperar();
    const e = eventoDeArrasto("dragover", { arquivos: [arquivo("a.pdf")] });
    $("#processo-anexos-escolher")!.dispatchEvent(e);
    expect(e.dataTransfer!.dropEffect).toBe("copy");
  });

  it("texto arrastado no formulário segue livre (a barreira só pega ARQUIVO)", async () => {
    abrir(null);
    await esperar();
    const e = eventoDeArrasto("drop", { tipos: ["text/plain"] });
    $("#pf-paciente")!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });

  it("ao editar não há bloco e, portanto, nenhuma barreira extra (e ao fechar a criação ela sai)", async () => {
    abrir(null);
    await esperar();
    fechar();
    const e = eventoDeArrasto("drop", { arquivos: [arquivo("a.pdf")] });
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});

// ── Salvar, cancelar, fechar ────────────────────────────────────────────────────────────────────────────────

describe("o evento de salvar", () => {
  it("com arquivos: submit leva o payload e os File ORIGINAIS, na ordem da lista", async () => {
    abrir(null);
    await esperar();
    await preencherNovo();
    const a = arquivo("a.pdf", 100);
    const b = arquivo("b.png", 200, "image/png");
    await escolher([a, b]);
    enviarSubmit();
    await esperar();
    expect(saida.submit).toHaveLength(1);
    const [payload, arquivos, argumentos] = saida.submit[0]!;
    expect(payload.paciente).toBe("Maria");
    expect(argumentos).toBe(2);
    expect(arquivos).toHaveLength(2);
    expect(arquivos![0]).toBe(a);
    expect(arquivos![1]).toBe(b);
  });

  it("só os que continuam na lista (os removidos e os recusados não vão)", async () => {
    abrir(null);
    await esperar();
    await preencherNovo();
    const a = arquivo("a.pdf", 100);
    const b = arquivo("b.pdf", 100);
    await escolher([a, b, arquivo("setup.exe", 10)]);
    $<HTMLButtonElement>("#processo-anexos-lista button")!.click(); // tira o a.pdf
    await esperar();
    enviarSubmit();
    await esperar();
    expect(saida.submit[0]![1]).toEqual([b]);
  });

  it("SEM arquivos o evento é o de sempre: só o payload (um argumento)", async () => {
    abrir(null);
    await esperar();
    await preencherNovo();
    enviarSubmit();
    await esperar();
    expect(saida.submit).toHaveLength(1);
    expect(saida.submit[0]![2]).toBe(1);
    expect(saida.submit[0]![1]).toBeUndefined();
  });

  it("depois de tirar todos os arquivos, volta a ser o evento de sempre", async () => {
    abrir(null);
    await esperar();
    await preencherNovo();
    await escolher([arquivo("a.pdf", 100)]);
    $<HTMLButtonElement>("#processo-anexos-lista button")!.click();
    await esperar();
    enviarSubmit();
    await esperar();
    expect(saida.submit[0]![2]).toBe(1);
  });

  it("formulário inválido (sem paciente): nada é emitido e a lista de arquivos continua", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    enviarSubmit();
    await esperar();
    expect(saida.submit).toEqual([]);
    expect(nomes()).toEqual(["a.pdf"]);
  });

  it("emitir o submit NÃO limpa a lista (se criar falhar, quem chamou mantém o formulário aberto com os arquivos)", async () => {
    abrir(null);
    await esperar();
    await preencherNovo();
    await escolher([arquivo("a.pdf", 100), arquivo("b.pdf", 100)]);
    enviarSubmit();
    await esperar();
    expect(nomes()).toEqual(["a.pdf", "b.pdf"]);
    expect($("#processo-anexos-total")).not.toBeNull();
  });
});

describe("cancelar ou fechar o formulário descarta a lista", () => {
  it("Cancelar e o X só emitem close (nada é enviado), e um formulário novo começa vazio", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    $<HTMLButtonElement>("#btn-cancel-processo")!.click();
    $<HTMLButtonElement>("#btn-close-processo-form")!.click();
    expect(saida.close).toBe(2);
    expect(saida.submit).toEqual([]);
    fechar();
    abrir(null);
    await esperar();
    expect(linhas()).toEqual([]);
    expect($("#processo-anexos-lista")).toBeNull();
  });

  it("Esc e clicar no fundo escuro também só emitem close", async () => {
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    $("#processo-form-modal-overlay")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(saida.close).toBe(2);
    expect(saida.submit).toEqual([]);
  });

  it("escolher arquivos não cria nenhum pedido ao servidor (nada vai antes de criar o processo)", async () => {
    const fetchFalso = vi.fn();
    vi.stubGlobal("fetch", fetchFalso);
    abrir(null);
    await esperar();
    await escolher([arquivo("a.pdf", 100)]);
    expect(fetchFalso).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
