import { describe, expect, it } from "vitest";
import {
  abreNoNavegador,
  DOCUMENTOS_BUCKET,
  EXTENSOES_BLOQUEADAS,
  extensaoBloqueada,
  extensaoDoNome,
  idDeDocumentoValido,
  idDeProcessoValido,
  LIMITE_NOME_NO_CAMINHO,
  MAXIMO_DOCUMENTOS_POR_ENVIO,
  montarCaminhoDocumento,
  nomeParaCaminho,
  normalizarNomeDocumento,
  tamanhoDeDocumentoValido,
  TAMANHO_MAXIMO_DOCUMENTO_BYTES,
  TAMANHO_MAXIMO_NOME_DOCUMENTO,
  tipoInformado,
  validarArquivoDeDocumento,
  validarNomeDocumento,
  validarPedidoDeEnvio,
} from "../../shared/utils/processoDocumentos";

const UUID = "123e4567-e89b-42d3-a456-426614174000";
const PROCESSO = "proc_123e4567-e89b-42d3-a456-426614174111";

// As listas da decisão da Cris, escritas à mão aqui (NÃO lidas da constante): tirar uma extensão de EXTENSOES_BLOQUEADAS tem de quebrar teste.
const ANTIGAS = ["exe", "msi", "bat", "scr", "ps1", "vbs", "js"];
const NOVAS = [
  "cmd", "com", "jar", "hta", "vbe", "jse", "wsf", "wsh", "dll", "cpl", "msc", "pif",
  "msp", "mst", "lnk", "url", "scf", "reg", "inf", "sh", "apk", "appx", "msix",
];
// Liberadas de propósito: imagens de disco e macros do Office (decisão da Cris); HTML, SVG e XML são aceitos (só baixam); documentos comuns e .zip.
const LIBERADAS = ["iso", "img", "vhd", "docm", "xlsm", "pptm", "html", "svg", "xml", "pdf", "zip"];

describe("limites e constantes (decisões da Cris)", () => {
  it("25 MB = 26214400 bytes, 10 por vez, 255 caracteres, bucket processos-documentos", () => {
    expect(TAMANHO_MAXIMO_DOCUMENTO_BYTES).toBe(26_214_400);
    expect(TAMANHO_MAXIMO_DOCUMENTO_BYTES).toBe(25 * 1024 * 1024);
    expect(MAXIMO_DOCUMENTOS_POR_ENVIO).toBe(10);
    expect(TAMANHO_MAXIMO_NOME_DOCUMENTO).toBe(255);
    expect(DOCUMENTOS_BUCKET).toBe("processos-documentos");
  });

  it("as extensões bloqueadas são exatamente estas 30 (as 7 antigas + as 23 da decisão de 01/12), numa lista só", () => {
    expect([...EXTENSOES_BLOQUEADAS].sort()).toEqual([...ANTIGAS, ...NOVAS].sort());
    expect(ANTIGAS).toHaveLength(7);
    expect(NOVAS).toHaveLength(23);
    expect(EXTENSOES_BLOQUEADAS).toHaveLength(30);
  });

  it("não há duplicata na constante, e todas estão em minúsculas e sem ponto", () => {
    expect(new Set(EXTENSOES_BLOQUEADAS).size).toBe(EXTENSOES_BLOQUEADAS.length);
    for (const ext of EXTENSOES_BLOQUEADAS) expect(ext, ext).toMatch(/^[a-z0-9]+$/);
  });

  it("nenhuma das liberadas de propósito está na lista", () => {
    for (const ext of LIBERADAS) expect(EXTENSOES_BLOQUEADAS, ext).not.toContain(ext);
  });
});

