import { gerarIdNovoProcesso } from "#shared/utils/idNovoProcesso";
import type { NewProcessoDTO } from "#shared/types/processo";
import { ProcessoJaCriadoError, useProcessos } from "./useProcessos";

/**
 * O que `criar` devolve. `id` é o do processo que EXISTE no servidor: o criado agora (`criado`) ou o que um envio anterior deste mesmo
 * formulário já tinha criado (`ja_criado`, o id gerado ao abrir o formulário). É o que os documentos escolhidos no formulário precisam
 * para ser enviados.
 */
export type ResultadoCriarProcesso = { tipo: "criado"; id: string } | { tipo: "ja_criado"; id: string };

/**
 * Criação de processo pelo formulário "Novo processo", com a segunda proteção contra envio repetido (a primeira é a trava de
 * envio da página): o id do processo é gerado UMA vez ao abrir o formulário (`iniciar`) e vai em todo envio deste mesmo
 * formulário. Se um envio já criou o processo e outro chega depois, o servidor responde 409 e `criar` devolve
 * `{ tipo: "ja_criado" }` (a lista é recarregada em segundo plano; nada novo foi gravado). `encerrar` esquece o id
 * (ao fechar); o próximo `iniciar` gera outro.
 */
export function useCriarProcesso() {
  const { addProcesso, fetchProcessos } = useProcessos();
  let idDoFormulario: string | undefined;

  function iniciar(): void {
    idDoFormulario = gerarIdNovoProcesso();
  }

  function encerrar(): void {
    idDoFormulario = undefined;
  }

  async function criar(payload: NewProcessoDTO): Promise<ResultadoCriarProcesso> {
    try {
      const criado = await addProcesso(idDoFormulario ? { ...payload, id: idDoFormulario } : payload);
      return { tipo: "criado", id: criado.id };
    } catch (e) {
      // O 409 só acontece com o id gerado por ESTE formulário (idDoFormulario), então é ele o id do processo que já existe.
      if (e instanceof ProcessoJaCriadoError && idDoFormulario) {
        void fetchProcessos(true); // o processo existe no servidor: traz para a tela (sem esperar)
        return { tipo: "ja_criado", id: idDoFormulario };
      }
      throw e;
    }
  }

  return { iniciar, encerrar, criar };
}
