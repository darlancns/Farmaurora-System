// Para onde o foco volta quando a barra lateral aberta pela LISTA (Em andamento e Entregues) fecha. Cada linha tem um botão
// que abre a barra, marcado com o atributo abaixo (valor = id do processo). Só DOM, sem reatividade. Testes:
// tests/unit/processoListaPainel.spec.ts. No Kanban não há esses botões e a barra segue a regra dos cards (ProcessoPainel).

export const ATRIBUTO_LINHA_PROCESSO = "data-linha-processo";
export const ID_BUSCA_PROCESSOS = "processo-search";

function botoesDeLinha(raiz: ParentNode): HTMLElement[] {
  return [...raiz.querySelectorAll<HTMLElement>(`[${ATRIBUTO_LINHA_PROCESSO}]`)];
}

const idDaLinha = (botao: HTMLElement): string => botao.getAttribute(ATRIBUTO_LINHA_PROCESSO) ?? "";

/**
 * Guardada com a barra RECÉM-ABERTA (a linha ainda está na tela): os ids a tentar quando ela fechar, nesta ordem — o do
 * próprio processo, os das linhas de baixo (da mais perto à mais longe) e os das de cima (idem). Excluir ou mover pela barra
 * tira a linha da tela, e é essa ordem que acha a vizinha. [] quando o processo não tem linha na tela (Kanban).
 */
export function ordemDeRetornoNaLista(processoId: string, raiz: ParentNode = document): string[] {
  const ids = botoesDeLinha(raiz).map(idDaLinha);
  const i = ids.indexOf(processoId);
  if (i < 0) return [];
  return [...ids.slice(i), ...ids.slice(0, i).reverse()];
}

/** O botão da primeira linha da ordem que ainda está na tela; sem nenhuma, o campo de busca. */
export function alvoDeRetornoNaLista(ordem: readonly string[], raiz: ParentNode = document): HTMLElement | null {
  const porId = new Map(botoesDeLinha(raiz).map((botao) => [idDaLinha(botao), botao]));
  for (const id of ordem) {
    const botao = porId.get(id);
    if (botao) return botao;
  }
  return raiz.querySelector<HTMLElement>(`#${ID_BUSCA_PROCESSOS}`);
}
