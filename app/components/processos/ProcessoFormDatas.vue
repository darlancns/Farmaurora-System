<script setup lang="ts">
import { computed } from "vue";
import { datasDoNacional } from "#shared/utils/compraNacional";
import { hojeBrasilia } from "#shared/utils/dataBrasilia";
import type { DataField, FormState } from "../../composables/useProcessoForm";
import { FIELDSET_CLASS, INPUT_DATA_CLASS, LABEL_CLASS, LEGEND_CLASS } from "../../utils/processoFormClasses";
import AppDatePicker from "../AppDatePicker.vue";
import type { SentidoAno } from "#shared/utils/anoAutomatico";
import type { FormatoData } from "../../utils/calendario";

const props = defineProps<{
  values: Pick<FormState, DataField>;
  // Compra = Nacional: só as 3 datas de datasDoNacional(); as outras 9 DESMONTAM (v-for de outra lista), e com elas o registro
  // de cada AppDatePicker no bloqueio do Salvar: uma data inválida digitada num campo escondido não trava o Nacional.
  nacional?: boolean;
  // Nacional com valor de Importação escondido: a linha "ficam guardados" no fim do bloco.
  importacaoGuardada?: boolean;
}>();

const emit = defineEmits<{
  "update:field": [field: DataField, value: string];
}>();

// As 9 datas do processo, na ordem da tela. Cada uma é um AppDatePicker com ANO AUTOMÁTICO: dá para digitar
// ("22/10" ou "2210" ganham o ano sozinhos) ou escolher no calendário, e o valor novo é gravado sempre como
// "DD/MM/AAAA". Sentido do ano: "futuro" nas previsões (próxima ocorrência, hoje conta) e "proximo" nos fatos (o
// ano mais perto de hoje). Valor antigo "DD/MM" aparece como está até ser editado; texto antigo com anotação ("09/10
// - agd. análise", "já tem"...) aparece como está, com um pontinho de atenção, e só é trocado depois de confirmar.
//
// Data de entrega, MS Anexado em ("proximo") e Prazo da ANVISA ("futuro") são colunas `date`: formato "iso" (o campo mostra
// DD/MM/AAAA e grava "AAAA-MM-DD"). A Data de entrega vem logo DEPOIS do Registro Lpco (na grade de 4 colunas é o 4º espaço
// da 2ª linha: Radar | Duimp | Lpco | Data de entrega) e `max` = hoje (entrega não é futura). MS e Prazo vêm depois, LADO A LADO:
// o MS sempre começa uma linha da grade (col-start-1) nas grades de 2 e 4 colunas; na de 3 (sm) eles já caem juntos.
const hoje = hojeBrasilia();

interface CampoData {
  id: string;
  campo: DataField;
  rotulo: string;
  sentido: SentidoAno;
  formato?: FormatoData;
  larguraTotal?: boolean;
  classe?: string;
  // Só até hoje (de Brasília): a data de entrega não pode ser futura.
  ateHoje?: boolean;
}

const CAMPOS: ReadonlyArray<CampoData> = [
  { id: "pf-data-po", campo: "dataCompraPO", rotulo: "Compra (PO)", sentido: "proximo" },
  { id: "pf-data-embarque", campo: "dataEmbarque", rotulo: "Embarque", sentido: "proximo" },
  { id: "pf-thread", campo: "aberturaThread", rotulo: "Abertura thread", sentido: "proximo" },
  { id: "pf-chegada", campo: "dataChegadaBrasil", rotulo: "Chegada Brasil", sentido: "proximo" },
  { id: "pf-radar", campo: "registroRadar", rotulo: "Registro Radar", sentido: "proximo" },
  { id: "pf-duimp", campo: "registroDuimp", rotulo: "Registro Duimp", sentido: "proximo" },
  { id: "pf-lpco", campo: "registroLpco", rotulo: "Registro Lpco", sentido: "proximo" },
  { id: "pf-data-entrega", campo: "dataEntrega", rotulo: "Data de entrega", sentido: "proximo", formato: "iso", ateHoje: true },
  {
    id: "pf-ms-anexado",
    campo: "msAnexadoEm",
    rotulo: "MS Anexado em",
    sentido: "proximo",
    formato: "iso",
    classe: "col-start-1 sm:col-start-auto lg:col-start-1",
  },
  { id: "pf-prazo-anvisa", campo: "prazoAnvisa", rotulo: "Prazo da ANVISA", sentido: "futuro", formato: "iso" },
  { id: "pf-previsao", campo: "previsaoEntrega", rotulo: "Previsão entrega", sentido: "futuro" },
  {
    id: "pf-suposta-estimativa",
    campo: "supostaEstimativa",
    rotulo: "Suposta estimativa",
    sentido: "futuro",
    larguraTotal: true,
  },
];

// Nacional: lista PRÓPRIA, na ordem e com os rótulos de datasDoNacional() ("Data da compra", "Previsão de entrega", "Data de
// entrega"). Cada item herda do mesmo campo da Importação o resto (sentido do ano, formato, até hoje, classes de largura),
// então a grade e as larguras são as mesmas. Sem order-*: a ordem é a do DOM. Os rótulos da Importação (CAMPOS) não mudam.
const CAMPOS_NACIONAL: ReadonlyArray<CampoData> = datasDoNacional().map((data) => {
  const base = CAMPOS.find((c) => c.id === data.id)!;
  return { ...base, rotulo: data.rotulo };
});

const campos = computed(() => (props.nacional ? CAMPOS_NACIONAL : CAMPOS));
</script>

<template>
  <fieldset :class="FIELDSET_CLASS">
    <legend :class="LEGEND_CLASS">Datas</legend>
    <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
      <div v-for="item in campos" :key="item.id" :class="[item.larguraTotal ? 'col-span-2 sm:col-span-1' : '', item.classe]">
        <label :for="item.id" :class="LABEL_CLASS">{{ item.rotulo }}</label>
        <AppDatePicker
          :id="item.id"
          :model-value="values[item.campo]"
          :formato="item.formato ?? 'dd/mm'"
          ano-automatico
          :sentido="item.sentido"
          :max="item.ateHoje ? hoje : undefined"
          placeholder="DD/MM/AAAA"
          :label="item.rotulo"
          :classe-campo="INPUT_DATA_CLASS"
          @update:model-value="emit('update:field', item.campo, $event)"
        />
      </div>
    </div>
    <!-- Só no Nacional com valor de Importação escondido: nota discreta no fim do bloco (nada de fieldset novo). -->
    <p
      v-if="nacional && importacaoGuardada"
      id="pf-aviso-importacao-guardada"
      role="note"
      class="mt-2.5 text-[13px] leading-snug text-ink-soft lg:text-[12px]"
    >
      Envio e datas de importação ficam guardados e voltam se a compra voltar a ser Importação.
    </p>
  </fieldset>
</template>
