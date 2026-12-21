// Navegador sem o Playwright (F1-EXT-11, sessão 55): o Playwright se anexa a todo Service Worker, e com um depurador
// anexado o SW não suspende sozinho (P12), o que esconderia a queda por ociosidade. Este driver fala CDP pelo
// --remote-debugging-pipe (mensagens JSON terminadas em NUL nos descritores 3 e 4, o mesmo canal que o Playwright usa
// para o Extensions.loadUnpacked) e se anexa só à página que o teste pedir. O SW fica sem nenhum depurador.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

import { browserPath } from "./browser";

export interface TargetInfo {
  readonly targetId: string;
  readonly type: string;
  readonly url: string;
  /** Algum depurador está anexado ao alvo (este driver, nunca no SW). */
  readonly attached: boolean;
}

export interface PipeBrowser {
  /** O ID da extensão carregada pelo `Extensions.loadUnpacked`. */
  readonly id: string;
  send<T>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T>;
  /** Os alvos `service_worker` da extensão, sem se anexar a eles. */
  workers(): Promise<TargetInfo[]>;
  /** Abre uma página e se anexa só a ela; devolve a sessão CDP da página. */
  openPage(url: string): Promise<string>;
  /** Avalia uma expressão na página da sessão e devolve o valor. */
  evaluate<T>(sessionId: string, expression: string): Promise<T>;
  close(): Promise<void>;
}

interface Reply {
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: { readonly message: string };
}

export async function launchPipe(extDir: string): Promise<PipeBrowser> {
  if (browserPath === undefined) throw new Error("Defina TRAMPO_E2E_BROWSER com o caminho do Edge ou do Chrome.");
  // O perfil descartável no temporário do sistema (no CI, o da VM), apagado no `close`. O `--no-sandbox` é o mesmo que o
  // Playwright passa por padrão nos outros E2E: o sandbox do Chromium depende do namespace de usuário, que a imagem do
  // runner pode restringir (ADR-019, emenda da sessão 56).
  const profile = mkdtempSync(join(tmpdir(), "trampo-e2e-pipe-"));
  const child: ChildProcess = spawn(
    browserPath,
    ["--headless", "--no-sandbox", "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, "about:blank"],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const toBrowser = child.stdio[3] as Writable;
  const fromBrowser = child.stdio[4] as Readable;

  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let buffer = "";
  fromBrowser.setEncoding("utf8");
  fromBrowser.on("data", (chunk: string) => {
    buffer += chunk;
    let end = buffer.indexOf("\0");
    while (end !== -1) {
      const reply = JSON.parse(buffer.slice(0, end)) as Reply;
      buffer = buffer.slice(end + 1);
      end = buffer.indexOf("\0");
      if (reply.id === undefined) continue;
      const waiting = pending.get(reply.id);
      pending.delete(reply.id);
      if (reply.error === undefined) waiting?.resolve(reply.result);
      else waiting?.reject(new Error(reply.error.message));
    }
  });
  child.once("exit", () => {
    for (const waiting of pending.values()) waiting.reject(new Error("o navegador fechou"));
    pending.clear();
  });

  const send = <T>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      toBrowser.write(`${JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) })}\0`);
    });

  const { id } = await send<{ id: string }>("Extensions.loadUnpacked", { path: extDir });
  const prefix = `chrome-extension://${id}/`;

  return {
    id,
    send,
    async workers() {
      const { targetInfos } = await send<{ targetInfos: TargetInfo[] }>("Target.getTargets");
      return targetInfos.filter((t) => t.type === "service_worker" && t.url.startsWith(prefix));
    },
    async openPage(url) {
      const { targetId } = await send<{ targetId: string }>("Target.createTarget", { url });
      const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
      return sessionId;
    },
    async evaluate<T>(sessionId: string, expression: string) {
      const { result } = await send<{ result: { value?: T } }>("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
      return result.value as T;
    },
    async close() {
      await send("Browser.close").catch(() => undefined);
      if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve));
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
