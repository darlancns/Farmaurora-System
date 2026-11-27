<script setup lang="ts">
import { computed } from "vue";
import type { CompraDaLista } from "#shared/types/compra";
import { rotuloCurtoDaCompra, tituloDaCompra } from "#shared/utils/compraMes";

// O cartão de uma compra na lista do mês: "Compra 13" e, à direita na mesma linha, "N ordens"; embaixo o paciente (negrito) e os
// medicamentos em UMA linha cortada com reticências. Sem pendências, chips nem selo de status. É um botão de verdade (Enter e
// Espaço abrem; as setas movem o foco entre os cartões, em ComprasListaPainel.vue). O selecionado leva a borda primária e o fundo farm-blue-soft.
// A CANCELADA é vermelha (borda e texto no token danger, fundo no mesmo token a 10%: o token cheio esconderia o texto), com o número riscado;
// selecionada, continua vermelha e ganha o anel accent-dark. O anel é por DENTRO (ring-inset) porque a coluna da lista rola e cortaria um anel
// por fora. Cor e risco não chegam a quem usa leitor de tela: para ele há o texto "Cancelada" em `sr-only` (nada visível). O `relative` do
// botão prende esse texto (que é absolute) no cartão: sem ele, numa lista longa, a PÁGINA inteira poderia ganhar rolagem.
const props = defineProps<{
  compra: CompraDaLista;
  selecionada: boolean;
  /** Nos resultados da busca (todos os meses) o título leva o mês: "Compra 08 - Novembro/2026". Aí a linha pode quebrar. */
  comMes?: boolean;
}>();

const emit = defineEmits<{ selecionar: [id: string] }>();

const rotulo = computed(() => (props.comMes ? tituloDaCompra(props.compra.anoMes, props.compra.sequencia) : rotuloCurtoDaCompra(props.compra.sequencia)));
const medicamentos = computed(() => props.compra.medicamentos.join(", "));
const ordens = computed(() => (props.compra.numeroOrdens === 1 ? "1 ordem" : `${props.compra.numeroOrdens} ordens`));

const classeDoCartao = computed(() => {
  if (props.compra.cancelada) return ["border-danger bg-danger/10", props.selecionada ? "ring-2 ring-inset ring-accent-dark" : "hover:ring-1 hover:ring-inset hover:ring-danger"];
  return [props.selecionada ? "border-accent-dark bg-farm-blue-soft" : "border-hairline bg-paper-raised hover:border-accent-dark"];
});
const classeDoTexto = computed(() => (props.compra.cancelada ? "text-danger" : "text-ink"));
const classeDoTextoSuave = computed(() => (props.compra.cancelada ? "text-danger" : "text-ink-soft"));
</script>

<template>
  <button
    :id="`compra-cartao-${compra.id}`"
    type="button"
    data-compra-cartao
    :aria-current="selecionada ? 'true' : undefined"
    class="relative block w-full rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-dark"
    :class="classeDoCartao"
    @click="emit('selecionar', compra.id)"
  >
    <span class="flex items-center gap-2" :class="{ 'flex-wrap': comMes }">
      <span class="min-w-0 text-[13px] font-semibold break-words" :class="[classeDoTexto, { 'line-through': compra.cancelada }]">{{ rotulo }}</span>
      <span v-if="compra.cancelada" class="sr-only">Cancelada</span>
      <span data-cartao-ordens class="ml-auto text-[11.5px] whitespace-nowrap" :class="classeDoTextoSuave">{{ ordens }}</span>
    </span>
    <span class="mt-1 block truncate text-[13px]" :class="compra.paciente ? ['font-bold', classeDoTexto] : ['font-normal', classeDoTextoSuave]">
      {{ compra.paciente || "Sem paciente" }}
    </span>
    <span v-if="medicamentos" class="mt-0.5 block truncate text-[12px]" :class="classeDoTextoSuave" :title="medicamentos">{{ medicamentos }}</span>
  </button>
</template>
