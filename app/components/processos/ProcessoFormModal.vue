<script setup lang="ts">
import type { NewProcessoDTO, Processo, ProcessoFormPatchPayload } from "#shared/types/processo";
import type { CadastrosFollowUp } from "#shared/types/Cadastro";
import type { ItemConsultor } from "#shared/utils/consultorRegra";
import { computed, nextTick, ref } from "vue";
import { useArquivosDoFormulario } from "../../composables/useArquivosDoFormulario";
import { MENSAGEM_CONFLITO_EDICAO } from "../../composables/useConflitoEdicaoProcesso";
import { useProcessoForm } from "../../composables/useProcessoForm";
import { BOTAO_FECHAR_HOVER_CLASS, BOTAO_ICONE_CLASS } from "../../utils/botaoIcone";
import { ICONES_PROCESSO } from "../../utils/processoIcones";
import { useProverBloqueioDatas } from "../../composables/useBloqueioDatas";
import { montarConsultorOptions } from "../../utils/consultorOptions";
import AppSelect from "../AppSelect.vue";
import BaseModal from "../BaseModal.vue";
import ProcessoEntregaModal from "./ProcessoEntregaModal.vue";
import ProcessoFormDatas from "./ProcessoFormDatas.vue";
import ProcessoFormDocumentos from "./ProcessoFormDocumentos.vue";
import ProcessoFormMedicamentos from "./ProcessoFormMedicamentos.vue";
import ProcessoRemessaStepper from "./ProcessoRemessaStepper.vue";
import {
  EMPRESA_OPTIONS,
  MODAL_ENVIO_OPTIONS,
  RESPONSAVEL_OPTIONS,
  STATUS_PAGAMENTO_OPTIONS,
  TIPO_COMPRA_OPTIONS,
} from "../../utils/processoOptions";
import {
  BOTAO_REMOVER_CLASS,
  FIELDSET_CLASS,
  INPUT_CLASS,
  INPUT_COMPACTO_CLASS,
  INPUT_MONO_CLASS,
  LABEL_CLASS,
  LEGEND_CLASS,
  MODAL_PAD_X_CLASS,
  SELECT_CAMPO_CLASS,
} from "../../utils/processoFormClasses";

const props = defineProps<{
  editingProcesso?: Processo | null;
  // Outra pessoa gravou o processo enquanto o formulário estava aberto (409): mostra o aviso e o botão de recarregar.
  conflito?: boolean;
  recarregando?: boolean;
  // Consultores do Cadastro (ativos e inativos): as opções do select são os ativos; o consultor atual do processo aparece
  // mesmo se já estiver inativo ou fora do Cadastro, sem apagar o dado.
  consultores?: ItemConsultor[];
  // Fornecedores, despachantes, transportadoras e medicamentos dos Cadastros, ativos e inativos: os selects mostram os ativos (Fornecedor ainda com
  // "Nacional" e "Outro") + o valor que o processo já tem gravado, sem apagar nem mudar nada (ver montarFornecedorOptions, montarDespachanteOptions);
  // o nome do medicamento é texto livre com SUGESTÃO dos ativos (ver ProcessoFormMedicamentos).
  cadastros?: Partial<CadastrosFollowUp>;
  // Envio em andamento (criar ou salvar): desabilita o botão principal e ignora novos envios (Enter, clique).
  salvando?: boolean;
}>();

const emit = defineEmits<{
  // `arquivos`: os documentos escolhidos no bloco "Documentos" (só ao criar). Só vai quando há algum: sem arquivos o evento é o de sempre.
  submit: [payload: NewProcessoDTO, arquivos?: File[]];
  update: [id: string, payload: ProcessoFormPatchPayload];
  // "Recarregar dados atuais": descarta o que está sendo editado e abre a versão atual do servidor.
  recarregar: [];
  close: [];
  invalid: [message: string];
  // Edição sem nenhuma alteração: nada é enviado ao servidor.
  unchanged: [];
}>();

