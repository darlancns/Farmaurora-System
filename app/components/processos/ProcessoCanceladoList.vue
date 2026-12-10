<script setup lang="ts">
import type { Processo } from "#shared/types/processo";
import { resumoMedicamentos } from "../../utils/processoFormatters";
import {
  colunasCancelado,
  motivoDoCancelamento,
  diaDoCancelamento,
  textoCanceladoEm,
  type ChaveColunaCancelado,
} from "../../utils/processoCanceladoLista";
import { rotuloCompraNacional } from "../../utils/processoCompra";

// Aba "Cancelados" da Lista do Follow-Up: TODO processo cancelado (Importação ou Nacional, qualquer status), do cancelado há menos
// tempo para o mais antigo (a ordem já vem pronta de separarListasComNacional). Lista simples, sem grupo por consultor, SOMENTE
// LEITURA: a linha inteira é um botão que abre a barra lateral (a página decide), como nas outras abas; não há "Editar" nem
// "Excluir" na linha. Ao fechar a barra, o foco volta para ela (data-linha-processo, ver utils/processoRetornoFoco.ts).
//
// Visual sóbrio: cinza do projeto, sem vermelho (a página Compras usa vermelho para "cancelada") e sem texto riscado. A etiqueta
// "Cancelado" é cinza (#44585f sobre #e0e7e5) e "Compra nacional" aparece como etiqueta quando o processo é Nacional.
//
// Layout por largura da LISTA (container query, como nas outras listas, porque a barra de navegação e o painel mudam a largura real):
// - estreita (celular, < 520px): cartão empilhado: paciente e medicamento, etiquetas, as 5 células com o rótulo em cima (2 colunas;
//   3 a partir de 520px, 5 a partir de 760px) e o motivo embaixo (até 2 linhas; sem motivo, nada);
// - 1000px ou mais: uma linha por processo, com cabeçalho visível; os rótulos das células ficam só para leitor de tela, e o motivo
//   é uma coluna de uma linha com reticências (o texto completo no title).
// O cartão inteiro é o alvo de toque (bem mais de 44px de altura).

