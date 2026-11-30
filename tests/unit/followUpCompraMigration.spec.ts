import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guarda da migration do campo "Compra" do Follow-Up (supabase/migrations/20261130150000_follow_up_compra.sql): uma coluna
// aditiva (text NOT NULL DEFAULT 'importacao') com a CHECK dos dois valores, idempotente e sem apagar nem reescrever nada.
// Só lê o arquivo: nada é executado em banco nenhum.

const bruto = readFileSync(join(process.cwd(), "supabase", "migrations", "20261130150000_follow_up_compra.sql"), "utf-8");
// Sem os comentários (-- até o fim da linha): o que vale é o SQL que roda.
const sql = bruto
  .split(/\r?\n/)
  .map((linha) => linha.replace(/--.*$/, ""))
  .join("\n")
  .toLowerCase()
  .replace(/\s+/g, " ")
  .trim();

describe("migration do campo Compra do Follow-Up", () => {
  it("cria a coluna só se não existir, NOT NULL e com default 'importacao'", () => {
    expect(sql).toContain("alter table public.follow_up add column if not exists compra text not null default 'importacao';");
    expect(sql.match(/add column/g)).toHaveLength(1);
  });

  it("a CHECK follow_up_compra_valores aceita só os dois valores e só é criada se ainda não existir (pg_constraint)", () => {
    expect(sql).toContain(
      "if not exists ( select 1 from pg_constraint where conname = 'follow_up_compra_valores' and conrelid = 'public.follow_up'::regclass ) then",
    );
    expect(sql).toContain("add constraint follow_up_compra_valores check (compra in ('importacao', 'nacional'));");
    expect(sql.match(/add constraint/g)).toHaveLength(1);
  });

  it("é só aditiva: não apaga, não reescreve linhas e não mexe em outra tabela", () => {
    expect(sql).not.toMatch(/\b(drop|delete|truncate|update|insert|grant|revoke|create)\b/);
    for (const [, tabela] of sql.matchAll(/alter table (\S+)/g)) expect(tabela).toBe("public.follow_up");
  });

  it("o cabeçalho manda aplicar à mão e ANTES do código, diz como desfazer e avisa das cargas com jsonb_populate_recordset", () => {
    const linhas = bruto.split(/\r?\n/);
    expect(linhas[0]).toBe(
      "-- A APLICAR MANUALMENTE EM PRODUÇÃO (protocolo de dados: backup, ensaio, autorização da Cris). Aplicar o banco ANTES de publicar o código. Desfazer: drop da constraint e da coluna.",
    );
    const comentarios = linhas.filter((l) => l.startsWith("--")).join("\n");
    expect(comentarios).toContain("alter table public.follow_up drop constraint if exists follow_up_compra_valores;");
    expect(comentarios).toContain("alter table public.follow_up drop column if exists compra;");
    expect(comentarios).toContain("scripts/migration/carga-follow-up*.sql usam jsonb_populate_recordset");
    expect(comentarios).toContain("NULL explícito");
    expect(comentarios).toContain("precisa preencher compra");
  });
});
