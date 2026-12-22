// As páginas que o próprio navegador abre (o popup do ícone e o painel lateral de verdade) existem como alvo do CDP, mas o
// Playwright não as adota como `Page` (sondado na sessão 58, Edge 157: `ctx.pages()` não as lista). Este driver anexa ao
// alvo pela sessão CDP do navegador que o teste já tem, sem abrir a porta de depuração, e clica com o mouse do CDP: é
// entrada do usuário, com o gesto que o `sidePanel.open` exige.
import type { Loaded } from "./browser";

export interface ExtensionView {
  /** Roda a função na página e devolve o resultado por JSON. */
  evaluate<A, R>(fn: (arg: A) => R, arg: A): Promise<R>;
  /** Quantos elementos o seletor acha. */
  count(selector: string): Promise<number>;
  /** O texto visível do 1º elemento, ou `null`. */
  text(selector: string): Promise<string | null>;
  /** Os rótulos dos botões, na ordem da tela, com `null` no lugar do desabilitado. */
  buttons(): Promise<Array<string | null>>;
  /** Clique do mouse no centro do botão com este rótulo. */
  click(label: string): Promise<void>;
  detach(): Promise<void>;
}

interface TargetInfo {
  readonly targetId: string;
  readonly type: string;
  readonly url: string;
  readonly attached: boolean;
}

/** Os alvos desta página da extensão que o Playwright não abriu (os dele estão sempre anexados). */
export async function browserViews(l: Loaded, path: string): Promise<TargetInfo[]> {
  const { targetInfos } = (await l.cdp.send("Target.getTargets")) as { targetInfos: TargetInfo[] };
  return targetInfos.filter((t) => t.type === "page" && !t.attached && t.url === `chrome-extension://${l.id}${path}`);
}

export async function attachView(l: Loaded, targetId: string): Promise<ExtensionView> {
  const { sessionId } = await l.cdp.send("Target.attachToTarget", { targetId, flatten: false });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const onMessage = (event: { sessionId: string; message: string }): void => {
    if (event.sessionId !== sessionId) return;
    const msg = JSON.parse(event.message) as { id?: number; result?: unknown; error?: { message: string } };
    const waiting = msg.id === undefined ? undefined : pending.get(msg.id);
    if (msg.id === undefined || waiting === undefined) return;
    pending.delete(msg.id);
    if (msg.error === undefined) waiting.resolve(msg.result);
    else waiting.reject(new Error(msg.error.message));
  };
  l.cdp.on("Target.receivedMessageFromTarget", onMessage);
  const send = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    const id = nextId++;
    const answer = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`a página da extensão não respondeu a ${method} em 5 s`));
      }, 5_000);
      const settle = <T>(done: (value: T) => void) => (value: T): void => {
        clearTimeout(timer);
        done(value);
      };
      pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
    });
    // Página já fechada: a recusa do envio é a resposta, e o prazo dela é desarmado.
    l.cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch((error: Error) => {
      pending.get(id)?.reject(error);
      pending.delete(id);
    });
    return answer;
  };

  const evaluate = async <A, R>(fn: (arg: A) => R, arg: A): Promise<R> => {
    const expression = `(${fn.toString()})(${JSON.stringify(arg)})`;
    const { result, exceptionDetails } = (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as {
      result: { value: R };
      exceptionDetails?: { text: string };
    };
    if (exceptionDetails !== undefined) throw new Error(`a página da extensão lançou: ${exceptionDetails.text}`);
    return result.value;
  };

  return {
    evaluate,
    count: (selector) => evaluate((s) => document.querySelectorAll(s).length, selector),
    text: (selector) => evaluate((s) => document.querySelector<HTMLElement>(s)?.innerText ?? null, selector),
    buttons: () => evaluate(() => [...document.querySelectorAll("button")].map((b) => (b.disabled ? null : b.innerText)), null),
    async click(label) {
      const point = await evaluate((wanted) => {
        const button = [...document.querySelectorAll("button")].find((b) => b.innerText === wanted && !b.disabled);
        if (button === undefined) return null;
        button.scrollIntoView({ block: "center" });
        const box = button.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }, label);
      if (point === null) throw new Error(`botão não encontrado ou desabilitado: ${label}`);
      const mouse = { ...point, button: "left", clickCount: 1 };
      await send("Input.dispatchMouseEvent", { ...mouse, type: "mousePressed" });
      // O clique pode fechar a própria página (o "Ver detalhes completos"): aí o `mouseReleased` fica sem resposta.
      await send("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased" }).catch(() => undefined);
    },
    async detach() {
      l.cdp.off("Target.receivedMessageFromTarget", onMessage);
      await l.cdp.send("Target.detachFromTarget", { sessionId }).catch(() => undefined);
    },
  };
}
