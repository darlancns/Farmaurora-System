import { test, expect, type Page, type Route } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { barraDoProcesso } from "./_helpers/barraProcesso";
import { fixarVisaoLista } from "./_helpers/visaoProcessos";

// Seção DOCUMENTOS da barra lateral do processo (Etapa 4): lista e grade, anexar (seletor e arrastar), progresso, cancelar, erro, apagar com
// confirmação, somente leitura, celular e a frase nova ao excluir o processo. ESCRITO NO PADRÃO DO REPOSITÓRIO, MAS NÃO EXECUTADO (sem Docker).
//
// A API de documentos e o Storage são SIMULADOS no navegador (page.route): nenhum arquivo vai a nenhum Storage de verdade. O processo de teste
// é criado e apagado pela API de processos (só no Supabase falso local; a guarda aborta fora de loopback). Atenção: apagar o processo roda a
// limpeza dos documentos no servidor, que consulta a tabela follow_up_documentos: o Supabase local precisa ter a migration dela aplicada.
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (ou E2E_OPERACIONAL_*)      quem edita
//   E2E_CONSULTOR_EMAIL / E2E_CONSULTOR_PASSWORD (opcional)         consultor "Dani": só vê e baixa

assertSupabaseLocal();

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const consultor = { email: process.env.E2E_CONSULTOR_EMAIL ?? "", password: process.env.E2E_CONSULTOR_PASSWORD ?? "" };
const hasWriter = Boolean(writer.email && writer.password);
const hasConsultor = Boolean(consultor.email && consultor.password);

const RUN = String(Date.now()).slice(-9);
const MB = 1024 * 1024;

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

let processoId = "";

// ── A API de documentos simulada ────────────────────────────────────────────────────────────────────────────
interface DocSimulado {
  id: string;
  nomeOriginal: string;
  tamanho: number;
  tipoMime: string | null;
  enviadoEm: string;
  enviadoPorNome: string;
  abreNoNavegador: boolean;
}

interface Simulacao {
  documentos: DocSimulado[];
  /** Requisições vistas, "MÉTODO /caminho" (sem o id do processo). */
  vistas: string[];
  /** true = o envio ao Storage nunca termina (para testar o progresso e o cancelar). */
  segurarEnvio: boolean;
  sequencia: number;
}

function doc(n: number, nome: string, extra: Partial<DocSimulado> = {}): DocSimulado {
  const pdf = nome.toLowerCase().endsWith(".pdf");
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    nomeOriginal: nome,
    tamanho: Math.round(1.2 * MB),
    tipoMime: pdf ? "application/pdf" : "application/octet-stream",
    enviadoEm: "2026-11-28T15:00:00.000Z",
    enviadoPorNome: "Bruno",
    abreNoNavegador: pdf,
    ...extra,
  };
}

async function simularApi(page: Page, inicial: DocSimulado[] = []): Promise<Simulacao> {
  const s: Simulacao = { documentos: [...inicial], vistas: [], segurarEnvio: false, sequencia: 900 };
  const json = (route: Route, corpo: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(corpo) });

  await page.route("**/api/processos/*/documentos**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const resto = url.pathname.replace(/^\/api\/processos\/[^/]+\/documentos/, "");
    s.vistas.push(`${req.method()} ${resto || "/"}`);
    const partes = resto.split("/").filter(Boolean);

    if (req.method() === "GET" && partes.length === 0) return json(route, { documentos: s.documentos });
    if (req.method() === "POST" && partes.length === 0) {
      const { arquivos } = req.postDataJSON() as { arquivos: Array<{ nome: string; tamanho: number; tipo: string | null }> };
      return json(route, {
        documentos: arquivos.map((a) => {
          s.sequencia += 1;
          const id = `00000000-0000-4000-8000-${String(s.sequencia).padStart(12, "0")}`;
          return { id, nomeOriginal: a.nome, tamanho: a.tamanho, envio: { caminho: `processos/x/${id}-arquivo`, token: `token-${id}` } };
        }),
      });
    }
    if (req.method() === "POST" && partes[1] === "confirmar") {
      const novo = doc(Number(partes[0]!.slice(-6)), "Relatório de Ação.pdf", { enviadoPorNome: "Teste", id: partes[0]! });
      s.documentos = [novo, ...s.documentos];
      return json(route, { documento: novo });
    }
    if (req.method() === "GET" && partes[1] === "url") {
      const d = s.documentos.find((x) => x.id === partes[0]);
      if (!d) return json(route, { statusMessage: "Documento não encontrado." }, 404);
      const abrir = url.searchParams.get("modo") === "abrir" && d.abreNoNavegador;
      return json(route, { url: `https://storage.falso/x?token=t${abrir ? "" : `&download=${encodeURIComponent(d.nomeOriginal)}`}`, modo: abrir ? "abrir" : "baixar", nomeOriginal: d.nomeOriginal, expiraEmSegundos: 60 });
    }
    if (req.method() === "DELETE" && partes.length === 1) {
      s.documentos = s.documentos.filter((x) => x.id !== partes[0]);
      return json(route, { deleted: true });
    }
    return json(route, { statusMessage: "Rota não simulada." }, 404);
  });

  // O Storage: o envio direto do navegador. Nunca vai a lugar nenhum.
  await page.route("**/storage/v1/object/upload/sign/**", async (route) => {
    s.vistas.push("PUT (storage)");
    if (s.segurarEnvio) return; // fica pendurado
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ Key: "simulado" }) });
  });
  // A miniatura da grade (imagem de mentira).
  await page.route("https://storage.falso/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgo=", "base64") }));
  return s;
}

