// Regras PURAS dos documentos do processo (Follow-Up): limites, nome do arquivo, programas bloqueados, o que abre no navegador e o
// caminho no Storage. Sem nada de servidor nem de tela: o servidor (server/api/processos/[id]/documentos/**) aplica e a tela importa
// as MESMAS regras para avisar antes de enviar. Quem decide é sempre o servidor.

/** Bucket privado (sem policies): tudo passa pelo servidor, com a service role. */
export const DOCUMENTOS_BUCKET = "processos-documentos";

/** 25 MB: o mesmo limite configurado no bucket. */
export const TAMANHO_MAXIMO_DOCUMENTO_BYTES = 26_214_400;

export const MAXIMO_DOCUMENTOS_POR_ENVIO = 10;

/** Em caracteres (code points), como o char_length do banco: um emoji conta 1. */
export const TAMANHO_MAXIMO_NOME_DOCUMENTO = 255;

/** Tamanho máximo do nome (já em ASCII) que entra no caminho do Storage, com a extensão. */
export const LIMITE_NOME_NO_CAMINHO = 80;

/** "Extensão" maior que isto não é preservada à parte no caminho: é cortada junto com o nome. */
const LIMITE_EXTENSAO_NO_CAMINHO = 16;

/** Validade da URL assinada de leitura. */
export const VALIDADE_URL_DOCUMENTO_SEGUNDOS = 60;

/**
 * Extensões BLOQUEADAS (decisão da Cris, 01/12/2026). Critério: o que roda, instala ou altera a máquina ao ser aberto (programas, instaladores,
 * scripts, atalhos, registro, configuração), e não um documento para ler. Esta é a única lista: para bloquear outra extensão, só aqui. Sem ponto e
 * em minúsculas. Liberadas de propósito: imagens de disco (.iso .img .vhd) e macros do Office (.docm .xlsm .pptm); HTML, SVG e XML são aceitos, mas só baixam.
 */
export const EXTENSOES_BLOQUEADAS: readonly string[] = [
  // Programas, bibliotecas e instaladores
  "exe", "com", "scr", "dll", "jar", "msi", "msp", "mst", "apk", "appx", "msix",
  // Scripts
  "bat", "cmd", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "sh",
  // Atalhos, registro, configuração e painéis do Windows
  "lnk", "url", "scf", "reg", "inf", "pif", "cpl", "msc",
];

/** O que abre no navegador: a extensão E o tipo guardado têm de ser este par. Todo o resto (HTML, SVG, XML...) só baixa. */
const TIPOS_QUE_ABREM: ReadonlyMap<string, string> = new Map([
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
]);

// Controle (Cc), formatação invisível (Cf: inclui TODOS os de inversão de texto bidi, largura zero e hífen opcional), substituto
// solto (Cs: quebraria a codificação da URL) e separadores de linha e de parágrafo (Zl, Zp).
const CARACTERES_INVISIVEIS = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;

