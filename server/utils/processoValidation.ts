import {
  ciaAereaValidaParaModal,
  ciasAereasDoModal,
  DATAS_ISO_PROCESSO,
  EMPRESAS_PROCESSO,
  BRAND_ERRO,
  isBrandMedicamento,
  LABORATORIO_ERRO,
  LIMITE_LABORATORIO,
  LIMITE_ATUALIZACAO_DATA,
  LIMITE_ATUALIZACAO_TEXTO,
  LIMITE_ATUALIZACOES_POR_PROCESSO,
  ROTULOS_DIR_PROTOCOLO,
  dirsDoModal,
  isDirProtocolo,
  isPagamentoTransportadora,
  isStatusProcessoLegado,
  isTipoCompra,
  mensagemStatusLegado,
  precisaDespachanteTransportadora,
  STATUS_PROCESSO_ORDER,
  TIPO_COMPRA_ERRO,
} from "../../shared/constants/processos";
import type {
  AtualizacaoProcesso,
  EmpresaProcesso,
  Medicamento,
  NewProcessoDTO,
  ProcessoPatchDTO,
  StatusProcesso,
  TipoCompraProcesso,
} from "../../shared/types/processo";
import { NUMERO_PO_ERRO, normalizarNumeroPo, numeroPoValido } from "../../shared/utils/numeroPo";
import { NUMERO_REMESSA_ERRO, normalizarNumeroRemessa, numeroRemessaValido } from "../../shared/utils/numeroRemessa";
import { normalizarLaboratorio, tamanhoLaboratorio } from "../../shared/utils/laboratorio";
import { ehDataFutura, parseDataISO } from "../../shared/utils/dataBrasilia";
import { controleDirDoModal, dirValidoParaModal, transportadoraDoPagamento } from "../../shared/utils/entregaPadroes";
import { ehNacional, envioEfetivo, STATUS_NACIONAL } from "../../shared/utils/compraNacional";
import { isIdNovoProcessoValido, MENSAGEM_ID_PROCESSO_INVALIDO } from "../../shared/utils/idNovoProcesso";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

// ── Medicamento: Laboratório e Brand ─────────────────────────────────────────────────────────────
// Por item: `laboratorio` é texto (normalizado com normalizarLaboratorio, até LIMITE_LABORATORIO caracteres) e `brand` é
// um dos valores de ROTULOS_BRAND_MEDICAMENTO ou "". Ausente ou null = "" (cliente antigo, de antes destes campos): o
// servidor grava sempre as duas chaves. Qualquer outro tipo, laboratório longo demais ou brand fora da lista = 400.
//
// Por que ausente vira "" (e NÃO "preserva o que já existe no mesmo índice"): toda gravação de `medicamentos` exige a
// `versao` (409 se a linha mudou desde que o formulário abriu), então a linha gravada é exatamente a que o cliente viu.
// Um cliente antigo reenvia os itens que recebeu com todas as chaves (`...item`), inclusive laboratorio/brand se já
// existiam; item sem as chaves é item novo ou item que não as tinha. Já "preservar por índice" grudaria o laboratório
// no medicamento errado quando a pessoa remove ou reordena itens (o índice desloca).

function isLaboratorioAceito(valor: unknown): boolean {
  if (valor === undefined || valor === null) return true;
  return typeof valor === "string" && tamanhoLaboratorio(valor) <= LIMITE_LABORATORIO;
}

function isBrandAceito(valor: unknown): boolean {
  return valor === undefined || valor === null || valor === "" || isBrandMedicamento(valor);
}

function isMedicamento(value: unknown): value is Medicamento {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.nome === "string" &&
    isOptionalString(v.dosagem) &&
    isOptionalString(v.quantidade) &&
    isLaboratorioAceito(v.laboratorio) &&
    isBrandAceito(v.brand)
  );
}

