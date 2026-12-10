<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { CANCELAMENTO_MOTIVO_MAX } from "#shared/utils/cancelamento";
import { focaveis } from "../../utils/processoPainel";
import { lembreteDirECompra, situacaoDoMotivo, textoCancelarProcesso } from "../../utils/processoCanceladoPainel";
import BaseModal from "../BaseModal.vue";

// "Cancelar processo": a confirmação aberta pelo botão do rodapé da barra lateral (ProcessoPainel). Só o botão "Cancelar processo" leva
// adiante (`confirm`, com o texto do motivo como digitado: quem grava normaliza e conta como o servidor); "Voltar", Esc e clique fora
// fecham sem gravar nada (`close`).
//
// - Motivo é OPCIONAL (vazio ou só espaços = sem motivo), até 300 caracteres. O campo NÃO corta o texto colado: passando de 300, o
//   contador e o aviso dizem quantos caracteres sobram a mais e o botão fica bloqueado (nada some sem a pessoa ver).
// - O lembrete diz que cancelar o processo NÃO cancela a DIR nem a compra (com o PO do processo, quando houver).
// - `enviando`: o botão fica desabilitado com spinner e a janela não fecha (Esc, "Voltar" e clique fora ficam inertes) até a resposta.
//   `erro`: a mensagem do servidor, dentro da janela (ela continua aberta para a pessoa tentar de novo ou voltar).
// - Foco inicial no campo Motivo; Tab preso dentro; Esc fecha só este modal (BaseModal) e trava a rolagem de trás. Ao fechar, o foco volta
//   a quem o tinha antes (o botão do rodapé); se esse botão sumiu (o processo foi cancelado), vai ao "Fechar" da barra.
// - Alvos de 44px abaixo de lg; funciona em 320px.
const props = withDefaults(
  defineProps<{
    paciente: string;
    numeroPo?: string;
    enviando?: boolean;
    erro?: string;
  }>(),
  { numeroPo: "", enviando: false, erro: "" },
);

const emit = defineEmits<{
  confirm: [motivo: string];
  close: [];
}>();

const motivo = ref("");
const raiz = ref<HTMLElement | null>(null);
const focoAnterior = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;

const situacao = computed(() => situacaoDoMotivo(motivo.value));
const bloqueado = computed(() => props.enviando || situacao.value.longoDemais);
const textoPrincipal = computed(() => textoCancelarProcesso(props.paciente));
const lembrete = computed(() => lembreteDirECompra(props.numeroPo));

function confirmar(): void {
  // Clique duplo / Enter + clique: com `enviando` (ou motivo longo demais) nada sai daqui.
  if (bloqueado.value) return;
  emit("confirm", motivo.value);
}

function fechar(): void {
  if (props.enviando) return;
  emit("close");
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Tab" || !raiz.value) return;
  const itens = focaveis(raiz.value);
  const primeiro = itens[0];
  const ultimo = itens[itens.length - 1];
  if (!primeiro || !ultimo) return;
  const ativo = document.activeElement;
  if (event.shiftKey && (ativo === primeiro || !raiz.value.contains(ativo))) {
    event.preventDefault();
    ultimo.focus();
  } else if (!event.shiftKey && (ativo === ultimo || !raiz.value.contains(ativo))) {
    event.preventDefault();
    primeiro.focus();
  }
}

onMounted(() => {
  void nextTick(() => document.getElementById("cancelar-motivo")?.focus());
});

onBeforeUnmount(() => {
  // Depois de o DOM atualizar: só então se sabe se o botão de origem ainda existe (cancelar o troca por "Reativar").
  setTimeout(() => {
    if (focoAnterior && focoAnterior.isConnected && focoAnterior !== document.body) focoAnterior.focus();
    else document.getElementById("btn-painel-fechar")?.focus();
  }, 0);
});

const BOTAO_BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-3.5 py-2 text-[14px] font-semibold transition-colors lg:min-h-0 lg:text-[13px]";
</script>

<template>
  <BaseModal id="cancelar-modal-overlay" @close="fechar">
    <form
      id="cancelar-modal"
      ref="raiz"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancelar-titulo"
      aria-describedby="cancelar-descricao"
      :aria-busy="enviando ? 'true' : undefined"
      class="max-h-[calc(100dvh-3rem)] w-full max-w-[380px] overflow-y-auto rounded-[10px] border border-hairline bg-paper-raised p-5"
      @submit.prevent="confirmar"
      @keydown="onKeydown"
    >
      <h2 id="cancelar-titulo" class="mb-2 font-display text-[16px] font-semibold text-ink">Cancelar processo</h2>
      <p id="cancelar-descricao" class="text-[13.5px] break-words text-ink-soft">{{ textoPrincipal }}</p>

      <div class="mt-4">
        <label for="cancelar-motivo" class="mb-1 block text-[13px] font-semibold text-ink">Motivo (opcional)</label>
        <textarea
          id="cancelar-motivo"
          v-model="motivo"
          rows="3"
          autocomplete="off"
          :disabled="enviando"
          :aria-invalid="situacao.longoDemais ? 'true' : undefined"
          aria-describedby="cancelar-motivo-contador cancelar-motivo-aviso"
          class="block w-full resize-y rounded-md border bg-paper px-2.5 py-2 text-[16px] text-ink focus:bg-white focus:outline-2 focus:outline-accent-dark disabled:opacity-60 lg:text-[13.5px]"
          :class="situacao.longoDemais ? 'border-danger' : 'border-hairline'"
        />
        <div class="mt-1 flex items-start justify-between gap-3">
          <p id="cancelar-motivo-aviso" class="min-w-0 text-[12px] break-words text-danger" :role="situacao.longoDemais ? 'alert' : undefined">
            <template v-if="situacao.longoDemais"
              >O motivo passou de {{ CANCELAMENTO_MOTIVO_MAX }} caracteres. Apague {{ situacao.excesso }} para continuar.</template
            >
          </p>
          <p
            id="cancelar-motivo-contador"
            class="shrink-0 text-[12px] tabular-nums"
            :class="situacao.longoDemais ? 'font-semibold text-danger' : 'text-ink-soft'"
          >
            {{ situacao.contador }}
          </p>
        </div>
      </div>

      <p id="cancelar-lembrete" class="mt-3 rounded-md border border-[#e0e7e5] bg-[#f6f8f8] px-3 py-2 text-[12.5px] break-words text-[#44585f]">
        {{ lembrete }}
      </p>

      <p v-if="erro" id="cancelar-erro" role="alert" class="mt-3 text-[13px] font-semibold break-words text-danger">{{ erro }}</p>

      <div class="mt-5 flex flex-wrap justify-end gap-2">
        <button
          id="btn-cancelar-voltar"
          type="button"
          :disabled="enviando"
          :class="[BOTAO_BASE, 'border border-hairline bg-paper text-ink-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-60']"
          @click="fechar"
        >
          Voltar
        </button>
        <button
          id="btn-cancelar-confirmar"
          type="submit"
          :disabled="bloqueado"
          :aria-disabled="bloqueado ? 'true' : undefined"
          :class="[BOTAO_BASE, 'bg-accent-dark text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60']"
        >
          <svg v-if="enviando" viewBox="0 0 24 24" class="h-4 w-4 animate-spin" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true">
            <path stroke-linecap="round" d="M12 3a9 9 0 1 0 9 9" />
          </svg>
          Cancelar processo
        </button>
      </div>
    </form>
  </BaseModal>
</template>