// Todo o estado do form (FormState, medicamentos, pendências, fornecedor) e os
// handlers de input vivem em useProcessoForm.ts — ver ali pros achados
// preservados (ex.: valor "0" da transportadora vira undefined, em
// processoFormPayload.ts, consumido por validar()).
const {
  form,
  medicamentos,
  pendencias,
  fornecedor,
  fornecedorOptions,
  despachanteOptions,
  transportadoraOptions,
  showDespachanteTransportadora,
  compraNacional,
  onCompraChange,
  statusMostrado,
  statusOptions,
  temImportacaoGuardada,
  ciaAereaOptions,
  ciaAereaDesabilitada,
  onModalEnvioChange,
  onCiaAereaChange,
  addMedicamento,
  removeMedicamento,
  addPendencia,
  removePendencia,
  onPacienteInput,
  onPastaInput,
  onNumeroPoInput,
  onMedicamentoNomeChange,
  onMedicamentoQuantidadeInput,
  onMedicamentoLaboratorioInput,
  onMedicamentoLaboratorioBlur,
  onMedicamentoBrandChange,
  onDataFieldChange,
  mostrarPagamentoTransportadora,
  pagamentoTransportadoraOptions,
  mostrarDirProtocolo,
  dirProtocoloRotulo,
  dirProtocoloOptions,
  onStatusChange,
  garantirPadroesEntrega,
  precisaConfirmarEntrega,
  dataEntregaParaConfirmar,
  definirDataEntrega,
  validar,
  validarEdicao,
} = useProcessoForm(
  () => props.editingProcesso,
  () => props.cadastros,
);

// Bloco "Documentos" (só ao criar): os arquivos escolhidos ficam aqui, no formulário. Fechar ou cancelar o desmonta e a lista se perde (nada foi
// enviado ainda); só depois de o processo ser criado é que a página os entrega à fila de envio (ver useSalvarNovoProcesso).
const documentos = useArquivosDoFormulario();

// Consultor: os ATIVOS do Cadastro (+ o valor atual do processo, se inativo ou fora do Cadastro).
const consultorOptions = computed(() => montarConsultorOptions(form.consultor, props.consultores ?? []));

// Datas com erro ("Data inexistente"/"incompleta") bloqueiam o Salvar (e o Enter): nada é enviado, o campo mostra
// "Corrija ou limpe a data" e recebe o foco. Ver useBloqueioDatas.ts.
const bloqueioDatas = useProverBloqueioDatas();

// Nome do botão principal (cabeçalho). Abaixo de sm a tela mostra a forma curta, mas o nome acessível é este.
// Bloco "Envio e desembaraço" no Courier Formal com o DIR visível, em lg+: 6 colunas; Envio e Cia. (os 2 primeiros filhos) com 3 colunas
// cada e AWB, Despachante e DIR (os demais) com 2 cada. Os spans ficam no contêiner (nenhuma célula tem col-span).
const CLASSES_GRADE_ENVIO_DIR_FORMAL =
  "lg:grid-cols-6 lg:[&>*:nth-child(-n+2)]:col-span-3 lg:[&>*:nth-child(n+3)]:col-span-2";

const textoSalvarCompleto = computed(() => (props.editingProcesso ? "Salvar alterações" : "+ Adicionar processo"));

// Modal "Confirme a data de entrega" (ProcessoEntregaModal): o Salvar o abre SÓ quando o status passa a Entregue (edição de um
// processo que não era Entregue) ou ao criar já Entregue. Escolher o status no select NÃO abre nada. Confirmar preenche a data
// e só então envia; Cancelar volta ao formulário intacto, sem enviar. Já era Entregue: o Salvar nunca o abre.
const confirmandoEntrega = ref(false);

function handleSubmit(): void {
  // Já está salvando (ou o modal da data está aberto): ignora Enter, Enter duplo e clique + Enter (a trava síncrona do envio
  // está em processos.vue; o modal da data tem a sua guarda).
  if (props.salvando || confirmandoEntrega.value) return;
  if (!bloqueioDatas.liberado()) return;
  enviar(false);
}

