// Acessibilidade do portal inteiro (WCAG 2.2 AA), no navegador do sistema e com o build de produção: cada página em
// 360 px, com o texto em 200% (em 360 e em 1280 px), sem rolagem horizontal, com um `h1`, todo campo com rótulo, o foco
// do teclado visível e o contraste medido no que foi desenhado. Sem dependência nova. Cada "0" tem controle positivo.
// Rodar com o portal construído: pnpm --filter @trampo/web-portal build && pnpm --filter @trampo/web-portal test:e2e
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { fullCriteria } from "../support/criteria-fixtures";
import { GOTRUE_CANARIES } from "../support/fake-gotrue";
import { cspMessages, openTab, startStack, type Stack, type Tab } from "./support/stack";

const OWNER = GOTRUE_CANARIES.userId;
const ID = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
let stack: Stack;
let tab: Tab;

const VERDICTS = ["altamente_recomendado", "recomendado", "neutro", "baixo_alinhamento", "foge"] as const;

/** Uma conta cheia: critérios salvos, histórico com as 5 faixas, títulos longos e uma avaliação. */
function fill(): void {
  const { api } = stack;
  api.rows.set(OWNER, fullCriteria());
  api.history.set(OWNER, true);
  api.identity.set(OWNER, true);
  VERDICTS.forEach((verdict, index) => {
    api.analyses.push({
      id: ID(index), createdAt: `2026-11-20T10:00:0${index}.000Z`, decisionPath: "extracao_llm", verdict, score: 90 - index * 20,
      scoreDetail: [
        { dimension: "stack", outcome: index % 2 === 0 ? "atende" : "nao_atende", importance: "ponderado" },
        { dimension: "salario", outcome: "conflito", importance: "eliminatorio" },
      ],
      jobTitle: index === 0 ? "Desenvolvimento".repeat(8) : "Analista de Suporte", jobCompany: "Empresa de Teste", jobUrl: "https://acme.gupy.io/jobs/1",
    } as (typeof api.analyses)[number]);
  });
}

async function login(): Promise<void> {
  await tab.page.goto(`${stack.portal}/`);
  await tab.page.getByRole("link", { name: "Entrar com GitHub" }).click();
  await tab.page.waitForURL((url) => url.pathname === "/conta", { timeout: 10_000 });
}

