import type {
  AtualizacaoProcesso,
  EmpresaProcesso,
  Medicamento,
  Processo,
  ProcessoDatas,
  ProcessoDatasPatch,
  ProcessoPatchDTO,
  StatusPagamentoProcesso,
  StatusProcesso,
  StatusProcessoLegado,
  TipoCompraProcesso,
  TransportadoraNacional,
  TransportadoraNacionalPatch,
} from "../../shared/types/processo";
import {
  isDirProtocolo,
  isPagamentoTransportadora,
  isTipoCompra,
  normalizarStatusProcesso,
  TIPO_COMPRA_PADRAO,
} from "../../shared/constants/processos";
import { NUMERO_REMESSA_PADRAO, normalizarNumeroRemessa } from "../../shared/utils/numeroRemessa";
import { lerMedicamento } from "../../shared/utils/laboratorio";
import { statusEfetivo } from "../../shared/utils/compraNacional";
import { num } from "./storeKit";

// Mapeadores puros linha (Supabase, tabela `follow_up`) ↔ modelo Processo —
// sem Supabase/rede, testáveis isoladamente (ver tests/unit/processoMappers.spec.ts).
//
// Mapeamento:
//  - `Processo.datas` (objeto parcial de 12 campos) ↔ 12 colunas soltas (9 de texto + 3 `date`: ms_anexado_em,
//    prazo_anvisa e data_entrega, que gravam NULL quando vazias — `date` não aceita "")
//    (`data_compra_po`, …). Na leitura, `datas` volta como objeto parcial com
//    só as chaves cujas colunas não são NULL (mantém o formato atual).
//  - `Processo.transportadoraNacional` (objeto opcional) ↔ 3 colunas soltas.
//    Se `transportadora_nacional_nome` é NULL, a chave some do objeto (não vira
//    `{}` nem `null`).
//  - `medicamentos` / `atualizacoes` ↔ colunas jsonb, shape direto. Na leitura, cada medicamento sem
//    `laboratorio`/`brand` (item antigo, ou null) volta com "" (lerMedicamento); as outras chaves ficam.
//  - `pendencias` ↔ coluna text[] direto.
//  - Campo opcional ausente no DTO → NULL no banco; coluna NULL no banco →
//    chave OMITIDA no objeto retornado (consistente com os campos serem `?`).
//  - `alertaFornecedorResolvido` (coluna boolean NOT NULL default false): chave
//    omitida quando `false`, incluída como `true` quando `true`. Idem
//    `alertaMandadoResolvido` (coluna `alerta_mandado_resolvido`).

export interface FollowUpRow {
  id: string;
  paciente: string;
  // A coluna antiga `ordem` (text) está CONGELADA: continua no banco, mas nada daqui a lê ou grava (não consta nesta interface).
  // Opcionais na linha: as colunas são aditivas (migrações 20261108160000 e 20261108170000) e linhas de antes não as trazem.
  numero_po?: string | null;
  numero_remessa?: number | null;
  // Opcional: "" = sem pasta. Linhas antigas podem trazer NULL; a leitura trata como "".
  pasta: string | null;
  empresa: EmpresaProcesso;
  consultor: string;
  responsavel_operacional: string | null;
  despachante: string | null;
  fornecedor: string | null;
  transportadora_nacional_nome: string | null;
  transportadora_nacional_cotacao: string | null;
  transportadora_nacional_valor: number | string | null;
  modal_envio: string | null;
  companhia_aerea: string | null;
  numero_awb: string | null;
  // Itens antigos não têm `laboratorio`/`brand` (nem sempre `quantidade`): a leitura é tolerante (lerMedicamento).
  medicamentos: Array<Partial<Medicamento> & Record<string, unknown>> | null;
  // Valor cru do enum: pode ser um dos 5 ou um legado (aguardando_inicio, liberado_parcial, outro). montarProcesso
  // normaliza. `status_outro` é coluna legada: continua no banco, mas nada daqui a lê ou grava.
  status: StatusProcesso | StatusProcessoLegado;
  status_outro?: string | null;
  data_compra_po: string | null;
  data_embarque: string | null;
  abertura_thread: string | null;
  data_chegada_brasil: string | null;
  registro_radar: string | null;
  registro_duimp: string | null;
  registro_lpco: string | null;
  previsao_entrega: string | null;
  suposta_estimativa: string | null;
  // Colunas `date` (AAAA-MM-DD), aditivas (migração 20261117120000): linhas de antes não as trazem.
  ms_anexado_em?: string | null;
  prazo_anvisa?: string | null;
  alerta_anvisa_ciente_prazo?: string | null;
  // Regra do status Entregue (migração 20261123120000): `date` (AAAA-MM-DD) e dois textos com CHECK. Opcionais: linhas de antes
  // (e processos já Entregues) não as trazem / ficam NULL.
  data_entrega?: string | null;
  pagamento_transportadora?: string | null;
  dir_protocolo?: string | null;
  // Instante em que entrou na coluna atual (timestamptz; gatilho follow_up_status_desde, migração 20261118212456). Opcional:
  // linha sem a coluna (ou NULL) vale created_at. Nunca é gravada pelo código (colunasDeDTO não a conhece).
  status_desde?: string | null;
  // Campo "Compra" (migração 20261130150000): NOT NULL DEFAULT 'importacao' no banco. Opcional aqui: linha sem a coluna (banco
  // ainda sem a migração, backup antigo, fake dos testes, que não aplica default) é lida como "importacao".
  compra?: TipoCompraProcesso | null;
  // Cancelamento (migração 20261210175627): 3 colunas NULL. Opcionais: linha sem elas (banco antigo, fake dos testes) = não cancelado.
  // Só os endpoints /cancelar e /reativar as gravam (colunasDeDTO não as conhece).
  cancelado_em?: string | null;
  motivo_cancelamento?: string | null;
  cancelado_por?: string | null;
  local_entrega: string | null;
  numero_processo: string | null;
  pendencias: string[] | null;
  status_pagamento: StatusPagamentoProcesso | null;
  alerta_fornecedor_resolvido: boolean | null;
  alerta_mandado_resolvido: boolean | null;
  atualizacoes: AtualizacaoProcesso[] | null;
  created_at: string;
  updated_at: string;
}

