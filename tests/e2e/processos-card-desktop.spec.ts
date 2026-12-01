import { test, expect, type Page } from "@playwright/test";
import { fixarVisaoLista } from "./_helpers/visaoProcessos";
import { VIEWPORT_ANTES_TELAS_GRANDES, VIEWPORTS_TELAS_GRANDES } from "./_helpers/viewports";

// Linha de processo da Lista e a barra lateral que ela abre, de lg (1024px) pra cima. Este spec trava o layout de sempre
// da linha (uma fileira com badge/data/responsável à direita e a lixeira no fim) e a barra de 600px por cima da Lista. A
// comparação pixel a pixel contra o baseline é feita à parte (screenshots antes × depois); aqui ficam as asserções
// explícitas de estilo/posição.
//
// Cria 2 processos de teste via API e apaga no afterAll, também via API (mesmo padrão de
// processos-card-mobile.spec.ts).
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido)
//   E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD (fallback)

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

const RUN = String(Date.now()).slice(-9);

const ROBUSTO = {
  paciente: `Maria Aparecida dos Santos ${RUN}`,
  numeroRemessa: 2,
  pasta: "2026 - 234",
  empresa: "FARMAURORA",
  consultor: "Flávia",
  responsavelOperacional: "Rebeca",
  despachante: "Andreza Faconi",
  fornecedor: "Beldimed - Bélgica",
  transportadoraNacional: { nome: "Jadlog Logística", valor: 1234.5 },
  modalEnvio: "Air Cargo",
  companhiaAerea: "Lufthansa",
  numeroAwb: "957-12345678",
  medicamentos: [{ nome: "Pembrolizumabe", dosagem: "100mg", quantidade: "4 cx" }],
  status: "em_transito",
  datas: { dataCompraPO: "05/08", dataEmbarque: "12/08", previsaoEntrega: "28/08", supostaEstimativa: "Entre 28/08 e 02/09" },
  localEntrega: "Rua das Flores 123, São Paulo",
  numeroProcesso: "25BR00001234567-8/2026",
  pendencias: ["Aguardando licença de importação"],
  atualizacoes: [{ data: "31/08", texto: "Carga embarcada." }],
};

const ADVERSARIAL = {
  ...ROBUSTO,
  paciente: `Maria Aparecida Conceição de Albuquerque Montenegro Vasconcelos ${RUN}`,
  consultor: "Bolívar",
  transportadoraNacional: { nome: "Transportadora Rápido Nordeste Logística Integrada e Armazenagem Ltda", valor: 98765.43 },
  numeroProcesso: "25BR00009876543-2/2026-ADM/0001.2345.6789",
  status: "desembaraco",
  pendencias: [],
};

const VIEWPORTS = [
  { name: "1024x768 (limite inferior de lg)", width: 1024, height: 768 },
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1920x1080", width: 1920, height: 1080 },
  // Último pixel antes das telas grandes (linha < 1400px: igual a sempre) e as telas grandes (degrau @[1400px]).
  VIEWPORT_ANTES_TELAS_GRANDES,
  ...VIEWPORTS_TELAS_GRANDES,
];

type Ids = { robusto: string; adversarial: string };
let ids: Ids | null = null;

async function login(page: Page): Promise<void> {
  // A Lista não é mais a visão padrão de quem edita (Kanban, Etapa F): este spec testa a Lista.
  await fixarVisaoLista(page);
  await page.context().clearCookies();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await expect(async () => {
    await page.locator("#login-email").fill(writer.email);
    await page.locator("#login-password").fill(writer.password);
    await page.locator("#login-submit").click();
    await expect(page).not.toHaveURL(/\/login(\?|$)/, { timeout: 3000 });
  }).toPass({ timeout: 45000 });
}

