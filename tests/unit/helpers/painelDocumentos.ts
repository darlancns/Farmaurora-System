import { createApp, defineComponent, h, nextTick, reactive, type App } from "vue";
import { vi } from "vitest";
import type { Processo } from "../../../shared/types/processo";
import ProcessoPainel from "../../../app/components/processos/ProcessoPainel.vue";

// Apoio dos specs de componente da seção Documentos: monta a barra lateral REAL (ProcessoPainel) com um processo de mentira, e traz os
// helpers de arrasto, de escolha de arquivos e de observador de interseção (as miniaturas só carregam quando o cartão aparece na tela).

export const PROCESSO_ID = "proc_teste";

export function processoDeTeste(extra: Partial<Processo> = {}): Processo {
  return {
    id: PROCESSO_ID,
    paciente: "Maria Aparecida",
    numeroRemessa: 1,
    pasta: "2026 - 366",
    numeroPo: "PO-26-0471",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    fornecedor: "Poros - Turquia",
    modalEnvio: "Air Cargo",
    companhiaAerea: "Lufthansa",
    numeroAwb: "957-12345678",
    despachante: "Marcelo Lima",
    transportadoraNacional: { nome: "AJC", cotacao: "COT-9", valor: 1500 },
    localEntrega: "Clínica X",
    numeroProcesso: "25BR0001",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "em_transito",
    datas: { dataCompraPO: "05/08", previsaoEntrega: "28/08" },
    pendencias: ["Enviar laudo"],
    atualizacoes: [{ data: "31/08", texto: "Carga embarcada." }],
    createdAt: "",
    updatedAt: "v1",
    ...extra,
  };
}

export interface PainelMontado {
  el: HTMLElement;
  app: App;
  processo: Processo;
  eventos: { close: number; delete: string[]; edit: number };
  desmontar: () => void;
}

const montados: PainelMontado[] = [];

/** Monta a barra do processo. Devolve o que os testes precisam (e `desmontar`, que também limpa o DOM). */
export function montarPainel(opcoes: { readonly?: boolean; processo?: Processo } = {}): PainelMontado {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const processo = reactive(opcoes.processo ?? processoDeTeste()) as Processo;
  const eventos = { close: 0, delete: [] as string[], edit: 0 };
  const app = createApp(
    defineComponent({
      setup: () => () =>
        h(ProcessoPainel, {
          processo,
          readonly: opcoes.readonly ?? false,
          onClose: () => void (eventos.close += 1),
          onDelete: (id: string) => void eventos.delete.push(id),
          onEdit: () => void (eventos.edit += 1),
        }),
    }),
  );
  app.mount(el);
  const montado: PainelMontado = {
    el,
    app,
    processo,
    eventos,
    desmontar: () => {
      app.unmount();
      el.remove();
    },
  };
  montados.push(montado);
  return montado;
}

export function limparPaineis(): void {
  while (montados.length) {
    const m = montados.pop()!;
    try {
      m.app.unmount();
    } catch {
      // já desmontado
    }
    m.el.remove();
  }
  document.body.innerHTML = "";
}

/** Espera o DOM assentar (a lista carregou, o envio andou...). */
export async function assentar(vezes = 3): Promise<void> {
  for (let i = 0; i < vezes; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r, 0));
  }
}

export const $ = <T extends HTMLElement = HTMLElement>(seletor: string): T | null => document.querySelector<T>(seletor);
export const $$ = <T extends HTMLElement = HTMLElement>(seletor: string): T[] => [...document.querySelectorAll<T>(seletor)];
export const texto = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

// ── Escolher arquivos e arrastar ────────────────────────────────────────────────────────────────────────────

export function arquivo(name: string, bytes = 1000, type = "application/pdf"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

/** Escolhe arquivos no <input type=file> (como o seletor do navegador faria) e dispara o `change`. */
export function escolherArquivos(arquivos: File[], seletor = "#input-documentos-arquivos"): HTMLInputElement {
  const input = $<HTMLInputElement>(seletor)!;
  Object.defineProperty(input, "files", { value: arquivos, configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return input;
}

export function eventoDeArrasto(tipo: "dragenter" | "dragover" | "dragleave" | "drop", opcoes: { arquivos?: File[]; tipos?: string[] } = {}): DragEvent {
  const arquivos = opcoes.arquivos ?? [];
  const tipos = opcoes.tipos ?? (arquivos.length ? ["Files"] : []);
  const e = new Event(tipo, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(e, "dataTransfer", { value: { types: tipos, files: arquivos, dropEffect: "copy" }, configurable: true });
  return e;
}

/** Solta (dragenter + dragover + drop) arquivos sobre `alvo`. Devolve o evento do drop. */
export function soltarArquivos(alvo: Element, arquivos: File[]): DragEvent {
  alvo.dispatchEvent(eventoDeArrasto("dragenter", { arquivos }));
  alvo.dispatchEvent(eventoDeArrasto("dragover", { arquivos }));
  const drop = eventoDeArrasto("drop", { arquivos });
  alvo.dispatchEvent(drop);
  return drop;
}

// ── IntersectionObserver falso ──────────────────────────────────────────────────────────────────────────────

export class ObservadorFalso {
  static todos: ObservadorFalso[] = [];
  alvos = new Set<Element>();
  desconectado = false;
  constructor(readonly chamada: IntersectionObserverCallback) {
    ObservadorFalso.todos.push(this);
  }
  observe(el: Element): void {
    this.alvos.add(el);
  }
  unobserve(el: Element): void {
    this.alvos.delete(el);
  }
  disconnect(): void {
    this.desconectado = true;
    this.alvos.clear();
  }
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
  /** O cartão apareceu na tela. */
  aparecer(el: Element): void {
    this.chamada([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

export function instalarObservadorFalso(): void {
  ObservadorFalso.todos = [];
  vi.stubGlobal("IntersectionObserver", ObservadorFalso);
}

/** Faz todos os cartões (ainda observados) aparecerem na tela. */
export function aparecerTodos(): void {
  for (const o of [...ObservadorFalso.todos]) for (const alvo of [...o.alvos]) o.aparecer(alvo);
}
