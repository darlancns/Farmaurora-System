import { describe, expect, it } from "vitest";
import type { ConsultorProcesso, Processo } from "#shared/types/processo";
import {
  assinaturaDeResultados,
  avancarAberturaPorBusca,
  calcularAberturaAutomatica,
  criarTermoBusca,
  filtrarPorBusca,
  camposPesquisaveis,
  normalizarPasta,
  pastaCombina,
  processoCombinaBusca,
  processoCombinaBuscaAntiga,
  processoCombinaPorPalavras,
  type EstadoAbertura,
  type PassoBusca,
} from "../../app/utils/processoBusca";

// Busca em Processos (paciente OU pasta) e a abertura automática dos grupos. Nenhum processo abre sozinho.

function proc(id: string, consultor: ConsultorProcesso, paciente: string, pasta = "2026 - 100"): Processo {
  return {
    id,
    paciente,
    pasta,
    empresa: "FARMAURORA",
    consultor,
    medicamentos: [],
    status: "em_transito",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "",
    updatedAt: "",
  };
}

const ids = (lista: readonly Processo[]) => lista.map((p) => p.id);
const vazio = (): EstadoAbertura => ({ grupos: new Set() });
const estado = (grupos: string[]): EstadoAbertura => ({ grupos: new Set(grupos) });
// O objeto INTEIRO (todas as chaves): se voltar a existir qualquer coisa que abra sozinha além dos grupos, os testes acusam.
const lista = (e: EstadoAbertura) => Object.fromEntries(Object.entries(e).map(([chave, v]) => [chave, [...(v as Set<string>)].sort()]));

describe("normalizarPasta / pastaCombina", () => {
  it("espaços e hífens são ignorados", () => {
    for (const v of ["2026 - 375", "2026-375", "2026 375", "2026  -  375", " 2026-375 ", "2026–375", "2026 — 375"]) {
      expect(normalizarPasta(v), v).toBe("2026375");
    }
  });

  it.each([
    ["2026 - 375"],
    ["2026-375"],
    ["2026 375"],
    ["375"],
    ["26 - 375"],
    ["6-375"],
    ["2026"],
  ])("%j acha a pasta '2026 - 375'", (termo) => {
    expect(pastaCombina("2026 - 375", termo)).toBe(true);
  });

  it.each([["376"], ["2025 - 375"], ["3750"], ["999"], ["maria"]])("%j NÃO acha a pasta '2026 - 375'", (termo) => {
    expect(pastaCombina("2026 - 375", termo)).toBe(false);
  });

  it("termo só de espaços/hífens não casa com pasta nenhuma", () => {
    expect(pastaCombina("2026 - 375", " - ")).toBe(false);
    expect(pastaCombina("2026 - 375", "")).toBe(false);
  });

  it("pasta com 2 dígitos na sequência ('2026 - 11') também é achada", () => {
    expect(pastaCombina("2026 - 11", "2026-11")).toBe(true);
    expect(pastaCombina("2026 - 11", "11")).toBe(true);
  });
});

