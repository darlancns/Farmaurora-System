import { test, expect, type Page } from "@playwright/test";
import { fixarVisaoLista } from "./_helpers/visaoProcessos";
import { fecharBarra } from "./_helpers/barraProcesso";

// Card de processo (ProcessoRow) de /processos abaixo de lg e a barra do processo que ele abre em tela cheia
// (mobile e tablet). Cria 3 processos de teste via API (um normal, um com dados
// adversariais — nome, transportadora, medicamento, nº de processo e
// textos longos —, e um sem nenhum dado opcional) e SEMPRE apaga no afterAll, também via
// API. A página é filtrada pela busca com o RUN deste spec, então só os processos de
// teste aparecem e o resultado não depende dos dados reais da conta.
//
// As asserções são sobre posição, flexDirection e estilo computado (não só "sem overflow").
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (preferido)
//   E2E_OPERACIONAL_EMAIL / E2E_OPERACIONAL_PASSWORD (fallback — precisa de escrita em
//   processos: é o que cria e apaga os dados de teste)

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

// Só dígitos: a busca normaliza o texto e o nome passa por capitalização no form (não aqui,
// que é API), então o RUN casa por substring.
const RUN = String(Date.now()).slice(-9);

const ACCENT_DARK_RGB = "rgb(11, 57, 86)"; // --color-accent-dark
const INK_SOFT_RGB = "rgb(76, 96, 105)"; // --color-ink-soft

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
  medicamentos: [
    { nome: "Pembrolizumabe", dosagem: "100mg", quantidade: "4 cx" },
    { nome: "Nivolumabe", dosagem: "40mg", quantidade: "2 cx" },
  ],
  status: "em_transito",
  datas: {
    dataCompraPO: "05/08",
    dataEmbarque: "12/08",
    aberturaThread: "06/08",
    dataChegadaBrasil: "20/08",
    registroRadar: "21/08",
    registroDuimp: "22/08",
    registroLpco: "23/08",
    // As duas datas completas (colunas `date`): o robusto tem TODAS as 11 datas preenchidas.
    msAnexadoEm: "2026-08-24",
    prazoAnvisa: "2026-09-10",
    previsaoEntrega: "28/08",
    supostaEstimativa: "Entre 28/08 e 02/09",
  },
  localEntrega: "Rua das Flores 123, São Paulo",
  numeroProcesso: "25BR00001234567-8/2026",
  pendencias: ["Aguardando licença de importação"],
  atualizacoes: [
    { data: "31/08", texto: "Carga embarcada no aeroporto de origem." },
    { data: "02/09", texto: "Chegou ao Brasil, aguardando liberação alfandegária para seguir ao destino final." },
  ],
};

const ADVERSARIAL = {
  paciente: `Maria Aparecida Conceição de Albuquerque Montenegro Vasconcelos ${RUN}`,
  numeroRemessa: 12,
  pasta: "2026 - 1234",
  empresa: "MAINZFARMA",
  consultor: "Bolívar",
  responsavelOperacional: "Responsável Operacional com Nome Muito Longo da Silva Albuquerque",
  despachante: "Marcelo Lima",
  fornecedor: "Speciality - Índia",
  transportadoraNacional: {
    nome: "Transportadora Rápido Nordeste Logística Integrada e Armazenagem Ltda",
    valor: 98765.43,
  },
  modalEnvio: "Courier Formal",
  // Cia. aérea agora é seleção dependente do modal (o POST recusa texto livre): "FedEx" vale para Courier Formal.
  companhiaAerea: "FedEx",
  numeroAwb: "157-98765432109",
  medicamentos: [
    { nome: "Pembrolizumabe com excipiente estendido para teste de truncamento", dosagem: "100mg/4mL", quantidade: "10 cx" },
    { nome: "Ipilimumabe", dosagem: "50mg", quantidade: "1 cx" },
  ],
  status: "desembaraco",
  datas: { previsaoEntrega: "30/09", supostaEstimativa: "Sem estimativa confiável até a liberação alfandegária" },
  localEntrega: "Avenida Governador Agamenon Magalhães, 1500, Boa Viagem, Recife - PE",
  numeroProcesso: "25BR00009876543-2/2026-ADM/0001.2345.6789",
  pendencias: [],
  atualizacoes: [
    {
      data: "10/09",
      texto: "Atualização com um texto bem longo para validar a quebra de linha normal na linha do tempo vertical do detalhe.",
    },
  ],
};

