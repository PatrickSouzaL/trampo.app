// E2E do histórico das análises no navegador do sistema (ADR-031 §7.10; cuidado 36): pelos links, botões e `select`
// reais, sem JS próprio, contra o GoTrue e a API simulados, com o build de produção no `next start`. Prova a paginação
// pelos links (sem repetição nem buraco nos empates de microssegundo), a avaliação pelos dois formulários de cada linha
// (o `Origin` que o navegador manda passa na conferência; a API recebe o pedido sem `Origin`), a volta à mesma página e
// o cursor adulterado na barra de endereço. Rodar com o portal construído:
// pnpm --filter @trampo/web-portal build && pnpm --filter @trampo/web-portal test:e2e
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { COMPARE_TEXTS, HISTORY_NOTICES, HISTORY_PAGE_TEXTS } from "../../src/server/notices";
import { GOTRUE_CANARIES } from "../support/fake-gotrue";
import { cspMessages, openTab, startStack, type Stack, type Tab } from "./support/stack";

const OWNER = GOTRUE_CANARIES.userId;
let stack: Stack;
let tab: Tab;

const lists = () => stack.api.requests.filter((request) => request.method === "GET" && request.url.startsWith("/v1/account/analyses") && !request.url.endsWith("/summary"));
const feedbackPosts = () => stack.api.requests.filter((request) => request.method === "POST" && request.url.endsWith("/feedback"));
const rowIds = async (): Promise<string[]> => tab.page.locator("tr[data-analise]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-analise") ?? ""));
const landed = (): string => {
  const url = new URL(tab.page.url());
  return url.pathname + url.search;
};

/** `count` análises com a data crua em microssegundos e empates de 4 em 4. */
function plant(count: number): string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const second = String(Math.floor(index / 4)).padStart(2, "0");
    stack.api.analyses.push({ id, createdAt: `2026-11-20T10:00:${second}.000Z`, decisionPath: "extracao_llm", verdict: "recomendado", score: 70, scoreDetail: null, jobCompany: null, jobTitle: null, jobUrl: null });
    stack.api.rawKeys.set(id, `2026-11-20T10:00:${second}.654321+00:00`);
    ids.push(id);
  }
  return ids;
}

/** Login pelo botão e o histórico pelo link da /conta, como o usuário faria. */
async function openHistory(): Promise<void> {
  await tab.page.goto(`${stack.portal}/`);
  await tab.page.getByRole("link", { name: "Entrar com GitHub" }).click();
  await tab.page.waitForURL((url) => url.pathname === "/conta", { timeout: 10_000 });
  await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.linkHistorico }).click();
  await tab.page.waitForURL((url) => url.pathname === "/conta/analises", { timeout: 10_000 });
  await tab.page.getByRole("heading", { name: HISTORY_PAGE_TEXTS.titulo }).waitFor({ timeout: 10_000 });
}

/** Clica num botão de formulário e espera a navegação do 303 terminar numa página com aviso. */
async function submit(click: () => Promise<void>): Promise<string> {
  const before = tab.page.url();
  await click();
  await tab.page.waitForURL((url) => url.href !== before && url.search.includes("aviso="), { timeout: 10_000 });
  return landed();
}

beforeAll(async () => {
  stack = await startStack();
});

afterAll(async () => {
  await stack?.close();
});

beforeEach(async () => {
  stack.fake.mode = { kind: "normal" };
  stack.fake.hookRefuses = false;
  stack.fake.expiresIn = 900;
  stack.api.mode = { kind: "normal" };
  stack.api.analyses.length = 0;
  stack.api.feedback.length = 0;
  stack.api.history.clear();
  stack.api.identity.clear();
  stack.api.rawKeys.clear();
  stack.api.foreign.clear();
  stack.api.requests.length = 0;
  tab = await openTab(stack);
});

afterEach(async () => {
  try {
    await tab.settle();
    // Nenhum bloqueio de CSP nem erro de script: os formulários e os 303 passaram pela `form-action 'self'`.
    expect(cspMessages(tab)).toEqual([]);
    expect(tab.pageErrors).toEqual([]);
  } finally {
    await tab.close();
  }
});

