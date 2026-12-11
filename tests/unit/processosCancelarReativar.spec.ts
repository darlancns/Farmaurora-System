// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive, ref, type App, type Ref } from "vue";
import type { Processo } from "#shared/types/processo";
import { CODIGO_VERSAO_DESATUALIZADA, ERRO_CANCELADO_EDITAR, ERRO_CANCELADO_MOVER, ehCancelado } from "#shared/utils/cancelamento";
import { ApiError } from "../../app/utils/apiFetch";

// Cancelar e reativar pela barra lateral, com a PÁGINA REAL (app/pages/processos.vue) e os componentes reais no happy-dom (Etapa 6). Só o
// entorno é simulado: o runtime do Nuxt ("#app"), o store (useProcessos, com um "servidor" em memória que aplica a regra e devolve o processo
// como o servidor devolveria), o usuário (useAuth, com a regra REAL de permissão), os cadastros, o toast (guarda os avisos) e o casco do
// cabeçalho. Cobre: o ciclo cancelar → reativar na Lista e no Kanban, a barra que continua aberta, o foco ao fechar, os erros do servidor,
// o consultor e os CAMINHOS BLOQUEADOS (formulário, "Mover para…", patch da Lista) de um processo cancelado. Dados fictícios (TESTE).

const estado = vi.hoisted(() => ({
  processos: null as unknown as Ref<Processo[]>,
  user: { role: "operacional" } as { role: string; permissoes?: Record<string, string> },
  consultorNome: null as string | null,
  rota: null as unknown as { path: string; query: Record<string, string> },
  toasts: [] as string[],
  chamadas: [] as Array<{ tipo: string; args: unknown[] }>,
  // Erros a lançar na PRÓXIMA chamada de cada tipo.
  falhas: { cancelar: null as unknown, reativar: null as unknown, mover: null as unknown, patch: null as unknown },
  enviosCancelados: [] as string[],
  seguraCancelar: null as null | Promise<void>,
}));

vi.mock("#app", () => ({
  useRoute: () => estado.rota,
  useRouter: () => ({
    replace: (para: { query?: Record<string, string> }) => {
      estado.rota.query = { ...(para.query ?? {}) };
    },
  }),
  useState: <T>(_chave: string, init?: () => T): Ref<T | undefined> => ref(init ? init() : undefined) as Ref<T | undefined>,
}));

vi.mock("../../app/composables/useProcessos", async () => {
  const { ehCancelado: cancelado } = await import("#shared/utils/cancelamento");
  const { ApiError: Erro } = await import("../../app/utils/apiFetch");
  let versao = 100;
  const achar = (id: string): Processo => {
    const p = estado.processos.value.find((x) => x.id === id);
    if (!p) throw new Erro("Processo não encontrado.", 404);
    return p;
  };
  const trocar = (novo: Processo): Processo => {
    const i = estado.processos.value.findIndex((x) => x.id === novo.id);
    estado.processos.value[i] = novo;
    return novo;
  };
  return {
    useProcessos: () => ({
      processos: estado.processos,
      error: ref(null),
      fetchProcessos: async () => undefined,
      addProcesso: async () => undefined,
      alterarAtualizacoes: async () => undefined,
      removeProcesso: async (id: string) => {
        estado.chamadas.push({ tipo: "remover", args: [id] });
        estado.processos.value = estado.processos.value.filter((p) => p.id !== id);
      },
      patchProcesso: async (id: string, patch: unknown) => {
        estado.chamadas.push({ tipo: "patch", args: [id, patch] });
        if (estado.falhas.patch) throw estado.falhas.patch;
      },
      moverProcesso: async (id: string, status: string, v: string) => {
        estado.chamadas.push({ tipo: "mover", args: [id, status, v] });
        if (estado.falhas.mover) throw estado.falhas.mover;
        return trocar({ ...achar(id), status: status as Processo["status"], updatedAt: `v${++versao}` });
      },
      cancelarProcesso: async (id: string, v: string, motivo: string | null) => {
        estado.chamadas.push({ tipo: "cancelar", args: [id, v, motivo] });
        if (estado.seguraCancelar) await estado.seguraCancelar;
        const falha = estado.falhas.cancelar;
        if (falha) {
          estado.falhas.cancelar = null;
          throw falha;
        }
        const atual = achar(id);
        if (atual.updatedAt !== v) throw new Erro("Este processo foi alterado por outra pessoa. Recarregue e tente de novo.", 409, { code: "VERSAO_DESATUALIZADA" });
        if (cancelado(atual)) throw new Erro("Este processo já está cancelado.", 409);
        return trocar({
          ...atual,
          updatedAt: `v${++versao}`,
          cancelamento: { em: "2026-12-10T15:00:00.000Z", por: "Bruno", ...(motivo ? { motivo } : {}) },
          atualizacoes: [...atual.atualizacoes, { data: "10/12", texto: "Processo cancelado em 10/12." }],
        });
      },
      reativarProcesso: async (id: string, v: string) => {
        estado.chamadas.push({ tipo: "reativar", args: [id, v] });
        const falha = estado.falhas.reativar;
        if (falha) {
          estado.falhas.reativar = null;
          throw falha;
        }
        const atual = achar(id);
        if (atual.updatedAt !== v) throw new Erro("Este processo foi alterado por outra pessoa. Recarregue e tente de novo.", 409, { code: "VERSAO_DESATUALIZADA" });
        const { cancelamento: _tirado, ...resto } = atual;
        return trocar({ ...resto, updatedAt: `v${++versao}`, atualizacoes: [...atual.atualizacoes, { data: "10/12", texto: "Processo reativado em 10/12." }] });
      },
      recarregarProcesso: async (id: string) => {
        estado.chamadas.push({ tipo: "recarregar", args: [id] });
      },
    }),
  };
});

