import { test, expect, type Page } from "@playwright/test";

// A busca "Buscar em tudo" da página Compras: todos os meses, abrir um resultado, estados, privacidade, celular e só leitura.
//
// ESCRITO, NÃO EXECUTADO. A e2e só roda no Supabase LOCAL (a guarda em tests/e2e/_guards aborta fora de loopback): estes testes CRIAM
// compras de verdade (paciente "TESTE E2E ...") e cada "+ Nova compra" usa o número sugerido na caixinha (o maior do mês + 1). Nunca rode contra produção.
// Credenciais por env (os mesmos nomes de rbac.spec.ts); cada grupo é pulado sem elas. Ver tests/e2e/README.md.

const cred = (prefixo: string) => ({
  email: process.env[`E2E_${prefixo}_EMAIL`] ?? "",
  password: process.env[`E2E_${prefixo}_PASSWORD`] ?? "",
});
const admin = cred("ADMIN");
const socio = cred("SOCIO");
const tem = (c: { email: string; password: string }) => Boolean(c.email && c.password);

const DESKTOP = { width: 1440, height: 900 };
const CELULAR = { width: 375, height: 667 };
const unico = (): string => `TESTE E2E ${Date.now()}`;

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(async () => {
    await page.locator("#login-email").fill(email);
    await page.locator("#login-password").fill(password);
    await page.locator("#login-submit").click();
    await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 3000 });
  }).toPass({ timeout: 45000 });
}

async function abrir(page: Page, viewport = DESKTOP, query = ""): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto(`/compras${query}`, { waitUntil: "networkidle" });
  await expect(page.locator("h1")).toHaveText("Compras");
}

/** Cria uma compra no mês da tela, digita o paciente e espera o salvamento. */
async function criarCompra(page: Page, paciente: string): Promise<void> {
  await page.locator("#btn-nova-compra").click();
  await expect(page.locator("#compra-dialogo-numero")).not.toHaveValue("");
  await page.locator("#btn-compra-dialogo-criar").click();
  await expect(page.locator("#compra-paciente")).toBeVisible();
  await page.locator("#compra-paciente").fill(paciente);
  await expect(page.locator("#compra-formulario")).toHaveAttribute("data-salvamento", "salvo");
}

const caixa = (page: Page) => page.locator("#compras-busca");
const resultado = (page: Page, paciente: string) => page.locator("#compras-busca-resultados [data-compra-cartao]").filter({ hasText: paciente });

test.describe("Compras — busca em tudo (desktop)", () => {
  test.describe.configure({ retries: 1 });
  test.skip(!tem(admin), "defina E2E_ADMIN_EMAIL / _PASSWORD");

  test.beforeEach(async ({ page }) => {
    await login(page, admin.email, admin.password);
  });

  test("a caixa fica no topo; com texto os resultados tomam o lugar do mês e do '+ Nova compra'; X e Esc trazem tudo de volta", async ({ page }) => {
    await abrir(page);
    const paciente = unico();
    await criarCompra(page, paciente);
    const mes = await page.locator("#compras-mes-rotulo").innerText();
    const topoAntes = (await caixa(page).boundingBox())!.y;
    await caixa(page).fill(paciente);
    await expect(page.locator("#compras-busca-total")).toHaveText("1 resultado em todos os meses");
    await expect(resultado(page, paciente)).toContainText(/Compra \d{2,} - [A-ZÇ][a-zç]+\/\d{4}/);
    for (const id of ["#compras-mes-rotulo", "#compras-ordem", "#btn-nova-compra", "#compras-cartoes"]) await expect(page.locator(id)).toHaveCount(0);
    expect((await caixa(page).boundingBox())!.y).toBe(topoAntes);
    await expect(caixa(page)).toBeFocused();
    await page.getByRole("button", { name: "Limpar busca" }).click();
    await expect(page.locator("#compras-mes-rotulo")).toHaveText(mes);
    await expect(page.locator("#btn-nova-compra")).toBeVisible();
    await caixa(page).fill("xyz-nada-casa");
    await expect(page.locator("#compras-busca-vazia")).toHaveText("Nenhuma compra encontrada.");
    await caixa(page).press("Escape");
    await expect(caixa(page)).toHaveValue("");
    await expect(page.locator("#compras-busca-area")).toHaveCount(0);
  });

  test("abrir um resultado de OUTRO mês: abre a compra, a lista vai ao mês dela e o texto fica; o texto nunca vai à URL nem ao storage", async ({ page }) => {
    await abrir(page);
    const mesAtual = await page.locator("#compras-mes-rotulo").innerText();
    await page.locator("#compras-mes-anterior").click();
    await expect(page.locator("#compras-mes-rotulo")).not.toHaveText(mesAtual);
    const mesAntigo = await page.locator("#compras-mes-rotulo").innerText();
    const paciente = unico();
    await criarCompra(page, paciente);
    await page.locator("#compras-mes-proximo").click();
    await expect(page.locator("#compras-mes-rotulo")).toHaveText(mesAtual);
    const pedidos: string[] = [];
    page.on("request", (r) => pedidos.push(r.url()));
    await caixa(page).fill(paciente);
    await resultado(page, paciente).click();
    await expect(page.locator("#compra-paciente")).toHaveValue(paciente);
    await expect(caixa(page)).toHaveValue(paciente);
    await expect(resultado(page, paciente)).toHaveAttribute("aria-current", "true");
    expect(decodeURIComponent(page.url())).not.toContain("TESTE E2E");
    const guardado = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    expect(guardado).not.toContain(paciente);
    expect(pedidos.filter((u) => u.includes("/api/compras/busca")).every((u) => new URL(u).search === "")).toBe(true);
    expect(pedidos.some((u) => decodeURIComponent(u).includes(paciente))).toBe(false);
    await page.getByRole("button", { name: "Limpar busca" }).click();
    await expect(page.locator("#compras-mes-rotulo")).toHaveText(mesAntigo);
  });

  test("a base só é baixada quando a busca é usada; enquanto carrega diz 'Buscando…' e a falha tem 'Tentar de novo'", async ({ page }) => {
    let pedidos = 0;
    let falhar = true;
    await page.route("**/api/compras/busca", async (rota) => {
      pedidos += 1;
      await new Promise((r) => setTimeout(r, 800));
      if (falhar) return rota.fulfill({ status: 500, contentType: "application/json", body: "{}" });
      return rota.continue();
    });
    await abrir(page);
    expect(pedidos).toBe(0);
    await caixa(page).fill("teste");
    await expect(page.locator("#compras-busca-carregando")).toHaveText("Buscando…");
    await expect(page.locator("#compras-busca-vazia")).toHaveCount(0);
    await expect(page.locator("#compras-busca-erro")).toContainText("Não foi possível buscar as compras.");
    falhar = false;
    await page.locator("#compras-busca-tentar").click();
    await expect(page.locator("#compras-busca-erro")).toHaveCount(0);
    await expect(page.locator("#compras-busca-area")).toBeVisible();
  });

  test("cancelada aparece nos resultados em vermelho, sem balão; editar até deixar de casar tira o cartão e o formulário fica", async ({ page }) => {
    await abrir(page);
    const paciente = unico();
    await criarCompra(page, paciente);
    await caixa(page).fill(paciente);
    await resultado(page, paciente).click();
    await page.locator("#compra-paciente").fill("TESTE E2E outro nome");
    await expect(page.locator("#compra-formulario")).toHaveAttribute("data-salvamento", "salvo");
    await expect(resultado(page, paciente)).toHaveCount(0);
    await expect(page.locator("#compra-paciente")).toHaveValue("TESTE E2E outro nome");
    await caixa(page).fill("TESTE E2E outro nome");
    await page.locator("#btn-cancelar-compra").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar compra" }).click();
    const cartao = resultado(page, "TESTE E2E outro nome").first();
    await expect(cartao).toHaveClass(/border-danger/);
    await expect(cartao.locator("[data-selo-cancelada]")).toHaveCount(0);
    await expect(cartao).toHaveAccessibleName(/Cancelada/);
  });
});

