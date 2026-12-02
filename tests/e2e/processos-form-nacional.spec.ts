import { test, expect, type Page } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { barraDoProcesso } from "./_helpers/barraProcesso";
import { fixarVisao } from "./_helpers/visaoProcessos";

// Formulário do processo com Compra = Nacional (compra Nacional, Etapa 4): o bloco "Envio e desembaraço" some (v-if), as Datas
// ficam com 3 campos ("Data da compra", "Previsão de entrega", "Data de entrega"), o Status com 2 opções e, num Nacional com
// valores de Importação guardados, aparece a nota "ficam guardados" no fim das Datas. O formulário da Importação é travado por
// processos-form-desktop/-responsivo (5 fieldsets), que não mudam. Cria processos de teste via API (com um RUN no nome) e SEMPRE
// os apaga no afterAll; NADA é salvo pelo formulário. Só roda contra o Supabase falso local (a guarda aborta fora de loopback).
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
  { name: "1280x800", width: 1280, height: 800, lg: true },
  { name: "1024x768", width: 1024, height: 768, lg: true },
  { name: "768x1024", width: 768, height: 1024, lg: false },
  { name: "390x844", width: 390, height: 844, lg: false },
  { name: "320x640", width: 320, height: 640, lg: false },
];

const LEGENDAS_NACIONAL = ["Medicamentos e local de entrega", "Transportadora nacional", "Datas", "Pendências"];
const DATAS_NACIONAL = ["pf-data-po", "pf-previsao", "pf-data-entrega"];
const ROTULOS_NACIONAL = ["Data da compra", "Previsão de entrega", "Data de entrega"];
const ESCONDIDOS = [
  "pf-modal",
  "pf-cia-aerea",
  "pf-awb",
  "pf-despachante",
  "pf-data-embarque",
  "pf-thread",
  "pf-chegada",
  "pf-radar",
  "pf-duimp",
  "pf-lpco",
  "pf-ms-anexado",
  "pf-prazo-anvisa",
  "pf-suposta-estimativa",
];
const AVISO = "Envio e datas de importação ficam guardados e voltam se a compra voltar a ser Importação.";

// Nacional que já foi Importação: Envio, Cia., AWB, Despachante e datas de Importação guardados. Nasce Importação Em trânsito
// e vira Nacional por um PATCH só da Compra (o servidor recusa criar um Nacional Em trânsito; trocar só a Compra passa e não
// regrava o status, que o servidor passa a ler como Em andamento).
const NACIONAL_GUARDADO = {
  paciente: `TESTE Nacional Guardado ${RUN}`,
  pasta: "2026 - 961",
  compra: "importacao",
  empresa: "FARMAURORA",
  consultor: "Dani",
  responsavelOperacional: "Rebeca",
  despachante: "Andreza Faconi",
  modalEnvio: "Air Cargo",
  companhiaAerea: "Lufthansa",
  numeroAwb: "957-12345678",
  medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
  status: "em_transito",
  statusPagamento: "pago",
  datas: { dataCompraPO: "01/11/2026", dataEmbarque: "05/11/2026", registroLpco: "10/11/2026", previsaoEntrega: "15/12/2026" },
  pendencias: [],
  atualizacoes: [],
};

let nacionalId: string | null = null;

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

async function irParaProcessos(page: Page): Promise<void> {
  await fixarVisao(page, "lista");
  await page.goto("/processos", { waitUntil: "networkidle" });
  await expect(page.locator("#tab-andamento")).toBeVisible();
  await page.locator("#processo-search").fill(RUN);
}

async function abrirNovo(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Novo processo" }).first().click();
  await expect(page.locator("#processo-form")).toBeVisible();
}

async function abrirNacionalGuardado(page: Page): Promise<void> {
  await page.locator("#tab-nacional").click();
  await page.locator(`#btn-linha-processo-${nacionalId}`).click();
  await expect(barraDoProcesso(page, nacionalId!)).toBeVisible();
  await page.locator("#btn-painel-editar").click();
  await expect(page.locator("#processo-form")).toBeVisible();
}

