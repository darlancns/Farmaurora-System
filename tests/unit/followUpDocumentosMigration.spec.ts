import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instrucoes, normalizarSql } from "./helpers/sqlTexto";

// Guarda da migration dos documentos do processo (tabela follow_up_documentos + bucket privado processos-documentos). Só lê o
// arquivo: nada é executado em banco nenhum.

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");
const ARQUIVO = "20261201155000_follow_up_documentos.sql";
// A migration mais nova que já existia quando esta foi escrita (a moeda da compra).
const ANTERIOR = "20261130214500_compras_moeda.sql";
const TAMANHO_MAXIMO = 25 * 1024 * 1024;

const nomes = readdirSync(MIGRATIONS_DIR);
const bruto = readFileSync(join(MIGRATIONS_DIR, ARQUIVO), "utf-8");
const sql = normalizarSql(bruto);
const passos = instrucoes(sql);
const comentarios = bruto
  .split(/\r?\n/)
  .filter((l) => l.startsWith("--"))
  .join("\n");

/** O conteúdo entre os parênteses do create table, separado nas vírgulas de topo. */
function itensDaTabela(): string[] {
  const criacao = passos[0]!;
  const corpo = criacao.slice(criacao.indexOf("(") + 1, criacao.lastIndexOf(")"));
  const itens: string[] = [];
  let atual = "";
  let nivel = 0;
  for (const ch of corpo) {
    if (ch === "(") nivel++;
    if (ch === ")") nivel--;
    if (ch === "," && nivel === 0) {
      itens.push(atual.trim());
      atual = "";
    } else atual += ch;
  }
  itens.push(atual.trim());
  return itens;
}
const colunas = () => itensDaTabela().filter((i) => !i.startsWith("constraint "));
const constraints = () => itensDaTabela().filter((i) => i.startsWith("constraint "));

describe("migration dos documentos do processo: arquivo e cabeçalho", () => {
  it("vem depois da última migration que existia (a moeda da compra), sem timestamp repetido nem nada no meio", () => {
    expect(nomes).toContain(ARQUIVO);
    expect(nomes).toContain(ANTERIOR);
    expect(ARQUIVO > ANTERIOR).toBe(true);
    expect(nomes.filter((n) => n > ANTERIOR && n < ARQUIVO)).toEqual([]);
    const carimbos = nomes.map((n) => n.slice(0, 14));
    expect(carimbos.filter((c) => c === ARQUIVO.slice(0, 14))).toHaveLength(1);
  });

  it("o cabeçalho diz que JÁ FOI APLICADA em 01/12/2026 e que NÃO se reaplica, com o backup, o ensaio e a conferência", () => {
    const linhas = bruto.split(/\r?\n/);
    expect(linhas[0]).toBe("-- JÁ APLICADA MANUALMENTE EM PRODUÇÃO EM 01/12/2026; NÃO REAPLICAR.");
    // A 2ª linha, exata: o horário da aplicação é o de Brasília.
    expect(linhas[1]).toBe(
      "-- (Aplicada por volta das 16h, horário de Brasília, com o SQL deste arquivo, após conferência, backup em backups.follow_up_bkp_20261201_1605,",
    );
    expect(bruto).not.toMatch(/16h10|16:10/);
    // O cabeçalho num texto só, sem o "--" e as quebras de linha.
    const texto = comentarios.replace(/^--\s?/gm, "").replace(/\s+/g, " ");
    expect(texto).toContain("backup em backups.follow_up_bkp_20261201_1605");
    expect(texto).toContain("ensaio com desfazer e conferência pós-aplicação");
    expect(texto).toContain("tabela vazia, 13 colunas, 6 constraints, RLS ligado sem policies");
    expect(texto).toContain("não há motivo para rodá-lo de novo em produção");
    // O "banco antes do código" fica, agora dito como feito.
    expect(texto).toContain("Por que o banco vem ANTES do código");
    expect(texto).toContain("Essa parte JÁ FOI FEITA (01/12/2026)");
    // Nada sobra do cabeçalho de "ainda por aplicar".
    expect(bruto).not.toMatch(/A APLICAR MANUALMENTE|NÃO o executou|Depois de aplicado, trocar/);
  });

  it("ensina a desfazer: a tabela por SQL; o bucket só se VAZIO, pelo painel ou API, nunca por SQL", () => {
    expect(comentarios).toContain("--      drop table if exists public.follow_up_documentos;");
    expect(comentarios).toContain("o bucket, SÓ se estiver VAZIO, pelo painel");
    expect(comentarios).toContain("Não apagar por SQL");
    expect(comentarios).not.toMatch(/delete\s+from\s+storage\./i);
  });

  it("avisa que o backup do banco não cobre os arquivos e que o plano Free não tem backup diário", () => {
    expect(comentarios).toContain("o backup do banco NÃO cobre os arquivos do Storage");
    expect(comentarios).toMatch(/o plano Free não\s*(\n--\s*)?tem backup diário/);
  });
});