describe("normalizarNomeDocumento", () => {
  it.each([
    ["laudo.pdf", "laudo.pdf"],
    ["a/b/c.pdf", "c.pdf"],
    ["a\\b\\c.pdf", "c.pdf"],
    ["C:\\Users\\cris\\Documentos\\laudo final.pdf", "laudo final.pdf"],
    ["../../etc/passwd", "passwd"],
    ["..\\..\\boot.ini", "boot.ini"],
    ["a/../b.pdf", "b.pdf"],
    ["  laudo.pdf", "laudo.pdf"],
    ["laudo.pdf   ", "laudo.pdf"],
    ["laudo.pdf.", "laudo.pdf"],
    ["laudo.pdf. . .", "laudo.pdf"],
    ["laudo.pdf\u00A0", "laudo.pdf"],
  ])("%j → %j", (entrada, esperado) => {
    expect(normalizarNomeDocumento(entrada)).toBe(esperado);
  });

  it.each([[""], ["."], ["..."], ["   "], ["/"], ["\\"], ["../"], ["..\\"], ["a/"], ["a/b/"], [". . ."], ["\u0000\u0007"], ["\u202E\u202D"]])(
    "%j vira nome vazio",
    (entrada) => {
      expect(normalizarNomeDocumento(entrada)).toBe("");
    },
  );

  it("tira caracteres de controle, de inversão de texto (bidi), de largura zero e substitutos soltos", () => {
    expect(normalizarNomeDocumento("la\u0000u\u0007do.pdf")).toBe("laudo.pdf");
    expect(normalizarNomeDocumento("la\u007Fu\u0085do.pdf")).toBe("laudo.pdf");
    expect(normalizarNomeDocumento("foto\u202Egpj.exe")).toBe("fotogpj.exe");
    expect(normalizarNomeDocumento("\u202Elaudo\u202C.pdf\u2066\u2069")).toBe("laudo.pdf");
    expect(normalizarNomeDocumento("a\u200Eb\u200Fc\u061C.pdf")).toBe("abc.pdf");
    expect(normalizarNomeDocumento("a\u200B\u200C\u2060\uFEFF\u00ADb.pdf")).toBe("ab.pdf");
    expect(normalizarNomeDocumento("a\u2028b\u2029c.pdf")).toBe("abc.pdf");
    expect(normalizarNomeDocumento("a\uD800.pdf")).toBe("a.pdf");
    expect(normalizarNomeDocumento("a\uDFFF.pdf")).toBe("a.pdf");
    expect(() => encodeURIComponent(normalizarNomeDocumento("a\uD800b\uDC00.pdf"))).not.toThrow();
  });

  it("mantém Unicode comum (acentos, CJK, emoji) e unifica a composição (NFC)", () => {
    expect(normalizarNomeDocumento("Relatório_ação.pdf")).toBe("Relatório_ação.pdf");
    expect(normalizarNomeDocumento("報告書.pdf")).toBe("報告書.pdf");
    expect(normalizarNomeDocumento("foto 😀.png")).toBe("foto 😀.png");
    expect(normalizarNomeDocumento("Relato\u0301rio.pdf")).toBe("Relatório.pdf");
    expect(normalizarNomeDocumento("Relato\u0301rio.pdf")).toBe(normalizarNomeDocumento("Relatório.pdf"));
  });
});

