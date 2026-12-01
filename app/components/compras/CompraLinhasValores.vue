<script setup lang="ts">
import type { Compra, MudancasCompra } from "#shared/types/compra";
import type { Moeda } from "#shared/types/Pagamento";
import { atualizarItem } from "#shared/utils/compraForm";
import type { OpcoesFormulario } from "../../utils/comprasOpcoes";
import CampoDinheiro from "./CampoDinheiro.vue";
import CompraCampo from "./CompraCampo.vue";
import CompraPorMedicamento from "./CompraPorMedicamento.vue";
import CompraSeletorMoeda from "./CompraSeletorMoeda.vue";
import CompraTemperaturaItem from "./CompraTemperaturaItem.vue";
import { ROTULOS_DO_FORMULARIO } from "../../utils/comprasRotulos";

// As linhas 6 a 10 do formulário (a ordem do resumo): Valor unitário, Valor real (POR MEDICAMENTO), Frete e Valor real do frete
// (da compra), os quatro na moeda da COMPRA, e a Temperatura (POR MEDICAMENTO: chips do Cadastro + "Outro…").
// Cada linha de valor tem UM seletor de moeda; os quatro leem e gravam o mesmo campo, `compra.moeda` (nenhum estado por linha). Trocar a
// moeda manda SÓ `moeda`: nenhum valor é convertido nem apagado.
const props = defineProps<{ compra: Compra; desabilitado: boolean; opcoes: OpcoesFormulario }>();
const emit = defineEmits<{ alterar: [mudancas: MudancasCompra] }>();

const atualizar = (id: string, mudancas: Partial<Compra["itens"][number]>): void => emit("alterar", { itens: atualizarItem(props.compra.itens, id, mudancas) });
const trocarMoeda = (moeda: Moeda): void => emit("alterar", { moeda });
</script>

<template>
  <CompraPorMedicamento id-linha="valor_unitario" :rotulo="ROTULOS_DO_FORMULARIO.valor_unitario" campo="valor-unitario" :itens="compra.itens">
    <template #lateral>
      <CompraSeletorMoeda id="compra-moeda-valor-unitario" :model-value="compra.moeda" :desabilitado="desabilitado" @update:model-value="trocarMoeda" />
    </template>
    <template #default="{ item, idControle, nomeAcessivel }">
      <div>
        <CampoDinheiro :id="idControle" :aria-label="nomeAcessivel" :moeda="compra.moeda" :model-value="item.valorUnitario" :disabled="desabilitado" @update:model-value="(v: number | null) => atualizar(item.id, { valorUnitario: v })" />
      </div>
    </template>
  </CompraPorMedicamento>

  <CompraPorMedicamento id-linha="valor_real" :rotulo="ROTULOS_DO_FORMULARIO.valor_real" campo="valor-real" :itens="compra.itens">
    <template #lateral>
      <CompraSeletorMoeda id="compra-moeda-valor-real" :model-value="compra.moeda" :desabilitado="desabilitado" @update:model-value="trocarMoeda" />
    </template>
    <template #default="{ item, idControle, nomeAcessivel }">
      <div>
        <CampoDinheiro :id="idControle" :aria-label="nomeAcessivel" :moeda="compra.moeda" :model-value="item.valorReal" :disabled="desabilitado" @update:model-value="(v: number | null) => atualizar(item.id, { valorReal: v })" />
      </div>
    </template>
  </CompraPorMedicamento>

  <CompraCampo id-linha="frete" :rotulo="ROTULOS_DO_FORMULARIO.frete" para="compra-frete">
    <template #lateral>
      <CompraSeletorMoeda id="compra-moeda-frete" :model-value="compra.moeda" :desabilitado="desabilitado" @update:model-value="trocarMoeda" />
    </template>
    <div>
      <CampoDinheiro id="compra-frete" :moeda="compra.moeda" :model-value="compra.frete" :disabled="desabilitado" @update:model-value="(v: number | null) => emit('alterar', { frete: v })" />
    </div>
  </CompraCampo>

  <CompraCampo id-linha="frete_real" :rotulo="ROTULOS_DO_FORMULARIO.frete_real" para="compra-frete-real">
    <template #lateral>
      <CompraSeletorMoeda id="compra-moeda-frete-real" :model-value="compra.moeda" :desabilitado="desabilitado" @update:model-value="trocarMoeda" />
    </template>
    <div>
      <CampoDinheiro id="compra-frete-real" :moeda="compra.moeda" :model-value="compra.freteReal" :disabled="desabilitado" @update:model-value="(v: number | null) => emit('alterar', { freteReal: v })" />
    </div>
  </CompraCampo>

  <CompraPorMedicamento id-linha="temperatura" :rotulo="ROTULOS_DO_FORMULARIO.temperatura" campo="temperatura" :itens="compra.itens">
    <template #default="{ item, idControle, nomeAcessivel }">
      <CompraTemperaturaItem :item="item" :temperaturas="opcoes.temperaturas" :id-controle="idControle" :nome-acessivel="nomeAcessivel" :desabilitado="desabilitado" @atualizar="(m) => atualizar(item.id, m)" />
    </template>
  </CompraPorMedicamento>
</template>
