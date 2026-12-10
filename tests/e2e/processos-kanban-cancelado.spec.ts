import { test, expect, type Page } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { barraDoProcesso } from "./_helpers/barraProcesso";
import { fixarVisao } from "./_helpers/visaoProcessos";

// Kanban com a 6ª coluna "Cancelado" (Etapa 7). Cria processos de TESTE via API (com um RUN no nome), cancela alguns pela API e SEMPRE
// apaga no afterAll. Só roda contra o Supabase falso local (a guarda aborta fora de loopback). ESCRITO, NÃO EXECUTADO nesta etapa.
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido) ou E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD

assertSupabaseLocal();

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

const RUN = String(Date.now()).slice(-9);

function dados(paciente: string, pasta: string, status: string, extra: object = {}): object {
  return {
    paciente: `TESTE ${paciente} ${RUN}`,
    pasta,
    numeroPo: "PO26-10-0471",
    compra: "importacao",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    fornecedor: "Beldimed - Bélgica",
    despachante: "Andreza Faconi",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status,
    statusPagamento: "pago",
    datas: { previsaoEntrega: "28/12" },
    pendencias: ["Enviar laudo"],
    atualizacoes: [],
    ...extra,
  };
}

async function login(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(async () => {
    await page.locator("#login-email").fill(writer.email);
    await page.locator("#login-password").fill(writer.password);
    await page.locator("#login-submit").click();
    await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 3000 });
  }).toPass({ timeout: 45000 });
}