describe("busca por paciente OU pasta", () => {
  const lote = [
    proc("1", "Dani", "Maria da Silva", "2026 - 375"),
    proc("2", "Dani", "João Álvares", "2026 - 12"),
    proc("3", "Bolívar", "Élida Souza", "2025 - 375"),
  ];

  it("paciente: sem acento e sem diferença de maiúscula, como antes", () => {
    expect(ids(filtrarPorBusca(lote, "MARIA"))).toEqual(["1"]);
    expect(ids(filtrarPorBusca(lote, "joao alvares"))).toEqual(["2"]);
    expect(ids(filtrarPorBusca(lote, "elida"))).toEqual(["3"]);
    expect(ids(filtrarPorBusca(lote, "ÉLIDA"))).toEqual(["3"]);
  });

  it("pasta: variações de digitação", () => {
    expect(ids(filtrarPorBusca(lote, "2026 - 375"))).toEqual(["1"]);
    expect(ids(filtrarPorBusca(lote, "2026-375"))).toEqual(["1"]);
    expect(ids(filtrarPorBusca(lote, "2026 375"))).toEqual(["1"]);
    expect(ids(filtrarPorBusca(lote, "375"))).toEqual(["1", "3"]);
    expect(ids(filtrarPorBusca(lote, "2026"))).toEqual(["1", "2"]);
  });

  it("paciente e pasta somam (OU)", () => {
    const misto = [proc("a", "Dani", "Paciente 375", "2026 - 1"), proc("b", "Dani", "Outro", "2026 - 375")];
    expect(ids(filtrarPorBusca(misto, "375"))).toEqual(["a", "b"]);
  });

  it("sem termo (vazio ou só espaços), devolve a lista inteira", () => {
    expect(filtrarPorBusca(lote, "")).toBe(lote);
    expect(filtrarPorBusca(lote, "   ")).toBe(lote);
  });

  it("nenhum resultado", () => {
    expect(filtrarPorBusca(lote, "zzz")).toEqual([]);
  });

  it("criarTermoBusca: null sem busca; guarda o texto, a pasta e a ordem já normalizados", () => {
    expect(criarTermoBusca("  ")).toBeNull();
    // "-" solto não vira palavra (sem letra nem número); "2026" e "375" viram.
    expect(criarTermoBusca("2026 - 375")).toEqual({
      texto: "2026 - 375",
      pasta: "2026375",
      ordem: "2026375",
      palavras: [
        { texto: "2026", pasta: "2026", ordem: "2026", digitos: "2026" },
        { texto: "375", pasta: "375", ordem: "375", digitos: "" },
      ],
    });
    // Sem nenhuma palavra: a busca por palavras não vale; a antiga segue com o texto inteiro.
    expect(criarTermoBusca("-")).toEqual({ texto: "-", pasta: "", ordem: "", palavras: [] });
  });

  it("termo só de hífen: a busca por palavras não filtra nada; a antiga segue como antes (nome com hífen), sem casar tudo", () => {
    const termo = criarTermoBusca("-")!;
    expect(termo.palavras).toEqual([]);
    expect(processoCombinaPorPalavras(proc("x", "Dani", "Ana Paula", "2026 - 1"), termo)).toBe(false);
    expect(processoCombinaBusca(proc("x", "Dani", "Ana Paula", "2026 - 1"), termo)).toBe(false);
    expect(processoCombinaBusca(proc("y", "Dani", "Ana-Paula", "2026 - 1"), termo)).toBe(true);
    // Sobre uma lista inteira: só o nome com hífen; ninguém mais (nem pelos campos novos, como "Beldimed - Bélgica").
    const lote = [
      proc("1", "Dani", "Ana Paula"),
      { ...proc("2", "Dani", "João"), fornecedor: "Beldimed - Bélgica" },
      proc("3", "Dani", "Ana-Paula"),
    ];
    expect(ids(filtrarPorBusca(lote, "-"))).toEqual(["3"]);
    expect(ids(filtrarPorBusca(lote, " - "))).toEqual(["3"]);
  });
});

// ── Busca por palavras em todos os campos ───────────────────────────────────────────────────────────

function cheio(id: string, extra: Partial<Processo> = {}): Processo {
  return { ...proc(id, "Dani", `Paciente ${id}`, `2026 - ${id}`), ...extra };
}