// Mensagem própria do 400 para Laboratório/Brand inválidos em algum item (POST ou PATCH), ou null. O resto da forma
// dos itens continua conferido por isValidProcessoPayload/isValidProcessoPatch.
export function erroCamposMedicamento(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const lista = (body as Record<string, unknown>).medicamentos;
  if (!Array.isArray(lista)) return null;
  for (const item of lista) {
    if (!item || typeof item !== "object") continue;
    const v = item as Record<string, unknown>;
    if (!isLaboratorioAceito(v.laboratorio)) return LABORATORIO_ERRO;
    if (!isBrandAceito(v.brand)) return BRAND_ERRO;
  }
  return null;
}

// Itens para gravar: as chaves de sempre intactas, mais `laboratorio` normalizado e `brand` ("" quando ausente/null).
export function medicamentosCanonicos(lista: readonly Medicamento[]): Medicamento[] {
  return lista.map((item) => ({
    ...item,
    laboratorio: normalizarLaboratorio(item.laboratorio),
    brand: isBrandMedicamento(item.brand) ? item.brand : "",
  }));
}

// data: string (aceita vazia); texto: string não vazia após trim; ambos com limite de tamanho (os
// limites têm folga sobre os maiores valores já existentes em produção — ver shared/constants).
function isAtualizacao(value: unknown): value is AtualizacaoProcesso {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.data === "string" &&
    v.data.length <= LIMITE_ATUALIZACAO_DATA &&
    isNonEmptyString(v.texto) &&
    v.texto.length <= LIMITE_ATUALIZACAO_TEXTO
  );
}

export function isValidAtualizacoes(value: unknown): value is AtualizacaoProcesso[] {
  return Array.isArray(value) && value.length <= LIMITE_ATUALIZACOES_POR_PROCESSO && value.every(isAtualizacao);
}

// `versao` = o updated_at que o cliente viu (string opaca, devolvida do servidor sem conversão).
export function isVersaoValida(value: unknown): value is string {
  return isNonEmptyString(value);
}

// Mensagem do 400 quando o PATCH com listas chega sem `versao` (cliente antigo, sem a conferência).
export const MENSAGEM_VERSAO_AUSENTE = "Atualize a página (Ctrl+Shift+R) e tente de novo.";

// O PATCH traz uma das LISTAS (`atualizacoes`, `pendencias` ou `medicamentos`) → exige `versao`
// (conferência de versão). Cada lista é gravada INTEIRA (substitui a da linha), então duas pessoas editando
// a mesma lista ao mesmo tempo perderiam o que a outra fez. Sem nenhuma das três a versão não é exigida
// (pagamento, alertas, campos simples do formulário seguem como estavam).
export function patchExigeVersao(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  return b.atualizacoes !== undefined || b.pendencias !== undefined || b.medicamentos !== undefined;
}

function isValidDatas(value: unknown): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Transportadora do PATCH com `parcial: true`: todas as chaves opcionais; `null` limpa. `nome`, quando
// presente, é texto não vazio ou null (nome vazio não existe: o cliente manda null).
function isValidTransportadoraParcial(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const nomeOk = v.nome === undefined || v.nome === null || isNonEmptyString(v.nome);
  const cotacaoOk = v.cotacao === undefined || v.cotacao === null || typeof v.cotacao === "string";
  const valorOk = v.valor === undefined || v.valor === null || (typeof v.valor === "number" && Number.isFinite(v.valor));
  return nomeOk && cotacaoOk && valorOk;
}

// Datas do PATCH com `parcial: true`: cada valor é texto ou null (null limpa a coluna).
function isValidDatasParcial(value: unknown): boolean {
  if (!isValidDatas(value)) return false;
  return Object.values(value as Record<string, unknown>).every((v) => v === null || typeof v === "string");
}

function isValidTransportadora(value: unknown): boolean {
  if (value === undefined) return true;
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.nome === "string" &&
    isOptionalString(v.cotacao) &&
    (v.valor === undefined || typeof v.valor === "number")
  );
}

// ── Status ──────────────────────────────────────────────────────────────────────────────────────
// Só os 5 (STATUS_PROCESSO_ORDER). Um status que saiu do app (aguardando_inicio, liberado_parcial, outro) tem
// mensagem própria, para quem vier de uma aba antiga entender o 400. `statusOutro` não existe mais: se chegar, é
// ignorado (nunca é gravado), sem erro.

