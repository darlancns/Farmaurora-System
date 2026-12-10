<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "#app";
import type {
  EmpresaProcesso,
  NewProcessoDTO,
  Processo,
  ProcessoFormPatchPayload,
  StatusProcesso,
} from "#shared/types/processo";
import { useAberturaPorBusca } from "../composables/useAberturaPorBusca";
import { useCancelarProcesso } from "../composables/useCancelarProcesso";
import { useConflitoEdicaoProcesso } from "../composables/useConflitoEdicaoProcesso";
import { useCriarProcesso } from "../composables/useCriarProcesso";
import { useFilaDocumentos } from "../composables/useFilaDocumentos";
import { useProcessos } from "../composables/useProcessos";
import { useAuth } from "../composables/useAuth";
import { useMoverProcesso } from "../composables/useMoverProcesso";
import { useRecarregarAoVoltar } from "../composables/useRecarregarAoVoltar";
import { useSalvarNovoProcesso } from "../composables/useSalvarNovoProcesso";
import { useCadastrosFollowUp } from "../composables/useCadastrosFollowUp";
import { useConsultores } from "../composables/useConsultores";
import { useToast } from "../composables/useToast";
import { useTravaEnvio } from "../composables/useTravaEnvio";
import { useVisaoProcessos } from "../composables/useVisaoProcessos";
import type { VisaoProcessos } from "../utils/processoVisao";
import type { AppSelectOption } from "../types/appSelect";
import { getErrorMessage } from "../utils/errorMessages";
import { filtrarPorBusca } from "../utils/processoBusca";
import {
  filtrarPorCotacao,
  filtrarPorMandado,
  filtrarPorStatus,
  haProcessoComMs,
  separarListasComNacional,
  type FiltroCotacao,
  type FiltroMandado,
} from "../utils/processoListas";
import { contarProcessosPorPasta } from "../utils/remessaNaLinha";
import { ehCancelado, ERRO_CANCELADO_EDITAR } from "#shared/utils/cancelamento";
import { ehNacional } from "#shared/utils/compraNacional";
import {
  DESTAQUE_PROCESSO_MS,
  planejarFocoProcesso,
  processoIdDaQuery,
  QUERY_PROCESSO,
} from "../utils/processoFoco";
import {
  COTACAO_FILTER_OPTIONS,
  MANDADO_FILTER_OPTIONS,
  EMPRESA_FILTER_OPTIONS,
  RESPONSAVEL_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
} from "../utils/processoOptions";
import AppSelect from "../components/AppSelect.vue";
import FloatingAddButton from "../components/FloatingAddButton.vue";
import GlobalHeader from "../components/GlobalHeader.vue";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import SegmentedControl from "../components/SegmentedControl.vue";
import ProcessoGroupList from "../components/processos/ProcessoGroupList.vue";
import ProcessoKanban from "../components/processos/ProcessoKanban.vue";
import ProcessoPainel from "../components/processos/ProcessoPainel.vue";
import ProcessoCanceladoList from "../components/processos/ProcessoCanceladoList.vue";
import ProcessoDeliveredList from "../components/processos/ProcessoDeliveredList.vue";
import ProcessoNacionalList from "../components/processos/ProcessoNacionalList.vue";
import ProcessoFiltrosSheet from "../components/processos/ProcessoFiltrosSheet.vue";
import ProcessoFormModal from "../components/processos/ProcessoFormModal.vue";
import ProcessoEntregaModal from "../components/processos/ProcessoEntregaModal.vue";
import ProcessoCancelarModal from "../components/processos/ProcessoCancelarModal.vue";
import ProcessoReativarModal from "../components/processos/ProcessoReativarModal.vue";

const {
  processos,
  error,
  fetchProcessos,
  patchProcesso,
  removeProcesso,
  moverProcesso,
  cancelarProcesso,
  reativarProcesso,
  recarregarProcesso,
} = useProcessos();
const route = useRoute();
const router = useRouter();
const { role, consultorNome, canWrite } = useAuth();
const { showToast } = useToast();

// Pode editar processos? Segue o mapa de permissões por página da conta (socio e operacional: "editar" escreve,
// "ver" é só leitura) e, sem mapa, a regra do cargo (WRITE_ACCESS.processos: socio, operacional e administrador).
// Consultor é sempre somente leitura. A mesma decisão vale no servidor (autorizarApi no middleware).
const canWriteProcessos = computed<boolean>(() => canWrite("processos"));
// consultor vê a própria lista direto, sem o agrupamento por consultor.
const flatList = computed<boolean>(() => role.value === "consultor");

// Kanban | Lista: só para quem pode editar processos, e só no cliente depois de montar (ver useVisaoProcessos).
// Consultor e conta só-leitura nunca veem a alternância nem o Kanban.
const { visao, mostrarAlternancia, mostrarKanban, escolher: escolherVisao } = useVisaoProcessos(
  () => canWriteProcessos.value,
);
const VISAO_OPTIONS: AppSelectOption<VisaoProcessos>[] = [
  { value: "kanban", label: "Kanban" },
  { value: "lista", label: "Lista" },
];


