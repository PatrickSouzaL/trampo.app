// Estado da captura no Service Worker (F1-EXT-03 parte 1; ADR-024 D4). Guarda a última captura em
// storage.session e avisa as portas do painel com uma VISÃO sem o texto da vaga.
import { z } from "zod";

import { createPanelHub } from "../messaging/panel-hub";
import type { CaptureView } from "../messaging/protocol";
import type { SessionStore } from "../messaging/session-store";
import type { PanelPort } from "../messaging/worker-port";
import type { ExtractorPlatform } from "../extraction/job-extractor";
import { CaptureFailureSchema, CapturedJobSchema, captureFromTab, capturePasted, type CaptureFailure, type CaptureOutcome, type CapturedJob, type ExtractorRunner } from "./capture";
import { countCodePoints } from "./job-text";

/** Chave única em storage.session: só a última captura existe (ADR-001 §5.0 passo 5). */
export const CAPTURE_STORAGE_KEY = "trampo/captura/v1";

export const CaptureStateSchema = z.discriminatedUnion("estado", [
  z.strictObject({ estado: z.literal("lendo"), tabId: z.int().min(0) }),
  z.strictObject({ estado: z.literal("pronto"), vaga: CapturedJobSchema }),
  z.strictObject({ estado: z.literal("falhou"), tabId: z.int().min(0).nullable(), motivo: CaptureFailureSchema }),
]);
export type CaptureState = z.infer<typeof CaptureStateSchema>;

/** A visão do painel: estado e metadados, nunca o texto. */
export function captureView(state: CaptureState | undefined): CaptureView {
  if (state === undefined) return { estado: "ocioso" };
  switch (state.estado) {
    case "lendo":
      return { estado: "lendo" };
    case "pronto":
      return {
        estado: "pronto",
        origem: state.vaga.platform === "texto_colado" ? "texto_colado" : "pagina",
        caracteres: countCodePoints(state.vaga.text),
        truncado: state.vaga.truncated,
      };
    case "falhou":
      return { estado: "falhou", motivo: state.motivo };
  }
}

function tabOf(state: CaptureState): number | null {
  return state.estado === "pronto" ? state.vaga.tabId : state.tabId;
}

export interface CaptureServiceDeps {
  readonly store: SessionStore<typeof CaptureStateSchema>;
  readonly runExtractor: ExtractorRunner;
  readonly now: () => number;
  /** Registra só o motivo, nunca texto de vaga nem mensagem de erro do navegador (T23). */
  readonly logFailure: (motivo: CaptureFailure) => void;
  /**
   * A captura vai mudar (F1-EXT-04 parte 2; ADR-025 §6 D10): chamado antes de gravar o estado novo e de avisar o
   * painel, para a análise da vaga anterior parar antes de o `captura` limpar a tela.
   */
  readonly onChange?: () => void;
}

export interface CaptureService {
  /**
   * Clique no ícone (gesto do usuário, activeTab concedido): lê a aba com o extrator da plataforma. A `url` é a canônica.
   * O popup fecha a cada clique fora dele: reaberto na mesma vaga (a mesma aba e o mesmo texto), nada muda, e a análise em
   * curso e o relatório continuam (ADR-025 §6.10).
   */
  captureTab(tabId: number, platform: ExtractorPlatform, url?: string | null): Promise<void>;
  /** Texto colado no painel. */
  paste(texto: string): Promise<void>;
  /** Porta confiável do painel: recebe o estado atual e as mudanças seguintes. */
  attach(port: PanelPort): Promise<void>;
  /** Aba fechada: a captura dela sai da memória. */
  tabClosed(tabId: number): Promise<void>;
}

/** A vaga da captura `pronto`, a única que pode ir à API (F1-EXT-04 parte 2). */
export function readyJob(store: SessionStore<typeof CaptureStateSchema>): () => Promise<CapturedJob | undefined> {
  return async () => {
    const state = await store.get();
    return state?.estado === "pronto" ? state.vaga : undefined;
  };
}

export function createCaptureService(deps: CaptureServiceDeps): CaptureService {
  const hub = createPanelHub();
  // Dois cliques seguidos: só a captura mais recente grava o resultado.
  let generation = 0;
  const changing = deps.onChange ?? (() => undefined);

  const broadcast = (state: CaptureState | undefined): void => {
    hub.broadcast({ kind: "captura", captura: captureView(state) });
  };
  const publish = async (state: CaptureState): Promise<void> => {
    changing();
    await deps.store.set(state);
    broadcast(state);
  };
  const settle = async (outcome: CaptureOutcome, tabId: number | null): Promise<void> => {
    if (outcome.ok) {
      await publish({ estado: "pronto", vaga: outcome.job });
      return;
    }
    deps.logFailure(outcome.motivo);
    await publish({ estado: "falhou", tabId, motivo: outcome.motivo });
  };

  return {
    async captureTab(tabId, platform, url = null) {
      generation += 1;
      const mine = generation;
      const before = await deps.store.get();
      if (mine !== generation) return;
      const held = before?.estado === "pronto" && before.vaga.tabId === tabId ? before.vaga : undefined;
      // Com uma vaga desta aba já lida, a tela só muda se a leitura nova for outra.
      if (held === undefined) await publish({ estado: "lendo", tabId });
      const outcome = await captureFromTab(tabId, platform, deps.runExtractor, deps.now(), url);
      if (mine !== generation) return;
      if (outcome.ok && held !== undefined && outcome.job.platform === held.platform && outcome.job.text === held.text) return;
      await settle(outcome, tabId);
    },
    async paste(texto) {
      generation += 1;
      await settle(capturePasted(texto, deps.now()), null);
    },
    async attach(port) {
      hub.add(port);
      const state = await deps.store.get();
      if (hub.has(port)) hub.send(port, { kind: "captura", captura: captureView(state) });
    },
    async tabClosed(tabId) {
      const state = await deps.store.get();
      if (state === undefined || tabOf(state) !== tabId) return;
      generation += 1;
      changing();
      await deps.store.remove();
      broadcast(undefined);
    },
  };
}
