<script setup lang="ts">
import { computed } from "vue";
import { COMPRA_MOEDA_PADRAO, COMPRA_MOEDAS, isMoedaCompra } from "#shared/constants/compra";
import type { Moeda } from "#shared/types/Pagamento";
import type { AppSelectOption } from "../../types/appSelect";
import SegmentedControl from "../SegmentedControl.vue";

// O seletor "USD | EUR" de uma linha de valor da Compra. A moeda é da COMPRA: cada linha tem o seu seletor, mas todos mostram a mesma moeda
// (a que chega em `modelValue`) e não guardam estado próprio: escolher em um muda em todos. Só troca o símbolo; nenhum valor é convertido.
// Largura FIXA, para o campo ao lado começar no mesmo lugar em todas as linhas. O `id` é fixo e único por linha (as opções são <id>-USD e <id>-EUR).
const OPCOES: AppSelectOption<Moeda>[] = COMPRA_MOEDAS.map((moeda) => ({ value: moeda, label: moeda }));

const props = defineProps<{ modelValue: Moeda; id: string; desabilitado?: boolean }>();
const emit = defineEmits<{ "update:modelValue": [moeda: Moeda] }>();

// Compra lida sem o campo (ou com uma moeda desconhecida): mostra "USD", como o prefixo do campo e o resumo.
const marcada = computed<Moeda>(() => (isMoedaCompra(props.modelValue) ? props.modelValue : COMPRA_MOEDA_PADRAO));

// Clicar na que já está marcada não é mudança (não dispara o salvamento).
function escolher(moeda: Moeda): void {
  if (moeda !== marcada.value) emit("update:modelValue", moeda);
}
</script>

<template>
  <div data-seletor-moeda class="w-32 shrink-0">
    <SegmentedControl :id="id" label="Moeda da compra, vale para todos os valores" :model-value="marcada" :options="OPCOES" :disabled="desabilitado" @update:model-value="escolher" />
  </div>
</template>
