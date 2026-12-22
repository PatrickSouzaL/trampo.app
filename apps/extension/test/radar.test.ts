// O radar de vagas (ADR-039 D1 a D3 e §4): a espera de 3,5 s, uma espera por vaga na sessão, o ponto e a nota no ícone, a
// memória só com a URL canônica, o hash e a nota, e o que a apaga (desligar o site, sair e entrar).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { CapturedJob } from "../src/capture/capture";
import type { WorkerToPanel } from "../src/messaging/protocol";
import type { SessionStore } from "../src/messaging/session-store";
import type { PanelPort } from "../src/messaging/worker-port";
import { RADAR_ORIGINS, RADAR_PLATFORMS, radarPlatformOf, type RadarPlatform } from "../src/radar/platforms";
import { RADAR_MAX_JOBS, RADAR_WAIT_MS, RadarMemorySchema, type RadarTab, createRadarService, grantedPlatforms } from "../src/radar/radar-service";

const GUPY = (n: number) => `https://empresa.gupy.io/jobs/${n}`;
const LINKEDIN = "https://www.linkedin.com/jobs/view/77/";
const JOB: CapturedJob = { tabId: 1, capturedAt: 1, platform: "gupy", extractorVersion: "gu2", text: "CANARIO-TEXTO da vaga ".repeat(20), truncated: false, company: "CANARIO-EMPRESA", url: GUPY(1) };
/** Um hash de mentira, com a forma do de verdade: o tamanho do texto. */
const hash = (text: string): string => String(text.length).padStart(64, "0");

