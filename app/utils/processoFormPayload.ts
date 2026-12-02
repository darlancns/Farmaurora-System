import type {
  DirProtocoloProcesso,
  EmpresaProcesso,
  Medicamento,
  PagamentoTransportadoraProcesso,
  ProcessoDatas,
  ProcessoFormPatchPayload,
  ProcessoFormUpdatePayload,
  StatusPagamentoProcesso,
  StatusProcesso,
  TipoCompraProcesso,
  TransportadoraNacional,
} from "#shared/types/processo";
import {
  CAMPOS_PROCESSO_LIMPAVEIS,
  isBrandMedicamento,
  LABORATORIO_ERRO,
  LIMITE_LABORATORIO,
  precisaDespachanteTransportadora,
} from "#shared/constants/processos";
import {
  CAMPOS_SO_DA_IMPORTACAO,
  DATAS_SO_DA_IMPORTACAO,
  ehNacional,
  envioEfetivo,
  statusEfetivo,
} from "#shared/utils/compraNacional";
import { controleDirDoModal, transportadoraDoPagamento } from "#shared/utils/entregaPadroes";
import { normalizarLaboratorio, tamanhoLaboratorio } from "#shared/utils/laboratorio";
import { NUMERO_PO_ERRO, normalizarNumeroPo, numeroPoValido } from "#shared/utils/numeroPo";
import { NUMERO_REMESSA_ERRO, NUMERO_REMESSA_PADRAO, normalizarNumeroRemessa } from "#shared/utils/numeroRemessa";

// Funções puras extraídas de ProcessoFormModal.vue (Round 9) — caracterizadas
// em tests/unit/processoFormPayload.spec.ts. Comportamento preservado
// exatamente como estava; nada foi corrigido aqui, mesmo onde algo pareça
// estranho (ver achados no relatório da extração).

// Mesmo shape do FormState de ProcessoFormModal.vue — declarado aqui (não
// importado do componente) pra este módulo não depender de Vue. O `form`
// reativo do componente já bate estruturalmente com esta interface.
export interface ProcessoFormState {
  paciente: string;
  numeroRemessa: string; // só dígitos, sem zeros à esquerda; vazio vale 1 (o campo sempre tem valor ao salvar)
  compra: TipoCompraProcesso; // "Compra": sempre um dos dois (o select não tem opção vazia)
  numeroPo: string; // PO, como mascarado no campo: PO26-10-0471; vazio ou completo (incompleto é recusado ao salvar)
  pasta: string;
  empresa: EmpresaProcesso;
  consultor: string;
  responsavelOperacional: string;
  despachante: string;
  transportadoraNome: string;
  transportadoraCotacao: string;
  transportadoraValor: string;
  modalEnvio: string;
  companhiaAerea: string;
  numeroAwb: string;
  status: StatusProcesso;
  dataCompraPO: string;
  dataEmbarque: string;
  aberturaThread: string;
  dataChegadaBrasil: string;
  registroRadar: string;
  registroDuimp: string;
  registroLpco: string;
  previsaoEntrega: string;
  supostaEstimativa: string;
  msAnexadoEm: string; // "AAAA-MM-DD" ou ""
  prazoAnvisa: string; // "AAAA-MM-DD" ou ""
  // Data de entrega ("AAAA-MM-DD" ou ""): campo "Data de entrega" do bloco Datas. O modal "Confirme a data de entrega" (ao SALVAR
  // quando o status vira Entregue, ver precisaConfirmarEntrega) a usa como data inicial e a preenche.
  dataEntrega: string;
  localEntrega: string;
  numeroProcesso: string;
  statusPagamento: StatusPagamentoProcesso | "";
  // Controles do status Entregue ("" = não informado; vazio no select = limpar). Só aparecem com status Entregue e só valem
  // quando o envio/transportadora os comportam (ver controleEntregaAplicavel).
  pagamentoTransportadora: PagamentoTransportadoraProcesso | "";
  dirProtocolo: DirProtocoloProcesso | "";
}

export type ControleEntrega = "pagamentoTransportadora" | "dirProtocolo";

