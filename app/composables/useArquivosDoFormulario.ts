import { shallowRef } from "vue";
import type { RecusaDeArquivo } from "../utils/processoDocumentosApresentacao";
import { adicionarArquivosAoFormulario, removerArquivoDoFormulario, type ArquivoDoFormulario } from "../utils/processoFormArquivos";

// O estado do bloco "Documentos" do formulário de NOVO processo: a lista de arquivos escolhidos e o aviso dos recusados. Vive no formulário
// (ProcessoFormModal): fechar ou cancelar o formulário o desmonta e a lista se perde, sem ter enviado nada. Nada vai ao servidor aqui; os arquivos
// só seguem depois de o processo ser criado (useSalvarNovoProcesso). Testes: tests/unit/processoFormArquivos.spec.ts.

export function useArquivosDoFormulario() {
  // shallowRef: o File nunca é embrulhado em proxy reativo (o que vai à fila é o File original, não um proxy dele). A lista é sempre trocada por inteira.
  const arquivos = shallowRef<ArquivoDoFormulario[]>([]);
  const recusas = shallowRef<RecusaDeArquivo[]>([]);

  /** Valida na hora (regras compartilhadas): os válidos entram, os recusados viram o aviso (que troca o da escolha anterior). */
  function escolher(files: readonly File[]): void {
    if (files.length === 0) return;
    const resultado = adicionarArquivosAoFormulario(arquivos.value, files);
    arquivos.value = resultado.arquivos;
    recusas.value = resultado.recusados;
  }

  function remover(chave: string): void {
    arquivos.value = removerArquivoDoFormulario(arquivos.value, chave);
  }

  function fecharAviso(): void {
    recusas.value = [];
  }

  /** Os File na ordem da lista: o que vai à fila depois de criar o processo. */
  function paraEnvio(): File[] {
    return arquivos.value.map((a) => a.arquivo);
  }

  return { arquivos, recusas, escolher, remover, fecharAviso, paraEnvio };
}
