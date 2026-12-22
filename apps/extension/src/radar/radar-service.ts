// O radar de vagas no Service Worker (ADR-039 D2 e D3): zero token e zero rede. Ouve só o endereço da aba, nos sites que a
// pessoa ligou, e escreve no ícone: um ponto (há vaga pronta para um clique) ou a nota (a vaga já analisada nesta sessão
// do navegador). Nunca lê a página, nunca chama a API e nunca registra endereço em log (T23). A memória tem só a URL
// canônica, o hash do texto que o clique leu e a nota, em storage.session ([APPSEC], condição 4).
import { AnalysisReportSchema } from "@trampo/contracts/analysis-report";
import { JobUrlSchema } from "@trampo/contracts/job-identity";
import { z } from "zod";

import type { CapturedJob } from "../capture/capture";
import { canonicalJobUrl } from "../capture/job-identity";
import { createPanelHub } from "../messaging/panel-hub";
import type { WorkerToPanel } from "../messaging/protocol";
import type { SessionStore } from "../messaging/session-store";
import type { PanelPort } from "../messaging/worker-port";
import { RADAR_PLATFORMS, radarPlatformOf, type RadarPlatform } from "./platforms";

/** A espera na mesma vaga antes do aviso (D3): rolar uma lista não dispara nada. */
export const RADAR_WAIT_MS = 3_500;
/** O teto de vagas lembradas na sessão; passando dele, sai a mais antiga. */
export const RADAR_MAX_JOBS = 200;

export const RADAR_STORAGE_KEY = "trampo/radar/v1";
export const RadarMemorySchema = z.strictObject({
  vagas: z
    .array(
      z.strictObject({
        url: JobUrlSchema,
        /** SHA-256 do texto lido no clique: acha a mesma vaga em outro endereço. `null` até a análise. */
        texto: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
        nota: AnalysisReportSchema.shape.score.nullable(),
      }),
    )
    .max(RADAR_MAX_JOBS),
});
type RadarJob = z.infer<typeof RadarMemorySchema>["vagas"][number];

/** O que o ícone mostra numa aba: nada, o ponto da vaga pronta ou a nota. */
export type RadarMark = null | "vaga" | number;

export interface RadarTab {
  readonly id: number;
  /** Só presente nos sites que a pessoa ligou (ou com o activeTab). */
  readonly url: string | undefined;
}

export interface RadarDeps {
  readonly store: SessionStore<typeof RadarMemorySchema>;
  /** As plataformas com a permissão concedida agora: o navegador é a única fonte. */
  readonly enabled: () => Promise<readonly RadarPlatform[]>;
  readonly tabs: () => Promise<readonly RadarTab[]>;
  readonly mark: (tabId: number, mark: RadarMark) => void;
  readonly hasSession: () => Promise<boolean>;
  /** A vaga da captura `pronto`, ou nada. */
  readonly job: () => Promise<CapturedJob | undefined>;
  readonly digest: (text: string) => Promise<string>;
  /** Arma um temporizador e devolve quem o desarma. */
  readonly schedule: (run: () => void, ms: number) => () => void;
}

export interface RadarService {
  /** O endereço de uma aba mudou, ou a página terminou de carregar. */
  seen(tabId: number, url: string | undefined): void;
  tabClosed(tabId: number): void;
  /** Uma análise terminou com nota para esta vaga. */
  scored(job: CapturedJob, nota: number): Promise<void>;
  /** A pessoa ligou ou desligou um site, pelo botão ou pelo navegador ([APPSEC], condição 5). */
  permissionsChanged(): Promise<void>;
  /** Saiu da conta, ou vai entrar: a memória e os avisos somem. */
  forget(): Promise<void>;
  /** A captura mudou: a nota conhecida da vaga na tela pode ser outra. */
  refresh(): Promise<void>;
  attach(port: PanelPort): Promise<void>;
}

