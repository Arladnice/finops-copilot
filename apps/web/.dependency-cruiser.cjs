/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "layer-shared-isolation",
      comment: "shared не может импортировать из вышележащих слоёв (entities, features, widgets, app).",
      severity: "error",
      from: { path: "^src/shared" },
      to: { path: "^(app|src/(widgets|features|entities))" },
    },
    {
      name: "layer-entities-isolation",
      comment: "entities может импортировать только из shared.",
      severity: "error",
      from: { path: "^src/entities" },
      to: { path: "^(app|src/(widgets|features))" },
    },
    {
      name: "layer-features-isolation",
      comment: "features не может импортировать из widgets или app.",
      severity: "error",
      from: { path: "^src/features" },
      to: { path: "^(app|src/widgets)" },
    },
    {
      name: "layer-widgets-isolation",
      comment: "widgets не может импортировать из app.",
      severity: "error",
      from: { path: "^src/widgets" },
      to: { path: "^app" },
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
