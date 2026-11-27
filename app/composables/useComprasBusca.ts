import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from "vue";
import { COMPRA_LISTA_POR_PAGINA } from "#shared/constants/compra";
import type { Compra, CompraBusca, RespostaBuscaCompras } from "#shared/types/compra";
import { compararCompraBusca, compraParaBusca } from "#shared/utils/compraParaBusca";
import { apiFetch } from "../utils/apiFetch";
import { compraCasaTermo, prepararBusca } from "../utils/compraBusca";

// A busca de Compras em todos os meses: o texto, a base (todas as compras, de GET /api/compras/busca), os resultados e o que a mantém em
// dia. Separada da lista do mês (useComprasMes). O filtro é no navegador (utils/compraBusca.ts): O TEXTO DIGITADO NÃO SAI DAQUI — não vai
// ao servidor, à URL, ao armazenamento do navegador nem a log.
//
//  - SOB DEMANDA: a base só é baixada quando a busca fica ativa (texto com algo além de espaços) pela primeira vez, ou quando está velha.
//    Com a busca inativa nada é baixado: a atualização periódica só marca a base como velha.
//  - A BASE É IMUTÁVEL (shallowRef): toda compra alterada entra como OBJETO NOVO e a lista é outra. A busca guarda o texto pesquisável por
//    objeto: alterar no lugar deixaria o texto velho.
//  - CONCORRÊNCIA (a mesma de useComprasMes.atualizar): uma leitura começada ANTES de uma mudança local é descartada; numa releitura,
//    a versão daqui mais nova que a do servidor é mantida (no empate vale a do servidor: o rename de consultor não muda a versão).

export const URL_DA_BUSCA = "/api/compras/busca";
export const MENSAGEM_FALHA_DA_BUSCA = "Não foi possível buscar as compras.";
export const RESULTADOS_POR_VEZ = COMPRA_LISTA_POR_PAGINA;
/** Quantas vezes a PRIMEIRA carga é refeita quando uma mudança local a deixa velha no meio. */
const TENTATIVAS_DA_PRIMEIRA_CARGA = 3;

export interface ApiBuscaCompras {
  /** Todas as compras de todos os meses. Sem parâmetros: o que se digita não vai ao servidor. */
  listarParaBusca: () => Promise<CompraBusca[]>;
}

const apiPadrao: ApiBuscaCompras = {
  listarParaBusca: async () => (await apiFetch<RespostaBuscaCompras>(URL_DA_BUSCA, undefined, MENSAGEM_FALHA_DA_BUSCA)).compras,
};

export interface ComprasBusca {
  /** O texto da caixa. Só muda por `definirTexto` e `limpar`. */
  texto: Ref<string>;
  /** Há algo além de espaços na caixa. */
  ativa: ComputedRef<boolean>;
  /** Lendo porque a busca precisa (primeira carga, ou base velha ao reativar). A releitura periódica é silenciosa e não liga isto. */
  carregando: ComputedRef<boolean>;
  /** Só a falha da PRIMEIRA carga (sem base nenhuma). Falha de releitura não aparece: ficam os dados de antes. */
  erro: Ref<string | null>;
  /** null = nunca carregada. */
  base: ShallowRef<CompraBusca[] | null>;
  /** As compras da base que casam com o texto, do mês mais novo ao mais antigo e, no mês, do maior Nº para o menor. */
  resultados: ComputedRef<CompraBusca[]>;
  /** Os resultados à vista (50 por vez). */
  visiveis: ComputedRef<CompraBusca[]>;
  temMais: ComputedRef<boolean>;
  /** Muda o texto (volta à primeira fatia); ao ficar ativa, carrega o que faltar. A promessa termina com essa leitura. */
  definirTexto: (texto: string) => Promise<void>;
  limpar: () => void;
  mostrarMais: () => void;
  tentarDeNovo: () => Promise<void>;
  /** A releitura periódica (foco, volta da aba, 60 s): em silêncio se a busca está ativa; senão só marca a base como velha. */
  atualizar: () => Promise<void>;
  /** Uma compra salva, criada, duplicada ou cancelada AQUI, de qualquer mês. */
  aplicarCompra: (compra: Compra) => void;
  /** Uma compra apagada (por esta pessoa ou por outra). */
  removerCompra: (id: string) => void;
}

export interface OpcoesUseComprasBusca {
  api?: ApiBuscaCompras;
}

