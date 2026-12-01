// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { definirTransporteDeEnvio, reiniciarFilaParaTestes, useFilaDocumentos } from "../../app/composables/useFilaDocumentos";
import { PERMANENCIA_ENVIADO_MS } from "../../app/utils/filaDocumentos";
import { reiniciarMiniaturasParaTestes } from "../../app/utils/miniaturasDocumentos";
import { focaveis } from "../../app/utils/processoPainel";
import { ApiDocumentosFalsa, criarTransporteFalso, documentoFalso } from "./helpers/apiDocumentosFalsa";
import {
  $,
  $$,
  arquivo,
  assentar,
  escolherArquivos,
  eventoDeArrasto,
  limparPaineis,
  montarPainel,
  PROCESSO_ID,
  soltarArquivos,
  texto,
} from "./helpers/painelDocumentos";

// O ENVIO pela tela: anexar (botão e arrastar), progresso e cancelar, erro e "tentar de novo", recusa na hora, a fila que sobrevive ao fechar
// a barra, o arrasto de arquivo fora da zona e a confirmação de excluir o processo. API e Storage simulados: nenhum envio de verdade.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MB = 1024 * 1024;
const OUTRO = "proc_outro";

let api: ApiDocumentosFalsa;
let restaurar: () => void;
let envios: ReturnType<typeof criarTransporteFalso>["envios"];
const fila = useFilaDocumentos();

