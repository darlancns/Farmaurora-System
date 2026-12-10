<script setup lang="ts">
import { computed, onBeforeUnmount } from "vue";
import type { Processo } from "#shared/types/processo";
import { textoReativarProcesso } from "../../utils/processoCanceladoPainel";
import ConfirmDialog from "../ConfirmDialog.vue";

// "Reativar processo": a confirmação aberta pelo botão do rodapé da barra lateral de um processo CANCELADO. É o ConfirmDialog de sempre
// (alertdialog, foco inicial em "Voltar", foco preso, 44px abaixo de lg), com o texto do status a que o processo volta. `enviando` trava a
// janela até a resposta; `erro` é a mensagem do servidor, dentro da janela. Ao fechar, o foco volta a quem o tinha antes; se o botão
// "Reativar processo" sumiu (o processo foi reativado), vai ao "Fechar" da barra.
const props = withDefaults(defineProps<{ processo: Processo; enviando?: boolean; erro?: string }>(), { enviando: false, erro: "" });

const emit = defineEmits<{
  confirm: [];
  close: [];
}>();

const mensagem = computed(() => textoReativarProcesso(props.processo));
const focoAnterior = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

onBeforeUnmount(() => {
  setTimeout(() => {
    if (focoAnterior && focoAnterior.isConnected && focoAnterior !== document.body) focoAnterior.focus();
    else document.getElementById("btn-painel-fechar")?.focus();
  }, 0);
});
</script>

<template>
  <ConfirmDialog
    title="Reativar processo"
    :message="mensagem"
    confirm-label="Reativar"
    cancel-label="Voltar"
    reforcado
    :loading="enviando"
    @confirm="emit('confirm')"
    @close="emit('close')"
  >
    <template #mensagem>
      {{ mensagem }}
      <span v-if="erro" id="reativar-erro" role="alert" class="mt-3 block font-semibold text-danger">{{ erro }}</span>
    </template>
  </ConfirmDialog>
</template>
