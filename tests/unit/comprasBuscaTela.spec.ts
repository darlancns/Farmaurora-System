// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive, ref, type App } from "vue";
import type { Compra, CompraBusca, ListaCompras } from "../../shared/types/compra";
import { compararDaLista, itemDaLista } from "../../shared/utils/compraLista";
import { compraParaBusca } from "../../shared/utils/compraParaBusca";
import ComprasListaPainel, { BUSCA_PARADA, type BuscaNoPainel } from "../../app/components/compras/ComprasListaPainel.vue";
import PaginaCompras from "../../app/pages/compras.vue";
import { compraVaziaDeTeste, itemDeTeste } from "./helpers/compraFixtures";

// A busca de Compras NA TELA, com os componentes REAIS no happy-dom: o painel esquerdo e a PÁGINA inteira (com um servidor de mentira
// atrás do fetch). Dados FICTÍCIOS (TESTE).

const ambiente = vi.hoisted(() => ({ query: {} as Record<string, unknown>, urls: [] as Array<Record<string, string>>, avisos: [] as string[], podeEditar: true }));

vi.mock("#app", async () => {
  const vue = await import("vue");
  return {
    useRoute: () => ({ query: ambiente.query }),
    useRouter: () => ({
      replace: async ({ query }: { query: Record<string, string> }) => {
        ambiente.query = query;
        ambiente.urls.push(query);
      },
    }),
    useState: <T>(_chave: string, init?: () => T) => vue.ref(init ? init() : undefined),
  };
});
vi.mock("vue-router", () => ({ onBeforeRouteLeave: () => undefined }));
vi.mock("../../app/composables/useAuth", async () => {
  const vue = await import("vue");
  return { useAuth: () => ({ canWrite: () => ambiente.podeEditar, user: vue.ref({ id: "usuario-teste" }) }) };
});
vi.mock("../../app/composables/useToast", () => ({ useToast: () => ({ showToast: (texto: string) => ambiente.avisos.push(texto) }) }));
vi.mock("../../app/components/GlobalHeader.vue", () => ({ default: { name: "CabecalhoDeTeste", render: () => null } }));

