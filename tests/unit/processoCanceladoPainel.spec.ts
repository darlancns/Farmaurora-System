import { describe, expect, it } from "vitest";
import type { Processo } from "#shared/types/processo";
import {
  blocoCanceladoPainel,
  lembreteDirECompra,
  situacaoDoMotivo,
  textoCancelarProcesso,
  textoReativarProcesso,
} from "../../app/utils/processoCanceladoPainel";

// Regras puras da barra lateral do processo CANCELADO e dos textos das duas confirmações (Cancelar e Reativar). Dados fictícios (TESTE).
// A data do "Cancelado em DD/MM" é a de Brasília: este arquivo deve passar com TZ=UTC, TZ=America/Sao_Paulo e TZ=Pacific/Honolulu.

type Base = Pick<Processo, "status" | "compra" | "cancelamento">;
const base = (extra: Partial<Base> = {}): Base => ({
  status: "desembaraco",
  compra: "importacao",
  cancelamento: { em: "2026-12-09T15:00:00.000Z" },
  ...extra,
});

describe("blocoCanceladoPainel — o que a barra mostra no lugar da etiqueta de status", () => {
  it("só com a data: 'Cancelado em DD/MM', sem 'por' e sem 'Motivo', e 'Estava em' com o status que volta", () => {
    expect(blocoCanceladoPainel(base())).toEqual({
      titulo: "Cancelado em 09/12",
      por: "",
      motivo: "",
      estavaEm: "Estava em: Desembaraço",
    });
  });

  it("com quem cancelou e o motivo: 'por <nome>' e 'Motivo: …'", () => {
    const b = blocoCanceladoPainel(base({ cancelamento: { em: "2026-12-09T15:00:00.000Z", por: "Cris", motivo: "Paciente desistiu" } }));
    expect(b.por).toBe("por Cris");
    expect(b.motivo).toBe("Motivo: Paciente desistiu");
  });

  it("nome e motivo só com espaços contam como inexistentes", () => {
    const b = blocoCanceladoPainel(base({ cancelamento: { em: "2026-12-09T15:00:00.000Z", por: "   ", motivo: "  \n " } }));
    expect(b.por).toBe("");
    expect(b.motivo).toBe("");
  });

  it("a data é a de BRASÍLIA: 10/12 às 01:30 UTC ainda é 09/12 em Brasília; 22h de Brasília (01h UTC do dia seguinte) idem", () => {
    expect(blocoCanceladoPainel(base({ cancelamento: { em: "2026-12-10T01:30:00.000Z" } })).titulo).toBe("Cancelado em 09/12");
    expect(blocoCanceladoPainel(base({ cancelamento: { em: "2026-12-10T03:00:00.000Z" } })).titulo).toBe("Cancelado em 10/12");
    expect(blocoCanceladoPainel(base({ cancelamento: { em: "2026-12-31T23:30:00.000Z" } })).titulo).toBe("Cancelado em 31/12");
  });

  it("data ilegível: só 'Cancelado' (a barra não quebra)", () => {
    expect(blocoCanceladoPainel(base({ cancelamento: { em: "ontem" } })).titulo).toBe("Cancelado");
  });

  it("'Estava em' é o status que o Reativar devolve: todos os 5 da Importação", () => {
    const rotulos: Record<string, string> = {
      elaboracao_fornecedores: "Na origem",
      em_transito: "Em trânsito",
      desembaraco: "Desembaraço",
      liberado: "Liberado",
      entregue: "Entregue",
    };
    for (const [status, rotulo] of Object.entries(rotulos)) {
      expect(blocoCanceladoPainel(base({ status: status as Processo["status"] })).estavaEm, status).toBe(`Estava em: ${rotulo}`);
    }
  });

  it("Nacional: só 'Em andamento' ou 'Entregue' (mesmo com Desembaraço guardado)", () => {
    expect(blocoCanceladoPainel(base({ compra: "nacional", status: "desembaraco" })).estavaEm).toBe("Estava em: Em andamento");
    expect(blocoCanceladoPainel(base({ compra: "nacional", status: "em_transito" })).estavaEm).toBe("Estava em: Em andamento");
    expect(blocoCanceladoPainel(base({ compra: "nacional", status: "entregue" })).estavaEm).toBe("Estava em: Entregue");
  });

  it("status legado ou desconhecido: lido como as telas leem (o equivalente), nunca em branco nem 'undefined'", () => {
    const legado = blocoCanceladoPainel(base({ status: "outro" as never })).estavaEm;
    expect(legado).toMatch(/^Estava em: \S/);
    expect(legado).not.toMatch(/undefined|null/);
  });
});

