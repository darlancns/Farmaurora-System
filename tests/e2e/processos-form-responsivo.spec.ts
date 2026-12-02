import { test, expect, type Locator, type Page, type Request } from "@playwright/test";
import { verificarEnvioRepetido } from "./_helpers/envioRepetido";
import { fixarVisaoLista } from "./_helpers/visaoProcessos";

// Formulário "Novo processo" / "Editar processo" (ProcessoFormModal.vue e filhos)
// abaixo de lg (celular e tablet): tela cheia por cima do BottomNav, cabeçalho e
// rodapé (Cancelar + Salvar) fixos, corpo que rola por dentro, campos de 44px/16px
// sem truncar valores reais e listas dos AppSelect sempre inteiras na viewport.
//
// As asserções são explícitas sobre posição, tamanho e estilo computado (não só
// "sem overflow"). Cria 1 processo de teste via API (pro modo Editar) e SEMPRE o
// apaga no afterAll, também via API. "Salvar" NUNCA persiste: POST/PATCH de
// /api/processos são interceptados (page.route) e respondidos pelo próprio teste —
// o spec só afirma qual endpoint/método/corpo o formulário chamou.
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido)
//   E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD (fallback — precisa de escrita
//   em processos: é o que cria e apaga o processo de teste)

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

// Só dígitos: a busca normaliza o texto, então o RUN casa por substring.
const RUN = String(Date.now()).slice(-9);

// Processo de teste do modo Editar: status e fornecedor "Outro" (campos
// condicionais abertos), transportadora nacional, 2 medicamentos e 2 pendências.
const EDITAR = {
  paciente: `Samuel Correia de Medeiros ${RUN}`,
  numeroRemessa: 2,
  pasta: "2026 - 234",
  empresa: "FARMAURORA",
  consultor: "Alessandra",
  responsavelOperacional: "Rebeca",
  despachante: "Andreza Faconi",
  fornecedor: "Fornecedor Teste Avulso Ltda",
  transportadoraNacional: { nome: "Jadlog Logística", cotacao: "COT-1", valor: 1234.5 },
  modalEnvio: "Air Cargo",
  companhiaAerea: "Lufthansa",
  numeroAwb: "957-12345678",
  medicamentos: [
    { nome: "Pembrolizumabe", dosagem: "100mg", quantidade: "4 cx" },
    { nome: "Nivolumabe", dosagem: "40mg/10mL", quantidade: "2 cx" },
  ],
  status: "desembaraco",
  datas: {
    dataCompraPO: "05/08",
    dataEmbarque: "12/08",
    aberturaThread: "06/08",
    dataChegadaBrasil: "20/08",
    registroRadar: "21/08",
    registroDuimp: "22/08",
    registroLpco: "23/08",
    previsaoEntrega: "28/08",
    supostaEstimativa: "Entre 28/08 e 02/09",
  },
  localEntrega: "Rua das Flores 123, São Paulo",
  numeroProcesso: "25BR00001234567-8/2026",
  pendencias: ["Aguardando licença de importação", "Enviar procuração assinada"],
  statusPagamento: "pendente",
  atualizacoes: [],
};

// sm = 640px (Tailwind): o formulário troca de 2 pra 3/4 colunas aí. md = 768px.
const VIEWPORTS = [
  { name: "375x667", width: 375, height: 667 },
  { name: "390x844", width: 390, height: 844 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "820x1180", width: 820, height: 1180 },
  { name: "1023x768 (último pixel antes de lg)", width: 1023, height: 768 },
];

const MODOS = ["novo", "editar"] as const;
type Modo = (typeof MODOS)[number];

const SELECTS = [
  "pf-compra",
  "pf-empresa",
  "pf-consultor",
  "pf-status",
  "pf-responsavel",
  "pf-status-pagamento",
  "pf-despachante",
  "pf-fornecedor",
  "pf-modal",
] as const;

const DATAS = [
  "pf-data-po",
  "pf-data-embarque",
  "pf-thread",
  "pf-chegada",
  "pf-radar",
  "pf-duimp",
  "pf-lpco",
  "pf-ms-anexado",
  "pf-prazo-anvisa",
  "pf-previsao",
  "pf-suposta-estimativa",
] as const;

// Todos os campos do formulário (ids) — o conjunto exato de hoje, por modo, na ordem da tela (de cima para baixo).
const CAMPOS_NOVO = [
  "pf-paciente",
  "pf-pasta",
  "pf-numero-po",
  "pf-numero-remessa",
  "pf-numero-remessa-menos",
  "pf-numero-remessa-mais",
  "pf-compra",
  "pf-numero-processo",
  "pf-medicamento-quantidade-0",
  "pf-medicamento-nome-0",
  "pf-medicamento-laboratorio-0", // linha Laboratório / Brand do item (abaixo de Qtd. + Medicamento)
  "pf-medicamento-brand-0",
  "pf-local-entrega",
  "pf-empresa",
  "pf-responsavel",
  "pf-consultor",
  "pf-fornecedor",
  "pf-status",
  "pf-status-pagamento",
  "pf-modal",
  "pf-cia-aerea",
  "pf-awb",
  "pf-despachante",
  "pf-transp-nome",
  "pf-transp-cotacao",
  "pf-transp-valor",
  ...DATAS,
];
// Editar: 2º medicamento (entra depois do 1º) e o condicional Qual fornecedor? ("Qual status?" saiu do formulário).
const CAMPOS_EDITAR = [
  ...CAMPOS_NOVO.slice(0, 13), // até o Local de entrega
  "pf-medicamento-quantidade-1",
  "pf-medicamento-nome-1",
  "pf-medicamento-laboratorio-1",
  "pf-medicamento-brand-1",
  ...CAMPOS_NOVO.slice(13, 18), // Empresa ... Status
  "pf-fornecedor-outro",
  ...CAMPOS_NOVO.slice(18),
];

let processoId: string | null = null;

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

type Caixa = { x: number; y: number; width: number; height: number };
const direita = (b: Caixa): number => b.x + b.width;
const embaixo = (b: Caixa): number => b.y + b.height;

async function box(locator: Locator, nome: string): Promise<Caixa> {
  const b = await locator.first().boundingBox();
  expect(b, `${nome} sem caixa (oculto?)`).not.toBeNull();
  return b!;
}
// Caixa em coordenadas do CONTEÚDO do corpo (y soma o scrollTop do <form>): permite
// comparar campos medidos em momentos diferentes, com o corpo rolado pra outro lugar.
async function caixaNoCorpo(locator: Locator, nome: string): Promise<Caixa> {
  const c = await locator.first().evaluate((el) => {
    const form = document.querySelector("#processo-form")!;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.top - form.getBoundingClientRect().top + form.scrollTop, width: r.width, height: r.height };
  });
  expect(c.width, `${nome} sem caixa (oculto?)`).toBeGreaterThan(0);
  return c;
}
const campo = (page: Page, id: string): Locator => page.locator(`#${id}`);
const boxCampo = (page: Page, id: string): Promise<Caixa> => box(campo(page, id), id);

