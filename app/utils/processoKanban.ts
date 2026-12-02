import { normalizarStatusProcesso, STATUS_PROCESSO_LABELS, STATUS_PROCESSO_ORDER } from "#shared/constants/processos";
import type { Processo, StatusProcesso } from "#shared/types/processo";
import { ehNacional, rotuloStatus, STATUS_NACIONAL, statusEfetivo, type StatusNacional } from "#shared/utils/compraNacional";

// Regras puras do Kanban do Follow-Up (sem Vue): as 5 colunas, em que coluna cada processo cai e a ordem dentro
// da coluna (pelo MOMENTO em que o card entrou nela; a Pasta só desempata). Testadas em tests/unit/processoKanban.spec.ts.

export interface ColunaKanban {
  // id estável (DOM e testes): kanban-coluna-<id>.
  id: string;
  status: StatusProcesso;
  rotulo: string;
}

const ID_DA_COLUNA: Record<StatusProcesso, string> = {
  elaboracao_fornecedores: "na-origem",
  em_transito: "em-transito",
  desembaraco: "desembaraco",
  liberado: "liberado",
  entregue: "entregue",
};

/** As 5 colunas, na ordem do fluxo (a mesma de STATUS_PROCESSO_ORDER). */
export const COLUNAS_KANBAN: readonly ColunaKanban[] = STATUS_PROCESSO_ORDER.map((status) => ({
  id: ID_DA_COLUNA[status],
  status,
  rotulo: STATUS_PROCESSO_LABELS[status],
}));

/** Coluna (status) do processo. Um status legado que escapasse cai na coluna do equivalente. */
export function colunaDoProcesso(processo: Pick<Processo, "status">): StatusProcesso {
  return normalizarStatusProcesso(processo.status);
}

// ── Desempate: Pasta crescente ────────────────────────────────────────────────────────────────────────────────
// A Pasta é "AAAA - N" (ex.: "2026 - 366"): ordena pelo ano e depois pelo número (como números: "2026 - 9" vem antes
// de "2026 - 10"). A leitura tolera espaços e o hífen colado ("2026-366", " 2026 -366 "). Depois das pastas no
// padrão vêm as fora do padrão (texto, em ordem alfabética com números naturais) e, por último, sem Pasta (vazia).
// Empate (mesma pasta, ex.: Nº Ordem 1 e 2 da mesma pasta) desempata pelo id, para a ordem nunca "pular".
// É o critério de desempate de compararPorEntradaNaColuna (abaixo); a Lista não a usa (ordem do servidor).

const PASTA_RE = /^\s*(\d{4})\s*-\s*(\d+)\s*$/;

export interface ChavePasta {
  // 0 = no padrão; 1 = fora do padrão (texto); 2 = sem pasta.
  grupo: 0 | 1 | 2;
  ano: number;
  numero: number;
  texto: string;
}

export function chaveDaPasta(pasta: string | null | undefined): ChavePasta {
  const texto = typeof pasta === "string" ? pasta.trim() : "";
  if (texto === "") return { grupo: 2, ano: 0, numero: 0, texto: "" };
  const m = PASTA_RE.exec(texto);
  if (!m) return { grupo: 1, ano: 0, numero: 0, texto };
  return { grupo: 0, ano: Number(m[1]), numero: Number(m[2]), texto };
}

const COLLATOR = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

