import { onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import type { DocumentoDoProcesso } from "#shared/types/processoDocumento";
import { abrirAbaEmBranco, apontarAba, dispararDownload } from "../utils/abrirDocumento";
import { apagarDocumento, listarDocumentos, urlDoDocumento } from "../utils/apiDocumentos";
import { useFilaDocumentos } from "./useFilaDocumentos";

// Os documentos de UM processo (a lista da barra lateral) e as ações sobre eles: carregar, abrir, baixar, apagar. O processo vem de uma função:
// se ele mudar, a lista e as respostas atrasadas do anterior são descartadas (nada de lista de um processo aparecendo em outro). Não guarda
// caminho do Storage: a lista não o traz. Testes: tests/unit/processoDocumentosLista.spec.ts e processoDocumentosAcoes.spec.ts.

export type EstadoDaLista = "carregando" | "pronto" | "erro";

export const AVISO_AO_ABRIR = "Não foi possível abrir. Tente de novo.";
export const AVISO_AO_BAIXAR = "Não foi possível baixar. Tente de novo.";
export const AVISO_AO_APAGAR = "Não foi possível apagar. Tente de novo.";
export const AVISO_ABA_BLOQUEADA = "O navegador bloqueou a nova aba. Libere pop-ups para este site ou use Baixar.";

export function useDocumentosDoProcesso(processoId: () => string) {
  const fila = useFilaDocumentos();
  const documentos = ref<DocumentoDoProcesso[]>([]);
  const estado = ref<EstadoDaLista>("carregando");
  /** Aviso curto por documento (abrir, baixar, apagar que falharam): aparece na própria linha. */
  const avisos = reactive<Record<string, string>>({});
  /** Documentos com uma ação em andamento (abrir, baixar ou apagar): os botões ficam desabilitados. */
  const ocupados = reactive(new Set<string>());
  const apagando = reactive(new Set<string>());

  let sequencia = 0;
  let controle: AbortController | null = null;
  let desligarAviso: (() => void) | null = null;

  /** Carrega a lista. Só a ÚLTIMA chamada, do processo ATUAL, vale: respostas atrasadas e de outro processo são ignoradas. */
  async function carregar(): Promise<void> {
    const minha = ++sequencia;
    const id = processoId();
    controle?.abort();
    const meuControle = new AbortController();
    controle = meuControle;
    const primeira = estado.value !== "pronto";
    if (primeira) estado.value = "carregando";
    try {
      const { documentos: lista } = await listarDocumentos(id, meuControle.signal);
      if (minha !== sequencia || id !== processoId()) return;
      documentos.value = lista;
      estado.value = "pronto";
    } catch {
      if (minha !== sequencia || id !== processoId() || meuControle.signal.aborted) return;
      // Uma recarga que falha mantém a lista que já está na tela; só a primeira carga vira erro.
      if (primeira) estado.value = "erro";
    }
  }

  function inscrever(): void {
    desligarAviso?.();
    // O documento confirmado entra na lista na hora (sem esperar a recarga) e a lista é sincronizada em seguida.
    desligarAviso = fila.aoConcluir(processoId(), (documento) => {
      if (!documentos.value.some((d) => d.id === documento.id)) documentos.value = [documento, ...documentos.value];
      if (estado.value !== "pronto") estado.value = "pronto";
      void carregar();
    });
  }

  onMounted(() => {
    inscrever();
    void carregar();
  });

  watch(processoId, (novo, antigo) => {
    if (novo === antigo) return;
    sequencia += 1;
    controle?.abort();
    documentos.value = [];
    estado.value = "carregando";
    for (const chave of Object.keys(avisos)) delete avisos[chave];
    ocupados.clear();
    apagando.clear();
    inscrever();
    void carregar();
  });

  onBeforeUnmount(() => {
    sequencia += 1;
    controle?.abort();
    desligarAviso?.();
    desligarAviso = null;
  });

  function limparAviso(id: string): void {
    delete avisos[id];
  }

  /** ABRIR: a nova aba abre AGORA (síncrono no clique, senão viraria pop-up bloqueado) e depois aponta para a URL. */
  async function abrir(documento: DocumentoDoProcesso): Promise<void> {
    if (ocupados.has(documento.id)) return;
    const aba = abrirAbaEmBranco();
    ocupados.add(documento.id);
    limparAviso(documento.id);
    const id = processoId();
    try {
      const { url, modo } = await urlDoDocumento(id, documento.id, "abrir");
      if (modo === "baixar") {
        aba?.close();
        dispararDownload(url);
      } else if (aba) {
        apontarAba(aba, url);
      } else {
        avisos[documento.id] = AVISO_ABA_BLOQUEADA;
      }
    } catch {
      aba?.close();
      avisos[documento.id] = AVISO_AO_ABRIR;
    } finally {
      ocupados.delete(documento.id);
    }
  }

  /** BAIXAR: o download sai com o nome original (a URL assinada já leva `download=`). */
  async function baixar(documento: DocumentoDoProcesso): Promise<void> {
    if (ocupados.has(documento.id)) return;
    ocupados.add(documento.id);
    limparAviso(documento.id);
    try {
      const { url } = await urlDoDocumento(processoId(), documento.id, "baixar");
      dispararDownload(url);
    } catch {
      avisos[documento.id] = AVISO_AO_BAIXAR;
    } finally {
      ocupados.delete(documento.id);
    }
  }

  /** APAGAR (já confirmado pela pessoa): some da lista só se o servidor confirmar; falha mantém o item e avisa na linha. */
  async function apagar(documento: DocumentoDoProcesso): Promise<boolean> {
    if (apagando.has(documento.id)) return false;
    apagando.add(documento.id);
    limparAviso(documento.id);
    const id = processoId();
    try {
      await apagarDocumento(id, documento.id);
      if (id === processoId()) {
        documentos.value = documentos.value.filter((d) => d.id !== documento.id);
        void carregar();
      }
      return true;
    } catch {
      avisos[documento.id] = AVISO_AO_APAGAR;
      return false;
    } finally {
      apagando.delete(documento.id);
    }
  }

  return { documentos, estado, avisos, ocupados, apagando, carregar, abrir, baixar, apagar, limparAviso };
}
