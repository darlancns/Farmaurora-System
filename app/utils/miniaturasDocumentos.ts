import { urlDoDocumento } from "./apiDocumentos";
import { criarLimitador, type Limitador } from "./limitador";

// Miniatura REAL dos cartões da Grade (só imagens PNG, JPEG, WebP e GIF de até 3 MB; ver podeTerMiniatura). Pedida sob demanda: só no modo
// Grade e só quando o cartão aparece na tela (quem chama decide), no máximo 4 pedidos ao mesmo tempo, e guardada em memória para a sessão da
// página. A URL assinada de 60 s serve SÓ para carregar a imagem: baixamos os bytes e guardamos um blob local (assim a miniatura não depende
// de a URL continuar valendo). Se o navegador não deixar ler os bytes, a própria URL é usada, e só enquanto vale.
// Testes: tests/unit/processoDocumentosMiniaturas.spec.ts.

export const MINIATURAS_SIMULTANEAS = 4;
const MAXIMO_NA_MEMORIA = 120;
// A URL assinada vale 60 s; usada direto (sem blob) só nos primeiros 50.
const VALIDADE_DA_URL_DIRETA_MS = 50_000;

interface Entrada {
  src: string;
  /** Blob local (não expira) ou URL assinada (expira em `expiraEm`). */
  local: boolean;
  expiraEm: number | null;
}

export interface DependenciasDaMiniatura {
  urlDoDocumento: typeof urlDoDocumento;
  baixarBlob: (url: string) => Promise<Blob>;
  criarUrlLocal: (blob: Blob) => string;
  revogarUrlLocal: (url: string) => void;
  agora: () => number;
}

const padrao: DependenciasDaMiniatura = {
  urlDoDocumento,
  baixarBlob: async (url) => {
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.blob();
  },
  criarUrlLocal: (blob) => URL.createObjectURL(blob),
  revogarUrlLocal: (url) => URL.revokeObjectURL(url),
  agora: () => Date.now(),
};

let deps: DependenciasDaMiniatura = padrao;
let limitador: Limitador = criarLimitador(MINIATURAS_SIMULTANEAS);
const cache = new Map<string, Entrada>();
const emAndamento = new Map<string, Promise<string | null>>();

function guardar(chave: string, entrada: Entrada): void {
  cache.set(chave, entrada);
  while (cache.size > MAXIMO_NA_MEMORIA) {
    const [maisAntiga, valor] = cache.entries().next().value as [string, Entrada];
    cache.delete(maisAntiga);
    if (valor.local) deps.revogarUrlLocal(valor.src);
  }
}

function dadoDaMemoria(chave: string): string | null {
  const e = cache.get(chave);
  if (!e) return null;
  if (!e.local && e.expiraEm !== null && e.expiraEm <= deps.agora()) {
    cache.delete(chave);
    return null;
  }
  return e.src;
}

/**
 * O endereço (local) da miniatura do documento, ou null se não deu para carregar (quem chama mostra o selo grande). Pedidos repetidos do mesmo
 * documento são um só; o que já foi carregado vem da memória, sem nenhum pedido novo.
 */
export function carregarMiniatura(processoId: string, documentoId: string): Promise<string | null> {
  const chave = `${processoId}/${documentoId}`;
  const guardada = dadoDaMemoria(chave);
  if (guardada) return Promise.resolve(guardada);
  const andando = emAndamento.get(chave);
  if (andando) return andando;

  const pedido = limitador
    .executar(async (): Promise<string | null> => {
      const { url } = await deps.urlDoDocumento(processoId, documentoId, "abrir");
      try {
        const blob = await deps.baixarBlob(url);
        const src = deps.criarUrlLocal(blob);
        guardar(chave, { src, local: true, expiraEm: null });
        return src;
      } catch {
        guardar(chave, { src: url, local: false, expiraEm: deps.agora() + VALIDADE_DA_URL_DIRETA_MS });
        return url;
      }
    })
    .catch(() => null)
    .finally(() => emAndamento.delete(chave));
  emAndamento.set(chave, pedido);
  return pedido;
}

/** Só para os testes: troca as dependências e/ou limpa a memória. */
export function reiniciarMiniaturasParaTestes(novas?: Partial<DependenciasDaMiniatura>): void {
  for (const e of cache.values()) if (e.local) deps.revogarUrlLocal(e.src);
  cache.clear();
  emAndamento.clear();
  deps = { ...padrao, ...novas };
  limitador = criarLimitador(MINIATURAS_SIMULTANEAS);
}

export function tamanhoDaMemoriaDeMiniaturas(): number {
  return cache.size;
}
