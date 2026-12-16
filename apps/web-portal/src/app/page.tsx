// Página inicial (ADR-027 D2 e D7): a apresentação do produto, os dois botões de entrada e o aviso do catálogo fechado.
// Server Component, sem JS de cliente; o aviso vem só do catálogo. Os textos de apresentação são fixos desta página.
import { headers } from "next/headers";

import { COOKIE_NAMES, readCookie } from "../server/cookies";
import { SESSION_STATE_HEADER } from "../server/edge";
import { NOTICES } from "../server/notices";
import { noticeFor } from "../server/page-state";
import { getPortalAuth } from "../server/runtime";

const STEPS = Object.freeze([
  { titulo: "Diga o que você procura", texto: "Cadastre aqui no portal as tecnologias, a senioridade, o modelo de trabalho, a pretensão e o que é eliminatório para você." },
  { titulo: "Abra uma vaga e clique na extensão", texto: "No LinkedIn, na Gupy ou em outro site, a extensão lê só o texto da vaga, e só quando você pede." },
  { titulo: "Leia a nota e o porquê", texto: "Uma nota de 0 a 100, o veredito e os pontos a favor e contra, calculados pelas suas regras." },
]);

const PRIVACY_POINTS = Object.freeze([
  "O seu perfil e os seus critérios nunca vão para a IA: ela lê só o texto da vaga, sem e-mails, telefones nem links.",
  "A nota é calculada por regras fixas e auditáveis, não pela IA.",
  "Histórico só se você ligar, guardado por 90 dias. Exporte ou exclua tudo quando quiser (LGPD).",
]);

export default async function Home({ searchParams }: PageProps<"/">) {
  const requestHeaders = await headers();
  const notice = noticeFor((await searchParams)["aviso"], requestHeaders.get(SESSION_STATE_HEADER));
  const session = await getPortalAuth().readSession(readCookie(requestHeaders.get("cookie"), COOKIE_NAMES.sessao));

  return (
    <main className="page max-w-5xl">
      {notice === null ? null : (
        <p role="status" data-aviso={notice}>
          {NOTICES[notice]}
        </p>
      )}
      <section className="grid items-center gap-8 py-4 md:grid-cols-[1.3fr_1fr]">
        <div className="flex flex-col gap-4">
          <p className="tag self-start bg-brand-soft text-brand">Extensão + portal</p>
          <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">Trampo</h1>
          <p className="text-xl font-medium text-ink">Saiba em segundos se uma vaga combina com você.</p>
          <p className="lead">
            O Trampo compara a vaga aberta no navegador com os critérios que você definiu e explica a nota, sem mandar o seu perfil para a IA.
          </p>
        </div>
        <div className="card flex flex-col gap-4">
          {session.ok ? (
            <>
              <p className="section-title">Você já está conectado.</p>
              <a href="/conta" className="btn-primary">
                Ir para a sua conta
              </a>
            </>
          ) : (
            <>
              <p className="section-title">Entre para começar</p>
              <ul className="flex flex-col gap-3">
                <li>
                  <a href="/auth/entrar?provedor=google" className="btn-primary w-full py-3 text-base">
                    Entrar com Google
                  </a>
                </li>
                <li>
                  <a href="/auth/entrar?provedor=github" className="btn-secondary w-full py-3 text-base">
                    Entrar com GitHub
                  </a>
                </li>
              </ul>
              <p className="hint">Sem senha nova: o login é feito pelo Google ou pelo GitHub.</p>
            </>
          )}
        </div>
      </section>

      <section aria-labelledby="como-funciona" className="flex flex-col gap-4">
        <h2 id="como-funciona" className="section-title">
          Como funciona
        </h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.titulo} className="card flex flex-col gap-2">
              <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">
                {index + 1}
              </span>
              <p className="font-semibold text-ink">{step.titulo}</p>
              <p className="hint">{step.texto}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="privacidade" className="card flex flex-col gap-3 border-ok/30 bg-ok-soft">
        <h2 id="privacidade" className="section-title text-ok">
          Privacidade em primeiro lugar
        </h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-ink">
          {PRIVACY_POINTS.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
