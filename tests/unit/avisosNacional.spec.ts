import { describe, expect, it } from "vitest";
import type { Processo } from "../../shared/types/processo";
import { calcularNotificacoesFornecedor, prazoDoFornecedorNoCadastro } from "../../app/utils/prazoFornecedor";
import { calcularNotificacoesMandado, calcularNotificacoesMandadoDoUsuario } from "../../app/utils/prazoMandado";
import { avisoChegadaDevido } from "../../shared/utils/avisoChegada";
import { avisoPrazoAnvisaDevido } from "../../shared/utils/avisoPrazoAnvisa";
import { calcularAvisosChegada } from "../../app/utils/avisosChegada";
import { calcularAvisosPrazoAnvisa } from "../../app/utils/avisosPrazoAnvisa";
import { FORNECEDORES_FIXTURE } from "./helpers/cadastrosFollowUpFixtures";

// Compra Nacional (Etapa 3): os QUATRO avisos do sino nunca existem para um processo Nacional, decidido DENTRO de cada
// função pura (o sino, o contador e o servidor usam as mesmas). Para cada aviso, um par de controle: o processo de
// Importação que gera o aviso hoje, e o MESMO processo como Nacional, que não gera. Valores de Importação herdados
// (Registro do LPCO, Chegada ao Brasil, Prazo ANVISA, Embarque) ficam no Nacional de propósito: estão no banco, mas não
// podem gerar aviso. Hoje: segunda 23/11/2026, 14h em Brasília (UTC-3) — o dia civil não depende do fuso da máquina.

const AGORA = new Date("2026-11-23T14:00:00-03:00");

function proc(id: string, extra: Partial<Processo> = {}): Processo {
  return {
    id,
    paciente: `Paciente TESTE ${id}`,
    numeroRemessa: 1,
    pasta: `2026 - ${id}`,
    empresa: "FARMAURORA",
    consultor: "Dani",
    responsavelOperacional: "Bruno",
    medicamentos: [],
    status: "elaboracao_fornecedores",
    datas: {},
    pendencias: [],
    atualizacoes: [],
    createdAt: "2026-11-01T12:00:00.000Z",
    updatedAt: "v1",
    ...extra,
  };
}
const nacional = (p: Processo): Processo => ({ ...p, id: `${p.id}-nac`, compra: "nacional" });
const importacao = (p: Processo): Processo => ({ ...p, id: `${p.id}-imp`, compra: "importacao" });

const ADMIN = { role: "administrador" as const, nome: "Cris" };
const BRUNO = { role: "operacional" as const, nome: "Bruno" };

// ── 1. Prazo do fornecedor ─────────────────────────────────────────────────────────────────────────────
// Hoje gera: status "Na origem" (elaboracao_fornecedores), fornecedor com prazo (Poros - Turquia: 3 dias), Data da compra
// há 3 dias ou mais (10/11/2026 = 13 dias), sem Abertura de thread, sem Embarque futuro e sem "resolvido".
describe("aviso de prazo do fornecedor", () => {
  const base = proc("forn", { fornecedor: "Poros - Turquia", datas: { dataCompraPO: "10/11/2026" } });
  const ids = (ps: Processo[], cadastro?: typeof FORNECEDORES_FIXTURE | null) =>
    calcularNotificacoesFornecedor(ps, AGORA, cadastro).map((n) => n.processoId);

  it("Importação (sem o campo compra, marcada ou não) continua gerando, com o Cadastro e com a tabela de reserva", () => {
    expect(ids([base], FORNECEDORES_FIXTURE)).toEqual(["forn"]);
    expect(ids([base])).toEqual(["forn"]);
    expect(ids([importacao(base)], FORNECEDORES_FIXTURE)).toEqual(["forn-imp"]);
  });

  it("o MESMO processo como Nacional não gera (com o Cadastro e com a tabela de reserva)", () => {
    expect(ids([nacional(base)], FORNECEDORES_FIXTURE)).toEqual([]);
    expect(ids([nacional(base)])).toEqual([]);
    expect(ids([nacional(base)], null)).toEqual([]);
  });

  it("Nacional com fornecedor do Cadastro de prazo curto (Pharyx, Beldimed, Speciality) e compra antiga: nada", () => {
    const ps = ["Pharyx - China", "Beldimed - Bélgica", "Speciality - Índia"].map((f, i) =>
      nacional(proc(`n${i}`, { fornecedor: f, datas: { dataCompraPO: "01/10/2026" } })),
    );
    expect(ids(ps, FORNECEDORES_FIXTURE)).toEqual([]);
    // ...e o prazo do Cadastro em si não muda (é o processo que não alerta, não o fornecedor).
    expect(prazoDoFornecedorNoCadastro("Pharyx - China", FORNECEDORES_FIXTURE)).toBe(10);
  });

  it("Nacional com Embarque já passado (dado herdado da Importação, que não suprimiria): nada", () => {
    const comEmbarque = proc("emb", { fornecedor: "Poros - Turquia", datas: { dataCompraPO: "10/11/2026", dataEmbarque: "15/11/2026" } });
    expect(ids([comEmbarque], FORNECEDORES_FIXTURE)).toEqual(["emb"]);
    expect(ids([nacional(comEmbarque)], FORNECEDORES_FIXTURE)).toEqual([]);
  });

  it("fornecedor 'Nacional' numa Importação: continua sem aviso, como já era", () => {
    expect(ids([proc("fn", { fornecedor: "Nacional", datas: { dataCompraPO: "10/11/2026" } })], FORNECEDORES_FIXTURE)).toEqual([]);
  });

  it("numa lista misturada, só a Importação aparece", () => {
    expect(ids([nacional(base), base, importacao(base)], FORNECEDORES_FIXTURE).sort()).toEqual(["forn", "forn-imp"]);
  });
});

