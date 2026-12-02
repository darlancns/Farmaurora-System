import { test, expect, type Locator, type Page } from "@playwright/test";
import { verificarEnvioRepetido } from "./_helpers/envioRepetido";
import { fixarVisaoLista } from "./_helpers/visaoProcessos";

// Formulário "Novo processo" / "Editar processo" em lg+ (>= 1024px): o refino mobile/tablet
// (tela cheia, rodapé fixo, campos de 44px/16px) não pode ter mexido em NADA aqui. Este spec
// trava os valores de hoje — dimensões e posição do modal, paddings, gaps, tamanhos de fonte,
// colunas de cada grade e a lista do AppSelect — com asserções explícitas (os números
// vieram do baseline capturado antes da mudança e conferido pixel a pixel com `cmp`).
//
// Cria 1 processo de teste via API (pro modo Editar) e SEMPRE o apaga no afterAll. Nada é salvo
// pelo formulário.
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido)
//   E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD (fallback — precisa de escrita em processos)

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

const RUN = String(Date.now()).slice(-9);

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
    { nome: "Nivolumabe", dosagem: "40mg", quantidade: "2 cx" },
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

const VIEWPORTS = [
  { name: "1280x800", width: 1280, height: 800 },
  { name: "1920x1080", width: 1920, height: 1080 },
];
const MODOS = ["novo", "editar"] as const;
type Modo = (typeof MODOS)[number];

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

// Caixa em coordenadas do conteúdo do <form> (independe da rolagem).
async function caixa(locator: Locator, nome: string): Promise<Caixa> {
  const c = await locator.first().evaluate((el) => {
    const form = document.querySelector("#processo-form")!;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.top - form.getBoundingClientRect().top + form.scrollTop, width: r.width, height: r.height };
  });
  expect(c.width, `${nome} sem caixa (oculto?)`).toBeGreaterThan(0);
  return c;
}

const estilo = (locator: Locator, props: string[]) =>
  locator.first().evaluate((el, ps) => {
    const cs = getComputedStyle(el);
    return Object.fromEntries(ps.map((p) => [p, cs.getPropertyValue(p)]));
  }, props);

