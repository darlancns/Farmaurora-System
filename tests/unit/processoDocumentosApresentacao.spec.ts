import { describe, expect, it } from "vitest";
import {
  formatarDataDoDocumento,
  formatarProgressoEmBytes,
  formatarTamanho,
  fraseDocumentosAoExcluirProcesso,
  LIMITE_MINIATURA_BYTES,
  metaDoDocumento,
  podeTerMiniatura,
  separarArquivosDoLote,
  seloDoDocumento,
  tituloDoAvisoDeRecusa,
} from "../../app/utils/processoDocumentosApresentacao";

// Regras puras da seção Documentos da barra lateral: selo por tipo, tamanho e data em pt-BR, miniatura e recusa na hora.

const MB = 1024 * 1024;

describe("seloDoDocumento: o selo pela extensão do nome", () => {
  it.each([
    ["Laudo.pdf", "PDF", "bg-[#fbe4e1] text-[#a3261a]"],
    ["LAUDO.PDF", "PDF", "bg-[#fbe4e1] text-[#a3261a]"],
    ["a.doc", "DOC", "bg-[#dde8f7] text-[#1f4f99]"],
    ["a.docx", "DOC", "bg-[#dde8f7] text-[#1f4f99]"],
    ["a.odt", "DOC", "bg-[#dde8f7] text-[#1f4f99]"],
    ["a.rtf", "DOC", "bg-[#dde8f7] text-[#1f4f99]"],
    ["a.txt", "DOC", "bg-[#dde8f7] text-[#1f4f99]"],
    ["a.xls", "XLS", "bg-[#dcf0e4] text-[#17653a]"],
    ["a.xlsx", "XLS", "bg-[#dcf0e4] text-[#17653a]"],
    ["a.csv", "XLS", "bg-[#dcf0e4] text-[#17653a]"],
    ["a.ods", "XLS", "bg-[#dcf0e4] text-[#17653a]"],
    ["a.png", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.jpg", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.JPEG", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.webp", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.gif", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.svg", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.heic", "IMG", "bg-[#e5e0f5] text-[#5336a8]"],
    ["a.zip", "ZIP", "bg-[#e6edf1] text-[#4c6069]"],
    ["a.rar", "ZIP", "bg-[#e6edf1] text-[#4c6069]"],
    ["a.7z", "ZIP", "bg-[#e6edf1] text-[#4c6069]"],
    ["a.mp4", "ARQ", "bg-[#e6edf1] text-[#4c6069]"],
    ["sem extensão", "ARQ", "bg-[#e6edf1] text-[#4c6069]"],
    ["a.", "ARQ", "bg-[#e6edf1] text-[#4c6069]"],
    ["a.pdf.zip", "ZIP", "bg-[#e6edf1] text-[#4c6069]"], // vale a última parte
    ["a.zip.pdf", "PDF", "bg-[#fbe4e1] text-[#a3261a]"],
    ["constructor", "ARQ", "bg-[#e6edf1] text-[#4c6069]"],
  ])("%j → %s", (nome, texto, classe) => {
    expect(seloDoDocumento(nome)).toEqual({ texto, classe });
  });
});

describe("formatarTamanho: pt-BR, base 1024, uma casa", () => {
  it.each([
    [0, "0 B"],
    [-5, "0 B"],
    [NaN, "0 B"],
    [Infinity, "0 B"],
    [1, "1 B"],
    [512, "512 B"],
    [1023, "1023 B"],
    [1024, "1 KB"],
    [84 * 1024, "84 KB"],
    [Math.round(9.5 * 1024), "9,5 KB"],
    [Math.round(1.2 * MB), "1,2 MB"],
    [Math.round(2.4 * MB), "2,4 MB"],
    [MB, "1 MB"],
    [25 * MB, "25 MB"],
    [26_214_400, "25 MB"],
    [1024 ** 3, "1 GB"],
  ])("%j → %s", (bytes, esperado) => {
    expect(formatarTamanho(bytes)).toBe(esperado);
  });

  it("nunca mostra ponto decimal (é vírgula)", () => {
    expect(formatarTamanho(1.5 * MB)).toBe("1,5 MB");
    expect(formatarTamanho(1.5 * MB)).not.toContain(".");
  });
});

