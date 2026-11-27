import { anoMesValido } from "#shared/utils/compraMes";
import { idDaCompraValido } from "#shared/utils/compraValidacao";
import { abaValida, type AbaCompras } from "./comprasAbas";

// A URL da página Compras: ?mes=AAAA-MM&id=...&aba=lista|formulario|resumo (a aba só vale abaixo de lg). Recarregar a página (ou colar o link) volta ao mesmo lugar.
// Tudo o que vem da URL é conferido (formato do mês e do id): lixo é ignorado, nunca vira pedido ao servidor. Não há filtro por status nem por canceladas: um link antigo com ?status=... ou ?canceladas=1 é ignorado (as chaves nem são lidas) e a próxima gravação da URL as descarta.

export interface EstadoUrlCompras {
  /** O mês ("AAAA-MM"); null = o corrente de Brasília. */
  mes: string | null;
  /** A compra aberta; null = nenhuma. */
  id: string | null;
  /** A aba do celular; null = não veio (ou veio lixo). No desktop é ignorada. */
  aba: AbaCompras | null;
}

const primeiro = (v: unknown): unknown => (Array.isArray(v) ? v[0] : v);

export function lerQueryCompras(query: Record<string, unknown>): EstadoUrlCompras {
  const mes = primeiro(query.mes);
  const id = primeiro(query.id);
  const aba = primeiro(query.aba);
  return {
    mes: anoMesValido(mes) ? mes : null,
    id: idDaCompraValido(id) ? id : null,
    aba: abaValida(aba) ? aba : null,
  };
}

/** A query a gravar na URL: o mês sempre; o resto só quando está em uso. */
export function montarQueryCompras(estado: { mes: string; id: string | null; aba?: AbaCompras | null }): Record<string, string> {
  const query: Record<string, string> = { mes: estado.mes };
  if (estado.id) query.id = estado.id;
  if (estado.aba) query.aba = estado.aba;
  return query;
}

/** Duas queries iguais? (evita regravar a URL à toa.) */
export function mesmaQuery(a: Record<string, unknown>, b: Record<string, string>): boolean {
  const chavesA = Object.keys(a).filter((k) => a[k] !== undefined);
  const chavesB = Object.keys(b);
  return chavesA.length === chavesB.length && chavesB.every((k) => primeiro(a[k]) === b[k]);
}