/** Tudo o que está errado na página aberta, em texto; lista vazia é aprovação. */
function audit(): string[] {
  const found: string[] = [];
  const name = (element: Element) => `<${element.tagName.toLowerCase()}> ${(element.getAttribute("name") ?? element.textContent ?? "").trim().slice(0, 40)}`;
  const view = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > view) {
    const wide = [...document.body.querySelectorAll("*")].filter((element) => element.getBoundingClientRect().right > view + 1);
    found.push(`rolagem horizontal: ${document.documentElement.scrollWidth} > ${view}: ${wide.slice(0, 5).map(name).join(" | ")}`);
  }
  // Conteúdo cortado ou com rolagem própria. A tabela de dados pode rolar dentro do cartão (exceção do WCAG 1.4.10).
  for (const box of document.querySelectorAll<HTMLElement>("body *:not(textarea, select, input, .sr-only)")) {
    const clips = getComputedStyle(box).overflowX !== "visible" && box.closest("svg, .sr-only") === null;
    if (clips && box.clientWidth > 1 && box.scrollWidth > box.clientWidth + 1 && box.querySelector("table") === null) found.push(`conteúdo cortado: ${name(box)}`);
  }
  const titles = document.querySelectorAll("h1").length;
  if (titles !== 1) found.push(`h1: ${titles}`);
  for (const field of document.querySelectorAll<HTMLInputElement>("input:not([type=hidden]), select, textarea")) {
    const labels = [...(field.labels ?? [])].map((label) => label.textContent?.trim() ?? "").join("");
    if (labels === "" && !field.getAttribute("aria-label")) found.push(`campo sem rótulo: ${name(field)}`);
  }
  for (const control of document.querySelectorAll("a, button, summary")) {
    if ((control.getAttribute("aria-label") ?? control.textContent ?? "").trim() === "") found.push(`controle sem nome: <${control.tagName.toLowerCase()}> ${control.className}`);
  }

  // O contraste do que foi desenhado: a tela 2D resolve qualquer formato de cor e a transparência.
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  const memo = new Map<string, readonly number[]>();
  const paint = (colors: readonly string[]): readonly number[] => {
    const key = colors.join("|");
    const known = memo.get(key);
    if (known !== undefined) return known;
    for (const color of ["#fff", ...colors]) {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
    }
    const pixel = [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
    memo.set(key, pixel);
    return pixel;
  };
  const luminance = (rgb: readonly number[]) => {
    const [r = 0, g = 0, b = 0] = rgb.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: readonly number[], b: readonly number[]) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const backgrounds = (element: Element | null): string[] => (element === null ? [] : [...backgrounds(element.parentElement), getComputedStyle(element).backgroundColor]);
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set<Element>();
  while (texts.nextNode()) {
    const element = texts.currentNode.parentElement;
    if (element === null || seen.has(element) || (texts.currentNode.textContent ?? "").trim() === "" || !element.checkVisibility() || ["SCRIPT", "STYLE", "OPTION"].includes(element.tagName)) continue;
    seen.add(element);
    const style = getComputedStyle(element);
    const behind = backgrounds(element);
    const size = Number.parseFloat(style.fontSize);
    const needed = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const got = ratio(paint([...behind, style.color]), paint(behind));
    if (got < needed) found.push(`contraste ${got.toFixed(2)} < ${needed}: ${name(element)}`);
  }
  // WCAG 1.4.11: a borda que delimita um campo de texto ou uma lista pede 3:1 contra o fundo em volta.
  for (const field of document.querySelectorAll("input:not([type=hidden], [type=checkbox], [type=radio]), select, textarea")) {
    if (!field.checkVisibility()) continue;
    const around = backgrounds(field.parentElement);
    const got = ratio(paint([...around, getComputedStyle(field).borderTopColor]), paint(around));
    if (got < 3) found.push(`borda do campo ${got.toFixed(2)} < 3: ${name(field)}`);
  }
  return found;
}

/** Percorre a página com o Tab, do começo ao fim, e devolve quem recebeu o foco sem um contorno visível. */
async function keyboard(): Promise<{ readonly visited: number; readonly expected: number; readonly invisible: string[] }> {
  const expected = await tab.page.evaluate(() => {
    const list = [...document.querySelectorAll<HTMLElement>("a[href], button, input:not([type=hidden]), select, textarea, summary")].filter((element) => element.checkVisibility());
    list.forEach((element, index) => (element.dataset["foco"] = String(index)));
    return list.length;
  });
  const visited = new Set<string>();
  const invisible: string[] = [];
  for (let step = 0; step < expected; step += 1) {
    await tab.page.keyboard.press("Tab");
    const at = await tab.page.evaluate(async () => {
      const element = document.activeElement as HTMLElement;
      // Os botões animam a cor do contorno: vale a cor em que ela para.
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
      const style = getComputedStyle(element);
      return { id: element.dataset["foco"] ?? "", tag: `<${element.tagName.toLowerCase()}> ${(element.getAttribute("name") ?? element.textContent ?? "").trim().slice(0, 60)}`, ok: style.outlineStyle === "solid" && Number.parseFloat(style.outlineWidth) >= 2 && style.outlineColor === "rgb(67, 56, 202)" };
    });
    if (at.id !== "") visited.add(at.id);
    if (!at.ok) invisible.push(at.tag);
  }
  return { visited: visited.size, expected, invisible };
}

