import { computed, reactive } from "vue";
import type { DocumentoDoProcesso, RespostaPreparoDeDocumentos } from "#shared/types/processoDocumento";
import { apagarDocumento, confirmarEnvioDeDocumento, ErroApiDocumentos, prepararEnvioDeDocumentos } from "../utils/apiDocumentos";
import { EnvioCancelado, transporteDeEnvioPadrao, type TransporteDeEnvio } from "../utils/enviarParaStorage";
import {
  haEnvioEmAndamento as haEnvioEmAndamentoNosItens,
  percentualDe,
  PERMANENCIA_ENVIADO_MS,
  proximosParaIniciar,
  transicionar,
  type EstadoDoEnvio,
  type EventoDoEnvio,
} from "../utils/filaDocumentos";
import { separarArquivosDoLote, type RecusaDeArquivo } from "../utils/processoDocumentosApresentacao";

// A FILA DE ENVIO dos documentos do processo. Estado de MÓDULO (vive enquanto a página viver): fechar a barra ou abrir outro processo NÃO
// interrompe um envio. Pronta para a Etapa 5 (formulário): quem tem os arquivos e o id do processo chama `adicionar(processoId, arquivos)`.
//
// Fluxo de cada arquivo:  na_fila -> (preparar, em lote de até 10) -> enviando (3 por vez, bytes direto ao Storage, com % e cancelar)
//                         -> confirmando -> enviado (fica ~4 s e some da fila: o documento já está na lista)
//                         -> erro (tentar de novo ou descartar)  |  cancelado (some da fila na hora)
//
// A fila NUNCA guarda nem expõe o caminho do Storage: o `envio` (caminho e token do preparo) fica num Map privado, fora dos itens
// reativos que a tela lê. Testes: tests/unit/processoDocumentosFila.spec.ts.

export interface ItemDeEnvio {
  /** Identificador local (estável) da linha; nada a ver com o id do documento. */
  chave: string;
  processoId: string;
  /** O nome já normalizado, o que o servidor vai guardar. */
  nome: string;
  tamanho: number;
  estado: EstadoDoEnvio;
  /** Já tem o token do servidor (pode começar a enviar quando houver vaga). */
  preparado: boolean;
  enviado: number;
  percentual: number;
  /** O navegador não sabe o total: a barra fica sem valor. */
  indeterminado: boolean;
  /** O registro pendente no servidor, depois do preparo (e até ele ser descartado). */
  documentoId: string | null;
  /** Texto do erro, quando o servidor disse algo útil; null = a frase padrão da tela. */
  mensagem: string | null;
  tentativas: number;
}

export interface ResultadoDeAdicionar {
  adicionados: number;
  recusados: RecusaDeArquivo[];
  /** As chaves das linhas criadas, na ordem dos arquivos aceitos: para acompanhar o fim deste lote (ver useAvisoDeEnvioDeDocumentos). */
  chaves: string[];
}

interface Segredo {
  envio: { caminho: string; token: string } | null;
  abort: AbortController | null;
}

type OuvinteDeConclusao = (documento: DocumentoDoProcesso) => void;

const itens = reactive<ItemDeEnvio[]>([]);
const arquivos = new Map<string, File>();
const segredos = new Map<string, Segredo>();
const ouvintes = new Map<string, Set<OuvinteDeConclusao>>();
const temporizadores = new Set<ReturnType<typeof setTimeout>>();
let contador = 0;
let transporte: TransporteDeEnvio = transporteDeEnvioPadrao;
let avisoDeSaida: ((event: BeforeUnloadEvent) => void) | null = null;

// ── Apoio ───────────────────────────────────────────────────────────────────────────────────────────────────

function mover(item: ItemDeEnvio, evento: EventoDoEnvio): boolean {
  const proximo = transicionar(item.estado, evento);
  if (!proximo) return false;
  item.estado = proximo;
  return true;
}

// O estado AGORA (o TypeScript não sabe que `mover` e as esperas o mudam, e estreitaria o tipo depois de uma comparação).
function estadoAtual(item: ItemDeEnvio): EstadoDoEnvio {
  return item.estado;
}

