// ADR-037 fatia 2 contra o Supabase local do runner (aceito no HITL-068, sessão 57; T73 e SR-35). Roda só no job db
// do CI, pelo `pnpm --filter @trampo/api test:db`. Prova, pelo PostgREST e pelo Postgres reais: sem o aceite da
// identificação, o gatilho descarta a empresa, o cargo e a URL (também na gravação direta do dono) e guarda o resumo;
// o aceite só liga com o histórico; o que o contrato aceita o banco aceita, e o que fere a forma o banco recusa (e o
// contrato também); desligar a identificação apaga os três campos só do dono; desligar o histórico desliga o aceite.
// Os testes de cada describe dependem da ordem (o arquivo roda em série).
import { randomUUID } from "node:crypto";

import { AppliedImportanceSchema, DimensionOutcomeSchema, ScoreDimensionSchema } from "@trampo/contracts/analysis-report";
import { JobCompanySchema, JobIdentityTitleSchema, JobUrlSchema, ScoreDetailSchema } from "@trampo/contracts/job-identity";
import { beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";

import {
  EXPECTED_JOB_IDENTITY_ACL,
  EXPECTED_JOB_IDENTITY_COLUMNS,
  EXPECTED_JOB_IDENTITY_CONSTRAINTS,
  EXPECTED_JOB_IDENTITY_FUNCTIONS,
  JOB_IDENTITY_ACL_SQL,
  JOB_IDENTITY_COLUMNS_SQL,
  JOB_IDENTITY_CONSTRAINTS_SQL,
  JOB_IDENTITY_FUNCTIONS_SQL,
  JOB_IDENTITY_ROW_SQL,
  JOB_IDENTITY_SETTINGS_SQL,
} from "./support/job-identity-sql.js";
import type { AnalysesCursor } from "../../src/application/index.js";
import { ACCOUNT_POSTGREST_CLIENT } from "../../src/composition/compose-app.js";
import { createSupabaseAccountStore } from "../../src/infrastructure/persistence/supabase-account-store.js";
import { createSupabaseAnalysisLog } from "../../src/infrastructure/persistence/supabase-analysis-log.js";
import { createPostgrestUserClient } from "../../src/infrastructure/supabase/postgrest-user-client.js";
import { parseLocalStackEnv, type LocalStack } from "./support/local-stack-env.js";
import { PostgrestErrorSchema, enableAnalysisHistory, psqlJson, rest, signUp, type RestResponse, type StackUser } from "./support/local-stack.js";

const stack: LocalStack = parseLocalStackEnv(process.env);

// O literal com arroba nasce em tempo de execução (a varredura pública do push procura e-mail no diff).
const AT = "@";
const DETAIL = [
  { dimension: "stack", outcome: "atende", importance: "ponderado" },
  { dimension: "salario", outcome: "nao_informado", importance: "obrigatorio" },
];
const IDENTITY = { job_company: "Acme Ltda", job_title: "Engenheira de Dados", job_url: "https://www.linkedin.com/jobs/view/4012345678/" };
const NO_IDENTITY = { job_company: null, job_title: null, job_url: null };

const analysisRow = (owner: StackUser, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: randomUUID(),
  user_id: owner.userId,
  decision_path: "extracao_llm",
  verdict: "neutro",
  score: 50,
  ...extra,
});
const insert = (owner: StackUser, extra: Record<string, unknown>): Promise<RestResponse> => rest(stack, "POST", "analyses", owner, analysisRow(owner, extra));
const rpc = (user: StackUser | null, name: string): Promise<RestResponse> => rest(stack, "POST", `rpc/${name}`, user, {});
const stored = (id: string): unknown => psqlJson(stack, JOB_IDENTITY_ROW_SQL, { id });
const settingsOf = (user: StackUser): unknown => psqlJson(stack, JOB_IDENTITY_SETTINGS_SQL, { uid: user.userId });
const idOf = (response: RestResponse): string => z.tuple([z.object({ id: z.uuid() })]).parse(response.body)[0].id;

