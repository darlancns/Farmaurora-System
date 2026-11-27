<script setup lang="ts">
import { computed } from "vue";
import type { CompraDaLista } from "#shared/types/compra";
import { rotuloCurtoDaCompra } from "#shared/utils/compraMes";
import CompraSeloCancelada from "./CompraSeloCancelada.vue";

// O cartão de uma compra na lista do mês: "Compra 13" e, à direita na mesma linha, o selo "Cancelada" (só quando é) e "N ordens"; embaixo o
// paciente (negrito) e os medicamentos em UMA linha cortada com reticências. Sem pendências nem chips de status. É um botão de verdade (Enter e
// Espaço abrem; as setas movem o foco entre os cartões, em ComprasListaPainel.vue). O selecionado leva a borda primária e o fundo farm-blue-soft.
// A CANCELADA é vermelha (borda e texto no token danger, fundo no mesmo token a 10%: o token cheio esconderia o texto); selecionada, continua
// vermelha e ganha o anel accent-dark. O anel é por DENTRO (ring-inset) porque a coluna da lista rola e cortaria um anel por fora.
const props = defineProps<{
  compra: CompraDaLista;
  selecionada: boolean;
}>();

const emit = defineEmits<{ selecionar: [id: string] }>();

const rotulo = computed(() => rotuloCurtoDaCompra(props.compra.sequencia));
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
    class="block w-full rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-dark"
    :class="classeDoCartao"
    @click="emit('selecionar', compra.id)"
  >
    <span class="flex items-center gap-2">
      <span class="text-[13px] font-semibold" :class="[classeDoTexto, { 'line-through': compra.cancelada }]">{{ rotulo }}</span>
      <span class="ml-auto flex shrink-0 items-center gap-1.5">
        <CompraSeloCancelada v-if="compra.cancelada" no-cartao />
        <span data-cartao-ordens class="text-[11.5px] whitespace-nowrap" :class="classeDoTextoSuave">{{ ordens }}</span>
      </span>
    </span>
    <span class="mt-1 block truncate text-[13px]" :class="compra.paciente ? ['font-bold', classeDoTexto] : ['font-normal', classeDoTextoSuave]">
      {{ compra.paciente || "Sem paciente" }}
    </span>
    <span v-if="medicamentos" class="mt-0.5 block truncate text-[12px]" :class="classeDoTextoSuave" :title="medicamentos">{{ medicamentos }}</span>
  </button>
</template>
