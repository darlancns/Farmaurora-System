// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { arquivosDoSoltar, arrastoTemArquivos, barrarArquivoSoltoSemDestino, instalarBarreiraDeArquivos } from "../../app/utils/arrastarArquivos";
import { criarLimitador } from "../../app/utils/limitador";

// Arrastar arquivo para a barra: só ARQUIVO é barrado (senão o navegador abre o arquivo e a tela é perdida); texto e o resto não são tocados.

function evento(tipo: "dragover" | "drop" | "dragenter", tipos: string[], opcoes: { prevenido?: boolean } = {}) {
  const dataTransfer = { types: tipos, files: [], dropEffect: "copy" } as unknown as DataTransfer;
  const e = new Event(tipo, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
  if (opcoes.prevenido) e.preventDefault();
  return e;
}

describe("arrastoTemArquivos", () => {
  it("arquivo: types traz 'Files'", () => {
    expect(arrastoTemArquivos({ types: ["Files"] })).toBe(true);
    expect(arrastoTemArquivos({ types: ["text/plain", "Files"] })).toBe(true);
  });
  it("texto, link, imagem da página, nada: não é arquivo", () => {
    expect(arrastoTemArquivos({ types: ["text/plain"] })).toBe(false);
    expect(arrastoTemArquivos({ types: ["text/uri-list", "text/html"] })).toBe(false);
    expect(arrastoTemArquivos({ types: [] })).toBe(false);
    expect(arrastoTemArquivos(null)).toBe(false);
    expect(arrastoTemArquivos(undefined)).toBe(false);
    expect(arrastoTemArquivos({} as DataTransfer)).toBe(false);
  });
  it("arquivosDoSoltar devolve a lista (ou vazio)", () => {
    const a = new File(["x"], "a.pdf");
    expect(arquivosDoSoltar({ files: [a] as unknown as FileList })).toEqual([a]);
    expect(arquivosDoSoltar(null)).toEqual([]);
    expect(arquivosDoSoltar({} as DataTransfer)).toEqual([]);
  });
});

describe("barrarArquivoSoltoSemDestino", () => {
  it("arquivo no dragover: cancela e mostra 'não pode soltar' (dropEffect none)", () => {
    const e = evento("dragover", ["Files"]);
    barrarArquivoSoltoSemDestino(e);
    expect(e.defaultPrevented).toBe(true);
    expect(e.dataTransfer!.dropEffect).toBe("none");
  });
  it("arquivo no drop: cancela (o navegador não abre o arquivo)", () => {
    const e = evento("drop", ["Files"]);
    barrarArquivoSoltoSemDestino(e);
    expect(e.defaultPrevented).toBe(true);
  });
  it("TEXTO não é tocado (arrastar texto dentro da barra segue funcionando)", () => {
    for (const tipo of ["dragover", "drop"] as const) {
      const e = evento(tipo, ["text/plain"]);
      barrarArquivoSoltoSemDestino(e);
      expect(e.defaultPrevented, tipo).toBe(false);
      expect(e.dataTransfer!.dropEffect).toBe("copy");
    }
  });
  it("quem já tratou (zona de soltar dos Documentos: preventDefault) fica como está: o dropEffect não vira 'none'", () => {
    const e = evento("dragover", ["Files"], { prevenido: true });
    barrarArquivoSoltoSemDestino(e);
    expect(e.dataTransfer!.dropEffect).toBe("copy");
  });
});

describe("instalarBarreiraDeArquivos: no documento inteiro", () => {
  it("barra arquivo em qualquer elemento (inclusive um modal por cima) e deixa o texto", () => {
    const desligar = instalarBarreiraDeArquivos();
    const alvo = document.createElement("div");
    document.body.appendChild(alvo);
    const arquivo = evento("drop", ["Files"]);
    alvo.dispatchEvent(arquivo);
    expect(arquivo.defaultPrevented).toBe(true);
    const texto = evento("drop", ["text/plain"]);
    alvo.dispatchEvent(texto);
    expect(texto.defaultPrevented).toBe(false);
    desligar();
    alvo.remove();
  });
  it("depois de desligar, nada é barrado", () => {
    const desligar = instalarBarreiraDeArquivos();
    desligar();
    const e = evento("dragover", ["Files"]);
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
  it("um tratador mais fundo que já cancelou (a zona de soltar) não é desfeito", () => {
    const desligar = instalarBarreiraDeArquivos();
    const alvo = document.createElement("div");
    alvo.addEventListener("dragover", (ev) => {
      ev.preventDefault();
      (ev as DragEvent).dataTransfer!.dropEffect = "copy";
    });
    document.body.appendChild(alvo);
    const e = evento("dragover", ["Files"]);
    alvo.dispatchEvent(e);
    expect(e.dataTransfer!.dropEffect).toBe("copy");
    desligar();
    alvo.remove();
  });
});

describe("criarLimitador: no máximo N ao mesmo tempo, na ordem", () => {
  function tarefaManual() {
    let liberar!: () => void;
    const promessa = new Promise<void>((r) => (liberar = r));
    return { promessa, liberar };
  }

  it("nunca passa do máximo e todas terminam", async () => {
    const lim = criarLimitador(4);
    let ao = 0;
    let pico = 0;
    const manuais = Array.from({ length: 10 }, tarefaManual);
    const todas = manuais.map((m) =>
      lim.executar(async () => {
        ao += 1;
        pico = Math.max(pico, ao);
        await m.promessa;
        ao -= 1;
      }),
    );
    await Promise.resolve();
    expect(lim.emAndamento()).toBe(4);
    expect(lim.naFila()).toBe(6);
    for (const m of manuais) {
      m.liberar();
      await Promise.resolve();
    }
    await Promise.all(todas);
    expect(pico).toBe(4);
    expect(lim.emAndamento()).toBe(0);
    expect(lim.naFila()).toBe(0);
  });

  it("respeita a ordem de chegada", async () => {
    const lim = criarLimitador(1);
    const ordem: number[] = [];
    const m = [tarefaManual(), tarefaManual(), tarefaManual()];
    const todas = m.map((x, i) =>
      lim.executar(async () => {
        ordem.push(i);
        await x.promessa;
      }),
    );
    await Promise.resolve();
    m[0]!.liberar();
    await Promise.resolve();
    await Promise.resolve();
    m[1]!.liberar();
    await Promise.resolve();
    await Promise.resolve();
    m[2]!.liberar();
    await Promise.all(todas);
    expect(ordem).toEqual([0, 1, 2]);
  });

  it("tarefa que falha libera a vaga e a falha chega a quem chamou", async () => {
    const lim = criarLimitador(1);
    const falha = lim.executar(async () => {
      throw new Error("boom");
    });
    const seguinte = lim.executar(async () => "ok");
    await expect(falha).rejects.toThrow("boom");
    await expect(seguinte).resolves.toBe("ok");
    expect(lim.emAndamento()).toBe(0);
  });

  it("uma chamada nova NÃO fura a fila quando a vaga acaba de ser liberada", async () => {
    const lim = criarLimitador(1);
    const a = tarefaManual();
    const ordem: string[] = [];
    const p1 = lim.executar(async () => {
      ordem.push("a");
      await a.promessa;
    });
    const p2 = lim.executar(async () => void ordem.push("b"));
    await Promise.resolve();
    a.liberar();
    // no mesmo instante em que a vaga é passada ao "b", chega o "c"
    const p3 = lim.executar(async () => void ordem.push("c"));
    await Promise.all([p1, p2, p3]);
    expect(ordem).toEqual(["a", "b", "c"]);
  });
});
