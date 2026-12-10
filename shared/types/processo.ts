// Brand do medicamento (select do formulário). Valores internos sem acento; os rótulos ficam em
// ROTULOS_BRAND_MEDICAMENTO (shared/constants/processos.ts). "" = não informado.
export type BrandMedicamento = "bioequivalente" | "referencia";

export interface Medicamento {
  nome: string;
  dosagem?: string;
  quantidade?: string;
  // Texto livre, opcional ("" = não informado). Cada palavra com a 1ª letra maiúscula (normalizarLaboratorio,
  // shared/utils/laboratorio.ts), até LIMITE_LABORATORIO caracteres. Item antigo sem a chave é lido como "".
  laboratorio: string;
  // Opcional ("" = não informado). Item antigo sem a chave é lido como "".
  brand: BrandMedicamento | "";
}

export interface AtualizacaoProcesso {
  data: string; // texto livre, ex: "31/08" ou "2026-08-31"
  texto: string;
}

export interface TransportadoraNacional {
  nome: string;
  cotacao?: string;
  valor?: number;
}

// Os 5 status do fluxo (a ordem e os rótulos ficam em shared/constants/processos.ts). `elaboracao_fornecedores`
// é o valor gravado de "Na origem" (o nome interno não muda: é o valor do enum no Postgres).
export type StatusProcesso = "elaboracao_fornecedores" | "em_transito" | "desembaraco" | "liberado" | "entregue";

// Valores que ainda existem no enum do Postgres (valor de enum não se remove), mas SAÍRAM do app: nunca são
// gravados (o servidor recusa com 400) e, na leitura, viram um dos 5 (ver normalizarStatusProcesso).
export type StatusProcessoLegado = "aguardando_inicio" | "liberado_parcial" | "outro";

export type EmpresaProcesso = "FARMAURORA" | "MAINZFARMA";

// O consultor do processo é TEXTO: o nome de um consultor do Cadastro (lista "consultores", Configurações → Cadastros), a única
// fonte de consultores do sistema. Valor antigo que não está na lista ativa continua válido no registro (ver
// shared/utils/consultorRegra.ts). Também é o tipo do nome de consultor das contas (RBAC).

// Tipo usado apenas pra montar as opções do select — o campo Processo.modalEnvio
// em si fica com tipo largo (string), porque registros migrados do doc antigo têm
// modalEnvio "Courier" (valor legado que não existe mais aqui). Ver nota em
// Processo.modalEnvio mais abaixo.
export type ModalEnvio = "Air Cargo" | "Courier Formal" | "Courier Simples";

// Idem: tipo usado só pras opções do select de Fornecedor. "Outro" é o valor
// sentinela do select quando o usuário escolhe digitar um fornecedor fora da
// lista fixa — o que é salvo em Processo.fornecedor nesse caso é o texto
// digitado, nunca a string literal "Outro" (ver ProcessoFormModal.vue).
export type FornecedorProcesso =
  | "Beldimed - Bélgica"
  | "Pharyx - China"
  | "Poros - Turquia"
  | "Speciality - Índia"
  | "Outro";

export type StatusPagamentoProcesso = "pago" | "pendente";

// Campo "Compra" do processo. Valores internos sem acento; os rótulos ("Importação", "Nacional") ficam em
// ROTULOS_TIPO_COMPRA (shared/constants/processos.ts). O nome NÃO pode ser `Compra`: é o tipo do módulo Compras (shared/types/compra.ts).
// Independe do fornecedor "Nacional" e da transportadora nacional.
export type TipoCompraProcesso = "importacao" | "nacional";

// Pagamento da TRANSPORTADORA nacional (AJC ou Doctor) de um processo Entregue. Não confundir com StatusPagamentoProcesso (o
// pagamento ao FORNECEDOR). O valor é o mesmo para as duas transportadoras: o rótulo "AJC pendente" / "Doctor pago" vem do
// NOME da transportadora. Ver shared/utils/entregaPadroes.ts.
export type PagamentoTransportadoraProcesso = "pendente" | "pago";

// "DIR e Protocolo" de um processo Entregue com envio Courier. Courier Simples usa pegar_dir_protocolo / dir_no_drive /
// dir_protocolo; Courier Formal usa SÓ pegar_dir / dir_no_drive (o protocolo vem da AJC). Pendente = pegar_*; concluído =
// dir_no_drive e dir_protocolo. Ver DIRS_POR_MODAL (shared/constants/processos.ts).
export type DirProtocoloProcesso = "pegar_dir_protocolo" | "pegar_dir" | "dir_no_drive" | "dir_protocolo";