/**
 * O controle SE APLICA ao envio/transportadora atuais? (não olha o status)
 *  - dirProtocolo: o envio é Courier Simples ou Courier Formal;
 *  - pagamentoTransportadora: o envio mostra a transportadora (Courier Simples a esconde) E o nome é AJC ou Doctor.
 * O envio é o EFETIVO (envioEfetivo): no Nacional não há Envio, então o DIR nunca se aplica e o pagamento vale só pelo nome
 * (AJC ou Doctor), mesmo com um Envio de Importação guardado. Sem `compra` = Importação.
 * Controle que não se aplica NUNCA vai no payload: o servidor o recusaria (400) e o valor gravado só fica oculto.
 */
export function controleEntregaAplicavel(
  form: Pick<ProcessoFormState, "modalEnvio" | "transportadoraNome"> & { compra?: TipoCompraProcesso },
  controle: ControleEntrega,
): boolean {
  const envio = envioEfetivo(form);
  if (controle === "dirProtocolo") return controleDirDoModal(envio) !== null;
  return precisaDespachanteTransportadora(envio) && transportadoraDoPagamento(form.transportadoraNome) !== null;
}

// Air Cargo e Courier Formal exigem Despachante e Transportadora; Courier Simples esconde os dois (regra em
// shared/constants/processos.ts, a mesma do filtro "Cotações ASD"). Reexportada aqui: os imports existentes continuam.
export { precisaDespachanteTransportadora };

export function buildDatas(form: ProcessoFormState): ProcessoDatas {
  return {
    dataCompraPO: form.dataCompraPO.trim() || undefined,
    dataEmbarque: form.dataEmbarque.trim() || undefined,
    aberturaThread: form.aberturaThread.trim() || undefined,
    dataChegadaBrasil: form.dataChegadaBrasil.trim() || undefined,
    registroRadar: form.registroRadar.trim() || undefined,
    registroDuimp: form.registroDuimp.trim() || undefined,
    registroLpco: form.registroLpco.trim() || undefined,
    previsaoEntrega: form.previsaoEntrega.trim() || undefined,
    supostaEstimativa: form.supostaEstimativa.trim() || undefined,
    msAnexadoEm: form.msAnexadoEm.trim() || undefined,
    prazoAnvisa: form.prazoAnvisa.trim() || undefined,
    dataEntrega: form.dataEntrega.trim() || undefined,
  };
}

/**
 * O Salvar precisa abrir o modal "Confirme a data de entrega"? Só na TRANSIÇÃO para Entregue: editando um processo cujo status
 * original não era entregue, ou criando um já Entregue (`statusOriginal` null/undefined). Se o status original já era Entregue
 * (inclusive Entregue antigo, sem data), nunca abre.
 */
export function precisaConfirmarEntrega(
  statusOriginal: StatusProcesso | null | undefined,
  statusAtual: StatusProcesso,
): boolean {
  return statusAtual === "entregue" && statusOriginal !== "entregue";
}

export function buildTransportadoraNacional(form: ProcessoFormState): TransportadoraNacional | undefined {
  if (!form.transportadoraNome.trim()) return undefined;
  return {
    nome: form.transportadoraNome.trim(),
    cotacao: form.transportadoraCotacao.trim() || undefined,
    // O input type="number" faz o Vue 3.4+ converter form.transportadoraValor pra
    // number em runtime mesmo o campo sendo tipado como string aqui — por isso
    // nunca confiamos no tipo declarado e sempre coagimos explicitamente com
    // Number() neste ponto de montagem do payload (mesmo tratamento usado em
    // PatientForm.vue pra remessas/qtd).
    valor: form.transportadoraValor === "" ? undefined : Number(form.transportadoraValor) || undefined,
  };
}