describe("busca por palavras: todos os campos", () => {
  const lote: Processo[] = [
    cheio("430", {
      paciente: "Maria da Silva",
      numeroPo: "PO26-10-0471",
      companhiaAerea: "FedEx",
      responsavelOperacional: "Rebeca",
      fornecedor: "Beldimed - Bélgica",
      despachante: "Andreza Faconi",
      consultor: "Bolívar",
      empresa: "FARMAURORA",
      numeroAwb: "8787 4954 6211",
      transportadoraNacional: { nome: "AJC", cotacao: "COT-1" },
      modalEnvio: "Courier Formal",
      numeroProcesso: "5001234-56.2026.4.01.3400",
      localEntrega: "Hospital Sírio-Libanês",
      status: "desembaraco",
      statusPagamento: "pago",
      medicamentos: [
        { nome: "VERZENIOS 150MG", laboratorio: "Eli Lilly", brand: "referencia" },
        { nome: "Pembrolizumabe", laboratorio: "", brand: "bioequivalente" },
      ],
    }),
    cheio("431", {
      paciente: "João Álvares",
      companhiaAerea: "FEDEX Express",
      responsavelOperacional: "Bruno",
      fornecedor: "Pharyx - China",
      empresa: "MAINZFARMA",
      status: "em_transito",
      statusPagamento: "pendente",
      numeroAwb: "87874954",
    }),
    cheio("432", {
      paciente: "Élida Souza",
      companhiaAerea: "LATAM Cargo",
      responsavelOperacional: "Rebeca",
      status: "liberado",
      // sem statusPagamento, sem numeroAwb, sem transportadora
    }),
    cheio("433", { paciente: "Carlos Rebelo", companhiaAerea: "FedEx", responsavelOperacional: "Rebeca", status: "entregue" }),
  ];
  const achar = (termo: string) => ids(filtrarPorBusca(lote, termo));

  it('"fedex" acha só os processos com companhia FedEx; maiúsculas e minúsculas dão o mesmo', () => {
    expect(achar("fedex")).toEqual(["430", "431", "433"]);
    expect(achar("FEDEX")).toEqual(["430", "431", "433"]);
    expect(achar("FedEx")).toEqual(["430", "431", "433"]);
    expect(achar("latam")).toEqual(["432"]);
  });

  it("medicamento (nome), laboratório e brand pelo RÓTULO", () => {
    expect(achar("verzenios")).toEqual(["430"]);
    expect(achar("pembrolizumabe")).toEqual(["430"]);
    expect(achar("eli lilly")).toEqual(["430"]);
    expect(achar("lilly")).toEqual(["430"]);
    expect(achar("referencia")).toEqual(["430"]); // sem acento acha "Referência"
    expect(achar("Referência")).toEqual(["430"]);
    expect(achar("bioequivalente")).toEqual(["430"]);
    // Só o rótulo: o valor interno do brand não é um campo (o rótulo e o valor coincidem sem acento; "referencia" acima já prova o rótulo).
    expect(camposPesquisaveis(lote[0]!)).toContain("referencia");
  });

  it("empresa, responsável, consultor, despachante", () => {
    expect(achar("mainzfarma")).toEqual(["431"]);
    expect(achar("farmaurora")).toEqual(["430", "432", "433"]);
    expect(achar("bruno")).toEqual(["431"]);
    expect(achar("rebeca")).toEqual(["430", "432", "433"]);
    expect(achar("bolivar")).toEqual(["430"]);
    expect(achar("Andreza")).toEqual(["430"]);
    expect(achar("faconi andreza")).toEqual(["430"]);
  });

  it('fornecedor "Beldimed - Bélgica": por "beldimed", por "belgica", pelo texto todo e por "beldimed - belgica"', () => {
    expect(achar("beldimed")).toEqual(["430"]);
    expect(achar("belgica")).toEqual(["430"]);
    expect(achar("Bélgica beldimed")).toEqual(["430"]);
    expect(achar("beldimed - belgica")).toEqual(["430"]);
    expect(achar("pharyx")).toEqual(["431"]);
  });

  it("transportadora, modal, nº do processo e local de entrega", () => {
    expect(achar("ajc")).toEqual(["430"]);
    expect(achar("courier")).toEqual(["430"]);
    expect(achar("5001234")).toEqual(["430"]);
    expect(achar("hospital sirio")).toEqual(["430"]);
    expect(achar("libanes")).toEqual(["430"]);
  });

  it("status pelo RÓTULO da tela", () => {
    expect(achar("em transito")).toEqual(["431"]);
    expect(achar("EM TRÂNSITO")).toEqual(["431"]);
    expect(achar("desembaraco")).toEqual(["430"]);
    expect(achar("liberado")).toEqual(["432"]);
    expect(achar("entregue")).toEqual(["433"]);
    expect(achar("na origem")).toEqual([]); // ninguém está "Na origem" neste lote
    // O valor interno ("em_transito", "elaboracao_fornecedores") NÃO é pesquisável.
    expect(achar("em_transito")).toEqual([]);
    expect(achar("elaboracao")).toEqual([]);
  });

  it('"pago" só acha pago e "pendente" só pendente; sem statusPagamento não acha nenhum dos dois', () => {
    expect(achar("pago")).toEqual(["430"]);
    expect(achar("pendente")).toEqual(["431"]);
    expect(achar("pago pendente")).toEqual([]);
    const semPagamento = lote[2]!;
    expect(semPagamento.statusPagamento).toBeUndefined();
    const pago = criarTermoBusca("pago")!;
    const pendente = criarTermoBusca("pendente")!;
    expect(processoCombinaBusca(semPagamento, pago)).toBe(false);
    expect(processoCombinaBusca(semPagamento, pendente)).toBe(false);
  });

  it("AWB: com espaços, sem espaços e só dígitos (4+ dígitos)", () => {
    expect(achar("8787 4954 6211")).toEqual(["430"]);
    expect(achar("878749546211")).toEqual(["430"]); // sem espaços, achado só pelos dígitos
    expect(achar("8787 4954")).toEqual(["430", "431"]);
    expect(achar("87874954")).toEqual(["430", "431"]); // 431 guarda o AWB sem espaços
    expect(achar("8787-4954-6211")).toEqual(["430"]);
    expect(achar("4954")).toEqual(["430", "431"]);
    expect(achar("7874")).toEqual(["430", "431"]); // 4 dígitos: "8787 4954…" só contém "7874" sem os espaços
    expect(achar("787 4")).toEqual(["430", "431"]); // 3 dígitos / 1 dígito: só o trecho normal de cada palavra
    expect(achar("878157542300")).toEqual([]);
  });

  it("palavra com letras não é comparada com os dígitos do AWB", () => {
    expect(achar("awb8787")).toEqual([]);
    expect(achar("x87874954")).toEqual([]);
  });

  it('pasta "2026 - 430", "2026-430" e "430" acham a mesma pasta; PO como antes', () => {
    expect(achar("2026 - 430")).toEqual(["430"]);
    expect(achar("2026-430")).toEqual(["430"]);
    expect(achar("2026 430")).toEqual(["430"]);
    expect(achar("430")).toEqual(["430"]);
    expect(achar("po26100471")).toEqual(["430"]);
    expect(achar("PO26-10-0471")).toEqual(["430"]);
    expect(achar("26-10-0471")).toEqual(["430"]);
    expect(achar("26 10 0471")).toEqual(["430"]);
  });

  it("pasta e PO também valem dentro de uma busca com várias palavras", () => {
    expect(achar("2026-430 fedex")).toEqual(["430"]);
    expect(achar("2026-431 fedex")).toEqual(["431"]);
    expect(achar("2026-432 fedex")).toEqual([]);
    expect(achar("po26-10-0471 rebeca")).toEqual(["430"]);
  });

  it('"maria silva" acha "Maria da Silva" (palavras separadas, qualquer ordem)', () => {
    expect(achar("maria silva")).toEqual(["430"]);
    expect(achar("silva maria")).toEqual(["430"]);
    expect(achar("MARIA   SILVA")).toEqual(["430"]);
  });

  it('"fedex rebeca": só os FedEx da Rebeca (E lógico entre palavras, em campos diferentes)', () => {
    expect(achar("fedex rebeca")).toEqual(["430", "433"]);
    expect(achar("rebeca fedex")).toEqual(["430", "433"]);
    expect(achar("fedex bruno")).toEqual(["431"]);
    expect(achar("fedex rebeca entregue")).toEqual(["433"]);
  });

  it("palavras em processos diferentes, mas não no mesmo, não acham ninguém", () => {
    expect(achar("verzenios latam")).toEqual([]); // 430 tem verzenios, 432 tem latam
    expect(achar("pharyx rebeca")).toEqual([]); // pharyx é do 431, rebeca não
  });

  it("uma palavra nunca atravessa dois campos", () => {
    // paciente "Maria da Silva" + pasta "2026 - 430": "silva2026" não existe em nenhum campo
    expect(achar("silva2026")).toEqual([]);
    // fim de um campo e começo do seguinte: "sirio-libanes" não é o fornecedor+despachante
    expect(achar("belgicaandreza")).toEqual([]);
  });

  it("campos que NÃO são pesquisados: atualizações, pendências e datas", () => {
    const p = cheio("900", {
      atualizacoes: [{ data: "01/11", texto: "Aguardando liberação da Anvisa" }],
      pendencias: ["Enviar procuração assinada"],
      datas: { dataEmbarque: "05/11", previsaoEntrega: "30/11" },
    });
    expect(ids(filtrarPorBusca([p], "anvisa"))).toEqual([]);
    expect(ids(filtrarPorBusca([p], "procuracao"))).toEqual([]);
    expect(ids(filtrarPorBusca([p], "30/11"))).toEqual([]);
    expect(camposPesquisaveis(p).join(" ")).not.toMatch(/anvisa|procuracao|30\/11/);
  });

  it("campos undefined, medicamentos vazios e transportadora ausente não quebram", () => {
    const vazio = cheio("901", { medicamentos: [], transportadoraNacional: undefined });
    expect(vazio.fornecedor).toBeUndefined();
    expect(vazio.companhiaAerea).toBeUndefined();
    expect(vazio.numeroAwb).toBeUndefined();
    expect(ids(filtrarPorBusca([vazio], "fedex"))).toEqual([]);
    expect(ids(filtrarPorBusca([vazio], "8787 4954"))).toEqual([]);
    expect(ids(filtrarPorBusca([vazio], "paciente 901"))).toEqual(["901"]);
    expect(ids(filtrarPorBusca([vazio], "em transito"))).toEqual(["901"]);
    // Defesa: itens fora do contrato (null no meio dos medicamentos, brand desconhecido) também não quebram.
    const sujo = cheio("902", {
      medicamentos: [null as unknown as Processo["medicamentos"][number], { nome: "X", laboratorio: "", brand: "invalido" as never }],
    });
    expect(() => filtrarPorBusca([sujo], "x")).not.toThrow();
    expect(ids(filtrarPorBusca([sujo], "invalido"))).toEqual([]);
  });

  it("busca vazia ou só de espaços devolve a lista inteira (a mesma referência)", () => {
    expect(filtrarPorBusca(lote, "")).toBe(lote);
    expect(filtrarPorBusca(lote, "   ")).toBe(lote);
  });

  it("a ordem dos resultados é a da lista (sem relevância)", () => {
    const invertido = [...lote].reverse();
    expect(ids(filtrarPorBusca(invertido, "fedex"))).toEqual(["433", "431", "430"]);
  });

  it("a busca antiga com o texto inteiro continua valendo, mesmo quando as palavras sozinhas não achariam", () => {
    // "da silva" é um trecho do paciente; "silva da" não é (só pelas palavras).
    const termo = criarTermoBusca("maria da silva")!;
    expect(processoCombinaBuscaAntiga(lote[0]!, termo)).toBe(true);
    const fora = criarTermoBusca("silva da maria")!;
    expect(processoCombinaBuscaAntiga(lote[0]!, fora)).toBe(false);
    expect(processoCombinaPorPalavras(lote[0]!, fora)).toBe(true);
    // Hífen no meio: o texto inteiro "2026-430" acha a pasta pela regra antiga, mesmo com o "-" que não é palavra.
    expect(processoCombinaBuscaAntiga(lote[0]!, criarTermoBusca("2026-430")!)).toBe(true);
  });

  it("o texto pesquisável é calculado uma vez por processo e recalculado quando o processo é atualizado", () => {
    const original = cheio("950", { companhiaAerea: "DHL", updatedAt: "v1" });
    expect(ids(filtrarPorBusca([original], "dhl"))).toEqual(["950"]);
    // Mesma versão (updatedAt): reaproveita o texto já calculado, mesmo que o objeto tenha sido mexido por fora.
    original.companhiaAerea = "UPS";
    expect(ids(filtrarPorBusca([original], "dhl"))).toEqual(["950"]);
    // O servidor devolve outra versão: recalcula.
    original.updatedAt = "v2";
    expect(ids(filtrarPorBusca([original], "dhl"))).toEqual([]);
    expect(ids(filtrarPorBusca([original], "ups"))).toEqual(["950"]);
    // Objeto novo (substituído na lista): índice próprio.
    expect(ids(filtrarPorBusca([{ ...original, companhiaAerea: "TNT" }], "tnt"))).toEqual(["950"]);
  });
});

