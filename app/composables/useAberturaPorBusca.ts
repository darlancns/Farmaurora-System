import { computed, reactive, watch } from "vue";
import type { Processo } from "#shared/types/processo";
import {
  assinaturaDeResultados,
  avancarAberturaPorBusca,
  criarTermoBusca,
  type EstadoAbertura,
} from "../utils/processoBusca";

// Estado de abertura dos grupos de consultor de uma lista de processos e a abertura automática quando há busca. A
// regra em si é pura (utils/processoBusca.ts); aqui só se liga o estado reativo. Vive na PÁGINA, não na lista: assim
// trocar de aba não perde nada. Nenhum processo abre sozinho (a barra lateral só abre quando a pessoa pede).
//
// Sem busca ele é só o estado manual de sempre (tudo recolhido no começo). O watch observa só o conjunto
// de resultados (e se há busca) e escreve no Set, que ele mesmo não observa — sem loop reativo.

export interface OpcoesAberturaPorBusca {
  termo: () => string;
  // Processos encontrados na aba (já com a busca e todos os filtros). Só é lido quando há termo.
  encontrados: () => readonly Processo[];
  // Lista com grupos por consultor? (o cargo consultor vê lista plana)
  agrupado: () => boolean;
}

export interface AberturaPorBusca {
  grupos: Set<string>;
  /** Abre/fecha o grupo. */
  alternarGrupo: (consultor: string) => void;
  abrirGrupo: (consultor: string) => void;
}

function substituir(alvo: Set<string>, origem: ReadonlySet<string>): void {
  alvo.clear();
  for (const item of origem) alvo.add(item);
}

export function useAberturaPorBusca(opcoes: OpcoesAberturaPorBusca): AberturaPorBusca {
  const grupos = reactive(new Set<string>());

  let snapshot: EstadoAbertura | null = null;
  let assinatura: string | null = null;

  // Só muda quando começa/termina a busca ou quando o CONJUNTO de resultados muda (não a cada tecla).
  const chave = computed<string | null>(() => {
    const termo = criarTermoBusca(opcoes.termo());
    return termo ? assinaturaDeResultados(opcoes.encontrados(), opcoes.agrupado()) : null;
  });

  watch(
    chave,
    () => {
      const passo = avancarAberturaPorBusca({
        termo: opcoes.termo(),
        encontrados: opcoes.encontrados(),
        agrupado: opcoes.agrupado(),
        atual: { grupos },
        snapshot,
        assinatura,
      });
      snapshot = passo.snapshot;
      assinatura = passo.assinatura;
      if (passo.estado.grupos !== grupos) substituir(grupos, passo.estado.grupos);
    },
    { immediate: true },
  );

  return {
    grupos,
    alternarGrupo(consultor) {
      if (grupos.has(consultor)) grupos.delete(consultor);
      else grupos.add(consultor);
    },
    abrirGrupo(consultor) {
      grupos.add(consultor);
    },
  };
}
