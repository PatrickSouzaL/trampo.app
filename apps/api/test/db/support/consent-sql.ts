// F1-API-06 fatia 6a (ADR-031 §7.2 D6.1 a D6.3): o catálogo e as consultas do consentimento do histórico. Tudo roda
// como `postgres` pelo psql da pilha local; as variáveis entram como `:'nome'`.

export const CONSENT_FUNCTIONS = Object.freeze(["disable_analysis_history", "enable_analysis_history"]);

/** A tabela da opção: as colunas, a RLS ligada e forçada e a chave primária com o cascade do `auth.users`. */
export const SETTINGS_TABLE_SQL = `
select json_build_object(
  'columns', (
    select json_agg(json_build_object('name', c.column_name, 'type', c.data_type, 'nullable', c.is_nullable, 'default', c.column_default)
      order by c.ordinal_position)
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'user_settings'
  ),
  'rls', (select json_build_object('on', c.relrowsecurity, 'force', c.relforcerowsecurity) from pg_class c where c.oid = 'public.user_settings'::regclass),
  'fk', (
    select json_agg(pg_get_constraintdef(k.oid) order by k.conname)
    from pg_constraint k
    where k.conrelid = 'public.user_settings'::regclass and k.contype in ('p', 'f')
  )
);
`;

export const EXPECTED_SETTINGS_TABLE = Object.freeze({
  columns: [
    { name: "user_id", type: "uuid", nullable: "NO", default: null },
    { name: "analysis_history", type: "boolean", nullable: "NO", default: "false" },
    { name: "updated_at", type: "timestamp with time zone", nullable: "NO", default: "now()" },
    // ADR-037 fatia 2 (sessão 57): o aceite da identificação da vaga (D-37-3 A), desligado por padrão.
    { name: "job_identity", type: "boolean", nullable: "NO", default: "false" },
  ],
  rls: { on: true, force: true },
  // Pelo nome da restrição: `user_settings_pkey` e depois `user_settings_user_id_fkey`.
  fk: ["PRIMARY KEY (user_id)", "FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE"],
});

/** As funções do consentimento e o gatilho do relógio da tabela, com o que o D6.2 fixa. */
export const CONSENT_FUNCTIONS_SQL = `
select coalesce(json_agg(json_build_object(
  'name', p.proname, 'args', pg_get_function_identity_arguments(p.oid), 'returns', pg_get_function_result(p.oid),
  'language', l.lanname, 'definer', p.prosecdef, 'volatility', p.provolatile, 'config', p.proconfig,
  'owner', pg_get_userbyid(p.proowner)
) order by p.proname), '[]')
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
join pg_language l on l.oid = p.prolang
where n.nspname = 'public' and p.proname in ('disable_analysis_history', 'enable_analysis_history', 'user_settings_touch');
`;

const DEFINER = { args: "", returns: "text", language: "plpgsql", definer: true, volatility: "v", config: ['search_path=""'], owner: "postgres" } as const;

export const EXPECTED_CONSENT_FUNCTIONS = Object.freeze([
  { name: "disable_analysis_history", ...DEFINER },
  { name: "enable_analysis_history", ...DEFINER },
  { name: "user_settings_touch", ...DEFINER, returns: "trigger", definer: false },
]);

/** Quem executa cada função (sem o dono; `PUBLIC` é o grantee 0) e o privilégio efetivo de cada papel. */
export const CONSENT_ACL_SQL = `
select json_build_object(
  'acl', (
    select coalesce(json_agg(json_build_object(
      'name', p.proname, 'grantee', case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, 'privilege', a.privilege_type
    ) order by p.proname, a.grantee), '[]')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace,
    aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where n.nspname = 'public'
      and p.proname in ('disable_analysis_history', 'enable_analysis_history', 'user_settings_touch')
      and a.grantee <> p.proowner
  ),
  'execute', (
    select json_object_agg(r.role || ':' || f.name, has_function_privilege(r.role, 'public.' || f.name || '()', 'EXECUTE') order by r.role, f.name)
    from (values ('anon'), ('authenticated'), ('service_role')) as r (role),
      (values ('disable_analysis_history'), ('enable_analysis_history')) as f (name)
  )
);
`;