// Caixa da área visível do corpo: entre o cabeçalho (fixo) e o rodapé (fixo). O rodapé só existe abaixo de lg (com o
// Cancelar): então a base é o TOPO do rodapé; sem rodapé visível (lg+), a base é o fundo do próprio formulário.
async function areaDoCorpo(page: Page): Promise<{ topo: number; base: number }> {
  const fechar = await box(page.locator("#btn-close-processo-form"), "fechar");
  const cabecalho = await page.locator("#btn-close-processo-form").evaluate((el) => el.parentElement!.getBoundingClientRect().bottom);
  expect(fechar.y).toBeGreaterThanOrEqual(0);
  const cancelar = page.locator("#btn-cancel-processo");
  if (await cancelar.isVisible()) {
    // O rodapé tem 12px de respiro acima do botão (pt-3).
    const c = await box(cancelar, "cancelar");
    return { topo: cabecalho, base: c.y - 12 };
  }
  const form = await box(page.locator("#processo-form"), "formulário");
  return { topo: cabecalho, base: embaixo(form) };
}

async function abrirModal(page: Page, modo: Modo): Promise<void> {
  if (modo === "novo") {
    await page.getByRole("button", { name: "Novo processo" }).click();
  } else {
    // A busca (RUN) acha só este processo: o grupo abre sozinho (o processo, não). Na 2ª abertura (depois de fechar o
    // formulário) a barra continua aberta.
    if (!(await page.locator(`#processo-painel-${processoId}`).isVisible())) {
      if (!(await page.locator(`#processo-row-${processoId}`).isVisible())) {
        await page.locator("#processo-group-list button").filter({ hasText: "Alessandra" }).first().click();
      }
      await page.locator(`#btn-linha-processo-${processoId}`).click();
    }
    await page.locator("#btn-painel-editar").click();
  }
  await expect(page.locator("#processo-form")).toBeVisible();
}

async function irParaProcessos(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await login(page);
  await page.goto("/processos", { waitUntil: "networkidle" });
  await expect(page.locator("#tab-andamento")).toBeVisible();
  await page.locator("#processo-search").fill(RUN);
}

// Rola SÓ o corpo (o <form>) até o campo ficar no centro da área visível.
async function rolarParaCampo(page: Page, id: string): Promise<void> {
  await campo(page, id).evaluate((el) => el.scrollIntoView({ block: "center" }));
}

// Altura visível mínima/máxima de um campo dentro da área do corpo.
async function expectVisivelNoCorpo(page: Page, id: string): Promise<void> {
  await rolarParaCampo(page, id);
  const area = await areaDoCorpo(page);
  const b = await boxCampo(page, id);
  expect(b.y, `${id} abaixo do cabeçalho`).toBeGreaterThanOrEqual(area.topo - 1);
  expect(embaixo(b), `${id} acima do rodapé`).toBeLessThanOrEqual(area.base + 1);
}