export function buildBasePayload(
  form: ProcessoFormState,
  medicamentos: Medicamento[],
  pendencias: string[],
  fornecedor: string,
): ProcessoFormUpdatePayload {
  return {
    paciente: form.paciente.trim(),
    // Vazio (ou 0) vira 1. Texto inválido não chega aqui: validarProcessoForm barra antes; o `?? 1` é só rede de segurança.
    numeroRemessa: normalizarNumeroRemessa(form.numeroRemessa) ?? NUMERO_REMESSA_PADRAO,
    compra: form.compra,
    numeroPo: normalizarNumeroPo(form.numeroPo) ?? undefined,
    pasta: form.pasta.trim(),
    empresa: form.empresa,
    consultor: form.consultor,
    responsavelOperacional: form.responsavelOperacional.trim() || undefined,
    despachante: form.despachante.trim() || undefined,
    fornecedor: fornecedor || undefined,
    transportadoraNacional: buildTransportadoraNacional(form),
    modalEnvio: form.modalEnvio || undefined,
    companhiaAerea: form.companhiaAerea.trim() || undefined,
    numeroAwb: form.numeroAwb.trim() || undefined,
    medicamentos: medicamentos
      .filter((item) => item.nome.trim() !== "")
      // O item volta com TODAS as chaves que já tinha (inclusive as que o formulário não exibe, como a dosagem, que saiu da
      // tela mas continua gravada): só se tiram as pontas dos textos e os vazios viram ausentes, como sempre. Nada de
      // trocar caixa ou formato dos valores. Exceção: o Laboratório é normalizado (cada palavra com maiúscula, a mesma
      // regra do blur e do servidor) e vai sempre, com o Brand ("" = não informado; item antigo sem as chaves vira "").
      .map((item) => ({
        ...item,
        nome: item.nome.trim(),
        dosagem: item.dosagem?.trim() || undefined,
        quantidade: item.quantidade?.trim() || undefined,
        laboratorio: normalizarLaboratorio(item.laboratorio),
        brand: isBrandMedicamento(item.brand) ? item.brand : "",
      })),
    status: form.status,
    datas: buildDatas(form),
    localEntrega: form.localEntrega.trim() || undefined,
    numeroProcesso: form.numeroProcesso.trim() || undefined,
    pendencias: pendencias.map((p) => p.trim()).filter((p) => p !== ""),
    statusPagamento: form.statusPagamento || undefined,
    // Valor cru (vazio = ausente): quem decide se vai ao servidor é controleEntregaAplicavel (criação e patch).
    pagamentoTransportadora: form.pagamentoTransportadora || undefined,
    dirProtocolo: form.dirProtocolo || undefined,
  };
}

// Estado do formulário num instante: o que buildBasePayload precisa. A edição guarda um destes ao
// carregar o processo (o "inicial") e compara com o estado na hora de salvar.
export interface EstadoEdicao {
  form: ProcessoFormState;
  medicamentos: Medicamento[];
  pendencias: string[];
  fornecedor: string;
}

const CAMPOS_DATA: ReadonlyArray<keyof ProcessoDatas> = [
  "dataCompraPO",
  "dataEmbarque",
  "aberturaThread",
  "dataChegadaBrasil",
  "registroRadar",
  "registroDuimp",
  "registroLpco",
  "previsaoEntrega",
  "supostaEstimativa",
  "msAnexadoEm",
  "prazoAnvisa",
  "dataEntrega",
];

// Obrigatórios e opcionais de valor único: vão no patch SÓ se o valor mudou. A pasta é opcional, mas
// esvaziada vai como "" (nunca null: a coluna guarda texto vazio para "sem pasta"). Opcionais esvaziados vão
// como `null` (CAMPOS_PROCESSO_LIMPAVEIS). `transportadoraNacional`, `datas`, medicamentos, pendências
// e o status têm tratamento próprio abaixo.
const CAMPOS_ESCALARES = [
  "paciente",
  "pasta",
  "empresa",
  "consultor",
  "numeroRemessa",
  "compra",
  "numeroPo",
  "responsavelOperacional",
  "despachante",
  "fornecedor",
  "modalEnvio",
  "companhiaAerea",
  "numeroAwb",
  "localEntrega",
  "numeroProcesso",
  "statusPagamento",
  "pagamentoTransportadora",
  "dirProtocolo",
] as const;