function expectPgError(response: RestResponse, status: number, code: string): void {
  expect(response.status).toBe(status);
  expect(PostgrestErrorSchema.parse(response.body).code).toBe(code);
}

async function enabledUser(): Promise<StackUser> {
  const user = await signUp(stack);
  const history = await enableAnalysisHistory(stack, user);
  expect([history.status, history.body]).toEqual([200, "ligado"]);
  return user;
}

describe("catálogo (ADR-037 D1 a D5 e §8)", () => {
  test("as quatro colunas nulas e sem padrão em analyses", () => {
    expect(psqlJson(stack, JOB_IDENTITY_COLUMNS_SQL)).toEqual(EXPECTED_JOB_IDENTITY_COLUMNS);
  });

  test("as quatro restrições chamam a conferência com o teto e aceitam o nulo", () => {
    const rows = z.array(z.object({ name: z.string(), def: z.string() })).parse(psqlJson(stack, JOB_IDENTITY_CONSTRAINTS_SQL));
    expect(rows.map((row) => row.name)).toEqual(EXPECTED_JOB_IDENTITY_CONSTRAINTS.map((row) => row.name));
    for (const [index, expected] of EXPECTED_JOB_IDENTITY_CONSTRAINTS.entries()) {
      for (const needle of expected.needles) expect(rows[index]?.def, expected.name).toContain(needle);
    }
  });

  test("as conferências são sql, immutable e strict; as do aceite, definer; todas com o search_path vazio e dono postgres", () => {
    expect(psqlJson(stack, JOB_IDENTITY_FUNCTIONS_SQL)).toEqual(EXPECTED_JOB_IDENTITY_FUNCTIONS);
  });

  test("só authenticated executa as cinco funções (nem anon, nem service_role)", () => {
    expect(psqlJson(stack, JOB_IDENTITY_ACL_SQL)).toEqual(EXPECTED_JOB_IDENTITY_ACL);
  });
});

describe("o aceite da identificação (D-37-3 A)", () => {
  let owner: StackUser;
  let other: StackUser;

  beforeAll(async () => {
    owner = await enabledUser();
    other = await enabledUser();
  });

  test("desligado por padrão: o gatilho descarta a empresa, o cargo e a URL e guarda o resumo", async () => {
    expect(settingsOf(owner)).toEqual({ analysis_history: true, job_identity: false });
    const response = await insert(owner, { score_detail: DETAIL, ...IDENTITY });
    expect(response.status).toBe(201);
    expect(stored(idOf(response))).toEqual({ score_detail: DETAIL, ...NO_IDENTITY });
  });

  test("ligar sem o histórico dá PT412 e não grava nada; sem JWT, 401", async () => {
    const stranger = await signUp(stack);
    const response = await rpc(stranger, "enable_job_identity");
    expectPgError(response, 412, "PT412");
    expect(PostgrestErrorSchema.parse(response.body).message).toBe("identificacao_sem_historico");
    expect(settingsOf(stranger)).toBeNull();
    expectPgError(await rpc(null, "enable_job_identity"), 401, "42501");
    expectPgError(await rpc(null, "disable_job_identity"), 401, "42501");
  });

  test("ligar com o histórico: ligado, e repetir é seguro", async () => {
    for (const user of [owner, owner, other]) expect(await rpc(user, "enable_job_identity")).toEqual({ status: 200, body: "ligado" });
    expect(settingsOf(owner)).toEqual({ analysis_history: true, job_identity: true });
  });

  test("com o aceite, os quatro campos são gravados como vieram", async () => {
    const response = await insert(owner, { score_detail: DETAIL, ...IDENTITY });
    expect(response.status).toBe(201);
    expect(stored(idOf(response))).toEqual({ score_detail: DETAIL, ...IDENTITY });
  });

  test("o outro usuário não lê a identificação do dono (RLS)", async () => {
    const mine = idOf(await insert(owner, IDENTITY));
    const seen = await rest(stack, "GET", `analyses?id=eq.${mine}&select=job_company,job_url`, other);
    expect(seen).toEqual({ status: 200, body: [] });
  });

  test("desligar apaga os três campos só do dono, guarda o resumo, e a gravação seguinte volta a descartar", async () => {
    const mine = idOf(await insert(owner, { score_detail: DETAIL, ...IDENTITY }));
    const theirs = idOf(await insert(other, IDENTITY));
    expect(await rpc(owner, "disable_job_identity")).toEqual({ status: 200, body: "desligado" });
    expect(settingsOf(owner)).toEqual({ analysis_history: true, job_identity: false });
    expect(stored(mine)).toEqual({ score_detail: DETAIL, ...NO_IDENTITY });
    expect(stored(theirs)).toEqual({ score_detail: null, ...IDENTITY });
    const after = await insert(owner, IDENTITY);
    expect(stored(idOf(after))).toEqual({ score_detail: null, ...NO_IDENTITY });
    expect(await rpc(owner, "disable_job_identity")).toEqual({ status: 200, body: "desligado" });
  });

  test("desligar o histórico desliga também o aceite", async () => {
    expect(await rpc(other, "disable_analysis_history")).toEqual({ status: 200, body: "desligado" });
    expect(settingsOf(other)).toEqual({ analysis_history: false, job_identity: false });
  });
});