// ── 2. Mandado de Segurança ────────────────────────────────────────────────────────────────────────────
// Hoje gera: status Desembaraço, Registro do LPCO com data há 7 dias ou mais (01/11/2026 = 22 dias), sem "MS Anexado em"
// e sem "resolvido". Quem vê: administrador todos; operacional os seus (primeiro nome = Responsável).
describe("aviso de Mandado de Segurança", () => {
  const base = proc("ms", { status: "desembaraco", datas: { registroLpco: "01/11/2026" } });
  const ids = (ps: Processo[]) => calcularNotificacoesMandado(ps, AGORA).map((n) => n.processoId);

  it("Importação continua gerando (e o administrador e o operacional responsável a veem)", () => {
    expect(ids([base])).toEqual(["ms"]);
    expect(ids([importacao(base)])).toEqual(["ms-imp"]);
    expect(calcularNotificacoesMandadoDoUsuario([base], ADMIN, AGORA).map((n) => n.processoId)).toEqual(["ms"]);
    expect(calcularNotificacoesMandadoDoUsuario([base], BRUNO, AGORA).map((n) => n.processoId)).toEqual(["ms"]);
  });

  it("o MESMO processo como Nacional (com o Registro do LPCO herdado) não gera, para ninguém", () => {
    expect(ids([nacional(base)])).toEqual([]);
    expect(calcularNotificacoesMandadoDoUsuario([nacional(base)], ADMIN, AGORA)).toEqual([]);
    expect(calcularNotificacoesMandadoDoUsuario([nacional(base)], BRUNO, AGORA)).toEqual([]);
  });

  it("Nacional com LPCO de texto livre ('15/10; aguardando análise') e qualquer status: nada", () => {
    const livre = proc("ms2", { status: "desembaraco", datas: { registroLpco: "15/10; aguardando análise" } });
    expect(ids([livre])).toEqual(["ms2"]);
    for (const status of ["desembaraco", "elaboracao_fornecedores", "em_transito", "liberado"] as const) {
      expect(ids([nacional({ ...livre, status })]), status).toEqual([]);
    }
  });
});

