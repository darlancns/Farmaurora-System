-- JÁ APLICADA EM PRODUÇÃO EM 15/12/2026; NÃO REAPLICAR.
-- Compras: terceira moeda, o iene ('JPY'). Amplia a CHECK compras_moeda_check criada pela migration 20261130214500_compras_moeda.sql
-- ('USD' | 'EUR') para ('USD' | 'EUR' | 'JPY'). Só troca a CHECK: sem coluna nova, sem backfill, sem índice, nenhum dado é tocado.
-- Idempotente: dá para rodar de novo (derruba a CHECK se existir e recria com os três valores).

alter table public.compras drop constraint if exists compras_moeda_check;
alter table public.compras add constraint compras_moeda_check check (moeda in ('USD', 'EUR', 'JPY'));

notify pgrst, 'reload schema';
