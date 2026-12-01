-- JÁ APLICADA MANUALMENTE EM PRODUÇÃO EM 01/12/2026; NÃO REAPLICAR.
-- (Aplicada por volta das 16h, horário de Brasília, com o SQL deste arquivo, após conferência, backup em backups.follow_up_bkp_20261201_1605,
-- ensaio com desfazer e conferência pós-aplicação: tabela vazia, 13 colunas, 6 constraints, RLS ligado sem policies, anon e
-- authenticated sem acesso; bucket processos-documentos privado, 26214400 bytes, sem restrição de tipo e sem policy em
-- storage.objects. O arquivo existe para o repositório ficar fiel ao banco: é idempotente, mas não há motivo para rodá-lo de
-- novo em produção.)
--
-- Follow-Up: documentos anexados a um processo. Cria:
--  - public.follow_up_documentos: o índice dos arquivos (um registro por arquivo). O arquivo em si fica no Storage.
--      processo_id        o processo (follow_up.id é text). Excluir o PROCESSO apaga os registros em cascata.
--      nome_original      o nome que a pessoa enviou (1 a 255 caracteres).
--      caminho            onde o arquivo está no bucket (processos/...), único.
--      tipo_mime          informado pelo navegador: não é confiável; pode ser NULL.
--      tamanho            em bytes, maior que zero. O teto de 25 MB é do BUCKET.
--      enviado_por        id do usuário (auth.users.id, como text); enviado_por_nome: o nome da conta no momento do envio.
--                         Sem chave estrangeira, como as demais colunas *_por: excluir uma conta não apaga nem bloqueia o histórico.
--      criado_em          quando o registro foi criado (o pedido de envio).
--      enviado_em         quando o servidor confirmou que o arquivo chegou. NULL = PENDENTE (ainda não confirmado).
--      excluido_em        exclusão LÓGICA: quando saiu da tela. O arquivo continua guardado.
--      excluido_por       id do usuário que excluiu; excluido_por_nome: o nome da conta no momento da exclusão (o par de
--                         enviado_por_nome). Os dois ficam NULL enquanto o documento não foi excluído (quem garante é o
--                         servidor: não há check no banco).
--  - o bucket PRIVADO processos-documentos: 25 MB (26214400 bytes) por arquivo, sem restrição de tipo.
--
-- Ficam no SERVIDOR (Etapa 3), não no banco: o limite de 10 arquivos por vez, o bloqueio de programas (.exe .msi .bat .scr
-- .ps1 .vbs .js) e o acesso por cargo (o consultor só vê e baixa documentos dos próprios processos).
--
-- Acesso: RLS ligado e SEM policies na tabela, e NENHUMA policy em storage.objects para este bucket: anon e authenticated não
-- leem nem escrevem nada direto; tudo passa pelo servidor, com a service role.
--
-- Documentos NÃO mudam a versão do processo: não há gatilho e follow_up.updated_at não é tocado.
--
-- Índices: um por processo_id, sem filtro: serve à listagem dos documentos de um processo E à cascata da exclusão do
-- processo (que alcança também os pendentes e os excluídos da tela). NÃO há índice para os pendentes antigos (enviado_em
-- IS NULL, criado_em): a tabela é pequena (o plano Free tem 1 GB de arquivos) e a limpeza é rara; se um dia precisar, é um
-- "create index" à parte.
--
-- ADITIVA e idempotente: só cria o que não existe (create ... if not exists; bucket com on conflict do nothing) e não altera
-- nem apaga nada que já existia. Se já houver um bucket processos-documentos DIFERENTE do esperado (público, outro limite ou
-- com restrição de tipo), a migration NÃO o altera: ela PARA com erro, para ser conferido à mão.
--
-- Por que o banco vem ANTES do código: sem a tabela e o bucket, enviar e listar documentos falha. Essa parte JÁ FOI FEITA
-- (01/12/2026): o banco está pronto para o código das Etapas 3 a 5.
--
-- Backup: ATENÇÃO, o backup do banco NÃO cobre os arquivos do Storage (guarda só os registros sobre eles), e o plano Free não
-- tem backup diário. Um arquivo apagado do bucket não volta.
--
-- Cargas antigas: scripts/migration/carga-follow-up*.sql apagam linhas de follow_up; com a cascata, apagariam também o índice
-- dos documentos. Os dois arquivos passaram a abortar quando há documentos.
--
-- Desfazer (só depois de reverter o código que usa os documentos; PERDE o índice de todos os documentos):
--   1) o bucket, SÓ se estiver VAZIO, pelo painel (Storage > processos-documentos > Delete bucket) ou pela API do Storage.
--      Não apagar por SQL: apagar linhas de storage.* não remove os arquivos (e o Supabase bloqueia esse delete direto).
--      Com qualquer arquivo dentro, NÃO remover: os arquivos não têm backup.
--   2) a tabela (o índice vai junto):
--      drop table if exists public.follow_up_documentos;
--      notify pgrst, 'reload schema';

create table if not exists public.follow_up_documentos (
  id               uuid        not null default gen_random_uuid(),
  processo_id      text        not null,
  nome_original    text        not null,
  caminho          text        not null,
  tipo_mime        text,
  tamanho          bigint      not null,
  enviado_por      text        not null,
  enviado_por_nome text        not null,
  criado_em        timestamptz not null default now(),
  enviado_em       timestamptz,
  excluido_em      timestamptz,
  excluido_por     text,
  excluido_por_nome text,
  constraint follow_up_documentos_pkey primary key (id),
  constraint follow_up_documentos_processo_id_fkey foreign key (processo_id) references public.follow_up (id) on delete cascade,
  constraint follow_up_documentos_caminho_uq unique (caminho),
  constraint follow_up_documentos_nome_original_len check (char_length(nome_original) between 1 and 255),
  constraint follow_up_documentos_caminho_prefixo check (caminho like 'processos/%'),
  constraint follow_up_documentos_tamanho_positivo check (tamanho > 0)
);

create index if not exists follow_up_documentos_processo_idx
  on public.follow_up_documentos (processo_id);

alter table public.follow_up_documentos enable row level security;
revoke all on table public.follow_up_documentos from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.follow_up_documentos to service_role;

-- Bucket PRIVADO, 25 MB, qualquer tipo (allowed_mime_types fica NULL). "do nothing": nunca altera um bucket que já exista;
-- quem confere o estado dele é o bloco seguinte.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('processos-documentos', 'processos-documentos', false, 26214400, null)
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1
    from storage.buckets
    where id = 'processos-documentos'
      and public = false
      and file_size_limit = 26214400
      and allowed_mime_types is null
  ) then
    raise exception 'follow_up_documentos: o bucket processos-documentos existe com configuração diferente da esperada (privado, 26214400 bytes, sem restrição de tipo). Nada foi alterado: confira o bucket antes de aplicar.';
  end if;
end
$$;

notify pgrst, 'reload schema';
