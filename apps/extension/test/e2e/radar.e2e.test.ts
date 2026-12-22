// O radar de vagas no navegador real, com o build de PRODUÇÃO (ADR-039): os botões por site no painel, o ponto no ícone
// depois da espera, a nota da vaga já analisada, o aviso antes de gastar outra análise e o que apaga a memória. Os sites
// respondem de um servidor local, e a API falsa conta os pedidos: até o clique em "Analisar", nenhum sai.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";

import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";

import { ANALYZE_AGAIN_LABEL, ANALYZE_LABELS, SESSION_ACTION_LABELS, SESSION_TEXTS, SIGN_IN_LABELS, describeRadarToggle } from "../../src/panel/texts";
import { RADAR_PLATFORMS } from "../../src/radar/platforms";
import { RADAR_STORAGE_KEY, RADAR_WAIT_MS } from "../../src/radar/radar-service";
import { REPORT } from "../fixtures/stream";
import { clickAction, loadExtension, unload, type Loaded } from "./browser";
import { type ExtensionView, attachView, browserViews } from "./extension-view";
import { expectedLines, sessionLines, storage } from "./session";
import { ANALYZE_PATH, fakeControl } from "./support/fake-servers";

const cfg = inject("e2e");
const control = fakeControl(cfg.control.url, cfg.control.token);
const VAGA = (n: number) => `https://empresa.gupy.io/jobs/${n}`;
/** O popup só fica aberto depois que o navegador recém-aberto se acomoda (ver popup.e2e.test.ts). */
const BROWSER_SETTLED_MS = 9_000;

let server: Server;
let l: Loaded | undefined;
let vaga: Page;
let started = 0;