describe("extensaoDoNome / extensaoBloqueada", () => {
  it.each([
    ["a.pdf", "pdf"],
    ["a.PDF", "pdf"],
    ["a.tar.gz", "gz"],
    ["a.pdf.exe", "exe"],
    ["a.PDF.Exe", "exe"],
    [".exe", "exe"],
    [".gitignore", "gitignore"],
    ["sem extensao", ""],
    ["termina.", ""],
    ["", ""],
  ])("extensão de %j = %j", (nome, esperado) => {
    expect(extensaoDoNome(nome)).toBe(esperado);
  });

  describe.each([
    ["antiga", ANTIGAS],
    ["nova", NOVAS],
  ])("extensão %s", (_grupo, extensoes) => {
    it.each(extensoes.map((e) => [e]))("a extensão .%s é bloqueada, em qualquer caixa e como última parte", (ext) => {
      expect(extensaoBloqueada(`programa.${ext}`)).toBe(true);
      expect(extensaoBloqueada(`programa.${ext.toUpperCase()}`)).toBe(true);
      expect(extensaoBloqueada(`programa.${ext[0]!.toUpperCase()}${ext.slice(1)}`)).toBe(true);
      expect(extensaoBloqueada(`.${ext}`)).toBe(true); // o nome que é só a extensão
      expect(extensaoBloqueada(`.${ext.toUpperCase()}`)).toBe(true);
      expect(extensaoBloqueada(`a.pdf.${ext.toUpperCase()}`)).toBe(true); // "a.pdf.EXE": vale a ÚLTIMA parte
      expect(extensaoBloqueada(`a.PDF.${ext[0]!.toUpperCase()}${ext.slice(1)}`)).toBe(true);
    });

    it.each(extensoes.map((e) => [e]))("o pedido com .%s é recusado como 'bloqueado', dizendo o arquivo e a extensão", (ext) => {
      for (const nome of [`Meu arquivo.${ext.toUpperCase()}`, `a.pdf.${ext}`, `.${ext}`, `pasta\\a.${ext}. `]) {
        const r = validarNomeDocumento(nome);
        expect(r, nome).toMatchObject({ ok: false, motivo: "bloqueado" });
        if (!r.ok) {
          expect(r.mensagem).toContain(`.${ext}`);
          expect(r.mensagem).toContain("bloqueados");
        }
      }
      const pedido = validarPedidoDeEnvio({ arquivos: [{ nome: "ok.pdf", tamanho: 1 }, { nome: `atalho.${ext}`, tamanho: 1 }] });
      expect(pedido).toMatchObject({ ok: false, motivo: "bloqueado", indice: 1, arquivo: `atalho.${ext}` });
    });
  });

  it.each(LIBERADAS.map((e) => [e]))("a extensão .%s NÃO é bloqueada (nem em maiúsculas, nem no fim de outro nome)", (ext) => {
    for (const nome of [`a.${ext}`, `a.${ext.toUpperCase()}`, `.${ext}`, `a.exe.${ext}`, `a.${ext}.${ext}`]) {
      expect(extensaoBloqueada(nome), nome).toBe(false);
      expect(validarNomeDocumento(nome), nome).toMatchObject({ ok: true });
    }
    expect(validarPedidoDeEnvio({ arquivos: [{ nome: `a.${ext}`, tamanho: 1 }] })).toMatchObject({ ok: true });
  });

  it("só bloqueia a extensão inteira e a ÚLTIMA parte", () => {
    for (const nome of ["a.jsx", "a.json", "a.exe.pdf", "a.js.pdf", "a.lnk.pdf", "a.msixbundle", "a.bats", "a.shx", "a.urls", "a.regx", "a.informe", "exe", "js", "lnk", "sh", "a.ps", "a.vb", "a.pdf"]) {
      expect(extensaoBloqueada(nome), nome).toBe(false);
    }
  });
});