export interface ProcessoDatas {
  dataCompraPO?: string;
  dataEmbarque?: string;
  aberturaThread?: string;
  dataChegadaBrasil?: string;
  registroRadar?: string;
  registroDuimp?: string;
  registroLpco?: string;
  previsaoEntrega?: string;
  supostaEstimativa?: string;
  // As três datas abaixo são DATA COMPLETA ("AAAA-MM-DD", colunas `date`), diferente das 9 acima (texto livre "DD/MM",
  // "DD/MM/AAAA" ou com anotação). Ver DATAS_ISO_PROCESSO (shared/constants/processos.ts).
  msAnexadoEm?: string; // dia em que o despachante anexou o Mandado de Segurança
  prazoAnvisa?: string; // prazo que a ANVISA tem para responder
  dataEntrega?: string; // dia em que o processo foi entregue (nunca futuro; obrigatória ao virar Entregue)
}

export interface Processo {
  id: string;
  paciente: string;
  // Nº Remessa (rótulo da tela "Nº Remessa"): inteiro >= 1, SEMPRE presente (processo novo = 1). Substitui o antigo
  // `ordem` ("Ordem 2"), cuja coluna ficou congelada no banco. Ver shared/utils/numeroRemessa.ts.
  numeroRemessa: number;
  // PO, rótulo da tela "PO". Só o PO completo no formato da DIR, ex.: "PO26-10-0471" (ou ausente).
  // Não confundir com o Nº Remessa. Ver shared/utils/numeroPo.ts.
  numeroPo?: string;
  pasta: string; // ex: "2026 - 234" (renomeado de "codigo"). OPCIONAL no formulário: "" = sem pasta (nunca null)
  empresa: EmpresaProcesso;
  consultor: string;
  responsavelOperacional?: string; // Bruno, Rebeca
  despachante?: string; // a EMPRESA do Cadastro de despachantes (texto), ou o valor gravado antes dele (nome de pessoa, legado)
  fornecedor?: string; // um dos FornecedorProcesso, texto livre quando "Outro", ou valor legado
  transportadoraNacional?: TransportadoraNacional;
  // string livre (não ModalEnvio) pelo mesmo motivo de despachante/fornecedor:
  // registros migrados têm modalEnvio "Courier", valor que não existe mais no
  // enum novo (ModalEnvio). Não reclassificar automaticamente — só a Cris decide
  // Simples vs Formal pra cada processo legado.
  modalEnvio?: string;
  companhiaAerea?: string;
  numeroAwb?: string;
  medicamentos: Medicamento[];
  // Sempre um dos 5 (o servidor normaliza o legado na leitura). O antigo texto livre do status "Outro"
  // (coluna status_outro) saiu do app: a coluna fica intocada no banco e nada a lê ou grava.
  status: StatusProcesso;
  datas: ProcessoDatas;
  localEntrega?: string;
  numeroProcesso?: string;
  pendencias: string[];
  statusPagamento?: StatusPagamentoProcesso;
  // Controles do status Entregue (ver shared/utils/entregaPadroes.ts). Ausentes = não informado; Entregue antigo não os tem.
  // Sair de Entregue NÃO os limpa. O servidor preenche o padrão ao virar Entregue, só em campo vazio.
  pagamentoTransportadora?: PagamentoTransportadoraProcesso;
  dirProtocolo?: DirProtocoloProcesso;
  // true = usuário marcou manualmente o alerta de prazo de fornecedor como
  // resolvido pra este processo, suprimindo a notificação mesmo que o prazo
  // já tenha passado (ver app/utils/prazoFornecedor.ts).
  alertaFornecedorResolvido?: boolean;
  // true = o alerta "solicitar Mandado de Segurança" (7 dias após o registro do LPCO) foi
  // resolvido pra este processo, some do sino pra todos (ver app/utils/prazoMandado.ts).
  alertaMandadoResolvido?: boolean;
  // Prazo da ANVISA ("AAAA-MM-DD") para o qual alguém deu "Ciente" no aviso "Prazo limite pra Manifestação da ANVISA".
  // O aviso some enquanto for IGUAL a datas.prazoAnvisa (ver shared/utils/avisoPrazoAnvisa.ts). Só o endpoint
  // POST /api/processos/:id/anvisa-ciente grava; o formulário e o PATCH nunca mexem.
  alertaAnvisaCientePrazo?: string;
  atualizacoes: AtualizacaoProcesso[];
  createdAt: string;
  updatedAt: string;
  // Instante (ISO) em que o processo entrou na coluna (status normalizado) em que está agora: base da ordem do Kanban.
  // Quem grava é o gatilho do banco (follow_up_status_desde): o código NUNCA o grava. O mapper preenche com
  // `status_desde ?? created_at`; opcional aqui para tolerar linhas/fixtures sem a coluna.
  statusDesde?: string;
  // "Compra". O mapper SEMPRE preenche (linha sem a coluna vale "importacao"); opcional aqui, como statusDesde, para tolerar
  // fixtures sem o campo e porque ele é opcional na criação (ausente = "importacao"). Para saber se é compra nacional,
  // compare SEMPRE `compra === "nacional"`, nunca `!== "importacao"` (ausente também é importação).
  compra?: TipoCompraProcesso;
  // Cancelamento (colunas cancelado_em, motivo_cancelamento e cancelado_por; migração 20261210175627). Ausente = o processo NÃO está
  // cancelado: a chave só existe quando há `em`. O status NÃO muda ao cancelar (reativar devolve o processo a ele). Para saber se está
  // cancelado use SEMPRE ehCancelado (shared/utils/cancelamento.ts). `em` = instante ISO; `motivo` (opcional, até 300 caracteres) e
  // `por` (nome de quem cancelou) só existem quando preenchidos. Só os endpoints de cancelar e reativar o gravam.
  cancelamento?: { em: string; motivo?: string; por?: string };
}

