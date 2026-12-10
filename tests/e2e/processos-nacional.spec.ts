import { test, expect, type Page } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { barraDoProcesso, fecharBarra } from "./_helpers/barraProcesso";
import { fixarVisao } from "./_helpers/visaoProcessos";

// Aba "Nacional" da Lista do Follow-Up (compra Nacional, Etapa 2): a terceira aba, depois de Entregues, só na Lista.
// O Nacional fica SÓ nela: fora de Em andamento, de Entregues e do Kanban (sem aviso nem contador). Na aba, valem Empresa,
// Responsável e busca; Status, Cotações ASD e Mandado não se aplicam. Cria processos de teste via API (com um RUN no
// nome) e SEMPRE apaga no afterAll. Só roda contra o Supabase falso local (a guarda aborta fora de loopback).
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido) ou E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD
//   E2E_CONSULTOR_EMAIL / E2E_CONSULTOR_PASSWORD (opcional: o consultor também vê a aba)

assertSupabaseLocal();

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const consultor = {
  email: process.env.E2E_CONSULTOR_EMAIL ?? "",
  password: process.env.E2E_CONSULTOR_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

const RUN = String(Date.now()).slice(-9);

function dados(paciente: string, pasta: string, compra: "importacao" | "nacional", status: string, extra: object = {}): object {
  return {
    paciente: `${paciente} ${RUN}`,
    pasta,
    compra,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Rebeca",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
    status,
    statusPagamento: "pago",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    ...extra,
  };
}

async function login(page: Page, conta = writer): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(async () => {
    await page.locator("#login-email").fill(conta.email);
    await page.locator("#login-password").fill(conta.password);
    await page.locator("#login-submit").click();
    await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 3000 });
  }).toPass({ timeout: 45000 });
}