function setup(on: readonly RadarPlatform[] = RADAR_PLATFORMS) {
  type Memory = ReturnType<typeof RadarMemorySchema.parse>;
  const world = { on: [...on], tabs: [] as RadarTab[], memory: undefined as Memory | undefined, session: true, job: undefined as CapturedJob | undefined };
  const marks: Array<[number, unknown]> = [];
  const store = {
    get: vi.fn(async () => world.memory),
    set: vi.fn(async (value: Memory) => void (world.memory = RadarMemorySchema.parse(value))),
    remove: vi.fn(async () => void (world.memory = undefined)),
  } satisfies SessionStore<typeof RadarMemorySchema>;
  const digest = vi.fn(async (text: string) => hash(text));
  const radar = createRadarService({
    store,
    enabled: async () => [...world.on],
    tabs: async () => [...world.tabs],
    mark: (tabId, mark) => void marks.push([tabId, mark]),
    hasSession: async () => world.session,
    job: async () => world.job,
    digest,
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const last = (tabId: number) => marks.filter(([id]) => id === tabId).at(-1)?.[1];
  const go = (tabId: number, url: string | undefined) => {
    world.tabs = [...world.tabs.filter((t) => t.id !== tabId), { id: tabId, url }];
    radar.seen(tabId, url);
  };
  return { radar, world, marks, store, digest, settle, last, go };
}

function fakePort() {
  const received: WorkerToPanel[] = [];
  const port = { name: "p", postMessage: (m) => void received.push(m), disconnect: vi.fn(), onMessage: { addListener: vi.fn() }, onDisconnect: { addListener: vi.fn() } } satisfies PanelPort;
  return { port, received };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("as plataformas (D1)", () => {
  test("a lista fechada, congelada, e a plataforma de cada URL canônica", () => {
    expect(RADAR_ORIGINS).toEqual({ linkedin: "https://www.linkedin.com/*", gupy: "https://*.gupy.io/*", solides: "https://*.solides.com.br/*" });
    expect(Object.isFrozen(RADAR_ORIGINS)).toBe(true);
    expect([LINKEDIN, GUPY(1), "https://vagas.solides.com.br/vaga/1"].map(radarPlatformOf)).toEqual(["linkedin", "gupy", "solides"]);
  });

  test("só as concedidas pelo navegador, na ordem da lista", async () => {
    expect(await grantedPlatforms(async (p) => p !== "gupy")).toEqual(["linkedin", "solides"]);
  });
});

describe("a espera (D3)", () => {
  test("o ponto só aparece aos 3,5 s na mesma vaga, e a memória guarda só a URL canônica", async () => {
    const { radar, world, last, go } = setup();
    void radar;
    go(1, `${GUPY(1)}?utm_source=CANARIO`);
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS - 1);
    expect(last(1)).toBeNull();
    expect(world.memory).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(RADAR_WAIT_MS).toBe(3_500);
    expect(last(1)).toBe("vaga");
    expect(world.memory).toEqual({ vagas: [{ url: GUPY(1), texto: null, nota: null }] });
  });

  test("trocar de vaga zera a espera: rolar a lista não dispara nada", async () => {
    const { world, marks, last, go } = setup();
    for (const n of [1, 2, 3]) {
      go(1, GUPY(n));
      await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS - 1);
    }
    expect(marks.every(([, mark]) => mark === null)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(last(1)).toBe("vaga");
    expect(world.memory?.vagas.map((v) => v.url)).toEqual([GUPY(3)]);
  });

  test("os eventos repetidos da mesma vaga não recomeçam a espera nem disparam em dobro", async () => {
    const { store, marks, go } = setup();
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(2_000);
    go(1, `${GUPY(1)}?x=1`);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(marks).toEqual([[1, null], [1, "vaga"]]);
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS * 2);
    expect(store.set).toHaveBeenCalledTimes(1);
  });

  test("sair da vaga e voltar, por outra vaga ou pela busca, recomeça a espera do zero", async () => {
    for (const meio of [GUPY(2), "https://empresa.gupy.io/"]) {
      const { last, go } = setup();
      go(1, GUPY(1));
      await vi.advanceTimersByTimeAsync(1_000);
      go(1, meio);
      await vi.advanceTimersByTimeAsync(1_000);
      go(1, GUPY(1));
      await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS - 1);
      expect(last(1), meio).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(last(1), meio).toBe("vaga");
    }
  });

  test("sair da vaga já avisada para a busca do mesmo site apaga o ponto (a navegação de SPA não o limpa)", async () => {
    const { last, go } = setup();
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(last(1)).toBe("vaga");
    go(1, "https://empresa.gupy.io/");
    expect(last(1)).toBeNull();
  });

  test("a vaga já vista na sessão volta com o ponto na hora, sem outra espera nem outra entrada", async () => {
    const { store, settle, last, go } = setup();
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    go(2, GUPY(1));
    await settle();
    expect(last(2)).toBe("vaga");
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(store.set).toHaveBeenCalledTimes(1);
  });

  test("busca, feed, site fora da lista e aba sem URL não contam, e saem da vaga na hora", async () => {
    const { world, marks, last, go } = setup();
    for (const url of ["https://www.linkedin.com/feed/", "https://empresa.gupy.io/", "https://outro.test/jobs/1", undefined]) {
      go(1, url);
      await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    }
    expect(marks).toEqual([]);
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(1_000);
    go(1, "https://empresa.gupy.io/");
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(last(1)).toBeNull();
    expect(world.memory).toBeUndefined();
  });

  test("a aba fechada na espera não dispara; cada aba tem a sua espera", async () => {
    const { radar, last, go } = setup();
    go(1, GUPY(1));
    go(2, GUPY(2));
    radar.tabClosed(1);
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect([last(1), last(2)]).toEqual([null, "vaga"]);
  });

  test("site desligado: a URL que o activeTab entrega não vira aviso nem memória", async () => {
    const { world, last, go } = setup(["linkedin"]);
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(last(1)).toBeNull();
    expect(world.memory).toBeUndefined();
  });

  test("a vaga que troca enquanto a memória é lida não recebe o aviso da anterior", async () => {
    const { store, world, last, go } = setup();
    let release = (): void => undefined;
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS - 1);
    store.get.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(undefined))));
    await vi.advanceTimersByTimeAsync(1);
    go(1, GUPY(2));
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(last(1)).toBeNull();
    expect(world.memory).toBeUndefined();
  });

  test("a memória com falha não trava a fila: a vaga seguinte ainda é avisada", async () => {
    const { store, last, go } = setup();
    store.get.mockRejectedValueOnce(new Error("CANARIO"));
    store.get.mockRejectedValueOnce(new Error("CANARIO"));
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    go(1, GUPY(2));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(last(1)).toBe("vaga");
  });

  test("no teto de 200, sai a mais antiga", async () => {
    const { world, go } = setup();
    world.memory = { vagas: Array.from({ length: RADAR_MAX_JOBS }, (_, i) => ({ url: GUPY(i + 1000), texto: null, nota: null })) };
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(RADAR_MAX_JOBS).toBe(200);
    expect(world.memory.vagas).toHaveLength(200);
    expect([world.memory.vagas[0]?.url, world.memory.vagas.at(-1)?.url]).toEqual([GUPY(1001), GUPY(1)]);
  });
});