describe("validarNomeDocumento", () => {
  it("aceita um nome comum e devolve o nome normalizado", () => {
    expect(validarNomeDocumento("  Laudo médico.PDF.  ")).toEqual({ ok: true, nome: "Laudo médico.PDF" });
    expect(validarNomeDocumento("sem extensão")).toEqual({ ok: true, nome: "sem extensão" });
  });

  it.each([[undefined], [null], [5], [{}], [[]], [""], ["   "], ["..."], ["../"], ["a/"], ["\\"], ["\u202E"]])("%j: nome inválido", (entrada) => {
    expect(validarNomeDocumento(entrada)).toMatchObject({ ok: false, motivo: "nome" });
  });

  it("255 caracteres passa; 256, não (conta caracteres, não unidades UTF-16)", () => {
    const com255 = `${"a".repeat(251)}.pdf`;
    expect(com255).toHaveLength(255);
    expect(validarNomeDocumento(com255)).toEqual({ ok: true, nome: com255 });
    expect(validarNomeDocumento(`${"a".repeat(252)}.pdf`)).toMatchObject({ ok: false, motivo: "nome_longo" });

    const emoji255 = "😀".repeat(255);
    expect(emoji255.length).toBe(510);
    expect(validarNomeDocumento(emoji255)).toMatchObject({ ok: true });
    expect(validarNomeDocumento("😀".repeat(256))).toMatchObject({ ok: false, motivo: "nome_longo" });
  });

  it("o tamanho é do nome já normalizado (sem o caminho e sem o que foi removido)", () => {
    const longoNoCaminho = `${"pasta/".repeat(100)}laudo.pdf`;
    expect(validarNomeDocumento(longoNoCaminho)).toEqual({ ok: true, nome: "laudo.pdf" });
    expect(validarNomeDocumento(`${"a".repeat(251)}.pdf${"\u200B".repeat(50)}`)).toMatchObject({ ok: true });
  });

  it.each([
    ["virus.exe"],
    ["VIRUS.EXE"],
    ["a.pdf.exe"],
    ["a.PDF.Exe"],
    ["setup.msi"],
    ["a.bat"],
    ["a.scr"],
    ["a.ps1"],
    ["a.vbs"],
    ["a.js"],
    [".exe"],
    ["a.exe "],
    ["a.exe."],
    ["a.exe. . "],
    ["a.ex\u200Be"],
    ["gpj.\u202Eexe"],
    ["pasta/a.exe"],
    ["..\\..\\a.exe"],
    ["a.exe\u0000"],
    ["a.\u0000exe"],
  ])("bloqueia %j", (entrada) => {
    expect(validarNomeDocumento(entrada)).toMatchObject({ ok: false, motivo: "bloqueado" });
  });

  it("a mensagem do bloqueio diz QUAL arquivo e qual extensão", () => {
    const r = validarNomeDocumento("Meu Programa.EXE");
    expect(r).toMatchObject({ ok: false, motivo: "bloqueado", nome: "Meu Programa.EXE" });
    if (!r.ok) {
      expect(r.mensagem).toContain('"Meu Programa.EXE"');
      expect(r.mensagem).toContain(".exe");
    }
  });

  it("o texto da recusa: 'podem executar programas ou alterar o computador e estão bloqueados' (vale para atalhos e registro também)", () => {
    for (const nome of ["a.exe", "atalho.lnk", "chave.reg", "pagina.url", "instalar.sh"]) {
      const r = validarNomeDocumento(nome);
      expect(r.ok, nome).toBe(false);
      if (!r.ok) {
        expect(r.mensagem, nome).toBe(`O arquivo "${nome}" não pode ser enviado: arquivos .${nome.split(".").pop()} podem executar programas ou alterar o computador e estão bloqueados.`);
        expect(r.mensagem, nome).not.toContain("são programas");
      }
    }
  });

  it("a mensagem não carrega um nome gigante inteiro", () => {
    const r = validarNomeDocumento(`${"a".repeat(300)}.pdf`);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.mensagem.length).toBeLessThan(200);
  });
});

describe("tamanhoDeDocumentoValido", () => {
  it.each([[1], [2], [1024], [TAMANHO_MAXIMO_DOCUMENTO_BYTES]])("%j é válido", (n) => {
    expect(tamanhoDeDocumentoValido(n)).toBe(true);
  });
  it.each([[0], [-1], [1.5], [NaN], [Infinity], [TAMANHO_MAXIMO_DOCUMENTO_BYTES + 1], [26_214_401], ["10"], [null], [undefined], [{}], [true]])(
    "%j é inválido",
    (n) => {
      expect(tamanhoDeDocumentoValido(n)).toBe(false);
    },
  );
});

describe("tipoInformado", () => {
  it("aceita só tipo/subtipo (em minúsculas); o resto vira null", () => {
    expect(tipoInformado("application/pdf")).toBe("application/pdf");
    expect(tipoInformado(" IMAGE/PNG ")).toBe("image/png");
    expect(tipoInformado("application/vnd.ms-excel")).toBe("application/vnd.ms-excel");
    for (const ruim of ["", "pdf", "image/png; charset=x", "a/b/c", "image/png, text/html", 5, null, undefined, "x".repeat(300)]) {
      expect(tipoInformado(ruim), String(ruim)).toBeNull();
    }
  });
});

