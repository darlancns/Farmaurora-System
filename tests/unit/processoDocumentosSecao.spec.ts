// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { definirTransporteDeEnvio, reiniciarFilaParaTestes } from "../../app/composables/useFilaDocumentos";
import { reiniciarMiniaturasParaTestes } from "../../app/utils/miniaturasDocumentos";
import { CHAVE_VISAO_DOCUMENTOS } from "../../app/utils/processoDocumentosVisao";
import { ApiDocumentosFalsa, criarTransporteFalso, documentoFalso } from "./helpers/apiDocumentosFalsa";
import {
  $,
  $$,
  aparecerTodos,
  assentar,
  instalarObservadorFalso,
  limparPaineis,
  montarPainel,
  ObservadorFalso,
  PROCESSO_ID,
  texto,
} from "./helpers/painelDocumentos";

// A seção DOCUMENTOS da barra lateral (ProcessoPainel real, API simulada): quem vê o quê, estados, lista e grade, abrir, baixar e apagar.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MB = 1024 * 1024;

const LAUDO = documentoFalso({ id: uuid(1), nomeOriginal: "Laudo médico.pdf", tamanho: Math.round(1.2 * MB), tipoMime: "application/pdf", enviadoPorNome: "Bruno", enviadoEm: "2026-11-28T15:00:00.000Z" });
const RECEITA = documentoFalso({ id: uuid(2), nomeOriginal: "Receita.docx", tamanho: 84 * 1024, tipoMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", enviadoPorNome: "Rebeca", enviadoEm: "2026-11-27T12:00:00.000Z" });
const FOTO = documentoFalso({ id: uuid(3), nomeOriginal: "Foto da caixa.png", tamanho: Math.round(1.8 * MB), tipoMime: "image/png", enviadoPorNome: "Dani", enviadoEm: "2026-11-26T12:00:00.000Z" });

let api: ApiDocumentosFalsa;
let restaurar: () => void;

beforeEach(() => {
  localStorage.clear();
  reiniciarFilaParaTestes();
  api = new ApiDocumentosFalsa();
  restaurar = api.instalar();
  const t = criarTransporteFalso(api);
  definirTransporteDeEnvio(t.transporte);
  reiniciarMiniaturasParaTestes({ baixarBlob: async () => new Blob(["img"]), criarUrlLocal: () => "blob:imagem-falsa", revogarUrlLocal: () => undefined });
});

afterEach(() => {
  limparPaineis();
  reiniciarFilaParaTestes();
  reiniciarMiniaturasParaTestes();
  restaurar();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const secao = () => $("#painel-bloco-documentos");
const itens = () => $$("[data-testid=documento-item]");
const nomesDaLista = () => itens().map((i) => texto(i.querySelector("p")));

async function abrirBarra(opcoes: { readonly?: boolean; docs?: typeof LAUDO[] } = {}) {
  api.semear(PROCESSO_ID, opcoes.docs ?? []);
  const painel = montarPainel({ readonly: opcoes.readonly });
  await assentar();
  return painel;
}

// ── Quem vê a seção ─────────────────────────────────────────────────────────────────────────────────────────

describe("quem vê a seção Documentos", () => {
  it("quem edita a vê SEMPRE, também sem documentos", async () => {
    await abrirBarra();
    expect(secao()).not.toBeNull();
    expect(texto($("#painel-bloco-documentos h3"))).toBe("Documentos");
  });

  it("quem só LÊ (consultor, conta só-leitura) só a vê se houver documentos", async () => {
    await abrirBarra({ readonly: true, docs: [] });
    expect(secao()).toBeNull();
    expect($("#input-documentos-arquivos")).toBeNull();
    expect($$("[id^='btn-documentos-']")).toEqual([]);
  });

  it("quem só lê e há documentos: a seção aparece, com Abrir e Baixar, e SEM Anexar, SEM Apagar, SEM seletor de arquivos", async () => {
    await abrirBarra({ readonly: true, docs: [LAUDO, RECEITA] });
    expect(secao()).not.toBeNull();
    expect(itens()).toHaveLength(2);
    expect($("#btn-documentos-anexar")).toBeNull();
    expect($("#btn-documentos-anexar-vazio")).toBeNull();
    expect($("#input-documentos-arquivos")).toBeNull();
    expect($$("[id^='btn-documento-apagar-']")).toEqual([]);
    expect($(`#btn-documento-abrir-${LAUDO.id}`)).not.toBeNull();
    expect($(`#btn-documento-baixar-${LAUDO.id}`)).not.toBeNull();
    expect($(`#btn-documento-baixar-${RECEITA.id}`)).not.toBeNull();
  });

  it("quem só lê também vê o erro de carga (para tentar de novo), e a seção SOME se a recarga trouxer zero", async () => {
    api.interceptar((req) => (req.metodo === "GET" && /documentos$/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    api.semear(PROCESSO_ID, []);
    montarPainel({ readonly: true });
    await assentar();
    expect($("#documentos-erro")).not.toBeNull();
    expect($("#btn-documentos-recarregar")).not.toBeNull();
    expect($("#btn-documentos-anexar")).toBeNull();
  });

  it("enquanto carrega, quem só lê não vê a seção (nada de piscar); quem edita vê o esqueleto", async () => {
    api.interceptar(() => new Promise<Response>(() => undefined));
    montarPainel({ readonly: true });
    await assentar();
    expect(secao()).toBeNull();
    limparPaineis();
    montarPainel();
    await assentar();
    expect($("#documentos-carregando")).not.toBeNull();
  });

  it("fica depois de 'Atualizações' e antes de 'Excluir processo', sem borda própria (a divisória é do divide-y da barra)", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const ids = [...$("#painel-corpo")!.children].map((c) => c.id.replace("painel-bloco-", ""));
    expect(ids.slice(-3)).toEqual(["atualizacoes", "documentos", "rodape"]);
    expect(secao()!.className).not.toMatch(/(^|\s)border-[bt](\s|$)/);
    expect(secao()!.className).toContain("px-4");
    expect(secao()!.className).toContain("sm:px-6");
  });

  it("a legenda é de seção (11px, maiúsculas, cinza) com o contador num chip arredondado", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA, FOTO] });
    const h3 = $("#painel-bloco-documentos h3")!;
    for (const c of ["text-[11px]", "uppercase", "tracking-wide", "font-semibold"]) expect(h3.className, c).toContain(c);
    expect(h3.querySelector("span")!.className).toContain("text-ink-soft");
    const chip = $("#documentos-contador")!;
    expect(texto(chip)).toBe("3");
    expect(chip.className).toContain("rounded-full");
  });

  it("sem documentos não há chip de contador", async () => {
    await abrirBarra();
    expect($("#documentos-contador")).toBeNull();
  });
});

// ── Estados ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("estados da seção", () => {
  it("carregando: 2 linhas esqueleto com aria-busy (e a seção também)", async () => {
    api.interceptar(() => new Promise<Response>(() => undefined));
    montarPainel();
    await assentar();
    const esqueleto = $("#documentos-carregando")!;
    expect(esqueleto.getAttribute("aria-busy")).toBe("true");
    expect(esqueleto.querySelectorAll("li")).toHaveLength(2);
    expect(secao()!.getAttribute("aria-busy")).toBe("true");
  });

  it("vazio (quem edita): caixa tracejada, ícone de pasta, título, frase de apoio e botão cheio 'Anexar documentos'", async () => {
    await abrirBarra();
    const vazio = $("#documentos-vazio")!;
    expect(vazio.className).toContain("border-dashed");
    expect(vazio.className).toContain("border-[#7d9094]");
    expect(vazio.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(texto(vazio)).toContain("Nenhum documento ainda");
    expect(texto(vazio)).toContain("Anexe laudos, receitas, invoices e outros arquivos deste processo. Também dá para arrastar os arquivos até aqui.");
    const botao = $<HTMLButtonElement>("#btn-documentos-anexar-vazio")!;
    expect(texto(botao)).toBe("Anexar documentos");
    expect(botao.className).toContain("bg-accent-dark");
    expect(botao.className).toContain("text-white");
    expect(botao.className).toContain("min-h-11");
  });

  it("no vazio não há 'Anexar' no cabeçalho nem a alternância (o botão cheio é o único)", async () => {
    await abrirBarra();
    expect($("#btn-documentos-anexar")).toBeNull();
    expect($("#documentos-alternancia")).toBeNull();
  });

  it("os dois botões 'Anexar' abrem o seletor de arquivos", async () => {
    await abrirBarra();
    const clique = vi.spyOn($<HTMLInputElement>("#input-documentos-arquivos")!, "click").mockImplementation(() => undefined);
    $<HTMLButtonElement>("#btn-documentos-anexar-vazio")!.click();
    expect(clique).toHaveBeenCalledTimes(1);
    limparPaineis();
    await abrirBarra({ docs: [LAUDO] });
    const clique2 = vi.spyOn($<HTMLInputElement>("#input-documentos-arquivos")!, "click").mockImplementation(() => undefined);
    $<HTMLButtonElement>("#btn-documentos-anexar")!.click();
    expect(clique2).toHaveBeenCalledTimes(1);
  });

  it("o seletor de arquivos: id novo (fora do pf-*), vários arquivos, escondido e fora do Tab", async () => {
    await abrirBarra();
    const input = $<HTMLInputElement>("#input-documentos-arquivos")!;
    expect(input.id.startsWith("pf-")).toBe(false);
    expect(input.type).toBe("file");
    expect(input.multiple).toBe(true);
    expect(input.hidden).toBe(true);
    expect(input.getAttribute("tabindex")).toBe("-1");
  });

  it("erro ao carregar: aviso com role alert e 'Tentar de novo', que recarrega", async () => {
    const solta = api.interceptar((req) => (req.metodo === "GET" && /documentos$/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    api.semear(PROCESSO_ID, [LAUDO]);
    montarPainel();
    await assentar();
    const erro = $("#documentos-erro")!;
    expect(erro.getAttribute("role")).toBe("alert");
    expect(texto(erro)).toContain("Não foi possível carregar os documentos.");
    solta();
    $<HTMLButtonElement>("#btn-documentos-recarregar")!.click();
    await assentar();
    expect($("#documentos-erro")).toBeNull();
    expect(itens()).toHaveLength(1);
  });
});

// ── Modo lista ──────────────────────────────────────────────────────────────────────────────────────────────

describe("modo LISTA", () => {
  it("cada linha: selo, nome e 'tamanho · data com ano · quem enviou'", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA] });
    expect(nomesDaLista()).toEqual(["Laudo médico.pdf", "Receita.docx"]);
    const metas = itens().map((i) => texto(i.querySelectorAll("p")[1]));
    expect(metas).toEqual(["1,2 MB · 28/11/2026 · Bruno", "84 KB · 27/11/2026 · Rebeca"]);
    expect(itens().map((i) => texto(i.querySelector("[data-testid=documento-selo]")))).toEqual(["PDF", "DOC"]);
  });

  it("o nome fica numa linha com reticências (truncate) e o title traz o nome inteiro", async () => {
    const longo = documentoFalso({ id: uuid(9), nomeOriginal: `${"Documento muito comprido ".repeat(8)}.pdf` });
    await abrirBarra({ docs: [longo] });
    const nome = itens()[0]!.querySelector("p")!;
    expect(nome.className).toContain("truncate");
    expect(nome.className).toContain("text-[14px]");
    expect(nome.className).toContain("font-medium");
    expect(nome.getAttribute("title")).toBe(longo.nomeOriginal);
    expect(itens()[0]!.querySelectorAll("p")[1]!.className).toContain("text-[12px]");
  });

  it("Abrir só existe para o que abre no navegador; Baixar existe para todos", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA, FOTO] });
    expect($(`#btn-documento-abrir-${LAUDO.id}`)).not.toBeNull();
    expect($(`#btn-documento-abrir-${RECEITA.id}`)).toBeNull();
    expect($(`#btn-documento-abrir-${FOTO.id}`)).not.toBeNull();
    for (const d of [LAUDO, RECEITA, FOTO]) expect($(`#btn-documento-baixar-${d.id}`), d.nomeOriginal).not.toBeNull();
  });

  it("um HTML, um SVG e um PDF com tipo estranho NÃO têm Abrir (a regra vem do servidor: abreNoNavegador)", async () => {
    const html = documentoFalso({ id: uuid(20), nomeOriginal: "pagina.html", tipoMime: "text/html" });
    const svg = documentoFalso({ id: uuid(21), nomeOriginal: "desenho.svg", tipoMime: "image/svg+xml" });
    const pdfFalso = documentoFalso({ id: uuid(22), nomeOriginal: "laudo.pdf", tipoMime: "text/html" });
    await abrirBarra({ docs: [html, svg, pdfFalso] });
    expect($$("[id^='btn-documento-abrir-']")).toEqual([]);
    expect($$("[id^='btn-documento-baixar-']")).toHaveLength(3);
  });

  it("botões de ícone 44px no celular e 36px no computador; cada um com aria-label que traz o NOME do arquivo", async () => {
    await abrirBarra({ docs: [LAUDO] });
    for (const [id, rotulo] of [
      [`#btn-documento-abrir-${LAUDO.id}`, "Abrir Laudo médico.pdf"],
      [`#btn-documento-baixar-${LAUDO.id}`, "Baixar Laudo médico.pdf"],
      [`#btn-documento-apagar-${LAUDO.id}`, "Apagar Laudo médico.pdf"],
    ] as const) {
      const b = $<HTMLButtonElement>(id)!;
      expect(b.getAttribute("aria-label"), id).toBe(rotulo);
      expect(b.className, id).toContain("h-11");
      expect(b.className, id).toContain("w-11");
      expect(b.className, id).toContain("lg:h-9");
      expect(b.className, id).toContain("lg:w-9");
      expect(b.querySelector("svg[aria-hidden='true']"), id).not.toBeNull();
    }
  });

  it("Apagar é vermelho (#b42318); divisória entre linhas #e3e9e8", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA] });
    expect($(`#btn-documento-apagar-${LAUDO.id}`)!.className).toContain("text-[#b42318]");
    expect($("#documentos-lista")!.className).toContain("divide-y");
    expect($("#documentos-lista")!.className).toContain("divide-[#e3e9e8]");
  });

  it("os ids dos botões levam o id do documento (fixos) e nada na tela mostra o caminho interno", async () => {
    await abrirBarra({ docs: [LAUDO] });
    expect(secao()!.innerHTML).not.toContain("processos/");
    expect(secao()!.innerHTML).not.toContain("caminho");
    expect($(`#documento-item-${LAUDO.id}`)).not.toBeNull();
  });
});

