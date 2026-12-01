<script setup lang="ts">
import { computed } from "vue";
import type { DocumentoDoProcesso } from "#shared/types/processoDocumento";
import { metaDoDocumento } from "../../utils/processoDocumentosApresentacao";
import DocumentoSelo from "./DocumentoSelo.vue";
import ProcessoIcone from "./ProcessoIcone.vue";

// Um documento no modo LISTA: selo, nome (uma linha, com reticências), "1,2 MB · 28/11/2026 · Bruno" e, à direita, os botões de ícone: Abrir
// (só se abre no navegador), Baixar e Apagar (só para quem edita: `readonly` esconde). Aviso curto de erro na própria linha, sem alert().
// Os ids dos botões levam o id do documento (fixos). Nunca recebe nem mostra o caminho interno: o DTO não o tem.
const props = withDefaults(
  defineProps<{
    documento: DocumentoDoProcesso;
    readonly?: boolean;
    /** Abrindo ou baixando: os botões ficam desabilitados. */
    ocupado?: boolean;
    apagando?: boolean;
    aviso?: string | null;
  }>(),
  { readonly: false, ocupado: false, apagando: false, aviso: null },
);

const emit = defineEmits<{ abrir: []; baixar: []; apagar: [] }>();

const meta = computed(() => metaDoDocumento(props.documento, "lista"));

// Botão de ícone sem borda: 44x44 abaixo de lg (alvo de toque) e 36x36 em lg+. A COR vem à parte (duas cores na mesma classe disputam).
const BOTAO =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 lg:h-9 lg:w-9";
const COR_NEUTRA = "text-ink-soft hover:bg-paper hover:text-ink";
const COR_PERIGO = "text-[#b42318] hover:bg-[#fdecea]";
</script>

<template>
  <li :id="`documento-item-${documento.id}`" data-testid="documento-item" class="py-2.5">
    <div class="flex items-center gap-3">
      <DocumentoSelo :nome="documento.nomeOriginal" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[14px] leading-snug font-medium text-ink" :title="documento.nomeOriginal">{{ documento.nomeOriginal }}</p>
        <p class="truncate text-[12px] leading-snug text-ink-soft">{{ meta }}</p>
      </div>
      <div class="flex shrink-0 items-center">
        <button
          v-if="documento.abreNoNavegador"
          :id="`btn-documento-abrir-${documento.id}`"
          type="button"
          title="Abrir"
          :aria-label="`Abrir ${documento.nomeOriginal}`"
          :aria-busy="ocupado ? 'true' : undefined"
          :disabled="ocupado"
          :class="[BOTAO, COR_NEUTRA]"
          @click="emit('abrir')"
        >
          <ProcessoIcone chave="olho" class="h-[18px] w-[18px]" />
        </button>
        <button
          :id="`btn-documento-baixar-${documento.id}`"
          type="button"
          title="Baixar"
          :aria-label="`Baixar ${documento.nomeOriginal}`"
          :aria-busy="ocupado ? 'true' : undefined"
          :disabled="ocupado"
          :class="[BOTAO, COR_NEUTRA]"
          @click="emit('baixar')"
        >
          <ProcessoIcone chave="download" class="h-[18px] w-[18px]" />
        </button>
        <button
          v-if="!readonly"
          :id="`btn-documento-apagar-${documento.id}`"
          type="button"
          title="Apagar"
          :aria-label="`Apagar ${documento.nomeOriginal}`"
          :aria-busy="apagando ? 'true' : undefined"
          :disabled="apagando"
          :class="[BOTAO, COR_PERIGO]"
          @click="emit('apagar')"
        >
          <ProcessoIcone chave="lixeira" class="h-[18px] w-[18px]" />
        </button>
      </div>
    </div>
    <p v-if="aviso" :id="`documento-aviso-${documento.id}`" role="alert" class="mt-1.5 pl-12 text-[12px] leading-snug text-[#7a1a12]">{{ aviso }}</p>
  </li>
</template>