describe("validarPedidoDeEnvio", () => {
  const arquivo = (nome: string, tamanho = 100) => ({ nome, tamanho, tipo: "application/pdf" });

  it("aceita de 1 a 10 arquivos e devolve nome normalizado, tamanho e tipo", () => {
    const um = validarPedidoDeEnvio({ arquivos: [{ nome: " laudo.pdf. ", tamanho: 10, tipo: "application/pdf" }] });
    expect(um).toEqual({ ok: true, arquivos: [{ nome: "laudo.pdf", tamanho: 10, tipo: "application/pdf" }] });
    const dez = validarPedidoDeEnvio({ arquivos: Array.from({ length: 10 }, (_, i) => arquivo(`a${i}.pdf`)) });
    expect(dez.ok && dez.arquivos).toHaveLength(10);
  });

  it("o tipo é opcional (null se ausente ou fora do formato)", () => {
    const r = validarPedidoDeEnvio({ arquivos: [{ nome: "a.pdf", tamanho: 1 }, { nome: "b.pdf", tamanho: 1, tipo: "lixo" }] });
    expect(r).toEqual({ ok: true, arquivos: [{ nome: "a.pdf", tamanho: 1, tipo: null }, { nome: "b.pdf", tamanho: 1, tipo: null }] });
  });

  it("recusa 0 e 11 arquivos", () => {
    expect(validarPedidoDeEnvio({ arquivos: [] })).toMatchObject({ ok: false, motivo: "quantidade" });
    expect(validarPedidoDeEnvio({ arquivos: Array.from({ length: 11 }, (_, i) => arquivo(`a${i}.pdf`)) })).toMatchObject({ ok: false, motivo: "quantidade" });
  });

  it.each([[null], [undefined], ["x"], [5], [{}], [{ arquivos: "a.pdf" }], [{ arquivos: {} }], [[]]])("recusa o corpo %j", (corpo) => {
    expect(validarPedidoDeEnvio(corpo)).toMatchObject({ ok: false, motivo: "pedido" });
  });

  it("recusa item que não é objeto", () => {
    expect(validarPedidoDeEnvio({ arquivos: [arquivo("a.pdf"), null] })).toMatchObject({ ok: false, motivo: "pedido", indice: 1 });
    expect(validarPedidoDeEnvio({ arquivos: ["a.pdf"] })).toMatchObject({ ok: false, motivo: "pedido", indice: 0 });
  });

  it("um programa no meio recusa o pedido INTEIRO e diz qual arquivo (posição e nome)", () => {
    const r = validarPedidoDeEnvio({ arquivos: [arquivo("a.pdf"), arquivo("b.pdf"), arquivo("instalador.EXE"), arquivo("d.pdf")] });
    expect(r).toMatchObject({ ok: false, motivo: "bloqueado", indice: 2, arquivo: "instalador.EXE" });
    if (!r.ok) expect(r.mensagem).toContain("instalador.EXE");
  });

  it("recusa tamanho 0, 26214401, fracionário e texto, dizendo qual arquivo", () => {
    for (const tamanho of [0, 26_214_401, 1.5, "10", undefined, -5]) {
      const r = validarPedidoDeEnvio({ arquivos: [arquivo("a.pdf"), { nome: "grande.pdf", tamanho }] });
      expect(r, String(tamanho)).toMatchObject({ ok: false, motivo: "tamanho", indice: 1, arquivo: "grande.pdf" });
    }
    expect(validarPedidoDeEnvio({ arquivos: [arquivo("a.pdf", 26_214_400)] })).toMatchObject({ ok: true });
  });

  it("recusa nome vazio e nome de 256 caracteres", () => {
    expect(validarPedidoDeEnvio({ arquivos: [{ nome: "...", tamanho: 1 }] })).toMatchObject({ ok: false, motivo: "nome", indice: 0 });
    expect(validarPedidoDeEnvio({ arquivos: [{ tamanho: 1 }] })).toMatchObject({ ok: false, motivo: "nome", indice: 0 });
    expect(validarPedidoDeEnvio({ arquivos: [{ nome: `${"a".repeat(252)}.pdf`, tamanho: 1 }] })).toMatchObject({ ok: false, motivo: "nome_longo", indice: 0 });
  });
});

