<script setup lang="ts">
import { computed } from "vue";
import { seloDoDocumento } from "../../utils/processoDocumentosApresentacao";

// O selo colorido do tipo de arquivo (PDF, DOC, XLS, IMG, ZIP ou ARQ), pela extensão do nome. 36x36 (raio 8) na lista; `grande` (52x52, raio
// 12) na miniatura da grade quando não há imagem para mostrar. Decorativo: o nome do arquivo já diz o tipo.
const props = withDefaults(defineProps<{ nome: string; grande?: boolean }>(), { grande: false });

const selo = computed(() => seloDoDocumento(props.nome));
</script>

<template>
  <span
    data-testid="documento-selo"
    class="flex shrink-0 items-center justify-center font-bold select-none"
    :class="[selo.classe, grande ? 'h-[52px] w-[52px] rounded-xl text-[14px]' : 'h-9 w-9 rounded-lg text-[10.5px]']"
    aria-hidden="true"
    >{{ selo.texto }}</span
  >
</template>
