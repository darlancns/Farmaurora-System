import { describe, expect, it } from "vitest";
import {
  ENVIOS_SIMULTANEOS,
  haEnvioEmAndamento,
  percentualDe,
  PERMANENCIA_ENVIADO_MS,
  podeCancelar,
  proximosParaIniciar,
  transicionar,
  type EstadoDoEnvio,
  type EventoDoEnvio,
} from "../../app/utils/filaDocumentos";

// A máquina de estados do envio de um arquivo (puro): na fila, enviando, confirmando, enviado, erro, cancelado.

const ESTADOS: EstadoDoEnvio[] = ["na_fila", "enviando", "confirmando", "enviado", "erro", "cancelado"];
const EVENTOS: EventoDoEnvio[] = ["iniciar", "progresso", "bytes_enviados", "confirmado", "falhou", "cancelar", "tentar_de_novo"];

describe("constantes da decisão", () => {
  it("3 envios simultâneos e a linha 'Enviado' fica uns 4 segundos", () => {
    expect(ENVIOS_SIMULTANEOS).toBe(3);
    expect(PERMANENCIA_ENVIADO_MS).toBe(4000);
  });
});

describe("transicionar: a tabela inteira", () => {
  // [estado, evento, próximo]; tudo que não está aqui é inválido (null).
  const VALIDAS: Array<[EstadoDoEnvio, EventoDoEnvio, EstadoDoEnvio]> = [
    ["na_fila", "iniciar", "enviando"],
    ["na_fila", "cancelar", "cancelado"],
    ["na_fila", "falhou", "erro"],
    ["enviando", "progresso", "enviando"],
    ["enviando", "bytes_enviados", "confirmando"],
    ["enviando", "falhou", "erro"],
    ["enviando", "cancelar", "cancelado"],
    ["confirmando", "confirmado", "enviado"],
    ["confirmando", "falhou", "erro"],
    ["erro", "tentar_de_novo", "na_fila"],
    ["erro", "cancelar", "cancelado"],
  ];

  it.each(VALIDAS)("%s + %s → %s", (estado, evento, proximo) => {
    expect(transicionar(estado, evento)).toBe(proximo);
  });

  it("todo o resto é inválido (null)", () => {
    const validas = new Set(VALIDAS.map(([e, ev]) => `${e}|${ev}`));
    for (const estado of ESTADOS) {
      for (const evento of EVENTOS) {
        if (validas.has(`${estado}|${evento}`)) continue;
        expect(transicionar(estado, evento), `${estado} + ${evento}`).toBeNull();
      }
    }
  });

  it("enviado e cancelado são finais", () => {
    for (const evento of EVENTOS) {
      expect(transicionar("enviado", evento)).toBeNull();
      expect(transicionar("cancelado", evento)).toBeNull();
    }
  });

  it("não dá para cancelar durante a confirmação nem depois de enviado", () => {
    expect(transicionar("confirmando", "cancelar")).toBeNull();
    expect(transicionar("enviado", "cancelar")).toBeNull();
  });

  it("só quem tem erro volta para a fila", () => {
    for (const estado of ESTADOS) expect(transicionar(estado, "tentar_de_novo") !== null, estado).toBe(estado === "erro");
  });
});

describe("podeCancelar: o botão de cancelar existe na fila e enviando", () => {
  it.each([
    ["na_fila", true],
    ["enviando", true],
    ["confirmando", false],
    ["enviado", false],
    ["erro", false], // com erro o botão é o de descartar, à parte
    ["cancelado", false],
  ] as const)("%s → %s", (estado, esperado) => {
    expect(podeCancelar(estado)).toBe(esperado);
  });
});

describe("haEnvioEmAndamento: o que o aviso ao fechar a aba protege", () => {
  it.each([
    [["na_fila"], true],
    [["enviando"], true],
    [["confirmando"], true],
    [["erro"], false],
    [["enviado"], false],
    [["cancelado"], false],
    [["erro", "enviado", "enviando"], true],
    [[], false],
  ] as const)("%j → %s", (estados, esperado) => {
    expect(haEnvioEmAndamento(estados.map((estado) => ({ estado })))).toBe(esperado);
  });
});

describe("proximosParaIniciar: no máximo 3 enviando, na ordem, só os preparados", () => {
  const item = (nome: string, estado: EstadoDoEnvio, preparado = true) => ({ nome, estado, preparado });

  it("com a fila cheia e nada enviando, começam os 3 primeiros", () => {
    const itens = ["a", "b", "c", "d", "e"].map((n) => item(n, "na_fila"));
    expect(proximosParaIniciar(itens).map((i) => i.nome)).toEqual(["a", "b", "c"]);
  });

  it("quem já está enviando ocupa vaga", () => {
    const itens = [item("a", "enviando"), item("b", "enviando"), item("c", "na_fila"), item("d", "na_fila")];
    expect(proximosParaIniciar(itens).map((i) => i.nome)).toEqual(["c"]);
  });

  it("com 3 enviando, ninguém começa", () => {
    const itens = [item("a", "enviando"), item("b", "enviando"), item("c", "enviando"), item("d", "na_fila")];
    expect(proximosParaIniciar(itens)).toEqual([]);
  });

  it("'confirmando' NÃO ocupa vaga (é só uma chamada curta ao servidor)", () => {
    const itens = [item("a", "confirmando"), item("b", "confirmando"), item("c", "confirmando"), item("d", "na_fila")];
    expect(proximosParaIniciar(itens).map((i) => i.nome)).toEqual(["d"]);
  });

  it("quem ainda não foi preparado (sem token) espera", () => {
    const itens = [item("a", "na_fila", false), item("b", "na_fila", true), item("c", "na_fila", false)];
    expect(proximosParaIniciar(itens).map((i) => i.nome)).toEqual(["b"]);
  });

  it("erro, enviado e cancelado nunca começam", () => {
    const itens = [item("a", "erro"), item("b", "enviado"), item("c", "cancelado"), item("d", "na_fila")];
    expect(proximosParaIniciar(itens).map((i) => i.nome)).toEqual(["d"]);
  });

  it("o limite é parâmetro", () => {
    const itens = ["a", "b", "c", "d"].map((n) => item(n, "na_fila"));
    expect(proximosParaIniciar(itens, 1).map((i) => i.nome)).toEqual(["a"]);
    expect(proximosParaIniciar(itens, 0)).toEqual([]);
  });

  it("nunca devolve mais vagas do que há (mais enviando do que o limite não dá número negativo)", () => {
    const itens = Array.from({ length: 5 }, (_, i) => item(`e${i}`, "enviando")).concat([item("x", "na_fila")]);
    expect(proximosParaIniciar(itens)).toEqual([]);
  });
});

describe("percentualDe: inteiro, 0 a 100, para baixo", () => {
  it.each([
    [0, 100, 0],
    [1, 100, 1],
    [62, 100, 62],
    [999, 1000, 99], // nunca mostra 100% antes de terminar
    [1000, 1000, 100],
    [2000, 1000, 100], // nunca passa de 100
    [-5, 100, 0],
    [50, 0, 0],
    [50, -1, 0],
    [NaN, 100, 0],
    [50, NaN, 0],
    [Infinity, 100, 0],
  ])("%j de %j → %j", (enviado, total, esperado) => {
    expect(percentualDe(enviado, total)).toBe(esperado);
  });
});
