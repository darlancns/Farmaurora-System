import { createError } from "h3";
import { listarCaminhosDoProcesso } from "./processoDocumentosStore";
import { removerObjetos } from "./processoDocumentosStorage";

// Excluir o PROCESSO apaga os documentos de vez. Os ARQUIVOS saem primeiro, aqui; os registros saem depois, pela cascata da chave
// estrangeira quando a linha de follow_up é apagada. Nesta ordem nunca sobra arquivo de um processo que não existe mais.

/** Objetos por chamada de remoção ao Storage. */
export const LOTE_DE_REMOCAO = 100;

export const MENSAGEM_LIMPEZA_FALHOU = "Não foi possível apagar os documentos do processo, por isso o processo NÃO foi excluído. Tente novamente.";
export const MENSAGEM_LIMPEZA_FALHOU_NO_MEIO =
  "Não foi possível apagar todos os documentos do processo, por isso o processo NÃO foi excluído. Parte dos arquivos já foi apagada: tente excluir de novo para concluir.";

/** Remove do Storage os arquivos de TODOS os documentos do processo. Qualquer falha lança (e quem chama não apaga o processo). */
export async function removerArquivosDoProcesso(processoId: string): Promise<void> {
  const caminhos = await listarCaminhosDoProcesso(processoId);
  for (let de = 0; de < caminhos.length; de += LOTE_DE_REMOCAO) {
    const remocao = await removerObjetos(caminhos.slice(de, de + LOTE_DE_REMOCAO));
    if (!remocao.ok) {
      console.error(`[documentos] falha ao limpar o processo (a partir do arquivo ${de + 1} de ${caminhos.length}): ${remocao.detalhe}`);
      throw createError({ statusCode: 502, statusMessage: de === 0 ? MENSAGEM_LIMPEZA_FALHOU : MENSAGEM_LIMPEZA_FALHOU_NO_MEIO });
    }
  }
}
