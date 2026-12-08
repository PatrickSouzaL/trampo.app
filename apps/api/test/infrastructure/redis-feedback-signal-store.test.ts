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

// F1-OBS-02 (ADR-015, emenda da sessão 43; condições I-2 a I-6): a ligação análise → vaga por 24 h, o conjunto dos
// pseudônimos de quem disse que o fato veio errado e o DEL da entrada do cache. O valor que volta do Upstash é hostil.
const HASH = "ab".repeat(32);
const VOTER = "0123456789abcdef0123456789abcdef";
const CACHE_KEY = `jobfacts:v1:jf-p3-s1-n1-sel1-g4-b6000:${HASH}`;
const DAY = 86_400;
const CACHE_TTL = 864_000;

describe("linkCache: o SET NX da ligação análise → vaga (I-2)", () => {
  test("um comando só: o sha256 do texto na chave do id da análise, com o TTL dado", async () => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).linkCache(ID, HASH, DAY, signal())).resolves.toBe("gravada");
    expect(memory.log).toEqual([[["SET", `fb:cache:${ID}`, HASH, "NX", "EX", DAY]]]);
    expect(memory.store.ttlMs.get(`fb:cache:${ID}`)).toBe(DAY * 1_000);
  });

  test("a ligação que já existe não é sobrescrita; a falha do cliente é `indisponivel`", async () => {
    const memory = memoryRedis();
    memory.store.values.set(`fb:cache:${ID}`, "cd".repeat(32));
    await expect(createRedisFeedbackSignalStore(memory.redis).linkCache(ID, HASH, DAY, signal())).resolves.toBe("ja_existia");
    expect(memory.store.values.get(`fb:cache:${ID}`)).toBe("cd".repeat(32));
    memory.setMode({ kind: "lanca" });
    await expect(createRedisFeedbackSignalStore(memory.redis).linkCache(ID, HASH, DAY, signal())).resolves.toBe("indisponivel");
  });

  test.each([
    ["id fora da forma", "nao-e-uuid", HASH],
    ["hash curto", ID, "ab".repeat(31)],
    ["hash em maiúsculas", ID, "AB".repeat(32)],
    ["hash com sufixo", ID, `${HASH}:x`],
  ])("%s: `indisponivel`, sem comando", async (_name, id, hash) => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).linkCache(id, hash, DAY, signal())).resolves.toBe("indisponivel");
    expect(memory.log).toEqual([]);
  });
});