// `numeroRemessa` é opcional na criação: ausente = 1 (o servidor preenche).
// `id` é opcional na criação: o formulário "Novo processo" gera `proc_<uuid>` UMA vez ao abrir (shared/utils/idNovoProcesso.ts)
// e reenvia o mesmo em tentativas repetidas; o 2º POST com o mesmo id recebe 409 (nunca cria outro). Ausente = o servidor gera.
// `cancelamento` fica de fora (como statusDesde): não se cria nem se edita um processo cancelado por este contrato.
export type NewProcessoDTO = Omit<Processo, "id" | "createdAt" | "updatedAt" | "numeroRemessa" | "statusDesde" | "cancelamento"> & {
  numeroRemessa?: number;
  id?: string;
};

// Payload de edição não inclui `atualizacoes` — a timeline é gerenciada à parte,
// via ProcessoDetail (campo rápido de atualização), pra não sobrescrever entradas
// já registradas quando o usuário só edita outros campos por este formulário.
export type ProcessoFormUpdatePayload = Omit<NewProcessoDTO, "atualizacoes">;

// Campos OPCIONAIS controlados pelo formulário de edição. No PATCH, `null` significa "o usuário
// esvaziou o campo: limpe a coluna" (NULL no banco). Ausente (`undefined`) significa "não toque".
// O JSON NÃO transporta `undefined` (a chave some), por isso o esvaziamento precisa ir como `null`.
// A lista em runtime é CAMPOS_PROCESSO_LIMPAVEIS (shared/constants/processos.ts).
export type CampoProcessoLimpavel =
  | "numeroPo"
  | "responsavelOperacional"
  | "despachante"
  | "fornecedor"
  | "transportadoraNacional"
  | "modalEnvio"
  | "companhiaAerea"
  | "numeroAwb"
  | "localEntrega"
  | "numeroProcesso"
  | "statusPagamento"
  | "pagamentoTransportadora"
  | "dirProtocolo";

// Datas do PATCH: cada chave opcional; `null` limpa a coluna. Com `parcial: true` só as chaves PRESENTES
// são tocadas; sem `parcial` (formato antigo) a chave ausente também limpa.
export type ProcessoDatasPatch = { [K in keyof ProcessoDatas]?: string | null };

// Transportadora do PATCH por chave (com `parcial: true`): só as chaves presentes são tocadas e `null`
// limpa. `nome: null` limpa o bloco inteiro (sem nome não há transportadora). Sem `parcial`, é o objeto
// completo de sempre (nome obrigatório), que substitui as três colunas.
export interface TransportadoraNacionalPatch {
  nome?: string | null;
  cotacao?: string | null;
  valor?: number | null;
}

// Corpo do PATCH: como Partial<NewProcessoDTO>, mas os campos opcionais acima também aceitam `null`.
// Os obrigatórios (paciente, empresa, consultor, status), a pasta (opcional, mas "" = sem pasta), medicamentos,
// pendências e atualizações NÃO aceitam null. `parcial: true` marca o formato novo do formulário (patch diferencial:
// só o que mudou, datas e transportadora por chave); o servidor o remove antes de gravar.
export type ProcessoPatchDTO = Omit<
  Partial<NewProcessoDTO>,
  CampoProcessoLimpavel | "datas"
> & {
  [K in Exclude<CampoProcessoLimpavel, "transportadoraNacional">]?: NewProcessoDTO[K] | null;
} & {
  transportadoraNacional?: TransportadoraNacionalPatch | null;
  datas?: ProcessoDatasPatch;
  parcial?: boolean;
};

// Payload do formulário de EDIÇÃO (nunca leva `atualizacoes`), já com os campos esvaziados como null.
// `versao` = o updatedAt do processo no instante em que o formulário foi ABERTO (string opaca). Só vai quando
// o patch traz `pendencias` ou `medicamentos` (o servidor a exige nesse caso e responde 409 se a linha mudou).
export type ProcessoFormPatchPayload = Omit<ProcessoPatchDTO, "atualizacoes"> & { versao?: string };
