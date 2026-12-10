import type { Processo } from "#shared/types/processo";
import { CANCELAMENTO_MOTIVO_MAX, normalizarMotivoCancelamento, statusAoReativar } from "#shared/utils/cancelamento";
import { motivoDoCancelamento, textoCanceladoEm } from "./processoCanceladoLista";

// Regras puras do que a barra lateral mostra quando o processo está CANCELADO e dos textos das duas confirmações (Cancelar e
// Reativar). Testadas em tests/unit/processoCanceladoPainel.spec.ts.

export interface BlocoCanceladoPainel {
  /** "Cancelado em DD/MM" (DD/MM de Brasília) ou só "Cancelado" se a data não puder ser lida. */
  titulo: string;
  /** "por <nome>" só se o nome existe; senão "". */
  por: string;
  /** "Motivo: …" só se o motivo existe; senão "". */
  motivo: string;
  /** "Estava em: <rótulo>": o status a que o processo volta ao ser reativado (Importação ou Nacional, como as telas o mostram). */
  estavaEm: string;
}

export function blocoCanceladoPainel(processo: Pick<Processo, "cancelamento" | "status" | "compra">): BlocoCanceladoPainel {
  const por = (processo.cancelamento?.por ?? "").trim();
  const motivo = motivoDoCancelamento(processo);
  return {
    titulo: textoCanceladoEm(processo),
    por: por ? `por ${por}` : "",
    motivo: motivo ? `Motivo: ${motivo}` : "",
    estavaEm: `Estava em: ${statusAoReativar(processo).rotulo}`,
  };
}

/** "O processo de <paciente> sai do andamento e vai para a aba Cancelados. Você pode reativá-lo depois." */
export function textoCancelarProcesso(paciente: string): string {
  return `O processo de ${paciente} sai do andamento e vai para a aba Cancelados. Você pode reativá-lo depois.`;
}

/** O lembrete de DIR e compra. Com PO, o nome do PO; sem PO, "deste processo". */
export function lembreteDirECompra(numeroPo: string | null | undefined): string {
  const po = (numeroPo ?? "").trim();
  return po
    ? `Se houver DIR ou compra com o PO ${po}, cancele lá também.`
    : "Se houver DIR ou compra deste processo, cancele lá também.";
}

/** "Reativar o processo de <paciente>? Ele volta para <Status> e para a aba/coluna correspondente." */
export function textoReativarProcesso(processo: Pick<Processo, "paciente" | "status" | "compra">): string {
  return `Reativar o processo de ${processo.paciente}? Ele volta para ${statusAoReativar(processo).rotulo} e para a aba/coluna correspondente.`;
}

export interface SituacaoMotivo {
  /** Quantos caracteres o motivo terá ao ser gravado (espaços das pontas e repetidos já descontados; emoji conta 1). */
  tamanho: number;
  /** Passou de 300: o botão fica bloqueado e a tela avisa. */
  longoDemais: boolean;
  /** Quantos caracteres a mais que o limite (0 se não passou). */
  excesso: number;
  /** Texto do contador, "x/300". */
  contador: string;
  /** O motivo como será enviado: null se vazio, só espaços ou longo demais. */
  valor: string | null;
}

/** O que a tela mostra do campo Motivo, do jeito que o servidor vai contar (normalizarMotivoCancelamento). */
export function situacaoDoMotivo(texto: string): SituacaoMotivo {
  const r = normalizarMotivoCancelamento(texto);
  if (r.ok) {
    const tamanho = r.motivo ? Array.from(r.motivo).length : 0;
    return { tamanho, longoDemais: false, excesso: 0, contador: `${tamanho}/${CANCELAMENTO_MOTIVO_MAX}`, valor: r.motivo };
  }
  // Longo demais (o único erro possível com texto): conta o texto limpo de espaços repetidos, como o servidor.
  const limpo = texto.replace(/[\s\u0085]+/g, " ").trim();
  const tamanho = Array.from(limpo).length;
  return {
    tamanho,
    longoDemais: true,
    excesso: Math.max(0, tamanho - CANCELAMENTO_MOTIVO_MAX),
    contador: `${tamanho}/${CANCELAMENTO_MOTIVO_MAX}`,
    valor: null,
  };
}