// Mensagem do 400 para um status legado no corpo (POST ou PATCH), ou null.
export function erroStatusLegado(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const status = (body as Record<string, unknown>).status;
  return isStatusProcessoLegado(status) ? mensagemStatusLegado(status) : null;
}

// ── Compra (Importação | Nacional) ──────────────────────────────────────────────────────────────────
// Campo simples. Ausente = POST grava "importacao" e PATCH não mexe. Presente, só vale um dos dois valores: null, "" e qualquer
// outra coisa viram 400 (a coluna é NOT NULL; não há o que "limpar") — nunca chegam ao Postgres, que devolveria 500.

// Mensagem de erro da Compra do corpo (POST ou PATCH), ou null se válida ou ausente.
export function erroTipoCompra(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const valor = (body as Record<string, unknown>).compra;
  return valor === undefined || isTipoCompra(valor) ? null : TIPO_COMPRA_ERRO;
}

// A Compra que o processo terá depois do pedido: a do corpo (quando é um valor válido), senão a gravada (`gravada`: undefined no
// POST, onde a ausência vale "importacao").
export function compraResultante(
  body: unknown,
  gravada: TipoCompraProcesso | null | undefined,
): TipoCompraProcesso | null | undefined {
  const valor = body && typeof body === "object" ? (body as Record<string, unknown>).compra : undefined;
  return isTipoCompra(valor) ? valor : gravada;
}

// ── Status da compra Nacional ───────────────────────────────────────────────────────────────────────────
// O Nacional só tem 2 status (STATUS_NACIONAL): Em andamento (gravado como elaboracao_fornecedores) e Entregue. Um PEDIDO que
// traz outro status (Em trânsito, Desembaraço, Liberado) para um processo que fica Nacional é 400. Pedido SEM status (ex.: só
// trocar a Compra de um processo em Desembaraço) não é recusado nem regrava o status: o valor antigo fica no banco e a leitura
// o mostra como Em andamento (statusEfetivo, em montarProcesso).

export const ERRO_STATUS_NACIONAL = "Compra nacional só aceita os status Em andamento e Entregue.";

// Mensagem do 400 quando a compra resultante é Nacional e o pedido traz um status fora dos 2; null nos outros casos (status
// ausente, Importação).
export function erroStatusDoNacional(status: unknown, compra: TipoCompraProcesso | null | undefined): string | null {
  if (status === undefined || !ehNacional({ compra })) return null;
  return STATUS_NACIONAL.some((s) => s.valor === status) ? null : ERRO_STATUS_NACIONAL;
}

// ── Datas ISO (MS Anexado em, Prazo da ANVISA) ─────────────────────────────────────────────────────
// Colunas `date`: só aceitam "AAAA-MM-DD" que exista (parseDataISO). Vazio/null/ausente = sem data (NULL). Qualquer
// outra coisa vira 400 com mensagem clara aqui — nunca chega ao Postgres (que devolveria 500).

// Mensagem do 400 para a primeira data ISO inválida em `body.datas` (POST ou PATCH), ou null.
export function erroDatasIso(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const datas = (body as Record<string, unknown>).datas;
  if (!datas || typeof datas !== "object" || Array.isArray(datas)) return null; // formato do bloco: isValidDatas
  for (const { chave, rotulo } of DATAS_ISO_PROCESSO) {
    const valor = (datas as Record<string, unknown>)[chave];
    if (valor === undefined || valor === null) continue;
    if (typeof valor !== "string") return `${rotulo}: data inválida. Use AAAA-MM-DD.`;
    const texto = valor.trim();
    if (texto !== "" && !parseDataISO(texto)) return `${rotulo}: data inválida ("${texto.slice(0, 20)}"). Use AAAA-MM-DD.`;
  }
  return null;
}

// ── Entrega: Data de entrega, Pagamento da transportadora e DIR e Protocolo ───────────────────────────
// A Data de entrega é coluna `date` (formato conferido por erroDatasIso); aqui: nunca futura (hoje de Brasília). Os dois controles
// são texto com CHECK no banco: valor fora da lista, ou combinação inválida com o envio/transportadora, vira 400 com mensagem
// clara — nunca o 500 da CHECK. A combinação é a EFETIVA (valor do corpo, senão o gravado), como erroModalCiaNoPatch.