describe("a nota da vaga já analisada", () => {
  test("a análise põe a nota no ícone, inclusive o zero, e guarda só a URL, o hash e a nota", async () => {
    for (const nota of [82, 0]) {
      const { radar, world, last, go } = setup();
      go(1, GUPY(1));
      await radar.scored(JOB, nota);
      expect(last(1)).toBe(nota);
      expect(world.memory).toEqual({ vagas: [{ url: GUPY(1), texto: hash(JOB.text), nota }] });
      expect(JSON.stringify(world.memory)).not.toContain("CANARIO");
      // A espera daquela aba acabou: o ponto não passa por cima da nota.
      await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
      expect(last(1)).toBe(nota);
    }
  });

  test("a nota zero reaberta continua zero, e não o ponto", async () => {
    const { radar, settle, last, go } = setup();
    await radar.scored(JOB, 0);
    go(2, GUPY(1));
    await settle();
    expect(last(2)).toBe(0);
  });

  test("a vaga reaberta mostra a nota na hora, e a análise nova troca a nota sem duplicar a entrada", async () => {
    const { radar, world, settle, last, go } = setup();
    go(1, GUPY(1));
    await radar.scored(JOB, 82);
    await radar.scored(JOB, 60);
    expect(world.memory?.vagas).toHaveLength(1);
    go(2, GUPY(1));
    await settle();
    expect(last(2)).toBe(60);
  });

  test("a aba que já está em outra vaga guarda a nota, mas não a mostra; a aba fechada também", async () => {
    const { radar, world, marks, go } = setup();
    go(1, GUPY(2));
    await radar.scored(JOB, 82);
    world.tabs = [];
    await radar.scored(JOB, 82);
    expect(marks.some(([, mark]) => mark === 82)).toBe(false);
    expect(world.memory?.vagas[0]).toMatchObject({ url: GUPY(1), nota: 82 });
  });

  test.each([
    ["sem a URL canônica", { url: null }, {}],
    ["com o site desligado", {}, { on: ["linkedin"] as RadarPlatform[] }],
    ["sem conta aberta", {}, { session: false }],
  ])("nada é guardado %s", async (_nome, job, over) => {
    const { radar, world, marks } = setup();
    Object.assign(world, over);
    await radar.scored({ ...JOB, ...job }, 82);
    expect(world.memory).toBeUndefined();
    expect(marks).toEqual([]);
  });

  test("a nota que ainda estava sendo gravada no sair é apagada por ele", async () => {
    const { radar, world, digest } = setup();
    let release = (): void => undefined;
    digest.mockImplementationOnce((text) => new Promise((resolve) => (release = () => resolve(hash(text)))));
    const scoring = radar.scored(JOB, 82);
    await vi.advanceTimersByTimeAsync(0);
    const leaving = radar.forget();
    release();
    await Promise.all([scoring, leaving]);
    expect(world.memory).toBeUndefined();
  });
});

