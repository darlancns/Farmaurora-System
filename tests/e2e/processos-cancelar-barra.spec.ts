import { test, expect, type Page } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { barraDoProcesso } from "./_helpers/barraProcesso";
import { fixarVisao } from "./_helpers/visaoProcessos";

// Cancelar e reativar pela barra lateral (Etapa 6). Cria processos de TESTE via API (com um RUN no nome) e SEMPRE apaga no afterEach. Só
// roda contra o Supabase falso local (a guarda aborta fora de loopback). ESCRITO, NÃO EXECUTADO nesta etapa.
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
  { name: "celular pequeno (320x640)", width: 320, height: 640, celular: true },
] as const;

function corpoDoProcesso(paciente: string, pasta: string, extra: object = {}): object {
  return {
    paciente: `TESTE ${paciente} ${RUN}`,
    pasta,
    numeroPo: "PO26-10-0471",
    compra: "importacao",
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status: "desembaraco",
    datas: {},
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

test.describe("/processos — cancelar e reativar pela barra lateral", () => {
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

      test("cancelar com motivo: a barra segue aberta como 'Cancelado', a aba Cancelados ganha o processo; reativar volta ao status de antes", async ({ page }) => {
        const erros: string[] = [];
        page.on("console", (m) => {
          if (m.type() === "error") erros.push(m.text());
        });
        const id = await criar(page, corpoDoProcesso("Cancelar Barra", "2026 - 981"));
        await abrirBarraPorUrl(page, id);
        const barra = barraDoProcesso(page, id);

        await expect(barra.locator("#painel-status")).toHaveText("Desembaraço");
        const cancelar = barra.locator("#btn-painel-cancelar");
        await expect(cancelar).toBeVisible();
        if (viewport.celular) expect((await cancelar.boundingBox())!.height).toBeGreaterThanOrEqual(44);

        await cancelar.click();
        const janela = page.locator("#cancelar-modal");
        await expect(janela).toBeVisible();
        await expect(page.locator("#cancelar-motivo")).toBeFocused();
        await expect(page.locator("#cancelar-lembrete")).toHaveText("Se houver DIR ou compra com o PO PO26-10-0471, cancele lá também.");
        expect(await temOverflowHorizontal(page)).toBe(false);

        await page.locator("#cancelar-motivo").fill("Paciente desistiu do tratamento");
        await expect(page.locator("#cancelar-motivo-contador")).toHaveText("31/300");
        await page.locator("#btn-cancelar-confirmar").click();
        await expect(janela).toHaveCount(0);

        // A barra continua aberta, agora como cancelada.
        await expect(barra).toBeVisible();
        await expect(barra.locator("#painel-cancelado-titulo")).toHaveText(/^Cancelado em \d{2}\/\d{2}$/);
        await expect(barra.locator("#painel-cancelado-motivo")).toHaveText("Motivo: Paciente desistiu do tratamento");
        await expect(barra.locator("#painel-cancelado-estava-em")).toHaveText("Estava em: Desembaraço");
        await expect(barra.locator("#painel-status")).toHaveCount(0);
        await expect(barra.locator("#btn-painel-editar")).toHaveCount(0);
        await expect(barra.locator(`#btn-mover-painel-${id}`)).toHaveCount(0);
        await expect(barra.locator("#btn-painel-cancelar")).toHaveCount(0);
        await expect(barra.locator("#btn-painel-reativar")).toBeVisible();
        await expect(barra.locator("#btn-painel-excluir")).toBeVisible();
        await expect(barra.locator("#painel-bloco-atualizacoes")).toContainText(/Processo cancelado em \d{2}\/\d{2}\. Motivo: Paciente desistiu do tratamento/);
        await expect(barra.locator(`#form-nova-atualizacao-${id}`)).toHaveCount(0);
        await expect(barra.locator("#btn-documentos-anexar")).toHaveCount(0);

        // Fecha e confere a aba.
        await page.locator("#btn-painel-fechar").click();
        await expect(barraDoProcesso(page)).toHaveCount(0);
        await page.locator("#tab-cancelados").click();
        await expect(page.locator(`#btn-linha-processo-${id}`)).toBeVisible();

        // Reativa pela aba Cancelados.
        await page.locator(`#btn-linha-processo-${id}`).click();
        await barra.locator("#btn-painel-reativar").click();
        await expect(page.locator("#confirm-dialog-message")).toHaveText(
          /^Reativar o processo de TESTE Cancelar Barra \d+\? Ele volta para Desembaraço e para a aba\/coluna correspondente\.$/,
        );
        await page.locator("#btn-confirm-dialog-confirm").click();
        await expect(barra.locator("#painel-status")).toHaveText("Desembaraço");
        await expect(barra.locator("#painel-cancelado")).toHaveCount(0);
        await expect(barra.locator("#btn-painel-editar")).toBeVisible();
        await expect(barra.locator("#btn-painel-cancelar")).toBeVisible();
        await expect(barra.locator("#painel-bloco-atualizacoes")).toContainText(/Processo reativado em \d{2}\/\d{2}\./);
        expect(await temOverflowHorizontal(page)).toBe(false);
        expect(erros).toEqual([]);
      });

      test("sem motivo: a janela deixa cancelar e a barra não mostra a linha 'Motivo'", async ({ page }) => {
        const id = await criar(page, corpoDoProcesso("Sem Motivo", "2026 - 982"));
        await abrirBarraPorUrl(page, id);
        await page.locator("#btn-painel-cancelar").click();
        await page.locator("#btn-cancelar-confirmar").click();
        const barra = barraDoProcesso(page, id);
        await expect(barra.locator("#painel-cancelado")).toBeVisible();
        await expect(barra.locator("#painel-cancelado-motivo")).toHaveCount(0);
      });

      test("motivo com mais de 300 caracteres: o botão bloqueia e o aviso diz quantos apagar; Esc fecha sem cancelar", async ({ page }) => {
        const id = await criar(page, corpoDoProcesso("Motivo Longo", "2026 - 983"));
        await abrirBarraPorUrl(page, id);
        await page.locator("#btn-painel-cancelar").click();
        await page.locator("#cancelar-motivo").fill("a".repeat(305));
        await expect(page.locator("#cancelar-motivo-aviso")).toHaveText("O motivo passou de 300 caracteres. Apague 5 para continuar.");
        await expect(page.locator("#btn-cancelar-confirmar")).toBeDisabled();
        await page.keyboard.press("Escape");
        await expect(page.locator("#cancelar-modal")).toHaveCount(0);
        await expect(page.locator("#btn-painel-cancelar")).toBeFocused();
        await expect(barraDoProcesso(page, id).locator("#painel-status")).toHaveText("Desembaraço");
      });

      test("Entregue não tem o botão 'Cancelar processo' (só Excluir)", async ({ page }) => {
        const id = await criar(page, corpoDoProcesso("Entregue", "2026 - 984", { status: "entregue", datas: { dataEntrega: "2026-11-20" } }));
        await abrirBarraPorUrl(page, id);
        const barra = barraDoProcesso(page, id);
        await expect(barra.locator("#btn-painel-excluir")).toBeVisible();
        await expect(barra.locator("#btn-painel-cancelar")).toHaveCount(0);
      });

      test("o servidor recusa gravar num cancelado: PATCH e mover dão 409 com a mensagem 'Reative…'", async ({ page }) => {
        const id = await criar(page, corpoDoProcesso("Somente Leitura", "2026 - 985"));
        await abrirBarraPorUrl(page, id);
        await page.locator("#btn-painel-cancelar").click();
        await page.locator("#btn-cancelar-confirmar").click();
        await expect(barraDoProcesso(page, id).locator("#painel-cancelado")).toBeVisible();
        const atual = (await (await page.request.get(`/api/processos/${id}`)).json()) as { updatedAt: string };
        const patch = await page.request.patch(`/api/processos/${id}`, { data: { versao: atual.updatedAt, pendencias: ["x"] } });
        expect(patch.status()).toBe(409);
        expect(await patch.text()).toContain("Processo cancelado. Reative para editar.");
        const mover = await page.request.post(`/api/processos/${id}/mover`, { data: { status: "liberado", versao: atual.updatedAt } });
        expect(mover.status()).toBe(409);
        expect(await mover.text()).toContain("Processo cancelado. Reative para mover.");
      });
    });
  }
});
