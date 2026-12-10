<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import type { Processo, StatusProcesso } from "#shared/types/processo";
import { ehCancelado } from "#shared/utils/cancelamento";
import { useArrastarKanban } from "../../composables/useArrastarKanban";
import { useArrastarParaRolar } from "../../composables/useArrastarParaRolar";
import { useRolagemQuadro } from "../../composables/useRolagemQuadro";
import {
  agruparQuadro,
  COLUNAS_DO_QUADRO,
  DICA_COLUNA_CANCELADO,
  rotuloDaColunaDoQuadro,
  textoVazioDaColuna,
  type ColunaDoQuadro,
} from "../../utils/processoKanbanCancelado";
import KanbanColunaIcone from "./KanbanColunaIcone.vue";
import ProcessoKanbanCard from "./ProcessoKanbanCard.vue";
import ProcessoKanbanCardCancelado from "./ProcessoKanbanCardCancelado.vue";

// Quadro do Follow-Up por status (só para quem pode editar processos). Recebe a lista JÁ filtrada pela página
// (busca, Empresa, Responsável, Cotações ASD), COM os cancelados de Importação, e agrupa uma vez só (agruparQuadro); cada coluna do
// fluxo vem ordenada pelo momento em que o card ENTROU nela (statusDesde; o mais antigo em cima, em Entregue o mais novo; empate:
// Pasta). O número no cabeçalho reflete os filtros e a busca.
//
// 6ª coluna, "Cancelado": SEMPRE a última e sempre visível (vazia mostra "Nenhum processo cancelado."), com o cancelado há menos tempo
// em cima. Nacional nunca entra no quadro (cancelado ou não). Ela é uma coluna de TELA: não recebe soltura (sem dragenter/dragover/
// dragleave/drop, o navegador mostra "não pode soltar") e os cards dela não são arrastáveis; cancelar e reativar só se fazem na barra
// lateral do processo (a dica no cabeçalho diz isso). As 5 colunas do fluxo e os destinos do arrastar (COLUNAS_KANBAN) não mudam.
//
// Rolar de lado: arrastar com o mouse FORA dos cards (useArrastarParaRolar), os botões ‹ ›, Shift+roda ou trackpad.
//
// Mudar de coluna: arrastar o card (mouse) — a página confirma e grava (useMoverProcesso). Em toque e por teclado o
// caminho é o "Mover para…" do painel. `movendo` = ids travados enquanto gravam.
//
// Layout:
// - 6 colunas = 6 × 312px + 5 × 12px = 1932px de quadro (cabem a partir de ~1950px de janela, descontada a barra lateral); abaixo
//   disso só o quadro rola de lado (‹ ›, arrastar no fundo, Shift+roda, trackpad).
// - Colunas com largura MÍNIMA de 19,5rem (312px): cabe "Pasta · PO" no pior caso ("2026 - 426 · PO-26-1126/2", 25
//   caracteres em mono 11,5px ≈ 173px) + a etiqueta "Pendente" (~63px) na mesma linha, com respiro, dentro do
//   padding do card e da coluna. Quando sobra tela, as colunas crescem igualmente (flex-1).
// - Só o QUADRO rola na horizontal (overflow-x no contêiner); o cabeçalho da página, a busca e os filtros ficam na
//   largura da janela. Os botões ‹ › (sticky na janela, no meio da altura) rolam ~1 coluna e somem na ponta; Shift+roda
//   e trackpad seguem funcionando.
// - SEM rolagem vertical por coluna: cada coluna cresce com o conteúdo e a única rolagem vertical é a da página. As
//   colunas esticam até a altura da mais alta (flex), então dá para soltar um card em qualquer altura da coluna.
// - Abaixo de lg: snap horizontal (~85vw por coluna) com gutter de 16px.
const props = withDefaults(
  defineProps<{
    processos: Processo[];
    focoId?: string;
    movendo?: ReadonlySet<string>;
  }>(),
  { focoId: "", movendo: () => new Set<string>() },
);

const emit = defineEmits<{
  abrir: [processo: Processo];
  mover: [processo: Processo, para: StatusProcesso];
}>();

const grupos = computed(() => agruparQuadro(props.processos));
const quadro = ref<HTMLElement | null>(null);

const arrasto = useArrastarKanban({
  processos: () => props.processos,
  quadro,
  // Cancelado nunca arrasta (nem enquanto grava); o card cancelado também não tem `draggable`.
  podeArrastar: (p) => !props.movendo.has(p.id) && !ehCancelado(p),
  aoSoltar: (p, destino) => emit("mover", p, destino),
});

const rolagem = useRolagemQuadro(quadro);
// Arrastar com o mouse FORA dos cards rola o quadro na horizontal (cabeçalhos, espaços, área vazia).
const { arrastando: rolandoComMouse } = useArrastarParaRolar(quadro);

// A coluna "Cancelado" não recebe soltura: sem nenhum ouvinte de arrastar, o navegador mostra o cursor de "não pode soltar".
function eventosDeSoltar(status: ColunaDoQuadro): Record<string, (event: DragEvent) => void> {
  if (status === "cancelado") return {};
  return {
    dragenter: (event) => arrasto.onDragEnter(event, status),
    dragover: (event) => arrasto.onDragOver(event, status),
    dragleave: () => arrasto.onDragLeave(status),
    drop: (event) => arrasto.onDrop(event, status),
  };
}
function colunaDestacada(status: ColunaDoQuadro): boolean {
  return status !== "cancelado" && arrasto.destacada(status);
}
// A lista mudou (busca, filtros, recarga): a largura do conteúdo pode mudar; reavalia as pontas.
watch(
  () => props.processos,
  () => void nextTick(rolagem.atualizar),
);

