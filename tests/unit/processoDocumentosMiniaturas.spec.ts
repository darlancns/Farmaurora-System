import { beforeEach, describe, expect, it, vi } from "vitest";
import { carregarMiniatura, MINIATURAS_SIMULTANEAS, reiniciarMiniaturasParaTestes, tamanhoDaMemoriaDeMiniaturas, type DependenciasDaMiniatura } from "../../app/utils/miniaturasDocumentos";

// A miniatura real da grade: pedidos sob demanda, no máximo 4 ao mesmo tempo, guardada em memória para a sessão da página. A URL assinada de
// 60 s serve só para carregar a imagem. Tudo com dependências falsas: nenhuma rede.

const P = "proc_1";
const doc = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

interface Falsas extends DependenciasDaMiniatura {
  urlDoDocumento: ReturnType<typeof vi.fn> & DependenciasDaMiniatura["urlDoDocumento"];
  baixarBlob: ReturnType<typeof vi.fn>;
  criarUrlLocal: ReturnType<typeof vi.fn>;
  revogarUrlLocal: ReturnType<typeof vi.fn>;
}

let agora = 1_000_000;
let contador = 0;
let deps: Falsas;

function preparar(sobrescritas: Partial<DependenciasDaMiniatura> = {}): Falsas {
  contador = 0;
  agora = 1_000_000;
  deps = {
    urlDoDocumento: vi.fn(async (_p: string, d: string, modo: string) => ({ url: `https://storage.falso/${d}?token=t`, modo, nomeOriginal: "x.png", expiraEmSegundos: 60 })),
    baixarBlob: vi.fn(async () => new Blob(["imagem"])),
    criarUrlLocal: vi.fn(() => `blob:local-${++contador}`),
    revogarUrlLocal: vi.fn(),
    agora: () => agora,
    ...sobrescritas,
  } as unknown as Falsas;
  reiniciarMiniaturasParaTestes(deps);
  return deps;
}

beforeEach(() => {
  preparar();
});

describe("carregarMiniatura", () => {
  it("pede a URL de leitura (modo abrir), baixa os bytes e devolve um endereço LOCAL (blob), não a URL de 60 s", async () => {
    const src = await carregarMiniatura(P, doc(1));
    expect(deps.urlDoDocumento).toHaveBeenCalledWith(P, doc(1), "abrir");
    expect(deps.baixarBlob).toHaveBeenCalledWith(`https://storage.falso/${doc(1)}?token=t`);
    expect(src).toBe("blob:local-1");
  });

  it("guarda em memória: o segundo pedido não faz NENHUMA chamada nova", async () => {
    await carregarMiniatura(P, doc(1));
    deps.urlDoDocumento.mockClear();
    deps.baixarBlob.mockClear();
    expect(await carregarMiniatura(P, doc(1))).toBe("blob:local-1");
    expect(deps.urlDoDocumento).not.toHaveBeenCalled();
    expect(deps.baixarBlob).not.toHaveBeenCalled();
  });

  it("pedidos simultâneos do mesmo documento viram um só", async () => {
    const [a, b, c] = await Promise.all([carregarMiniatura(P, doc(1)), carregarMiniatura(P, doc(1)), carregarMiniatura(P, doc(1))]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(deps.urlDoDocumento).toHaveBeenCalledTimes(1);
  });

  it("a memória é por processo + documento", async () => {
    await carregarMiniatura("proc_a", doc(1));
    await carregarMiniatura("proc_b", doc(1));
    expect(deps.urlDoDocumento).toHaveBeenCalledTimes(2);
  });

  it("sem conseguir a URL: devolve null (selo grande) e NÃO guarda a falha: o próximo pedido tenta de novo", async () => {
    deps.urlDoDocumento.mockRejectedValueOnce(new Error("404"));
    expect(await carregarMiniatura(P, doc(1))).toBeNull();
    expect(await carregarMiniatura(P, doc(1))).toBe("blob:local-1");
    expect(deps.urlDoDocumento).toHaveBeenCalledTimes(2);
  });

  it("o navegador não deixou ler os bytes: usa a própria URL assinada, só enquanto vale (50 s)", async () => {
    deps.baixarBlob.mockRejectedValue(new TypeError("CORS"));
    const url = `https://storage.falso/${doc(1)}?token=t`;
    expect(await carregarMiniatura(P, doc(1))).toBe(url);
    agora += 49_000;
    deps.urlDoDocumento.mockClear();
    expect(await carregarMiniatura(P, doc(1))).toBe(url);
    expect(deps.urlDoDocumento).not.toHaveBeenCalled(); // ainda vale
    agora += 2_000; // passou dos 50 s
    expect(await carregarMiniatura(P, doc(1))).toBe(url);
    expect(deps.urlDoDocumento).toHaveBeenCalledTimes(1); // pediu outra
  });

  it("o endereço local não expira com o tempo", async () => {
    await carregarMiniatura(P, doc(1));
    agora += 3_600_000;
    deps.urlDoDocumento.mockClear();
    expect(await carregarMiniatura(P, doc(1))).toBe("blob:local-1");
    expect(deps.urlDoDocumento).not.toHaveBeenCalled();
  });
});

describe("no máximo 4 pedidos ao mesmo tempo", () => {
  it("o limite é 4", () => {
    expect(MINIATURAS_SIMULTANEAS).toBe(4);
  });

  it("com 12 miniaturas pedidas de uma vez, nunca há mais de 4 em andamento e todas terminam", async () => {
    let ao = 0;
    let pico = 0;
    const liberar: Array<() => void> = [];
    preparar({
      urlDoDocumento: vi.fn(async (_p: string, d: string, modo: string) => {
        ao += 1;
        pico = Math.max(pico, ao);
        await new Promise<void>((r) => liberar.push(r));
        ao -= 1;
        return { url: `https://storage.falso/${d}`, modo, nomeOriginal: "", expiraEmSegundos: 60 };
      }) as unknown as DependenciasDaMiniatura["urlDoDocumento"],
    });
    const todas = Array.from({ length: 12 }, (_, i) => carregarMiniatura(P, doc(100 + i)));
    await Promise.resolve();
    await Promise.resolve();
    expect(ao).toBe(4);
    for (let rodada = 0; rodada < 40 && liberar.length; rodada++) {
      liberar.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    const resultados = await Promise.all(todas);
    expect(pico).toBe(4);
    expect(resultados.every((r) => typeof r === "string")).toBe(true);
  });
});

describe("a memória tem teto (120) e devolve os blobs antigos ao navegador", () => {
  it("passando de 120, os mais antigos saem e o blob deles é revogado", async () => {
    for (let i = 0; i < 125; i++) await carregarMiniatura(P, doc(1000 + i));
    expect(tamanhoDaMemoriaDeMiniaturas()).toBe(120);
    expect(deps.revogarUrlLocal).toHaveBeenCalledTimes(5);
    expect(deps.revogarUrlLocal).toHaveBeenCalledWith("blob:local-1");
  });

  it("reiniciar revoga o que estava guardado", async () => {
    await carregarMiniatura(P, doc(1));
    await carregarMiniatura(P, doc(2));
    reiniciarMiniaturasParaTestes(deps);
    expect(deps.revogarUrlLocal).toHaveBeenCalledTimes(2);
    expect(tamanhoDaMemoriaDeMiniaturas()).toBe(0);
  });
});