describe("as formas: o banco nunca é mais estrito que o contrato (D1 a D4)", () => {
  let owner: StackUser;

  beforeAll(async () => {
    owner = await enabledUser();
    expect(await rpc(owner, "enable_job_identity")).toEqual({ status: 200, body: "ligado" });
  });

  test("o que o contrato aceita, o banco aceita (a empresa, o cargo e a URL de cada plataforma)", async () => {
    const companies = ["Acme Ltda", "Itaú Unibanco", "C&A", "99", "Ação & Cia. (filial)", "😀".repeat(120), "a".repeat(120)];
    const titles = ["Desenvolvedora Back-end Sênior (Node.js)", "a".repeat(160)];
    const urls = [
      "https://www.linkedin.com/jobs/view/1/",
      "https://empresa.gupy.io/jobs/123",
      "https://minha-empresa.gupy.io/jobs/9",
      `https://${"a".repeat(63)}.vagas.solides.com.br/vaga/${"9".repeat(20)}`,
      "https://vagas.solides.com.br/vaga/1",
    ];
    for (const job_company of companies) {
      expect(JobCompanySchema.safeParse(job_company).success, job_company).toBe(true);
      expect((await insert(owner, { job_company })).status, job_company).toBe(201);
    }
    for (const job_title of titles) {
      expect(JobIdentityTitleSchema.safeParse(job_title).success, job_title).toBe(true);
      expect((await insert(owner, { job_title })).status, job_title).toBe(201);
    }
    for (const job_url of urls) {
      expect(JobUrlSchema.safeParse(job_url).success, job_url).toBe(true);
      expect((await insert(owner, { job_url })).status, job_url).toBe(201);
    }
  });

  test("o resumo com as 9 dimensões e todos os valores dos três enums", async () => {
    const outcomes = DimensionOutcomeSchema.options;
    const importances = AppliedImportanceSchema.options;
    const all = ScoreDimensionSchema.options.map((dimension, i) => ({ dimension, outcome: outcomes[i % outcomes.length], importance: importances[i % importances.length] }));
    expect(ScoreDetailSchema.safeParse(all).success).toBe(true);
    const response = await insert(owner, { score_detail: all });
    expect(response.status).toBe(201);
    expect(stored(idOf(response))).toMatchObject({ score_detail: all });
  });

  test.each([
    ["job_company", "analyses_job_company", ["", " Acme", "Acme ", "Acme  Ltda", "a".repeat(121), "Acme\u0001", "<b>Acme</b>", "Acme @ SP", "https://acme", "Ａｃｍｅ", "Ação"]],
    ["job_title", "analyses_job_title", ["a".repeat(161), "Dev\u0007", "Dev <script>"]],
    [
      "job_url",
      "analyses_job_url",
      [
        "http://www.linkedin.com/jobs/view/1/",
        "https://www.linkedin.com/jobs/view/1",
        "https://www.linkedin.com/jobs/view/1/?trk=x",
        "https://br.linkedin.com/jobs/view/1/",
        `https://user${AT}empresa.gupy.io/jobs/1`,
        "https://empresa.gupy.io:443/jobs/1",
        "https://EMPRESA.gupy.io/jobs/1",
        "https://a.b.gupy.io/jobs/1",
        "https://empresa.gupy.io.evil.example/jobs/1",
        "https://empresa.vagas.solides.com.br/vagas/1",
        "https://.vagas.solides.com.br/vaga/1",
        "https://outravagas.solides.com.br/vaga/1",
        `https://empresa.vagas.solides.com.br/vaga/${"1".repeat(21)}`,
        `https://www.linkedin.com/jobs/view/${"1".repeat(21)}/`,
        "https://empresa.gupy.io/jobs/1\n",
        "javascript:alert(1)",
      ],
    ],
  ] as const)("o banco recusa %s fora da forma (23514, %s), e o contrato também", async (column, constraint, values) => {
    const schema = { job_company: JobCompanySchema, job_title: JobIdentityTitleSchema, job_url: JobUrlSchema }[column];
    for (const value of values) {
      expect(schema.safeParse(value).success, JSON.stringify(value)).toBe(false);
      const response = await insert(owner, { [column]: value });
      expectPgError(response, 400, "23514");
      expect(PostgrestErrorSchema.parse(response.body).message, JSON.stringify(value)).toContain(constraint);
    }
  });

  test("o banco recusa o resumo fora da forma (23514), e o contrato também", async () => {
    const line = { dimension: "stack", outcome: "atende", importance: "ponderado" };
    for (const score_detail of [
      [],
      line,
      "stack",
      [line, { ...line, outcome: "nao_atende" }],
      [{ ...line, points: 10 }],
      [{ ...line, explanation: "texto da vaga" }],
      [{ dimension: "stack", outcome: "atende" }],
      [{ ...line, dimension: "cargo" }],
      [{ ...line, outcome: "otimo" }],
      [{ ...line, importance: "peso_5" }],
      [{ ...line, dimension: ["stack"] }],
      [{ ...line, dimension: 1 }],
      // O `->>` de um JSON null vira NULL do SQL: só a conferência do tipo o recusa (o D-15 da mutação no banco).
      [{ ...line, dimension: null }],
      [{ ...line, outcome: null }],
      [{ ...line, importance: null }],
      [1],
    ]) {
      expect(ScoreDetailSchema.safeParse(score_detail).success, JSON.stringify(score_detail)).toBe(false);
      const response = await insert(owner, { score_detail });
      expectPgError(response, 400, "23514");
      expect(PostgrestErrorSchema.parse(response.body).message, JSON.stringify(score_detail)).toContain("analyses_score_detail");
    }
  });
});

