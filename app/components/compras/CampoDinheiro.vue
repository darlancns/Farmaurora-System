<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { COMPRA_MOEDA_PADRAO, COMPRA_MOEDA_SIMBOLO, isMoedaCompra } from "#shared/constants/compra";
import type { MoedaCompra } from "#shared/types/compra";
import { dinheiroDoTexto, dinheiroParaTexto } from "../../utils/comprasDinheiro";
import { formatInvoiceAmountBR } from "../../utils/formatters";
import { INPUT_MONO_CLASS } from "../../utils/processoFormClasses";

// Campo de dinheiro (mono), com o símbolo da moeda da compra ("US$", "€" ou "¥") como prefixo DENTRO do campo (o recuo de 2.75rem serve aos três) (só decoração: não entra no valor nem no nome acessível): o texto digitado fica no campo (nada de reescrever enquanto se digita) e o valor sai como número
// ou null. Vazio = null; "0" = 0. Ao sair do campo o texto vira "1.234,50". Colar "$8,550.00" ou "8.550,00" funciona. Trocar a moeda troca só o símbolo: o texto e o valor ficam como estão.
const props = defineProps<{
  modelValue: number | null;
  id: string;
  /** Ausente ou desconhecida: "USD". */
  moeda?: MoedaCompra;
  disabled?: boolean;
  ariaLabel?: string;
}>();

const emit = defineEmits<{ "update:modelValue": [valor: number | null] }>();

const simbolo = computed(() => COMPRA_MOEDA_SIMBOLO[isMoedaCompra(props.moeda) ? props.moeda : COMPRA_MOEDA_PADRAO]);

const texto = ref(dinheiroParaTexto(props.modelValue));

// O valor mudou de fora (outra compra, versão salva carregada): o campo mostra o novo. Não mexe enquanto o texto já vale o mesmo.
watch(
  () => props.modelValue,
  (valor) => {
    if (dinheiroDoTexto(texto.value) !== valor) texto.value = dinheiroParaTexto(valor);
  },
);

function aoDigitar(event: Event): void {
  texto.value = (event.target as HTMLInputElement).value;
  emit("update:modelValue", dinheiroDoTexto(texto.value));
}

function aoSair(): void {
  if (texto.value.trim() !== "") texto.value = formatInvoiceAmountBR(texto.value);
}
</script>

<template>
  <div class="relative">
    <span aria-hidden="true" data-prefixo-moeda class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 font-mono text-[13px] text-ink-soft select-none">{{ simbolo }}</span>
    <input
      :id="id"
      type="text"
      inputmode="decimal"
      maxlength="17"
      autocomplete="off"
      placeholder="0,00"
      :class="INPUT_MONO_CLASS"
      style="padding-left: 2.75rem"
      :value="texto"
      :disabled="disabled"
      :aria-label="ariaLabel"
      @input="aoDigitar"
      @blur="aoSair"
    />
  </div>
</template>
