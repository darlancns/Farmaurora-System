<script setup lang="ts">
import { nextTick, ref } from "vue";
import type { ChaveIconePainel } from "../../utils/processoIcones";
import { visaoPorTecla, type VisaoDocumentos } from "../../utils/processoDocumentosVisao";
import ProcessoIcone from "./ProcessoIcone.vue";

// A alternância Lista | Grade da seção Documentos (a pílula do Drive): ícone da lista à esquerda, da grade à direita; o selecionado ganha fundo
// azul claro e um check ao lado do ícone. radiogroup com tabindex rotativo (só o marcado entra no Tab; setas, Home e End movem e marcam).
// 44px de altura abaixo de lg (alvo de toque) e 36px em lg+. SegmentedControl é só de texto, por isso este é à parte.
const props = defineProps<{ modelValue: VisaoDocumentos }>();

const emit = defineEmits<{ "update:modelValue": [valor: VisaoDocumentos] }>();

const OPCOES: ReadonlyArray<{ valor: VisaoDocumentos; rotulo: string; icone: ChaveIconePainel }> = [
  { valor: "lista", rotulo: "Lista", icone: "lista" },
  { valor: "grade", rotulo: "Grade", icone: "grade" },
];

const botoes = ref<Record<string, HTMLButtonElement | null>>({});

function escolher(valor: VisaoDocumentos, focar: boolean): void {
  if (valor !== props.modelValue) emit("update:modelValue", valor);
  if (focar) void nextTick(() => botoes.value[valor]?.focus());
}

function aoTeclar(event: KeyboardEvent, atual: VisaoDocumentos): void {
  const destino = visaoPorTecla(atual, event.key);
  if (!destino) return;
  event.preventDefault();
  escolher(destino, true);
}
</script>

<template>
  <div
    id="documentos-alternancia"
    role="radiogroup"
    aria-label="Visualização dos documentos"
    class="inline-flex shrink-0 overflow-hidden rounded-full bg-paper-raised ring-1 ring-hairline ring-inset"
  >
    <button
      v-for="opcao in OPCOES"
      :id="`btn-documentos-${opcao.valor}`"
      :key="opcao.valor"
      :ref="(el) => (botoes[opcao.valor] = el as HTMLButtonElement | null)"
      type="button"
      role="radio"
      :aria-checked="modelValue === opcao.valor ? 'true' : 'false'"
      :aria-label="opcao.rotulo"
      :title="opcao.rotulo"
      :tabindex="modelValue === opcao.valor ? 0 : -1"
      class="flex h-11 min-w-11 items-center justify-center gap-1.5 px-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:ring-inset lg:h-9 lg:min-w-9 lg:px-2.5"
      :class="modelValue === opcao.valor ? 'bg-[#d7e6f1] text-accent-dark' : 'text-ink-soft hover:bg-paper'"
      @click="escolher(opcao.valor, false)"
      @keydown="aoTeclar($event, opcao.valor)"
    >
      <ProcessoIcone v-if="modelValue === opcao.valor" chave="check" class="h-4 w-4" />
      <ProcessoIcone :chave="opcao.icone" class="h-4 w-4" />
    </button>
  </div>
</template>