vi.mock("../../app/composables/useFilaDocumentos", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../app/composables/useFilaDocumentos")>();
  return {
    ...real,
    useFilaDocumentos: () => ({
      ...real.useFilaDocumentos(),
      cancelarEnviosDoProcesso: (id: string) => {
        estado.enviosCancelados.push(id);
        real.useFilaDocumentos().cancelarEnviosDoProcesso(id);
      },
    }),
  };
});

vi.mock("../../app/composables/useAuth", async () => {
  const { podeEscrever: escreve } = await import("#shared/utils/permissoesPagina");
  const { ref: r } = await import("vue");
  return {
    useAuth: () => ({
      role: r(estado.user.role),
      consultorNome: r(estado.consultorNome),
      canWrite: (secao: "processos") => escreve(estado.user as never, secao),
      user: r({ ...estado.user, nome: "Bruno" }),
    }),
  };
});

vi.mock("../../app/composables/useCadastrosFollowUp", () => ({
  useCadastrosFollowUp: () => ({
    fornecedores: ref([]),
    despachantes: ref([]),
    transportadoras: ref([]),
    medicamentos: ref([]),
    carregar: async () => "",
  }),
}));
vi.mock("../../app/composables/useConsultores", () => ({
  useConsultores: () => ({ consultores: ref([]), carregarConsultores: async () => "" }),
}));
vi.mock("../../app/composables/useToast", () => ({
  useToast: () => ({ showToast: (texto: string) => estado.toasts.push(texto) }),
}));

vi.mock("../../app/components/GlobalHeader.vue", async () => {
  const { defineComponent: define, h: hh } = await import("vue");
  return {
    default: define({
      props: { title: { type: String, default: "" }, subtitle: { type: String, default: "" } },
      setup: (p, { slots }) => () => hh("div", [hh("p", { id: "cabecalho-subtitulo" }, p.subtitle), slots.filters?.(), slots.tabs?.()]),
    }),
  };
});

import Processos from "../../app/pages/processos.vue";
import { ApiDocumentosFalsa } from "./helpers/apiDocumentosFalsa";

const apiDocumentosFalsa = new ApiDocumentosFalsa();
let restaurarFetchDeDocumentos: (() => void) | undefined;

