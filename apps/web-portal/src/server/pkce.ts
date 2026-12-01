// PKCE S256 e nonce do portal (ADR-027 D2 e D8; RFC 7636 §4.1 e §4.2). Tudo nasce e morre no servidor: o verifier só
// sai daqui selado no cookie do fluxo, e o `authorize` só leva o challenge. Sem `state` desde o §13 do ADR-027.
import { createHash, randomBytes } from "node:crypto";

const VERIFIER_BYTES = 32;
const NONCE_BYTES = 16;

/** 32 bytes aleatórios em base64url: 43 caracteres *unreserved*. Novo a cada login. */
export function createVerifier(): string {
  return randomBytes(VERIFIER_BYTES).toString("base64url");
}

/** `base64url(SHA-256(verifier))`, o único método (nunca `plain`). */
export function s256(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Nonce da CSP, novo a cada pedido. */
export function createNonce(): string {
  return randomBytes(NONCE_BYTES).toString("base64");
}
