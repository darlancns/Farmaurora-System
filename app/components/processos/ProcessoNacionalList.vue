<script setup lang="ts">
import { computed } from "vue";
import type { Processo } from "#shared/types/processo";
import { resumoMedicamentos } from "../../utils/processoFormatters";
import {
  colunasNacional,
  etiquetaStatusNacional,
  ordenarListaNacional,
  type ChaveColunaNacional,
} from "../../utils/processoNacionalLista";

// Aba "Nacional" da Lista do Follow-Up: TODOS os processos de compra Nacional (em andamento e entregues), numa lista simples
// (sem grupo por consultor), sem Pasta e sem PO. A linha inteira é um botão que abre a barra lateral (a página decide), como em
// Em andamento; ao fechar, o foco volta para ela (data-linha-processo, ver utils/processoRetornoFoco.ts).
//
// Layout por largura da LISTA (container query, como nas outras listas, porque a barra de navegação e o painel mudam a largura
// real):
// - estreita (celular, < 520px): cartão empilhado; paciente e etiqueta na 1ª linha, medicamento, e as 6 colunas com o rótulo em
//   cima, em 2 colunas (3 a partir de 520px, 6 a partir de 760px, uma linha só de dados);
// - 1000px ou mais: uma linha por processo, com cabeçalho visível; os rótulos das células ficam só para leitor de tela.
// O cartão inteiro é o alvo de toque (bem mais de 44px de altura).

const props = withDefaults(
  defineProps<{
    processos: Processo[];
    // Realce temporário (chegou aqui por ?processo=<id>).
    focoId?: string;
    // A barra lateral deste processo está aberta: a linha fica marcada.
    selecionadoId?: string;
  }>(),
  { focoId: "", selecionadoId: "" },
);

const emit = defineEmits<{
  // Clique (ou Enter/Espaço) na linha: quem abre a barra lateral é a página.
  abrir: [processo: Processo];
}>();

const ordenados = computed<Processo[]>(() => ordenarListaNacional(props.processos));

// Largura de cada coluna na linha larga (1000px+). O cabeçalho usa as MESMAS classes, para alinhar. "Data da compra" é a
// mais larga das datas porque o rótulo do cabeçalho (maiúsculas) é o mais comprido.
const LARGURA_COLUNA: Record<ChaveColunaNacional, string> = {
  consultor: "@[1000px]:w-[112px]",
  responsavel: "@[1000px]:w-[96px]",
  fornecedor: "@[1000px]:w-[130px]",
  dataCompra: "@[1000px]:w-[104px]",
  previsao: "@[1000px]:w-[92px]",
  entrega: "@[1000px]:w-[92px]",
};
const LARGURA_STATUS = "@[1000px]:w-[104px]";
const CABECALHO = colunasNacional({ consultor: "", datas: {} });