const LIMPAVEIS = new Set<string>(CAMPOS_PROCESSO_LIMPAVEIS);
const SO_DA_IMPORTACAO = new Set<string>(CAMPOS_SO_DA_IMPORTACAO);
const DATAS_SO_IMPORTACAO = new Set<string>(DATAS_SO_DA_IMPORTACAO);

// PATCH de EDIÇÃO diferencial: só o que o usuário alterou desde que o formulário foi aberto.
//
// Por quê: (1) o JSON do PATCH descarta `undefined`, então um campo esvaziado precisa ir como `null`
// para o servidor limpar a coluna; (2) mas mandar TODOS os vazios como null (ou listas/blocos inteiros)
// faria uma edição aberta há tempo apagar o que outra pessoa preencheu depois; (3) um valor do banco
// que o formulário não representa (fornecedor/despachante/modal fora das listas) carrega "vazio" ou
// diferente e seria apagado por qualquer salvamento.
//
// Compara o payload normalizado do estado inicial com o do estado atual (a MESMA normalização usada
// para salvar: trim, vazio → undefined, Nº Remessa → inteiro >= 1). Campo que o usuário não tocou é idêntico
// nos dois e não vai, seja ou não representável. Retorna `null` quando nada mudou.
//
// - status: vai só se mudou (o antigo texto livre do "Outro" saiu do formulário e do payload).
// - medicamentos e pendências: se mudaram, vai a lista inteira (substitui, como sempre).
// - datas: só as chaves alteradas (null limpa). Transportadora: só as chaves alteradas; nome esvaziado
//   = `transportadoraNacional: null` (limpa nome, cotação e valor).
// - Nunca inclui atualizações nem alerta*: o formulário não os controla.
// - Valores ocultos (Despachante/Transportadora em "Courier Simples") seguem o mesmo critério: o form
//   os mantém no estado; se o usuário não os alterou, não vão (nada é apagado por estar oculto).
// - `parcial: true` avisa o servidor de que `datas`/`transportadoraNacional` são por chave.
// - `versaoAbertura` (o updatedAt do processo quando o formulário abriu) vai como `versao` SÓ se o patch
//   traz pendências ou medicamentos: o servidor confere a versão para não apagar a lista que outra pessoa
//   gravou no meio tempo. Patch só com campos simples não leva versão (continua sem conferência).
// - Compra NACIONAL no estado atual: os campos só da Importação (Envio, Cia., AWB, Despachante, DIR e as 9 datas de
//   DATAS_SO_DA_IMPORTACAO) NUNCA vão, nem os mudados antes de trocar a Compra: estão escondidos e o banco os guarda como
//   estão. O status é comparado pelo valor EFETIVO do Nacional (statusEfetivo): um "Em trânsito" guardado e o "Em andamento"
//   que a tela mostra são o mesmo status, então trocar a Compra para Nacional não grava status (o guardado volta na Importação).
export function montarPatchDiferencial(
  inicial: EstadoEdicao,
  atual: EstadoEdicao,
  versaoAbertura?: string,
): ProcessoFormPatchPayload | null {
  const p0 = buildBasePayload(inicial.form, inicial.medicamentos, inicial.pendencias, inicial.fornecedor);
  const p1 = buildBasePayload(atual.form, atual.medicamentos, atual.pendencias, atual.fornecedor);
  const patch: Record<string, unknown> = {};
  const nacional = ehNacional(atual.form);

  for (const campo of CAMPOS_ESCALARES) {
    if (nacional && SO_DA_IMPORTACAO.has(campo)) continue;
    const antes = p0[campo];
    const depois = p1[campo];
    if (antes === depois) continue;
    // Controle do Entregue que não se aplica ao envio/transportadora atuais: um VALOR não vai (o servidor o recusaria e o valor
    // gravado só fica oculto). Limpar (vazio = null) sempre pode ir: foi a pessoa que esvaziou o select.
    if (
      (campo === "pagamentoTransportadora" || campo === "dirProtocolo") &&
      depois !== undefined &&
      !controleEntregaAplicavel(atual.form, campo)
    ) {
      continue;
    }
    patch[campo] = depois === undefined && LIMPAVEIS.has(campo) ? null : depois;
  }

  const statusMudou = nacional
    ? statusEfetivo(p0.status, "nacional") !== statusEfetivo(p1.status, "nacional")
    : p0.status !== p1.status;
  if (statusMudou) patch.status = p1.status;

  if (JSON.stringify(p0.medicamentos) !== JSON.stringify(p1.medicamentos)) patch.medicamentos = p1.medicamentos;
  if (JSON.stringify(p0.pendencias) !== JSON.stringify(p1.pendencias)) patch.pendencias = p1.pendencias;

  const datas: Record<string, string | null> = {};
  for (const chave of CAMPOS_DATA) {
    if (nacional && DATAS_SO_IMPORTACAO.has(chave)) continue;
    if (p0.datas[chave] !== p1.datas[chave]) datas[chave] = p1.datas[chave] ?? null;
  }
  if (Object.keys(datas).length) patch.datas = datas;

  const t0 = p0.transportadoraNacional;
  const t1 = p1.transportadoraNacional;
  if (t1 === undefined) {
    if (t0 !== undefined) patch.transportadoraNacional = null;
  } else {
    const parcial: Record<string, string | number | null> = {};
    if (t0?.nome !== t1.nome) parcial.nome = t1.nome;
    if (t0?.cotacao !== t1.cotacao) parcial.cotacao = t1.cotacao ?? null;
    if (t0?.valor !== t1.valor) parcial.valor = t1.valor ?? null;
    if (Object.keys(parcial).length) patch.transportadoraNacional = parcial;
  }

  if (Object.keys(patch).length === 0) return null;
  patch.parcial = true;
  if (versaoAbertura && ("pendencias" in patch || "medicamentos" in patch)) patch.versao = versaoAbertura;
  return patch as ProcessoFormPatchPayload;
}