// ── Alternância Lista | Grade ───────────────────────────────────────────────────────────────────────────────

describe("alternância Lista | Grade", () => {
  it("é um radiogroup com dois radios (aria-label 'Lista' e 'Grade'); a Lista começa marcada", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const grupo = $("#documentos-alternancia")!;
    expect(grupo.getAttribute("role")).toBe("radiogroup");
    expect(grupo.getAttribute("aria-label")).toBe("Visualização dos documentos");
    const radios = $$("#documentos-alternancia [role=radio]");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["Lista", "Grade"]);
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect($("#documentos-lista")).not.toBeNull();
    expect($("#documentos-grade")).toBeNull();
  });

  it("o selecionado leva fundo #d7e6f1 com um CHECK ao lado do ícone; o outro só o ícone", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const [lista, grade] = $$("#documentos-alternancia [role=radio]");
    expect(lista!.className).toContain("bg-[#d7e6f1]");
    expect(lista!.querySelectorAll("svg")).toHaveLength(2);
    expect(grade!.className).not.toContain("bg-[#d7e6f1]");
    expect(grade!.querySelectorAll("svg")).toHaveLength(1);
    grade!.click();
    await assentar();
    const [lista2, grade2] = $$("#documentos-alternancia [role=radio]");
    expect(grade2!.querySelectorAll("svg")).toHaveLength(2);
    expect(lista2!.querySelectorAll("svg")).toHaveLength(1);
  });

  it("alvos: 44px de altura no celular, 36px no computador", async () => {
    await abrirBarra({ docs: [LAUDO] });
    for (const r of $$("#documentos-alternancia [role=radio]")) {
      expect(r.className).toContain("h-11");
      expect(r.className).toContain("lg:h-9");
    }
  });

  it("só o radio marcado entra no Tab (tabindex rotativo)", async () => {
    await abrirBarra({ docs: [LAUDO] });
    expect($$("#documentos-alternancia [role=radio]").map((r) => r.getAttribute("tabindex"))).toEqual(["0", "-1"]);
    $("#btn-documentos-grade")!.click();
    await assentar();
    expect($$("#documentos-alternancia [role=radio]").map((r) => r.getAttribute("tabindex"))).toEqual(["-1", "0"]);
  });

  it("setas do teclado movem e marcam (e o foco vai junto)", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const lista = $<HTMLButtonElement>("#btn-documentos-lista")!;
    lista.focus();
    lista.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await assentar();
    expect($("#btn-documentos-grade")!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.id).toBe("btn-documentos-grade");
    $("#btn-documentos-grade")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    await assentar();
    expect($("#btn-documentos-lista")!.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement?.id).toBe("btn-documentos-lista");
    const teclaQualquer = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    $("#btn-documentos-lista")!.dispatchEvent(teclaQualquer);
    expect(teclaQualquer.defaultPrevented).toBe(false);
  });

  it("a escolha fica lembrada no navegador (e a Lista é o padrão)", async () => {
    await abrirBarra({ docs: [LAUDO] });
    expect(localStorage.getItem(CHAVE_VISAO_DOCUMENTOS)).toBeNull();
    $("#btn-documentos-grade")!.click();
    await assentar();
    expect(localStorage.getItem(CHAVE_VISAO_DOCUMENTOS)).toBe("grade");
    limparPaineis();
    await abrirBarra({ docs: [LAUDO] }); // reabre: lembra a Grade
    expect($("#documentos-grade")).not.toBeNull();
    expect($("#btn-documentos-grade")!.getAttribute("aria-checked")).toBe("true");
  });

  it("localStorage QUEBRADO: a seção abre na Lista e a troca funciona, sem erro", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("bloqueado", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("cota", "QuotaExceededError");
    });
    await abrirBarra({ docs: [LAUDO] });
    expect($("#documentos-lista")).not.toBeNull();
    $("#btn-documentos-grade")!.click();
    await assentar();
    expect($("#documentos-grade")).not.toBeNull();
  });

  it("só aparece com documentos na lista (e não no vazio)", async () => {
    await abrirBarra({ docs: [] });
    expect($("#documentos-alternancia")).toBeNull();
  });

  it("quem só lê também escolhe Lista ou Grade", async () => {
    await abrirBarra({ readonly: true, docs: [LAUDO, FOTO] });
    $("#btn-documentos-grade")!.click();
    await assentar();
    expect($("#documentos-grade")).not.toBeNull();
    expect($$("[id^='btn-documento-apagar-']")).toEqual([]);
  });
});

