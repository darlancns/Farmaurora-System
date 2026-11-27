<script setup lang="ts">
import { computed, ref } from "vue";
import type { CompraDaLista } from "#shared/types/compra";
import { itemDaLista } from "#shared/utils/compraLista";
import { moverFocoEntreCartoes } from "../../utils/cartoesTeclado";
import CompraCartao from "./CompraCartao.vue";
import type { BuscaNoPainel } from "./ComprasListaPainel.vue";

// Os resultados da busca, no lugar da lista do mês: uma lista só, de todos os meses, com os mesmos cartões (o título leva o mês). Enquanto
// a base é lida diz "Buscando…" e NUNCA "Nenhuma compra encontrada". Falhando a primeira leitura: a mensagem e "Tentar de novo".
const props = defineProps<{
  busca: BuscaNoPainel;
  selecionadaId: string | null;
}>();

const emit = defineEmits<{ selecionar: [id: string]; mostrarMais: []; tentarDeNovo: [] }>();

const falhou = computed(() => props.busca.erro !== null && !props.busca.carregada);
const buscando = computed(() => !falhou.value && (!props.busca.carregada || (props.busca.carregando && props.busca.total === 0)));
const contagem = computed(() => `${props.busca.total === 1 ? "1 resultado" : `${props.busca.total} resultados`} em todos os meses`);

// O mesmo cartão da lista do mês: os nomes dos medicamentos saem pela mesma função (itemDaLista), na ordem em que a busca os traz.
const cartoes = computed<CompraDaLista[]>(() =>
  props.busca.visiveis.map((c) => itemDaLista({ ...c, itens: c.itens.map((item, indice) => ({ posicao: indice + 1, medicamento: item.medicamento })) })),
);

const listaRef = ref<HTMLElement | null>(null);
</script>

<template>
  <div id="compras-busca-area" class="flex min-h-0 flex-col gap-3">
    <p v-if="falhou" id="compras-busca-erro" role="alert" class="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
      {{ busca.erro }}
      <button id="compras-busca-tentar" type="button" class="font-semibold underline" @click="emit('tentarDeNovo')">Tentar de novo</button>
    </p>

    <p v-else-if="buscando" id="compras-busca-carregando" class="px-1 text-[13px] text-ink-soft" role="status">Buscando…</p>

    <div v-else-if="busca.total === 0" id="compras-busca-vazia" role="status" class="rounded-lg border border-hairline bg-paper-raised px-4 py-5">
      <p class="text-[13px] text-ink-soft">Nenhuma compra encontrada.</p>
    </div>

    <template v-else>
      <p id="compras-busca-total" role="status" class="px-1 text-[12px] text-ink-soft">{{ contagem }}</p>
      <ul id="compras-busca-resultados" ref="listaRef" class="flex min-h-0 flex-col gap-2" @keydown="(event) => moverFocoEntreCartoes(event, listaRef)">
        <li v-for="compra in cartoes" :key="compra.id" class="min-w-0">
          <CompraCartao :compra="compra" :selecionada="compra.id === selecionadaId" com-mes @selecionar="(id: string) => emit('selecionar', id)" />
        </li>
      </ul>
      <button
        v-if="busca.temMais"
        id="compras-busca-mostrar-mais"
        type="button"
        class="rounded-lg border border-hairline bg-paper px-4 py-2 text-[12.5px] font-semibold text-ink-soft transition-colors hover:bg-white"
        @click="emit('mostrarMais')"
      >
        Mostrar mais ({{ cartoes.length }} de {{ busca.total }})
      </button>
    </template>
  </div>
</template>
