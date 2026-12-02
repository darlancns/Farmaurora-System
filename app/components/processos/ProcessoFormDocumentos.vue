<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { LEGEND_CLASS } from "../../utils/processoFormClasses";
import { arquivosDoSoltar, arrastoTemArquivos, instalarBarreiraDeArquivos } from "../../utils/arrastarArquivos";
import { formatarTamanho, tituloDoAvisoDeRecusa, type RecusaDeArquivo } from "../../utils/processoDocumentosApresentacao";
import { LIMITE_ARQUIVOS_DO_FORMULARIO, rodapeDosArquivos, type ArquivoDoFormulario } from "../../utils/processoFormArquivos";
import DocumentoSelo from "./DocumentoSelo.vue";
import DocumentosAvisoRecusa from "./DocumentosAvisoRecusa.vue";
import ProcessoIcone from "./ProcessoIcone.vue";

// O bloco "Documentos" do formulário de NOVO processo (só ao criar). É um <div>, não um <fieldset>: o formulário continua com os 5 fieldsets de
// sempre. Mostra os arquivos escolhidos (que só seguem para o servidor depois que o processo for criado), a zona de escolher/soltar e o aviso
// dos recusados. Apresentacional: a lista e o aviso vêm do formulário (useArquivosDoFormulario); aqui só há eventos. Ids `processo-anexos-*`.
// Estilo e selo do tipo: os mesmos da seção Documentos da barra lateral.
const props = defineProps<{ arquivos: ArquivoDoFormulario[]; recusas: RecusaDeArquivo[] }>();

const emit = defineEmits<{
  escolher: [arquivos: File[]];
  remover: [chave: string];
  "fechar-aviso": [];
}>();

const inputRef = ref<HTMLInputElement | null>(null);
const arrastando = ref(false);
let profundidadeDoArrasto = 0;
let desligarBarreira: (() => void) | null = null;

const rodape = computed(() => rodapeDosArquivos(props.arquivos));

// Soltar um arquivo FORA da zona (o fundo escuro do modal, por exemplo) faria o navegador abri-lo e a tela seria perdida. A barra lateral
// instala essa barreira, mas o formulário abre sem ela; aqui ela vale enquanto este bloco existir. O que a zona já tratou (preventDefault) passa.
onMounted(() => {
  desligarBarreira = instalarBarreiraDeArquivos();
});
onBeforeUnmount(() => {
  desligarBarreira?.();
  desligarBarreira = null;
});

function abrirSeletor(): void {
  inputRef.value?.click();
}

function aoEscolher(event: Event): void {
  const input = event.target as HTMLInputElement;
  const escolhidos = Array.from(input.files ?? []);
  input.value = ""; // permite escolher o mesmo arquivo de novo
  if (escolhidos.length) emit("escolher", escolhidos);
}

