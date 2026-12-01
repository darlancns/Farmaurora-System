<script setup lang="ts">
import { computed, ref } from "vue";
import type { Processo } from "#shared/types/processo";
import { metaDoStatus, rotuloStatusProcesso } from "../../utils/processoStatus";
import { resumoMedicamentos } from "../../utils/processoFormatters";
import { remessaVisivelNaLinha, type ContagemPorPasta } from "../../utils/remessaNaLinha";
import { pastaLimpa } from "#shared/utils/rotuloPasta";
import { rotuloCompraNacional } from "../../utils/processoCompra";
import ConfirmDialog from "../ConfirmDialog.vue";

const props = withDefaults(
  defineProps<{
    processo: Processo;
    readonly?: boolean;
    // Realce temporário (chegou aqui por ?processo=<id>).
    destaque?: boolean;
    // A barra lateral deste processo está aberta: a linha fica marcada (mesmo realce).
    selecionada?: boolean;
    // Pasta → quantos processos a têm (TODOS os carregados); ver utils/remessaNaLinha.ts.
    contagemPasta?: ContagemPorPasta;
  }>(),
  { readonly: false, destaque: false, selecionada: false, contagemPasta: () => new Map() },
);

const emit = defineEmits<{
  // Clique (ou Enter/Espaço) na linha: quem abre a barra lateral é a página.
  abrir: [processo: Processo];
  delete: [id: string];
}>();

const showDeleteConfirm = ref(false);
const deleteConfirmMessage = computed(
  () => `Excluir o processo de ${props.processo.paciente}? Essa ação não pode ser desfeita.`
);

const statusMeta = computed(() => metaDoStatus(props.processo.status));
const statusLabel = computed(() => rotuloStatusProcesso(props.processo));
const hasPendencias = computed(() => props.processo.pendencias.length > 0);
// "Remessa N" só quando N > 1 ou a pasta se repete entre TODOS os processos (a contagem vem da página).
const mostrarRemessa = computed(() => remessaVisivelNaLinha(props.processo, props.contagemPasta));
// Pasta opcional: vazia, some da linha junto com o "·" e o rótulo "Pasta" que a acompanham.
const pasta = computed(() => pastaLimpa(props.processo.pasta));
// "Compra nacional" ("" na Importação). Celular: linha própria antes de "Ordem · Pasta · PO"; desktop: depois da "Ordem N" e
// antes da pasta e do PO.
const compraNacional = computed(() => rotuloCompraNacional(props.processo));
const medicamentoResumo = computed(() => resumoMedicamentos(props.processo.medicamentos));