// Valida e envia. `entregaConfirmada`: a data de entrega já foi confirmada no modal (não pergunta de novo).
function enviar(entregaConfirmada: boolean): void {
  // Transição para Entregue: os controles que se aplicam e seguem vazios ganham o padrão (o servidor faria o mesmo), para o
  // que é enviado ser o que a tela mostra.
  if (!entregaConfirmada && precisaConfirmarEntrega()) garantirPadroesEntrega();
  if (props.editingProcesso) {
    // Edição: só vai o que o usuário alterou (patch diferencial, ver montarPatchDiferencial).
    const edicao = validarEdicao();
    if (!edicao.valido) {
      emit("invalid", edicao.erro);
      return;
    }
    if (edicao.patch === null) {
      emit("unchanged");
      return;
    }
    if (!entregaConfirmada && precisaConfirmarEntrega()) {
      confirmandoEntrega.value = true;
      return;
    }
    emit("update", props.editingProcesso.id, edicao.patch);
    return;
  }

  const resultado = validar();
  if (!resultado.valido) {
    emit("invalid", resultado.erro);
    return;
  }
  if (!entregaConfirmada && precisaConfirmarEntrega()) {
    confirmandoEntrega.value = true;
    return;
  }

  const novo: NewProcessoDTO = { ...resultado.payload, atualizacoes: [] };
  if (documentos.arquivos.value.length > 0) emit("submit", novo, documentos.paraEnvio());
  else emit("submit", novo);
}

function aoConfirmarEntrega(dataEntrega: string): void {
  confirmandoEntrega.value = false;
  if (props.salvando) return;
  definirDataEntrega(dataEntrega);
  enviar(true);
}

// Cancelar (ou Esc): nada é enviado; o foco volta ao botão Salvar.
function aoCancelarEntrega(): void {
  confirmandoEntrega.value = false;
  void nextTick(() => document.getElementById("btn-save-processo")?.focus());
}
</script>

