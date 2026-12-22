// Fronteiras de import do monorepo (ADR-001 §10.3; threat-model SR-13). Caminhos relativos à raiz.
// Consumido por /.dependency-cruiser.cjs via `extends`. Vale mesmo para apps que ainda não existem:
// a regra entra em vigor quando o primeiro arquivo do app aparecer.

/** @type {import("dependency-cruiser").IConfiguration} */
module.exports = {
  forbidden: [
    // Fail closed: import que não resolve pode ser um alias contornando as regras abaixo.
    {
      name: "not-to-unresolvable",
      severity: "error",
      comment: "Import não resolvido: as fronteiras não podem ser verificadas.",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "clients-not-to-api",
      severity: "error",
      comment: "Extensão e portal falam com a API só por HTTP, nunca por import.",
      from: { path: "^apps/(extension|web-portal)/" },
      to: { path: "^apps/api/" },
    },
    {
      name: "no-cross-app-internals",
      severity: "error",
      comment: "Nenhum app importa os internos de outro app.",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/", pathNot: "^apps/$1/" },
    },
    {
      name: "packages-not-to-apps",
      severity: "error",
      comment: "Pacotes compartilhados não dependem de apps.",
      from: { path: "^packages/" },
      to: { path: "^apps/" },
    },
    {
      name: "evals-only-api-evals-subpath",
      severity: "error",
      // ADR-032 D5 (sessão 41): o lint:deps só passou a varrer o evals agora. Os spikes (descartáveis) leem os adapters
      // reais para medir com provedor e ficam fora; o gate e os testes do CI só veem a API pelo subcaminho.
      comment: "evals (src e test) só usa a API pelo subcaminho apps/api/src/evals.",
      from: { path: "^evals/(src|test)/" },
      to: { path: "^apps/", pathNot: "^apps/api/(src|dist)/evals(/|\\.)" },
    },
    {
      name: "apps-and-packages-not-to-evals",
      severity: "error",
      // ADR-020 §11, emenda da sessão 45 (V-1): as variantes do diagnóstico da Workers AI e o gate vivem no evals; nada
      // do produto (adapter, prompt, cache) as importa.
      comment: "Apps e pacotes nunca dependem do evals.",
      from: { path: "^(apps|packages)/" },
      to: { path: "^evals/" },
    },
    {
      name: "extension-no-user-criteria",
      severity: "error",
      comment: "A extensão não vê critérios do usuário nem a raiz do pacote, que os reexporta (revisão M1.6, F-02).",
      from: { path: "^apps/extension/" },
      to: { path: "^packages/contracts/(src|dist)/(user-criteria|index)(/|\\.)" },
    },
    {
      name: "extension-panel-no-auth",
      severity: "error",
      comment:
        "O painel nunca alcança a sessão: nem src/auth, nem src/api, nem o session-store, nem a memória do radar (ADR-039), nem os contratos de auth (ADR-004 D10 B3).",
      from: { path: "^apps/extension/src/(entrypoints/(sidepanel|popup)|panel)/" },
      to: {
        path: "^(apps/extension/src/(auth|api)/|apps/extension/src/radar/radar-service\\.ts$|apps/extension/src/messaging/session-store\\.ts$|packages/contracts/(src|dist)/auth\\.)",
      },
    },
    {
      name: "extension-capture-no-auth",
      severity: "error",
      comment: "O extrator e a captura nunca recebem nada da sessão (ADR-004 D10 B3 e B7).",
      from: { path: "^apps/extension/src/(extraction|capture)/" },
      to: { path: "^(apps/extension/src/(auth|api)/|packages/contracts/(src|dist)/auth\\.)" },
    },
    {
      name: "extension-auth-only-from-worker",
      severity: "error",
      comment:
        "src/auth e src/api só são importados pelo background.ts e entre si; os contratos de auth, só por eles (ADR-004 D10 B3). Os testes ficam fora de src/.",
      from: { path: "^apps/extension/src/", pathNot: "^apps/extension/src/(auth/|api/|entrypoints/background\\.ts$)" },
      to: { path: "^(apps/extension/src/(auth|api)/|packages/contracts/(src|dist)/auth\\.)" },
    },
    {
      name: "extension-contracts-auth-only-auth-and-api",
      severity: "error",
      comment: "Nem o background.ts importa os contratos de auth: só src/auth e src/api falam com o BFF (ADR-004 D10).",
      from: { path: "^apps/extension/src/entrypoints/background\\.ts$" },
      to: { path: "^packages/contracts/(src|dist)/auth\\." },
    },
    {
      name: "portal-client-not-to-server",
      severity: "error",
      comment:
        "Componente de cliente do portal (src/client) nunca alcança o servidor: sessão, selo, GoTrue e configuração ficam fora do bundle do navegador (ADR-027 D11).",
      from: { path: "^apps/web-portal/src/client/" },
      to: { path: "^apps/web-portal/src/(server/|proxy\\.ts$)" },
    },
    {
      name: "portal-contracts-subpaths",
      severity: "error",
      comment:
        "O portal usa do @trampo/contracts só os critérios, os limites, o erro da API (ADR-028 D11) e a conta (ADR-029 D10): nunca a raiz, que reexporta tudo, nem os contratos de auth da extensão.",
      from: { path: "^apps/web-portal/" },
      to: { path: "^packages/contracts/", pathNot: "^packages/contracts/(src|dist)/(user-criteria|limits|api|account)\\.(ts|js|d\\.ts)$" },
    },
    {
      name: "ui-kit-presentation-only",
      severity: "error",
      comment: "ui-kit só depende de React e dos contratos.",
      from: { path: "^packages/ui-kit/" },
      to: {
        path: "^(apps|evals|packages)/",
        pathNot: "^packages/(ui-kit|contracts)/",
      },
    },
    {
      name: "contracts-only-zod",
      severity: "error",
      comment: "@trampo/contracts tem dependência única: zod (só o código publicado; os testes usam vitest).",
      from: { path: "^packages/contracts/src/" },
      to: {
        dependencyTypes: ["npm", "npm-dev", "npm-optional", "npm-peer", "npm-no-pkg", "npm-unknown", "core"],
        pathNot: "node_modules/zod/",
      },
    },
    {
      name: "domain-pure",
      severity: "error",
      comment: "Domínio puro: só o próprio domínio e tipos de @trampo/contracts.",
      from: { path: "^apps/api/src/domain/" },
      to: { pathNot: "^(apps/api/src/domain/|packages/contracts/)" },
    },
    {
      name: "domain-contracts-type-only",
      severity: "error",
      comment:
        "No domínio, @trampo/contracts só entra como `import type` (zod não roda no domínio). " +
        "Única exceção de valor: limits, que só tem constantes (ADR-005 D2).",
      from: { path: "^apps/api/src/domain/" },
      to: {
        path: "^packages/contracts/",
        pathNot: "^packages/contracts/(src|dist)/limits\\.(ts|js|d\\.ts)$",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "application-inward-only",
      severity: "error",
      comment: "A aplicação não depende das camadas de fora: infrastructure, presentation e main.ts (ADR-008 D1).",
      from: { path: "^apps/api/src/application/" },
      to: { path: "^apps/api/src/(infrastructure/|presentation/|main\\.ts$)" },
    },
    {
      name: "application-only-zod-and-contracts",
      severity: "error",
      comment: "Na aplicação, os únicos pacotes são zod e @trampo/contracts: sem módulos do Node nem SDKs (ADR-008 D1).",
      from: { path: "^apps/api/src/application/" },
      to: {
        dependencyTypes: ["npm", "npm-dev", "npm-optional", "npm-peer", "npm-no-pkg", "npm-unknown", "core"],
        pathNot: "(node_modules/zod/|^packages/contracts/)",
      },
    },
    {
      name: "contracts-limits-leaf",
      severity: "error",
      comment: "limits não importa nada: é o que torna segura a exceção de valor do domínio (ADR-005 D2).",
      from: { path: "^packages/contracts/src/limits\\.ts$" },
      to: {},
    },
  ],
  options: {
    // node_modules entra no grafo (as regras de pacote npm dependem disso), mas não é percorrido.
    doNotFollow: { path: "node_modules" },
    // Ancorado no workspace e SEM dist/: um módulo excluído some do grafo junto com as arestas que
    // chegam nele, e @trampo/contracts resolve para dist/ (a regra da extensão seria contornada).
    exclude: { path: "^(apps|packages|evals)/[^/]+/(\\.next|\\.turbo|\\.output|\\.wxt|coverage)/" },
    // Enxerga `import type` (que o TS apaga) para aplicar as regras de tipo.
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    preserveSymlinks: false,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types", "typings"],
      extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".d.ts"],
    },
  },
};