const VAZIO = {
  paciente: `Joao Sem Dados ${RUN}`,
  pasta: "2026 - 9",
  empresa: "FARMAURORA",
  consultor: "Dani",
  status: "elaboracao_fornecedores",
  medicamentos: [],
  datas: {},
  pendencias: [],
  atualizacoes: [],
};

const VIEWPORTS = [
  { name: "375x667", width: 375, height: 667 },
  { name: "390x844", width: 390, height: 844 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "820x1180", width: 820, height: 1180 },
  { name: "1023x768 (último pixel antes de lg)", width: 1023, height: 768 },
];

type Ids = { robusto: string; adversarial: string; vazio: string };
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

function hasHorizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}

async function irParaProcessos(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await login(page);
  await page.goto("/processos", { waitUntil: "networkidle" });
  await expect(page.locator("#tab-andamento")).toBeVisible();
  // Só os processos deste spec.
  await page.locator("#processo-search").fill(RUN);
  // A busca acha 3 processos: os grupos abrem sozinhos; nenhum processo abre.
  await expect(page.locator("[id^='processo-row-proc_']")).toHaveCount(3);
  await expect(page.locator("[data-testid='processo-painel']")).toHaveCount(0);
}

const linha = (id: string) => `#processo-row-${id}`;

async function abrirBarra(page: Page, id: string): Promise<void> {
  await page.locator(`#btn-linha-processo-${id}`).click();
  await expect(page.locator(`#processo-painel-${id}`)).toBeVisible();
}

// Nenhum bloco de texto da barra passa da própria caixa, e a barra não rola de lado.
async function expectBarraSemVazamento(page: Page, id: string): Promise<void> {
  const barra = page.locator(`#processo-painel-${id}`);
  expect(await barra.evaluate((el) => el.scrollWidth > el.clientWidth + 1), "barra rola de lado").toBe(false);
  const vazamentos = await barra.evaluate((raiz) =>
    [...raiz.querySelectorAll<HTMLElement>("span, p, li, h2, h3")]
      .filter((el) => {
        const cs = getComputedStyle(el);
        return el.offsetParent !== null && cs.display !== "inline" && cs.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 1;
      })
      .map((el) => el.textContent?.trim().slice(0, 40)),
  );
  expect(vazamentos).toEqual([]);
}