export const MENSAGEM_DATA_ENTREGA_FUTURA = "Data de entrega: não pode ser uma data futura.";
export const ERRO_PAGAMENTO_TRANSPORTADORA = "Pagamento da transportadora inválido. Opções: Pendente ou Pago.";
export const ERRO_PAGAMENTO_SEM_TRANSPORTADORA =
  "Pagamento da transportadora só vale com a transportadora AJC ou Doctor (e um envio que use transportadora).";
export const ERRO_DIR_PROTOCOLO = `DIR e Protocolo inválido. Opções: ${Object.values(ROTULOS_DIR_PROTOCOLO).join(", ")}.`;
export const ERRO_DIR_SEM_COURIER = "DIR e Protocolo só vale com o envio Courier Simples ou Courier Formal.";

// Valores dos dois controles fora da lista (POST ou PATCH), ou null. Ausente, null e undefined sempre valem (limpar/não tocar).
export function erroValoresEntrega(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const pagamento = b.pagamentoTransportadora;
  if (pagamento !== undefined && pagamento !== null && !isPagamentoTransportadora(pagamento)) {
    return ERRO_PAGAMENTO_TRANSPORTADORA;
  }
  const dir = b.dirProtocolo;
  if (dir !== undefined && dir !== null && !isDirProtocolo(dir)) return ERRO_DIR_PROTOCOLO;
  return null;
}

// `datas.dataEntrega` do corpo: undefined = chave ausente; null = vazia (limpa); texto = a data, sem espaços nas pontas.
export function dataEntregaDoCorpo(body: unknown): string | null | undefined {
  if (!body || typeof body !== "object") return undefined;
  const datas = (body as Record<string, unknown>).datas;
  if (!datas || typeof datas !== "object" || Array.isArray(datas)) return undefined;
  if (!("dataEntrega" in datas)) return undefined;
  const valor = (datas as Record<string, unknown>).dataEntrega;
  if (typeof valor !== "string") return null;
  return valor.trim() === "" ? null : valor.trim();
}

// Data de entrega no futuro (depois de hoje em Brasília) no corpo (POST ou PATCH), ou null. `erroDatasIso` já barrou formato inválido.
export function erroDataEntregaFutura(body: unknown, agora: Date = new Date()): string | null {
  const data = dataEntregaDoCorpo(body);
  return typeof data === "string" && ehDataFutura(data, agora) ? MENSAGEM_DATA_ENTREGA_FUTURA : null;
}

// O corpo (POST ou PATCH) mexe no envio ou em algum dos controles? Só então a combinação é conferida (e a linha, lida).
export function patchTocaControlesEntrega(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  return "pagamentoTransportadora" in body || "dirProtocolo" in body || "modalEnvio" in body;
}

// Nome da transportadora EFETIVO: o do corpo, senão o gravado. `transportadoraNacional: null` limpa o nome; objeto com `nome`
// grava esse nome; objeto sem `nome` só existe no formato `parcial` (mantém o gravado; sem `parcial` o bloco todo é
// substituído e a ausência do nome o limpa), como colunasDeDTO.
export function nomeTransportadoraEfetivo(
  body: Record<string, unknown>,
  gravado: string | null | undefined,
  parcial: boolean = body.parcial === true,
): string | null | undefined {
  const t = body.transportadoraNacional;
  if (t === undefined) return gravado;
  if (t === null || typeof t !== "object") return null;
  const objeto = t as Record<string, unknown>;
  if ("nome" in objeto) return typeof objeto.nome === "string" ? objeto.nome : null;
  return parcial ? gravado : null;
}

export interface EntregaArmazenada {
  modalEnvio?: string | null;
  transportadoraNome?: string | null;
  dirProtocolo?: string | null;
  // A Compra gravada: com ela (ou a do corpo) Nacional, o envio efetivo é "sem Envio" (envioEfetivo).
  compra?: TipoCompraProcesso | null;
}

