// A identidade da conta para os testes das rotas da conta (F1-PORTAL-05): um leitor em memória, sem rede. O e-mail
// nasce em tempo de execução (cuidado 35). O adapter real tem o teste próprio, em socket (gotrue-user-reader.test.ts).
import type { AccountIdentityRead, AccountIdentityReader } from "../../src/application/index.js";

export const TEST_IDENTITY = Object.freeze({
  email: ["dono", "exemplo.invalid"].join("@"),
  providers: Object.freeze(["github"] as const),
  createdAt: "2026-11-01T10:00:00.000Z",
});

export function fakeIdentity(read: () => Promise<AccountIdentityRead> = async () => ({ ok: true, identity: { ...TEST_IDENTITY, providers: [...TEST_IDENTITY.providers] } })): AccountIdentityReader {
  return { read };
}