test.describe("/processos abaixo de lg — card e barra do processo", () => {
  test.describe.configure({ retries: 2 });

  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    if (!hasWriter) return;
    const page = await browser.newPage();
    try {
      await login(page);
      ids = {
        robusto: await criar(page, ROBUSTO),
        adversarial: await criar(page, ADVERSARIAL),
        vazio: await criar(page, VAZIO),
      };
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
      const res = await page.request.get("/api/processos");
      const todos = (await res.json()) as { id: string; paciente: string }[];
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
        await irParaProcessos(page, viewport);
      });

      test("card fechado: seta, nome e selo na mesma linha; selo nunca come o nome", async ({ page }) => {
        for (const id of [ids!.robusto, ids!.adversarial, ids!.vazio]) {
          const nome = await box(page, `#mobile-paciente-${id}`);
          const selo = await box(page, `#mobile-badge-status-${id}`);
          const card = await box(page, linha(id));

          // Selo à direita do nome, alinhado ao topo da mesma linha (items-start), dentro do card.
          expect(selo.x, `selo à direita do nome (${id})`).toBeGreaterThanOrEqual(direita(nome) - 1);
          expect(Math.abs(selo.y - nome.y), `selo na linha do nome (${id})`).toBeLessThanOrEqual(8);
          expect(direita(selo)).toBeLessThanOrEqual(direita(card) + 1);

          // Linha 1 é uma linha (flex-direction: row), não uma coluna.
          const dir = await page
            .locator(`#mobile-paciente-${id}`)
            .evaluate((el) => getComputedStyle(el.parentElement!).flexDirection);
          expect(dir).toBe("row");

          // O nome mantém largura legível (nunca "Ma…") e não vaza na horizontal.
          expect(nome.width, `largura do nome (${id})`).toBeGreaterThanOrEqual(110);
          const vazamento = await page
            .locator(`#mobile-paciente-${id}`)
            .evaluate((el) => ({ h: el.scrollWidth > el.clientWidth + 1, linhas: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight) }));
          expect(vazamento.h).toBe(false);
          expect(vazamento.linhas, `nome em até 2 linhas (${id})`).toBeLessThanOrEqual(2.1);
        }

        // Nome comum quebra em até 2 linhas SEM reticências (cabe inteiro).
        const robusto = page.locator(`#mobile-paciente-${ids!.robusto}`);
        expect(await robusto.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);

        // Selo de status: limitado em largura, com reticências se precisar e título com o rótulo completo (o status "Outro",
        // de texto livre longo, saiu do app; o selo agora é sempre um dos 5 rótulos curtos).
        const selo = page.locator(`#mobile-badge-status-${ids!.adversarial}`);
        const estiloSelo = await selo.evaluate((el) => {
          const cs = getComputedStyle(el);
          return { textOverflow: cs.textOverflow, whiteSpace: cs.whiteSpace, cortado: el.scrollWidth > el.clientWidth };
        });
        expect(estiloSelo.textOverflow).toBe("ellipsis");
        expect(estiloSelo.whiteSpace).toBe("nowrap");
        expect(estiloSelo.cortado).toBe(false);
        await expect(selo).toHaveAttribute("title", "Desembaraço");
        const seloBox = await box(page, `#mobile-badge-status-${ids!.adversarial}`);
        const cardBox = await box(page, linha(ids!.adversarial));
        expect(seloBox.width).toBeLessThanOrEqual(cardBox.width * 0.46);

        // Selo de status comum aparece inteiro (sem reticências) e colorido.
        const seloComum = page.locator(`#mobile-badge-status-${ids!.robusto}`);
        await expect(seloComum).toHaveText("Em trânsito");
        expect(await seloComum.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
        expect(await seloComum.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
      });

      test("card fechado: Ordem · Pasta, medicamento em 1 linha, data + responsável (só texto) na última linha", async ({ page }) => {
        const id = ids!.robusto;
        const nome = await box(page, `#mobile-paciente-${id}`);
        const ordemPasta = await box(page, `#mobile-ordem-pasta-${id}`);
        expect(ordemPasta.y).toBeGreaterThanOrEqual(nome.y + nome.height - 1);
        const textoOrdem = (await page.locator(`#mobile-ordem-pasta-${id}`).innerText()).replace(/\s+/g, " ").trim();
        expect(textoOrdem).toBe("Ordem 2 · Pasta 2026 - 234");
        expect(await page.locator(`#mobile-ordem-pasta-${id}`).evaluate((el) => getComputedStyle(el).color)).toBe(
          INK_SOFT_RGB,
        );

        // Nº Ordem 1 com pasta única: sem "Ordem N", só "Pasta XXXX" (o texto aparece só se N > 1 ou a pasta se repete).
        const textoSemOrdem = (await page.locator(`#mobile-ordem-pasta-${ids!.vazio}`).innerText())
          .replace(/\s+/g, " ")
          .trim();
        expect(textoSemOrdem).toBe("Pasta 2026 - 9");

        // Medicamento: 1 linha, cinza; no adversarial, corta com reticências.
        const resumo = page.locator(`${linha(id)} p.truncate`).first();
        const estilo = await resumo.evaluate((el) => {
          const cs = getComputedStyle(el);
          return { textOverflow: cs.textOverflow, whiteSpace: cs.whiteSpace, color: cs.color, linhas: el.getBoundingClientRect().height / parseFloat(cs.lineHeight) };
        });
        expect(estilo).toMatchObject({ textOverflow: "ellipsis", whiteSpace: "nowrap", color: INK_SOFT_RGB });
        expect(estilo.linhas).toBeLessThanOrEqual(1.1);
        await expect(resumo).toHaveText("Pembrolizumabe 100mg +1");
        const resumoLongo = page.locator(`${linha(ids!.adversarial)} p.truncate`).first();
        if (viewport.width < 640) expect(await resumoLongo.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
        expect(await resumoLongo.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThanOrEqual(1.1);

        // Última linha: calendário + previsão à esquerda, só o nome do responsável (texto) à direita.
        const previsao = await box(page, `#mobile-previsao-${id}`);
        const responsavel = await box(page, `#mobile-responsavel-${id}`);
        const medic = await box(page, `${linha(id)} p.truncate`);
        expect(previsao.y).toBeGreaterThanOrEqual(medic.y + medic.height - 1);
        expect(Math.abs(centerY(previsao) - centerY(responsavel))).toBeLessThanOrEqual(2);
        expect(responsavel.x).toBeGreaterThanOrEqual(direita(previsao) - 1);
        await expect(page.locator(`#mobile-previsao-${id}`)).toHaveText("28/08");
        await expect(page.locator(`#mobile-responsavel-${id}`)).toHaveText("Rebeca");
        // Calendário: svg imediatamente antes da data, na mesma linha.
        const svgCalendario = await page
          .locator(`#mobile-previsao-${id}`)
          .evaluate((el) => {
            const r = el.previousElementSibling?.getBoundingClientRect();
            return r ? { x: r.x, width: r.width, y: r.y, height: r.height } : null;
          });
        expect(svgCalendario).not.toBeNull();
        expect(svgCalendario!.x + svgCalendario!.width).toBeLessThanOrEqual(previsao.x + 1);
        expect(Math.abs(centerY(svgCalendario!) - centerY(previsao))).toBeLessThanOrEqual(2);

        // Valores vazios viram "—" sem quebrar a linha.
        await expect(page.locator(`#mobile-previsao-${ids!.vazio}`)).toHaveText("—");
        await expect(page.locator(`#mobile-responsavel-${ids!.vazio}`)).toHaveText("—");
      });

      test("card fechado: o responsável é só texto cinza (sem avatar) e o nome longo trunca sem empurrar a data", async ({
        page,
      }) => {
        for (const id of [ids!.robusto, ids!.adversarial]) {
          const resp = page.locator(`#mobile-responsavel-${id}`);
          // O texto é exatamente o nome — um avatar com inicial acrescentaria "R" / "B" antes dele.
          await expect(resp).toHaveText(id === ids!.robusto ? "Rebeca" : ADVERSARIAL.responsavelOperacional);
          expect(await resp.evaluate((el) => el.children.length), "sem elementos filhos").toBe(0);

          // A linha (pai) só tem o bloco calendário+data e o nome: nenhum círculo/avatar.
          const linha4 = await resp.evaluate((el) => ({
            filhos: el.parentElement!.children.length,
            circulos: el.parentElement!.querySelectorAll(".rounded-full").length,
            svgs: el.parentElement!.querySelectorAll("svg").length,
          }));
          expect(linha4).toEqual({ filhos: 2, circulos: 0, svgs: 1 }); // 1 svg = calendário
          // E nada no card mobile usa o fundo azul-marinho do avatar nem as iniciais dele.
          await expect(page.locator(`${linha(id)} div.bg-accent-dark`)).toHaveCount(0);
          await expect(page.locator(`${linha(id)} div.font-display`)).toHaveCount(0);

          // Mesmo estilo cinza da linha, sem fundo, sem círculo, sem borda.
          const estilo = await resp.evaluate((el) => {
            const cs = getComputedStyle(el);
            const data = getComputedStyle(document.querySelector(`#mobile-previsao-${el.id.replace("mobile-responsavel-", "")}`)!);
            return {
              cor: cs.color, fundo: cs.backgroundColor, raio: cs.borderTopLeftRadius, borda: cs.borderTopWidth,
              tamanho: cs.fontSize, mesmoTamanhoDaData: cs.fontSize === data.fontSize, truncate: cs.textOverflow,
            };
          });
          expect(estilo).toMatchObject({
            cor: INK_SOFT_RGB, fundo: "rgba(0, 0, 0, 0)", raio: "0px", borda: "0px", tamanho: "11.5px",
            mesmoTamanhoDaData: true, truncate: "ellipsis",
          });
        }

        // Nome longo: nunca empurra a data (que fica alinhada ao recuo do card, igual à do card curto) e
        // nunca vaza; abaixo de 640px é cortado com reticências.
        const dataCurta = await box(page, `#mobile-previsao-${ids!.robusto}`);
        const dataLonga = await box(page, `#mobile-previsao-${ids!.adversarial}`);
        const respLonga = await box(page, `#mobile-responsavel-${ids!.adversarial}`);
        const cardLongo = await box(page, linha(ids!.adversarial));
        expect(Math.abs(dataLonga.x - dataCurta.x)).toBeLessThanOrEqual(1);
        expect(respLonga.x).toBeGreaterThanOrEqual(direita(dataLonga) + 8);
        expect(direita(respLonga)).toBeLessThanOrEqual(direita(cardLongo) + 1);
        if (viewport.width < 640) {
          expect(await page.locator(`#mobile-responsavel-${ids!.adversarial}`).evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
        }
        // Nome curto: encostado na direita do card (alinhado à margem), mesma linha da data.
        const respCurta = await box(page, `#mobile-responsavel-${ids!.robusto}`);
        const cardCurto = await box(page, linha(ids!.robusto));
        expect(direita(cardCurto) - direita(respCurta)).toBeLessThanOrEqual(16);
      });

      test("card fechado: seta, ícone de pendência visível sem competir com o selo; excluir não fica mais no cabeçalho", async ({
        page,
      }) => {
        const id = ids!.robusto;
        const icone = await box(page, `#mobile-icon-pendencia-${id}`);
        const nome = await box(page, `#mobile-paciente-${id}`);
        const selo = await box(page, `#mobile-badge-status-${id}`);
        expect(icone.x).toBeLessThanOrEqual(nome.x + 1);
        expect(direita(icone)).toBeLessThanOrEqual(selo.x);
        await expect(page.locator(`#mobile-icon-pendencia-${ids!.adversarial}`)).toHaveCount(0);

        // A seta ">" é fixa: a linha não expande mais, abre a barra. (Tailwind v4 aplicaria o giro por `rotate`.)
        const seta = page.locator(`#btn-linha-processo-${id} svg`).first();
        expect(await seta.evaluate((el) => getComputedStyle(el).rotate)).toBe("none");
        await abrirBarra(page, id);
        await fecharBarra(page);
        expect(await seta.evaluate((el) => getComputedStyle(el).rotate)).toBe("none");
      });

      test("lixeira e blocos desktop do cabeçalho do card ficam ocultos (não ocupam espaço)", async ({ page }) => {
        const id = ids!.robusto;
        for (const oculto of [`#badge-status-${id}`, `#icon-pendencia-${id}`, `#btn-delete-processo-${id}`]) {
          await expect(page.locator(oculto), oculto).toBeHidden();
          expect(await page.locator(oculto).boundingBox(), oculto).toBeNull();
        }
      });

      test("a barra abre em tela cheia, por cima do BottomNav, com a linha marcada; fechar devolve o foco à linha", async ({
        page,
      }) => {
        const id = ids!.robusto;
        await abrirBarra(page, id);
        const caixa = (await page.locator(`#processo-painel-${id}`).boundingBox())!;
        expect(Math.round(caixa.x)).toBe(0);
        expect(Math.round(caixa.width)).toBe(viewport.width);
        expect(Math.round(caixa.height)).toBe(viewport.height);
        expect(
          await page.evaluate(
            ([x, y]) => document.elementFromPoint(x!, y!)?.closest("[data-testid='processo-painel']") !== null,
            [viewport.width / 2, viewport.height - 8],
          ),
          "o rodapé da tela é da barra, não do BottomNav",
        ).toBe(true);
        await expect(page.locator(linha(id))).toHaveAttribute("data-selecionada", "true");
        await expect(page.locator("#btn-painel-fechar")).toBeFocused();
        await fecharBarra(page);
        await expect(page.locator(`#btn-linha-processo-${id}`)).toBeFocused();
      });

      test("barra com dados adversariais: Nº do processo, transportadora, medicamentos e atualizações sem overflow", async ({ page }) => {
        const id = ids!.adversarial;
        await abrirBarra(page, id);
        await expect(page.locator("#painel-numero-processo")).toHaveText(ADVERSARIAL.numeroProcesso);
        await expect(page.locator("#painel-transportadora")).toContainText("R$ 98.765,43");
        await expectBarraSemVazamento(page, id);
      });

      test("barra: campo vazio não aparece (nem '—'); sem datas, a seção Datas some", async ({ page }) => {
        const id = ids!.vazio;
        await abrirBarra(page, id);
        for (const bloco of ["datas", "envio", "entrega", "numero-processo"]) {
          await expect(page.locator(`#painel-bloco-${bloco}`), bloco).toHaveCount(0);
        }
        const secoes = await page.locator("#painel-corpo > section").allTextContents();
        expect(secoes.filter((t) => t.includes("—"))).toEqual([]);
      });

      test("barra: datas em 2 colunas abaixo de 640px e 3 a partir daí, previsão em destaque e estimativa em largura total", async ({
        page,
      }) => {
        const id = ids!.robusto;
        await abrirBarra(page, id);
        const grade = page.locator("#painel-bloco-datas .grid");
        expect(await grade.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length)).toBe(
          viewport.width < 640 ? 2 : 3,
        );
        await expect(page.locator("#painel-ms-anexado")).toHaveText("24/08/2026");
        await expect(page.locator("#painel-prazo-anvisa")).toHaveText("10/09/2026");
        const cor = (sel: string) => page.locator(sel).evaluate((el) => getComputedStyle(el).color);
        expect(await cor("#painel-previsao-entrega")).toBe(ACCENT_DARK_RGB);
        expect(await cor("#painel-data-embarque")).not.toBe(ACCENT_DARK_RGB);
        const gb = (await grade.boundingBox())!;
        const sup = (await page.locator("#painel-suposta-estimativa").locator("xpath=..").boundingBox())!;
        expect(sup.width).toBeGreaterThanOrEqual(gb.width - 1);
      });

      test("barra: atualização longa quebra sem overflow; o formulário fica empilhado, em largura total e com toque ≥44px", async ({
        page,
      }) => {
        const id = ids!.adversarial;
        await abrirBarra(page, id);
        const item = page.locator(`#atualizacao-${id}-0`);
        await item.scrollIntoViewIfNeeded();
        await expect(item).toContainText(ADVERSARIAL.atualizacoes[0]!.texto);
        await expectBarraSemVazamento(page, id);
        const form = page.locator(`#form-nova-atualizacao-${id}`);
        expect(await form.evaluate((el) => getComputedStyle(el).flexDirection)).toBe("column");
        for (const sel of ["input >> nth=0", "input >> nth=1", "button[type=submit]"]) {
          const b = (await form.locator(sel).boundingBox())!;
          expect(b.height, sel).toBeGreaterThanOrEqual(44);
          expect(b.width, sel).toBeGreaterThanOrEqual((await form.boundingBox())!.width - 1);
        }
      });

      test("barra: Mover, Editar, Fechar e Excluir com toque ≥44px; Editar abre o formulário e excluir pede confirmação (cancelar não exclui)", async ({
        page,
      }) => {
        const id = ids!.robusto;
        await abrirBarra(page, id);
        for (const sel of [`#btn-mover-painel-${id}`, "#btn-painel-editar", "#btn-painel-fechar"]) {
          const b = await box(page, sel);
          expect(b.width, sel).toBeGreaterThanOrEqual(44);
          expect(b.height, sel).toBeGreaterThanOrEqual(44);
        }
        await page.locator("#btn-painel-editar").click();
        await expect(page.locator("#processo-form-modal-overlay")).toBeVisible();
        await expect(page.locator("#pf-paciente")).toHaveValue(ROBUSTO.paciente);
        await page.keyboard.press("Escape");
        await expect(page.locator("#processo-form-modal-overlay")).toHaveCount(0);

        const excluir = page.locator("#btn-painel-excluir");
        await excluir.scrollIntoViewIfNeeded();
        expect((await excluir.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await excluir.click();
        await expect(page.locator("#confirm-dialog-overlay")).toContainText(ROBUSTO.paciente);
        await page.locator("#btn-confirm-dialog-cancel").click();
        await expect(page.locator("#confirm-dialog-overlay")).toHaveCount(0);
        await fecharBarra(page);
        await expect(page.locator(linha(id))).toBeVisible();
      });

      test("botão flutuante '+' (Novo processo) não cobre o último card", async ({ page }) => {
        const novo = page.getByRole("button", { name: "Novo processo" });
        await expect(novo).toBeVisible();
        await page.evaluate(() => {
          const main = document.querySelector<HTMLElement>("#app-main-content")!;
          main.scrollTop = main.scrollHeight;
        });
        const fab = await box(page, "#fab-novo-processo");
        const fimLista = await page.evaluate(
          () => document.querySelector("#processos-page")!.lastElementChild!.getBoundingClientRect().bottom,
        );
        expect(fimLista).toBeLessThanOrEqual(fab.y);
      });

      test("sem overflow horizontal: lista, cada barra aberta e a aba Entregues", async ({ page }) => {
        expect(await hasHorizontalOverflow(page), "lista").toBe(false);
        for (const id of [ids!.adversarial, ids!.vazio, ids!.robusto]) {
          await abrirBarra(page, id);
          expect(await hasHorizontalOverflow(page), `barra ${id}`).toBe(false);
          await fecharBarra(page);
        }
        await page.locator("#tab-entregues").click();
        await page.waitForTimeout(200);
        expect(await hasHorizontalOverflow(page), "aba Entregues").toBe(false);
      });
    });
  }
});