// Combinação inválida entre os controles e o envio/transportadora EFETIVOS, ou null. `armazenado` = a linha gravada (null no POST).
//  - Pagamento: só se o corpo o define (não nulo) e a transportadora se aplica (envio mostra a transportadora E nome AJC/Doctor).
//    Trocar a transportadora/envio com um valor já gravado não dá erro (o dado só fica oculto, nada se apaga).
//  - DIR: o valor efetivo precisa valer para o envio EFETIVO (Courier Formal rejeita pegar_dir_protocolo e dir_protocolo; Courier
//    Simples rejeita pegar_dir). Sem Courier, só dá erro se o corpo o define; um valor gravado fica oculto.
// O envio é o EFETIVO: na compra Nacional (a do corpo, senão a gravada) é "sem Envio", mesmo com um Envio no corpo ou no banco
// (envioEfetivo). Então o Nacional segue a regra de sempre do processo sem Envio: pagamento pelo nome (AJC/Doctor) e DIR no
// corpo = 400 (ERRO_DIR_SEM_COURIER); DIR só gravado fica oculto, intocado.
export function erroCombinacaoEntrega(body: unknown, armazenado: EntregaArmazenada | null): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const gravado = armazenado ?? {};
  const modalBruto = "modalEnvio" in b ? b.modalEnvio : gravado.modalEnvio;
  const modal = envioEfetivo({
    compra: compraResultante(b, gravado.compra),
    modalEnvio: typeof modalBruto === "string" ? modalBruto : null,
  }) ?? null;

  if (b.pagamentoTransportadora !== undefined && b.pagamentoTransportadora !== null) {
    const nome = nomeTransportadoraEfetivo(b, gravado.transportadoraNome);
    if (!precisaDespachanteTransportadora(modal) || transportadoraDoPagamento(nome) === null) {
      return ERRO_PAGAMENTO_SEM_TRANSPORTADORA;
    }
  }

  const dir = "dirProtocolo" in b ? b.dirProtocolo : gravado.dirProtocolo;
  if (dir !== undefined && dir !== null) {
    if (controleDirDoModal(modal) === null) {
      if (b.dirProtocolo !== undefined && b.dirProtocolo !== null) return ERRO_DIR_SEM_COURIER;
    } else if (!dirValidoParaModal(modal, dir)) {
      const opcoes = dirsDoModal(modal).map((v) => ROTULOS_DIR_PROTOCOLO[v]);
      return `DIR e Protocolo inválido para o envio ${modal}. Opções: ${opcoes.join(", ")}.`;
    }
  }
  return null;
}

// ── Cia. aérea × modal de envio ─────────────────────────────────────────────────────────────────
// A cia é opcional, mas, se vier preenchida, precisa ser uma das cias do modal (shared/constants).

