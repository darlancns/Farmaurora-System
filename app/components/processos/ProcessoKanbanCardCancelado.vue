<script setup lang="ts">
import { computed } from "vue";
import type { Processo } from "#shared/types/processo";
import { rotuloPastaPo } from "#shared/utils/rotuloPasta";
import { motivoDoCancelamento, textoCanceladoEm } from "../../utils/processoCanceladoLista";
import { resumoMedicamentos } from "../../utils/processoFormatters";
import { ICONES_CARD, type ChaveIconeCard } from "../../utils/processoIcones";
import { linhasInfoKanbanCancelado } from "../../utils/processoKanbanInfo";

// Card de um processo CANCELADO, na 6ª coluna do Kanban ("Cancelado"). Mesmo comportamento do card de sempre (ProcessoKanbanCard):
// o <article> inteiro é o controle que abre a barra lateral (role="button", tabindex="0", Enter/Espaço, foco visível, nenhum <button>
// dentro), com os mesmos ids e atributos (processo-card-<id>, data-kanban-card), para o foco voltar a ele ao fechar a barra e o
// "ir até o processo" achá-lo. Diferenças, de propósito:
// - NÃO arrasta: sem `draggable` e sem dragstart (cancelar e reativar só se fazem na barra do processo);
// - fundo cinza #eef2f1 com borda tracejada; a etiqueta "Cancelado" (#44585f sobre #e0e7e5) ocupa o lugar do Pago/Pendente;
// - paciente e medicamento em cor normal, sem riscado; "Cancelado em DD/MM" (dia de Brasília) e, se houver, o motivo (até 2 linhas);
// - bloquinhos só com Responsável e Consultor (nada de fornecedor, previsão nem Cia. aérea).
// Sem vermelho e sem opacidade reduzida (opacity-60 já significa "movendo" no card normal).
// O nome acessível vem do conteúdo (pasta, etiqueta, paciente, medicamento, "Cancelado em DD/MM", "Motivo: …", responsável e consultor).
const props = withDefaults(
  defineProps<{
    processo: Processo;
    // Realce temporário (chegou aqui por ?processo=<id>).
    destaque?: boolean;
  }>(),
  { destaque: false },
);

const emit = defineEmits<{
  abrir: [processo: Processo];
}>();

const pastaPo = computed(() => rotuloPastaPo(props.processo.pasta, props.processo.numeroPo));
const medicamento = computed(() => resumoMedicamentos(props.processo.medicamentos));
const canceladoEm = computed(() => textoCanceladoEm(props.processo));
const motivo = computed(() => motivoDoCancelamento(props.processo));
const linhasInfo = computed(() => linhasInfoKanbanCancelado(props.processo));

function caminhosIcone(chave: string): string[] {
  return ICONES_CARD[chave as ChaveIconeCard] ?? [];
}

function abrir(): void {
  emit("abrir", props.processo);
}

// Espaço/Enter num role="button": abre e não rola a página (o padrão do Espaço).
function onKeydown(event: KeyboardEvent): void {
  if (event.target !== event.currentTarget) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    abrir();
  }
}
</script>

<template>
  <article
    :id="`processo-card-${processo.id}`"
    :data-testid="`processo-card-${processo.id}`"
    data-kanban-card
    data-kanban-card-cancelado
    role="button"
    tabindex="0"
    aria-haspopup="dialog"
    class="flex min-h-11 cursor-pointer flex-col gap-[3px] rounded-lg border bg-[#eef2f1] px-3 py-2.5 text-left transition-colors hover:border-accent-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-dark"
    :class="destaque ? 'border-solid border-accent-dark bg-accent-dark/10 outline-2 -outline-offset-2 outline-accent-dark' : 'border-dashed border-[#9fb0ad]'"
    @click="abrir"
    @keydown="onKeydown"
    @dragstart.prevent
  >
    <span class="flex w-full items-center justify-between gap-3">
      <span
        :id="`card-pasta-po-${processo.id}`"
        class="min-h-lh min-w-0 truncate font-mono text-[11.5px] text-[#4c6069]"
        :title="pastaPo || undefined"
        >{{ pastaPo }}</span
      >
      <span
        :id="`card-cancelado-etiqueta-${processo.id}`"
        class="shrink-0 rounded-full bg-[#e0e7e5] px-[9px] py-px text-[11.5px] leading-snug font-semibold text-[#44585f]"
        >Cancelado</span
      >
    </span>

    <span :id="`card-paciente-${processo.id}`" class="mt-[2px] line-clamp-2 text-[16px] leading-[1.25] font-semibold tracking-[-0.01em] break-words text-ink">{{
      processo.paciente
    }}</span>

    <span
      :id="`card-medicamento-${processo.id}`"
      class="line-clamp-2 text-[12px] leading-[1.35] font-medium tracking-[0.02em] break-words text-ink-soft uppercase"
      :title="medicamento"
      >{{ medicamento }}</span
    >

    <span :id="`card-cancelado-em-${processo.id}`" class="mt-[3px] text-[12px] leading-[1.35] font-semibold text-[#44585f]">{{ canceladoEm }}</span>

    <span
      v-if="motivo"
      :id="`card-cancelado-motivo-${processo.id}`"
      class="line-clamp-2 text-[12px] leading-[1.35] font-medium break-words text-ink-soft"
      :title="motivo"
      ><span class="sr-only">Motivo: </span>{{ motivo }}</span
    >

    <span v-if="linhasInfo.length" :id="`card-info-${processo.id}`" class="mt-[7px] flex w-full min-w-0 flex-col gap-1">
      <span
        v-for="linha in linhasInfo"
        :id="`card-info-${linha.chave}-${processo.id}`"
        :key="linha.chave"
        class="flex w-full min-w-0 divide-x divide-[#d5dedb] overflow-hidden rounded-[8px] border border-[#d5dedb] bg-[#f6f8f8]"
      >
        <span
          v-for="celula in linha.celulas"
          :id="`card-${celula.chave}-${processo.id}`"
          :key="celula.chave"
          class="relative flex min-w-0 flex-auto items-center gap-1.5 px-[9px] py-1 text-[#44585f]"
          :class="celula.prioritaria ? 'max-w-[45%] shrink-0' : ''"
          :title="celula.titulo"
        >
          <svg
            viewBox="0 0 24 24"
            class="h-3.5 w-3.5 shrink-0 text-[#6b7f87]"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path v-for="(d, i) in caminhosIcone(celula.chave)" :key="i" :d="d" />
          </svg>
          <span class="sr-only">{{ celula.rotulo }}: </span>
          <span class="flex min-h-4 min-w-0 items-baseline overflow-hidden text-[12px] leading-4 font-medium">
            <span class="min-w-0 truncate">{{ celula.texto }}</span>
          </span>
        </span>
      </span>
    </span>
  </article>
</template>
