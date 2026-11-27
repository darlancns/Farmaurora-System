// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import type { CompraDaLista, TotaisDaLista } from "../../shared/types/compra";
import CompraCartao from "../../app/components/compras/CompraCartao.vue";
import ComprasListaPainel from "../../app/components/compras/ComprasListaPainel.vue";

// Componentes REAIS no happy-dom: o cartão e o painel esquerdo (mês, canceladas sempre na lista, mostrar mais, vazio, teclado).
// Sem chips de status nem pendências. Dados fictícios (TESTE).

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
  document.body.innerHTML = "";
});

const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const qa = <T extends Element>(sel: string) => [...document.querySelectorAll<T>(sel)];

const compra = (sequencia: number, extra: Partial<CompraDaLista> = {}): CompraDaLista => ({
  id: `cmp_${sequencia}`,
  anoMes: "2026-11",
  sequencia,
  cancelada: false,
  paciente: `PACIENTE TESTE ${sequencia}`,
  medicamentos: ["MED A", "MED B"],
  numeroOrdens: 1,
  atualizadoEm: "2026-11-19T12:00:00.000Z",
  ...extra,
});

describe("CompraCartao", () => {
  function cartao(c: CompraDaLista, selecionada = false) {
    const ev: string[] = [];
    montar(defineComponent({ render: () => h(CompraCartao, { compra: c, selecionada, onSelecionar: (id: string) => ev.push(id) }) }));
    return ev;
  }

  it("é um botão de verdade, com 'Compra 13' (2 dígitos), o paciente, os medicamentos e 'N ordens'", () => {
    cartao(compra(13, { numeroOrdens: 3, medicamentos: ["MEDICAMENTO UM", "MEDICAMENTO DOIS"] }));
    const botao = q<HTMLButtonElement>("#compra-cartao-cmp_13")!;
    expect(botao.tagName).toBe("BUTTON");
    expect(botao.type).toBe("button");
    expect(texto(botao)).toContain("Compra 13");
    expect(texto(botao)).toContain("3 ordens");
    expect(texto(botao)).toContain("PACIENTE TESTE 13");
    expect(texto(botao)).toContain("MEDICAMENTO UM, MEDICAMENTO DOIS");
  });

  it("singular: '1 ordem'", () => {
    cartao(compra(2, { numeroOrdens: 1 }));
    expect(texto(q("button"))).toContain("1 ordem");
    expect(texto(q("button"))).not.toContain("1 ordens");
  });

  it("sem selo de status, sem chips e sem pendências", () => {
    cartao(compra(5));
    const t = texto(q("button"));
    for (const proibido of ["Rascunho", "Pronta", "Encaminhada", "pendência", "pendências"]) expect(t).not.toContain(proibido);
    expect(q("[data-status]")).toBeNull();
    expect(q("[data-selo-cancelada]")).toBeNull();
  });

  const classes = (el: Element): string[] => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  /** Todo texto VISÍVEL do cartão: o número, as ordens, o paciente e os medicamentos (o do leitor de tela, sr-only, não se vê). */
  const textosDoCartao = (): Element[] => qa("button span").filter((s) => s.children.length === 0 && !s.classList.contains("sr-only"));
  /** O que quem ENXERGA lê no cartão: o texto sem o que é só do leitor de tela. */
  const textoVisivel = (): string => {
    const copia = q("button")!.cloneNode(true) as Element;
    for (const s of [...copia.querySelectorAll(".sr-only")]) s.remove();
    return texto(copia);
  };
  const titulo = (): Element => q("button span span")!;

  it.each([
    ["com paciente", {}],
    ["sem paciente", { paciente: "" }],
  ])("cancelada (%s): fundo, borda e TODOS os textos nos tokens de perigo, sem os da compra ativa", (_caso, extra) => {
    cartao(compra(2, { cancelada: true, ...extra }));
    const botao = q("button")!;
    expect(classes(botao)).toEqual(expect.arrayContaining(["bg-danger/10", "border-danger"]));
    for (const daAtiva of ["bg-paper-raised", "border-hairline", "bg-farm-blue-soft", "border-accent-dark", "hover:border-accent-dark"]) expect(classes(botao)).not.toContain(daAtiva);
    expect(textosDoCartao()).toHaveLength(4);
    for (const s of textosDoCartao()) {
      expect(classes(s), texto(s)).toContain("text-danger");
      expect(classes(s), texto(s)).not.toContain("text-ink");
      expect(classes(s), texto(s)).not.toContain("text-ink-soft");
    }
    expect(botao.getAttribute("class")).not.toMatch(/#[0-9a-f]{3,8}\b/i); // só tokens, nada de hex
  });

  it("cancelada: NENHUM balão visível: não há selo nem a palavra 'Cancelada' à vista, nem pílula alguma dentro do cartão", () => {
    cartao(compra(2, { cancelada: true }));
    expect(q("[data-selo-cancelada]")).toBeNull();
    expect(textoVisivel()).not.toMatch(/cancelad/i);
    for (const s of qa("button span")) {
      expect(classes(s), texto(s)).not.toContain("rounded-full");
      expect(classes(s).filter((c) => /^(border|bg-)/.test(c)), texto(s)).toEqual([]);
    }
  });

  it("a linha do título tem só 'Compra NN' à esquerda e 'N ordens' à direita", () => {
    cartao(compra(2, { cancelada: true, numeroOrdens: 3 }));
    const ordens = q("[data-cartao-ordens]")!;
    const linha = ordens.parentElement!;
    expect([...linha.children].filter((f) => !f.classList.contains("sr-only"))).toEqual([titulo(), ordens]);
    expect(texto(titulo())).toBe("Compra 02");
    expect(texto(ordens)).toBe("3 ordens");
    expect(classes(ordens)).toContain("ml-auto");
  });

  it("cancelada: o leitor de tela continua sabendo: 'Cancelada' em sr-only, dentro do botão, depois do número e nunca escondido dele", () => {
    cartao(compra(2, { cancelada: true }));
    const ocultos = qa("button .sr-only");
    expect(ocultos).toHaveLength(1);
    const aviso = ocultos[0]!;
    expect(texto(aviso)).toBe("Cancelada");
    expect(titulo().nextElementSibling).toBe(aviso);
    expect(aviso.closest("[aria-hidden='true'], [hidden]")).toBeNull();
    for (const escondeDeTodos of ["hidden", "invisible"]) expect(classes(aviso)).not.toContain(escondeDeTodos);
    // Um aria-label no botão passaria por cima do conteúdo (e do aviso): o nome do cartão é o próprio texto dele.
    expect(q("button")!.hasAttribute("aria-label")).toBe(false);
    // O sr-only é absolute: o botão é relative para ele não escapar da rolagem da coluna e fazer a página rolar.
    expect(classes(q("button")!)).toContain("relative");
  });

  it("o número é riscado SÓ na cancelada, e só o número", () => {
    cartao(compra(2, { cancelada: true }));
    expect(classes(titulo())).toContain("line-through");
    expect(qa("button .line-through")).toEqual([titulo()]);
    document.body.innerHTML = "";
    cartao(compra(2));
    expect(qa("button .line-through")).toEqual([]);
  });

  it("cancelada E selecionada: o fundo continua de perigo e ganha o anel accent-dark; sem seleção não há o anel", () => {
    cartao(compra(2, { cancelada: true }), true);
    const selecionada = q("button")!;
    expect(classes(selecionada)).toEqual(expect.arrayContaining(["bg-danger/10", "border-danger", "ring-2", "ring-inset", "ring-accent-dark"]));
    expect(classes(selecionada)).not.toContain("bg-farm-blue-soft");
    expect(selecionada.getAttribute("aria-current")).toBe("true");
    document.body.innerHTML = "";
    cartao(compra(2, { cancelada: true }), false);
    expect(classes(q("button")!)).not.toContain("ring-accent-dark");
    expect(classes(q("button")!)).not.toContain("ring-2");
  });

  it("a ativa não tem nada de perigo nem o aviso de cancelada (selecionada ou não)", () => {
    for (const selecionada of [false, true]) {
      cartao(compra(1), selecionada);
      expect(q("button")!.innerHTML + q("button")!.getAttribute("class")).not.toContain("danger");
      expect(texto(q("button"))).not.toMatch(/cancelad/i);
      expect(q("button .sr-only")).toBeNull();
      document.body.innerHTML = "";
    }
  });

  it("sem medicamentos some a linha; sem paciente: 'Sem paciente'", () => {
    cartao(compra(5, { medicamentos: [], paciente: "" }));
    expect(texto(q("button"))).toContain("Compra 05");
    expect(texto(q("button"))).toContain("Sem paciente");
    expect(qa("span.truncate")).toHaveLength(1);
  });

  it("o paciente em negrito e a lista de medicamentos em UMA linha cortada com reticências (truncate)", () => {
    cartao(compra(1));
    const spans = qa("span.truncate");
    expect(spans[0]!.className).toContain("font-bold");
    expect(spans[1]!.className).toContain("truncate");
    expect(spans[1]!.getAttribute("title")).toBe("MED A, MED B");
  });

  it("selecionado: borda primária, fundo farm-blue-soft e aria-current; os outros não", () => {
    cartao(compra(1), true);
    const b = q<HTMLButtonElement>("button")!;
    expect(b.className).toContain("border-accent-dark");
    expect(b.className).toContain("bg-farm-blue-soft");
    expect(b.getAttribute("aria-current")).toBe("true");
    document.body.innerHTML = "";
    cartao(compra(1), false);
    expect(q("button")!.getAttribute("aria-current")).toBeNull();
  });

  it("clicar avisa o id", () => {
    const ev = cartao(compra(7));
    q<HTMLButtonElement>("button")!.click();
    expect(ev).toEqual(["cmp_7"]);
  });
});

const TOTAIS: TotaisDaLista = { ativas: 7, canceladas: 2 };

interface PropsPainel {
  compras?: CompraDaLista[];
  totais?: TotaisDaLista;
  total?: number;
  temMais?: boolean;
  selecionadaId?: string | null;
  carregando?: boolean;
  erro?: string | null;
  podeEditar?: boolean;
  totalDoMes?: number;
}

function painel(p: PropsPainel = {}) {
  const ev: Array<[string, unknown?]> = [];
  const compras = p.compras ?? [compra(3), compra(2), compra(1)];
  montar(
    defineComponent({
      render: () =>
        h(ComprasListaPainel, {
          rotuloMes: "Novembro/2026",
          totalDoMes: p.totalDoMes ?? 7,
          compras,
          totais: p.totais ?? TOTAIS,
          total: p.total ?? compras.length,
          temMais: p.temMais ?? false,
          selecionadaId: p.selecionadaId ?? null,
          carregando: p.carregando ?? false,
          erro: p.erro ?? null,
          podeEditar: p.podeEditar ?? true,
          onAnterior: () => ev.push(["anterior"]),
          onProximo: () => ev.push(["proximo"]),
          onSelecionar: (id: string) => ev.push(["selecionar", id]),
          onNova: () => ev.push(["nova"]),
          onMostrarMais: () => ev.push(["mais"]),
          onRecarregar: () => ev.push(["recarregar"]),
        }),
    }),
  );
  return ev;
}

describe("ComprasListaPainel: o mês e os totais", () => {
  it("o mês por extenso e 'N compras' (sem canceladas, sem parênteses); as setas avisam", () => {
    const ev = painel({ totalDoMes: 13, totais: { ativas: 13, canceladas: 0 } });
    expect(texto(q("#compras-mes-rotulo"))).toBe("Novembro/2026");
    expect(texto(q("#compras-mes-total"))).toBe("13 compras");
    q<HTMLButtonElement>("#compras-mes-anterior")!.click();
    q<HTMLButtonElement>("#compras-mes-proximo")!.click();
    expect(ev).toEqual([["anterior"], ["proximo"]]);
    expect(q("#compras-mes-anterior")!.getAttribute("aria-label")).toBe("Mês anterior");
    expect(q("#compras-mes-proximo")!.getAttribute("aria-label")).toBe("Próximo mês");
  });

  it("singular: '1 compra'", () => {
    painel({ totalDoMes: 1, totais: { ativas: 1, canceladas: 0 } });
    expect(texto(q("#compras-mes-total"))).toBe("1 compra");
  });

  it.each([
    [9, { ativas: 7, canceladas: 2 }, "9 compras (2 canceladas)"],
    [3, { ativas: 2, canceladas: 1 }, "3 compras (1 cancelada)"],
    [1, { ativas: 0, canceladas: 1 }, "1 compra (1 cancelada)"],
    [0, { ativas: 0, canceladas: 0 }, "0 compras"],
  ])("conta todas (%i) e diz quantas são canceladas: %j", (totalDoMes, totais, esperado) => {
    painel({ totalDoMes, totais });
    expect(texto(q("#compras-mes-total"))).toBe(esperado);
  });
});

describe("ComprasListaPainel: sem chips de status e sem interruptor", () => {
  it("NÃO há chips de status (nem Todas, Rascunhos, Prontas) nem a barra de filtros", () => {
    painel();
    expect(q("#compras-filtros")).toBeNull();
    expect(qa("[id^=compras-chip-]")).toHaveLength(0);
    const t = texto(q("#compras-lista"));
    for (const proibido of ["Rascunhos", "Prontas", "Todas (", "Rasc."]) expect(t).not.toContain(proibido);
  });

  it("não há <label> nem interruptor na lista, nem o texto 'Mostrar canceladas' (mesmo com canceladas no mês)", () => {
    painel({ compras: [compra(2, { cancelada: true }), compra(1)], totais: { ativas: 1, canceladas: 1 } });
    expect(qa("#compras-lista label")).toHaveLength(0);
    expect(qa("#compras-lista [role=switch], #compras-lista input[type=checkbox]")).toHaveLength(0);
    expect(q("#compras-mostrar-canceladas")).toBeNull();
    expect(texto(q("#compras-lista"))).not.toContain("Mostrar canceladas");
  });
});

describe("ComprasListaPainel: cartões e seleção", () => {
  it("um cartão por compra, na ordem recebida; o selecionado destacado; clicar avisa", () => {
    const ev = painel({ selecionadaId: "cmp_2" });
    expect(qa("[data-compra-cartao]").map((c) => c.id)).toEqual(["compra-cartao-cmp_3", "compra-cartao-cmp_2", "compra-cartao-cmp_1"]);
    expect(qa("[data-compra-cartao]").map((c) => c.getAttribute("aria-current"))).toEqual([null, "true", null]);
    q<HTMLButtonElement>("#compra-cartao-cmp_1")!.click();
    expect(ev).toEqual([["selecionar", "cmp_1"]]);
  });

  it("a cancelada aparece na lista sem nada ligado, na posição recebida, em perigo, sem balão e com o aviso para leitor de tela", () => {
    painel({ compras: [compra(3), compra(2, { cancelada: true }), compra(1)] });
    expect(qa("[data-compra-cartao]").map((c) => c.id)).toEqual(["compra-cartao-cmp_3", "compra-cartao-cmp_2", "compra-cartao-cmp_1"]);
    expect(q("#compra-cartao-cmp_2")!.getAttribute("class")).toContain("border-danger");
    expect(qa("[data-selo-cancelada]")).toHaveLength(0);
    expect(qa("[data-compra-cartao] .sr-only").map((s) => [s.closest("button")!.id, texto(s)])).toEqual([["compra-cartao-cmp_2", "Cancelada"]]);
  });

  it("seta para baixo e para cima movem o foco entre os cartões (e param nas pontas)", async () => {
    painel();
    const cartoes = qa<HTMLButtonElement>("[data-compra-cartao]");
    cartoes[0]!.focus();
    const tecla = (key: string) => {
      (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    };
    tecla("ArrowDown");
    expect(document.activeElement).toBe(cartoes[1]);
    tecla("ArrowDown");
    expect(document.activeElement).toBe(cartoes[2]);
    tecla("ArrowDown");
    expect(document.activeElement).toBe(cartoes[2]);
    tecla("ArrowUp");
    expect(document.activeElement).toBe(cartoes[1]);
    tecla("ArrowUp");
    tecla("ArrowUp");
    expect(document.activeElement).toBe(cartoes[0]);
    await nextTick();
  });

  it("a seta não rola a página (preventDefault) e outras teclas não fazem nada", () => {
    painel();
    const cartoes = qa<HTMLButtonElement>("[data-compra-cartao]");
    cartoes[0]!.focus();
    const seta = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    cartoes[0]!.dispatchEvent(seta);
    expect(seta.defaultPrevented).toBe(true);
    const outra = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(outra);
    expect(outra.defaultPrevented).toBe(false);
  });
});

describe("ComprasListaPainel: mostrar mais", () => {
  it("'Mostrar mais (N de M)' só com mais para ler; clicar avisa", () => {
    const ev = painel({ compras: Array.from({ length: 50 }, (_, i) => compra(100 - i)), total: 120, temMais: true });
    expect(texto(q("#compras-mostrar-mais"))).toBe("Mostrar mais (50 de 120)");
    q<HTMLButtonElement>("#compras-mostrar-mais")!.click();
    expect(ev).toEqual([["mais"]]);
  });

  it("sem mais, o botão não existe", () => {
    painel({ temMais: false });
    expect(q("#compras-mostrar-mais")).toBeNull();
  });
});

describe("ComprasListaPainel: vazio, carregando, erro e permissão", () => {
  it("vazio: só o texto 'Nenhuma compra neste mês.' (o '+ Nova compra' do topo basta)", () => {
    painel({ compras: [], total: 0, totalDoMes: 0, podeEditar: true });
    expect(texto(q("#compras-lista-vazia"))).toBe("Nenhuma compra neste mês.");
    expect(q("#compras-lista-vazia button")).toBeNull();
    expect(q("#compras-cartoes")).toBeNull();
    expect(q("#btn-nova-compra")).not.toBeNull();
  });

  it("vazio para quem só lê: a mensagem, sem botão de criar", () => {
    painel({ compras: [], total: 0, podeEditar: false });
    expect(texto(q("#compras-lista-vazia"))).toBe("Nenhuma compra neste mês.");
    expect(q("#btn-nova-compra")).toBeNull();
  });

  it("'+ Nova compra' no topo: só para quem edita; clicar avisa", () => {
    const ev = painel({ podeEditar: true });
    expect(texto(q("#btn-nova-compra"))).toBe("+ Nova compra");
    q<HTMLButtonElement>("#btn-nova-compra")!.click();
    expect(ev).toEqual([["nova"]]);
    document.body.innerHTML = "";
    painel({ podeEditar: false });
    expect(q("#btn-nova-compra")).toBeNull();
  });

  it("carregando sem nada: 'Carregando…' e nada de 'Nenhuma compra'", () => {
    painel({ compras: [], carregando: true });
    expect(texto(q("#compras-lista-carregando"))).toBe("Carregando…");
    expect(q("#compras-lista-vazia")).toBeNull();
  });

  it("erro: a mensagem com 'Tentar de novo', que avisa para recarregar", () => {
    const ev = painel({ compras: [], erro: "falhou" });
    expect(texto(q("#compras-lista-erro"))).toBe("Não foi possível carregar as compras. Tentar de novo");
    expect(q("#compras-lista-vazia")).toBeNull();
    qa<HTMLButtonElement>("#compras-lista-erro button")[0]!.click();
    expect(ev).toEqual([["recarregar"]]);
  });
});
