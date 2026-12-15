import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MarkdownContent } from "./markdown-content";

describe("MarkdownContent", () => {
  it("renders headings, bold, inline code, lists, horizontal rules and paragraphs", () => {
    const markdown = [
      "### Итоги расследования",
      "#### Детали инцидента",
      "Обнаружен всплеск **3ds_challenge_timeout** с кодом `ERR_3DS`.",
      "",
      "- Проверить шлюз `gateway-eu`",
      "* Уведомить дежурного",
      "",
      "1. Включить резервный маршрут",
      "2. Сверить конверсию",
      "",
      "---",
      "Итоговый вывод по сегменту Enterprise.",
    ].join("\n");

    const { container } = render(<MarkdownContent content={markdown} />);

    expect(screen.getByRole("heading", { level: 3, name: "Итоги расследования" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 4, name: "Детали инцидента" })).toBeInTheDocument();
    expect(screen.getByText("3ds_challenge_timeout").tagName).toBe("STRONG");
    expect(screen.getByText("ERR_3DS").tagName).toBe("CODE");
    expect(screen.getByText("Уведомить дежурного").closest("ul")).not.toBeNull();
    expect(screen.getByText("Включить резервный маршрут").closest("ol")).not.toBeNull();
    expect(container.querySelector("hr")).not.toBeNull();
    expect(screen.getByText("Итоговый вывод по сегменту Enterprise.")).toBeInTheDocument();
  });

  it("safely renders raw HTML as plain text without injecting elements", () => {
    const { container } = render(
      <MarkdownContent
        content={"Проверка безопасности: <script>window.__xss = 1</script> и <img src=x onerror=alert(1)>"}
      />,
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/<script>window\.__xss = 1<\/script>/)).toBeInTheDocument();
  });

  it("returns null for empty or whitespace-only content", () => {
    const { container } = render(<MarkdownContent content={"   \n\n  "} />);
    expect(container.firstChild).toBeNull();
  });
});