function proc(id: string, paciente: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente,
    numeroRemessa: 1,
    pasta: `2026 - ${id.replace(/\D/g, "") || "1"}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx", laboratorio: "", brand: "" }],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: `v-${id}`,
    ...extra,
  };
}

// i1/i2 Importação em andamento; i3 Importação entregue; n1 Nacional em andamento; n3 Nacional entregue; c1 Importação cancelado (estava em
// Desembaraço, com motivo e PO); c2 Nacional cancelado (sem motivo).
const LOTE: Processo[] = [
  proc("i1", "Ana Importa", { pasta: "2026 - 11", numeroPo: "PO26-10-0011", status: "desembaraco" }),
  proc("i2", "Bia Importa", { pasta: "2026 - 12" }),
  proc("i3", "Caio Importa", { pasta: "2026 - 13", status: "entregue", datas: { dataEntrega: "2026-11-20" } }),
  proc("n1", "Nina Nacional", { pasta: "2026 - 14", compra: "nacional", status: "elaboracao_fornecedores" }),
  proc("n3", "Nara Nacional", { pasta: "2026 - 15", compra: "nacional", status: "entregue", datas: { dataEntrega: "2026-11-30" } }),
  proc("c1", "Cida Cancelada", { pasta: "2026 - 16", status: "liberado", cancelamento: { em: "2026-12-05T15:00:00.000Z", por: "Cris", motivo: "Paciente desistiu" } }),
  proc("c2", "Caco Cancelado Nacional", { pasta: "2026 - 17", compra: "nacional", status: "em_transito", cancelamento: { em: "2026-12-09T15:00:00.000Z" } }),
];

let app: App | null = null;
let el: HTMLElement | undefined;

const espera = () => new Promise<void>((r) => setTimeout(r, 0));
async function assentar(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await nextTick();
    await espera();
  }
}

async function montarPagina(lote: Processo[] = LOTE): Promise<void> {
  estado.processos = ref(lote.map((p) => structuredClone(p))) as Ref<Processo[]>;
  el = document.createElement("div");
  document.body.appendChild(el);
  app = createApp(defineComponent({ render: () => h(Processos) }));
  app.mount(el);
  await assentar();
}
function desmontar(): void {
  app?.unmount();
  app = null;
  el?.remove();
  el = undefined;
}

beforeEach(() => {
  restaurarFetchDeDocumentos = apiDocumentosFalsa.instalar();
  document.body.innerHTML = "";
  estado.user = { role: "operacional" };
  estado.consultorNome = null;
  estado.rota = reactive({ path: "/processos", query: {} as Record<string, string> });
  estado.toasts = [];
  estado.chamadas = [];
  estado.enviosCancelados = [];
  estado.falhas = { cancelar: null, reativar: null, mover: null, patch: null };
  estado.seguraCancelar = null;
  localStorage.clear();
  localStorage.setItem("followup-visao", "lista");
});
afterEach(() => {
  desmontar();
  restaurarFetchDeDocumentos?.();
  vi.restoreAllMocks();
});

const $ = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const texto = (s: string): string => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();
const noStore = (id: string): Processo => estado.processos.value.find((p) => p.id === id)!;
const chamadasDe = (tipo: string) => estado.chamadas.filter((c) => c.tipo === tipo);

async function clicar(seletor: string): Promise<void> {
  const alvo = $(seletor);
  expect(alvo, seletor).not.toBeNull();
  alvo!.click();
  await assentar();
}
async function abrirGrupos(): Promise<void> {
  for (const b of document.querySelectorAll<HTMLButtonElement>("#processo-group-list > div > button")) {
    if (!b.parentElement!.querySelector("[id^='processo-row-']")) b.click();
  }
  await assentar();
}
async function abrirNaLista(id: string, aba: "andamento" | "entregues" | "cancelados" | "nacional" = "andamento"): Promise<void> {
  await clicar(`#tab-${aba}`);
  if (aba === "andamento") await abrirGrupos();
  // Na aba Entregues o botão da linha tem o id de sempre (btn-toggle-entregue-*); nas outras, btn-linha-processo-*.
  await clicar(aba === "entregues" ? `#btn-toggle-entregue-${id}` : `#btn-linha-processo-${id}`);
  expect($(`#processo-painel-${id}`), `painel de ${id}`).not.toBeNull();
}
async function digitar(valor: string): Promise<void> {
  const campo = $<HTMLTextAreaElement>("#cancelar-motivo")!;
  campo.value = valor;
  campo.dispatchEvent(new Event("input", { bubbles: true }));
  await assentar();
}
async function esperarFoco(): Promise<void> {
  await assentar();
  await espera();
}