const montados: Array<{ app: App; el: HTMLElement }> = [];
function montar(componente: Parameters<typeof createApp>[0]): void {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(componente);
  app.mount(el);
  montados.push({ app, el });
}
afterEach(() => {
  while (montados.length) {
    const m = montados.pop()!;
    m.app.unmount();
    m.el.remove();
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const texto = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const qa = <T extends Element>(sel: string) => [...document.querySelectorAll<T>(sel)];
const classes = (sel: string): string[] => (q(sel)?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
const campo = () => q<HTMLInputElement>("#compras-busca")!;
async function assentar(vezes = 6): Promise<void> {
  for (let i = 0; i < vezes; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
  }
}
async function digitar(valor: string): Promise<void> {
  campo().value = valor;
  campo().dispatchEvent(new Event("input", { bubbles: true }));
  await assentar();
}

const daBusca = (sequencia: number, extra: Partial<CompraBusca> = {}): CompraBusca => ({
  ...compraParaBusca(compraVaziaDeTeste({ id: `cmp_${sequencia}`, anoMes: "2026-11", sequencia, paciente: `PACIENTE TESTE ${sequencia}` })),
  ...extra,
});

// ── O painel ────────────────────────────────────────────────────────────────────────────────────────────

function painel(inicial: Partial<BuscaNoPainel> = {}, extra: { podeEditar?: boolean; selecionadaId?: string | null } = {}) {
  const busca = reactive<BuscaNoPainel>({ ...BUSCA_PARADA, ...inicial });
  const eventos: Array<[string, unknown?]> = [];
  const doMes = [1, 2].map((n) => itemDaLista({ ...compraVaziaDeTeste({ id: `mes_${n}`, sequencia: n }), atualizadoEm: "2026-11-19T12:00:00.000Z" }));
  montar(
    defineComponent({
      render: () =>
        h(ComprasListaPainel, {
          rotuloMes: "Novembro/2026",
          totalDoMes: 2,
          compras: doMes,
          totais: { ativas: 2, canceladas: 0 },
          total: 60,
          temMais: true,
          selecionadaId: extra.selecionadaId ?? null,
          carregando: false,
          erro: null,
          ordem: "numero",
          inverter: false,
          podeEditar: extra.podeEditar ?? true,
          busca: { ...busca },
          onBuscar: (t: string) => {
            eventos.push(["buscar", t]);
            busca.texto = t;
            busca.ativa = t.trim() !== "";
          },
          onAbrirResultado: (id: string) => eventos.push(["abrir", id]),
          onSelecionar: (id: string) => eventos.push(["selecionar", id]),
          onMostrarMaisResultados: () => eventos.push(["mais-resultados"]),
          onTentarBusca: () => eventos.push(["tentar"]),
        }),
    }),
  );
  return { busca, eventos };
}

const DO_MES = ["#compras-mes-rotulo", "#compras-mes-anterior", "#compras-ordem-barra", "#compras-ordem", "#compras-ordem-inverter", "#btn-nova-compra", "#compras-cartoes", "#compras-mostrar-mais"];

describe("a caixa 'Buscar em tudo'", () => {
  it("é o PRIMEIRO elemento da lista, acima do seletor de mês, com id fixo, placeholder, nome acessível e lupa à esquerda", () => {
    painel();
    const caixa = q("#compras-busca-caixa")!;
    expect(q("#compras-lista")!.firstElementChild).toBe(caixa);
    expect(Boolean(caixa.compareDocumentPosition(q("#compras-mes-rotulo")!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(campo().getAttribute("placeholder")).toBe("Buscar em tudo");
    expect(campo().getAttribute("aria-label")).toBe("Buscar em tudo");
    expect(campo().type).toBe("text");
    const lupa = caixa.firstElementChild!;
    expect(lupa.tagName.toLowerCase()).toBe("svg");
    expect(lupa.getAttribute("aria-hidden")).toBe("true");
    expect(lupa.getAttribute("class")).toContain("left-3");
  });

  it("o navegador não guarda nem corrige o que se digita: sem histórico do campo, sem corretor e sem 'name'", () => {
    painel();
    expect(campo().getAttribute("autocomplete")).toBe("off");
    expect(campo().getAttribute("spellcheck")).toBe("false");
    expect(campo().hasAttribute("name")).toBe(false);
    expect(campo().closest("form")).toBeNull();
  });

  it("celular: largura total, 44px de altura e fonte de 16px; o limpar tem 44px. Em lg+ fica compacta", async () => {
    painel();
    await digitar("a");
    expect(classes("#compras-busca")).toEqual(expect.arrayContaining(["w-full", "min-h-11", "text-[16px]", "lg:text-[13.5px]", "lg:min-h-9"]));
    expect(classes("#compras-busca-caixa")).toContain("w-full");
    expect(classes("#compras-busca-limpar")).toEqual(expect.arrayContaining(["min-h-11", "w-11"]));
  });

  it("o X ('Limpar busca') só aparece com texto; limpa, avisa e devolve o foco à caixa", async () => {
    const { eventos } = painel();
    expect(q("#compras-busca-limpar")).toBeNull();
    await digitar("poros");
    const x = q<HTMLButtonElement>("#compras-busca-limpar")!;
    expect(x.getAttribute("aria-label")).toBe("Limpar busca");
    expect(x.type).toBe("button");
    x.click();
    await assentar();
    expect(eventos.at(-1)).toEqual(["buscar", ""]);
    expect(campo().value).toBe("");
    expect(document.activeElement).toBe(campo());
  });

  it("Esc dentro da caixa limpa (e não segue adiante); com a caixa vazia o Esc passa", async () => {
    const { eventos } = painel();
    await digitar("poros");
    const comTexto = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    campo().dispatchEvent(comTexto);
    await assentar();
    expect(comTexto.defaultPrevented).toBe(true);
    expect(eventos.at(-1)).toEqual(["buscar", ""]);
    const quantos = eventos.length;
    const vazia = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    campo().dispatchEvent(vazia);
    expect(vazia.defaultPrevented).toBe(false);
    expect(eventos).toHaveLength(quantos);
  });

  it("NÃO muda de lugar nem é recriada quando a busca liga e desliga: é o mesmo campo, com o foco", async () => {
    painel();
    const antes = campo();
    antes.focus();
    await digitar("p");
    expect(campo()).toBe(antes);
    expect(document.activeElement).toBe(antes);
    expect(q("#compras-lista")!.firstElementChild).toBe(q("#compras-busca-caixa"));
    await digitar("");
    expect(campo()).toBe(antes);
    expect(document.activeElement).toBe(antes);
  });

  it("só espaços não ativam: o mês continua na tela", async () => {
    painel();
    await digitar("   ");
    expect(q("#compras-busca-area")).toBeNull();
    expect(q("#btn-nova-compra")).not.toBeNull();
  });
});

describe("busca ativa: os resultados tomam o lugar do mês", () => {
  it("somem o seletor de mês, as visões, o '+ Nova compra' e a lista do mês; limpando, voltam como estavam", async () => {
    painel();
    for (const s of DO_MES) expect(q(s), s).not.toBeNull();
    const antes = texto(q("#compras-lista"));
    await digitar("paciente");
    for (const s of DO_MES) expect(q(s), s).toBeNull();
    expect(q("#compras-busca-area")).not.toBeNull();
    q<HTMLButtonElement>("#compras-busca-limpar")!.click();
    await assentar();
    for (const s of DO_MES) expect(q(s), s).not.toBeNull();
    expect(texto(q("#compras-lista"))).toBe(antes);
    expect(q("#compras-busca-area")).toBeNull();
  });

  it.each<[string, Partial<BuscaNoPainel>]>([
    ["lendo pela primeira vez", { carregando: true, carregada: false }],
    ["base ainda não chegou", { carregando: false, carregada: false }],
    ["relendo uma base velha sem resultado", { carregando: true, carregada: true }],
  ])("%s: 'Buscando…' e NUNCA 'Nenhuma compra encontrada'", (_caso, estado) => {
    painel({ texto: "x", ativa: true, ...estado });
    expect(texto(q("#compras-busca-carregando"))).toBe("Buscando…");
    expect(q("#compras-busca-vazia")).toBeNull();
    expect(texto(q("#compras-lista"))).not.toContain("Nenhuma compra");
    expect(q("#compras-busca-total")).toBeNull();
  });

  it("falha na primeira carga: mensagem curta e 'Tentar de novo', sem 'Nenhuma compra'", () => {
    const { eventos } = painel({ texto: "x", ativa: true, erro: "Não foi possível buscar as compras." });
    const erro = q("#compras-busca-erro")!;
    expect(erro.getAttribute("role")).toBe("alert");
    expect(texto(erro)).toBe("Não foi possível buscar as compras. Tentar de novo");
    expect(q("#compras-busca-vazia")).toBeNull();
    expect(q("#compras-busca-carregando")).toBeNull();
    q<HTMLButtonElement>("#compras-busca-tentar")!.click();
    expect(eventos).toEqual([["tentar"]]);
  });

  it("carregada e sem resultado: 'Nenhuma compra encontrada.'", () => {
    painel({ texto: "x", ativa: true, carregada: true });
    expect(texto(q("#compras-busca-vazia"))).toBe("Nenhuma compra encontrada.");
    expect(q("#compras-busca-carregando")).toBeNull();
  });

  it.each<[number, string]>([
    [1, "1 resultado em todos os meses"],
    [2, "2 resultados em todos os meses"],
    [120, "120 resultados em todos os meses"],
  ])("cabeçalho com %i", (total, esperado) => {
    painel({ texto: "x", ativa: true, carregada: true, total, visiveis: [daBusca(1)] });
    expect(texto(q("#compras-busca-total"))).toBe(esperado);
  });

  it("os cartões são os de sempre, com o MÊS no título, os medicamentos sem repetir e as ordens; clicar abre o resultado", () => {
    const item = (medicamento: string) => ({ medicamento, laboratorio: "", brand: "" });
    const { eventos } = painel(
      { texto: "x", ativa: true, carregada: true, total: 2, visiveis: [daBusca(8, { numeroOrdens: 2, itens: [item("MED UM TESTE"), item("MED DOIS TESTE"), item("MED UM TESTE")] }), daBusca(3, { anoMes: "2025-02" })] },
      { selecionadaId: "cmp_3" },
    );
    expect(qa("[data-compra-cartao]").map((c) => c.id)).toEqual(["compra-cartao-cmp_8", "compra-cartao-cmp_3"]);
    const oito = texto(q("#compra-cartao-cmp_8"));
    for (const trecho of ["Compra 08 - Novembro/2026", "2 ordens", "PACIENTE TESTE 8", "MED UM TESTE, MED DOIS TESTE"]) expect(oito).toContain(trecho);
    expect(oito.match(/MED UM TESTE/g)).toHaveLength(1);
    expect(texto(q("#compra-cartao-cmp_3"))).toContain("Compra 03 - Fevereiro/2025");
    expect(qa("[data-compra-cartao]").map((c) => c.getAttribute("aria-current"))).toEqual([null, "true"]);
    q<HTMLButtonElement>("#compra-cartao-cmp_8")!.click();
    expect(eventos).toEqual([["abrir", "cmp_8"]]);
  });

  it("o título com mês pode quebrar a linha (nada estoura a largura)", () => {
    painel({ texto: "x", ativa: true, carregada: true, total: 1, visiveis: [daBusca(8)] });
    const titulo = q("#compra-cartao-cmp_8 span span")!;
    expect(titulo.parentElement!.getAttribute("class")).toContain("flex-wrap");
    for (const c of ["min-w-0", "break-words"]) expect(titulo.getAttribute("class")).toContain(c);
    expect(classes("#compra-cartao-cmp_8")).toContain("w-full");
    expect(q("#compra-cartao-cmp_8")!.closest("li")!.getAttribute("class")).toContain("min-w-0");
  });

  it("cancelada aparece como na lista do mês: vermelha, número riscado, 'Cancelada' só para leitor de tela, sem balão", () => {
    painel({ texto: "x", ativa: true, carregada: true, total: 1, visiveis: [daBusca(4, { cancelada: true })] });
    expect(classes("#compra-cartao-cmp_4")).toEqual(expect.arrayContaining(["border-danger", "bg-danger/10"]));
    expect(texto(q("#compra-cartao-cmp_4 .sr-only"))).toBe("Cancelada");
    expect(q("#compra-cartao-cmp_4 .line-through")).not.toBeNull();
    expect(q("[data-selo-cancelada]")).toBeNull();
  });

  it("'Mostrar mais (N de M)' só com mais resultados; clicar avisa", () => {
    const { eventos } = painel({ texto: "x", ativa: true, carregada: true, total: 120, temMais: true, visiveis: Array.from({ length: 50 }, (_, i) => daBusca(i + 1)) });
    expect(texto(q("#compras-busca-mostrar-mais"))).toBe("Mostrar mais (50 de 120)");
    q<HTMLButtonElement>("#compras-busca-mostrar-mais")!.click();
    expect(eventos).toEqual([["mais-resultados"]]);
    expect(q("#compras-mostrar-mais")).toBeNull(); // o da lista do mês não está
  });

  it("as setas movem o foco entre os resultados", () => {
    painel({ texto: "x", ativa: true, carregada: true, total: 3, visiveis: [daBusca(3), daBusca(2), daBusca(1)] });
    const cartoes = qa<HTMLButtonElement>("[data-compra-cartao]");
    cartoes[0]!.focus();
    cartoes[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(cartoes[1]);
  });

  it.each<[string, Partial<BuscaNoPainel>]>([
    ["parada", {}],
    ["buscando", { texto: "x", ativa: true, carregando: true }],
    ["com erro", { texto: "x", ativa: true, erro: "falhou" }],
    ["sem resultado", { texto: "x", ativa: true, carregada: true }],
    ["com resultados e mais", { texto: "x", ativa: true, carregada: true, total: 60, temMais: true, visiveis: [daBusca(1, { cancelada: true })] }],
  ])("busca %s: NENHUM <label> dentro de #compras-lista, e todo botão tem nome", (_caso, estado) => {
    painel(estado);
    expect(qa("#compras-lista label")).toHaveLength(0);
    for (const b of qa<HTMLButtonElement>("#compras-lista button")) expect(texto(b) !== "" || (b.getAttribute("aria-label") ?? "") !== "", b.id).toBe(true);
  });

  it("quem só lê também busca (a caixa está lá); '+ Nova compra' continua sem aparecer", async () => {
    painel({}, { podeEditar: false });
    expect(campo()).not.toBeNull();
    expect(q("#btn-nova-compra")).toBeNull();
    await digitar("a");
    expect(q("#compras-busca-area")).not.toBeNull();
    expect(q("#btn-nova-compra")).toBeNull();
  });
});

// ── A página inteira ──────────────────────────────────────────────────────────────────────────────────

describe("a página inteira (compras.vue) com um servidor de mentira", () => {
  const NOV = "2026-11";
  let banco: Map<string, Compra>;
  let pedidos: Array<{ metodo: string; url: string; corpo: string }>;
  let falharBusca = false;

  const nova = (anoMes: string, sequencia: number, extra: Partial<Compra> = {}): Compra =>
    compraVaziaDeTeste({ id: `cmp_${anoMes}_${sequencia}`, anoMes, sequencia, paciente: `PACIENTE TESTE ${sequencia}`, itens: [itemDeTeste(1, { id: `itm-${anoMes}-${sequencia}`, medicamento: "MED TESTE" })], ...extra });

  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

  beforeEach(() => {
    ambiente.query = { mes: NOV };
    ambiente.urls = [];
    ambiente.avisos = [];
    ambiente.podeEditar = true;
    falharBusca = false;
    pedidos = [];
    banco = new Map([nova(NOV, 1), nova("2026-08", 7, { paciente: "GAMA SIGILOSO TESTE" })].map((c) => [c.id, c]));
    vi.stubGlobal("fetch", async (alvo: unknown, init?: { method?: string; body?: unknown }) => {
      const url = new URL(String(alvo), "http://teste.local");
      const metodo = init?.method ?? "GET";
      pedidos.push({ metodo, url: url.pathname + url.search, corpo: String(init?.body ?? "") });
      if (url.pathname === "/api/compras/busca") return falharBusca ? json({ statusMessage: "x" }, 500) : json({ compras: [...banco.values()].map(compraParaBusca) });
      if (url.pathname === "/api/compras/opcoes") return json({ fornecedores: [], despachantes: [], consultores: [], temperaturas: [], medicamentos: { itens: [], pagina: 1, limite: 50, temMais: false, q: "" } });
      if (url.pathname === "/api/compras") {
        const anoMes = url.searchParams.get("ano_mes")!;
        const itens = [...banco.values()].filter((c) => c.anoMes === anoMes).map((c) => itemDaLista({ ...c, atualizadoEm: c.updatedAt })).sort(compararDaLista("recentes"));
        return json({ anoMes, maiorSequencia: 9, compras: itens, pagina: 1, limite: 50, temMais: false, total: itens.length, totais: { ativas: itens.length, canceladas: 0 } } satisfies ListaCompras);
      }
      const compra = banco.get(decodeURIComponent(url.pathname.split("/").pop()!));
      return compra ? json(compra) : json({ statusMessage: "Compra não encontrada." }, 404);
    });
  });

  async function abrirPagina(): Promise<void> {
    montar(PaginaCompras);
    await assentar(10);
  }
  const pedidosDe = (caminho: string) => pedidos.filter((p) => p.url === caminho);
  const escondidaNoCelular = (coluna: string) => classes(coluna).includes("max-lg:hidden");

  it("abrir a página não baixa a base; digitar baixa UMA vez e mostra os resultados de todos os meses", async () => {
    await abrirPagina();
    expect(pedidosDe("/api/compras/busca")).toHaveLength(0);
    await digitar("gama");
    await digitar("gama sig");
    expect(pedidosDe("/api/compras/busca")).toHaveLength(1);
    expect(texto(q("#compras-busca-total"))).toBe("1 resultado em todos os meses");
    expect(texto(q("#compras-busca-resultados"))).toContain("Compra 07 - Agosto/2026");
    expect(q("#btn-nova-compra")).toBeNull();
  });

  it("celular: a caixa está no topo da lista, SÓ na coluna da aba Compras (nunca em Formulário nem Resumo)", async () => {
    await abrirPagina();
    expect(qa("#compras-busca")).toHaveLength(1);
    const caixa = q("#compras-busca-caixa")!;
    expect(q("#compras-coluna-esquerda")!.contains(caixa)).toBe(true);
    expect(q("#compras-coluna-esquerda")!.firstElementChild).toBe(q("#compras-lista"));
    expect(q("#compras-lista")!.firstElementChild).toBe(caixa);
    for (const outra of ["#compras-coluna-central", "#compras-coluna-direita", "#compras-abas"]) expect(q(outra)!.contains(caixa), outra).toBe(false);
    expect(escondidaNoCelular("#compras-coluna-esquerda")).toBe(false);
  });

  it("abrir um resultado de outro mês: o formulário abre, o mês da lista muda e o texto continua; '‹ Compras' volta aos resultados", async () => {
    await abrirPagina();
    await digitar("gama");
    q<HTMLButtonElement>("#compra-cartao-cmp_2026-08_7")!.click();
    await assentar(10);
    expect(texto(q("#compra-titulo"))).toBe("Compra 07 - Agosto/2026");
    expect(campo().value).toBe("gama");
    expect(q("#compra-cartao-cmp_2026-08_7")!.getAttribute("aria-current")).toBe("true");
    expect(ambiente.query).toEqual({ mes: "2026-08", id: "cmp_2026-08_7", aba: "formulario" });
    // No celular, a lista (com a caixa) fica escondida pelo CSS, e continua montada.
    expect(escondidaNoCelular("#compras-coluna-esquerda")).toBe(true);
    expect(escondidaNoCelular("#compras-coluna-central")).toBe(false);
    const antes = campo();
    q<HTMLButtonElement>("[aria-label='Voltar para a lista de compras']")!.click();
    await assentar();
    expect(escondidaNoCelular("#compras-coluna-esquerda")).toBe(false);
    expect(campo()).toBe(antes);
    expect(campo().value).toBe("gama");
    expect(q("#compras-busca-resultados")).not.toBeNull();
    // Tocar de novo no que já está aberto leva ao formulário.
    q<HTMLButtonElement>("#compra-cartao-cmp_2026-08_7")!.click();
    await assentar();
    expect(escondidaNoCelular("#compras-coluna-central")).toBe(false);
    expect(pedidosDe("/api/compras/cmp_2026-08_7")).toHaveLength(1);
    // Limpando, a lista é a do mês da compra aberta.
    q<HTMLButtonElement>("#compras-busca-limpar")!.click();
    await assentar();
    expect(texto(q("#compras-mes-rotulo"))).toBe("Agosto/2026");
    expect(q("#btn-nova-compra")).not.toBeNull();
  });

  it("o texto não vai para a URL, para o localStorage, para o sessionStorage nem em pedido nenhum", async () => {
    const guardar = vi.spyOn(Storage.prototype, "setItem");
    await abrirPagina();
    await digitar("sigiloso");
    q<HTMLButtonElement>("#compra-cartao-cmp_2026-08_7")!.click();
    await assentar(10);
    q<HTMLElement>("#compras-busca-limpar")!.click();
    await assentar();
    q<HTMLElement>("#compras-ordem [role=radio]:nth-of-type(2)")?.click();
    await digitar("sigiloso");
    expect(ambiente.urls.length).toBeGreaterThan(0);
    const tudo = JSON.stringify([ambiente.urls, ambiente.query, pedidos, guardar.mock.calls, { ...window.localStorage }, { ...window.sessionStorage }, window.location.href]).toLowerCase();
    expect(tudo).not.toContain("sigiloso");
    expect(pedidos.filter((p) => p.url.startsWith("/api/compras/busca")).every((p) => p.url === "/api/compras/busca" && p.corpo === "" && p.metodo === "GET")).toBe(true);
  });

  it("falha na primeira carga: 'Tentar de novo' funciona pela tela", async () => {
    await abrirPagina();
    falharBusca = true;
    await digitar("gama");
    expect(q("#compras-busca-erro")).not.toBeNull();
    expect(q("#compras-busca-vazia")).toBeNull();
    falharBusca = false;
    q<HTMLButtonElement>("#compras-busca-tentar")!.click();
    await assentar();
    expect(q("#compras-busca-erro")).toBeNull();
    expect(texto(q("#compras-busca-total"))).toBe("1 resultado em todos os meses");
  });

  it("resultado apagado por outra pessoa: aviso curto, o cartão sai e o mês não muda", async () => {
    await abrirPagina();
    await digitar("teste");
    banco.delete("cmp_2026-08_7");
    q<HTMLButtonElement>("#compra-cartao-cmp_2026-08_7")!.click();
    await assentar(10);
    expect(ambiente.avisos).toContain("Esta compra foi apagada.");
    expect(q("#compra-cartao-cmp_2026-08_7")).toBeNull();
    expect(ambiente.query.mes).toBe(NOV);
    expect(q("#compra-titulo")).toBeNull();
  });

  it("sócio (só leitura): busca e abre, sem '+ Nova compra', Duplicar, Cancelar nem Apagar", async () => {
    ambiente.podeEditar = false;
    await abrirPagina();
    await digitar("gama");
    q<HTMLButtonElement>("#compra-cartao-cmp_2026-08_7")!.click();
    await assentar(10);
    expect(texto(q("#compra-titulo"))).toBe("Compra 07 - Agosto/2026");
    for (const s of ["#btn-nova-compra", "#btn-duplicar-compra", "#btn-cancelar-compra", "#btn-apagar-compra"]) expect(q(s), s).toBeNull();
  });
});
