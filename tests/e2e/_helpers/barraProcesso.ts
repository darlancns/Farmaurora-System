import { expect, type Locator, type Page } from "@playwright/test";

// A barra lateral do processo (ProcessoPainel), a mesma no Kanban e na Lista. É um diálogo modal: enquanto está aberta,
// nada atrás dela recebe clique — quem precisa da lista de volta chama fecharBarra.

/** A barra do processo `id`; sem id, a que estiver aberta. */
export const barraDoProcesso = (page: Page, id?: string): Locator =>
  page.locator(id ? `#processo-painel-${id}` : "[data-testid='processo-painel']");

/** Abre pela linha de "Em andamento" (o grupo já precisa estar aberto). `linha` é o #processo-row-<id>. */
export async function abrirBarraDaLinha(page: Page, linha: Locator): Promise<Locator> {
  await linha.locator("[id^='btn-linha-processo-']").click();
  const barra = barraDoProcesso(page);
  await expect(barra).toBeVisible();
  return barra;
}

export async function fecharBarra(page: Page): Promise<void> {
  await page.locator("#btn-painel-fechar").click();
  await expect(barraDoProcesso(page)).toHaveCount(0);
}