describe("cancelar pela barra (Lista)", () => {
  it("o botão abre a janela; 'Voltar' fecha sem gravar e devolve o foco ao botão", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    $<HTMLButtonElement>("#btn-painel-cancelar")!.focus();
    await clicar("#btn-painel-cancelar");
    expect($("#cancelar-modal")).not.toBeNull();
    expect(texto("#cancelar-descricao")).toContain("O processo de Ana Importa sai do andamento");
    expect(texto("#cancelar-lembrete")).toBe("Se houver DIR ou compra com o PO PO26-10-0011, cancele lá também.");
    await clicar("#btn-cancelar-voltar");
    await esperarFoco();
    expect($("#cancelar-modal")).toBeNull();
    expect(chamadasDe("cancelar")).toHaveLength(0);
    expect(noStore("i1").cancelamento).toBeUndefined();
    expect(document.activeElement?.id).toBe("btn-painel-cancelar");
  });

  it("sem motivo: manda a versão do processo e motivo null; o store muda; a barra CONTINUA ABERTA já mostrando o Cancelado", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    expect(chamadasDe("cancelar")).toEqual([{ tipo: "cancelar", args: ["i1", "v-i1", null] }]);
    expect(ehCancelado(noStore("i1"))).toBe(true);
    expect($("#cancelar-modal")).toBeNull();
    // A barra segue aberta, no estado novo.
    expect($("#processo-painel-i1")).not.toBeNull();
    expect(texto("#painel-cancelado-titulo")).toBe("Cancelado em 10/12");
    expect(texto("#painel-cancelado-por")).toBe("por Bruno");
    expect($("#painel-cancelado-motivo")).toBeNull();
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Desembaraço");
    expect($("#painel-status")).toBeNull();
    expect($("#btn-painel-cancelar")).toBeNull();
    expect($("#btn-painel-editar")).toBeNull();
    expect($("[id^='btn-mover-painel-']")).toBeNull();
    expect($("#btn-painel-reativar")).not.toBeNull();
    expect($("#btn-painel-excluir")).not.toBeNull();
    expect(estado.toasts).toContain("Processo cancelado");
    expect(texto("#cancelamento-anuncio")).toBe("Processo de Ana Importa cancelado.");
  });

  it("com motivo (com espaços a mais): vai normalizado e aparece na barra", async () => {
    await montarPagina();
    await abrirNaLista("i2");
    await clicar("#btn-painel-cancelar");
    await digitar("  Paciente   desistiu  ");
    await clicar("#btn-cancelar-confirmar");
    expect(chamadasDe("cancelar")[0]!.args).toEqual(["i2", "v-i2", "Paciente desistiu"]);
    expect(texto("#painel-cancelado-motivo")).toBe("Motivo: Paciente desistiu");
  });

  it("os contadores das abas mudam e o processo passa da lista Em andamento para Cancelados", async () => {
    await montarPagina();
    expect(texto("#tab-andamento")).toBe("Em andamento (2)");
    expect(texto("#tab-cancelados")).toBe("Cancelados (2)");
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    expect(texto("#tab-andamento")).toBe("Em andamento (1)");
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)");
    expect($("#processo-row-i1")).toBeNull();
  });

  it("cancela os envios de documentos em andamento DESTE processo — e só ao cancelar com sucesso", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    estado.falhas.cancelar = new ApiError("Falha qualquer", 500);
    await clicar("#btn-cancelar-confirmar");
    expect(estado.enviosCancelados).toEqual([]);
    await clicar("#btn-cancelar-confirmar");
    expect(estado.enviosCancelados).toEqual(["i1"]);
  });

  it("clique duplo no botão da janela: UMA só chamada ao servidor", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    let solta!: () => void;
    estado.seguraCancelar = new Promise<void>((r) => (solta = r));
    const botao = $<HTMLButtonElement>("#btn-cancelar-confirmar")!;
    botao.click();
    botao.click();
    await assentar();
    // Enviando: botão desabilitado e janela travada.
    expect($<HTMLButtonElement>("#btn-cancelar-confirmar")!.disabled).toBe(true);
    $("#btn-cancelar-voltar")!.click();
    await assentar();
    expect($("#cancelar-modal")).not.toBeNull();
    solta();
    await assentar();
    expect(chamadasDe("cancelar")).toHaveLength(1);
    expect($("#cancelar-modal")).toBeNull();
  });

  it("motivo de 301 caracteres: a janela bloqueia e o servidor nem é chamado; com 300 vai", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    await digitar("a".repeat(301));
    expect($<HTMLButtonElement>("#btn-cancelar-confirmar")!.disabled).toBe(true);
    $("#btn-cancelar-confirmar")!.click();
    await assentar();
    expect(chamadasDe("cancelar")).toHaveLength(0);
    await digitar("a".repeat(300));
    await clicar("#btn-cancelar-confirmar");
    expect(chamadasDe("cancelar")).toHaveLength(1);
    expect((chamadasDe("cancelar")[0]!.args[2] as string).length).toBe(300);
  });

  it("erro do servidor (limite de atualizações): a mensagem fica DENTRO da janela, que continua aberta; nada cancelado", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    await digitar("Teste");
    estado.falhas.cancelar = new ApiError("Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.", 409);
    await clicar("#btn-cancelar-confirmar");
    expect(texto("#cancelar-erro")).toBe("Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.");
    expect($("#cancelar-modal")).not.toBeNull();
    expect($<HTMLTextAreaElement>("#cancelar-motivo")!.value).toBe("Teste");
    expect(noStore("i1").cancelamento).toBeUndefined();
    expect(estado.toasts).toEqual([]);
  });

  it("conflito de versão: recarrega, fecha a janela e avisa 'alterado por outra pessoa' (o comportamento de sempre)", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    estado.falhas.cancelar = new ApiError("Este processo foi alterado por outra pessoa. Recarregue e tente de novo.", 409, { code: CODIGO_VERSAO_DESATUALIZADA });
    await clicar("#btn-cancelar-confirmar");
    expect(chamadasDe("recarregar")).toEqual([{ tipo: "recarregar", args: ["i1"] }]);
    expect($("#cancelar-modal")).toBeNull();
    expect(estado.toasts).toEqual(["Este processo foi alterado por outra pessoa. Confira e tente de novo."]);
  });

  it("alguém cancelou antes: a barra passa a mostrar o Cancelado e o aviso é o do SERVIDOR", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    // O processo é cancelado "por outra pessoa" e a recarga trouxe isso para o store; o POST responde 409 de regra.
    estado.falhas.cancelar = new ApiError("Este processo já está cancelado.", 409);
    const i = estado.processos.value.findIndex((p) => p.id === "i1");
    estado.processos.value[i] = { ...noStore("i1"), cancelamento: { em: "2026-12-10T12:00:00.000Z", por: "Outra" } };
    await assentar();
    // A barra já mudou sozinha (o processo do store é reativo): o botão sumiu e a janela, aberta antes, termina com a mensagem do servidor.
    await clicar("#btn-cancelar-confirmar");
    expect(estado.toasts).toContain("Este processo já está cancelado.");
    expect($("#cancelar-modal")).toBeNull();
    expect($("#painel-cancelado")).not.toBeNull();
  });

  it("Entregue (Importação e Nacional) não tem o botão", async () => {
    await montarPagina();
    await abrirNaLista("i3", "entregues");
    expect($("#btn-painel-cancelar")).toBeNull();
    expect($("#btn-painel-excluir")).not.toBeNull();
    await clicar("#btn-painel-fechar");
    await abrirNaLista("n3", "nacional");
    expect($("#btn-painel-cancelar")).toBeNull();
    expect($("#btn-painel-excluir")).not.toBeNull();
  });

  it("Nacional em andamento tem o botão e cancela como a Importação", async () => {
    await montarPagina();
    await abrirNaLista("n1", "nacional");
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    expect(ehCancelado(noStore("n1"))).toBe(true);
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Em andamento");
    expect(texto("#tab-nacional")).toBe("Nacional (1)");
    expect(texto("#tab-cancelados")).toBe("Cancelados (3)");
  });
});

