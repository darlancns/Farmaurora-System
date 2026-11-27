<script setup lang="ts">
import { ref } from "vue";

// A caixa "Buscar em tudo" no topo da lista de Compras: lupa à esquerda, X ("Limpar busca") à direita e Esc para limpar. Só desenha e
// avisa o texto. Abaixo de lg: largura total, 44px de altura, fonte de 16px (menos que isso o iOS dá zoom ao focar) e X com 44px.
//
// PRIVACIDADE: o que se digita aqui costuma ser nome de paciente. autocomplete="off" evita que o navegador guarde no histórico do campo;
// spellcheck="false" evita que o corretor (que pode ser online) receba o texto. Sem <label> (a lista não tem nenhum): o nome é o aria-label.
defineProps<{ modelValue: string }>();
const emit = defineEmits<{ "update:modelValue": [texto: string] }>();

const campo = ref<HTMLInputElement | null>(null);

function limpar(): void {
  emit("update:modelValue", "");
  campo.value?.focus();
}

function aoEsc(event: KeyboardEvent): void {
  const alvo = event.target as HTMLInputElement;
  if (alvo.value === "") return; // caixa já vazia: o Esc segue para quem mais o esperar
  event.preventDefault();
  event.stopPropagation();
  limpar();
}
</script>

<template>
  <div id="compras-busca-caixa" class="relative w-full">
    <svg viewBox="0 0 24 24" class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-soft" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.2-4.2" />
    </svg>
    <input
      id="compras-busca"
      ref="campo"
      type="text"
      :value="modelValue"
      placeholder="Buscar em tudo"
      aria-label="Buscar em tudo"
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="search"
      class="block min-h-11 w-full rounded-md border border-hairline bg-paper-raised py-2 pr-11 pl-9 text-[16px] text-ink focus:outline-2 focus:-outline-offset-2 focus:outline-accent-dark lg:min-h-9 lg:pr-9 lg:text-[13.5px]"
      @input="(event) => emit('update:modelValue', (event.target as HTMLInputElement).value)"
      @keydown.esc="aoEsc"
    />
    <button
      v-if="modelValue !== ''"
      id="compras-busca-limpar"
      type="button"
      aria-label="Limpar busca"
      title="Limpar busca"
      class="absolute inset-y-0 right-0 flex min-h-11 w-11 items-center justify-center rounded-md text-ink-soft transition-colors hover:text-danger focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-dark lg:min-h-9 lg:w-9"
      @click="limpar"
    >
      <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  </div>
</template>
