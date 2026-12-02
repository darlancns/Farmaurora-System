<script setup lang="ts">
import { computed } from "vue";
import { tituloDoAvisoDeRecusa, type RecusaDeArquivo } from "../../utils/processoDocumentosApresentacao";
import ProcessoIcone from "./ProcessoIcone.vue";

// O aviso vermelho dos arquivos recusados NA HORA (antes de chamar o servidor): "N arquivos não foram adicionados:" e uma linha por arquivo com
// o motivo. Os válidos seguem normalmente. Botão de fechar. role="alert": o leitor de tela anuncia ao aparecer.
// `prefixoId`: o começo dos ids do aviso e do botão de fechar (padrão "documentos", o da barra lateral). O formulário de novo processo passa o
// dele ("processo-anexos") para os ids não se repetirem se os dois aparecerem juntos.
const props = withDefaults(defineProps<{ recusas: RecusaDeArquivo[]; prefixoId?: string }>(), { prefixoId: "documentos" });

defineEmits<{ fechar: [] }>();

const titulo = computed(() => tituloDoAvisoDeRecusa(props.recusas.length));
</script>

<template>
  <div :id="`${prefixoId}-aviso-recusa`" role="alert" class="flex items-start gap-2 rounded-lg border border-[#f1c1bb] bg-[#fdecea] py-2.5 pr-1.5 pl-3 text-[#7a1a12]">
    <ProcessoIcone chave="alerta" class="mt-0.5 h-4 w-4 shrink-0" />
    <div class="min-w-0 flex-1">
      <p class="text-[13px] leading-snug font-semibold">{{ titulo }}</p>
      <ul class="mt-1 max-h-40 list-none overflow-y-auto text-[12.5px] leading-snug">
        <li v-for="(r, i) in recusas" :key="i" class="break-words">{{ r.texto }}</li>
      </ul>
    </div>
    <button
      :id="prefixoId === 'documentos' ? 'btn-documentos-fechar-aviso' : `${prefixoId}-fechar-aviso`"
      type="button"
      title="Fechar aviso"
      aria-label="Fechar aviso"
      class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[#fbd9d4] focus-visible:ring-2 focus-visible:ring-[#7a1a12] focus-visible:outline-none lg:h-9 lg:w-9"
      @click="$emit('fechar')"
    >
      <ProcessoIcone chave="fechar" class="h-4 w-4" />
    </button>
  </div>
</template>