function textoVazioSeNulo(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

// Mensagem de erro da combinação modal × cia, ou null se for válida. Cia vazia é sempre válida.
function erroModalCia(modal: unknown, cia: unknown): string | null {
  if (cia === undefined || cia === null) return null;
  if (typeof cia !== "string") return "Cia. aérea inválida.";
  if (cia.trim() === "") return null;

  const modalTexto = typeof modal === "string" ? modal : "";
  if (modalTexto.trim() === "") return "Escolha o envio antes da cia. aérea.";
  if (ciaAereaValidaParaModal(modalTexto, cia)) return null;

  const opcoes = ciasAereasDoModal(modalTexto);
  return opcoes.length
    ? `Cia. aérea inválida para o envio ${modalTexto}. Opções: ${opcoes.join(", ")}.`
    : `Cia. aérea inválida para o envio ${modalTexto}.`;
}

// Valor canônico da cia para gravar: texto sem espaços nas pontas; vazio → null; ausente → ausente.
export function ciaAereaCanonica(valor: unknown): string | null | undefined {
  if (valor === undefined) return undefined;
  const texto = textoVazioSeNulo(valor);
  return texto === "" ? null : texto;
}

// POST: cia preenchida exige modal preenchido e compatível.
export function erroModalCiaNoPost(body: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>;
  return erroModalCia(b.modalEnvio, b.companhiaAerea);
}

// O PATCH mexe em modal ou cia? Só então a combinação é conferida (e a linha armazenada é lida).
export function patchTocaModalOuCia(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  return "modalEnvio" in body || "companhiaAerea" in body;
}

export interface ModalCiaArmazenados {
  modalEnvio?: string | null;
  companhiaAerea?: string | null;
}

// PATCH: combinação efetiva = valor do patch (se a chave está presente) senão o armazenado.
// - `parcial: true` (formulário atual): basta o patch tocar modal OU cia; confere a combinação efetiva.
// - Sem `parcial` (aba velha reenviando tudo): só confere se modal ou cia DIFEREM do armazenado — o que
//   é igual ao armazenado não é conferido, para dado antigo inválido não travar a gravação.
export function erroModalCiaNoPatch(body: unknown, armazenado: ModalCiaArmazenados): string | null {
  if (!patchTocaModalOuCia(body)) return null;
  const b = body as Record<string, unknown>;
  const temModal = "modalEnvio" in b;
  const temCia = "companhiaAerea" in b;

  if (b.parcial !== true) {
    const modalMudou = temModal && textoVazioSeNulo(b.modalEnvio) !== textoVazioSeNulo(armazenado.modalEnvio);
    const ciaMudou = temCia && textoVazioSeNulo(b.companhiaAerea) !== textoVazioSeNulo(armazenado.companhiaAerea);
    if (!modalMudou && !ciaMudou) return null;
  }

  const modal = temModal ? b.modalEnvio : armazenado.modalEnvio;
  const cia = temCia ? b.companhiaAerea : armazenado.companhiaAerea;
  return erroModalCia(modal, cia);
}

// ── PO ───────────────────────────────────────────────────────────────────────────────
// Opcional. Vazio/ausente/null é sempre válido; preenchido, é normalizado (maiúsculas, sem espaços; "PO" sozinho
// vira null) e precisa ser o PO COMPLETO no formato da DIR, PO26-10-0471 (incompleto é recusado). A regra vive em
// shared/utils/numeroPo.ts, a mesma da DIR.

// Mensagem de erro do PO do corpo (POST ou PATCH), ou null se válido/ausente. PATCH sem a chave não confere.
export function erroNumeroPo(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("numeroPo" in body)) return null;
  const valor = (body as Record<string, unknown>).numeroPo;
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "string") return NUMERO_PO_ERRO;
  return numeroPoValido(valor) ? null : NUMERO_PO_ERRO;
}

// Valor para gravar: normalizado; vazio → null; chave ausente → undefined (não toca a coluna).
export function numeroPoCanonico(valor: unknown): string | null | undefined {
  if (valor === undefined) return undefined;
  return typeof valor === "string" ? normalizarNumeroPo(valor) : null;
}

// ── Nº Remessa ──────────────────────────────────────────────────────────────────────────────────
// Inteiro >= 1 (até 2147483647). POST: ausente = 1. PATCH: ausente = não mexe. null ou "" = 1 nos dois. A regra
// vive em shared/utils/numeroRemessa.ts (a mesma do formulário).

// Mensagem de erro do Nº Remessa do corpo (POST ou PATCH), ou null se válido/ausente.
export function erroNumeroRemessa(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("numeroRemessa" in body)) return null;
  const valor = (body as Record<string, unknown>).numeroRemessa;
  if (valor === undefined) return null;
  return numeroRemessaValido(valor) ? null : NUMERO_REMESSA_ERRO;
}

// Mensagem de erro do `id` enviado pelo cliente na criação (POST), ou null se ausente (undefined/null) ou válido
// (`proc_` + UUID em minúsculas). Qualquer outro valor (texto fora do formato, vazio, número) = erro (400).
export function erroIdProcesso(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("id" in body)) return null;
  const valor = (body as Record<string, unknown>).id;
  if (valor === undefined || valor === null) return null;
  return isIdNovoProcessoValido(valor) ? null : MENSAGEM_ID_PROCESSO_INVALIDO;
}

