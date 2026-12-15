import { describe, expect, it } from "vitest";
import { COMPRA_MOEDA_PADRAO, COMPRA_MOEDA_SIMBOLO, COMPRA_MOEDAS, isMoedaCompra } from "../../shared/constants/compra";
import { MOEDA_LABEL, MOEDA_SIMBOLO, MOEDAS } from "../../shared/constants/pagamentos";
import { MOEDA_OPTIONS } from "../../app/utils/pagamentoOptions";

// As moedas de COMPRAS (USD, EUR e JPY) são constantes PRÓPRIAS: as de Pagamentos (Moeda, MOEDAS, MOEDA_LABEL, MOEDA_SIMBOLO, MOEDA_OPTIONS) NÃO mudam.

describe("moedas de Compras", () => {
  it("são USD, EUR e JPY, nessa ordem (a ordem do seletor), e a de uma compra nova é USD", () => {
    expect([...COMPRA_MOEDAS]).toEqual(["USD", "EUR", "JPY"]);
    expect(COMPRA_MOEDA_PADRAO).toBe("USD");
  });

  it("os símbolos são US$, € e ¥", () => {
    expect(COMPRA_MOEDA_SIMBOLO).toEqual({ USD: "US$", EUR: "€", JPY: "¥" });
  });

  it("isMoedaCompra aceita SÓ os três valores exatos", () => {
    for (const ok of ["USD", "EUR", "JPY"]) expect(isMoedaCompra(ok), ok).toBe(true);
    for (const ruim of ["jpy", " JPY", "JPY ", "¥", "iene", "GBP", "", null, undefined, 1, ["JPY"], {}]) expect(isMoedaCompra(ruim), String(ruim)).toBe(false);
  });
});

describe("Pagamentos NÃO ganhou o iene", () => {
  it("MOEDAS, MOEDA_LABEL, MOEDA_SIMBOLO e MOEDA_OPTIONS continuam só com dólar e euro", () => {
    expect(MOEDAS).toEqual(["USD", "EUR"]);
    expect(Object.keys(MOEDA_LABEL)).toEqual(["USD", "EUR"]);
    expect(MOEDA_SIMBOLO).toEqual({ USD: "US$", EUR: "€" });
    expect(MOEDA_OPTIONS.map((o) => o.value)).toEqual(["USD", "EUR"]);
  });
});