function remover(item: ItemDeEnvio): void {
  const i = itens.findIndex((x) => x.chave === item.chave);
  if (i >= 0) itens.splice(i, 1);
  arquivos.delete(item.chave);
  segredos.delete(item.chave);
}

function falhar(item: ItemDeEnvio, mensagem: string | null): void {
  if (!mover(item, "falhou")) return;
  item.mensagem = mensagem;
}

// O texto do erro do preparo só serve quando é uma recusa do servidor (4xx: bloqueado, permissão...); o resto vira a frase padrão.
function mensagemDaFalha(e: unknown): string | null {
  return e instanceof ErroApiDocumentos && e.status >= 400 && e.status < 500 ? e.message : null;
}

// Melhor esforço: se não der para apagar o registro pendente, ele fica invisível (nunca aparece na lista) e sai junto com o processo.
async function descartarPendente(processoId: string, documentoId: string): Promise<void> {
  try {
    await apagarDocumento(processoId, documentoId);
  } catch {
    // ignorado de propósito
  }
}

function avisar(processoId: string, documento: DocumentoDoProcesso): void {
  for (const ouvinte of [...(ouvintes.get(processoId) ?? [])]) {
    try {
      ouvinte(documento);
    } catch {
      // um ouvinte com defeito não derruba a fila
    }
  }
}

// Enquanto houver envio em andamento, fechar ou recarregar a aba pede confirmação (o envio morreria junto).
function instalarAvisoDeSaida(): void {
  if (avisoDeSaida || typeof window === "undefined") return;
  avisoDeSaida = (event) => {
    if (!haEnvioEmAndamentoNosItens(itens)) return;
    event.preventDefault();
    event.returnValue = "";
  };
  window.addEventListener("beforeunload", avisoDeSaida);
}

// ── Preparar, enviar, confirmar ─────────────────────────────────────────────────────────────────────────────

/** UMA chamada de preparar para o lote inteiro (até 10). Cada arquivo recebe o id do documento e o token; depois, a vez de enviar. */
async function prepararLote(processoId: string, lote: ItemDeEnvio[]): Promise<void> {
  let resposta: RespostaPreparoDeDocumentos;
  try {
    resposta = await prepararEnvioDeDocumentos(
      processoId,
      lote.map((item) => ({ nome: item.nome, tamanho: item.tamanho, tipo: arquivos.get(item.chave)?.type || null })),
    );
  } catch (e) {
    for (const item of lote) falhar(item, mensagemDaFalha(e));
    agendar();
    return;
  }

  if (resposta.documentos.length !== lote.length) {
    // Resposta que não bate com o pedido: não dá para casar arquivo e token. Desfaz o que o servidor criou.
    for (const doc of resposta.documentos) void descartarPendente(processoId, doc.id);
    for (const item of lote) falhar(item, null);
    agendar();
    return;
  }

  lote.forEach((item, i) => {
    const doc = resposta.documentos[i]!;
    if (item.estado !== "na_fila") {
      // Cancelado enquanto o servidor preparava: o registro que acabou de nascer não pode ficar.
      void descartarPendente(processoId, doc.id);
      return;
    }
    item.documentoId = doc.id;
    const segredo = segredos.get(item.chave);
    if (segredo) segredo.envio = doc.envio;
    item.preparado = true;
  });
  agendar();
}

/** Põe para enviar quem está na fila e já foi preparado, até `ENVIOS_SIMULTANEOS` ao mesmo tempo (somando todos os processos). */
function agendar(): void {
  for (const item of proximosParaIniciar(itens)) void executarEnvio(item);
}