async function abrirModal(page: Page, modo: Modo): Promise<void> {
  if (modo === "novo") {
    await page.locator("#btn-novo-processo").click();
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

test.describe("/processos em lg+ — formulário Novo/Editar processo (idêntico ao de antes)", () => {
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
        test.beforeEach(async ({ page }) => {
          expect(processoId, "processo de teste não foi criado").not.toBeNull();
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await login(page);
          await page.goto("/processos", { waitUntil: "networkidle" });
          await expect(page.locator("#tab-andamento")).toBeVisible();
          await page.locator("#processo-search").fill(RUN);
          await abrirModal(page, modo);
        });

        test("modal centralizado de 720px com cantos e borda de antes; cabeçalho, corpo e botão de salvar no lugar", async ({ page }) => {
          const modal = page.locator("#processo-form-modal-overlay > div");
          const m = (await modal.boundingBox())!;
          expect(m.width).toBe(720);
          expect(m.x).toBeCloseTo((viewport.width - 720) / 2, 0);
          expect(m.height).toBeLessThanOrEqual(viewport.height * 0.9 + 0.5);
          expect(m.y + m.height / 2, "centralizado na vertical").toBeCloseTo(viewport.height / 2, 0);
          expect(await estilo(modal, ["position", "border-top-width", "border-top-left-radius", "max-width", "max-height"])).toEqual({
            position: "static",
            "border-top-width": "1px",
            "border-top-left-radius": "10px",
            "max-width": "720px",
            "max-height": `${viewport.height * 0.9}px`,
          });
          await expect(page.locator("#bottom-nav")).toBeHidden();

          // Cabeçalho: padding 16px 20px; fechar quadrado de 36px com borda e raio 8 (o mesmo X da barra lateral do processo).
          const fechar = page.locator("#btn-close-processo-form");
          const cab = fechar.locator("xpath=..");
          expect(await estilo(cab, ["padding-top", "padding-left", "border-bottom-width"])).toEqual({
            "padding-top": "16px",
            "padding-left": "20px",
            "border-bottom-width": "1px",
          });
          expect(await estilo(fechar, ["display", "border-top-width", "border-top-left-radius", "margin-right"])).toEqual({
            display: "flex",
            "border-top-width": "1px",
            "border-top-left-radius": "8px",
            "margin-right": "0px",
          });
          const fb = (await fechar.boundingBox())!;
          expect(fb.width).toBeCloseTo(36, 0);
          expect(fb.height).toBeCloseTo(36, 0);
          // O ícone é um SVG de 16px (não mais o glifo ✕) e o botão continua com title e nome acessível.
          expect(await fechar.locator("svg").evaluate((el) => el.getBoundingClientRect().width)).toBeCloseTo(16, 0);
          expect(await fechar.getAttribute("title")).toBe("Fechar");
          await expect(fechar).toHaveAccessibleName("Fechar");

          // Corpo: o próprio <form> rola, com padding de 20px e gap de 14px.
          const form = page.locator("#processo-form");
          expect(
            await estilo(form, ["overflow-y", "padding-top", "padding-left", "padding-bottom", "row-gap", "overscroll-behavior-y", "scroll-padding-bottom"]),
          ).toEqual({
            "overflow-y": "auto",
            "padding-top": "20px",
            "padding-left": "20px",
            "padding-bottom": "20px",
            "row-gap": "14px",
            "overscroll-behavior-y": "auto",
            "scroll-padding-bottom": "auto",
          });

          // O botão principal está no CABEÇALHO, à esquerda do X, compacto (13px, sem altura mínima de 44px do mobile), na mesma
          // linha do X e com o texto completo. O rodapé "some" (contents): o Cancelar não existe visualmente e não sobra
          // nenhum botão (nem espaço vazio) no fim do corpo.
          const salvarBtn = page.locator("#btn-save-processo");
          expect(await salvarBtn.evaluate((el) => el.parentElement === document.querySelector("#btn-close-processo-form")!.parentElement)).toBe(true);
          const sb = (await salvarBtn.boundingBox())!;
          expect(sb.x + sb.width, "Salvar à esquerda do X").toBeLessThanOrEqual(fb.x + 0.5);
          expect(Math.abs(sb.y + sb.height / 2 - (fb.y + fb.height / 2)), "Salvar e X na mesma linha").toBeLessThanOrEqual(1);
          expect(sb.height, "Salvar com a altura do X (36px)").toBeCloseTo(36, 0);
          expect(Math.abs(sb.y - fb.y), "Salvar e X alinhados pelo topo").toBeLessThanOrEqual(1);
          expect(await salvarBtn.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe(modo === "editar" ? "Salvar alterações" : "+ Adicionar processo");
          await expect(salvarBtn).toHaveAccessibleName(modo === "editar" ? "Salvar alterações" : "+ Adicionar processo");
          expect(await estilo(salvarBtn, ["font-size", "min-height", "flex-shrink", "white-space"])).toEqual({
            "font-size": "13px",
            "min-height": "auto",
            "flex-shrink": "0",
            "white-space": "nowrap",
          });
          await expect(page.locator("#btn-cancel-processo")).toBeHidden();
          const rodape = page.locator("#btn-cancel-processo").locator("xpath=..");
          expect(await estilo(rodape, ["display"])).toEqual({ display: "contents" });
          await form.evaluate((f) => { f.scrollTop = f.scrollHeight; });
          const fm = (await form.boundingBox())!;
          // O último bloco: ao CRIAR é o "Documentos" (um <div>, logo depois de Pendências); ao EDITAR, o fieldset Pendências.
          const ultimo = modo === "novo" ? page.locator("#processo-anexos") : page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset");
          const ultimoBloco = (await ultimo.boundingBox())!;
          expect(Math.abs(ultimoBloco.y + ultimoBloco.height + 20 - (fm.y + fm.height)), "o último bloco fecha o corpo, só com o padding de 20px").toBeLessThanOrEqual(1);
          // Sem overflow horizontal.
          expect(await form.evaluate((f) => f.scrollWidth > f.clientWidth + 1)).toBe(false);
        });

        test("grades: colunas, larguras e tamanhos de fonte dos campos como antes", async ({ page }) => {
          // `pf-numero-remessa` é o stepper (número + setas ▲▼ DENTRO da mesma borda): a caixa medida é a do CONTÊINER
          // com a borda, que ocupa a coluna do grid inteira (o input é só a parte do número, à esquerda das setas).
          const b = (id: string) =>
            caixa(page.locator(id === "pf-numero-remessa" ? "#pf-numero-remessa >> xpath=.." : `#${id}`), id);
          const mesmaLinha = (a: Caixa, c: Caixa, nome: string) =>
            expect(Math.abs(a.y - c.y), `${nome} na mesma linha`).toBeLessThanOrEqual(1);
          const util = 720 - 2 - 40; // largura do modal - bordas - padding do corpo
          const col2 = (util - 10) / 2;
          // Linha 1: Paciente (flexível) | Pasta (7rem = 112px) | PO (8rem = 128px) com 2 espaços de 10px.
          const larguraPasta = 112;
          const larguraPo = 128; // a máscara "PO26-10-0471" (12 caracteres = 97px em mono 13,5px) + 22 de padding e borda = 119px; 9px de sobra, como a Pasta
          const larguraPaciente = util - larguraPasta - larguraPo - 2 * 10; // 418px
          // Linha 2: Nº Ordem (5rem = 80px) | Compra (8rem = 128px em lg+) | Nº do processo (TODO o resto da linha, sem teto:
          // 678 − 80 − 128 − 2×10 = 450px).
          const larguraRemessa = 80;
          const larguraCompra = 128;
          const larguraNumeroProcesso = util - larguraRemessa - larguraCompra - 2 * 10;
          // Dentro de um fieldset: borda 1+1 e padding 12+12.
          const interno = util - 2 - 24;
          const colEnvio = (interno - 10) / 2; // Envio e desembaraço: grade de 2 colunas iguais

          // Linha 1: Paciente | Pasta | PO, todos na mesma linha, nessa ordem.
          const paciente = await b("pf-paciente");
          const pasta = await b("pf-pasta");
          const ordemPo = await b("pf-numero-po");
          for (const [nome, c] of [["Pasta", pasta], ["PO", ordemPo]] as const) mesmaLinha(paciente, c, `Paciente | ${nome}`);
          expect(pasta.x).toBeGreaterThan(direita(paciente));
          expect(ordemPo.x).toBeGreaterThan(direita(pasta));
          expect(paciente.width, "Paciente").toBeCloseTo(larguraPaciente, 0);
          expect(pasta.width, "Pasta").toBeCloseTo(larguraPasta, 0);
          expect(ordemPo.width, "PO").toBeCloseTo(larguraPo, 0);
          expect(direita(ordemPo), "linha 1 ocupa a largura útil").toBeCloseTo(paciente.x + util, 0);
          // A Pasta comporta o MAIOR valor da máscara ("2026 - 234" = 10 caracteres, mono 13,5px) com o padding de sempre
          // (10px), sem cortar (o texto vem do `fill`, que passa pela máscara do campo).
          await page.locator("#pf-pasta").fill("2026234");
          expect(await page.locator("#pf-pasta").inputValue()).toBe("2026 - 234");
          expect(await page.locator("#pf-pasta").evaluate((el) => el.scrollWidth > el.clientWidth + 0.5), "Pasta cortada").toBe(false);

          // O PO é 1rem mais largo que a Pasta (8rem = 128px contra 7rem = 112px): comporta a máscara completa, PO26-10-0471
          // (12 caracteres = 97px + 22 = 119px), com a mesma sobra de 9px da Pasta, sem cortar. O texto vem do `fill`, que passa
          // pela máscara; dígitos a mais são descartados e o campo não muda de largura.
          expect(ordemPo.width, "PO 1rem mais largo que a Pasta").toBeCloseTo(pasta.width + 16, 0);
          await page.locator("#pf-numero-po").fill("po26100471");
          expect(await page.locator("#pf-numero-po").inputValue()).toBe("PO26-10-0471");
          expect(await page.locator("#pf-numero-po").evaluate((el) => el.scrollWidth > el.clientWidth + 0.5), "PO cortado").toBe(false);
          await page.locator("#pf-numero-po").fill("PO26-10-0471999999");
          expect(await page.locator("#pf-numero-po").inputValue()).toBe("PO26-10-0471");
          expect((await b("pf-numero-po")).width, "PO mantém a largura").toBeCloseTo(larguraPo, 0);

          // Linha 2: Nº Ordem (estreito) | Compra | Nº do processo, abaixo da linha 1. O Nº Ordem sai da linha 1.
          const remessa = await b("pf-numero-remessa");
          const compra = await b("pf-compra");
          const numeroProcesso = await b("pf-numero-processo");
          mesmaLinha(remessa, numeroProcesso, "Nº Ordem | Nº do processo");
          mesmaLinha(remessa, compra, "Nº Ordem | Compra");
          expect(compra.x, "Compra logo depois do Nº Ordem").toBeCloseTo(direita(remessa) + 10, 0);
          expect(compra.width, "Compra com a largura da trilha (não estica)").toBeCloseTo(larguraCompra, 0);
          expect(Math.abs(compra.height - paciente.height), "Compra com a altura de um campo de texto").toBeLessThanOrEqual(1);
          expect(
            await page.locator("#pf-compra span.truncate").evaluate((s) => s.scrollWidth > s.clientWidth + 0.5),
            "valor da Compra cortado",
          ).toBe(false);
          expect(numeroProcesso.x).toBeCloseTo(direita(compra) + 10, 0);
          expect(remessa.y).toBeGreaterThan(embaixo(paciente) - 1);
          expect(Math.abs(remessa.x - paciente.x), "Nº Ordem na borda esquerda").toBeLessThanOrEqual(1);
          expect(remessa.width, "Nº Ordem estreito").toBeCloseTo(larguraRemessa, 0);
          expect(numeroProcesso.x).toBeGreaterThan(direita(remessa));
          expect(numeroProcesso.width, "Nº do processo: todo o resto da linha (sem teto)").toBeCloseTo(larguraNumeroProcesso, 0);
          // O fim do Nº do processo coincide com o fim do PO (a mesma borda direita da linha 1) e com a borda útil.
          expect(direita(numeroProcesso), "Nº do processo termina onde termina o PO").toBeCloseTo(direita(ordemPo), 0);
          expect(direita(numeroProcesso), "Nº do processo vai até a borda útil").toBeCloseTo(paciente.x + util, 0);
          // 2 dígitos cabem sem rolar (o texto vem do `fill`, que passa pelo filtro do campo).
          await page.locator("#pf-numero-remessa").fill("12");
          expect(
            await page.locator("#pf-numero-remessa").evaluate((el) => el.scrollWidth > el.clientWidth + 0.5),
            "Nº Ordem (2 dígitos) cortado",
          ).toBe(false);

          // Grade 2x2: Empresa | Responsável // Consultor | Fornecedor, em 2 colunas iguais.
          const empresa = await b("pf-empresa");
          const resp = await b("pf-responsavel");
          const consultor = await b("pf-consultor");
          const forn = await b("pf-fornecedor");
          mesmaLinha(empresa, resp, "Empresa | Responsável");
          mesmaLinha(consultor, forn, "Consultor | Fornecedor");
          expect(resp.x).toBeGreaterThan(direita(empresa));
          expect(forn.x).toBeGreaterThan(direita(consultor));
          expect(consultor.y).toBeGreaterThan(embaixo(empresa) - 1);
          for (const [nome, c] of [["Empresa", empresa], ["Responsável", resp], ["Consultor", consultor], ["Fornecedor", forn]] as const) {
            expect(c.width, nome).toBeCloseTo(col2, 0);
          }

          // Status | Pagamento: 2 colunas iguais, abaixo da grade 2x2 (e do "Qual fornecedor?", se houver).
          const status = await b("pf-status");
          const pag = await b("pf-status-pagamento");
          mesmaLinha(status, pag, "Status | Pagamento");
          expect(pag.x).toBeGreaterThan(direita(status));
          expect(status.width).toBeCloseTo(col2, 0);
          expect(pag.width).toBeCloseTo(col2, 0);
          expect(status.y).toBeGreaterThan(embaixo(forn) - 1);

          // Envio e desembaraço (fieldset): Envio | Cia. aérea na 1ª linha e Nº AWB | Despachante na 2ª, em 2 colunas iguais
          // (sem Rastreio). O Despachante está DENTRO do bloco, depois do Nº AWB, e não passa da borda do bloco.
          const fsEnvio = await caixa(page.locator("#pf-modal").locator("xpath=ancestor::fieldset"), "fieldset Envio e desembaraço");
          expect(fsEnvio.width).toBeCloseTo(util, 0);
          expect(fsEnvio.y).toBeGreaterThan(embaixo(status) - 1);
          const modalEnvio = await b("pf-modal");
          const cia = await b("pf-cia-aerea");
          const awb = await b("pf-awb");
          const desp = await b("pf-despachante");
          mesmaLinha(modalEnvio, cia, "Envio | Cia. aérea");
          mesmaLinha(awb, desp, "Nº AWB | Despachante");
          expect(cia.x).toBeGreaterThan(direita(modalEnvio));
          expect(desp.x).toBeGreaterThan(direita(awb));
          expect(awb.y, "Nº AWB na 2ª linha").toBeGreaterThan(embaixo(modalEnvio) - 1);
          expect(Math.abs(awb.x - modalEnvio.x), "Nº AWB sob o Envio").toBeLessThanOrEqual(1);
          expect(Math.abs(desp.x - cia.x), "Despachante sob a Cia. aérea").toBeLessThanOrEqual(1);
          for (const [nome, c] of [["Envio", modalEnvio], ["Cia. aérea", cia], ["Nº AWB", awb], ["Despachante", desp]] as const) {
            expect(c.width, nome).toBeCloseTo(colEnvio, 0);
          }
          expect(direita(desp), "Despachante dentro do bloco").toBeLessThanOrEqual(direita(fsEnvio) + 0.5);
          expect(embaixo(desp), "Despachante dentro do bloco (base)").toBeLessThanOrEqual(embaixo(fsEnvio) + 0.5);
          expect(await page.locator("#pf-despachante").evaluate((el) => el.closest("fieldset") !== null)).toBe(true);
          await expect(page.locator("#pf-rastreio")).toHaveCount(0);

          // Pendências: fieldset com moldura em largura útil, controles dentro da borda (sem rolagem horizontal).
          const fsPend = await caixa(page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset"), "fieldset Pendências");
          expect(fsPend.width).toBeCloseTo(util, 0);
          expect(fsPend.y, "Pendências depois do bloco Envio e desembaraço").toBeGreaterThan(embaixo(fsEnvio) - 1);
          for (const c of await page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset").locator("input, button").all()) {
            const cb = await caixa(c, "controle de Pendências");
            expect(direita(cb), "controle dentro do bloco Pendências").toBeLessThanOrEqual(direita(fsPend) + 0.5);
          }

          // Transportadora nacional: Nome | Cotação | Valor em 3 colunas, abaixo do bloco Envio e desembaraço.
          const transp = await Promise.all(["pf-transp-nome", "pf-transp-cotacao", "pf-transp-valor"].map(b));
          mesmaLinha(transp[0]!, transp[1]!, "Nome | Cotação");
          mesmaLinha(transp[1]!, transp[2]!, "Cotação | Valor");
          expect(transp[1]!.x).toBeGreaterThan(direita(transp[0]!));
          expect(transp[2]!.x).toBeGreaterThan(direita(transp[1]!));
          expect(transp[0]!.y).toBeGreaterThan(embaixo(fsEnvio) - 1);

          // Stepper do Nº Ordem em lg+: UM campo (uma borda só) com o número à esquerda e, à direita DENTRO da borda, as
          // setas ▲ (em cima) e ▼ (embaixo) empilhadas, cada uma com metade da altura. O contêiner ocupa a coluna inteira e
          // tem a MESMA altura de um campo de texto (não aumenta a linha).
          const mais = await caixa(page.locator("#pf-numero-remessa-mais"), "▲");
          const menos = await caixa(page.locator("#pf-numero-remessa-menos"), "▼");
          const campoRemessa = await caixa(page.locator("#pf-numero-remessa"), "campo");
          expect(remessa.width, "o campo ocupa a coluna inteira (5rem)").toBeCloseTo(larguraRemessa, 0);
          expect(Math.abs(remessa.height - paciente.height), "mesma altura de um campo de texto").toBeLessThanOrEqual(1);
          // Tudo dentro da borda do contêiner.
          for (const [nome, c] of [["▲", mais], ["▼", menos], ["número", campoRemessa]] as const) {
            expect(c.x, `${nome} dentro (esquerda)`).toBeGreaterThanOrEqual(remessa.x - 1);
            expect(direita(c), `${nome} dentro (direita)`).toBeLessThanOrEqual(direita(remessa) + 1);
            expect(c.y, `${nome} dentro (topo)`).toBeGreaterThanOrEqual(remessa.y - 1);
            expect(embaixo(c), `${nome} dentro (base)`).toBeLessThanOrEqual(embaixo(remessa) + 1);
          }
          // Número à esquerda, setas à direita, sem o número ficar por baixo das setas.
          expect(direita(campoRemessa)).toBeLessThanOrEqual(mais.x + 1);
          // Setas empilhadas: mesma coluna (x e largura de 31–32px), ▲ acima de ▼, metade da altura cada.
          expect(Math.abs(mais.x - menos.x)).toBeLessThanOrEqual(1);
          expect(mais.width).toBeGreaterThanOrEqual(30);
          expect(mais.width).toBeLessThanOrEqual(32);
          expect(Math.abs(mais.width - menos.width)).toBeLessThanOrEqual(1);
          expect(menos.y).toBeGreaterThanOrEqual(embaixo(mais) - 1);
          expect(Math.abs(mais.height - menos.height)).toBeLessThanOrEqual(1.5);
          expect(mais.height, "cada seta ≈ metade da altura do campo").toBeCloseTo((remessa.height - 2) / 2, 0);
          // A borda é do contêiner: o input não tem borda própria.
          expect(await estilo(page.locator("#pf-numero-remessa"), ["border-top-width", "border-left-width"])).toEqual({
            "border-top-width": "0px",
            "border-left-width": "0px",
          });
          expect(await estilo(page.locator("#pf-numero-remessa >> xpath=.."), ["border-top-width", "border-top-left-radius"])).toEqual({
            "border-top-width": "1px",
            "border-top-left-radius": "6px",
          });

          // Condicional (só no modo Editar): largura total, abaixo da linha do select. "Qual fornecedor?" fica logo abaixo da
          // grade 2x2 (antes de Status | Pagamento). "Qual status?" saiu do formulário.
          if (modo === "editar") {
            expect(await page.locator("#pf-status-outro").count()).toBe(0);
            const fornOutro = await b("pf-fornecedor-outro");
            expect(fornOutro.width).toBeCloseTo(util, 0);
            expect(fornOutro.x, "sem pular pro lado").toBeLessThanOrEqual(empresa.x + 1);
            expect(fornOutro.y).toBeGreaterThan(embaixo(forn) - 1);
            expect(fornOutro.y).toBeLessThan((await b("pf-status")).y);
            // Nenhuma célula da grade 2x2 se mexeu por causa do condicional (a posição vem do mesmo `b`, já com ele aberto).
            expect(forn.y).toBeCloseTo(consultor.y, 0);
          }

          // Transportadora nacional: fieldset de 3 colunas dentro do padding de 12px.
          const fieldset = await caixa(page.locator("#pf-transp-nome").locator("xpath=ancestor::fieldset"), "fieldset");
          expect(fieldset.width).toBeCloseTo(util, 0);

          // Medicamento: Qtd. (8,5rem = 136px) | Medicamento (o resto) | ações, tudo na mesma linha. Sem campo de dosagem.
          const mQtd = await b("pf-medicamento-quantidade-0");
          const mNome = await b("pf-medicamento-nome-0");
          mesmaLinha(mQtd, mNome, "Qtd. | Medicamento");
          expect(mNome.x).toBeGreaterThan(direita(mQtd));
          expect(mQtd.width, "Qtd. estreita (8,5rem)").toBeCloseTo(8.5 * 16, 0);
          expect(mNome.width, "Medicamento ocupa o resto da linha").toBeGreaterThan(mQtd.width * 2);
          await expect(page.locator("#pf-medicamento-dosagem-0")).toHaveCount(0);
          const botaoAdd = await caixa(page.locator(`#processo-form button[title='Adicionar medicamento']`), "adicionar");
          // Os botões só existem a partir do 2º item (✕) e no último (+): o "+" fica à direita do Medicamento, alinhado pela base.
          const mQtdUltimo = modo === "editar" ? await b("pf-medicamento-quantidade-1") : mQtd;
          const mNomeUltimo = modo === "editar" ? await b("pf-medicamento-nome-1") : mNome;
          mesmaLinha(mQtdUltimo, mNomeUltimo, "Qtd. | Medicamento (último item)");
          expect(Math.abs(embaixo(mNomeUltimo) - embaixo(botaoAdd)), "Medicamento | + alinhados pela base (items-end)").toBeLessThanOrEqual(1);
          expect(botaoAdd.x).toBeGreaterThanOrEqual(direita(mNomeUltimo));
          expect(botaoAdd.width, "+ continua um botão pequeno").toBeLessThan(44);
          if (modo === "editar") {
            // Ordem dos botões (como sempre foi): ✕ (remover) e depois "+", na mesma linha.
            const remover = await caixa(page.locator(`#processo-form button[title='Remover medicamento']`), "remover");
            expect(botaoAdd.x).toBeGreaterThanOrEqual(direita(remover) - 1);
            expect(Math.abs(embaixo(remover) - embaixo(botaoAdd)), "✕ e + na mesma linha").toBeLessThanOrEqual(1);
          }

          // Datas: 4 colunas. Linha 1: Compra..Chegada; linha 2: Radar, Duimp, Lpco; linha 3: MS Anexado em, Prazo da
          // ANVISA, Previsão e Suposta estimativa (o MS começa a linha, para ficar lado a lado com o Prazo).
          const datas = await Promise.all(
            ["pf-data-po", "pf-data-embarque", "pf-thread", "pf-chegada", "pf-radar", "pf-duimp", "pf-lpco", "pf-ms-anexado", "pf-prazo-anvisa", "pf-previsao", "pf-suposta-estimativa"].map(b),
          );
          if (modo === "novo") {
            // Campo de data vazio (digitável, ano automático): texto-guia "DD/MM/AAAA".
            for (const id of ["pf-data-po", "pf-data-embarque", "pf-thread", "pf-chegada", "pf-radar", "pf-duimp", "pf-lpco", "pf-ms-anexado", "pf-prazo-anvisa", "pf-previsao", "pf-suposta-estimativa"]) {
              await expect(page.locator(`#${id}`), id).toHaveValue("");
              await expect(page.locator(`#${id}`), id).toHaveAttribute("placeholder", "DD/MM/AAAA");
            }
          }
          for (const i of [1, 2, 3]) mesmaLinha(datas[0]!, datas[i]!, `data ${i}`);
          for (const i of [5, 6]) mesmaLinha(datas[4]!, datas[i]!, `data ${i}`);
          for (const i of [8, 9, 10]) mesmaLinha(datas[7]!, datas[i]!, `data ${i}`);
          expect(datas[4]!.y).toBeGreaterThan(embaixo(datas[0]!) - 1);
          expect(datas[7]!.y).toBeGreaterThan(embaixo(datas[4]!) - 1);
          expect(datas[7]!.x, "MS Anexado em começa a linha").toBeCloseTo(datas[0]!.x, 0);
          expect(datas[10]!.width).toBeCloseTo(datas[0]!.width, 0);

          // Medicamentos e local de entrega: o fieldset vem logo depois da linha 1 e o Local de entrega fecha o bloco,
          // em largura total dentro dele.
          const fsMed = await caixa(page.locator("#pf-medicamento-nome-0").locator("xpath=ancestor::fieldset"), "fieldset Medicamentos");
          expect(fsMed.width).toBeCloseTo(util, 0);
          expect(fsMed.y).toBeGreaterThan(embaixo(remessa) - 1);
          expect(embaixo(fsMed)).toBeLessThanOrEqual(empresa.y);
          const local = await b("pf-local-entrega");
          expect(local.width, "Local de entrega em largura total do bloco").toBeCloseTo(interno, 0);
          expect(local.y).toBeGreaterThan(embaixo(mNome) - 1);
          expect(embaixo(local)).toBeLessThanOrEqual(embaixo(fsMed));
          // Datas vêm depois de tudo isso, e as Pendências por último.
          const fsDatas = await caixa(page.locator("#pf-data-po").locator("xpath=ancestor::fieldset"), "fieldset Datas");
          expect(fsDatas.y).toBeGreaterThan(embaixo(transp[0]!) - 1);

          // Fontes e alturas de lg (13.5 / 13 / 12.5; sem min-height; labels de 10.5px).
          const fontes: Record<string, string> = {
            "pf-paciente": "13.5px",
            "pf-pasta": "13.5px",
            "pf-numero-remessa": "13.5px", // o número usa a mesma fonte e o mesmo padding dos demais campos
            "pf-compra": "13.5px",
            "pf-empresa": "13.5px",
            "pf-awb": "13.5px",
            "pf-medicamento-nome-0": "13px",
            "pf-data-po": "12.5px",
            "pf-suposta-estimativa": "12.5px",
            "pf-numero-processo": "13.5px",
          };
          for (const [id, fonte] of Object.entries(fontes)) {
            // Data digitável: o padding lateral e a altura mínima são da caixa; o vertical, do <input> dentro dela.
            const digitavel = await page.locator(`#${id}`).evaluate((el) => el.tagName === "INPUT" && !!el.closest("[data-campo-digitavel]"));
            if (digitavel) {
              const caixaData = page.locator(`#${id}`).locator("xpath=..");
              expect(await estilo(page.locator(`#${id}`), ["font-size", "padding-top"]), id).toEqual({ "font-size": fonte, "padding-top": "8px" });
              const ec = await estilo(caixaData, ["min-height", "padding-left"]);
              expect(ec, id).toEqual({ "min-height": expect.stringMatching(/^(auto|0px)$/), "padding-left": "10px" });
              continue;
            }
            const e = await estilo(page.locator(`#${id}`), ["font-size", "min-height", "padding-top", "padding-left"]);
            expect(e, id).toEqual({ "font-size": fonte, "min-height": expect.stringMatching(/^(auto|0px)$/), "padding-top": "8px", "padding-left": "10px" });
          }
          expect(await estilo(page.locator("label[for='pf-paciente']"), ["font-size", "margin-bottom"])).toEqual({ "font-size": "10.5px", "margin-bottom": "6px" });
          // Altura de um campo de texto de antes: padding 8+8, borda 1+1 e a linha da fonte (sem piso de 44px).
          expect((await b("pf-paciente")).height).toBeLessThan(44);
          expect((await b("pf-paciente")).height).toBeGreaterThan(30);
        });

        test("Salvar: resposta atrasada + duplo clique/Enter = 1 requisição; botão desabilitado com a mesma largura; erro reabilita", async ({ page }) => {
          // Nada é persistido: POST/PATCH de /api/processos são respondidos aqui (o 1º envio, atrasado e com 500, é do helper).
          await page.route(/\/api\/processos(\/[^/?]+)?(\?.*)?$/, (route) => {
            const metodo = route.request().method();
            if (metodo !== "POST" && metodo !== "PATCH") return route.fallback();
            return route.fulfill({
              status: metodo === "POST" ? 201 : 200,
              contentType: "application/json",
              body: JSON.stringify({ id: processoId ?? "proc_teste", ...EDITAR, ...(route.request().postDataJSON() as object) }),
            });
          });
          await verificarEnvioRepetido(page, modo);
        });

        test("bloco Documentos: só ao criar, um <div> logo depois de Pendências, sem fieldset novo, na largura dos outros blocos", async ({ page }) => {
          const bloco = page.locator("#processo-anexos");
          if (modo === "editar") {
            await expect(bloco).toHaveCount(0);
            await expect(page.locator("#processo-anexos-input")).toHaveCount(0);
            return;
          }
          await expect(bloco).toBeVisible();
          expect(await bloco.evaluate((el) => ({ tag: el.tagName, dentroDeFieldset: el.closest("fieldset") !== null, irmaoAnterior: el.previousElementSibling?.tagName }))).toEqual({
            tag: "DIV",
            dentroDeFieldset: false,
            irmaoAnterior: "FIELDSET",
          });
          await expect(page.locator("#processo-anexos").locator("xpath=preceding-sibling::fieldset[1]").locator("legend")).toHaveText("Pendências");
          // Continuam os 5 fieldsets de sempre (o bloco não é um fieldset) e nenhuma classe order-* no bloco.
          await expect(page.locator("#processo-form fieldset")).toHaveCount(5);
          expect(await bloco.evaluate((el) => [el, ...el.querySelectorAll("*")].some((e) => /(^|\s)order-/.test(e.getAttribute("class") ?? "")))).toBe(false);
          // Mesma largura útil do fieldset Pendências (e sem rolagem horizontal).
          const pend = (await page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset").boundingBox())!;
          const blocoCaixa = (await bloco.boundingBox())!;
          expect(Math.abs(blocoCaixa.width - pend.width)).toBeLessThanOrEqual(1);
          expect(await page.locator("#processo-form").evaluate((f) => f.scrollWidth > f.clientWidth + 1)).toBe(false);
          // No desktop: zona tracejada com o texto de arrastar (o texto do celular fica escondido).
          const zona = page.locator("#processo-anexos-escolher");
          await expect(zona).toContainText("Arraste arquivos aqui ou escolha");
          expect(await zona.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("dashed");
          // A frase de limites e a palavra "Opcional" saíram da tela: a frase fica só para leitor de tela (caixa de 1px).
          await expect(page.locator("#processo-anexos-ajuda")).toHaveText("Até 10 arquivos por vez, 25 MB cada. Programas (.exe, .msi…) não são aceitos.");
          expect((await page.locator("#processo-anexos-ajuda").boundingBox())!.width).toBeLessThanOrEqual(1);
          await expect(page.locator("#processo-anexos-opcional")).toHaveCount(0);
          await expect(bloco).not.toContainText("Opcional");
          // O título assenta sobre a borda de cima como a legenda de Pendências (mesmo x; a caixa do bloco desce 7,75px por causa da borda).
          const legenda = (await page.locator("#btn-add-pendencia").locator("xpath=ancestor::fieldset//legend").boundingBox())!;
          const titulo = (await page.locator("#processo-anexos-titulo").boundingBox())!;
          expect(Math.abs(titulo.x - blocoCaixa.x - (legenda.x - pend.x))).toBeLessThanOrEqual(1);
          expect(Math.abs(titulo.y - (blocoCaixa.y - 7.75) - (legenda.y - pend.y))).toBeLessThanOrEqual(1);
        });

        test("Documentos: escolher e soltar arquivos monta a lista (recusa na hora) e NÃO escreve nada no servidor", async ({ page }) => {
          test.skip(modo === "editar", "o bloco só existe ao criar");
          const escritas: string[] = [];
          page.on("request", (req) => {
            if (req.method() !== "GET" && /\/api\//.test(req.url())) escritas.push(`${req.method()} ${new URL(req.url()).pathname}`);
          });
          await page.locator("#processo-anexos-input").setInputFiles([
            { name: "Relatório de Ação.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(2048, 1) },
            { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.alloc(1024) },
          ]);
          await expect(page.locator("#processo-anexos-lista [data-testid='processo-anexo']")).toHaveCount(1);
          await expect(page.locator("#processo-anexos-lista")).toContainText("Relatório de Ação.pdf");
          await expect(page.locator("#processo-anexos-lista")).toContainText("2 KB · enviado ao salvar");
          await expect(page.locator("#processo-anexos-total")).toHaveText("1 arquivo · 2 KB");
          await expect(page.locator("#processo-anexos-aviso-recusa")).toContainText("setup.exe — programas não são aceitos.");
          // Arrastando por cima do bloco: "Solte para anexar".
          await page.evaluate(() => {
            const dt = new DataTransfer();
            dt.items.add(new File(["x"], "a.pdf", { type: "application/pdf" }));
            document.querySelector("#processo-anexos")!.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
          });
          await expect(page.locator("#processo-anexos-escolher")).toContainText("Solte para anexar");
          // Remover da lista.
          await page.locator("#processo-anexos-lista button").first().click();
          await expect(page.locator("#processo-anexos-lista")).toHaveCount(0);
          expect(escritas, "escolher arquivos não escreve nada").toEqual([]);
        });

        test("Documentos: soltar um arquivo no fundo escuro do modal não abre o arquivo no navegador", async ({ page }) => {
          test.skip(modo === "editar", "o bloco só existe ao criar");
          const urlAntes = page.url();
          const prevenido = await page.evaluate(() => {
            const dt = new DataTransfer();
            dt.items.add(new File(["x"], "a.pdf", { type: "application/pdf" }));
            const e = new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true });
            document.querySelector("#processo-form-modal-overlay")!.dispatchEvent(e);
            return e.defaultPrevented;
          });
          expect(prevenido).toBe(true);
          expect(page.url()).toBe(urlAntes);
          await expect(page.locator("#processo-form")).toBeVisible();
          await expect(page.locator("#processo-anexos-lista")).toHaveCount(0);
        });

        test("lista do AppSelect: absoluta logo abaixo do campo, w-max, até 224px, como antes", async ({ page }) => {
          // pf-despachante é a célula da coluna da direita do bloco Envio e desembaraço: a lista aberta (w-max, até 320px)
          // não pode gerar rolagem horizontal no formulário nem passar da borda direita do modal.
          for (const id of ["pf-compra", "pf-empresa", "pf-consultor", "pf-modal", "pf-cia-aerea", "pf-despachante"]) {
            await page.locator(`#${id}`).evaluate((el) => el.scrollIntoView({ block: "center" }));
            await page.locator(`#${id}`).click();
            const lista = page.locator(`#${id}-listbox`);
            await expect(lista).toBeVisible();
            const e = await estilo(lista, ["position", "margin-top", "max-height", "min-width", "max-width", "right", "bottom"]);
            expect(e.position).toBe("absolute");
            expect(e["margin-top"]).toBe("4px");
            expect(e["max-height"]).toBe("224px");
            const campo = (await page.locator(`#${id}`).boundingBox())!;
            const l = (await lista.boundingBox())!;
            expect(l.x, `${id}: alinhada à esquerda do campo`).toBeCloseTo(campo.x, 0);
            expect(l.y, `${id}: 4px abaixo do campo`).toBeCloseTo(embaixo(campo) + 4, 0);
            expect(l.width).toBeGreaterThanOrEqual(campo.width - 0.5);
            expect(l.width).toBeLessThanOrEqual(320 + 0.5); // max-w-[min(20rem,90vw)]
            const formulario = (await page.locator("#processo-form").boundingBox())!;
            expect(direita(l), `${id}: lista dentro do formulário (sem estourar à direita)`).toBeLessThanOrEqual(direita(formulario) + 0.5);
            expect(
              await page.locator("#processo-form").evaluate((f) => f.scrollWidth > f.clientWidth + 1),
              `${id}: rolagem horizontal com a lista aberta`,
            ).toBe(false);
            const alturaOpcao = await lista.locator("li").first().evaluate((li) => li.getBoundingClientRect().height);
            expect(alturaOpcao, `${id}: opção compacta (não vira alvo de 44px)`).toBeLessThan(40);
            await page.locator(`#${id}`).click(); // fecha (Esc fecharia o modal inteiro — comportamento do BaseModal)
            await expect(lista).toHaveCount(0);
          }
        });
      });
    }
  }
});