// Abas da Lista (no Kanban não há abas), na ordem Em andamento | Entregues | Cancelados | Nacional. "Cancelados" fica com TODO
// processo cancelado (Importação ou Nacional: o cancelado vem primeiro); "Nacional", com os Nacional não cancelados (em andamento e
// entregues); Em andamento e Entregues, só com a Importação não cancelada. A aba não é lembrada: recarregar volta para Em andamento.
type Tab = "andamento" | "entregues" | "cancelados" | "nacional";
const activeTab = ref<Tab>("andamento");
// A aba Nacional está à vista? (só na Lista)
const naAbaNacional = computed<boolean>(() => !mostrarKanban.value && activeTab.value === "nacional");
// A aba Cancelados está à vista? (só na Lista)
const naAbaCancelados = computed<boolean>(() => !mostrarKanban.value && activeTab.value === "cancelados");
// Nacional e Cancelados só usam Empresa, Responsável e a busca: Status, Cotações ASD e Mandado não aparecem, não valem e não contam.
const naAbaSoEmpresaResponsavel = computed<boolean>(() => naAbaNacional.value || naAbaCancelados.value);

const searchQuery = ref("");
// Lido por leitor de tela (aria-label) e no balão do mouse (title): o texto de ajuda da caixa é curto, a lista completa fica aqui.
const BUSCA_DESCRICAO =
  "Buscar em todos os campos: paciente, pasta, PO, medicamento, laboratório, brand, empresa, responsável, consultor, fornecedor, despachante, companhia aérea, AWB, transportadora, modal, nº do processo, local de entrega, status, pagamento, compra nacional e, nos entregues, o pagamento da transportadora (ex.: AJC pendente) e o DIR (ex.: DIR no Drive). Várias palavras: todas precisam aparecer.";
const statusFilter = ref<StatusProcesso | "">("");
const empresaFilter = ref<EmpresaProcesso | "">("");
const responsavelFilter = ref("");
const cotacaoFilter = ref<FiltroCotacao>("");
// "Mandado de Segurança": só os processos com "MS Anexado em". O controle só existe com ao menos um processo com MS.
const mandadoFilter = ref<FiltroMandado>("");

// Abaixo de lg os 4 selects moram no bottom sheet (ProcessoFiltrosSheet), aberto
// pelo ícone ao lado da busca; a bolinha do ícone conta quantos estão ativos.
const showFiltros = ref(false);
// No Kanban o filtro Status não existe (cada status é uma coluna): não aparece, não conta na bolinha e não filtra. Nas abas
// Nacional e Cancelados só Empresa e Responsável valem (Status, Cotações ASD e Mandado não se aplicam a elas): só eles contam.
const filtrosAtivos = computed<number>(() =>
  (naAbaSoEmpresaResponsavel.value
    ? [empresaFilter.value, responsavelFilter.value]
    : [
        mostrarKanban.value ? "" : statusFilter.value,
        empresaFilter.value,
        responsavelFilter.value,
        cotacaoFilter.value,
        mandadoFilter.value,
      ]
  ).filter(Boolean).length,
);

// Defesa em profundidade: o servidor já entrega só os processos do próprio consultor, mas garantimos aqui também.
const processosDoEscopo = computed<Processo[]>(() =>
  role.value === "consultor" && consultorNome.value
    ? processos.value.filter((p) => p.consultor === consultorNome.value)
    : processos.value,
);

// Filtros que valem para TODAS as abas (e o Kanban): Empresa, Responsável e a busca. Busca antiga (texto inteiro em paciente,
// pasta ou Nº Ordem) OU todas as palavras em qualquer campo (utils/processoBusca.ts). A pasta ignora espaços e hífens
// ("2026-375", "2026 375" e "375" acham "2026 - 375"); o PO também ignora pontuação e maiúsculas ("po26100471", "PO26-10-0471"
// e "26-10-0471" acham "PO26-10-0471"). Todos os filtros olham um processo por vez: a ordem entre eles não muda o resultado.
const filtradosComuns = computed<Processo[]>(() => {
  let list = processosDoEscopo.value;
  if (empresaFilter.value) {
    list = list.filter((p) => p.empresa === empresaFilter.value);
  }
  if (responsavelFilter.value) {
    list = list.filter((p) => p.responsavelOperacional === responsavelFilter.value);
  }
  return filtrarPorBusca(list, searchQuery.value);
});

// Filtros SÓ da Importação (abas Em andamento e Entregues, e o Kanban): Status (só na Lista), Cotações ASD e Mandado. Nunca
// tocam a aba Nacional, mesmo ligados e escondidos.
function filtrarImportacao(list: Processo[]): Processo[] {
  if (!mostrarKanban.value) list = filtrarPorStatus(list, statusFilter.value);
  // "Cotações ASD": sem a cotação da transportadora nacional (nunca Entregues nem Courier Simples).
  list = filtrarPorCotacao(list, cotacaoFilter.value);
  // "Mandado de Segurança": só com MS anexado (Lista e Kanban).
  return filtrarPorMandado(list, mandadoFilter.value);
}

// As quatro abas: o cancelado SÓ na aba Cancelados; o Nacional não cancelado SÓ na aba Nacional; Em andamento e Entregues só com a
// Importação não cancelada (separarListasComNacional).
const listas = computed(() => separarListasComNacional(filtradosComuns.value));

// A Importação não cancelada visível com todos os filtros, na ordem do servidor: o que o Kanban mostra (sem nenhum Nacional nem
// cancelado nas colunas e nos contadores) e o que conta como "visível" ao ir até um processo.
const filteredProcessos = computed<Processo[]>(() =>
  filtrarImportacao(filtradosComuns.value.filter((p) => !ehNacional(p) && !ehCancelado(p))),
);

