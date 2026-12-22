// Service Worker: o único contexto que falará com a API e conhecerá o token (ADR-001 §5.0, item 6).
// Proibido registrar handler do evento `fetch` (brecha de CSP, crbug 1463420; ADR-001 §5.0.1).
// Canal único com o painel: a porta PANEL_PORT_NAME. Nenhum onMessage, onMessageExternal nem
// onConnectExternal é registrado (SR-10).
import { LastReportSchema, REPORT_STORAGE_KEY, createAnalysisService } from "../api/analysis-service";
import { createFeedbackService } from "../api/feedback-service";
import { createWorkerAuth } from "../auth/worker-auth";
import { extractorRunner, platformForUrl } from "../capture/capture";
import { canonicalJobUrl } from "../capture/job-identity";
import { CAPTURE_STORAGE_KEY, CaptureStateSchema, createCaptureService, readyJob } from "../capture/capture-service";
import { CONSENT_STORAGE_KEY, ConsentRecordSchema, createConsentService } from "../consent/consent-service";
import { sessionStore } from "../messaging/session-store";
import { createKeepAlive } from "../messaging/keepalive";
import type { PanelPage } from "../messaging/protocol";
import { handlePanelConnection } from "../messaging/worker-port";
import { ICON_TITLES, describeIconScore } from "../panel/texts";
import { RADAR_ORIGINS } from "../radar/platforms";
import { RADAR_STORAGE_KEY, type RadarMark, RadarMemorySchema, createRadarService, grantedPlatforms } from "../radar/radar-service";

