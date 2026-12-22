-- ADR-037 fatia 2 (aceito no HITL-068, sessão 57; T73 e SR-35): o resumo da nota e a identificação da vaga no
-- histórico. A 3ª das três conferências (o cliente, a borda e o banco): o dono grava direto no PostgREST com o próprio
-- JWT (ADR-031 D2), então toda regra que protege a tela vale aqui também. Todo valor que o contrato aceita, os `check`
-- daqui aceitam (o banco nunca é mais estrito que o Zod; o job-identity.db.test.ts confere os dois lados).
-- O aceite da identificação (D-37-3 A): sem a `user_settings.job_identity`, o gatilho descarta a empresa, o cargo e a
-- URL; o resumo da nota (só enums) fica sob o consentimento do histórico de antes. Desligar apaga os campos.
-- Idempotente: colunas e restrições só se faltarem (as restrições removidas antes de criadas), funções `create or
-- replace` e os grants refeitos a cada aplicação. Aplicar no projeto real é HITL, nunca `supabase db push`.

-- D-37-3 A: a versão nova do aceite, desligada por padrão; só as duas funções do próprio usuário a mudam.
alter table public.user_settings add column if not exists job_identity boolean not null default false;

-- D1 a D4: as quatro colunas, nulas por padrão (a linha de antes continua válida).
alter table public.analyses add column if not exists score_detail jsonb;
alter table public.analyses add column if not exists job_company text;
alter table public.analyses add column if not exists job_title text;
alter table public.analyses add column if not exists job_url text;

-- D2 e D3: a empresa e o cargo. O teto em code points (o `char_length`), sem espaço nas pontas nem duplo, sem controle,
-- sem `<`, `>` e `@`, sem esquema de URL (a mesma expressão do contrato) e já em NFKC. O contrato é mais estrito
-- (os invisíveis, os outros espaços, o domínio, os 8 dígitos); aqui nada recusa o que ele aceita.
create or replace function public.job_text_valid(p_value text, p_max integer)
returns boolean
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select char_length(p_value) between 1 and p_max
    and p_value = btrim(p_value, ' ')
    and p_value !~ '[[:cntrl:]<>@]'
    and strpos(p_value, '  ') = 0
    and p_value !~* '[a-z][a-z0-9+.-]{0,30}://'
    and normalize(p_value, NFKC) = p_value
$$;

-- D4 com o D-37-2 A: só as três formas canônicas, as mesmas expressões do `JOB_URL_PATTERNS` do contrato.
create or replace function public.job_url_valid(p_value text)
returns boolean
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select p_value ~ '^https://www\.linkedin\.com/jobs/view/[0-9]{1,20}/$'
    or p_value ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.gupy\.io/jobs/[0-9]{1,20}$'
    or p_value ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)?vagas\.solides\.com\.br/vaga/[0-9]{1,20}$'
$$;

-- D1: o resumo só com os três enums do relatório (as listas iguais às do contrato), uma linha por dimensão, de 1 a 9
-- linhas e no máximo 1 KiB. O `case` garante a ordem: nada de `jsonb_array_length` nem `jsonb_object_keys` fora da forma.
-- O tipo do resultado e da importância é conferido porque o `->>` de um JSON null vira NULL do SQL (e o `not in` dá
-- NULL); o da dimensão não precisa: a contagem das dimensões distintas ignora o NULL e fica menor que a lista.
create or replace function public.score_detail_valid(p_value jsonb)
returns boolean
language sql
immutable
strict
parallel safe
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_value) <> 'array' then false
    when jsonb_array_length(p_value) not between 1 and 9 then false
    when octet_length(p_value::text) > 1024 then false
    else not exists (
        select 1
        from jsonb_array_elements(p_value) as e (item)
        where case
          when jsonb_typeof(e.item) <> 'object' then true
          else (select array_agg(k order by k) from jsonb_object_keys(e.item) as k) is distinct from array['dimension', 'importance', 'outcome']::text[]
            or jsonb_typeof(e.item -> 'outcome') <> 'string'
            or jsonb_typeof(e.item -> 'importance') <> 'string'
            or (e.item ->> 'dimension') not in (
              'stack', 'modelo_trabalho', 'senioridade', 'contrato', 'salario', 'localizacao', 'idiomas', 'beneficios', 'red_flags'
            )
            or (e.item ->> 'outcome') not in ('atende', 'atende_parcialmente', 'nao_atende', 'nao_informado', 'conflito', 'ignorado')
            or (e.item ->> 'importance') not in ('eliminatorio', 'obrigatorio', 'ponderado', 'ignorar')
        end
      )
      and (select count(distinct e.item ->> 'dimension') from jsonb_array_elements(p_value) as e (item)) = jsonb_array_length(p_value)
  end
