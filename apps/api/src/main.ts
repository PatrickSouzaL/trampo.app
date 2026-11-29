// Ponto de entrada: compõe a API a partir do ambiente, sobe o servidor e encerra limpo em SIGINT/SIGTERM.
// Toda a ligação (e a falha fechado do boot) está em composition/, que o teste de boot exercita; o encerramento (os
// streams abertos, o prazo de 8 s e a saída única) está em composition/shutdown.ts, com o teste do relógio.
import { composeProductionApp } from "./composition/production-app.js";
import { createShutdown } from "./composition/shutdown.js";

// Ambiente inválido, chave do Supabase que não é publishable, anel da pretensão ausente, LLM_PROVIDER_CHAIN fora da
// política ou credencial de um provedor da cadeia ausente derrubam o processo na subida, antes de abrir a porta.
// A cadeia é Groq → Workers AI → determinístico (HITL-028 1A, HITL-032 1A e 2A).
const { app, host, port, streams } = composeProductionApp(process.env);

const shutdown = createShutdown({
  close: () => app.close(),
  streams,
  exit: (code) => process.exit(code),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  log: (signal) => app.log.info({ signal }, "encerrando"),
});
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

await app.listen({ host, port });
