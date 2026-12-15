<script setup lang="ts">
import { computed } from "vue";
import { COMPRA_MOEDA_PADRAO, COMPRA_MOEDAS, isMoedaCompra } from "#shared/constants/compra";
import type { MoedaCompra } from "#shared/types/compra";
import type { AppSelectOption } from "../../types/appSelect";
import SegmentedControl from "../SegmentedControl.vue";

// O seletor "USD | EUR | JPY" de uma linha de valor da Compra. A moeda é da COMPRA: cada linha tem o seu seletor, mas todos mostram a mesma moeda
// (a que chega em `modelValue`) e não guardam estado próprio: escolher em um muda em todos. Só troca o símbolo; nenhum valor é convertido.
// Largura FIXA (w-48 = 12rem: cada uma das 3 opções fica com ~62px, a mesma folga que as 2 de antes tinham em 8rem), para o campo ao lado começar no
// mesmo lugar em todas as linhas. Se mudar a largura, mude junto o limite de CompraCampo.vue (seletor + espaço + campo mínimo de 14,5rem).
// O `id` é fixo e único por linha (as opções são <id>-USD, <id>-EUR e <id>-JPY).
const OPCOES: AppSelectOption<MoedaCompra>[] = COMPRA_MOEDAS.map((moeda) => ({ value: moeda, label: moeda }));

const props = defineProps<{ modelValue: MoedaCompra; id: string; desabilitado?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [moeda: MoedaCompra] }>();

// Compra lida sem o campo (ou com uma moeda desconhecida): mostra "USD", como o prefixo do campo e o resumo.
const marcada = computed<MoedaCompra>(() => (isMoedaCompra(props.modelValue) ? props.modelValue : COMPRA_MOEDA_PADRAO));

// Clicar na que já está marcada não é mudança (não dispara o salvamento).
function escolher(moeda: MoedaCompra): void {
  if (moeda !== marcada.value) emit("update:modelValue", moeda);
}
</script>

<template>
  <div data-seletor-moeda class="w-48 shrink-0">
    <SegmentedControl :id="id" label="Moeda da compra, vale para todos os valores" :model-value="marcada" :options="OPCOES" :colunas="OPCOES.length" :disabled="desabilitado" @update:model-value="escolher" />
  </div>
</template>