describe("foco ao fechar a barra depois de cancelar ou reativar", () => {
  it("cancelou e fechou: a linha saiu da aba, o foco vai à linha vizinha (e nunca ao <body>), sem erro no console", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await montarPagina();
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    await clicar("#btn-painel-fechar");
    await esperarFoco();
    expect($("#processo-painel-i1")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.id).toBe("btn-linha-processo-i2");
    expect(erros).not.toHaveBeenCalled();
  });

  it("cancelou o ÚLTIMO da aba e fechou: o foco vai ao campo de busca", async () => {
    await montarPagina([proc("i1", "Ana Importa", { pasta: "2026 - 11" })]);
    await abrirNaLista("i1");
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    await clicar("#btn-painel-fechar");
    await esperarFoco();
    expect(document.activeElement?.id).toBe("processo-search");
  });

  it("depois de cancelar (barra aberta) o foco está no 'Fechar' da barra (o botão de origem sumiu)", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    $<HTMLButtonElement>("#btn-painel-cancelar")!.focus();
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    await esperarFoco();
    expect(document.activeElement?.id).toBe("btn-painel-fechar");
  });

  it("reativou e fechou: a linha saiu de Cancelados e o foco vai à linha vizinha da aba", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-reativar");
    await clicar("#btn-confirm-dialog-confirm");
    await clicar("#btn-painel-fechar");
    await esperarFoco();
    expect(document.activeElement?.id).toBe("btn-linha-processo-c2");
  });
});