describe("migration dos documentos: o que ela faz, e só isso", () => {
  it("são exatamente 8 instruções, nesta ordem (qualquer drop, alter, trigger, policy ou grant a mais reprova)", () => {
    const comecos = [
      "create table if not exists public.follow_up_documentos (",
      "create index if not exists follow_up_documentos_processo_idx",
      "alter table public.follow_up_documentos enable row level security",
      "revoke all on table public.follow_up_documentos from",
      "grant select, insert, update, delete on table public.follow_up_documentos to",
      "insert into storage.buckets",
      "do $$",
      "notify pgrst,",
    ];
    expect(passos).toHaveLength(comecos.length);
    passos.forEach((p, i) => expect(p.startsWith(comecos[i]!), `instrução ${i + 1}: ${p.slice(0, 90)}`).toBe(true));
  });

  it("as 13 colunas, com tipo, obrigatoriedade e default exatos", () => {
    expect(colunas().map((c) => c.replace(/\s+/g, " "))).toEqual([
      "id uuid not null default gen_random_uuid()",
      "processo_id text not null",
      "nome_original text not null",
      "caminho text not null",
      "tipo_mime text",
      "tamanho bigint not null",
      "enviado_por text not null",
      "enviado_por_nome text not null",
      "criado_em timestamptz not null default now()",
      "enviado_em timestamptz",
      "excluido_em timestamptz",
      "excluido_por text",
      "excluido_por_nome text",
    ]);
  });

  it("quem excluiu é um par (id e nome da conta), os dois opcionais, e o banco não exige que venham juntos", () => {
    const porNome = (nome: string) => colunas().find((c) => c.split(/\s+/)[0] === nome)!.replace(/\s+/g, " ");
    for (const coluna of ["excluido_em", "excluido_por", "excluido_por_nome"]) {
      expect(porNome(coluna), coluna).not.toMatch(/not null|default/);
    }
    // Nenhum check cita as colunas da exclusão (nem "vêm juntos").
    expect(constraints().filter((c) => c.includes("excluido"))).toEqual([]);
    expect(comentarios).toContain("excluido_por_nome: o nome da conta no momento da exclusão");
    expect(comentarios).toContain("Os dois ficam NULL enquanto o documento não foi excluído");
  });

  it("as constraints, todas com nome: PK, FK em CASCADE para follow_up(id), caminho único e os três checks", () => {
    expect(constraints()).toEqual([
      "constraint follow_up_documentos_pkey primary key (id)",
      "constraint follow_up_documentos_processo_id_fkey foreign key (processo_id) references public.follow_up (id) on delete cascade",
      "constraint follow_up_documentos_caminho_uq unique (caminho)",
      "constraint follow_up_documentos_nome_original_len check (char_length(nome_original) between 1 and 255)",
      "constraint follow_up_documentos_caminho_prefixo check (caminho like 'processos/%')",
      "constraint follow_up_documentos_tamanho_positivo check (tamanho > 0)",
    ]);
    expect(constraints()).toHaveLength(6);
    expect(bruto).not.toContain("follow_up_documentos_nome_original_tamanho");
  });

  it("um índice só, simples: processo_id SEM filtro (serve à listagem e à cascata da exclusão do processo)", () => {
    expect(passos[1]).toBe("create index if not exists follow_up_documentos_processo_idx on public.follow_up_documentos (processo_id)");
    expect(passos[1]).not.toMatch(/\bwhere\b/);
    expect(sql.match(/create (unique )?index/g)).toHaveLength(1);
    // O cabeçalho explica o índice como ele é, e continua dizendo por que não há índice para pendentes antigos.
    expect(comentarios).toContain("serve à listagem dos documentos de um processo E à cascata da exclusão do");
    expect(comentarios).toContain("NÃO há índice para os pendentes antigos");
    expect(comentarios).not.toMatch(/parcial|lê a tabela/i);
  });

  it("RLS ligado e SEM policies; revoke de public, anon, authenticated e service_role; grant só ao service_role", () => {
    expect(passos[2]).toBe("alter table public.follow_up_documentos enable row level security");
    expect(passos[3]).toBe("revoke all on table public.follow_up_documentos from public, anon, authenticated, service_role");
    expect(passos[4]).toBe("grant select, insert, update, delete on table public.follow_up_documentos to service_role");
    expect(sql.match(/\bgrant\b/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\bpolicy\b/);
    expect(sql).not.toMatch(/disable row level security|force row level security|security definer/);
  });

  it("bucket PRIVADO processos-documentos, 25 MB (26214400), sem restrição de tipo, e nunca altera um bucket existente", () => {
    expect(TAMANHO_MAXIMO).toBe(26214400);
    expect(passos[5]).toBe(
      "insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) " +
        `values ('processos-documentos', 'processos-documentos', false, ${TAMANHO_MAXIMO}, null) on conflict (id) do nothing`,
    );
    expect(sql).not.toContain("do update");
  });

  it("se o bucket já existir diferente (público, outro limite ou com tipos), PARA com erro", () => {
    const conferencia = passos[6]!;
    expect(conferencia).toContain(
      "if not exists ( select 1 from storage.buckets where id = 'processos-documentos' and public = false " +
        `and file_size_limit = ${TAMANHO_MAXIMO} and allowed_mime_types is null ) then`,
    );
    expect(conferencia).toMatch(/then raise exception '[^'%]+';\s*end if; end \$\$$/);
  });

  it("NENHUMA policy em storage.objects (nem menção a ela no que executa)", () => {
    expect(sql).not.toContain("storage.objects");
    expect(sql).not.toContain("create policy");
  });

  it("não mexe na versão do processo: sem trigger, sem função e sem updated_at", () => {
    expect(sql).not.toMatch(/\btrigger\b|create (or replace )?function|updated_at/);
  });

  it("é só aditiva: não apaga, não reescreve e não altera nada que já existia", () => {
    expect(sql).not.toMatch(/\b(drop|truncate)\b/);
    expect(sql).not.toMatch(/\bdelete from\b|\bupdate (public|storage)\.|\bupdate [a-z_]+ set\b/);
    for (const [, tabela] of sql.matchAll(/alter table (\S+)/g)) expect(tabela).toBe("public.follow_up_documentos");
    expect(sql.match(/insert into/g)).toHaveLength(1);
    // follow_up só aparece como destino da chave estrangeira.
    expect(sql.match(/public\.follow_up(?![_a-z])/g)).toHaveLength(1);
  });

  it("é idempotente (if not exists e on conflict do nothing) e termina recarregando o esquema do PostgREST", () => {
    for (const p of passos.filter((x) => /^create /.test(x))) expect(p).toMatch(/^create (table|index) if not exists /);
    expect(passos[5]).toContain("on conflict (id) do nothing");
    expect(passos[7]).toBe("notify pgrst, 'reload schema'");
  });
});
