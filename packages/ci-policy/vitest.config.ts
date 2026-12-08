import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // O check-image.ts e o check-health.ts só ligam a regra ao processo: o teste os roda num processo próprio (fora
      // da cobertura).
      exclude: ["src/**/*.d.ts", "src/check-image.ts", "src/check-health.ts"],
      reporter: ["text", "json-summary"],
      // A política é o portão do próprio CI (ADR-019 §3): cada regra tem teste negativo.
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