// O que o Kanban mostra: a Importação COM os cancelados (eles vão para a 6ª coluna, "Cancelado"), depois de Empresa, Responsável, busca,
// Cotações ASD (que já deixa de fora o cancelado) e Mandado. O Nacional nunca entra, cancelado ou não. O agrupamento em colunas é do
// quadro (agruparQuadro); aqui só se decide quem entra.
const quadroProcessos = computed<Processo[]>(() => filtrarImportacao(filtradosComuns.value.filter((p) => !ehNacional(p))));

// "Remessa N" na linha: N > 1 OU pasta repetida. A contagem por pasta usa TODOS os processos carregados (Andamento +
// Entregues), nunca a lista filtrada pela busca/filtros — ver utils/remessaNaLinha.ts.
const contagemPasta = computed(() => contarProcessosPorPasta(processos.value));

// O filtro "Mandado de Segurança" só existe se ao menos um processo VISÍVEL de Importação, não cancelado, tem MS (o consultor: um
// processo dele); um Nacional ou um cancelado com MS não o faz aparecer. Se a opção sumir (alguém apagou o último MS) com o filtro ligado, ele
// volta para "todos" — nada fica escondido por um filtro que não está mais na tela.
const mostrarFiltroMandado = computed(() =>
  haProcessoComMs(processosDoEscopo.value.filter((p) => !ehNacional(p) && !ehCancelado(p))),
);
watch(mostrarFiltroMandado, (mostra) => {
  if (!mostra) mandadoFilter.value = "";
});
// Na tela: além de existir, o filtro não aparece nas abas Nacional e Cancelados (não se aplica a elas).
const mostrarControleMandado = computed(() => mostrarFiltroMandado.value && !naAbaSoEmpresaResponsavel.value);

const andamentoList = computed(() => filtrarImportacao(listas.value.andamento));
const entregueList = computed(() => filtrarImportacao(listas.value.entregues));
// Aba Nacional: só Empresa, Responsável e a busca.
const nacionalList = computed(() => listas.value.nacional);
// Aba Cancelados: só Empresa, Responsável e a busca (que também acha pelo motivo e por "cancelado"). Já na ordem da aba.
const canceladoList = computed(() => listas.value.cancelados);

// Abertura automática ao buscar: só os grupos com resultado (nenhum processo abre sozinho). O estado vive na página
// (trocar de aba não perde nada); ao apagar a busca volta ao que estava antes de digitar. Ver utils/processoBusca.ts.
const aberturaAndamento = useAberturaPorBusca({
  termo: () => searchQuery.value,
  encontrados: () => andamentoList.value,
  agrupado: () => !flatList.value,
});

// ── Ir até um processo (?processo=<id>, ex.: clique num alerta do sino) ─────────────────────────
// A rota é /processos?processo=<id>. Na Lista: troca a aba se preciso, limpa filtros que escondem o
// processo, expande o grupo do consultor (ProcessoGroupList reage ao foco), rola até a linha, a
// destaca por DESTAQUE_PROCESSO_MS e abre a barra lateral dele. O ?processo= é removido da URL ao tratar —
// assim um novo clique com a rota já em /processos (mesmo id) muda a query de novo e dispara o watch.
const focoId = ref("");
let timerDestaque: ReturnType<typeof setTimeout> | null = null;

function limparQueryProcesso(): void {
  const { [QUERY_PROCESSO]: _removido, ...resto } = route.query;
  router.replace({ path: route.path, query: resto });
}

function limparBuscaEFiltros(): void {
  searchQuery.value = "";
  statusFilter.value = "";
  empresaFilter.value = "";
  responsavelFilter.value = "";
  cotacaoFilter.value = "";
  mandadoFilter.value = "";
}

function destacarPorUmTempo(id: string): void {
  if (timerDestaque) clearTimeout(timerDestaque);
  timerDestaque = setTimeout(() => {
    if (focoId.value === id) focoId.value = "";
    timerDestaque = null;
  }, DESTAQUE_PROCESSO_MS);
}

// Kanban: caminho PARALELO ao da Lista. Limpa a busca/filtros só se escondem o processo, destaca o card, rola a
// coluna (e o quadro) até ele e abre o painel lateral. O cancelado de Importação tem card (na 6ª coluna, "Cancelado"): o quadro rola de
// lado até ela; o Nacional (cancelado ou não) não tem card nunca, e o caminho dele segue como sempre.
async function irParaProcessoNoKanban(id: string): Promise<void> {
  limparQueryProcesso();
  if (!processos.value.some((p) => p.id === id)) {
    if (!error.value) showToast("Processo não encontrado.");
    return;
  }
  if (!quadroProcessos.value.some((p) => p.id === id)) limparBuscaEFiltros();

  focoId.value = "";
  await nextTick();
  focoId.value = id;
  await nextTick();
  document.getElementById(`processo-card-${id}`)?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  destacarPorUmTempo(id);
  if (canWriteProcessos.value) painelId.value = id;
}