// Safari e iOS não focam um <button> clicado ou tocado: o foco vai para ele ANTES de abrir, para a barra saber de qual
// linha veio e devolver o foco a ela.
function abrir(event: MouseEvent): void {
  (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  emit("abrir", props.processo);
}

function confirmDelete(): void {
  showDeleteConfirm.value = false;
  emit("delete", props.processo.id);
}

</script>

<template>
  <div
    :id="`processo-row-${processo.id}`"
    class="@container border-b border-hairline transition-colors last:border-b-0"
    :class="{ 'bg-accent-dark/10 outline-2 -outline-offset-2 outline-accent-dark': destaque || selecionada }"
    :data-selecionada="selecionada ? 'true' : undefined"
  >
    <!-- O botão da linha e a lixeira são IRMÃOS (botão dentro de botão não é HTML válido). Este contêiner faz o arranjo:
         em coluna e, com 700px ou mais de linha, lado a lado; o realce do mouse vale para a linha inteira. -->
    <div class="flex flex-col transition-colors hover:bg-paper @[700px]:flex-row">
    <!-- Com a lixeira (lg+), o respiro até ela é o de sempre: 6px em coluna; lado a lado, 12px. -->
    <button
      :id="`btn-linha-processo-${processo.id}`"
      :data-linha-processo="processo.id"
      type="button"
      aria-haspopup="dialog"
      :aria-current="selecionada ? 'true' : undefined"
      class="flex w-full min-w-0 flex-col items-stretch gap-1.5 px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-dark @[700px]:w-auto @[700px]:flex-1 @[700px]:flex-row @[700px]:items-center @[700px]:gap-3"
      :class="readonly ? undefined : 'lg:pb-1.5 lg:@[700px]:pr-3 lg:@[700px]:pb-2.5'"
      @click="abrir"
    >
      <!--
        Abaixo de lg (mobile/tablet): card de 4 linhas. Em lg+ este bloco some e o bloco abaixo
        (`contents`, ou seja, sem caixa própria) devolve ao botão exatamente os mesmos filhos de
        sempre, com as mesmas classes e container queries (@[700px]) — por isso os dois blocos
        são irmãos em vez de reaproveitar os mesmos elementos. Os ids do bloco mobile levam o
        prefixo "mobile-" pra não duplicar os do desktop.
      -->
      <div class="flex w-full min-w-0 flex-col gap-1 lg:hidden">
        <div class="flex items-start gap-2">
          <svg
            viewBox="0 0 20 20"
            class="mt-[3px] h-3.5 w-3.5 shrink-0 text-ink-soft"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M7.5 5l5 5-5 5" />
          </svg>

          <svg
            v-if="hasPendencias"
            :id="`mobile-icon-pendencia-${processo.id}`"
            title="Possui pendências"
            viewBox="0 0 24 24"
            class="mt-px h-4 w-4 shrink-0 text-danger"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
            />
          </svg>

          <span
            :id="`mobile-paciente-${processo.id}`"
            class="line-clamp-2 min-w-0 flex-1 text-[14px] leading-snug font-semibold break-words text-ink"
          >
            {{ processo.paciente }}
          </span>

          <span
            :id="`mobile-badge-status-${processo.id}`"
            class="max-w-[45%] shrink-0 truncate rounded-full px-2.5 py-1 text-[11px] leading-none font-semibold"
            :class="statusMeta.badgeClass"
            :title="statusLabel"
          >
            {{ statusLabel }}
          </span>
        </div>

        <!-- "Ordem N · Pasta X · PO", cada parte só quando existe (sem "Pasta " solto nem "·" sobrando). Na compra nacional,
             "Compra nacional" vem antes, em LINHA PRÓPRIA (block) e sem "·": na mesma linha, no celular, ela empurrava o PO, que
             o break-all partia no meio ("P" / "O26-10-0471"). A linha de Ordem, pasta e PO fica como sempre. -->
        <p
          v-if="mostrarRemessa || compraNacional || pasta || processo.numeroPo"
          :id="`mobile-ordem-pasta-${processo.id}`"
          class="pl-[22px] text-[12px] text-ink-soft"
        >
          <span v-if="compraNacional" :id="`mobile-compra-${processo.id}`" class="block">{{ compraNacional }}</span>
          <span v-if="mostrarRemessa" :id="`mobile-remessa-${processo.id}`">Ordem {{ processo.numeroRemessa }}</span>
          <template v-if="pasta">
            <template v-if="mostrarRemessa"> · </template>Pasta
            <span class="font-mono">{{ pasta }}</span>
          </template>
          <template v-if="processo.numeroPo">
            <template v-if="mostrarRemessa || pasta"> · </template>
            <span :id="`mobile-numero-po-${processo.id}`" class="font-mono break-all">{{ processo.numeroPo }}</span>
          </template>
        </p>

        <p class="truncate pl-[22px] text-[12.5px] text-ink-soft">{{ medicamentoResumo }}</p>

        <div class="flex items-center justify-between gap-3 pl-[22px] text-[11.5px] text-ink-soft">
          <span class="flex shrink-0 items-center gap-1.5">
            <svg
              viewBox="0 0 24 24"
              class="h-3.5 w-3.5 shrink-0"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5"
              />
            </svg>
            <span :id="`mobile-previsao-${processo.id}`" class="font-mono">{{ processo.datas.previsaoEntrega || "—" }}</span>
          </span>

          <span :id="`mobile-responsavel-${processo.id}`" class="min-w-0 truncate text-right">
            {{ processo.responsavelOperacional || "—" }}
          </span>
        </div>
      </div>

      <div class="hidden lg:contents">
      <div class="flex items-center gap-3 @[700px]:min-w-0 @[700px]:flex-1">
        <svg
          viewBox="0 0 20 20"
          class="h-3.5 w-3.5 shrink-0 text-ink-soft"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M7.5 5l5 5-5 5" />
        </svg>

        <svg
          v-if="hasPendencias"
          :id="`icon-pendencia-${processo.id}`"
          title="Possui pendências"
          viewBox="0 0 24 24"
          class="h-4 w-4 shrink-0 text-danger"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
          />
        </svg>

        <div class="min-w-0 flex-1">
          <div class="flex flex-col gap-0.5 @[700px]:flex-row @[700px]:items-baseline @[700px]:gap-2">
            <span class="truncate text-[13.5px] font-medium text-ink">{{ processo.paciente }}</span>
            <div class="flex items-center gap-2 @[700px]:contents">
              <span
                v-if="mostrarRemessa"
                :id="`remessa-${processo.id}`"
                class="shrink-0 text-[11.5px] text-ink-soft"
                >Ordem {{ processo.numeroRemessa }}</span
              >
              <template v-if="compraNacional">
                <span class="shrink-0 text-[11.5px] text-ink-soft/60">·</span>
                <span :id="`linha-compra-${processo.id}`" class="shrink-0 text-[11.5px] text-ink-soft">{{ compraNacional }}</span>
              </template>
              <template v-if="pasta">
                <span class="shrink-0 text-[11.5px] text-ink-soft/60">·</span>
                <span class="shrink-0 font-mono text-[11.5px] text-ink-soft">{{ pasta }}</span>
              </template>
              <template v-if="processo.numeroPo">
                <span class="shrink-0 text-[11.5px] text-ink-soft/60">·</span>
                <span
                  :id="`numero-po-${processo.id}`"
                  :title="processo.numeroPo"
                  class="min-w-0 max-w-[11rem] truncate font-mono text-[11.5px] text-ink-soft @[1400px]:max-w-none"
                  >{{ processo.numeroPo }}</span
                >
              </template>
            </div>
          </div>
          <span class="block truncate text-[12px] text-ink-soft @[1400px]:hidden">{{ medicamentoResumo }}</span>
        </div>
      </div>

      <!-- Telas grandes (linha com 1400px ou mais — container query, não janela, porque a sidebar e o painel mudam a
           largura real): o medicamento sai da 2ª linha e vira uma coluna própria e flexível, numa linha só com
           reticências e o texto completo no title. Abaixo de 1400px este span não aparece e a linha é a de sempre. -->
      <span
        :id="`medicamento-coluna-${processo.id}`"
        :title="medicamentoResumo"
        class="hidden min-w-0 flex-1 truncate text-[12px] text-ink-soft @[1400px]:block"
        >{{ medicamentoResumo }}</span
      >

      <div class="flex flex-wrap items-center gap-2 @[700px]:flex-nowrap @[700px]:gap-3">
        <span
          :id="`badge-status-${processo.id}`"
          class="max-w-[200px] shrink-0 truncate rounded-full px-2.5 py-1 text-[11px] font-semibold"
          :class="statusMeta.badgeClass"
          :title="statusLabel"
        >
          {{ statusLabel }}
        </span>

        <span class="shrink-0 text-right font-mono text-[12px] text-ink-soft @[700px]:w-[92px] @[1400px]:w-[110px]">
          {{ processo.datas.previsaoEntrega || "—" }}
        </span>

        <!-- Responsável: 110px até 1400px de linha; acima, entre 110 e 180px (8% da linha), igual em todas as linhas. -->
        <span
          class="shrink-0 text-right text-[12px] text-ink-soft @[700px]:w-[110px] @[700px]:truncate @[1400px]:w-[clamp(110px,8cqw,180px)]"
        >
          {{ processo.responsavelOperacional || "—" }}
        </span>
      </div>

      </div>
    </button>

    <!-- Lixeira da linha: só em lg+ (abaixo disso, exclui-se pela barra lateral). -->
    <div v-if="!readonly" class="hidden shrink-0 justify-end px-3.5 pb-2.5 lg:flex @[700px]:items-center @[700px]:py-2.5 @[700px]:pl-0">
      <button
        :id="`btn-delete-processo-${processo.id}`"
        type="button"
        title="Excluir"
        aria-label="Excluir"
        class="shrink-0 rounded-md p-3.5 text-ink-soft transition-colors hover:text-danger md:p-1.5"
        @click="showDeleteConfirm = true"
      >
        <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
        </svg>
      </button>
    </div>
    </div>
  </div>

  <ConfirmDialog
    v-if="showDeleteConfirm"
    title="Excluir processo"
    :message="deleteConfirmMessage"
    confirm-label="Sim, excluir"
    cancel-label="Cancelar"
    danger
    @confirm="confirmDelete"
    @close="showDeleteConfirm = false"
  />
</template>
