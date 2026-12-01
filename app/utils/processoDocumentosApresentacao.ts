import type { DocumentoDoProcesso } from "#shared/types/processoDocumento";
import { dataBrasiliaDe, formatarDataBR, formatarDiaMes } from "#shared/utils/dataBrasilia";
import { abreNoNavegador, extensaoDoNome, MAXIMO_DOCUMENTOS_POR_ENVIO, validarArquivoDeDocumento, type MotivoDoArquivo } from "#shared/utils/processoDocumentos";

// Regras PURAS de apresentação dos documentos do processo (barra lateral do Follow-Up): selo por tipo de arquivo, tamanho e data em pt-BR,
// linha de detalhes, quem ganha miniatura, e a separação dos arquivos escolhidos entre aceitos e recusados na hora. Sem DOM nem rede.
// Testes: tests/unit/processoDocumentosApresentacao.spec.ts.

// ── Selo por tipo de arquivo ────────────────────────────────────────────────────────────────────────────────

export type TipoSelo = "PDF" | "DOC" | "XLS" | "IMG" | "ZIP" | "ARQ";

export interface SeloDocumento {
  texto: TipoSelo;
  /** Classes de fundo e de texto (escritas por extenso: o Tailwind só gera o que aparece inteiro no código). */
  classe: string;
}

const CLASSE_DO_SELO: Record<TipoSelo, string> = {
  PDF: "bg-[#fbe4e1] text-[#a3261a]",
  DOC: "bg-[#dde8f7] text-[#1f4f99]",
  XLS: "bg-[#dcf0e4] text-[#17653a]",
  IMG: "bg-[#e5e0f5] text-[#5336a8]",
  ZIP: "bg-[#e6edf1] text-[#4c6069]",
  ARQ: "bg-[#e6edf1] text-[#4c6069]",
};