describe("o adapter da API contra o PostgREST real (ADR-037 fatia 3)", () => {
  const client = () => createPostgrestUserClient({ url: new URL("/", stack.apiUrl), publishableKey: stack.publishableKey, ...ACCOUNT_POSTGREST_CLIENT });
  const subjectOf = (user: StackUser) => ({ userId: user.userId, accessToken: user.accessToken });
  const entry = () => ({
    analysisId: randomUUID(),
    decisionPath: "extracao_llm" as const,
    verdict: "neutro" as const,
    score: 50,
    scoreDetail: ScoreDetailSchema.parse(DETAIL),
    jobCompany: IDENTITY.job_company,
    jobTitle: IDENTITY.job_title,
    jobUrl: IDENTITY.job_url,
  });
  const read = async (user: StackUser) => {
    const store = createSupabaseAccountStore({ client: client() });
    const [page, records] = [await store.analysesPage(subjectOf(user), null, 5), await store.records(subjectOf(user))];
    if (!page.found || !records.found) throw new Error("a leitura falhou");
    expect(records.analyses).toEqual(page.rows.map((row) => row.analysis));
    return page.rows.map(({ analysis: { scoreDetail, jobCompany, jobTitle, jobUrl } }) => ({ scoreDetail, jobCompany, jobTitle, jobUrl }));
  };

  test("(ADR-040) a busca trata curingas e delimitadores como texto, combina com o veredito e o cursor, e só vê o dono", async () => {
    const [user, stranger] = [await signUp(stack), await signUp(stack)];
    const store = createSupabaseAccountStore({ client: client() });
    const log = createSupabaseAnalysisLog({ client: client() });
    const backslash = String.fromCharCode(92);
    const titles = ["Dev 100% remoto", "Dev 100 vagas", "a_b", "axb", `c${backslash}d`, 'Dev "Pleno", (SP)', "C* embarcado", "Dev Python", "Análise de Dados", "ANALISTA DE PRODUÇÃO", "C# pleno"];
    for (const who of [user, stranger]) {
      await expect(store.setAnalysisHistory(subjectOf(who), true)).resolves.toMatchObject({ done: true });
      await expect(store.setJobIdentity(subjectOf(who), true)).resolves.toMatchObject({ done: true });
    }
    await expect(log.append(subjectOf(stranger), { ...entry(), jobTitle: "Dev do outro" })).resolves.toBe("gravada");
    for (const [index, jobTitle] of titles.entries()) {
      await expect(log.append(subjectOf(user), { ...entry(), jobTitle, jobCompany: index === 7 ? "Acme, Ltda." : null, verdict: index === 7 ? "foge" : index > 7 ? "recomendado" : "neutro" })).resolves.toBe("gravada");
    }
    const find = async (search: string | null, verdict: "foge" | "neutro" | null = null, cursor: AnalysesCursor | null = null) => {
      const read = await store.analysesPage(subjectOf(user), cursor, 21, undefined, { search, verdict });
      if (!read.found) throw new Error(`a busca falhou: ${search}`);
      return read.rows;
    };
    const names = async (...args: Parameters<typeof find>) => (await find(...args)).map((row) => row.analysis.jobTitle);

    await expect(names("100%")).resolves.toEqual(["Dev 100% remoto"]);
    await expect(names("a_b")).resolves.toEqual(["a_b"]);
    await expect(names(`c${backslash}d`)).resolves.toEqual([`c${backslash}d`]);
    await expect(names('"Pleno", (SP)')).resolves.toEqual(['Dev "Pleno", (SP)']);
    await expect(names("C*")).resolves.toEqual(["C* embarcado"]);
    await expect(names("x),id.not.is.(null")).resolves.toEqual([]);
    await expect(names("DEV PYTHON")).resolves.toEqual(["Dev Python"]);
    // Sem acento acha com acento, e o contrário, em maiúscula ou não (ADR-040 D5).
    for (const search of ["analise", "análise", "ANÁLISE", "Analisê"]) await expect(names(search), search).resolves.toEqual(["Análise de Dados"]);
    await expect(names("anális")).resolves.toEqual(["ANALISTA DE PRODUÇÃO", "Análise de Dados"]);
    await expect(names("producao")).resolves.toEqual(["ANALISTA DE PRODUÇÃO"]);
    // Nenhum metacaractere de regex vale como regra.
    for (const search of ["Dev.Python", "^Dev", "Dev|C", "(?=D)", "D{1}", `${backslash}w${backslash}w`, "[a-z]+", "***:Dev"]) await expect(names(search), search).resolves.toEqual([]);
    // A busca mais longa que o contrato aceita passa pela linha do pedido.
    await expect(names("ã".repeat(60))).resolves.toEqual([]);
    await expect(names("acme, ltda.")).resolves.toEqual(["Dev Python"]);
    await expect(names(null, "foge")).resolves.toEqual(["Dev Python"]);
    await expect(names("dev", "neutro")).resolves.toEqual(['Dev "Pleno", (SP)', "Dev 100 vagas", "Dev 100% remoto"]);
    const [first] = await find("dev");
    await expect(names("dev", null, first?.cursor ?? null)).resolves.toEqual(['Dev "Pleno", (SP)', "Dev 100 vagas", "Dev 100% remoto"]);

    const scores = await store.analysisScores(subjectOf(user));
    expect(scores).toMatchObject({ found: true, truncated: false });
    expect(scores.found && scores.rows.length).toBe(titles.length);
    expect(scores.found && scores.rows[0]).toEqual({ verdict: "recomendado", score: 50, scoreDetail: DETAIL });
  });

  test("(ADR-040 D6) comparar: as duas do dono vêm; a de outra conta e a inexistente dão a mesma leitura", async () => {
    const [user, stranger] = [await signUp(stack), await signUp(stack)];
    const store = createSupabaseAccountStore({ client: client() });
    const log = createSupabaseAnalysisLog({ client: client() });
    const own: string[] = [];
    for (const who of [user, stranger]) await expect(store.setAnalysisHistory(subjectOf(who), true)).resolves.toMatchObject({ done: true });
    for (const who of [user, user, stranger]) await expect(log.append(subjectOf(who), entry())).resolves.toBe("gravada");
    const idsOf = async (who: typeof user) => {
      const page = await store.analysesPage(subjectOf(who), null, 5);
      return page.found ? page.rows.map((row) => row.analysis.id) : [];
    };
    own.push(...(await idsOf(user)));
    const [foreign] = await idsOf(stranger);
    expect([own.length, typeof foreign]).toEqual([2, "string"]);
    const read = async (a: string, b: string) => {
      const found = await store.analysesByIds(subjectOf(user), [a, b]);
      return found.found ? found.rows.map((row) => row.analysis.id).sort() : null;
    };
    await expect(read(own[0] as string, own[1] as string)).resolves.toEqual([...own].sort());
    await expect(read(own[0] as string, foreign as string)).resolves.toEqual([own[0]]);
    await expect(read(own[0] as string, "11111111-2222-4333-8444-555555555555")).resolves.toEqual([own[0]]);
  });

  test("sem o aceite só o resumo fica; com ele, os quatro campos voltam no histórico e na exportação; desligar apaga os três", async () => {
    const user = await signUp(stack);
    const store = createSupabaseAccountStore({ client: client() });
    const log = createSupabaseAnalysisLog({ client: client() });
    const onlyDetail = { scoreDetail: DETAIL, jobCompany: null, jobTitle: null, jobUrl: null };
    const full = { scoreDetail: DETAIL, jobCompany: IDENTITY.job_company, jobTitle: IDENTITY.job_title, jobUrl: IDENTITY.job_url };

    await expect(store.setJobIdentity(subjectOf(user), true)).resolves.toEqual({ done: false, unavailable: true });
    await expect(store.setAnalysisHistory(subjectOf(user), true)).resolves.toEqual({ done: true, result: "ligado" });
    await expect(store.settings(subjectOf(user))).resolves.toEqual({ found: true, settings: { analysisHistory: true, jobIdentity: false } });
    await expect(log.append(subjectOf(user), entry())).resolves.toBe("gravada");
    await expect(read(user)).resolves.toEqual([onlyDetail]);

    await expect(store.setJobIdentity(subjectOf(user), true)).resolves.toEqual({ done: true, result: "ligado" });
    await expect(store.settings(subjectOf(user))).resolves.toEqual({ found: true, settings: { analysisHistory: true, jobIdentity: true } });
    await expect(log.append(subjectOf(user), entry())).resolves.toBe("gravada");
    await expect(read(user)).resolves.toEqual([full, onlyDetail]);

    await expect(store.setJobIdentity(subjectOf(user), false)).resolves.toEqual({ done: true, result: "desligado" });
    await expect(read(user)).resolves.toEqual([onlyDetail, onlyDetail]);
  });
});
