// O popup do ícone no navegador real, com o build de PRODUÇÃO (ADR-001 §5.0.1, emenda da sessão 58; ADR-025 §6.10): o clique
// de verdade (Extensions.triggerAction) abre o popup, o activeTab vale para o Service Worker ler a aba, a análise sai uma
// vez só, o popup reaberto na mesma vaga mostra o mesmo resultado e o "Ver detalhes completos" abre o painel lateral com ele.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, inject, test } from "vitest";

import { REPORT_STORAGE_KEY } from "../../src/api/analysis-service";
import { ANALYZE_LABELS, COPY_TEXTS, POPUP_TEXTS, SESSION_ACTION_LABELS, SESSION_TEXTS, SIGN_IN_LABELS, describeReport, describeVerdict } from "../../src/panel/texts";
import { REPORT } from "../fixtures/stream";
import { clickAction, loadExtension, unload, type Loaded } from "./browser";
import { type ExtensionView, attachView, browserViews } from "./extension-view";
import { expectedLines, sessionLines, storage } from "./session";
import { findCanaries } from "./support/canaries";
import { ANALYZE_PATH, fakeControl } from "./support/fake-servers";

const cfg = inject("e2e");
const control = fakeControl(cfg.control.url, cfg.control.token);

const page = (marca: string) =>
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${marca}</title></head><body><main><h1>Vaga ${marca}</h1><p>${"CANARIO-TEXTO Requisitos e responsabilidades da vaga. ".repeat(8)}</p></main></body></html>`;

/**
 * O Edge fecha qualquer popup aberto cerca de 6 s depois da própria partida, tenha ele aberto antes ou na hora, e depois
 * disso não fecha mais (sondado na sessão 58, Edge 157: 5,8 a 6,2 s em 4 partidas; aberto aos 10 s, vivo aos 17 s em 2 de 2).
 * É do navegador recém-aberto, não da extensão: o 1º popup espera esse instante passar, e nenhum caso tenta de novo.
 */
const BROWSER_SETTLED_MS = 9_000;

let server: Server;
let origin = "";
let l: Loaded | undefined;

beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page(req.url === "/outra" ? "outra" : "primeira"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await control.reset();
  const started = Date.now();
  l = await loadExtension(cfg.extAuth, { chromiumappPort: cfg.chromiumappPort });
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, BROWSER_SETTLED_MS - (Date.now() - started))));
});
afterAll(async () => {
  await unload(l);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const analyses = async (): Promise<number> => (await control.state()).requests.filter((r) => r.method === "POST" && r.path === ANALYZE_PATH).length;

/** Espera o navegador abrir uma página da extensão e anexa a ela. */
async function viewAt(path: string): Promise<ExtensionView> {
  await expect.poll(async () => (await browserViews(l!, path)).length, { timeout: 10_000 }).toBe(1);
  return attachView(l!, ((await browserViews(l!, path))[0] as { targetId: string }).targetId);
}

/** O clique no ícone na aba dada, até o popup estar com o handshake completo. */
async function openPopup(url: string): Promise<ExtensionView> {
  await clickAction(l!, url);
  const popup = await viewAt("/popup.html");
  await expect.poll(() => popup.count('[data-captura="pronto"]'), { timeout: 10_000 }).toBe(1);
  return popup;
}

/** Os alvos do popup, anexados ou não: 0 quando ele fechou. */
const popupTargets = async (): Promise<number> => {
  const { targetInfos } = await l!.cdp.send("Target.getTargets");
  return targetInfos.filter((t) => t.type === "page" && t.url.endsWith("/popup.html")).length;
};

/** O que tem o foco dentro do popup: o texto do botão, ou o atributo do bloco. */
const focused = (popup: ExtensionView): Promise<string | null> =>
  popup.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    return active === null || active === document.body ? null : active.hasAttribute("data-consentimento") ? "consentimento" : active.innerText;
  }, null);

async function closePopup(popup: ExtensionView): Promise<void> {
  await popup.evaluate(() => setTimeout(() => window.close(), 0), null);
  await popup.detach();
  await expect.poll(popupTargets).toBe(0);
}

describe("o popup compacto", () => {
  let vaga: Page;

  test("desconectado: a vaga lida, o aviso de envio e o login rápido; o texto da vaga nunca chega ao popup", async () => {
    vaga = await l!.ctx.newPage();
    await vaga.goto(`${origin}/vaga`);
    const popup = await openPopup(`${origin}/vaga`);
    const buttons = await popup.buttons();
    expect(buttons).toEqual(expect.arrayContaining([SIGN_IN_LABELS.github, SIGN_IN_LABELS.google, POPUP_TEXTS.painel]));
    expect(await popup.count('[data-consentimento="pendente"]')).toBe(1);
    expect(await popup.text("main")).not.toContain("CANARIO");
    // O foco começa no aviso, nunca no "Concordo".
    await expect.poll(() => focused(popup)).toBe("consentimento");
    // Nenhum link, e a largura de cartão.
    expect(await popup.count("a")).toBe(0);
    expect(await popup.evaluate(() => document.body.getBoundingClientRect().width, null)).toBe(390);
    await closePopup(popup);
  });

  test("conectado: Analisar vaga dá o resultado compacto, com uma análise só; nenhum token no popup", async () => {
    await l!.panel.getByRole("button", { name: SIGN_IN_LABELS.github }).click();
    await expect.poll(() => sessionLines(l!), { timeout: 15_000 }).toEqual(expectedLines(SESSION_TEXTS.conectado.nenhum));
    await vaga.bringToFront();
    const popup = await openPopup(`${origin}/vaga`);
    await popup.click((await popup.buttons()).find((label) => label?.startsWith("Concordo")) ?? "Concordo");
    await expect.poll(() => popup.buttons()).toContain(ANALYZE_LABELS.auto);
    await expect.poll(() => focused(popup)).toBe(ANALYZE_LABELS.auto);
    expect(await popup.text("[data-anuncio]")).toBe("");
    await popup.click(ANALYZE_LABELS.auto);
    await expect.poll(() => popup.count('[data-analise="concluida"]'), { timeout: 15_000 }).toBe(1);
    expect(await popup.text("[data-nota]")).toBe(String(REPORT.score));
    expect(await popup.text("[data-resumo]")).toBe(REPORT.summary);
    // O leitor de tela ouve o resultado, e o foco vai para a passagem ao painel.
    expect(await popup.evaluate(() => document.querySelector("[data-anuncio]")?.textContent, null)).toBe(describeVerdict(REPORT));
    // A composição, a avaliação e o reanalisar são do painel lateral.
    expect(await popup.count("[data-lista], [data-avaliacao], [data-avaliar], [data-acao]")).toBe(0);
    expect(await analyses()).toBe(1);
    const { auth } = await control.state();
    // eslint-disable-next-line no-restricted-syntax -- só leitura: a prova é que nenhum token está no documento
    expect(findCanaries(await popup.evaluate(() => document.documentElement.outerHTML, null), auth.canaries)).toEqual([]);
    expect(findCanaries(JSON.stringify(await storage(l!, "session")), auth.canaries)).not.toEqual([]);
    expect(await storage(l!, "local")).toEqual({});
    await closePopup(popup);
  });

  test("reaberto na mesma vaga: o mesmo resultado; Ver detalhes completos abre o painel lateral com ele e fecha o popup, sem outra análise", async () => {
    await vaga.bringToFront();
    const popup = await openPopup(`${origin}/vaga`);
    await expect.poll(() => popup.text("[data-nota]")).toBe(String(REPORT.score));
    await popup.click(POPUP_TEXTS.detalhes);
    const panel = await viewAt("/sidepanel.html");
    await popup.detach();
    await expect.poll(popupTargets).toBe(0);
    await expect.poll(() => panel.count('[data-analise="concluida"]'), { timeout: 10_000 }).toBe(1);
    expect(await panel.count('[data-lista="composicao"] li')).toBe(REPORT.breakdown.length);
    // O painel recebeu o relatório: a avaliação é oferecida.
    expect(await panel.count("[data-avaliar]")).toBe(2);
    await panel.detach();
    expect(await analyses()).toBe(1);
  });

  test("Copiar resumo: texto puro, só no clique, com o foco e o gesto que o navegador exige; zoom de 200% sem corte", async () => {
    await vaga.bringToFront();
    const popup = await openPopup(`${origin}/vaga`);
    await expect.poll(() => popup.buttons()).toContain(COPY_TEXTS.rotulo);
    await expect.poll(() => focused(popup)).toBe(POPUP_TEXTS.detalhes);
    // A área de transferência é a da máquina de quem roda o teste: a escrita é trocada por um registro, e as condições dela
    // (o documento com foco e o gesto da pessoa) são conferidas aqui.
    type Copy = { text: string; focus: boolean; gesture: boolean };
    await popup.evaluate(() => {
      const copies: Copy[] = [];
      (globalThis as unknown as { copies: Copy[] }).copies = copies;
      navigator.clipboard.writeText = (text) => {
        copies.push({ text, focus: document.hasFocus(), gesture: navigator.userActivation.isActive });
        return copies.length === 1 ? Promise.resolve() : Promise.reject(new Error("recusado"));
      };
    }, null);
    const copies = () => popup.evaluate(() => (globalThis as unknown as { copies: Copy[] }).copies, null);
    expect(await copies()).toEqual([]);
    await popup.click(COPY_TEXTS.rotulo);
    await expect.poll(() => popup.text("[data-copia]")).toBe(COPY_TEXTS.copiado);
    expect(await copies()).toEqual([{ text: describeReport(REPORT), focus: true, gesture: true }]);
    await popup.click(COPY_TEXTS.rotulo);
    await expect.poll(() => popup.text("[data-copia]")).toBe(COPY_TEXTS.falhou);

    // O dobro do tamanho: o navegador aumenta a janela até o teto dele (800 px), e nada passa da largura.
    const fits = () =>
      popup.evaluate(() => {
        const view = document.documentElement.clientWidth;
        const cut = [...document.querySelectorAll("main *")].filter((e) => !e.classList.contains("so-leitor") && e.getBoundingClientRect().right > view + 0.5);
        return { body: Math.round(document.body.getBoundingClientRect().width), scroll: document.documentElement.scrollWidth > view, cut: cut.map((e) => e.tagName) };
      }, null);
    const zoom = (factor: string) => popup.evaluate((value) => void document.documentElement.style.setProperty("zoom", value), factor);
    await zoom("2");
    await expect.poll(fits).toEqual({ body: 780, scroll: false, cut: [] });
    // Controle: acima do teto, o corte aparece na medida.
    await zoom("2.4");
    await expect.poll(async () => (await fits()).cut.length).toBeGreaterThan(0);
    await closePopup(popup);
    expect(await analyses()).toBe(1);
  });

  test("o atalho do teclado foi atribuído pelo navegador, e não só declarado", async () => {
    const commands = await l!.worker.evaluate(() => (globalThis as unknown as { chrome: { commands: { getAll(): Promise<Array<{ name: string; shortcut: string }>> } } }).chrome.commands.getAll());
    expect(commands.map(({ name, shortcut }) => [name, shortcut])).toEqual([["_execute_action", process.platform === "darwin" ? "⌥⇧V" : "Alt+Shift+V"]]);
  });

  test("sair apaga o relatório guardado, e a conta que entra depois não o vê", async () => {
    const guardado = async () => Object.keys(await storage(l!, "session")).filter((key) => key === REPORT_STORAGE_KEY);
    expect(await guardado()).toEqual([REPORT_STORAGE_KEY]);
    await l!.panel.getByRole("button", { name: SESSION_ACTION_LABELS.sair }).click();
    await expect.poll(guardado).toEqual([]);
    // O resultado que chegasse depois do sair: gravado de volta, o login novo o apaga.
    await l!.worker.evaluate(
      ([key, report]) => (globalThis as unknown as { chrome: { storage: { session: { set(v: object): Promise<void> } } } }).chrome.storage.session.set({ [key]: { report } }),
      [REPORT_STORAGE_KEY, REPORT] as const,
    );
    await vaga.bringToFront();
    const fora = await openPopup(`${origin}/vaga`);
    await expect.poll(() => fora.buttons()).toContain(SIGN_IN_LABELS.github);
    expect(await fora.count("[data-nota]")).toBe(0);
    await closePopup(fora);
    await l!.panel.getByRole("button", { name: SIGN_IN_LABELS.github }).click();
    await expect.poll(() => sessionLines(l!), { timeout: 15_000 }).toEqual(expectedLines(SESSION_TEXTS.conectado.nenhum));
    expect(await guardado()).toEqual([]);
    await vaga.bringToFront();
    const dentro = await openPopup(`${origin}/vaga`);
    await expect.poll(() => dentro.buttons()).toContain(ANALYZE_LABELS.auto);
    expect(await dentro.count("[data-nota]")).toBe(0);
    await closePopup(dentro);
  });

  test("outra vaga na mesma aba: o resultado anterior sai, e o botão volta", async () => {
    await vaga.goto(`${origin}/outra`);
    await vaga.bringToFront();
    const popup = await openPopup(`${origin}/outra`);
    expect(await popup.count("[data-analise]")).toBe(0);
    expect(await popup.buttons()).toContain(ANALYZE_LABELS.auto);
    expect(await analyses()).toBe(1);
    await closePopup(popup);
  });
});