export function useComprasBusca(opcoes: OpcoesUseComprasBusca = {}): ComprasBusca {
  const api = opcoes.api ?? apiPadrao;
  const texto = ref("");
  const base = shallowRef<CompraBusca[] | null>(null);
  const erro = ref<string | null>(null);
  const fatias = ref(1);
  const lendoPrimeira = ref(false);
  const relendoAoAtivar = ref(false);

  /** A base pode estar atrás do servidor: a próxima ativação relê. */
  let velha = false;
  /** Quantas mudanças locais houve: uma leitura que começou antes da última é velha. */
  let mudancasLocais = 0;
  /** A leitura em andamento (nunca duas ao mesmo tempo). */
  let emVoo: Promise<void> | null = null;

  const ativa = computed(() => texto.value.trim() !== "");

  function comoUnicaLeitura(leitura: () => Promise<void>): Promise<void> {
    if (emVoo) return emVoo;
    emVoo = leitura().finally(() => {
      emVoo = null;
    });
    return emVoo;
  }

  function primeiraCarga(): Promise<void> {
    erro.value = null;
    lendoPrimeira.value = true;
    return comoUnicaLeitura(async () => {
      try {
        for (let tentativa = 0; tentativa < TENTATIVAS_DA_PRIMEIRA_CARGA; tentativa += 1) {
          const antes = mudancasLocais;
          const lidas = await api.listarParaBusca();
          if (antes !== mudancasLocais) continue; // salvou no meio: esta leitura pode não ter a mudança, lê de novo
          base.value = lidas;
          velha = false;
          return;
        }
        erro.value = MENSAGEM_FALHA_DA_BUSCA;
      } catch {
        erro.value = MENSAGEM_FALHA_DA_BUSCA;
      } finally {
        lendoPrimeira.value = false;
      }
    });
  }

  function reler(): Promise<void> {
    return comoUnicaLeitura(async () => {
      const antes = mudancasLocais;
      try {
        const lidas = await api.listarParaBusca();
        if (antes !== mudancasLocais || base.value === null) return; // velha: fica a base daqui (e continua marcada para reler)
        const daqui = new Map(base.value.map((c) => [c.id, c]));
        base.value = lidas.map((lida) => {
          const aqui = daqui.get(lida.id);
          return aqui && Date.parse(aqui.atualizadoEm) > Date.parse(lida.atualizadoEm) ? aqui : lida;
        });
        velha = false;
      } catch {
        // sem rede ou erro do servidor: ficam os dados de antes, sem aviso
      }
    });
  }

  async function ativar(): Promise<void> {
    if (base.value === null) return primeiraCarga();
    if (!velha) return;
    relendoAoAtivar.value = true;
    try {
      await reler();
    } finally {
      relendoAoAtivar.value = false;
    }
  }

  function definirTexto(novo: string): Promise<void> {
    const estavaAtiva = ativa.value;
    if (novo !== texto.value) fatias.value = 1;
    texto.value = novo;
    return !estavaAtiva && ativa.value ? ativar() : Promise.resolve();
  }

  const limpar = (): void => {
    void definirTexto("");
  };

  const mostrarMais = (): void => {
    fatias.value += 1;
  };

  const tentarDeNovo = (): Promise<void> => (base.value === null ? primeiraCarga() : Promise.resolve());

  function atualizar(): Promise<void> {
    if (base.value === null) return Promise.resolve(); // nunca carregada: nada a atualizar (a primeira carga é sob demanda)
    velha = true;
    return ativa.value ? reler() : Promise.resolve();
  }

  function aplicarCompra(compra: Compra): void {
    mudancasLocais += 1; // conta mesmo sem base: a primeira carga em andamento pode não ter esta mudança
    if (base.value === null) return;
    base.value = [...base.value.filter((c) => c.id !== compra.id), compraParaBusca(compra)];
  }

  function removerCompra(id: string): void {
    mudancasLocais += 1;
    if (base.value === null) return;
    base.value = base.value.filter((c) => c.id !== id);
  }

  // Preparado UMA vez por texto (a base mudar não prepara de novo); cada compra só é conferida contra ele.
  const termo = computed(() => prepararBusca(texto.value));
  const resultados = computed<CompraBusca[]>(() => {
    if (!ativa.value || base.value === null) return [];
    const preparado = termo.value;
    return base.value.filter((c) => compraCasaTermo(c, preparado)).sort(compararCompraBusca);
  });
  const visiveis = computed(() => resultados.value.slice(0, fatias.value * RESULTADOS_POR_VEZ));
  const temMais = computed(() => resultados.value.length > visiveis.value.length);

  return {
    texto,
    ativa,
    carregando: computed(() => lendoPrimeira.value || relendoAoAtivar.value),
    erro,
    base,
    resultados,
    visiveis,
    temMais,
    definirTexto,
    limpar,
    mostrarMais,
    tentarDeNovo,
    atualizar,
    aplicarCompra,
    removerCompra,
  };
}
