// F1-EXT-11 (sessão 55): o painel aberto e ocioso não cai. O MV3 encerra o Service Worker depois de ~30 s sem eventos
// (desde o Chrome 114, a porta parada não reinicia o relógio), a porta do painel cai junto e o relatório sumia da tela.
// O Playwright se anexa ao SW e o manteria vivo (P12), então este arquivo usa o driver por pipe, anexado só ao painel; o
// 1º passo de cada caso confere que o SW está sem depurador. Cada caso grava a linha do tempo (a conexão do painel e os
// SWs da extensão, de segundo em segundo), que aparece inteira na mensagem quando a asserção falha.
import { afterEach, describe, expect, inject, test } from "vitest";

import { launchPipe, type PipeBrowser } from "./pipe-browser";

const cfg = inject("e2e");

/** Acima dos ~30 s de ociosidade do MV3, com a folga da verificação periódica do navegador. */
const IDLE_MS = 45_000;
const STEP_MS = 1_000;

interface Sample {
  readonly s: number;
  readonly conexao: string | null;
  readonly workers: number;
}

const CONNECTION = `document.querySelector("[data-connection]")?.getAttribute("data-connection") ?? null`;
/** O texto inteiro da tela: na religação silenciosa, o mesmo de antes da queda. */
const TEXT = `document.querySelector("main")?.innerText ?? null`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("painel ocioso no build de produção (F1-EXT-11)", () => {
  let b: PipeBrowser | undefined;
  afterEach(async () => {
    await b?.close();
    b = undefined;
  });

  async function openPanel(): Promise<{ browser: PipeBrowser; panel: string }> {
    b = await launchPipe(cfg.extNoOrigin);
    const panel = await b.openPage(`chrome-extension://${b.id}/sidepanel.html`);
    const browser = b;
    await expect.poll(() => browser.evaluate<string | null>(panel, CONNECTION), { timeout: 10_000 }).toBe("pronto");
    // A sessão e o radar chegam logo depois da conexão: só com eles a tela está completa, e o texto dela serve de referência.
    const complete = `document.querySelector("[data-sessao]") !== null && document.querySelector("[data-radar]") !== null`;
    await expect.poll(() => browser.evaluate<boolean>(panel, complete), { timeout: 10_000 }).toBe(true);
    // O controle do P12: nenhum depurador no SW (senão ele não suspenderia e o caso provaria nada).
    const workers = await browser.workers();
    expect(workers.map((w) => w.attached)).toEqual([false]);
    return { browser, panel };
  }

  async function watch(browser: PipeBrowser, panel: string, ms: number): Promise<Sample[]> {
    const start = Date.now();
    const timeline: Sample[] = [];
    while (Date.now() - start < ms) {
      await sleep(STEP_MS);
      const [conexao, workers] = await Promise.all([browser.evaluate<string | null>(panel, CONNECTION), browser.workers()]);
      timeline.push({ s: Math.round((Date.now() - start) / 1000), conexao, workers: workers.length });
    }
    return timeline;
  }

  test("o painel pronto fica pronto, e o SW vivo, depois de 45 s sem nenhum clique", { timeout: 120_000 }, async () => {
    const { browser, panel } = await openPanel();
    const timeline = await watch(browser, panel, IDLE_MS);
    expect(timeline.filter((x) => x.conexao !== "pronto" || x.workers !== 1), JSON.stringify(timeline)).toEqual([]);
  });

  test("o SW encerrado pelo navegador: o painel cai e volta sozinho, sem clique, com um SW novo (ADR-025 §6.8 D34)", { timeout: 60_000 }, async () => {
    const { browser, panel } = await openPanel();
    const [sw] = await browser.workers();
    // O encerramento pelo alvo, no nível do navegador: nenhum depurador se anexa ao SW.
    await browser.send("Target.closeTarget", { targetId: sw!.targetId });
    const antes = await browser.evaluate<string | null>(panel, TEXT);
    await expect.poll(() => browser.evaluate<string | null>(panel, CONNECTION), { timeout: 5_000, interval: 100 }).toBe("desconectado");
    // A queda não aparece na tela (ADR-025 §6.9 D36): o mesmo texto, sem o Reconectar.
    expect(await browser.evaluate<string | null>(panel, TEXT)).toBe(antes);
    await expect.poll(() => browser.evaluate<string | null>(panel, CONNECTION), { timeout: 15_000 }).toBe("pronto");
    expect(await browser.evaluate<string | null>(panel, TEXT)).toBe(antes);
    expect((await browser.workers()).map((w) => w.attached)).toEqual([false]);
  });
});