describe("flagCachedFacts: o pseudônimo no conjunto da vaga (I-3, I-4)", () => {
  test("sem a ligação (vencida ou nunca gravada): `sem_ligacao`, só a leitura", async () => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).flagCachedFacts(ID, VOTER, CACHE_TTL, signal())).resolves.toStrictEqual({ flag: "sem_ligacao" });
    expect(memory.log).toEqual([[["GET", `fb:cache:${ID}`]]]);
  });

  test("com a ligação: SADD do pseudônimo, EXPIRE de 10 dias, SCARD e o DEL da ligação, numa transação", async () => {
    const memory = memoryRedis();
    memory.store.values.set(`fb:cache:${ID}`, HASH);
    const store = createRedisFeedbackSignalStore(memory.redis);
    await expect(store.flagCachedFacts(ID, VOTER, CACHE_TTL, signal())).resolves.toStrictEqual({ flag: "marcada", textHash: HASH, voters: 1 });
    expect(memory.log).toEqual([
      [["GET", `fb:cache:${ID}`]],
      [
        ["SADD", `fb:ruim:${HASH}`, VOTER],
        ["EXPIRE", `fb:ruim:${HASH}`, CACHE_TTL],
        ["SCARD", `fb:ruim:${HASH}`],
        ["DEL", `fb:cache:${ID}`],
      ],
    ]);
    expect(memory.store.ttlMs.get(`fb:ruim:${HASH}`)).toBe(CACHE_TTL * 1_000);
    expect(memory.store.values.has(`fb:cache:${ID}`)).toBe(false);
  });

  test("o mesmo pseudônimo de novo conta uma vez; outro soma (I-4)", async () => {
    const memory = memoryRedis();
    const store = createRedisFeedbackSignalStore(memory.redis);
    const other = "fedcba9876543210fedcba9876543210";
    for (const [voter, expected] of [[VOTER, 1], [VOTER, 1], [other, 2]] as const) {
      memory.store.values.set(`fb:cache:${ID}`, HASH);
      await expect(store.flagCachedFacts(ID, voter, CACHE_TTL, signal())).resolves.toStrictEqual({ flag: "marcada", textHash: HASH, voters: expected });
    }
  });

  test.each([
    ["uma chave de cache inteira", CACHE_KEY],
    ["um hash curto", "ab".repeat(31)],
    ["um número", 7],
  ])("a ligação forjada (%s): `indisponivel`, sem o SADD", async (_name, forged) => {
    const memory = memoryRedis();
    memory.setMode({ kind: "altera", change: (replies: RedisValue[]) => (replies.length === 1 ? [forged] : replies) });
    await expect(createRedisFeedbackSignalStore(memory.redis).flagCachedFacts(ID, VOTER, CACHE_TTL, signal())).resolves.toStrictEqual({ flag: "indisponivel" });
    expect(memory.log).toHaveLength(1);
  });

  test.each<[string, MemoryMode]>([
    ["cliente nulo", { kind: "nulo" }],
    ["cliente que rejeita", { kind: "rejeita" }],
    ["leitura do tamanho errado", { kind: "altera", change: (replies: RedisValue[]) => (replies.length === 1 ? [HASH, HASH] : replies) }],
    ["SCARD que não é número", { kind: "altera", change: (replies: RedisValue[]) => (replies.length === 1 ? replies : [1, 1, "3", 1]) }],
    ["SCARD negativo", { kind: "altera", change: (replies: RedisValue[]) => (replies.length === 1 ? replies : [1, 1, -1, 1]) }],
    ["transação do tamanho errado", { kind: "altera", change: (replies: RedisValue[]) => (replies.length === 1 ? replies : replies.slice(0, 3)) }],
  ])("%s: `indisponivel`", async (_name, mode) => {
    const memory = memoryRedis();
    memory.store.values.set(`fb:cache:${ID}`, HASH);
    memory.setMode(mode);
    await expect(createRedisFeedbackSignalStore(memory.redis).flagCachedFacts(ID, VOTER, CACHE_TTL, signal())).resolves.toStrictEqual({ flag: "indisponivel" });
  });

  test.each([
    ["id fora da forma", "nao-e-uuid", VOTER],
    ["pseudônimo que parece um sub cru", ID, ID],
    ["pseudônimo curto", ID, VOTER.slice(1)],
  ])("%s: `indisponivel`, sem comando", async (_name, id, voter) => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).flagCachedFacts(id, voter, CACHE_TTL, signal())).resolves.toStrictEqual({ flag: "indisponivel" });
    expect(memory.log).toEqual([]);
  });
});

describe("invalidateCachedFacts: o DEL da entrada e do conjunto (I-6)", () => {
  test("a entrada existia: `removida`; as duas chaves numa transação", async () => {
    const memory = memoryRedis();
    memory.store.values.set(CACHE_KEY, "{}");
    memory.store.values.set(`fb:ruim:${HASH}`, "x");
    await expect(createRedisFeedbackSignalStore(memory.redis).invalidateCachedFacts(CACHE_KEY, HASH, signal())).resolves.toBe("removida");
    expect(memory.log).toEqual([
      [
        ["DEL", CACHE_KEY],
        ["DEL", `fb:ruim:${HASH}`],
      ],
    ]);
    expect(memory.store.values.has(CACHE_KEY)).toBe(false);
  });

  test("a entrada já tinha saído: `ausente`", async () => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).invalidateCachedFacts(CACHE_KEY, HASH, signal())).resolves.toBe("ausente");
  });

  test.each([
    ["chave de outra vaga", `jobfacts:v1:jf-p3-s1-n1-sel1-g4-b6000:${"cd".repeat(32)}`, HASH],
    ["chave fora do prefixo do cache", `fb:meta:${HASH}`, HASH],
    ["chave com curinga", `jobfacts:v1:*:${HASH}`, HASH],
    ["hash fora da forma", CACHE_KEY, "nao-e-hash"],
  ])("%s: `indisponivel`, sem comando", async (_name, key, hash) => {
    const memory = memoryRedis();
    await expect(createRedisFeedbackSignalStore(memory.redis).invalidateCachedFacts(key, hash, signal())).resolves.toBe("indisponivel");
    expect(memory.log).toEqual([]);
  });

  test.each<[string, MemoryMode]>([
    ["cliente nulo", { kind: "nulo" }],
    ["cliente que lança", { kind: "lanca" }],
    ["DEL com resposta inesperada", { kind: "altera", change: () => [2, 1] }],
    ["resposta do tamanho errado", { kind: "altera", change: () => [1] }],
  ])("%s: `indisponivel`", async (_name, mode) => {
    const memory = memoryRedis();
    memory.setMode(mode);
    await expect(createRedisFeedbackSignalStore(memory.redis).invalidateCachedFacts(CACHE_KEY, HASH, signal())).resolves.toBe("indisponivel");
  });
});
