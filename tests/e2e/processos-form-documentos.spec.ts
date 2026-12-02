import { test, expect, type Page, type Route } from "@playwright/test";
import { assertSupabaseLocal } from "./_guards/supabaseLocal";
import { fixarVisaoLista } from "./_helpers/visaoProcessos";

// Bloco "Documentos" do formulário de NOVO processo, o fluxo de salvar (Etapa 5): cria o processo primeiro e só então envia os arquivos, o
// formulário fecha e os envios seguem; se criar falhar, o formulário continua aberto com a lista e nada é enviado. ESCRITO NO PADRÃO DO
// REPOSITÓRIO, MAS NÃO EXECUTADO (sem Docker). Nada é persistido: a criação do processo, a API de documentos e o Storage são SIMULADOS no
// navegador (page.route); só o login e a leitura da lista usam o Supabase falso local (a guarda aborta fora de loopback).
//
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (ou E2E_OPERACIONAL_*)

assertSupabaseLocal();

const writer = {
  email: process.env.E2E_ADMIN_EMAIL ?? process.env.E2E_OPERACIONAL_EMAIL ?? "",
  password: process.env.E2E_ADMIN_PASSWORD ?? process.env.E2E_OPERACIONAL_PASSWORD ?? "",
};
const hasWriter = Boolean(writer.email && writer.password);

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

interface Simulacao {
  /** Todas as escritas vistas, na ordem: "MÉTODO /caminho". */
  escritas: string[];
  /** O corpo do POST /api/processos. */
  corposDeCriacao: Array<Record<string, unknown>>;
  /** true = POST /api/processos responde 500. */
  criarFalha: boolean;
  /** true = o envio ao Storage nunca termina. */
  segurarEnvio: boolean;
}

async function simular(page: Page): Promise<Simulacao> {
  const s: Simulacao = { escritas: [], corposDeCriacao: [], criarFalha: false, segurarEnvio: false };
  const json = (route: Route, corpo: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(corpo) });
  let sequencia = 700;

  // Criar o processo (só o POST; o GET da lista segue para o servidor local).
  await page.route(/\/api\/processos(\?.*)?$/, async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.fallback();
    s.escritas.push(`POST ${new URL(req.url()).pathname}`);
    const corpo = req.postDataJSON() as Record<string, unknown>;
    s.corposDeCriacao.push(corpo);
    if (s.criarFalha) return json(route, { statusMessage: "Erro ao criar processo." }, 500);
    return json(
      route,
      {
        pendencias: [],
        atualizacoes: [],
        medicamentos: [],
        datas: {},
        status: "elaboracao_fornecedores",
        empresa: "FARMAURORA",
        numeroRemessa: 1,
        createdAt: new Date().toISOString(),
        updatedAt: "v1",
        ...corpo,
      },
      201,
    );
  });

  // Os documentos do processo criado: preparar, confirmar, listar. O Storage nunca é tocado de verdade.
  await page.route("**/api/processos/*/documentos**", async (route) => {
    const req = route.request();
    const partes = new URL(req.url()).pathname.split("/").filter(Boolean); // api, processos, <id>, documentos, [<doc>, confirmar]
    if (req.method() === "GET") return json(route, { documentos: [] });
    s.escritas.push(`${req.method()} /${partes.slice(2).join("/").replace(partes[2]!, ":id")}`);
    if (req.method() === "POST" && partes.length === 4) {
      const { arquivos } = req.postDataJSON() as { arquivos: Array<{ nome: string; tamanho: number }> };
      return json(route, {
        documentos: arquivos.map((a) => {
          sequencia += 1;
          const id = `00000000-0000-4000-8000-${String(sequencia).padStart(12, "0")}`;
          return { id, nomeOriginal: a.nome, tamanho: a.tamanho, envio: { caminho: `processos/${partes[2]}/${id}-x`, token: `token-${id}` } };
        }),
      });
    }
    if (req.method() === "POST" && partes[5] === "confirmar") {
      return json(route, { documento: { id: partes[4], nomeOriginal: "x", tamanho: 1, tipoMime: "application/pdf", enviadoEm: new Date().toISOString(), enviadoPorNome: "Teste", abreNoNavegador: true } });
    }
    return json(route, { deleted: true });
  });
  await page.route("**/storage/v1/object/upload/sign/**", async (route) => {
    s.escritas.push("PUT (storage)");
    if (s.segurarEnvio) return;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ Key: "simulado" }) });
  });
  return s;
}

async function abrirNovo(page: Page): Promise<void> {
  await fixarVisaoLista(page);
  await page.goto("/processos", { waitUntil: "networkidle" });
  await page.locator("#btn-novo-processo").click();
  await expect(page.locator("#processo-form")).toBeVisible();
}

async function preencherMinimo(page: Page): Promise<void> {
  await page.locator("#pf-paciente").fill(`Documentos Formulario ${String(Date.now()).slice(-6)}`);
  await page.locator("#pf-pasta").fill("2026905");
  await page.locator("#pf-consultor").click();
  await page.locator("#pf-consultor-listbox li", { hasText: "Alessandra" }).click();
}

const PDF = (nome: string) => ({ name: nome, mimeType: "application/pdf", buffer: Buffer.alloc(2048, 1) });
const EXE = { name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.alloc(1024) };

