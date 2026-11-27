// Seta para baixo/cima move o foco entre os cartões de compra de uma lista (a do mês e a dos resultados da busca), parando nas pontas.
// Enter (ou Espaço) no cartão focado já é do navegador: cada cartão é um <button>.
export function moverFocoEntreCartoes(event: KeyboardEvent, lista: HTMLElement | null): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const cartoes = [...(lista?.querySelectorAll<HTMLButtonElement>("[data-compra-cartao]") ?? [])];
  if (cartoes.length === 0) return;
  event.preventDefault();
  const atual = cartoes.findIndex((c) => c === document.activeElement);
  const destino = event.key === "ArrowDown" ? (atual === -1 ? 0 : Math.min(cartoes.length - 1, atual + 1)) : atual === -1 ? cartoes.length - 1 : Math.max(0, atual - 1);
  cartoes[destino]?.focus();
}
