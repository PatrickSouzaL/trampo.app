// F1-PORTAL-06 (ADR-031 §7.9 e §7.10; condições H1, H3, H4, H9 e PH13) contra o Supabase local do runner: a página do
// histórico que o portal lê (`GET /v1/account/analyses`) pelo `AccountService` e pelo store reais, contra o PostgREST real.
//
// As 45 análises do dono A nascem como `postgres` em 12 lotes (o gatilho põe o mesmo `now()` em cada lote: empates de
// microssegundo), e cada lote é envelhecido antes do seguinte (sempre menos de 90 dias). Os lotes de 3, 4 × 10 e 2
// deixam as duas fronteiras de página (a 20ª e a 40ª linha) no meio de um empate: o desempate é pelo id, e o `or` cru
// do cursor tem de andar sem repetição nem buraco. Cada 3ª análise ganha uma avaliação, e a página só pode trazer as
// dos próprios ids (o `in.(…)`). O dono B tem as dele; nenhum dos dois vê as linhas do outro (RLS, H1).
import { ACCOUNT_ANALYSES_PAGE_ROWS } from "@trampo/contracts/limits";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";

import { AccountService } from "../../src/application/index.js";
import { ACCOUNT_POSTGREST_CLIENT } from "../../src/composition/compose-app.js";
import { createSupabaseAccountStore } from "../../src/infrastructure/persistence/supabase-account-store.js";
import { createPostgrestUserClient } from "../../src/infrastructure/supabase/postgrest-user-client.js";
import { systemClock } from "../../src/infrastructure/time/system-clock.js";
import {
  AGE_PLANTED_BATCH_SQL,
  DELETE_USER_ANALYSES_SQL,
  EXPORT_ORDER_SQL,
  PLANT_ANALYSES_SQL,
  PLANT_FEEDBACK_EVERY_THIRD_SQL,
} from "./support/analyses-sql.js";
import { parseLocalStackEnv, type LocalStack } from "./support/local-stack-env.js";
import { enableAnalysisHistory, psqlJson, signUp, type StackUser } from "./support/local-stack.js";

const stack: LocalStack = parseLocalStackEnv(process.env);
/** 3 + 10 × 4 + 2 = 45: a 20ª linha cai no 6º lote e a 40ª no 11º, os dois de 4 linhas do mesmo instante. */
const BATCHES = [3, ...Array.from({ length: 10 }, () => 4), 2];
const TOTAL_A = 45;
const TOTAL_B = 3;
const OrderSchema = z.object({ analyses: z.array(z.uuid()), feedback: z.array(z.uuid()) });

let owner: StackUser;
let other: StackUser;
let expectedA: readonly string[];
let expectedB: readonly string[];

/** Planta os lotes do usuário, cada um envelhecido antes do seguinte (o lote k fica k + 1 dias no passado). */
function plant(user: StackUser, batches: readonly number[]): void {
  for (const [index, size] of batches.entries()) {
    expect(psqlJson(stack, PLANT_ANALYSES_SQL, { uid: user.userId, n: String(size) })).toMatchObject({ linhas: expect.any(Number) });
    expect(psqlJson(stack, AGE_PLANTED_BATCH_SQL, { uid: user.userId, idade: `${index + 1} days` })).toEqual({ linhas: size });
  }
}

beforeAll(async () => {
  owner = await signUp(stack);
  other = await signUp(stack);
  // Sem a opção ligada, o gatilho recusa o plantio também como `postgres` (ADR-031 §7.2 D6.3).
  for (const user of [owner, other]) expect(await enableAnalysisHistory(stack, user)).toEqual({ status: 200, body: "ligado" });
  plant(owner, BATCHES);
  plant(other, [TOTAL_B]);
  expect(psqlJson(stack, PLANT_FEEDBACK_EVERY_THIRD_SQL, { uid: owner.userId })).toEqual({ linhas: 15 });
  expect(psqlJson(stack, PLANT_FEEDBACK_EVERY_THIRD_SQL, { uid: other.userId })).toEqual({ linhas: 1 });
  expectedA = OrderSchema.parse(psqlJson(stack, EXPORT_ORDER_SQL, { uid: owner.userId })).analyses;
  expectedB = OrderSchema.parse(psqlJson(stack, EXPORT_ORDER_SQL, { uid: other.userId })).analyses;
}, 120_000);

