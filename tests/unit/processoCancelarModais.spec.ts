// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, reactive } from "vue";
import type { Processo } from "#shared/types/processo";
import ProcessoCancelarModal from "../../app/components/processos/ProcessoCancelarModal.vue";
import ProcessoReativarModal from "../../app/components/processos/ProcessoReativarModal.vue";

// As duas confirmações da barra lateral (Etapa 6), componentes reais no happy-dom: "Cancelar processo" (motivo opcional de até 300, lembrete
// de DIR/compra, enviando, erro do servidor, foco, Esc, Tab preso, rolagem travada) e "Reativar processo" (o ConfirmDialog com o status
// a que volta). Quem grava é o composable (useCancelarProcesso.spec.ts): aqui só o que a janela mostra e emite. Dados fictícios (TESTE).

const montados: Array<{ unmount: () => void; el: HTMLElement }> = [];
const ESPERA = () => new Promise<void>((r) => setTimeout(r, 0));
async function assentar(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await nextTick();
    await ESPERA();
  }
}

interface Props {
  paciente?: string;
  numeroPo?: string;
  enviando?: boolean;
  erro?: string;
}
interface Montado {
  props: Props;
  confirm: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  desmontar: () => Promise<void>;
}

// Um "botão de origem" como o do rodapé da barra: o foco sai dele ao abrir e deve voltar a ele ao fechar.
function origem(): HTMLButtonElement {
  const b = document.createElement("button");
  b.id = "btn-painel-cancelar";
  b.textContent = "Cancelar processo (origem)";
  document.body.appendChild(b);
  b.focus();
  return b;
}

async function abrirCancelar(inicial: Props = {}): Promise<Montado> {
  const props = reactive<Props>({ paciente: "TESTE Maria", numeroPo: "PO26-10-0471", enviando: false, erro: "", ...inicial });
  const confirm = vi.fn();
  const close = vi.fn();
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(
    defineComponent({
      setup: () => () => h(ProcessoCancelarModal, { paciente: props.paciente!, numeroPo: props.numeroPo, enviando: props.enviando, erro: props.erro, onConfirm: confirm, onClose: close }),
    }),
  );
  app.mount(el);
  let desmontado = false;
  const desmontar = async (): Promise<void> => {
    if (desmontado) return;
    desmontado = true;
    app.unmount();
    await ESPERA();
  };
  montados.push({ unmount: () => void desmontar(), el });
  await assentar();
  return { props, confirm, close, desmontar };
}

