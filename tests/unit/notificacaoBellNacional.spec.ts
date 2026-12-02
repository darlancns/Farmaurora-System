// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, ref, type App, type Ref } from "vue";
import type { AuthUser } from "../../shared/types/auth";
import type { Processo } from "../../shared/types/processo";

// Sino real (NotificacaoBell) no happy-dom: nenhum dos QUATRO avisos de processo (prazo do fornecedor, Mandado, "Chegou?"
// e prazo da ANVISA) aparece para um processo Nacional — nem na lista nem no contador —, e os mesmos processos como
// Importação continuam aparecendo. Arranjo copiado de notificacaoBellAnvisa.spec.ts. Hoje: segunda 23/11/2026, 14h em
// Brasília (UTC-3); só o Date e os timers são falsos.

const estados = vi.hoisted(() => new Map<string, unknown>());

vi.mock("#app", () => ({
  useState: <T>(chave: string, init?: () => T): Ref<T> => {
    if (!estados.has(chave)) estados.set(chave, ref(init ? init() : undefined));
    return estados.get(chave) as Ref<T>;
  },
  navigateTo: vi.fn(),
}));

import NotificacaoBell from "../../app/components/NotificacaoBell.vue";

function proc(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `Paciente TESTE ${id}`,
    numeroRemessa: 1,
    pasta: `2026 - ${id}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    medicamentos: [],
    status: "elaboracao_fornecedores",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "v1",
    ...extra,
  };
}

// Um processo por aviso, nas condições que o disparam hoje (ver avisosNacional.spec.ts).
const IMPORTACAO: Processo[] = [
  proc("forn", { fornecedor: "Poros - Turquia", datas: { dataCompraPO: "10/11/2026" } }),
  proc("ms", { status: "desembaraco", datas: { registroLpco: "01/11/2026" } }),
  proc("cheg", { status: "em_transito", datas: { dataChegadaBrasil: "20/11/2026" } }),
  proc("anv", { status: "liberado", datas: { prazoAnvisa: "2026-11-19" } }),
];
const NACIONAL: Processo[] = IMPORTACAO.map((p) => ({ ...p, id: `${p.id}-nac`, compra: "nacional" }));

const conta = (role: AuthUser["role"], nome: string): AuthUser => ({
  id: "u1",
  email: "u@x.com",
  role,
  nome,
  isAdmin: role === "administrador",
});

let processosDoServidor: Processo[] = [];
function resposta(status: number, corpo: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => corpo } as Response;
}
async function fetchFalso(url: string): Promise<Response> {
  if (url === "/api/notificacoes") return resposta(200, []);
  if (url === "/api/processos") return resposta(200, processosDoServidor);
  if (url === "/api/chegada-avisos/vistos") return resposta(200, []);
  if (url.startsWith("/api/cadastros/")) return resposta(200, []); // Cadastro vazio: o sino usa a tabela de reserva
  throw new Error(`fetch inesperado: ${url}`);
}

let app: App | null = null;
let raiz: HTMLElement | null = null;
async function esperar(): Promise<void> {
  for (let i = 0; i < 8; i++) await nextTick();
}
async function montar(user: AuthUser, processos: Processo[]): Promise<void> {
  processosDoServidor = processos;
  const { useAuth } = await import("../../app/composables/useAuth");
  useAuth().user.value = user;
  const { useProcessos } = await import("../../app/composables/useProcessos");
  useProcessos().processos.value = processos;
  raiz = document.createElement("div");
  document.body.appendChild(raiz);
  app = createApp(NotificacaoBell);
  app.mount(raiz);
  await esperar();
}
const $ = (sel: string): HTMLElement | null => document.querySelector<HTMLElement>(sel);
const badge = () => ($("#badge-notificacoes-fornecedor")?.textContent ?? "").trim();
async function abrirSino(): Promise<void> {
  $("#btn-notificacoes-fornecedor")!.click();
  await esperar();
}
const itensDe = (id: string) =>
  [`#notificacao-fornecedor-${id}`, `#notificacao-mandado-${id}`, `#aviso-chegada-${id}`, `#aviso-anvisa-${id}`].filter((s) => $(s));

beforeEach(() => {
  estados.clear();
  vi.stubGlobal("fetch", fetchFalso);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-11-23T14:00:00-03:00"));
});
afterEach(() => {
  app?.unmount();
  raiz?.remove();
  app = null;
  raiz = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sino — nenhum aviso de processo Nacional", () => {
  it.each([
    ["administrador", conta("administrador", "Cris")],
    ["operacional responsável", conta("operacional", "Bruno")],
  ])("%s: os 4 avisos da Importação aparecem e contam; os 4 gêmeos Nacional não", async (_nome, usuario) => {
    await montar(usuario, [...IMPORTACAO, ...NACIONAL]);
    expect(badge()).toBe("4");
    await abrirSino();
    expect(itensDe("forn")).toEqual(["#notificacao-fornecedor-forn"]);
    expect(itensDe("ms")).toEqual(["#notificacao-mandado-ms"]);
    expect(itensDe("cheg")).toEqual(["#aviso-chegada-cheg"]);
    expect(itensDe("anv")).toEqual(["#aviso-anvisa-anv"]);
    for (const p of NACIONAL) expect(itensDe(p.id), p.id).toEqual([]);
  });

  it("só processos Nacional (com todos os dados herdados): sino sem contador e sem nenhuma seção de aviso de processo", async () => {
    await montar(conta("administrador", "Cris"), NACIONAL);
    expect($("#badge-notificacoes-fornecedor")).toBeNull();
    await abrirSino();
    for (const p of NACIONAL) expect(itensDe(p.id), p.id).toEqual([]);
    expect($("#secao-notificacoes-anvisa")).toBeNull();
  });
});