test.describe("/processos abaixo de lg — formulário Novo/Editar processo", () => {
  test.describe.configure({ retries: 2 });

  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    if (!hasWriter) return;
    const page = await browser.newPage();
    try {
      await login(page);
      const res = await page.request.post("/api/processos", { data: EDITAR });
      expect(res.ok(), `POST /api/processos: ${res.status()}`).toBe(true);
      processoId = ((await res.json()) as { id: string }).id;
    } finally {
      await page.close();
    }
  });

  test.afterAll(async ({ browser }) => {
    if (!hasWriter) return;
    const page = await browser.newPage();
    try {
      await login(page);
      // Apaga tudo que casa com o RUN (mesmo se o beforeAll falhou no meio), via API.
      const todos = (await (await page.request.get("/api/processos")).json()) as { id: string; paciente: string }[];
      for (const p of todos.filter((x) => x.paciente.includes(RUN))) {
        const del = await page.request.delete(`/api/processos/${p.id}`);
        expect(del.ok(), `DELETE ${p.id}`).toBe(true);
      }
      const depois = (await (await page.request.get("/api/processos")).json()) as { paciente: string }[];
      expect(depois.filter((x) => x.paciente.includes(RUN))).toHaveLength(0);
    } finally {
      await page.close();
      processoId = null;
    }
  });

  for (const viewport of VIEWPORTS) {
    for (const modo of MODOS) {
      test.describe(`${viewport.name} — modo ${modo}`, () => {
        // Nenhum Salvar deste describe persiste nada: mutações em /api/processos
        // são respondidas aqui (mesmo no modo Editar) e registradas pra asserção.
        let mutacoes: { metodo: string; url: string; corpo: Record<string, unknown> }[] = [];

        test.beforeEach(async ({ page }) => {
          expect(processoId, "processo de teste não foi criado").not.toBeNull();
          mutacoes = [];
          await page.route(/\/api\/processos(\/[^/?]+)?(\?.*)?$/, async (route) => {
            const req = route.request();
            if (req.method() !== "POST" && req.method() !== "PATCH") return route.fallback();
            const corpo = req.postDataJSON() as Record<string, unknown>;
            mutacoes.push({ metodo: req.method(), url: new URL(req.url()).pathname, corpo });
            return route.fulfill({
              status: req.method() === "POST" ? 201 : 200,
              contentType: "application/json",
              body: JSON.stringify({ id: processoId ?? "proc_teste", ...EDITAR, ...corpo }),
            });
          });
          await irParaProcessos(page, viewport);
          await abrirModal(page, modo);
        });

        test("casco: tela cheia por cima do BottomNav, cabeçalho e rodapé fixos, sem overflow horizontal", async ({ page }) => {
          const { width: vw, height: vh } = viewport;
          const casco = await box(page.locator("#processo-form-modal-overlay > div"), "casco");
          expect(casco, "casco ocupa a viewport inteira").toMatchObject({ x: 0, y: 0, width: vw, height: vh });
          const estiloCasco = await page
            .locator("#processo-form-modal-overlay > div")
            .evaluate((el) => ({ position: getComputedStyle(el).position, raio: getComputedStyle(el).borderRadius }));
          expect(estiloCasco).toEqual({ position: "fixed", raio: "0px" });

          // BottomNav coberto: o elemento no ponto de toque de cada item é do modal.
          const nav = await box(page.locator("#bottom-nav"), "bottom-nav");
          for (const fx of [0.1, 0.35, 0.5, 0.65, 0.9]) {
            const dono = await page.evaluate(
              ([x, y]) => document.elementFromPoint(x, y)?.closest("#processo-form-modal-overlay") !== null,
              [nav.x + nav.width * fx, nav.y + nav.height / 2] as [number, number],
            );
            expect(dono, `ponto ${fx} da barra inferior pertence ao modal`).toBe(true);
          }

          // Cabeçalho: encostado no topo, com "FOLLOW-UP", título e fechar >= 44px.
          const fechar = await box(page.locator("#btn-close-processo-form"), "fechar");
          expect(fechar.width).toBeGreaterThanOrEqual(44);
          expect(fechar.height).toBeGreaterThanOrEqual(44);
          expect(direita(fechar), "fechar dentro da viewport").toBeLessThanOrEqual(vw);
          // O X tem o visual do X da barra lateral: quadrado de 44px com borda e raio 8, alinhado à margem de 16px do conteúdo.
          expect(fechar.width).toBeCloseTo(44, 0);
          expect(fechar.height).toBeCloseTo(44, 0);
          expect(
            await page.locator("#btn-close-processo-form").evaluate((el) => ({
              borda: getComputedStyle(el).borderTopWidth,
              raio: getComputedStyle(el).borderTopLeftRadius,
              margem: getComputedStyle(el).marginRight,
              titulo: el.getAttribute("title"),
              svg: el.querySelector("svg") !== null,
            })),
          ).toEqual({ borda: "1px", raio: "8px", margem: "0px", titulo: "Fechar", svg: true });
          await expect(page.locator("#btn-close-processo-form")).toHaveAccessibleName("Fechar");
          const cab = await page
            .locator("#btn-close-processo-form")
            .evaluate((el) => el.parentElement!.getBoundingClientRect().toJSON() as { top: number; bottom: number });
          expect(cab.top).toBe(0);
          await expect(page.locator("#processo-form-modal-overlay h2")).toHaveText(
            modo === "editar" ? "Editar processo" : "Novo processo",
          );

          // Botão principal no CABEÇALHO: à esquerda do X, sem sair do cabeçalho, >= 44px de altura, texto curto abaixo de sm
          // ("Salvar"/"Adicionar") e completo de sm em diante; o nome acessível é sempre o completo.
          const salvar = await box(page.locator("#btn-save-processo"), "salvar");
          expect(salvar.height, "altura do Salvar no cabeçalho").toBeGreaterThanOrEqual(44);
          expect(embaixo(salvar), "Salvar dentro do cabeçalho").toBeLessThanOrEqual(cab.bottom + 0.5);
          expect(salvar.y, "Salvar dentro do cabeçalho (topo)").toBeGreaterThanOrEqual(0);
          expect(direita(salvar), "Salvar à esquerda do X").toBeLessThanOrEqual(fechar.x + 0.5);
          expect(Math.abs(salvar.y + salvar.height / 2 - (fechar.y + fechar.height / 2)), "Salvar e X na mesma linha").toBeLessThanOrEqual(1);
          const nomeCompleto = modo === "editar" ? "Salvar alterações" : "+ Adicionar processo";
          const nomeCurto = modo === "editar" ? "Salvar" : "Adicionar";
          await expect(page.locator("#btn-save-processo")).toHaveAccessibleName(nomeCompleto);
          expect(await page.locator("#btn-save-processo").evaluate((el) => (el as HTMLElement).innerText.trim())).toBe(
            viewport.width >= 640 ? nomeCompleto : nomeCurto,
          );
          expect(await page.locator("#btn-save-processo").getAttribute("form")).toBe("processo-form");
          expect(await page.locator("#btn-save-processo").getAttribute("type")).toBe("submit");
          // O cabeçalho não passa da largura da tela e o título não é empurrado para fora: o botão, o título e o X cabem.
          const cabecalhoLargura = await page.locator("#btn-close-processo-form").evaluate((el) => {
            const c = el.parentElement!;
            return { scroll: c.scrollWidth, client: c.clientWidth };
          });
          expect(cabecalhoLargura.scroll, "cabeçalho sem rolagem horizontal").toBeLessThanOrEqual(cabecalhoLargura.client + 1);
          const titulo = await box(page.locator("#processo-form-modal-overlay h2"), "título");
          expect(direita(titulo), "título não invade o botão").toBeLessThanOrEqual(salvar.x + 0.5);

          // Rodapé (abaixo de lg): só o Cancelar, em largura total, >= 44px, colado na base (safe-area = 0 aqui). Não há
          // mais um segundo botão ali (o Salvar mora no cabeçalho).
          const cancelar = await box(page.locator("#btn-cancel-processo"), "cancelar");
          expect(cancelar.height, "altura do Cancelar").toBeGreaterThanOrEqual(44);
          expect(embaixo(cancelar), "Cancelar dentro da viewport").toBeLessThanOrEqual(vh);
          const utilCelular = Math.min(viewport.width, 720) - 2 * (viewport.width >= 720 ? 20 : 16);
          expect(cancelar.width, "Cancelar em largura total").toBeCloseTo(utilCelular, 0);
          expect(vh - embaixo(cancelar), "respiro abaixo do botão").toBeLessThanOrEqual(16);
          await expect(page.locator("#btn-save-processo")).toHaveCount(1);
          expect(await page.locator("#btn-cancel-processo").locator("xpath=..").locator("button").count(), "rodapé só com o Cancelar").toBe(1);

          // Cabeçalho e rodapé não se mexem quando o corpo rola até o fim; a página atrás não rola.
          const antes = { cancelar, salvar, fechar };
          const principalAntes = await page.evaluate(() => document.querySelector("#app-main-content")?.scrollTop ?? 0);
          await page.locator("#processo-form").evaluate((f) => { f.scrollTop = f.scrollHeight; });
          const depois = {
            cancelar: await box(page.locator("#btn-cancel-processo"), "cancelar"),
            salvar: await box(page.locator("#btn-save-processo"), "salvar"),
            fechar: await box(page.locator("#btn-close-processo-form"), "fechar"),
          };
          expect(depois).toEqual(antes);
          const rolagem = await page.evaluate(() => ({
            corpo: document.body.style.overflow,
            janela: window.scrollY,
            principal: document.querySelector("#app-main-content")?.scrollTop ?? 0,
          }));
          expect(rolagem).toEqual({ corpo: "hidden", janela: 0, principal: principalAntes });
          const form = await page
            .locator("#processo-form")
            .evaluate((f) => ({ overscroll: getComputedStyle(f).overscrollBehaviorY, overflowY: getComputedStyle(f).overflowY, h: f.scrollWidth > f.clientWidth + 1 }));
          expect(form).toEqual({ overscroll: "contain", overflowY: "auto", h: false });

          // Sem overflow horizontal (página e casco).
          expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
        });

        test("todos os campos existem e são alcançáveis rolando só o corpo", async ({ page }) => {
          const esperados = modo === "editar" ? CAMPOS_EDITAR : CAMPOS_NOVO;
          const presentes = await page
            .locator("#processo-form [id^='pf-']")
            // Botão do calendário dos campos de data (ano automático) é parte do campo, não um campo à parte.
            .evaluateAll((els) =>
              els.map((el) => el.id).filter((id) => !id.endsWith("-listbox") && !id.endsWith("-abrir-calendario")),
            );
          expect([...presentes].sort(), "conjunto exato de campos").toEqual([...esperados].sort());

          for (const id of esperados) await expectVisivelNoCorpo(page, id);

          // Pendências (modo Editar: 2 itens, sem id) e "+ Pendência".
          if (modo === "editar") {
            await expect(page.locator("#processo-form input:not([id])")).toHaveCount(2);
          }
          await rolarParaCampo(page, "btn-add-pendencia");
          const area = await areaDoCorpo(page);
          const add = await box(page.locator("#btn-add-pendencia"), "+ Pendência");
          expect(embaixo(add)).toBeLessThanOrEqual(area.base + 1);
        });

        test("altura >= 44px e fonte >= 16px em todos os campos; botões de remover/adicionar >= 44px", async ({ page }) => {
          const ids = modo === "editar" ? CAMPOS_EDITAR : CAMPOS_NOVO;
          for (const id of ids) {
            await rolarParaCampo(page, id);
            // Setas ▲/▼ do Nº Ordem: ícones dentro do campo (cada uma com metade da altura), sem texto — conferidas na
            // grade abaixo; a altura de 44px é do CONTÊINER do campo (o input ocupa a altura toda dele, sem a borda).
            if (id === "pf-numero-remessa-mais" || id === "pf-numero-remessa-menos") continue;
            // Datas digitáveis (ano automático): a caixa de 44px é o contêiner do <input> (que leva também os botões
            // limpar/calendário); texto antigo com anotação continua sendo o próprio botão.
            const b =
              id === "pf-numero-remessa"
                ? await box(campo(page, id).locator("xpath=.."), "contêiner do Nº Ordem")
                : (DATAS as readonly string[]).includes(id)
                  ? await box(
                      campo(page, id).locator("xpath=ancestor-or-self::*[@data-campo-digitavel or local-name()='button'][1]"),
                      `caixa de #${id}`,
                    )
                  : await boxCampo(page, id);
            expect(b.height, `altura de #${id}`).toBeGreaterThanOrEqual(44);
            const fonte = await campo(page, id).evaluate((el) => parseFloat(getComputedStyle(el.tagName === "BUTTON" ? el : el).fontSize));
            expect(fonte, `font-size de #${id}`).toBeGreaterThanOrEqual(16);
          }

          // Inputs de pendência (sem id) — só no modo Editar.
          for (const input of await page.locator("#processo-form input:not([id])").all()) {
            await input.evaluate((el) => el.scrollIntoView({ block: "center" }));
            expect((await box(input, "pendência")).height).toBeGreaterThanOrEqual(44);
            expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
          }

          // Remover (✕) e adicionar (+): todos >= 44x44; "+ Pendência" >= 44 e em largura total.
          const botoes = page.locator(
            "#processo-form button[title='Remover medicamento'], #processo-form button[title='Remover pendência'], #processo-form button[title='Adicionar medicamento']",
          );
          const n = await botoes.count();
          expect(n, "há botões de remover/adicionar").toBeGreaterThan(0);
          for (let i = 0; i < n; i++) {
            await botoes.nth(i).evaluate((el) => el.scrollIntoView({ block: "center" }));
            const b = await box(botoes.nth(i), `botão ${i}`);
            expect(b.height, `altura do botão ${i}`).toBeGreaterThanOrEqual(44);
            expect(b.width, `largura do botão ${i}`).toBeGreaterThanOrEqual(44);
          }
          await rolarParaCampo(page, "btn-add-pendencia");
          const add = await box(page.locator("#btn-add-pendencia"), "+ Pendência");
          const corpo = await box(page.locator("#pf-local-entrega"), "ref");
          expect(add.height).toBeGreaterThanOrEqual(44);
          expect(add.width, "+ Pendência em largura total").toBeGreaterThanOrEqual(corpo.width);
        });

        test("nenhum select/input com valor realista fica truncado", async ({ page }) => {
          // Cada select com TODAS as opções reais (inclui as longas: "Gabriela Santana",
          // "Na origem", "Desembaraço", "Beldimed - Bélgica", "Speciality - Índia",
          // "Courier Simples", "Andreza Faconi", "Marcelo Lima", "FARMAURORA"...).
          // O despachante/transportadora some com modal "Courier Simples" — por isso o
          // modal é o último a varrer, e volta pra uma opção que mantém despachante.
          const nomes = ["pf-compra", "pf-empresa", "pf-consultor", "pf-status", "pf-responsavel", "pf-status-pagamento", "pf-despachante", "pf-fornecedor", "pf-cia-aerea", "pf-modal"];
          for (const id of nomes) {
            await rolarParaCampo(page, id);
            await campo(page, id).click();
            const opcoes = await page.locator(`#${id}-listbox li`).allInnerTexts();
            await campo(page, id).click(); // fecha (Esc fecharia o modal inteiro — comportamento do BaseModal)
            for (const texto of opcoes) {
              await rolarParaCampo(page, id);
              await campo(page, id).click();
              await page.locator(`#${id}-listbox li`).filter({ hasText: new RegExp(`^${texto.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).click();
              await rolarParaCampo(page, id);
              const medida = await campo(page, id).locator("span.truncate").evaluate((s) => ({ cortado: s.scrollWidth > s.clientWidth + 0.5, texto: s.textContent?.trim() }));
              expect(medida.cortado, `#${id} = "${medida.texto}" truncado`).toBe(false);
            }
          }

          // Inputs com os valores reais.
          const valores: [string, string][] = [
            ["pf-paciente", "Samuel Correia de Medeiros"],
            ["pf-transp-nome", "Jadlog Logística"],
            ["pf-transp-cotacao", "COT-1"],
            ["pf-transp-valor", "1234.5"],
            ["pf-awb", "957-12345678"],
            ["pf-medicamento-nome-0", "Pembrolizumabe"],
            ["pf-medicamento-quantidade-0", "12 ampolas"], // ~14 caracteres cabem na Qtd.
            ["pf-local-entrega", "Rua das Flores 123, São Paulo"],
            ["pf-numero-processo", "25BR00001234567-8/2026"],
            // As 9 datas não são mais digitáveis (calendário próprio): não entram aqui. O texto antigo longo
            // delas é cortado com reticências dentro do botão (truncate), sem estourar o campo.
          ];
          // Com modal "Courier Simples" selecionado acima, a transportadora some: reabre.
          await rolarParaCampo(page, "pf-modal");
          await campo(page, "pf-modal").click();
          await page.locator("#pf-modal-listbox li", { hasText: "Air Cargo" }).click();
          for (const [id, valor] of valores) {
            await rolarParaCampo(page, id);
            await campo(page, id).fill(valor);
            const cortado = await campo(page, id).evaluate((el) => el.scrollWidth > el.clientWidth + 0.5);
            expect(cortado, `#${id} = "${valor}" truncado`).toBe(false);
          }
        });

        test("grades: colunas por faixa, campos longos em largura total, condicionais abaixo do select", async ({ page }) => {
          const tablet = viewport.width >= 640; // sm
          const b = async (id: string) => caixaNoCorpo(campo(page, id), id);
          const mesmaLinha = (a: Caixa, c: Caixa, nome: string) =>
            expect(Math.abs(a.y - c.y), `${nome} na mesma linha`).toBeLessThanOrEqual(1);
          const abaixoDe = (a: Caixa, ref: Caixa, nome: string) =>
            expect(a.y, `${nome} abaixo`).toBeGreaterThanOrEqual(embaixo(ref) - 1);
          const mesmaColuna = (a: Caixa, c: Caixa, nome: string) => {
            expect(Math.abs(a.x - c.x), `${nome} alinhado à esquerda`).toBeLessThanOrEqual(1);
            expect(Math.abs(a.width - c.width), `${nome} mesma largura`).toBeLessThanOrEqual(1);
          };

          // Largura útil do corpo (o conteúdo é uma coluna de até 720px, centralizada) e a de dentro de um fieldset
          // (borda 1+1 e padding 12+12).
          const util = Math.min(viewport.width, 720) - 2 * (viewport.width >= 720 ? 20 : 16);
          const interno = util - 2 - 24;
          const col2 = (util - 10) / 2;

          // Linha 1 (abaixo de lg): Paciente em linha inteira; Pasta | PO em 2 colunas, abaixo dele.
          // Linha 2: Nº Ordem (estreito, 5rem = 80px) na borda esquerda | Compra (8,5rem = 136px abaixo de lg) | Nº do processo.
          // De sm em diante os três na mesma linha (o Nº do processo com o resto dela); no celular o Nº do processo vai para a
          // linha de baixo, em largura total.
          // Ordem visual = ordem do DOM (sem order-*): Paciente → Pasta → PO → Nº Ordem → Compra → Nº do processo.
          // `remessa` é a caixa do CONTAINER do stepper (− campo +), que ocupa a coluna do grid; o input central é só o miolo.
          const larguraRemessa = 80;
          const larguraCompra = 136;
          const paciente = await b("pf-paciente");
          const pasta = await b("pf-pasta");
          const ordemPo = await b("pf-numero-po");
          const remessa = await caixaNoCorpo(campo(page, "pf-numero-remessa").locator("xpath=.."), "stepper do Nº Ordem");
          const compra = await b("pf-compra");
          const numero = await b("pf-numero-processo");
          expect(paciente.width, "Paciente em largura total da coluna").toBeCloseTo(util, 0);
          mesmaLinha(pasta, ordemPo, "Pasta | PO");
          expect(ordemPo.x).toBeGreaterThanOrEqual(direita(pasta));
          expect(pasta.width, "Pasta, meia coluna").toBeCloseTo(col2, 0);
          expect(ordemPo.width, "PO, meia coluna").toBeCloseTo(col2, 0);
          abaixoDe(pasta, paciente, "Pasta");
          abaixoDe(remessa, pasta, "Nº Ordem (abaixo de Pasta)");
          abaixoDe(remessa, ordemPo, "Nº Ordem (abaixo de PO)");
          expect(Math.abs(remessa.x - pasta.x), "Nº Ordem na borda esquerda").toBeLessThanOrEqual(1);
          expect(remessa.width, "Nº Ordem estreito").toBeCloseTo(larguraRemessa, 0);
          mesmaLinha(remessa, compra, "Nº Ordem | Compra");
          expect(compra.x, "Compra logo depois do Nº Ordem").toBeCloseTo(direita(remessa) + 10, 0);
          expect(compra.width, "Compra com a largura da trilha (não estica)").toBeCloseTo(larguraCompra, 0);
          expect(compra.height, "Compra com 44px, como o Nº Ordem").toBeCloseTo(remessa.height, 0);
          expect(
            await campo(page, "pf-compra").locator("span.truncate").evaluate((s) => s.scrollWidth > s.clientWidth + 0.5),
            "valor da Compra cortado",
          ).toBe(false);
          if (tablet) {
            mesmaLinha(compra, numero, "Compra | Nº do processo");
            expect(numero.x).toBeCloseTo(direita(compra) + 10, 0);
            expect(numero.width, "Nº do processo ocupa o resto da linha").toBeCloseTo(util - larguraRemessa - larguraCompra - 2 * 10, 0);
          } else {
            abaixoDe(numero, remessa, "Nº do processo (abaixo do Nº Ordem)");
            abaixoDe(numero, compra, "Nº do processo (abaixo da Compra)");
            expect(numero.x, "Nº do processo na borda esquerda").toBeCloseTo(paciente.x, 0);
            expect(numero.width, "Nº do processo em linha inteira").toBeCloseTo(util, 0);
          }
          expect(direita(numero), "Nº do processo vai até a borda útil").toBeCloseTo(paciente.x + util, 0);
          expect(direita(numero), "Nº do processo termina onde termina o PO").toBeCloseTo(direita(ordemPo), 0);
          // A Pasta comporta o MAIOR valor da máscara ("2026 - 234" = 10 caracteres, mono 16px = 96px) sem cortar.
          await campo(page, "pf-pasta").fill("2026234");
          expect(await campo(page, "pf-pasta").inputValue()).toBe("2026 - 234");
          expect(await campo(page, "pf-pasta").evaluate((el) => el.scrollWidth > el.clientWidth + 0.5), "Pasta cortada").toBe(false);
          // PO: a máscara PO26-10-0471 (12 caracteres, o máximo) cabe na coluna sem cortar (16px de fonte: ~115px de texto + 22
          // em colunas de pelo menos 166px); dígitos a mais são descartados e o campo NÃO cresce nem estoura a coluna.
          await campo(page, "pf-numero-po").fill("po26100471");
          expect(await campo(page, "pf-numero-po").inputValue()).toBe("PO26-10-0471");
          expect(await campo(page, "pf-numero-po").evaluate((el) => el.scrollWidth > el.clientWidth + 0.5), "PO cortado").toBe(false);
          await campo(page, "pf-numero-po").fill("PO26-10-0471999999");
          expect(await campo(page, "pf-numero-po").inputValue()).toBe("PO26-10-0471");
          const ordemPoCheio = await b("pf-numero-po");
          expect(ordemPoCheio.width, "PO mantém a largura da coluna").toBeCloseTo(col2, 0);
          expect(direita(ordemPoCheio), "PO dentro da coluna útil").toBeLessThanOrEqual(paciente.x + util + 0.5);

          // Stepper do Nº Ordem: UM campo com o número à esquerda e as setas ▲/▼ empilhadas à direita, DENTRO da borda.
          // Em 80px: 2px de borda + 32px de setas + 46px para o número (26px de texto: 2 dígitos). Setas na largura da coluna
          // (>= 31px) e cada uma com metade da altura do campo (~20,5px); sem overflow; o número não fica sob as setas.
          const mais = await b("pf-numero-remessa-mais");
          const menos = await b("pf-numero-remessa-menos");
          const miolo = await b("pf-numero-remessa");
          expect(miolo.x, "número dentro do campo").toBeGreaterThanOrEqual(remessa.x - 1);
          expect(direita(miolo), "número termina antes das setas").toBeLessThanOrEqual(mais.x + 1);
          expect(direita(mais), "setas dentro da borda").toBeLessThanOrEqual(direita(remessa) + 1);
          expect(Math.abs(direita(mais) - direita(remessa)), "setas coladas à direita do campo").toBeLessThanOrEqual(2);
          expect(Math.abs(mais.x - menos.x)).toBeLessThanOrEqual(1);
          expect(menos.y, "▼ abaixo de ▲").toBeGreaterThanOrEqual(embaixo(mais) - 1);
          expect(mais.width, "seta com a largura da coluna (>= 31px)").toBeGreaterThanOrEqual(31);
          expect(mais.height, "seta com metade da altura do campo (~20,5px)").toBeGreaterThanOrEqual(19.5);
          expect(menos.height).toBeGreaterThanOrEqual(19.5);
          expect(remessa.height, "campo de 44px").toBeGreaterThanOrEqual(44);
          expect(miolo.width, "espaço para o número").toBeGreaterThanOrEqual(44);
          expect(await campo(page, "pf-numero-remessa").evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
          // 2 dígitos cabem sem rolar (o texto vem do `fill`, que passa pelo filtro do campo).
          await campo(page, "pf-numero-remessa").fill("12");
          expect(
            await campo(page, "pf-numero-remessa").evaluate((el) => el.scrollWidth > el.clientWidth + 0.5),
            "Nº Ordem (2 dígitos) cortado",
          ).toBe(false);

          // Medicamentos e local de entrega (fieldset em largura total): Qtd. (10rem = 160px) | Medicamento (o resto da linha);
          // os botões "+" e ✕ na linha de baixo; sem campo de dosagem; o Local de entrega fecha o bloco, em largura total.
          const fsMed = await caixaNoCorpo(page.locator("#pf-medicamento-nome-0").locator("xpath=ancestor::fieldset"), "fieldset Medicamentos");
          expect(fsMed.width).toBeCloseTo(util, 0);
          abaixoDe(fsMed, numero, "Medicamentos e local de entrega");
          const mQtd = await b("pf-medicamento-quantidade-0");
          const mNome = await b("pf-medicamento-nome-0");
          await expect(campo(page, "pf-medicamento-dosagem-0")).toHaveCount(0);
          mesmaLinha(mQtd, mNome, "Qtd. | Medicamento");
          expect(mNome.x).toBeGreaterThan(direita(mQtd));
          expect(mQtd.width, "Qtd. estreita (10rem)").toBeCloseTo(160, 0);
          expect(mNome.width, "Medicamento ocupa o resto da linha").toBeCloseTo(interno - 160 - 8, 0);
          expect(direita(mNome), "Medicamento vai até a borda do bloco").toBeCloseTo(fsMed.x + 1 + 12 + interno, 0);
          const adicionar = page.locator("#processo-form button[title='Adicionar medicamento']");
          const mAdd = await caixaNoCorpo(adicionar, "adicionar medicamento");
          abaixoDe(mAdd, modo === "editar" ? await b("pf-medicamento-nome-1") : mNome, "Adicionar");
          expect(mAdd.width, "Adicionar medicamento em largura total do bloco (ou quase, ao lado do ✕)").toBeGreaterThanOrEqual(
            modo === "editar" ? interno - 44 - 8 - 2 : interno - 2,
          );
          const local = await b("pf-local-entrega");
          expect(local.width, "Local de entrega em largura total do bloco").toBeCloseTo(interno, 0);
          abaixoDe(local, mAdd, "Local de entrega");
          expect(embaixo(local), "Local de entrega dentro do bloco").toBeLessThanOrEqual(embaixo(fsMed) + 0.5);

          // Grade 2x2: Empresa | Responsável // Consultor | Fornecedor. Celular (< sm): 1 coluna, cada select em largura total,
          // empilhados na ordem de leitura. Tablet: 2 colunas iguais.
          const empresa = await b("pf-empresa");
          const resp = await b("pf-responsavel");
          const consultor = await b("pf-consultor");
          const forn = await b("pf-fornecedor");
          abaixoDe(empresa, fsMed, "Empresa (depois do bloco de medicamentos)");
          if (!tablet) {
            for (const [nome, c] of [["Empresa", empresa], ["Responsável", resp], ["Consultor", consultor], ["Fornecedor", forn]] as const) {
              expect(c.width, `${nome} em largura total`).toBeCloseTo(util, 0);
            }
            mesmaColuna(empresa, resp, "Empresa/Responsável");
            abaixoDe(resp, empresa, "Responsável");
            abaixoDe(consultor, resp, "Consultor");
            abaixoDe(forn, consultor, "Fornecedor");
          } else {
            mesmaLinha(empresa, resp, "Empresa | Responsável");
            mesmaLinha(consultor, forn, "Consultor | Fornecedor");
            expect(resp.x).toBeGreaterThan(direita(empresa));
            expect(forn.x).toBeGreaterThan(direita(consultor));
            abaixoDe(consultor, empresa, "Consultor");
            for (const [nome, c] of [["Empresa", empresa], ["Responsável", resp], ["Consultor", consultor], ["Fornecedor", forn]] as const) {
              expect(c.width, nome).toBeCloseTo(col2, 0);
            }
          }
          if (modo === "editar") {
            // "Qual fornecedor?": linha inteira logo abaixo da grade 2x2 (não dentro da célula do Fornecedor).
            const outro = await b("pf-fornecedor-outro");
            expect(outro.width, "Qual fornecedor? em largura total").toBeCloseTo(util, 0);
            abaixoDe(outro, forn, "Qual fornecedor?");
            expect(outro.x, "sem pular pro lado").toBeLessThanOrEqual(empresa.x + 1);
            expect(outro.y - embaixo(forn), "Qual fornecedor? logo abaixo da grade").toBeLessThanOrEqual(24);
          }

          // Status | Pagamento: celular, empilhados em largura total; tablet, 2 colunas iguais.
          const status = await b("pf-status");
          const pag = await b("pf-status-pagamento");
          abaixoDe(status, forn, "Status");
          if (modo === "editar") abaixoDe(status, await b("pf-fornecedor-outro"), "Status (abaixo de Qual fornecedor?)");
          if (!tablet) {
            expect(status.width, "Status em largura total").toBeCloseTo(util, 0);
            expect(pag.width, "Pagamento em largura total").toBeCloseTo(util, 0);
            abaixoDe(pag, status, "Pagamento");
          } else {
            mesmaLinha(status, pag, "Status | Pagamento");
            expect(pag.x).toBeGreaterThan(direita(status));
            expect(status.width).toBeCloseTo(col2, 0);
            expect(pag.width).toBeCloseTo(col2, 0);
          }
          expect(await page.locator("#pf-status-outro").count(), "Qual status? saiu do formulário").toBe(0);

          // Envio e desembaraço (fieldset), grade de 2 colunas iguais, com o Despachante DENTRO do bloco, depois do Nº AWB.
          // Celular: Envio em linha inteira do bloco, Cia. aérea | Nº AWB lado a lado e Despachante em linha inteira.
          // Tablet (sm+): Envio | Cia. aérea na 1ª linha e Nº AWB | Despachante na 2ª (sem Rastreio e sem buraco).
          const fsEnvio = await caixaNoCorpo(page.locator("#pf-modal").locator("xpath=ancestor::fieldset"), "fieldset Envio e desembaraço");
          expect(fsEnvio.width).toBeCloseTo(util, 0);
          abaixoDe(fsEnvio, status, "Envio e desembaraço");
          const modal = await b("pf-modal");
          const cia = await b("pf-cia-aerea");
          const awb = await b("pf-awb");
          const desp = await b("pf-despachante");
          mesmaLinha(cia, awb, "Cia | AWB");
          const colEnvio = (interno - 10) / 2;
          expect(await page.locator("#pf-despachante").evaluate((el) => el.closest("fieldset") !== null), "Despachante dentro do bloco").toBe(true);
          expect(direita(desp), "Despachante não passa da borda direita do bloco").toBeLessThanOrEqual(fsEnvio.x + 1 + 12 + interno + 0.5);
          expect(embaixo(desp), "Despachante dentro do bloco (base)").toBeLessThanOrEqual(embaixo(fsEnvio) + 0.5);
          if (!tablet) {
            // Cia | AWB lado a lado; AWB vai até a borda direita do bloco.
            expect(cia.width, "Cia e AWB com a mesma largura").toBeCloseTo(awb.width, 0);
            expect(direita(awb), "AWB vai até a borda direita do bloco").toBeCloseTo(fsEnvio.x + 1 + 12 + interno, 0);
            expect(modal.width, "Envio em largura total do bloco").toBeCloseTo(interno, 0);
            expect(cia.width).toBeCloseTo(colEnvio, 0);
            abaixoDe(cia, modal, "Cia. aérea");
            expect(desp.width, "Despachante em linha inteira do bloco").toBeCloseTo(interno, 0);
            abaixoDe(desp, awb, "Despachante (abaixo de Cia. | AWB)");
          } else {
            mesmaLinha(modal, cia, "Envio | Cia. aérea");
            mesmaLinha(awb, desp, "Nº AWB | Despachante");
            expect(cia.x).toBeGreaterThan(direita(modal));
            expect(desp.x).toBeGreaterThan(direita(awb));
            abaixoDe(awb, modal, "Nº AWB (2ª linha)");
            expect(Math.abs(awb.x - modal.x), "Nº AWB sob o Envio").toBeLessThanOrEqual(1);
            expect(Math.abs(desp.x - cia.x), "Despachante sob a Cia. aérea").toBeLessThanOrEqual(1);
            for (const [nome, c] of [["Envio", modal], ["Cia. aérea", cia], ["Nº AWB", awb], ["Despachante", desp]] as const) {
              expect(c.width, nome).toBeCloseTo(colEnvio, 0);
            }
            expect(direita(desp), "Despachante vai até a borda direita do bloco").toBeCloseTo(fsEnvio.x + 1 + 12 + interno, 0);
          }
          await expect(page.locator("#pf-rastreio")).toHaveCount(0);

          // Transportadora nacional: Nome em largura total do fieldset; Cotação | Valor lado a lado.
          const fieldset = await caixaNoCorpo(page.locator("#pf-transp-nome").locator("xpath=ancestor::fieldset"), "fieldset");
          const nome = await b("pf-transp-nome");
          const cot = await b("pf-transp-cotacao");
          const valor = await b("pf-transp-valor");
          abaixoDe(fieldset, fsEnvio, "Transportadora nacional (abaixo do bloco Envio e desembaraço)");
          mesmaLinha(cot, valor, "Cotação | Valor");
          for (const [id, c] of [["nome", nome], ["cotação", cot], ["valor", valor]] as const) {
            expect(c.x, `${id} dentro do fieldset (esq.)`).toBeGreaterThanOrEqual(fieldset.x);
            expect(direita(c), `${id} dentro do fieldset (dir.)`).toBeLessThanOrEqual(direita(fieldset) + 0.5);
          }
          if (!tablet) {
            expect(nome.width, "Nome ocupa as 2 colunas").toBeGreaterThan(cot.width * 1.9);
            abaixoDe(cot, nome, "Cotação");
          } else {
            mesmaLinha(nome, cot, "Nome | Cotação (3 colunas)");
          }

          // Datas: 2 colunas no celular (3 no tablet); "Suposta estimativa" (texto livre) em largura total no celular.
          const d1 = await b("pf-data-po");
          const d2 = await b("pf-data-embarque");
          const d3 = await b("pf-thread");
          const suposta = await b("pf-suposta-estimativa");
          abaixoDe(d1, fieldset, "Datas (abaixo da Transportadora)");
          mesmaLinha(d1, d2, "Compra | Embarque");
          // MS Anexado em e Prazo da ANVISA lado a lado, abaixo do Registro Lpco (2 e 3 colunas).
          const lpco = await b("pf-lpco");
          const ms = await b("pf-ms-anexado");
          const prazo = await b("pf-prazo-anvisa");
          mesmaLinha(ms, prazo, "MS Anexado em | Prazo da ANVISA");
          if (!tablet) abaixoDe(ms, lpco, "MS Anexado em (linha própria, abaixo do Lpco)");
          if (modo === "novo") {
            // Campo de data vazio (digitável, ano automático): texto-guia "DD/MM/AAAA".
            for (const id of DATAS) {
              await expect(campo(page, id), id).toHaveValue("");
              await expect(campo(page, id), id).toHaveAttribute("placeholder", "DD/MM/AAAA");
            }
          }
          if (!tablet) {
            abaixoDe(d3, d1, "Abertura thread (2 colunas)");
            const fs = await caixaNoCorpo(page.locator("#pf-data-po").locator("xpath=ancestor::fieldset"), "fieldset datas");
            expect(suposta.width, "Suposta estimativa ocupa as 2 colunas").toBeGreaterThan(d1.width * 1.9);
            expect(direita(suposta)).toBeLessThanOrEqual(direita(fs) + 0.5);
          } else {
            mesmaLinha(d2, d3, "Embarque | Abertura thread (3 colunas)");
          }

          // Pendências por último, depois das Datas.
          const pendencias = await caixaNoCorpo(page.locator("#btn-add-pendencia"), "+ Pendência");
          abaixoDe(pendencias, suposta, "Pendências (depois das Datas)");
          // Bloco Pendências com moldura, como os demais: fieldset em largura útil, botão "+ Pendência" em largura total do bloco
          // (abaixo de lg) e todas as linhas/botões dentro da borda do bloco.
          const fsPend = await caixaNoCorpo(page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset"), "fieldset Pendências");
          expect(fsPend.width).toBeCloseTo(util, 0);
          expect(pendencias.width, "+ Pendência em largura total do bloco").toBeCloseTo(interno, 0);
          expect(pendencias.x).toBeGreaterThanOrEqual(fsPend.x);
          expect(direita(pendencias)).toBeLessThanOrEqual(direita(fsPend) + 0.5);
          for (const caixaPend of await page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset").locator("input, button").all()) {
            const cp = await caixaNoCorpo(caixaPend, "controle de Pendências");
            expect(direita(cp), "controle dentro do bloco Pendências").toBeLessThanOrEqual(direita(fsPend) + 0.5);
          }
        });

        test("campo focado nunca fica atrás do rodapé fixo (scroll-padding do corpo)", async ({ page }) => {
          // Com o teclado virtual aberto o navegador rola o campo focado pra dentro da área
          // visível; o scroll-padding-bottom do corpo desconta o rodapé sticky nessa conta.
          const ids = ["pf-numero-processo", "pf-local-entrega", "pf-awb", "pf-data-po", "pf-suposta-estimativa"];
          for (const id of ids) {
            await page.locator("#processo-form").evaluate((f) => { f.scrollTop = 0; });
            await campo(page, id).focus();
            const area = await areaDoCorpo(page);
            const b = await boxCampo(page, id);
            expect(b.y, `#${id} abaixo do cabeçalho ao focar`).toBeGreaterThanOrEqual(area.topo - 1);
            expect(embaixo(b), `#${id} acima do rodapé ao focar`).toBeLessThanOrEqual(area.base + 1);
          }
          const padding = await page.locator("#processo-form").evaluate((f) => parseFloat(getComputedStyle(f).scrollPaddingBottom));
          expect(padding, "scroll-padding cobre o rodapé (>= 68px)").toBeGreaterThanOrEqual(68);
        });

        test("toda lista de AppSelect abre inteira dentro da viewport, acima do rodapé", async ({ page }) => {
          const { width: vw } = viewport;
          for (const id of SELECTS) {
            await rolarParaCampo(page, id);
            await campo(page, id).click();
            const lista = page.locator(`#${id}-listbox`);
            await expect(lista).toBeVisible();
            const l = await box(lista, `lista de ${id}`);
            const area = await areaDoCorpo(page);
            expect(l.x, `${id}: esquerda`).toBeGreaterThanOrEqual(0);
            expect(direita(l), `${id}: direita`).toBeLessThanOrEqual(vw);
            expect(l.y, `${id}: topo abaixo do cabeçalho`).toBeGreaterThanOrEqual(area.topo - 1);
            expect(embaixo(l), `${id}: base acima do rodapé`).toBeLessThanOrEqual(area.base + 1);
            // Opções com alvo de toque decente e nenhuma cortada na horizontal.
            const opcoes = await lista.locator("li").evaluateAll((lis) =>
              lis.map((li) => ({ h: li.getBoundingClientRect().height, cortada: li.scrollWidth > li.clientWidth + 0.5 })),
            );
            for (const o of opcoes) {
              expect(o.h, `${id}: altura da opção`).toBeGreaterThanOrEqual(40);
              expect(o.cortada, `${id}: opção cortada`).toBe(false);
            }
            // A opção atual está visível dentro da lista (rolagem interna).
            const marcada = lista.locator("li[aria-selected='true']");
            const lb = await box(lista, "lista");
            const mb = await box(marcada, "opção marcada");
            expect(mb.y).toBeGreaterThanOrEqual(lb.y - 1);
            expect(embaixo(mb)).toBeLessThanOrEqual(embaixo(lb) + 1);
            await campo(page, id).click(); // fecha
            await expect(lista).toHaveCount(0);
          }
        });

        test("bloco Documentos: só ao criar; botão tracejado de 48px, alvos de 44px, sem rolagem horizontal, alcançável acima do rodapé fixo", async ({ page }) => {
          const bloco = page.locator("#processo-anexos");
          if (modo === "editar") {
            await expect(bloco).toHaveCount(0);
            return;
          }
          await page.locator("#processo-form").evaluate((f) => { f.scrollTop = f.scrollHeight; });
          await expect(bloco).toBeVisible();
          await expect(page.locator("#processo-form fieldset")).toHaveCount(5); // o bloco não é um fieldset
          // Celular: o botão "Toque para escolher arquivos" (48px de altura), tracejado, em largura total do bloco.
          const zona = page.locator("#processo-anexos-escolher");
          await expect(zona).toContainText("Toque para escolher arquivos");
          const caixaZona = (await zona.boundingBox())!;
          expect(caixaZona.height).toBeGreaterThanOrEqual(47.5);
          expect(caixaZona.height).toBeLessThanOrEqual(48.5);
          expect(await zona.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("dashed");
          // Sem rolagem horizontal (formulário e página) e o bloco inteiro cabe na largura útil do corpo.
          expect(await page.locator("#processo-form").evaluate((f) => f.scrollWidth > f.clientWidth + 1)).toBe(false);
          expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
          const corpo = (await page.locator("#processo-form").boundingBox())!;
          const caixaBloco = (await bloco.boundingBox())!;
          expect(caixaBloco.x).toBeGreaterThanOrEqual(corpo.x - 0.5);
          expect(caixaBloco.x + caixaBloco.width).toBeLessThanOrEqual(corpo.x + corpo.width + 0.5);
          // Com arquivos: remover da lista e fechar o aviso são alvos de 44px.
          await page.locator("#processo-anexos-input").setInputFiles([
            { name: "Laudo.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(2048, 1) },
            { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.alloc(1024) },
          ]);
          for (const alvo of [page.locator("#processo-anexos-lista button").first(), page.locator("#processo-anexos-fechar-aviso")]) {
            await alvo.scrollIntoViewIfNeeded();
            const c = (await alvo.boundingBox())!;
            expect(c.width).toBeGreaterThanOrEqual(43.5);
            expect(c.height).toBeGreaterThanOrEqual(43.5);
          }
          expect(await page.locator("#processo-form").evaluate((f) => f.scrollWidth > f.clientWidth + 1)).toBe(false);
          // A zona continua acima do rodapé fixo (com o Cancelar) quando o corpo está rolado até o fim.
          await page.locator("#processo-form").evaluate((f) => { f.scrollTop = f.scrollHeight; });
          const rodape = (await page.locator("#btn-cancel-processo").boundingBox())!;
          const zonaFim = (await zona.boundingBox())!;
          expect(zonaFim.y + zonaFim.height).toBeLessThanOrEqual(rodape.y + 0.5);
        });

        test("Salvar: resposta atrasada + duplo clique/Enter = 1 requisição; botão desabilitado com a mesma largura; erro reabilita", async ({ page }) => {
          await verificarEnvioRepetido(page, modo);
        });

        test("Cancelar fecha sem persistir; Salvar chama o mesmo endpoint de hoje", async ({ page }) => {
          // Cancelar (mesmo com campo alterado) não faz nenhuma requisição de escrita.
          await campo(page, "pf-paciente").fill("Alteração que não deve ser salva");
          await page.locator("#btn-cancel-processo").click();
          await expect(page.locator("#processo-form")).toHaveCount(0);
          expect(mutacoes, "Cancelar não persiste").toHaveLength(0);

          await abrirModal(page, modo);
          // Salvar inválido (Novo vazio) só avisa — nenhuma requisição.
          if (modo === "novo") {
            await page.locator("#btn-save-processo").click();
            await expect(page.locator("#toast-notice")).toHaveText("Informe o nome do paciente.");
            expect(mutacoes).toHaveLength(0);
            await campo(page, "pf-paciente").fill("Samuel Correia de Medeiros");
            await campo(page, "pf-pasta").fill("2026234");
            await campo(page, "pf-consultor").click();
            await page.locator("#pf-consultor-listbox li", { hasText: "Alessandra" }).click();
          } else {
            await campo(page, "pf-awb").fill("ZZ999999999BR");
          }
          await page.locator("#btn-save-processo").click();
          await expect(page.locator("#processo-form")).toHaveCount(0);

          expect(mutacoes, "uma única escrita").toHaveLength(1);
          const m = mutacoes[0]!;
          if (modo === "novo") {
            expect(m.metodo).toBe("POST");
            expect(m.url).toBe("/api/processos");
            expect(m.corpo).toMatchObject({ paciente: "Samuel Correia de Medeiros", consultor: "Alessandra", compra: "importacao" });
          } else {
            expect(m.metodo).toBe("PATCH");
            expect(m.url).toBe(`/api/processos/${processoId}`);
            expect(m.corpo).toMatchObject({ numeroAwb: "ZZ999999999BR" });
            expect(m.corpo, "a Compra não mudou: não vai no PATCH").not.toHaveProperty("compra");
          }
        });
      });
    }
  }
});
