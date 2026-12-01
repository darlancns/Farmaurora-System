// Arrastar e soltar ARQUIVOS na barra lateral do processo. Soltar um arquivo numa tela sem tratamento faz o navegador ABRI-LO e a tela do
// sistema é perdida: por isso, enquanto a barra existe, todo arrasto de arquivo que ninguém tratou é barrado. Arrastos de texto (e de qualquer
// outra coisa que não seja arquivo) não são tocados. Testes: tests/unit/processoDocumentosArrastar.spec.ts.

/** O que o arrasto carrega tem ARQUIVO? (Texto, link e imagem da página não têm: `types` não traz "Files".) */
export function arrastoTemArquivos(dataTransfer: Pick<DataTransfer, "types"> | null | undefined): boolean {
  if (!dataTransfer?.types) return false;
  return Array.from(dataTransfer.types).includes("Files");
}

/** Os arquivos de um soltar (lista vazia se não houver). */
export function arquivosDoSoltar(dataTransfer: Pick<DataTransfer, "files"> | null | undefined): File[] {
  return dataTransfer?.files ? Array.from(dataTransfer.files) : [];
}

/**
 * Barra o arrasto de ARQUIVO que ninguém tratou: cancela o evento (o navegador não abre o arquivo) e, no dragover, mostra o cursor de
 * "não pode soltar aqui". Quem trata (a zona de soltar dos Documentos, que já chamou preventDefault) fica como está.
 */
export function barrarArquivoSoltoSemDestino(event: DragEvent): void {
  if (event.defaultPrevented || !arrastoTemArquivos(event.dataTransfer)) return;
  event.preventDefault();
  if (event.type === "dragover" && event.dataTransfer) event.dataTransfer.dropEffect = "none";
}

/** Liga a barreira no documento inteiro (cobre a barra e os modais por cima dela). Devolve a função que a desliga. */
export function instalarBarreiraDeArquivos(alvo: Pick<Document, "addEventListener" | "removeEventListener"> = document): () => void {
  const tratar = (event: Event) => barrarArquivoSoltoSemDestino(event as DragEvent);
  alvo.addEventListener("dragover", tratar);
  alvo.addEventListener("drop", tratar);
  return () => {
    alvo.removeEventListener("dragover", tratar);
    alvo.removeEventListener("drop", tratar);
  };
}