test.describe("/processos — Novo processo com documentos", () => {
  test.describe.configure({ retries: 1 });
  test.skip(!hasWriter, "defina E2E_ADMIN_EMAIL/PASSWORD ou E2E_OPERACIONAL_EMAIL/PASSWORD");

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page);
  });

  test("cria o processo ANTES, envia os 2 documentos para o mesmo id, o formulário fecha e o aviso acompanha o envio", async ({ page }) => {
    const api = await simular(page);
    await abrirNovo(page);
    await preencherMinimo(page);
    await page.locator("#processo-anexos-input").setInputFiles([PDF("Laudo.pdf"), EXE, PDF("Receita.pdf")]);
    await expect(page.locator("#processo-anexos-lista [data-testid='processo-anexo']")).toHaveCount(2); // o .exe foi recusado na hora
    await expect(page.locator("#processo-anexos-aviso-recusa")).toContainText("setup.exe — programas não são aceitos.");
    await page.locator("#btn-save-processo").click();

    await expect(page.locator("#processo-form")).toHaveCount(0); // fechou como hoje
    await expect.poll(() => api.escritas.some((e) => e === "PUT (storage)")).toBe(true);
    // A ordem: criar o processo → preparar os documentos (um pedido só) → enviar → confirmar.
    const iCriar = api.escritas.indexOf("POST /api/processos");
    const iPreparar = api.escritas.findIndex((e) => e === "POST /documentos");
    expect(iCriar).toBe(0);
    expect(iPreparar).toBeGreaterThan(iCriar);
    expect(api.escritas.filter((e) => e === "POST /documentos")).toHaveLength(1);
    expect(api.escritas.filter((e) => e === "PUT (storage)")).toHaveLength(2);
    await expect(page.locator("#toast-notice")).toHaveText(/2 documentos enviados|Enviando 2 documentos/);
  });

  test("criar FALHA: o formulário continua aberto com a lista de arquivos e nada é enviado", async ({ page }) => {
    const api = await simular(page);
    api.criarFalha = true;
    await abrirNovo(page);
    await preencherMinimo(page);
    await page.locator("#processo-anexos-input").setInputFiles([PDF("Laudo.pdf"), PDF("Receita.pdf")]);
    await page.locator("#btn-save-processo").click();
    await expect(page.locator("#toast-notice")).toHaveText("Erro ao criar processo.");
    await expect(page.locator("#processo-form")).toBeVisible();
    await expect(page.locator("#processo-anexos-lista [data-testid='processo-anexo']")).toHaveCount(2);
    await expect(page.locator("#processo-anexos-total")).toHaveText("2 arquivos · 4 KB");
    expect(api.escritas.filter((e) => /documentos|storage/.test(e))).toEqual([]);
    // Salvar de novo (agora funciona): o mesmo id do formulário vai na criação e depois os arquivos seguem.
    api.criarFalha = false;
    await page.locator("#btn-save-processo").click();
    await expect(page.locator("#processo-form")).toHaveCount(0);
    expect(api.corposDeCriacao).toHaveLength(2);
    expect(api.corposDeCriacao[1]!.id).toBe(api.corposDeCriacao[0]!.id);
    await expect.poll(() => api.escritas.includes("POST /documentos")).toBe(true);
  });

  test("sem arquivos nada muda: só cria o processo e mostra o aviso de sempre", async ({ page }) => {
    const api = await simular(page);
    await abrirNovo(page);
    await preencherMinimo(page);
    await page.locator("#btn-save-processo").click();
    await expect(page.locator("#processo-form")).toHaveCount(0);
    await expect(page.locator("#toast-notice")).toHaveText("Processo adicionado");
    expect(api.escritas).toEqual(["POST /api/processos"]);
  });

  test("cancelar o formulário com arquivos descarta a lista e não escreve nada", async ({ page }) => {
    const api = await simular(page);
    await abrirNovo(page);
    await page.locator("#processo-anexos-input").setInputFiles([PDF("Laudo.pdf")]);
    await expect(page.locator("#processo-anexos-lista [data-testid='processo-anexo']")).toHaveCount(1);
    await page.locator("#btn-close-processo-form").click();
    await expect(page.locator("#processo-form")).toHaveCount(0);
    expect(api.escritas).toEqual([]);
    await page.locator("#btn-novo-processo").click(); // um formulário novo começa vazio
    await expect(page.locator("#processo-anexos-lista")).toHaveCount(0);
  });

  test("mais de 10 arquivos: entram 10 e o resto vai para o aviso 'além de 10 por vez'", async ({ page }) => {
    await simular(page);
    await abrirNovo(page);
    await page.locator("#processo-anexos-input").setInputFiles(Array.from({ length: 12 }, (_, i) => PDF(`Doc ${i + 1}.pdf`)));
    await expect(page.locator("#processo-anexos-lista [data-testid='processo-anexo']")).toHaveCount(10);
    await expect(page.locator("#processo-anexos-aviso-recusa")).toContainText("Doc 11.pdf — além de 10 por vez.");
    await expect(page.locator("#processo-anexos-total")).toHaveText("10 arquivos · 20 KB");
  });

  test("durante o envio, com o formulário já fechado, fechar ou recarregar a aba pede confirmação (beforeunload)", async ({ page }) => {
    const api = await simular(page);
    api.segurarEnvio = true;
    await abrirNovo(page);
    await preencherMinimo(page);
    await page.locator("#processo-anexos-input").setInputFiles([PDF("Laudo.pdf")]);
    await page.locator("#btn-save-processo").click();
    await expect(page.locator("#processo-form")).toHaveCount(0);
    await expect.poll(() => api.escritas.includes("PUT (storage)")).toBe(true);
    const prevenido = await page.evaluate(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(prevenido).toBe(true);
  });
});
