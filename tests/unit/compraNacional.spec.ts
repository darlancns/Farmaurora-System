import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  datasDoNacional,
  ehNacional,
  envioEfetivo,
  rotuloStatus,
  STATUS_NACIONAL,
  statusEfetivo,
} from "#shared/utils/compraNacional";
import { controleDirDoModal } from "#shared/utils/entregaPadroes";
import {
  MODAIS_ENVIO,
  precisaDespachanteTransportadora,
  STATUS_PROCESSO_LABELS,
  STATUS_PROCESSO_ORDER,
} from "#shared/constants/processos";
import type { TipoCompraProcesso } from "#shared/types/processo";

// Regras puras da compra Nacional (shared/utils/compraNacional.ts). Nada aqui toca tela.

// Valor que não é um dos dois (linha estranha, aba antiga): o tipo não permite, o dado pode trazer.
const estranho = (v: string) => v as unknown as TipoCompraProcesso;

const LEGADOS = ["aguardando_inicio", "liberado_parcial", "outro"] as const;
const NAO_ENTREGUES_NO_NACIONAL = ["em_transito", "desembaraco", "liberado", ...LEGADOS] as const;

describe("ehNacional", () => {
  it("verdadeiro só com compra = nacional", () => {
    expect(ehNacional({ compra: "nacional" })).toBe(true);
  });

  it("importacao, ausente, null e valor estranho são Importação", () => {
    expect(ehNacional({ compra: "importacao" })).toBe(false);
    expect(ehNacional({})).toBe(false);
    expect(ehNacional({ compra: undefined })).toBe(false);
    expect(ehNacional({ compra: null })).toBe(false);
    expect(ehNacional({ compra: estranho("Nacional") })).toBe(false); // maiúscula: não é o valor gravado
    expect(ehNacional({ compra: estranho("nacional ") })).toBe(false);
    expect(ehNacional({ compra: estranho("") })).toBe(false);
  });

  it("sem processo (null/undefined) não quebra e é Importação", () => {
    expect(ehNacional(null)).toBe(false);
    expect(ehNacional(undefined)).toBe(false);
  });
});

describe("envioEfetivo", () => {
  it("Importação devolve o Envio como veio (inclusive vazio, null e o legado 'Courier')", () => {
    for (const modal of [...MODAIS_ENVIO, "Courier", "", null, undefined]) {
      expect(envioEfetivo({ compra: "importacao", modalEnvio: modal })).toBe(modal);
      expect(envioEfetivo({ modalEnvio: modal })).toBe(modal); // sem compra = Importação
    }
  });

  it("Nacional devolve undefined (sem Envio), mesmo com Air Cargo, Courier Formal ou Courier Simples gravado", () => {
    for (const modal of ["Air Cargo", "Courier Formal", "Courier Simples", "Courier", ""]) {
      expect(envioEfetivo({ compra: "nacional", modalEnvio: modal })).toBeUndefined();
    }
    expect(envioEfetivo({ compra: "nacional" })).toBeUndefined();
  });

  it("o Nacional com Envio herdado se comporta como 'sem Envio' nas regras que já existem", () => {
    const semEnvio = envioEfetivo({ modalEnvio: undefined });
    for (const modal of ["Air Cargo", "Courier Formal", "Courier Simples"]) {
      const efetivo = envioEfetivo({ compra: "nacional", modalEnvio: modal });
      expect(precisaDespachanteTransportadora(efetivo)).toBe(precisaDespachanteTransportadora(semEnvio));
      expect(controleDirDoModal(efetivo)).toBe(controleDirDoModal(semEnvio));
    }
    // Sem Envio: mostra Despachante/Transportadora e não tem DIR.
    expect(precisaDespachanteTransportadora(semEnvio)).toBe(true);
    expect(controleDirDoModal(semEnvio)).toBeNull();
  });
});