async function executarEnvio(item: ItemDeEnvio): Promise<void> {
  const segredo = segredos.get(item.chave);
  const arquivo = arquivos.get(item.chave);
  if (!segredo?.envio || !arquivo) {
    falhar(item, null);
    return;
  }
  if (!mover(item, "iniciar")) return;
  item.enviado = 0;
  item.percentual = 0;
  item.indeterminado = false;
  item.mensagem = null;

  const controle = new AbortController();
  segredo.abort = controle;
  try {
    await transporte({
      caminho: segredo.envio.caminho,
      token: segredo.envio.token,
      arquivo,
      tipo: arquivo.type || null,
      sinal: controle.signal,
      aoProgredir: (enviado, total) => {
        if (item.estado !== "enviando") return;
        item.enviado = Math.min(enviado, item.tamanho);
        item.percentual = percentualDe(item.enviado, item.tamanho);
        item.indeterminado = total === null;
      },
    });
  } catch (e) {
    segredo.abort = null;
    // Cancelado pela pessoa: a linha já saiu da fila e o registro pendente já foi pedido para apagar (cancelar()).
    if (!(item.estado === "enviando" && !(e instanceof EnvioCancelado))) {
      agendar();
      return;
    }
    falhar(item, null);
    agendar();
    return;
  }
  segredo.abort = null;
  if (item.estado !== "enviando") {
    agendar();
    return;
  }
  mover(item, "bytes_enviados");
  item.enviado = item.tamanho;
  item.percentual = 100;
  agendar(); // "confirmando" não ocupa vaga: o próximo já pode começar
  await confirmarItem(item);
}

async function confirmarItem(item: ItemDeEnvio): Promise<void> {
  const documentoId = item.documentoId;
  if (!documentoId) {
    falhar(item, null);
    return;
  }
  try {
    const { documento } = await confirmarEnvioDeDocumento(item.processoId, documentoId);
    if (!mover(item, "confirmado")) return;
    avisar(item.processoId, documento);
    const t = setTimeout(() => {
      temporizadores.delete(t);
      remover(item);
    }, PERMANENCIA_ENVIADO_MS);
    temporizadores.add(t);
  } catch (e) {
    if (item.estado !== "confirmando") return;
    // 409: o servidor conferiu, não gostou (arquivo ausente ou de outro tamanho) e JÁ descartou o registro pendente.
    const descartado = e instanceof ErroApiDocumentos && e.status === 409;
    if (descartado) item.documentoId = null;
    falhar(item, descartado ? (e as ErroApiDocumentos).message : null);
  }
}

// ── O que a tela chama ──────────────────────────────────────────────────────────────────────────────────────

/**
 * Valida cada arquivo com as regras compartilhadas, recusa na hora os inválidos (e os que passam de 10 por vez) e põe os outros na fila do
 * processo: UMA chamada de preparar, depois o envio de cada um. Devolve quantos entraram e quem foi recusado, com o motivo.
 */
function adicionar(processoId: string, selecionados: readonly File[]): ResultadoDeAdicionar {
  const { aceitos, recusados } = separarArquivosDoLote(selecionados);
  const lote = aceitos.map((a) => {
    const item = reactive<ItemDeEnvio>({
      chave: `envio-${++contador}`,
      processoId,
      nome: a.nome,
      tamanho: a.tamanho,
      estado: "na_fila",
      preparado: false,
      enviado: 0,
      percentual: 0,
      indeterminado: false,
      documentoId: null,
      mensagem: null,
      tentativas: 0,
    });
    arquivos.set(item.chave, a.arquivo);
    segredos.set(item.chave, { envio: null, abort: null });
    return item;
  });
  if (lote.length) {
    itens.push(...lote);
    instalarAvisoDeSaida();
    void prepararLote(processoId, lote);
  }
  return { adicionados: lote.length, recusados, chaves: lote.map((item) => item.chave) };
}

/**
 * Cancela (na fila ou enviando) ou descarta (com erro): aborta o envio, tira a linha da tela NA HORA e pede para apagar o registro
 * pendente (melhor esforço). Depois de "enviado" ou durante "confirmando", não faz nada (apagar é pela lista).
 */
function cancelar(chave: string): void {
  const item = itens.find((x) => x.chave === chave);
  if (!item || !mover(item, "cancelar")) return;
  const documentoId = item.documentoId;
  segredos.get(chave)?.abort?.abort();
  remover(item);
  if (documentoId) void descartarPendente(item.processoId, documentoId);
  agendar();
}

/**
 * "Tentar de novo": descarta o registro pendente antigo (melhor esforço) e PREPARA DE NOVO, em vez de repetir o mesmo envio. O token do
 * servidor foi criado sem upsert; repetir com ele pode bater num objeto que ficou pela metade. Um preparo novo é um id, um caminho e um
 * token novos.
 */
