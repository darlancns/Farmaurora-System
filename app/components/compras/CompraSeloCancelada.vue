<script setup lang="ts">
// O selo "Cancelada" do cabeçalho e dos cartões da lista. Só uma marca, sem ação. (A compra é ATIVA ou CANCELADA: só a cancelada tem selo.)
// No cabeçalho do formulário é o cinza de sempre; no cartão (`noCartao`), que é vermelho, é pequeno, em danger sobre branco.
defineProps<{ noCartao?: boolean }>();
</script>

<template>
  <span
    data-selo-cancelada
    class="inline-block shrink-0 rounded-full font-semibold whitespace-nowrap"
    :class="noCartao ? 'border border-danger bg-paper-raised px-1.5 text-[10.5px] text-danger' : 'bg-hairline/50 px-2 py-0.5 text-[11px] text-ink-soft'"
    >Cancelada</span
  >
</template>