beforeAll(async () => {
  stack = await startStack();
});
afterAll(async () => {
  await stack?.close();
});
beforeEach(async () => {
  const { api } = stack;
  api.mode = { kind: "normal" };
  api.rows.clear();
  api.history.clear();
  api.identity.clear();
  api.foreign.clear();
  api.analyses.length = 0;
  api.feedback.length = 0;
  tab = await openTab(stack);
});
afterEach(async () => {
  try {
    expect(cspMessages(tab)).toEqual([]);
    expect(tab.pageErrors).toEqual([]);
  } finally {
    await tab.close();
  }
});

const PUBLIC_PAGES = ["/", "/?aviso=saiu", "/privacidade", "/pagina-que-nao-existe"];
const ACCOUNT_PAGES = [
  "/",
  "/conta",
  "/conta/criterios",
  "/conta/criterios?modelo=ti",
  "/conta/analises",
  "/conta/analises?busca=a",
  `/conta/analises/comparar?analise=${ID(0)}&analise=${ID(4)}`,
  "/conta/analises/comparar",
  "/conta/dados",
  "/conta/dados/excluir",
  "/conta/sair-de-tudo",
];

async function check(path: string): Promise<void> {
  const found: string[] = [];
  for (const [width, zoom] of [[360, "100%"], [360, "200%"], [1280, "200%"], [1280, "100%"]] as const) {
    await tab.page.setViewportSize({ width, height: 800 });
    await tab.page.goto(`${stack.portal}${path}`);
    // Só o texto cresce, como na opção do navegador: os tamanhos do portal são em `rem`.
    await tab.page.evaluate((size) => (document.documentElement.style.fontSize = size), zoom);
    found.push(...(await tab.page.evaluate(audit)).map((defect) => `${width} px, ${zoom}: ${defect}`));
  }
  expect(found, path).toEqual([]);
  const { visited, expected, invisible } = await keyboard();
  expect(expected).toBeGreaterThan(0);
  expect([visited, invisible], `${path}: foco`).toEqual([expected, []]);
}

describe("acessibilidade de todas as páginas (WCAG 2.2 AA)", () => {
  it.each(PUBLIC_PAGES)("sem sessão: %s", async (path) => {
    await check(path);
  });

  it.each(ACCOUNT_PAGES)("com sessão: %s", async (path) => {
    await login();
    fill();
    await check(path);
    expect(new URL(tab.page.url()).pathname).toBe(path.split("?")[0]);
  });

  it("conta nova: o começo, os critérios padrão, o histórico e os dados desligados", async () => {
    await login();
    for (const path of ["/conta", "/conta/criterios", "/conta/analises", "/conta/dados"]) await check(path);
  });

  it("controle positivo: cada defeito plantado é achado", async () => {
    await tab.page.goto(`${stack.portal}/`);
    await tab.page.setViewportSize({ width: 360, height: 800 });
    const found = await tab.page.evaluate(() => {
      const main = document.querySelector("main") as HTMLElement;
      const plant = (tag: string, text: string, style: Partial<CSSStyleDeclaration>) => {
        const element = main.appendChild(document.createElement(tag));
        element.textContent = text;
        Object.assign(element.style, style);
      };
      plant("h1", "Outro", {});
      plant("p", "largo", { width: "900px" });
      plant("p", "claro", { color: "#9ca3af" });
      plant("input", "", { border: "1px solid #e5e7eb" });
      plant("button", "", {});
      plant("div", "cortado".repeat(20), { width: "50px", overflow: "hidden", overflowWrap: "normal" });
    });
    expect(found).toBeUndefined();
    const text = (await tab.page.evaluate(audit)).join("\n");
    for (const expected of ["rolagem horizontal: ", "h1: 2", "contraste 2.", "campo sem rótulo", "borda do campo 1.", "controle sem nome", "conteúdo cortado"]) expect(text).toContain(expected);
    await tab.page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>("a")) element.style.outline = "none";
    });
    expect((await keyboard()).invisible.length).toBeGreaterThan(0);
  });
});