const props = withDefaults(
  defineProps<{
    // Já na ordem da aba (separarListasComNacional).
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

// Largura de cada coluna na linha larga (1000px+). O cabeçalho usa as MESMAS classes, para alinhar.
const LARGURA_COLUNA: Record<ChaveColunaCancelado | "canceladoEm", string> = {
  pastaPo: "@[1000px]:w-[112px]",
  consultor: "@[1000px]:w-[84px]",
  responsavel: "@[1000px]:w-[92px]",
  fornecedor: "@[1000px]:w-[84px]",
  canceladoEm: "@[1000px]:w-[100px]",
};
const LARGURA_ETIQUETAS = "@[1000px]:w-[112px]";
const CABECALHO = [
  ...colunasCancelado({ pasta: "", consultor: "", fornecedor: "" }).map((c) => ({ chave: c.chave, rotulo: c.rotulo })),
  { chave: "canceladoEm" as const, rotulo: "Cancelado em" },
];

// Safari e iOS não focam um <button> clicado ou tocado: o foco vai para ele ANTES de abrir, para a barra saber de qual linha
// veio e devolver o foco a ela.
function abrir(event: MouseEvent, processo: Processo): void {
  (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  emit("abrir", processo);
}
</script>

<template>
  <div
    id="processo-cancelado-list"
    class="@container flex flex-col overflow-hidden rounded-lg border border-hairline bg-paper-raised"
  >
    <p v-if="!props.processos.length" id="processo-cancelado-vazio" class="px-4 py-6 text-center text-[13px] text-ink-soft">
      Nenhum processo cancelado.
    </p>

    <!-- Cabeçalho das colunas: só na linha larga. Decorativo para leitor de tela (cada célula tem o próprio rótulo). -->
    <div
      v-if="props.processos.length"
      id="processo-cancelado-cabecalho"
      aria-hidden="true"
      class="hidden items-center gap-3 border-b border-hairline px-3.5 py-2 text-[11px] font-semibold tracking-wide text-ink-soft uppercase @[1000px]:flex"
    >
      <span class="flex min-w-0 flex-1 items-center gap-2">
        <span class="w-3.5 shrink-0" />
        <span class="min-w-0 flex-1 truncate">Paciente</span>
      </span>
      <span class="shrink-0" :class="LARGURA_ETIQUETAS" />
      <span class="flex shrink-0 gap-3">
        <span v-for="coluna in CABECALHO" :key="coluna.chave" class="shrink-0 truncate" :class="LARGURA_COLUNA[coluna.chave]">{{
          coluna.rotulo
        }}</span>
      </span>
      <span class="min-w-0 flex-1 truncate">Motivo</span>
    </div>

    <div
      v-for="processo in props.processos"
      :id="`processo-cancelado-${processo.id}`"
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
              :id="`cancelado-paciente-${processo.id}`"
              class="line-clamp-2 text-[14px] leading-snug font-semibold break-words text-ink @[1000px]:block @[1000px]:truncate @[1000px]:text-[13.5px] @[1000px]:font-medium"
              >{{ processo.paciente }}</span
            >
            <span
              :id="`cancelado-medicamento-${processo.id}`"
              :title="resumoMedicamentos(processo.medicamentos)"
              class="block truncate text-[12.5px] text-ink-soft @[1000px]:text-[12px]"
              >{{ resumoMedicamentos(processo.medicamentos) || "—" }}</span
            >
          </span>
        </span>

        <!-- Etiquetas: "Cancelado" sempre; "Compra nacional" só no Nacional. Lado a lado no cartão, empilhadas na linha larga. -->
        <span
          class="flex flex-wrap items-start gap-1.5 pl-[22px] @[1000px]:shrink-0 @[1000px]:flex-col @[1000px]:gap-1 @[1000px]:pl-0"
          :class="LARGURA_ETIQUETAS"
        >
          <span
            :id="`cancelado-etiqueta-${processo.id}`"
            class="inline-block max-w-full truncate rounded-full bg-[#e0e7e5] px-2 py-1 text-[11px] leading-none font-semibold text-[#44585f]"
            >Cancelado</span
          >
          <span
            v-if="rotuloCompraNacional(processo)"
            :id="`cancelado-compra-${processo.id}`"
            class="inline-block max-w-full truncate rounded-full bg-farm-blue-soft px-2 py-1 text-[11px] leading-none font-semibold text-accent-dark"
            >{{ rotuloCompraNacional(processo) }}</span
          >
        </span>

        <span
          class="grid grid-cols-2 gap-x-3 gap-y-2 pl-[22px] @[520px]:grid-cols-3 @[760px]:grid-cols-5 @[1000px]:flex @[1000px]:shrink-0 @[1000px]:items-center @[1000px]:gap-3 @[1000px]:pl-0"
        >
          <span
            v-for="coluna in colunasCancelado(processo)"
            :key="coluna.chave"
            class="block min-w-0 @[1000px]:shrink-0"
            :class="LARGURA_COLUNA[coluna.chave]"
          >
            <span class="block text-[10.5px] font-semibold tracking-wide text-ink-soft uppercase @[1000px]:sr-only">{{
              coluna.rotulo
            }}</span>
            <span
              :id="`cancelado-${coluna.chave}-${processo.id}`"
              class="block text-[12.5px] text-ink @[1000px]:text-[12px] @[1000px]:text-ink-soft"
              :class="[coluna.mono ? 'font-mono' : undefined, coluna.chave === 'pastaPo' ? 'line-clamp-2 break-words' : 'truncate']"
              :title="coluna.valor"
              >{{ coluna.valor }}</span
            >
          </span>
          <!-- "Cancelado em" + DD/MM (dia de Brasília): o rótulo some só da vista na linha larga (o cabeçalho já o traz) e o title lê a frase toda. -->
          <span class="block min-w-0 @[1000px]:shrink-0" :class="LARGURA_COLUNA.canceladoEm">
            <span class="block text-[10.5px] font-semibold tracking-wide text-ink-soft uppercase @[1000px]:sr-only">Cancelado em</span>
            <span
              :id="`cancelado-data-${processo.id}`"
              :title="textoCanceladoEm(processo)"
              class="block truncate text-[12.5px] text-ink @[1000px]:text-[12px] @[1000px]:text-ink-soft"
              >{{ diaDoCancelamento(processo) || "—" }}</span
            >
          </span>
        </span>

        <!-- Motivo: sem motivo, nada (na linha larga a coluna fica vazia, para alinhar). -->
        <span
          class="block min-w-0 pl-[22px] @[1000px]:flex-1 @[1000px]:pl-0"
          :class="motivoDoCancelamento(processo) ? undefined : '@max-[999px]:hidden'"
        >
          <template v-if="motivoDoCancelamento(processo)">
            <span class="block text-[10.5px] font-semibold tracking-wide text-ink-soft uppercase @[1000px]:sr-only">Motivo</span>
            <span
              :id="`cancelado-motivo-${processo.id}`"
              :title="motivoDoCancelamento(processo)"
              class="line-clamp-2 text-[12.5px] break-words text-ink @[1000px]:block @[1000px]:truncate @[1000px]:text-[12px] @[1000px]:text-ink-soft"
              >{{ motivoDoCancelamento(processo) }}</span
            >
          </template>
        </span>
      </button>
    </div>
  </div>
</template>