async function criar(page: Page, dados: object): Promise<string> {
  const res = await page.request.post("/api/processos", { data: dados });
  expect(res.ok(), `POST /api/processos: ${res.status()}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox();
  expect(b, `${selector} sem caixa (oculto?)`).not.toBeNull();
  return b!;
}

const centerY = (b: { y: number; height: number }): number => b.y + b.height / 2;
const direita = (b: { x: number; width: number }): number => b.x + b.width;

test.describe("/processos em lg+ — linha da Lista e barra do processo", () => {
  test.describe.configure({ retries: 2 });

  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    if (!hasWriter) return;
    const page = await browser.newPage();
    try {
      await login(page);
      ids = { robusto: await criar(page, ROBUSTO), adversarial: await criar(page, ADVERSARIAL) };
    } finally {
      await page.close();
    }
  });

  test.afterAll(async ({ browser }) => {
    if (!hasWriter) return;
    const page = await browser.newPage();
    try {
      await login(page);
      const todos = (await (await page.request.get("/api/processos")).json()) as { id: string; paciente: string }[];
      for (const p of todos.filter((x) => x.paciente.includes(RUN))) {
        const del = await page.request.delete(`/api/processos/${p.id}`);
        expect(del.ok(), `DELETE ${p.id}`).toBe(true);
      }
      const depois = (await (await page.request.get("/api/processos")).json()) as { paciente: string }[];
      expect(depois.filter((x) => x.paciente.includes(RUN))).toHaveLength(0);
    } finally {
      await page.close();
      ids = null;
    }
  });

  for (const viewport of VIEWPORTS) {
    test.describe(viewport.name, () => {
      test.beforeEach(async ({ page }) => {
        expect(ids, "processos de teste não foram criados").not.toBeNull();
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await login(page);
        await page.goto("/processos", { waitUntil: "networkidle" });
        await expect(page.locator("#tab-andamento")).toBeVisible();
        await page.locator("#processo-search").fill(RUN);
        // A busca acha 2 processos: os grupos abrem sozinhos; nenhum processo abre.
        await expect(page.locator("[id^='processo-row-proc_']")).toHaveCount(2);
        await expect(page.locator("[data-testid='processo-painel']")).toHaveCount(0);
      });

      test("card fechado: linha única (nome, Ordem N·pasta, medicamento | badge, data, responsável | lixeira), sem o card mobile", async ({
        page,
      }) => {
        const id = ids!.robusto;

        // O card mobile some por completo (display: none) e o desktop assume.
        for (const oculto of [`#mobile-paciente-${id}`, `#mobile-badge-status-${id}`, `#mobile-previsao-${id}`]) {
          await expect(page.locator(oculto), oculto).toBeHidden();
          expect(await page.locator(oculto).boundingBox(), oculto).toBeNull();
        }

        // Botão da linha em fileira (container query @[700px] intacta) e centralizado.
        const botao = await page
          .locator(`#btn-linha-processo-${id}`)
          .evaluate((el) => {
            const cs = getComputedStyle(el);
            return { flexDirection: cs.flexDirection, alignItems: cs.alignItems, gap: cs.columnGap };
          });
        expect(botao).toEqual({ flexDirection: "row", alignItems: "center", gap: "12px" });

        const linhaBox = await box(page, `#processo-row-${id}`);
        const badge = await box(page, `#badge-status-${id}`);
        const lixeira = await box(page, `#btn-delete-processo-${id}`);
        const nome = await box(page, `#processo-row-${id} span.truncate.font-medium`);
        const data = await box(page, `#processo-row-${id} span.font-mono.text-\\[12px\\]`);
        const resp = await box(page, `#processo-row-${id} span.text-right.shrink-0:not(.font-mono)`);

        // Tudo na mesma fileira, na ordem de sempre: nome < badge < data < responsável < lixeira.
        for (const b of [badge, data, resp, lixeira]) expect(Math.abs(centerY(b) - centerY(nome))).toBeLessThanOrEqual(14);
        expect(badge.x).toBeGreaterThanOrEqual(direita(nome) - 1);
        expect(data.x).toBeGreaterThanOrEqual(direita(badge) - 1);
        expect(resp.x).toBeGreaterThanOrEqual(direita(data) - 1);
        expect(lixeira.x).toBeGreaterThanOrEqual(direita(resp) - 1);
        expect(direita(lixeira)).toBeLessThanOrEqual(direita(linhaBox) + 1);

        // Nº Ordem 2 (> 1): a linha mostra "Ordem 2" discreto, antes da pasta, na mesma fileira do nome.
        const remessa = await box(page, `#remessa-${id}`);
        await expect(page.locator(`#remessa-${id}`)).toHaveText("Ordem 2");
        expect(Math.abs(centerY(remessa) - centerY(nome))).toBeLessThanOrEqual(14);
        expect(remessa.x).toBeGreaterThanOrEqual(direita(nome) - 1);
        expect(remessa.x + remessa.width).toBeLessThanOrEqual(badge.x + 1);

        // Colunas de lg+: até 1400px de linha, data 92px e responsável 110px. Com a linha em 1400px ou mais (telas
        // grandes — a 1920 a Lista já passa disso, pelo teto de 2200px), data 110px e responsável entre 110 e 180px
        // (8% da linha, clamp(110px,8cqw,180px)). Lixeira compacta de 28px sempre.
        const largas = linhaBox.width >= 1400;
        expect(Math.round(data.width)).toBe(largas ? 110 : 92);
        const respEsperado = largas ? Math.min(180, Math.max(110, linhaBox.width * 0.08)) : 110;
        expect(Math.abs(resp.width - respEsperado), `responsável ${resp.width}px x ${respEsperado}px`).toBeLessThanOrEqual(1);
        expect(Math.round(lixeira.width)).toBe(28);
        expect(Math.round(lixeira.height)).toBe(28);

        // Medicamento: abaixo de 1400px de linha fica na 2ª linha (a coluna própria não existe na tela); acima, vira
        // coluna própria entre a identificação e o badge, numa linha com reticências e o texto completo no title.
        const colunaMed = page.locator(`#medicamento-coluna-${id}`);
        if (largas) {
          const med = await box(page, `#medicamento-coluna-${id}`);
          expect(Math.abs(centerY(med) - centerY(nome))).toBeLessThanOrEqual(14);
          expect(med.x).toBeGreaterThanOrEqual(direita(nome) - 1);
          expect(direita(med)).toBeLessThanOrEqual(badge.x + 1);
          const texto = (await colunaMed.textContent())!.trim();
          expect(texto.length).toBeGreaterThan(0);
          await expect(colunaMed).toHaveAttribute("title", texto);
          expect(await colunaMed.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
        } else {
          await expect(colunaMed).toBeHidden();
          expect(await colunaMed.boundingBox()).toBeNull();
        }

        // Badge de status limitado como sempre (max-w-[200px] + reticências).
        const badgeOutro = await box(page, `#badge-status-${ids!.adversarial}`);
        expect(Math.round(badgeOutro.width)).toBeLessThanOrEqual(200);
        await expect(page.locator(`#badge-status-${ids!.adversarial}`)).toHaveText("Desembaraço");
      });

      test("clicar na linha abre a barra: 600px à direita, por cima da Lista, com a linha marcada; Esc fecha e devolve o foco", async ({
        page,
      }) => {
        const id = ids!.robusto;
        const antes = await box(page, `#processo-row-${id}`);
        await page.locator(`#btn-linha-processo-${id}`).click();
        const barra = page.locator(`#processo-painel-${id}`);
        await expect(barra).toBeVisible();
        const caixa = (await barra.boundingBox())!;
        expect(Math.round(caixa.width)).toBe(600);
        expect(Math.round(direita(caixa))).toBe(viewport.width);
        expect(Math.round(caixa.height)).toBe(viewport.height);
        // Sobrepõe: a Lista não encolhe.
        const depois = await box(page, `#processo-row-${id}`);
        expect(Math.abs(depois.width - antes.width)).toBeLessThanOrEqual(1);
        await expect(page.locator(`#processo-row-${id}`)).toHaveAttribute("data-selecionada", "true");
        await expect(page.locator("#btn-painel-fechar")).toBeFocused();

        // Dados que a tela garante: transportadora com o valor, Nº do processo, previsão destacada, formulário em fileira.
        await expect(page.locator("#painel-transportadora")).toHaveText("Jadlog Logística · R$ 1.234,50");
        await expect(page.locator("#painel-numero-processo")).toHaveText(ROBUSTO.numeroProcesso);
        expect(await page.locator("#painel-previsao-entrega").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(11, 57, 86)");
        const form = page.locator(`#form-nova-atualizacao-${id}`);
        expect(await form.evaluate((el) => getComputedStyle(el).flexDirection)).toBe("row");
        const data = await box(page, `#form-nova-atualizacao-${id} input >> nth=0`);
        expect(Math.round(data.width)).toBe(140);
        expect(data.height).toBeLessThan(40);

        await page.keyboard.press("Escape");
        await expect(barra).toHaveCount(0);
        await expect(page.locator(`#btn-linha-processo-${id}`)).toBeFocused();

        // Clique duplo na ponta esquerda da linha: o 2º clique cai no fundo escuro e NÃO fecha a barra.
        const botao = await box(page, `#btn-linha-processo-${id}`);
        await page.mouse.dblclick(botao.x + 20, botao.y + botao.height / 2);
        await page.waitForTimeout(200);
        await expect(barra).toBeVisible();
        await page.mouse.click(10, 10); // clique simples no fundo: fecha
        await expect(barra).toHaveCount(0);
      });

      test("lixeira da linha continua pedindo confirmação (sem abrir a barra) e 'Editar processo' da barra abre o formulário", async ({ page }) => {
        const id = ids!.robusto;
        await page.locator(`#btn-delete-processo-${id}`).click();
        await expect(page.locator("#confirm-dialog-overlay")).toBeVisible();
        await page.locator("#btn-confirm-dialog-cancel").click();
        await expect(page.locator("#confirm-dialog-overlay")).toHaveCount(0);

        await expect(page.locator("[data-testid='processo-painel']")).toHaveCount(0);

        await page.locator(`#btn-linha-processo-${id}`).click();
        await page.locator("#btn-painel-editar").click();
        await expect(page.locator("#processo-form-modal-overlay")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.locator("#processo-form-modal-overlay")).toHaveCount(0);
        await expect(page.locator(`#processo-painel-${id}`)).toBeVisible(); // o 1º Esc fecha só o formulário
        await page.keyboard.press("Escape");
        await expect(page.locator(`#processo-painel-${id}`)).toHaveCount(0);
      });
    });
  }
});
