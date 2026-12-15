import { emitWidgetInputSchema } from "@finops/shared";
import { describe, expect, it } from "vitest";

import { normalizeEmitWidgetArgs } from "./agents-tools.service.js";

describe("normalizeEmitWidgetArgs", () => {
  it("converts chart rows into series when LLM sends data in rows instead of series", () => {
    const normalized = normalizeEmitWidgetArgs({
      kind: "chart",
      title: "Динамика отказов (11-14 дек)",
      chartType: "line",
      series: [{ label: "3ds_challenge_timeout", value: 41.18 }],
      rows: [
        ["2026-12-11", "14.44%"],
        ["2026-12-12", "28.00"],
        ["2026-12-13", "34.91"],
        ["2026-12-14", "41.18"],
      ],
    });

    const parsed = emitWidgetInputSchema.parse(normalized);
    expect(parsed.kind).toBe("chart");
    if (parsed.kind === "chart") {
      expect(parsed.chartType).toBe("line");
      expect(parsed.series).toEqual([
        { label: "2026-12-11", value: 14.44 },
        { label: "2026-12-12", value: 28 },
        { label: "2026-12-13", value: 34.91 },
        { label: "2026-12-14", value: 41.18 },
      ]);
    }
  });

  it("keeps valid chart series and table widgets untouched", () => {
    const chart = emitWidgetInputSchema.parse(
      normalizeEmitWidgetArgs({
        kind: "chart",
        title: "Выручка по сегментам",
        chartType: "bar",
        series: [
          { label: "ENTERPRISE", value: 8500000 },
          { label: "SMB", value: 3200000 },
        ],
      }),
    );
    expect(chart.kind).toBe("chart");
    if (chart.kind === "chart") {
      expect(chart.series).toHaveLength(2);
    }

    const table = emitWidgetInputSchema.parse(
      normalizeEmitWidgetArgs({
        kind: "table",
        title: "Топ ошибок",
        columns: ["Код", "Кол-во"],
        rows: [["3ds_challenge_timeout", "124"]],
      }),
    );
    expect(table.kind).toBe("table");
  });
});