beforeAll(async () => {
  server = createServer({ cert: readFileSync(cfg.certPem), key: readFileSync(cfg.keyPem) }, (req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Vaga</title></head><body><main><h1>Vaga ${req.url}</h1><p>${`CANARIO-TEXTO Requisitos da vaga ${req.url}. `.repeat(12)}</p></main></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await control.reset();
  started = Date.now();
  l = await loadExtension(cfg.extAuth, { chromiumappPort: cfg.chromiumappPort, sitesPort: (server.address() as AddressInfo).port, sitesGranted: true });
  vaga = await l.ctx.newPage();
});
afterAll(async () => {
  await unload(l);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

type Chrome = { chrome: { tabs: { query(q: object): Promise<Array<{ id?: number }>> }; action: { getBadgeText(d: { tabId: number }): Promise<string> }; permissions: { remove(p: { origins: string[] }): Promise<boolean> } } };
/** O texto do ícone na aba da frente. */
const badge = async (): Promise<string> =>
  l!.worker.evaluate(async () => {
    const { chrome } = globalThis as unknown as Chrome;
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return chrome.action.getBadgeText({ tabId: tab?.id ?? -1 });
  });
const memory = async (): Promise<unknown> => (await storage(l!, "session"))[RADAR_STORAGE_KEY];
const requests = async () => (await control.state()).requests.filter((r) => r.server === "bff");
const analyses = async (): Promise<number> => (await requests()).filter((r) => r.method === "POST" && r.path === ANALYZE_PATH).length;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const site = (platform: (typeof RADAR_PLATFORMS)[number]) => l!.panel.locator(`[data-site="${platform}"]`);

async function openPopup(url: string): Promise<ExtensionView> {
  await vaga.bringToFront();
  await clickAction(l!, url);
  await expect.poll(async () => (await browserViews(l!, "/popup.html")).length, { timeout: 10_000 }).toBe(1);
  const popup = await attachView(l!, ((await browserViews(l!, "/popup.html"))[0] as { targetId: string }).targetId);
  await expect.poll(() => popup.count('[data-captura="pronto"]'), { timeout: 10_000 }).toBe(1);
  return popup;
}
async function closePopup(popup: ExtensionView): Promise<void> {
  await popup.evaluate(() => setTimeout(() => window.close(), 0), null);
  await popup.detach();
  await expect.poll(async () => (await browserViews(l!, "/popup.html")).length).toBe(0);
}

describe("o radar de vagas", () => {
  test("com o site ligado, a vaga aberta ganha o ponto depois da espera, sem nenhum pedido à API", async () => {
    await vaga.goto(VAGA(1));
    await vaga.bringToFront();
    expect(await badge()).toBe("");
    await expect.poll(badge, { timeout: RADAR_WAIT_MS + 3_000 }).toBe("•");
    expect(await memory()).toEqual({ vagas: [{ url: VAGA(1), texto: null, nota: null }] });
    expect(await requests()).toEqual([]);
    expect(await storage(l!, "local")).toEqual({});
  });

  test("trocar de vaga na página sem recarregar (SPA) apaga o ponto, e só a vaga em que a pessoa ficou é avisada", async () => {
    for (const n of [2, 3, 4]) {
      await vaga.evaluate((path) => history.pushState({}, "", path), `/jobs/${n}?origem=CANARIO`);
      await wait(400);
      expect(await badge()).toBe("");
    }
    await expect.poll(badge, { timeout: RADAR_WAIT_MS + 3_000 }).toBe("•");
    expect(await memory()).toEqual({ vagas: [1, 4].map((n) => ({ url: VAGA(n), texto: null, nota: null })) });
    await vaga.goto("https://empresa.gupy.io/");
    expect(await badge()).toBe("");
  });

  test("a vaga analisada mostra a nota; reaberta, a nota vem na hora, e o popup avisa antes de gastar outra análise", async () => {
    await wait(Math.max(0, BROWSER_SETTLED_MS - (Date.now() - started)));
    await l!.panel.getByRole("button", { name: SIGN_IN_LABELS.github }).click();
    await expect.poll(() => sessionLines(l!), { timeout: 15_000 }).toEqual(expectedLines(SESSION_TEXTS.conectado.nenhum));
    await vaga.goto(VAGA(1));
    const popup = await openPopup(VAGA(1));
    await popup.click((await popup.buttons()).find((label) => label?.startsWith("Concordo")) ?? "Concordo");
    await expect.poll(() => popup.buttons()).toContain(ANALYZE_LABELS.auto);
    await popup.click(ANALYZE_LABELS.auto);
    await expect.poll(() => popup.count('[data-analise="concluida"]'), { timeout: 15_000 }).toBe(1);
    await closePopup(popup);
    await expect.poll(badge).toBe(String(REPORT.score));
    // Outra vaga lida no meio: o relatório guardado é dela, e o da 1ª sai da memória.
    await vaga.goto(VAGA(5));
    const outra = await openPopup(VAGA(5));
    expect(await outra.count("[data-nota-conhecida]")).toBe(0);
    await closePopup(outra);
    await vaga.goto(VAGA(1));
    await expect.poll(badge, { timeout: 1_500 }).toBe(String(REPORT.score));
    const volta = await openPopup(VAGA(1));
    await expect.poll(() => volta.text("[data-nota-conhecida]")).toContain(`nota ${REPORT.score}`);
    expect(await volta.buttons()).toContain(ANALYZE_AGAIN_LABEL);
    await closePopup(volta);
    expect(await analyses()).toBe(1);
    expect(JSON.stringify(await memory())).not.toContain("CANARIO");
  });

  test("sair da conta apaga a memória e o aviso", async () => {
    await l!.panel.getByRole("button", { name: SESSION_ACTION_LABELS.sair }).click();
    await expect.poll(memory).toBeUndefined();
    await vaga.bringToFront();
    await expect.poll(badge).toBe("");
  });

  test("desligar pelo botão, ou revogar pelo navegador, apaga o aviso e as vagas do site, e as novas não são avisadas", async () => {
    await vaga.goto(VAGA(6));
    await expect.poll(badge, { timeout: RADAR_WAIT_MS + 3_000 }).toBe("•");
    await l!.panel.locator("[data-radar] summary").click();
    await site("gupy").getByRole("button", { name: describeRadarToggle("gupy", true), exact: true }).click();
    await expect.poll(() => site("gupy").getAttribute("data-ligado")).toBe("false");
    await l!.worker.evaluate((origins) => (globalThis as unknown as Chrome).chrome.permissions.remove({ origins }), ["https://*.solides.com.br/*"]);
    await expect.poll(() => site("solides").getAttribute("data-ligado")).toBe("false");
    expect(await site("linkedin").getAttribute("data-ligado")).toBe("true");
    await vaga.bringToFront();
    expect(await badge()).toBe("");
    expect(await memory()).toEqual({ vagas: [] });
    await vaga.goto(VAGA(7));
    await wait(RADAR_WAIT_MS + 500);
    expect(await badge()).toBe("");
    expect(await memory()).toEqual({ vagas: [] });
  });

  // O diálogo do navegador fica fora do alcance do CDP: aqui, o pedido exato e o gesto com que ele sai.
  test("ligar pelo botão pede ao navegador só aquele site, dentro do gesto do clique; recusado, continua desligado", async () => {
    await l!.panel.bringToFront();
    await l!.panel.evaluate(() => {
      const scope = globalThis as unknown as { chrome: { permissions: { request: unknown } }; pedidos: unknown[] };
      scope.pedidos = [];
      scope.chrome.permissions.request = async (site: unknown) => {
        scope.pedidos.push([site, navigator.userActivation.isActive]);
        return false;
      };
    });
    await site("gupy").getByRole("button", { name: describeRadarToggle("gupy", false), exact: true }).click();
    expect(await l!.panel.evaluate(() => (globalThis as unknown as { pedidos: unknown[] }).pedidos)).toEqual([[{ origins: ["https://*.gupy.io/*"] }, true]]);
    expect(await site("gupy").getAttribute("data-ligado")).toBe("false");
  });
});
