// A DAL dos critérios no portal (ADR-028 D4 a D8): a leitura da página e a gravação, sem Next.js. Recebe o que o pedido
// traz (cookies, `Origin`, `Sec-Fetch-Site`, o corpo) e devolve a vista da página ou a intenção HTTP (destino e
// cookies), que a página e a rota só traduzem.
//
// - Nenhum destino sai do pedido: só `/conta/criterios` com um aviso do catálogo, ou a página inicial.
// - A gravação confere o `Origin` e o `Sec-Fetch-Site` antes de qualquer coisa, valida o formulário antes da rede e
//   chama o `PUT` uma vez. O 401 da API só apaga a sessão depois de o GoTrue recusar a renovação forçada (T30).
// - O rascunho que falhou vai num cookie selado de uso único, preso ao `sid` e com 120 s (D8). A pretensão nunca vai a
//   URL, aviso ou log.
import { z } from "zod";

import type { Download } from "./account";
import type { ApiClient } from "./api-client";
import type { PortalConfig } from "./config";
import { COOKIE_NAMES, cookieWrite, type CookieWrite } from "./cookies";
import { CRITERIA_FILE_POLICY, criteriaFileText, readCriteriaFile } from "./criteria-file";
import { CRITERIA_FIELDS, FIELD_ORDER, checkFormPairs, criteriaToForm, formPairs, formToCriteria, readFormBody, type CriteriaField, type FormValues } from "./criteria-form";
import { applyCriteriaModel, parseCriteriaModel, type CriteriaModel } from "./criteria-models";
import { DRAFT_NOTICES, parseCriteriaNotice, type CriteriaNotice } from "./notices";
import { SEAL_PURPOSES, createSealer } from "./seal";
import type { ApiAccess, Forbidden, PortalAuth, Redirect } from "./session";

export const DRAFT_POLICY = Object.freeze({
  /** O rascunho só serve para a página logo depois da gravação que falhou. */
  maxAgeSeconds: 120,
});

export type CriteriaPageView =
  | { readonly kind: "sem_sessao" }
  /** Sem os critérios salvos e sem rascunho: a página não mostra o formulário de padrões (ADR-028 D5). */
  | { readonly kind: "indisponivel"; readonly notice: CriteriaNotice | null }
  | {
      readonly kind: "formulario";
      readonly values: FormValues;
      /** `arquivo`: o rascunho que veio de "Carregar de um arquivo" (ADR-028 §4.8). */
      readonly origin: "salvos" | "padroes" | "rascunho" | "modelo" | "arquivo";
      /** O modelo pronto que está na tela, ainda não salvo (só com `origin: "modelo"`). */
      readonly model?: CriteriaModel;
      readonly notice: CriteriaNotice | null;
      readonly fields: readonly CriteriaField[];
      /** O aviso é de uma gravação que falhou, mas o rascunho não veio (grande demais, vencido ou de outra sessão). */
      readonly draftLost: boolean;
    };

export interface CriteriaPageInput {
  readonly sessionCookie: string | undefined;
  readonly draftCookie: string | undefined;
  /** O `?aviso=` da página: só escolhe um texto do catálogo. */
  readonly aviso: unknown;
  /** O `?modelo=` da página: só escolhe um modelo da lista fechada. */
  readonly modelo?: unknown;
}

export interface CriteriaSaveInput {
  readonly origin: string | null;
  readonly secFetchSite: string | null;
  readonly contentType: string | null;
  readonly body: ReadableStream<Uint8Array> | null;
  readonly sessionCookie: string | undefined;
}

/** O pedido do "Baixar critérios": sem corpo que se leia. */
export type CriteriaDownloadInput = Pick<CriteriaSaveInput, "origin" | "secFetchSite" | "sessionCookie">;

export interface CriteriaDal {
  page(input: CriteriaPageInput): Promise<CriteriaPageView>;
  save(input: CriteriaSaveInput): Promise<Redirect | Forbidden>;
  /** Os critérios salvos como arquivo, com as barreiras da exportação (ADR-029 D9). */
  download(input: CriteriaDownloadInput): Promise<Download | Redirect | Forbidden>;
  /** O arquivo vira rascunho na tela. Nada se grava aqui, e a API nem é chamada. */
  upload(input: CriteriaSaveInput): Promise<Redirect | Forbidden>;
}

export interface CriteriaDalDeps {
  readonly config: PortalConfig;
  readonly auth: PortalAuth;
  readonly api: ApiClient;
  /** Relógio em milissegundos. */
  readonly now: () => number;
}

