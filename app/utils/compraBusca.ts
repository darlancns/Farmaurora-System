import type { CompraBusca } from "#shared/types/compra";
import { normalizeText } from "./search";

// A REGRA da busca de Compras (função pura, testada em tests/unit/compraBusca.spec.ts). O mesmo comportamento da busca do Follow-Up
// (processoBusca.ts): sem acento nem maiúscula, o texto separado em palavras e TODAS precisam casar (em qualquer ordem, em campos
// diferentes), cada uma como TRECHO de algum campo. Sem debounce e sem relevância. A separação em palavras é igual à de lá (um teste compara).
//
// O que muda é o Nº DA COMPRA, comparado sempre como número inteiro ("1" não acha a compra 11):
//  - "compra 8", "compra 08", "compra8", "compra nº 8", "compra n° 8" e "compra #8" casam SÓ com o Nº 8. São reconhecidos ANTES de
//    separar as palavras e saem delas;
//  - "compra" sozinha é ignorada, e "nº"/"n°" logo depois dela enquanto não há número (a tela não zera enquanto se digita "compra nº 8");
//  - palavra de 1 ou 2 dígitos ("8", "08"): o Nº, ou uma DOSE no nome do medicamento ("8mg", "8 mg"). Nada mais: como trecho, "8" casaria
//    com quase tudo (telefone nos contatos, o ".8." do número do processo, "80mg");
//  - palavra de 3 ou 4 dígitos: o Nº, ou trecho em qualquer campo;
//  - palavra de 5 dígitos ou mais: trecho em qualquer campo; no nº do processo, também só pelos dígitos;
//  - o resto (inclusive letras com números, "100mg") é trecho em qualquer campo.

// ── O texto digitado ──────────────────────────────────────────────────────────────────────────────

/** As palavras do texto: normalizadas, separadas por espaço, sem as que são só pontuação. */
export function separarPalavras(texto: string): string[] {
  return normalizeText(texto)
    .split(/\s+/)
    .filter((palavra) => /[\p{L}\p{N}]/u.test(palavra));
}

