import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AnalyticsChart } from "./analytics-chart";

describe("AnalyticsChart", () => {
  it("renders empty placeholder when series has no points", () => {
    render(<AnalyticsChart chartType="line" series={[]} />);
    expect(screen.getByText("Нет данных для отображения графика")).toBeInTheDocument();
  });

  it("renders accessible SVG for line and bar modes", () => {
    const { rerender } = render(
      <AnalyticsChart
        title="Выручка"
        chartType="line"
        series={[
          { label: "01.12", value: 1200 },
          { label: "02.12", value: 1650 },
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: "Выручка" })).toBeInTheDocument();

    rerender(
      <AnalyticsChart
        title="Отказы"
        chartType="bar"
        series={[
          { label: "01.12", value: 12 },
          { label: "02.12", value: 42 },
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: "Отказы" })).toBeInTheDocument();
  });

  it("keeps tooltip bar mounted with stable height before and during hover even without title", () => {
    const { container } = render(
      <AnalyticsChart
        chartType="line"
        series={[
          { label: "01.12", value: 1200, hint: "10 операций" },
          { label: "02.12", value: 1650, hint: "15 операций" },
        ]}
        valueFormatter={(v) => `$${v}`}
      />,
    );

    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();

    const hitTargets = container.querySelectorAll("rect[fill='transparent']");
    expect(hitTargets.length).toBe(2);

    fireEvent.mouseEnter(hitTargets[1]!);
    expect(screen.getByText("02.12: $1650 · 15 операций")).toBeInTheDocument();

    const svg = screen.getByRole("img", { name: "График" });
    fireEvent.mouseLeave(svg);
    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();
  });
});