describe("formatarProgressoEmBytes: os dois na unidade do total", () => {
  it.each([
    [Math.round(0.7 * MB), Math.round(1.2 * MB), "0,7 de 1,2 MB"],
    [0, Math.round(1.2 * MB), "0 de 1,2 MB"],
    [Math.round(1.2 * MB), Math.round(1.2 * MB), "1,2 de 1,2 MB"],
    [30 * 1024, 84 * 1024, "30 de 84 KB"],
    [5000 * MB, 25 * MB, "25 de 25 MB"], // nunca passa do total
    [-3, 84 * 1024, "0 de 84 KB"],
    [100, 500, "100 de 500 B"],
  ])("%j de %j → %s", (enviado, total, esperado) => {
    expect(formatarProgressoEmBytes(enviado, total)).toBe(esperado);
  });
  it("total inválido cai no tamanho simples", () => {
    expect(formatarProgressoEmBytes(2048, 0)).toBe("2 KB");
  });
});

describe("formatarDataDoDocumento: o dia em Brasília", () => {
  it("DD/MM/AAAA e, curta, DD/MM", () => {
    expect(formatarDataDoDocumento("2026-11-28T15:00:00.000Z")).toBe("28/11/2026");
    expect(formatarDataDoDocumento("2026-11-28T15:00:00.000Z", true)).toBe("28/11");
  });
  it("depois das 21h de Brasília o instante em UTC já é o dia seguinte, mas o documento é do dia de Brasília", () => {
    expect(formatarDataDoDocumento("2026-11-29T01:30:00.000Z")).toBe("28/11/2026"); // 22h30 de 28/11 em Brasília
    expect(formatarDataDoDocumento("2026-11-29T03:00:00.000Z")).toBe("29/11/2026"); // 00h de 29/11
    expect(formatarDataDoDocumento("2026-12-01T02:59:59.000Z", true)).toBe("30/11");
  });
  it("virada de ano e de mês", () => {
    expect(formatarDataDoDocumento("2027-01-01T02:00:00.000Z")).toBe("31/12/2026");
  });
  it("instante inválido = vazio", () => {
    expect(formatarDataDoDocumento("")).toBe("");
    expect(formatarDataDoDocumento("lixo")).toBe("");
  });
});

describe("metaDoDocumento: a linha de baixo", () => {
  const doc = { tamanho: Math.round(1.2 * MB), enviadoEm: "2026-11-28T15:00:00.000Z", enviadoPorNome: "Bruno" };
  it("lista: tamanho · data com ano · quem enviou", () => {
    expect(metaDoDocumento(doc, "lista")).toBe("1,2 MB · 28/11/2026 · Bruno");
  });
  it("grade: tamanho · dia e mês", () => {
    expect(metaDoDocumento(doc, "grade")).toBe("1,2 MB · 28/11");
  });
  it("parte vazia não entra (nome em branco, data inválida)", () => {
    expect(metaDoDocumento({ ...doc, enviadoPorNome: "  " }, "lista")).toBe("1,2 MB · 28/11/2026");
    expect(metaDoDocumento({ ...doc, enviadoEm: "" }, "lista")).toBe("1,2 MB · Bruno");
  });
});

