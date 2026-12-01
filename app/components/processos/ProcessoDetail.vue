<script setup lang="ts">
import type { Medicamento, Processo } from "#shared/types/processo";
import { linhaLaboratorioBrand } from "#shared/utils/laboratorio";
import { formatCurrency } from "../../utils/formatters";
import { quebrarNumeroProcesso } from "../../utils/quebrarNumeroProcesso";
import { pastaLimpa, temPasta } from "#shared/utils/rotuloPasta";
import { camposDatasPreenchidos } from "../../utils/processoPainel";
import { controlesEntregaParaTela, type ControleEntrega } from "../../utils/processoControlesEntrega";
import { ICONES_ESTADO } from "../../utils/processoIcones";
import { ehCompraNacional } from "../../utils/processoCompra";
import { ROTULOS_TIPO_COMPRA } from "#shared/constants/processos";
import ProcessoAtualizacoes from "./ProcessoAtualizacoes.vue";

withDefaults(
  defineProps<{
    processo: Processo;
    readonly?: boolean;
  }>(),
  { readonly: false },
);

const emit = defineEmits<{
  edit: [processo: Processo];
  // Rodapé mobile: só pede a confirmação — quem abre o ConfirmDialog e emite o
  // `delete` é o ProcessoRow, o mesmo fluxo do botão de lixeira do cabeçalho (lg+).
  "request-delete": [];
}>();

// Texto de um medicamento no detalhe (o de sempre): nome, dosagem e quantidade preenchidos, separados por espaço.
function textoMedicamento(m: Medicamento): string {
  return [m.nome, m.dosagem, m.quantidade].filter(Boolean).join(" ");
}

// Algum item tem Laboratório ou Brand? Sem nenhum, o detalhe fica exatamente como antes (uma linha, itens unidos por
// " e "); com algum, cada medicamento vai numa linha e, abaixo dele, "Laboratório · Brand" (só o que houver).
function temLaboratorioOuBrand(medicamentos: readonly Medicamento[]): boolean {
  return medicamentos.some((m) => linhaLaboratorioBrand(m) !== "");
}

// Só apresentação (abaixo de lg): `mono` mantém a fonte monoespaçada no mobile (em lg+ todos os
// valores já são mono); `destaque` pinta a previsão de entrega de azul-marinho em negrito abaixo de lg;
// `quebrar` deixa o valor quebrar só em ponto/barra/traço abaixo de lg.
interface DetailField {
  label: string;
  value?: string;
  mono?: boolean;
  wide?: boolean;
  destaque?: boolean;
  quebrar?: boolean;
  // Só a Transportadora: nome + valor em R$ (renderizados juntos, como sempre).
  transportadora?: NonNullable<Processo["transportadoraNacional"]>;
  // Só os controles do Entregue (Pagamento da transportadora, DIR e Protocolo): relógio âmbar (pendente) ou check verde (concluído).
  estado?: ControleEntrega["estado"];
  id?: string;
}

const COR_ESTADO = { pendente: "text-[#7a5a12]", concluido: "text-[#1d6234]" } as const;

// Controles do Entregue como campos do detalhe: só em Entregue, só os que se aplicam e têm valor (processoControlesEntrega.ts).
function campoControle(processo: Processo, chave: ControleEntrega["chave"]): DetailField[] {
  const c = controlesEntregaParaTela(processo).find((x) => x.chave === chave);
  if (!c) return [];
  return [{ label: c.rotulo, value: c.texto, estado: c.estado, id: `detalhe-${chave === "pagamento" ? "pagamento-transportadora" : "dir-protocolo"}-${processo.id}` }];
}