export type ValidarProcessoFormResult =
  | { valido: true; payload: ProcessoFormUpdatePayload }
  | { valido: false; erro: string };

// Valor da transportadora como o formulário o representa: o input é type="number", e o Vue 3 entrega
// string OU number em runtime (vazio = ""). "Preenchido" = número finito, e 0 CONTA (um 0 digitado é
// uma escolha do usuário). Texto não numérico, que o formulário descarta ao montar o payload, conta
// como NÃO preenchido (devolve "").
function valorNormalizado(valor: string | number): string {
  const texto = String(valor).trim();
  if (texto === "") return "";
  const numero = Number(texto);
  return Number.isFinite(numero) ? String(numero) : "";
}

// O usuário alterou algum dos três campos do bloco da transportadora (nome, cotação, valor) em relação
// ao estado inicial carregado? Comparação pela mesma normalização usada para salvar (trim; valor numérico).
export function blocoTransportadoraTocado(inicial: ProcessoFormState, atual: ProcessoFormState): boolean {
  return (
    inicial.transportadoraNome.trim() !== atual.transportadoraNome.trim() ||
    inicial.transportadoraCotacao.trim() !== atual.transportadoraCotacao.trim() ||
    valorNormalizado(inicial.transportadoraValor) !== valorNormalizado(atual.transportadoraValor)
  );
}

// Cotação ou valor preenchidos sem o nome da transportadora: o dado ficaria órfão no banco (a tela só
// mostra a transportadora quando há nome).
function transportadoraSemNome(form: ProcessoFormState): boolean {
  return (
    form.transportadoraNome.trim() === "" &&
    (form.transportadoraCotacao.trim() !== "" || valorNormalizado(form.transportadoraValor) !== "")
  );
}

