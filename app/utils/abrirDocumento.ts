// Abrir (nova aba) e baixar um documento a partir da URL assinada de 60 s. Funções de DOM, com o `window` e o `document` injetáveis para os
// testes. Nunca `alert()`: quem chama mostra o erro na própria linha. Testes: tests/unit/processoDocumentosAcoes.spec.ts.

export interface JanelaParaAbrir {
  open(url?: string, alvo?: string): Window | null;
}

/**
 * Abre a nova aba de FORMA SÍNCRONA, dentro do clique (depois de um `await` o navegador a trataria como pop-up e a bloquearia). A aba nasce em
 * branco; quando a URL chega, `apontarAba` a leva até lá. Devolve null se o navegador bloqueou.
 */
export function abrirAbaEmBranco(janela: JanelaParaAbrir = window): Window | null {
  return janela.open("about:blank", "_blank");
}

/**
 * Leva a aba em branco até a URL. A aba perde a ligação com esta (`opener = null`) ANTES de navegar: o endereço de lá é de outro site e
 * não pode mexer nesta janela.
 */
export function apontarAba(aba: Window, url: string): void {
  try {
    aba.opener = null;
  } catch {
    // aba de outra origem: já está isolada
  }
  aba.location.href = url;
}

/** Dispara o download pela URL assinada (que já leva `download=<nome original>`): um <a> invisível clicado, sem sair desta página. */
export function dispararDownload(url: string, documento: Pick<Document, "createElement" | "body"> = document): void {
  const ancora = documento.createElement("a") as HTMLAnchorElement;
  ancora.href = url;
  ancora.rel = "noopener noreferrer";
  ancora.style.display = "none";
  documento.body.appendChild(ancora);
  ancora.click();
  ancora.remove();
}
