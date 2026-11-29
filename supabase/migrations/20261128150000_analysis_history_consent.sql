-- F1-API-06 fatia 6a (ADR-031 §7.2 D6.1 a D6.3; HITL-048 opção A; condições 16 a 19 e 22; T55). O consentimento do
-- histórico das análises: desligado por padrão, mudado só pelas duas funções do próprio usuário, e o banco recusa
-- toda análise sem ele (também a gravada direto no PostgREST com o próprio JWT, cuidado 39). Desligar apaga o
-- histórico do dono na mesma transação (o feedback vai junto pela FK composta).
-- Idempotente: tabela e policy só se faltarem, funções `create or replace`, gatilhos removidos antes de criados e os
-- grants refeitos a cada aplicação. Aplicar no projeto real é HITL, nunca `supabase db push`.

-- D6.1: uma linha por usuário; sem linha = desligado. A exclusão da conta leva a linha pelo cascade do auth.users.
create table if not exists public.user_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  analysis_history boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;
alter table public.user_settings force row level security;

-- D6.1: nenhuma escrita direta. Se o dono gravasse a coluna, desligaria a opção sem apagar o histórico (a promessa do
-- HITL-048 quebraria). Revoke explícito antes do grant, também do service_role.
revoke all on table public.user_settings from public, anon, authenticated, service_role;
grant select on table public.user_settings to authenticated;

drop policy if exists user_settings_select on public.user_settings;
create policy user_settings_select on public.user_settings
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- O updated_at é do banco: a data do último consentimento ou da revogação (a residual da §9 do threat model).
create or replace function public.user_settings_touch()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists user_settings_touch on public.user_settings;
create trigger user_settings_touch
  before insert or update on public.user_settings
  for each row execute function public.user_settings_touch();

-- D6.2: ligar. Definer (o dono postgres grava a tabela que o usuário só lê), sem parâmetro: o alvo é sempre o `sub`
-- do JWT que o PostgREST já verificou. Repetir não muda o updated_at (a data é a do consentimento, não a do clique).
create or replace function public.enable_analysis_history()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'pedido sem usuario autenticado' using errcode = '28000';
  end if;
  insert into public.user_settings as s (user_id, analysis_history) values (v_uid, true)
    on conflict (user_id) do update set analysis_history = true where s.analysis_history is distinct from true;
  return 'ligado';
end
$$;

-- D6.2: desligar e apagar. Toma o MESMO advisory lock do gatilho das análises antes de gravar o false: uma gravação
-- que já passou pela conferência termina antes do delete (e é apagada), e uma que espera o lock confere a opção de
-- novo depois dele (e é recusada). A resposta só sai depois do delete, na mesma transação.
create or replace function public.disable_analysis_history()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'pedido sem usuario autenticado' using errcode = '28000';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('trampo.analyses:' || v_uid::text, 0));
  insert into public.user_settings as s (user_id, analysis_history) values (v_uid, false)
    on conflict (user_id) do update set analysis_history = false where s.analysis_history is distinct from false;
  delete from public.analyses as a where a.user_id = v_uid;
  return 'desligado';
end
$$;

-- Toda função nasce com execute para PUBLIC: o revoke vem antes do grant. Só authenticated liga e desliga.
revoke all on function public.user_settings_touch() from public, anon, authenticated, service_role;
revoke all on function public.enable_analysis_history() from public, anon, authenticated, service_role;
revoke all on function public.disable_analysis_history() from public, anon, authenticated, service_role;
grant execute on function public.enable_analysis_history() to authenticated;
grant execute on function public.disable_analysis_history() to authenticated;

-- D6.3: o gatilho das análises (o da migration 20261116150000) ganha a conferência da opção ANTES do relógio, do
-- teto e do advisory lock: sem a opção, nada espera nem conta. Invoker: a leitura vê só a opção de quem grava (a
-- RLS), então gravar com o user_id de outro também dá PT412, sem revelar a opção dele. Depois do lock, a opção é
-- conferida de novo (cada comando do plpgsql vê o que já foi commitado): fecha a corrida com o desligar. O PT412
-- vira HTTP 412 no PostgREST (medido na pilha local, ADR-031 §7.4).
create or replace function public.analyses_before_insert()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cap constant integer := 100;
  v_count integer;
begin
  if not exists (
    select 1 from public.user_settings as s where s.user_id = new.user_id and s.analysis_history
  ) then
    raise exception using errcode = 'PT412', message = 'analises_sem_consentimento';
  end if;
  new.created_at := now();
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('trampo.analyses:' || new.user_id::text, 0));
  if not exists (
    select 1 from public.user_settings as s where s.user_id = new.user_id and s.analysis_history
  ) then
    raise exception using errcode = 'PT412', message = 'analises_sem_consentimento';
  end if;
  select count(*) into v_count
    from public.analyses as a
    where a.user_id = new.user_id and a.created_at > now() - interval '24 hours';
  if v_count >= v_cap then
    raise exception using errcode = 'PT429', message = 'analises_limite_diario';
  end if;
  return new;
end
$$;

revoke all on function public.analyses_before_insert() from public, anon, authenticated, service_role;
