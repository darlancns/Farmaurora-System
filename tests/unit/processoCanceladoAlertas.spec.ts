import { describe, expect, it } from "vitest";
import { calcularAvisosChegada } from "../../app/utils/avisosChegada";
import { calcularAvisosPrazoAnvisa } from "../../app/utils/avisosPrazoAnvisa";
import { filtrarPorCotacao } from "../../app/utils/processoListas";
import { calcularNotificacoesFornecedor } from "../../app/utils/prazoFornecedor";
import { calcularNotificacoesMandado, calcularNotificacoesMandadoDoUsuario } from "../../app/utils/prazoMandado";
import { montarProcesso, type FollowUpRow } from "../../server/utils/processoMappers";
import { avisoChegadaDevido } from "../../shared/utils/avisoChegada";
import { avisoPrazoAnvisaDevido } from "../../shared/utils/avisoPrazoAnvisa";
import { cotacaoAsd } from "../../shared/utils/cotacaoAsd";
import type { Processo } from "../../shared/types/processo";

// CONTRATO: processo CANCELADO nunca gera alerta. O status é preservado ao cancelar, então só `ehCancelado` o tira dos 5 alertas:
// "Chegou?", Mandado, prazo do fornecedor, prazo da ANVISA e Cotações ASD. Para cada um: o controle (o mesmo processo, não cancelado,
// DISPARA), o cancelado NÃO dispara (Importação e Nacional), o cancelamento vazio não conta, e o processo reativado volta a disparar. O
// caminho é o de verdade: linha do banco → montarProcesso → a função do alerta (e as funções que o sino e a lista chamam).
// "Agora" fixo: 10/12/2026, 15:00 em Brasília (depois das 13h do aviso "Chegou?"). Dados fictícios (TESTE).

const AGORA = new Date("2026-12-10T15:00:00-03:00");
const CANCELADO = { cancelado_em: "2026-12-09T12:00:00.000Z", motivo_cancelamento: "Paciente desistiu", cancelado_por: "Cris" };
const NACIONAL = { compra: "nacional" };

const ADMIN = { role: "administrador" as const, nome: "Admin" };
const BRUNO = { role: "operacional" as const, nome: "Bruno Alves" };

