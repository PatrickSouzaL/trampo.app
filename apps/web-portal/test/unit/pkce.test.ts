import { describe, expect, it } from "vitest";

import { createNonce, createVerifier, s256 } from "../../src/server/pkce";

describe("PKCE (ADR-027 D2 e §13; RFC 7636)", () => {
  it("verifier de 32 bytes em base64url: 43 caracteres unreserved, novo a cada chamada", () => {
    const verifier = createVerifier();
    expect(verifier).toMatch(/^[\w-]{43}$/);
    expect(createVerifier()).not.toBe(verifier);
  });

  it("S256 confere o vetor do RFC 7636, apêndice B", () => {
    expect(s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("nonce da CSP: 16 bytes em base64 padrão", () => {
    expect(createNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(createNonce());
  });
});