const CLASSE_SETA =
  "pointer-events-auto absolute flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-hairline bg-paper-raised text-accent-dark shadow-md transition-colors hover:border-accent-dark hover:bg-farm-blue-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-dark lg:h-10 lg:w-10";
</script>

<template>
  <div id="processo-kanban-area" class="relative">
    <!-- Botões ‹ ›: um "trilho" de altura zero, sticky no meio da janela, dentro da área do quadro (aparece só enquanto
         o quadro está à vista). Cada botão some quando não há para onde rolar naquele sentido. -->
    <div class="pointer-events-none sticky top-[45dvh] z-20 h-0">
      <button
        v-if="rolagem.podeEsquerda.value"
        id="btn-kanban-rolar-esquerda"
        type="button"
        aria-label="Rolar quadro para a esquerda"
        aria-controls="processo-kanban"
        :class="CLASSE_SETA"
        class="left-0"
        @click="rolagem.rolar(-1)"
      >
        <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
        </svg>
      </button>
      <button
        v-if="rolagem.podeDireita.value"
        id="btn-kanban-rolar-direita"
        type="button"
        aria-label="Rolar quadro para a direita"
        aria-controls="processo-kanban"
        :class="CLASSE_SETA"
        class="right-0"
        @click="rolagem.rolar(1)"
      >
        <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
        </svg>
      </button>
    </div>

    <div
      id="processo-kanban"
      ref="quadro"
      class="-mx-6 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-3 lg:mx-0 lg:snap-none lg:scroll-px-0 lg:px-0"
      :class="rolandoComMouse ? 'cursor-grabbing select-none' : 'cursor-grab'"
      aria-label="Processos por status"
    >
      <section
        v-for="coluna in COLUNAS_DO_QUADRO"
        :id="`kanban-coluna-${coluna.id}`"
        :key="coluna.id"
        :data-testid="`kanban-coluna-${coluna.id}`"
        :aria-label="rotuloDaColunaDoQuadro(coluna.rotulo, grupos[coluna.status].length)"
        :aria-describedby="coluna.status === 'cancelado' ? 'kanban-dica-cancelado' : undefined"
        class="flex w-[85vw] max-w-[22rem] min-w-[18rem] shrink-0 snap-start flex-col gap-2 rounded-lg transition-colors lg:w-auto lg:max-w-none lg:min-w-[19.5rem] lg:flex-1 lg:basis-0"
        :class="colunaDestacada(coluna.status) ? 'outline-2 outline-offset-2 outline-accent-dark' : ''"
        v-on="eventosDeSoltar(coluna.status)"
      >
        <!-- Cabeçalho: faixa na cor do projeto, igual em todas as colunas (a do Cancelado, cinza-ardósia #4c6069, mesmo formato): à
             esquerda ícone + título, à direita (N). O nome da coluna (região) para leitor de tela vem do aria-label da <section>: "Em
             trânsito, 2 processos". -->
        <header
          :id="`kanban-cabecalho-${coluna.id}`"
          class="flex h-10 w-full shrink-0 items-center justify-between gap-2 rounded-lg px-3 font-display text-[13.5px] font-medium text-white"
          :class="coluna.status === 'cancelado' ? 'bg-[#4c6069]' : 'bg-accent-dark'"
          :title="coluna.status === 'cancelado' ? DICA_COLUNA_CANCELADO : undefined"
        >
          <span class="flex min-w-0 items-center gap-2">
            <KanbanColunaIcone :status="coluna.status" />
            <span :id="`kanban-titulo-${coluna.id}`" class="truncate">{{ coluna.rotulo }}</span>
          </span>
          <span class="shrink-0 tabular-nums"
            >(<span :id="`kanban-contador-${coluna.id}`">{{ grupos[coluna.status].length }}</span>)</span
          >
        </header>
        <span v-if="coluna.status === 'cancelado'" id="kanban-dica-cancelado" class="sr-only">{{ DICA_COLUNA_CANCELADO }}</span>

        <div
          :id="`kanban-lista-${coluna.id}`"
          class="flex flex-1 flex-col gap-2 rounded-lg p-2 transition-colors"
          :class="colunaDestacada(coluna.status) ? 'bg-farm-blue-soft' : 'bg-hairline/25'"
        >
          <template v-if="coluna.status === 'cancelado'">
            <ProcessoKanbanCardCancelado
              v-for="processo in grupos.cancelado"
              :key="processo.id"
              :processo="processo"
              :destaque="processo.id === focoId"
              @abrir="emit('abrir', $event)"
            />
          </template>
          <template v-else>
            <ProcessoKanbanCard
              v-for="processo in grupos[coluna.status]"
              :key="processo.id"
              :processo="processo"
              :destaque="processo.id === focoId"
              :arrastavel="arrasto.habilitado.value"
              :movendo="movendo.has(processo.id)"
              @abrir="emit('abrir', $event)"
              @arrastar="arrasto.onDragStart"
              @soltar-arrasto="arrasto.onDragEnd"
            />
          </template>
          <p
            v-if="!grupos[coluna.status].length"
            :id="`kanban-vazio-${coluna.id}`"
            class="rounded-lg border border-dashed border-hairline px-3 py-5 text-center text-[12px] text-ink-soft"
          >
            {{ textoVazioDaColuna(coluna.status) }}
          </p>
        </div>
      </section>
    </div>
  </div>
</template>