beforeEach(() => {
  localStorage.clear();
  reiniciarFilaParaTestes();
  api = new ApiDocumentosFalsa();
  restaurar = api.instalar();
  const t = criarTransporteFalso(api);
  envios = t.envios;
  definirTransporteDeEnvio(t.transporte);
  reiniciarMiniaturasParaTestes({ baixarBlob: async () => new Blob(["img"]), criarUrlLocal: () => "blob:x", revogarUrlLocal: () => undefined });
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

/** Um arquivo com o TAMANHO que se quiser, sem alocar tudo (o que importa à validação é `size`). */
function arquivoComTamanho(name: string, size: number, type = "application/pdf"): File {
  const f = new File([new Uint8Array(1)], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

const linhasDeEnvio = () => $$("#documentos-envios [data-testid=envio-item]");
const nomesDaLista = () => $$("#documentos-lista [data-testid=documento-item] p:first-child").map((p) => texto(p));
const estadosDasLinhas = () => linhasDeEnvio().map((l) => l.getAttribute("data-estado"));
const esperar = (condicao: () => void) => vi.waitFor(condicao, { timeout: 2000 });

async function abrirBarra(opcoes: { readonly?: boolean; docs?: ReturnType<typeof documentoFalso>[] } = {}) {
  api.semear(PROCESSO_ID, opcoes.docs ?? [documentoFalso({ id: uuid(1), nomeOriginal: "Existente.pdf" })]);
  const painel = montarPainel({ readonly: opcoes.readonly });
  await assentar();
  return painel;
}

// ── Anexar pelo seletor ─────────────────────────────────────────────────────────────────────────────────────

describe("anexar: o seletor de arquivos e a fila na barra", () => {
  it("os arquivos escolhidos viram linhas; até 3 enviando e o resto 'Na fila · tamanho'", async () => {
    await abrirBarra();
    escolherArquivos([arquivo("A.pdf", 1200), arquivo("B.pdf", 84 * 1024), arquivo("C.pdf", 500), arquivo("D.pdf", 84 * 1024)]);
    await esperar(() => expect(envios).toHaveLength(3));
    await assentar();
    expect(estadosDasLinhas()).toEqual(["enviando", "enviando", "enviando", "na_fila"]);
    expect(texto(linhasDeEnvio()[3])).toContain("Na fila · 84 KB");
  });

  it("o <input> é esvaziado depois de escolher (dá para escolher o mesmo arquivo de novo)", async () => {
    await abrirBarra();
    const input = escolherArquivos([arquivo("A.pdf")]);
    expect(input.value).toBe("");
  });

  it("progresso REAL: 'Enviando… 62% · 0,7 de 1,2 MB' e a barra role=progressbar com os valores", async () => {
    await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", Math.round(1.2 * MB))]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.progredir(Math.round(0.62 * 1.2 * MB));
    await assentar();
    const linha = linhasDeEnvio()[0]!;
    expect(texto(linha)).toContain("Enviando… 62% · 0,7 de 1,2 MB");
    const barra = linha.querySelector("[role=progressbar]")!;
    expect(barra.getAttribute("aria-valuemin")).toBe("0");
    expect(barra.getAttribute("aria-valuemax")).toBe("100");
    expect(barra.getAttribute("aria-valuenow")).toBe("62");
    expect(barra.getAttribute("aria-label")).toBe("Enviando Laudo.pdf");
    expect((barra.firstElementChild as HTMLElement).style.width).toBe("62%");
  });

  it("sem total conhecido a barra fica sem valor (indeterminada)", async () => {
    await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.progredir(100, null);
    await assentar();
    const barra = linhasDeEnvio()[0]!.querySelector("[role=progressbar]")!;
    expect(barra.hasAttribute("aria-valuenow")).toBe(false);
  });

  it("enviado: 'Enviado · tamanho' em verde com check; o documento entra na lista UMA vez; depois a linha verde some", async () => {
    const agendamentos = vi.spyOn(globalThis, "setTimeout");
    await abrirBarra();
    escolherArquivos([arquivo("Novo laudo.pdf", Math.round(2.4 * MB))]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await esperar(() => expect(estadosDasLinhas()).toEqual(["enviado"]));
    await assentar();
    const linha = linhasDeEnvio()[0]!;
    expect(texto(linha)).toContain("Enviado · 2,4 MB");
    expect(linha.querySelector("p.text-\\[\\#17653a\\]")).not.toBeNull();
    expect(linha.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    // o documento já está na lista e NÃO se repete enquanto a linha verde existe
    expect(nomesDaLista().filter((n) => n === "Novo laudo.pdf")).toHaveLength(0);
    const saida = agendamentos.mock.calls.find((c) => c[1] === PERMANENCIA_ENVIADO_MS)!;
    (saida[0] as () => void)();
    await assentar();
    expect(linhasDeEnvio()).toEqual([]);
    expect(nomesDaLista().filter((n) => n === "Novo laudo.pdf")).toHaveLength(1);
    expect(texto($("#documentos-contador"))).toBe("2");
  });

  it("anuncia '<nome> enviado' (aria-live) quando termina", async () => {
    await abrirBarra();
    escolherArquivos([arquivo("Novo laudo.pdf", 500)]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await esperar(() => expect(texto($("#documentos-anuncio"))).toContain("Novo laudo.pdf enviado"));
  });

  it("o tipo que o Storage guardou decide o Abrir: PDF guardado como PDF ganha 'Abrir' na lista", async () => {
    const agendamentos = vi.spyOn(globalThis, "setTimeout");
    await abrirBarra();
    escolherArquivos([arquivo("Laudo novo.pdf", 500, "application/pdf")]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await esperar(() => expect(estadosDasLinhas()).toEqual(["enviado"]));
    (agendamentos.mock.calls.find((c) => c[1] === PERMANENCIA_ENVIADO_MS)![0] as () => void)();
    await assentar();
    const doc = api.documentos.get(PROCESSO_ID)![0]!;
    expect($(`#btn-documento-abrir-${doc.id}`)).not.toBeNull();
  });

  it("só falam com as rotas de documentos: o processo (versão, timeline) não é tocado", async () => {
    const painel = await abrirBarra();
    escolherArquivos([arquivo("A.pdf", 500)]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.concluir();
    await esperar(() => expect(estadosDasLinhas()).toEqual(["enviado"]));
    expect(api.requisicoes.every((r) => /\/documentos(\/|$)/.test(r.caminho))).toBe(true);
    expect(api.requisicoes.some((r) => r.metodo === "PATCH" || r.metodo === "PUT")).toBe(false);
    expect(painel.processo.updatedAt).toBe("v1");
    expect(painel.processo.atualizacoes).toHaveLength(1);
  });
});

// ── Cancelar ────────────────────────────────────────────────────────────────────────────────────────────────

describe("cancelar", () => {
  it("o botão tem aria-label com o nome; cancelar aborta o envio, tira a linha e apaga o pendente (sem linha fantasma)", async () => {
    await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", 5000), arquivo("Outro.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(2));
    await assentar();
    const botao = $<HTMLButtonElement>("#documentos-envios [id^='btn-envio-cancelar-']")!;
    expect(botao.getAttribute("aria-label")).toBe("Cancelar envio de Laudo.pdf");
    expect(botao.className).toContain("h-11");
    expect(botao.className).toContain("lg:h-9");
    botao.click();
    await assentar();
    expect(envios[0]!.cancelado).toBe(true);
    expect(linhasDeEnvio().map((l) => texto(l.querySelector("p")))).toEqual(["Outro.pdf"]);
    await esperar(() => expect(api.apagados).toHaveLength(1));
    expect(api.chamadas(/confirmar/)).toHaveLength(0);
    expect(api.pendentes.size).toBe(1); // só o outro continua pendente
  });

  it("cancelar na fila (ainda sem enviar): sai e apaga o pendente", async () => {
    await abrirBarra();
    escolherArquivos(["a", "b", "c", "d"].map((n) => arquivo(`${n}.pdf`, 100)));
    await esperar(() => expect(envios).toHaveLength(3));
    await assentar();
    $<HTMLButtonElement>("#documentos-envios li:last-child [id^='btn-envio-cancelar-']")!.click();
    await assentar();
    expect(linhasDeEnvio()).toHaveLength(3);
    await esperar(() => expect(api.apagados).toHaveLength(1));
  });
});

// ── Erro e tentar de novo ───────────────────────────────────────────────────────────────────────────────────

describe("erro de envio", () => {
  async function comUmErro() {
    await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.falhar();
    await esperar(() => expect(estadosDasLinhas()).toEqual(["erro"]));
    await assentar();
  }

  it("linha em vermelho suave (role alert) com a frase, 'Tentar de novo' e descartar", async () => {
    await comUmErro();
    const linha = linhasDeEnvio()[0]!;
    const caixa = linha.querySelector("[role=alert]")!;
    for (const c of ["bg-[#fdecea]", "border-[#f1c1bb]", "text-[#7a1a12]"]) expect(caixa.className, c).toContain(c);
    expect(texto(caixa)).toContain("Não foi possível enviar. Confira a conexão.");
    expect(texto(caixa)).toContain("Laudo.pdf");
    expect(texto($("[id^='btn-envio-tentar-']"))).toBe("Tentar de novo");
    expect($("[id^='btn-envio-descartar-']")!.getAttribute("aria-label")).toBe("Descartar Laudo.pdf");
    expect($("[id^='btn-envio-tentar-']")!.className).toContain("min-h-11");
  });

  it("anuncia o erro para leitor de tela", async () => {
    await comUmErro();
    expect(texto($("#documentos-anuncio"))).toContain("Não foi possível enviar Laudo.pdf");
  });

  it("'Tentar de novo' descarta o pendente antigo e prepara de novo; no fim a linha vira o documento", async () => {
    await comUmErro();
    const antigo = fila.itensDoProcesso(PROCESSO_ID)[0]!.documentoId!;
    $<HTMLButtonElement>("[id^='btn-envio-tentar-']")!.click();
    await esperar(() => expect(envios).toHaveLength(2));
    await assentar();
    expect(api.apagados).toContain(antigo);
    expect(api.chamadas(/^POST \/api\/processos\/[^/]+\/documentos$/)).toHaveLength(2);
    expect(estadosDasLinhas()).toEqual(["enviando"]);
    envios[1]!.concluir();
    await esperar(() => expect(estadosDasLinhas()).toEqual(["enviado"]));
  });

  it("descartar tira a linha na hora e apaga o pendente", async () => {
    await comUmErro();
    $<HTMLButtonElement>("[id^='btn-envio-descartar-']")!.click();
    await assentar();
    expect(linhasDeEnvio()).toEqual([]);
    await esperar(() => expect(api.apagados).toHaveLength(1));
  });

  it("recusa do servidor no preparo: a mensagem DELE aparece na linha", async () => {
    await abrirBarra();
    api.interceptar((req) =>
      req.metodo === "POST" && /documentos$/.test(req.caminho)
        ? new Response(JSON.stringify({ statusMessage: "Sem permissão para esta operação." }), { status: 403 })
        : undefined,
    );
    escolherArquivos([arquivo("Laudo.pdf", 5000)]);
    await esperar(() => expect(estadosDasLinhas()).toEqual(["erro"]));
    await assentar();
    expect(texto(linhasDeEnvio()[0])).toContain("Sem permissão para esta operação.");
  });
});

// ── Recusados na hora ───────────────────────────────────────────────────────────────────────────────────────

describe("arquivos recusados NA HORA (antes de chamar o servidor)", () => {
  it("aviso vermelho com role alert: 'N arquivos não foram adicionados:' e uma linha por arquivo, com o motivo", async () => {
    await abrirBarra();
    const validos = Array.from({ length: 11 }, (_, i) => arquivo(`Documento ${i + 1}.pdf`, 100));
    escolherArquivos([arquivoComTamanho("setup.exe", 1000), arquivoComTamanho("Vídeo.mp4", 26 * MB, "video/mp4"), arquivoComTamanho("vazio.pdf", 0), ...validos]);
    await assentar();
    const aviso = $("#documentos-aviso-recusa")!;
    expect(aviso.getAttribute("role")).toBe("alert");
    for (const c of ["bg-[#fdecea]", "border-[#f1c1bb]", "text-[#7a1a12]"]) expect(aviso.className, c).toContain(c);
    expect(texto(aviso.querySelector("p"))).toBe("4 arquivos não foram adicionados:");
    expect([...aviso.querySelectorAll("li")].map((l) => texto(l))).toEqual([
      "setup.exe — programas não são aceitos.",
      "Vídeo.mp4 — passa de 25 MB.",
      "vazio.pdf — vazio.",
      "Documento 11.pdf — além de 10 por vez.",
    ]);
  });

  it("os válidos seguem normalmente (10) e o servidor só recebe esses", async () => {
    await abrirBarra();
    const validos = Array.from({ length: 11 }, (_, i) => arquivo(`D${i + 1}.pdf`, 100));
    escolherArquivos([arquivoComTamanho("setup.exe", 1000), ...validos]);
    await esperar(() => expect(api.chamadas(/^POST \/api\/processos\/[^/]+\/documentos$/)).toHaveLength(1));
    const corpo = api.chamadas(/^POST \/api\/processos\/[^/]+\/documentos$/)[0]!.corpo as { arquivos: Array<{ nome: string }> };
    expect(corpo.arquivos).toHaveLength(10);
    expect(corpo.arquivos.some((a) => a.nome === "setup.exe")).toBe(false);
    expect(corpo.arquivos.some((a) => a.nome === "D11.pdf")).toBe(false);
  });

  it("só recusados: nenhuma chamada ao servidor; o aviso fica", async () => {
    await abrirBarra();
    const antes = api.requisicoes.length;
    escolherArquivos([arquivoComTamanho("setup.exe", 1000)]);
    await assentar();
    expect(api.requisicoes.length).toBe(antes);
    expect(texto($("#documentos-aviso-recusa p"))).toBe("1 arquivo não foi adicionado:");
  });

  it("o botão de fechar tira o aviso", async () => {
    await abrirBarra();
    escolherArquivos([arquivoComTamanho("setup.exe", 1000)]);
    await assentar();
    const fechar = $<HTMLButtonElement>("#btn-documentos-fechar-aviso")!;
    expect(fechar.getAttribute("aria-label")).toBe("Fechar aviso");
    expect(fechar.className).toContain("h-11");
    fechar.click();
    await assentar();
    expect($("#documentos-aviso-recusa")).toBeNull();
  });

  it("uma nova escolha SEM recusados limpa o aviso anterior", async () => {
    await abrirBarra();
    escolherArquivos([arquivoComTamanho("setup.exe", 1000)]);
    await assentar();
    expect($("#documentos-aviso-recusa")).not.toBeNull();
    escolherArquivos([arquivo("bom.pdf", 100)]);
    await assentar();
    expect($("#documentos-aviso-recusa")).toBeNull();
  });

  it("anuncia a recusa para leitor de tela", async () => {
    await abrirBarra();
    escolherArquivos([arquivoComTamanho("setup.exe", 1000), arquivoComTamanho("a.msi", 10)]);
    await assentar();
    expect(texto($("#documentos-anuncio"))).toContain("2 arquivos não foram adicionados:");
  });
});

// ── Arrastar e soltar ───────────────────────────────────────────────────────────────────────────────────────

describe("arrastar arquivos para a seção", () => {
  it("por cima da seção: estado 'Solte para anexar' (borda #0b3956, fundo #e9f1f7); ao sair, volta", async () => {
    await abrirBarra();
    const alvo = $("#painel-bloco-documentos")!;
    alvo.dispatchEvent(eventoDeArrasto("dragenter", { arquivos: [arquivo("a.pdf")] }));
    await assentar();
    const sobreposto = $("#documentos-soltar")!;
    expect(texto(sobreposto)).toBe("Solte para anexar");
    expect(sobreposto.className).toContain("border-accent-dark");
    expect(sobreposto.className).toContain("bg-[#e9f1f7]");
    expect(sobreposto.className).toContain("pointer-events-none");
    alvo.dispatchEvent(eventoDeArrasto("dragleave", { arquivos: [arquivo("a.pdf")] }));
    await assentar();
    expect($("#documentos-soltar")).toBeNull();
  });

  it("o dragover dentro da zona aceita (copy) e cancela o evento", async () => {
    await abrirBarra();
    const e = eventoDeArrasto("dragover", { arquivos: [arquivo("a.pdf")] });
    $("#painel-bloco-documentos")!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(e.dataTransfer!.dropEffect).toBe("copy");
  });

  it("soltar na seção: os arquivos entram na fila e o estado de soltar some", async () => {
    await abrirBarra();
    const drop = soltarArquivos($("#painel-bloco-documentos")!, [arquivo("Solto.pdf", 300)]);
    expect(drop.defaultPrevented).toBe(true);
    await esperar(() => expect(envios).toHaveLength(1));
    await assentar();
    expect($("#documentos-soltar")).toBeNull();
    expect(texto(linhasDeEnvio()[0])).toContain("Solto.pdf");
  });

  it("soltar arquivo recusado na seção: mesmo aviso do seletor", async () => {
    await abrirBarra();
    soltarArquivos($("#painel-bloco-documentos")!, [arquivoComTamanho("setup.exe", 10)]);
    await assentar();
    expect(texto($("#documentos-aviso-recusa p"))).toBe("1 arquivo não foi adicionado:");
  });

  it("no estado VAZIO também dá para soltar", async () => {
    await abrirBarra({ docs: [] });
    soltarArquivos($("#documentos-vazio")!, [arquivo("Solto.pdf", 300)]);
    await esperar(() => expect(envios).toHaveLength(1));
  });

  it("TEXTO arrastado para a seção não é tratado nem cancelado", async () => {
    await abrirBarra();
    const alvo = $("#painel-bloco-documentos")!;
    for (const tipo of ["dragenter", "dragover", "drop"] as const) {
      const e = eventoDeArrasto(tipo, { tipos: ["text/plain"] });
      alvo.dispatchEvent(e);
      expect(e.defaultPrevented, tipo).toBe(false);
    }
    await assentar();
    expect($("#documentos-soltar")).toBeNull();
    expect(envios).toHaveLength(0);
  });
});

describe("arrastar arquivo FORA da zona não pode abrir o arquivo e perder a tela", () => {
  it("soltar arquivo no cabeçalho da barra: cancelado, nada anexado", async () => {
    await abrirBarra();
    const drop = soltarArquivos($("#painel-titulo")!, [arquivo("a.pdf")]);
    expect(drop.defaultPrevented).toBe(true);
    await assentar();
    expect(envios).toHaveLength(0);
    expect(linhasDeEnvio()).toEqual([]);
  });

  it("no fundo escuro, ao lado da barra (o overlay inteiro): cancelado", async () => {
    await abrirBarra();
    const drop = soltarArquivos($("#processo-painel-overlay")!, [arquivo("a.pdf")]);
    expect(drop.defaultPrevented).toBe(true);
    const sobre = eventoDeArrasto("dragover", { arquivos: [arquivo("a.pdf")] });
    $("#processo-painel-overlay")!.dispatchEvent(sobre);
    expect(sobre.defaultPrevented).toBe(true);
    expect(sobre.dataTransfer!.dropEffect).toBe("none"); // cursor de "não pode soltar aqui"
  });

  it("em cima de um modal (ConfirmDialog, fora da barra): cancelado também", async () => {
    await abrirBarra({ docs: [documentoFalso({ id: uuid(5), nomeOriginal: "Um.pdf" })] });
    $<HTMLButtonElement>("#btn-documento-apagar-" + uuid(5))!.click();
    await assentar();
    const drop = soltarArquivos($("#confirm-dialog-overlay")!, [arquivo("a.pdf")]);
    expect(drop.defaultPrevented).toBe(true);
    expect(envios).toHaveLength(0);
  });

  it("quem só LÊ: soltar na seção é barrado e nada é anexado; sem estado de soltar", async () => {
    await abrirBarra({ readonly: true, docs: [documentoFalso({ id: uuid(6), nomeOriginal: "Um.pdf" })] });
    const alvo = $("#painel-bloco-documentos")!;
    const entrar = eventoDeArrasto("dragenter", { arquivos: [arquivo("a.pdf")] });
    alvo.dispatchEvent(entrar);
    await assentar();
    expect($("#documentos-soltar")).toBeNull();
    const drop = soltarArquivos(alvo, [arquivo("a.pdf")]);
    expect(drop.defaultPrevented).toBe(true);
    await assentar();
    expect(envios).toHaveLength(0);
    expect(api.chamadas(/^POST /)).toHaveLength(0);
  });

  it("texto arrastado dentro da barra segue livre (a barreira só pega ARQUIVO)", async () => {
    await abrirBarra();
    for (const tipo of ["dragover", "drop"] as const) {
      const e = eventoDeArrasto(tipo, { tipos: ["text/plain"] });
      $("#painel-titulo")!.dispatchEvent(e);
      expect(e.defaultPrevented, tipo).toBe(false);
    }
  });

  it("quando a barra fecha, a barreira sai (a página volta ao normal)", async () => {
    const painel = await abrirBarra();
    painel.desmontar();
    const e = eventoDeArrasto("drop", { arquivos: [arquivo("a.pdf")] });
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});

// ── A fila fora da tela ─────────────────────────────────────────────────────────────────────────────────────

describe("o envio NÃO morre quando a barra fecha", () => {
  it("fechar a barra no meio do envio: o envio continua; ao reabrir a linha está lá, e ao terminar o documento aparece", async () => {
    const painel = await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    envios[0]!.progredir(2500);
    painel.desmontar();
    expect(envios[0]!.cancelado).toBe(false);
    expect(envios[0]!.pedido.sinal?.aborted).toBe(false);
    expect(api.apagados).toEqual([]);

    montarPainel();
    await assentar();
    expect(linhasDeEnvio()).toHaveLength(1);
    expect(texto(linhasDeEnvio()[0])).toContain("Enviando… 50%");
    envios[0]!.concluir();
    await esperar(() => expect(estadosDasLinhas()).toEqual(["enviado"]));
    await esperar(() => expect(api.documentos.get(PROCESSO_ID)!.map((d) => d.nomeOriginal)).toContain("Laudo.pdf"));
  });

  it("termina mesmo com a barra fechada: o documento confirmado está no servidor", async () => {
    const painel = await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    painel.desmontar();
    envios[0]!.concluir();
    await esperar(() => expect(api.chamadas(/confirmar/)).toHaveLength(1));
    expect(api.documentos.get(PROCESSO_ID)!.map((d) => d.nomeOriginal)).toContain("Laudo.pdf");
  });

  it("a barra de OUTRO processo não mostra as linhas deste", async () => {
    await abrirBarra();
    escolherArquivos([arquivo("Laudo.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    limparPaineis();
    api.semear(OUTRO, []);
    montarPainel({ processo: { ...(await import("./helpers/painelDocumentos")).processoDeTeste(), id: OUTRO } });
    await assentar();
    expect(linhasDeEnvio()).toEqual([]);
    expect(fila.itensDoProcesso(PROCESSO_ID)).toHaveLength(1);
  });

  describe("aviso antes de fechar a aba (beforeunload)", () => {
    const fechar = () => {
      const e = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };

    it("com envio andando: pede confirmação, mesmo com a barra fechada", async () => {
      const painel = await abrirBarra();
      expect(fechar()).toBe(false);
      escolherArquivos([arquivo("Laudo.pdf", 5000)]);
      await esperar(() => expect(envios).toHaveLength(1));
      expect(fechar()).toBe(true);
      painel.desmontar();
      expect(fechar()).toBe(true);
    });

    it("sem envio em andamento: não pede", async () => {
      await abrirBarra();
      escolherArquivos([arquivo("Laudo.pdf", 5000)]);
      await esperar(() => expect(envios).toHaveLength(1));
      envios[0]!.concluir();
      await esperar(() => expect(estadosDasLinhas()).toEqual(["enviado"]));
      expect(fechar()).toBe(false);
    });
  });
});

// ── Excluir o processo pela barra ───────────────────────────────────────────────────────────────────────────

describe("excluir o PROCESSO pela barra", () => {
  const FRASE_ORIGINAL = "Excluir o processo de Maria Aparecida? Essa ação não pode ser desfeita.";
  const abrirConfirmacao = async () => {
    $<HTMLButtonElement>("#btn-painel-excluir")!.click();
    await assentar();
    return texto($("#confirm-dialog-message"));
  };
  const docs = (n: number) => Array.from({ length: n }, (_, i) => documentoFalso({ id: uuid(100 + i), nomeOriginal: `D${i}.pdf` }));

  it("com documentos: a frase atual continua e ACRESCENTA 'Os N documentos anexados também serão apagados de vez, sem como recuperar.'", async () => {
    await abrirBarra({ docs: docs(4) });
    expect(await abrirConfirmacao()).toBe(`${FRASE_ORIGINAL} Os 4 documentos anexados também serão apagados de vez, sem como recuperar.`);
  });

  it("com 1 documento: no singular", async () => {
    await abrirBarra({ docs: docs(1) });
    expect(await abrirConfirmacao()).toBe(`${FRASE_ORIGINAL} O documento anexado também será apagado de vez, sem como recuperar.`);
  });

  it("sem documentos: só a frase de sempre", async () => {
    await abrirBarra({ docs: [] });
    expect(await abrirConfirmacao()).toBe(FRASE_ORIGINAL);
  });

  it("sem saber quantos (a lista ainda carregando ou com erro): só a frase de sempre", async () => {
    api.interceptar((req) => (req.metodo === "GET" && /documentos$/.test(req.caminho) ? new Promise<Response>(() => undefined) : undefined));
    montarPainel();
    await assentar();
    expect(await abrirConfirmacao()).toBe(FRASE_ORIGINAL);
  });

  it("o diálogo mantém o resto: título, botões e variante danger", async () => {
    await abrirBarra({ docs: docs(2) });
    await abrirConfirmacao();
    expect(texto($("#confirm-dialog-title"))).toBe("Excluir processo");
    expect(texto($("#btn-confirm-dialog-confirm"))).toBe("Sim, excluir");
    expect($("#btn-confirm-dialog-confirm")!.className).toContain("bg-danger");
  });

  it("confirmar: pede a exclusão e CANCELA os envios que ainda andam para esse processo (nada de arquivo órfão)", async () => {
    const painel = await abrirBarra({ docs: docs(2) });
    escolherArquivos([arquivo("Em andamento.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    await abrirConfirmacao();
    $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.click();
    await assentar();
    expect(painel.eventos.delete).toEqual([PROCESSO_ID]);
    expect(envios[0]!.cancelado).toBe(true);
    expect(fila.itensDoProcesso(PROCESSO_ID)).toEqual([]);
  });

  it("cancelar a confirmação não mexe em nenhum envio", async () => {
    const painel = await abrirBarra({ docs: docs(2) });
    escolherArquivos([arquivo("Em andamento.pdf", 5000)]);
    await esperar(() => expect(envios).toHaveLength(1));
    await abrirConfirmacao();
    $<HTMLButtonElement>("#btn-confirm-dialog-cancel")!.click();
    await assentar();
    expect(painel.eventos.delete).toEqual([]);
    expect(envios[0]!.cancelado).toBe(false);
  });
});

// ── Foco e teclado ──────────────────────────────────────────────────────────────────────────────────────────

describe("foco: a armadilha de Tab ignora o seletor de arquivos escondido", () => {
  it("focaveis() da barra não inclui o <input type=file> e inclui o botão Anexar", async () => {
    await abrirBarra({ docs: [documentoFalso({ id: uuid(7), nomeOriginal: "Um.pdf" })] });
    const lista = focaveis($("[data-testid=processo-painel]")!);
    expect(lista.some((el) => el.id === "input-documentos-arquivos")).toBe(false);
    expect(lista.some((el) => el.id === "btn-documentos-anexar")).toBe(true);
    expect(lista.some((el) => el.matches("input[type=file]"))).toBe(false);
  });

  it("um input file que seja o ÚLTIMO elemento não vira o 'último focável' (o Tab não tenta parar nele)", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = '<button id="a">a</button><button id="b">b</button><input id="f" type="file" multiple>';
    document.body.appendChild(raiz);
    expect(focaveis(raiz).map((e) => e.id)).toEqual(["a", "b"]);
    raiz.remove();
  });

  it("elementos com o atributo hidden também ficam de fora", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = '<button id="a">a</button><button id="h" hidden>h</button><input id="t" type="text" hidden>';
    document.body.appendChild(raiz);
    expect(focaveis(raiz).map((e) => e.id)).toEqual(["a"]);
    raiz.remove();
  });

  it("Tab no último focável da barra volta ao primeiro (o seletor escondido não atrapalha)", async () => {
    await abrirBarra({ docs: [documentoFalso({ id: uuid(8), nomeOriginal: "Um.pdf" })] });
    const aside = $("[data-testid=processo-painel]")!;
    const todos = focaveis(aside);
    todos[todos.length - 1]!.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(todos[0]);
  });

  it("Esc fecha a barra quando não há modal por cima", async () => {
    const painel = await abrirBarra();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(painel.eventos.close).toBe(1);
  });
});
