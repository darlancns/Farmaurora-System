<script setup lang="ts">
import { computed } from "vue";
import { ICONES_PROCESSO, type ChaveIconePainel } from "../../utils/processoIcones";

// Um ícone do registro único de app/utils/processoIcones.ts (traço fino, viewBox 24x24, só <path>). Tamanho e cor vêm da classe de quem usa
// (h-4 w-4, text-...). Decorativo: o botão ou o texto ao lado é quem tem o nome acessível.
const props = defineProps<{ chave: ChaveIconePainel }>();

const caminhos = computed(() => ICONES_PROCESSO[props.chave]);
</script>

<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path v-for="(d, i) in caminhos" :key="i" :d="d" />
  </svg>
</template>
