import { COMPRA_MOEDA_PADRAO, isMoedaCompra } from "../constants/compra";
import type { Compra, CompraBusca, ItemCompra } from "../types/compra";
import { rotuloDoBrand } from "./compraResumo";

// A compra como ela entra na base da busca. UMA função, usada pelo servidor (GET /api/compras/busca, a partir das linhas do banco:
// montarCompraBusca) e pelo cliente (que atualiza a base com a compra recém-salva sem reler tudo), no mesmo papel do `itemDaLista` na
// lista do mês: os dois sempre concordam nas chaves, nos rótulos do brand e na ordem dos medicamentos.
//
// CADA CHAVE É ESCRITA À MÃO, de propósito: nada de espalhar a entrada (`...compra`). A entrada é a Compra inteira (com valores, frete,
// pagamento, auditoria e ids de Cadastro), e o que não está escrito aqui não sai.

/** O que a conversão lê de uma compra. A `Compra` completa serve como entrada. */
export type CompraParaBuscaEntrada = Pick<
  Compra,
  | "id"
  | "anoMes"
  | "sequencia"
  | "cancelada"
  | "numeroOrdens"
  | "moeda"
  | "updatedAt"
  | "paciente"
  | "processoNumero"
  | "compraParticular"
  | "medico"
  | "localAplicacao"
  | "entrega"
  | "contatos"
  | "pendencias"
  | "observacoes"
  | "consultor"
  | "responsavel"
  | "despachante"
  | "fornecedor"
  | "envio"
  | "cia"
  | "recorrente"
  | "isencao"
> & {
  itens: ReadonlyArray<Pick<ItemCompra, "posicao" | "medicamento" | "laboratorio" | "brand">>;
};

/** Não altera a entrada (a lista de pendências e a de itens saem como cópias). */
export function compraParaBusca(compra: CompraParaBuscaEntrada): CompraBusca {
  return {
    id: compra.id,
    anoMes: compra.anoMes,
    sequencia: compra.sequencia,
    cancelada: compra.cancelada === true,
    numeroOrdens: compra.numeroOrdens,
    // Compra lida sem o campo (ou com uma moeda desconhecida): dólar, como no resumo.
    moeda: isMoedaCompra(compra.moeda) ? compra.moeda : COMPRA_MOEDA_PADRAO,
    atualizadoEm: compra.updatedAt,
    paciente: compra.paciente,
    processoNumero: compra.processoNumero,
    compraParticular: compra.compraParticular === true,
    medico: compra.medico,
    localAplicacao: compra.localAplicacao,
    entrega: compra.entrega,
    contatos: compra.contatos,
    pendencias: [...compra.pendencias],
    observacoes: compra.observacoes,
    consultor: compra.consultor,
    responsavel: compra.responsavel,
    despachante: compra.despachante,
    fornecedor: compra.fornecedor,
    envio: compra.envio,
    cia: compra.cia,
    recorrente: compra.recorrente === true,
    isencao: compra.isencao === true,
    itens: [...compra.itens]
      .sort((a, b) => a.posicao - b.posicao)
      .map((i) => ({ medicamento: i.medicamento, laboratorio: i.laboratorio, brand: rotuloDoBrand(i.brand) })),
  };
}

/** A ordem da base: o mês mais novo primeiro; no mês, do maior Nº para o menor; o id desempata (a ordem é sempre a mesma). */
export function compararCompraBusca(a: CompraBusca, b: CompraBusca): number {
  if (a.anoMes !== b.anoMes) return a.anoMes < b.anoMes ? 1 : -1;
  return b.sequencia - a.sequencia || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
