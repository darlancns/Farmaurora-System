import { ref } from "vue";
import type { Processo } from "#shared/types/processo";
import {
  CODIGO_VERSAO_DESATUALIZADA,
  erroPodeCancelar,
  erroPodeReativar,
  normalizarMotivoCancelamento,
} from "#shared/utils/cancelamento";
import { ApiError, codigoDoErro } from "../utils/apiFetch";
import { getErrorMessage } from "../utils/errorMessages";
import { MENSAGEM_MOVER_CONFLITO } from "./useMoverProcesso";

export type TipoPedidoCancelamento = "cancelar" | "reativar";

export interface PedidoCancelamento {
  tipo: TipoPedidoCancelamento;
  processo: Processo;
}

export interface DependenciasCancelar {
  /** Só quem escreve em "processos" (administrador, operacional, sócio) cancela e reativa. */
  podeEditar: () => boolean;
  /** Processo atual do store (a versão mais recente que a tela tem). */
  obter: (id: string) => Processo | undefined;
  /** POST /cancelar: devolve o processo gravado (já no store). `motivo` já normalizado ou null. */
  cancelar: (id: string, versao: string, motivo: string | null) => Promise<Processo>;
  /** POST /reativar: devolve o processo gravado (já no store). */
  reativar: (id: string, versao: string) => Promise<Processo>;
  recarregar: (id: string) => Promise<void>;
  /** Cancela os envios de documentos em andamento do processo (useFilaDocumentos().cancelarEnviosDoProcesso). */
  cancelarEnvios: (processoId: string) => void;
  toast: (texto: string) => void;
}

/**
 * Fluxo ÚNICO de cancelar e reativar um processo, só pela barra lateral (nem arrastar, nem o formulário, nem o Status):
 *  1. `abrirCancelar(processo)` / `abrirReativar(processo)` abre a confirmação (`pedido`). Nada é gravado. Quem não escreve, o processo
 *     Entregue (ao cancelar) e o que já está no estado de destino (a regra de shared/utils/cancelamento.ts) não abrem: só o aviso;
 *  2. `cancelar(processo, motivo?)` / `reativar(processo)` mandam o POST com a versão que a tela tem AGORA. `enviando` vira true de
 *     forma síncrona: um 2º clique (ou Enter) não envia de novo. O motivo é normalizado como no servidor (vazio = sem motivo; mais de
 *     300 caracteres = erro na própria confirmação, sem ir à rede);
 *  3. sucesso: o store já tem o processo novo (Lista, Kanban e barra mudam juntos), a confirmação fecha, os envios de documentos em
 *     andamento do processo são cancelados (só ao cancelar) e sai o toast;
 *  4. falha: a MENSAGEM DO SERVIDOR aparece dentro da confirmação, que continua aberta (`erro`) — 409 de regra, do limite de atualizações
 *     ou "cancelado", e 400 do motivo. Dois casos fecham: o conflito de versão (código VERSAO_DESATUALIZADA: recarrega e avisa, como o
 *     "Mover para…") e o 409 que mostra que a ação já não vale (alguém já cancelou ou reativou: recarrega e avisa).
 *  `anuncio` é o texto para a região aria-live (leitor de tela).
 */
export function useCancelarProcesso(deps: DependenciasCancelar) {
  const pedido = ref<PedidoCancelamento | null>(null);
  const enviando = ref(false);
  const erro = ref("");
  const anuncio = ref("");

  function abrirCancelar(processo: Processo): void {
    if (!deps.podeEditar() || enviando.value) return;
    const atual = deps.obter(processo.id) ?? processo;
    const recusa = erroPodeCancelar(atual);
    if (recusa) {
      deps.toast(recusa);
      return;
    }
    erro.value = "";
    pedido.value = { tipo: "cancelar", processo: atual };
  }

  function abrirReativar(processo: Processo): void {
    if (!deps.podeEditar() || enviando.value) return;
    const atual = deps.obter(processo.id) ?? processo;
    const recusa = erroPodeReativar(atual);
    if (recusa) {
      deps.toast(recusa);
      return;
    }
    erro.value = "";
    pedido.value = { tipo: "reativar", processo: atual };
  }

  /** "Voltar" / Esc / clique fora. Enviando, a confirmação não fecha (a resposta ainda vem). */
  function fechar(): void {
    if (enviando.value) return;
    pedido.value = null;
    erro.value = "";
  }

  /** Falha do servidor: fecha (conflito de versão, ação que já não vale) ou deixa a mensagem dentro da confirmação. */
  async function tratarFalha(e: unknown, processo: Processo, tipo: TipoPedidoCancelamento, padrao: string): Promise<void> {
    const id = processo.id;
    if (e instanceof ApiError && e.status === 409) {
      try {
        await deps.recarregar(id);
      } catch {
        // sem rede: o aviso abaixo já pede para conferir
      }
      if (codigoDoErro(e) === CODIGO_VERSAO_DESATUALIZADA) {
        pedido.value = null;
        erro.value = "";
        deps.toast(MENSAGEM_MOVER_CONFLITO);
        anuncio.value = MENSAGEM_MOVER_CONFLITO;
        return;
      }
      const atual = deps.obter(id);
      const jaNaoValeMais = atual ? (tipo === "cancelar" ? erroPodeCancelar(atual) : erroPodeReativar(atual)) !== null : true;
      if (jaNaoValeMais) {
        pedido.value = null;
        erro.value = "";
        deps.toast(e.message);
        anuncio.value = e.message;
        return;
      }
      erro.value = e.message;
      return;
    }
    erro.value = getErrorMessage(e, padrao);
  }

  /** Devolve true só se gravou. */
  async function cancelar(processo: Processo, motivo?: string | null): Promise<boolean> {
    if (enviando.value || !deps.podeEditar()) return false;
    const normalizado = normalizarMotivoCancelamento(motivo);
    if (!normalizado.ok) {
      erro.value = normalizado.erro;
      return false;
    }
    enviando.value = true;
    erro.value = "";
    const id = processo.id;
    try {
      // A versão é a do processo como a tela o tem AGORA (o store pode ter sido recarregado depois do pedido).
      const versao = (deps.obter(id) ?? processo).updatedAt;
      await deps.cancelar(id, versao, normalizado.motivo);
      // Os documentos que ainda estavam subindo para este processo não fazem mais sentido (o cancelado não recebe arquivo).
      deps.cancelarEnvios(id);
      pedido.value = null;
      deps.toast("Processo cancelado");
      anuncio.value = `Processo de ${processo.paciente} cancelado.`;
      return true;
    } catch (e) {
      await tratarFalha(e, processo, "cancelar", "Erro ao cancelar processo");
      return false;
    } finally {
      enviando.value = false;
    }
  }

  /** Devolve true só se gravou. */
  async function reativar(processo: Processo): Promise<boolean> {
    if (enviando.value || !deps.podeEditar()) return false;
    enviando.value = true;
    erro.value = "";
    const id = processo.id;
    try {
      const versao = (deps.obter(id) ?? processo).updatedAt;
      await deps.reativar(id, versao);
      pedido.value = null;
      deps.toast("Processo reativado");
      anuncio.value = `Processo de ${processo.paciente} reativado.`;
      return true;
    } catch (e) {
      await tratarFalha(e, processo, "reativar", "Erro ao reativar processo");
      return false;
    } finally {
      enviando.value = false;
    }
  }

  return { pedido, enviando, erro, anuncio, abrirCancelar, abrirReativar, fechar, cancelar, reativar };
}
