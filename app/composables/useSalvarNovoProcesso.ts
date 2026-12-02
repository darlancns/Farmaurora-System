import type { NewProcessoDTO } from "#shared/types/processo";
import { getErrorMessage } from "../utils/errorMessages";
import { mensagemDeCriacao, mensagemFinalDosDocumentos, type ResumoDoEnvio } from "../utils/processoFormArquivos";
import { acompanharLoteDeEnvio, type PedidoDeAcompanhamento } from "./useAvisoDeEnvioDeDocumentos";
import type { ResultadoCriarProcesso } from "./useCriarProcesso";
import { useFilaDocumentos, type ResultadoDeAdicionar } from "./useFilaDocumentos";
import { useToast } from "./useToast";

// "Salvar" do formulário de NOVO processo, com os documentos escolhidos nele. A ordem é a regra: PRIMEIRO cria o processo; SÓ se der certo (e
// devolver o id) os arquivos entram na fila de envio, que vive fora do formulário e segue com ele fechado. Se criar falhar: toast de erro, nada é
// enviado e quem chamou NÃO fecha o formulário (a lista de arquivos continua como estava). As mensagens usam o toast do app (useToast): nada novo.
// Testes: tests/unit/processoFormSalvar.spec.ts.

export interface DependenciasDoSalvarNovo {
  criar: (payload: NewProcessoDTO) => Promise<ResultadoCriarProcesso>;
  adicionarDocumentos: (processoId: string, arquivos: File[]) => ResultadoDeAdicionar;
  acompanhar: (pedido: PedidoDeAcompanhamento) => void;
  /** Toast comum (2,2 s). */
  mostrar: (texto: string) => void;
  /** Aviso protegido (8 s, não é sobrescrito): para o que precisa ser lido. */
  avisar: (texto: string) => void;
}

export type SalvarNovoProcesso = (payload: NewProcessoDTO, arquivos?: readonly File[]) => Promise<boolean>;

/** Monta o "salvar" sobre dependências injetáveis (os testes passam as falsas). Devolve true quando o processo foi criado (ou já existia). */
export function criarSalvadorDeNovoProcesso(deps: DependenciasDoSalvarNovo): SalvarNovoProcesso {
  return async (payload, arquivos = []) => {
    let resultado: ResultadoCriarProcesso;
    try {
      resultado = await deps.criar(payload);
    } catch (e) {
      deps.mostrar(getErrorMessage(e, "Erro ao adicionar processo"));
      return false;
    }

    if (arquivos.length === 0) {
      deps.mostrar(mensagemDeCriacao(resultado.tipo, 0));
      return true;
    }

    const total = arquivos.length;
    const terminar = (resumo: ResumoDoEnvio): void => {
      const texto = mensagemFinalDosDocumentos(resumo);
      if (!texto) return;
      if (resumo.falhas > 0) deps.avisar(texto);
      else deps.mostrar(texto);
    };

    let envio: ResultadoDeAdicionar;
    try {
      envio = deps.adicionarDocumentos(resultado.id, [...arquivos]);
    } catch {
      // O processo FOI criado; só a fila falhou. Nada a "refazer" aqui: a pessoa abre o processo e anexa de novo.
      deps.mostrar(mensagemDeCriacao(resultado.tipo, 0));
      deps.avisar(mensagemFinalDosDocumentos({ total, enviados: 0, falhas: total }));
      return true;
    }

    deps.mostrar(mensagemDeCriacao(resultado.tipo, envio.adicionados));
    deps.acompanhar({ chaves: envio.chaves, total, falhasImediatas: envio.recusados.length, aoTerminar: terminar });
    return true;
  };
}

/** O "salvar" ligado à fila e ao toast reais. `criar` é o do useCriarProcesso (a página guarda o `iniciar` e o `encerrar` dele). */
export function useSalvarNovoProcesso(criar: DependenciasDoSalvarNovo["criar"]): SalvarNovoProcesso {
  const { showToast, showAviso } = useToast();
  const fila = useFilaDocumentos();
  return criarSalvadorDeNovoProcesso({
    criar,
    adicionarDocumentos: fila.adicionar,
    acompanhar: acompanharLoteDeEnvio,
    mostrar: showToast,
    avisar: showAviso,
  });
}