describe("textos das confirmações", () => {
  it("Cancelar: o texto da regra, com o nome do paciente", () => {
    expect(textoCancelarProcesso("TESTE Maria")).toBe(
      "O processo de TESTE Maria sai do andamento e vai para a aba Cancelados. Você pode reativá-lo depois.",
    );
  });

  it("lembrete de DIR e compra: com PO cita o PO; sem PO (vazio, só espaços, undefined, null) fala 'deste processo'", () => {
    expect(lembreteDirECompra("PO26-10-0471")).toBe("Se houver DIR ou compra com o PO PO26-10-0471, cancele lá também.");
    expect(lembreteDirECompra("  PO-1  ")).toBe("Se houver DIR ou compra com o PO PO-1, cancele lá também.");
    for (const vazio of ["", "   ", undefined, null]) {
      expect(lembreteDirECompra(vazio), String(vazio)).toBe("Se houver DIR ou compra deste processo, cancele lá também.");
    }
  });

  it("Reativar: nomeia o status a que volta (Importação, Nacional e legado)", () => {
    expect(textoReativarProcesso({ paciente: "TESTE Maria", status: "liberado", compra: "importacao" })).toBe(
      "Reativar o processo de TESTE Maria? Ele volta para Liberado e para a aba/coluna correspondente.",
    );
    expect(textoReativarProcesso({ paciente: "TESTE Maria", status: "desembaraco", compra: "nacional" })).toBe(
      "Reativar o processo de TESTE Maria? Ele volta para Em andamento e para a aba/coluna correspondente.",
    );
    expect(textoReativarProcesso({ paciente: "TESTE Maria", status: "entregue", compra: "nacional" })).toContain("volta para Entregue");
    expect(textoReativarProcesso({ paciente: "TESTE Maria", status: "outro" as never, compra: "importacao" })).not.toMatch(/undefined|null/);
  });
});

describe("situacaoDoMotivo — o campo Motivo (opcional, até 300), contado como o servidor", () => {
  it("vazio e só espaços: 0/300, sem motivo, nada bloqueado", () => {
    for (const texto of ["", "   ", "\n\t "]) {
      expect(situacaoDoMotivo(texto), JSON.stringify(texto)).toEqual({ tamanho: 0, longoDemais: false, excesso: 0, contador: "0/300", valor: null });
    }
  });

  it("texto normal: conta, e o valor sai sem espaços nas pontas e com espaços repetidos viram um", () => {
    expect(situacaoDoMotivo("  Paciente   desistiu \n do tratamento ")).toMatchObject({
      tamanho: 31,
      contador: "31/300",
      valor: "Paciente desistiu do tratamento",
      longoDemais: false,
    });
  });

  it("300 caracteres: passa; 301: bloqueia e diz quantos apagar", () => {
    expect(situacaoDoMotivo("a".repeat(300))).toMatchObject({ tamanho: 300, longoDemais: false, excesso: 0, contador: "300/300" });
    const longo = situacaoDoMotivo("a".repeat(301));
    expect(longo).toMatchObject({ tamanho: 301, longoDemais: true, excesso: 1, contador: "301/300", valor: null });
    expect(situacaoDoMotivo("a".repeat(450))).toMatchObject({ longoDemais: true, excesso: 150 });
  });

  it("emoji conta 1 (como o Postgres): 300 emojis passam, 301 não", () => {
    expect(situacaoDoMotivo("😀".repeat(300)).longoDemais).toBe(false);
    expect(situacaoDoMotivo("😀".repeat(300)).tamanho).toBe(300);
    expect(situacaoDoMotivo("😀".repeat(301)).longoDemais).toBe(true);
  });

  it("os espaços repetidos não pesam: 301 letras com espaços a mais no fim passam se a conta limpa dá 300", () => {
    expect(situacaoDoMotivo("a".repeat(300) + "      ").longoDemais).toBe(false);
    expect(situacaoDoMotivo("a ".repeat(150)).tamanho).toBe(299);
  });

  it("texto colado com HTML fica como texto (nada é interpretado aqui)", () => {
    expect(situacaoDoMotivo("<b>oi</b>").valor).toBe("<b>oi</b>");
  });
});