$$;

alter table public.analyses drop constraint if exists analyses_score_detail;
alter table public.analyses add constraint analyses_score_detail check (score_detail is null or public.score_detail_valid(score_detail));
alter table public.analyses drop constraint if exists analyses_job_company;
alter table public.analyses add constraint analyses_job_company check (job_company is null or public.job_text_valid(job_company, 120));
alter table public.analyses drop constraint if exists analyses_job_title;
alter table public.analyses add constraint analyses_job_title check (job_title is null or public.job_text_valid(job_title, 160));
alter table public.analyses drop constraint if exists analyses_job_url;
alter table public.analyses add constraint analyses_job_url check (job_url is null or public.job_url_valid(job_url));

-- D-37-3 A: ligar a identificação. Definer, sem parâmetro (o `sub` do JWT), só com o histórico ligado (senão PT412,
-- sem gravar nada); repetir não muda o updated_at. Toma o mesmo advisory lock das análises.
create or replace function public.enable_job_identity()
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
  if not exists (select 1 from public.user_settings as s where s.user_id = v_uid and s.analysis_history) then
    raise exception using errcode = 'PT412', message = 'identificacao_sem_historico';
  end if;
  update public.user_settings as s set job_identity = true where s.user_id = v_uid and s.job_identity is distinct from true;
  return 'ligado';
end
$$;

-- D-37-3 A: desligar a identificação e apagar a empresa, o cargo e a URL de todas as análises do dono, na mesma
-- transação e depois do mesmo lock: uma gravação em voo termina antes (e é limpa) ou espera e já vê o desligado.
create or replace function public.disable_job_identity()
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
  update public.user_settings as s set job_identity = false where s.user_id = v_uid and s.job_identity;
  update public.analyses as a set job_company = null, job_title = null, job_url = null
    where a.user_id = v_uid and (a.job_company is not null or a.job_title is not null or a.job_url is not null);
  return 'desligado';
end
$$;

-- O desligar do histórico (a migration 20261128150000) passa a desligar também a identificação; as linhas já somem.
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
  update public.user_settings as s set job_identity = false where s.user_id = v_uid and s.job_identity;
  delete from public.analyses as a where a.user_id = v_uid;
  return 'desligado';
end
$$;

-- O gatilho das análises (as migrations 20261116150000 e 20261128150000) ganha o descarte da identificação sem o
-- aceite, depois da 2ª conferência da opção (o lock já tomado: fecha a corrida com o `disable_job_identity`).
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
  if not exists (select 1 from public.user_settings as s where s.user_id = new.user_id and s.job_identity) then
    new.job_company := null;
    new.job_title := null;
    new.job_url := null;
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

-- Toda função nasce com execute para PUBLIC: o revoke vem antes do grant. As conferências rodam nos `check` com o
-- papel de quem grava (authenticated); as duas funções do aceite, só authenticated.
revoke all on function public.job_text_valid(text, integer) from public, anon, authenticated, service_role;
revoke all on function public.job_url_valid(text) from public, anon, authenticated, service_role;
revoke all on function public.score_detail_valid(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.enable_job_identity() from public, anon, authenticated, service_role;
revoke all on function public.disable_job_identity() from public, anon, authenticated, service_role;
revoke all on function public.disable_analysis_history() from public, anon, authenticated, service_role;
revoke all on function public.analyses_before_insert() from public, anon, authenticated, service_role;
grant execute on function public.job_text_valid(text, integer) to authenticated;
grant execute on function public.job_url_valid(text) to authenticated;
grant execute on function public.score_detail_valid(jsonb) to authenticated;
grant execute on function public.enable_job_identity() to authenticated;
grant execute on function public.disable_job_identity() to authenticated;
grant execute on function public.disable_analysis_history() to authenticated;