// Só ARQUIVO é tratado (texto e o resto passam sem ninguém tocar).
function aoEntrar(event: DragEvent): void {
  if (!arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  profundidadeDoArrasto += 1;
  arrastando.value = true;
}

function aoArrastarSobre(event: DragEvent): void {
  if (!arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  arrastando.value = true;
}

function aoSair(event: DragEvent): void {
  if (!arrastoTemArquivos(event.dataTransfer)) return;
  profundidadeDoArrasto = Math.max(0, profundidadeDoArrasto - 1);
  if (profundidadeDoArrasto === 0) arrastando.value = false;
}

function aoSoltar(event: DragEvent): void {
  if (!arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  profundidadeDoArrasto = 0;
  arrastando.value = false;
  const soltos = arquivosDoSoltar(event.dataTransfer);
  if (soltos.length) emit("escolher", soltos);
}

// Avisos para leitor de tela (região viva): a quantidade na lista e os recusados.
const anuncio = ref("");
function anunciar(texto: string): void {
  anuncio.value = anuncio.value === texto ? `${texto}​` : texto;
}
watch(
  () => props.recusas.length,
  (n) => {
    if (n > 0) anunciar(tituloDoAvisoDeRecusa(n));
  },
);
watch(
  () => props.arquivos.length,
  (n, antes) => {
    if (n !== antes) anunciar(n === 0 ? "Nenhum arquivo na lista" : rodapeDosArquivos(props.arquivos));
  },
);

// Mesma moldura dos fieldsets (borda, raio, padding), SEM o `lg:min-w-min` deles: aquilo é para <fieldset> (que nasce com min-width: min-content);
// aqui é um <div>, e o nome comprido de um arquivo (truncado) não pode alargar o formulário. O título reproduz a legenda do fieldset: mesmas classes
// (LEGEND_CLASS) assentadas sobre a borda de cima, com o fundo do modal cobrindo o traço atrás do texto.
// No fieldset a legenda (16,5px de altura) fica no alto da caixa e a borda desce até o meio dela; aqui a borda fica no alto da caixa e o título sobe
// meio pixel acima dela. Para os dois ficarem iguais: a caixa desce 7,75px (meia legenda menos o meio pixel da borda: mesmo vão entre os blocos) e o
// padding de cima ganha esses mesmos 7,75px (o conteúdo começa onde começa no fieldset).
const BLOCO_CLASS = "relative mt-[7.75px] min-w-0 rounded-md border border-hairline p-3 pt-[19.75px]";
const TITULO_CLASS = `absolute top-[-0.5px] left-3 -translate-y-1/2 bg-paper-raised ${LEGEND_CLASS}`;
</script>

<template>
  <div
    id="processo-anexos"
    data-testid="processo-anexos"
    role="group"
    aria-labelledby="processo-anexos-titulo"
    :class="BLOCO_CLASS"
    @dragenter="aoEntrar"
    @dragover="aoArrastarSobre"
    @dragleave="aoSair"
    @drop="aoSoltar"
  >
    <!-- Escondido (display none: nunca recebe foco nem entra no Tab). O rótulo acessível é para quem o encontra pela árvore de acessibilidade. -->
    <input
      id="processo-anexos-input"
      ref="inputRef"
      type="file"
      multiple
      hidden
      tabindex="-1"
      aria-describedby="processo-anexos-ajuda"
      aria-label="Escolher arquivos para anexar ao processo"
      @change="aoEscolher"
    />

    <p id="processo-anexos-titulo" :class="TITULO_CLASS">Documentos</p>
    <!-- Só para leitor de tela (ligado à zona e ao input por aria-describedby): na tela, quem explica os limites é o aviso de recusa. -->
    <p id="processo-anexos-ajuda" class="sr-only">
      Até {{ LIMITE_ARQUIVOS_DO_FORMULARIO }} arquivos por vez, 25 MB cada. Programas (.exe, .msi…) não são aceitos.
    </p>

    <DocumentosAvisoRecusa v-if="recusas.length" class="mb-2.5" prefixo-id="processo-anexos" :recusas="recusas" @fechar="emit('fechar-aviso')" />

    <ul v-if="arquivos.length" id="processo-anexos-lista" class="divide-y divide-[#e3e9e8]">
      <li v-for="a in arquivos" :id="`processo-anexo-${a.chave}`" :key="a.chave" data-testid="processo-anexo" class="flex items-center gap-3 py-2">
        <DocumentoSelo :nome="a.nome" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-[14px] leading-snug font-medium text-ink" :title="a.nome">{{ a.nome }}</p>
          <p class="truncate text-[12px] leading-snug text-ink-soft">{{ formatarTamanho(a.tamanho) }} · enviado ao salvar</p>
        </div>
        <button
          :id="`processo-anexos-remover-${a.chave}`"
          type="button"
          title="Remover da lista"
          :aria-label="`Remover ${a.nome} da lista`"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-paper hover:text-ink focus-visible:ring-2 focus-visible:ring-accent-dark focus-visible:outline-none lg:h-9 lg:w-9"
          @click="emit('remover', a.chave)"
        >
          <ProcessoIcone chave="fechar" class="h-[18px] w-[18px]" />
        </button>
      </li>
    </ul>
    <p v-if="arquivos.length" id="processo-anexos-total" class="mt-1 mb-2.5 text-[12px] font-medium text-ink-soft">{{ rodape }}</p>

    <!-- A zona: um botão (alcançável pelo teclado) que também é o alvo de soltar. Celular: botão tracejado de 48px; computador: zona tracejada. -->
    <button
      id="processo-anexos-escolher"
      type="button"
      aria-describedby="processo-anexos-ajuda"
      class="flex h-12 w-full items-center justify-center gap-2 rounded-md border border-dashed px-3 text-[14px] font-semibold text-accent-dark transition-colors focus-visible:outline-2 focus-visible:outline-accent-dark lg:h-auto lg:flex-col lg:gap-1 lg:px-4 lg:py-5 lg:text-[13px]"
      :class="arrastando ? 'border-solid border-accent-dark bg-[#e9f1f7]' : 'border-[#7d9094] bg-paper hover:bg-[#e9f1f7]'"
      @click="abrirSeletor"
    >
      <ProcessoIcone :chave="arrastando ? 'upload' : 'clipe'" class="h-4 w-4 shrink-0 lg:h-5 lg:w-5" />
      <span class="lg:hidden">Toque para escolher arquivos</span>
      <span class="hidden lg:inline">{{ arrastando ? "Solte para anexar" : "Arraste arquivos aqui ou escolha" }}</span>
    </button>

    <p id="processo-anexos-anuncio" class="sr-only" role="status" aria-live="polite">{{ anuncio }}</p>
  </div>
</template>
