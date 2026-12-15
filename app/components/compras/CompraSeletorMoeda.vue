<script setup lang="ts">
import { computed } from "vue";
import { COMPRA_MOEDA_PADRAO, isMoedaCompra } from "#shared/constants/compra";
import type { MoedaCompra } from "#shared/types/compra";
import type { AppSelectOption } from "../../types/appSelect";
import SegmentedControl from "../SegmentedControl.vue";

// O seletor "USD | EUR" de uma linha de valor da Compra. A moeda é da COMPRA: cada linha tem o seu seletor, mas todos mostram a mesma moeda
// (a que chega em `modelValue`) e não guardam estado próprio: escolher em um muda em todos. Só troca o símbolo; nenhum valor é convertido.
// Largura FIXA, para o campo ao lado começar no mesmo lugar em todas as linhas. O `id` é fixo e único por linha (as opções são <id>-USD e <id>-EUR).
// (Provisório até o commit da tela: o seletor segue com as duas opções de antes; o iene entra lá.)
const OPCOES: AppSelectOption<MoedaCompra>[] = (["USD", "EUR"] as const).map((moeda) => ({ value: moeda, label: moeda }));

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
  <div data-seletor-moeda class="w-32 shrink-0">
    <SegmentedControl :id="id" label="Moeda da compra, vale para todos os valores" :model-value="marcada" :options="OPCOES" :disabled="desabilitado" @update:model-value="escolher" />
  </div>
</template>