describe("reativar pela barra (aba Cancelados)", () => {
  it("o painel do cancelado (Importação): bloco do cancelamento e só 'Reativar processo' e 'Excluir processo'", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    expect(texto("#painel-cancelado-titulo")).toBe("Cancelado em 05/12");
    expect(texto("#painel-cancelado-por")).toBe("por Cris");
    expect(texto("#painel-cancelado-motivo")).toBe("Motivo: Paciente desistiu");
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Liberado");
    expect([...document.querySelectorAll("#painel-bloco-rodape button")].map((b) => b.id)).toEqual(["btn-painel-reativar", "btn-painel-excluir"]);
  });

  it("a confirmação nomeia o status e as aba/coluna; 'Voltar' fecha sem gravar", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-reativar");
    expect(texto("#confirm-dialog-title")).toBe("Reativar processo");
    expect(texto("#confirm-dialog-message")).toBe("Reativar o processo de Cida Cancelada? Ele volta para Liberado e para a aba/coluna correspondente.");
    await clicar("#btn-confirm-dialog-cancel");
    expect($("#confirm-dialog-overlay")).toBeNull();
    expect(chamadasDe("reativar")).toHaveLength(0);
    expect(ehCancelado(noStore("c1"))).toBe(true);
  });

  it("confirmar: manda a versão; o processo volta (sem cancelamento, mesmo status); a barra continua aberta no estado normal; toast", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-reativar");
    await clicar("#btn-confirm-dialog-confirm");
    expect(chamadasDe("reativar")).toEqual([{ tipo: "reativar", args: ["c1", "v-c1"] }]);
    expect(noStore("c1").cancelamento).toBeUndefined();
    expect(noStore("c1").status).toBe("liberado");
    expect($("#processo-painel-c1")).not.toBeNull();
    expect($("#painel-cancelado")).toBeNull();
    expect(texto("#painel-status")).toBe("Liberado");
    expect($("#btn-painel-editar")).not.toBeNull();
    expect($("#btn-painel-cancelar")).not.toBeNull();
    expect($("#btn-painel-reativar")).toBeNull();
    expect(estado.toasts).toContain("Processo reativado");
    expect(texto("#cancelamento-anuncio")).toBe("Processo de Cida Cancelada reativado.");
    expect(texto("#tab-cancelados")).toBe("Cancelados (1)");
    expect(texto("#tab-andamento")).toBe("Em andamento (3)");
  });

  it("Nacional cancelado: volta para 'Em andamento' e a aba Nacional ganha o processo", async () => {
    await montarPagina();
    await abrirNaLista("c2", "cancelados");
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Em andamento");
    expect(texto("#painel-compra")).toBe("Compra nacional");
    await clicar("#btn-painel-reativar");
    expect(texto("#confirm-dialog-message")).toContain("volta para Em andamento");
    await clicar("#btn-confirm-dialog-confirm");
    expect(texto("#tab-nacional")).toBe("Nacional (3)");
    expect(texto("#painel-status")).toBe("Em andamento");
  });

  it("erro do servidor (limite 200): mensagem dentro da janela, janela aberta, processo continua cancelado", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-reativar");
    estado.falhas.reativar = new ApiError("Este processo atingiu o limite de atualizações. Remova alguma antes de reativar.", 409);
    await clicar("#btn-confirm-dialog-confirm");
    expect(texto("#reativar-erro")).toBe("Este processo atingiu o limite de atualizações. Remova alguma antes de reativar.");
    expect($("#confirm-dialog-overlay")).not.toBeNull();
    expect(ehCancelado(noStore("c1"))).toBe(true);
  });

  it("conflito de versão ao reativar: recarrega, fecha e avisa como sempre", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-reativar");
    estado.falhas.reativar = new ApiError("Este processo foi alterado por outra pessoa. Recarregue e tente de novo.", 409, { code: CODIGO_VERSAO_DESATUALIZADA });
    await clicar("#btn-confirm-dialog-confirm");
    expect(chamadasDe("recarregar")).toHaveLength(1);
    expect($("#confirm-dialog-overlay")).toBeNull();
    expect(estado.toasts).toEqual(["Este processo foi alterado por outra pessoa. Confira e tente de novo."]);
  });

  it("clique duplo em 'Reativar': UMA só chamada", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-reativar");
    const botao = $<HTMLButtonElement>("#btn-confirm-dialog-confirm")!;
    botao.click();
    botao.click();
    await assentar();
    expect(chamadasDe("reativar")).toHaveLength(1);
  });
});

describe("ciclo cancelar → reativar: a barra volta ao que era", () => {
  it("o painel de antes e o de depois mostram o mesmo (status, etiqueta, botões), e o processo tem as duas linhas novas nas Atualizações", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    const antes = { status: texto("#painel-status"), rodape: [...document.querySelectorAll("#painel-bloco-rodape button")].map((b) => b.id) };
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    expect(texto("#painel-cancelado-estava-em")).toBe("Estava em: Desembaraço");
    await clicar("#btn-painel-reativar");
    expect(texto("#confirm-dialog-message")).toContain("volta para Desembaraço");
    await clicar("#btn-confirm-dialog-confirm");
    expect(texto("#painel-status")).toBe(antes.status);
    expect([...document.querySelectorAll("#painel-bloco-rodape button")].map((b) => b.id)).toEqual(antes.rodape);
    expect(noStore("i1").status).toBe("desembaraco");
    expect(noStore("i1").cancelamento).toBeUndefined();
    expect(noStore("i1").atualizacoes.map((a) => a.texto)).toEqual(["Processo cancelado em 10/12.", "Processo reativado em 10/12."]);
    expect(estado.toasts).toEqual(["Processo cancelado", "Processo reativado"]);
  });
});

