<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import type { DocumentoDoProcesso } from "#shared/types/processoDocumento";
import { useDocumentosDoProcesso } from "../../composables/useDocumentosDoProcesso";
import { useFilaDocumentos } from "../../composables/useFilaDocumentos";
import { arquivosDoSoltar, arrastoTemArquivos } from "../../utils/arrastarArquivos";
import type { RecusaDeArquivo } from "../../utils/processoDocumentosApresentacao";
import { tituloDoAvisoDeRecusa } from "../../utils/processoDocumentosApresentacao";
import { DEFAULT_VISAO_DOCUMENTOS, lerVisaoDocumentos, salvarVisaoDocumentos, type VisaoDocumentos } from "../../utils/processoDocumentosVisao";
import type { ArmazenamentoVisao } from "../../utils/processoVisao";
import ConfirmDialog from "../ConfirmDialog.vue";
import AlternanciaVisaoDocumentos from "./AlternanciaVisaoDocumentos.vue";
import DocumentoCartao from "./DocumentoCartao.vue";
import DocumentoEnvioLinha from "./DocumentoEnvioLinha.vue";
import DocumentoLinha from "./DocumentoLinha.vue";
import DocumentosAvisoRecusa from "./DocumentosAvisoRecusa.vue";
import ProcessoIcone from "./ProcessoIcone.vue";

// A seção DOCUMENTOS da barra lateral do processo (depois de "Atualizações", antes de "Excluir processo"): lista ou grade, anexar (botão e
// arrastar), enviando, abrir, baixar e apagar. Quem NÃO pode editar (`readonly`: consultor e conta só-leitura) só VÊ e BAIXA, e a seção só
// existe se houver documentos; quem pode editar a vê sempre. Os envios moram na fila de módulo (useFilaDocumentos) e continuam se a barra
// fechar. A lista vem de useDocumentosDoProcesso (respostas de outro processo são descartadas). Nada aqui conhece o caminho do Storage.
const props = withDefaults(defineProps<{ processoId: string; readonly?: boolean }>(), { readonly: false });

const emit = defineEmits<{
  /** Quantos documentos há (null = ainda não se sabe): a confirmação de excluir o processo usa. */
  resumo: [quantidade: number | null];
}>();

const lista = useDocumentosDoProcesso(() => props.processoId);
const fila = useFilaDocumentos();

const podeEditar = computed(() => !props.readonly);

// ── Visão Lista | Grade (lembrada no navegador) ─────────────────────────────────────────────────────────────
function armazenamento(): ArmazenamentoVisao | null {
  try {
    return window.localStorage;
  } catch {
    return null; // localStorage bloqueado: a visão só não fica lembrada
  }
}
const visao = ref<VisaoDocumentos>(DEFAULT_VISAO_DOCUMENTOS);
onMounted(() => {
  visao.value = lerVisaoDocumentos(armazenamento());
});
function escolherVisao(nova: VisaoDocumentos): void {
  visao.value = nova;
  salvarVisaoDocumentos(armazenamento(), nova);
}

// ── O que aparece ───────────────────────────────────────────────────────────────────────────────────────────
const itensDaFila = computed(() => fila.itensDoProcesso(props.processoId));
// O arquivo recém-enviado fica um instante como linha verde "Enviado"; enquanto isso a lista não o repete.
const idsEnviadosNaFila = computed(() => new Set(itensDaFila.value.filter((i) => i.estado === "enviado" && i.documentoId).map((i) => i.documentoId)));
const documentos = computed(() => lista.documentos.value.filter((d) => !idsEnviadosNaFila.value.has(d.id)));

const carregando = computed(() => lista.estado.value === "carregando");
const comErro = computed(() => lista.estado.value === "erro");
const quantidade = computed<number | null>(() => (lista.estado.value === "pronto" ? lista.documentos.value.length : null));
// Quem pode editar vê a seção sempre. Quem só lê, só se houver documentos (ou para tentar de novo, se a lista não carregou).
const visivel = computed(() => podeEditar.value || lista.documentos.value.length > 0 || comErro.value);
const vazio = computed(() => podeEditar.value && lista.estado.value === "pronto" && documentos.value.length === 0 && itensDaFila.value.length === 0);
const mostraAnexar = computed(() => podeEditar.value && !vazio.value);
const mostraAlternancia = computed(() => lista.estado.value === "pronto" && lista.documentos.value.length > 0);