// "compra" + número, colados ou não, com "nº" (ordinal), "n°" (grau) ou "#" opcionais no meio, e SÓ depois da palavra "compra". O número
// não pode continuar em letra ou número ("compra 8mg" é a dose "8mg"), nem em pontuação seguida de número ("compra 2,8" e "compra 08/11"
// não são o Nº 2 nem o Nº 8); "recompra 8" não é "compra 8".
const COMPRA_COM_NUMERO = /(?<![\p{L}\p{N}])compra\s*(?:(?:n[º°]|#)\s*)?(\d+)(?![\p{L}\p{N}]|[^\s\p{L}\p{N}]+\p{N})/gu;

// "compra nº" e "compra n°" ainda SEM número (a pessoa está digitando "compra nº 8"): o "nº" sai, para a lista não zerar no meio do
// caminho ("compra #" já fica assim, porque "#" é só pontuação). Roda DEPOIS de tirar os "compra N" completos, então o que sobra aqui
// não tem número de compra. Só logo depois de "compra"; "nº" sozinho continua sendo uma palavra.
const COMPRA_NUMERO_PENDENTE = /(?<![\p{L}\p{N}])compra\s*n[º°](?!\p{L})/gu;

/** O texto já preparado (uma vez por busca, e não uma vez por compra). */
export interface TermoCompra {
  /** Os números de "compra N": cada um exige esse Nº. */
  numeros: number[];
  /** As demais palavras (sem a palavra "compra" sozinha). */
  palavras: string[];
}

export function prepararBusca(texto: string): TermoCompra {
  const numeros: number[] = [];
  const resto = normalizeText(texto)
    .replace(COMPRA_COM_NUMERO, (_trecho, digitos: string) => {
      numeros.push(Number(digitos));
      return " ";
    })
    .replace(COMPRA_NUMERO_PENDENTE, "compra ");
  return { numeros, palavras: separarPalavras(resto).filter((palavra) => palavra !== "compra") };
}

// ── O texto pesquisável de uma compra ─────────────────────────────────────────────────────────────

interface IndiceCompra {
  /** Campos normalizados separados por "\n" (uma palavra, sem espaço, nunca atravessa dois campos). */
  texto: string;
  /** Os nomes dos medicamentos, normalizados: é só neles que um número curto vale como dose. */
  medicamentos: string[];
  /** Só os dígitos do nº do processo. */
  processoDigitos: string;
}

/**
 * Os campos da busca, já normalizados. Para somar um campo basta acrescentar uma linha aqui. NÃO entram o mês, o número de ordens, o id
 * nem a versão (e quantidade, temperatura, empresa e observação do termo nem chegam na CompraBusca). Os status entram como palavras, só
 * quando a marca está ligada. A moeda entra só no euro e no iene, como "euros" e "ienes" (assim "eur", "euro" e "euros", e "iene" e "ienes", casam
 * como trecho); o dólar não ganha palavra nenhuma, e "€" ou "¥" sozinhos são pontuação (não filtram nada).
 */
export function camposPesquisaveisDaCompra(compra: CompraBusca): string[] {
  const campos = [
    compra.paciente,
    compra.processoNumero,
    compra.medico,
    ...compra.itens.flatMap((item) => [item.medicamento, item.laboratorio, item.brand]),
    compra.fornecedor,
    compra.consultor,
    compra.responsavel,
    compra.despachante,
    compra.envio,
    compra.cia,
    compra.localAplicacao,
    compra.entrega,
    compra.contatos,
    ...compra.pendencias,
    compra.observacoes,
    compra.cancelada ? "cancelada" : "",
    compra.recorrente ? "recorrente" : "",
    compra.isencao ? "isenção" : "",
    compra.compraParticular ? "particular" : "",
    compra.moeda === "EUR" ? "euros" : "",
    compra.moeda === "JPY" ? "ienes" : "",
  ];
  return campos.map((campo) => normalizeText(campo)).filter(Boolean);
}

// Calculado UMA vez por OBJETO e reaproveitado a cada tecla. ATENÇÃO: uma compra alterada PRECISA virar um objeto novo (NUNCA alterar
// no lugar), senão a busca continua com o texto antigo. A leitura do servidor e `compraParaBusca` já entregam objetos novos. A chave é
// só o objeto, NUNCA id + atualizadoEm: o rename de consultor muda compras.consultor sem mudar updated_at.
const INDICES = new WeakMap<CompraBusca, IndiceCompra>();

function indiceDe(compra: CompraBusca): IndiceCompra {
  const guardado = INDICES.get(compra);
  if (guardado) return guardado;
  const indice: IndiceCompra = {
    texto: camposPesquisaveisDaCompra(compra).join("\n"),
    medicamentos: compra.itens.map((item) => normalizeText(item.medicamento)),
    processoDigitos: compra.processoNumero.replace(/\D+/g, ""),
  };
  INDICES.set(compra, indice);
  return indice;
}

// ── O que casa ────────────────────────────────────────────────────────────────────────────────────

// A dose: o número COMO FOI DIGITADO, inteiro (sem dígito, vírgula ou ponto antes: "8" não está em "80mg", "2,8mg" nem "0,8 mg"),
// seguido da unidade, com ou sem espaço. A unidade termina ali ("8 g" é dose; "8 gotas" não).
const doseDe = (digitos: string): RegExp => new RegExp(`(?<![\\d.,])${digitos}\\s*(?:(?:mcg|mg|ml|g|ui)(?!\\p{L})|%)`, "u");

function palavraCasa(compra: CompraBusca, indice: IndiceCompra, palavra: string): boolean {
  if (!/^\d+$/.test(palavra)) return indice.texto.includes(palavra);
  if (palavra.length <= 2) {
    const dose = doseDe(palavra);
    return compra.sequencia === Number(palavra) || indice.medicamentos.some((nome) => dose.test(nome));
  }
  if (palavra.length <= 4) return compra.sequencia === Number(palavra) || indice.texto.includes(palavra);
  return indice.texto.includes(palavra) || indice.processoDigitos.includes(palavra);
}

/** A busca já preparada acha a compra? Todos os "compra N" e todas as palavras (E). Sem nada a exigir, acha. */
export function compraCasaTermo(compra: CompraBusca, termo: TermoCompra): boolean {
  if (!termo.numeros.every((numero) => compra.sequencia === numero)) return false;
  if (termo.palavras.length === 0) return true;
  const indice = indiceDe(compra);
  return termo.palavras.every((palavra) => palavraCasa(compra, indice, palavra));
}

/** O texto digitado acha a compra? Texto vazio, só pontuação ou só "compra" acha todas. */
export function compraCasaBusca(compra: CompraBusca, texto: string): boolean {
  return compraCasaTermo(compra, prepararBusca(texto));
}