describe("calcularAberturaAutomatica — só os grupos, nenhum processo", () => {
  const mk = (n: number, consultor: ConsultorProcesso = "Dani") =>
    Array.from({ length: n }, (_, i) => proc(`${consultor}-${i}`, consultor, `Paciente ${i}`));

  it("0 resultados: nada abre", () => {
    expect(calcularAberturaAutomatica([], true)).toEqual({ grupos: [] });
  });

  it("de 1 a 6 resultados: sempre só o grupo (não há mais o abrir-automático de até 5)", () => {
    for (const n of [1, 5, 6]) expect(calcularAberturaAutomatica(mk(n), true), String(n)).toStrictEqual({ grupos: ["Dani"] });
  });

  it("vários consultores: abre TODOS os grupos que têm resultado", () => {
    const r = [...mk(2, "Dani"), ...mk(2, "Bolívar"), ...mk(1, "Flávia")];
    expect([...calcularAberturaAutomatica(r, true).grupos].sort()).toEqual(["Bolívar", "Dani", "Flávia"]);
  });

  it("consultor sem resultado não entra", () => {
    const auto = calcularAberturaAutomatica(mk(3, "Dani"), true);
    expect(auto.grupos).toEqual(["Dani"]);
    expect(auto.grupos).not.toContain("Bolívar");
  });

  it("lista plana (cargo consultor): nada a abrir", () => {
    expect(calcularAberturaAutomatica(mk(3), false)).toStrictEqual({ grupos: [] });
    expect(calcularAberturaAutomatica(mk(6), false)).toStrictEqual({ grupos: [] });
  });
});