async function tentarDeNovo(chave: string): Promise<void> {
  const item = itens.find((x) => x.chave === chave);
  if (!item || item.estado !== "erro") return;
  const antigo = item.documentoId;
  if (!mover(item, "tentar_de_novo")) return;
  item.documentoId = null;
  item.preparado = false;
  item.enviado = 0;
  item.percentual = 0;
  item.indeterminado = false;
  item.mensagem = null;
  item.tentativas += 1;
  segredos.set(chave, { envio: null, abort: null });
  if (antigo) await descartarPendente(item.processoId, antigo);
  if (estadoAtual(item) === "na_fila") await prepararLote(item.processoId, [item]); // (pode ter sido cancelado enquanto isso)
}

/** Cancela tudo o que ainda dá para cancelar do processo (usado ao EXCLUIR o processo: nada de envio órfão). */
function cancelarEnviosDoProcesso(processoId: string): void {
  for (const item of [...itens]) {
    if (item.processoId === processoId) cancelar(item.chave);
  }
}

/** Avisa quando um arquivo do processo termina de enviar (já confirmado pelo servidor). Devolve a função que desliga o aviso. */
function aoConcluir(processoId: string, ouvinte: OuvinteDeConclusao): () => void {
  const conjunto = ouvintes.get(processoId) ?? new Set<OuvinteDeConclusao>();
  conjunto.add(ouvinte);
  ouvintes.set(processoId, conjunto);
  return () => {
    conjunto.delete(ouvinte);
    if (!conjunto.size) ouvintes.delete(processoId);
  };
}

/** As linhas da fila de UM processo, na ordem em que entraram (reativo). */
function itensDoProcesso(processoId: string): ItemDeEnvio[] {
  return itens.filter((i) => i.processoId === processoId);
}

const haEnvioEmAndamento = computed(() => haEnvioEmAndamentoNosItens(itens));

/**
 * O CONTRATO da fila (Etapa 4 e 5):
 *  - adicionar(processoId, arquivos[])      valida, recusa na hora o que não serve, enfileira o resto; { adicionados, recusados, chaves }
 *  - itensDoProcesso(processoId)            as linhas (estado, %, nome, tamanho, mensagem); NUNCA o caminho do Storage
 *  - cancelar(chave)                        cancela na fila/enviando ou descarta com erro (tira a linha e apaga o pendente)
 *  - tentarDeNovo(chave)                    descarta o pendente e prepara de novo
 *  - cancelarEnviosDoProcesso(processoId)   ao excluir o processo
 *  - aoConcluir(processoId, ouvinte)        chamado com o documento confirmado; devolve como desligar
 *  - haEnvioEmAndamento                     ref booleana (na fila, enviando ou confirmando), a mesma do aviso ao fechar a aba
 */
export function useFilaDocumentos() {
  return { itens, itensDoProcesso, adicionar, cancelar, tentarDeNovo, cancelarEnviosDoProcesso, aoConcluir, haEnvioEmAndamento };
}

/** Só para os testes e a página de captura: troca o transporte do envio (null volta ao padrão). */
export function definirTransporteDeEnvio(novo: TransporteDeEnvio | null): void {
  transporte = novo ?? transporteDeEnvioPadrao;
}

/** Só para os testes: zera a fila, os ouvintes, o transporte e o aviso de saída. */
export function reiniciarFilaParaTestes(): void {
  for (const t of temporizadores) clearTimeout(t);
  temporizadores.clear();
  for (const s of segredos.values()) s.abort?.abort();
  itens.splice(0, itens.length);
  arquivos.clear();
  segredos.clear();
  ouvintes.clear();
  // O contador NÃO volta a zero: um timer ou uma resposta atrasada de antes do reinício não pode casar com a chave de um item novo.
  transporte = transporteDeEnvioPadrao;
  if (avisoDeSaida && typeof window !== "undefined") window.removeEventListener("beforeunload", avisoDeSaida);
  avisoDeSaida = null;
}