// Valor para gravar: inteiro >= 1 (null/""/0 → 1); chave ausente (ou inválida, já barrada antes) → undefined.
export function numeroRemessaCanonico(valor: unknown): number | undefined {
  if (valor === undefined) return undefined;
  return normalizarNumeroRemessa(valor);
}

// ── Pasta ───────────────────────────────────────────────────────────────────────────────────────
// Opcional: processo sem pasta é gravado como "" (texto vazio, NUNCA null). POST: ausente, "" ou só espaços = "".
// PATCH: ausente = não mexe; "" ou só espaços = limpa (grava ""). Qualquer outro tipo (null, número...) = 400.

// A pasta do corpo é aceitável? (ausente ou texto, vazio incluído).
function isPastaAceita(valor: unknown): boolean {
  return valor === undefined || typeof valor === "string";
}

// Valor para gravar: sem espaços nas pontas (vazio = ""); chave ausente → undefined (não toca a coluna).
export function pastaCanonica(valor: unknown): string | undefined {
  if (valor === undefined) return undefined;
  return typeof valor === "string" ? valor.trim() : "";
}

export function isValidProcessoPayload(body: unknown): body is NewProcessoDTO {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  return (
    isNonEmptyString(b.paciente) &&
    isPastaAceita(b.pasta) &&
    EMPRESAS_PROCESSO.includes(b.empresa as EmpresaProcesso) &&
    // Consultor: só a forma aqui (texto não vazio). Que seja um consultor ATIVO do Cadastro (ou o valor já gravado) é conferido
    // pelos handlers, que leem o Cadastro (server/utils/consultoresCadastro.ts).
    isNonEmptyString(b.consultor) &&
    STATUS_PROCESSO_ORDER.includes(b.status as StatusProcesso) &&
    Array.isArray(b.medicamentos) &&
    b.medicamentos.every(isMedicamento) &&
    Array.isArray(b.pendencias) &&
    b.pendencias.every((v) => typeof v === "string") &&
    isValidAtualizacoes(b.atualizacoes) &&
    isValidDatas(b.datas) &&
    isValidTransportadora(b.transportadoraNacional)
  );
}

export function isValidProcessoPatch(body: unknown): body is ProcessoPatchDTO {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;

  if (b.paciente !== undefined && !isNonEmptyString(b.paciente)) return false;
  if (!isPastaAceita(b.pasta)) return false;
  if (b.empresa !== undefined && !EMPRESAS_PROCESSO.includes(b.empresa as EmpresaProcesso)) return false;
  if (b.consultor !== undefined && !isNonEmptyString(b.consultor)) return false;
  if (b.status !== undefined && !STATUS_PROCESSO_ORDER.includes(b.status as StatusProcesso)) return false;
  if (b.medicamentos !== undefined && (!Array.isArray(b.medicamentos) || !b.medicamentos.every(isMedicamento))) {
    return false;
  }
  if (b.pendencias !== undefined && (!Array.isArray(b.pendencias) || !b.pendencias.every((v) => typeof v === "string"))) {
    return false;
  }
  if (b.atualizacoes !== undefined && !isValidAtualizacoes(b.atualizacoes)) return false;
  if (patchExigeVersao(b) && !isVersaoValida(b.versao)) return false;
  if (b.versao !== undefined && !isVersaoValida(b.versao)) return false;
  if (b.parcial !== undefined && typeof b.parcial !== "boolean") return false;
  const parcial = b.parcial === true;
  if (b.datas !== undefined && !(parcial ? isValidDatasParcial(b.datas) : isValidDatas(b.datas))) return false;
  // `null` = esvaziar o bloco (limpa nome, cotação e valor). Só o PATCH aceita; o POST não. Com
  // `parcial`, o objeto pode trazer só as chaves alteradas; sem ele, é o formato completo de sempre.
  if (
    b.transportadoraNacional !== undefined &&
    b.transportadoraNacional !== null &&
    !(parcial ? isValidTransportadoraParcial(b.transportadoraNacional) : isValidTransportadora(b.transportadoraNacional))
  ) {
    return false;
  }
  if (b.alertaMandadoResolvido !== undefined && typeof b.alertaMandadoResolvido !== "boolean") return false;

  return true;
}
