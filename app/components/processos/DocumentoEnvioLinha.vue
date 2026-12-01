<script setup lang="ts">
import { computed } from "vue";
import type { ItemDeEnvio } from "../../composables/useFilaDocumentos";
import { podeCancelar } from "../../utils/filaDocumentos";
import { formatarProgressoEmBytes, formatarTamanho } from "../../utils/processoDocumentosApresentacao";
import DocumentoSelo from "./DocumentoSelo.vue";
import ProcessoIcone from "./ProcessoIcone.vue";

// Uma linha da FILA de envio (ver useFilaDocumentos): na fila, enviando (barra de progresso real e cancelar), enviado (verde, por alguns
// segundos) e com erro (vermelho suave, "Tentar de novo" e descartar). Mostra só o que a fila expõe: nunca o caminho do Storage.
const props = defineProps<{ item: ItemDeEnvio }>();

const emit = defineEmits<{ cancelar: []; tentar: []; descartar: [] }>();

const FRASE_DO_ERRO = "Não foi possível enviar. Confira a conexão.";

const cancelavel = computed(() => podeCancelar(props.item.estado));
const tamanho = computed(() => formatarTamanho(props.item.tamanho));
const texto = computed(() => {
  const i = props.item;
  if (i.estado === "na_fila") return `Na fila · ${tamanho.value}`;
  if (i.estado === "enviando") return i.indeterminado ? `Enviando… · ${tamanho.value}` : `Enviando… ${i.percentual}% · ${formatarProgressoEmBytes(i.enviado, i.tamanho)}`;
  if (i.estado === "confirmando") return "Finalizando…";
  return `Enviado · ${tamanho.value}`;
});
const mostraBarra = computed(() => props.item.estado === "enviando" || props.item.estado === "confirmando");
const largura = computed(() => (props.item.estado === "confirmando" ? 100 : props.item.indeterminado ? 40 : props.item.percentual));

// A COR vem à parte (duas cores na mesma classe disputam).
const BOTAO_ICONE =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:outline-none lg:h-9 lg:w-9";
const COR_NEUTRA = "text-ink-soft hover:bg-paper hover:text-ink";
const COR_DO_ERRO = "text-[#7a1a12] hover:bg-[#fbd9d4]";
</script>

<template>
  <li :id="`envio-item-${item.chave}`" data-testid="envio-item" :data-estado="item.estado" class="py-2.5">
    <!-- Erro: linha em vermelho suave. role="alert" faz o leitor de tela anunciar na hora. -->
    <div
      v-if="item.estado === 'erro'"
      role="alert"
      class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-[#f1c1bb] bg-[#fdecea] px-3 py-2.5 text-[#7a1a12]"
    >
      <div class="min-w-0 flex-1 basis-[180px]">
        <p class="truncate text-[13.5px] leading-snug font-medium" :title="item.nome">{{ item.nome }}</p>
        <p class="text-[12px] leading-snug">{{ item.mensagem || FRASE_DO_ERRO }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <button
          :id="`btn-envio-tentar-${item.chave}`"
          type="button"
          class="inline-flex min-h-11 items-center rounded-lg border border-[#f1c1bb] bg-paper-raised px-3 text-[12.5px] font-semibold text-[#7a1a12] transition-colors hover:bg-white lg:min-h-9"
          :aria-label="`Tentar de novo ${item.nome}`"
          @click="emit('tentar')"
        >
          Tentar de novo
        </button>
        <button
          :id="`btn-envio-descartar-${item.chave}`"
          type="button"
          title="Descartar"
          :aria-label="`Descartar ${item.nome}`"
          :class="[BOTAO_ICONE, COR_DO_ERRO]"
          @click="emit('descartar')"
        >
          <ProcessoIcone chave="fechar" class="h-[18px] w-[18px]" />
        </button>
      </div>
    </div>

    <div v-else class="flex items-center gap-3">
      <DocumentoSelo :nome="item.nome" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[14px] leading-snug font-medium text-ink" :title="item.nome">{{ item.nome }}</p>
        <div
          v-if="mostraBarra"
          role="progressbar"
          :aria-label="`Enviando ${item.nome}`"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="item.indeterminado && item.estado === 'enviando' ? undefined : item.estado === 'confirmando' ? 100 : item.percentual"
          class="my-1 h-1.5 overflow-hidden rounded-full bg-[#e3e9e8]"
        >
          <div class="h-full rounded-full bg-accent-dark transition-[width] duration-200" :class="{ 'animate-pulse': item.indeterminado }" :style="{ width: `${largura}%` }" />
        </div>
        <p
          class="flex items-center gap-1 text-[12px] leading-snug"
          :class="item.estado === 'enviado' ? 'font-medium text-[#17653a]' : 'text-ink-soft'"
        >
          <ProcessoIcone v-if="item.estado === 'enviado'" chave="check" class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">{{ texto }}</span>
        </p>
      </div>
      <button
        v-if="cancelavel"
        :id="`btn-envio-cancelar-${item.chave}`"
        type="button"
        title="Cancelar"
        :aria-label="`Cancelar envio de ${item.nome}`"
        :class="[BOTAO_ICONE, COR_NEUTRA]"
        @click="emit('cancelar')"
      >
        <ProcessoIcone chave="fechar" class="h-[18px] w-[18px]" />
      </button>
    </div>
  </li>
</template>