async function criar(page: Page, corpo: object): Promise<string> {
  const res = await page.request.post("/api/processos", { data: corpo });
  expect(res.ok(), `POST /api/processos: ${res.status()}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function abrirLista(page: Page): Promise<void> {
  await fixarVisao(page, "lista");
  await page.goto("/processos", { waitUntil: "networkidle" });
  await expect(page.locator("#tab-andamento")).toBeVisible();
  await page.locator("#processo-search").fill(RUN);
}

const contador = async (page: Page, id: string): Promise<number> =>
  Number(/\((\d+)\)/.exec((await page.locator(id).textContent()) ?? "")?.[1] ?? NaN);

const temOverflowHorizontal = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);

let ids: { importacao: string; importacaoEntregue: string; nacional: string; nacionalEntregue: string } | null = null;

test.describe("/processos — aba Nacional", () => {
  test.describe.configure({ mode: "serial", retries: 1 });
  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await login(page);
      ids = {
        importacao: await criar(page, dados("Nac Importa", "2026 - 951", "importacao", "em_transito")),
        importacaoEntregue: await criar(
          page,
          dados("Nac Importa Entregue", "2026 - 952", "importacao", "entregue", { datas: { dataEntrega: "2026-11-20" } }),
        ),
        nacional: await criar(
          page,
          dados("Nac Nacional", "2026 - 953", "nacional", "elaboracao_fornecedores", {
            fornecedor: "Distribuidora X - Brasil",
            datas: { dataCompraPO: "01/11", previsaoEntrega: "15/12" },
          }),
        ),
        nacionalEntregue: await criar(
          page,
          dados("Nac Nacional Entregue", "2026 - 954", "nacional", "entregue", { datas: { dataEntrega: "2026-11-30" } }),
        ),
      };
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

  test.describe("desktop (1280x800)", () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await login(page);
    });

    test("quatro abas na ordem; o Nacional só na aba Nacional (com o entregue), fora de Em andamento e Entregues", async ({
      page,
    }) => {
      await abrirLista(page);
      const abas = await page.locator("[id^='tab-']").evaluateAll((els) => els.map((e) => e.id));
      expect(abas).toEqual(["tab-andamento", "tab-entregues", "tab-cancelados", "tab-nacional"]);
      expect(await contador(page, "#tab-andamento")).toBe(1);
      expect(await contador(page, "#tab-entregues")).toBe(1);
      expect(await contador(page, "#tab-nacional")).toBe(2);
      await expect(page.locator(`#processo-row-${ids!.nacional}`)).toHaveCount(0);

      await page.locator("#tab-entregues").click();
      await expect(page.locator(`#processo-delivered-${ids!.importacaoEntregue}`)).toBeVisible();
      await expect(page.locator(`#processo-delivered-${ids!.nacionalEntregue}`)).toHaveCount(0);

      await page.locator("#tab-nacional").click();
      await expect(page.locator(`#processo-nacional-${ids!.nacional}`)).toBeVisible();
      await expect(page.locator(`#processo-nacional-${ids!.nacionalEntregue}`)).toBeVisible();
      await expect(page.locator(`#processo-nacional-${ids!.importacao}`)).toHaveCount(0);
      // Em andamento antes do entregue.
      const ordem = await page
        .locator("#processo-nacional-list [data-linha-processo]")
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-linha-processo")));
      expect(ordem).toEqual([ids!.nacional, ids!.nacionalEntregue]);

      // Colunas e etiqueta.
      await expect(page.locator("#processo-nacional-cabecalho")).toBeVisible(); // lista com 1000px ou mais
      await expect(page.locator(`#nacional-status-${ids!.nacional}`)).toHaveText("Em andamento");
      await expect(page.locator(`#nacional-status-${ids!.nacionalEntregue}`)).toHaveText("Entregue");
      await expect(page.locator(`#nacional-fornecedor-${ids!.nacional}`)).toHaveText("Distribuidora X");
      await expect(page.locator(`#nacional-previsao-${ids!.nacional}`)).toHaveText("15/12");
      await expect(page.locator(`#nacional-entrega-${ids!.nacionalEntregue}`)).toHaveText("30/11/2026");
      await expect(page.locator(`#nacional-entrega-${ids!.nacional}`)).toHaveText("—");
      expect(await temOverflowHorizontal(page)).toBe(false);
    });

    test("clicar na linha abre a barra lateral; ao fechar, o foco volta para a linha", async ({ page }) => {
      await abrirLista(page);
      await page.locator("#tab-nacional").click();
      await page.locator(`#btn-linha-processo-${ids!.nacional}`).click();
      await expect(barraDoProcesso(page, ids!.nacional)).toBeVisible();
      await expect(page.locator(`#processo-nacional-${ids!.nacional}`)).toHaveAttribute("data-selecionada", "true");
      await fecharBarra(page);
      await expect(page.locator(`#btn-linha-processo-${ids!.nacional}`)).toBeFocused();
    });

    test("Status e Cotações ASD (ligados em Em andamento) não esvaziam a aba Nacional, e lá nem aparecem", async ({ page }) => {
      await abrirLista(page);
      await page.locator("#filtro-status").click();
      await page.locator("#filtro-status-listbox [role='option']", { hasText: "Desembaraço" }).click();
      await page.locator("#filtro-cotacao").click();
      await page.locator("#filtro-cotacao-listbox [role='option']", { hasText: "Cotações ASD" }).click();
      expect(await contador(page, "#tab-andamento")).toBe(0);
      expect(await contador(page, "#tab-nacional")).toBe(2);
      await page.locator("#tab-nacional").click();
      await expect(page.locator("#processo-nacional-list [data-linha-processo]")).toHaveCount(2);
      await expect(page.locator("#filtro-status")).toHaveCount(0);
      await expect(page.locator("#filtro-cotacao")).toHaveCount(0);
      await expect(page.locator("#filtro-mandado-campo")).toHaveCount(0);
    });

    test("a busca reduz a aba Nacional", async ({ page }) => {
      await abrirLista(page);
      await page.locator("#tab-nacional").click();
      await page.locator("#processo-search").fill(`Nac Nacional Entregue ${RUN}`);
      await expect(page.locator("#processo-nacional-list [data-linha-processo]")).toHaveCount(1);
      expect(await contador(page, "#tab-nacional")).toBe(1);
      await page.locator("#processo-search").fill(`nada-${RUN}-zz`);
      await expect(page.locator("#processo-nacional-vazio")).toHaveText("Nenhum processo Nacional encontrado.");
    });

    test("?processo=<id> de um Nacional abre a aba Nacional, destaca a linha e abre a barra", async ({ page }) => {
      await fixarVisao(page, "lista");
      await page.goto(`/processos?processo=${ids!.nacionalEntregue}`, { waitUntil: "networkidle" });
      await expect(page.locator("#processo-nacional-list")).toBeVisible();
      await expect(page.locator(`#processo-nacional-${ids!.nacionalEntregue}`)).toBeVisible();
      await expect(barraDoProcesso(page, ids!.nacionalEntregue)).toBeVisible();
    });

    test("Kanban: nenhum Nacional nas colunas, sem abas e sem aviso", async ({ page }) => {
      await fixarVisao(page, "kanban");
      await page.goto("/processos", { waitUntil: "networkidle" });
      await expect(page.locator("#processo-kanban")).toBeVisible();
      await page.locator("#processo-search").fill(RUN);
      await expect(page.locator(`#processo-card-${ids!.importacao}`)).toBeVisible();
      await expect(page.locator(`#processo-card-${ids!.nacional}`)).toHaveCount(0);
      await expect(page.locator(`#processo-card-${ids!.nacionalEntregue}`)).toHaveCount(0);
      await expect(page.locator("[id^='tab-']")).toHaveCount(0);
      await expect(page.locator("#processo-kanban")).not.toContainText(/nacional/i);
    });
  });

  for (const largura of [1024]) {
    test(`${largura}px: a aba Nacional em cartões (sem cabeçalho), sem rolagem horizontal`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: 800 });
      await login(page);
      await abrirLista(page);
      await page.locator("#tab-nacional").click();
      await expect(page.locator(`#processo-nacional-${ids!.nacional}`)).toBeVisible();
      await expect(page.locator("#processo-nacional-cabecalho")).toBeHidden();
      expect(await temOverflowHorizontal(page)).toBe(false);
    });
  }

  for (const largura of [320, 360, 390]) {
    test(`celular ${largura}px: as quatro abas cabem sem corte nem rolagem ("Andamento"); cartões com alvo de 44px`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: 800 });
      await login(page);
      await abrirLista(page);
      for (const id of ["#tab-andamento", "#tab-entregues", "#tab-cancelados", "#tab-nacional"]) {
        const aba = page.locator(id);
        await expect(aba).toBeVisible();
        const medida = await aba.evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const caixa = el.getBoundingClientRect();
          const retangulos = [...range.getClientRects()].filter((r) => r.width > 0);
          return {
            linhas: new Set(retangulos.map((r) => Math.round(r.top))).size,
            // Nenhuma palavra passa da caixa do botão (cortada ou por cima da vizinha).
            cortado: el.scrollWidth > el.clientWidth + 1 || retangulos.some((r) => r.left < caixa.left - 0.5 || r.right > caixa.right + 0.5),
            altura: caixa.height,
          };
        });
        // De 320 a 390px as quatro não cabem numa linha só: o número pode descer para a 2ª linha.
        expect(medida.linhas, `${id} em até 2 linhas`).toBeLessThanOrEqual(2);
        expect(medida.cortado, `${id} sem corte`).toBe(false);
        expect(medida.altura, `${id} alvo de 44px`).toBeGreaterThanOrEqual(44);
      }
      expect(await temOverflowHorizontal(page)).toBe(false);
      // No celular "Em andamento" aparece como "Andamento" (o texto do botão segue "Em andamento (N)").
      expect((await page.locator("#tab-andamento").innerText()).trim()).toMatch(/^Andamento \(\d+\)$/);
      await expect(page.locator("#tab-andamento")).toContainText("Em andamento (");

      await page.locator("#tab-nacional").click();
      const linha = page.locator(`#btn-linha-processo-${ids!.nacional}`);
      await expect(linha).toBeVisible();
      expect((await linha.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      // Nome do paciente em até 2 linhas.
      const nome = page.locator(`#nacional-paciente-${ids!.nacional}`);
      const alturaLinha = await nome.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
      expect((await nome.boundingBox())!.height).toBeLessThanOrEqual(alturaLinha * 2 + 1);
      expect(await temOverflowHorizontal(page)).toBe(false);
    });
  }

  test("consultor também vê a aba Nacional, e a barra abre só para ler", async ({ page }) => {
    test.skip(!consultor.email || !consultor.password, "defina E2E_CONSULTOR_EMAIL/PASSWORD");
    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page, consultor);
    await page.goto("/processos", { waitUntil: "networkidle" });
    await expect(page.locator("#processo-visao-toggle")).toHaveCount(0);
    await expect(page.locator("#tab-nacional")).toBeVisible();
    await page.locator("#tab-nacional").click();
    await expect(page.locator("#processo-nacional-list")).toBeVisible();
  });
});