export const EXPECTED_CONSENT_ACL = Object.freeze({
  acl: [
    { name: "disable_analysis_history", grantee: "authenticated", privilege: "EXECUTE" },
    { name: "enable_analysis_history", grantee: "authenticated", privilege: "EXECUTE" },
  ],
  execute: {
    "anon:disable_analysis_history": false,
    "anon:enable_analysis_history": false,
    "authenticated:disable_analysis_history": true,
    "authenticated:enable_analysis_history": true,
    "service_role:disable_analysis_history": false,
    "service_role:enable_analysis_history": false,
  },
});

/** O gatilho do relógio da opção: um por evento, `BEFORE` e por linha. */
export const SETTINGS_TRIGGERS_SQL = `
select coalesce(json_agg(json_build_object(
  'name', t.trigger_name, 'event', t.event_manipulation, 'timing', t.action_timing, 'orientation', t.action_orientation
) order by t.trigger_name, t.event_manipulation), '[]')
from information_schema.triggers t
where t.event_object_schema = 'public' and t.event_object_table = 'user_settings';
`;

/** A linha da opção do usuário `:'uid'` (ou `null`), com o relógio: `recente` se o `updated_at` é do último minuto. */
export const SETTINGS_ROW_SQL = `
select coalesce((select json_build_object(
  'analysis_history', s.analysis_history,
  'recente', s.updated_at > now() - interval '1 minute' and s.updated_at <= now(),
  'updated_at', s.updated_at
) from public.user_settings s where s.user_id = :'uid'::uuid), 'null'::json);
`;

/**
 * Envelhece em 1 dia (com `commit`) a data da opção do usuário `:'uid'`. O gatilho do relógio fica desligado só nesta
 * transação (como `postgres`, o dono da tabela): sem isso, o próprio gatilho devolveria o `now()`.
 */
export const AGE_SETTINGS_SQL = `
begin;
alter table public.user_settings disable trigger user_settings_touch;
update public.user_settings set updated_at = now() - interval '1 day' where user_id = :'uid'::uuid;
alter table public.user_settings enable trigger user_settings_touch;
commit;
select json_build_object('recente', updated_at > now() - interval '1 minute') from public.user_settings where user_id = :'uid'::uuid;
`;

/** A opção gravada direto (como `postgres`, com `commit`): o atalho do teste da corrida e do plantio. */
export const SET_CONSENT_SQL = `
insert into public.user_settings (user_id, analysis_history) values (:'uid'::uuid, :'ligado'::boolean)
on conflict (user_id) do update set analysis_history = excluded.analysis_history;
select json_build_object('analysis_history', analysis_history) from public.user_settings where user_id = :'uid'::uuid;
`;

/** Quantas análises e avaliações o usuário `:'uid'` tem. */
export const HISTORY_ROWS_SQL = `
select json_build_object(
  'analises', (select count(*) from public.analyses where user_id = :'uid'::uuid),
  'feedback', (select count(*) from public.analysis_feedback where user_id = :'uid'::uuid)
);
`;

/** O texto das duas funções e do gatilho das análises, como o Postgres os guarda. */
export const CONSENT_DEFINITIONS_SQL = `
select json_build_object(
  'enable', pg_get_functiondef('public.enable_analysis_history()'::regprocedure),
  'disable', pg_get_functiondef('public.disable_analysis_history()'::regprocedure),
  'insert', pg_get_functiondef('public.analyses_before_insert()'::regprocedure)
);
`;

/**
 * Segura o advisory lock de gravação do usuário `:'uid'` (a mesma chave do gatilho) por `:'segundos'`, numa sessão
 * própria do psql: o lock é de sessão e sai quando o psql termina.
 */
export const HOLD_ANALYSES_LOCK_SQL = `
select pg_advisory_lock(pg_catalog.hashtextextended('trampo.analyses:' || :'uid', 0));
select pg_sleep(:'segundos'::double precision);
`;

/** `true` se o lock de gravação do usuário `:'uid'` está com outra sessão (o `try` desta transação não o pega). */
export const ANALYSES_LOCK_TAKEN_SQL = `
select json_build_object('tomado', not pg_try_advisory_xact_lock(pg_catalog.hashtextextended('trampo.analyses:' || :'uid', 0)));
`;

/** Quantos pedidos esperam um advisory lock agora (o insert parado no gatilho). */
export const ADVISORY_WAITERS_SQL = `
select json_build_object('esperando', count(*)) from pg_locks where locktype = 'advisory' and not granted;
`;