describe("podeTerMiniatura: só imagem png/jpeg/webp/gif de até 3 MB", () => {
  const base = { nomeOriginal: "foto.png", tipoMime: "image/png", tamanho: 1 * MB };
  it("aceita as quatro imagens", () => {
    expect(podeTerMiniatura(base)).toBe(true);
    expect(podeTerMiniatura({ nomeOriginal: "a.jpg", tipoMime: "image/jpeg", tamanho: 100 })).toBe(true);
    expect(podeTerMiniatura({ nomeOriginal: "a.JPEG", tipoMime: "image/jpeg", tamanho: 100 })).toBe(true);
    expect(podeTerMiniatura({ nomeOriginal: "a.webp", tipoMime: "image/webp", tamanho: 100 })).toBe(true);
    expect(podeTerMiniatura({ nomeOriginal: "a.gif", tipoMime: "image/gif", tamanho: 100 })).toBe(true);
  });
  it("o limite é 3 MB, inclusive", () => {
    expect(LIMITE_MINIATURA_BYTES).toBe(3 * MB);
    expect(podeTerMiniatura({ ...base, tamanho: 3 * MB })).toBe(true);
    expect(podeTerMiniatura({ ...base, tamanho: 3 * MB + 1 })).toBe(false);
    expect(podeTerMiniatura({ ...base, tamanho: 0 })).toBe(false);
  });
  it.each([
    ["desenho.svg", "image/svg+xml"],
    ["foto.heic", "image/heic"],
    ["foto.heif", "image/heif"],
    ["laudo.pdf", "application/pdf"],
    ["foto.png", "image/jpeg"], // extensão e tipo guardado discordam
    ["foto.png", "text/html"],
    ["foto.png", null],
    ["foto.png", ""],
    ["foto.bmp", "image/bmp"],
    ["pagina.html", "text/html"],
  ])("%s (%s) não tem miniatura (selo grande)", (nomeOriginal, tipoMime) => {
    expect(podeTerMiniatura({ nomeOriginal, tipoMime, tamanho: 1000 })).toBe(false);
  });
});

