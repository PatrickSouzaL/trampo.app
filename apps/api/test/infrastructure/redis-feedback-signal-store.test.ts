// F1-OBS-04 (ADR-031 §7.11; condições O3, O4 e O6): os dois registros do sinal de "discordo" no Upstash. A meta é um
// `SET NX` com o TTL dado; o voto é o `SET NX` do `fb:voto` e a leitura da meta na mesma transação. A chave é só o id da
// análise (o servidor o gerou): nada do dono. Qualquer resposta fora do contrato é `indisponivel`; nunca rejeita.
import { describe, expect, test } from "vitest";

import { createRedisFeedbackSignalStore } from "../../src/infrastructure/feedback/redis-feedback-signal-store.js";
import type { RedisValue } from "../../src/infrastructure/redis/upstash-rest-client.js";
import { memoryRedis, type MemoryMode } from "./fakes/redis-store.js";

const ID = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
const META = '{"platform":"gupy","prompt":"p3"}';
const TTL = 7_776_000;
const signal = () => new AbortController().signal;

describe("writeMeta: o SET NX da meta com o TTL", () => {
  test("um comando só, com a chave do id da análise, o valor e o TTL dados", async () => {
    const memory = memoryRedis();
    const store = createRedisFeedbackSignalStore(memory.redis);
    await expect(store.writeMeta(ID, META, TTL, signal())).resolves.toBe("gravada");
    expect(memory.log).toEqual([[["SET", `fb:meta:${ID}`, META, "NX", "EX", TTL]]]);
    expect(memory.store.values.get(`fb:meta:${ID}`)).toBe(META);
    expect(memory.store.ttlMs.get(`fb:meta:${ID}`)).toBe(TTL * 1_000);
  });

  test("a chave que já existe não é sobrescrita: `ja_existia`", async () => {
    const memory = memoryRedis();
    memory.store.values.set(`fb:meta:${ID}`, "anterior");
    const store = createRedisFeedbackSignalStore(memory.redis);
    await expect(store.writeMeta(ID, META, TTL, signal())).resolves.toBe("ja_existia");
    expect(memory.store.values.get(`fb:meta:${ID}`)).toBe("anterior");
  });

  test.each<[string, MemoryMode]>([
    ["cliente nulo", { kind: "nulo" }],
    ["cliente que lança", { kind: "lanca" }],
    ["cliente que rejeita", { kind: "rejeita" }],
    ["resposta inesperada (um número)", { kind: "altera", change: () => [1] }],
    ["resposta do tamanho errado", { kind: "altera", change: (replies: RedisValue[]) => [...replies, "OK"] }],
  ])("%s: `indisponivel`", async (_name, mode) => {
    const memory = memoryRedis();
    memory.setMode(mode);
    await expect(createRedisFeedbackSignalStore(memory.redis).writeMeta(ID, META, TTL, signal())).resolves.toBe("indisponivel");
  });

  test.each(["", "nao-e-uuid", `${ID} `, ID.toUpperCase(), `${ID}:x`])("id fora da forma (%j): `indisponivel`, sem comando", async (id) => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).writeMeta(id, META, TTL, signal())).resolves.toBe("indisponivel");
    expect(memory.log).toEqual([]);
  });

  test("o signal dado chega ao cliente", async () => {
    const memory = memoryRedis();
    const given = signal();
    await createRedisFeedbackSignalStore(memory.redis).writeMeta(ID, META, TTL, given);
    expect(memory.signals).toEqual([given]);
  });
});

describe("vote: o SET NX do voto e a leitura da meta, numa transação", () => {
  test("1º voto: `primeiro`, com a meta crua; os dois comandos numa transação só", async () => {
    const memory = memoryRedis();
    memory.store.values.set(`fb:meta:${ID}`, META);
    const store = createRedisFeedbackSignalStore(memory.redis);
    await expect(store.vote(ID, TTL, signal())).resolves.toStrictEqual({ vote: "primeiro", meta: META });
    expect(memory.log).toEqual([
      [
        ["SET", `fb:voto:${ID}`, "1", "NX", "EX", TTL],
        ["GET", `fb:meta:${ID}`],
      ],
    ]);
    expect(memory.store.ttlMs.get(`fb:voto:${ID}`)).toBe(TTL * 1_000);
  });

  test("2º voto da mesma análise: `repetido` (O3)", async () => {
    const memory = memoryRedis();
    const store = createRedisFeedbackSignalStore(memory.redis);
    await expect(store.vote(ID, TTL, signal())).resolves.toStrictEqual({ vote: "primeiro", meta: null });
    await expect(store.vote(ID, TTL, signal())).resolves.toStrictEqual({ vote: "repetido", meta: null });
  });

  test("sem a meta (chave ausente ou vencida): a meta nula", async () => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).vote(ID, TTL, signal())).resolves.toStrictEqual({ vote: "primeiro", meta: null });
  });

  test.each<[string, MemoryMode]>([
    ["cliente nulo", { kind: "nulo" }],
    ["cliente que lança", { kind: "lanca" }],
    ["cliente que rejeita", { kind: "rejeita" }],
    ["voto com resposta inesperada", { kind: "altera", change: (replies: RedisValue[]) => [1, replies[1] ?? null] }],
    ["meta com resposta que não é texto", { kind: "altera", change: (replies: RedisValue[]) => [replies[0] ?? null, 7] }],
    ["resposta do tamanho errado", { kind: "altera", change: (replies: RedisValue[]) => [replies[0] ?? null] }],
  ])("%s: `indisponivel`", async (_name, mode) => {
    const memory = memoryRedis();
    memory.setMode(mode);
    await expect(createRedisFeedbackSignalStore(memory.redis).vote(ID, TTL, signal())).resolves.toStrictEqual({ vote: "indisponivel" });
  });

  test("id fora da forma: `indisponivel`, sem comando", async () => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).vote("nao-e-uuid", TTL, signal())).resolves.toStrictEqual({ vote: "indisponivel" });
    expect(memory.log).toEqual([]);
  });

  test("nenhum argumento leva algo além do id da análise e das constantes", async () => {
    const memory = memoryRedis();
    const store = createRedisFeedbackSignalStore(memory.redis);
    await store.writeMeta(ID, META, TTL, signal());
    await store.vote(ID, TTL, signal());
    const keys = memory.log.flat().map((command) => String(command[1]));
    expect(keys).toEqual([`fb:meta:${ID}`, `fb:voto:${ID}`, `fb:meta:${ID}`]);
  });
});