describe("o histórico das análises (ADR-031 §7.10)", () => {
  it("a opção desligada: só o convite, e o link leva a Seus dados", async () => {
    await openHistory();
    await tab.page.getByText(HISTORY_PAGE_TEXTS.convite).waitFor({ timeout: 10_000 });
    expect(await tab.page.locator("table").count()).toBe(0);
    expect(await tab.page.locator("form").count()).toBe(0);
    await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.irParaDados }).click();
    await tab.page.waitForURL((url) => url.pathname === "/conta/dados", { timeout: 10_000 });
  });

  it("a paginação pelos links: 20 e 3, sem repetição nem buraco nos empates, e o começo de volta; uma chamada por página", async () => {
    stack.api.history.set(OWNER, true);
    const ids = [...plant(23)].reverse();
    await openHistory();
    expect(await rowIds()).toEqual(ids.slice(0, 20));
    expect(await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.comeco }).count()).toBe(0);
    await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.proxima }).click();
    await tab.page.waitForURL((url) => url.searchParams.has("cursor"), { timeout: 10_000 });
    await tab.page.locator("tr[data-analise]").first().waitFor({ timeout: 10_000 });
    expect(await rowIds()).toEqual(ids.slice(20));
    expect(await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.proxima }).count()).toBe(0);
    await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.comeco }).click();
    await tab.page.waitForURL((url) => url.pathname === "/conta/analises" && url.search === "", { timeout: 10_000 });
    await tab.page.locator("tr[data-analise]").first().waitFor({ timeout: 10_000 });
    expect(await rowIds()).toEqual(ids.slice(0, 20));
    expect(lists()).toHaveLength(3);
  });

  it("discordar pelo select e pelo botão reais na 2ª página: o aviso, a mesma página e a linha com o motivo; a API sem Origin", async () => {
    stack.api.history.set(OWNER, true);
    const ids = [...plant(23)].reverse();
    await openHistory();
    await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.proxima }).click();
    await tab.page.waitForURL((url) => url.searchParams.has("cursor"), { timeout: 10_000 });
    const cursor = new URL(tab.page.url()).searchParams.get("cursor") as string;
    const target = ids[21] as string;
    const row = tab.page.locator(`tr[data-analise="${target}"]`);
    await row.locator('select[name="motivo"]').selectOption("nota_baixa_demais");
    const after = await submit(() => row.getByRole("button", { name: HISTORY_PAGE_TEXTS.discordo }).click());
    expect(after).toBe(`/conta/analises?aviso=avaliacao_registrada&cursor=${cursor}`);
    await tab.page.getByText(HISTORY_NOTICES.avaliacao_registrada).waitFor({ timeout: 10_000 });
    expect(await rowIds()).toEqual(ids.slice(20));
    expect(await tab.page.locator(`tr[data-analise="${target}"] [data-avaliacao]`).textContent()).toBe("Você discordou da nota: A nota está baixa demais");
    expect(feedbackPosts().map((request) => [request.url, request.body])).toEqual([[`/v1/analyses/${target}/feedback`, JSON.stringify({ agreement: "discordo", reason: "nota_baixa_demais" })]]);
    expect(feedbackPosts()[0]?.headers.origin).toBeUndefined();
  });

  it("concordar pelo botão real na 1ª página, e discordar sem motivo depois: a avaliação muda na linha", async () => {
    stack.api.history.set(OWNER, true);
    const [target] = [...plant(2)].reverse() as [string];
    await openHistory();
    const row = tab.page.locator(`tr[data-analise="${target}"]`);
    expect(await row.locator("[data-avaliacao]").textContent()).toBe(HISTORY_PAGE_TEXTS.semAvaliacao);
    expect(await submit(() => row.getByRole("button", { name: HISTORY_PAGE_TEXTS.concordo }).click())).toBe("/conta/analises?aviso=avaliacao_registrada");
    expect(await tab.page.locator(`tr[data-analise="${target}"] [data-avaliacao]`).textContent()).toBe(HISTORY_PAGE_TEXTS.concordou);
    // A 2ª avaliação volta ao mesmo endereço: parte da página sem aviso, para a navegação do 303 ser visível.
    await tab.page.goto(`${stack.portal}/conta/analises`);
    // Com a avaliação registrada, os botões ficam atrás do "Alterar avaliação" (HITL-066; F1-UX-02): fechados, não se clicam.
    const avaliada = tab.page.locator(`tr[data-analise="${target}"]`);
    expect(await avaliada.getByRole("button", { name: HISTORY_PAGE_TEXTS.discordo }).isVisible()).toBe(false);
    await avaliada.getByText(HISTORY_PAGE_TEXTS.alterarAvaliacao).click();
    await submit(() => avaliada.getByRole("button", { name: HISTORY_PAGE_TEXTS.discordo }).click());
    expect(await tab.page.locator(`tr[data-analise="${target}"] [data-avaliacao]`).textContent()).toBe(HISTORY_PAGE_TEXTS.discordou);
    expect(feedbackPosts().map((request) => JSON.parse(request.body) as unknown)).toEqual([
      { agreement: "concordo", reason: null },
      { agreement: "discordo", reason: null },
    ]);
  });

  it("o cursor adulterado na barra de endereço: link inválido sem chamar a API, e o começo pelo link", async () => {
    stack.api.history.set(OWNER, true);
    plant(2);
    await openHistory();
    stack.api.requests.length = 0;
    await tab.page.goto(`${stack.portal}/conta/analises?cursor=a%2Fb`);
    await tab.page.getByText(HISTORY_PAGE_TEXTS.linkInvalido).waitFor({ timeout: 10_000 });
    expect(lists()).toHaveLength(0);
    await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.comeco }).click();
    await tab.page.waitForURL((url) => url.pathname === "/conta/analises" && url.search === "", { timeout: 10_000 });
    await tab.page.locator("tr[data-analise]").first().waitFor({ timeout: 10_000 });
    expect(lists()).toHaveLength(1);
  });

  it("a análise que deixou de estar guardada entre a leitura e o clique: o aviso próprio, nada registrado", async () => {
    stack.api.history.set(OWNER, true);
    const [target] = plant(1) as [string];
    await openHistory();
    // A retenção ou o desligar levaram a análise depois de a página ser servida.
    stack.api.analyses.length = 0;
    const row = tab.page.locator(`tr[data-analise="${target}"]`);
    expect(await submit(() => row.getByRole("button", { name: HISTORY_PAGE_TEXTS.concordo }).click())).toBe("/conta/analises?aviso=avaliacao_nao_encontrada");
    await tab.page.getByText(HISTORY_NOTICES.avaliacao_nao_encontrada).waitFor({ timeout: 10_000 });
    expect(stack.api.feedback).toEqual([]);
  });

  it("(ADR-040) filtrar pelo formulário, avaliar sem perder o filtro, limpar, e o painel que leva ao filtro", async () => {
    stack.api.history.set(OWNER, true);
    const [a, b] = plant(2) as [string, string];
    Object.assign(stack.api.analyses[0] as object, { verdict: "foge", jobTitle: "Dev Python", jobCompany: "Acme" });
    Object.assign(stack.api.analyses[1] as object, { jobTitle: "Suporte N2" });
    await openHistory();
    const filters = tab.page.getByRole("search");
    await filters.getByLabel(HISTORY_PAGE_TEXTS.filtroVeredito).selectOption("foge");
    await filters.getByLabel(HISTORY_PAGE_TEXTS.filtroBusca).fill("python");
    await filters.getByRole("button", { name: HISTORY_PAGE_TEXTS.filtrar }).click();
    await tab.page.waitForURL((url) => url.searchParams.get("busca") === "python", { timeout: 10_000 });
    expect(await rowIds()).toEqual([a]);
    const row = tab.page.locator(`tr[data-analise="${a}"]`);
    expect(await submit(() => row.getByRole("button", { name: HISTORY_PAGE_TEXTS.concordo }).click())).toBe("/conta/analises?aviso=avaliacao_registrada&veredito=foge&busca=python");
    await tab.page.getByRole("link", { name: HISTORY_PAGE_TEXTS.limparFiltros }).click();
    await tab.page.waitForURL((url) => url.search === "", { timeout: 10_000 });
    expect(await rowIds()).toEqual([b, a]);
    await tab.page.goto(`${stack.portal}/conta`);
    await tab.page.locator('[data-painel="resumo"]').getByRole("link", { name: "Recomendadas", exact: true }).click();
    await tab.page.waitForURL((url) => url.searchParams.get("veredito") === "recomendado", { timeout: 10_000 });
    expect(await rowIds()).toEqual([b]);
  });

  it("(ADR-040) o botão da planilha baixa o CSV com o nome fixo", async () => {
    stack.api.history.set(OWNER, true);
    plant(1);
    await openHistory();
    const [file] = await Promise.all([tab.page.waitForEvent("download", { timeout: 10_000 }), tab.page.getByRole("button", { name: HISTORY_PAGE_TEXTS.planilha }).click()]);
    expect(file.suggestedFilename()).toBe("trampo-analises.csv");
  });

  it("(ADR-040 D6) marcar pelas caixas e comparar; uma ou três marcadas, a orientação; o par de outra conta, a mesma mensagem; legível a 360 px", async () => {
    stack.api.history.set(OWNER, true);
    const [a, b, c] = plant(3) as [string, string, string];
    const detail = [{ dimension: "beneficios", outcome: "conflito", importance: "eliminatorio" }];
    Object.assign(stack.api.analyses[0] as object, { score: 41, verdict: "foge", jobTitle: `Analista ${"Desenvolvimento".repeat(6)}`, scoreDetail: detail });
    Object.assign(stack.api.analyses[1] as object, { jobTitle: "Suporte N2", scoreDetail: [{ ...detail[0], outcome: "atende" }] });
    await openHistory();
    const compare = async (ids: string[]) => {
      await tab.page.goto(`${stack.portal}/conta/analises`);
      for (const id of ids) await tab.page.locator(`input[type="checkbox"][value="${id}"]`).check();
      await tab.page.getByRole("button", { name: COMPARE_TEXTS.botao }).click();
      await tab.page.waitForURL((url) => url.pathname === "/conta/analises/comparar", { timeout: 10_000 });
      await tab.page.getByRole("heading", { name: COMPARE_TEXTS.titulo }).waitFor({ timeout: 10_000 });
    };
    for (const [ids, text] of [[[], COMPARE_TEXTS.nenhuma], [[a], COMPARE_TEXTS.uma], [[a, b, c], COMPARE_TEXTS.demais]] as const) {
      await compare([...ids]);
      expect(await tab.page.getByRole("status").textContent()).toBe(text);
    }
    await compare([a, b]);
    // A ordem é a da tela: a mais nova primeiro.
    expect(await tab.page.locator("[data-diferenca]").textContent()).toBe("A Vaga 1 tem 29 pontos a mais.");
    expect(await tab.page.locator('tr[data-difere="sim"] th').evaluateAll((cells) => cells.map((cell) => cell.textContent))).toEqual(["Nota Diferente", "Veredito Diferente", "Benefícios Diferente"]);
    await tab.page.setViewportSize({ width: 360, height: 740 });
    expect(await tab.page.evaluate(() => [...document.querySelectorAll("html, .card, td")].every((node) => node.scrollWidth <= node.clientWidth))).toBe(true);
    expect(await tab.page.locator("td[data-lado]").first().evaluate((cell) => getComputedStyle(cell, "::before").content)).toBe(`"${COMPARE_TEXTS.primeira}"`);
    stack.api.foreign.add(b);
    await tab.page.reload();
    expect(await tab.page.getByRole("status").textContent()).toBe(COMPARE_TEXTS.naoEncontrada);
    await tab.page.getByRole("link", { name: COMPARE_TEXTS.voltar }).click();
    await tab.page.waitForURL((url) => url.pathname === "/conta/analises", { timeout: 10_000 });
  });

  it("a 360 px, o histórico e a conta não pedem rolagem horizontal, e cada célula diz a coluna", async () => {
    stack.api.history.set(OWNER, true);
    plant(2);
    for (const entry of stack.api.analyses) Object.assign(entry, { jobTitle: `Analista ${"Desenvolvimento".repeat(6)}`, jobCompany: "Empresa ".repeat(12).trim(), jobUrl: "https://acme.gupy.io/jobs/1" });
    await openHistory();
    await tab.page.setViewportSize({ width: 360, height: 740 });
    for (const path of ["/conta/analises", "/conta"]) {
      await tab.page.goto(`${stack.portal}${path}`);
      expect(await tab.page.evaluate(() => [...document.querySelectorAll("html, .card")].every((node) => node.scrollWidth <= node.clientWidth)), path).toBe(true);
    }
    await tab.page.goto(`${stack.portal}/conta/analises`);
    expect(await tab.page.locator("td[data-coluna]").first().evaluate((cell) => getComputedStyle(cell, "::before").content)).toBe(`"${HISTORY_PAGE_TEXTS.colunaData}"`);
  });
});
