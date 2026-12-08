/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "fsd-shared-isolation",
      comment: "shared не может импортировать из вышележащих слоёв FSD.",
      severity: "error",
      from: { path: "^src/fsd/shared" },
      to: { path: "^src/fsd/(pages|widgets|features|entities)" },
    },
    {
      name: "fsd-entities-isolation",
      comment: "entities может импортировать только из shared (и своего слоя через public API).",
      severity: "error",
      from: { path: "^src/fsd/entities" },
      to: { path: "^src/fsd/(pages|widgets|features)" },
    },
    {
      name: "fsd-features-isolation",
      comment: "features не может импортировать из widgets, pages или app.",
      severity: "error",
      from: { path: "^src/fsd/features" },
      to: { path: "^src/fsd/(pages|widgets)" },
    },
    {
      name: "fsd-widgets-isolation",
      comment: "widgets не может импортировать из pages или app.",
      severity: "error",
      from: { path: "^src/fsd/widgets" },
      to: { path: "^src/fsd/pages" },
    },
    {
      name: "no-circular",
      severity: "error",
      comment: "Циклические зависимости между модулями запрещены.",
      from: { path: "^(app|src)" },
      to: { circular: true },
    },
    {
      name: "no-non-package-json",
      severity: "error",
      comment: "Зависимость должна быть объявлена в package.json.",
      from: {},
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      comment: "Модуль не найден на диске.",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: ["node_modules"] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
    },
  },
};
