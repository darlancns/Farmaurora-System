<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { DocumentoDoProcesso } from "#shared/types/processoDocumento";
import { carregarMiniatura } from "../../utils/miniaturasDocumentos";
import { metaDoDocumento, podeTerMiniatura } from "../../utils/processoDocumentosApresentacao";
import DocumentoSelo from "./DocumentoSelo.vue";
import ProcessoIcone from "./ProcessoIcone.vue";

// Um documento no modo GRADE: miniatura (104px; 92px abaixo de lg), nome 13px, "1,2 MB · 28/11" e uma faixa de botões iguais (Abrir | Baixar |
// Apagar), 40px (44px abaixo de lg). A miniatura REAL só existe para imagens PNG/JPEG/WebP/GIF de até ~3 MB e só é pedida quando o cartão
// aparece na tela (IntersectionObserver); este componente só existe no modo Grade, então a Lista nunca baixa miniatura. Se falhar, ou para
// qualquer outro arquivo, fica o selo grande.
const props = withDefaults(
  defineProps<{
    processoId: string;
    documento: DocumentoDoProcesso;
    readonly?: boolean;
    ocupado?: boolean;
    apagando?: boolean;
    aviso?: string | null;
  }>(),
  { readonly: false, ocupado: false, apagando: false, aviso: null },
);

const emit = defineEmits<{ abrir: []; baixar: []; apagar: [] }>();

const meta = computed(() => metaDoDocumento(props.documento, "grade"));
const comMiniatura = computed(() => podeTerMiniatura(props.documento));

const areaRef = ref<HTMLElement | null>(null);
const src = ref<string | null>(null);
let observador: IntersectionObserver | null = null;
let ativo = true;

async function buscarMiniatura(): Promise<void> {
  const endereco = await carregarMiniatura(props.processoId, props.documento.id);
  if (ativo) src.value = endereco;
}

onMounted(() => {
  if (!comMiniatura.value) return;
  // Sem IntersectionObserver (navegador muito antigo): pede logo, o limitador ainda segura os 4 por vez.
  if (typeof IntersectionObserver === "undefined" || !areaRef.value) {
    void buscarMiniatura();
    return;
  }
  observador = new IntersectionObserver((entradas) => {
    if (!entradas.some((e) => e.isIntersecting)) return;
    observador?.disconnect();
    observador = null;
    void buscarMiniatura();
  });
  observador.observe(areaRef.value);
});

onBeforeUnmount(() => {
  ativo = false;
  observador?.disconnect();
});

// A COR vem à parte (duas cores na mesma classe disputam).
const BOTAO =
  "flex h-11 items-center justify-center transition-colors focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:outline-none focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";
const COR_NEUTRA = "text-ink-soft hover:bg-paper hover:text-ink";
const COR_PERIGO = "text-[#b42318] hover:bg-[#fdecea]";
</script>

<template>
  <li :id="`documento-item-${documento.id}`" data-testid="documento-item" class="min-w-0">
    <div class="flex h-full flex-col overflow-hidden rounded-xl border border-hairline bg-paper-raised">
      <div ref="areaRef" class="flex h-[92px] items-center justify-center overflow-hidden bg-[#f4f7f6] lg:h-[104px]" data-testid="documento-miniatura">
        <img v-if="src" :src="src" alt="" class="h-full w-full object-cover" loading="lazy" decoding="async" @error="src = null" />
        <DocumentoSelo v-else :nome="documento.nomeOriginal" grande />
      </div>
      <div class="min-w-0 flex-1 px-2.5 pt-2 pb-2">
        <p class="truncate text-[13px] leading-snug font-medium text-ink" :title="documento.nomeOriginal">{{ documento.nomeOriginal }}</p>
        <p class="truncate text-[12px] leading-snug text-ink-soft">{{ meta }}</p>
        <p v-if="aviso" :id="`documento-aviso-${documento.id}`" role="alert" class="mt-1 text-[12px] leading-snug text-[#7a1a12]">{{ aviso }}</p>
      </div>
      <div class="grid auto-cols-fr grid-flow-col divide-x divide-hairline border-t border-hairline">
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
  </li>
</template>