test.describe("Compras — busca em tudo (celular, 375x667)", () => {
  test.describe.configure({ retries: 1 });
  test.skip(!tem(admin), "defina E2E_ADMIN_EMAIL / _PASSWORD");

  test.beforeEach(async ({ page }) => {
    await login(page, admin.email, admin.password);
  });

  test("a caixa fica no topo da lista, só na aba Compras: 44px, 16px, sem estourar a largura; o texto volta com '‹ Compras'", async ({ page }) => {
    await abrir(page, CELULAR);
    const paciente = unico();
    await criarCompra(page, paciente);
    await expect(caixa(page)).toBeHidden(); // aba Formulário
    await page.getByRole("radio", { name: "Resumo" }).click();
    await expect(caixa(page)).toBeHidden();
    await page.getByRole("radio", { name: "Compras" }).click();
    await expect(caixa(page)).toBeVisible();
    const medida = (await caixa(page).boundingBox())!;
    expect(medida.height).toBeGreaterThanOrEqual(44);
    expect(medida.width).toBeGreaterThan(300);
    expect(await caixa(page).evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
    await caixa(page).fill(paciente);
    const limpar = (await page.getByRole("button", { name: "Limpar busca" }).boundingBox())!;
    expect(limpar.width).toBeGreaterThanOrEqual(44);
    expect(limpar.height).toBeGreaterThanOrEqual(44);
    const cartao = (await resultado(page, paciente).boundingBox())!;
    expect(cartao.x + cartao.width).toBeLessThanOrEqual(CELULAR.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(CELULAR.width);
    await resultado(page, paciente).click(); // já é a aberta: leva ao Formulário
    await expect(page.locator("#compras-coluna-central")).toBeVisible();
    await page.getByRole("button", { name: "Voltar para a lista de compras" }).click();
    await expect(caixa(page)).toHaveValue(paciente);
    await expect(resultado(page, paciente)).toBeVisible();
  });
});

test.describe("Compras — busca em tudo (sócio: só lê)", () => {
  test.describe.configure({ retries: 1 });
  test.skip(!tem(socio), "defina E2E_SOCIO_EMAIL / _PASSWORD");

  test("busca como os outros; sem '+ Nova compra', Duplicar, Cancelar nem Apagar", async ({ page }) => {
    await login(page, socio.email, socio.password);
    await abrir(page);
    await caixa(page).fill("compra");
    await expect(page.locator("#compras-busca-area")).toBeVisible();
    await expect(page.locator("#compras-busca-carregando")).toHaveCount(0);
    const primeiro = page.locator("#compras-busca-resultados [data-compra-cartao]").first();
    test.skip((await primeiro.count()) === 0, "o banco local não tem compra nenhuma");
    await primeiro.click();
    await expect(page.locator("#compra-titulo")).toBeVisible();
    for (const id of ["#btn-nova-compra", "#btn-duplicar-compra", "#btn-cancelar-compra", "#btn-apagar-compra"]) await expect(page.locator(id)).toHaveCount(0);
  });
});