async function irParaProcesso(id: string): Promise<void> {
  if (mostrarKanban.value) return irParaProcessoNoKanban(id);
  // Visíveis: a Importação depois de todos os filtros e as abas Nacional e Cancelados (só Empresa, Responsável e busca).
  const plano = planejarFocoProcesso(
    processos.value,
    [...filteredProcessos.value, ...nacionalList.value, ...canceladoList.value],
    id,
  );
  limparQueryProcesso();
  if (!plano) {
    if (!error.value) showToast("Processo não encontrado.");
    return;
  }

  if (plano.limparFiltros) {
    searchQuery.value = "";
    statusFilter.value = "";
    empresaFilter.value = "";
    responsavelFilter.value = "";
    cotacaoFilter.value = "";
    mandadoFilter.value = "";
  }
  activeTab.value = plano.aba;

  // Reinicia o foco (mesmo id seguido de outro clique) e espera a lista re-renderizar já com o
  // grupo expandido antes de procurar a linha no DOM.
  focoId.value = "";
  await nextTick();
  focoId.value = id;
  await nextTick();
  await nextTick();

  const linha =
    document.getElementById(`processo-row-${id}`) ??
    document.getElementById(`processo-delivered-${id}`) ??
    document.getElementById(`processo-nacional-${id}`) ??
    document.getElementById(`processo-cancelado-${id}`);
  linha?.scrollIntoView({ block: "center", behavior: "smooth" });
  destacarPorUmTempo(id);
  painelId.value = id;
}

// Consultores do Cadastro (formulário e ordem dos grupos). O cargo consultor vê lista plana e não edita: não precisa deles.
const { consultores, carregarConsultores } = useConsultores();

// Fornecedores, despachantes, transportadoras e medicamentos dos Cadastros, para os selects e a sugestão do medicamento no formulário. Só leitura; o cargo
// consultor, que não edita, não precisa deles.
const {
  fornecedores: fornecedoresCadastro,
  despachantes: despachantesCadastro,
  transportadoras: transportadorasCadastro,
  medicamentos: medicamentosCadastro,
  carregar: carregarCadastros,
} = useCadastrosFollowUp();
const cadastrosFollowUp = computed(() => ({
  fornecedores: fornecedoresCadastro.value,
  despachantes: despachantesCadastro.value,
  transportadoras: transportadorasCadastro.value,
  medicamentos: medicamentosCadastro.value,
}));

onMounted(async () => {
  if (!flatList.value) {
    void carregarConsultores().then((falha) => {
      if (falha) showToast(falha);
    });
    void carregarCadastros().then((falha) => {
      if (falha) showToast(falha);
    });
  }
  await fetchProcessos();
  const id = processoIdDaQuery(route.query[QUERY_PROCESSO]);
  if (id) await irParaProcesso(id);
});

// Já em /processos: a rota não muda de página, só a query — por isso o watch (e não só o onMounted).
watch(
  () => route.query[QUERY_PROCESSO],
  (valor) => {
    const id = processoIdDaQuery(valor);
    if (id) void irParaProcesso(id);
  },
);

onBeforeUnmount(() => {
  if (timerDestaque) clearTimeout(timerDestaque);
});

const showFormModal = ref(false);
const editingProcesso = ref<Processo | null>(null);

// Volta para a aba do navegador: recarrega a lista (no máximo a cada 60s), nunca com o formulário aberto.
useRecarregarAoVoltar({
  recarregar: () => fetchProcessos(),
  bloqueado: () => showFormModal.value,
});

// Conflito de versão na edição (outra pessoa gravou o processo com o formulário aberto): ver o composable.
const {
  conflito: conflitoEdicao,
  recarregando: recarregandoEdicao,
  salvar: salvarEdicao,
  recarregar: recarregarEdicao,
  limpar: limparConflitoEdicao,
} = useConflitoEdicaoProcesso(editingProcesso);

// Criação com id gerado UMA vez ao abrir o formulário e reaproveitado em qualquer reenvio dele (o 2º POST com o mesmo id
// recebe 409 em vez de criar outro). Um formulário novo gera outro id. Ver useCriarProcesso.
const { iniciar: iniciarCriacao, encerrar: encerrarCriacao, criar: criarProcesso } = useCriarProcesso();
// "Salvar" do formulário de NOVO processo: cria o processo e, só se der certo, entrega à fila de envio os documentos escolhidos nele (a fila vive
// fora do formulário e segue com ele fechado). Ver useSalvarNovoProcesso.
const salvarNovoProcesso = useSalvarNovoProcesso(criarProcesso);

function openCreateForm(): void {
  if (!canWriteProcessos.value) return;
  limparConflitoEdicao();
  iniciarCriacao();
  editingProcesso.value = null;
  showFormModal.value = true;
}

function openEditForm(processo: Processo): void {
  if (!canWriteProcessos.value) return;
  // Cancelado é somente leitura: nenhum caminho abre o formulário dele (o botão Editar nem existe na barra). Só reativando.
  if (ehCancelado(processos.value.find((p) => p.id === processo.id) ?? processo)) {
    showToast(ERRO_CANCELADO_EDITAR);
    return;
  }
  limparConflitoEdicao();
  editingProcesso.value = processo;
  showFormModal.value = true;
}

// ── Barra lateral do processo (Kanban e Lista) ────────────────────────────────────────────────────────
// Guarda só o id; o processo vem do store (reativo): salvar no formulário ou nas atualizações já aparece no
// painel. Se o processo some (excluído, ou a recarga não o trouxe), o painel fecha sozinho. Abre para todos os
// cargos que leem processos; quem não pode editar a recebe em somente leitura (a mesma regra das listas).
const painelId = ref("");
const painelProcesso = computed<Processo | null>(
  () => (painelId.value && processos.value.find((p) => p.id === painelId.value)) || null,
);
// A linha da Lista deste processo fica marcada enquanto a barra está aberta.
const selecionadoId = computed(() => painelProcesso.value?.id ?? "");