const DraftNoticeSchema = z.enum(["criterios_invalidos", "criterios_recusados", "criterios_indisponiveis", "criterios_nao_confirmados", "arquivo_lido"]);
type DraftNotice = z.infer<typeof DraftNoticeSchema>;

const DraftSchema = z.strictObject({
  /** A sessão que gravou: o rascunho só abre nela. */
  sid: z.uuid(),
  iat: z.int(),
  a: DraftNoticeSchema,
  c: z.array(z.enum(CRITERIA_FIELDS)).max(CRITERIA_FIELDS.length),
  /** Cada nome vai como a posição dele no `FIELD_ORDER`: o cookie tem teto, e os nomes tomariam metade dele. */
  p: z.array(z.tuple([z.int().min(0).max(FIELD_ORDER.length - 1), z.string()])),
});

export function createCriteriaDal(deps: CriteriaDalDeps): CriteriaDal {
  const { config, auth, api } = deps;
  const draftSealer = createSealer(config.sealKeys, SEAL_PURPOSES.rascunho, config.portalOrigin);
  const nowSeconds = (): number => Math.floor(deps.now() / 1_000);
  const criteriaPage = (notice: CriteriaNotice): string => `${config.portalOrigin}/conta/criterios?aviso=${notice}`;
  const redirect = (location: string, cookies: ReadonlyArray<CookieWrite | undefined>): Redirect => ({
    kind: "redirect",
    location,
    cookies: cookies.filter((cookie): cookie is CookieWrite => cookie !== undefined),
  });
  /** Sem sessão: a página inicial, com o aviso do estado (o mesmo `homeFor` da `/conta`). */
  const home = (access: ApiAccess & { readonly ok: false }): Redirect =>
    redirect(access.state === "expirada" ? `${config.portalOrigin}/?aviso=sessao_expirada` : `${config.portalOrigin}/`, [access.cookie]);

  /** O rascunho selado; `undefined` sem `sid` ou acima do teto do selo (o aviso segue sem ele). */
  const sealDraft = (sessionId: string | undefined, notice: DraftNotice, fields: readonly CriteriaField[], values: FormValues): CookieWrite | undefined => {
    if (sessionId === undefined) return undefined;
    const sealed = draftSealer.seal(JSON.stringify({ sid: sessionId, iat: nowSeconds(), a: notice, c: fields, p: formPairs(values).map(([name, value]) => [FIELD_ORDER.indexOf(name), value]) }));
    return sealed === null ? undefined : cookieWrite(COOKIE_NAMES.rascunho, sealed, DRAFT_POLICY.maxAgeSeconds);
  };

  const openDraft = (cookie: string | undefined, sessionId: string): { readonly values: FormValues; readonly fields: readonly CriteriaField[]; readonly notice: DraftNotice } | null => {
    const text = cookie === undefined ? null : draftSealer.open(cookie);
    if (text === null) return null;
    let parsed: z.infer<typeof DraftSchema>;
    try {
      const result = DraftSchema.safeParse(JSON.parse(text));
      if (!result.success) return null;
      parsed = result.data;
    } catch {
      return null;
    }
    const age = nowSeconds() - parsed.iat;
    if (parsed.sid !== sessionId || age < 0 || age > DRAFT_POLICY.maxAgeSeconds) return null;
    const values = checkFormPairs(parsed.p.map(([index, value]) => [FIELD_ORDER[index] as string, value]));
    return values === null ? null : { values, fields: parsed.c, notice: parsed.a };
  };

  /** 401 da API: a renovação forçada decide, a partir do cookie mais novo (T30). `home` só com a sessão morta. */
  const afterRefusal = async (access: ApiAccess & { readonly ok: true }, sessionCookie: string | undefined): Promise<{ readonly home: Redirect } | { readonly session: CookieWrite | undefined }> => {
    const forced = await auth.apiAccess(access.cookie?.value ?? sessionCookie, "forcada");
    return !forced.ok && forced.state !== "indisponivel" ? { home: home(forced) } : { session: forced.cookie ?? access.cookie };
  };
  const sameOrigin = (input: CriteriaDownloadInput): boolean => input.origin === config.portalOrigin && input.secFetchSite === "same-origin";

  return {
    async page({ sessionCookie, draftCookie, aviso, modelo }) {
      const access = await auth.apiAccess(sessionCookie, "leitura");
      if (!access.ok) return { kind: "sem_sessao" };
      const notice = parseCriteriaNotice(aviso);
      const draft = openDraft(draftCookie, access.sessionId);
      if (draft !== null) return { kind: "formulario", values: draft.values, origin: draft.notice === "arquivo_lido" ? "arquivo" : "rascunho", notice, fields: draft.fields, draftLost: false };
      const read = await api.readCriteria(access.accessToken);
      // O 401 da leitura também é indisponível: a página não grava cookie, e a sessão morta é o proxy que pega (D4).
      if (!read.ok) return { kind: "indisponivel", notice };
      // O modelo parte do que está salvo: sem conseguir ler os critérios, a página já saiu acima, e nada se perde ao salvar.
      const model = parseCriteriaModel(modelo);
      if (model !== null) return { kind: "formulario", values: applyCriteriaModel(criteriaToForm(read.criteria), model), origin: "modelo", model, notice: null, fields: [], draftLost: false };
      const draftLost = notice !== null && DRAFT_NOTICES.has(notice);
      return { kind: "formulario", values: criteriaToForm(read.criteria), origin: read.criteria === null ? "padroes" : "salvos", notice, fields: [], draftLost };
    },

    async download(input) {
      if (!sameOrigin(input)) return { kind: "forbidden" };
      const access = await auth.apiAccess(input.sessionCookie, "gravacao");
      if (!access.ok) return access.state === "indisponivel" ? redirect(criteriaPage("arquivo_indisponivel"), [access.cookie]) : home(access);
      const read = await api.readCriteria(access.accessToken);
      if (read.ok) {
        if (read.criteria === null) return redirect(criteriaPage("arquivo_sem_criterios"), [access.cookie]);
        const cookies = access.cookie === undefined ? [] : [access.cookie];
        return { kind: "download", filename: CRITERIA_FILE_POLICY.filename, contentType: "application/json; charset=utf-8", body: criteriaFileText(read.criteria), cookies };
      }
      if (read.reason !== "recusado") return redirect(criteriaPage("arquivo_indisponivel"), [access.cookie]);
      const refused = await afterRefusal(access, input.sessionCookie);
      return "home" in refused ? refused.home : redirect(criteriaPage("arquivo_indisponivel"), [refused.session]);
    },

    async upload(input) {
      if (!sameOrigin(input)) return { kind: "forbidden" };
      // A sessão antes do corpo: sem login, nenhum byte do arquivo é lido.
      const access = await auth.apiAccess(input.sessionCookie, "gravacao");
      if (!access.ok) return access.state === "indisponivel" ? redirect(criteriaPage("arquivo_nao_aberto"), [access.cookie]) : home(access);
      const criteria = await readCriteriaFile(input.contentType, input.body);
      if (criteria === null) return redirect(criteriaPage("arquivo_recusado"), [access.cookie]);
      const draft = sealDraft(access.sessionId, "arquivo_lido", [], criteriaToForm(criteria));
      return redirect(criteriaPage(draft === undefined ? "arquivo_grande" : "arquivo_lido"), [access.cookie, draft]);
    },

    async save({ origin, secFetchSite, contentType, body, sessionCookie }) {
      if (!sameOrigin({ origin, secFetchSite, sessionCookie })) return { kind: "forbidden" };
      const pairs = await readFormBody(contentType, body);
      const values = pairs === null ? null : checkFormPairs(pairs);
      if (values === null) return redirect(criteriaPage("formulario_recusado"), []);

      const access = await auth.apiAccess(sessionCookie, "gravacao");
      if (!access.ok) {
        if (access.state !== "indisponivel") return home(access);
        return redirect(criteriaPage("criterios_indisponiveis"), [access.cookie, sealDraft(access.sessionId, "criterios_indisponiveis", [], values)]);
      }
      const failed = (notice: DraftNotice, fields: readonly CriteriaField[], session: CookieWrite | undefined): Redirect =>
        redirect(criteriaPage(notice), [session, sealDraft(access.sessionId, notice, fields, values)]);

      const parsed = formToCriteria(values);
      if (!parsed.ok) return failed("criterios_invalidos", parsed.fields, access.cookie);

      const written = await api.writeCriteria(access.accessToken, parsed.criteria);
      if (written.ok) return redirect(criteriaPage("criterios_salvos"), [access.cookie]);
      if (written.reason === "invalido") return failed("criterios_recusados", [], access.cookie);
      if (written.reason === "nao_recebido") return failed("criterios_indisponiveis", [], access.cookie);
      if (written.reason === "pode_ter_gravado") return failed("criterios_nao_confirmados", [], access.cookie);

      // 401 da API: nada foi gravado, e o PUT não se repete.
      const refused = await afterRefusal(access, sessionCookie);
      return "home" in refused ? refused.home : failed("criterios_indisponiveis", [], refused.session);
    },
  };
}