export default defineBackground(() => {
  // setPanelBehavior é upsert: um valor antigo persistiria entre versões, então é forçado sempre.
  // O clique no ícone abre o popup, que concede o activeTab (ADR-001 §5.0.1, emenda da sessão 58); o painel lateral abre
  // só pelo botão do popup.
  const forcePanelBehavior = (): void => {
    void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  };
  browser.runtime.onInstalled.addListener(forcePanelBehavior);
  browser.runtime.onStartup.addListener(forcePanelBehavior);

  // Consentimento antes da 1ª transmissão (ADR-025 D2). O envio à API consulta consent.isGranted(), e a retirada
  // cancela a análise em curso antes de apagar o registro e de avisar o painel (ADR-025 §6.3 D17).
  const consent = createConsentService({
    store: sessionStore(CONSENT_STORAGE_KEY, ConsentRecordSchema),
    now: Date.now,
    onRevoke: () => analysis.cancel(),
  });
  const consentFailure = (): void => console.warn("[trampo] falha interna no consentimento");

  // Sessão (ADR-004 D3, D11 e D12): o token vive só aqui e no storage.session. O config só existe com as duas
  // origens do build. O painel recebe só a SessaoView, pelo canal da sessão, e pede "entrar" e "sair" pela porta.
  // O log leva só o motivo da lista fechada (T23).
  const auth = createWorkerAuth(
    { apiOrigin: import.meta.env.TRAMPO_API_ORIGIN, supabaseOrigin: import.meta.env.TRAMPO_SUPABASE_ORIGIN },
    { log: (motivo) => console.warn("[trampo] sessão:", motivo) },
  );
  const sessionFailure = (): void => console.warn("[trampo] falha interna na sessão");

  // Envio da vaga (F1-EXT-04 parte 2; ADR-025 §6 D10 a D13): o consentimento, a vaga pronta e o token da mesma sessão,
  // pelo api-client da composição. O painel recebe só eventos do contrato; o log, só o motivo da lista fechada (T23).
  const captureStore = sessionStore(CAPTURE_STORAGE_KEY, CaptureStateSchema);
  const analysis = createAnalysisService({
    api: auth.api,
    auth,
    consent,
    job: readyJob(captureStore),
    reports: sessionStore(REPORT_STORAGE_KEY, LastReportSchema),
    randomUUID: () => crypto.randomUUID(),
    onScored: (job, nota) => {
      radar.scored(job, nota).catch(radarFailure);
    },
    log: (motivo) => console.warn("[trampo] análise:", motivo),
  });
  const analysisFailure = (): void => console.warn("[trampo] falha interna na análise");

  // O radar de vagas (ADR-039): só nos sites que a pessoa ligou, só o endereço da aba e só o ícone como saída. Nenhuma
  // leitura da página e nenhuma chamada à API saem daqui. A aba que fecha no meio recusa a escrita, e isso é ignorado.
  const markIcon = (tabId: number, mark: RadarMark): void => {
    const text = mark === null ? "" : mark === "vaga" ? "•" : String(mark);
    const title = mark === null ? ICON_TITLES.padrao : mark === "vaga" ? ICON_TITLES.vaga : describeIconScore(mark);
    Promise.all([
      browser.action.setBadgeText({ tabId, text }),
      browser.action.setBadgeBackgroundColor({ tabId, color: "#4338ca" }),
      browser.action.setTitle({ tabId, title }),
    ]).catch(() => undefined);
  };
  const radar = createRadarService({
    store: sessionStore(RADAR_STORAGE_KEY, RadarMemorySchema),
    enabled: () => grantedPlatforms((platform) => browser.permissions.contains({ origins: [RADAR_ORIGINS[platform]] })),
    tabs: async () => (await browser.tabs.query({})).flatMap(({ id, url }) => (id === undefined ? [] : [{ id, url }])),
    mark: markIcon,
    hasSession: () => auth.hasSession(),
    job: readyJob(captureStore),
    digest: async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join(""),
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  const radarFailure = (): void => console.warn("[trampo] falha interna no radar");
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    // O fim do carregamento cobre o recarregar da mesma vaga, em que o navegador limpa o aviso da aba.
    if (change.url !== undefined || change.status === "complete") radar.seen(tabId, tab.url);
  });
  const sitesChanged = (): void => {
    radar.permissionsChanged().catch(radarFailure);
  };
  browser.permissions.onAdded.addListener(sitesChanged);
  browser.permissions.onRemoved.addListener(sitesChanged);

  // A avaliação "concordo/discordo" (F1-EXT-10; ADR-025 §6.7): só o relatório que a análise entregou àquela porta, pelo
  // mesmo api-client e pela mesma sessão. A resposta volta só à porta que pediu; o log, só o motivo da lista fechada.
  const feedback = createFeedbackService({
    api: auth.api,
    auth,
    deliveredReport: (port) => analysis.deliveredReport(port),
    log: (motivo) => console.warn("[trampo] avaliação:", motivo),
  });
  const feedbackFailure = (): void => console.warn("[trampo] falha interna na avaliação");

  // Os logs levam só motivos de lista fechada, nunca texto de vaga nem URL (T23; ADR-024 D6). A captura que muda
  // cancela a análise em curso antes de gravar e de avisar o painel (ADR-025 §6 D10).
  const capture = createCaptureService({
    store: captureStore,
    runExtractor: extractorRunner(browser.scripting),
    now: Date.now,
    logFailure: (motivo) => console.warn("[trampo] captura falhou:", motivo),
    onChange: () => analysis.cancel(),
  });
  const internalFailure = (): void => console.warn("[trampo] falha interna na captura");

  // A abertura do popup é o clique no ícone, com o activeTab já concedido para a aba da frente (ADR-024 D2).
  const readActiveTab = async (): Promise<void> => {
    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) return;
    // O activeTab entrega a URL da aba no clique: o host vira a plataforma (ADR-023 D11), e a forma canônica da vaga
    // fica só na memória de sessão até o aceite ser conferido (ADR-037 D4 e D5).
    await capture.captureTab(tab.id, platformForUrl(tab.url), canonicalJobUrl(tab.url));
    await radar.refresh();
  };
  // Sem a permissão "tabs": onRemoved só entrega o id, o bastante para apagar a captura da aba.
  browser.tabs.onRemoved.addListener((tabId) => {
    capture.tabClosed(tabId).catch(internalFailure);
    radar.tabClosed(tabId);
  });

  const ctx = {
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL("/"),
    // Só o SW sabe se o build tem a origem da API; o painel recebe um booleano no `ready` (ADR-025 §6.4 D18).
    envio: auth.api !== undefined,
    logRejection: (reason: string) => console.warn("[trampo] porta ou mensagem recusada:", reason),
    // O SW vivo enquanto houver painel aberto (F1-EXT-11; ADR-025 §6.8 D33): a chamada leve de API reinicia o relógio de
    // ociosidade do MV3. Sem rede, sem dado, sem permissão e sem log.
    keepAlive: createKeepAlive(() => browser.runtime.getPlatformInfo()),
    // Em sequência, para o painel receber sempre [ready, captura, consentimento, sessao] nesta ordem (ADR-004 D12).
    // O popup espera a leitura da aba antes do estado: a tela nunca mostra a vaga anterior com o botão ligado (§6.10).
    onReady: (port: Parameters<typeof capture.attach>[0], page: PanelPage) => {
      (page === "popup" ? readActiveTab().catch(internalFailure) : Promise.resolve())
        .then(() => capture.attach(port))
        .then(() => consent.attach(port))
        .then(() => auth.attach(port))
        // Depois do handshake: o relatório desta vaga ou o estágio em curso, e os eventos das análises seguintes.
        .then(() => analysis.attach(port))
        .then(() => radar.attach(port))
        .catch(internalFailure);
    },
    onPaste: (texto: string) => {
      capture
        .paste(texto)
        .then(() => radar.refresh())
        .catch(internalFailure);
    },
    onConsent: () => {
      consent.grant().catch(consentFailure);
    },
    onRevoke: () => {
      consent.revoke().catch(consentFailure);
    },
    // Os dois nunca rejeitam e sempre terminam com uma SessaoView no canal; o catch é só a segunda trava.
    onLogin: (provedor: Parameters<typeof auth.login>[0]) => {
      // O resultado que chegou depois do sair, ou o da sessão que o servidor recusou, não passa para a conta que entra.
      analysis.forget();
      radar.forget().catch(radarFailure);
      auth.login(provedor).catch(sessionFailure);
    },
    onLogout: () => {
      analysis.forget();
      radar.forget().catch(radarFailure);
      auth.logout().catch(sessionFailure);
    },
    // Nunca rejeita e sempre termina com um terminal no painel (ou é ignorado com outra em curso); o catch é a 2ª trava.
    onAnalyze: (mode: Parameters<typeof analysis.analyze>[0]) => {
      analysis.analyze(mode).catch(analysisFailure);
    },
    // Nunca rejeita; o catch é a 2ª trava.
    onRate: (port: Parameters<typeof feedback.rate>[0], rating: Parameters<typeof feedback.rate>[1]) => {
      feedback.rate(port, rating).catch(feedbackFailure);
    },
  };
  browser.runtime.onConnect.addListener((port) => handlePanelConnection(port, ctx));
});