describe("Kanban", () => {
  beforeEach(() => localStorage.setItem("followup-visao", "kanban"));

  it("o card abre a barra e o 'Cancelar processo' tira o card do quadro; a barra segue aberta como cancelada", async () => {
    await montarPagina();
    expect($("#kanban-coluna-desembaraco #processo-card-i1")).not.toBeNull();
    expect($("#kanban-coluna-cancelado #processo-card-i1")).toBeNull();
    await clicar("#processo-card-i1");
    expect($("#processo-painel-i1")).not.toBeNull();
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    // Etapa 7: o card sai da coluna do fluxo e passa a ficar na 6ª coluna, Cancelado (uma só vez, no quadro).
    expect($("#kanban-coluna-desembaraco #processo-card-i1")).toBeNull();
    expect($("#kanban-coluna-cancelado #processo-card-i1")).not.toBeNull();
    expect(document.querySelectorAll("#processo-card-i1")).toHaveLength(1);
    expect($("#processo-painel-i1")).not.toBeNull();
    expect($("#painel-cancelado")).not.toBeNull();
    expect($("#btn-painel-reativar")).not.toBeNull();
  });

  it("fechar a barra de um cancelado no Kanban: o foco não fica perdido (nenhum erro) e o card não volta", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await montarPagina();
    await clicar("#processo-card-i1");
    await clicar("#btn-painel-cancelar");
    await clicar("#btn-cancelar-confirmar");
    await clicar("#btn-painel-fechar");
    await esperarFoco();
    expect(document.activeElement).not.toBeNull();
    // Etapa 7: o card não volta à coluna do fluxo; fica só na coluna Cancelado.
    expect($("#kanban-coluna-desembaraco #processo-card-i1")).toBeNull();
    expect($("#kanban-coluna-cancelado #processo-card-i1")).not.toBeNull();
    expect(document.querySelectorAll("#processo-card-i1")).toHaveLength(1);
    expect(erros).not.toHaveBeenCalled();
  });

  it("abrir um cancelado pelo endereço (?processo=) mostra a barra dele, só leitura, com Reativar", async () => {
    estado.rota.query = { processo: "c1" };
    await montarPagina();
    await assentar();
    expect($("#processo-painel-c1")).not.toBeNull();
    expect($("#painel-cancelado")).not.toBeNull();
    expect($("#btn-painel-reativar")).not.toBeNull();
    expect($("#btn-painel-editar")).toBeNull();
  });
});

describe("consultor e conta só-leitura", () => {
  it("consultor: abre o cancelado e vê o bloco, mas nenhum botão de Cancelar/Reativar/Excluir; no processo normal, nenhum Cancelar", async () => {
    estado.user = { role: "consultor" };
    estado.consultorNome = "Dani";
    await montarPagina();
    await abrirNaLista("i1");
    expect($("#btn-painel-cancelar")).toBeNull();
    expect($("#painel-bloco-rodape")).toBeNull();
    await clicar("#btn-painel-fechar");
    await abrirNaLista("c1", "cancelados");
    expect($("#painel-cancelado")).not.toBeNull();
    expect($("#btn-painel-reativar")).toBeNull();
    expect($("#btn-painel-excluir")).toBeNull();
    expect($("#painel-bloco-rodape")).toBeNull();
    expect(chamadasDe("cancelar")).toHaveLength(0);
  });

  it("conta só-leitura: o mesmo", async () => {
    estado.user = { role: "operacional", permissoes: { processos: "leitura" } };
    await montarPagina();
    await abrirNaLista("i1");
    expect($("#btn-painel-cancelar")).toBeNull();
    await clicar("#btn-painel-fechar");
    await abrirNaLista("c1", "cancelados");
    expect($("#btn-painel-reativar")).toBeNull();
    expect($("#painel-cancelado")).not.toBeNull();
  });
});

// ── Caminhos bloqueados de um processo cancelado ─────────────────────────────────────────────────────────────
// A barra emite `edit`, `mover` etc. para a página. Um clique "velho" (o botão foi desenhado antes do cancelamento chegar) não pode abrir o
// formulário nem pedir o mover: as guardas da página e do useMoverProcesso recusam, com a mensagem do servidor.
function instanciaDoPainel(): { emit: (evento: string, ...args: unknown[]) => void } {
  const overlay = $("#processo-painel-overlay") as unknown as { __vueParentComponent?: { emit: (e: string, ...a: unknown[]) => void } };
  expect(overlay?.__vueParentComponent, "instância do painel").toBeTruthy();
  return overlay.__vueParentComponent!;
}