let seq = 0;
function linha(extra: Record<string, unknown> = {}): FollowUpRow {
  seq += 1;
  return {
    id: `proc_${seq}`,
    paciente: `TESTE Paciente ${seq}`,
    numero_remessa: 1,
    pasta: `2026 - ${seq}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavel_operacional: "Bruno",
    status: "em_transito",
    medicamentos: [],
    pendencias: [],
    atualizacoes: [],
    compra: "importacao",
    created_at: "2026-11-01T00:00:00.000000+00:00",
    updated_at: "2026-11-05T10:00:00.000000+00:00",
    ...extra,
  } as unknown as FollowUpRow;
}
const p = (extra: Record<string, unknown> = {}): Processo => montarProcesso(linha(extra));

interface Alerta {
  nome: string;
  /** As colunas que fazem este alerta disparar em AGORA. */
  colunas: Record<string, unknown>;
  /** Outros jeitos de o MESMO alerta disparar (outro ramo da função): cada um, não cancelado, dispara; cancelado, nunca. */
  variantes: Array<Record<string, unknown>>;
  /** A função pura do alerta, para UM processo. */
  direto: (processo: Processo) => boolean;
  /** O que o sino (ou a lista) calcula: os ids dos processos que aparecem. */
  lista: (processos: Processo[], usuario?: { role: "administrador" | "operacional"; nome: string }) => string[];
}

const ALERTAS: Alerta[] = [
  {
    nome: "Chegou? (aviso de chegada)",
    // Previsão de chegada em 05/12 e já passa das 13h de Brasília: devido.
    colunas: { status: "em_transito", data_chegada_brasil: "05/12" },
    // "Hoje" depois das 13h é OUTRO ramo da função (não o do atraso); com o ano escrito; texto depois da data.
    variantes: [{ data_chegada_brasil: "10/12" }, { data_chegada_brasil: "05/12/2026" }, { data_chegada_brasil: "09/12 (previsto)" }],
    direto: (processo) => avisoChegadaDevido(processo, AGORA).devido,
    lista: (ps, usuario = ADMIN) => calcularAvisosChegada(ps, usuario, AGORA).map((a) => a.processoId),
  },
  {
    nome: "Mandado de Segurança",
    // LPCO registrado em 01/12 (9 dias, o prazo é 7) e sem MS anexado.
    colunas: { status: "desembaraco", registro_lpco: "01/12" },
    variantes: [{ registro_lpco: "01/12/2026" }, { registro_lpco: "30/11 aguardando análise" }, { alerta_mandado_resolvido: false }],
    direto: (processo) => calcularNotificacoesMandado([processo], AGORA).length > 0,
    lista: (ps, usuario = ADMIN) => calcularNotificacoesMandadoDoUsuario(ps, usuario, AGORA).map((n) => n.processoId),
  },
  {
    nome: "Prazo do fornecedor",
    // Poros (3 dias) comprado em 01/12, sem abertura de thread: venceu em 04/12.
    colunas: { status: "elaboracao_fornecedores", fornecedor: "Poros - Turquia", data_compra_po: "01/12" },
    // Outro fornecedor (7 dias), embarque que já passou (não adia), e o texto da data com ano.
    variantes: [{ fornecedor: "Beldimed - Bélgica", data_compra_po: "01/11" }, { data_embarque: "03/12" }, { data_compra_po: "01/12/2026" }],
    direto: (processo) => calcularNotificacoesFornecedor([processo], AGORA).length > 0,
    lista: (ps) => calcularNotificacoesFornecedor(ps, AGORA).map((n) => n.processoId),
  },
  {
    nome: "Prazo da ANVISA",
    // Prazo em 04/12 (sexta): o aviso vale desde o primeiro dia útil depois (segunda, 07/12). Sem ciência.
    colunas: { status: "desembaraco", prazo_anvisa: "2026-12-04" },
    // Ciência dada para OUTRO prazo (o prazo mudou: o aviso volta); aviso que vale desde HOJE; outro status que não é Entregue.
    variantes: [{ alerta_anvisa_ciente_prazo: "2026-11-30" }, { prazo_anvisa: "2026-12-09" }, { status: "liberado" }],
    direto: (processo) => avisoPrazoAnvisaDevido(processo, AGORA).devido,
    lista: (ps, usuario = ADMIN) => calcularAvisosPrazoAnvisa(ps, usuario, AGORA).map((a) => a.processoId),
  },
  {
    nome: "Cotações ASD",
    // Sem a cotação da transportadora nacional (e fora de Entregue e do Courier Simples).
    colunas: { status: "em_transito", modal_envio: "Aéreo" },
    // Sem Envio, em outros status e com a transportadora sem cotação.
    variantes: [{ modal_envio: null }, { status: "desembaraco" }, { status: "elaboracao_fornecedores" }, { transportadora_nacional_nome: "Rápido", transportadora_nacional_cotacao: "  " }],
    direto: (processo) => cotacaoAsd(processo),
    lista: (ps) => filtrarPorCotacao(ps, "asd").map((x) => x.id),
  },
];

describe.each(ALERTAS)("$nome", (alerta) => {
  it("controle: o processo NÃO cancelado dispara o alerta (direto e na lista que o sino/a tela usa)", () => {
    const normal = p(alerta.colunas);
    expect(alerta.direto(normal)).toBe(true);
    expect(alerta.lista([normal])).toEqual([normal.id]);
  });

  it("processo CANCELADO não dispara — nem direto, nem na lista (administrador e o operacional responsável)", () => {
    const cancelado = p({ ...alerta.colunas, ...CANCELADO });
    expect(cancelado.cancelamento).toBeDefined(); // o fixture é de fato um cancelado
    expect(alerta.direto(cancelado)).toBe(false);
    expect(alerta.lista([cancelado])).toEqual([]);
    expect(alerta.lista([cancelado], BRUNO)).toEqual([]);
  });

  it("as variantes (outros ramos do alerta): disparam NÃO canceladas e NUNCA canceladas", () => {
    for (const variante of alerta.variantes) {
      const colunas = { ...alerta.colunas, ...variante };
      expect(alerta.direto(p(colunas)), JSON.stringify(variante)).toBe(true); // o fixture é válido
      const cancelado = p({ ...colunas, ...CANCELADO });
      expect(alerta.direto(cancelado), JSON.stringify(variante)).toBe(false);
      expect(alerta.lista([cancelado]), JSON.stringify(variante)).toEqual([]);
      expect(alerta.lista([cancelado], BRUNO), JSON.stringify(variante)).toEqual([]);
    }
  });

  it("cancelado só com a data (sem motivo e sem 'por'): também não dispara", () => {
    const cancelado = p({ ...alerta.colunas, cancelado_em: "2026-12-09T12:00:00.000Z" });
    expect(alerta.direto(cancelado)).toBe(false);
  });

  it("o status preservado NÃO muda: o cancelado continua com o status do alerta e é só o cancelamento que o cala", () => {
    const normal = p(alerta.colunas);
    const cancelado = p({ ...alerta.colunas, ...CANCELADO });
    expect(cancelado.status).toBe(normal.status);
    // Tirando o cancelamento do MESMO objeto, o alerta volta (prova que nada além do cancelamento o calava).
    const { cancelamento: _cancelamento, ...semCancelamento } = cancelado;
    expect(alerta.direto(semCancelamento as Processo)).toBe(true);
  });

  it("o cancelamento vazio não conta como cancelado: sem data (ou data vazia ou só espaços) o alerta continua", () => {
    for (const cancelado_em of [null, undefined, "", "   "]) {
      const processo = p({ ...alerta.colunas, cancelado_em, motivo_cancelamento: "solto", cancelado_por: "solto" });
      expect(processo.cancelamento, JSON.stringify(cancelado_em)).toBeUndefined();
      expect(alerta.direto(processo), JSON.stringify(cancelado_em)).toBe(true);
    }
    // Mesmo se um objeto vazio chegasse montado na mão (não passa pelo mapper), continua não sendo cancelado.
    const normal = p(alerta.colunas);
    for (const cancelamento of [{ em: "" }, { em: "  " }, { em: undefined }, undefined]) {
      expect(alerta.direto({ ...normal, cancelamento } as unknown as Processo), JSON.stringify(cancelamento)).toBe(true);
    }
  });

  it("Nacional: não cancelado NÃO dispara (como já era) e cancelado continua não disparando", () => {
    const nacional = p({ ...alerta.colunas, ...NACIONAL });
    const nacionalCancelado = p({ ...alerta.colunas, ...NACIONAL, ...CANCELADO });
    expect(nacional.compra).toBe("nacional");
    expect(alerta.direto(nacional)).toBe(false);
    expect(alerta.direto(nacionalCancelado)).toBe(false);
    expect(alerta.lista([nacional, nacionalCancelado])).toEqual([]);
  });

  it("cancelado e depois REATIVADO volta a disparar (as 3 colunas zeradas = sem cancelamento)", () => {
    const cancelado = p({ ...alerta.colunas, ...CANCELADO });
    expect(alerta.direto(cancelado)).toBe(false);
    const reativado = montarProcesso({ ...linha(alerta.colunas), cancelado_em: null, motivo_cancelamento: null, cancelado_por: null } as unknown as FollowUpRow);
    expect(reativado.cancelamento).toBeUndefined();
    expect(alerta.direto(reativado)).toBe(true);
    expect(alerta.lista([reativado])).toEqual([reativado.id]);
  });

  it("o cancelado não rouba nem desloca o normal: a lista com os dois traz só o normal, na mesma ordem de antes", () => {
    const normalA = p(alerta.colunas);
    const cancelado = p({ ...alerta.colunas, ...CANCELADO });
    const normalB = p(alerta.colunas);
    expect(alerta.lista([normalA, cancelado, normalB]).sort()).toEqual([normalA.id, normalB.id].sort());
    expect(alerta.lista([normalA, cancelado, normalB])).toEqual(alerta.lista([normalA, normalB]));
  });
});

describe("lista mista (normais + cancelados) pelas 5 funções", () => {
  function listaMista() {
    const normais = new Map<string, Processo[]>();
    const cancelados: Processo[] = [];
    const todos: Processo[] = [];
    for (const alerta of ALERTAS) {
      const dessesNormais = [p(alerta.colunas), p(alerta.colunas), p(alerta.colunas)];
      const dessesCancelados = [p({ ...alerta.colunas, ...CANCELADO }), p({ ...alerta.colunas, ...CANCELADO, motivo_cancelamento: null, cancelado_por: null })];
      normais.set(alerta.nome, dessesNormais);
      cancelados.push(...dessesCancelados);
      todos.push(...dessesNormais, ...dessesCancelados);
    }
    // Ruído: Nacional (cancelado ou não) e processos que não disparam nada.
    todos.push(p({ ...ALERTAS[0]!.colunas, ...NACIONAL }), p({ ...ALERTAS[1]!.colunas, ...NACIONAL, ...CANCELADO }), p({ status: "liberado" }), p({ status: "entregue", prazo_anvisa: "2026-12-04" }));
    return { todos, normais, cancelados };
  }

  it("nenhum cancelado aparece em NENHUM resultado, e os normais aparecem todos (a mesma quantidade de antes)", () => {
    const { todos, normais, cancelados } = listaMista();
    const idsCancelados = new Set(cancelados.map((c) => c.id));
    for (const alerta of ALERTAS) {
      const resultado = alerta.lista(todos);
      expect(resultado.filter((id) => idsCancelados.has(id)), alerta.nome).toEqual([]);
      const esperados = (normais.get(alerta.nome) ?? []).map((n) => n.id);
      // Cada normal do próprio alerta aparece (outros alertas podem pegar o mesmo processo por coincidência de colunas; o mínimo é este).
      for (const id of esperados) expect(resultado, `${alerta.nome} ${id}`).toContain(id);
      // E a lista é a MESMA de quando os cancelados nem existiam.
      const semCancelados = todos.filter((x) => !idsCancelados.has(x.id));
      expect(resultado, alerta.nome).toEqual(alerta.lista(semCancelados));
    }
  });

  it("o total do sino (as 4 listas somadas) com os cancelados é igual ao total sem eles", () => {
    const { todos, cancelados } = listaMista();
    const idsCancelados = new Set(cancelados.map((c) => c.id));
    const semCancelados = todos.filter((x) => !idsCancelados.has(x.id));
    const total = (ps: Processo[]) =>
      calcularNotificacoesFornecedor(ps, AGORA).length +
      calcularNotificacoesMandadoDoUsuario(ps, ADMIN, AGORA).length +
      calcularAvisosChegada(ps, ADMIN, AGORA).length +
      calcularAvisosPrazoAnvisa(ps, ADMIN, AGORA).length;
    expect(total(todos)).toBe(total(semCancelados));
    expect(total(todos)).toBeGreaterThanOrEqual(4 * 3); // os 3 normais de cada um dos 4 alertas do sino
  });

  it("reativar UM dos cancelados o devolve às listas, e só ele", () => {
    const { todos, cancelados } = listaMista();
    const alvo = cancelados[0]!; // cancelado do aviso "Chegou?"
    const antes = ALERTAS[0]!.lista(todos);
    expect(antes).not.toContain(alvo.id);
    const { cancelamento: _cancelamento, ...reativado } = alvo;
    const depois = ALERTAS[0]!.lista(todos.map((x) => (x.id === alvo.id ? (reativado as Processo) : x)));
    expect(depois).toContain(alvo.id);
    expect(depois.length).toBe(antes.length + 1);
  });
});