describe("avancarAberturaPorBusca — digitar, mudar resultados, limpar", () => {
  const A = proc("a", "Dani", "Maria Alves");
  const B = proc("b", "Bolívar", "Maria Bastos");
  const C = proc("c", "Dani", "Mariana Costa");

  function passo(termo: string, encontrados: Processo[], anterior: PassoBusca, agrupado = true): PassoBusca {
    return avancarAberturaPorBusca({
      termo,
      encontrados,
      agrupado,
      atual: anterior.estado,
      snapshot: anterior.snapshot,
      assinatura: anterior.assinatura,
    });
  }
  const inicio = (e: EstadoAbertura = vazio()): PassoBusca => ({ estado: e, snapshot: null, assinatura: null });

  it("sem busca e sem instantâneo: o estado fica como está", () => {
    const e = estado(["Dani"]);
    const p = passo("", [A], inicio(e));
    expect(p.estado).toBe(e);
    expect(p.snapshot).toBeNull();
    expect(p.assinatura).toBeNull();
  });

  it("primeira digitação: guarda o instantâneo e abre os grupos com resultado", () => {
    const antes = estado(["Flávia"]);
    const p = passo("maria", [A, B], inicio(antes));

    expect(lista(p.snapshot!)).toEqual({ grupos: ["Flávia"] });
    expect(lista(p.estado)).toEqual({ grupos: ["Bolívar", "Dani", "Flávia"] });
  });

  it("apagar a busca restaura EXATAMENTE o estado de antes de digitar", () => {
    const antes = estado(["Flávia"]);
    const digitando = passo("maria", [A, B], inicio(antes));
    const limpo = passo("", [A, B, C], digitando);

    expect(lista(limpo.estado)).toEqual({ grupos: ["Flávia"] });
    expect(limpo.snapshot).toBeNull();
    expect(limpo.assinatura).toBeNull();
  });

  it("restaurar vale mesmo depois de escolhas manuais e de vários resultados diferentes", () => {
    const antes = estado([]);
    let p = passo("m", [A, B, C], inicio(antes));
    p = { ...p, estado: estado(["Dani"]) }; // a pessoa fechou um grupo à mão
    p = passo("ma", [A], p);
    p = passo("", [A, B, C], p);
    expect(lista(p.estado)).toEqual({ grupos: [] });
  });

  it("o instantâneo é guardado só na PRIMEIRA digitação (não é sobrescrito pelas seguintes)", () => {
    const antes = estado(["Flávia"]);
    let p = passo("m", [A, B, C], inicio(antes));
    const snap = p.snapshot;
    p = passo("ma", [A, B], p);
    expect(p.snapshot).toBe(snap);
    p = passo("mar", [A], p);
    expect(lista(p.snapshot!)).toEqual({ grupos: ["Flávia"] });
  });

  it("digitar mais uma letra que NÃO muda os resultados mantém as escolhas manuais", () => {
    let p = passo("mar", [A, B], inicio());
    p = { ...p, estado: estado(["Bolívar"]) }; // fechou o grupo Dani à mão
    const depois = passo("mari", [A, B], p); // mesmos resultados
    expect(depois.estado).toBe(p.estado);
    expect(lista(depois.estado)).toEqual({ grupos: ["Bolívar"] });
  });

  it("quando o conjunto de resultados MUDA, a regra automática é reaplicada (escolhas manuais caem)", () => {
    let p = passo("mar", [A, B, C], inicio());
    p = { ...p, estado: estado([]) }; // fechou tudo à mão
    const depois = passo("mari", [A, C], p);
    expect(lista(depois.estado)).toEqual({ grupos: ["Dani"] });
  });

  it("reaplicar não fecha grupos que já estavam abertos e não têm resultado agora", () => {
    let p = passo("mar", [A, B], inicio(estado(["Flávia"])));
    p = passo("alves", [A], p);
    expect([...p.estado.grupos].sort()).toEqual(["Bolívar", "Dani", "Flávia"]);
  });

  it("passar de 5 para 6 resultados e voltar: sempre só os grupos", () => {
    const cinco = Array.from({ length: 5 }, (_, i) => proc(`p${i}`, "Dani", `Maria ${i}`));
    const seis = [...cinco, proc("p5", "Dani", "Maria 5")];
    let p = passo("maria", cinco, inicio());
    for (const conjunto of [seis, cinco]) {
      p = passo("maria", conjunto, p);
      expect(lista(p.estado)).toEqual({ grupos: ["Dani"] });
    }
  });

  it("zero resultados é um conjunto como outro qualquer (e restaura ao limpar)", () => {
    const antes = estado(["Dani"]);
    let p = passo("zzz", [], inicio(antes));
    expect(lista(p.estado)).toEqual({ grupos: ["Dani"] });
    p = passo("", [], p);
    expect(lista(p.estado)).toEqual({ grupos: ["Dani"] });
  });

  it("termo só de espaços conta como sem busca", () => {
    const antes = estado(["Dani"]);
    let p = passo("a", [A], inicio(antes));
    p = passo("   ", [A, B, C], p);
    expect(lista(p.estado)).toEqual({ grupos: ["Dani"] });
  });

  it("lista plana: nada a abrir", () => {
    const p = passo("maria", [A, B], inicio(estado([])), false);
    expect(lista(p.estado)).toEqual({ grupos: [] });
  });

  it("a assinatura identifica o conjunto (e o modo), não o texto", () => {
    expect(assinaturaDeResultados([A, B], true)).toBe(assinaturaDeResultados([A, B], true));
    expect(assinaturaDeResultados([A, B], true)).not.toBe(assinaturaDeResultados([A], true));
    expect(assinaturaDeResultados([A], true)).not.toBe(assinaturaDeResultados([A], false));
  });
});

