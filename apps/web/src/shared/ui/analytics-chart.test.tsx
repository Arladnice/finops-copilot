import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AnalyticsChart } from "./analytics-chart";

describe("AnalyticsChart", () => {
  it("renders empty placeholder when series has no points", () => {
    render(<AnalyticsChart chartType="line" series={[]} />);
    expect(screen.getByText("Нет данных для отображения графика")).toBeInTheDocument();
  });

  it("renders accessible role=group SVG with Y-axis ticks for line and bar modes", () => {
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
    expect(screen.getByRole("group", { name: "Выручка" })).toBeInTheDocument();
    expect(screen.getByTestId("y-axis-tick-0")).toHaveTextContent("0");
    expect(screen.getByTestId("y-axis-tick-0.5")).toBeInTheDocument();
    expect(screen.getByTestId("y-axis-tick-1")).toBeInTheDocument();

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
    expect(screen.getByRole("group", { name: "Отказы" })).toBeInTheDocument();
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

    const svg = screen.getByRole("group", { name: "График" });
    fireEvent.mouseLeave(svg);
    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();
  });

  it("supports selecting points via click and keyboard focus for touch and keyboard users", () => {
    const { container } = render(
      <AnalyticsChart
        chartType="bar"
        series={[
          { label: "01.12", value: 10 },
          { label: "02.12", value: 35, hint: "возвратов: 3" },
        ]}
        valueFormatter={(v) => `${v} отк.`}
      />,
    );

    const hitTargets = container.querySelectorAll("rect[fill='transparent']");
    expect(hitTargets.length).toBe(2);

    fireEvent.click(hitTargets[1]!);
    expect(screen.getByText("02.12: 35 отк. · возвратов: 3")).toBeInTheDocument();

    fireEvent.click(hitTargets[1]!);
    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();

    fireEvent.focus(hitTargets[0]!);
    expect(screen.getByText("01.12: 10 отк.")).toBeInTheDocument();
    expect(screen.getByTestId("chart-focus-indicator")).toBeInTheDocument();
  });

  it("implements roving tabIndex and ArrowLeft/ArrowRight/Home/End keyboard navigation", () => {
    const series = [
      { label: "01.12", value: 100 },
      { label: "02.12", value: 250 },
      { label: "03.12", value: 400 },
      { label: "04.12", value: 180 },
    ];

    render(<AnalyticsChart title="Динамика" chartType="line" series={series} valueFormatter={(v) => `$${v}`} />);

    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(4);

    // Only the first point is in the tab sequence initially
    expect(buttons.filter((el) => el.getAttribute("tabindex") === "0")).toHaveLength(1);
    expect(buttons[0]).toHaveAttribute("tabindex", "0");
    expect(buttons[1]).toHaveAttribute("tabindex", "-1");
    expect(buttons[2]).toHaveAttribute("tabindex", "-1");
    expect(buttons[3]).toHaveAttribute("tabindex", "-1");

    // Focus initial point and navigate with ArrowRight -> End -> ArrowLeft -> Home
    act(() => {
      buttons[0]!.focus();
    });
    expect(buttons[0]).toHaveFocus();
    expect(screen.getByText("01.12: $100")).toBeInTheDocument();
    expect(screen.getByTestId("chart-focus-indicator")).toBeInTheDocument();

    fireEvent.keyDown(buttons[0]!, { key: "ArrowRight" });
    expect(buttons[1]).toHaveFocus();
    expect(buttons[1]).toHaveAttribute("tabindex", "0");
    expect(buttons[0]).toHaveAttribute("tabindex", "-1");
    expect(screen.getByText("02.12: $250")).toBeInTheDocument();

    fireEvent.keyDown(buttons[1]!, { key: "End" });
    expect(buttons[3]).toHaveFocus();
    expect(buttons[3]).toHaveAttribute("tabindex", "0");
    expect(screen.getByText("04.12: $180")).toBeInTheDocument();

    fireEvent.keyDown(buttons[3]!, { key: "ArrowLeft" });
    expect(buttons[2]).toHaveFocus();
    expect(buttons[2]).toHaveAttribute("tabindex", "0");
    expect(screen.getByText("03.12: $400")).toBeInTheDocument();

    fireEvent.keyDown(buttons[2]!, { key: "Home" });
    expect(buttons[0]).toHaveFocus();
    expect(buttons[0]).toHaveAttribute("tabindex", "0");
    expect(screen.getByText("01.12: $100")).toBeInTheDocument();

    // Enter toggles selection off/on
    fireEvent.keyDown(buttons[0]!, { key: "Enter" });
    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();
    fireEvent.keyDown(buttons[0]!, { key: " " });
    expect(screen.getByText("01.12: $100")).toBeInTheDocument();
  });

  it("resets stale selectedIndex and roving tabIndex when series or chartType changes", () => {
    const initialSeries = [
      { label: "01.12", value: 100 },
      { label: "02.12", value: 200 },
      { label: "03.12", value: 300 },
    ];

    const { rerender } = render(
      <AnalyticsChart chartType="line" series={initialSeries} valueFormatter={(v) => `$${v}`} />,
    );

    const buttons = screen.getAllByRole("button");
    fireEvent.click(buttons[2]!);
    expect(screen.getByText("03.12: $300")).toBeInTheDocument();
    expect(buttons[2]).toHaveAttribute("tabindex", "0");

    // Switching chartType resets selection and roving index
    rerender(<AnalyticsChart chartType="bar" series={initialSeries} valueFormatter={(v) => `$${v}`} />);
    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();
    const barButtons = screen.getAllByRole("button");
    expect(barButtons[0]).toHaveAttribute("tabindex", "0");
    expect(barButtons[2]).toHaveAttribute("tabindex", "-1");

    // Select a point, then switch to a shorter series
    fireEvent.click(barButtons[2]!);
    expect(screen.getByText("03.12: $300")).toBeInTheDocument();

    const nextSeries = [{ label: "10.12", value: 500 }];
    rerender(<AnalyticsChart chartType="bar" series={nextSeries} valueFormatter={(v) => `$${v}`} />);
    expect(screen.getByText("Наведите на точку для деталей")).toBeInTheDocument();
    expect(screen.getAllByRole("button")[0]).toHaveAttribute("tabindex", "0");
  });
});
