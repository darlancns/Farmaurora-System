import type { ArmazenamentoVisao } from "./processoVisao";

// Visão da seção Documentos da barra lateral do processo: Lista (a inicial) ou Grade. A escolha fica lembrada no navegador, por conta
// do localStorage, igual a app/utils/processoVisao.ts. Funções puras; testes em tests/unit/processoDocumentosVisao.spec.ts.

export type VisaoDocumentos = "lista" | "grade";

/** A visão inicial: Lista. */
export const DEFAULT_VISAO_DOCUMENTOS: VisaoDocumentos = "lista";

/** Chave da preferência no localStorage (por navegador). */
export const CHAVE_VISAO_DOCUMENTOS = "followup-documentos-visao";

export function isVisaoDocumentos(valor: unknown): valor is VisaoDocumentos {
  return valor === "lista" || valor === "grade";
}

/** Visão salva, ou a Lista. Qualquer falha (sem localStorage, modo privado, valor estranho) volta ao padrão. */
export function lerVisaoDocumentos(armazenamento: ArmazenamentoVisao | null | undefined): VisaoDocumentos {
  try {
    const valor = armazenamento?.getItem(CHAVE_VISAO_DOCUMENTOS);
    return isVisaoDocumentos(valor) ? valor : DEFAULT_VISAO_DOCUMENTOS;
  } catch {
    return DEFAULT_VISAO_DOCUMENTOS;
  }
}

/** Salva a visão; falha (sem localStorage, cota) é ignorada em silêncio. */
export function salvarVisaoDocumentos(armazenamento: ArmazenamentoVisao | null | undefined, visao: VisaoDocumentos): void {
  try {
    armazenamento?.setItem(CHAVE_VISAO_DOCUMENTOS, visao);
  } catch {
    // a preferência não fica lembrada; a tela segue funcionando
  }
}

const ORDEM: readonly VisaoDocumentos[] = ["lista", "grade"];

/**
 * A visão para onde o teclado leva dentro do radiogroup: setas (direita e baixo avançam, esquerda e cima voltam, com volta ao
 * início), Home e End. Outra tecla = null (nada acontece).
 */
export function visaoPorTecla(atual: VisaoDocumentos, tecla: string): VisaoDocumentos | null {
  const i = ORDEM.indexOf(atual);
  switch (tecla) {
    case "ArrowRight":
    case "ArrowDown":
      return ORDEM[(i + 1) % ORDEM.length]!;
    case "ArrowLeft":
    case "ArrowUp":
      return ORDEM[(i - 1 + ORDEM.length) % ORDEM.length]!;
    case "Home":
      return ORDEM[0]!;
    case "End":
      return ORDEM[ORDEM.length - 1]!;
    default:
      return null;
  }
}