// Validação de handleSubmit, reformulada como função pura: decide só
// valido/inválido + payload ou mensagem de erro. O componente decide o que
// fazer com o resultado (emitir "invalid", ou "update"/"submit" com o
// payload). Ordem de checagem: paciente, PO, consultor, Nº Remessa,
// despachante (condicionado ao Envio EFETIVO: o Nacional não tem Envio e
// nunca o exige) e, por último, a transportadora (opcional, mas cotação/valor
// exigem o nome; vale quando o bloco aparece, também pelo Envio efetivo).
//
// `inicial` = estado do formulário quando foi carregado (na criação, o formulário vazio). Só com ele a
// transportadora é validada, e apenas se o bloco foi TOCADO e está VISÍVEL: um processo que já tem
// cotação/valor órfãos no banco não fica impedido de salvar outra coisa, e os campos ocultos (Courier
// Simples) seguem sem alteração. Sem `inicial` (chamadas antigas), não valida a transportadora.
export function validarProcessoForm(
  form: ProcessoFormState,
  medicamentos: Medicamento[],
  pendencias: string[],
  fornecedor: string,
  inicial?: ProcessoFormState,
): ValidarProcessoFormResult {
  if (!form.paciente.trim()) {
    return { valido: false, erro: "Informe o nome do paciente." };
  }
  // PO: vazio ou COMPLETO (PO26-10-0471); incompleto é recusado. Na edição, um valor igual ao que o processo já
  // tinha ao abrir (de antes desta regra) não impede salvar os outros campos — o servidor tolera do mesmo jeito.
  if (!numeroPoValido(form.numeroPo) && normalizarNumeroPo(form.numeroPo) !== normalizarNumeroPo(inicial?.numeroPo)) {
    return { valido: false, erro: NUMERO_PO_ERRO };
  }
  if (form.consultor === "") {
    return { valido: false, erro: "Selecione o consultor responsável." };
  }
  // Laboratório: o campo já limita a digitação (maxlength); a conferência cobre texto colado/antigo. Só itens que vão
  // ser gravados (com nome) contam.
  if (medicamentos.some((m) => m.nome.trim() !== "" && tamanhoLaboratorio(m.laboratorio) > LIMITE_LABORATORIO)) {
    return { valido: false, erro: LABORATORIO_ERRO };
  }
  // Nº Remessa: vazio vale 1; o campo só aceita dígitos, então só falha acima de 2147483647.
  if (normalizarNumeroRemessa(form.numeroRemessa) === undefined) {
    return { valido: false, erro: NUMERO_REMESSA_ERRO };
  }
  // Só o Despachante é obrigatório nesses modais; a Transportadora nacional é opcional (o bloco
  // continua visível, mas pode ficar em branco — buildTransportadoraNacional devolve undefined).
  // Envio EFETIVO: no Nacional o Envio guardado (escondido) não conta e o Despachante nunca é exigido.
  const envio = envioEfetivo(form);
  if (envio === "Air Cargo" || envio === "Courier Formal") {
    if (!form.despachante.trim()) {
      return { valido: false, erro: "Despachante é obrigatório para o envio selecionado." };
    }
  }
  if (
    inicial &&
    precisaDespachanteTransportadora(envio) &&
    blocoTransportadoraTocado(inicial, form) &&
    transportadoraSemNome(form)
  ) {
    return { valido: false, erro: "Informe o nome da transportadora ou limpe a cotação e o valor." };
  }

  const payload = buildBasePayload(form, medicamentos, pendencias, fornecedor);
  // Criação: controle que não se aplica ao envio/transportadora não vai (o servidor devolveria 400).
  if (!controleEntregaAplicavel(form, "pagamentoTransportadora")) delete payload.pagamentoTransportadora;
  if (!controleEntregaAplicavel(form, "dirProtocolo")) delete payload.dirProtocolo;
  // Criação de um NACIONAL: nasce limpo, sem os campos só da Importação (mesmo os digitados antes de trocar a Compra) e com
  // o status do Nacional (Em andamento ou Entregue). Na edição este payload não vai ao servidor: vai o patch diferencial.
  if (ehNacional(form)) {
    for (const campo of CAMPOS_SO_DA_IMPORTACAO) delete payload[campo];
    for (const chave of DATAS_SO_DA_IMPORTACAO) delete payload.datas[chave];
    payload.status = statusEfetivo(payload.status, "nacional");
  }
  return { valido: true, payload };
}
