import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instrucoes, normalizarSql } from "./helpers/sqlTexto";

// As cargas antigas do Follow-Up apagam processos. Com os documentos (FK em CASCADE), apagariam também o índice deles: cada
// script começa por uma trava que aborta quando há documentos. Só lê os arquivos: nada é executado em banco nenhum.

const RAIZ = process.cwd();
const ler = (caminho: string) => readFileSync(join(RAIZ, caminho), "utf-8");

const CARGAS = [
  {
    nome: "carga-follow-up.sql",
    funcao: "carga_follow_up",
    apaga: "delete from public.follow_up where true;",
  },
  {
    nome: "carga-follow-up-2026-11.sql",
    funcao: "carga_follow_up_2026_11",
    apaga: "delete from public.follow_up where not (pasta = any (c_demo)) and not (id = any (p_preservar));",
  },
] as const;

describe.each(CARGAS)("trava dos documentos em $nome", ({ nome, funcao, apaga }) => {
  const sql = normalizarSql(ler(`scripts/migration/${nome}`));
  const passos = instrucoes(sql);
  const trava = passos[0]!;

  it("é a PRIMEIRA instrução do script, antes de criar a função", () => {
    expect(trava.startsWith("do $trava$")).toBe(true);
    expect(passos[1]!.startsWith(`create or replace function public.${funcao}(`)).toBe(true);
  });

  it("não falha sem a tabela: to_regclass antes, e a leitura só por execute (SQL dinâmico) dentro do if", () => {
    expect(trava).toContain(
      "if to_regclass('public.follow_up_documentos') is not null then " +
        "execute 'select exists (select 1 from public.follow_up_documentos)' into v_ha_documento; " +
        "if v_ha_documento then raise exception",
    );
    // Fora do texto do execute, a tabela não é citada em SQL estático.
    const semTextos = trava.replace(/'[^']*'/g, "''");
    expect(semTextos).not.toContain("follow_up_documentos");
  });

  it("conta QUALQUER registro (inclusive pendente e excluído da tela): sem filtro", () => {
    expect(trava).not.toMatch(/excluido_em|enviado_em|\bwhere\b|\blimit\b/);
  });

  it("aborta com mensagem clara: o arquivo, a tabela e que os documentos precisam ser tratados antes", () => {
    const mensagem = /raise exception '([^']*)';/.exec(trava)![1]!;
    expect(mensagem).toContain(`carga abortada (${nome})`);
    expect(mensagem).toContain("public.follow_up_documentos tem documentos");
    expect(mensagem).toContain("trate os documentos antes de rodar esta carga");
    expect(mensagem).not.toContain("%"); // '%' pediria argumento e viraria outro erro
  });

  it("a trava só lê: não apaga, não grava e não altera nada", () => {
    expect(trava).not.toMatch(/\b(delete|insert|update|truncate|drop|alter|create|grant|revoke)\b/);
  });

  it("o resto do script continua: a função, os 3 revoke, o grant ao service_role e o mesmo delete", () => {
    expect(passos).toHaveLength(6);
    expect(passos.slice(2, 5).every((p) => p.startsWith(`revoke all on function public.${funcao}(`))).toBe(true);
    expect(passos[5]!.startsWith(`grant execute on function public.${funcao}(`)).toBe(true);
    expect(passos[5]!.endsWith("to service_role")).toBe(true);
    expect(sql).toContain(apaga);
    expect(sql.match(/delete from/g)).toHaveLength(1);
  });

  it("o comentário avisa que uma função já criada no banco não passa pela trava", () => {
    expect(ler(`scripts/migration/${nome}`)).toContain(
      "-- A trava roda quando ESTE ARQUIVO é executado. Uma função desta carga que JÁ exista no banco não passa por ela: apague-a.",
    );
  });
});

describe("nada mais apaga processos em massa", () => {
  // Fora: backups/ (arquivos GERADOS, ignorados pelo git) e node_modules.
  function arquivosSql(pasta: string): string[] {
    return readdirSync(join(RAIZ, pasta)).flatMap((nome) => {
      const caminho = `${pasta}/${nome}`;
      if (nome === "backups" || nome === "node_modules") return [];
      if (statSync(join(RAIZ, caminho)).isDirectory()) return arquivosSql(caminho);
      return nome.endsWith(".sql") ? [caminho] : [];
    });
  }
  const APAGA = /\bdelete from (only )?(public\.)?"?follow_up"?(?![_a-z])|\btruncate\b[^;]*\bfollow_up(?![_a-z])|\bdrop table (if exists )?(public\.)?follow_up(?![_a-z])/;

  it("entre os .sql de scripts/ e supabase/, só as duas cargas com trava apagam follow_up", () => {
    const culpados = [...arquivosSql("scripts"), ...arquivosSql("supabase")]
      .filter((c) => APAGA.test(normalizarSql(ler(c))))
      .sort();
    expect(culpados).toEqual(CARGAS.map((c) => `scripts/migration/${c.nome}`).sort());
  });

  it("o gerador copia o .sql INTEIRO da carga de 11/2026, então o arquivo gerado de novo leva a trava antes da chamada", () => {
    const gerador = ler("scripts/migration/gerar-carga-follow-up-2026-11.mjs");
    expect(gerador).toContain('const funcao = readFileSync(join(CRM, "scripts", "migration", "carga-follow-up-2026-11.sql"), "utf-8");');
    const saida = gerador.slice(gerador.indexOf("const sql = `"));
    expect(saida.indexOf("${funcao}")).toBeGreaterThan(-1);
    expect(saida.indexOf("${funcao}")).toBeLessThan(saida.indexOf("select public.carga_follow_up_2026_11("));
  });
});