describe("separarArquivosDoLote: aceitos e recusados na hora, com o motivo", () => {
  const arq = (name: string, size = 1000) => ({ name, size });

  it("separa na ordem e normaliza o nome dos aceitos", () => {
    const { aceitos, recusados } = separarArquivosDoLote([arq("a.pdf"), arq("  b.pdf. "), arq("pasta/c.png", 5)]);
    expect(aceitos.map((a) => a.nome)).toEqual(["a.pdf", "b.pdf", "c.png"]);
    expect(aceitos.map((a) => a.tamanho)).toEqual([1000, 1000, 5]);
    expect(recusados).toEqual([]);
  });

  it("devolve o arquivo original junto de cada aceito", () => {
    const o = arq("a.pdf");
    expect(separarArquivosDoLote([o]).aceitos[0]!.arquivo).toBe(o);
  });

  it.each([
    ["setup.exe", 1000, "bloqueado", "setup.exe — programas não são aceitos."],
    ["Instalador.MSI", 1000, "bloqueado", "Instalador.MSI — programas não são aceitos."],
    ["atalho.lnk", 1000, "bloqueado", "atalho.lnk — programas não são aceitos."],
    ["Vídeo.mp4", 26 * MB, "grande", "Vídeo.mp4 — passa de 25 MB."],
    ["exato.pdf", 26_214_401, "grande", "exato.pdf — passa de 25 MB."],
    ["vazio.pdf", 0, "vazio", "vazio.pdf — vazio."],
    ["x".repeat(252) + ".pdf", 10, "nome_longo", `${"x".repeat(252)}.pdf — o nome passa de 255 caracteres.`],
  ])("%s (%j bytes) é recusado: %s", (name, size, motivo, texto) => {
    const { aceitos, recusados } = separarArquivosDoLote([arq(name, size)]);
    expect(aceitos).toEqual([]);
    expect(recusados).toEqual([{ nome: name, motivo, texto }]);
  });

  it("nome sem valor vira 'sem nome válido' (mostra o que a pessoa escolheu; nome vazio de verdade: '(sem nome)')", () => {
    expect(separarArquivosDoLote([arq("...", 10)]).recusados[0]).toMatchObject({ motivo: "nome", texto: "... — sem nome válido." });
    expect(separarArquivosDoLote([arq("", 10)]).recusados[0]).toMatchObject({ motivo: "nome", texto: "(sem nome) — sem nome válido." });
  });

  it("exatamente 25 MB passa", () => {
    expect(separarArquivosDoLote([arq("limite.pdf", 26_214_400)]).aceitos).toHaveLength(1);
  });

  it("os válidos seguem normalmente mesmo com recusados no meio", () => {
    const { aceitos, recusados } = separarArquivosDoLote([arq("a.pdf"), arq("setup.exe"), arq("b.pdf"), arq("c.pdf", 0)]);
    expect(aceitos.map((a) => a.nome)).toEqual(["a.pdf", "b.pdf"]);
    expect(recusados.map((r) => r.nome)).toEqual(["setup.exe", "c.pdf"]);
  });

  it("até 10 por vez: do 11º em diante entra nos recusados como 'além de 10 por vez'", () => {
    const doze = Array.from({ length: 12 }, (_, i) => arq(`d${i + 1}.pdf`));
    const { aceitos, recusados } = separarArquivosDoLote(doze);
    expect(aceitos.map((a) => a.nome)).toEqual(doze.slice(0, 10).map((a) => a.name));
    expect(recusados).toEqual([
      { nome: "d11.pdf", motivo: "alem_do_limite", texto: "d11.pdf — além de 10 por vez." },
      { nome: "d12.pdf", motivo: "alem_do_limite", texto: "d12.pdf — além de 10 por vez." },
    ]);
  });

  it("os inválidos NÃO ocupam as 10 vagas", () => {
    const lote = [arq("setup.exe"), arq("vazio.pdf", 0), ...Array.from({ length: 10 }, (_, i) => arq(`v${i}.pdf`)), arq("onze.pdf")];
    const { aceitos, recusados } = separarArquivosDoLote(lote);
    expect(aceitos).toHaveLength(10);
    expect(recusados.map((r) => r.motivo)).toEqual(["bloqueado", "vazio", "alem_do_limite"]);
  });

  it("o limite é parâmetro (padrão 10)", () => {
    expect(separarArquivosDoLote([arq("a.pdf"), arq("b.pdf"), arq("c.pdf")], 2).recusados).toHaveLength(1);
  });

  it("lista vazia", () => {
    expect(separarArquivosDoLote([])).toEqual({ aceitos: [], recusados: [] });
  });
});

describe("textos do aviso e da exclusão do processo", () => {
  it("título do aviso, no singular e no plural", () => {
    expect(tituloDoAvisoDeRecusa(1)).toBe("1 arquivo não foi adicionado:");
    expect(tituloDoAvisoDeRecusa(2)).toBe("2 arquivos não foram adicionados:");
    expect(tituloDoAvisoDeRecusa(11)).toBe("11 arquivos não foram adicionados:");
  });

  it("a frase acrescentada à confirmação de excluir o PROCESSO", () => {
    expect(fraseDocumentosAoExcluirProcesso(4)).toBe("Os 4 documentos anexados também serão apagados de vez, sem como recuperar.");
    expect(fraseDocumentosAoExcluirProcesso(2)).toBe("Os 2 documentos anexados também serão apagados de vez, sem como recuperar.");
    expect(fraseDocumentosAoExcluirProcesso(1)).toBe("O documento anexado também será apagado de vez, sem como recuperar.");
  });

  it("sem documentos, ou sem saber quantos, não há frase", () => {
    expect(fraseDocumentosAoExcluirProcesso(0)).toBe("");
    expect(fraseDocumentosAoExcluirProcesso(null)).toBe("");
    expect(fraseDocumentosAoExcluirProcesso(undefined)).toBe("");
    expect(fraseDocumentosAoExcluirProcesso(-1)).toBe("");
  });
});
