-- JÁ APLICADA MANUALMENTE EM PRODUÇÃO EM 30/11/2026; NÃO REAPLICAR.
-- (Aplicada com o SQL deste arquivo, após backup em backups.follow_up_bkp_20261130_1450 e ensaio com desfazer. O arquivo existe
-- para o repositório ficar fiel ao banco: é idempotente, mas não há motivo para rodá-lo de novo em produção.)
--
-- Follow-Up: campo "Compra" do processo (Importação | Nacional). Uma coluna nova:
--  - compra text NOT NULL DEFAULT 'importacao': 'importacao' | 'nacional' (valores sem acento; os rótulos "Importação" e
--    "Nacional" ficam em shared/constants/processos.ts). Não confundir com data_compra_po (data "Compra (PO)"), com o
--    fornecedor "Nacional" nem com o módulo Compras (tabela compras): esta coluna não liga o processo a nada.
--
-- ADITIVA e idempotente (add column if not exists; a CHECK só é criada se ainda não existir, via pg_constraint): sem índice e
-- sem UPDATE de backfill. As linhas que já existem passam a ler 'importacao' pelo default da coluna.
--
-- Por que o banco vem ANTES do código: o código novo sempre grava a coluna ao criar um processo; sem ela, toda criação falha.
-- O código antigo continua funcionando com a coluna no banco (não a manda: o default vale no INSERT e o UPDATE não a toca).
--
-- ATENÇÃO, cargas e restauração: scripts/migration/carga-follow-up*.sql usam jsonb_populate_recordset e inserem NULL explícito
-- quando a linha não tem a chave compra (o default NÃO se aplica), o que viola o NOT NULL. Restaurar um backup antigo (de antes
-- desta coluna) por esse caminho precisa preencher compra em cada linha ('importacao').
--
-- Desfazer (só depois de reverter o código que grava esta coluna; perde o que foi marcado como Nacional):
--   alter table public.follow_up drop constraint if exists follow_up_compra_valores;
--   alter table public.follow_up drop column if exists compra;

alter table public.follow_up add column if not exists compra text not null default 'importacao';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'follow_up_compra_valores'
      and conrelid = 'public.follow_up'::regclass
  ) then
    alter table public.follow_up
      add constraint follow_up_compra_valores
      check (compra in ('importacao', 'nacional'));
  end if;
end
$$;