async function abrirReativar(processo: Partial<Processo> = {}, inicial: { enviando?: boolean; erro?: string } = {}): Promise<Montado> {
  const props = reactive<Props>({ enviando: false, erro: "", ...inicial });
  const confirm = vi.fn();
  const close = vi.fn();
  const p: Processo = {
    id: "p1",
    paciente: "TESTE Maria",
    numeroRemessa: 1,
    pasta: "2026 - 1",
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [],
    status: "liberado",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "v1",
    cancelamento: { em: "2026-12-09T15:00:00.000Z" },
    ...processo,
  };
  const el = document.createElement("div");
  document.body.appendChild(el);
  const app = createApp(
    defineComponent({
      setup: () => () => h(ProcessoReativarModal, { processo: p, enviando: props.enviando, erro: props.erro, onConfirm: confirm, onClose: close }),
    }),
  );
  app.mount(el);
  let desmontado = false;
  const desmontar = async (): Promise<void> => {
    if (desmontado) return;
    desmontado = true;
    app.unmount();
    await ESPERA();
  };
  montados.push({ unmount: () => void desmontar(), el });
  await assentar();
  return { props, confirm, close, desmontar };
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});
afterEach(() => {
  while (montados.length) {
    const m = montados.pop()!;
    m.unmount();
    m.el.remove();
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const $ = <T extends HTMLElement = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
const texto = (s: string): string => ($(s)?.textContent ?? "").replace(/\s+/g, " ").trim();
async function digitar(valor: string): Promise<void> {
  const campo = $<HTMLTextAreaElement>("#cancelar-motivo")!;
  campo.value = valor;
  campo.dispatchEvent(new Event("input", { bubbles: true }));
  await assentar();
}
const confirmar = () => $<HTMLButtonElement>("#btn-cancelar-confirmar")!;
const tecla = (key: string, extra: KeyboardEventInit = {}) =>
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));

describe("Cancelar processo — o que a janela mostra", () => {
  it("título, texto da regra com o paciente, rótulo do campo e os dois botões", async () => {
    await abrirCancelar();
    expect(texto("#cancelar-titulo")).toBe("Cancelar processo");
    expect(texto("#cancelar-descricao")).toBe("O processo de TESTE Maria sai do andamento e vai para a aba Cancelados. Você pode reativá-lo depois.");
    expect(document.querySelector("label[for='cancelar-motivo']")?.textContent).toBe("Motivo (opcional)");
    expect(texto("#btn-cancelar-voltar")).toBe("Voltar");
    expect(texto("#btn-cancelar-confirmar")).toBe("Cancelar processo");
  });

  it("lembrete com o PO quando existe", async () => {
    await abrirCancelar({ numeroPo: "PO26-10-0471" });
    expect(texto("#cancelar-lembrete")).toBe("Se houver DIR ou compra com o PO PO26-10-0471, cancele lá também.");
  });

  it("lembrete sem PO (vazio ou só espaços): 'deste processo'", async () => {
    await abrirCancelar({ numeroPo: "" });
    expect(texto("#cancelar-lembrete")).toBe("Se houver DIR ou compra deste processo, cancele lá também.");
    document.body.innerHTML = "";
    await abrirCancelar({ numeroPo: "   " });
    expect(texto("#cancelar-lembrete")).toBe("Se houver DIR ou compra deste processo, cancele lá também.");
  });

  it("é um diálogo acessível: role=dialog, aria-modal, nomeado pelo título e descrito pelo texto", async () => {
    await abrirCancelar();
    const form = $("#cancelar-modal")!;
    expect(form.getAttribute("role")).toBe("dialog");
    expect(form.getAttribute("aria-modal")).toBe("true");
    expect(form.getAttribute("aria-labelledby")).toBe("cancelar-titulo");
    expect(form.getAttribute("aria-describedby")).toBe("cancelar-descricao");
  });

  it("nome do paciente comprido e sem espaços quebra a linha (não estoura os 320px)", async () => {
    await abrirCancelar({ paciente: "X".repeat(120) });
    expect($("#cancelar-descricao")!.className).toContain("break-words");
    expect($("#cancelar-lembrete")!.className).toContain("break-words");
  });

  it("alvos de toque: botões de 44px abaixo de lg", async () => {
    await abrirCancelar();
    expect($("#btn-cancelar-voltar")!.className).toContain("min-h-11");
    expect(confirmar().className).toContain("min-h-11");
  });

  it("o campo em 16px abaixo de lg (o iPhone não dá zoom) e sem maxlength (o texto colado não some em silêncio)", async () => {
    await abrirCancelar();
    const campo = $<HTMLTextAreaElement>("#cancelar-motivo")!;
    expect(campo.className).toContain("text-[16px]");
    expect(campo.hasAttribute("maxlength")).toBe(false);
  });
});

describe("Cancelar processo — o motivo (opcional, até 300)", () => {
  it("vazio: o botão está habilitado e `confirm` sai com texto vazio", async () => {
    const m = await abrirCancelar();
    expect(confirmar().disabled).toBe(false);
    expect(texto("#cancelar-motivo-contador")).toBe("0/300");
    confirmar().click();
    expect(m.confirm).toHaveBeenCalledTimes(1);
    expect(m.confirm).toHaveBeenCalledWith("");
  });

  it("só espaços: habilitado; contador 0/300 (conta o que será gravado)", async () => {
    const m = await abrirCancelar();
    await digitar("     ");
    expect(texto("#cancelar-motivo-contador")).toBe("0/300");
    expect(confirmar().disabled).toBe(false);
    confirmar().click();
    expect(m.confirm).toHaveBeenCalledTimes(1);
  });

  it("com texto: o contador acompanha e `confirm` leva o texto digitado", async () => {
    const m = await abrirCancelar();
    await digitar("Paciente desistiu");
    expect(texto("#cancelar-motivo-contador")).toBe("17/300");
    confirmar().click();
    expect(m.confirm).toHaveBeenCalledWith("Paciente desistiu");
  });

  it("300 caracteres: passa, sem aviso, e o contador mostra 300/300", async () => {
    const m = await abrirCancelar();
    await digitar("a".repeat(300));
    expect(texto("#cancelar-motivo-contador")).toBe("300/300");
    expect(texto("#cancelar-motivo-aviso")).toBe("");
    expect(confirmar().disabled).toBe(false);
    confirmar().click();
    expect(m.confirm).toHaveBeenCalledTimes(1);
  });

  it("301 caracteres (texto colado): NÃO é cortado, o aviso diz quantos apagar, o contador fica em alerta e o botão bloqueia", async () => {
    const m = await abrirCancelar();
    await digitar("a".repeat(301));
    expect($<HTMLTextAreaElement>("#cancelar-motivo")!.value.length).toBe(301);
    expect(texto("#cancelar-motivo-aviso")).toBe("O motivo passou de 300 caracteres. Apague 1 para continuar.");
    expect($("#cancelar-motivo-aviso")!.getAttribute("role")).toBe("alert");
    expect(texto("#cancelar-motivo-contador")).toBe("301/300");
    expect($("#cancelar-motivo-contador")!.className).toContain("text-danger");
    expect($("#cancelar-motivo")!.getAttribute("aria-invalid")).toBe("true");
    expect(confirmar().disabled).toBe(true);
    confirmar().click();
    // Enter dentro do formulário também não passa.
    $("#cancelar-modal")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it("colado muito maior (450): 'Apague 150'; apagando até 300 o botão volta", async () => {
    await abrirCancelar();
    await digitar("a".repeat(450));
    expect(texto("#cancelar-motivo-aviso")).toContain("Apague 150");
    await digitar("a".repeat(300));
    expect(texto("#cancelar-motivo-aviso")).toBe("");
    expect(confirmar().disabled).toBe(false);
  });

  it("emoji conta 1: 300 emojis passam, 301 não", async () => {
    await abrirCancelar();
    await digitar("😀".repeat(300));
    expect(confirmar().disabled).toBe(false);
    await digitar("😀".repeat(301));
    expect(confirmar().disabled).toBe(true);
  });

  it("o aviso e o contador são ligados ao campo (aria-describedby)", async () => {
    await abrirCancelar();
    expect($("#cancelar-motivo")!.getAttribute("aria-describedby")).toBe("cancelar-motivo-contador cancelar-motivo-aviso");
  });
});

describe("Cancelar processo — enviando e erro do servidor", () => {
  it("enviando: botão desabilitado com spinner, campo e 'Voltar' travados, aria-busy", async () => {
    const m = await abrirCancelar();
    m.props.enviando = true;
    await assentar();
    expect(confirmar().disabled).toBe(true);
    expect(confirmar().querySelector("svg.animate-spin")).not.toBeNull();
    expect($<HTMLButtonElement>("#btn-cancelar-voltar")!.disabled).toBe(true);
    expect($<HTMLTextAreaElement>("#cancelar-motivo")!.disabled).toBe(true);
    expect($("#cancelar-modal")!.getAttribute("aria-busy")).toBe("true");
  });

  it("enviando: clique no botão e Enter não emitem de novo; 'Voltar', Esc e clique fora não fecham", async () => {
    const m = await abrirCancelar();
    confirmar().click();
    expect(m.confirm).toHaveBeenCalledTimes(1);
    m.props.enviando = true;
    await assentar();
    confirmar().click();
    $("#cancelar-modal")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(m.confirm).toHaveBeenCalledTimes(1);
    $("#btn-cancelar-voltar")!.click();
    tecla("Escape");
    $("#cancelar-modal-overlay")!.click();
    expect(m.close).not.toHaveBeenCalled();
  });

  it("erro do servidor: a mensagem aparece DENTRO da janela (role=alert), que continua aberta com o texto digitado", async () => {
    const m = await abrirCancelar();
    await digitar("Paciente desistiu");
    m.props.erro = "Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.";
    await assentar();
    expect(texto("#cancelar-erro")).toBe("Este processo atingiu o limite de atualizações. Remova alguma antes de cancelar.");
    expect($("#cancelar-erro")!.getAttribute("role")).toBe("alert");
    expect($("#cancelar-modal")).not.toBeNull();
    expect($<HTMLTextAreaElement>("#cancelar-motivo")!.value).toBe("Paciente desistiu");
    expect(confirmar().disabled).toBe(false);
    expect(m.close).not.toHaveBeenCalled();
  });

  it("sem erro, o bloco do erro não existe", async () => {
    await abrirCancelar();
    expect($("#cancelar-erro")).toBeNull();
  });
});

describe("Cancelar processo — foco, Esc, Tab e rolagem", () => {
  it("o foco vai ao campo Motivo ao abrir", async () => {
    origem();
    await abrirCancelar();
    expect(document.activeElement?.id).toBe("cancelar-motivo");
  });

  it("Esc fecha (emite `close`) e nada é gravado", async () => {
    const m = await abrirCancelar();
    tecla("Escape");
    expect(m.close).toHaveBeenCalledTimes(1);
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it("'Voltar' e o clique fora fecham", async () => {
    const m = await abrirCancelar();
    $("#btn-cancelar-voltar")!.click();
    expect(m.close).toHaveBeenCalledTimes(1);
    $("#cancelar-modal-overlay")!.click();
    expect(m.close).toHaveBeenCalledTimes(2);
  });

  it("clique DENTRO da janela não fecha", async () => {
    const m = await abrirCancelar();
    $("#cancelar-modal")!.click();
    expect(m.close).not.toHaveBeenCalled();
  });

  it("Tab no último volta ao primeiro; Shift+Tab no primeiro vai ao último (foco preso)", async () => {
    await abrirCancelar();
    confirmar().focus();
    tecla("Tab");
    expect(document.activeElement?.id).toBe("cancelar-motivo");
    $<HTMLTextAreaElement>("#cancelar-motivo")!.focus();
    tecla("Tab", { shiftKey: true });
    expect(document.activeElement?.id).toBe("btn-cancelar-confirmar");
  });

  it("trava a rolagem da página enquanto aberta e a solta ao fechar", async () => {
    const m = await abrirCancelar();
    expect(document.body.style.overflow).toBe("hidden");
    await m.desmontar();
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("ao fechar, o foco volta ao botão de onde saiu", async () => {
    const botao = origem();
    const m = await abrirCancelar();
    expect(document.activeElement).not.toBe(botao);
    await m.desmontar();
    expect(document.activeElement).toBe(botao);
  });

  it("ao fechar com o botão de origem já fora da tela (o processo foi cancelado): o foco vai ao 'Fechar' da barra", async () => {
    const botao = origem();
    const fechar = document.createElement("button");
    fechar.id = "btn-painel-fechar";
    document.body.appendChild(fechar);
    const m = await abrirCancelar();
    botao.remove();
    await m.desmontar();
    expect(document.activeElement).toBe(fechar);
  });
});

describe("Reativar processo", () => {
  it("título, texto com o status a que volta, 'Voltar' e 'Reativar'", async () => {
    await abrirReativar({ paciente: "TESTE Maria", status: "liberado" });
    expect(texto("#confirm-dialog-title")).toBe("Reativar processo");
    expect(texto("#confirm-dialog-message")).toBe("Reativar o processo de TESTE Maria? Ele volta para Liberado e para a aba/coluna correspondente.");
    expect(texto("#btn-confirm-dialog-cancel")).toBe("Voltar");
    expect(texto("#btn-confirm-dialog-confirm")).toBe("Reativar");
  });

  it("Nacional: o status que volta é 'Em andamento' (mesmo com Desembaraço guardado)", async () => {
    await abrirReativar({ compra: "nacional", status: "desembaraco" });
    expect(texto("#confirm-dialog-message")).toContain("volta para Em andamento");
  });

  it("status legado: nomeia o equivalente que as telas mostram, nunca 'undefined'", async () => {
    await abrirReativar({ status: "outro" as never });
    expect(texto("#confirm-dialog-message")).toMatch(/volta para \S+ e para a aba/);
    expect(texto("#confirm-dialog-message")).not.toMatch(/undefined|null/);
  });

  it("é um alertdialog acessível com o foco inicial em 'Voltar' (o gesto seguro)", async () => {
    await abrirReativar();
    expect($("#confirm-dialog-overlay > div")!.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement?.id).toBe("btn-confirm-dialog-cancel");
  });

  it("'Reativar' emite `confirm`; 'Voltar' e Esc emitem `close`", async () => {
    const m = await abrirReativar();
    $("#btn-confirm-dialog-confirm")!.click();
    expect(m.confirm).toHaveBeenCalledTimes(1);
    $("#btn-confirm-dialog-cancel")!.click();
    expect(m.close).toHaveBeenCalledTimes(1);
    tecla("Escape");
    expect(m.close).toHaveBeenCalledTimes(2);
  });

  it("enviando: 'Reativar' desabilitado com spinner e a janela não fecha (Esc, 'Voltar')", async () => {
    const m = await abrirReativar({}, { enviando: true });
    expect($<HTMLButtonElement>("#btn-confirm-dialog-confirm")!.disabled).toBe(true);
    expect($("#btn-confirm-dialog-confirm svg.animate-spin")).not.toBeNull();
    $("#btn-confirm-dialog-cancel")!.click();
    tecla("Escape");
    expect(m.close).not.toHaveBeenCalled();
    $("#btn-confirm-dialog-confirm")!.click();
    expect(m.confirm).not.toHaveBeenCalled();
  });

  it("erro do servidor: a mensagem aparece dentro da janela (role=alert) e a janela continua aberta", async () => {
    const m = await abrirReativar({}, { erro: "Este processo atingiu o limite de atualizações. Remova alguma antes de reativar." });
    expect(texto("#reativar-erro")).toBe("Este processo atingiu o limite de atualizações. Remova alguma antes de reativar.");
    expect($("#reativar-erro")!.getAttribute("role")).toBe("alert");
    expect($("#confirm-dialog-overlay")).not.toBeNull();
    expect(m.close).not.toHaveBeenCalled();
  });

  it("sem erro, o bloco do erro não existe", async () => {
    await abrirReativar();
    expect($("#reativar-erro")).toBeNull();
  });

  it("ao fechar, o foco volta ao botão de origem; sem ele, ao 'Fechar' da barra", async () => {
    const botao = origem();
    botao.id = "btn-painel-reativar";
    const m = await abrirReativar();
    await m.desmontar();
    expect(document.activeElement).toBe(botao);

    document.body.innerHTML = "";
    const b2 = origem();
    const fechar = document.createElement("button");
    fechar.id = "btn-painel-fechar";
    document.body.appendChild(fechar);
    const m2 = await abrirReativar();
    b2.remove();
    await m2.desmontar();
    expect(document.activeElement).toBe(fechar);
  });
});
