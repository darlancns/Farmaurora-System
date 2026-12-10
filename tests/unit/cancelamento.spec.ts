import { describe, expect, it } from "vitest";
import type { Processo, StatusProcesso, StatusProcessoLegado, TipoCompraProcesso } from "#shared/types/processo";
import { STATUS_PROCESSO_LABELS, STATUS_PROCESSO_ORDER } from "#shared/constants/processos";
import { dataDaAtualizacaoStatus } from "#shared/utils/moverStatus";
import {
  CANCELAMENTO_MOTIVO_MAX,
  ehCancelado,
  erroPodeCancelar,
  erroPodeReativar,
  normalizarMotivoCancelamento,
  statusAoReativar,
  textoCancelamento,
  textoReativacao,
} from "#shared/utils/cancelamento";

// Regras puras do cancelamento (shared/utils/cancelamento.ts). Datas: instantes FIXOS em UTC, convertidos para Brasília pela própria
// função (America/Sao_Paulo, UTC-3 o ano todo); o resultado não pode depender do fuso da máquina (rodar com TZ=UTC,
// TZ=America/Sao_Paulo e TZ=Pacific/Honolulu).

function proc(extra: Partial<Processo> = {}): Processo {
  return {
    id: "p1",
    paciente: "Paciente Teste",
    numeroRemessa: 1,
    pasta: "2026 - 1",
    empresa: "FARMAURORA",
    consultor: "Dani",
    medicamentos: [],
    status: "desembaraco",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-10-14T00:00:00.000Z",
    updatedAt: "2026-10-14T00:00:00.000Z",
    ...extra,
  };
}
const cancelado = (extra: Partial<Processo> = {}): Processo => proc({ cancelamento: { em: "2026-12-10T15:00:00.000Z" }, ...extra });

describe("ehCancelado", () => {
  it("só com cancelamento.em preenchido", () => {
    expect(ehCancelado(cancelado())).toBe(true);
    expect(ehCancelado(proc())).toBe(false);
    expect(ehCancelado(null)).toBe(false);
    expect(ehCancelado(undefined)).toBe(false);
  });

  it("em ausente, vazio ou só espaços não conta; motivo e por sozinhos nunca cancelam", () => {
    expect(ehCancelado({ cancelamento: {} })).toBe(false);
    expect(ehCancelado({ cancelamento: { em: "" } })).toBe(false);
    expect(ehCancelado({ cancelamento: { em: "   " } })).toBe(false);
    expect(ehCancelado({ cancelamento: { em: null } })).toBe(false);
    expect(ehCancelado({ cancelamento: null })).toBe(false);
    const soMotivo = { cancelamento: { motivo: "x", por: "y" } } as unknown as Pick<Processo, "cancelamento">;
    expect(ehCancelado(soMotivo)).toBe(false);
  });

  it("não olha o status: nenhum status (nem um inventado 'cancelado') faz o processo cancelado", () => {
    for (const s of [...STATUS_PROCESSO_ORDER, "aguardando_inicio", "outro", "cancelado"] as string[]) {
      expect(ehCancelado(proc({ status: s as StatusProcesso })), s).toBe(false);
    }
  });
});