// Os campos são preenchidos por COLUNA: cada coluna é um empilhado independente (um wrapper por coluna no
// template), então um campo condicional ausente (Transportadora) só encurta a própria coluna e não desloca
// nenhum campo das outras. A ordem dos arrays é também a ordem de leitura/Tab: coluna 1, 2, 3, 4.
function colunas(processo: Processo): DetailField[][] {
  const transportadora: DetailField[] = processo.transportadoraNacional
    ? [{ label: "Transportadora", transportadora: processo.transportadoraNacional }]
    : [];
  return [
    [
      // "Compra: Nacional" só na compra nacional (Importação não mostra o campo).
      ...(ehCompraNacional(processo) ? [{ label: "Compra", value: ROTULOS_TIPO_COMPRA.nacional, id: `detalhe-compra-${processo.id}` }] : []),
      // Pasta opcional: vazia, a linha "Pasta" não aparece.
      ...(temPasta(processo.pasta) ? [{ label: "Pasta", value: pastaLimpa(processo.pasta) }] : []),
      { label: "PO", value: processo.numeroPo, mono: true },
      // Sempre aparece (a linha do processo só o mostra quando N > 1 ou a pasta se repete).
      { label: "Nº Ordem", value: String(processo.numeroRemessa), mono: true },
    ],
    [
      { label: "Envio", value: processo.modalEnvio },
      { label: "Cia. aérea", value: processo.companhiaAerea },
      { label: "Nº AWB", value: processo.numeroAwb, mono: true },
      ...campoControle(processo, "dir"),
    ],
    [
      { label: "Fornecedor", value: processo.fornecedor },
      { label: "Despachante", value: processo.despachante },
      { label: "Nº do processo", value: processo.numeroProcesso, mono: true, quebrar: true },
    ],
    [...transportadora, ...campoControle(processo, "pagamento"), { label: "Local de entrega", value: processo.localEntrega }],
  ];
}

// Mesma lista (rótulos, ordem, destaque e formato) do painel do Kanban, SÓ com as datas preenchidas: data vazia não
// aparece (nem rótulo, nem "—"); sem nenhuma, a seção Datas some. Ver utils/processoPainel.ts (camposDatasPreenchidos).
function datasFields(processo: Processo): DetailField[] {
  return camposDatasPreenchidos(processo).map((c) => ({
    label: c.rotulo,
    value: c.valor,
    destaque: c.destaque,
    wide: c.larguraTotal,
  }));
}
</script>