export function compararPorPasta(a: Pick<Processo, "pasta" | "id">, b: Pick<Processo, "pasta" | "id">): number {
  const ka = chaveDaPasta(a.pasta);
  const kb = chaveDaPasta(b.pasta);
  if (ka.grupo !== kb.grupo) return ka.grupo - kb.grupo;
  if (ka.grupo === 0) {
    if (ka.ano !== kb.ano) return ka.ano - kb.ano;
    if (ka.numero !== kb.numero) return ka.numero - kb.numero;
  } else if (ka.grupo === 1) {
    const t = COLLATOR.compare(ka.texto, kb.texto);
    if (t !== 0) return t;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ── Ordem dentro da coluna: pelo momento em que o card ENTROU nela ──────────────────────────────────────────────
// `statusDesde` (gatilho do banco: now() quando o status normalizado muda) é o instante de entrada na coluna atual; sem ele
// (ausente, nulo ou inválido) vale `createdAt`; se este também for inválido, o card vai para o FIM da coluna. Compara o INSTANTE
// (Date.parse, número), nunca o texto: fusos e frações de segundo diferentes ordenam certo. Empate: Pasta crescente (sem
// Pasta no fim) e depois id. Mais antigo em cima em todas as colunas, MENOS em Entregue (mais novo em cima).

export type OrdemEntradaNaColuna = "antigo_primeiro" | "novo_primeiro";

/** Em Entregue o mais NOVO fica em cima; nas outras 4 colunas, o mais antigo. */
export const ORDEM_POR_COLUNA: Record<StatusProcesso, OrdemEntradaNaColuna> = {
  elaboracao_fornecedores: "antigo_primeiro",
  em_transito: "antigo_primeiro",
  desembaraco: "antigo_primeiro",
  liberado: "antigo_primeiro",
  entregue: "novo_primeiro",
};

function instanteDe(valor: unknown): number | null {
  if (typeof valor !== "string" || valor.trim() === "") return null;
  const t = Date.parse(valor);
  return Number.isNaN(t) ? null : t;
}

/** Instante (ms) em que o processo entrou na coluna atual: `statusDesde`, senão `createdAt`, senão `null` (vai para o fim). */
export function instanteDeEntradaNaColuna(processo: Pick<Processo, "statusDesde" | "createdAt">): number | null {
  return instanteDe(processo.statusDesde) ?? instanteDe(processo.createdAt);
}

export function compararPorEntradaNaColuna(
  a: Pick<Processo, "statusDesde" | "createdAt" | "pasta" | "id">,
  b: Pick<Processo, "statusDesde" | "createdAt" | "pasta" | "id">,
  ordem: OrdemEntradaNaColuna = "antigo_primeiro",
): number {
  const ia = instanteDeEntradaNaColuna(a);
  const ib = instanteDeEntradaNaColuna(b);
  if (ia !== ib) {
    if (ia === null) return 1; // sem instante válido: fim da coluna (nas duas direções)
    if (ib === null) return -1;
    return ordem === "antigo_primeiro" ? ia - ib : ib - ia;
  }
  return compararPorPasta(a, b);
}

// ── Mover de coluna (arrastar e menu "Mover para…") ──────────────────────────────────────────────────────────
// A compra Nacional só tem 2 status (STATUS_NACIONAL: Em andamento e Entregue) e o atual é o EFETIVO (statusEfetivo); a
// Importação tem as 5 colunas de sempre.

const ID_DO_STATUS_NACIONAL: Record<StatusNacional, string> = {
  elaboracao_fornecedores: "em-andamento",
  entregue: "entregue",
};

const DESTINOS_NACIONAL: readonly ColunaKanban[] = STATUS_NACIONAL.map((s) => ({
  id: ID_DO_STATUS_NACIONAL[s.valor],
  status: s.valor,
  rotulo: s.rotulo,
}));

/** Os destinos possíveis: as 5 colunas na Importação; os 2 status do Nacional. */
function destinosDe(processo: Pick<Processo, "compra">): readonly ColunaKanban[] {
  return ehNacional(processo) ? DESTINOS_NACIONAL : COLUNAS_KANBAN;
}

/** O status atual para mover: a coluna do processo; no Nacional, o status efetivo (Em andamento ou Entregue). */
export function statusAtualParaMover(processo: Pick<Processo, "status" | "compra">): StatusProcesso {
  return statusEfetivo(colunaDoProcesso(processo), processo.compra);
}

/** O destino é um dos status do processo (5; 2 no Nacional) e DIFERENTE do atual? (soltar na mesma coluna não faz nada) */
export function alvoDeMovimentoValido(processo: Pick<Processo, "status" | "compra">, destino: unknown): destino is StatusProcesso {
  return destinosDe(processo).some((c) => c.status === destino) && destino !== statusAtualParaMover(processo);
}

/** Os OUTROS status, na ordem do fluxo: as opções do menu "Mover para…" (4 na Importação; 1 no Nacional). */
export function opcoesMoverPara(processo: Pick<Processo, "status" | "compra">): ColunaKanban[] {
  const atual = statusAtualParaMover(processo);
  return destinosDe(processo).filter((c) => c.status !== atual);
}

/** Texto da confirmação (o mesmo para arrastar e para o menu), com os rótulos da compra (rotuloStatus; sem `compra`, Importação). */
export function textoConfirmacaoMover(
  paciente: string,
  de: StatusProcesso,
  para: StatusProcesso,
  compra?: Processo["compra"] | null,
): string {
  return `Mover «${paciente}» de ${rotuloStatus(de, compra)} para ${rotuloStatus(para, compra)}? A mudança fica registrada nas atualizações e o consultor é avisado.`;
}

export type ProcessosPorColuna = Record<StatusProcesso, Processo[]>;

/**
 * Agrupa por coluna numa passada só (não cinco `filter`) e ordena cada coluna pelo momento de entrada nela (ver
 * compararPorEntradaNaColuna; Entregue com o mais novo em cima). Toda coluna existe no resultado, mesmo vazia. A lista de
 * entrada não é alterada.
 */
export function agruparPorColuna(processos: readonly Processo[]): ProcessosPorColuna {
  const grupos = Object.fromEntries(STATUS_PROCESSO_ORDER.map((s) => [s, [] as Processo[]])) as ProcessosPorColuna;
  for (const processo of processos) grupos[colunaDoProcesso(processo)].push(processo);
  for (const status of STATUS_PROCESSO_ORDER) {
    const ordem = ORDEM_POR_COLUNA[status];
    grupos[status].sort((a, b) => compararPorEntradaNaColuna(a, b, ordem));
  }
  return grupos;
}