<template>
  <!--
    Abaixo de lg o casco vira tela cheia (fixed inset-0 h-dvh, por cima do
    BottomNav — o overlay do BaseModal está em z-900 e o BottomNav em z-40):
    cabeçalho fixo (texto pequeno, título, botão principal e fechar), corpo que
    rola por dentro e rodapé fixo (sticky) só com Cancelar. Em lg+ as classes de
    lg: devolvem o modal de antes (o corpo vira o próprio <form> rolável e o
    rodapé "some" via contents: com o Cancelar escondido, não renderiza nada).
    O botão principal (Salvar alterações / + Adicionar processo) mora no cabeçalho,
    fora do <form>: `form="processo-form"` o liga ao mesmo @submit.prevent.
  -->
  <BaseModal id="processo-form-modal-overlay" @close="emit('close')">
    <div
      class="fixed inset-0 flex h-dvh w-full flex-col bg-paper-raised lg:static lg:inset-auto lg:h-auto lg:max-h-[90vh] lg:max-w-[720px] lg:rounded-[10px] lg:border lg:border-hairline"
    >
      <div
        class="flex shrink-0 items-center justify-between gap-2 border-b border-hairline py-2 lg:px-5 lg:py-4"
        :class="MODAL_PAD_X_CLASS"
      >
        <div class="min-w-0">
          <p class="mb-1 font-mono text-[11px] tracking-wider text-accent-dark uppercase">Follow-up</p>
          <h2 class="font-display text-[18px] font-semibold break-words text-ink">
            {{ editingProcesso ? "Editar processo" : "Novo processo" }}
          </h2>
        </div>
        <!-- Botão principal: antes do X no DOM (o Tab chega nele primeiro) e alinhado à direita por ml-auto, sem wrapper e
             sem order-*. Abaixo de sm o texto é curto ("Salvar"/"Adicionar"); o nome acessível é sempre o completo. -->
        <button
          id="btn-save-processo"
          type="submit"
          form="processo-form"
          :aria-label="textoSalvarCompleto"
          :disabled="salvando"
          :aria-busy="salvando"
          class="ml-auto min-h-11 shrink-0 rounded-lg bg-accent-dark px-3 py-2 text-[14px] font-semibold whitespace-nowrap text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:px-4 lg:h-9 lg:min-h-auto lg:px-3.5 lg:py-0 lg:text-[13px]"
        >
          <span class="sm:hidden">{{ editingProcesso ? "Salvar" : "Adicionar" }}</span>
          <span class="hidden sm:inline">{{ textoSalvarCompleto }}</span>
        </button>
        <button
          id="btn-close-processo-form"
          type="button"
          title="Fechar"
          aria-label="Fechar"
          :class="[BOTAO_ICONE_CLASS, BOTAO_FECHAR_HOVER_CLASS]"
          @click="emit('close')"
        >
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-for="(d, i) in ICONES_PROCESSO.fechar" :key="i" :d="d" />
          </svg>
        </button>
      </div>

      <!-- Conflito de versão (409): fica FORA do corpo que rola, sempre visível. O formulário abaixo segue
           intacto (o texto digitado não se perde). Não há "salvar mesmo assim". -->
      <div
        v-if="conflito && editingProcesso"
        id="processo-conflito-aviso"
        role="alert"
        class="flex shrink-0 flex-col gap-2 border-b border-hairline bg-paper py-3 lg:px-5"
        :class="MODAL_PAD_X_CLASS"
      >
        <p id="processo-conflito-texto" class="text-[13.5px] leading-snug text-danger">
          {{ MENSAGEM_CONFLITO_EDICAO }}
        </p>
        <button
          id="btn-recarregar-processo"
          type="button"
          :disabled="recarregando"
          class="min-h-11 w-full rounded-md border border-hairline bg-paper-raised px-3 py-2 text-[14px] font-semibold text-accent-dark transition-colors hover:bg-white disabled:opacity-60 lg:min-h-auto lg:w-auto lg:self-start lg:text-[13px]"
          @click="emit('recarregar')"
        >
          {{ recarregando ? "Recarregando..." : "Recarregar dados atuais" }}
        </button>
      </div>

      <form
        id="processo-form"
        class="flex min-h-0 flex-1 scroll-pb-[calc(5rem+env(safe-area-inset-bottom,0px))] flex-col overflow-y-auto overscroll-contain lg:flex-[0_1_auto] lg:scroll-pb-[auto] lg:gap-3.5 lg:overscroll-auto lg:p-5"
        @submit.prevent="handleSubmit"
      >
        <!-- Ordem dos blocos (a ordem do DOM é a ordem de tabulação; nenhum tabindex positivo):
             1) Paciente / Pasta / Nº Ordem  2) Nº Remessa / Compra / Nº do processo  3) Medicamentos e local de entrega
             4) Empresa / Responsável / Consultor / Fornecedor  5) Status / Pagamento  6) Envio e desembaraço (Envio /
             Cia. aérea / Nº AWB / Despachante)  7) Transportadora nacional  8) Datas  9) Pendências.
             Compra = Nacional: o bloco 6 não existe (v-if) e as Datas ficam com 3 campos; o resto segue igual, na mesma ordem.
             Cada linha e cada fieldset é filho DIRETO deste contêiner: em lg+ ele vira `contents` e os filhos passam a ser
             itens do <form> (flex-col com gap-3.5). -->
        <div class="flex flex-col gap-3.5 py-4 lg:contents" :class="MODAL_PAD_X_CLASS">
          <!-- Linha 1: Paciente / Pasta / PO. lg+: Paciente flexível, Pasta 7rem (112px) e PO 8rem (128px).
               A Pasta comporta o MAIOR valor da máscara (maskPastaCode: 4 dígitos + " - " + 3 = 10 caracteres, 81px em JetBrains
               Mono 13,5px) com o padding de sempre: 112 − 2 de borda − 20 de padding = 90px de conteúdo (9px de sobra depois
               do texto). O PO comporta a máscara PO26-10-0471 (12 caracteres = 97px de texto + 22 = 119px) com a MESMA sobra
               (128 − 119 = 9px), por isso é 1rem mais largo que a Pasta. Abaixo de lg:
               Paciente em linha inteira e Pasta | Nº Ordem em 2 colunas (≥ 166px cada, 16px de fonte: 96px de texto + 22).
               A ordem visual é a do DOM (nenhuma classe order-*), então o Tab acompanha o que se vê. -->
          <div class="grid grid-cols-2 gap-x-2.5 gap-y-3.5 lg:grid-cols-[minmax(0,1fr)_7rem_8rem]">
            <div class="col-span-2 lg:col-span-1">
              <label for="pf-paciente" :class="LABEL_CLASS">Paciente</label>
              <input id="pf-paciente" :value="form.paciente" type="text" :class="INPUT_CLASS" @input="onPacienteInput" />
            </div>
            <div>
              <label for="pf-pasta" :class="LABEL_CLASS">Pasta</label>
              <input
                id="pf-pasta"
                data-sem-maiuscula
                :value="form.pasta"
                type="text"
                inputmode="numeric"
                placeholder="2026 - 234"
                :class="INPUT_MONO_CLASS"
                @input="onPastaInput"
              />
            </div>
            <!-- PO: máscara PO26-10-0471 (useProcessoForm.onNumeroPoInput); só vazio ou completo salva.
                 data-sem-maiuscula: a máscara já cuida das maiúsculas; o plugin global não deve disputar o valor. -->
            <div>
              <label for="pf-numero-po" :class="LABEL_CLASS">PO</label>
              <input
                id="pf-numero-po"
                data-sem-maiuscula
                :value="form.numeroPo"
                type="text"
                autocapitalize="off"
                autocomplete="off"
                spellcheck="false"
                placeholder="PO26-10-0471"
                :class="INPUT_MONO_CLASS"
                @input="onNumeroPoInput"
              />
            </div>
          </div>

          <!-- Linha 2: Nº Remessa (estreito: 5rem = 80px, cabem 2 dígitos + as setas dentro do campo; mais dígitos rolam dentro
               do input) / Compra / Nº do processo (TODO o resto da linha, sem teto de largura: termina na mesma borda direita da
               linha 1). A Compra tem o tamanho de "Importação", a maior opção, inteira com a seta. Medido no Chromium com a Inter:
               abaixo de lg (16px) o botão precisa de 130px (texto 86px + 44 de padding, borda, vão e seta) → 8,5rem = 136px;
               em lg+ (13,5px) precisa de 117px (texto 73px) → 8rem = 128px. As trilhas são FIXAS: com "auto", a coluna da Compra
               mudaria de largura ao trocar o valor e o Nº do processo se mexeria. Abaixo de sm o 3º filho (Nº do processo) vai
               para a linha de baixo, em linha inteira. As larguras e o col-span vêm do CONTÊINER: nenhuma célula tem largura nem
               col-span. -->
          <div class="grid grid-cols-[5rem_8.5rem_minmax(0,1fr)] gap-x-2.5 gap-y-3.5 max-sm:[&>*:nth-child(3)]:col-span-full lg:grid-cols-[5rem_8rem_minmax(0,1fr)]">
            <div>
              <label for="pf-numero-remessa" :class="LABEL_CLASS">Nº Ordem</label>
              <!-- Input de quantidade (−, campo, +): ver ProcessoRemessaStepper.vue. Mínimo 1; vazio/0 vira 1. -->
              <ProcessoRemessaStepper id="pf-numero-remessa" v-model="form.numeroRemessa" rotulo="Nº Ordem" />
            </div>
            <!-- Compra (Importação | Nacional). Escolher Nacional não limpa nem trava nada: esconde (v-if) o bloco "Envio e
                 desembaraço" e 9 das 12 datas, cujos valores ficam no formulário e voltam na Importação, e deixa o Status com as 2
                 opções do Nacional (ver onCompraChange). Pasta e PO continuam. -->
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-compra" :class="LABEL_CLASS">Compra</label>
              <AppSelect id="pf-compra" :model-value="form.compra" :options="TIPO_COMPRA_OPTIONS" @update:model-value="onCompraChange" />
            </div>
            <div>
              <label for="pf-numero-processo" :class="LABEL_CLASS">Nº do processo</label>
              <input id="pf-numero-processo" data-sem-maiuscula v-model="form.numeroProcesso" type="text" :class="INPUT_MONO_CLASS" />
            </div>
          </div>

          <!-- Medicamentos + local de entrega. O título "Medicamentos" vem da legenda (semRotulo esconde o do componente). -->
          <fieldset :class="FIELDSET_CLASS">
            <legend :class="LEGEND_CLASS">Medicamentos e local de entrega</legend>
            <div class="flex flex-col gap-3.5">
              <ProcessoFormMedicamentos
                :items="medicamentos"
                :medicamentos-cadastro="cadastros?.medicamentos ?? []"
                sem-rotulo
                @nome-digitar="onMedicamentoNomeChange"
                @nome-escolher="onMedicamentoNomeChange"
                @quantidade-input="onMedicamentoQuantidadeInput"
                @laboratorio-input="onMedicamentoLaboratorioInput"
                @laboratorio-blur="onMedicamentoLaboratorioBlur"
                @brand-change="onMedicamentoBrandChange"
                @add="addMedicamento"
                @remove="removeMedicamento"
              />
              <div>
                <label for="pf-local-entrega" :class="LABEL_CLASS">Local de entrega</label>
                <input id="pf-local-entrega" v-model="form.localEntrega" type="text" :class="INPUT_CLASS" />
              </div>
            </div>
          </fieldset>

          <!-- Grade 2x2 em ordem de leitura: Empresa / Responsável (operacional) // Consultor / Fornecedor. 1 coluna no
               celular (os nomes longos dos selects não cabem em ~159px). -->
          <div class="grid grid-cols-1 gap-x-2.5 gap-y-3.5 sm:grid-cols-2">
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-empresa" :class="LABEL_CLASS">Empresa</label>
              <AppSelect id="pf-empresa" v-model="form.empresa" :options="EMPRESA_OPTIONS" />
            </div>
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-responsavel" :class="LABEL_CLASS">Responsável</label>
              <AppSelect id="pf-responsavel" v-model="form.responsavelOperacional" :options="RESPONSAVEL_OPTIONS" />
            </div>
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-consultor" :class="LABEL_CLASS">Consultor</label>
              <AppSelect id="pf-consultor" v-model="form.consultor" :options="consultorOptions" />
            </div>
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-fornecedor" :class="LABEL_CLASS">Fornecedor</label>
              <AppSelect id="pf-fornecedor" v-model="fornecedor.state.select" :options="fornecedorOptions" />
            </div>
          </div>

          <!-- "Qual fornecedor?" em linha inteira logo abaixo da grade (e não dentro da célula do Fornecedor: aquela célula
               ficaria mais alta que a do Consultor e sobraria um buraco debaixo dela). Nenhuma célula da grade se move. -->
          <div v-if="fornecedor.state.select === 'Outro'">
            <label for="pf-fornecedor-outro" :class="LABEL_CLASS">Qual fornecedor?</label>
            <input id="pf-fornecedor-outro" v-model="fornecedor.state.outroTexto" type="text" :class="INPUT_CLASS" />
          </div>

          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-status" :class="LABEL_CLASS">Status</label>
              <!-- Nacional: só "Em andamento" e "Entregue", mostrando o status efetivo (statusEfetivo). -->
              <AppSelect id="pf-status" :model-value="statusMostrado" :options="statusOptions" @update:model-value="onStatusChange" />
            </div>
            <div :class="SELECT_CAMPO_CLASS">
              <label for="pf-status-pagamento" :class="LABEL_CLASS">Pagamento</label>
              <AppSelect id="pf-status-pagamento" v-model="form.statusPagamento" :options="STATUS_PAGAMENTO_OPTIONS" />
            </div>
          </div>

          <!-- Envio e desembaraço: Envio (campo pf-modal) / Cia. aérea / Nº AWB / Despachante, nessa ordem (a do DOM é a do Tab).
               A Cia. depende do Envio (opções e desabilitada sem Envio). O Despachante some no Courier Simples (mesma condição
               de sempre). Grade de 2 colunas: abaixo de sm, Envio e Despachante em linha inteira e Cia. | AWB lado a lado; de sm
               em diante, Envio | Cia. e AWB | Despachante. Sem Despachante, o AWB fica sozinho na linha (sem largura forçada).
               Courier FORMAL com o DIR visível (Entregue), em lg+: grade de 6 colunas; os 2 primeiros filhos (Envio e Cia.) ocupam
               3 colunas cada (metades, como sempre) e os demais (AWB, Despachante, DIR) 2 cada (terços). Os spans vêm do
               CONTÊINER (CLASSES_GRADE_ENVIO_DIR_FORMAL, seletor nth-child): nenhuma célula tem col-span nem largura. Em todos
               os outros casos a grade é a de sempre (2 colunas).
               Compra = Nacional: o bloco inteiro some (v-if, não CSS); os valores continuam no formulário e nunca vão ao servidor. -->
          <fieldset v-if="!compraNacional" :class="FIELDSET_CLASS">
            <legend :class="LEGEND_CLASS">Envio e desembaraço</legend>
            <div class="grid grid-cols-2 gap-2.5" :class="mostrarDirProtocolo && showDespachanteTransportadora ? CLASSES_GRADE_ENVIO_DIR_FORMAL : undefined">
              <div class="col-span-2 sm:col-span-1" :class="SELECT_CAMPO_CLASS">
                <label for="pf-modal" :class="LABEL_CLASS">Envio</label>
                <AppSelect
                  id="pf-modal"
                  :model-value="form.modalEnvio"
                  :options="MODAL_ENVIO_OPTIONS"
                  @update:model-value="onModalEnvioChange"
                />
              </div>
              <div :class="SELECT_CAMPO_CLASS">
                <label for="pf-cia-aerea" :class="LABEL_CLASS">Cia. aérea</label>
                <AppSelect
                  id="pf-cia-aerea"
                  :model-value="form.companhiaAerea"
                  :options="ciaAereaOptions"
                  :disabled="ciaAereaDesabilitada"
                  @update:model-value="onCiaAereaChange"
                />
              </div>
              <div>
                <label for="pf-awb" :class="LABEL_CLASS">Nº AWB</label>
                <input id="pf-awb" data-sem-maiuscula v-model="form.numeroAwb" type="text" :class="INPUT_MONO_CLASS" />
              </div>
              <div v-if="showDespachanteTransportadora" class="col-span-2 sm:col-span-1" :class="SELECT_CAMPO_CLASS">
                <label for="pf-despachante" :class="LABEL_CLASS">Despachante</label>
                <AppSelect id="pf-despachante" v-model="form.despachante" :options="despachanteOptions" />
              </div>
              <!-- DIR e Protocolo: só com status Entregue e envio Courier. DEPOIS do Despachante no DOM: no Courier Simples
                   (sem Despachante) cai à direita do Nº AWB; no Courier Formal fica na terceira coluna da linha do AWB/Despachante
                   em lg+ (grade de 6 colunas, ver acima) e, abaixo de lg, na linha de baixo. Sem col-span nem largura própria. -->
              <div v-if="mostrarDirProtocolo" :class="SELECT_CAMPO_CLASS">
                <label for="pf-dir-protocolo" :class="LABEL_CLASS">{{ dirProtocoloRotulo }}</label>
                <AppSelect
                  id="pf-dir-protocolo"
                  v-model="form.dirProtocolo"
                  :options="dirProtocoloOptions"
                  aria-label="DIR e Protocolo"
                />
              </div>
            </div>
          </fieldset>

          <fieldset v-if="showDespachanteTransportadora" :class="FIELDSET_CLASS">
            <legend :class="LEGEND_CLASS">Transportadora nacional</legend>
            <!-- Com o select de Pagamento visível (Entregue + AJC/Doctor), em lg+ a grade vira 4 colunas iguais (Nome | Cotação |
                 Valor | Pagamento), tudo numa linha. O gap segue o de sempre (10px): com os 16px do mockup a coluna ficava 4,5px
                 mais estreita e "Doctor pendente" (o texto mais longo) virava "Doctor penden…". Sem o select, a grade é a de
                 sempre (3 colunas). -->
            <div
              class="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
              :class="mostrarPagamentoTransportadora ? 'lg:grid-cols-4' : undefined"
            >
              <div class="col-span-2 sm:col-span-1" :class="SELECT_CAMPO_CLASS">
                <label for="pf-transp-nome" :class="LABEL_CLASS">Nome</label>
                <AppSelect id="pf-transp-nome" v-model="form.transportadoraNome" :options="transportadoraOptions" />
              </div>
              <div>
                <label for="pf-transp-cotacao" :class="LABEL_CLASS">Cotação</label>
                <input id="pf-transp-cotacao" data-sem-maiuscula v-model="form.transportadoraCotacao" type="text" :class="INPUT_CLASS" />
              </div>
              <div>
                <label for="pf-transp-valor" :class="LABEL_CLASS">Valor (R$)</label>
                <input
                  id="pf-transp-valor"
                  v-model="form.transportadoraValor"
                  type="number"
                  step="0.01"
                  min="0"
                  :class="INPUT_MONO_CLASS"
                />
              </div>
              <!-- Pagamento da TRANSPORTADORA (não confundir com o Pagamento do fornecedor): só com status Entregue, envio que
                   mostra a transportadora e nome AJC ou Doctor. 4º item da grade (em lg+ a 4ª coluna da mesma linha; abaixo de lg quebra
                   para a linha de baixo, como os demais). -->
              <div v-if="mostrarPagamentoTransportadora" :class="SELECT_CAMPO_CLASS">
                <label for="pf-transp-pagamento" :class="LABEL_CLASS">Pagamento</label>
                <AppSelect
                  id="pf-transp-pagamento"
                  v-model="form.pagamentoTransportadora"
                  :options="pagamentoTransportadoraOptions"
                  aria-label="Pagamento da transportadora"
                />
              </div>
            </div>
          </fieldset>

          <ProcessoFormDatas
            :values="form"
            :nacional="compraNacional"
            :importacao-guardada="temImportacaoGuardada"
            @update:field="onDataFieldChange"
          />

          <!-- Pendências: bloco com moldura como os demais. Mesmo estilo dos botões do bloco de Medicamentos (remover = BOTAO_REMOVER_CLASS;
               adicionar = borda hairline, rounded-md, text-accent-dark, 44px abaixo de lg), com largura total abaixo de lg. -->
          <fieldset :class="FIELDSET_CLASS">
            <legend :class="LEGEND_CLASS">Pendências</legend>
            <div v-for="(_, index) in pendencias" :key="index" class="mb-1.5 flex items-center gap-2">
              <input v-model="pendencias[index]" type="text" :aria-label="`Pendência ${index + 1}`" :class="INPUT_COMPACTO_CLASS" />
              <button
                type="button"
                title="Remover pendência"
                :aria-label="`Remover pendência ${index + 1}`"
                :class="BOTAO_REMOVER_CLASS"
                @click="removePendencia(index)"
              >
                ✕
              </button>
            </div>
            <button
              id="btn-add-pendencia"
              type="button"
              class="min-h-11 w-full rounded-md border border-hairline px-2.5 py-2 text-[14px] font-semibold text-accent-dark transition-colors hover:bg-paper lg:min-h-auto lg:w-auto lg:text-[13px]"
              @click="addPendencia"
            >
              + Pendência
            </button>
          </fieldset>

          <!-- Documentos: só ao CRIAR (ao editar, os documentos ficam na barra lateral do processo). É um <div>, não um fieldset, logo depois de
               Pendências, sem order-*. Os arquivos só seguem depois que o processo for criado. -->
          <ProcessoFormDocumentos
            v-if="!editingProcesso"
            :arquivos="documentos.arquivos.value"
            :recusas="documentos.recusas.value"
            @escolher="documentos.escolher"
            @remover="documentos.remover"
            @fechar-aviso="documentos.fecharAviso"
          />
        </div>

        <div
          class="sticky bottom-0 z-10 mt-auto flex gap-2.5 border-t border-hairline bg-paper-raised pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] lg:contents"
          :class="MODAL_PAD_X_CLASS"
        >
          <button
            id="btn-cancel-processo"
            type="button"
            class="min-h-11 flex-1 rounded-lg border border-hairline bg-paper px-4 py-2.5 text-[14px] font-semibold text-ink transition-colors hover:bg-white lg:hidden"
            @click="emit('close')"
          >
            Cancelar
          </button>
        </div>
      </form>

      <!-- Anúncio para leitor de tela, sempre montado (região viva montada só depois não é lida). sr-only é absolute e
           não ocupa espaço; o ancestral posicionado é o overlay do BaseModal (fixed), então não estica a página. -->
      <p id="processo-salvando-anuncio" class="sr-only" role="status" aria-live="polite">{{ salvando ? "Salvando…" : "" }}</p>
    </div>

    <!-- Confirmação da data de entrega: FORA do cartão e do <form> (irmã do cartão dentro do overlay), z-950 — acima do
         formulário (z-900) e abaixo do calendário (z-970). Só existe entre o Salvar e o Confirmar/Cancelar. -->
    <ProcessoEntregaModal
      v-if="confirmandoEntrega"
      :paciente="form.paciente"
      :pasta="form.pasta"
      :data-inicial="dataEntregaParaConfirmar()"
      @confirm="aoConfirmarEntrega"
      @close="aoCancelarEntrega"
    />
  </BaseModal>
</template>