describe("abertura automática com a busca por palavras: só os grupos", () => {
  const fedex = (id: string, consultor: ConsultorProcesso, paciente: string): Processo => ({
    ...proc(id, consultor, paciente),
    companhiaAerea: "FedEx",
  });
  const maria = fedex("m", "Dani", "Maria Alves"); // a busca antiga acha por "maria"
  const outro = fedex("o", "Bolívar", "Pedro Costa"); // só a busca por palavras acha por "fedex"

  it("o que casa continua igual: 'fedex' só pelas palavras; 'maria' também pela busca antiga", () => {
    expect(processoCombinaBuscaAntiga(maria, criarTermoBusca("fedex")!)).toBe(false);
    expect(processoCombinaPorPalavras(maria, criarTermoBusca("fedex")!)).toBe(true);
    expect(processoCombinaBuscaAntiga(maria, criarTermoBusca("maria")!)).toBe(true);
    expect(filtrarPorBusca([maria, outro], "fedex").map((p) => p.id)).toEqual(["m", "o"]);
  });

  it("achado pela busca antiga (paciente, pasta, PO) ou só pelas palavras: nada abre além dos grupos", () => {
    const passo = (termo: string, encontrados: Processo[]) =>
      avancarAberturaPorBusca({ termo, encontrados, agrupado: true, atual: vazio(), snapshot: null, assinatura: null });
    expect(lista(passo("fedex", [maria, outro]).estado)).toEqual({ grupos: ["Bolívar", "Dani"] });
    for (const termo of ["maria", "2026-100"]) expect(lista(passo(termo, [maria]).estado), termo).toEqual({ grupos: ["Dani"] });
  });

  it("a assinatura depende só do conjunto e do modo: o mesmo conjunto achado de outro jeito não reaplica a regra", () => {
    let p = avancarAberturaPorBusca({ termo: "maria", encontrados: [maria], agrupado: true, atual: vazio(), snapshot: null, assinatura: null });
    p = { ...p, estado: estado([]) }; // fechou o grupo à mão
    const depois = avancarAberturaPorBusca({ termo: "fedex", encontrados: [maria], agrupado: true, atual: p.estado, snapshot: p.snapshot, assinatura: p.assinatura });
    expect(lista(depois.estado)).toEqual({ grupos: [] });
    expect(assinaturaDeResultados([maria], true)).toBe("g:m");
  });
});

