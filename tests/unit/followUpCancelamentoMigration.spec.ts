import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guarda da migration do cancelamento do Follow-Up (supabase/migrations/20261210175627_follow_up_cancelamento.sql): três colunas
// aditivas que aceitam NULL, sem default, com as duas CHECKs, idempotente e sem apagar nem reescrever nada. Só lê o arquivo: nada é
// executado em banco nenhum.

const bruto = readFileSync(join(process.cwd(), "supabase", "migrations", "20261210175627_follow_up_cancelamento.sql"), "utf-8");
const linhas = bruto.split(/\r?\n/);
// O SQL que roda: sem os comentários (-- até o fim da linha).
const sql = linhas
  .map((linha) => linha.replace(/--.*$/, ""))
  .join("\n")
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim();

describe("migration do cancelamento do Follow-Up", () => {
  it("cria as três colunas só se não existirem, todas NULL (sem NOT NULL e sem default)", () => {
    expect(sql).toContain("alter table public.follow_up add column if not exists cancelado_em timestamptz;");
    expect(sql).toContain("alter table public.follow_up add column if not exists motivo_cancelamento text;");
    expect(sql).toContain("alter table public.follow_up add column if not exists cancelado_por text;");
    expect(sql.match(/add column/g)).toHaveLength(3);
    expect(sql).not.toMatch(/not null default|default /);
    expect(sql).not.toContain("add column if not exists cancelado_em timestamptz not null");
  });

  it("as duas CHECKs só são criadas se ainda não existirem (pg_constraint) e têm a regra exata", () => {
    for (const nome of ["follow_up_cancelamento_coerente", "follow_up_motivo_cancelamento_tamanho"]) {
      expect(sql).toContain(
        `if not exists ( select 1 from pg_constraint where conname = '${nome}' and conrelid = 'public.follow_up'::regclass ) then`,
      );
    }
    expect(sql).toContain(
      "add constraint follow_up_cancelamento_coerente check (cancelado_em is not null or (motivo_cancelamento is null and cancelado_por is null));",
    );
    expect(sql).toContain(
      "add constraint follow_up_motivo_cancelamento_tamanho check (motivo_cancelamento is null or char_length(motivo_cancelamento) <= 300);",
    );
    expect(sql.match(/add constraint/g)).toHaveLength(2);
  });

  it("é só aditiva: não apaga, não reescreve linhas, não mexe em enum nem em outra tabela", () => {
    expect(sql).not.toMatch(/\b(drop|delete|truncate|update|insert|grant|revoke|create|alter type)\b/);
    for (const [, tabela] of sql.matchAll(/alter table (\S+)/g)) expect(tabela).toBe("public.follow_up");
  });

  it("o cabeçalho diz que JÁ FOI APLICADA (versão 20261210175627) e que NÃO se reaplica", () => {
    expect(linhas[0]).toBe("-- JÁ APLICADA MANUALMENTE EM PRODUÇÃO EM 10/12/2026 (versão 20261210175627); NÃO REAPLICAR.");
  });

  it("o script de volta (2 CHECKs e 3 colunas) existe só como comentário, no fim do arquivo", () => {
    const comentarios = linhas.filter((l) => l.startsWith("--"));
    const desfazer = comentarios.filter((l) => /^--\s+alter table public\.follow_up drop /.test(l)).map((l) => l.replace(/^--\s+/, ""));
    expect(desfazer).toEqual([
      "alter table public.follow_up drop constraint if exists follow_up_motivo_cancelamento_tamanho;",
      "alter table public.follow_up drop constraint if exists follow_up_cancelamento_coerente;",
      "alter table public.follow_up drop column if exists cancelado_por;",
      "alter table public.follow_up drop column if exists motivo_cancelamento;",
      "alter table public.follow_up drop column if exists cancelado_em;",
    ]);
    // Nenhum "drop" fora de comentário (já garantido acima) e o bloco do desfazer vem depois de todo o SQL que roda.
    const ultimaLinhaDeSql = linhas.map((l, i) => (l.trim() !== "" && !l.trim().startsWith("--") ? i : -1)).reduce((a, b) => Math.max(a, b));
    const primeiroDrop = linhas.findIndex((l) => /^--\s+alter table public\.follow_up drop /.test(l));
    expect(primeiroDrop).toBeGreaterThan(ultimaLinhaDeSql);
  });
});