watch(quantidade, (n) => emit("resumo", n), { immediate: true });

// ── Anexar: botão e arrastar ────────────────────────────────────────────────────────────────────────────────
const inputRef = ref<HTMLInputElement | null>(null);
const secaoRef = ref<HTMLElement | null>(null);
const recusas = ref<RecusaDeArquivo[]>([]);
const arrastando = ref(false);
let profundidadeDoArrasto = 0;

function anexar(selecionados: File[]): void {
  if (!podeEditar.value || selecionados.length === 0) return;
  const resultado = fila.adicionar(props.processoId, selecionados);
  recusas.value = resultado.recusados;
  if (resultado.recusados.length) anunciar(tituloDoAvisoDeRecusa(resultado.recusados.length));
  else if (resultado.adicionados) anunciar(resultado.adicionados === 1 ? "Enviando 1 arquivo" : `Enviando ${resultado.adicionados} arquivos`);
}

function abrirSeletor(): void {
  inputRef.value?.click();
}

function aoEscolherArquivos(event: Event): void {
  const input = event.target as HTMLInputElement;
  const escolhidos = Array.from(input.files ?? []);
  input.value = ""; // permite escolher o mesmo arquivo de novo depois
  anexar(escolhidos);
}

// Só ARQUIVO é tratado aqui (texto e o resto passam sem ninguém tocar). Quem não pode editar não tem nenhum destes ouvintes: o arrasto cai
// na barreira geral da barra, que só cancela.
function aoEntrarNoArrasto(event: DragEvent): void {
  if (!podeEditar.value || !arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  profundidadeDoArrasto += 1;
  arrastando.value = true;
}

function aoArrastarSobre(event: DragEvent): void {
  if (!podeEditar.value || !arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  arrastando.value = true;
}

function aoSairDoArrasto(event: DragEvent): void {
  if (!podeEditar.value || !arrastoTemArquivos(event.dataTransfer)) return;
  profundidadeDoArrasto = Math.max(0, profundidadeDoArrasto - 1);
  if (profundidadeDoArrasto === 0) arrastando.value = false;
}

function aoSoltar(event: DragEvent): void {
  if (!podeEditar.value || !arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  profundidadeDoArrasto = 0;
  arrastando.value = false;
  anexar(arquivosDoSoltar(event.dataTransfer));
}

// ── Apagar (com confirmação) ────────────────────────────────────────────────────────────────────────────────
const aApagar = ref<DocumentoDoProcesso | null>(null);
const apagandoAgora = ref(false);

function pedirParaApagar(documento: DocumentoDoProcesso): void {
  if (!podeEditar.value) return;
  aApagar.value = documento;
}

function focarPorId(id: string): boolean {
  const alvo = document.getElementById(id);
  alvo?.focus();
  return Boolean(alvo);
}

async function confirmarApagar(): Promise<void> {
  const documento = aApagar.value;
  if (!documento || apagandoAgora.value) return;
  // Depois de apagar, o foco vai para o próximo item (ou o anterior, se era o último); sem nenhum, para "Anexar".
  const i = documentos.value.findIndex((d) => d.id === documento.id);
  const vizinho = documentos.value[i + 1] ?? documentos.value[i - 1] ?? null;
  apagandoAgora.value = true;
  const apagou = await lista.apagar(documento);
  apagandoAgora.value = false;
  aApagar.value = null;
  if (!apagou) {
    await nextTick();
    focarPorId(`btn-documento-apagar-${documento.id}`);
    return;
  }
  anunciar(`${documento.nomeOriginal} apagado`);
  await nextTick();
  if (vizinho && focarPorId(`btn-documento-baixar-${vizinho.id}`)) return;
  if (!focarPorId("btn-documentos-anexar")) focarPorId("btn-documentos-anexar-vazio");
}

// ── Avisos para leitor de tela (progresso e erros) ──────────────────────────────────────────────────────────
const anuncio = ref("");
function anunciar(texto: string): void {
  // Texto igual ao anterior não seria lido de novo: troca por um invisível no meio.
  anuncio.value = anuncio.value === texto ? `${texto}​` : texto;
}

const estadosAnteriores = new Map<string, string>();
watch(
  () => itensDaFila.value.map((i) => [i.chave, i.estado, i.nome] as const),
  (atuais) => {
    const vivos = new Set<string>();
    for (const [chave, estado, nome] of atuais) {
      vivos.add(chave);
      if (estadosAnteriores.get(chave) !== estado) {
        if (estado === "enviado") anunciar(`${nome} enviado`);
        else if (estado === "erro") anunciar(`Não foi possível enviar ${nome}`);
      }
      estadosAnteriores.set(chave, estado);
    }
    for (const chave of [...estadosAnteriores.keys()]) if (!vivos.has(chave)) estadosAnteriores.delete(chave);
  },
);

const TITULO_SECAO_BASE = "text-[11px] font-semibold tracking-wide uppercase";
</script>

<template>
  <section
    v-if="visivel"
    id="painel-bloco-documentos"
    ref="secaoRef"
    data-testid="documentos-secao"
    :aria-busy="carregando ? 'true' : undefined"
    class="relative"
    @dragenter="aoEntrarNoArrasto"
    @dragover="aoArrastarSobre"
    @dragleave="aoSairDoArrasto"
    @drop="aoSoltar"
  >
    <!-- O seletor de arquivos fica escondido (display none: nunca recebe foco nem entra no Tab); "Anexar" o aciona. Id novo, fora do pf-*. -->
    <input v-if="podeEditar" id="input-documentos-arquivos" ref="inputRef" type="file" multiple hidden tabindex="-1" @change="aoEscolherArquivos" />

    <div class="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h3 class="flex items-center gap-2" :class="TITULO_SECAO_BASE">
        <span class="text-ink-soft">Documentos</span>
        <span v-if="quantidade" id="documentos-contador" class="rounded-full bg-[#e6edf1] px-2 py-px text-[11px] leading-snug font-semibold text-ink-soft">{{ quantidade }}</span>
      </h3>
      <div v-if="mostraAnexar || mostraAlternancia" class="flex min-w-0 basis-full items-center gap-2 sm:basis-auto">
        <button
          v-if="mostraAnexar"
          id="btn-documentos-anexar"
          type="button"
          class="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-accent-dark bg-paper-raised px-3.5 text-[12.5px] font-semibold text-accent-dark transition-colors hover:bg-[#e9f1f7] focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:ring-offset-1 focus-visible:outline-none sm:flex-none lg:h-9"
          @click="abrirSeletor"
        >
          <ProcessoIcone chave="clipe" class="h-4 w-4 shrink-0" />
          Anexar
        </button>
        <AlternanciaVisaoDocumentos v-if="mostraAlternancia" :model-value="visao" @update:model-value="escolherVisao" />
      </div>
    </div>

    <DocumentosAvisoRecusa v-if="recusas.length" class="mb-3" :recusas="recusas" @fechar="recusas = []" />

    <!-- Carregando: 2 linhas "esqueleto". -->
    <ul v-if="carregando" id="documentos-carregando" aria-busy="true" aria-label="Carregando documentos" class="divide-y divide-[#e3e9e8]">
      <li v-for="n in 2" :key="n" class="flex animate-pulse items-center gap-3 py-2.5">
        <span class="h-9 w-9 shrink-0 rounded-lg bg-[#e6edf1]" />
        <span class="flex-1 space-y-1.5">
          <span class="block h-3.5 w-2/3 rounded bg-[#e6edf1]" />
          <span class="block h-3 w-1/3 rounded bg-[#eef2f1]" />
        </span>
      </li>
    </ul>

    <!-- Erro ao carregar. -->
    <div v-else-if="comErro" id="documentos-erro" role="alert" class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-[#f1c1bb] bg-[#fdecea] px-3 py-2.5 text-[#7a1a12]">
      <span class="text-[13px] leading-snug">Não foi possível carregar os documentos.</span>
      <button
        id="btn-documentos-recarregar"
        type="button"
        class="inline-flex min-h-11 items-center rounded-lg border border-[#f1c1bb] bg-paper-raised px-3 text-[12.5px] font-semibold text-[#7a1a12] transition-colors hover:bg-white lg:min-h-9"
        @click="lista.carregar()"
      >
        Tentar de novo
      </button>
    </div>

    <!-- Vazio (só quem pode editar): caixa tracejada com o botão cheio. -->
    <div
      v-else-if="vazio"
      id="documentos-vazio"
      class="flex flex-col items-center rounded-xl border border-dashed border-[#7d9094] px-4 py-6 text-center"
    >
      <ProcessoIcone chave="pasta" class="h-8 w-8 text-ink-soft" />
      <p class="mt-2 text-[14px] font-medium text-ink">Nenhum documento ainda</p>
      <p class="mt-1 max-w-[320px] text-[12.5px] leading-snug text-ink-soft">
        Anexe laudos, receitas, invoices e outros arquivos deste processo. Também dá para arrastar os arquivos até aqui.
      </p>
      <button
        id="btn-documentos-anexar-vazio"
        type="button"
        class="mt-3.5 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent-dark px-4 text-[13px] font-semibold text-white transition-colors hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:ring-offset-2 focus-visible:outline-none lg:min-h-9"
        @click="abrirSeletor"
      >
        <ProcessoIcone chave="clipe" class="h-4 w-4 shrink-0" />
        Anexar documentos
      </button>
    </div>

    <template v-else>
      <!-- A fila deste processo: na fila, enviando, enviado (verde) e com erro. -->
      <ul v-if="itensDaFila.length" id="documentos-envios" class="divide-y divide-[#e3e9e8]" :class="{ 'border-b border-[#e3e9e8]': documentos.length }">
        <DocumentoEnvioLinha
          v-for="item in itensDaFila"
          :key="item.chave"
          :item="item"
          @cancelar="fila.cancelar(item.chave)"
          @descartar="fila.cancelar(item.chave)"
          @tentar="fila.tentarDeNovo(item.chave)"
        />
      </ul>

      <ul v-if="visao === 'lista' && documentos.length" id="documentos-lista" class="divide-y divide-[#e3e9e8]">
        <DocumentoLinha
          v-for="d in documentos"
          :key="d.id"
          :documento="d"
          :readonly="readonly"
          :ocupado="lista.ocupados.has(d.id)"
          :apagando="lista.apagando.has(d.id)"
          :aviso="lista.avisos[d.id] ?? null"
          @abrir="lista.abrir(d)"
          @baixar="lista.baixar(d)"
          @apagar="pedirParaApagar(d)"
        />
      </ul>
      <ul v-else-if="visao === 'grade' && documentos.length" id="documentos-grade" class="mt-2.5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <DocumentoCartao
          v-for="d in documentos"
          :key="d.id"
          :processo-id="processoId"
          :documento="d"
          :readonly="readonly"
          :ocupado="lista.ocupados.has(d.id)"
          :apagando="lista.apagando.has(d.id)"
          :aviso="lista.avisos[d.id] ?? null"
          @abrir="lista.abrir(d)"
          @baixar="lista.baixar(d)"
          @apagar="pedirParaApagar(d)"
        />
      </ul>
    </template>

    <!-- Arrastando arquivo por cima: a seção inteira vira o alvo. pointer-events-none: não atrapalha os eventos de arrasto dos filhos. -->
    <div
      v-if="arrastando && podeEditar"
      id="documentos-soltar"
      class="pointer-events-none absolute inset-x-2 inset-y-1 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-accent-dark bg-[#e9f1f7]/95"
    >
      <span class="inline-flex items-center gap-2 text-[14px] font-semibold text-accent-dark">
        <ProcessoIcone chave="upload" class="h-5 w-5" />
        Solte para anexar
      </span>
    </div>

    <!-- Progresso e erros para leitor de tela. -->
    <p id="documentos-anuncio" class="sr-only" role="status" aria-live="polite">{{ anuncio }}</p>

    <!-- Teleport pro <body>: o ConfirmDialog (BaseModal, z-900) fica por cima da barra (z-880). -->
    <Teleport to="body">
      <ConfirmDialog
        v-if="aApagar && podeEditar"
        title="Apagar este documento?"
        :message="`${aApagar.nomeOriginal} sai da lista deste processo. O arquivo continua guardado.`"
        confirm-label="Apagar"
        cancel-label="Cancelar"
        danger
        reforcado
        :loading="apagandoAgora"
        @confirm="confirmarApagar"
        @close="aApagar = null"
      >
        <template #mensagem>
          <strong class="font-semibold text-ink">{{ aApagar.nomeOriginal }}</strong> sai da lista deste processo. O arquivo continua guardado.
        </template>
      </ConfirmDialog>
    </Teleport>
  </section>
</template>