function abrirPainel(processo: Processo): void {
  painelId.value = processo.id;
}

function fecharPainel(): void {
  painelId.value = "";
}

// ── Mudar de coluna (arrastar e "Mover para…") ────────────────────────────────────────────────────────
// Fluxo único (useMoverProcesso): confirmação → POST /mover com a versão → card travado até a resposta. Vale no
// Kanban e na barra aberta pela Lista.
const {
  pedido: pedidoMover,
  movendo,
  anuncio: anuncioMover,
  pedir: pedirMover,
  cancelar: cancelarMover,
  confirmar: confirmarMover,
} = useMoverProcesso({
  podeEditar: () => canWriteProcessos.value,
  obter: (id) => processos.value.find((p) => p.id === id),
  mover: moverProcesso,
  recarregar: recarregarProcesso,
  toast: (texto) => showToast(texto),
});

// ── Cancelar e reativar (só pela barra lateral) ───────────────────────────────────────────────────────
// Fluxo único (useCancelarProcesso): confirmação → POST /cancelar ou /reativar com a versão → o store recebe o processo novo (a barra
// segue aberta, agora no estado novo). Não há outro caminho: nem arrastar, nem o formulário, nem o Status.
const filaDeDocumentos = useFilaDocumentos();
const {
  pedido: pedidoCancelamento,
  enviando: enviandoCancelamento,
  erro: erroCancelamento,
  anuncio: anuncioCancelamento,
  abrirCancelar,
  abrirReativar,
  fechar: fecharCancelamento,
  cancelar: cancelarProcessoConfirmado,
  reativar: reativarProcessoConfirmado,
} = useCancelarProcesso({
  podeEditar: () => canWriteProcessos.value,
  obter: (id) => processos.value.find((p) => p.id === id),
  cancelar: cancelarProcesso,
  reativar: reativarProcesso,
  recarregar: recarregarProcesso,
  cancelarEnvios: (id) => filaDeDocumentos.cancelarEnviosDoProcesso(id),
  toast: (texto) => showToast(texto),
});

function closeForm(): void {
  showFormModal.value = false;
  editingProcesso.value = null;
  encerrarCriacao();
  limparConflitoEdicao();
}

function handleInvalid(message: string): void {
  showToast(message);
}

// Edição sem alteração: não chama o PATCH, só fecha o modal.
function handleUnchanged(): void {
  showToast("Nenhuma alteração para salvar");
  closeForm();
}

// Trava de envio do formulário (criar e editar): uma só. A flag síncrona do composable barra o 2º envio no mesmo
// instante (duplo clique, Enter duplo, clique + Enter) antes de o Vue re-renderizar; o ref `salvando` desabilita o
// botão. Libera no finally (sucesso, erro ou conflito). Fechar o modal NÃO é bloqueado durante o envio.
const { emAndamento: salvando, executar: executarEnvio } = useTravaEnvio();

async function handleSubmit(payload: NewProcessoDTO, arquivos: File[] = []): Promise<void> {
  if (!canWriteProcessos.value) return;
  await executarEnvio(async () => {
    // Criou (ou já existia): fecha. "Já criado" mantém o aviso neutro, sem o toast de sucesso duplicado. Se criar falhar, o toast de erro sai e o
    // formulário continua aberto, com a lista de arquivos como estava e nada enviado.
    if (await salvarNovoProcesso(payload, arquivos)) closeForm();
  });
}

async function handleUpdate(id: string, payload: ProcessoFormPatchPayload): Promise<void> {
  if (!canWriteProcessos.value) return;
  await executarEnvio(async () => {
    try {
      const resultado = await salvarEdicao(id, payload);
      // Conflito: o modal segue aberto com o aviso (nada foi gravado); a pessoa decide recarregar.
      if (resultado.tipo === "conflito") return;
      showToast("Processo atualizado");
      closeForm();
    } catch (e) {
      showToast(getErrorMessage(e, "Erro ao atualizar processo"));
    }
  });
}

// "Recarregar dados atuais": busca a linha atual, o formulário recarrega por ela e as alterações em andamento
// são descartadas. Falha (rede) mantém o aviso na tela; processo excluído nesse meio-tempo fecha o modal.
async function handleRecarregarEdicao(): Promise<void> {
  try {
    const resultado = await recarregarEdicao();
    if (resultado.tipo === "removido") {
      showToast("Este processo não existe mais");
      closeForm();
    }
  } catch (e) {
    showToast(getErrorMessage(e, "Erro ao recarregar processo"));
  }
}

async function handleDelete(id: string): Promise<void> {
  if (!canWriteProcessos.value) return;
  try {
    await removeProcesso(id);
    showToast("Processo removido");
  } catch (e) {
    showToast(getErrorMessage(e, "Erro ao remover processo"));
  }
}

async function handlePatch(id: string, patch: Partial<NewProcessoDTO>): Promise<void> {
  if (!canWriteProcessos.value) return;
  // Cancelado é somente leitura: nenhuma alteração parte da lista (o servidor também recusa com 409).
  if (ehCancelado(processos.value.find((p) => p.id === id))) {
    showToast(ERRO_CANCELADO_EDITAR);
    return;
  }
  try {
    await patchProcesso(id, patch);
  } catch (e) {
    showToast(getErrorMessage(e, "Erro ao atualizar processo"));
  }
}
</script>

