import { describe, expect, it } from "vitest";
import {
  CHAVE_VISAO_DOCUMENTOS,
  DEFAULT_VISAO_DOCUMENTOS,
  isVisaoDocumentos,
  lerVisaoDocumentos,
  salvarVisaoDocumentos,
  visaoPorTecla,
} from "../../app/utils/processoDocumentosVisao";
import { CHAVE_VISAO_PROCESSOS } from "../../app/utils/processoVisao";

// A visão Lista | Grade da seção Documentos: padrão Lista, lembrada no navegador, sem quebrar se o localStorage falhar.

function armazenamentoFalso(inicial: Record<string, string> = {}) {
  const dados = new Map(Object.entries(inicial));
  return {
    dados,
    getItem: (k: string) => dados.get(k) ?? null,
    setItem: (k: string, v: string) => void dados.set(k, v),
  };
}

describe("a visão inicial e a chave", () => {
  it("o padrão é a Lista", () => {
    expect(DEFAULT_VISAO_DOCUMENTOS).toBe("lista");
  });
  it("a chave é própria (não colide com a visão Kanban | Lista do Follow-Up)", () => {
    expect(CHAVE_VISAO_DOCUMENTOS).toBe("followup-documentos-visao");
    expect(CHAVE_VISAO_DOCUMENTOS).not.toBe(CHAVE_VISAO_PROCESSOS);
  });
  it("só lista e grade são visões", () => {
    expect(isVisaoDocumentos("lista")).toBe(true);
    expect(isVisaoDocumentos("grade")).toBe(true);
    for (const v of ["kanban", "Lista", "", null, undefined, 1, {}]) expect(isVisaoDocumentos(v)).toBe(false);
  });
});

describe("lerVisaoDocumentos", () => {
  it("sem nada salvo: Lista", () => {
    expect(lerVisaoDocumentos(armazenamentoFalso())).toBe("lista");
  });
  it("lembra a última escolha", () => {
    expect(lerVisaoDocumentos(armazenamentoFalso({ [CHAVE_VISAO_DOCUMENTOS]: "grade" }))).toBe("grade");
    expect(lerVisaoDocumentos(armazenamentoFalso({ [CHAVE_VISAO_DOCUMENTOS]: "lista" }))).toBe("lista");
  });
  it("valor estranho: Lista", () => {
    for (const v of ["", "GRADE", "kanban", "null", "{}"]) expect(lerVisaoDocumentos(armazenamentoFalso({ [CHAVE_VISAO_DOCUMENTOS]: v }))).toBe("lista");
  });
  it("sem localStorage (null/undefined): Lista", () => {
    expect(lerVisaoDocumentos(null)).toBe("lista");
    expect(lerVisaoDocumentos(undefined)).toBe("lista");
  });
  it("localStorage QUEBRADO (getItem lança, como no modo privado): Lista, sem erro", () => {
    const quebrado = {
      getItem: () => {
        throw new DOMException("bloqueado", "SecurityError");
      },
      setItem: () => undefined,
    };
    expect(() => lerVisaoDocumentos(quebrado)).not.toThrow();
    expect(lerVisaoDocumentos(quebrado)).toBe("lista");
  });
  it("não lê a chave da visão do Follow-Up", () => {
    expect(lerVisaoDocumentos(armazenamentoFalso({ [CHAVE_VISAO_PROCESSOS]: "kanban" }))).toBe("lista");
  });
});

describe("salvarVisaoDocumentos", () => {
  it("grava na chave certa", () => {
    const a = armazenamentoFalso();
    salvarVisaoDocumentos(a, "grade");
    expect(a.dados.get(CHAVE_VISAO_DOCUMENTOS)).toBe("grade");
    salvarVisaoDocumentos(a, "lista");
    expect(a.dados.get(CHAVE_VISAO_DOCUMENTOS)).toBe("lista");
  });
  it("setItem que lança (cota cheia, modo privado): ignorado em silêncio", () => {
    const quebrado = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("cota", "QuotaExceededError");
      },
    };
    expect(() => salvarVisaoDocumentos(quebrado, "grade")).not.toThrow();
  });
  it("sem localStorage: não faz nada", () => {
    expect(() => salvarVisaoDocumentos(null, "grade")).not.toThrow();
    expect(() => salvarVisaoDocumentos(undefined, "grade")).not.toThrow();
  });
  it("ida e volta", () => {
    const a = armazenamentoFalso();
    salvarVisaoDocumentos(a, "grade");
    expect(lerVisaoDocumentos(a)).toBe("grade");
  });
});

describe("visaoPorTecla: o teclado dentro do radiogroup", () => {
  it.each([
    ["lista", "ArrowRight", "grade"],
    ["lista", "ArrowDown", "grade"],
    ["grade", "ArrowRight", "lista"], // dá a volta
    ["grade", "ArrowLeft", "lista"],
    ["grade", "ArrowUp", "lista"],
    ["lista", "ArrowLeft", "grade"], // dá a volta
    ["grade", "Home", "lista"],
    ["lista", "Home", "lista"],
    ["lista", "End", "grade"],
    ["grade", "End", "grade"],
  ] as const)("%s + %s → %s", (atual, tecla, esperado) => {
    expect(visaoPorTecla(atual, tecla)).toBe(esperado);
  });
  it.each([["Enter"], [" "], ["Tab"], ["a"], ["Escape"], ["PageDown"]])("a tecla %j não faz nada", (tecla) => {
    expect(visaoPorTecla("lista", tecla)).toBeNull();
  });
});
