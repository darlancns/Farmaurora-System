import { MAXIMO_DOCUMENTOS_POR_ENVIO } from "#shared/utils/processoDocumentos";
import { MENSAGEM_PROCESSO_JA_CRIADO } from "#shared/utils/idNovoProcesso";
import { formatarTamanho, separarArquivosDoLote, type RecusaDeArquivo } from "./processoDocumentosApresentacao";

// Regras PURAS dos documentos escolhidos no formulário de NOVO processo (bloco "Documentos"): a lista de arquivos (no máximo 10 no total), a
// soma de tamanhos, o rodapé "N arquivos · X MB" e os textos do aviso ao salvar. A validação de cada arquivo NÃO é refeita aqui: vem de
// separarArquivosDoLote, as mesmas regras da fila e do servidor (nome, bloqueados, vazio, 25 MB). Testes: tests/unit/processoFormArquivos.spec.ts.

/** A lista do formulário tem no máximo 10 arquivos NO TOTAL (o mesmo limite de um envio da fila). */
export const LIMITE_ARQUIVOS_DO_FORMULARIO = MAXIMO_DOCUMENTOS_POR_ENVIO;

export interface ArquivoDoFormulario {
  /** Identificador local da linha (estável: serve de chave e para remover). */
  chave: string;
  arquivo: File;
  /** O nome já normalizado pelas regras compartilhadas, o que o servidor vai guardar. */
  nome: string;
  tamanho: number;
}

let contador = 0;

export interface ResultadoDaEscolha {
  /** A lista inteira depois da escolha: os que já estavam + os aceitos agora. */
  arquivos: ArquivoDoFormulario[];
  /** Os recusados desta escolha, com o motivo (inclui "além de 10 por vez"). */
  recusados: RecusaDeArquivo[];
}

/**
 * Acrescenta os arquivos escolhidos à lista. Cada um passa pelas regras compartilhadas; os inválidos viram `recusados` e os válidos do mesmo grupo
 * entram. Passou de 10 no total: os que sobram entram nos recusados como "além de 10 por vez".
 */
export function adicionarArquivosAoFormulario(atuais: readonly ArquivoDoFormulario[], escolhidos: readonly File[]): ResultadoDaEscolha {
  const vagas = Math.max(0, LIMITE_ARQUIVOS_DO_FORMULARIO - atuais.length);
  const { aceitos, recusados } = separarArquivosDoLote(escolhidos, vagas);
  const novos = aceitos.map((a) => ({ chave: `processo-anexo-${++contador}`, arquivo: a.arquivo, nome: a.nome, tamanho: a.tamanho }));
  return { arquivos: [...atuais, ...novos], recusados };
}

/** Tira UM arquivo da lista (pela chave). Chave que não existe: a lista como está. */
export function removerArquivoDoFormulario(atuais: readonly ArquivoDoFormulario[], chave: string): ArquivoDoFormulario[] {
  return atuais.filter((a) => a.chave !== chave);
}

/** A soma dos tamanhos, em bytes. */
export function somaDosTamanhos(arquivos: readonly Pick<ArquivoDoFormulario, "tamanho">[]): number {
  return arquivos.reduce((soma, a) => soma + a.tamanho, 0);
}

/** "1 arquivo · 1,2 MB" / "3 arquivos · 4,5 MB". Lista vazia = "". */
export function rodapeDosArquivos(arquivos: readonly Pick<ArquivoDoFormulario, "tamanho">[]): string {
  if (arquivos.length === 0) return "";
  const n = arquivos.length;
  return `${n} ${n === 1 ? "arquivo" : "arquivos"} · ${formatarTamanho(somaDosTamanhos(arquivos))}`;
}

// ── Textos ao salvar ────────────────────────────────────────────────────────────────────────────────────────

/** "1 documento" / "3 documentos". */
export function quantosDocumentos(n: number): string {
  return `${n} ${n === 1 ? "documento" : "documentos"}`;
}

/**
 * O aviso logo depois de criar o processo. Sem documentos nada muda ("Processo adicionado" / "Esse processo já foi criado.").
 * Com documentos: "Processo criado. Enviando 2 documentos…" (o 409 de "já criado" mantém a frase dele, e o envio segue).
 */
export function mensagemDeCriacao(tipo: "criado" | "ja_criado", enviando: number): string {
  const envio = enviando > 0 ? ` Enviando ${quantosDocumentos(enviando)}…` : "";
  if (tipo === "ja_criado") return `${MENSAGEM_PROCESSO_JA_CRIADO}${envio}`;
  return enviando > 0 ? `Processo criado.${envio}` : "Processo adicionado";
}

export interface ResumoDoEnvio {
  /** Quantos documentos o formulário tinha. */
  total: number;
  enviados: number;
  /** Os que não foram (recusados na fila ou com erro no envio). */
  falhas: number;
}

const ORIENTACAO = "Abra o processo para tentar de novo.";

/** O aviso quando todos os envios do formulário terminaram. Nada enviado e nada falhado (tudo cancelado) = "". */
export function mensagemFinalDosDocumentos(resumo: ResumoDoEnvio): string {
  const { total, enviados, falhas } = resumo;
  if (falhas === 0) return enviados === 0 ? "" : enviados === 1 ? "1 documento enviado" : `${enviados} documentos enviados`;
  const naoEnviados = falhas === 1 ? "1 documento não foi enviado" : `${falhas} documentos não foram enviados`;
  if (enviados === 0) return `${naoEnviados}. ${ORIENTACAO}`;
  return `${enviados} de ${total} documentos enviados. ${falhas === 1 ? "1 não foi enviado" : `${falhas} não foram enviados`}. ${ORIENTACAO}`;
}
