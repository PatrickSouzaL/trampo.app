// ADR-037 fatia 2 (sessão 57; T73 e SR-35): o catálogo da identificação da vaga no histórico. Tudo roda como
// `postgres` pelo psql da pilha local; as variáveis entram como `:'nome'`.

export const JOB_IDENTITY_FUNCTIONS = Object.freeze(["disable_job_identity", "enable_job_identity", "job_text_valid", "job_url_valid", "score_detail_valid"]);

/** As quatro colunas novas de `analyses`, nulas e sem padrão. */
export const JOB_IDENTITY_COLUMNS_SQL = `
select coalesce(json_agg(json_build_object('name', c.column_name, 'type', c.data_type, 'nullable', c.is_nullable, 'default', c.column_default)
  order by c.ordinal_position), '[]')
from information_schema.columns c
where c.table_schema = 'public' and c.table_name = 'analyses' and c.column_name in ('score_detail', 'job_company', 'job_title', 'job_url');
`;

export const EXPECTED_JOB_IDENTITY_COLUMNS = Object.freeze([
  { name: "score_detail", type: "jsonb", nullable: "YES", default: null },
  { name: "job_company", type: "text", nullable: "YES", default: null },
  { name: "job_title", type: "text", nullable: "YES", default: null },
  { name: "job_url", type: "text", nullable: "YES", default: null },
]);

/** As quatro restrições, pelo texto que o Postgres guarda. */
export const JOB_IDENTITY_CONSTRAINTS_SQL = `
select coalesce(json_agg(json_build_object('name', k.conname, 'def', pg_get_constraintdef(k.oid)) order by k.conname), '[]')
from pg_constraint k
where k.conrelid = 'public.analyses'::regclass and k.conname in ('analyses_job_company', 'analyses_job_title', 'analyses_job_url', 'analyses_score_detail');
`;

/**
 * O trecho que cada restrição tem de conter: o `pg_get_constraintdef` só qualifica a função com `public.` quando o
 * schema está fora do `search_path` da sessão, então o pino é pelo nulo aceito e pela chamada com o teto.
 */
export const EXPECTED_JOB_IDENTITY_CONSTRAINTS = Object.freeze([
  { name: "analyses_job_company", needles: ["job_company IS NULL", "job_text_valid(job_company, 120)"] },
  { name: "analyses_job_title", needles: ["job_title IS NULL", "job_text_valid(job_title, 160)"] },
  { name: "analyses_job_url", needles: ["job_url IS NULL", "job_url_valid(job_url)"] },
  { name: "analyses_score_detail", needles: ["score_detail IS NULL", "score_detail_valid(score_detail)"] },
]);

/** As cinco funções novas: as conferências puras (sql, immutable, strict) e as duas do aceite (definer). */
export const JOB_IDENTITY_FUNCTIONS_SQL = `
select coalesce(json_agg(json_build_object(
  'name', p.proname, 'args', pg_get_function_identity_arguments(p.oid), 'returns', pg_get_function_result(p.oid),
  'language', l.lanname, 'definer', p.prosecdef, 'volatility', p.provolatile, 'strict', p.proisstrict, 'config', p.proconfig,
  'owner', pg_get_userbyid(p.proowner)
) order by p.proname), '[]')
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
join pg_language l on l.oid = p.prolang
where n.nspname = 'public' and p.proname in ('disable_job_identity', 'enable_job_identity', 'job_text_valid', 'job_url_valid', 'score_detail_valid');
`;

const PURE = { returns: "boolean", language: "sql", definer: false, volatility: "i", strict: true, config: ['search_path=""'], owner: "postgres" } as const;
const ACCEPT = { args: "", returns: "text", language: "plpgsql", definer: true, volatility: "v", strict: false, config: ['search_path=""'], owner: "postgres" } as const;

export const EXPECTED_JOB_IDENTITY_FUNCTIONS = Object.freeze([
  { name: "disable_job_identity", ...ACCEPT },
  { name: "enable_job_identity", ...ACCEPT },
  { name: "job_text_valid", args: "p_value text, p_max integer", ...PURE },
  { name: "job_url_valid", args: "p_value text", ...PURE },
  { name: "score_detail_valid", args: "p_value jsonb", ...PURE },
]);

/** O privilégio efetivo de cada papel em cada função nova. */
export const JOB_IDENTITY_ACL_SQL = `
select json_object_agg(f.sig, json_build_object(
  'anon', has_function_privilege('anon', f.sig, 'EXECUTE'),
  'authenticated', has_function_privilege('authenticated', f.sig, 'EXECUTE'),
  'service_role', has_function_privilege('service_role', f.sig, 'EXECUTE')
))
from (values
  ('public.disable_job_identity()'), ('public.enable_job_identity()'), ('public.job_text_valid(text,integer)'),
  ('public.job_url_valid(text)'), ('public.score_detail_valid(jsonb)')
) as f (sig);
`;

const ONLY_AUTHENTICATED = { anon: false, authenticated: true, service_role: false } as const;

export const EXPECTED_JOB_IDENTITY_ACL = Object.freeze({
  "public.disable_job_identity()": ONLY_AUTHENTICATED,
  "public.enable_job_identity()": ONLY_AUTHENTICATED,
  "public.job_text_valid(text,integer)": ONLY_AUTHENTICATED,
  "public.job_url_valid(text)": ONLY_AUTHENTICATED,
  "public.score_detail_valid(jsonb)": ONLY_AUTHENTICATED,
});

/** A linha guardada, vista como `postgres` (sem RLS): os quatro campos da identificação. */
export const JOB_IDENTITY_ROW_SQL = `
select json_build_object('score_detail', a.score_detail, 'job_company', a.job_company, 'job_title', a.job_title, 'job_url', a.job_url)
from public.analyses a where a.id = :'id'::uuid;
`;

/** As duas opções do usuário. */
export const JOB_IDENTITY_SETTINGS_SQL = `
select coalesce((select json_build_object('analysis_history', s.analysis_history, 'job_identity', s.job_identity)
  from public.user_settings s where s.user_id = :'uid'::uuid), 'null'::json);
`;
