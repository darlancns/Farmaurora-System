import { effectScope, watch, type EffectScope } from "vue";
import type { ResumoDoEnvio } from "../utils/processoFormArquivos";
import { useFilaDocumentos } from "./useFilaDocumentos";

// Acompanha um LOTE de envios da fila (os documentos escolhidos no formulário de novo processo) e avisa UMA vez quando todos terminam, mesmo
// com o formulário e a barra fechados. Estado de módulo, como a própria fila: só observa as linhas dela, sem infraestrutura de mensagem nova
// (quem chama passa a função que mostra o texto). Testes: tests/unit/processoFormSalvar.spec.ts.

type Desfecho = "pendente" | "ok" | "falha" | "cancelado";

interface Lote {
  chaves: string[];
  total: number;
  /** Recusados antes de entrar na fila: já contam como "não enviados". */
  falhasImediatas: number;
  desfechos: Map<string, Desfecho>;
  aoTerminar: (resumo: ResumoDoEnvio) => void;
}

const lotes: Lote[] = [];
let escopo: EffectScope | null = null;
const fila = useFilaDocumentos();

// Cada linha da fila vira um desfecho: enviado = ok; com erro = falha (a pessoa pode tentar de novo, e então volta a pendente); sumiu sem ter
// sido enviada (cancelada, ou o processo foi excluído) = cancelado. Quem foi enviado e já saiu da fila (a linha verde dura uns segundos) continua ok.
function avaliar(): void {
  for (const lote of [...lotes]) {
    for (const chave of lote.chaves) {
      const linha = fila.itens.find((i) => i.chave === chave);
      const atual = lote.desfechos.get(chave) ?? "pendente";
      if (linha) {
        if (linha.estado === "enviado") lote.desfechos.set(chave, "ok");
        else if (linha.estado === "erro") lote.desfechos.set(chave, "falha");
        else if (atual === "falha") lote.desfechos.set(chave, "pendente");
      } else if (atual === "pendente") {
        lote.desfechos.set(chave, "cancelado");
      }
    }
    if ([...lote.desfechos.values()].some((d) => d === "pendente")) continue;
    lotes.splice(lotes.indexOf(lote), 1);
    const valores = [...lote.desfechos.values()];
    lote.aoTerminar({
      total: lote.total,
      enviados: valores.filter((d) => d === "ok").length,
      falhas: valores.filter((d) => d === "falha").length + lote.falhasImediatas,
    });
  }
  if (lotes.length === 0) {
    escopo?.stop();
    escopo = null;
  }
}

function observar(): void {
  if (escopo) return;
  escopo = effectScope(true);
  escopo.run(() => {
    watch(() => fila.itens.map((i) => `${i.chave}:${i.estado}`).join("|"), avaliar);
  });
}

export interface PedidoDeAcompanhamento {
  chaves: string[];
  total: number;
  falhasImediatas: number;
  aoTerminar: (resumo: ResumoDoEnvio) => void;
}

/** Passa a acompanhar o lote. Sem nenhuma linha na fila (tudo recusado), avisa já. */
export function acompanharLoteDeEnvio(pedido: PedidoDeAcompanhamento): void {
  lotes.push({ ...pedido, desfechos: new Map(pedido.chaves.map((c) => [c, "pendente" as Desfecho])) });
  observar();
  avaliar();
}

/** Só para os testes: esquece os lotes e desliga o observador. */
export function reiniciarAcompanhamentoParaTestes(): void {
  lotes.length = 0;
  escopo?.stop();
  escopo = null;
}