describe("caminhos bloqueados de um processo cancelado", () => {
  it("formulário de edição: um `edit` velho da barra NÃO abre o formulário e avisa 'Processo cancelado. Reative para editar.'", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    instanciaDoPainel().emit("edit", noStore("c1"));
    await assentar();
    expect($("#processo-form-modal-overlay")).toBeNull();
    expect(estado.toasts).toEqual([ERRO_CANCELADO_EDITAR]);
  });

  it("formulário: o objeto do `edit` pode ser a versão VELHA (sem cancelamento) — vale o que o store sabe", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    const velho = { ...noStore("c1") };
    delete velho.cancelamento;
    instanciaDoPainel().emit("edit", velho);
    await assentar();
    expect($("#processo-form-modal-overlay")).toBeNull();
    expect(estado.toasts).toEqual([ERRO_CANCELADO_EDITAR]);
  });

  it("controle: o `edit` de um processo NÃO cancelado abre o formulário", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    $("#btn-painel-editar")!.click();
    await assentar();
    expect($("#processo-form-modal-overlay")).not.toBeNull();
    expect(estado.toasts).toEqual([]);
  });

  it("'Mover para…': um `mover` velho NÃO abre a confirmação, não chama o servidor e avisa 'Processo cancelado. Reative para mover.'", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    instanciaDoPainel().emit("mover", noStore("c1"), "entregue");
    await assentar();
    expect($("#confirm-dialog-overlay")).toBeNull();
    expect($("#entrega-modal-overlay")).toBeNull();
    expect(chamadasDe("mover")).toHaveLength(0);
    expect(estado.toasts).toEqual([ERRO_CANCELADO_MOVER]);
  });

  it("a barra aberta de um processo normal que é cancelado por outra pessoa vira só leitura NA HORA (Editar e Mover somem)", async () => {
    await montarPagina();
    await abrirNaLista("i1");
    expect($("#btn-painel-editar")).not.toBeNull();
    const i = estado.processos.value.findIndex((p) => p.id === "i1");
    estado.processos.value[i] = { ...noStore("i1"), cancelamento: { em: "2026-12-10T12:00:00.000Z", por: "Outra" } };
    await assentar();
    expect($("#btn-painel-editar")).toBeNull();
    expect($("[id^='btn-mover-painel-']")).toBeNull();
    expect($("#painel-cancelado")).not.toBeNull();
    expect($("#form-nova-atualizacao-i1")).toBeNull();
    expect($("#btn-documentos-anexar")).toBeNull();
  });

  it("alteração pela Lista (`patch` da lista de Entregues): um processo cancelado não é alterado", async () => {
    await montarPagina();
    await clicar("#tab-entregues");
    const lista = $("#processo-delivered-list") as unknown as { __vueParentComponent?: { emit: (e: string, ...a: unknown[]) => void } };
    expect(lista?.__vueParentComponent, "instância da lista").toBeTruthy();
    // O processo i3 é cancelado por outra pessoa e o clique "velho" na lista chega depois.
    const i = estado.processos.value.findIndex((p) => p.id === "i3");
    estado.processos.value[i] = { ...noStore("i3"), cancelamento: { em: "2026-12-10T12:00:00.000Z" } };
    lista.__vueParentComponent!.emit("patch", "i3", { statusPagamento: "pago" });
    await assentar();
    expect(chamadasDe("patch")).toHaveLength(0);
    expect(estado.toasts).toEqual([ERRO_CANCELADO_EDITAR]);
  });

  it("controle: o `patch` de um processo normal grava", async () => {
    await montarPagina();
    await clicar("#tab-entregues");
    const lista = $("#processo-delivered-list") as unknown as { __vueParentComponent?: { emit: (e: string, ...a: unknown[]) => void } };
    lista.__vueParentComponent!.emit("patch", "i3", { statusPagamento: "pago" });
    await assentar();
    expect(chamadasDe("patch")).toHaveLength(1);
  });

  it("Excluir continua valendo no cancelado: a confirmação de sempre e o processo some", async () => {
    await montarPagina();
    await abrirNaLista("c1", "cancelados");
    await clicar("#btn-painel-excluir");
    expect(texto("#confirm-dialog-title")).toBe("Excluir processo");
    await clicar("#btn-confirm-dialog-confirm");
    expect(chamadasDe("remover")).toEqual([{ tipo: "remover", args: ["c1"] }]);
    expect(noStore("c1")).toBeUndefined();
    expect(estado.toasts).toContain("Processo removido");
  });

  it("não há botão de cancelar nem reativar nas LINHAS das listas (só na barra)", async () => {
    await montarPagina();
    await abrirGrupos();
    expect(document.querySelector("#processo-group-list [id*='cancelar'], #processo-group-list [id*='reativar']")).toBeNull();
    await clicar("#tab-cancelados");
    expect(document.querySelector("#processo-cancelado-list [id^='btn-']:not([id^='btn-linha-processo-'])")).toBeNull();
  });
});