const secao = (page: Page) => page.locator("#painel-bloco-documentos");

async function abrirBarra(page: Page): Promise<void> {
  await fixarVisaoLista(page);
  await page.goto("/processos", { waitUntil: "networkidle" });
  await page.locator("#processo-search").fill(RUN);
  await page.locator(`#processo-row-${processoId} [id^='btn-linha-processo-']`).click();
  await expect(barraDoProcesso(page)).toBeVisible();
}

async function semRolagemHorizontal(page: Page): Promise<void> {
  const estouro = await page.evaluate(() => {
    const barra = document.querySelector("[data-testid='processo-painel']") as HTMLElement | null;
    return { documento: document.documentElement.scrollWidth - window.innerWidth, barra: barra ? barra.scrollWidth - barra.clientWidth : 0 };
  });
  expect(estouro.documento).toBeLessThanOrEqual(0);
  expect(estouro.barra).toBeLessThanOrEqual(1);
}

test.describe("/processos — Documentos na barra lateral", () => {
  test.describe.configure({ mode: "serial", retries: 1 });
  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    try {
      await login(page);
      const res = await page.request.post("/api/processos", {
        data: {
          paciente: `Documentos Teste ${RUN}`,
          pasta: "2026 - 905",
          empresa: "FARMAURORA",
          consultor: "Dani",
          responsavelOperacional: "Rebeca",
          modalEnvio: "Air Cargo",
          medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
          status: "em_transito",
          datas: {},
          pendencias: [],
          atualizacoes: [],
        },
      });
      expect(res.ok(), `POST /api/processos: ${res.status()}`).toBe(true);
      processoId = ((await res.json()) as { id: string }).id;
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
    }
  });

  test.describe("quem edita (1280x800)", () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await login(page);
    });

    test("sem documentos: estado vazio com o botão 'Anexar documentos'", async ({ page }) => {
      await simularApi(page, []);
      await abrirBarra(page);
      await expect(secao(page)).toBeVisible();
      await expect(page.locator("#documentos-vazio")).toContainText("Nenhum documento ainda");
      await expect(page.locator("#btn-documentos-anexar-vazio")).toHaveText(/Anexar documentos/);
      await expect(page.locator("#input-documentos-arquivos")).toHaveCount(1);
      await expect(page.locator("#input-documentos-arquivos")).toBeHidden();
    });

    test("lista com documentos: nome, tamanho, data e quem enviou; Abrir só no que abre; Baixar e Apagar", async ({ page }) => {
      const pdf = doc(1, "Laudo médico.pdf");
      const docx = doc(2, "Receita.docx", { abreNoNavegador: false });
      await simularApi(page, [pdf, docx]);
      await abrirBarra(page);
      await expect(page.locator("#documentos-lista [data-testid='documento-item']")).toHaveCount(2);
      await expect(page.locator(`#documento-item-${pdf.id}`)).toContainText("Laudo médico.pdf");
      await expect(page.locator(`#documento-item-${pdf.id}`)).toContainText("1,2 MB · 28/11/2026 · Bruno");
      await expect(page.locator(`#btn-documento-abrir-${pdf.id}`)).toBeVisible();
      await expect(page.locator(`#btn-documento-abrir-${docx.id}`)).toHaveCount(0);
      await expect(page.locator(`#btn-documento-baixar-${docx.id}`)).toBeVisible();
      await expect(page.locator(`#btn-documento-apagar-${docx.id}`)).toBeVisible();
      await expect(page.locator("#documentos-contador")).toHaveText("2");
    });

    test("alternância Lista | Grade: radiogroup, setas do teclado e a escolha fica lembrada ao recarregar", async ({ page }) => {
      await simularApi(page, [doc(1, "Laudo.pdf"), doc(2, "Foto.png", { tipoMime: "image/png", abreNoNavegador: true })]);
      await abrirBarra(page);
      await expect(page.locator("#documentos-alternancia")).toHaveAttribute("role", "radiogroup");
      await expect(page.locator("#btn-documentos-lista")).toHaveAttribute("aria-checked", "true");
      await page.locator("#btn-documentos-lista").focus();
      await page.keyboard.press("ArrowRight");
      await expect(page.locator("#btn-documentos-grade")).toHaveAttribute("aria-checked", "true");
      await expect(page.locator("#documentos-grade")).toBeVisible();
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("#processo-search").fill(RUN);
      await page.locator(`#processo-row-${processoId} [id^='btn-linha-processo-']`).click();
      await expect(page.locator("#documentos-grade")).toBeVisible();
    });

    test("anexar: o .exe é recusado na hora, o PDF acentuado envia, confirma e entra na lista", async ({ page }) => {
      const api = await simularApi(page, []);
      await abrirBarra(page);
      await page.locator("#input-documentos-arquivos").setInputFiles([
        { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.alloc(1024) },
        { name: "Relatório de Ação.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(2048, 1) },
      ]);
      await expect(page.locator("#documentos-aviso-recusa")).toContainText("1 arquivo não foi adicionado:");
      await expect(page.locator("#documentos-aviso-recusa")).toContainText("setup.exe — programas não são aceitos.");
      await expect(page.locator("#documentos-lista [data-testid='documento-item']")).toContainText("Relatório de Ação.pdf");
      expect(api.vistas.filter((v) => v === "POST /")).toHaveLength(1); // um preparo só, sem o .exe
      expect(api.vistas).toContain("PUT (storage)");
      expect(api.vistas.some((v) => /^POST \/[^/]+\/confirmar$/.test(v))).toBe(true);
    });

    test("cancelar um envio em andamento apaga o registro pendente e não deixa linha fantasma", async ({ page }) => {
      const api = await simularApi(page, []);
      api.segurarEnvio = true;
      await abrirBarra(page);
      await page.locator("#input-documentos-arquivos").setInputFiles([{ name: "Grande.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(4096, 1) }]);
      const linha = page.locator("#documentos-envios [data-testid='envio-item']");
      await expect(linha).toHaveAttribute("data-estado", "enviando");
      await expect(linha.locator("[role='progressbar']")).toBeVisible();
      await linha.locator("[id^='btn-envio-cancelar-']").click();
      await expect(page.locator("#documentos-envios [data-testid='envio-item']")).toHaveCount(0);
      await expect.poll(() => api.vistas.some((v) => /^DELETE \/[^/]+$/.test(v))).toBe(true);
      expect(api.vistas.some((v) => /confirmar/.test(v))).toBe(false);
    });

    test("o envio continua com a barra fechada e a linha está lá ao reabrir", async ({ page }) => {
      const api = await simularApi(page, []);
      api.segurarEnvio = true;
      await abrirBarra(page);
      await page.locator("#input-documentos-arquivos").setInputFiles([{ name: "Longo.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(4096, 1) }]);
      await expect(page.locator("#documentos-envios [data-testid='envio-item']")).toHaveAttribute("data-estado", "enviando");
      await page.locator("#btn-painel-fechar").click();
      await expect(barraDoProcesso(page)).toHaveCount(0);
      await page.locator(`#processo-row-${processoId} [id^='btn-linha-processo-']`).click();
      await expect(page.locator("#documentos-envios [data-testid='envio-item']")).toHaveCount(1);
    });

    test("apagar pede confirmação e só some depois do servidor confirmar", async ({ page }) => {
      const um = doc(1, "Laudo.pdf");
      const api = await simularApi(page, [um, doc(2, "Outro.pdf")]);
      await abrirBarra(page);
      await page.locator(`#btn-documento-apagar-${um.id}`).click();
      await expect(page.locator("#confirm-dialog-title")).toHaveText("Apagar este documento?");
      await expect(page.locator("#confirm-dialog-message")).toContainText("Laudo.pdf sai da lista deste processo. O arquivo continua guardado.");
      await page.locator("#btn-confirm-dialog-cancel").click();
      await expect(page.locator(`#documento-item-${um.id}`)).toBeVisible();
      await page.locator(`#btn-documento-apagar-${um.id}`).click();
      await page.locator("#btn-confirm-dialog-confirm").click();
      await expect(page.locator(`#documento-item-${um.id}`)).toHaveCount(0);
      expect(api.vistas.filter((v) => v.startsWith("DELETE"))).toHaveLength(1);
      await expect(page.locator("#btn-documento-baixar-00000000-0000-4000-8000-000000000002")).toBeFocused();
    });

    test("soltar um arquivo FORA da zona não abre o arquivo nem tira a pessoa da tela", async ({ page }) => {
      await simularApi(page, [doc(1, "Laudo.pdf")]);
      await abrirBarra(page);
      const urlAntes = page.url();
      const prevenido = await page.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File(["x"], "a.pdf", { type: "application/pdf" }));
        const e = new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true });
        document.querySelector("#painel-titulo")!.dispatchEvent(e);
        return e.defaultPrevented;
      });
      expect(prevenido).toBe(true);
      expect(page.url()).toBe(urlAntes);
      await expect(barraDoProcesso(page)).toBeVisible();
    });

    test("excluir o processo: a confirmação ganha a frase dos documentos (mantendo a de sempre)", async ({ page }) => {
      await simularApi(page, [doc(1, "A.pdf"), doc(2, "B.pdf")]);
      await abrirBarra(page);
      await expect(page.locator("#documentos-contador")).toHaveText("2");
      await page.locator("#btn-painel-excluir").click();
      const mensagem = page.locator("#confirm-dialog-message");
      await expect(mensagem).toContainText("Essa ação não pode ser desfeita.");
      await expect(mensagem).toContainText("Os 2 documentos anexados também serão apagados de vez, sem como recuperar.");
      await page.locator("#btn-confirm-dialog-cancel").click();
    });
  });

  test.describe("celular (390x844)", () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await login(page);
    });

    test("lista e grade sem rolagem horizontal e com alvos de toque de 44px", async ({ page }) => {
      await simularApi(page, [doc(1, "Documento com um nome bem comprido para testar o corte do texto.pdf"), doc(2, "Foto.png", { tipoMime: "image/png", abreNoNavegador: true })]);
      await abrirBarra(page);
      await secao(page).scrollIntoViewIfNeeded();
      await semRolagemHorizontal(page);
      for (const botao of await secao(page).locator("button:visible").all()) {
        const caixa = (await botao.boundingBox())!;
        expect(caixa.height, (await botao.getAttribute("aria-label")) ?? "botão").toBeGreaterThanOrEqual(43.5);
        expect(caixa.width).toBeGreaterThanOrEqual(43.5);
      }
      await page.locator("#btn-documentos-grade").click();
      await expect(page.locator("#documentos-grade")).toBeVisible();
      await semRolagemHorizontal(page);
    });
  });

  test.describe("somente leitura (consultor)", () => {
    test.skip(!hasConsultor, "defina E2E_CONSULTOR_EMAIL/PASSWORD");

    test("vê e baixa, mas não anexa nem apaga, e soltar arquivo não anexa", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await login(page, consultor);
      const um = doc(1, "Laudo.pdf");
      const api = await simularApi(page, [um]);
      await page.goto("/processos", { waitUntil: "networkidle" });
      await page.locator("#processo-search").fill(RUN);
      await page.locator(`#processo-row-${processoId} [id^='btn-linha-processo-']`).click();
      await expect(secao(page)).toBeVisible();
      await expect(page.locator(`#btn-documento-baixar-${um.id}`)).toBeVisible();
      await expect(page.locator("#btn-documentos-anexar")).toHaveCount(0);
      await expect(page.locator("#input-documentos-arquivos")).toHaveCount(0);
      await expect(page.locator("[id^='btn-documento-apagar-']")).toHaveCount(0);
      await page.evaluate(() => {
        const dt = new DataTransfer();
        dt.items.add(new File(["x"], "a.pdf"));
        document.querySelector("#painel-bloco-documentos")!.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      });
      await expect(page.locator("#documentos-envios")).toHaveCount(0);
      expect(api.vistas.some((v) => v.startsWith("POST"))).toBe(false);
    });
  });
});