// Safari e iOS não focam um <button> clicado ou tocado: o foco vai para ele ANTES de abrir, para a barra saber de qual linha
// veio e devolver o foco a ela.
function abrir(event: MouseEvent, processo: Processo): void {
  (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  emit("abrir", processo);
}
</script>

<template>
  <div
    id="processo-nacional-list"
    class="@container flex flex-col overflow-hidden rounded-lg border border-hairline bg-paper-raised"
  >
    <p v-if="!ordenados.length" id="processo-nacional-vazio" class="px-4 py-6 text-center text-[13px] text-ink-soft">
      Nenhum processo Nacional encontrado.
    </p>

    <!-- Cabeçalho das colunas: só na linha larga. Decorativo para leitor de tela (cada célula tem o próprio rótulo). -->
    <div
      v-if="ordenados.length"
      id="processo-nacional-cabecalho"
      aria-hidden="true"
      class="hidden items-center gap-3 border-b border-hairline px-3.5 py-2 text-[11px] font-semibold tracking-wide text-ink-soft uppercase @[1000px]:flex"
    >
      <span class="flex min-w-0 flex-1 items-center gap-2">
        <span class="w-3.5 shrink-0" />
        <span class="min-w-0 flex-1 truncate">Paciente</span>
        <span class="shrink-0" :class="LARGURA_STATUS">Status</span>
      </span>
      <span class="flex shrink-0 gap-3">
        <span v-for="coluna in CABECALHO" :key="coluna.chave" class="shrink-0 truncate" :class="LARGURA_COLUNA[coluna.chave]">{{
          coluna.rotulo
        }}</span>
      </span>
    </div>

    <div
      v-for="processo in ordenados"
      :id="`processo-nacional-${processo.id}`"
      :key="processo.id"
      class="border-b border-hairline transition-colors last:border-b-0"
      :class="{
        'bg-accent-dark/10 outline-2 -outline-offset-2 outline-accent-dark': processo.id === focoId || processo.id === selecionadoId,
      }"
      :data-selecionada="processo.id === selecionadoId ? 'true' : undefined"
    >
      <!-- Dentro do botão, só spans (conteúdo de frase). -->
      <button
        :id="`btn-linha-processo-${processo.id}`"
        :data-linha-processo="processo.id"
        type="button"
        aria-haspopup="dialog"
        :aria-current="processo.id === selecionadoId ? 'true' : undefined"
        class="flex min-h-11 w-full flex-col gap-2 px-3.5 py-3 text-left transition-colors hover:bg-paper focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-dark @[1000px]:flex-row @[1000px]:items-center @[1000px]:gap-3 @[1000px]:py-2.5"
        @click="abrir($event, processo)"
      >
        <span class="flex min-w-0 items-start gap-2 @[1000px]:flex-1 @[1000px]:items-center">
          <svg
            viewBox="0 0 20 20"
            class="mt-[3px] h-3.5 w-3.5 shrink-0 text-ink-soft @[1000px]:mt-0"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M7.5 5l5 5-5 5" />
          </svg>
          <span class="block min-w-0 flex-1">
            <span
              :id="`nacional-paciente-${processo.id}`"
              class="line-clamp-2 text-[14px] leading-snug font-semibold break-words text-ink @[1000px]:block @[1000px]:truncate @[1000px]:text-[13.5px] @[1000px]:font-medium"
              >{{ processo.paciente }}</span
            >
            <span
              :id="`nacional-medicamento-${processo.id}`"
              :title="resumoMedicamentos(processo.medicamentos)"
              class="block truncate text-[12.5px] text-ink-soft @[1000px]:text-[12px]"
              >{{ resumoMedicamentos(processo.medicamentos) || "—" }}</span
            >
          </span>
          <span class="block shrink-0" :class="LARGURA_STATUS">
            <span
              :id="`nacional-status-${processo.id}`"
              class="inline-block max-w-full truncate rounded-full px-2.5 py-1 text-[11px] leading-none font-semibold"
              :class="etiquetaStatusNacional(processo).classe"
              >{{ etiquetaStatusNacional(processo).rotulo }}</span
            >
          </span>
        </span>

        <span
          class="grid grid-cols-2 gap-x-3 gap-y-2 pl-[22px] @[520px]:grid-cols-3 @[760px]:grid-cols-6 @[1000px]:flex @[1000px]:shrink-0 @[1000px]:gap-3 @[1000px]:pl-0"
        >
          <span
            v-for="coluna in colunasNacional(processo)"
            :key="coluna.chave"
            class="block min-w-0 @[1000px]:shrink-0"
            :class="LARGURA_COLUNA[coluna.chave]"
          >
            <span class="block text-[10.5px] font-semibold tracking-wide text-ink-soft uppercase @[1000px]:sr-only">{{
              coluna.rotulo
            }}</span>
            <span
              :id="`nacional-${coluna.chave}-${processo.id}`"
              class="block truncate text-[12.5px] text-ink @[1000px]:text-[12px] @[1000px]:text-ink-soft"
              :class="coluna.mono ? 'font-mono' : undefined"
              :title="coluna.valor"
              >{{ coluna.valor }}</span
            >
          </span>
        </span>
      </button>
    </div>
  </div>
</template>
