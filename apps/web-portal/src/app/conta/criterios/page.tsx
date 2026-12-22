// Página de critérios (ADR-028 D5): Server Component, sem JS próprio. A DAL verifica a sessão (sem renovar: o proxy já
// renovou), lê os critérios na API a cada pedido e decide entre o salvo, os padrões e o rascunho de uso único. Sem os
// critérios, não mostra o formulário de padrões (salvar por cima apagaria os reais). A pretensão só aparece aqui, para
// o dono, com `no-store` (página dinâmica).
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { COOKIE_NAMES, readCookie } from "../../../server/cookies";
import { CRITERIA_FILE_POLICY } from "../../../server/criteria-file";
import { FIELD_LABELS } from "../../../server/criteria-labels";
import { CRITERIA_MODELS, CRITERIA_MODEL_IDS, SCORED_FIELDS_TOTAL, activeCriteria } from "../../../server/criteria-models";
import { SESSION_STATE_HEADER } from "../../../server/edge";
import type { FormValues } from "../../../server/criteria-form";
import { CRITERIA_NOTICES, CRITERIA_PAGE_TEXTS } from "../../../server/notices";
import { homeFor } from "../../../server/page-state";
import { getPortalCriteria } from "../../../server/runtime";
import { AccountNav } from "../nav";
import { CriteriaForm } from "./form";

/** Quantos critérios contam na nota, com o alerta quando nenhum conta. */
function ActiveSummary({ values }: { readonly values: FormValues }) {
  const active = activeCriteria(values);
  if (active.length === 0) {
    return (
      <p data-ativos="0" className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-medium text-danger">
        {CRITERIA_PAGE_TEXTS.nenhumAtivo}
      </p>
    );
  }
  return (
    <p data-ativos={active.length} className="card text-sm">
      <strong>
        {active.length} de {SCORED_FIELDS_TOTAL} critérios contam na nota:
      </strong>{" "}
      {active.map((field) => FIELD_LABELS[field]).join(", ")}.
    </p>
  );
}

function Models() {
  return (
    <nav aria-labelledby="modelos-titulo" data-modelos="" className="card flex flex-col gap-3">
      <h2 id="modelos-titulo" className="section-title">
        Modelos prontos
      </h2>
      <p className="hint">{CRITERIA_PAGE_TEXTS.modelos}</p>
      <p className="flex flex-wrap gap-x-4 gap-y-2">
        {CRITERIA_MODEL_IDS.map((id) => (
          <a key={id} href={`/conta/criterios?modelo=${id}`} className="link">
            {CRITERIA_MODELS[id].label}
          </a>
        ))}
      </p>
    </nav>
  );
}

/** Baixar e carregar o arquivo. Quem nunca salvou não tem o que baixar. */
function CriteriaFile({ saved }: { readonly saved: boolean }) {
  return (
    <section aria-labelledby="arquivo-titulo" data-arquivo="" className="card flex flex-col gap-4">
      <h2 id="arquivo-titulo" className="section-title">
        {CRITERIA_PAGE_TEXTS.arquivoTitulo}
      </h2>
      {saved ? (
        <form method="post" action={CRITERIA_FILE_POLICY.downloadPath} className="flex flex-col items-start gap-2">
          <p className="hint">{CRITERIA_PAGE_TEXTS.arquivoConteudo}</p>
          <button type="submit" className="btn-secondary">
            {CRITERIA_PAGE_TEXTS.arquivoBaixar}
          </button>
        </form>
      ) : null}
      <form method="post" action={CRITERIA_FILE_POLICY.uploadPath} encType="multipart/form-data" className="flex flex-col items-start gap-2">
        <label htmlFor="arquivo" className="text-sm font-medium">
          {CRITERIA_PAGE_TEXTS.arquivoCampo}
        </label>
        <input id="arquivo" type="file" name={CRITERIA_FILE_POLICY.field} accept=".json,application/json" required aria-describedby="arquivo-efeito" className="input" />
        <p id="arquivo-efeito" className="hint">
          {CRITERIA_PAGE_TEXTS.arquivoEfeito}
        </p>
        <button type="submit" className="btn-secondary">
          {CRITERIA_PAGE_TEXTS.arquivoCarregar}
        </button>
      </form>
    </section>
  );
}

export default async function Criterios({ searchParams }: PageProps<"/conta/criterios">) {
  const requestHeaders = await headers();
  const cookie = requestHeaders.get("cookie");
  const query = await searchParams;
  const view = await getPortalCriteria().page({
    sessionCookie: readCookie(cookie, COOKIE_NAMES.sessao),
    draftCookie: readCookie(cookie, COOKIE_NAMES.rascunho),
    aviso: query["aviso"],
    modelo: query["modelo"],
  });
  if (view.kind === "sem_sessao") redirect(homeFor(requestHeaders.get(SESSION_STATE_HEADER)));

  return (
    <main className="page max-w-3xl">
      <AccountNav active="criterios" />
      <div className="flex flex-col gap-1">
        <h1 className="page-title">Seus critérios</h1>
        <p className="lead">A nota de cada vaga usa só estas regras. Nada daqui vai para a IA.</p>
      </div>
      {view.notice === null ? null : (
        <p role="status" data-aviso={view.notice}>
          {CRITERIA_NOTICES[view.notice]}
          {view.kind === "formulario" && view.draftLost ? ` ${CRITERIA_PAGE_TEXTS.rascunhoPerdido}` : null}
        </p>
      )}
      {view.kind === "indisponivel" ? (
        <p data-criterios="indisponivel" className="card">
          {CRITERIA_PAGE_TEXTS.indisponivel}
        </p>
      ) : (
        <section data-origem={view.origin} className="flex flex-col gap-4">
          {view.origin === "rascunho" ? (
            <p data-rascunho="sim" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm font-medium text-warn">
              {CRITERIA_PAGE_TEXTS.rascunho}
            </p>
          ) : null}
          {view.origin === "arquivo" ? (
            <p data-rascunho="arquivo" className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm font-medium text-warn">
              {CRITERIA_PAGE_TEXTS.arquivoCarregado}
            </p>
          ) : null}
          {view.origin === "padroes" ? <p className="rounded-xl border border-line bg-brand-soft px-4 py-3 text-sm text-ink">{CRITERIA_PAGE_TEXTS.padroes}</p> : null}
          {view.model === undefined ? null : (
            <p role="status" data-modelo={view.model} className="rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm font-medium text-warn">
              Modelo {CRITERIA_MODELS[view.model].label}. {CRITERIA_PAGE_TEXTS.modeloCarregado}
            </p>
          )}
          <ActiveSummary values={view.values} />
          <Models />
          <CriteriaForm values={view.values} fields={view.fields} />
          <CriteriaFile saved={view.origin !== "padroes"} />
        </section>
      )}
      <a href="/conta" className="link self-start">
        Voltar para a sua conta
      </a>
    </main>
  );
}
