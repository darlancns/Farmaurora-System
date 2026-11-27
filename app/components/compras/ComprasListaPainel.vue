<script lang="ts">
import type { CompraBusca } from "#shared/types/compra";

/** O que o painel precisa saber da busca (vem de useComprasBusca; a página monta). */
export interface BuscaNoPainel {
  texto: string;
  /** Há texto: os resultados tomam o lugar do mês, das visões e do "+ Nova compra". */
  ativa: boolean;
  carregando: boolean;
  erro: string | null;
  /** A base já foi lida alguma vez. */
  carregada: boolean;
  /** Os resultados à vista (50 por vez). */
  visiveis: CompraBusca[];
  total: number;
  temMais: boolean;
}

export const BUSCA_PARADA: BuscaNoPainel = { texto: "", ativa: false, carregando: false, erro: null, carregada: false, visiveis: [], total: 0, temMais: false };
</script>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { CompraDaLista, TotaisDaLista } from "#shared/types/compra";
import type { OrdemDaLista } from "#shared/utils/compraLista";
import type { AppSelectOption } from "../../types/appSelect";
import { moverFocoEntreCartoes } from "../../utils/cartoesTeclado";
import { BOTAO_PRIMARIO_CLASS } from "../../utils/comprasEstilos";
import SegmentedControl from "../SegmentedControl.vue";
import CompraCartao from "./CompraCartao.vue";
import ComprasBuscaCaixa from "./ComprasBuscaCaixa.vue";
import ComprasBuscaResultados from "./ComprasBuscaResultados.vue";
import ComprasMesSeletor from "./ComprasMesSeletor.vue";

// O painel esquerdo da página Compras: "compras do mês", com as canceladas sempre junto. Só desenha e avisa (eventos); o mês, os totais {ativas, canceladas} e o "mostrar mais"
// vêm de useComprasMes e a página decide o que fazer (inclusive esperar o salvamento pendente antes de trocar de compra ou de mês).
//
// No TOPO fica a caixa "Buscar em tudo" (todos os meses). Ela está FORA de qualquer v-if: é sempre o mesmo campo, então não perde o foco
// quando a busca liga. Com texto, os resultados tomam o lugar de tudo o que é do mês (inclusive o "+ Nova compra": para criar, limpa-se o
// texto); limpar traz de volta o mês e a visão como estavam.
//
// Teclado: seta para baixo/cima move o foco entre os cartões; Enter (ou Espaço) no cartão focado abre a compra — cada cartão é um
// <button>, então o Enter já é do navegador.
const props = defineProps<{
  rotuloMes: string;
  totalDoMes: number;
  compras: CompraDaLista[];
  totais: TotaisDaLista;
  /** Quantas compras a lista do mês tem (o "M" de "N de M"). */
  total: number;
  temMais: boolean;
  selecionadaId: string | null;
  carregando: boolean;
  carregandoMais?: boolean;
  erro: string | null;
  /** A visão da lista: "Mais recentes" ou "Por número" (e, nesta, o sentido). */
  ordem: OrdemDaLista;
  inverter: boolean;
  /** Quem pode escrever em Compras: só ele vê "+ Nova compra". */
  podeEditar: boolean;
  /** A busca em todos os meses; sem ela, parada. */
  busca?: BuscaNoPainel;
}>();

const emit = defineEmits<{
  anterior: [];
  proximo: [];
  ordem: [ordem: OrdemDaLista];
  inverter: [];
  selecionar: [id: string];
  nova: [];
  mostrarMais: [];
  recarregar: [];
  /** O texto da caixa mudou. */
  buscar: [texto: string];
  abrirResultado: [id: string];
  mostrarMaisResultados: [];
  tentarBusca: [];
}>();

const estadoDaBusca = computed(() => props.busca ?? BUSCA_PARADA);

const OPCOES_ORDEM: AppSelectOption<OrdemDaLista>[] = [
  { value: "recentes", label: "Mais recentes" },
  { value: "numero", label: "Por número" },
];

const descricaoDoSentido = computed(() => (props.inverter ? "do menor para o maior" : "do maior para o menor"));

const listaRef = ref<HTMLElement | null>(null);

const vazio = computed(() => !props.carregando && !props.erro && props.compras.length === 0);

