-- JÁ APLICADA EM PRODUÇÃO EM 30/11/2026 (~21h45, horário de Brasília); NÃO REAPLICAR.
-- Compras: moeda da compra ('USD' | 'EUR'). Aditiva, sem backfill (vale o default) e sem índice.

alter table public.compras add column if not exists moeda text not null default 'USD';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'compras_moeda_check'
      and conrelid = 'public.compras'::regclass
  ) then
    alter table public.compras
      add constraint compras_moeda_check
      check (moeda in ('USD', 'EUR'));
  end if;
end
$$;

notify pgrst, 'reload schema';