async function criar(page: Page, corpo: object): Promise<string> {
  const res = await page.request.post("/api/processos", { data: corpo });
  expect(res.ok(), `POST /api/processos: ${res.status()}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function cancelar(page: Page, id: string, motivo?: string): Promise<void> {
  const atual = (await (await page.request.get(`/api/processos/${id}`)).json()) as { updatedAt: string };
  const res = await page.request.post(`/api/processos/${id}/cancelar`, { data: { versao: atual.updatedAt, ...(motivo ? { motivo } : {}) } });
  expect(res.ok(), `POST /cancelar: ${res.status()}`).toBe(true);
}

async function abrirKanban(page: Page): Promise<void> {
  await fixarVisao(page, "kanban");
  await page.goto("/processos", { waitUntil: "networkidle" });
  await expect(page.locator("#processo-kanban")).toBeVisible();
  await page.locator("#processo-search").fill(RUN);
}

const temOverflowHorizontal = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

let ids: { normal: string; comMotivo: string; semMotivo: string; nacional: string } | null = null;

test.describe("/processos — Kanban: coluna Cancelado", () => {
  test.describe.configure({ mode: "serial", retries: 1 });
  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await login(page);
      ids = {
        normal: await criar(page, dados("Kanban Normal", "2026 - 971", "em_transito")),
        comMotivo: await criar(page, dados("Kanban Cancelado Motivo", "2026 - 972", "desembaraco")),
        semMotivo: await criar(page, dados("Kanban Cancelado Sem Motivo", "2026 - 973", "liberado")),
        nacional: await criar(page, dados("Kanban Nacional Cancelado", "2026 - 974", "elaboracao_fornecedores", { compra: "nacional", numeroPo: "" })),
      };
      await cancelar(page, ids.comMotivo, "Paciente desistiu do tratamento");
      await cancelar(page, ids.semMotivo);
      await cancelar(page, ids.nacional, "Nacional não aparece no Kanban");
    } finally {
      await page.close();
    }
  });

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await login(page);
      const todos = (await (await page.request.get("/api/processos")).json()) as { id: string; paciente: string }[];
      for (const p of todos.filter((x) => x.paciente.includes(RUN))) {
        expect((await page.request.delete(`/api/processos/${p.id}`)).ok(), `DELETE ${p.id}`).toBe(true);
      }
    } finally {
      await page.close();
      ids = null;
    }
  });

  test.describe("desktop (1440x900)", () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await login(page);
    });

    test("a 6ª coluna: última, cinza-ardósia, com os cancelados de Importação (Nacional fora) e os dois cards no formato certo", async ({ page }) => {
      const erros: string[] = [];
      page.on("console", (m) => {
        if (m.type() === "error") erros.push(m.text());
      });
      await abrirKanban(page);
      const nomes = await page.locator("section[id^='kanban-coluna-']").evaluateAll((els) => els.map((e) => e.id));
      expect(nomes[nomes.length - 1]).toBe("kanban-coluna-cancelado");
      expect(nomes).toHaveLength(6);

      const cab = page.locator("#kanban-cabecalho-cancelado");
      await expect(cab).toHaveAttribute("title", "Cancele e reative pela barra do processo");
      expect(await cab.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(76, 96, 105)"); // #4c6069
      expect(await cab.evaluate((el) => el.getBoundingClientRect().height)).toBe(
        await page.locator("#kanban-cabecalho-entregue").evaluate((el) => el.getBoundingClientRect().height),
      );
      await expect(page.locator("#kanban-contador-cancelado")).toHaveText("2");
      await expect(page.locator("#kanban-coluna-cancelado")).toHaveAttribute("aria-label", "Cancelado, 2 processos");

      // Nacional cancelado nunca; o normal fica na coluna dele, não na dos cancelados.
      await expect(page.locator(`#processo-card-${ids!.nacional}`)).toHaveCount(0);
      await expect(page.locator(`#kanban-coluna-cancelado #processo-card-${ids!.normal}`)).toHaveCount(0);
      await expect(page.locator(`#kanban-coluna-em-transito #processo-card-${ids!.normal}`)).toBeVisible();
      // O cancelado que estava em Desembaraço não fica mais na coluna do status antigo.
      await expect(page.locator(`#kanban-coluna-desembaraco #processo-card-${ids!.comMotivo}`)).toHaveCount(0);

      const comMotivo = page.locator(`#kanban-coluna-cancelado #processo-card-${ids!.comMotivo}`);
      await expect(comMotivo).toBeVisible();
      await expect(comMotivo.locator(`#card-cancelado-etiqueta-${ids!.comMotivo}`)).toHaveText("Cancelado");
      await expect(comMotivo.locator(`#card-cancelado-em-${ids!.comMotivo}`)).toHaveText(/^Cancelado em \d{2}\/\d{2}$/);
      await expect(comMotivo.locator(`#card-cancelado-motivo-${ids!.comMotivo}`)).toContainText("Paciente desistiu do tratamento");
      await expect(comMotivo.locator(`#card-responsavel-${ids!.comMotivo}`)).toContainText("Rebeca");
      await expect(comMotivo.locator(`#card-consultor-${ids!.comMotivo}`)).toContainText("Dani");
      // Nada de pagamento, fornecedor, previsão nem pendências.
      for (const prefixo of ["card-pagamento", "card-fornecedor", "card-despachante", "card-pendencias", "card-previsao", "card-aereo"]) {
        await expect(comMotivo.locator(`#${prefixo}-${ids!.comMotivo}`)).toHaveCount(0);
      }
      expect(await comMotivo.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("dashed");
      expect(await comMotivo.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(238, 242, 241)"); // #eef2f1
      expect(await comMotivo.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

      const semMotivo = page.locator(`#processo-card-${ids!.semMotivo}`);
      await expect(semMotivo).toBeVisible();
      await expect(page.locator(`#card-cancelado-motivo-${ids!.semMotivo}`)).toHaveCount(0);
      expect(erros).toEqual([]);
    });

    test("não arrasta: o cancelado não sai da coluna e um card normal solto na coluna Cancelado não vira nada", async ({ page }) => {
      await abrirKanban(page);
      await expect(page.locator(`#processo-card-${ids!.comMotivo}`)).not.toHaveAttribute("draggable", /.*/);
      // Card normal → coluna Cancelado: nenhuma confirmação, nada gravado.
      await page.locator(`#processo-card-${ids!.normal}`).dragTo(page.locator("#kanban-lista-cancelado"));
      await expect(page.locator("#confirm-dialog-message")).toHaveCount(0);
      await expect(page.locator(`#kanban-coluna-em-transito #processo-card-${ids!.normal}`)).toBeVisible();
      const depois = (await (await page.request.get(`/api/processos/${ids!.normal}`)).json()) as { status: string; cancelamento?: unknown };
      expect(depois.status).toBe("em_transito");
      expect(depois.cancelamento).toBeUndefined();
      // Cancelado → coluna do fluxo: também nada.
      await page.locator(`#processo-card-${ids!.comMotivo}`).dragTo(page.locator("#kanban-lista-liberado"));
      await expect(page.locator("#confirm-dialog-message")).toHaveCount(0);
      await expect(page.locator(`#kanban-coluna-cancelado #processo-card-${ids!.comMotivo}`)).toBeVisible();
    });

    test("clicar (e Enter) no card cancelado abre a barra em modo cancelado, com Reativar; reativar tira o card da 6ª coluna", async ({ page }) => {
      await abrirKanban(page);
      const card = page.locator(`#processo-card-${ids!.semMotivo}`);
      await card.focus();
      await page.keyboard.press("Enter");
      const barra = barraDoProcesso(page, ids!.semMotivo);
      await expect(barra).toBeVisible();
      await expect(barra.locator("#painel-cancelado")).toBeVisible();
      await expect(barra.locator("#btn-painel-editar")).toHaveCount(0);
      await expect(barra.locator("#btn-painel-reativar")).toBeVisible();
      await barra.locator("#btn-painel-reativar").click();
      await page.locator("#btn-confirm-dialog-confirm").click();
      await expect(barra.locator("#painel-cancelado")).toHaveCount(0);
      await page.locator("#btn-painel-fechar").click();
      await expect(page.locator(`#kanban-coluna-cancelado #processo-card-${ids!.semMotivo}`)).toHaveCount(0);
      await expect(page.locator(`#kanban-coluna-liberado #processo-card-${ids!.semMotivo}`)).toBeVisible();
      // Volta a cancelar pela API para não atrapalhar os outros testes (a ordem é serial).
      await cancelar(page, ids!.semMotivo);
    });

    test("?processo= de um cancelado de Importação: o quadro rola até a coluna Cancelado, realça o card e abre a barra; Nacional: só a barra", async ({ page }) => {
      await fixarVisao(page, "kanban");
      await page.goto(`/processos?processo=${ids!.comMotivo}`, { waitUntil: "networkidle" });
      await expect(barraDoProcesso(page, ids!.comMotivo)).toBeVisible();
      await expect(page).not.toHaveURL(/processo=/);
      await page.locator("#btn-painel-fechar").click();
      await expect(page.locator(`#processo-card-${ids!.comMotivo}`)).toBeInViewport();

      await page.goto(`/processos?processo=${ids!.nacional}`, { waitUntil: "networkidle" });
      await expect(barraDoProcesso(page, ids!.nacional)).toBeVisible();
      await expect(page.locator(`#processo-card-${ids!.nacional}`)).toHaveCount(0);
    });

    test("busca acha o cancelado pelo motivo; Cotações ASD esvazia a 6ª coluna", async ({ page }) => {
      await abrirKanban(page);
      await page.locator("#processo-search").fill("desistiu do tratamento");
      await expect(page.locator(`#kanban-coluna-cancelado #processo-card-${ids!.comMotivo}`)).toBeVisible();
      await expect(page.locator("#kanban-contador-cancelado")).toHaveText("1");
      await page.locator("#processo-search").fill("nada disso existe " + RUN);
      await expect(page.locator("#kanban-vazio-cancelado")).toHaveText("Nenhum processo cancelado.");
    });
  });

  for (const viewport of [
    { name: "celular (390x844)", width: 390, height: 844 },
    { name: "celular pequeno (320x640)", width: 320, height: 640 },
  ]) {
    test.describe(viewport.name, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await login(page);
      });

      test("a 6ª coluna é o último painel de rolagem com encaixe; o card tem alvo de toque >= 44px; a página não rola de lado", async ({ page }) => {
        await abrirKanban(page);
        const quadro = page.locator("#processo-kanban");
        await expect(quadro).toHaveClass(/snap-x/);
        await quadro.evaluate((el) => {
          el.scrollLeft = el.scrollWidth;
        });
        await expect(page.locator("#kanban-cabecalho-cancelado")).toBeInViewport();
        const card = page.locator(`#processo-card-${ids!.comMotivo}`);
        await expect(card).toBeVisible();
        expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        expect(await temOverflowHorizontal(page)).toBe(false);
        await card.click();
        await expect(barraDoProcesso(page, ids!.comMotivo).locator("#painel-cancelado")).toBeVisible();
        // Em toque o arrastar fica desligado em todos os cards.
        await page.locator("#btn-painel-fechar").click();
        expect(await page.locator("[data-kanban-card][draggable='true']").count()).toBe(0);
      });
    });
  }
});