describe("normalizarMotivoCancelamento", () => {
  const motivo = (entrada: unknown) => {
    const r = normalizarMotivoCancelamento(entrada);
    return r.ok ? r.motivo : `ERRO: ${r.erro}`;
  };

  it("vazio, só espaços/quebras, null e undefined = sem motivo (permitido)", () => {
    for (const vazio of ["", " ", "   ", "\n", " \t\n\r ", " ", " ", undefined, null]) {
      expect(normalizarMotivoCancelamento(vazio), JSON.stringify(vazio)).toEqual({ ok: true, motivo: null });
    }
  });

  it("tira os espaços das pontas", () => {
    expect(motivo("  Paciente desistiu  ")).toBe("Paciente desistiu");
  });

  it("qualquer sequência de espaços, tabs e quebras de linha vira UM espaço (inclusive no meio)", () => {
    expect(motivo("Paciente\ndesistiu")).toBe("Paciente desistiu");
    expect(motivo("Paciente\r\n\r\ndesistiu")).toBe("Paciente desistiu");
    expect(motivo("a   b\t\tc \n d")).toBe("a b c d");
    expect(motivo("a  b")).toBe("a b"); // espaço não separável
    expect(motivo("linha1 linha2")).toBe("linha1 linha2");
    expect(motivo("\n\n  texto  \n\n")).toBe("texto");
  });

  it("não-texto é erro (número, booleano, objeto, lista), mesmo o 0 e o false", () => {
    for (const ruim of [0, 1, 123, true, false, {}, [], ["x"], { motivo: "x" }]) {
      const r = normalizarMotivoCancelamento(ruim);
      expect(r, JSON.stringify(ruim)).toEqual({ ok: false, erro: "O motivo deve ser um texto." });
    }
  });

  it("limite: 300 caracteres passam; 301 não, com a mensagem do pedido", () => {
    expect(CANCELAMENTO_MOTIVO_MAX).toBe(300);
    expect(motivo("a".repeat(300))).toBe("a".repeat(300));
    expect(normalizarMotivoCancelamento("a".repeat(301))).toEqual({ ok: false, erro: "O motivo deve ter no máximo 300 caracteres." });
    expect(normalizarMotivoCancelamento("a".repeat(5000))).toEqual({ ok: false, erro: "O motivo deve ter no máximo 300 caracteres." });
  });

  it("o limite vale DEPOIS de normalizar: espaços das pontas e repetidos não contam", () => {
    expect(motivo(`  ${"a".repeat(300)}  `)).toBe("a".repeat(300));
    // 303 caracteres antes de normalizar, 300 depois (298 + 1 espaço + 1): passa. Com mais um caractere (301), não.
    expect(motivo(`${"a".repeat(298)}\n\n\n\nb`)).toBe(`${"a".repeat(298)} b`);
    expect(normalizarMotivoCancelamento(`${"a".repeat(299)}\n\n\n\nb`).ok).toBe(false);
  });

  it("o limite conta CARACTERES como o Postgres (char_length): emoji vale 1, acento vale 1", () => {
    expect(motivo("é".repeat(300))).toBe("é".repeat(300));
    expect(motivo("😀".repeat(300))).toBe("😀".repeat(300)); // 600 unidades de UTF-16, 300 caracteres
    expect(normalizarMotivoCancelamento("😀".repeat(301)).ok).toBe(false);
  });

  it("acentos e emoji são guardados como estão", () => {
    expect(motivo("  Não há contato — paciente faleceu 🙏  ")).toBe("Não há contato — paciente faleceu 🙏");
  });

  it("não interpreta nada: <script>, aspas e crases ficam como texto", () => {
    expect(motivo("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
    expect(motivo(`"; drop table follow_up; --`)).toBe(`"; drop table follow_up; --`);
    expect(motivo("${1+1} `x`")).toBe("${1+1} `x`");
  });

  it("caracteres que o Postgres recusa (NUL, controles, metade de emoji) não chegam ao banco", () => {
    expect(motivo("a\u0000b")).toBe("ab");
    expect(motivo("a \u0000 b")).toBe("a b"); // o controle some sem deixar espaço duplo
    expect(motivo("a\u0007b\u007fc")).toBe("abc");
    expect(motivo("só\u0000")).toBe("só");
    expect(motivo("\u0000")).toBeNull();
    expect(motivo("a\uD83Db")).toBe("a�b"); // surrogate solto
    expect(motivo("a\uDE00b")).toBe("a�b");
    expect(motivo("ok 😀 ok")).toBe("ok 😀 ok"); // o par inteiro é preservado
  });

  it("o resultado nunca tem espaço nas pontas, sequência de espaços nem quebra de linha", () => {
    const entradas = ["  a ", "a\n\nb", "\t\ta  b\r\n", "x".repeat(10) + "\n" + "y".repeat(10)];
    for (const e of entradas) {
      const r = normalizarMotivoCancelamento(e);
      expect(r.ok).toBe(true);
      const m = r.ok ? (r.motivo as string) : "";
      expect(m).toBe(m.trim());
      expect(m).not.toMatch(/\s{2,}|[\r\n\t]/);
    }
  });

  it("é idempotente", () => {
    const uma = normalizarMotivoCancelamento("  a \n\n b\u0000  ");
    expect(uma.ok && normalizarMotivoCancelamento(uma.motivo)).toEqual(uma);
  });
});

describe("textoCancelamento / textoReativacao", () => {
  // 15:00 UTC = 12:00 em Brasília: mesmo dia nos dois fusos.
  const meioDia = new Date("2026-12-10T15:00:00.000Z");

  it("sem motivo: só 'Processo cancelado em DD/MM.'", () => {
    expect(textoCancelamento(meioDia)).toBe("Processo cancelado em 10/12.");
    expect(textoCancelamento(meioDia, null)).toBe("Processo cancelado em 10/12.");
    expect(textoCancelamento(meioDia, undefined)).toBe("Processo cancelado em 10/12.");
    expect(textoCancelamento(meioDia, "")).toBe("Processo cancelado em 10/12.");
    expect(textoCancelamento(meioDia, "   ")).toBe("Processo cancelado em 10/12.");
  });

  it("com motivo: acrescenta ' Motivo: <motivo>' (um espaço antes do 'Motivo:', nada depois)", () => {
    expect(textoCancelamento(meioDia, "Paciente desistiu")).toBe("Processo cancelado em 10/12. Motivo: Paciente desistiu");
    expect(textoCancelamento(meioDia, "Paciente desistiu.")).toBe("Processo cancelado em 10/12. Motivo: Paciente desistiu.");
  });

  it("não leva nome de ninguém (nem o de quem cancelou) e o motivo longo cabe no limite de uma atualização", () => {
    const texto = textoCancelamento(meioDia, "a".repeat(300));
    expect(texto.length).toBeLessThanOrEqual(2000); // LIMITE_ATUALIZACAO_TEXTO
    expect(texto).toBe(`Processo cancelado em 10/12. Motivo: ${"a".repeat(300)}`);
  });

  it("reativação: 'Processo reativado em DD/MM.'", () => {
    expect(textoReativacao(meioDia)).toBe("Processo reativado em 10/12.");
  });

  it("o DD/MM é o de BRASÍLIA, não o de UTC: 23h30 de 10/12 em Brasília já é 11/12 em UTC", () => {
    const tardeNaNoite = new Date("2026-12-11T02:30:00.000Z"); // 10/12 23:30 BRT
    expect(textoCancelamento(tardeNaNoite)).toBe("Processo cancelado em 10/12.");
    expect(textoReativacao(tardeNaNoite)).toBe("Processo reativado em 10/12.");
  });

  it("virada do dia em Brasília: 00:00 BRT é o dia novo; 23:59:59 BRT ainda é o anterior", () => {
    expect(textoCancelamento(new Date("2026-12-10T03:00:00.000Z"))).toBe("Processo cancelado em 10/12."); // 10/12 00:00 BRT
    expect(textoCancelamento(new Date("2026-12-10T02:59:59.999Z"))).toBe("Processo cancelado em 09/12."); // 09/12 23:59:59 BRT
    expect(textoReativacao(new Date("2026-12-10T02:59:59.999Z"))).toBe("Processo reativado em 09/12.");
  });

  it("01/01 e 31/12: a virada do ano também é a de Brasília", () => {
    expect(textoCancelamento(new Date("2027-01-01T02:59:59.000Z"))).toBe("Processo cancelado em 31/12."); // 31/12/2026 23:59 BRT
    expect(textoCancelamento(new Date("2027-01-01T03:00:00.000Z"))).toBe("Processo cancelado em 01/01."); // 01/01/2027 00:00 BRT
    expect(textoReativacao(new Date("2026-12-31T23:00:00.000Z"))).toBe("Processo reativado em 31/12."); // 20:00 BRT
    expect(textoReativacao(new Date("2026-01-01T12:00:00.000Z"))).toBe("Processo reativado em 01/01.");
  });

  it("usa o mesmo DD/MM do campo `data` da atualização de status (dataDaAtualizacaoStatus): os dois nunca divergem", () => {
    for (const iso of ["2026-12-11T02:30:00.000Z", "2026-12-10T03:00:00.000Z", "2027-01-01T02:59:59.000Z", "2026-03-01T02:59:59.000Z"]) {
      const agora = new Date(iso);
      expect(textoCancelamento(agora)).toBe(`Processo cancelado em ${dataDaAtualizacaoStatus(agora)}.`);
      expect(textoReativacao(agora)).toBe(`Processo reativado em ${dataDaAtualizacaoStatus(agora)}.`);
    }
  });
});

describe("erroPodeCancelar", () => {
  const LEGADOS: StatusProcessoLegado[] = ["aguardando_inicio", "liberado_parcial", "outro"];

  it("os 4 status que não são Entregue podem (Importação)", () => {
    for (const s of STATUS_PROCESSO_ORDER.filter((x) => x !== "entregue")) {
      expect(erroPodeCancelar(proc({ status: s, compra: "importacao" })), s).toBeNull();
    }
  });

  it("os 3 legados podem (são lidos como Na origem ou Desembaraço), Importação e Nacional", () => {
    for (const compra of ["importacao", "nacional"] as TipoCompraProcesso[]) {
      for (const s of LEGADOS) {
        expect(erroPodeCancelar(proc({ status: s as unknown as StatusProcesso, compra })), `${compra}/${s}`).toBeNull();
      }
    }
  });

  it("Entregue não pode, na Importação e no Nacional, e a compra ausente vale Importação", () => {
    const msg = "Processo entregue não pode ser cancelado.";
    expect(erroPodeCancelar(proc({ status: "entregue", compra: "importacao" }))).toBe(msg);
    expect(erroPodeCancelar(proc({ status: "entregue", compra: "nacional" }))).toBe(msg);
    expect(erroPodeCancelar(proc({ status: "entregue" }))).toBe(msg);
  });

  it("Nacional que não é Entregue pode (qualquer status guardado de quando era Importação)", () => {
    for (const s of ["elaboracao_fornecedores", "em_transito", "desembaraco", "liberado"] as StatusProcesso[]) {
      expect(erroPodeCancelar(proc({ status: s, compra: "nacional" })), s).toBeNull();
    }
  });

  it("já cancelado não pode, em qualquer status, e a mensagem é a de 'já cancelado' mesmo se for Entregue", () => {
    const msg = "Este processo já está cancelado.";
    for (const compra of ["importacao", "nacional"] as TipoCompraProcesso[]) {
      expect(erroPodeCancelar(cancelado({ status: "desembaraco", compra }))).toBe(msg);
    }
    expect(erroPodeCancelar(cancelado({ status: "entregue" }))).toBe(msg);
    expect(erroPodeCancelar(cancelado({ status: "outro" as unknown as StatusProcesso }))).toBe(msg);
  });

  it("cancelamento sem `em` não conta como cancelado (pode cancelar)", () => {
    expect(erroPodeCancelar(proc({ cancelamento: { em: "" } }))).toBeNull();
  });
});

describe("erroPodeReativar", () => {
  it("só quem está cancelado", () => {
    expect(erroPodeReativar(cancelado())).toBeNull();
    expect(erroPodeReativar(proc())).toBe("Este processo não está cancelado.");
    expect(erroPodeReativar(proc({ status: "entregue" }))).toBe("Este processo não está cancelado.");
    expect(erroPodeReativar(proc({ compra: "nacional" }))).toBe("Este processo não está cancelado.");
    expect(erroPodeReativar(proc({ cancelamento: { em: "  " } }))).toBe("Este processo não está cancelado.");
  });

  it("vale para Importação e Nacional e para qualquer status guardado", () => {
    for (const compra of ["importacao", "nacional"] as TipoCompraProcesso[]) {
      for (const s of [...STATUS_PROCESSO_ORDER, "outro"] as string[]) {
        expect(erroPodeReativar(cancelado({ status: s as StatusProcesso, compra })), `${compra}/${s}`).toBeNull();
      }
    }
  });
});

describe("statusAoReativar", () => {
  it("cada um dos 5 status volta ao seu (Importação), com o rótulo da tela", () => {
    for (const s of STATUS_PROCESSO_ORDER) {
      expect(statusAoReativar(cancelado({ status: s, compra: "importacao" })), s).toEqual({ status: s, rotulo: STATUS_PROCESSO_LABELS[s] });
    }
    expect(statusAoReativar(cancelado({ status: "desembaraco" })).rotulo).toBe("Desembaraço");
    expect(statusAoReativar(cancelado({ status: "elaboracao_fornecedores" })).rotulo).toBe("Na origem");
  });

  it("compra ausente vale Importação", () => {
    expect(statusAoReativar({ status: "liberado" })).toEqual({ status: "liberado", rotulo: "Liberado" });
  });

  it("cada legado volta ao equivalente que a tela mostra", () => {
    const de = (s: StatusProcessoLegado) => statusAoReativar(cancelado({ status: s as unknown as StatusProcesso }));
    expect(de("aguardando_inicio")).toEqual({ status: "elaboracao_fornecedores", rotulo: "Na origem" });
    expect(de("liberado_parcial")).toEqual({ status: "desembaraco", rotulo: "Desembaraço" });
    expect(de("outro")).toEqual({ status: "desembaraco", rotulo: "Desembaraço" });
  });

  it("valor desconhecido cai em Na origem, como o resto do app (nada quebra)", () => {
    expect(statusAoReativar({ status: "qualquer" as unknown as StatusProcesso })).toEqual({
      status: "elaboracao_fornecedores",
      rotulo: "Na origem",
    });
  });

  it("Nacional com status de Importação guardado mostra 'Em andamento' (o status efetivo)", () => {
    for (const s of ["em_transito", "desembaraco", "liberado", "elaboracao_fornecedores"] as StatusProcesso[]) {
      expect(statusAoReativar(cancelado({ status: s, compra: "nacional" })), s).toEqual({
        status: "elaboracao_fornecedores",
        rotulo: "Em andamento",
      });
    }
  });

  it("Nacional com legado guardado também mostra 'Em andamento'", () => {
    for (const s of ["aguardando_inicio", "liberado_parcial", "outro"]) {
      expect(statusAoReativar(cancelado({ status: s as unknown as StatusProcesso, compra: "nacional" })).rotulo, s).toBe("Em andamento");
    }
  });

  it("Nacional Entregue mostraria 'Entregue' (nem poderia ser cancelado, mas a leitura é a de sempre)", () => {
    expect(statusAoReativar(proc({ status: "entregue", compra: "nacional" }))).toEqual({ status: "entregue", rotulo: "Entregue" });
  });

  it("não escreve nada no processo recebido", () => {
    const p = cancelado({ status: "desembaraco", compra: "nacional" });
    const antes = JSON.stringify(p);
    statusAoReativar(p);
    expect(JSON.stringify(p)).toBe(antes);
  });
});