const TIPO_POR_EXTENSAO = new Map<string, TipoSelo>([
  ["pdf", "PDF"],
  ...["doc", "docx", "odt", "rtf", "txt"].map((e): [string, TipoSelo] => [e, "DOC"]),
  ...["xls", "xlsx", "csv", "ods"].map((e): [string, TipoSelo] => [e, "XLS"]),
  ...["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "heic", "heif", "tif", "tiff", "avif", "ico"].map((e): [string, TipoSelo] => [e, "IMG"]),
  ...["zip", "rar", "7z"].map((e): [string, TipoSelo] => [e, "ZIP"]),
]);

/** O selo (texto e cores) pela extensão do NOME. Sem extensão ou desconhecida = "ARQ", em cinza. */
export function seloDoDocumento(nome: string): SeloDocumento {
  const texto = TIPO_POR_EXTENSAO.get(extensaoDoNome(nome)) ?? "ARQ";
  return { texto, classe: CLASSE_DO_SELO[texto] };
}

// ── Tamanho, data e linha de detalhes ───────────────────────────────────────────────────────────────────────

const UNIDADES = ["B", "KB", "MB", "GB"] as const;

function numeroPt(valor: number, casas: number): string {
  const texto = valor.toFixed(casas).replace(".", ",");
  return texto.replace(/,0+$/, "");
}

// A unidade em que `bytes` se escreve (base 1024, como o limite de 25 MB do bucket) e o valor nela.
function unidadeDe(bytes: number): { indice: number; divisor: number } {
  let indice = 0;
  let divisor = 1;
  while (indice < UNIDADES.length - 1 && bytes / divisor >= 1024) {
    divisor *= 1024;
    indice += 1;
  }
  return { indice, divisor };
}

/** "84 KB", "1,2 MB", "512 B": decimal com vírgula, uma casa (zero final some: "2 MB"). Valor inválido ou negativo = "0 B". */
export function formatarTamanho(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const { indice, divisor } = unidadeDe(bytes);
  const valor = bytes / divisor;
  return `${numeroPt(valor, indice === 0 || valor >= 100 ? 0 : 1)} ${UNIDADES[indice]}`;
}

/** "0,7 de 1,2 MB": os dois na unidade do total. */
export function formatarProgressoEmBytes(enviado: number, total: number): string {
  if (!Number.isFinite(total) || total <= 0) return formatarTamanho(enviado);
  const { indice, divisor } = unidadeDe(total);
  const casas = indice === 0 ? 0 : 1;
  const parte = Math.min(Math.max(enviado, 0), total) / divisor;
  return `${numeroPt(parte, casas)} de ${numeroPt(total / divisor, casas)} ${UNIDADES[indice]}`;
}

/** O dia do envio em Brasília: "28/11/2026", ou "28/11" com `curta`. Instante inválido = "". */
export function formatarDataDoDocumento(enviadoEm: string, curta = false): string {
  const dia = dataBrasiliaDe(enviadoEm);
  return curta ? formatarDiaMes(dia) : formatarDataBR(dia);
}

/** A linha de baixo do documento. Lista: "1,2 MB · 28/11/2026 · Bruno". Grade: "1,2 MB · 28/11". Partes vazias não entram. */
export function metaDoDocumento(documento: Pick<DocumentoDoProcesso, "tamanho" | "enviadoEm" | "enviadoPorNome">, visao: "lista" | "grade"): string {
  const partes =
    visao === "lista"
      ? [formatarTamanho(documento.tamanho), formatarDataDoDocumento(documento.enviadoEm), documento.enviadoPorNome.trim()]
      : [formatarTamanho(documento.tamanho), formatarDataDoDocumento(documento.enviadoEm, true)];
  return partes.filter(Boolean).join(" · ");
}

// ── Miniatura ───────────────────────────────────────────────────────────────────────────────────────────────

/** Só imagens de até 3 MB ganham miniatura real. */
export const LIMITE_MINIATURA_BYTES = 3 * 1024 * 1024;

const TIPOS_DE_MINIATURA: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

/** PNG, JPEG, WebP e GIF (extensão E tipo guardado de acordo, o mesmo critério do "abrir") de até 3 MB. SVG, HEIC, PDF e o resto: selo grande. */
export function podeTerMiniatura(documento: Pick<DocumentoDoProcesso, "nomeOriginal" | "tipoMime" | "tamanho">): boolean {
  const tipo = (documento.tipoMime ?? "").trim().toLowerCase();
  return TIPOS_DE_MINIATURA.has(tipo) && abreNoNavegador(documento.nomeOriginal, tipo) && documento.tamanho > 0 && documento.tamanho <= LIMITE_MINIATURA_BYTES;
}

// ── Arquivos recusados na hora ──────────────────────────────────────────────────────────────────────────────

export type MotivoDaRecusaNaTela = MotivoDoArquivo | "alem_do_limite";

export interface RecusaDeArquivo {
  nome: string;
  motivo: MotivoDaRecusaNaTela;
  /** "setup.exe — programas não são aceitos." */
  texto: string;
}

const TEXTO_DO_MOTIVO: Record<MotivoDaRecusaNaTela, string> = {
  bloqueado: "programas não são aceitos.",
  grande: "passa de 25 MB.",
  vazio: "vazio.",
  nome_longo: "o nome passa de 255 caracteres.",
  nome: "sem nome válido.",
  tamanho: "tamanho inválido.",
  alem_do_limite: `além de ${MAXIMO_DOCUMENTOS_POR_ENVIO} por vez.`,
};

function recusa(nome: string, motivo: MotivoDaRecusaNaTela): RecusaDeArquivo {
  const rotulo = nome || "(sem nome)";
  return { nome: rotulo, motivo, texto: `${rotulo} — ${TEXTO_DO_MOTIVO[motivo]}` };
}

export interface ArquivoAceito<T> {
  arquivo: T;
  /** O nome já normalizado pelas regras compartilhadas. */
  nome: string;
  tamanho: number;
}

/**
 * Separa o que a pessoa escolheu em aceitos e recusados, na ordem. Cada arquivo passa pelas MESMAS regras do servidor
 * (validarArquivoDeDocumento); os válidos além de `limite` (10 por vez) entram nos recusados como "além de 10 por vez".
 */
export function separarArquivosDoLote<T extends { name: string; size: number }>(
  arquivos: readonly T[],
  limite: number = MAXIMO_DOCUMENTOS_POR_ENVIO,
): { aceitos: Array<ArquivoAceito<T>>; recusados: RecusaDeArquivo[] } {
  const aceitos: Array<ArquivoAceito<T>> = [];
  const recusados: RecusaDeArquivo[] = [];
  for (const arquivo of arquivos) {
    const r = validarArquivoDeDocumento({ nome: arquivo.name, tamanho: arquivo.size });
    if (!r.ok) recusados.push(recusa(r.nome || arquivo.name, r.motivo));
    else if (aceitos.length >= limite) recusados.push(recusa(r.nome, "alem_do_limite"));
    else aceitos.push({ arquivo, nome: r.nome, tamanho: r.tamanho });
  }
  return { aceitos, recusados };
}

/** "1 arquivo não foi adicionado:" / "3 arquivos não foram adicionados:". */
export function tituloDoAvisoDeRecusa(quantidade: number): string {
  return quantidade === 1 ? "1 arquivo não foi adicionado:" : `${quantidade} arquivos não foram adicionados:`;
}

/** A frase que a confirmação de excluir o PROCESSO ganha quando há documentos anexados; "" sem eles ou sem saber quantos são. */
export function fraseDocumentosAoExcluirProcesso(quantidade: number | null | undefined): string {
  if (!quantidade || quantidade < 1) return "";
  return quantidade === 1
    ? "O documento anexado também será apagado de vez, sem como recuperar."
    : `Os ${quantidade} documentos anexados também serão apagados de vez, sem como recuperar.`;
}