// As 12 datas do processo: chave do DTO → coluna. As 9 primeiras são texto livre; as 3 últimas, `date` (ISO).
const COLUNA_DE_DATA: ReadonlyArray<readonly [keyof ProcessoDatas, string]> = [
  ["dataCompraPO", "data_compra_po"],
  ["dataEmbarque", "data_embarque"],
  ["aberturaThread", "abertura_thread"],
  ["dataChegadaBrasil", "data_chegada_brasil"],
  ["registroRadar", "registro_radar"],
  ["registroDuimp", "registro_duimp"],
  ["registroLpco", "registro_lpco"],
  ["previsaoEntrega", "previsao_entrega"],
  ["supostaEstimativa", "suposta_estimativa"],
  ["msAnexadoEm", "ms_anexado_em"],
  ["prazoAnvisa", "prazo_anvisa"],
  ["dataEntrega", "data_entrega"],
];

// Colunas `date`: não aceitam "" — vazio (ou só espaços) vira NULL. O formato já foi validado (erroDatasIso).
const COLUNAS_DATE = new Set(["ms_anexado_em", "prazo_anvisa", "data_entrega"]);
function valorDeData(coluna: string, valor: string | null | undefined): string | null {
  if (valor == null) return null;
  if (COLUNAS_DATE.has(coluna)) return valor.trim() || null;
  return valor;
}