const ID_DE_PROCESSO = /^[A-Za-z0-9_-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIPO_MIME = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

export function idDeProcessoValido(valor: unknown): valor is string {
  return typeof valor === "string" && ID_DE_PROCESSO.test(valor);
}

export function idDeDocumentoValido(valor: unknown): valor is string {
  return typeof valor === "string" && UUID.test(valor);
}

/**
 * O nome como será guardado e baixado: sem caracteres invisíveis (inclusive os que invertem o texto, usados para disfarçar
 * "gpj.exe" de "exe.jpg"), só a ÚLTIMA parte de um caminho ("a/b" e "a\b" viram "b"), sem espaços e pontos no fim (o Windows os
 * ignora: "a.exe. " é "a.exe") e sem espaços no começo. Pode devolver "".
 */
export function normalizarNomeDocumento(bruto: string): string {
  const visivel = bruto.replace(CARACTERES_INVISIVEIS, "").normalize("NFC");
  const ultimaParte = visivel.split(/[\\/]/).pop() ?? "";
  return ultimaParte.replace(/[\s.]+$/u, "").replace(/^\s+/u, "");
}

/** A extensão é o que vem depois do ÚLTIMO ponto, em minúsculas, ou "". Vale também para ".exe" (um nome que é só a extensão). */
export function extensaoDoNome(nome: string): string {
  const ponto = nome.lastIndexOf(".");
  return ponto < 0 ? "" : nome.slice(ponto + 1).toLowerCase();
}

export function extensaoBloqueada(nome: string): boolean {
  return EXTENSOES_BLOQUEADAS.includes(extensaoDoNome(nome));
}

export type MotivoDeRecusa = "pedido" | "quantidade" | "nome" | "nome_longo" | "bloqueado" | "tamanho";

export type NomeDocumentoValidado =
  | { ok: true; nome: string }
  | { ok: false; motivo: "nome" | "nome_longo" | "bloqueado"; nome: string; mensagem: string };

// O nome que aparece DENTRO de uma mensagem de erro: curto, para a mensagem continuar legível.
function nomeNaMensagem(nome: string): string {
  const letras = [...nome];
  return letras.length > 80 ? `${letras.slice(0, 77).join("")}...` : nome;
}

export function validarNomeDocumento(bruto: unknown): NomeDocumentoValidado {
  const nome = typeof bruto === "string" ? normalizarNomeDocumento(bruto) : "";
  if (!nome) return { ok: false, motivo: "nome", nome, mensagem: "Há um arquivo sem nome válido." };
  if ([...nome].length > TAMANHO_MAXIMO_NOME_DOCUMENTO) {
    return {
      ok: false,
      motivo: "nome_longo",
      nome,
      mensagem: `O nome do arquivo "${nomeNaMensagem(nome)}" passa de ${TAMANHO_MAXIMO_NOME_DOCUMENTO} caracteres.`,
    };
  }
  if (extensaoBloqueada(nome)) {
    return {
      ok: false,
      motivo: "bloqueado",
      nome,
      mensagem: `O arquivo "${nomeNaMensagem(nome)}" não pode ser enviado: arquivos .${extensaoDoNome(nome)} podem executar programas ou alterar o computador e estão bloqueados.`,
    };
  }
  return { ok: true, nome };
}

export function tamanhoDeDocumentoValido(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 1 && valor <= TAMANHO_MAXIMO_DOCUMENTO_BYTES;
}

export type MotivoDoArquivo = "nome" | "nome_longo" | "bloqueado" | "vazio" | "grande" | "tamanho";

export type ArquivoDeDocumentoValidado =
  | { ok: true; nome: string; tamanho: number }
  | { ok: false; motivo: MotivoDoArquivo; nome: string; mensagem: string };

/**
 * UM arquivo (nome e tamanho, o que o navegador sabe de um File) pelas mesmas regras do servidor: a tela usa antes de preparar o envio, para
 * recusar na hora e dizer o motivo de cada um. `vazio` (0 bytes) e `grande` (mais de 25 MB) são o `tamanho` do pedido, separados para a tela
 * explicar; qualquer outro tamanho inválido (fracionário, texto) é `tamanho`. O servidor continua sendo a autoridade.
 */
export function validarArquivoDeDocumento(arquivo: { nome?: unknown; tamanho?: unknown }): ArquivoDeDocumentoValidado {
  const nome = validarNomeDocumento(arquivo.nome);
  if (!nome.ok) return nome;
  const { tamanho } = arquivo;
  if (tamanhoDeDocumentoValido(tamanho)) return { ok: true, nome: nome.nome, tamanho };
  const rotulo = nomeNaMensagem(nome.nome);
  if (tamanho === 0) return { ok: false, motivo: "vazio", nome: nome.nome, mensagem: `O arquivo "${rotulo}" está vazio.` };
  if (typeof tamanho === "number" && Number.isFinite(tamanho) && tamanho > TAMANHO_MAXIMO_DOCUMENTO_BYTES) {
    return { ok: false, motivo: "grande", nome: nome.nome, mensagem: `O arquivo "${rotulo}" passa de 25 MB.` };
  }
  return { ok: false, motivo: "tamanho", nome: nome.nome, mensagem: `O arquivo "${rotulo}" veio sem um tamanho válido.` };
}

/** O tipo informado pelo navegador: só informativo até a confirmação (vale o que o Storage guardar). Fora do formato = null. */
export function tipoInformado(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const tipo = valor.trim().toLowerCase();
  return tipo.length <= 255 && TIPO_MIME.test(tipo) ? tipo : null;
}

export interface ArquivoValidado {
  nome: string;
  tamanho: number;
  tipo: string | null;
}

export type PedidoDeEnvioValidado =
  | { ok: true; arquivos: ArquivoValidado[] }
  | { ok: false; motivo: MotivoDeRecusa; mensagem: string; indice: number | null; arquivo: string | null };

/** O pedido de envio INTEIRO ({ arquivos: [...] }): um arquivo recusado recusa o pedido todo, dizendo qual é. */
export function validarPedidoDeEnvio(corpo: unknown): PedidoDeEnvioValidado {
  const recusa = (motivo: MotivoDeRecusa, mensagem: string, indice: number | null = null, arquivo: string | null = null): PedidoDeEnvioValidado => ({
    ok: false,
    motivo,
    mensagem,
    indice,
    arquivo,
  });

  const lista = corpo && typeof corpo === "object" ? (corpo as { arquivos?: unknown }).arquivos : undefined;
  if (!Array.isArray(lista)) return recusa("pedido", "Pedido de envio inválido: informe a lista de arquivos.");
  if (lista.length < 1 || lista.length > MAXIMO_DOCUMENTOS_POR_ENVIO) {
    return recusa("quantidade", `Envie de 1 a ${MAXIMO_DOCUMENTOS_POR_ENVIO} arquivos por vez.`);
  }

  const arquivos: ArquivoValidado[] = [];
  for (const [indice, item] of (lista as unknown[]).entries()) {
    if (!item || typeof item !== "object") return recusa("pedido", "Pedido de envio inválido: há um item que não é um arquivo.", indice);
    const { nome, tamanho, tipo } = item as { nome?: unknown; tamanho?: unknown; tipo?: unknown };
    const validado = validarNomeDocumento(nome);
    if (!validado.ok) return recusa(validado.motivo, validado.mensagem, indice, validado.nome || null);
    if (!tamanhoDeDocumentoValido(tamanho)) {
      return recusa(
        "tamanho",
        `O arquivo "${nomeNaMensagem(validado.nome)}" está vazio, passa de 25 MB ou veio sem um tamanho válido.`,
        indice,
        validado.nome,
      );
    }
    arquivos.push({ nome: validado.nome, tamanho, tipo: tipoInformado(tipo) });
  }
  return { ok: true, arquivos };
}

/**
 * Abre no navegador só quando a extensão do nome E o tipo guardado formam um par da lista (PDF, PNG, JPEG, WebP, GIF). O tipo é
 * comparado inteiro: com parâmetros ou lista ("image/png;, image/svg+xml") não abre. Qualquer dúvida = baixar.
 */
export function abreNoNavegador(nome: string, tipoGuardado: string | null | undefined): boolean {
  const esperado = TIPOS_QUE_ABREM.get(extensaoDoNome(nome));
  return esperado !== undefined && (tipoGuardado ?? "").trim().toLowerCase() === esperado;
}

// Só A-Za-z0-9._-: tira os acentos, troca o resto por "_" e não deixa ".." nem ponto ou "_" sobrando nas pontas.
function paraAscii(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._]+|[._]+$/g, "");
}