const moverFoco = (event: KeyboardEvent): void => moverFocoEntreCartoes(event, listaRef.value);
</script>

<template>
  <section id="compras-lista" :aria-label="estadoDaBusca.ativa ? 'Busca de compras' : 'Compras do mês'" class="flex min-h-0 flex-col gap-3">
    <ComprasBuscaCaixa :model-value="estadoDaBusca.texto" @update:model-value="(texto: string) => emit('buscar', texto)" />

    <ComprasBuscaResultados
      v-if="estadoDaBusca.ativa"
      :busca="estadoDaBusca"
      :selecionada-id="selecionadaId"
      @selecionar="(id: string) => emit('abrirResultado', id)"
      @mostrar-mais="emit('mostrarMaisResultados')"
      @tentar-de-novo="emit('tentarBusca')"
    />

    <template v-else>
      <ComprasMesSeletor :rotulo="rotuloMes" :total-do-mes="totalDoMes" :canceladas-do-mes="totais.canceladas" @anterior="emit('anterior')" @proximo="emit('proximo')" />

      <button v-if="podeEditar" id="btn-nova-compra" type="button" :class="BOTAO_PRIMARIO_CLASS" @click="emit('nova')">+ Nova compra</button>

      <!-- As duas visões da lista: "Mais recentes" (a que foi mexida por último primeiro; o padrão) e "Por número" (do maior para o menor, com o botão que inverte). -->
      <div id="compras-ordem-barra" class="flex items-stretch gap-2">
        <SegmentedControl
          id="compras-ordem"
          class="min-w-0 flex-1"
          label="Ordem da lista"
          :model-value="ordem"
          :options="OPCOES_ORDEM"
          @update:model-value="(valor: OrdemDaLista) => emit('ordem', valor)"
        />
        <button
          v-if="ordem === 'numero'"
          id="compras-ordem-inverter"
          type="button"
          :aria-label="`Inverter a ordem (agora ${descricaoDoSentido})`"
          :title="`Agora ${descricaoDoSentido}. Clique para inverter.`"
          :aria-pressed="inverter ? 'true' : 'false'"
          class="inline-flex min-h-11 w-11 shrink-0 items-center justify-center rounded-md border border-hairline bg-paper-raised text-ink-soft transition-colors hover:bg-white lg:min-h-9 lg:w-9"
          @click="emit('inverter')"
        >
          <svg viewBox="0 0 24 24" class="h-4 w-4 shrink-0 transition-transform" :class="inverter ? 'rotate-180' : ''" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 5v14" />
            <path d="M6 13l6 6 6-6" />
          </svg>
        </button>
      </div>

      <p v-if="erro" id="compras-lista-erro" role="alert" class="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
        Não foi possível carregar as compras.
        <button type="button" class="font-semibold underline" @click="emit('recarregar')">Tentar de novo</button>
      </p>

      <p v-if="carregando && compras.length === 0" id="compras-lista-carregando" class="px-1 text-[13px] text-ink-soft" role="status">Carregando…</p>

      <!-- Sem botão aqui: o "+ Nova compra" do topo da coluna basta. -->
      <div v-if="vazio" id="compras-lista-vazia" class="rounded-lg border border-hairline bg-paper-raised px-4 py-5">
        <p class="text-[13px] text-ink-soft">Nenhuma compra neste mês.</p>
      </div>

      <ul v-if="compras.length > 0" id="compras-cartoes" ref="listaRef" class="flex min-h-0 flex-col gap-2" @keydown="moverFoco">
        <li v-for="compra in compras" :key="compra.id">
          <CompraCartao :compra="compra" :selecionada="compra.id === selecionadaId" @selecionar="(id: string) => emit('selecionar', id)" />
        </li>
      </ul>

      <button
        v-if="temMais"
        id="compras-mostrar-mais"
        type="button"
        :disabled="carregandoMais"
        class="rounded-lg border border-hairline bg-paper px-4 py-2 text-[12.5px] font-semibold text-ink-soft transition-colors hover:bg-white disabled:opacity-60"
        @click="emit('mostrarMais')"
      >
        Mostrar mais ({{ compras.length }} de {{ total }})
      </button>
    </template>
  </section>
</template>