// Colunas do follow_up a partir das chaves do DTO PRESENTES em `src`. Só inclui
// coluna cuja chave do DTO está em `src` (via `in`) — assim o patch é seletivo
// e o create (que traz todas as chaves relevantes) grava tudo.
//
// Esvaziar um campo opcional = a chave presente com `null` (ou `undefined`) → coluna NULL. Chave
// AUSENTE nunca toca a coluna. Por isso o cliente manda `null` (ver CAMPOS_PROCESSO_LIMPAVEIS): o JSON
// descarta `undefined`, e a chave sumiria.
//
// `opcoes.parcial` (PATCH diferencial do formulário): `datas` e `transportadoraNacional` só tocam as
// colunas das chaves PRESENTES (null limpa). Sem `parcial` (criação e o formato antigo do PATCH) esses
// dois blocos substituem tudo: chave ausente = coluna NULL.
export function colunasDeDTO(src: ProcessoPatchDTO, opcoes: { parcial?: boolean } = {}): Record<string, unknown> {
  const parcial = opcoes.parcial === true;
  const col: Record<string, unknown> = {};

  if ("paciente" in src) col.paciente = src.paciente;
  // Pasta: sem espaços nas pontas; vazia (ou não texto) = "" — nunca NULL.
  if ("pasta" in src) col.pasta = typeof src.pasta === "string" ? src.pasta.trim() : "";
  if ("empresa" in src) col.empresa = src.empresa;
  if ("consultor" in src) col.consultor = src.consultor;
  // Só o status. A coluna legada status_outro NUNCA é gravada (fica como está no banco).
  if ("status" in src) col.status = src.status;

  // Nº Remessa: sempre um inteiro >= 1 (nulo/vazio/0 viram 1). Nunca grava a coluna antiga `ordem` (congelada).
  if ("numeroRemessa" in src) col.numero_remessa = normalizarNumeroRemessa(src.numeroRemessa) ?? NUMERO_REMESSA_PADRAO;
  if ("numeroPo" in src) col.numero_po = src.numeroPo ?? null;
  // Compra: só grava com a chave presente. A coluna é NOT NULL: nunca vai NULL (o endpoint já respondeu 400).
  if ("compra" in src && src.compra !== undefined) col.compra = src.compra;
  if ("responsavelOperacional" in src) col.responsavel_operacional = src.responsavelOperacional ?? null;
  if ("despachante" in src) col.despachante = src.despachante ?? null;
  if ("fornecedor" in src) col.fornecedor = src.fornecedor ?? null;
  if ("modalEnvio" in src) col.modal_envio = src.modalEnvio ?? null;
  if ("companhiaAerea" in src) col.companhia_aerea = src.companhiaAerea ?? null;
  if ("numeroAwb" in src) col.numero_awb = src.numeroAwb ?? null;
  if ("localEntrega" in src) col.local_entrega = src.localEntrega ?? null;
  if ("numeroProcesso" in src) col.numero_processo = src.numeroProcesso ?? null;
  if ("statusPagamento" in src) col.status_pagamento = src.statusPagamento ?? null;
  // Controles do Entregue: vazio/null limpa a coluna. Os valores já foram conferidos (400 no endpoint, nunca 500 da CHECK).
  if ("pagamentoTransportadora" in src) col.pagamento_transportadora = src.pagamentoTransportadora ?? null;
  if ("dirProtocolo" in src) col.dir_protocolo = src.dirProtocolo ?? null;
  if ("alertaFornecedorResolvido" in src) {
    col.alerta_fornecedor_resolvido = src.alertaFornecedorResolvido ?? false;
  }
  if ("alertaMandadoResolvido" in src) {
    col.alerta_mandado_resolvido = src.alertaMandadoResolvido ?? false;
  }

  if ("medicamentos" in src) col.medicamentos = src.medicamentos ?? [];
  if ("pendencias" in src) col.pendencias = src.pendencias ?? [];
  if ("atualizacoes" in src) col.atualizacoes = src.atualizacoes ?? [];

  if ("datas" in src) {
    const d: ProcessoDatasPatch = src.datas ?? {};
    for (const [chave, coluna] of COLUNA_DE_DATA) {
      if (parcial && !(chave in d)) continue; // formato novo: chave ausente = não mexe
      col[coluna] = valorDeData(coluna, d[chave]);
    }
  }

  if ("transportadoraNacional" in src) {
    const t: TransportadoraNacionalPatch | null | undefined = src.transportadoraNacional;
    if (parcial && t) {
      // Sem nome não há transportadora: nome null limpa as três colunas, como esvaziar o bloco todo.
      if ("nome" in t && t.nome == null) {
        col.transportadora_nacional_nome = null;
        col.transportadora_nacional_cotacao = null;
        col.transportadora_nacional_valor = null;
      } else {
        if ("nome" in t) col.transportadora_nacional_nome = t.nome ?? null;
        if ("cotacao" in t) col.transportadora_nacional_cotacao = t.cotacao ?? null;
        if ("valor" in t) col.transportadora_nacional_valor = t.valor ?? null;
      }
    } else {
      col.transportadora_nacional_nome = t?.nome ?? null;
      col.transportadora_nacional_cotacao = t?.cotacao ?? null;
      col.transportadora_nacional_valor = t?.valor ?? null;
    }
  }

  return col;
}

// Cancelamento da linha: SÓ existe com cancelado_em preenchido (sem a data o campo some: nunca um objeto vazio, nem com motivo ou "por"
// soltos). `em` volta em ISO (o timestamptz chega como "...+00:00"); motivo e "por" só com texto.
function lerCancelamento(row: FollowUpRow): Processo["cancelamento"] {
  const bruto = row.cancelado_em;
  if (typeof bruto !== "string" || bruto.trim() === "") return undefined;
  const t = Date.parse(bruto);
  const cancelamento: NonNullable<Processo["cancelamento"]> = { em: Number.isNaN(t) ? bruto : new Date(t).toISOString() };
  if (typeof row.motivo_cancelamento === "string" && row.motivo_cancelamento !== "") cancelamento.motivo = row.motivo_cancelamento;
  if (typeof row.cancelado_por === "string" && row.cancelado_por !== "") cancelamento.por = row.cancelado_por;
  return cancelamento;
}