describe("o que apaga (§4, condições 4 e 5)", () => {
  test("sair apaga a memória, os avisos de todas as abas e as esperas", async () => {
    const { radar, world, last, go } = setup();
    go(1, GUPY(1));
    await radar.scored(JOB, 82);
    go(2, GUPY(2));
    await radar.forget();
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(world.memory).toBeUndefined();
    expect([last(1), last(2)]).toEqual([null, null]);
  });

  test("desligar um site apaga só as vagas dele; as abertas nos outros voltam a ser avisadas", async () => {
    const { radar, world, last, go } = setup();
    go(1, GUPY(1));
    go(2, LINKEDIN);
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    world.on = ["linkedin"];
    world.tabs = [{ id: 1, url: undefined }, { id: 2, url: LINKEDIN }];
    await radar.permissionsChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(world.memory?.vagas.map((v) => v.url)).toEqual([LINKEDIN]);
    expect([last(1), last(2)]).toEqual([null, "vaga"]);
  });

  test("ligar um site avisa da vaga que já estava aberta, depois da espera", async () => {
    const { radar, world, last } = setup([]);
    world.on = ["gupy"];
    world.tabs = [{ id: 5, url: GUPY(9) }];
    await radar.permissionsChanged();
    expect(last(5)).toBeNull();
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    expect(last(5)).toBe("vaga");
  });
});

describe("o que o painel recebe", () => {
  const nota = async (over: Partial<CapturedJob> | undefined) => {
    const { radar, world } = setup();
    await radar.scored(JOB, 82);
    world.job = over === undefined ? undefined : { ...JOB, ...over };
    const { port, received } = fakePort();
    await radar.attach(port);
    return received;
  };

  test("os sites ligados e a nota da vaga na tela, pela URL ou pelo mesmo texto em outro endereço", async () => {
    const radar = (n: number | null) => [{ kind: "radar", ligadas: [...RADAR_PLATFORMS], nota: n }];
    expect(await nota({})).toEqual(radar(82));
    expect(await nota({ text: "outro texto" })).toEqual(radar(82));
    expect(await nota({ url: null })).toEqual(radar(82));
    expect(await nota({ url: GUPY(2), text: "outro texto" })).toEqual(radar(null));
    expect(await nota(undefined)).toEqual(radar(null));
  });

  test("a mesma vaga aberta e só vista em outro endereço ainda traz a nota, pelo texto", async () => {
    const { radar, world, go } = setup();
    go(1, GUPY(2));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    await radar.scored(JOB, 82);
    world.job = { ...JOB, url: GUPY(2) };
    const { port, received } = fakePort();
    await radar.attach(port);
    expect(received).toEqual([{ kind: "radar", ligadas: [...RADAR_PLATFORMS], nota: 82 }]);
  });

  test("a memória só aceita URL canônica, hash e nota: texto, empresa e endereço com rastreamento são recusados", () => {
    const vaga = { url: GUPY(1), texto: hash("x"), nota: 82 };
    expect(RadarMemorySchema.safeParse({ vagas: [vaga] }).success).toBe(true);
    for (const bad of [{ texto: "Requisitos da vaga" }, { url: `${GUPY(1)}?utm_source=x` }, { nota: 101 }, { empresa: "x" }]) {
      expect(RadarMemorySchema.safeParse({ vagas: [{ ...vaga, ...bad }] }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  test("a vaga só vista, sem análise, não tem nota; cada mudança chega à porta aberta", async () => {
    const { radar, world, go } = setup();
    const { port, received } = fakePort();
    world.job = JOB;
    go(1, GUPY(1));
    await vi.advanceTimersByTimeAsync(RADAR_WAIT_MS);
    await radar.attach(port);
    await radar.scored(JOB, 0);
    await radar.refresh();
    await radar.forget();
    world.on = [];
    await radar.permissionsChanged();
    expect(received.map((m) => (m.kind === "radar" ? [m.ligadas.length, m.nota] : m))).toEqual([[3, null], [3, 0], [3, 0], [3, null], [0, null]]);
  });
});
