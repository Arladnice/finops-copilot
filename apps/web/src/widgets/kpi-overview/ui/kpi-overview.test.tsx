import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { KpiOverview } from "./kpi-overview";

describe("KpiOverview", () => {
  it("renders static showcase cards before login", () => {
    render(<KpiOverview />);
    expect(screen.getByText("52 000+")).toBeInTheDocument();
    expect(screen.getByText("4 tools")).toBeInTheDocument();
  });

  it("renders live formatted financial metrics when KPI summary is passed", () => {
    render(
      <KpiOverview
        kpi={{
          grossVolumeCents: 1_389_329_400,
          netRevenueCents: 1_254_023_000,
          failedCount: 986,
          refundRatePercent: 2.95,
          periodDays: 30,
        }}
      />,
    );

    expect(screen.getByText("$13,893,294")).toBeInTheDocument();
    expect(screen.getByText("$12,540,230")).toBeInTheDocument();
    expect(screen.getByText("986")).toBeInTheDocument();
    expect(screen.getByText("2.95%")).toBeInTheDocument();
  });
});