/** O trecho legível do caminho: ASCII, até 80 caracteres, mantendo a extensão. Nunca vazio. */
export function nomeParaCaminho(nome: string): string {
  const ponto = nome.lastIndexOf(".");
  let base = paraAscii(ponto < 0 ? nome : nome.slice(0, ponto));
  let extensao = ponto < 0 ? "" : paraAscii(nome.slice(ponto + 1));
  if (extensao.length > LIMITE_EXTENSAO_NO_CAMINHO) {
    base = paraAscii(nome);
    extensao = "";
  }
  const sufixo = extensao ? `.${extensao}` : "";
  const cortada = base.slice(0, LIMITE_NOME_NO_CAMINHO - sufixo.length).replace(/[._]+$/, "");
  return `${cortada || "arquivo"}${sufixo}`;
}

/** processos/<processo_id>/<uuid>-<nome em ASCII>. Recusa id de processo ou uuid fora do formato (nada de "../" no caminho). */
export function montarCaminhoDocumento(processoId: string, uuid: string, nome: string): string {
  if (!idDeProcessoValido(processoId)) throw new Error("ID de processo inválido para o caminho do documento.");
  if (!idDeDocumentoValido(uuid)) throw new Error("Identificador inválido para o caminho do documento.");
  return `processos/${processoId}/${uuid}-${nomeParaCaminho(nome)}`;
}