<template>
  <!--
    pb-20 abaixo de lg: folga pro botão flutuante "+ Novo processo" nunca cobrir o último item.
    Classe ESTÁTICA de propósito: condicionar por cargo (canWriteProcessos) aqui seria um
    atributo divergente entre SSR (sem usuário) e client (com usuário) — o Vue não corrige
    atributos no hydration e a folga nunca seria aplicada. Cargos somente-leitura ficam com
    80px de folga a mais, sem efeito visível.
  -->
  <!--
    Largura: a Lista fica na coluna de até 1400px de sempre; o Kanban usa a largura toda da janela (5 colunas de no
    mínimo 312px cabem lado a lado num monitor largo; no resto, só o quadro rola de lado). Altura automática nos dois:
    a única rolagem vertical é a do <main>. A classe do Kanban só entra DEPOIS de montar (mostrarKanban é false no SSR
    e na hidratação), então não há atributo divergente entre servidor e cliente.
  -->
  <!-- Teto de 2200px (max-w-fluida), centralizado, para Lista, Entregues e Kanban. Abaixo de 1640px de janela a Lista
       fica como sempre (o conteúdo nem chega a 1400px); o Kanban continua usando a janela inteira até 2440px. -->
  <div id="processos-page" class="mx-auto max-w-fluida pb-20 lg:pb-0">
    <GlobalHeader title="Follow-Up" subtitle="Acompanhamento dos processos em andamento.">
      <template #filters>
        <!-- mb-[3px] abaixo de lg: com o botão de aba de 44px (texto centrado), o texto fica com o mesmo respiro
             acima (a partir da busca) e abaixo (até a linha da barra). Em lg+ o mb-3.5 de sempre. -->
        <div id="processo-filtros" class="mb-[3px] flex flex-col gap-2.5 lg:mb-3.5 lg:flex-row lg:flex-wrap lg:items-center">
          <!-- Abaixo de lg: busca com o ícone de filtros DENTRO dela, à direita. Em lg+ o wrapper é
               `contents` (a busca volta a ser filha direta da linha de filtros, como sempre foi). -->
          <div class="flex items-stretch gap-2.5 lg:contents">
            <div class="relative min-w-0 flex-1 lg:w-[216px] lg:flex-none lg:shrink-0">
              <input
                id="processo-search"
                v-model="searchQuery"
                type="text"
                placeholder="Buscar em tudo"
                :aria-label="BUSCA_DESCRICAO"
                :title="BUSCA_DESCRICAO"
                class="w-full rounded-md border border-hairline bg-paper px-3 py-[11px] pr-[68px] text-[13.5px] focus:bg-white focus:outline-2 focus:outline-accent-dark lg:py-2 lg:pr-8"
              />
              <button
                v-if="searchQuery"
                id="btn-clear-processo-search"
                type="button"
                title="Limpar busca"
                aria-label="Limpar busca"
                class="absolute top-1/2 right-11 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-ink-soft transition-colors hover:text-danger lg:right-2"
                @click="searchQuery = ''"
              >
                ✕
              </button>
              <button
                id="btn-filtros-processo"
                type="button"
                title="Filtros"
                aria-label="Filtros"
                aria-haspopup="dialog"
                class="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-md text-ink-soft transition-colors hover:text-accent-dark lg:hidden"
                @click="showFiltros = true"
              >
                <svg viewBox="0 0 24 24" class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75"
                  />
                </svg>
                <span
                  v-if="filtrosAtivos > 0"
                  id="badge-filtros-ativos"
                  class="absolute top-1 right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-farm-blue px-1 text-[10px] font-semibold text-white"
                >
                  {{ filtrosAtivos }}
                </span>
              </button>
            </div>
          </div>

          <!-- Kanban | Lista: só para quem pode editar e só depois de montar (cliente). Abaixo de lg em linha própria,
               largura total; em lg+ logo depois da busca. -->
          <div v-if="mostrarAlternancia" id="processo-visao" class="shrink-0 lg:w-[176px]">
            <SegmentedControl
              id="processo-visao-toggle"
              label="Visão do Follow-Up"
              :model-value="visao"
              :options="VISAO_OPTIONS"
              @update:model-value="escolherVisao"
            />
          </div>

          <!-- Status: só na Lista, aba Em andamento (no Kanban cada status é uma coluna). -->
          <div v-if="!mostrarKanban && activeTab === 'andamento'" class="hidden shrink-0 lg:block lg:w-fit">
            <AppSelect id="filtro-status" v-model="statusFilter" :options="STATUS_FILTER_OPTIONS" />
          </div>

          <div class="hidden shrink-0 lg:block lg:w-fit">
            <AppSelect id="filtro-empresa" v-model="empresaFilter" :options="EMPRESA_FILTER_OPTIONS" />
          </div>

          <div class="hidden shrink-0 lg:block lg:w-fit">
            <AppSelect id="filtro-responsavel" v-model="responsavelFilter" :options="RESPONSAVEL_FILTER_OPTIONS" />
          </div>

          <!-- Lista: só em Em andamento (como o status): quem está em Entregues nunca entra em "Cotações ASD".
               Kanban: sempre (a regra já deixa a coluna Entregue vazia com o filtro ligado). -->
          <div v-if="mostrarKanban || activeTab === 'andamento'" class="hidden shrink-0 lg:block lg:w-fit">
            <AppSelect id="filtro-cotacao" v-model="cotacaoFilter" :options="COTACAO_FILTER_OPTIONS" />
          </div>

          <!-- Mandado de Segurança: só com ao menos um processo de Importação com "MS Anexado em"; Lista (Em andamento e
               Entregues) e Kanban. Na aba Nacional não aparece (não se aplica a ela). -->
          <div v-if="mostrarControleMandado" id="filtro-mandado-campo" class="hidden shrink-0 lg:block lg:w-fit">
            <AppSelect
              id="filtro-mandado"
              v-model="mandadoFilter"
              :options="MANDADO_FILTER_OPTIONS"
              aria-label="Mandado de Segurança"
            />
          </div>

          <!-- Abaixo de lg: só o "+" flutuante (FloatingAddButton) acima do BottomNav. Em lg+ o botão
               com texto volta pra linha de filtros, à direita, igual a antes. -->
          <FloatingAddButton v-if="canWriteProcessos" id="fab-novo-processo" label="Novo processo" @click="openCreateForm" />
          <button
            v-if="canWriteProcessos"
            id="btn-novo-processo"
            type="button"
            class="hidden rounded-lg bg-accent-dark px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:opacity-90 lg:ml-auto lg:block lg:shrink-0"
            @click="openCreateForm"
          >
            + Novo processo
          </button>
        </div>
      </template>

      <template #tabs>
        <!-- No Kanban não há abas: Entregue é uma coluna, com todos os entregues.
             Abaixo de lg as quatro abas dividem a largura em partes iguais e não cabem numa linha só (320 a 390px): o respiro
             lateral cai para 4px (nenhuma palavra é cortada; o número pode ir para a 2ª linha) e "Em andamento" vira
             "Andamento" (o "Em" some só na tela; o texto do botão continua "Em andamento (N)"). Com 4 abas, "Cancelados" (a palavra mais larga)
             só cabe a partir de ~372px de janela: abaixo disso a letra das abas cai para 12,5px e, abaixo de 340px, para 11,5px com respiro
             de 2px. Nenhuma palavra é cortada. No desktop, como sempre. -->
        <div v-if="!mostrarKanban" class="mb-3.5 flex gap-0 border-b border-hairline lg:gap-1">
          <button
            id="tab-andamento"
            type="button"
            class="min-w-0 flex-1 border-b-[3px] px-1 py-2 text-[13.5px] font-semibold transition-colors max-[371px]:text-[12.5px] max-[339px]:px-0.5 max-[339px]:text-[11.5px] max-lg:min-h-11 lg:flex-[0_1_auto] lg:border-b-2 lg:px-3.5"
            :class="activeTab === 'andamento' ? 'border-accent-dark text-accent-dark' : 'border-transparent text-ink-soft hover:text-ink'"
            @click="activeTab = 'andamento'"
          >
            <span class="max-lg:hidden">Em </span><span class="max-lg:capitalize">andamento</span> ({{ andamentoList.length }})
          </button>
          <button
            id="tab-entregues"
            type="button"
            class="min-w-0 flex-1 border-b-[3px] px-1 py-2 text-[13.5px] font-semibold transition-colors max-[371px]:text-[12.5px] max-[339px]:px-0.5 max-[339px]:text-[11.5px] max-lg:min-h-11 lg:flex-[0_1_auto] lg:border-b-2 lg:px-3.5"
            :class="activeTab === 'entregues' ? 'border-accent-dark text-accent-dark' : 'border-transparent text-ink-soft hover:text-ink'"
            @click="activeTab = 'entregues'"
          >
            Entregues ({{ entregueList.length }})
          </button>
          <!-- Cancelados: TODO processo cancelado (Importação ou Nacional). Só Empresa, Responsável e a busca valem para ela (e
               para o contador). -->
          <button
            id="tab-cancelados"
            type="button"
            class="min-w-0 flex-1 border-b-[3px] px-1 py-2 text-[13.5px] font-semibold transition-colors max-[371px]:text-[12.5px] max-[339px]:px-0.5 max-[339px]:text-[11.5px] max-lg:min-h-11 lg:flex-[0_1_auto] lg:border-b-2 lg:px-3.5"
            :class="activeTab === 'cancelados' ? 'border-accent-dark text-accent-dark' : 'border-transparent text-ink-soft hover:text-ink'"
            @click="activeTab = 'cancelados'"
          >
            Cancelados ({{ canceladoList.length }})
          </button>
          <!-- Nacional: os processos de compra Nacional NÃO cancelados (em andamento e entregues). Só Empresa, Responsável e a busca
               valem para ela (e para o contador). -->
          <button
            id="tab-nacional"
            type="button"
            class="min-w-0 flex-1 border-b-[3px] px-1 py-2 text-[13.5px] font-semibold transition-colors max-[371px]:text-[12.5px] max-[339px]:px-0.5 max-[339px]:text-[11.5px] max-lg:min-h-11 lg:flex-[0_1_auto] lg:border-b-2 lg:px-3.5"
            :class="activeTab === 'nacional' ? 'border-accent-dark text-accent-dark' : 'border-transparent text-ink-soft hover:text-ink'"
            @click="activeTab = 'nacional'"
          >
            Nacional ({{ nacionalList.length }})
          </button>
        </div>
      </template>
    </GlobalHeader>

    <ProcessoKanban
      v-if="mostrarKanban"
      class="mt-1 lg:mt-0"
      :processos="quadroProcessos"
      :foco-id="focoId"
      :movendo="movendo"
      @abrir="abrirPainel"
      @mover="pedirMover"
    />
    <ProcessoGroupList
      v-else-if="activeTab === 'andamento'"
      :processos="andamentoList"
      :readonly="!canWriteProcessos"
      :flat="flatList"
      :foco-id="focoId"
      :selecionado-id="selecionadoId"
      :contagem-pasta="contagemPasta"
      :abertura="aberturaAndamento"
      :consultores="consultores"
      @abrir="abrirPainel"
      @delete="handleDelete"
    />
    <ProcessoDeliveredList
      v-else-if="activeTab === 'entregues'"
      :processos="entregueList"
      :readonly="!canWriteProcessos"
      :foco-id="focoId"
      :selecionado-id="selecionadoId"
      :contagem-pasta="contagemPasta"
      @abrir="abrirPainel"
      @edit="openEditForm"
      @delete="handleDelete"
      @patch="handlePatch"
    />
    <ProcessoCanceladoList
      v-else-if="activeTab === 'cancelados'"
      :processos="canceladoList"
      :foco-id="focoId"
      :selecionado-id="selecionadoId"
      @abrir="abrirPainel"
    />
    <ProcessoNacionalList
      v-else
      :processos="nacionalList"
      :foco-id="focoId"
      :selecionado-id="selecionadoId"
      @abrir="abrirPainel"
    />

    <!-- Barra lateral do processo: Kanban e Lista (z-880, abaixo do formulário e dos ConfirmDialog). -->
    <ProcessoPainel
      v-if="painelProcesso"
      :key="painelProcesso.id"
      :processo="painelProcesso"
      :readonly="!canWriteProcessos"
      :contagem-pasta="contagemPasta"
      :movendo="movendo.has(painelProcesso.id)"
      @close="fecharPainel"
      @edit="openEditForm"
      @delete="handleDelete"
      @mover="pedirMover"
      @cancelar="abrirCancelar"
      @reativar="abrirReativar"
    />

    <!-- Destino Entregue (arrastar e menu): o modal "Confirme a data de entrega" NO LUGAR do ConfirmDialog. Só "Confirmar
         entrega" move; Cancelar e Esc limpam o pedido (nada foi gravado). -->
    <ProcessoEntregaModal
      v-if="pedidoMover?.tipo === 'entrega'"
      :key="pedidoMover.processo.id"
      :paciente="pedidoMover.processo.paciente"
      :pasta="pedidoMover.processo.pasta"
      :data-inicial="pedidoMover.dataInicial"
      @confirm="(dataEntrega) => confirmarMover(dataEntrega)"
      @close="cancelarMover"
    />
    <!-- Confirmação de mudança de coluna (arrastar e menu) para os demais destinos: BaseModal z-900, por cima do painel. -->
    <ConfirmDialog
      v-else-if="pedidoMover"
      title="Mover processo"
      :message="pedidoMover.mensagem"
      confirm-label="Mover"
      cancel-label="Cancelar"
      reforcado
      @confirm="confirmarMover"
      @close="cancelarMover"
    />
    <!-- Resultado da mudança de coluna para leitor de tela. -->
    <p id="kanban-anuncio" class="sr-only" aria-live="polite" role="status">{{ anuncioMover }}</p>

    <!-- Cancelar e reativar o processo (botões do rodapé da barra lateral): BaseModal z-900, por cima da barra. -->
    <ProcessoCancelarModal
      v-if="pedidoCancelamento?.tipo === 'cancelar'"
      :key="pedidoCancelamento.processo.id"
      :paciente="pedidoCancelamento.processo.paciente"
      :numero-po="pedidoCancelamento.processo.numeroPo"
      :enviando="enviandoCancelamento"
      :erro="erroCancelamento"
      @confirm="(motivo) => cancelarProcessoConfirmado(pedidoCancelamento!.processo, motivo)"
      @close="fecharCancelamento"
    />
    <ProcessoReativarModal
      v-else-if="pedidoCancelamento?.tipo === 'reativar'"
      :key="pedidoCancelamento.processo.id"
      :processo="pedidoCancelamento.processo"
      :enviando="enviandoCancelamento"
      :erro="erroCancelamento"
      @confirm="reativarProcessoConfirmado(pedidoCancelamento!.processo)"
      @close="fecharCancelamento"
    />
    <p id="cancelamento-anuncio" class="sr-only" aria-live="polite" role="status">{{ anuncioCancelamento }}</p>

    <ProcessoFiltrosSheet
      v-if="showFiltros"
      v-model:status="statusFilter"
      v-model:empresa="empresaFilter"
      v-model:responsavel="responsavelFilter"
      v-model:cotacao="cotacaoFilter"
      v-model:mandado="mandadoFilter"
      :show-mandado="mostrarControleMandado"
      :show-status="!mostrarKanban && activeTab === 'andamento'"
      :show-cotacao="mostrarKanban || activeTab === 'andamento'"
      @close="showFiltros = false"
    />

    <ProcessoFormModal
      v-if="showFormModal && canWriteProcessos"
      :editing-processo="editingProcesso"
      :consultores="consultores"
      :cadastros="cadastrosFollowUp"
      :conflito="conflitoEdicao"
      :recarregando="recarregandoEdicao"
      :salvando="salvando"
      @submit="handleSubmit"
      @update="handleUpdate"
      @recarregar="handleRecarregarEdicao"
      @close="closeForm"
      @invalid="handleInvalid"
      @unchanged="handleUnchanged"
    />
  </div>
</template>
