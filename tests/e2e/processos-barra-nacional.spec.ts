import { test, expect, type Page } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { barraDoProcesso } from "./_helpers/barraProcesso";
import { fixarVisao } from "./_helpers/visaoProcessos";

// Barra lateral e Entregue da compra Nacional (Etapa 5). Um processo que JÁ FOI Importação (Desembaraço, Courier Simples, AJC,
// Cia., AWB, Despachante, DIR e datas de Importação) vira Nacional por um PATCH só da Compra: a barra não mostra "Envio e
// desembaraço", mostra só as 3 datas do Nacional, a etiqueta "Em andamento" e o "Mover para…" só com "Entregue"; entregar por ali
// grava a atualização "de Em andamento para Entregue", o pagamento da AJC e nenhum DIR. A Importação com os mesmos dados segue com
// a barra de sempre. Cria processos de teste via API (com um RUN no nome) e SEMPRE apaga no afterAll. Só roda contra o Supabase
// falso local (a guarda aborta fora de loopback).
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido) ou E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD

assertSupabaseLocal();

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

const RUN = String(Date.now()).slice(-9);

const VIEWPORTS = [
  { name: "desktop (1280x800)", width: 1280, height: 800, celular: false },
  { name: "celular (390x844)", width: 390, height: 844, celular: true },
] as const;