// Linha do banco → objeto Processo (colunas NULL viram chaves omitidas).
export function montarProcesso(row: FollowUpRow): Processo {
  const datas: ProcessoDatas = {};
  if (row.data_compra_po != null) datas.dataCompraPO = row.data_compra_po;
  if (row.data_embarque != null) datas.dataEmbarque = row.data_embarque;
  if (row.abertura_thread != null) datas.aberturaThread = row.abertura_thread;
  if (row.data_chegada_brasil != null) datas.dataChegadaBrasil = row.data_chegada_brasil;
  if (row.registro_radar != null) datas.registroRadar = row.registro_radar;
  if (row.registro_duimp != null) datas.registroDuimp = row.registro_duimp;
  if (row.registro_lpco != null) datas.registroLpco = row.registro_lpco;
  if (row.previsao_entrega != null) datas.previsaoEntrega = row.previsao_entrega;
  if (row.suposta_estimativa != null) datas.supostaEstimativa = row.suposta_estimativa;
  if (row.ms_anexado_em != null) datas.msAnexadoEm = row.ms_anexado_em;
  if (row.prazo_anvisa != null) datas.prazoAnvisa = row.prazo_anvisa;
  if (row.data_entrega != null) datas.dataEntrega = row.data_entrega;

  // Sempre presente. Sem a coluna (ou valor fora da lista, que a CHECK não deixa existir) = "importacao".
  const compra = isTipoCompra(row.compra) ? row.compra : TIPO_COMPRA_PADRAO;
  const processo: Processo = {
    id: row.id,
    paciente: row.paciente,
    numeroRemessa: normalizarNumeroRemessa(row.numero_remessa) ?? NUMERO_REMESSA_PADRAO, // linha sem a coluna → 1
    pasta: row.pasta ?? "", // NULL de linha antiga = sem pasta
    empresa: row.empresa,
    consultor: row.consultor,
    medicamentos: (row.medicamentos ?? []).map((m) => lerMedicamento(m ?? {})),
    // PONTO ÚNICO da normalização do status legado: toda leitura do servidor (lista, um processo, retorno de
    // PATCH, /chegada, /mover) passa por aqui, então nenhuma tela nem regra do servidor vê um valor fora dos 5.
    // Compra Nacional: o status EFETIVO (statusEfetivo: Entregue, senão Em andamento = elaboracao_fornecedores). Só a leitura
    // muda: o banco guarda o valor que tinha (ex.: Desembaraço de quando era Importação) e o updated_at (a versão) não mexe.
    status: statusEfetivo(normalizarStatusProcesso(row.status), compra),
    datas,
    pendencias: row.pendencias ?? [],
    atualizacoes: (row.atualizacoes ?? []).map((a) => ({ ...a })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    statusDesde: row.status_desde ?? row.created_at,
    compra,
  };

  if (row.numero_po != null) processo.numeroPo = row.numero_po;
  if (row.responsavel_operacional != null) processo.responsavelOperacional = row.responsavel_operacional;
  if (row.despachante != null) processo.despachante = row.despachante;
  if (row.fornecedor != null) processo.fornecedor = row.fornecedor;
  if (row.modal_envio != null) processo.modalEnvio = row.modal_envio;
  if (row.companhia_aerea != null) processo.companhiaAerea = row.companhia_aerea;
  if (row.numero_awb != null) processo.numeroAwb = row.numero_awb;
  if (row.local_entrega != null) processo.localEntrega = row.local_entrega;
  if (row.numero_processo != null) processo.numeroProcesso = row.numero_processo;
  if (row.status_pagamento != null) processo.statusPagamento = row.status_pagamento;
  if (row.alerta_fornecedor_resolvido === true) processo.alertaFornecedorResolvido = true;
  if (row.alerta_mandado_resolvido === true) processo.alertaMandadoResolvido = true;
  if (row.alerta_anvisa_ciente_prazo != null) processo.alertaAnvisaCientePrazo = row.alerta_anvisa_ciente_prazo;
  // Só valores da lista (a CHECK do banco já garante); qualquer outra coisa não deveria existir e vira "não informado".
  if (isPagamentoTransportadora(row.pagamento_transportadora)) {
    processo.pagamentoTransportadora = row.pagamento_transportadora;
  }
  if (isDirProtocolo(row.dir_protocolo)) processo.dirProtocolo = row.dir_protocolo;

  const cancelamento = lerCancelamento(row);
  if (cancelamento) processo.cancelamento = cancelamento;

  if (row.transportadora_nacional_nome != null) {
    const tn: TransportadoraNacional = { nome: row.transportadora_nacional_nome };
    if (row.transportadora_nacional_cotacao != null) tn.cotacao = row.transportadora_nacional_cotacao;
    if (row.transportadora_nacional_valor != null) tn.valor = num(row.transportadora_nacional_valor);
    processo.transportadoraNacional = tn;
  }

  return processo;
}