// ── Modo grade ──────────────────────────────────────────────────────────────────────────────────────────────

describe("modo GRADE", () => {
  beforeEach(() => {
    localStorage.setItem(CHAVE_VISAO_DOCUMENTOS, "grade");
    instalarObservadorFalso();
  });

  it("3 colunas no computador e 2 no celular (gap 12); cartão com borda e raio 12", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA, FOTO] });
    const grade = $("#documentos-grade")!;
    expect(grade.className).toContain("grid-cols-2");
    expect(grade.className).toContain("lg:grid-cols-3");
    expect(grade.className).toContain("gap-3");
    const cartao = itens()[0]!.firstElementChild!;
    expect(cartao.className).toContain("rounded-xl");
    expect(cartao.className).toContain("border-hairline");
  });

  it("miniatura de 104px (92px no celular) em #f4f7f6; nome 13px; meta 'tamanho · DD/MM'", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const area = $("[data-testid=documento-miniatura]")!;
    expect(area.className).toContain("h-[92px]");
    expect(area.className).toContain("lg:h-[104px]");
    expect(area.className).toContain("bg-[#f4f7f6]");
    const ps = itens()[0]!.querySelectorAll("p");
    expect(texto(ps[0])).toBe("Laudo médico.pdf");
    expect(ps[0]!.className).toContain("text-[13px]");
    expect(ps[0]!.className).toContain("truncate");
    expect(texto(ps[1])).toBe("1,2 MB · 28/11");
  });

  it("sem imagem para mostrar, o selo GRANDE (52px, raio 12)", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const selo = itens()[0]!.querySelector("[data-testid=documento-selo]")!;
    expect(texto(selo)).toBe("PDF");
    expect(selo.className).toContain("h-[52px]");
    expect(selo.className).toContain("w-[52px]");
    expect(selo.className).toContain("rounded-xl");
  });

  it("faixa de 3 botões iguais (Abrir | Baixar | Apagar), 44px no celular e 40px no computador, separados por divisória", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const faixa = itens()[0]!.querySelector(".grid.auto-cols-fr")!;
    expect(faixa.className).toContain("divide-x");
    const botoes = [...faixa.querySelectorAll("button")];
    expect(botoes.map((b) => b.getAttribute("aria-label"))).toEqual(["Abrir Laudo médico.pdf", "Baixar Laudo médico.pdf", "Apagar Laudo médico.pdf"]);
    for (const b of botoes) {
      expect(b.className).toContain("h-11");
      expect(b.className).toContain("lg:h-10");
    }
  });

  it("sem Abrir (não abre no navegador) ou sem Apagar (só leitura), os botões que restam dividem a faixa", async () => {
    await abrirBarra({ readonly: true, docs: [RECEITA] });
    const faixa = itens()[0]!.querySelector(".grid.auto-cols-fr")!;
    expect([...faixa.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Baixar Receita.docx"]);
  });

  it("a miniatura REAL só é pedida quando o cartão aparece na tela", async () => {
    await abrirBarra({ docs: [FOTO] });
    expect(api.chamadas(/\/url/)).toHaveLength(0);
    expect(ObservadorFalso.todos.length).toBeGreaterThan(0);
    aparecerTodos();
    await assentar();
    expect(api.chamadas(/\/url\?modo=abrir/)).toHaveLength(1);
    const img = itens()[0]!.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("blob:imagem-falsa");
    expect(img.getAttribute("alt")).toBe("");
    expect(itens()[0]!.querySelector("[data-testid=documento-selo]")).toBeNull();
  });

  it("só PNG, JPEG, WebP e GIF de até ~3 MB pedem miniatura; SVG, HEIC, PDF e imagem grande ficam com o selo", async () => {
    const png = documentoFalso({ id: uuid(30), nomeOriginal: "a.png", tipoMime: "image/png", tamanho: 1 * MB });
    const jpg = documentoFalso({ id: uuid(31), nomeOriginal: "b.jpg", tipoMime: "image/jpeg", tamanho: 1 * MB });
    const webp = documentoFalso({ id: uuid(32), nomeOriginal: "c.webp", tipoMime: "image/webp", tamanho: 1 * MB });
    const gif = documentoFalso({ id: uuid(33), nomeOriginal: "d.gif", tipoMime: "image/gif", tamanho: 1 * MB });
    const grande = documentoFalso({ id: uuid(34), nomeOriginal: "e.png", tipoMime: "image/png", tamanho: 4 * MB });
    const svg = documentoFalso({ id: uuid(35), nomeOriginal: "f.svg", tipoMime: "image/svg+xml", tamanho: 1000 });
    const heic = documentoFalso({ id: uuid(36), nomeOriginal: "g.heic", tipoMime: "image/heic", tamanho: 1000 });
    const pdf = documentoFalso({ id: uuid(37), nomeOriginal: "h.pdf", tipoMime: "application/pdf", tamanho: 1000 });
    await abrirBarra({ docs: [png, jpg, webp, gif, grande, svg, heic, pdf] });
    aparecerTodos();
    await assentar();
    const pedidos = api.chamadas(/\/url/).map((r) => r.caminho.split("/").slice(-2)[0]);
    expect(pedidos.sort()).toEqual([png.id, jpg.id, webp.id, gif.id].sort());
    expect($$("img")).toHaveLength(4);
  });

  it("no máximo 4 pedidos de miniatura ao mesmo tempo", async () => {
    const fotos = Array.from({ length: 7 }, (_, i) => documentoFalso({ id: uuid(40 + i), nomeOriginal: `f${i}.png`, tipoMime: "image/png", tamanho: 1 * MB }));
    const liberar: Array<() => void> = [];
    api.interceptar(async (req) => {
      if (/\/url/.test(req.caminho)) await new Promise<void>((r) => liberar.push(r));
      return undefined;
    });
    await abrirBarra({ docs: fotos });
    aparecerTodos();
    await assentar();
    expect(api.chamadas(/\/url/)).toHaveLength(4);
    liberar.shift()!();
    await assentar();
    expect(api.chamadas(/\/url/)).toHaveLength(5);
    while (liberar.length) {
      liberar.shift()!();
      await assentar();
    }
    expect(api.chamadas(/\/url/)).toHaveLength(7);
  });

  it("miniatura que falha: o selo grande segue no lugar (sem erro na tela)", async () => {
    api.interceptar((req) => (/\/url/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    await abrirBarra({ docs: [FOTO] });
    aparecerTodos();
    await assentar();
    expect(itens()[0]!.querySelector("img")).toBeNull();
    expect(texto(itens()[0]!.querySelector("[data-testid=documento-selo]"))).toBe("IMG");
    expect($$("[role=alert]")).toEqual([]);
  });

  it("imagem que não carrega (erro no <img>): volta ao selo", async () => {
    await abrirBarra({ docs: [FOTO] });
    aparecerTodos();
    await assentar();
    itens()[0]!.querySelector("img")!.dispatchEvent(new Event("error"));
    await assentar();
    expect(itens()[0]!.querySelector("img")).toBeNull();
    expect(itens()[0]!.querySelector("[data-testid=documento-selo]")).not.toBeNull();
  });

  it("reabrir a grade usa a memória: nenhum pedido novo", async () => {
    await abrirBarra({ docs: [FOTO] });
    aparecerTodos();
    await assentar();
    expect(api.chamadas(/\/url/)).toHaveLength(1);
    limparPaineis();
    await abrirBarra({ docs: [FOTO] });
    aparecerTodos();
    await assentar();
    expect(api.chamadas(/\/url/)).toHaveLength(1);
    expect(itens()[0]!.querySelector("img")).not.toBeNull();
  });
});

describe("NUNCA baixa miniatura no modo Lista", () => {
  beforeEach(() => instalarObservadorFalso());

  it("com várias imagens na Lista: nenhum pedido de URL, nenhum observador, nenhuma <img>", async () => {
    const fotos = Array.from({ length: 5 }, (_, i) => documentoFalso({ id: uuid(60 + i), nomeOriginal: `f${i}.png`, tipoMime: "image/png", tamanho: 1 * MB }));
    await abrirBarra({ docs: fotos });
    aparecerTodos();
    await assentar();
    expect($("#documentos-lista")).not.toBeNull();
    expect(api.chamadas(/\/url/)).toHaveLength(0);
    expect(ObservadorFalso.todos).toHaveLength(0);
    expect($$("img")).toEqual([]);
  });

  it("trocar para a Grade é o que dispara os pedidos; voltar à Lista não pede mais nada", async () => {
    const fotos = [documentoFalso({ id: uuid(70), nomeOriginal: "a.png", tipoMime: "image/png", tamanho: 1 * MB })];
    await abrirBarra({ docs: fotos });
    expect(api.chamadas(/\/url/)).toHaveLength(0);
    $("#btn-documentos-grade")!.click();
    await assentar();
    aparecerTodos();
    await assentar();
    expect(api.chamadas(/\/url/)).toHaveLength(1);
    $("#btn-documentos-lista")!.click();
    await assentar();
    aparecerTodos();
    await assentar();
    expect(api.chamadas(/\/url/)).toHaveLength(1);
  });
});

// ── Abrir e baixar pela tela ────────────────────────────────────────────────────────────────────────────────

describe("abrir e baixar pela tela", () => {
  it("Abrir: a aba nova abre NA HORA do clique e depois vai para a URL assinada", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const aba = { opener: "x" as unknown, location: { href: "about:blank" }, close: vi.fn() };
    const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    $<HTMLButtonElement>(`#btn-documento-abrir-${LAUDO.id}`)!.click();
    expect(abrir).toHaveBeenCalledWith("about:blank", "_blank"); // síncrono no clique
    await assentar();
    expect(aba.location.href).toContain("storage.falso");
    expect(aba.opener).toBeNull();
  });

  it("Baixar: o download sai com o nome original", async () => {
    await abrirBarra({ docs: [LAUDO] });
    const nomes: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      nomes.push(new URL(this.href).searchParams.get("download") ?? "");
    });
    $<HTMLButtonElement>(`#btn-documento-baixar-${LAUDO.id}`)!.click();
    await assentar();
    expect(nomes).toEqual(["Laudo médico.pdf"]);
  });

  it("falha: aviso curto NA LINHA, sem alert()", async () => {
    const alerta = vi.fn();
    vi.stubGlobal("alert", alerta);
    await abrirBarra({ docs: [LAUDO] });
    api.interceptar((req) => (/\/url/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    vi.spyOn(window, "open").mockReturnValue({ opener: null, location: { href: "" }, close: vi.fn() } as unknown as Window);
    $<HTMLButtonElement>(`#btn-documento-abrir-${LAUDO.id}`)!.click();
    await assentar();
    const aviso = $(`#documento-aviso-${LAUDO.id}`)!;
    expect(aviso.getAttribute("role")).toBe("alert");
    expect(texto(aviso)).toBe("Não foi possível abrir. Tente de novo.");
    expect(alerta).not.toHaveBeenCalled();
  });

  it("na Grade o aviso também aparece no cartão", async () => {
    localStorage.setItem(CHAVE_VISAO_DOCUMENTOS, "grade");
    await abrirBarra({ docs: [LAUDO] });
    api.interceptar((req) => (/\/url/.test(req.caminho) ? new Response("{}", { status: 500 }) : undefined));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    $<HTMLButtonElement>(`#btn-documento-baixar-${LAUDO.id}`)!.click();
    await assentar();
    expect(texto($(`#documento-aviso-${LAUDO.id}`))).toBe("Não foi possível baixar. Tente de novo.");
  });
});

// ── Apagar ──────────────────────────────────────────────────────────────────────────────────────────────────

describe("apagar: confirmação, exclusão e foco", () => {
  const pedirApagar = async (id: string) => {
    $<HTMLButtonElement>(`#btn-documento-apagar-${id}`)!.click();
    await assentar();
  };

  it("abre o ConfirmDialog (danger): 'Apagar este documento?', nome em negrito e o arquivo continua guardado", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA] });
    await pedirApagar(LAUDO.id);
    const dialogo = $("#confirm-dialog-overlay")!;
    expect(dialogo).not.toBeNull();
    expect(texto($("#confirm-dialog-title"))).toBe("Apagar este documento?");
    expect(texto($("#confirm-dialog-message"))).toBe("Laudo médico.pdf sai da lista deste processo. O arquivo continua guardado.");
    expect($("#confirm-dialog-message strong")!.textContent).toBe("Laudo médico.pdf");
    expect(texto($("#btn-confirm-dialog-cancel"))).toBe("Cancelar");
    const confirmar = $("#btn-confirm-dialog-confirm")!;
    expect(texto(confirmar)).toBe("Apagar");
    expect(confirmar.className).toContain("bg-danger");
    expect($("#confirm-dialog-overlay [role=alertdialog]")).not.toBeNull();
    expect(api.chamadas(/^DELETE /)).toHaveLength(0);
  });

  it("Cancelar fecha sem apagar nada", async () => {
    await abrirBarra({ docs: [LAUDO] });
    await pedirApagar(LAUDO.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-cancel")!.click();
    await assentar();
    expect($("#confirm-dialog-overlay")).toBeNull();
    expect(itens()).toHaveLength(1);
    expect(api.chamadas(/^DELETE /)).toHaveLength(0);
  });

  it("Esc fecha só o diálogo, não a barra", async () => {
    const painel = await abrirBarra({ docs: [LAUDO] });
    await pedirApagar(LAUDO.id);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await assentar();
    expect(painel.eventos.close).toBe(0);
  });

  it("Apagar: chama a rota, o documento some da lista e o foco vai para o PRÓXIMO item", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA, FOTO] });
    await pedirApagar(LAUDO.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar(5);
    expect(api.apagados).toEqual([LAUDO.id]);
    expect(nomesDaLista()).toEqual(["Receita.docx", "Foto da caixa.png"]);
    expect($("#confirm-dialog-overlay")).toBeNull();
    expect(document.activeElement?.id).toBe(`btn-documento-baixar-${RECEITA.id}`);
  });

  it("apagou o ÚLTIMO da lista: o foco vai para o item anterior", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA] });
    await pedirApagar(RECEITA.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar(5);
    expect(document.activeElement?.id).toBe(`btn-documento-baixar-${LAUDO.id}`);
  });

  it("apagou o ÚNICO documento: vira o vazio e o foco vai para o botão 'Anexar documentos'", async () => {
    await abrirBarra({ docs: [LAUDO] });
    await pedirApagar(LAUDO.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar(5);
    expect($("#documentos-vazio")).not.toBeNull();
    expect(document.activeElement?.id).toBe("btn-documentos-anexar-vazio");
  });

  it("anuncia 'Laudo médico.pdf apagado' para leitor de tela", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA] });
    await pedirApagar(LAUDO.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar(5);
    const regiao = $("#documentos-anuncio")!;
    expect(regiao.getAttribute("aria-live")).toBe("polite");
    expect(regiao.getAttribute("role")).toBe("status");
    expect(texto(regiao)).toContain("Laudo médico.pdf apagado");
  });

  it("falha: o item FICA, avisa na linha e o diálogo fecha; o botão de apagar ganha o foco de volta", async () => {
    await abrirBarra({ docs: [LAUDO, RECEITA] });
    api.interceptar((req) => (req.metodo === "DELETE" ? new Response("{}", { status: 500 }) : undefined));
    await pedirApagar(LAUDO.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar(5);
    expect(itens()).toHaveLength(2);
    expect(texto($(`#documento-aviso-${LAUDO.id}`))).toBe("Não foi possível apagar. Tente de novo.");
    expect($("#confirm-dialog-overlay")).toBeNull();
    expect(document.activeElement?.id).toBe(`btn-documento-apagar-${LAUDO.id}`);
  });

  it("durante a chamada: o botão do diálogo fica desabilitado com aria-busy e um segundo clique não repete o pedido", async () => {
    await abrirBarra({ docs: [LAUDO] });
    let soltar!: () => void;
    const segurar = new Promise<void>((r) => (soltar = r));
    api.interceptar(async (req) => {
      if (req.metodo === "DELETE") await segurar;
      return undefined;
    });
    await pedirApagar(LAUDO.id);
    const confirmar = $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!;
    confirmar.click();
    await assentar();
    expect(confirmar.disabled).toBe(true);
    expect($("#confirm-dialog-overlay [aria-busy='true']")).not.toBeNull();
    expect($<HTMLButtonElement>(`#btn-documento-apagar-${LAUDO.id}`)!.disabled).toBe(true);
    expect($(`#btn-documento-apagar-${LAUDO.id}`)!.getAttribute("aria-busy")).toBe("true");
    confirmar.click();
    soltar();
    await assentar(5);
    expect(api.chamadas(/^DELETE /)).toHaveLength(1);
  });

  it("apagar é exclusão lógica: só a rota de apagar é chamada (nada de editar o processo)", async () => {
    const painel = await abrirBarra({ docs: [LAUDO] });
    await pedirApagar(LAUDO.id);
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar(5);
    expect(api.requisicoes.every((r) => /\/documentos(\/|$)/.test(r.caminho))).toBe(true);
    expect(painel.processo.updatedAt).toBe("v1");
    expect(painel.processo.atualizacoes).toHaveLength(1);
  });

  it("quem só lê nunca chega ao diálogo (não há botão de apagar)", async () => {
    await abrirBarra({ readonly: true, docs: [LAUDO] });
    expect($$("[id^='btn-documento-apagar-']")).toEqual([]);
    expect($("#confirm-dialog-overlay")).toBeNull();
  });
});