// ── 3. "Chegou?" ───────────────────────────────────────────────────────────────────────────────────────
// Hoje gera: status Em trânsito e Chegada ao Brasil com data de ontem ou antes (20/11/2026), ou de HOJE a partir das 13h de
// Brasília. Quem vê: o operacional responsável (responde) e o administrador (só "visto").
describe("aviso 'Chegou?'", () => {
  const base = proc("cheg", { status: "em_transito", datas: { dataChegadaBrasil: "20/11/2026" } });

  it("Importação continua gerando (data vencida e data de hoje depois das 13h)", () => {
    expect(avisoChegadaDevido(base, AGORA).devido).toBe(true);
    expect(avisoChegadaDevido(importacao(base), AGORA).devido).toBe(true);
    expect(avisoChegadaDevido({ ...base, datas: { dataChegadaBrasil: "23/11/2026" } }, AGORA).devido).toBe(true);
  });

  it("o MESMO processo como Nacional (status e Chegada ao Brasil herdados) não gera", () => {
    expect(avisoChegadaDevido(nacional(base), AGORA).devido).toBe(false);
    expect(avisoChegadaDevido({ ...nacional(base), datas: { dataChegadaBrasil: "23/11/2026" } }, AGORA).devido).toBe(false);
    expect(avisoChegadaDevido({ ...nacional(base), datas: { dataChegadaBrasil: "01/01/2026" } }, AGORA).devido).toBe(false);
  });

  it("no sino: o operacional responsável e o administrador veem só a Importação", () => {
    const ps = [base, nacional(base)];
    expect(calcularAvisosChegada(ps, BRUNO, AGORA).map((a) => a.processoId)).toEqual(["cheg"]);
    expect(calcularAvisosChegada(ps, ADMIN, AGORA).map((a) => a.processoId)).toEqual(["cheg"]);
  });
});

// ── 4. Prazo da ANVISA ─────────────────────────────────────────────────────────────────────────────────
// Hoje gera: Prazo ANVISA preenchido (AAAA-MM-DD) e hoje é o primeiro dia útil DEPOIS do prazo ou mais tarde (prazo
// quinta 19/11/2026; 20/11 é feriado; aviso a partir de segunda 23/11), status diferente de Entregue e sem ciência
// para este prazo. Quem vê: administrador todos; operacional os seus.
describe("aviso do prazo da ANVISA", () => {
  const base = proc("anv", { status: "desembaraco", datas: { prazoAnvisa: "2026-11-19" } });

  it("Importação continua gerando (Desembaraço e Liberado)", () => {
    expect(avisoPrazoAnvisaDevido(base, AGORA).devido).toBe(true);
    expect(avisoPrazoAnvisaDevido({ ...importacao(base), status: "liberado" }, AGORA).devido).toBe(true);
  });

  it("o MESMO processo como Nacional (Prazo ANVISA herdado) não gera, em nenhum status", () => {
    for (const status of ["desembaraco", "liberado", "elaboracao_fornecedores", "em_transito"] as const) {
      expect(avisoPrazoAnvisaDevido({ ...nacional(base), status }, AGORA).devido, status).toBe(false);
    }
  });

  it("no sino: administrador e operacional responsável veem só a Importação", () => {
    const ps = [base, nacional(base)];
    expect(calcularAvisosPrazoAnvisa(ps, ADMIN, AGORA).map((a) => a.processoId)).toEqual(["anv"]);
    expect(calcularAvisosPrazoAnvisa(ps, BRUNO, AGORA).map((a) => a.processoId)).toEqual(["anv"]);
  });
});

// ── Todos juntos ───────────────────────────────────────────────────────────────────────────────────────
describe("um Nacional com TODOS os dados de Importação herdados", () => {
  it("nenhum dos quatro avisos; a Importação idêntica gera os quatro", () => {
    const tudo = (status: Processo["status"]) =>
      proc("tudo", {
        status,
        fornecedor: "Poros - Turquia",
        datas: { dataCompraPO: "10/11/2026", registroLpco: "01/11/2026", dataChegadaBrasil: "20/11/2026", prazoAnvisa: "2026-11-19" },
      });
    const avisos = (p: Processo) => ({
      fornecedor: calcularNotificacoesFornecedor([p], AGORA, FORNECEDORES_FIXTURE).length,
      mandado: calcularNotificacoesMandado([p], AGORA).length,
      chegada: avisoChegadaDevido(p, AGORA).devido,
      anvisa: avisoPrazoAnvisaDevido(p, AGORA).devido,
    });
    // Cada aviso tem o seu status: na Importação, cada um aparece no status dele.
    expect(avisos(tudo("elaboracao_fornecedores")).fornecedor).toBe(1);
    expect(avisos(tudo("desembaraco")).mandado).toBe(1);
    expect(avisos(tudo("em_transito")).chegada).toBe(true);
    expect(avisos(tudo("desembaraco")).anvisa).toBe(true);
    for (const status of ["elaboracao_fornecedores", "em_transito", "desembaraco", "liberado", "entregue"] as const) {
      expect(avisos(nacional(tudo(status))), status).toEqual({ fornecedor: 0, mandado: 0, chegada: false, anvisa: false });
    }
  });
});