describe("abreNoNavegador: a extensão E o tipo guardado formam um par da lista", () => {
  it.each([
    ["laudo.pdf", "application/pdf"],
    ["LAUDO.PDF", "application/pdf"],
    ["foto.png", "image/png"],
    ["foto.jpg", "image/jpeg"],
    ["foto.JPEG", "image/jpeg"],
    ["foto.webp", "image/webp"],
    ["foto.gif", "image/gif"],
    ["laudo.pdf", " Application/PDF "],
    ["a.html.pdf", "application/pdf"],
  ])("%j com %j abre", (nome, tipo) => {
    expect(abreNoNavegador(nome, tipo)).toBe(true);
  });

  it.each([
    ["pagina.html", "text/html"],
    ["pagina.html", "application/pdf"],
    ["pagina.htm", "text/html"],
    ["desenho.svg", "image/svg+xml"],
    ["desenho.svg", "image/png"],
    ["dados.xml", "application/xml"],
    ["dados.xml", "text/xml"],
    ["texto.txt", "text/plain"],
    ["planilha.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["a.pdf.html", "application/pdf"],
    ["sem-extensao", "application/pdf"],
    ["laudo.pdf", "text/html"],
    ["laudo.pdf", "image/png"],
    ["foto.png", "image/jpeg"],
    ["foto.jpg", "image/png"],
    ["laudo.pdf", "application/octet-stream"],
    ["laudo.pdf", null],
    ["laudo.pdf", undefined],
    ["laudo.pdf", ""],
    ["laudo.pdf", "application/pdf; charset=utf-8"],
    ["foto.png", "image/png;, image/svg+xml"],
    ["foto.png", "image/png, text/html"],
    ["foto.png", "text/html;image/png"],
    ["constructor", "image/png"],
    ["__proto__", "image/png"],
  ])("%j com %j NÃO abre (baixa)", (nome, tipo) => {
    expect(abreNoNavegador(nome, tipo)).toBe(false);
  });
});

describe("nomeParaCaminho / montarCaminhoDocumento", () => {
  const SO_ASCII = /^[A-Za-z0-9._-]+$/;

  it.each([
    ["laudo.pdf", "laudo.pdf"],
    ["Relatório de Ação (final) #2.PDF", "Relatorio_de_Acao_final_2.PDF"],
    ["a  b   c.png", "a_b_c.png"],
    ["報告書.pdf", "arquivo.pdf"],
    ["😀.png", "arquivo.png"],
    ["sem extensao", "sem_extensao"],
    ["a..b...c.pdf", "a.b.c.pdf"],
    ["___a___.pdf", "a.pdf"],
    [".gitignore", "arquivo.gitignore"],
    ["a-b_c.1.pdf", "a-b_c.1.pdf"],
    ["Ünï cödé.JPG", "Uni_code.JPG"],
  ])("%j → %j", (nome, esperado) => {
    expect(nomeParaCaminho(nome)).toBe(esperado);
  });

  it("limita a 80 caracteres e mantém a extensão", () => {
    const r = nomeParaCaminho(`${"a".repeat(300)}.pdf`);
    expect(r).toHaveLength(LIMITE_NOME_NO_CAMINHO);
    expect(r.endsWith(".pdf")).toBe(true);
    expect(r).toMatch(SO_ASCII);
  });

  it("uma 'extensão' gigante não estoura o limite", () => {
    const r = nomeParaCaminho(`a.${"x".repeat(300)}`);
    expect(r.length).toBeLessThanOrEqual(LIMITE_NOME_NO_CAMINHO);
    expect(r).toMatch(SO_ASCII);
  });

  it("nunca vazio, sempre ASCII seguro, sem '..' e sem barra, para qualquer entrada", () => {
    const entradas = ["", ".", "..", "...", "///", "\\\\", "../../etc/passwd", "a/b", "%2e%2e", "a b\tc", "\u0000", "é", "---", "___", ".pdf", "a.", "a\u202Eb.exe", "con.txt", "x".repeat(500)];
    for (const entrada of entradas) {
      const r = nomeParaCaminho(entrada);
      expect(r.length, JSON.stringify(entrada)).toBeGreaterThan(0);
      expect(r.length, JSON.stringify(entrada)).toBeLessThanOrEqual(LIMITE_NOME_NO_CAMINHO);
      expect(r, JSON.stringify(entrada)).toMatch(SO_ASCII);
      expect(r, JSON.stringify(entrada)).not.toContain("..");
      expect(r.startsWith("."), JSON.stringify(entrada)).toBe(false);
    }
  });

  it("monta processos/<processo_id>/<uuid>-<nome>", () => {
    expect(montarCaminhoDocumento(PROCESSO, UUID, "Relatório final.pdf")).toBe(`processos/${PROCESSO}/${UUID}-Relatorio_final.pdf`);
    expect(montarCaminhoDocumento("abc_DEF-1", UUID, "a.pdf")).toBe(`processos/abc_DEF-1/${UUID}-a.pdf`);
  });

  it("o caminho tem no máximo 'processos/' + id + '/' + uuid + '-' + 80 e só caracteres seguros", () => {
    const caminho = montarCaminhoDocumento(PROCESSO, UUID, `${"é".repeat(400)}.pdf`);
    expect(caminho).toMatch(/^processos\/[A-Za-z0-9_-]+\/[0-9a-f-]{36}-[A-Za-z0-9._-]+$/);
    expect(caminho.length).toBeLessThanOrEqual(`processos/${PROCESSO}/${UUID}-`.length + LIMITE_NOME_NO_CAMINHO);
  });

  it("nada de '../' no caminho, mesmo com um nome malicioso", () => {
    const caminho = montarCaminhoDocumento(PROCESSO, UUID, "../../outro/processo/x.pdf");
    expect(caminho).not.toContain("..");
    expect(caminho.split("/")).toHaveLength(3);
  });

  it.each([[""], ["a b"], ["a/b"], ["../x"], ["a.b"], ["é"], ["a\n"], ["proc_1/../proc_2"]])("recusa o id de processo %j", (id) => {
    expect(() => montarCaminhoDocumento(id, UUID, "a.pdf")).toThrow();
  });

  it.each([[""], ["não-é-uuid"], ["../../x"], [`${UUID}x`], ["123e4567e89b42d3a456426614174000"]])("recusa o uuid %j", (uuid) => {
    expect(() => montarCaminhoDocumento(PROCESSO, uuid, "a.pdf")).toThrow();
  });
});

describe("idDeProcessoValido / idDeDocumentoValido", () => {
  it.each([[PROCESSO], ["abc"], ["abc_DEF-1"], ["proc_1735999999999_ab12cd"], ["0"]])("%j é um id de processo válido", (id) => {
    expect(idDeProcessoValido(id)).toBe(true);
  });
  it.each([[""], [" "], ["a b"], ["a/b"], ["../x"], ["a.b"], ["a%2fb"], ["é"], ["a\n"], ["a\u0000"], [5], [null], [undefined], [{}]])("%j NÃO é", (id) => {
    expect(idDeProcessoValido(id)).toBe(false);
  });

  it("uuid de documento", () => {
    expect(idDeDocumentoValido(UUID)).toBe(true);
    expect(idDeDocumentoValido(UUID.toUpperCase())).toBe(true);
    for (const ruim of ["", "x", `${UUID}0`, `${UUID}\n`, "../", 5, null, undefined]) expect(idDeDocumentoValido(ruim), String(ruim)).toBe(false);
  });
});

describe("validarArquivoDeDocumento: UM arquivo pelas mesmas regras (a tela recusa na hora)", () => {
  it("aceita nome e tamanho válidos e devolve o nome normalizado", () => {
    expect(validarArquivoDeDocumento({ nome: "  pasta/Laudo final.PDF. ", tamanho: 1234 })).toEqual({ ok: true, nome: "Laudo final.PDF", tamanho: 1234 });
  });

  it("1 byte e 25 MB exatos passam", () => {
    expect(validarArquivoDeDocumento({ nome: "a.pdf", tamanho: 1 })).toMatchObject({ ok: true });
    expect(validarArquivoDeDocumento({ nome: "a.pdf", tamanho: TAMANHO_MAXIMO_DOCUMENTO_BYTES })).toMatchObject({ ok: true });
  });

  it("vazio (0 bytes) e acima de 25 MB têm motivo próprio, para a tela explicar", () => {
    const vazio = validarArquivoDeDocumento({ nome: "vazio.pdf", tamanho: 0 });
    expect(vazio).toMatchObject({ ok: false, motivo: "vazio", nome: "vazio.pdf" });
    const grande = validarArquivoDeDocumento({ nome: "Vídeo.mp4", tamanho: TAMANHO_MAXIMO_DOCUMENTO_BYTES + 1 });
    expect(grande).toMatchObject({ ok: false, motivo: "grande", nome: "Vídeo.mp4" });
    if (!grande.ok) expect(grande.mensagem).toBe('O arquivo "Vídeo.mp4" passa de 25 MB.');
    if (!vazio.ok) expect(vazio.mensagem).toBe('O arquivo "vazio.pdf" está vazio.');
  });

  it.each([[1.5], [-1], [NaN], [Infinity], ["10"], [null], [undefined], [{}]])("tamanho %j = 'tamanho' (inválido)", (tamanho) => {
    expect(validarArquivoDeDocumento({ nome: "a.pdf", tamanho })).toMatchObject({ ok: false, motivo: expect.stringMatching(/^(tamanho|grande)$/) });
  });

  it.each([[1.5], [-1], [NaN], ["10"], [null], [undefined]])("tamanho %j NÃO é aceito", (tamanho) => {
    expect(validarArquivoDeDocumento({ nome: "a.pdf", tamanho }).ok).toBe(false);
  });

  it("programa bloqueado e nome inválido são recusados ANTES de olhar o tamanho, com o motivo do nome", () => {
    expect(validarArquivoDeDocumento({ nome: "setup.exe", tamanho: 0 })).toMatchObject({ ok: false, motivo: "bloqueado" });
    expect(validarArquivoDeDocumento({ nome: "...", tamanho: 10 })).toMatchObject({ ok: false, motivo: "nome" });
    expect(validarArquivoDeDocumento({ nome: `${"a".repeat(252)}.pdf`, tamanho: 10 })).toMatchObject({ ok: false, motivo: "nome_longo" });
    expect(validarArquivoDeDocumento({ tamanho: 10 })).toMatchObject({ ok: false, motivo: "nome" });
  });

  it("concorda com o pedido inteiro: o que o validador por arquivo aceita, o pedido aceita, e vice-versa", () => {
    const casos = [
      { nome: "a.pdf", tamanho: 10 },
      { nome: "setup.exe", tamanho: 10 },
      { nome: "a.pdf", tamanho: 0 },
      { nome: "a.pdf", tamanho: TAMANHO_MAXIMO_DOCUMENTO_BYTES + 1 },
      { nome: "...", tamanho: 10 },
      { nome: "atalho.LNK", tamanho: 10 },
      { nome: "a.docm", tamanho: 10 },
    ];
    for (const c of casos) {
      expect(validarArquivoDeDocumento(c).ok, c.nome).toBe(validarPedidoDeEnvio({ arquivos: [c] }).ok);
    }
  });
});