describe("STATUS_NACIONAL", () => {
  it("são só 2, nesta ordem: Em andamento (elaboracao_fornecedores) e Entregue", () => {
    expect(STATUS_NACIONAL).toEqual([
      { valor: "elaboracao_fornecedores", rotulo: "Em andamento" },
      { valor: "entregue", rotulo: "Entregue" },
    ]);
  });
});

describe("statusEfetivo", () => {
  it("Nacional: entregue continua entregue", () => {
    expect(statusEfetivo("entregue", "nacional")).toBe("entregue");
  });

  it("Nacional: os status de importação e os legados viram Em andamento (elaboracao_fornecedores)", () => {
    for (const status of NAO_ENTREGUES_NO_NACIONAL) {
      expect(statusEfetivo(status, "nacional"), status).toBe("elaboracao_fornecedores");
    }
    expect(statusEfetivo("elaboracao_fornecedores", "nacional")).toBe("elaboracao_fornecedores");
    expect(statusEfetivo("qualquer coisa", "nacional")).toBe("elaboracao_fornecedores");
  });

  it("Importação (e compra ausente, null ou estranha) nunca muda o status, nem o legado", () => {
    for (const compra of ["importacao", undefined, null, estranho("Nacional")] as const) {
      for (const status of [...STATUS_PROCESSO_ORDER, ...LEGADOS, "qualquer coisa"]) {
        expect(statusEfetivo(status, compra), `${String(compra)} / ${status}`).toBe(status);
      }
    }
  });
});

describe("rotuloStatus", () => {
  it("Nacional: 'Entregue' para entregue e 'Em andamento' para todo o resto", () => {
    expect(rotuloStatus("entregue", "nacional")).toBe("Entregue");
    for (const status of [...NAO_ENTREGUES_NO_NACIONAL, "elaboracao_fornecedores"]) {
      expect(rotuloStatus(status, "nacional"), status).toBe("Em andamento");
    }
  });

  it("Importação: os rótulos de sempre (Na origem, Em trânsito, Desembaraço, Liberado, Entregue)", () => {
    for (const status of STATUS_PROCESSO_ORDER) {
      expect(rotuloStatus(status, "importacao")).toBe(STATUS_PROCESSO_LABELS[status]);
      expect(rotuloStatus(status, undefined)).toBe(STATUS_PROCESSO_LABELS[status]);
    }
    expect(rotuloStatus("elaboracao_fornecedores", "importacao")).toBe("Na origem");
  });

  it("Importação: o legado aparece como o equivalente, igual ao badge da Lista", () => {
    expect(rotuloStatus("aguardando_inicio", "importacao")).toBe("Na origem");
    expect(rotuloStatus("liberado_parcial", "importacao")).toBe("Desembaraço");
    expect(rotuloStatus("outro", null)).toBe("Desembaraço");
  });
});

describe("datasDoNacional", () => {
  it("as 3 datas, nesta ordem: Data da compra, Previsão de entrega, Data de entrega", () => {
    expect(datasDoNacional()).toEqual([
      { id: "pf-data-po", campo: "dataCompraPO", rotulo: "Data da compra" },
      { id: "pf-previsao", campo: "previsaoEntrega", rotulo: "Previsão de entrega" },
      { id: "pf-data-entrega", campo: "dataEntrega", rotulo: "Data de entrega" },
    ]);
  });

  it("cada id é um campo que existe no ProcessoFormDatas.vue, ligado à mesma chave de datas", () => {
    // Guarda de divergência: se o componente renomear um id ou trocar a chave, este teste avisa.
    const fonte = readFileSync(join(process.cwd(), "app", "components", "processos", "ProcessoFormDatas.vue"), "utf-8");
    for (const data of datasDoNacional()) {
      expect(fonte, data.id).toContain(`id: "${data.id}", campo: "${data.campo}"`);
    }
  });

  it("cada chamada devolve uma lista nova (quem a altera não estraga a próxima)", () => {
    const primeira = datasDoNacional();
    primeira.reverse();
    expect(datasDoNacional().map((d) => d.id)).toEqual(["pf-data-po", "pf-previsao", "pf-data-entrega"]);
  });
});