afterAll(() => {
  for (const user of [owner, other]) psqlJson(stack, DELETE_USER_ANALYSES_SQL, { uid: user.userId });
});

const store = () =>
  createSupabaseAccountStore({
    client: createPostgrestUserClient({ url: new URL("/", stack.apiUrl), publishableKey: stack.publishableKey, ...ACCOUNT_POSTGREST_CLIENT }),
  });
const service = () =>
  new AccountService({ store: store(), criteria: { load: async () => ({ found: false }) }, identity: { read: async () => ({ ok: false }) }, clock: systemClock, now: () => Date.now() });
const subjectOf = (user: StackUser) => ({ userId: user.userId, accessToken: user.accessToken });

/** Todas as páginas do usuário pelo serviço, seguindo o `nextCursor`. */
async function walk(user: StackUser, start?: string) {
  const pages: Array<{ readonly ids: string[]; readonly feedback: Array<string | null>; readonly nextCursor: string | null }> = [];
  let cursor: string | undefined = start;
  for (let index = 0; index < 5; index += 1) {
    const outcome = await service().analyses(subjectOf(user), cursor);
    if (!outcome.ok) throw new Error(`a página ${index + 1} falhou`);
    expect(outcome.page.analysisHistory).toBe(true);
    pages.push({
      ids: outcome.page.analyses.map((item) => item.id),
      feedback: outcome.page.analyses.map((item) => (item.feedback === null ? null : `${item.feedback.agreement}:${item.feedback.reason ?? ""}`)),
      nextCursor: outcome.page.nextCursor,
    });
    if (outcome.page.nextCursor === null) return pages;
    cursor = outcome.page.nextCursor;
  }
  throw new Error("mais páginas do que o plantio");
}

describe("a página do histórico contra o PostgREST real (ADR-031 §7.9 e §7.10)", () => {
  test("o plantio: 45 análises de A em 12 lotes com empates nas duas fronteiras, e 3 de B", () => {
    expect(BATCHES.reduce((sum, size) => sum + size, 0)).toBe(TOTAL_A);
    expect(expectedA).toHaveLength(TOTAL_A);
    expect(expectedB).toHaveLength(TOTAL_B);
    expect(ACCOUNT_ANALYSES_PAGE_ROWS).toBe(20);
  });

  test("(H4) três páginas de 20, 20 e 5, na ordem do banco, sem repetição nem buraco nos empates de microssegundo", async () => {
    const pages = await walk(owner);
    expect(pages.map((page) => page.ids.length)).toEqual([20, 20, 5]);
    expect(pages.flatMap((page) => page.ids)).toEqual(expectedA);
    expect(pages.map((page) => page.nextCursor === null)).toEqual([false, false, true]);
  });

  test("(H9) as avaliações só dos ids da página: cada 3ª linha, com o motivo, e nenhuma nas outras", async () => {
    const pages = await walk(owner);
    const feedback = pages.flatMap((page) => page.feedback);
    expect(feedback).toEqual(expectedA.map((_id, index) => ((index + 1) % 3 === 0 ? "discordo:nota_alta_demais" : null)));
  });

  test("(H1) a RLS: B vê só as dele, e o cursor de A não alcança as linhas de A", async () => {
    const pagesB = await walk(other);
    expect(pagesB.flatMap((page) => page.ids)).toEqual(expectedB);
    const [firstA] = await walk(owner);
    // O cursor da 1ª página de A, usado por B: só posiciona a janela dentro das linhas de B (a comparação é de ordem).
    const crossed = await walk(other, firstA?.nextCursor as string);
    for (const id of crossed.flatMap((page) => page.ids)) expect(expectedB).toContain(id);
  });

  test("(H1) a segunda barreira: o token de B com o id de A no filtro não lê nada de A", async () => {
    const read = await store().analysesPage({ userId: owner.userId, accessToken: other.accessToken }, null, ACCOUNT_ANALYSES_PAGE_ROWS + 1);
    expect(read).toEqual({ found: true, rows: [] });
  });

  test("(H3) o cursor fora da forma não chega ao banco: o serviço recusa antes de qualquer leitura", async () => {
    const outcome = await service().analyses(subjectOf(owner), Buffer.from(JSON.stringify(["2026-11-20 10:00", "x"])).toString("base64url"));
    expect(outcome).toEqual({ ok: false, reason: "cursor_invalido" });
  });
});