async function escolher(page: Page, id: string, rotulo: string): Promise<void> {
  await page.locator(`#${id}`).click();
  await page.locator(`#${id}-listbox [role='option']`).filter({ hasText: new RegExp(`^\\s*${rotulo}\\s*$`) }).first().click();
}

const legendas = (page: Page) => page.locator("#processo-form fieldset > legend").allInnerTexts();
const semRolagemHorizontal = async (page: Page): Promise<void> => {
  expect(await page.locator("#processo-form").evaluate((f) => f.scrollWidth > f.clientWidth + 1), "rolagem no formulário").toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1), "rolagem na página").toBe(false);
};

async function conferirFormularioNacional(page: Page, lg: boolean): Promise<void> {
  expect((await legendas(page)).map((t) => t.trim())).toEqual(LEGENDAS_NACIONAL);
  await expect(page.locator("#processo-form fieldset")).toHaveCount(4);
  for (const id of ESCONDIDOS) await expect(page.locator(`#${id}`), id).toHaveCount(0);
  for (const [i, id] of DATAS_NACIONAL.entries()) {
    await expect(page.locator(`label[for='${id}']`)).toHaveText(ROTULOS_NACIONAL[i]!);
  }
  // As 3 datas na ordem do DOM.
  const ordem = await page.evaluate((ids) => {
    const els = ids.map((id) => document.getElementById(id)!);
    return els.every((el, i) => i === 0 || (els[i - 1]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
  }, DATAS_NACIONAL);
  expect(ordem).toBe(true);
  for (const id of ["pf-pasta", "pf-numero-po", "pf-transp-nome"]) await expect(page.locator(`#${id}`), id).toBeVisible();
  await semRolagemHorizontal(page);
  if (lg) {
    expect((await page.locator("#processo-form-modal-overlay > div").boundingBox())!.width).toBe(720);
  } else {
    // Celular/tablet: os alvos do formulário com pelo menos 44px de altura.
    for (const id of [...DATAS_NACIONAL, "pf-compra", "pf-status", "pf-transp-nome", "btn-add-pendencia"]) {
      const caixa = (await page.locator(`#${id}`).boundingBox())!;
      expect(caixa.height, `${id}: 44px`).toBeGreaterThanOrEqual(43.5);
    }
  }
}

test.describe("/processos — formulário da compra Nacional", () => {
  test.describe.configure({ mode: "serial", retries: 1 });
  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await login(page);
      const res = await page.request.post("/api/processos", { data: NACIONAL_GUARDADO });
      expect(res.ok(), `POST /api/processos: ${res.status()}`).toBe(true);
      nacionalId = ((await res.json()) as { id: string }).id;
      const virou = await page.request.patch(`/api/processos/${nacionalId}`, { data: { compra: "nacional", parcial: true } });
      expect(virou.ok(), `PATCH compra: ${virou.status()}`).toBe(true);
      expect(((await virou.json()) as { status: string }).status).toBe("elaboracao_fornecedores");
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
      const depois = (await (await page.request.get("/api/processos")).json()) as { paciente: string }[];
      expect(depois.filter((x) => x.paciente.includes(RUN))).toHaveLength(0);
    } finally {
      await page.close();
      nacionalId = null;
    }
  });

  for (const viewport of VIEWPORTS) {
    test.describe(viewport.name, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await login(page);
        await irParaProcessos(page);
      });

      test("Novo processo com Compra = Nacional: sem o bloco Envio, 3 datas, Pasta, PO e Transportadora; sem nota", async ({ page }) => {
        const erros: string[] = [];
        page.on("console", (m) => {
          if (m.type() === "error") erros.push(m.text());
        });
        await abrirNovo(page);
        await expect(page.locator("#processo-form fieldset")).toHaveCount(5);
        await escolher(page, "pf-compra", "Nacional");
        await conferirFormularioNacional(page, viewport.lg);
        await expect(page.locator("#pf-aviso-importacao-guardada")).toHaveCount(0);
        await page.locator("#pf-status").click();
        await expect(page.locator("#pf-status-listbox [role='option']")).toHaveText(["Em andamento", "Entregue"]);
        await page.keyboard.press("Escape");
        expect(erros).toEqual([]);
      });

      test("Novo: Envio e AWB digitados, Nacional e de volta à Importação: os valores voltam", async ({ page }) => {
        await abrirNovo(page);
        await escolher(page, "pf-modal", "Air Cargo");
        await page.locator("#pf-awb").fill("957-55555555");
        await escolher(page, "pf-compra", "Nacional");
        await expect(page.locator("#pf-awb")).toHaveCount(0);
        await expect(page.locator("#pf-aviso-importacao-guardada")).toHaveText(AVISO);
        await escolher(page, "pf-compra", "Importação");
        await expect(page.locator("#pf-modal")).toHaveText(/Air Cargo/);
        await expect(page.locator("#pf-awb")).toHaveValue("957-55555555");
      });

      test("Editar um Nacional com valores de Importação guardados: a nota aparece e, na Importação, tudo volta", async ({ page }) => {
        await abrirNacionalGuardado(page);
        await conferirFormularioNacional(page, viewport.lg);
        const nota = page.locator("#pf-aviso-importacao-guardada");
        await expect(nota).toHaveText(AVISO);
        await expect(nota).toHaveAttribute("role", "note");
        // Contraste da nota (texto sobre o fundo do bloco) de pelo menos 4,5:1, medido pelo navegador.
        const contraste = await nota.evaluate((el) => {
          const canvas = document.createElement("canvas").getContext("2d")!;
          const rgb = (cor: string): number[] => {
            canvas.fillStyle = "#000";
            canvas.fillStyle = cor;
            canvas.fillRect(0, 0, 1, 1);
            return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
          };
          let fundo = el as HTMLElement | null;
          while (fundo && getComputedStyle(fundo).backgroundColor === "rgba(0, 0, 0, 0)") fundo = fundo.parentElement;
          const lum = (c: number[]) => {
            const [r, g, b] = c.map((v) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          const a = lum(rgb(getComputedStyle(el).color));
          const b = lum(rgb(fundo ? getComputedStyle(fundo).backgroundColor : "#fff"));
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
        expect(contraste).toBeGreaterThanOrEqual(4.5);
        await expect(page.locator("#pf-status")).toHaveText(/Em andamento/);
        await escolher(page, "pf-compra", "Importação");
        await expect(page.locator("#processo-form fieldset")).toHaveCount(5);
        await expect(page.locator("#pf-awb")).toHaveValue("957-12345678");
        // O servidor entrega o Nacional com o status efetivo (Em andamento = elaboracao_fornecedores): de volta à Importação, o
        // select mostra "Na origem". O Em trânsito continua no banco (o formulário não manda status sem mudança) e volta ao salvar.
        await expect(page.locator("#pf-status")).toHaveText(/Na origem/);
        await expect(page.locator("#pf-aviso-importacao-guardada")).toHaveCount(0);
      });

      if (viewport.lg) {
        test("Tab no Nacional: do Pagamento vai para a Transportadora e da Valor (R$) para a Data da compra", async ({ page }) => {
          await abrirNovo(page);
          await escolher(page, "pf-compra", "Nacional");
          await page.locator("#pf-status-pagamento").focus();
          await page.keyboard.press("Tab");
          await expect(page.locator("#pf-transp-nome")).toBeFocused();
          await page.locator("#pf-transp-valor").focus();
          await page.keyboard.press("Tab");
          await expect(page.locator("#pf-data-po")).toBeFocused();
        });
      }
    });
  }
});