// Compra Nacional (Etapa 3): os campos de Importação gravados (herdados) não acham o Nacional — Despachante, Cia. aérea,
// Nº AWB (texto e dígitos), Envio, o DIR do Entregue e o status herdado. Os MESMOS valores numa Importação continuam
// achando; os campos que valem para o Nacional também.
describe("busca e compra Nacional: campos de Importação não acham", () => {
  const dados: Partial<Processo> = {
    status: "em_transito",
    fornecedor: "Distribuidora TESTE - Brasil",
    despachante: "STAR CUSTOMS",
    companhiaAerea: "Lufthansa",
    numeroAwb: "020-12345675",
    modalEnvio: "Air Cargo",
    transportadoraNacional: { nome: "AJC" },
    responsavelOperacional: "Rebeca",
    numeroPo: "PO26-10-0471",
    numeroProcesso: "25BR0001",
    localEntrega: "Clínica TESTE Sul",
    medicamentos: [{ nome: "PEMBROLIZUMABE", quantidade: "4 cx" }],
  };
  const imp = { ...proc("imp", "Dani", "Paciente TESTE Importa", "2026 - 501"), ...dados };
  const impMarcada = { ...imp, id: "impM", compra: "importacao" as const };
  const nac = { ...proc("nac", "Dani", "Paciente TESTE Nacional", "2026 - 502"), ...dados, compra: "nacional" as const };
  const todos = [imp, impMarcada, nac];
  const acha = (termo: string) => ids(filtrarPorBusca(todos, termo));

  it.each([
    ["Nº AWB (texto)", "020-12345675"],
    ["Nº AWB (só dígitos)", "12345675"],
    ["Cia. aérea", "lufthansa"],
    ["Despachante", "star customs"],
    ["Envio", "air cargo"],
    ["status herdado da Importação", "em trânsito"],
  ])("%s: acha a Importação, NÃO o Nacional", (_campo, termo) => {
    expect(acha(termo)).toEqual(["imp", "impM"]);
  });

  it("DIR do Entregue (Courier Simples): acha a Importação entregue, NÃO o Nacional entregue", () => {
    const dir: Partial<Processo> = { status: "entregue", modalEnvio: "Courier Simples", dirProtocolo: "pegar_dir_protocolo" };
    const lista = [{ ...imp, ...dir }, { ...nac, ...dir }];
    expect(ids(filtrarPorBusca(lista, "pegar dir"))).toEqual(["imp"]);
    expect(ids(filtrarPorBusca(lista, "dir"))).toEqual(["imp"]);
  });

  it.each([
    ["paciente", "Paciente TESTE Nacional"],
    ["pasta", "2026-502"],
    ["PO", "po26100471"],
    ["fornecedor", "distribuidora"],
    ["medicamento", "pembrolizumabe"],
    ["consultor", "dani nacional"],
    ["responsável", "rebeca nacional"],
    ["Nº do processo", "25br0001 nacional"],
    ["local de entrega", "clinica teste sul nacional"],
    ["transportadora", "ajc nacional"],
    ["'compra nacional'", "compra nacional"],
    ["status do Nacional ('Em andamento')", "em andamento"],
  ])("%s: continua achando o Nacional", (_campo, termo) => {
    expect(acha(termo)).toContain("nac");
  });

  it("Nacional entregue: o Pagamento da transportadora continua achando (vale como hoje); 'Entregue' também", () => {
    const entregue = { ...nac, status: "entregue" as const, pagamentoTransportadora: "pendente" as const };
    expect(ids(filtrarPorBusca([entregue], "ajc pendente"))).toEqual(["nac"]);
    expect(ids(filtrarPorBusca([entregue], "entregue"))).toEqual(["nac"]);
  });

  it("os campos pesquisáveis do Nacional não trazem Despachante, Cia., AWB, Envio nem o status herdado", () => {
    const campos = camposPesquisaveis(nac).join("\n");
    for (const ausente of ["star customs", "lufthansa", "020-12345675", "air cargo", "em transito"]) {
      expect(campos, ausente).not.toContain(ausente);
    }
    const daImportacao = camposPesquisaveis(imp).join("\n");
    for (const presente of ["star customs", "lufthansa", "020-12345675", "air cargo", "em transito"]) {
      expect(daImportacao, presente).toContain(presente);
    }
  });
});