function importacaoGuardada(paciente: string, pasta: string): object {
  return {
    paciente: `TESTE ${paciente} ${RUN}`,
    pasta,
    numeroPo: "PO26-10-0471",
    compra: "importacao",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    modalEnvio: "Courier Simples",
    companhiaAerea: "DHL",
    numeroAwb: "957-12345678",
    despachante: "Andreza Faconi",
    dirProtocolo: "dir_no_drive",
    transportadoraNacional: { nome: "AJC", cotacao: "COT-9" },
    localEntrega: "Clínica X",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "desembaraco",
    datas: { dataCompraPO: "01/11/2026", dataEmbarque: "05/11/2026", registroLpco: "10/11/2026", previsaoEntrega: "15/12/2026" },
    pendencias: ["Enviar laudo"],
    atualizacoes: [],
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

// Recria os dois processos a cada teste (o teste do Entregue muda o Nacional).
async function semear(page: Page): Promise<{ nacional: string; importacao: string }> {
  const nacional = await criar(page, importacaoGuardada("Barra Nacional", "2026 - 971"));
  const virou = await page.request.patch(`/api/processos/${nacional}`, { data: { compra: "nacional", parcial: true } });
  expect(virou.ok(), `PATCH compra: ${virou.status()}`).toBe(true);
  const importacao = await criar(page, importacaoGuardada("Barra Importacao", "2026 - 972"));
  return { nacional, importacao };
}

async function apagarDoRun(page: Page): Promise<void> {
  const todos = (await (await page.request.get("/api/processos")).json()) as { id: string; paciente: string }[];
  for (const p of todos.filter((x) => x.paciente.includes(RUN))) {
    expect((await page.request.delete(`/api/processos/${p.id}`)).ok(), `DELETE ${p.id}`).toBe(true);
  }
}

async function abrirBarraPorUrl(page: Page, id: string): Promise<void> {
  await fixarVisao(page, "lista");
  await page.goto(`/processos?processo=${id}`, { waitUntil: "networkidle" });
  await expect(barraDoProcesso(page, id)).toBeVisible();
}

const temOverflowHorizontal = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

test.describe("/processos — barra lateral e Entregue da compra Nacional", () => {
  test.describe.configure({ mode: "serial", retries: 1 });
  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.afterEach(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await login(page);
      await apagarDoRun(page);
    } finally {
      await page.close();
    }
  });

  for (const viewport of VIEWPORTS) {
    test.describe(viewport.name, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await login(page);
      });

      test("barra do Nacional: sem Envio, 3 datas, 'Em andamento' e 'Mover para…' só com Entregue; o topo igual", async ({ page }) => {
        const erros: string[] = [];
        page.on("console", (m) => {
          if (m.type() === "error") erros.push(m.text());
        });
        const { nacional } = await semear(page);
        await abrirBarraPorUrl(page, nacional);
        const barra = barraDoProcesso(page, nacional);

        await expect(barra.locator("#painel-bloco-envio")).toHaveCount(0);
        for (const id of ["envio", "cia", "awb", "despachante", "dir-protocolo"]) await expect(barra.locator(`#painel-${id}`)).toHaveCount(0);
        const rotulos = await barra
          .locator("#painel-bloco-datas [id^='painel-']")
          .evaluateAll((els) => els.map((e) => e.previousElementSibling?.textContent?.trim()));
        expect(rotulos).toEqual(["Data da compra", "Previsão de entrega"]);
        await expect(barra.locator("#painel-status")).toHaveText("Em andamento");
        await expect(barra.locator("#painel-compra")).toHaveText("Compra nacional");
        await expect(barra.locator("#painel-pasta-po")).toContainText("PO26-10-0471");
        await expect(barra.locator("#painel-transportadora")).toContainText("AJC");

        await page.locator(`#btn-mover-painel-${nacional}`).click();
        await expect(page.locator(`#menu-mover-painel-${nacional} [role='menuitem']`)).toHaveText(["Entregue"]);
        await page.keyboard.press("Escape");

        if (viewport.celular) {
          for (const seletor of [`#btn-mover-painel-${nacional}`, "#btn-painel-editar", "#btn-painel-fechar"]) {
            const caixa = (await page.locator(seletor).boundingBox())!;
            expect(caixa.height, seletor).toBeGreaterThanOrEqual(44);
            expect(caixa.width, seletor).toBeGreaterThanOrEqual(44);
          }
        }
        expect(await temOverflowHorizontal(page)).toBe(false);
        expect(erros).toEqual([]);
      });

      test("'Mover para…' Entregue: atualização 'de Em andamento para Entregue', AJC pendente e nenhum DIR", async ({ page }) => {
        const { nacional } = await semear(page);
        await abrirBarraPorUrl(page, nacional);
        await page.locator(`#btn-mover-painel-${nacional}`).click();
        await page.locator(`#mover-painel-${nacional}-entregue`).click();
        await expect(page.locator("#entrega-modal")).toBeVisible();
        await page.locator("#btn-entrega-confirmar").click();

        const barra = barraDoProcesso(page, nacional);
        await expect(barra.locator("#painel-status")).toHaveText("Entregue");
        await expect(barra.locator("#painel-bloco-atualizacoes")).toContainText(
          /Status alterado de Em andamento para Entregue em \d{2}\/\d{2}\./,
        );
        await expect(barra.locator("#painel-pagamento-transportadora")).toHaveText("AJC pendente");
        await expect(barra.locator("#painel-dir-protocolo")).toHaveCount(0);
        const rotulos = await barra
          .locator("#painel-bloco-datas [id^='painel-']")
          .evaluateAll((els) => els.map((e) => e.previousElementSibling?.textContent?.trim()));
        expect(rotulos).toEqual(["Data da compra", "Previsão de entrega", "Data de entrega"]);

        // No banco: o DIR guardado de antes fica (nada se apaga), sem padrão novo; o Envio guardado também.
        const lido = (await (await page.request.get(`/api/processos/${nacional}`)).json()) as Record<string, unknown>;
        expect(lido).toMatchObject({ status: "entregue", pagamentoTransportadora: "pendente", dirProtocolo: "dir_no_drive", modalEnvio: "Courier Simples" });

        await page.locator(`#btn-mover-painel-${nacional}`).click();
        await expect(page.locator(`#menu-mover-painel-${nacional} [role='menuitem']`)).toHaveText(["Em andamento"]);
        await page.keyboard.press("Escape");
        expect(await temOverflowHorizontal(page)).toBe(false);
      });

      test("Importação com os mesmos dados: Envio e desembaraço, as datas de sempre e 5 status", async ({ page }) => {
        const { importacao } = await semear(page);
        await abrirBarraPorUrl(page, importacao);
        const barra = barraDoProcesso(page, importacao);
        await expect(barra.locator("#painel-bloco-envio")).toBeVisible();
        await expect(barra.locator("#painel-envio")).toHaveText("Courier Simples");
        await expect(barra.locator("#painel-status")).toHaveText("Desembaraço");
        await expect(barra.locator("#painel-data-compra-po")).toHaveText("01/11/2026");
        await expect(barra.locator("#painel-data-embarque")).toHaveText("05/11/2026");
        await page.locator(`#btn-mover-painel-${importacao}`).click();
        await expect(page.locator(`#menu-mover-painel-${importacao} [role='menuitem']`)).toHaveText([
          "Na origem",
          "Em trânsito",
          "Liberado",
          "Entregue",
        ]);
        await page.keyboard.press("Escape");
      });
    });
  }
});