export function createRadarService(deps: RadarDeps): RadarService {
  const hub = createPanelHub();
  /** A vaga da frente em cada aba. */
  const current = new Map<number, string>();
  const waiting = new Map<number, () => void>();
  // Uma operação de cada vez e na ordem: duas abas nunca gravam uma por cima da outra.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(run: () => Promise<T>): Promise<T> => {
    const done = queue.then(run);
    queue = done.catch(() => undefined);
    return done;
  };

  const read = async (): Promise<readonly RadarJob[]> => (await deps.store.get())?.vagas ?? [];
  const write = (vagas: readonly RadarJob[]): Promise<void> => deps.store.set({ vagas: vagas.slice(-RADAR_MAX_JOBS) });
  const isOn = async (vaga: string): Promise<boolean> => (await deps.enabled()).includes(radarPlatformOf(vaga));

  const stopWaiting = (tabId: number): void => {
    waiting.get(tabId)?.();
    waiting.delete(tabId);
  };

  /** Mostra a vaga no ícone. `first` é o fim da espera: só ele põe uma vaga nova na memória. */
  const show = async (tabId: number, vaga: string, first: boolean): Promise<void> => {
    if (!(await isOn(vaga))) return;
    const vagas = await read();
    const known = vagas.find((v) => v.url === vaga);
    if (current.get(tabId) !== vaga || (known === undefined && !first)) return;
    stopWaiting(tabId);
    deps.mark(tabId, known?.nota ?? "vaga");
    if (known === undefined) await write([...vagas, { url: vaga, texto: null, nota: null }]);
  };

  const seen = (tabId: number, url: string | undefined): void => {
    const vaga = canonicalJobUrl(url);
    if (vaga === null) {
      // A espera em curso, se houver, acaba sem efeito: o `show` confere a vaga da aba.
      if (current.delete(tabId)) deps.mark(tabId, null);
      return;
    }
    if (current.get(tabId) !== vaga) {
      stopWaiting(tabId);
      deps.mark(tabId, null);
      current.set(tabId, vaga);
      waiting.set(
        tabId,
        deps.schedule(() => void inOrder(() => show(tabId, vaga, true)).catch(() => undefined), RADAR_WAIT_MS),
      );
    }
    // A vaga que já passou pela espera nesta sessão volta com o aviso na hora: a espera é uma por vaga (D3).
    inOrder(() => show(tabId, vaga, false)).catch(() => undefined);
  };

  const view = async (): Promise<WorkerToPanel> => {
    const ligadas = [...(await deps.enabled())];
    const job = await deps.job();
    if (job === undefined) return { kind: "radar", ligadas, nota: null };
    const texto = await deps.digest(job.text);
    const known = (await read()).find((v) => v.nota !== null && (v.url === job.url || v.texto === texto));
    return { kind: "radar", ligadas, nota: known?.nota ?? null };
  };
  const refresh = (): Promise<void> => inOrder(async () => hub.broadcast(await view()));

  const forgetTabs = async (): Promise<readonly RadarTab[]> => {
    for (const tabId of [...waiting.keys()]) stopWaiting(tabId);
    current.clear();
    const tabs = await deps.tabs();
    for (const { id } of tabs) deps.mark(id, null);
    return tabs;
  };

  return {
    seen,
    tabClosed(tabId) {
      stopWaiting(tabId);
      current.delete(tabId);
    },
    async scored(job, nota) {
      const { url, tabId } = job;
      if (url === null) return;
      await inOrder(async () => {
        const texto = await deps.digest(job.text);
        if (!(await isOn(url)) || !(await deps.hasSession())) return;
        const others = (await read()).filter((v) => v.url !== url);
        const tab = (await deps.tabs()).find(({ id }) => id === tabId);
        await write([...others, { url, texto, nota }]);
        if (tab !== undefined && canonicalJobUrl(tab.url) === url) {
          current.set(tab.id, url);
          deps.mark(tab.id, nota);
        }
      });
      await refresh();
    },
    async permissionsChanged() {
      await inOrder(async () => {
        const ligadas = await deps.enabled();
        await write((await read()).filter((v) => ligadas.includes(radarPlatformOf(v.url))));
        // As vagas já abertas nos sites que continuam ligados voltam a ser vistas.
        for (const { id, url } of await forgetTabs()) seen(id, url);
      });
      await refresh();
    },
    async forget() {
      await inOrder(async () => {
        await deps.store.remove();
        await forgetTabs();
      });
      await refresh();
    },
    refresh,
    async attach(port) {
      hub.add(port);
      await inOrder(async () => void hub.send(port, await view()));
    },
  };
}

/** O estado de cada plataforma pela permissão concedida. */
export async function grantedPlatforms(contains: (platform: RadarPlatform) => Promise<boolean>): Promise<RadarPlatform[]> {
  const granted = await Promise.all(RADAR_PLATFORMS.map(contains));
  return RADAR_PLATFORMS.filter((_, i) => granted[i] === true);
}
