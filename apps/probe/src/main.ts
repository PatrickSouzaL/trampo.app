// O processo da sonda no contêiner (S-5b): 0.0.0.0 na PORT (8080 por padrão, o contrato do Cloud Run, F17) e o
// encerramento no SIGTERM antes dos 10 s do SIGKILL. A única variável lida é a PORT. A lógica e o teste estão no
// probe-server.ts.
import { createProbeServer } from "./probe-server.ts";

const port = Number.parseInt(process.env["PORT"] ?? "8080", 10);
const server = createProbeServer({ log: (line) => void process.stdout.write(`${line}\n`) });
server.listen(Number.isInteger(port) && port > 0 && port < 65_536 ? port : 8080, "0.0.0.0");
process.once("SIGTERM", () => {
  setTimeout(() => process.exit(1), 8_000).unref();
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
