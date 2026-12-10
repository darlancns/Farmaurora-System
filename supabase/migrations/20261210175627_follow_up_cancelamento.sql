-- JÁ APLICADA MANUALMENTE EM PRODUÇÃO EM 10/12/2026 (versão 20261210175627); NÃO REAPLICAR.
-- (O arquivo existe para o repositório ficar fiel ao banco: é idempotente, mas não há motivo para rodá-lo de novo em produção.)
--
-- Follow-Up: cancelamento do processo, INDEPENDENTE do status. Três colunas novas, todas NULL em quem não foi cancelado:
--  - cancelado_em timestamptz: o instante do cancelamento. NULL = o processo NÃO está cancelado (é o que diz se está).
--  - motivo_cancelamento text: motivo opcional (0 a 300 caracteres). NULL = sem motivo.
--  - cancelado_por text: o nome de quem cancelou (auditoria). NULL = sem registro.
-- O status do processo NÃO muda ao cancelar: reativar limpa as três colunas e o processo volta ao status que tinha. Não confundir
-- com o status "cancelado" da DIR (tabela dir) nem com compras.cancelada: esta coluna não liga o processo a nada.
--
-- ADITIVA e idempotente (add column if not exists; cada CHECK só é criada se ainda não existir, via pg_constraint): sem índice, sem
-- UPDATE de backfill e sem mexer em enum. As linhas que já existem ficam com as três colunas NULL (processo não cancelado). Como as
-- colunas aceitam NULL e não têm default, as cargas scripts/migration/carga-follow-up*.sql (jsonb_populate_recordset) seguem
-- funcionando: a chave ausente vira NULL, que aqui é um valor válido.
--
-- Duas CHECKs:
--  - follow_up_cancelamento_coerente: motivo e "por" só existem com cancelado_em preenchido.
--  - follow_up_motivo_cancelamento_tamanho: o motivo tem no máximo 300 caracteres.
--
-- Por que o banco vem ANTES do código: o código novo grava as colunas ao cancelar. O código antigo continua funcionando com elas no
-- banco (não as manda e a leitura é select *).

alter table public.follow_up add column if not exists cancelado_em timestamptz;
alter table public.follow_up add column if not exists motivo_cancelamento text;
alter table public.follow_up add column if not exists cancelado_por text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'follow_up_cancelamento_coerente'
      and conrelid = 'public.follow_up'::regclass
  ) then
    alter table public.follow_up
      add constraint follow_up_cancelamento_coerente
      check (cancelado_em is not null or (motivo_cancelamento is null and cancelado_por is null));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'follow_up_motivo_cancelamento_tamanho'
      and conrelid = 'public.follow_up'::regclass
  ) then
    alter table public.follow_up
      add constraint follow_up_motivo_cancelamento_tamanho
      check (motivo_cancelamento is null or char_length(motivo_cancelamento) <= 300);
  end if;
end
$$;

-- Desfazer (só depois de reverter o código que grava estas colunas; perde os cancelamentos já feitos). NÃO executável aqui:
--   alter table public.follow_up drop constraint if exists follow_up_motivo_cancelamento_tamanho;
--   alter table public.follow_up drop constraint if exists follow_up_cancelamento_coerente;
--   alter table public.follow_up drop column if exists cancelado_por;
--   alter table public.follow_up drop column if exists motivo_cancelamento;
--   alter table public.follow_up drop column if exists cancelado_em;