<template>
  <div :id="`processo-detail-${processo.id}`" class="flex flex-col gap-3 border-t border-hairline bg-paper px-4 py-3.5">
    <div class="flex items-center justify-between">
      <p class="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">Detalhe do processo</p>
      <!-- Abaixo de lg a edição vai pro rodapé do detalhe (mesmo handler). -->
      <button
        v-if="!readonly"
        :id="`btn-edit-processo-${processo.id}`"
        type="button"
        class="hidden rounded-md border border-hairline bg-paper-raised px-2.5 py-1.5 text-[12px] font-semibold text-ink-soft transition-colors hover:border-accent-dark hover:text-accent-dark lg:block"
        @click="emit('edit', processo)"
      >
        Editar processo
      </button>
    </div>

    <div v-if="processo.medicamentos.length" class="text-[12.5px] text-ink">
      <span class="text-ink-soft">Medicamentos: </span>
      <ul v-if="temLaboratorioOuBrand(processo.medicamentos)" class="mt-0.5 flex min-w-0 flex-col gap-1">
        <li v-for="(m, i) in processo.medicamentos" :key="i" class="break-words">
          {{ textoMedicamento(m) }}
          <span
            v-if="linhaLaboratorioBrand(m)"
            :id="`detalhe-medicamento-extra-${processo.id}-${i}`"
            class="block text-[12px] text-ink-soft"
            >{{ linhaLaboratorioBrand(m) }}</span
          >
        </li>
      </ul>
      <span v-else>{{ processo.medicamentos.map(textoMedicamento).join(" e ") }}</span>
    </div>

    <!-- 4 colunas em lg+; abaixo de lg, 2 colunas (1-2 em cima, 3-4 embaixo). Cada coluna é um wrapper próprio. -->
    <div class="grid grid-cols-2 gap-x-4 gap-y-3 text-[12.5px] lg:grid-cols-4 lg:gap-y-2">
      <div v-for="(coluna, indice) in colunas(processo)" :key="indice" class="flex min-w-0 flex-col gap-3 lg:gap-2">
        <div v-for="field in coluna" :key="field.label" class="flex flex-col gap-0.5">
          <span class="text-ink-soft">{{ field.label }}</span>
          <span v-if="field.transportadora" class="break-words text-ink lg:font-mono lg:break-normal">
            {{ field.transportadora.nome }}
            <span v-if="field.transportadora.valor !== undefined" class="block font-semibold lg:inline lg:font-normal"
              ><span class="hidden lg:inline">— </span>R$ {{ formatCurrency(field.transportadora.valor) }}</span
            >
          </span>
          <span v-else-if="field.estado" :id="field.id" class="flex min-w-0 items-center gap-1.5 break-words font-medium" :class="COR_ESTADO[field.estado]">
            <svg viewBox="0 0 24 24" class="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path v-for="(d, i) in ICONES_ESTADO[field.estado]" :key="i" :d="d" />
            </svg>
            {{ field.value }}
          </span>
          <template v-else-if="field.quebrar && field.value">
            <span class="font-mono text-ink lg:hidden">
              <template v-for="(trecho, index) in quebrarNumeroProcesso(field.value)" :key="index"
                >{{ trecho }}<wbr
              /></template>
            </span>
            <span class="hidden font-mono text-ink lg:inline">{{ field.value }}</span>
          </template>
          <span
            v-else
            :id="field.id"
            class="break-words text-ink lg:font-mono lg:break-normal"
            :class="{ 'font-mono': field.mono }"
            >{{ field.value || "—" }}</span
          >
        </div>
      </div>
    </div>

    <!-- Datas: só as preenchidas; sem nenhuma, a seção some (a grade e o destaque continuam os mesmos). -->
    <div v-if="datasFields(processo).length" :id="`processo-detail-datas-${processo.id}`" class="border-t border-hairline pt-2.5">
      <p class="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">Datas</p>
      <div class="grid grid-cols-2 gap-x-4 gap-y-3 text-[12.5px] sm:grid-cols-4 lg:gap-y-2">
        <div
          v-for="field in datasFields(processo)"
          :key="field.label"
          class="flex flex-col gap-0.5"
          :class="{ 'col-span-full lg:col-span-1': field.wide }"
        >
          <span class="text-ink-soft">{{ field.label }}</span>
          <span
            class="break-words lg:font-mono lg:break-normal"
            :class="field.destaque ? 'font-semibold text-accent-dark lg:font-normal lg:text-ink' : 'text-ink'"
            >{{ field.value }}</span
          >
        </div>
      </div>
    </div>

    <div v-if="processo.pendencias.length" class="border-t border-hairline pt-2.5">
      <p class="mb-1.5 text-[11px] font-semibold tracking-wide text-danger uppercase">Pendências</p>
      <ul class="flex flex-col gap-1 text-[12.5px] text-ink">
        <li v-for="(pendencia, index) in processo.pendencias" :key="index" class="flex items-center gap-1.5">
          <span class="text-danger">•</span>
          {{ pendencia }}
        </li>
      </ul>
    </div>

    <ProcessoAtualizacoes :processo="processo" :readonly="readonly" />

    <!-- Rodapé de ações — só abaixo de lg e só pra quem pode editar/excluir (mesma condição
         do botão "Editar processo" e da lixeira do cabeçalho, que ficam ocultos abaixo de lg). -->
    <div
      v-if="!readonly"
      :id="`processo-acoes-${processo.id}`"
      class="flex items-center gap-3 border-t border-hairline pt-3 lg:hidden"
    >
      <button
        :id="`btn-edit-processo-footer-${processo.id}`"
        type="button"
        class="min-h-11 flex-1 rounded-lg border border-accent-dark px-4 text-[13.5px] font-semibold text-accent-dark transition-colors hover:bg-accent-dark/5"
        @click="emit('edit', processo)"
      >
        Editar
      </button>
      <button
        :id="`btn-delete-processo-footer-${processo.id}`"
        type="button"
        title="Excluir"
        aria-label="Excluir"
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-soft transition-colors hover:text-danger"
        @click="emit('request-delete')"
      >
        <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
        </svg>
      </button>
    </div>
  </div>
</template>
